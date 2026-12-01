-- ===========================================================================
-- Web parity M3: the Hands list's other orders on the web
-- ===========================================================================
--
-- `docs/WEB-PARITY.md`, phase 2, M3. The app's list sorts by every column in
-- both directions (`app/src/lib/handsSource.ts` `features.sorts`,
-- `rail_store::hand_list::SORTS`); the web's `library_page` had newest,
-- oldest, pot, won and lost. Added, with the app's names:
--
--   potAsc        the total pot, smallest first
--   stakes        the big blind, biggest first      } ties by time, newest
--   stakesAsc     the big blind, smallest first     } first, as the app
--   position      the hero's seat in preflop order  } (`hand_list::SORTS`)
--   positionDesc  ... the other way                 }
--
-- The seats' order is the app's `hand_list::POSITION_ORDER` (UTG, UTG+1,
-- UTG+2 / EP, MP, MP+1, LJ, HJ, CO, BTN, SB, BB; a seat it does not know
-- after the known ones, no hero last, in both directions).
--
-- The keyset cursor pages on a **whitelisted sort expression** (chosen by
-- the sort's name, never the caller's text) instead of one column: `{value,
-- id}`, and `at` (the row's time) for the orders whose ties go by time.
-- **The existing orders are unchanged**: their expression is the bare column
-- (`h.played_at`, `h.total_pot`, `h.hero_profit`), so their query text,
-- ORDER BY and cursor predicate are what they were and they keep reading
-- the owner's index in order (`hands_owner_played_idx`, `_played_asc_idx`,
-- `_pot_idx`, `_profit_desc_idx` / `_asc_idx`); only the new orders use an
-- expression. `potAsc` and the new orders have no index of their own: they
-- sort the filter's rows (top-N heap sort) - timings below; no index added.
--
-- The money / big-blind unit of the pot's and the result's orders
-- (`sortUnit`, the app's `MONEY_SORTS`) is not read here yet: the web's pot
-- and result orders stay in each hand's own money, as before.
--
-- Timings (2026-11-30, the local stack, `library_page` with 100 rows, the
-- best of four; first page / the page after it):
--
--                     92k hands         5.4k hands
--   newest .. lost     3.7-5.1 ms        3.5-3.8 ms   the owner's index, in order
--   potAsc            53 / 51 ms         8 / 8 ms     \
--   stakes(Asc)       50-53 ms           9-10 ms       } top-N heap sort of the
--   position(Desc)    54 / 75 ms         9-11 ms      /  owner's rows (parallel)
--
-- The new orders grow with the account (~0.6 us a hand: ~0.6 s at 1M hands,
-- not measured); an index per order would answer them in milliseconds if a
-- big account needs it. `newest` still reads the owner's index in order
-- (Index Scan using hands_owner_played_idx: 103 rows read for a page).
-- ===========================================================================

begin;

-- library_page: as in 20271130200000_hand_annotations.sql, with the sorts.
CREATE OR REPLACE FUNCTION public.library_page(p_filter jsonb DEFAULT '{}'::jsonb, p_after jsonb DEFAULT NULL::jsonb, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare
  v_owner  uuid := auth.uid();
  v_filter jsonb := case when jsonb_typeof(p_filter) = 'object' then p_filter else '{}'::jsonb end;
  v_sort   text := coalesce(nullif(btrim(coalesce(v_filter ->> 'sort', '')), ''), 'newest');
  v_limit  integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  -- The order: a whitelisted expression over hands h (never the caller's
  -- text), its type, its direction; `v_by_time`: ties by time, newest first
  -- (the app's `hand_list::SORTS`), else by id in the sort's direction.
  v_expr   text;
  v_type   text;
  v_desc   boolean;
  v_by_time boolean := false;
  v_op     text;
  v_dir    text;
  v_tie    text;
  v_after_tie text;
  v_has_after boolean := jsonb_typeof(p_after) = 'object' and coalesce(p_after ->> 'id', '') <> '';
  -- The owner is bound ($4), not an InitPlan: the planner sees whose rows
  -- these are and how many.
  v_where  text := 'h.owner_id = $4';
  v_rows   jsonb;
  v_last   jsonb;
  v_more   boolean;
begin
  if v_owner is null then
    raise exception 'Sign in to read your hands.' using errcode = '42501';
  end if;

  -- A column's order reads its index (`hands_owner_played_idx`, `_pot_idx`,
  -- `_profit_*_idx`); the stakes' and the seats' sort the filter's rows
  -- (top-N; measured in 20271130220000's header).
  case v_sort
    when 'newest'       then v_expr := 'h.played_at';   v_type := 'timestamptz'; v_desc := true;
    when 'oldest'       then v_expr := 'h.played_at';   v_type := 'timestamptz'; v_desc := false;
    when 'pot'          then v_expr := 'h.total_pot';   v_type := 'bigint';      v_desc := true;
    when 'potAsc'       then v_expr := 'h.total_pot';   v_type := 'bigint';      v_desc := false;
    when 'won'          then v_expr := 'h.hero_profit'; v_type := 'bigint';      v_desc := true;
    when 'lost'         then v_expr := 'h.hero_profit'; v_type := 'bigint';      v_desc := false;
    when 'stakes'       then v_expr := 'h.big_blind';   v_type := 'bigint';      v_desc := true;  v_by_time := true;
    when 'stakesAsc'    then v_expr := 'h.big_blind';   v_type := 'bigint';      v_desc := false; v_by_time := true;
    when 'position', 'positionDesc' then
      -- The seats in the order the action goes preflop, early first (the
      -- app's `hand_list::POSITION_ORDER`); a seat it does not know after
      -- the known ones, and no hero last, either way.
      v_desc := v_sort = 'positionDesc';
      v_expr := format($e$(case when h.hero_position is not null then case h.hero_position
        when 'UTG' then 1 when 'UTG+1' then 2 when 'UTG+2' then 3 when 'EP' then 3 when 'MP' then 4
        when 'MP+1' then 5 when 'LJ' then 6 when 'HJ' then 7 when 'CO' then 8 when 'BTN' then 9
        when 'SB' then 10 when 'BB' then 11 else %s end end)$e$, case when v_desc then 0 else 12 end);
      v_type := 'integer'; v_by_time := true;
    else
      raise exception 'Unknown sort: %', v_sort using errcode = '22023';
  end case;
  v_op  := case when v_desc then '<' else '>' end;
  v_dir := case when v_desc then 'desc' else 'asc' end;
  -- The rest of the order, over hands h (the inner query) and the page's p.
  v_tie := case when v_by_time then '%1$s.played_at desc nulls last, %1$s.id desc'
                else '%1$s.id ' || v_dir end;

  -- The predicates, written for the groups that are set only, so the plan
  -- is the owner's index in the sort's order for the common case. Every
  -- value is read from the parameter ($1), never spliced in.
  v_where := v_where || public.library_where(v_filter);

  -- After the cursor {value, id} (and `at`, the row's time, where ties go
  -- by time): nulls last in either direction, then the ties' order.
  if v_has_after then
    if v_by_time then
      v_after_tie := case when jsonb_typeof(p_after -> 'at') = 'string'
        then $w$(h.played_at is null or h.played_at < ($2 ->> 'at')::timestamptz
                 or (h.played_at = ($2 ->> 'at')::timestamptz and h.id < ($2 ->> 'id')::uuid))$w$
        else $w$(h.played_at is null and h.id < ($2 ->> 'id')::uuid)$w$ end;
    else
      v_after_tie := format($w$h.id %s ($2 ->> 'id')::uuid$w$, v_op);
    end if;
    if jsonb_typeof(p_after -> 'value') in ('string', 'number') then
      v_where := v_where || format(
        $w$ and (%1$s is null or %1$s %2$s ($2 ->> 'value')::%3$s
                 or (%1$s = ($2 ->> 'value')::%3$s and %4$s))$w$,
        v_expr, v_op, v_type, v_after_tie);
    else
      v_where := v_where || format($w$ and %1$s is null and %2$s$w$, v_expr, v_after_tie);
    end if;
  end if;

  execute format($q$
    select coalesce(jsonb_agg(jsonb_build_object(
      'handKey', p.id,
      'site', p.site,
      'siteHandId', coalesce(p.site_hand_id, ''),
      'playedAt', p.played_at,
      'gameFormat', p.game_format,
      'variant', coalesce(p.variant, ''),
      'limitType', coalesce(p.limit_type, ''),
      'currency', p.currency,
      'currencySymbol', coalesce(p.currency_symbol, ''),
      'minorUnits', p.currency_minor_units,
      'smallBlind', p.small_blind,
      'bigBlind', p.big_blind,
      'ante', coalesce(p.ante, 0),
      'maxSeats', coalesce(p.max_seats, 0),
      'tableName', p.table_name,
      'heroPosition', p.hero_position,
      'heroCards', to_jsonb(p.hero_cards),
      'heroHandClass', p.hero_hand_class,
      'board', to_jsonb(p.board_cards),
      'heroNet', p.hero_profit,
      'heroNetBbMilli', p.net_bb_milli,
      'allIn', p.all_in,
      'evNet', p.ev_net,
      'evNetBbMilli', p.ev_net_bb_milli,
      'evPending', false,
      'potType', coalesce(p.pot_type, ''),
      'totalPot', p.total_pot,
      'showdown', p.went_to_showdown,
      'anonymization', p.site_anonymization,
      -- the page's rows only: a probe of the owner's notes and tags by key
      'hasNote', exists (select 1 from public.hand_notes n
                          where n.owner_id = $4 and n.hand_key = p.hand_key and not n.deleted),
      'tags', coalesce((select jsonb_agg(t.tag order by t.tag) from public.hand_tags t
                         where t.owner_id = $4 and t.hand_key = p.hand_key and not t.deleted), '[]'::jsonb),
      'sortValue', p.sort_key
    ) order by p.sort_key %2$s nulls last, %4$s), '[]'::jsonb)
    from (
      select h.id, h.hand_key, h.site, h.site_hand_id, h.played_at, h.game_format, h.variant, h.limit_type, h.currency,
             h.currency_symbol, h.currency_minor_units, h.small_blind, h.big_blind, h.ante, h.max_seats,
             h.table_name, h.hero_position, h.hero_cards, h.hero_hand_class, h.board_cards, h.hero_profit,
             h.total_pot, h.went_to_showdown, h.site_anonymization,
             hs.net_bb_milli, hs.pot_type,
             coalesce(e.applicable, false) as all_in,
             case when e.applicable then e.ev_net end as ev_net,
             case when e.applicable then e.ev_net_bb_milli end as ev_net_bb_milli,
             %1$s as sort_key
      from public.hands h
      left join public.hand_stats hs
        on hs.hand_id = h.id and hs.owner_id = $4 and hs.is_hero
       and hs.stats_version = coalesce(nullif(btrim(coalesce($1 ->> 'statsVersion', '')), ''), 'stats/1')
      left join public.hand_stats_ev e
        on e.hand_id = h.id and e.owner_id = $4 and e.seat = hs.seat
       and e.ev_version = coalesce(nullif(btrim(coalesce($1 ->> 'evVersion', '')), ''), 'ev/1')
      where %3$s
      order by %1$s %2$s nulls last, %5$s
      limit $3 + 1
    ) p
  $q$, v_expr, v_dir, v_where, format(v_tie, 'p'), format(v_tie, 'h'))
  into v_rows
  using v_filter, p_after, v_limit, v_owner;

  v_more := jsonb_array_length(v_rows) > v_limit;
  if v_more then
    v_rows := v_rows - v_limit;
    v_last := v_rows -> (v_limit - 1);
  end if;

  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(r - 'sortValue' order by o)
                        from jsonb_array_elements(v_rows) with ordinality as t(r, o)), '[]'::jsonb),
    'next', case when v_more then
              jsonb_build_object('value', v_last -> 'sortValue', 'id', v_last -> 'handKey')
              || case when v_by_time then jsonb_build_object('at', v_last -> 'playedAt') else '{}'::jsonb end end
  );
end;
$function$;

comment on function public.library_page(jsonb, jsonb, integer) is
  'The shared Hands list''s page (R4.5b): the caller''s hands under the filter (library_where), in one of the app''s orders (newest, oldest, pot, potAsc, won, lost, stakes, stakesAsc, position, positionDesc), keyset-paged on a whitelisted sort expression; each row with its tags and whether it has a note.';

select public.entitlement_gates_apply();

commit;
