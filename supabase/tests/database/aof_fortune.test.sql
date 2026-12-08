-- pgTAP: All-in or Fold Fortune wins on the account (docs/AOF-SYNC.md S4) --
-- `20271207100000_aof_fortune.sql`.
--
-- What has to hold:
--
--   * RLS: the owner reads its wins, another account none; no client role
--     writes the table; anon calls nothing;
--   * `put_aof_fortune`: rows validated whole; the last writer wins by
--     `updatedAt` per id; a delete is a tombstone; the caps;
--   * `aof_fortune_since`: rows at least a minute old, every row once;
--   * the account's data inventory lists it, and the account's deletion
--     takes it.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(22);

insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-00000000af01', 'fortune.a@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000af02', 'fortune.b@example.com', now(), now());

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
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
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end;
$$;
grant execute on function pg_temp.act_as(uuid), pg_temp.act_as_anon(), pg_temp.as_postgres() to anon, authenticated;

create function pg_temp.ms(p_min integer default 0) returns bigint language sql as $$
  select ((extract(epoch from now()) + p_min * 60) * 1000)::bigint;
$$;
-- One row of a put: win `p_id`, `p_amount` cents at 0.5/1 USD, written `p_min` minutes from now.
create function pg_temp.w(p_id integer, p_amount bigint, p_min integer, p_deleted boolean default false,
                          p_note text default null) returns jsonb language sql as $$
  select jsonb_build_object('id', ('00000000-0000-0000-0000-0000000fa' || lpad(p_id::text, 3, '0'))::uuid,
                            'wonAt', pg_temp.ms(-600), 'amount', p_amount, 'currency', 'USD',
                            'stake', '0.5/1 USD', 'note', p_note, 'createdAt', pg_temp.ms(-600),
                            'deleted', p_deleted, 'updatedAt', pg_temp.ms(p_min));
$$;
grant execute on function pg_temp.ms(integer), pg_temp.w(integer, bigint, integer, boolean, text) to anon, authenticated;

select ok((select relrowsecurity from pg_class where oid = 'public.aof_fortune'::regclass), 'RLS is on');
select ok(not has_table_privilege('authenticated', 'public.aof_fortune', 'insert')
          and not has_table_privilege('authenticated', 'public.aof_fortune', 'update')
          and not has_table_privilege('authenticated', 'public.aof_fortune', 'delete')
          and not has_table_privilege('anon', 'public.aof_fortune', 'select'),
          'no client role writes it; anon does not read it');
select ok(not has_function_privilege('anon', 'public.put_aof_fortune(jsonb)', 'execute')
          and not has_function_privilege('anon', 'public.aof_fortune_since(timestamptz, bigint, integer)', 'execute'),
          'anon calls neither function');

select pg_temp.act_as('00000000-0000-0000-0000-00000000af01');

select is(public.put_aof_fortune(jsonb_build_array(pg_temp.w(1, 1250, -10, false, '  Mega '), pg_temp.w(2, 300, -10))),
          '[{"id":"00000000-0000-0000-0000-0000000fa001","applied":true,"deleted":false},
            {"id":"00000000-0000-0000-0000-0000000fa002","applied":true,"deleted":false}]'::jsonb,
          'put: two wins taken');
select is((select string_agg(amount::text || ':' || coalesce(note, '-'), ',' order by amount) from public.aof_fortune),
          '300:-,1250:Mega', 'the owner reads them; the note is trimmed');

-- The last writer wins by updatedAt.
select is(public.put_aof_fortune(jsonb_build_array(pg_temp.w(1, 999, -20))),
          '[{"id":"00000000-0000-0000-0000-0000000fa001","applied":false,"deleted":false}]'::jsonb,
          'an older write is not applied');
select is((select amount from public.aof_fortune where id = '00000000-0000-0000-0000-0000000fa001'), 1250::bigint,
          'and changes nothing');
select is(public.put_aof_fortune(jsonb_build_array(pg_temp.w(1, 1500, -5))),
          '[{"id":"00000000-0000-0000-0000-0000000fa001","applied":true,"deleted":false}]'::jsonb,
          'a newer write is applied');
select is((select amount from public.aof_fortune where id = '00000000-0000-0000-0000-0000000fa001'), 1500::bigint,
          'and replaces the amount');

-- A delete is a tombstone.
select is(public.put_aof_fortune(jsonb_build_array(pg_temp.w(2, 300, -4, true))),
          '[{"id":"00000000-0000-0000-0000-0000000fa002","applied":true,"deleted":true}]'::jsonb,
          'a delete is applied');
select is((select count(*) from public.aof_fortune where deleted), 1::bigint, 'and kept as a tombstone');
select is(public.put_aof_fortune(jsonb_build_array(pg_temp.w(2, 300, -6))),
          '[{"id":"00000000-0000-0000-0000-0000000fa002","applied":false,"deleted":true}]'::jsonb,
          'an older live write does not bring it back');

-- Validated whole.
select throws_ok($$ select public.put_aof_fortune(jsonb_build_array(pg_temp.w(3, 0, -1))) $$, '22023', null,
                 'an amount of nothing is refused');
select throws_ok($$ select public.put_aof_fortune(jsonb_build_array(pg_temp.w(3, 100, -1) || '{"stake":"0.5/1 EUR"}')) $$,
                 '22023', null, 'a stake key in another currency is refused');
select throws_ok($$ select public.put_aof_fortune(jsonb_build_array(pg_temp.w(3, 100, -1), pg_temp.w(4, 100, -1, false, repeat('x', 201)))) $$,
                 '22023', null, 'a note over 200 characters is refused');
select is((select count(*) from public.aof_fortune where id = '00000000-0000-0000-0000-0000000fa003'), 0::bigint,
          'and nothing of the call is written');
select throws_ok($$ select public.put_aof_fortune(jsonb_build_array(pg_temp.w(5, 100, 2000))) $$, '22023', null,
                 'an updatedAt more than a day ahead is refused');

-- The pull: rows at least a minute old.
select is((select count(*) from public.aof_fortune_since(null, null, 100)), 0::bigint,
          'rows younger than a minute wait');
select pg_temp.as_postgres();
update public.aof_fortune set synced_at = now() - interval '5 minutes';
select pg_temp.act_as('00000000-0000-0000-0000-00000000af01');
select is((select string_agg(amount::text || ':' || deleted::text, ',' order by seq) from public.aof_fortune_since(null, null, 100)),
          '1500:false,300:true', 'the pull: every row once, tombstones too');

-- Another account sees none.
select pg_temp.act_as('00000000-0000-0000-0000-00000000af02');
select is((select count(*) from public.aof_fortune), 0::bigint, 'another account reads none');

-- The inventory and the account's deletion.
select pg_temp.as_postgres();
select is((select on_delete from public.account_data_inventory where name = 'public.aof_fortune'), 'cascade',
          'the account''s data inventory lists it, deleted with the account');
delete from auth.users where id = '00000000-0000-0000-0000-00000000af01';
select is((select count(*) from public.aof_fortune where owner_id = '00000000-0000-0000-0000-00000000af01'), 0::bigint,
          'the account''s deletion takes its wins');

select * from finish();
rollback;
