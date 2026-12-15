-- ============================================================================
-- Reports' statistics filter to their hands on the web (2026-12-15, the
-- owner: "a click on a stat in Reports filters to the hands of the number
-- shown").
-- ============================================================================
--
-- A cell of Reports' statistics, clicked, adds the statistic's hands to the
-- filter: those where the hero had its chance (its denominator's counter,
-- the sample the cell shows) or took it (its numerator's). The shared
-- screen sends them as one more group of the builder's hero actions, each
-- counter as `c:` and its key (`c:rfi_opp`, `c:three_bet`) - the desktop
-- store reads the same names (`hand_list::COUNTER_ACT_PREFIX`).
--
-- `library_act_sql` learns those names here: one of the hero's counters, a
-- column of `hand_stats` (the app's `rail_stats` counters, all 90 of them),
-- above 0. Any other `c:` name is null and narrows nothing, as an unknown
-- action always did. The actions it knew stay as they were.

create or replace function public.library_act_sql(p_name text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  -- The app's `hand_list::ACTS` over the hero's statistics row (`hs`), and
  -- one of the hero's counters by its key (`c:rfi_opp`).
  select case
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
  'One of the filter builder''s hero actions as a predicate over the hero''s hand_stats row hs (the app''s hand_list::ACTS), or one of the hero''s counters as c:<key> (Reports'' statistics, 2026-12-15); null for an unknown name.';

revoke all on function public.library_act_sql(text) from public, anon;
grant execute on function public.library_act_sql(text) to authenticated;
