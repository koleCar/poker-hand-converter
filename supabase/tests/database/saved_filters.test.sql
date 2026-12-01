-- pgTAP: saved filters (web parity M2) -- `20271130210000_saved_filters.sql`.
--
-- What has to hold:
--
--   * RLS: the owner reads its filters, another account none; no client role
--     writes the table; anon calls nothing;
--   * `put_saved_filters`: rows validated whole; the last writer wins by
--     `updatedAt` per id; a delete is a tombstone; one live filter per
--     screen and name - of two, the newer stays and the other becomes a
--     tombstone, whichever arrives first; the caps and the rate limit;
--   * `saved_filters_since`: rows at least a minute old, every row once;
--   * the export carries them.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(32);

insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-0000000f17a1', 'filters.a@example.com', now(), now()),
  ('00000000-0000-0000-0000-0000000f17b1', 'filters.b@example.com', now(), now()),
  ('00000000-0000-0000-0000-0000000f17c1', 'filters.c@example.com', now(), now());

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
-- One row of a put.
create function pg_temp.f(p_id integer, p_name text, p_min integer, p_deleted boolean default false,
                          p_screen text default 'hands') returns jsonb language sql as $$
  select jsonb_build_object('id', ('00000000-0000-0000-0000-0000000f1' || lpad(p_id::text, 3, '0'))::uuid,
                            'screen', p_screen, 'name', p_name, 'filter', jsonb_build_object('sites', jsonb_build_array('s' || p_id)),
                            'deleted', p_deleted, 'updatedAt', pg_temp.ms(p_min));
$$;
-- The caller's live filters, `screen/name=id` in order.
create function pg_temp.live() returns text language sql as $$
  select coalesce(string_agg(screen || '/' || name || '=' || right(id::text, 1), ',' order by screen, name), '')
  from public.saved_filters where not deleted;
$$;
grant execute on function pg_temp.ms(integer), pg_temp.f(integer, text, integer, boolean, text), pg_temp.live()
  to anon, authenticated;

select ok((select relrowsecurity from pg_class where oid = 'public.saved_filters'::regclass), 'RLS is on');
select ok(not has_table_privilege('authenticated', 'public.saved_filters', 'insert')
          and not has_table_privilege('authenticated', 'public.saved_filters', 'update')
          and not has_table_privilege('authenticated', 'public.saved_filters', 'delete')
          and not has_table_privilege('anon', 'public.saved_filters', 'select'),
          'no client role writes it; anon does not read it');

select pg_temp.act_as('00000000-0000-0000-0000-0000000f17a1');

select is(public.put_saved_filters(jsonb_build_array(pg_temp.f(1, '  Big pots ', -10), pg_temp.f(2, 'Review', -10),
                                                     pg_temp.f(3, 'Big pots', -10, false, 'reports'))),
          '[{"id":"00000000-0000-0000-0000-0000000f1001","applied":true,"deleted":false},
            {"id":"00000000-0000-0000-0000-0000000f1002","applied":true,"deleted":false},
            {"id":"00000000-0000-0000-0000-0000000f1003","applied":true,"deleted":false}]'::jsonb,
          'put: three filters taken');
select is(pg_temp.live(), 'hands/Big pots=1,hands/Review=2,reports/Big pots=3',
          '... the name trimmed; one name on two screens is two filters');
select is((select filter from public.saved_filters where id = '00000000-0000-0000-0000-0000000f1001'),
          '{"sites":["s1"]}'::jsonb, '... the filter as sent');

select is(public.put_saved_filters('[]'), '[]'::jsonb, 'an empty batch is a no-op');
select throws_ok($$ select public.put_saved_filters('{}') $$, '22023', null, 'not an array: refused');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(4, 'x', 0, false, 'players'))) $$,
                 '22023', null, 'an unknown screen: refused');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(4, '   ', 0))) $$, '22023', null, 'a blank name: refused');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(4, repeat('n', 81), 0))) $$,
                 '22023', null, 'a name over 80 characters: refused');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(4, 'x', 0) || '{"filter":[1]}')) $$,
                 '22023', null, 'a filter that is not an object: refused');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(4, 'x', 0)
                      || jsonb_build_object('filter', jsonb_build_object('pad', repeat('p', 16400))))) $$,
                 '22023', null, 'a filter over 16 KiB: refused');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(4, 'x', 0) || '{"id":"nope"}')) $$,
                 '22P02', null, 'an id that is not a uuid: refused');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(4, 'x', 0), pg_temp.f(5, 'y', 60 * 25))) $$,
                 '22023', null, 'one bad row refuses the batch ...');
select is(pg_temp.live(), 'hands/Big pots=1,hands/Review=2,reports/Big pots=3', '... and nothing of it is written');

-- Last writer wins, per id.
select is(public.put_saved_filters(jsonb_build_array(pg_temp.f(2, 'Review', -20, true))) -> 0,
          '{"id":"00000000-0000-0000-0000-0000000f1002","applied":false,"deleted":false}'::jsonb,
          'an older delete is not taken (the row stays live)');
select is(public.put_saved_filters(jsonb_build_array(pg_temp.f(2, 'To review', -9))) -> 0 -> 'applied', 'true'::jsonb,
          'a newer row renames it');
select is(public.put_saved_filters(jsonb_build_array(pg_temp.f(2, 'To review', -8, true))) -> 0,
          '{"id":"00000000-0000-0000-0000-0000000f1002","applied":true,"deleted":true}'::jsonb, 'a newer delete is taken');
select is((select filter is null and deleted from public.saved_filters where id = '00000000-0000-0000-0000-0000000f1002'),
          true, '... a tombstone without its filter');

-- One live filter per screen and name: the newer stays.
select is(public.put_saved_filters(jsonb_build_array(pg_temp.f(4, 'Big pots', -5))) -> 0,
          '{"id":"00000000-0000-0000-0000-0000000f1004","applied":true,"deleted":false}'::jsonb,
          'a newer filter with a live name ...');
select is(pg_temp.live(), 'hands/Big pots=4,reports/Big pots=3', '... replaces the older one (now a tombstone)');
select is(public.put_saved_filters(jsonb_build_array(pg_temp.f(5, 'Big pots', -30))) -> 0,
          '{"id":"00000000-0000-0000-0000-0000000f1005","applied":true,"deleted":true}'::jsonb,
          'an older one with that name arrives as a tombstone');
select is(pg_temp.live(), 'hands/Big pots=4,reports/Big pots=3', '... the newer stays');
select pg_temp.as_postgres();
select throws_ok($$ insert into public.saved_filters (owner_id, id, screen, name, filter, updated_at)
                    values ('00000000-0000-0000-0000-0000000f17a1', gen_random_uuid(), 'hands', 'Big pots', '{}', 1700000000000) $$,
                 '23505', null, 'the table itself holds one live filter per screen and name');

-- Another account.
select pg_temp.act_as('00000000-0000-0000-0000-0000000f17b1');
select is((select count(*)::int from public.saved_filters), 0, 'another account reads none of A''s filters');
select is(public.put_saved_filters(jsonb_build_array(pg_temp.f(9, 'Big pots', 0))) -> 0 -> 'deleted', 'false'::jsonb,
          '... and keeps its own of the same name');

-- The pull.
select pg_temp.act_as('00000000-0000-0000-0000-0000000f17a1');
select is((select count(*)::int from public.saved_filters_since()), 0, 'the pull leaves out rows under a minute old');
select pg_temp.as_postgres();
update public.saved_filters set synced_at = synced_at - interval '2 minutes';
select pg_temp.act_as('00000000-0000-0000-0000-0000000f17a1');
create function pg_temp.pull_walk(p_limit integer) returns text language plpgsql as $$
declare
  v_at timestamptz; v_seq bigint; v_out text := ''; v_got integer; r record;
begin
  loop
    v_got := 0;
    for r in select * from public.saved_filters_since(v_at, v_seq, p_limit) loop
      v_got := v_got + 1; v_at := r.synced_at; v_seq := r.seq; v_out := v_out || right(r.id::text, 1);
    end loop;
    exit when v_got < p_limit;
  end loop;
  return v_out;
end;
$$;
grant execute on function pg_temp.pull_walk(integer) to authenticated;
select is((select string_agg(x, '' order by x) from regexp_split_to_table(pg_temp.pull_walk(2), '') x), '12345',
          'the cursor walks every filter once, tombstones included, A''s only');

-- The export.
select is((select count(*)::int from jsonb_array_elements(public.export_my_rows('saved_filters') -> 'rows') r where not r ? 'seq'), 5,
          'the export carries the filters');

-- Caps and the rate limit.
select pg_temp.as_postgres();
insert into public.saved_filters (owner_id, id, screen, name, filter, updated_at)
select '00000000-0000-0000-0000-0000000f17c1', gen_random_uuid(), 'hands', 'f' || i, '{}', 1700000000000 from generate_series(1, 999) i;
select pg_temp.act_as('00000000-0000-0000-0000-0000000f17c1');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(1, 'a', 0), pg_temp.f(2, 'b', 0))) $$,
                 '53400', null, 'the account''s 1,000 filters: refused over');
select pg_temp.as_postgres();
insert into public.ingest_rate_limit (bucket, window_start, hits)
values ('saved_filters:00000000-0000-0000-0000-0000000f17c1', now(), 300)
on conflict (bucket) do update set window_start = now(), hits = 300;
select pg_temp.act_as('00000000-0000-0000-0000-0000000f17c1');
select throws_ok($$ select public.put_saved_filters(jsonb_build_array(pg_temp.f(1, 'a', 0))) $$,
                 '53400', null, 'the rate limit: 300 writes in 10 minutes');

select pg_temp.act_as_anon();
select throws_ok($$ select public.put_saved_filters('[]') $$, '42501', null, 'anon cannot save');

select * from finish();
rollback;
