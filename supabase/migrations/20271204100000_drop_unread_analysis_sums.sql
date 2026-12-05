-- Drop the two Analysis sum tables nothing reads (owner, 2026-12-04).
--
-- `analysis_trend_days` (graded decisions per day and group) fed only
-- `analysis_trend`, and `analysis_node_totals` (node x hand class x action
-- counts) only `analysis_node_actions`. 20271204090000 dropped both readers,
-- so the two tables were write-only: every analysis write still kept them
-- (the leak-row triggers on `decision_analysis`), and
-- `analysis_leak_summaries_rebuild` and `hand_wipe_finish` still cleared and
-- refilled them.
--
--   * The four writers lose those statements and nothing else:
--     `analysis_leak_rows_on_insert` its `trend` and `nodes` steps and the
--     `first_graded_street` flag only `trend` used;
--     `analysis_leak_rows_on_delete` its `tr*` and `ns*` steps and
--     `last_graded_street`; the rebuild and the wipe their two deletes and
--     the rebuild its two inserts. The bodies are otherwise the current
--     definitions, verbatim.
--   * `analysis_trend_matches`, used only by the delete trigger's trend step,
--     goes too.
--   * Both tables leave `account_data_inventory`, as `20271127100000` did for
--     its dropped tables.

begin;

-- ---------------------------------------------------------------------------
-- 1. The writers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.analysis_leak_rows_on_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('analysis_leak_sums:' || o.owner_id::text, 0))
  from (select distinct owner_id from inserted order by 1) o;

  with ins as (
    insert into public.analysis_leak_rows (
      hand_id, analysis_version, ord, owner_id, action_index, played_at, day, site, game_format, currency, currency_minor_units, small_blind,
      big_blind, hero_position, pot_type, street, status, source, spot_key, chart_set, grade, score, ev_loss_bb,
      ev_loss_pot, ev_bb_null, ev_pot_null, node_set, node_line, node_scenario, hand_class, chosen_action)
    select d.hand_id, d.analysis_version, d.ord, d.owner_id, d.action_index, r.played_at,
           coalesce((r.played_at at time zone 'UTC')::date, '-infinity'::date),
           r.site, r.game_format, r.currency, r.currency_minor_units, r.small_blind, r.big_blind, coalesce(r.hero_position, ''), coalesce(r.pot_type, ''),
           d.street, d.status, d.source,
           public.analysis_leak_spot_key(d.street, d.scenario, d.source, d.facts, r.hero_position, d.action, d.options),
           public.analysis_leak_chart_set(d.source, d.facts),
           d.grade, d.score, coalesce(d.ev_loss_bb, 0), coalesce(d.ev_loss_pot, 0),
           d.ev_loss_bb is null, d.ev_loss_pot is null,
           case when n.is_node then d.facts -> 'chart' ->> 'set' end,
           case when n.is_node then d.facts -> 'chart' ->> 'line' end,
           case when n.is_node then d.facts -> 'chart' ->> 'scenario' end,
           case when n.is_node then d.facts ->> 'handClass' end,
           case when n.is_node then public.analysis_chosen_action(d.options, d.chosen) end
    from inserted d
    join public.analysis_hand_rows r on r.hand_id = d.hand_id and r.analysis_version = d.analysis_version
    cross join lateral (select public.analysis_is_node(d.street, d.source, d.grade, d.chosen, d.facts) as is_node) n
    on conflict (hand_id, analysis_version, ord) do nothing
    returning *
  ),
  prior as materialized (
    select x.hand_id, x.analysis_version, x.street, x.spot_key, x.chart_set, x.grade, x.source, x.node_line,
           x.chosen_action
    from public.analysis_leak_rows x
    where (x.hand_id, x.analysis_version) in (select distinct hand_id, analysis_version from inserted)
  ),
  -- Each new row with what the leak rows do not carry, and whether it is
  -- its hand's first in a group.
  f as (
    select i.*, d.scenario, d.reason, d.worst_flag, d.facing_bet, d.action, d.mdf, d.flags,
           i.grade is not null and not exists (
             select 1 from prior p where p.hand_id = i.hand_id and p.analysis_version = i.analysis_version
               and p.grade is not null) as first_graded,
           i.grade is not null and not exists (
             select 1 from prior p where p.hand_id = i.hand_id and p.analysis_version = i.analysis_version
               and p.grade is not null and p.spot_key = i.spot_key and p.chart_set = i.chart_set) as first_in_spot,
           (i.street = 'preflop' and i.source = 'chart' and i.grade is not null) and not exists (
             select 1 from prior p where p.hand_id = i.hand_id and p.analysis_version = i.analysis_version
               and p.street = 'preflop' and p.source = 'chart' and p.grade is not null) as first_chart,
           (i.node_line is not null and i.chosen_action is not null) and not exists (
             select 1 from prior p where p.hand_id = i.hand_id and p.analysis_version = i.analysis_version
               and p.node_line is not null and p.chosen_action is not null) as first_node
    from ins i
    join inserted d on d.hand_id = i.hand_id and d.analysis_version = i.analysis_version and d.ord = i.ord
  ),
  totals as (
    insert into public.analysis_leak_totals as t (
      owner_id, analysis_version, game_format, hero_position, pot_type, spot_key, chart_set, decisions, hands,
      non_perfect, mistakes, g_mistake, g_blunder, ev_loss_bb, ev_loss_pot, score_sum, score_sq)
    select owner_id, analysis_version, game_format, hero_position, pot_type, spot_key, chart_set, count(*),
           count(distinct hand_id) filter (where first_in_spot),
           count(*) filter (where grade <> 'perfect'),
           count(*) filter (where grade in ('inaccurate', 'mistake', 'blunder')),
           count(*) filter (where grade = 'mistake'), count(*) filter (where grade = 'blunder'),
           sum(ev_loss_bb), sum(ev_loss_pot), coalesce(sum(score), 0), coalesce(sum(score * score), 0)
    from f
    where grade is not null
    group by 1, 2, 3, 4, 5, 6, 7
    order by 1, 2, 3, 4, 5, 6, 7
    on conflict (owner_id, analysis_version, game_format, hero_position, pot_type, spot_key, chart_set)
    do update set decisions   = t.decisions + excluded.decisions,
                  hands       = t.hands + excluded.hands,
                  non_perfect = t.non_perfect + excluded.non_perfect,
                  mistakes    = t.mistakes + excluded.mistakes,
                  g_mistake   = t.g_mistake + excluded.g_mistake,
                  g_blunder   = t.g_blunder + excluded.g_blunder,
                  ev_loss_bb  = t.ev_loss_bb + excluded.ev_loss_bb,
                  ev_loss_pot = t.ev_loss_pot + excluded.ev_loss_pot,
                  score_sum   = t.score_sum + excluded.score_sum,
                  score_sq    = t.score_sq + excluded.score_sq
  ),
  stake_totals as (
    insert into public.analysis_leak_stake_totals as t (
      owner_id, analysis_version, site, currency, big_blind, spot_key, chart_set, decisions, hands,
      non_perfect, mistakes, g_mistake, g_blunder, ev_loss_bb, ev_loss_pot, score_sum, score_sq)
    select owner_id, analysis_version, site, currency, big_blind, spot_key, chart_set, count(*),
           count(distinct hand_id) filter (where first_in_spot),
           count(*) filter (where grade <> 'perfect'),
           count(*) filter (where grade in ('inaccurate', 'mistake', 'blunder')),
           count(*) filter (where grade = 'mistake'), count(*) filter (where grade = 'blunder'),
           sum(ev_loss_bb), sum(ev_loss_pot), coalesce(sum(score), 0), coalesce(sum(score * score), 0)
    from f
    where grade is not null
    group by 1, 2, 3, 4, 5, 6, 7
    order by 1, 2, 3, 4, 5, 6, 7
    on conflict on constraint analysis_leak_stake_totals_key
    do update set decisions   = t.decisions + excluded.decisions,
                  hands       = t.hands + excluded.hands,
                  non_perfect = t.non_perfect + excluded.non_perfect,
                  mistakes    = t.mistakes + excluded.mistakes,
                  g_mistake   = t.g_mistake + excluded.g_mistake,
                  g_blunder   = t.g_blunder + excluded.g_blunder,
                  ev_loss_bb  = t.ev_loss_bb + excluded.ev_loss_bb,
                  ev_loss_pot = t.ev_loss_pot + excluded.ev_loss_pot,
                  score_sum   = t.score_sum + excluded.score_sum,
                  score_sq    = t.score_sq + excluded.score_sq
  ),
  decs as (
    insert into public.analysis_overview_decisions as t (
      owner_id, analysis_version, game_format, hero_position, pot_type, street, scenario, status, reason, grade,
      worst_flag, decisions, facing, defended, mdf_sum, mdf_n, score_sum, score_n, ev_bb_sum, ev_bb_n, ev_pot_sum,
      ev_pot_n)
    select owner_id, analysis_version, game_format, hero_position, pot_type, street, scenario, status,
           coalesce(reason, ''), coalesce(grade, ''), coalesce(worst_flag, ''), count(*),
           count(*) filter (where facing_bet), count(*) filter (where facing_bet and action in ('call', 'raise')),
           coalesce(sum(mdf) filter (where facing_bet), 0), count(mdf) filter (where facing_bet),
           coalesce(sum(score), 0), count(score),
           sum(ev_loss_bb), count(*) filter (where not ev_bb_null),
           sum(ev_loss_pot), count(*) filter (where not ev_pot_null)
    from f
    group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11
    order by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11
    on conflict (owner_id, analysis_version, game_format, hero_position, pot_type, street, scenario, status, reason,
                 grade, worst_flag)
    do update set decisions  = t.decisions + excluded.decisions,
                  facing     = t.facing + excluded.facing,
                  defended   = t.defended + excluded.defended,
                  mdf_sum    = t.mdf_sum + excluded.mdf_sum,
                  mdf_n      = t.mdf_n + excluded.mdf_n,
                  score_sum  = t.score_sum + excluded.score_sum,
                  score_n    = t.score_n + excluded.score_n,
                  ev_bb_sum  = t.ev_bb_sum + excluded.ev_bb_sum,
                  ev_bb_n    = t.ev_bb_n + excluded.ev_bb_n,
                  ev_pot_sum = t.ev_pot_sum + excluded.ev_pot_sum,
                  ev_pot_n   = t.ev_pot_n + excluded.ev_pot_n
  ),
  flags as (
    insert into public.analysis_overview_flags as t (
      owner_id, analysis_version, game_format, hero_position, pot_type, street, code, severity, flags)
    select f.owner_id, f.analysis_version, f.game_format, f.hero_position, f.pot_type, f.street,
           fl ->> 'code', fl ->> 'severity', count(*)
    from f, jsonb_array_elements(f.flags) fl
    group by 1, 2, 3, 4, 5, 6, 7, 8
    order by 1, 2, 3, 4, 5, 6, 7, 8
    on conflict (owner_id, analysis_version, game_format, hero_position, pot_type, street, code, severity)
    do update set flags = t.flags + excluded.flags
  ),
  -- The breakdown's distinct hands: per hand and key, whether the hand is new
  -- there (any decision; a graded one).
  hk as (
    select f.owner_id, f.analysis_version, f.hand_id, f.game_format, f.hero_position, f.pot_type, k.kind, k.key,
           bool_or(f.grade is not null) as graded
    from f
    cross join lateral (values ('all', ''), ('street', f.street), ('scenario', f.scenario),
                               ('preflop', case when f.street = 'preflop' then f.scenario end)) k(kind, key)
    where k.key is not null
    group by 1, 2, 3, 4, 5, 6, 7, 8
  ),
  hk_new as (
    select hk.*,
           not exists (select 1 from prior p where p.hand_id = hk.hand_id and p.analysis_version = hk.analysis_version
                         and public.analysis_key_matches(hk.kind, hk.key, p.street, p.spot_key)) as new_any,
           hk.graded and not exists (
             select 1 from prior p where p.hand_id = hk.hand_id and p.analysis_version = hk.analysis_version
               and p.grade is not null and public.analysis_key_matches(hk.kind, hk.key, p.street, p.spot_key)) as new_graded
    from hk
  ),
  keys as (
    insert into public.analysis_overview_keys as t (
      owner_id, analysis_version, game_format, hero_position, pot_type, kind, key, hands, graded_hands)
    select owner_id, analysis_version, game_format, hero_position, pot_type, kind, key,
           count(*) filter (where new_any), count(*) filter (where new_graded)
    from hk_new
    where new_any or new_graded
    group by 1, 2, 3, 4, 5, 6, 7
    order by 1, 2, 3, 4, 5, 6, 7
    on conflict (owner_id, analysis_version, game_format, hero_position, pot_type, kind, key)
    do update set hands = t.hands + excluded.hands, graded_hands = t.graded_hands + excluded.graded_hands
  ),
  codes as (
    select f.hand_id, f.analysis_version, array_agg(distinct fl ->> 'code') as codes
    from f, jsonb_array_elements(f.flags) fl
    group by 1, 2
  ),
  per_hand as (
    select f.owner_id, f.hand_id, f.analysis_version,
           bit_or(public.analysis_street_bit(f.street))::smallint as streets,
           count(*) filter (where f.grade is not null) as graded,
           count(*) filter (where f.street = 'preflop' and f.source = 'chart' and f.grade is not null) as chart_graded,
           count(*) filter (where f.node_line is not null and f.chosen_action is not null) as node_decisions,
           count(*) filter (where f.grade is not null and f.grade <> 'perfect') as g_non_perfect,
           count(*) filter (where f.grade in ('inaccurate', 'mistake', 'blunder')) as g_mistakes,
           count(*) filter (where f.grade = 'mistake') as g_mistake,
           count(*) filter (where f.grade = 'blunder') as g_blunder,
           coalesce(sum(f.ev_loss_bb) filter (where f.grade is not null), 0) as g_ev_bb,
           coalesce(sum(f.ev_loss_pot) filter (where f.grade is not null), 0) as g_ev_pot,
           coalesce(sum(f.score) filter (where f.grade is not null), 0) as g_score_sum,
           coalesce(sum(f.score * f.score) filter (where f.grade is not null), 0) as g_score_sq,
           bool_or(f.first_graded) as first_graded, bool_or(f.first_chart) as first_chart,
           bool_or(f.first_node) as first_node
    from f
    group by f.owner_id, f.hand_id, f.analysis_version
  ),
  hand_rows as (
    update public.analysis_hand_rows t
       set streets        = t.streets | h.streets,
           flag_codes     = case when c.codes is null then t.flag_codes
                                 else array(select distinct x from unnest(t.flag_codes || c.codes) x order by x) end,
           graded         = t.graded + h.graded,
           chart_graded   = t.chart_graded + h.chart_graded,
           node_decisions = t.node_decisions + h.node_decisions,
           g_non_perfect  = t.g_non_perfect + h.g_non_perfect,
           g_mistakes     = t.g_mistakes + h.g_mistakes,
           g_mistake      = t.g_mistake + h.g_mistake,
           g_blunder      = t.g_blunder + h.g_blunder,
           g_ev_bb        = t.g_ev_bb + h.g_ev_bb,
           g_ev_pot       = t.g_ev_pot + h.g_ev_pot,
           g_score_sum    = t.g_score_sum + h.g_score_sum,
           g_score_sq     = t.g_score_sq + h.g_score_sq
      from per_hand h
      left join codes c on c.hand_id = h.hand_id and c.analysis_version = h.analysis_version
     where t.hand_id = h.hand_id and t.analysis_version = h.analysis_version
    returning t.owner_id, t.analysis_version, t.site, t.currency, t.currency_minor_units, t.small_blind,
              t.big_blind, h.first_graded, h.first_chart, h.first_node
  )
  insert into public.analysis_graded_sites as t (
    owner_id, analysis_version, site, currency, currency_minor_units, small_blind, big_blind, graded_hands,
    chart_hands, node_hands)
  select owner_id, analysis_version, site, currency, currency_minor_units, small_blind, big_blind,
         count(*) filter (where first_graded), count(*) filter (where first_chart), count(*) filter (where first_node)
  from hand_rows
  where first_graded or first_chart or first_node
  group by 1, 2, 3, 4, 5, 6, 7
  order by 1, 2, 3, 4, 5, 6, 7
  on conflict on constraint analysis_graded_sites_key
  do update set graded_hands = t.graded_hands + excluded.graded_hands,
                chart_hands  = t.chart_hands + excluded.chart_hands,
                node_hands   = t.node_hands + excluded.node_hands;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.analysis_leak_rows_on_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('analysis_leak_sums:' || o.owner_id::text, 0))
  from (select distinct owner_id from deleted order by 1) o;

  -- The leak rows carry their own groups: the hand may be gone already.
  with gone as (
    delete from public.analysis_leak_rows x
    using deleted d
    where x.hand_id = d.hand_id and x.analysis_version = d.analysis_version and x.ord = d.ord
    returning x.*
  ),
  -- The statement's hands' leak rows before it, and those it leaves.
  prior as materialized (
    select x.hand_id, x.analysis_version, x.ord, x.street, x.spot_key, x.chart_set, x.grade, x.source,
           x.node_line, x.chosen_action
    from public.analysis_leak_rows x
    where (x.hand_id, x.analysis_version) in (select distinct hand_id, analysis_version from deleted)
  ),
  remaining as materialized (
    select p.* from prior p
    where not exists (select 1 from deleted d
                      where d.hand_id = p.hand_id and d.analysis_version = p.analysis_version and d.ord = p.ord)
  ),
  -- Each row that goes, and whether it is its hand's last in a group.
  g as (
    select x.*, d.scenario, d.reason, d.worst_flag, d.facing_bet, d.action, d.mdf, d.flags,
           x.grade is not null and not exists (
             select 1 from remaining r where r.hand_id = x.hand_id and r.analysis_version = x.analysis_version
               and r.grade is not null) as last_graded,
           x.grade is not null and not exists (
             select 1 from remaining r where r.hand_id = x.hand_id and r.analysis_version = x.analysis_version
               and r.grade is not null and r.spot_key = x.spot_key and r.chart_set = x.chart_set) as last_in_spot,
           (x.street = 'preflop' and x.source = 'chart' and x.grade is not null) and not exists (
             select 1 from remaining r where r.hand_id = x.hand_id and r.analysis_version = x.analysis_version
               and r.street = 'preflop' and r.source = 'chart' and r.grade is not null) as last_chart,
           (x.node_line is not null and x.chosen_action is not null) and not exists (
             select 1 from remaining r where r.hand_id = x.hand_id and r.analysis_version = x.analysis_version
               and r.node_line is not null and r.chosen_action is not null) as last_node
    from gone x
    join deleted d on d.hand_id = x.hand_id and d.analysis_version = x.analysis_version and d.ord = x.ord
  ),
  -- Leak totals.
  ts as (
    select owner_id, analysis_version, game_format, hero_position, pot_type, spot_key, chart_set,
           count(*) as decisions, count(distinct hand_id) filter (where last_in_spot) as hands,
           count(*) filter (where grade <> 'perfect') as non_perfect,
           count(*) filter (where grade in ('inaccurate', 'mistake', 'blunder')) as mistakes,
           count(*) filter (where grade = 'mistake') as g_mistake, count(*) filter (where grade = 'blunder') as g_blunder,
           sum(ev_loss_bb) as ev_loss_bb, sum(ev_loss_pot) as ev_loss_pot,
           coalesce(sum(score), 0) as score_sum, coalesce(sum(score * score), 0) as score_sq
    from g
    where grade is not null
    group by 1, 2, 3, 4, 5, 6, 7
  ),
  ts_less as (
    update public.analysis_leak_totals t
       set decisions = t.decisions - s.decisions, hands = t.hands - s.hands, non_perfect = t.non_perfect - s.non_perfect,
           mistakes = t.mistakes - s.mistakes, g_mistake = t.g_mistake - s.g_mistake, g_blunder = t.g_blunder - s.g_blunder,
           ev_loss_bb = t.ev_loss_bb - s.ev_loss_bb, ev_loss_pot = t.ev_loss_pot - s.ev_loss_pot,
           score_sum = t.score_sum - s.score_sum, score_sq = t.score_sq - s.score_sq
      from ts s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.spot_key = s.spot_key
       and t.chart_set = s.chart_set and t.decisions > s.decisions
  ),
  ts_gone as (
    delete from public.analysis_leak_totals t
     using ts s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.spot_key = s.spot_key
       and t.chart_set = s.chart_set and t.decisions <= s.decisions
  ),
  -- The same per room and stake.
  sts as (
    select owner_id, analysis_version, site, currency, big_blind, spot_key, chart_set,
           count(*) as decisions, count(distinct hand_id) filter (where last_in_spot) as hands,
           count(*) filter (where grade <> 'perfect') as non_perfect,
           count(*) filter (where grade in ('inaccurate', 'mistake', 'blunder')) as mistakes,
           count(*) filter (where grade = 'mistake') as g_mistake, count(*) filter (where grade = 'blunder') as g_blunder,
           sum(ev_loss_bb) as ev_loss_bb, sum(ev_loss_pot) as ev_loss_pot,
           coalesce(sum(score), 0) as score_sum, coalesce(sum(score * score), 0) as score_sq
    from g
    where grade is not null
    group by 1, 2, 3, 4, 5, 6, 7
  ),
  sts_less as (
    update public.analysis_leak_stake_totals t
       set decisions = t.decisions - s.decisions, hands = t.hands - s.hands, non_perfect = t.non_perfect - s.non_perfect,
           mistakes = t.mistakes - s.mistakes, g_mistake = t.g_mistake - s.g_mistake, g_blunder = t.g_blunder - s.g_blunder,
           ev_loss_bb = t.ev_loss_bb - s.ev_loss_bb, ev_loss_pot = t.ev_loss_pot - s.ev_loss_pot,
           score_sum = t.score_sum - s.score_sum, score_sq = t.score_sq - s.score_sq
      from sts s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.site = s.site
       and t.currency = s.currency and t.big_blind is not distinct from s.big_blind and t.spot_key = s.spot_key
       and t.chart_set = s.chart_set and t.decisions > s.decisions
  ),
  sts_gone as (
    delete from public.analysis_leak_stake_totals t
     using sts s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.site = s.site
       and t.currency = s.currency and t.big_blind is not distinct from s.big_blind and t.spot_key = s.spot_key
       and t.chart_set = s.chart_set and t.decisions <= s.decisions
  ),
  -- The overview's decisions and flags.
  ds as (
    select owner_id, analysis_version, game_format, hero_position, pot_type, street, scenario, status,
           coalesce(reason, '') as reason, coalesce(grade, '') as grade, coalesce(worst_flag, '') as worst_flag,
           count(*) as decisions, count(*) filter (where facing_bet) as facing,
           count(*) filter (where facing_bet and action in ('call', 'raise')) as defended,
           coalesce(sum(mdf) filter (where facing_bet), 0) as mdf_sum, count(mdf) filter (where facing_bet) as mdf_n,
           coalesce(sum(score), 0) as score_sum, count(score) as score_n,
           sum(ev_loss_bb) as ev_bb_sum, count(*) filter (where not ev_bb_null) as ev_bb_n,
           sum(ev_loss_pot) as ev_pot_sum, count(*) filter (where not ev_pot_null) as ev_pot_n
    from g
    group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11
  ),
  ds_less as (
    update public.analysis_overview_decisions t
       set decisions = t.decisions - s.decisions, facing = t.facing - s.facing, defended = t.defended - s.defended,
           mdf_sum = t.mdf_sum - s.mdf_sum, mdf_n = t.mdf_n - s.mdf_n, score_sum = t.score_sum - s.score_sum,
           score_n = t.score_n - s.score_n, ev_bb_sum = t.ev_bb_sum - s.ev_bb_sum, ev_bb_n = t.ev_bb_n - s.ev_bb_n,
           ev_pot_sum = t.ev_pot_sum - s.ev_pot_sum, ev_pot_n = t.ev_pot_n - s.ev_pot_n
      from ds s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.street = s.street
       and t.scenario = s.scenario and t.status = s.status and t.reason = s.reason and t.grade = s.grade
       and t.worst_flag = s.worst_flag and t.decisions > s.decisions
  ),
  ds_gone as (
    delete from public.analysis_overview_decisions t
     using ds s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.street = s.street
       and t.scenario = s.scenario and t.status = s.status and t.reason = s.reason and t.grade = s.grade
       and t.worst_flag = s.worst_flag and t.decisions <= s.decisions
  ),
  fs as (
    select g.owner_id, g.analysis_version, g.game_format, g.hero_position, g.pot_type, g.street,
           fl ->> 'code' as code, fl ->> 'severity' as severity, count(*) as flags
    from g, jsonb_array_elements(g.flags) fl
    group by 1, 2, 3, 4, 5, 6, 7, 8
  ),
  fs_less as (
    update public.analysis_overview_flags t set flags = t.flags - s.flags
      from fs s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.street = s.street
       and t.code = s.code and t.severity = s.severity and t.flags > s.flags
  ),
  fs_gone as (
    delete from public.analysis_overview_flags t
     using fs s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.street = s.street
       and t.code = s.code and t.severity = s.severity and t.flags <= s.flags
  ),
  -- The breakdown's distinct hands.
  hk as (
    select g.owner_id, g.analysis_version, g.hand_id, g.game_format, g.hero_position, g.pot_type, k.kind, k.key,
           bool_or(g.grade is not null) as graded
    from g
    cross join lateral (values ('all', ''), ('street', g.street), ('scenario', g.scenario),
                               ('preflop', case when g.street = 'preflop' then g.scenario end)) k(kind, key)
    where k.key is not null
    group by 1, 2, 3, 4, 5, 6, 7, 8
  ),
  ks as (
    select owner_id, analysis_version, game_format, hero_position, pot_type, kind, key,
           count(*) filter (where l.lost_any) as hands, count(*) filter (where l.lost_graded) as graded_hands
    from hk
    cross join lateral (
      select not exists (select 1 from remaining r where r.hand_id = hk.hand_id and r.analysis_version = hk.analysis_version
                           and public.analysis_key_matches(hk.kind, hk.key, r.street, r.spot_key)) as lost_any,
             hk.graded and not exists (
               select 1 from remaining r where r.hand_id = hk.hand_id and r.analysis_version = hk.analysis_version
                 and r.grade is not null and public.analysis_key_matches(hk.kind, hk.key, r.street, r.spot_key)) as lost_graded
    ) l
    group by 1, 2, 3, 4, 5, 6, 7
  ),
  ks_less as (
    update public.analysis_overview_keys t
       set hands = t.hands - s.hands, graded_hands = t.graded_hands - s.graded_hands
      from ks s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.kind = s.kind and t.key = s.key
       and t.hands > s.hands
  ),
  ks_gone as (
    delete from public.analysis_overview_keys t
     using ks s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.game_format = s.game_format
       and t.hero_position = s.hero_position and t.pot_type = s.pot_type and t.kind = s.kind and t.key = s.key
       and t.hands <= s.hands
  ),
  -- Per hand: the hand row's sums (when the analysis row stays: a prune
  -- removes the hand row next) and the room / stake counts.
  per_hand as (
    select g.owner_id, g.hand_id, g.analysis_version,
           -- the hand's room and stake, from its own leak rows
           g.site, g.currency, g.currency_minor_units, g.small_blind, g.big_blind,
           count(*) filter (where g.grade is not null) as graded,
           count(*) filter (where g.street = 'preflop' and g.source = 'chart' and g.grade is not null) as chart_graded,
           count(*) filter (where g.node_line is not null and g.chosen_action is not null) as node_decisions,
           count(*) filter (where g.grade is not null and g.grade <> 'perfect') as g_non_perfect,
           count(*) filter (where g.grade in ('inaccurate', 'mistake', 'blunder')) as g_mistakes,
           count(*) filter (where g.grade = 'mistake') as g_mistake,
           count(*) filter (where g.grade = 'blunder') as g_blunder,
           coalesce(sum(g.ev_loss_bb) filter (where g.grade is not null), 0) as g_ev_bb,
           coalesce(sum(g.ev_loss_pot) filter (where g.grade is not null), 0) as g_ev_pot,
           coalesce(sum(g.score) filter (where g.grade is not null), 0) as g_score_sum,
           coalesce(sum(g.score * g.score) filter (where g.grade is not null), 0) as g_score_sq,
           bool_or(g.last_graded) as last_graded, bool_or(g.last_chart) as last_chart, bool_or(g.last_node) as last_node
    from g
    group by 1, 2, 3, 4, 5, 6, 7, 8
  ),
  hand_rows as (
    update public.analysis_hand_rows t
       set graded         = t.graded - h.graded,
           chart_graded   = t.chart_graded - h.chart_graded,
           node_decisions = t.node_decisions - h.node_decisions,
           g_non_perfect  = t.g_non_perfect - h.g_non_perfect,
           g_mistakes     = t.g_mistakes - h.g_mistakes,
           g_mistake      = t.g_mistake - h.g_mistake,
           g_blunder      = t.g_blunder - h.g_blunder,
           g_ev_bb        = t.g_ev_bb - h.g_ev_bb,
           g_ev_pot       = t.g_ev_pot - h.g_ev_pot,
           g_score_sum    = t.g_score_sum - h.g_score_sum,
           g_score_sq     = t.g_score_sq - h.g_score_sq
      from per_hand h
     where t.hand_id = h.hand_id and t.analysis_version = h.analysis_version
       and exists (select 1 from public.hand_analysis a
                   where a.hand_id = h.hand_id and a.analysis_version = h.analysis_version)
  ),
  ss as (
    select h.owner_id, h.analysis_version, h.site, h.currency, h.currency_minor_units, h.small_blind, h.big_blind,
           count(*) filter (where h.last_graded) as graded_hands, count(*) filter (where h.last_chart) as chart_hands,
           count(*) filter (where h.last_node) as node_hands
    from per_hand h
    where h.last_graded or h.last_chart or h.last_node
    group by 1, 2, 3, 4, 5, 6, 7
  ),
  ss_less as (
    update public.analysis_graded_sites t
       set graded_hands = t.graded_hands - s.graded_hands, chart_hands = t.chart_hands - s.chart_hands,
           node_hands = t.node_hands - s.node_hands
      from ss s
     where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.site = s.site
       and t.currency = s.currency and t.currency_minor_units = s.currency_minor_units
       and t.small_blind is not distinct from s.small_blind and t.big_blind is not distinct from s.big_blind
       and t.graded_hands > s.graded_hands
  )
  delete from public.analysis_graded_sites t
   using ss s
   where t.owner_id = s.owner_id and t.analysis_version = s.analysis_version and t.site = s.site
     and t.currency = s.currency and t.currency_minor_units = s.currency_minor_units
     and t.small_blind is not distinct from s.small_blind and t.big_blind is not distinct from s.big_blind
     and t.graded_hands <= s.graded_hands;

  -- Streets and flag codes of a hand that keeps its analysis row, again
  -- from what is left (only when decisions go without their hand).
  update public.analysis_hand_rows t
     set streets = coalesce(x.streets, 0), flag_codes = coalesce(x.codes, '{}')
    from (select distinct hand_id, analysis_version from deleted) h
    cross join lateral (
      select bit_or(public.analysis_street_bit(d.street))::smallint as streets,
             (select array_agg(distinct fl ->> 'code' order by fl ->> 'code')
              from public.decision_analysis d2, jsonb_array_elements(d2.flags) fl
              where d2.hand_id = h.hand_id and d2.analysis_version = h.analysis_version) as codes
      from public.decision_analysis d
      where d.hand_id = h.hand_id and d.analysis_version = h.analysis_version) x
   where t.hand_id = h.hand_id and t.analysis_version = h.analysis_version
     and exists (select 1 from public.hand_analysis a
                 where a.hand_id = h.hand_id and a.analysis_version = h.analysis_version);

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.analysis_leak_summaries_rebuild(p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET enable_nestloop TO 'off'
AS $function$
declare
  v_rows integer;
begin
  if p_owner is null then
    raise exception 'analysis_leak_summaries_rebuild needs an owner.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('analysis_leak_sums:' || p_owner::text, 0));

  delete from public.analysis_hand_rows where owner_id = p_owner;
  delete from public.analysis_month_hands where owner_id = p_owner;
  delete from public.analysis_leak_rows where owner_id = p_owner;
  delete from public.analysis_leak_totals where owner_id = p_owner;
  delete from public.analysis_leak_stake_totals where owner_id = p_owner;
  delete from public.analysis_overview_hands where owner_id = p_owner;
  delete from public.analysis_overview_decisions where owner_id = p_owner;
  delete from public.analysis_overview_flags where owner_id = p_owner;
  delete from public.analysis_overview_keys where owner_id = p_owner;
  delete from public.analysis_graded_sites where owner_id = p_owner;

  -- Hand rows, with what their decisions add up to.
  insert into public.analysis_hand_rows (
    hand_id, analysis_version, owner_id, played_at, site, game_format, currency, currency_minor_units,
    small_blind, big_blind, hero_position, hero_profit, pot_type, status, reason, grade, score, ev_loss_bb,
    ev_loss_pot, flag_count, worst_flag, approximations, streets, flag_codes, graded, chart_graded,
    node_decisions, g_non_perfect, g_mistakes, g_mistake, g_blunder, g_ev_bb, g_ev_pot, g_score_sum, g_score_sq)
  with d as materialized (
    select d.hand_id, d.analysis_version,
           bit_or(public.analysis_street_bit(d.street))::smallint as streets,
           count(*) filter (where d.grade is not null) as graded,
           count(*) filter (where d.street = 'preflop' and d.source = 'chart' and d.grade is not null) as chart_graded,
           count(*) filter (where public.analysis_is_node(d.street, d.source, d.grade, d.chosen, d.facts)
                              and public.analysis_chosen_action(d.options, d.chosen) is not null) as node_decisions,
           count(*) filter (where d.grade <> 'perfect') as g_non_perfect,
           count(*) filter (where d.grade in ('inaccurate', 'mistake', 'blunder')) as g_mistakes,
           count(*) filter (where d.grade = 'mistake') as g_mistake,
           count(*) filter (where d.grade = 'blunder') as g_blunder,
           coalesce(sum(coalesce(d.ev_loss_bb, 0)) filter (where d.grade is not null), 0) as g_ev_bb,
           coalesce(sum(coalesce(d.ev_loss_pot, 0)) filter (where d.grade is not null), 0) as g_ev_pot,
           coalesce(sum(d.score) filter (where d.grade is not null), 0) as g_score_sum,
           coalesce(sum(d.score * d.score) filter (where d.grade is not null), 0) as g_score_sq
    from public.decision_analysis d
    where d.owner_id = p_owner
    group by 1, 2
  ),
  c as materialized (
    select d.hand_id, d.analysis_version, array_agg(distinct fl ->> 'code' order by fl ->> 'code') as codes
    from public.decision_analysis d, jsonb_array_elements(d.flags) fl
    where d.owner_id = p_owner
    group by 1, 2
  )
  select a.hand_id, a.analysis_version, a.owner_id, h.played_at, h.site, h.game_format::text, h.currency,
         h.currency_minor_units, h.small_blind, h.big_blind, h.hero_position, h.hero_profit, a.pot_type, a.status,
         a.reason, a.grade, a.score, a.ev_loss_bb, a.ev_loss_pot, a.flag_count, a.worst_flag, a.approximations,
         coalesce(d.streets, 0), coalesce(c.codes, '{}'), coalesce(d.graded, 0), coalesce(d.chart_graded, 0),
         coalesce(d.node_decisions, 0), coalesce(d.g_non_perfect, 0), coalesce(d.g_mistakes, 0),
         coalesce(d.g_mistake, 0), coalesce(d.g_blunder, 0), coalesce(d.g_ev_bb, 0), coalesce(d.g_ev_pot, 0),
         coalesce(d.g_score_sum, 0), coalesce(d.g_score_sq, 0)
  from public.hand_analysis a
  join public.hands h on h.id = a.hand_id and h.owner_id = a.owner_id
  left join d on d.hand_id = a.hand_id and d.analysis_version = a.analysis_version
  left join c on c.hand_id = a.hand_id and c.analysis_version = a.analysis_version
  where a.owner_id = p_owner;

  insert into public.analysis_month_hands (owner_id, analysis_version, month, hands)
  select p_owner, analysis_version, public.analysis_month_of(played_at), count(*)
  from public.analysis_hand_rows where owner_id = p_owner
  group by 2, 3
  union all
  select p_owner, '', month, count(*)
  from (select distinct on (hand_id) hand_id, public.analysis_month_of(played_at) as month
        from public.analysis_hand_rows where owner_id = p_owner order by hand_id) z
  group by 3;

  insert into public.analysis_overview_hands (
    owner_id, analysis_version, game_format, hero_position, pot_type, status, reason, grade, flagged,
    approximations, hands)
  select owner_id, analysis_version, game_format, coalesce(hero_position, ''), coalesce(pot_type, ''), status,
         coalesce(reason, ''), coalesce(grade, ''), flag_count > 0, approximations, count(*)
  from public.analysis_hand_rows where owner_id = p_owner
  group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10;

  -- Leak rows: every decision.
  insert into public.analysis_leak_rows (
    hand_id, analysis_version, ord, owner_id, action_index, played_at, day, site, game_format, currency, currency_minor_units, small_blind,
    big_blind, hero_position, pot_type, street, status, source, spot_key, chart_set, grade, score, ev_loss_bb,
    ev_loss_pot, ev_bb_null, ev_pot_null, node_set, node_line, node_scenario, hand_class, chosen_action)
  select d.hand_id, d.analysis_version, d.ord, d.owner_id, d.action_index, r.played_at,
         coalesce((r.played_at at time zone 'UTC')::date, '-infinity'::date),
         r.site, r.game_format, r.currency, r.currency_minor_units, r.small_blind, r.big_blind, coalesce(r.hero_position, ''), coalesce(r.pot_type, ''),
         d.street, d.status, d.source,
         public.analysis_leak_spot_key(d.street, d.scenario, d.source, d.facts, r.hero_position, d.action, d.options),
         public.analysis_leak_chart_set(d.source, d.facts),
         d.grade, d.score, coalesce(d.ev_loss_bb, 0), coalesce(d.ev_loss_pot, 0),
         d.ev_loss_bb is null, d.ev_loss_pot is null,
         case when n.is_node then d.facts -> 'chart' ->> 'set' end,
         case when n.is_node then d.facts -> 'chart' ->> 'line' end,
         case when n.is_node then d.facts -> 'chart' ->> 'scenario' end,
         case when n.is_node then d.facts ->> 'handClass' end,
         case when n.is_node then public.analysis_chosen_action(d.options, d.chosen) end
  from public.decision_analysis d
  join public.analysis_hand_rows r on r.hand_id = d.hand_id and r.analysis_version = d.analysis_version
  cross join lateral (select public.analysis_is_node(d.street, d.source, d.grade, d.chosen, d.facts) as is_node) n
  where d.owner_id = p_owner;
  get diagnostics v_rows = row_count;

  insert into public.analysis_leak_totals (
    owner_id, analysis_version, game_format, hero_position, pot_type, spot_key, chart_set, decisions, hands,
    non_perfect, mistakes, g_mistake, g_blunder, ev_loss_bb, ev_loss_pot, score_sum, score_sq)
  select owner_id, analysis_version, game_format, hero_position, pot_type, spot_key, chart_set, count(*),
         count(distinct hand_id), count(*) filter (where grade <> 'perfect'),
         count(*) filter (where grade in ('inaccurate', 'mistake', 'blunder')),
         count(*) filter (where grade = 'mistake'), count(*) filter (where grade = 'blunder'),
         sum(ev_loss_bb), sum(ev_loss_pot), coalesce(sum(score), 0), coalesce(sum(score * score), 0)
  from public.analysis_leak_rows
  where owner_id = p_owner and grade is not null
  group by 1, 2, 3, 4, 5, 6, 7;

  insert into public.analysis_leak_stake_totals (
    owner_id, analysis_version, site, currency, big_blind, spot_key, chart_set, decisions, hands,
    non_perfect, mistakes, g_mistake, g_blunder, ev_loss_bb, ev_loss_pot, score_sum, score_sq)
  select owner_id, analysis_version, site, currency, big_blind, spot_key, chart_set, count(*),
         count(distinct hand_id), count(*) filter (where grade <> 'perfect'),
         count(*) filter (where grade in ('inaccurate', 'mistake', 'blunder')),
         count(*) filter (where grade = 'mistake'), count(*) filter (where grade = 'blunder'),
         sum(ev_loss_bb), sum(ev_loss_pot), coalesce(sum(score), 0), coalesce(sum(score * score), 0)
  from public.analysis_leak_rows
  where owner_id = p_owner and grade is not null
  group by 1, 2, 3, 4, 5, 6, 7;

  insert into public.analysis_overview_decisions (
    owner_id, analysis_version, game_format, hero_position, pot_type, street, scenario, status, reason, grade,
    worst_flag, decisions, facing, defended, mdf_sum, mdf_n, score_sum, score_n, ev_bb_sum, ev_bb_n, ev_pot_sum,
    ev_pot_n)
  select x.owner_id, x.analysis_version, x.game_format, x.hero_position, x.pot_type, d.street, d.scenario, d.status,
         coalesce(d.reason, ''), coalesce(d.grade, ''), coalesce(d.worst_flag, ''), count(*),
         count(*) filter (where d.facing_bet), count(*) filter (where d.facing_bet and d.action in ('call', 'raise')),
         coalesce(sum(d.mdf) filter (where d.facing_bet), 0), count(d.mdf) filter (where d.facing_bet),
         coalesce(sum(d.score), 0), count(d.score),
         sum(x.ev_loss_bb), count(*) filter (where not x.ev_bb_null),
         sum(x.ev_loss_pot), count(*) filter (where not x.ev_pot_null)
  from public.analysis_leak_rows x
  join public.decision_analysis d on d.hand_id = x.hand_id and d.analysis_version = x.analysis_version and d.ord = x.ord
  where x.owner_id = p_owner
  group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11;

  insert into public.analysis_overview_flags (
    owner_id, analysis_version, game_format, hero_position, pot_type, street, code, severity, flags)
  select x.owner_id, x.analysis_version, x.game_format, x.hero_position, x.pot_type, x.street,
         fl ->> 'code', fl ->> 'severity', count(*)
  from public.analysis_leak_rows x
  join public.decision_analysis d on d.hand_id = x.hand_id and d.analysis_version = x.analysis_version and d.ord = x.ord
  cross join lateral jsonb_array_elements(d.flags) fl
  where x.owner_id = p_owner
  group by 1, 2, 3, 4, 5, 6, 7, 8;

  insert into public.analysis_overview_keys (
    owner_id, analysis_version, game_format, hero_position, pot_type, kind, key, hands, graded_hands)
  select x.owner_id, x.analysis_version, x.game_format, x.hero_position, x.pot_type, k.kind, k.key,
         count(distinct x.hand_id), count(distinct x.hand_id) filter (where x.grade is not null)
  from public.analysis_leak_rows x
  cross join lateral (values ('all', ''), ('street', x.street), ('scenario', split_part(x.spot_key, '|', 2)),
                             ('preflop', case when x.street = 'preflop' then split_part(x.spot_key, '|', 2) end)) k(kind, key)
  where x.owner_id = p_owner and k.key is not null
  group by 1, 2, 3, 4, 5, 6, 7;

  insert into public.analysis_graded_sites (
    owner_id, analysis_version, site, currency, currency_minor_units, small_blind, big_blind, graded_hands,
    chart_hands, node_hands)
  select owner_id, analysis_version, site, currency, currency_minor_units, small_blind, big_blind,
         count(*) filter (where graded > 0), count(*) filter (where chart_graded > 0),
         count(*) filter (where node_decisions > 0)
  from public.analysis_hand_rows
  where owner_id = p_owner and graded > 0
  group by 1, 2, 3, 4, 5, 6, 7;

  return jsonb_build_object('rows', v_rows);
end;
$function$;

CREATE OR REPLACE FUNCTION public.hand_wipe_finish(p_owner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if exists (select 1 from public.hands h where h.owner_id = p_owner) then
    perform public.library_counts_rebuild(p_owner);
    perform public.report_summaries_rebuild(p_owner);
    perform public.analysis_leak_summaries_rebuild(p_owner);
    perform public.preflop_decision_rows_rebuild(p_owner);
    perform public.pool_rollups_rebuild(p_owner);
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report_summaries:' || p_owner::text, 0));
  delete from public.library_hand_counts where owner_id = p_owner;
  delete from public.library_hero_counts where owner_id = p_owner;
  delete from public.library_counts_stale where owner_id = p_owner;
  delete from public.hero_rollups where owner_id = p_owner;
  delete from public.hero_report_rows where owner_id = p_owner;
  delete from public.player_stats where owner_id = p_owner;
  perform pg_advisory_xact_lock(hashtextextended('analysis_leak_sums:' || p_owner::text, 0));
  delete from public.analysis_hand_rows where owner_id = p_owner;
  delete from public.analysis_month_hands where owner_id = p_owner;
  delete from public.analysis_leak_rows where owner_id = p_owner;
  delete from public.analysis_leak_totals where owner_id = p_owner;
  delete from public.analysis_leak_stake_totals where owner_id = p_owner;
  delete from public.analysis_overview_hands where owner_id = p_owner;
  delete from public.analysis_overview_decisions where owner_id = p_owner;
  delete from public.analysis_overview_flags where owner_id = p_owner;
  delete from public.analysis_overview_keys where owner_id = p_owner;
  delete from public.analysis_graded_sites where owner_id = p_owner;
  perform pg_advisory_xact_lock(hashtextextended('preflop_decisions:' || p_owner::text, 0));
  delete from public.preflop_decision_rows where owner_id = p_owner;
  delete from public.preflop_decision_totals where owner_id = p_owner;
  perform public.pool_lock(array[p_owner]);
  delete from public.pool_player_stats where owner_id = p_owner;
  delete from public.pool_players where owner_id = p_owner;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 2. The tables and their helper
-- ---------------------------------------------------------------------------

drop function public.analysis_trend_matches(text, text, text, text, text);
drop table public.analysis_trend_days;
drop table public.analysis_node_totals;

delete from public.account_data_inventory
 where name in ('public.analysis_trend_days', 'public.analysis_node_totals');

commit;
