-- Drop four Analysis readers that nothing calls (owner, 2026-12-04).
--
-- `analysis_breakdown`, `analysis_node_actions`, `analysis_node_hands` and
-- `analysis_trend` fed the first Analysis screens (the overview's breakdown,
-- Reports, Progress). The redesigned Analysis reads other readers, and the
-- 2026-12-03 dead-code pass removed the last client wrappers
-- (`fetchAnalysisBreakdown`, `fetchNodeActions`, `fetchNodeHands`,
-- `fetchTrend`), which nothing imported any more. No desktop app release ever
-- called them (app-v0.1.0 to app-v0.19.0 checked), and neither does the web on
-- main.
--
-- Each goes with its `_scan` copy (20270825090000: the previous body, kept for
-- the filters the summed path does not cover, and called only by its reader)
-- and with its `entitlement_gates` row: 8 rows, all `analysis`.
--
-- Left in place: `analysis_trend_matches` (the leak-row delete trigger calls
-- it) and the sum tables `analysis_node_totals` and `analysis_trend_days`. The
-- leak-row triggers, `analysis_leak_summaries_rebuild` and `hand_wipe_finish`
-- still write those two tables, although nothing reads them now.

begin;

delete from public.entitlement_gates
where function_sig in (
  'public.analysis_breakdown(jsonb,text)',
  'public.analysis_breakdown_scan(jsonb,text)',
  'public.analysis_node_actions(jsonb)',
  'public.analysis_node_actions_scan(jsonb)',
  'public.analysis_node_hands(jsonb,text[],text,boolean,text,integer,integer)',
  'public.analysis_node_hands_scan(jsonb,text[],text,boolean,text,integer,integer)',
  'public.analysis_trend(jsonb,text,text,integer)',
  'public.analysis_trend_scan(jsonb,text,text,integer)'
);

drop function public.analysis_breakdown(jsonb, text);
drop function public.analysis_breakdown_scan(jsonb, text);
drop function public.analysis_node_actions(jsonb);
drop function public.analysis_node_actions_scan(jsonb);
drop function public.analysis_node_hands(jsonb, text[], text, boolean, text, integer, integer);
drop function public.analysis_node_hands_scan(jsonb, text[], text, boolean, text, integer, integer);
drop function public.analysis_trend(jsonb, text, text, integer);
drop function public.analysis_trend_scan(jsonb, text, text, integer);

commit;
