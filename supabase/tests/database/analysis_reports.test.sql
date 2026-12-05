-- pgTAP: hand analysis, phase A3 -- `20270111090000_analysis_reports.sql`.
--
-- That migration added the node reports `analysis_node_actions` and
-- `analysis_node_hands` and their helper `analysis_chosen_action`. The reports
-- were dropped in 20271204090000 (nothing called them); the helper stays, as
-- the leak rows' writers still name the chosen action with it. What has to
-- hold:
--
--   * the security model is unchanged: no table grant moved, the helper is
--     invoker with an empty search_path, executable by `authenticated` and not
--     by `anon`;
--   * the shove is named `allin`, as the charts name it.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(9);

-- -------------------------------------------------------------- grants --

select is(
  (select count(*)::int from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('hand_analysis', 'decision_analysis')
     and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
  0, 'still no client write grant on either table');
select ok(
  (select bool_and(not p.prosecdef) from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = 'analysis_chosen_action'),
  'the helper is security invoker');
select ok(
  (select bool_and(coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=""%')
   from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = 'analysis_chosen_action'),
  '... and pins an empty search_path');
select ok(has_function_privilege('authenticated', 'public.analysis_chosen_action(jsonb, integer)', 'execute'),
  'the helper is executable by authenticated (invoker readers call it as their caller)');
select ok(not has_function_privilege('anon', 'public.analysis_chosen_action(jsonb, integer)', 'execute'),
  '... and not by anon');

-- ------------------------------------------------------------- helper --

select is(public.analysis_chosen_action('[{"action":"fold"},{"action":"raise","allIn":true}]', 1), 'allin',
  'a stored shove reads as the charts'' allin');
select is(public.analysis_chosen_action('[{"action":"fold"},{"action":"raise","sizeBb":2.5}]', 1), 'raise',
  '... a sized raise as raise');
select is(public.analysis_chosen_action('[{"action":"fold"}]', 3), null, 'an index past the options is no action');
select is(public.analysis_chosen_action('[]', null), null, '... and so is no choice');

select * from finish();
rollback;
