-- pgTAP: a hand's tags and note (web parity M1) --
-- `20271130200000_hand_annotations.sql`.
--
-- What has to hold:
--
--   * RLS: the owner reads its rows, another account none of them; no client
--     role writes the tables; anon calls nothing;
--   * the desktop sync (`put_hand_annotations`): rows validated whole, tags
--     stored as the app stores them, the last writer wins by `updatedAt`,
--     deletes kept as tombstones, another account's row with the same key
--     never touched; the caps and the rate limit;
--   * the pull (`hand_annotations_since`): rows at least a minute old, both
--     tables in one keyset, tombstones included, every row once;
--   * the web (`mark_hands`, `set_hand_note`, `hand_annotation`) by
--     `hands.id`: another account's hand skipped, a web write wins over a
--     client clock that runs ahead;
--   * the readers: `library_where`'s `tags` (any of them) and `hasNote`
--     (with / without) in the list, the reports' hands and the counts;
--     `library_page`'s `tags` and `hasNote`; `library_facets`' `tags` and
--     `noted`;
--   * a deleted hand keeps its tags and note; the export carries them.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(75);

insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-0000000a7aa1', 'annot.a@example.com', now(), now()),
  ('00000000-0000-0000-0000-0000000a7bb1', 'annot.b@example.com', now(), now()),
  ('00000000-0000-0000-0000-0000000a7cc1', 'annot.c@example.com', now(), now());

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

-- A's four hands (...a701-a704, keys k1-k4) and B's one with A's first key.
insert into public.hands (id, owner_id, hand_key, phf, standard_text, site, game_format, variant, limit_type,
                          currency, currency_minor_units, currency_symbol, small_blind, big_blind, max_seats, player_count,
                          played_at, hero_seat, hero_position, hero_cards, hero_hand_class, board_cards, player_names,
                          went_to_showdown, total_pot, hero_profit, site_hand_id) values
  ('00000000-0000-0000-0000-00000000a701', '00000000-0000-0000-0000-0000000a7aa1', 'pokerstars:k1', '{"schema":"phf/1"}', 'std',
   'pokerstars', 'cash', 'holdem', 'nl', 'USD', 100, '$', 100, 200, 6, 6, '2026-10-04T12:00:00Z', 1, 'BTN',
   '{Ah,Kh}', 'AKs', '{}', '{}', false, 1500, 500, 'k1'),
  ('00000000-0000-0000-0000-00000000a702', '00000000-0000-0000-0000-0000000a7aa1', 'pokerstars:k2', '{"schema":"phf/1"}', 'std',
   'pokerstars', 'cash', 'holdem', 'nl', 'USD', 100, '$', 100, 200, 6, 6, '2026-10-03T12:00:00Z', 1, 'BB',
   '{Qs,Qd}', 'QQ', '{}', '{}', false, 900, -300, 'k2'),
  ('00000000-0000-0000-0000-00000000a703', '00000000-0000-0000-0000-0000000a7aa1', 'pokerstars:k3', '{"schema":"phf/1"}', 'std',
   'pokerstars', 'cash', 'holdem', 'nl', 'USD', 100, '$', 100, 200, 6, 6, '2026-10-02T12:00:00Z', 1, 'CO',
   '{7c,2d}', '72o', '{}', '{}', false, 20, 0, 'k3'),
  ('00000000-0000-0000-0000-00000000a704', '00000000-0000-0000-0000-0000000a7aa1', 'pokerstars:k4', '{"schema":"phf/1"}', 'std',
   'pokerstars', 'cash', 'holdem', 'nl', 'USD', 100, '$', 100, 200, 6, 6, '2026-10-01T12:00:00Z', 1, 'SB',
   '{9s,9h}', '99', '{}', '{}', false, 4000, -1000, 'k4'),
  ('00000000-0000-0000-0000-00000000a7b9', '00000000-0000-0000-0000-0000000a7bb1', 'pokerstars:k1', '{"schema":"phf/1"}', 'std',
   'pokerstars', 'cash', 'holdem', 'nl', 'USD', 100, '$', 100, 200, 6, 6, '2026-10-06T12:00:00Z', 1, 'BTN',
   '{Ah,Kh}', 'AKs', '{}', '{}', false, 100, 10, 'k1');

-- A time in ms, `p_min` minutes from now.
create function pg_temp.ms(p_min integer default 0) returns bigint language sql as $$
  select ((extract(epoch from now()) + p_min * 60) * 1000)::bigint;
$$;
-- The ids of a list page's rows, as the last digit, in order.
create function pg_temp.ids(p_filter jsonb) returns text language sql as $$
  select coalesce(string_agg(right(r ->> 'handKey', 1), '' order by o), '')
  from jsonb_array_elements(public.library_page(p_filter, null, 100) -> 'rows') with ordinality as t(r, o);
$$;
-- The caller's live tags, `key:tag` in order.
create function pg_temp.live_tags() returns text language sql as $$
  select coalesce(string_agg(replace(hand_key, 'pokerstars:', '') || ':' || tag, ',' order by hand_key, tag), '')
  from public.hand_tags where not deleted;
$$;
create function pg_temp.counts(p_facet jsonb) returns text language sql as $$
  select coalesce(string_agg((f ->> 'value') || '=' || (f ->> 'count'), ',' order by o), '')
  from jsonb_array_elements(p_facet) with ordinality as t(f, o);
$$;
grant execute on function pg_temp.ms(integer), pg_temp.ids(jsonb), pg_temp.live_tags(), pg_temp.counts(jsonb)
  to anon, authenticated;

-- ------------------------------------------------------------ the tables --

select ok((select bool_and(relrowsecurity) from pg_class
            where oid in ('public.hand_tags'::regclass, 'public.hand_notes'::regclass)), 'RLS is on for both tables');
select ok(not has_table_privilege('authenticated', 'public.hand_tags', 'insert')
          and not has_table_privilege('authenticated', 'public.hand_tags', 'update')
          and not has_table_privilege('authenticated', 'public.hand_notes', 'insert')
          and not has_table_privilege('authenticated', 'public.hand_notes', 'delete')
          and not has_table_privilege('anon', 'public.hand_tags', 'select'),
          'no client role writes them; anon does not read them');

-- ------------------------------------------------------- the desktop sync --

select pg_temp.act_as('00000000-0000-0000-0000-0000000a7aa1');

select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k1', 'tag', 'Review', 'updatedAt', pg_temp.ms(-10)),
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k2', 'tag', E'  Big \t pot ', 'updatedAt', pg_temp.ms(-10)),
            jsonb_build_object('kind', 'note', 'handKey', 'pokerstars:k1', 'note', E'hello  \n', 'updatedAt', pg_temp.ms(-10)))),
          '[{"kind":"tag","handKey":"pokerstars:k1","tag":"Review","applied":true},
            {"kind":"tag","handKey":"pokerstars:k2","tag":"Big pot","applied":true},
            {"kind":"note","handKey":"pokerstars:k1","applied":true}]'::jsonb,
          'put: three rows taken, in order, the tag as the app stores it');
select is(pg_temp.live_tags(), 'k1:Review,k2:Big pot', '... the owner reads its tags');
select is((select note from public.hand_notes where hand_key = 'pokerstars:k1'), 'hello', '... and its note, trailing whitespace trimmed');

select is(public.put_hand_annotations('[]'), '[]'::jsonb, 'an empty batch is a no-op');
select throws_ok($$ select public.put_hand_annotations('{}') $$, '22023', null, 'not an array: refused');
select throws_ok($$ select public.put_hand_annotations('[1]') $$, '22023', null, 'a row that is not an object: refused');
select throws_ok(format($$ select public.put_hand_annotations('[{"kind":"flag","handKey":"x","updatedAt":%s}]') $$, pg_temp.ms()),
                 '22023', null, 'an unknown kind: refused');
select throws_ok(format($$ select public.put_hand_annotations('[{"kind":"tag","handKey":"x","tag":"   ","updatedAt":%s}]') $$, pg_temp.ms()),
                 '22023', null, 'a blank tag: refused');
select throws_ok(format($$ select public.put_hand_annotations('[{"kind":"tag","handKey":"x","tag":"%s","updatedAt":%s}]') $$,
                        repeat('t', 41), pg_temp.ms()),
                 '22023', null, 'a tag over 40 characters: refused');
select throws_ok(format($$ select public.put_hand_annotations('[{"kind":"note","handKey":"x","note":"%s","updatedAt":%s}]') $$,
                        repeat('n', 10001), pg_temp.ms()),
                 '22023', null, 'a note over 10,000 characters: refused');
select throws_ok($$ select public.put_hand_annotations('[{"kind":"tag","handKey":"x","tag":"a","updatedAt":1500000000000}]') $$,
                 '22023', null, 'a time before 2020: refused');
select throws_ok(format($$ select public.put_hand_annotations('[{"kind":"tag","handKey":"x","tag":"a","updatedAt":%s}]') $$, pg_temp.ms(60 * 25)),
                 '22023', null, 'a time more than a day ahead: refused');
select throws_ok(format($$ select public.put_hand_annotations(jsonb_build_array(
                   '{"kind":"tag","handKey":"pokerstars:k3","tag":"ok","updatedAt":%s}'::jsonb,
                   '{"kind":"tag","handKey":"","tag":"bad","updatedAt":%s}'::jsonb)) $$, pg_temp.ms(), pg_temp.ms()),
                 '22023', null, 'one bad row refuses the batch ...');
select is(pg_temp.live_tags(), 'k1:Review,k2:Big pot', '... and nothing of it is written');
select throws_ok($$ select public.put_hand_annotations((select jsonb_agg(jsonb_build_object('kind', 'tag', 'handKey', 'k' || i,
                      'tag', 'a', 'updatedAt', 1700000000000)) from generate_series(1, 1001) i)) $$,
                 '53400', null, 'more than 1,000 rows a call: refused');

-- Last writer wins.
select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k1', 'tag', 'Review', 'deleted', true, 'updatedAt', pg_temp.ms(-20)))) -> 0 -> 'applied',
          'false'::jsonb, 'an older delete is not taken');
select is(pg_temp.live_tags(), 'k1:Review,k2:Big pot', '... the tag stays');
select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k1', 'tag', 'Review', 'deleted', true, 'updatedAt', pg_temp.ms(-10)))) -> 0 -> 'applied',
          'false'::jsonb, 'an equally old one neither');
select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k1', 'tag', 'Review', 'deleted', true, 'updatedAt', pg_temp.ms(-5)),
            jsonb_build_object('kind', 'note', 'handKey', 'pokerstars:k1', 'deleted', true, 'updatedAt', pg_temp.ms(-5)))),
          '[{"kind":"tag","handKey":"pokerstars:k1","tag":"Review","applied":true},
            {"kind":"note","handKey":"pokerstars:k1","applied":true}]'::jsonb,
          'a newer delete is taken');
select is((select count(*)::int from public.hand_tags where hand_key = 'pokerstars:k1' and tag = 'Review' and deleted), 1,
          '... and kept as a tombstone');
select is((select note is null and deleted from public.hand_notes where hand_key = 'pokerstars:k1'), true,
          '... a deleted note without its text');
select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k1', 'tag', 'Review', 'updatedAt', pg_temp.ms(-4)))) -> 0 -> 'applied',
          'true'::jsonb, 'a newer mark brings it back');

-- Another account: its own rows only, the same key untouched.
select pg_temp.act_as('00000000-0000-0000-0000-0000000a7bb1');
select is((select count(*)::int from public.hand_tags) + (select count(*)::int from public.hand_notes), 0,
          'another account reads none of A''s rows');
select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k1', 'tag', 'Review', 'deleted', true, 'updatedAt', pg_temp.ms(1)))) -> 0 -> 'applied',
          'true'::jsonb, 'B writes a row with A''s key ...');
select pg_temp.as_postgres();
select is((select deleted from public.hand_tags where owner_id = '00000000-0000-0000-0000-0000000a7aa1'
             and hand_key = 'pokerstars:k1' and tag = 'Review'), false, '... and A''s row is untouched');

-- --------------------------------------------------------------- the pull --

select pg_temp.act_as('00000000-0000-0000-0000-0000000a7aa1');
select is((select count(*)::int from public.hand_annotations_since()), 0, 'the pull leaves out rows under a minute old');
select pg_temp.as_postgres();
update public.hand_tags set synced_at = synced_at - interval '2 minutes';
update public.hand_notes set synced_at = synced_at - interval '2 minutes';
select pg_temp.act_as('00000000-0000-0000-0000-0000000a7aa1');
select is((select string_agg(kind || ':' || replace(hand_key, 'pokerstars:', '') || ':' || coalesce(tag, '') || ':' || deleted,
                             ',' order by synced_at, seq) from public.hand_annotations_since()),
          'tag:k2:Big pot:false,note:k1::true,tag:k1:Review:false',
          'then both tables in one order (one transaction''s rows by their sequence), tombstones included, A''s only');
create function pg_temp.pull_walk(p_limit integer) returns integer language plpgsql as $$
declare
  v_at timestamptz; v_seq bigint; v_n integer := 0; v_got integer; r record;
begin
  loop
    v_got := 0;
    for r in select * from public.hand_annotations_since(v_at, v_seq, p_limit) loop
      v_got := v_got + 1; v_at := r.synced_at; v_seq := r.seq;
    end loop;
    v_n := v_n + v_got;
    exit when v_got < p_limit;
  end loop;
  return v_n;
end;
$$;
grant execute on function pg_temp.pull_walk(integer) to authenticated;
select is(pg_temp.pull_walk(1), 3, 'the cursor walks every row once, one at a time');
select throws_ok($$ select * from public.hand_annotations_since(now(), null) $$, '22023', null, 'half a cursor: refused');

-- ---------------------------------------------------------------- the web --

select is(public.mark_hands(array['00000000-0000-0000-0000-00000000a703', '00000000-0000-0000-0000-00000000a704',
                                  '00000000-0000-0000-0000-00000000a7b9']::uuid[], ' Review ', true), 2,
          'mark_hands: A''s two hands tagged, B''s hand skipped');
select is(pg_temp.live_tags(), 'k1:Review,k2:Big pot,k3:Review,k4:Review', '... by their keys');
select is(public.mark_hands(array['00000000-0000-0000-0000-00000000a703']::uuid[], 'Review', true), 0,
          'a hand already tagged is not changed');
select is(public.mark_hands(array['00000000-0000-0000-0000-00000000a703']::uuid[], 'Review', false), 1, 'untagged');
select is(public.mark_hands(array['00000000-0000-0000-0000-00000000a703']::uuid[], 'Review', false), 0, '... once');
select is((select deleted from public.hand_tags where hand_key = 'pokerstars:k3' and tag = 'Review'), true,
          '... as a tombstone');
select is(public.mark_hands('{}', 'Review', true), 0, 'no hands: nothing');
select throws_ok($$ select public.mark_hands(array[gen_random_uuid()], '', true) $$, '22023', null, 'a blank tag: refused');
select throws_ok($$ select public.mark_hands(array[gen_random_uuid()], 'a', null) $$, '22023', null, 'neither on nor off: refused');
select throws_ok($$ select public.mark_hands(array(select gen_random_uuid() from generate_series(1, 1001)), 'a', true) $$,
                 '53400', null, 'more than 1,000 hands: refused');

-- A client clock a day ahead: the web's later click still wins.
select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'pokerstars:k4', 'tag', 'Later', 'updatedAt', pg_temp.ms(60 * 12)))) -> 0 -> 'applied',
          'true'::jsonb, 'a computer whose clock runs ahead tags a hand ...');
select is(public.mark_hands(array['00000000-0000-0000-0000-00000000a704']::uuid[], 'Later', false), 1,
          '... the web untags it');
select ok((select deleted and updated_at > pg_temp.ms(60 * 12) from public.hand_tags where hand_key = 'pokerstars:k4' and tag = 'Later'),
          '... stamped after the row it replaces');

select is(public.set_hand_note('00000000-0000-0000-0000-00000000a702', E'Bluff  catcher?\n'), '{"hasNote": true}'::jsonb,
          'set_hand_note by id');
select is(public.hand_annotation('00000000-0000-0000-0000-00000000a702'),
          '{"note": "Bluff  catcher?", "tags": ["Big pot"]}'::jsonb, 'hand_annotation: the note and the tags');
select is(public.set_hand_note('00000000-0000-0000-0000-00000000a704', 'Hero call'), '{"hasNote": true}'::jsonb,
          'another note');
select is(public.set_hand_note('00000000-0000-0000-0000-00000000a704', E'  \n'), '{"hasNote": false}'::jsonb,
          'a blank note removes it');
select is((select deleted from public.hand_notes where hand_key = 'pokerstars:k4'), true, '... as a tombstone');
select throws_ok($$ select public.set_hand_note('00000000-0000-0000-0000-00000000a7b9', 'mine?') $$, 'P0002', null,
                 'another account''s hand: refused');
select is(public.hand_annotation('00000000-0000-0000-0000-00000000a7b9'), null, '... and not read');
select throws_ok(format($$ select public.set_hand_note('00000000-0000-0000-0000-00000000a702', '%s') $$, repeat('n', 10001)),
                 '22023', null, 'a note over 10,000 characters: refused');

-- ------------------------------------------------------------ the readers --
-- A now: k1 Review; k2 Big pot + note; k3 none (a tombstone); k4 Review.

select is(pg_temp.ids('{"tags":["Review"]}'), '14', 'list: a tag');
select is(pg_temp.ids('{"tags":["Review","Big pot"]}'), '124', 'list: any of the tags');
select is(pg_temp.ids('{"tags":["Later"]}'), '', 'list: a taken-off tag matches nothing');
select is(pg_temp.ids('{"hasNote":true}'), '2', 'list: with a note');
select is(pg_temp.ids('{"hasNote":false}'), '134', 'list: without one (a removed note is none)');
select is(pg_temp.ids('{"hasNote":true,"tags":["Review"]}'), '', 'list: both at once');
select is((select jsonb_agg(jsonb_build_object('k', right(r ->> 'handKey', 1), 'n', r -> 'hasNote', 't', r -> 'tags') order by o)
             from jsonb_array_elements(public.library_page('{}', null, 100) -> 'rows') with ordinality as t(r, o)),
          '[{"k":"1","n":false,"t":["Review"]},{"k":"2","n":true,"t":["Big pot"]},
            {"k":"3","n":false,"t":[]},{"k":"4","n":false,"t":["Review"]}]'::jsonb,
          'the page''s rows carry their tags and whether they have a note');
select ok(public.library_beyond_rollups('{"tags":["Review"]}') and public.library_beyond_rollups('{"hasNote":false}')
          and not public.library_beyond_rollups('{"tags":[]}'), 'a tag or note filter goes beyond the reports'' rollups');
select is((select array_agg(right(i::text, 1) order by i) from unnest(public.report_hand_ids('{"tags":["Review"]}')) i),
          array['1', '4'], 'the reports read the same hands');
select is(pg_temp.counts(public.library_facets('{}') -> 'tags'), 'Big pot=1,Review=2', 'facets: the tags in use, by name');
select is(public.library_facets('{}') -> 'noted', '1'::jsonb, 'facets: the noted hands');
select is((public.library_facets('{"tags":["Review"]}') ->> 'total')::int, 2, 'facets: a tag filter narrows the counts');
select is(pg_temp.counts(public.library_facets('{"hasNote":true}') -> 'positions'), 'BB=1', '... in every group');

-- A deleted hand keeps its tags and note.
select pg_temp.as_postgres();
delete from public.hands where id = '00000000-0000-0000-0000-00000000a702';
select pg_temp.act_as('00000000-0000-0000-0000-0000000a7aa1');
select is(pg_temp.live_tags(), 'k1:Review,k2:Big pot,k4:Review', 'a deleted hand keeps its tags ...');
select is(pg_temp.counts(public.library_facets('{}') -> 'tags') || ' noted=' || (public.library_facets('{}') ->> 'noted'),
          'Big pot=1,Review=2 noted=1', '... and its note, counted as the app counts them');

-- The export.
select is((select count(*)::int from jsonb_array_elements(public.export_my_rows('hand_tags') -> 'rows')), 5,
          'the export carries the tags, tombstones included');
select is((select count(*)::int from jsonb_array_elements(public.export_my_rows('hand_notes') -> 'rows') r where not r ? 'seq'), 3,
          '... and the notes, without the sync''s sequence');

-- --------------------------------------------------- caps and rate limits --

select pg_temp.as_postgres();
insert into public.hand_tags (owner_id, hand_key, tag, updated_at)
select '00000000-0000-0000-0000-0000000a7cc1', 'k' || i, 'cap', 1700000000000 from generate_series(1, 199999) i;
insert into public.hand_notes (owner_id, hand_key, note, updated_at)
select '00000000-0000-0000-0000-0000000a7cc1', 'k' || i, 'n', 1700000000000 from generate_series(1, 49999) i;
select pg_temp.act_as('00000000-0000-0000-0000-0000000a7cc1');
select throws_ok(format($$ select public.put_hand_annotations(jsonb_build_array(
                   '{"kind":"tag","handKey":"x1","tag":"cap","updatedAt":%1$s}'::jsonb,
                   '{"kind":"tag","handKey":"x2","tag":"cap","updatedAt":%1$s}'::jsonb)) $$, pg_temp.ms()),
                 '53400', null, 'the account''s 200,000 tag rows: refused over');
select is(public.put_hand_annotations(jsonb_build_array(
            jsonb_build_object('kind', 'tag', 'handKey', 'x1', 'tag', 'cap', 'updatedAt', pg_temp.ms()),
            jsonb_build_object('kind', 'tag', 'handKey', 'k1', 'tag', 'cap', 'deleted', true, 'updatedAt', pg_temp.ms()))) -> 1 -> 'applied',
          'true'::jsonb, '... up to it (a known key costs nothing)');
select throws_ok(format($$ select public.put_hand_annotations(jsonb_build_array(
                   '{"kind":"note","handKey":"x1","note":"a","updatedAt":%1$s}'::jsonb,
                   '{"kind":"note","handKey":"x2","note":"b","updatedAt":%1$s}'::jsonb)) $$, pg_temp.ms()),
                 '53400', null, 'the account''s 50,000 note rows: refused over');

select pg_temp.as_postgres();
insert into public.ingest_rate_limit (bucket, window_start, hits)
values ('hand_annotations:00000000-0000-0000-0000-0000000a7cc1', now(), 600)
on conflict (bucket) do update set window_start = now(), hits = 600;
select pg_temp.act_as('00000000-0000-0000-0000-0000000a7cc1');
select throws_ok(format($$ select public.put_hand_annotations('[{"kind":"tag","handKey":"k1","tag":"cap","updatedAt":%s}]') $$, pg_temp.ms()),
                 '53400', null, 'the rate limit: 600 writes in 10 minutes');

-- ------------------------------------------------------------------- anon --

select pg_temp.act_as_anon();
select throws_ok($$ select public.put_hand_annotations('[]') $$, '42501', null, 'anon cannot sync');
select throws_ok($$ select public.mark_hands(array[gen_random_uuid()], 'a', true) $$, '42501', null, 'anon cannot mark');

select * from finish();
rollback;
