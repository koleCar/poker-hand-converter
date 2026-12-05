-- All-in or Fold tables for the admin page (/admin/aof): GGPoker's AoF
-- Hold'em (4-max, 8bb), docs/AOF-DATA.md (`rail-aof/1`).
--
-- One row per document: a table set (`kind = 'table'`: every spot's strategy
-- and EVs, from GTO Wizard or Rail's solver) or a rewards summary
-- (`kind = 'rewards'`: what GG's jackpots, rakeback and leaderboards pay over
-- a number of hands). `data` is the whole JSON document; `id` and `label` are
-- its own.
--
-- Admins only, for now: RLS on, one select policy for signed-in callers that
-- `public.is_admin()` lets through (a member, a moderator, a banned admin and
-- anon read nothing). No client writes, admins included: documents go in with
-- SQL as the service role, an upsert per document printed by
-- `tests/scripts/aof/to-sql.mjs`.

begin;

create table public.aof_tables (
  id         text primary key,
  kind       text not null check (kind in ('table', 'rewards')),
  label      text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

comment on table public.aof_tables is
  'All-in or Fold (docs/AOF-DATA.md): table sets (rail-aof/1) and rewards summaries (rail-aof-rewards/1), one '
  'JSON document per row. Admins read them on /admin/aof; written only with SQL as the service role.';

alter table public.aof_tables enable row level security;

-- Grants: signed-in callers may select (the policy keeps it to admins); anon
-- has nothing, and nobody writes through the API.
revoke all on public.aof_tables from public, anon, authenticated;
grant select on public.aof_tables to authenticated;

-- `(select …)`: one InitPlan per statement, not a call per row.
create policy aof_tables_admin_read on public.aof_tables
  for select to authenticated
  using ((select public.is_admin()));

commit;
