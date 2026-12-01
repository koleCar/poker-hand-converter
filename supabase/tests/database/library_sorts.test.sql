-- pgTAP: the Hands list's orders (web parity M3) --
-- `20271130220000_library_page_sorts.sql`.
--
-- What has to hold:
--
--   * every new order (potAsc, stakes, stakesAsc, position, positionDesc)
--     lists in the app's order (`rail_store::hand_list::SORTS`): the stakes'
--     and the seats' ties by time, newest first, a hand without a time last
--     among them; no hero last, both ways (`hands_hero_position_ok` lets
--     only known seats in, so the app's "unknown seat" rank never applies);
--   * the keyset (`next` -> `p_after`) walks every hand exactly once in
--     every order, one, two and three at a time - across ties of value, of
--     time, and a hand without a time;
--   * the existing orders are unchanged (and their cursor keeps its shape);
--   * a filter and an order together;
--   * the pot's and the result's orders in big blinds with sortUnit 'bb'
--     (`20271130230000_library_page_sort_unit.sql`, the app's SORTS): the
--     amount over the big blind, ties newest first, no result last; and in
--     money ('money', or absent) as before.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(33);

insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-0000000050a1', 'sorts.a@example.com', now(), now());

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end;
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated;

-- Eight hands (ids ...5001-5008):
--   n  seat    big blind  time        pot
--   1  BTN     200        10-06       1500
--   2  UTG     200        10-05        900
--   3  (none)   10        10-04         20
--   4  CO      100        10-03       4000
--   5  SB      200        (none)       600
--   6  UTG      10        10-02        300
--   7  BB      100        10-03       300   (4's time: a tie by time)
--   8  MP       50        10-01       100
insert into public.hands (id, owner_id, hand_key, phf, standard_text, site, game_format, variant, limit_type,
                          currency, currency_minor_units, currency_symbol, small_blind, big_blind, max_seats, player_count,
                          played_at, hero_seat, hero_position, hero_cards, hero_hand_class, board_cards, player_names,
                          went_to_showdown, total_pot, hero_profit, site_hand_id)
select ('00000000-0000-0000-0000-00000000500' || v.n)::uuid, '00000000-0000-0000-0000-0000000050a1', 'pokerstars:s' || v.n,
       '{"schema":"phf/1"}', 'std', 'pokerstars', 'cash', 'holdem', 'nl', 'USD', 100, '$', v.bb / 2, v.bb, 9, 9,
       v.at, case when v.seat is null then null else 1 end, v.seat, '{Ah,Kh}', 'AKs', '{}', '{}', false, v.pot, v.won, 's' || v.n
from (values
  (1, 'BTN', 200, '2026-10-06T12:00:00Z'::timestamptz, 1500, 500),
  (2, 'UTG', 200, '2026-10-05T12:00:00Z', 900, -300),
  (3, null, 10, '2026-10-04T12:00:00Z', 20, null),
  (4, 'CO', 100, '2026-10-03T12:00:00Z', 4000, -1000),
  (5, 'SB', 200, null, 600, 100),
  (6, 'UTG', 10, '2026-10-02T12:00:00Z', 300, 50),
  (7, 'BB', 100, '2026-10-03T12:00:00Z', 300, 0),
  (8, 'MP', 50, '2026-10-01T12:00:00Z', 100, 20)) v(n, seat, bb, at, pot, won);

-- Every page of an order, walked with the cursor, `p_limit` at a time.
create function pg_temp.walk(p_filter jsonb, p_limit integer) returns text
language plpgsql as $$
declare
  v_after jsonb := null;
  v_page  jsonb;
  v_out   text := '';
  v_pages integer := 0;
begin
  loop
    v_page := public.library_page(p_filter, v_after, p_limit);
    v_out := v_out || coalesce((select string_agg(right(r ->> 'handKey', 1), '' order by o)
                                  from jsonb_array_elements(v_page -> 'rows') with ordinality as t(r, o)), '');
    v_after := v_page -> 'next';
    v_pages := v_pages + 1;
    exit when v_after is null or jsonb_typeof(v_after) = 'null' or v_pages > 20;
  end loop;
  return v_out;
end;
$$;
-- The same order one, two and three at a time, or what differs.
create function pg_temp.walks(p_sort text) returns text language sql as $$
  select case when pg_temp.walk(jsonb_build_object('sort', p_sort), 1) = pg_temp.walk(jsonb_build_object('sort', p_sort), 2)
               and pg_temp.walk(jsonb_build_object('sort', p_sort), 2) = pg_temp.walk(jsonb_build_object('sort', p_sort), 3)
              then pg_temp.walk(jsonb_build_object('sort', p_sort), 1)
              else pg_temp.walk(jsonb_build_object('sort', p_sort), 1) || '/' || pg_temp.walk(jsonb_build_object('sort', p_sort), 2)
                   || '/' || pg_temp.walk(jsonb_build_object('sort', p_sort), 3) end;
$$;
-- The same in big blinds, or what differs.
create function pg_temp.walks_bb(p_sort text) returns text language sql as $$
  select case when pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 1)
                   = pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 2)
               and pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 2)
                   = pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 3)
              then pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 1)
              else pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 1) || '/'
                   || pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 2) || '/'
                   || pg_temp.walk(jsonb_build_object('sort', p_sort, 'sortUnit', 'bb'), 3) end;
$$;
grant execute on function pg_temp.walk(jsonb, integer), pg_temp.walks(text), pg_temp.walks_bb(text) to authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-0000000050a1');

-- The whole list in one page, then walked.
select is(pg_temp.walk('{"sort":"potAsc"}', 100), '38675214', 'potAsc: the smallest pot first, ties by id');
select is(pg_temp.walks('potAsc'), '38675214', '... walked one, two and three at a time');
select is(pg_temp.walk('{"sort":"stakes"}', 100), '12574836', 'stakes: the biggest blind first, ties newest first, no time last');
select is(pg_temp.walks('stakes'), '12574836', '... walked');
select is(pg_temp.walk('{"sort":"stakesAsc"}', 100), '36874125', 'stakesAsc: the smallest blind first, ties newest first');
select is(pg_temp.walks('stakesAsc'), '36874125', '... walked');
select is(pg_temp.walk('{"sort":"position"}', 100), '26841573',
          'position: UTG to BB in preflop order, ties newest first, no hero last');
select is(pg_temp.walks('position'), '26841573', '... walked');
select is(pg_temp.walk('{"sort":"positionDesc"}', 100), '75148263',
          'positionDesc: BB to UTG, ties newest first, no hero last');
select is(pg_temp.walks('positionDesc'), '75148263', '... walked');

-- The existing orders, as before.
select is(pg_temp.walks('newest'), '12374685', 'newest: unchanged (ties by id, no time last)');
select is(pg_temp.walks('oldest'), '86473215', 'oldest: unchanged');
select is(pg_temp.walks('pot'), '41257683', 'pot: unchanged');
select is(pg_temp.walks('won'), '15687243', 'won: unchanged (no result last)');
select is(pg_temp.walks('lost'), '42786513', 'lost: unchanged');

-- The cursors.
select is((select array_agg(k order by k) from jsonb_object_keys(public.library_page('{"sort":"pot"}', null, 2) -> 'next') k),
          array['id', 'value'], 'a column''s order keeps its cursor {value, id}');
select is((select array_agg(k order by k) from jsonb_object_keys(public.library_page('{"sort":"stakes"}', null, 2) -> 'next') k),
          array['at', 'id', 'value'], 'an order with ties by time adds the row''s time');
select is(public.library_page('{"sort":"stakes"}', null, 2) -> 'next' -> 'value', '200'::jsonb, '... the value is the big blind');
select is(public.library_page('{"sort":"position"}', null, 1) -> 'next' -> 'value', '1'::jsonb, '... or the seat''s rank');
select is(public.library_page('{"sort":"stakes"}', null, 3) -> 'next' -> 'at', 'null'::jsonb,
          '... null after a hand without a time');
select is(public.library_page('{"sort":"position"}', '{"value":null,"id":"00000000-0000-0000-0000-000000005003"}', 10) -> 'rows',
          '[]'::jsonb, 'after the last (no hero) nothing follows');

-- A filter and an order together.
select is(pg_temp.walk('{"sort":"position","positions":["UTG","BB","SB"]}', 1), '2657', 'a filter and an order, walked');
select is(pg_temp.walk('{"sort":"stakesAsc","from":"2026-10-03T00:00:00Z"}', 2), '37412', '... and a range');
select is(pg_temp.walk('{"sort":"potAsc","stakes":["USD:200"]}', 1), '521', '... and a stake');

-- In big blinds (pot / bb: 1 7.5, 2 4.5, 3 2, 4 40, 5 3, 6 30, 7 3, 8 2;
-- result / bb: 1 2.5, 2 -1.5, 3 none, 4 -10, 5 0.5, 6 5, 7 0, 8 0.4).
select is(pg_temp.walks_bb('pot'), '46127538', 'pot in bb: the biggest first, ties newest first, no time last');
select is(pg_temp.walks_bb('potAsc'), '38752164', 'potAsc in bb: the smallest first, ties newest first');
select is(pg_temp.walks_bb('won'), '61587243', 'won in bb: the best first, no result last');
select is(pg_temp.walks_bb('lost'), '42785163', 'lost in bb: the worst first, no result last');
select is(pg_temp.walk('{"sort":"pot","sortUnit":"money"}', 2), '41257683', 'pot in money: the column, as before');
select is((select array_agg(k order by k) from jsonb_object_keys(
            public.library_page('{"sort":"won","sortUnit":"bb"}', null, 2) -> 'next') k),
          array['at', 'id', 'value'], 'a bb order''s cursor carries the row''s time');
select is(pg_temp.walk('{"sort":"lost","sortUnit":"bb","stakes":["USD:200"]}', 1), '251',
          '... and a filter with it');

select throws_ok($$ select public.library_page('{"sort":"position; drop table public.hands"}') $$, '22023', null,
                 'an unknown order is refused, never spliced in');
select is(jsonb_array_length(public.library_page('{"sort":"positionDesc"}', null, 100) -> 'rows'), 8, 'every hand listed once');

select * from finish();
rollback;
