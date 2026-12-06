-- pgTAP: the All-in or Fold tables (`20271205090000_aof_tables.sql`,
-- docs/AOF-DATA.md).
--
--   * the table is sealed: RLS on, anon has no grant at all, signed-in
--     callers only select;
--   * the service role's upsert (tests/scripts/aof/to-sql.mjs) is idempotent;
--   * an admin reads every document; a member, a moderator, a banned admin
--     and anon read nothing (approved Pro accounts: aof_access.test.sql);
--   * nobody writes through the API, admins included.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(25);

insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-00000000a0f1', 'aof.admin@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0f2', 'aof.member@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0f3', 'aof.mod@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0f4', 'aof.banned@example.com', now(), now());
update public.profiles set username = 'aof_admin', role = 'admin' where id = '00000000-0000-0000-0000-00000000a0f1';
update public.profiles set username = 'aof_member' where id = '00000000-0000-0000-0000-00000000a0f2';
update public.profiles set username = 'aof_mod', role = 'moderator' where id = '00000000-0000-0000-0000-00000000a0f3';
update public.profiles set username = 'aof_banned', role = 'admin', banned_until = now() + interval '1 day'
 where id = '00000000-0000-0000-0000-00000000a0f4';

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;
create function pg_temp.act_as_anon() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
end;
$$;
grant execute on function pg_temp.act_as(uuid), pg_temp.act_as_anon() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- The table and its grants
-- ---------------------------------------------------------------------------

select has_table('public', 'aof_tables', 'public.aof_tables exists');
select ok((select c.relrowsecurity from pg_class c where c.oid = 'public.aof_tables'::regclass), 'RLS is on');
select ok(
  not has_table_privilege('anon', 'public.aof_tables', 'select')
  and not has_table_privilege('anon', 'public.aof_tables', 'insert')
  and not has_table_privilege('anon', 'public.aof_tables', 'update')
  and not has_table_privilege('anon', 'public.aof_tables', 'delete'),
  'anon has no grant on it');
select ok(
  has_table_privilege('authenticated', 'public.aof_tables', 'select')
  and not has_table_privilege('authenticated', 'public.aof_tables', 'insert')
  and not has_table_privilege('authenticated', 'public.aof_tables', 'update')
  and not has_table_privilege('authenticated', 'public.aof_tables', 'delete')
  and not has_table_privilege('authenticated', 'public.aof_tables', 'truncate'),
  'signed-in callers may only select');
select is(
  (select array_agg(p.policyname::text order by 1) from pg_policies p
    where p.schemaname = 'public' and p.tablename = 'aof_tables'),
  array['aof_tables_read'],
  'one policy, the read has_aof_access lets through (admins and approved Pro: aof_access.test.sql)');

-- ---------------------------------------------------------------------------
-- The service role's upsert (as tests/scripts/aof/to-sql.mjs prints it)
-- ---------------------------------------------------------------------------

insert into public.aof_tables (id, kind, label, data) values
  ('test-4max-8bb', 'table', 'Test 4-max 8bb',
   '{"format": "rail-aof/1", "id": "test-4max-8bb", "label": "Test 4-max 8bb", "nodes": []}'::jsonb),
  ('test-rewards', 'rewards', 'Test rewards',
   '{"format": "rail-aof-rewards/1", "id": "test-rewards", "label": "Test rewards", "horizons": []}'::jsonb)
on conflict (id) do update
  set kind = excluded.kind, label = excluded.label, data = excluded.data, updated_at = now();

insert into public.aof_tables (id, kind, label, data) values
  ('test-4max-8bb', 'table', 'Test 4-max 8bb, again',
   '{"format": "rail-aof/1", "id": "test-4max-8bb", "label": "Test 4-max 8bb, again", "nodes": []}'::jsonb)
on conflict (id) do update
  set kind = excluded.kind, label = excluded.label, data = excluded.data, updated_at = now();

select is((select count(*) from public.aof_tables where id like 'test-%'), 2::bigint,
  'the upsert is idempotent: one row per document');
select is((select label from public.aof_tables where id = 'test-4max-8bb'), 'Test 4-max 8bb, again',
  '... and a second load replaces the label');
select is((select data ->> 'label' from public.aof_tables where id = 'test-4max-8bb'), 'Test 4-max 8bb, again',
  '... and the document');
select throws_ok(
  $$insert into public.aof_tables (id, kind, label, data) values ('test-chart', 'chart', 'x', '{}')$$,
  '23514', null, 'kind is table or rewards');

-- ---------------------------------------------------------------------------
-- Read nothing: a member, a moderator, a banned admin, anon
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0f2');
select is((select count(*) from public.aof_tables), 0::bigint, 'a member reads nothing');
select throws_ok(
  $$insert into public.aof_tables (id, kind, label, data) values ('member-set', 'table', 'x', '{}')$$,
  '42501', null, '... and cannot insert');
select throws_ok($$update public.aof_tables set label = 'x'$$, '42501', null, '... nor update');
select throws_ok($$delete from public.aof_tables$$, '42501', null, '... nor delete');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0f3');
select is((select count(*) from public.aof_tables), 0::bigint, 'a moderator is no admin: reads nothing');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0f4');
select is((select count(*) from public.aof_tables), 0::bigint, 'a banned admin reads nothing');

select pg_temp.act_as_anon();
select throws_ok($$select count(*) from public.aof_tables$$, '42501', null, 'anon cannot read it at all');
select throws_ok(
  $$insert into public.aof_tables (id, kind, label, data) values ('anon-set', 'table', 'x', '{}')$$,
  '42501', null, '... nor insert');

-- ---------------------------------------------------------------------------
-- An admin reads, and writes nothing either
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0f1');
select is(
  (select array_agg(id order by id) from public.aof_tables where id like 'test-%'),
  array['test-4max-8bb', 'test-rewards'],
  'an admin reads every document');
select is(
  (select array_agg(kind order by id) from public.aof_tables where id like 'test-%'),
  array['table', 'rewards'],
  '... with its kind');
select is((select data ->> 'format' from public.aof_tables where id = 'test-rewards'), 'rail-aof-rewards/1',
  '... and its JSON');
select throws_ok(
  $$insert into public.aof_tables (id, kind, label, data) values ('admin-set', 'table', 'x', '{}')$$,
  '42501', null, 'an admin cannot insert through the API');
select throws_ok($$update public.aof_tables set label = 'x'$$, '42501', null, '... nor update');
select throws_ok($$delete from public.aof_tables$$, '42501', null, '... nor delete');

reset role;
select is((select count(*) from public.aof_tables where id like 'test-%'), 2::bigint, 'nothing was written or deleted');
select is((select label from public.aof_tables where id = 'test-rewards'), 'Test rewards', '... nor changed');

select * from finish();
rollback;
