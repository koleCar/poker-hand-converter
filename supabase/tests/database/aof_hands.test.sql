-- pgTAP: All-in or Fold hands on the account (`20271207090000_aof_hands.sql`,
-- docs/AOF-SYNC.md S1).
--
-- What has to hold:
--
--   * `aof_hands` is the owner's to read only; writes and the move are no
--     client's but through the RPCs;
--   * an AF insert into `hands` (any writer) lands in `aof_hands` only, a
--     normal one in `hands`; inserting it again is a no-op;
--   * `aof_hands_move` moves the AF rows already in `hands` (one owner or
--     all, in batches) through the deletion path: no AF key is left in
--     `hands`, every one is in `aof_hands` (`standard:AF…` and `ggpoker:AF…`
--     as one), every summary equals its rebuild, the per-hand rows are
--     gone, no tombstone is written, and a second run moves nothing;
--   * `aof_hands_put` validates like `ingest_hands`, is idempotent and keeps
--     a verified text instead of the PHF;
--   * `aof_hands_since` pages by seq (rows older than a minute, the
--     caller's only), `aof_hands_get` returns the content of the caller's
--     own;
--   * `delete_aof_hands_by_key` deletes the caller's and tombstones them;
--     `delete_all_hands` deletes the AoF hands too.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(54);

update public.billing_settings set enforcement_enabled = false where id;

insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-0000000af0a1', 'aofhands.a@example.com', now(), now()),
  ('00000000-0000-0000-0000-0000000af0b1', 'aofhands.b@example.com', now(), now());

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
create function pg_temp.r(p_i integer, p_salt text) returns integer language sql immutable as $$
  select abs(hashtext(p_i::text || ':' || p_salt));
$$;

-- A small synthetic GG hand (the shape the app sends; rawText empty).
create function pg_temp.phf(p_site text, p_id text) returns jsonb language sql as $$
  select jsonb_build_object(
    'schema', 'phf/1',
    'meta', jsonb_build_object(
      'siteId', p_site, 'siteName', 'GGPoker', 'handId', p_id, 'handKey', p_id,
      'originalFilename', 'aof.txt', 'parserId', p_site, 'parserVersion', '1.0.0',
      'warnings', '[]'::jsonb, 'rawText', '', 'parsedAt', '1970-01-01T00:00:00.000Z',
      'textStyle', jsonb_build_object('decimals', 'minimal')),
    'game', jsonb_build_object(
      'variant', 'holdem', 'limit', 'nl', 'format', 'cash', 'ante', 0,
      'unit', jsonb_build_object('code', 'USD', 'symbol', '$', 'minorUnits', 100, 'kind', 'cash'),
      'smallBlind', 25, 'bigBlind', 50),
    'table', jsonb_build_object('name', 'Table 1', 'maxSeats', 4),
    'tournament', null,
    'players', jsonb_build_array(
      jsonb_build_object('seat', 1, 'name', 'Hero', 'isHero', true, 'position', 'BTN', 'holeCards', jsonb_build_array('Ah', 'Kh')),
      jsonb_build_object('seat', 2, 'name', 'v1', 'isHero', false, 'position', 'SB'),
      jsonb_build_object('seat', 3, 'name', 'v2', 'isHero', false, 'position', 'BB')),
    'actions', '[]'::jsonb,
    'board', jsonb_build_object('runouts', jsonb_build_array(
      jsonb_build_object('flop', jsonb_build_array('2c', '3d', '4s'), 'turn', '5h', 'river', '6c'))),
    'results', jsonb_build_object(
      'streetReached', 'river', 'wentToShowdown', true, 'totalPot', 300, 'heroNet', 200,
      'fees', jsonb_build_object('rake', 5, 'jackpot', 1, 'bingo', 0, 'fortune', 0, 'tax', 0, 'other', 0),
      'winners', jsonb_build_array(jsonb_build_object('player', 'Hero', 'seat', 1)),
      'players', '[]'::jsonb),
    'playedAt', '2026-12-01T12:00:00.000Z');
$$;
grant execute on function pg_temp.act_as(uuid), pg_temp.act_as_anon(), pg_temp.phf(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- security --

select ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'public.aof_hands'::regclass)
  and has_table_privilege('authenticated', 'public.aof_hands', 'select')
  and not has_table_privilege('authenticated', 'public.aof_hands', 'insert')
  and not has_table_privilege('authenticated', 'public.aof_hands', 'update')
  and not has_table_privilege('authenticated', 'public.aof_hands', 'delete')
  and not has_table_privilege('anon', 'public.aof_hands', 'select'),
  'aof_hands: RLS on, the owner reads, no client writes');
select ok(
  has_function_privilege('authenticated', 'public.aof_hands_put(jsonb, public.hand_origin)', 'execute')
  and has_function_privilege('authenticated', 'public.aof_hands_since(bigint, integer)', 'execute')
  and has_function_privilege('authenticated', 'public.aof_hands_get(text[])', 'execute')
  and has_function_privilege('authenticated', 'public.delete_aof_hands_by_key(text[])', 'execute')
  and not has_function_privilege('anon', 'public.aof_hands_put(jsonb, public.hand_origin)', 'execute')
  and not has_function_privilege('anon', 'public.aof_hands_since(bigint, integer)', 'execute')
  and not has_function_privilege('anon', 'public.aof_hands_get(text[])', 'execute')
  and not has_function_privilege('anon', 'public.delete_aof_hands_by_key(text[])', 'execute'),
  'the sync RPCs are signed-in only');
select ok(
  not has_function_privilege('authenticated', 'public.aof_hands_move(integer, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.aof_hands_move(integer, uuid)', 'execute')
  and has_function_privilege('service_role', 'public.aof_hands_move(integer, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.hands_aof_divert()', 'execute'),
  'the move is the service role''s, the trigger function no client''s');
select is(
  array[public.aof_key_of('ggpoker:AF123'), public.aof_key_of('standard:AF123'), public.aof_key_of('ggpoker:HD123'),
        public.aof_key_of('ggpoker:AF'), public.aof_key_of('ggpoker:af1'), public.aof_key_of('pokerstars:AF1')],
  array['ggpoker:AF123', 'ggpoker:AF123', null, null, null, null]::text[],
  'aof_key_of: GG and generic AF keys, as ggpoker:AF…');
select is((select count(*)::int from public.account_data_inventory where name = 'public.aof_hands' and on_delete = 'cascade'), 1,
  'aof_hands is in the account data inventory');

-- ---------------------------------------------------------------- the data --
--
-- A: 60 ordinary hands and 32 AF rows written by an older writer (the
-- trigger off): ggpoker:AF1001..1028, standard:AF2001..2003 and, under both
-- spellings, AF3001. B: 20 ordinary and 10 AF. Statistics, EV, analysis and
-- pool seats for every hand.

create function pg_temp.add_hands(p_owner uuid, p_keys text[]) returns void language sql as $$
  insert into public.hands (owner_id, hand_key, phf, standard_text, site, game_format, variant, limit_type,
                            currency, currency_minor_units, currency_symbol, small_blind, big_blind,
                            max_seats, player_count, played_at, hero_name, hero_seat, hero_position, hero_cards,
                            hero_hand_class, board_cards, player_names, went_to_showdown, total_pot, hero_profit)
  select p_owner, k, '{"schema":"phf/1"}', 'std', 'ggpoker',
         case when pg_temp.r(i::int, k || 'f') % 5 = 0 then 'tournament' else 'cash' end::public.game_format,
         'holdem', 'nl', 'USD', 100, '$',
         (array[1, 5, 10])[1 + pg_temp.r(i::int, k || 'b') % 3],
         (array[2, 10, 20])[1 + pg_temp.r(i::int, k || 'b') % 3],
         (array[2, 4, 6])[1 + pg_temp.r(i::int, k || 'm') % 3],
         2 + pg_temp.r(i::int, k || 'pc') % 3,
         timestamptz '2026-01-01 00:00:00+00' + make_interval(mins => pg_temp.r(i::int, k || 'ts') % (60 * 24 * 300)),
         'Hero', 0,
         (array['BTN', 'SB', 'BB', 'CO'])[1 + pg_temp.r(i::int, k || 'p') % 4],
         array['Ah', 'Kd'], 'AKo', array['2c', '7d', 'Ks'],
         array['Hero', 'v' || (pg_temp.r(i::int, k || 'o') % 5)],
         pg_temp.r(i::int, k || 'w') % 3 = 0,
         100 + pg_temp.r(i::int, k || 'q') % 900,
         (pg_temp.r(i::int, k || 'q') % 400) - 200
  from unnest(p_keys) with ordinality u(k, i);
$$;

create function pg_temp.add_below(p_owner uuid) returns void language plpgsql as $$
begin
  insert into public.hand_stats (hand_id, owner_id, stats_version, seat, hand_key, site_id, is_hero, player, position,
                                 hands, game_format, site_anonymization, currency, currency_minor_units,
                                 big_blind, played_at, won, contributed, net, net_bb_milli, pot_type,
                                 starting_stack_bb_tenths, vpip_opp, vpip, pfr_opp, pfr)
  select h.id, h.owner_id, 'stats/1', s.seat, h.hand_key, h.site, s.seat = 0,
         case when s.seat = 0 then 'Hero' else h.player_names[2] end,
         case when s.seat = 0 then h.hero_position else 'BB' end,
         1, h.game_format, h.site_anonymization, h.currency, 100, h.big_blind, h.played_at,
         greatest(h.hero_profit, 0), greatest(-h.hero_profit, 0), h.hero_profit, h.hero_profit * 10,
         (array['limped', 'single-raised', '3bet'])[1 + pg_temp.r(1, h.hand_key) % 3],
         (array[150, 500, 1000, 2000])[1 + pg_temp.r(2, h.hand_key) % 4],
         1, pg_temp.r(3, h.hand_key || s.seat) % 2, 1,
         (pg_temp.r(3, h.hand_key || s.seat) % 2) * (pg_temp.r(4, h.hand_key || s.seat) % 2)
  from public.hands h
  cross join (values (0), (1)) s(seat)
  where h.owner_id = p_owner;

  insert into public.hand_stats_ev (hand_id, owner_id, seat, ev_version, hand_key, applicable, ev_net, ev_net_bb_milli)
  select h.id, h.owner_id, 0, 'ev/1', h.hand_key, pg_temp.r(5, h.hand_key) % 3 <> 0, 5, 50
  from public.hands h
  where h.owner_id = p_owner and pg_temp.r(6, h.hand_key) % 2 = 0;

  insert into public.hand_analysis (hand_id, owner_id, analysis_version, status, hero_seat, grade, score,
                                    decisions, analysed, pot_type)
  select h.id, h.owner_id, 'analysis/3', 'full', 0,
         (array['perfect', 'good', 'mistake', 'blunder'])[1 + pg_temp.r(7, h.hand_key) % 4],
         50, 2, 2, (array['single-raised', '3bet'])[1 + pg_temp.r(8, h.hand_key) % 2]
  from public.hands h
  where h.owner_id = p_owner and pg_temp.r(9, h.hand_key) % 5 <> 0;

  insert into public.decision_analysis (hand_id, owner_id, analysis_version, ord, action_index, street, action,
                                        status, node, scenario, source, grade, score, ev_loss_bb, ev_loss_pot,
                                        options, facts)
  select a.hand_id, a.owner_id, a.analysis_version, d.ord, d.ai, d.street, d.act, 'analysed', 'n', d.scenario, d.source,
         (array['perfect', 'inaccurate', 'mistake', 'blunder'])[1 + pg_temp.r(10 + d.ord, h.hand_key) % 4],
         40, (pg_temp.r(12 + d.ord, h.hand_key) % 30) / 10.0, 0.1,
         jsonb_build_array(jsonb_build_object('action', d.act, 'ev', 0), jsonb_build_object('action', 'call', 'ev', 1)),
         case when d.street = 'preflop'
              then jsonb_build_object('handClass', 'AKo', 'position', h.hero_position,
                                      'chart', jsonb_build_object('set', 'nlhe-cash-6max-100bb', 'line', 'fffrf'))
              else jsonb_build_object('position', h.hero_position) end
  from public.hand_analysis a
  join public.hands h on h.id = a.hand_id
  cross join (values (0, 5, 'preflop', 'fold', 'vs-open', 'chart'),
                     (1, 11, 'river', 'check', 'pfr-ip-vs-bet', 'solver')) d(ord, ai, street, act, scenario, source)
  where a.owner_id = p_owner;

  insert into public.pool_hand_seats (hand_id, owner_id, membership_version, site_id, field_key, seats)
  select h.id, h.owner_id, 'analytics/1', h.site, coalesce(h.field_key, 'f'),
         json_build_array(json_build_array(h.player_names[2], (h.hero_profit % 7) / 4.0,
                                           json_build_object('vpip', json_build_array(pg_temp.r(14, h.hand_key) % 2, 1))))
  from public.hands h
  where h.owner_id = p_owner;
  perform public.pool_rollups_rebuild(p_owner);
end;
$$;

alter table public.hands disable trigger hands_aof_divert_before_insert;
select pg_temp.add_hands('00000000-0000-0000-0000-0000000af0a1',
  array(select 'a:' || i from generate_series(1, 60) i)
  || array(select 'ggpoker:AF' || (1000 + i) from generate_series(1, 28) i)
  || array['standard:AF2001', 'standard:AF2002', 'standard:AF2003', 'standard:AF3001', 'ggpoker:AF3001']);
select pg_temp.add_hands('00000000-0000-0000-0000-0000000af0b1',
  array(select 'b:' || i from generate_series(1, 20) i)
  || array(select 'ggpoker:AF' || (9000 + i) from generate_series(1, 10) i));
alter table public.hands enable trigger hands_aof_divert_before_insert;
select pg_temp.add_below('00000000-0000-0000-0000-0000000af0a1');
select pg_temp.add_below('00000000-0000-0000-0000-0000000af0b1');

create temporary table snap (tag text, tbl text, r jsonb);
create function pg_temp.snapshot(p_owner uuid, p_tag text) returns void language plpgsql as $$
declare t text;
begin
  foreach t in array array['library_hand_counts', 'library_hero_counts', 'hero_rollups', 'hero_report_rows',
    'player_stats', 'analysis_hand_rows', 'analysis_month_hands', 'analysis_leak_rows', 'analysis_leak_totals',
    'analysis_leak_stake_totals', 'analysis_overview_hands', 'analysis_overview_decisions',
    'analysis_overview_flags', 'analysis_overview_keys', 'analysis_graded_sites',
    'preflop_decision_rows', 'preflop_decision_totals', 'pool_players', 'pool_player_stats'] loop
    execute format('insert into snap select %L, %L, to_jsonb(x) - ''first_played_at'' - ''last_played_at'' - ''seen_exact''
                    from public.%I x where owner_id = $1', p_tag, t, t) using p_owner;
  end loop;
end;
$$;
-- The summary tables whose rows differ from what the rebuilds count.
create function pg_temp.drift(p_owner uuid) returns text[] language plpgsql as $$
declare v text[];
begin
  delete from snap;
  perform pg_temp.snapshot(p_owner, 'kept');
  perform public.library_counts_rebuild(p_owner);
  perform public.report_summaries_rebuild(p_owner);
  perform public.analysis_leak_summaries_rebuild(p_owner);
  perform public.preflop_decision_rows_rebuild(p_owner);
  perform public.pool_rollups_rebuild(p_owner);
  perform pg_temp.snapshot(p_owner, 'rebuilt');
  select array_agg(distinct x.tbl order by x.tbl) into v from (
    (select tbl, r from snap where tag = 'kept' except all select tbl, r from snap where tag = 'rebuilt')
    union all
    (select tbl, r from snap where tag = 'rebuilt' except all select tbl, r from snap where tag = 'kept')) x;
  return v;
end;
$$;

create temporary table af_ids as
  select id, owner_id from public.hands where public.aof_key_of(hand_key) is not null;

select is((select count(*)::int from af_ids), 43, 'the data: 43 AF rows in hands (33 of A, 10 of B)');
select is(pg_temp.drift('00000000-0000-0000-0000-0000000af0a1'), null,
  '... and A''s summaries are what the rebuilds count');
select ok((select count(*) from public.hand_stats s where s.hand_id in (select id from af_ids)) > 0
          and (select count(*) from public.analysis_leak_rows s where s.hand_id in (select id from af_ids)) > 0
          and (select count(*) from public.pool_hand_seats s where s.hand_id in (select id from af_ids)) > 0
          and (select count(*) from public.derive_queue s where s.hand_id in (select id from af_ids)) > 0
          and (select count(*) from public.library_hand_counts where owner_id = '00000000-0000-0000-0000-0000000af0a1') > 0,
  '... with statistics, analysis, pool seats and queue rows under the AF hands');

-- ---------------------------------------------------------------- the move --

-- One AoF row of A is there already (a later upload): the move keeps it.
insert into public.aof_hands (owner_id, hand_key, phf, site)
values ('00000000-0000-0000-0000-0000000af0a1', 'ggpoker:AF1001', '{"schema":"phf/1","kept":true}', 'ggpoker');

select is(public.aof_hands_move(10, '00000000-0000-0000-0000-0000000af0a1'), '{"moved": 10, "remaining": 23}'::jsonb,
  'a batch moves 10 of A''s and tells what is left');
create function pg_temp.move_all(p_owner uuid) returns integer language plpgsql as $$
declare v jsonb; n integer := 0;
begin
  loop
    v := public.aof_hands_move(10, p_owner);
    n := n + (v ->> 'moved')::int;
    exit when (v ->> 'remaining')::int = 0;
  end loop;
  return n;
end;
$$;
select is(pg_temp.move_all('00000000-0000-0000-0000-0000000af0a1'), 23, 'looping moves the rest of A''s');
select is((select count(*)::int from public.hands where owner_id = '00000000-0000-0000-0000-0000000af0a1'
             and (hand_key like 'ggpoker:AF%' or hand_key like 'standard:AF%')), 0, 'no AF key of A is left in hands');
select is((select count(*)::int from public.hands where owner_id = '00000000-0000-0000-0000-0000000af0a1'), 60,
  '... and A''s 60 ordinary hands stay');
select is((select count(*)::int from public.aof_hands where owner_id = '00000000-0000-0000-0000-0000000af0a1'), 32,
  'every one is in aof_hands (standard:AF3001 and ggpoker:AF3001 as one)');
select is((select array_agg(hand_key order by hand_key) from public.aof_hands
            where owner_id = '00000000-0000-0000-0000-0000000af0a1' and hand_key like 'ggpoker:AF2%'),
  array['ggpoker:AF2001', 'ggpoker:AF2002', 'ggpoker:AF2003'], '... the generic reader''s keys as GG''s');
select is((select phf ->> 'kept' from public.aof_hands where owner_id = '00000000-0000-0000-0000-0000000af0a1'
             and hand_key = 'ggpoker:AF1001'), 'true', '... an AoF row already there kept');
select is((select standard_text from public.aof_hands where owner_id = '00000000-0000-0000-0000-0000000af0a1'
             and hand_key = 'ggpoker:AF1002'), 'std', '... the stored text copied');
select is(pg_temp.drift('00000000-0000-0000-0000-0000000af0a1'), null,
  'every summary of A is what the rebuilds count from the hands left');
select ok((select count(*) from public.hand_stats where hand_id in (select id from af_ids where owner_id = '00000000-0000-0000-0000-0000000af0a1')) = 0
          and (select count(*) from public.hand_stats_ev where hand_id in (select id from af_ids where owner_id = '00000000-0000-0000-0000-0000000af0a1')) = 0
          and (select count(*) from public.hand_analysis where hand_id in (select id from af_ids where owner_id = '00000000-0000-0000-0000-0000000af0a1')) = 0
          and (select count(*) from public.analysis_leak_rows where hand_id in (select id from af_ids where owner_id = '00000000-0000-0000-0000-0000000af0a1')) = 0
          and (select count(*) from public.hero_report_rows where hand_id in (select id from af_ids where owner_id = '00000000-0000-0000-0000-0000000af0a1')) = 0
          and (select count(*) from public.pool_hand_seats where hand_id in (select id from af_ids where owner_id = '00000000-0000-0000-0000-0000000af0a1')) = 0
          and (select count(*) from public.derive_queue where hand_id in (select id from af_ids where owner_id = '00000000-0000-0000-0000-0000000af0a1')) = 0,
  'the per-hand rows under the moved hands are gone');
select is((select count(*)::int from public.library_counts_stale where owner_id = '00000000-0000-0000-0000-0000000af0a1'), 0,
  '... without marking the library stale');
select is((select count(*)::int from public.hand_tombstones where owner_id = '00000000-0000-0000-0000-0000000af0a1'), 0,
  'a move leaves no tombstone');
select is((select count(*)::int from public.hands where owner_id = '00000000-0000-0000-0000-0000000af0b1'), 30,
  'B''s hands were not touched by A''s move');
select is(public.aof_hands_move(1000), '{"moved": 10, "remaining": 0}'::jsonb, 'with no owner it moves everyone''s');
select is(pg_temp.drift('00000000-0000-0000-0000-0000000af0b1'), null, '... B''s summaries exact too');
select is(public.aof_hands_move(1000), '{"moved": 0, "remaining": 0}'::jsonb, 'a second run moves nothing');

-- ------------------------------------------------------------- the trigger --

select pg_temp.act_as('00000000-0000-0000-0000-0000000af0a1');
insert into public.hands (owner_id, hand_key, phf, site, played_at)
values ('00000000-0000-0000-0000-0000000af0a1', 'ggpoker:AF4001', pg_temp.phf('ggpoker', 'AF4001'), 'GGPoker', '2026-12-01 12:00+00'),
       ('00000000-0000-0000-0000-0000000af0a1', 'ggpoker:HD4002', pg_temp.phf('ggpoker', 'HD4002'), 'ggpoker', '2026-12-01 12:00+00');
select pg_temp.act_as('00000000-0000-0000-0000-0000000af0a1');
select is((select count(*)::int from public.hands where hand_key = 'ggpoker:AF4001'), 0, 'an AF insert into hands stays out of hands');
select is((select site || '/' || origin from public.aof_hands where hand_key = 'ggpoker:AF4001'), 'ggpoker/web',
  '... and is in aof_hands, the caller''s');
select is((select count(*)::int from public.hands where hand_key = 'ggpoker:HD4002'), 1, 'an ordinary hand goes to hands');
select lives_ok($$ insert into public.hands (owner_id, hand_key, phf, site)
                   values ('00000000-0000-0000-0000-0000000af0a1', 'ggpoker:AF4001', pg_temp.phf('ggpoker', 'AF4001'), 'ggpoker') $$,
  'inserting the same AF hand again is no error');
select is((select count(*)::int from public.aof_hands where hand_key = 'ggpoker:AF4001'), 1, '... and no second row');
-- Another account's owner id in the row: the caller's account gets it.
insert into public.hands (owner_id, hand_key, phf, site)
values ('00000000-0000-0000-0000-0000000af0b1', 'ggpoker:AF4003', pg_temp.phf('ggpoker', 'AF4003'), 'ggpoker');
reset role;
select is((select owner_id::text from public.aof_hands where hand_key = 'ggpoker:AF4003'),
  '00000000-0000-0000-0000-0000000af0a1', 'a diverted row is always the caller''s');

-- ------------------------------------------------------------------ put --

select pg_temp.act_as('00000000-0000-0000-0000-0000000af0a1');
select is(public.aof_hands_put(jsonb_build_array(
    jsonb_build_object('hand_key', 'ggpoker:AF5001', 'phf', pg_temp.phf('ggpoker', 'AF5001')),
    jsonb_build_object('hand_key', 'ggpoker:AF5002', 'phf', pg_temp.phf('standard', 'AF5002')),
    jsonb_build_object('hand_key', 'ggpoker:AF5003', 'phf', pg_temp.phf('ggpoker', 'AF5003'), 'standard_text', 'the text'),
    jsonb_build_object('hand_key', 'ggpoker:AF5001', 'phf', pg_temp.phf('ggpoker', 'AF5001')),
    jsonb_build_object('hand_key', 'ggpoker:HD5004', 'phf', pg_temp.phf('ggpoker', 'HD5004')),
    jsonb_build_object('hand_key', 'ggpoker:AF5099', 'phf', pg_temp.phf('ggpoker', 'AF5005')),
    jsonb_build_object('hand_key', 'ggpoker:AF4001', 'phf', pg_temp.phf('ggpoker', 'AF4001')))) - 'rows',
  '{"received": 7, "inserted": 3, "duplicates": 2, "rejected": 2}'::jsonb,
  'aof_hands_put: new hands in, duplicates (in the page, stored already) and bad ones counted');
select is((select jsonb_agg(r ->> 'status' || coalesce(':' || (r ->> 'reason'), '')) from jsonb_array_elements(
    public.aof_hands_put(jsonb_build_array(
      jsonb_build_object('hand_key', 'ggpoker:HD5004', 'phf', pg_temp.phf('ggpoker', 'HD5004')),
      jsonb_build_object('hand_key', 'ggpoker:AF5099', 'phf', pg_temp.phf('ggpoker', 'AF5005')),
      jsonb_build_object('hand_key', 'ggpoker:AF5002', 'phf', pg_temp.phf('standard', 'AF5002'))))
    -> 'rows') r),
  '["rejected:not-aof", "rejected:hand-key", "duplicate"]'::jsonb, '... each row''s status and reason');
select is((select (public.aof_hands_put(jsonb_build_array(
    jsonb_build_object('hand_key', 'ggpoker:AF5001', 'phf', pg_temp.phf('ggpoker', 'AF5001')),
    jsonb_build_object('hand_key', 'ggpoker:AF5003', 'phf', pg_temp.phf('ggpoker', 'AF5003')))) ->> 'inserted')::int),
  0, 're-uploading is a no-op');
select is((select (phf is null)::text || '/' || standard_text || '/' || big_blind || '/' || player_count
             from public.aof_hands where hand_key = 'ggpoker:AF5003'),
  'true/the text/50/3', 'a verified text is kept instead of the PHF; the stake columns are filled');
select is((select site from public.aof_hands where hand_key = 'ggpoker:AF5002'), 'standard',
  'a generic reader''s hand is stored under the GG key');
select throws_ok($$ select public.aof_hands_put('[]'::jsonb, 'web') $$, '22023', null, 'web origin is refused');
select throws_ok($$ insert into public.aof_hands (owner_id, hand_key, phf, site)
                    values ('00000000-0000-0000-0000-0000000af0a1', 'ggpoker:AF6001', '{}', 'ggpoker') $$,
  '42501', null, 'a client cannot write aof_hands directly');

-- ------------------------------------------------------------------ pull --

select is((select count(*)::int from public.aof_hands_since()), 0, 'rows younger than a minute are not served yet');
reset role;
update public.aof_hands set created_at = now() - interval '2 minutes';
select pg_temp.act_as('00000000-0000-0000-0000-0000000af0a1');
create temporary table page1 as select * from public.aof_hands_since(null, 20);
create temporary table page2 as select * from public.aof_hands_since((select max(seq) from page1), 1000);
select is((select count(*)::int from page1), 20, 'a page holds p_limit rows');
select is((select count(*)::int from page1) + (select count(*)::int from page2),
  (select count(*)::int from public.aof_hands), 'the next page after the last seq has the rest, A''s rows only');
select ok((select max(seq) from page1) < (select min(seq) from page2)
          and not exists (select 1 from page1 join page2 using (hand_key)), '... in seq order, no row twice');
select is((select count(*)::int from public.aof_hands_get(array['ggpoker:AF5001', 'standard:AF5003', 'ggpoker:AF9001'])), 2,
  'aof_hands_get: the caller''s hands among the keys (the generic spelling too)');
select is((select standard_text from public.aof_hands_get(array['ggpoker:AF5003'])), 'the text', '... their content');

select pg_temp.act_as('00000000-0000-0000-0000-0000000af0b1');
select is((select count(*)::int from public.aof_hands), 10, 'B sees only its own aof_hands');
select is((select count(*)::int from public.aof_hands_get(array['ggpoker:AF5001'])), 0, '... gets none of A''s');
select is((select count(*)::int from public.aof_hands_since() s where s.hand_key = 'ggpoker:AF5001'), 0, '... pulls none of A''s');
select is(public.delete_aof_hands_by_key(array['ggpoker:AF5001']), '{"deleted": 0, "keys": []}'::jsonb,
  '... and cannot delete A''s');

select pg_temp.act_as_anon();
select throws_ok($$ select * from public.aof_hands_since() $$, '42501', null, 'anon cannot pull');

-- --------------------------------------------------------------- deleting --

select pg_temp.act_as('00000000-0000-0000-0000-0000000af0a1');
select is(public.delete_aof_hands_by_key(array['ggpoker:AF5001', 'standard:AF5002']),
  '{"deleted": 2, "keys": ["ggpoker:AF5001", "ggpoker:AF5002"]}'::jsonb, 'A deletes its AoF hands by key');
reset role;
select is((select array_agg(hand_key order by hand_key) from public.hand_tombstones
            where owner_id = '00000000-0000-0000-0000-0000000af0a1' and hand_id is null),
  array['ggpoker:AF5001', 'ggpoker:AF5002'], '... each with a tombstone');

select pg_temp.act_as('00000000-0000-0000-0000-0000000af0a1');
select is((public.delete_all_hands('DELETE') ->> 'done'), 'true', 'delete all hands');
reset role;
select is((select count(*)::int from public.aof_hands where owner_id = '00000000-0000-0000-0000-0000000af0a1'), 0,
  '... takes A''s AoF hands too');
select is((select count(*)::int from public.hands where owner_id = '00000000-0000-0000-0000-0000000af0a1'), 0,
  '... and its hands');
select is((select count(*)::int from public.aof_hands where owner_id = '00000000-0000-0000-0000-0000000af0b1'), 10,
  'B''s AoF hands stay');

select * from finish();
rollback;
