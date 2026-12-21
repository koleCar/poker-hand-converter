-- ============================================================================
-- All-ins and overbets in the filter builder's street lines (2026-12-21, the
-- owner: "hero faced all-in, hero bet all-in, and both for overbets, for
-- every line").
-- ============================================================================
--
-- The flop, turn and river lines gain four actions each: the hero went
-- all-in (bet or raise), faced an all-in, overbet, faced an overbet. An
-- overbet is a bet over the pot before it, or a raise whose increment is over
-- the pot after calling (as `flop_bet_pct` measures a raise). "Faced": an
-- opponent's bet or raise the hero then acted on (folded, called or raised).
--
-- The hand's counters do not hold them, so they are a fact of the hand
-- (`web/src/lib/stats/builderFacts.ts` `LINE_SIZES`, the app's
-- `core/rail-store/src/facts.rs`), `facts/3`:
--
-- * `hand_facts.line_sizes`: bits, on street s (0 flop, 1 turn, 2 river)
--   bit s * 4 + k for allIn, facingAllIn, overbet, facingOverbet. Null on a
--   row of an older facts version, so these actions match a hand once its
--   facts were derived at facts/3 (the Hands page's catch-up).
-- * `save_hand_facts` takes it (as in 20271127090000).
-- * `library_act_sql` names them `allInFlop`, `facingAllInTurn`,
--   `overbetRiver`, `facingOverbetRiver` ...: the hand's facts row (the
--   version the client reads, else its newest, as `library_builder_where`
--   picks it) with the bit set. They sit in a line's group beside its
--   counter actions, any of them matching.

alter table public.hand_facts add column if not exists line_sizes integer;

comment on column public.hand_facts.line_sizes is
  'All-ins and overbets the hero made or faced on the flop, turn, river (facts/3): bit s * 4 + k, s 0 flop / 1 turn / 2 river, k allIn / facingAllIn / overbet / facingOverbet; null on older facts versions.';

-- save_hand_facts: as in 20271127090000, with line_sizes.
create or replace function public.save_hand_facts(p_rows jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_owner    uuid := (select auth.uid());
  v_received integer;
  v_inserted integer;
begin
  if v_owner is null then
    raise exception 'You must be signed in to save statistics.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'save_hand_facts expects a JSON array' using errcode = '22023';
  end if;
  v_received := jsonb_array_length(p_rows);
  if v_received > 1000 then
    raise exception 'save_hand_facts accepts at most 1000 rows per call (got %)', v_received
      using errcode = '53400';
  end if;

  with input as (
    select * from jsonb_to_recordset(p_rows) as x(
      hand_key text, facts_version text, open_tenths integer, flop_bet_pct integer, turn_bet_pct integer,
      river_bet_pct integer, flop_made smallint, turn_made smallint, river_made smallint, flop_kicker smallint,
      turn_kicker smallint, river_kicker smallint, flop_draws smallint, turn_draws smallint, players_flop smallint,
      hero_ip boolean, vs_seats text, vs_positions text, vs_players text[], buy_in_cents bigint, bounty boolean,
      tour_level integer, hero_bluff smallint, vs_bluff smallint, eff_stack_tenths integer,
      line_sizes integer)
  ),
  ins as (
    -- RLS on `hands` is the ownership check; the owner again for a definer caller.
    insert into public.hand_facts (
      hand_id, owner_id, facts_version, hand_key, open_tenths, flop_bet_pct, turn_bet_pct, river_bet_pct,
      flop_made, turn_made, river_made, flop_kicker, turn_kicker, river_kicker, flop_draws, turn_draws,
      players_flop, hero_ip, vs_seats, vs_positions, vs_players, buy_in_cents, bounty, tour_level,
      hero_bluff, vs_bluff, eff_stack_tenths, line_sizes)
    select h.id, v_owner, i.facts_version, i.hand_key, i.open_tenths, i.flop_bet_pct, i.turn_bet_pct,
           i.river_bet_pct, i.flop_made, i.turn_made, i.river_made, i.flop_kicker, i.turn_kicker, i.river_kicker,
           coalesce(i.flop_draws, 0), coalesce(i.turn_draws, 0), coalesce(i.players_flop, 0), i.hero_ip,
           coalesce(i.vs_seats, ''), coalesce(i.vs_positions, ''), coalesce(i.vs_players, '{}'),
           i.buy_in_cents, coalesce(i.bounty, false), i.tour_level, coalesce(i.hero_bluff, 0),
           coalesce(i.vs_bluff, 0), i.eff_stack_tenths, i.line_sizes
    from input i
    join public.hands h on h.hand_key = i.hand_key and h.owner_id = v_owner
    on conflict (hand_id, facts_version) do nothing
    returning hand_id, facts_version
  ),
  -- The hands just saved at a version: their rows at any older one go (the
  -- newest version saved for a hand in this call decides).
  saved as (
    select hand_id, max(substr(facts_version, 7)::integer) as version from ins group by hand_id
  ),
  pruned as (
    delete from public.hand_facts f
    using saved s
    where f.hand_id = s.hand_id and f.owner_id = v_owner
      and substr(f.facts_version, 7)::integer < s.version
    returning 1
  )
  select (select count(*) from ins) into v_inserted
  from (select count(*) from pruned) p;
  return jsonb_build_object('received', v_received, 'inserted', v_inserted);
end;
$$;

-- library_act_sql: as in 20271215090000, with the all-ins and overbets.
create or replace function public.library_act_sql(p_name text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  -- The app's `hand_list::ACTS` over the hero's statistics row (`hs`), one
  -- of the hero's counters by its key (`c:rfi_opp`), and an all-in or
  -- overbet on a street (`allInFlop`) over the hand's facts row (`f`).
  select case
    when p_name ~ '^(allIn|facingAllIn|overbet|facingOverbet)(Flop|Turn|River)$' then
      format('exists (select 1 from public.hand_facts f where f.hand_id = h.id and f.owner_id = $4'
             ' and f.facts_version = (select f2.facts_version from public.hand_facts f2'
             ' where f2.hand_id = h.id and f2.owner_id = $4'
             ' order by f2.facts_version = coalesce(nullif(btrim(coalesce($1 ->> ''factsVersion'', '''')), ''''), ''facts/1'') desc,'
             ' substr(f2.facts_version, 7)::integer desc limit 1)'
             ' and (f.line_sizes & %s) <> 0)',
             1 << ((array_position(array['Flop', 'Turn', 'River'],
                                   substring(p_name from '(Flop|Turn|River)$')) - 1) * 4
                   + array_position(array['allIn', 'facingAllIn', 'overbet', 'facingOverbet'],
                                    substring(p_name from '^(allIn|facingAllIn|overbet|facingOverbet)')) - 1))
    when p_name like 'c:%' then
      case when substr(p_name, 3) = any (array[
      'hands', 'vpip_opp', 'vpip', 'pfr_opp', 'pfr', 'rfi_opp', 'rfi', 'iso_opp', 'iso',
      'limp_opp', 'limp', 'cold_call_opp', 'cold_call', 'three_bet_opp', 'three_bet',
      'four_bet_opp', 'four_bet', 'five_bet_opp', 'five_bet', 'squeeze_opp', 'squeeze',
      'steal_opp', 'steal', 'fold_to_steal_opp', 'fold_to_steal', 'call_steal',
      'three_bet_vs_steal', 'fold_to_three_bet_opp', 'fold_to_three_bet', 'call_three_bet',
      'raise_vs_three_bet', 'fold_to_four_bet_opp', 'fold_to_four_bet', 'call_four_bet',
      'raise_vs_four_bet', 'flop_seen', 'turn_seen', 'river_seen', 'cbet_flop_opp', 'cbet_flop',
      'cbet_turn_opp', 'cbet_turn', 'cbet_river_opp', 'cbet_river', 'fold_to_cbet_flop_opp',
      'fold_to_cbet_flop', 'call_cbet_flop', 'raise_cbet_flop', 'fold_to_cbet_turn_opp',
      'fold_to_cbet_turn', 'call_cbet_turn', 'raise_cbet_turn', 'fold_to_cbet_river_opp',
      'fold_to_cbet_river', 'call_cbet_river', 'raise_cbet_river', 'donk_flop_opp', 'donk_flop',
      'donk_turn_opp', 'donk_turn', 'donk_river_opp', 'donk_river', 'check_raise_flop_opp',
      'check_raise_flop', 'check_raise_turn_opp', 'check_raise_turn', 'check_raise_river_opp',
      'check_raise_river', 'bet_flop', 'raise_flop', 'call_flop', 'check_flop', 'fold_flop',
      'bet_turn', 'raise_turn', 'call_turn', 'check_turn', 'fold_turn', 'bet_river', 'raise_river',
      'call_river', 'check_river', 'fold_river', 'wwsf_opp', 'wwsf', 'wtsd_opp', 'wtsd', 'wsd_opp',
      'wsd', 'cashed_out'
      ]::text[]) then format('hs.%I > 0', substr(p_name, 3)) end
    else case p_name
      when 'open'            then 'hs.rfi > 0'
      when 'limp'            then 'hs.limp > 0'
      when 'iso'             then 'hs.iso > 0'
      when 'callOpen'        then 'hs.cold_call > 0'
      when 'threeBet'        then 'hs.three_bet > 0'
      when 'callThreeBet'    then 'hs.call_three_bet > 0'
      when 'fourBet'         then '(hs.four_bet > 0 or hs.five_bet > 0)'
      when 'squeeze'         then 'hs.squeeze > 0'
      when 'steal'           then 'hs.steal > 0'
      when 'foldToThreeBet'  then 'hs.fold_to_three_bet > 0'
      when 'facedUnopened'   then 'hs.rfi_opp > 0'
      when 'facedLimp'       then 'hs.iso_opp > 0'
      when 'facedOpen'       then '(hs.three_bet_opp > 0 or hs.cold_call_opp > 0)'
      when 'facedThreeBet'   then 'hs.fold_to_three_bet_opp > 0'
      when 'facedFourBet'    then 'hs.fold_to_four_bet_opp > 0'
      when 'aggressor'       then 'hs.pfr > 0'
      when 'caller'          then '(hs.vpip > 0 and hs.pfr = 0)'
      when 'sawFlop'         then 'hs.flop_seen > 0'
      when 'sawTurn'         then 'hs.turn_seen > 0'
      when 'sawRiver'        then 'hs.river_seen > 0'
      when 'cbetFlop'        then 'hs.cbet_flop > 0'
      when 'checkRaiseFlop'  then 'hs.check_raise_flop > 0'
      when 'donkFlop'        then 'hs.donk_flop > 0'
      when 'facingCbetFlop'  then 'hs.fold_to_cbet_flop_opp > 0'
      when 'raiseCbetFlop'   then 'hs.raise_cbet_flop > 0'
      when 'cbetTurn'        then 'hs.cbet_turn > 0'
      when 'facingCbetTurn'  then 'hs.fold_to_cbet_turn_opp > 0'
      when 'checkRaiseTurn'  then 'hs.check_raise_turn > 0'
      when 'donkTurn'        then 'hs.donk_turn > 0'
      when 'cbetRiver'       then 'hs.cbet_river > 0'
      when 'facingCbetRiver' then 'hs.fold_to_cbet_river_opp > 0'
      when 'checkRaiseRiver' then 'hs.check_raise_river > 0'
      when 'donkRiver'       then 'hs.donk_river > 0'
    end
  end
$fn$;

comment on function public.library_act_sql(text) is
  'One of the filter builder''s hero actions as a predicate over the hero''s hand_stats row hs (the app''s hand_list::ACTS), one of the hero''s counters as c:<key> (Reports'' statistics, 2026-12-15), or an all-in or overbet on a street (allInFlop, facingOverbetRiver ..., over the hand''s facts row, 2026-12-21); null for an unknown name.';

revoke all on function public.library_act_sql(text) from public, anon;
grant execute on function public.library_act_sql(text) to authenticated;

-- The R6.2 entitlement gate, back in every re-created gated function.
select public.entitlement_gates_apply();
