-- pgTAP: All-in or Fold access (`20271206120000_aof_access.sql`).
--
--   * the rule: an admin, or Pro right now with the admin's approval
--     (`profiles.aof_access`); "Pro" is the account's own plan, with the
--     enforcement switch off as on;
--   * `aof_tables` is read by an admin and an approved Pro account; an
--     approved account without Pro (never had it, or it ended), an
--     unapproved Pro account and anon read nothing;
--   * a Pro that ends takes the access and leaves the flag;
--   * a ban in force blocks it too (the flag stays): lifted or run out, the
--     access is back;
--   * only an admin sets the flag (`admin_set_aof_access`, logged); an
--     account cannot set its own, by the function or by an update;
--   * `my_profile()` tells the app `aofAccess` and `aofAccessUntil`;
--     `admin_user()` tells the admin the flag and the rule;
--   * `billing_plan_state()` answers as before.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(57);

-- a0a1 admin, a0a2 approved Pro (granted, no end), a0a3 approved Pro until a
-- day, a0a4 approved and Free, a0a5 approved and its Pro ended, a0a6 Pro but
-- not approved, a0a7 approved Pro by a subscription, a0a8 a moderator.
insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-00000000a0a1', 'aofacc.admin@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0a2', 'aofacc.pro@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0a3', 'aofacc.until@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0a4', 'aofacc.free@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0a5', 'aofacc.ended@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0a6', 'aofacc.unapproved@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0a7', 'aofacc.payer@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000a0a8', 'aofacc.mod@example.com', now(), now());
update public.profiles set username = 'aofacc_admin', role = 'admin' where id = '00000000-0000-0000-0000-00000000a0a1';
update public.profiles set username = 'aofacc_pro', plan = 'pro', aof_access = true
 where id = '00000000-0000-0000-0000-00000000a0a2';
update public.profiles set username = 'aofacc_until', plan = 'pro', current_period_end = '2099-01-31T23:59:59Z',
       aof_access = true
 where id = '00000000-0000-0000-0000-00000000a0a3';
update public.profiles set username = 'aofacc_free', aof_access = true where id = '00000000-0000-0000-0000-00000000a0a4';
update public.profiles set username = 'aofacc_ended', plan = 'pro', current_period_end = now() - interval '1 day',
       aof_access = true
 where id = '00000000-0000-0000-0000-00000000a0a5';
update public.profiles set username = 'aofacc_unapproved', plan = 'pro' where id = '00000000-0000-0000-0000-00000000a0a6';
update public.profiles set username = 'aofacc_payer', plan = 'pro', plan_status = 'active', plan_period = 'month',
       current_period_end = now() + interval '20 days', billing_subscription_id = 'sub_test_aofacc', aof_access = true
 where id = '00000000-0000-0000-0000-00000000a0a7';
update public.profiles set username = 'aofacc_mod', role = 'moderator' where id = '00000000-0000-0000-0000-00000000a0a8';

insert into public.aof_tables (id, kind, label, data) values
  ('aofacc-4max-8bb', 'table', 'Access test', '{"format": "rail-aof/1", "id": "aofacc-4max-8bb", "nodes": []}'::jsonb);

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
-- What a user reads of the test document.
create function pg_temp.reads() returns bigint language sql as $$
  select count(*) from public.aof_tables where id = 'aofacc-4max-8bb';
$$;
grant execute on function pg_temp.act_as(uuid), pg_temp.act_as_anon(), pg_temp.reads() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- The flag, the functions, the policy
-- ---------------------------------------------------------------------------

select col_default_is('public', 'profiles', 'aof_access', 'false', 'profiles.aof_access is off by default');
select col_not_null('public', 'profiles', 'aof_access', '... and never null');
select ok(has_function_privilege('authenticated', 'public.has_aof_access()', 'execute')
          and not has_function_privilege('anon', 'public.has_aof_access()', 'execute'),
  'has_aof_access: signed-in callers only');
select ok(not has_function_privilege('authenticated', 'public.aof_access_of(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.aof_access_of(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.billing_account_plan_state(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.billing_account_plan_state(uuid)', 'execute'),
  'what takes an owner (an oracle on other accounts) has no client');
select ok(has_function_privilege('authenticated', 'public.admin_set_aof_access(uuid, boolean, text)', 'execute')
          and not has_function_privilege('anon', 'public.admin_set_aof_access(uuid, boolean, text)', 'execute'),
  'admin_set_aof_access: signed-in callers (it refuses a non-admin itself), not anon');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('aof_access_of', 'has_aof_access', 'admin_set_aof_access', 'billing_account_plan_state',
                                'billing_plan_state', 'my_profile', 'admin_user')
              and not (p.prosecdef and p.proconfig @> array['search_path=""'])),
  null, 'every definer here pins search_path to empty');
select is(
  (select array_agg(p.policyname::text order by 1) from pg_policies p
    where p.schemaname = 'public' and p.tablename = 'aof_tables'),
  array['aof_tables_read'],
  'aof_tables has one policy, the read has_aof_access lets through');

-- ---------------------------------------------------------------------------
-- Who reads the tables (enforcement off, as today)
-- ---------------------------------------------------------------------------

select is((select enforcement_enabled from public.billing_settings where id), false, 'enforcement is off');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a1');
select is(pg_temp.reads(), 1::bigint, 'an admin reads the tables');
select is(public.my_profile() -> 'aofAccess', 'true'::jsonb, '... my_profile says aofAccess');
select is(public.my_profile() -> 'aofAccessUntil', 'null'::jsonb, '... with no end');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a2');
select is(pg_temp.reads(), 1::bigint, 'an approved Pro account (granted, no end) reads the tables');
select ok(public.has_aof_access(), '... has_aof_access says so');
select is(public.my_profile() -> 'aofAccessUntil', 'null'::jsonb, '... with no end');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a3');
select is(pg_temp.reads(), 1::bigint, 'an approved Pro account until a day reads the tables');
select is(public.my_profile() ->> 'aofAccessUntil', '2099-01-31T23:59:59.000Z', '... until the Pro''s end, UTC');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a7');
select is(pg_temp.reads(), 1::bigint, 'an approved paying Pro account reads the tables');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a4');
select is(pg_temp.reads(), 0::bigint, 'an approved account without Pro reads nothing (enforcement off or not)');
select is(public.my_profile() -> 'aofAccess', 'false'::jsonb, '... my_profile says no');
select is(public.my_profile() -> 'aofAccessUntil', 'null'::jsonb, '... and no end');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a5');
select is(pg_temp.reads(), 0::bigint, 'an approved account whose Pro ended reads nothing');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a6');
select is(pg_temp.reads(), 0::bigint, 'a Pro account nobody approved reads nothing');
select ok(not public.has_aof_access(), '... has_aof_access says no');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a8');
select is(pg_temp.reads(), 0::bigint, 'a moderator (no Pro, not approved) reads nothing');

select pg_temp.act_as_anon();
select throws_ok($$select count(*) from public.aof_tables$$, '42501', null, 'anon cannot read the tables at all');
select throws_ok($$select public.has_aof_access()$$, '42501', null, '... nor ask has_aof_access');

-- ---------------------------------------------------------------------------
-- The Pro ends: the access goes, the flag stays
-- ---------------------------------------------------------------------------

reset role;
update public.profiles set current_period_end = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-00000000a0a3';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a3');
select is(pg_temp.reads(), 0::bigint, 'once the Pro ends the approved account reads nothing');
select is(public.my_profile() -> 'aofAccess', 'false'::jsonb, '... my_profile says no');
reset role;
select is((select aof_access from public.profiles where id = '00000000-0000-0000-0000-00000000a0a3'), true,
  '... and the approval is still there');
update public.profiles set current_period_end = '2099-01-31T23:59:59Z' where id = '00000000-0000-0000-0000-00000000a0a3';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a3');
select is(pg_temp.reads(), 1::bigint, '... so Pro again is access again');

-- ---------------------------------------------------------------------------
-- Enforcement on: the same answers
-- ---------------------------------------------------------------------------

reset role;
update public.billing_settings set enforcement_enabled = true where id;
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a2');
select is(pg_temp.reads(), 1::bigint, 'enforcement on: the approved Pro account still reads');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a4');
select is(pg_temp.reads(), 0::bigint, '... the approved Free one still does not');
reset role;
select is((select plan || ':' || reason || ':' || enforced from public.billing_plan_state('00000000-0000-0000-0000-00000000a0a5')),
  'free:expired:true', 'billing_plan_state as before, enforcement on: an ended grant is Free');
select is((select plan || ':' || reason || ':' || enforced from public.billing_plan_state('00000000-0000-0000-0000-00000000a0a2')),
  'pro:granted:true', '... a grant with no end is Pro');
update public.billing_settings set enforcement_enabled = false where id;
select is((select plan || ':' || reason || ':' || enforced from public.billing_plan_state('00000000-0000-0000-0000-00000000a0a5')),
  'pro:not_enforced:false', '... and enforcement off, everyone is Pro');

-- ---------------------------------------------------------------------------
-- A ban blocks it while it lasts; the flag stays
-- ---------------------------------------------------------------------------

update public.profiles set banned_until = now() + interval '3 days', ban_reason = 'test'
 where id = '00000000-0000-0000-0000-00000000a0a2';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a2');
select is(pg_temp.reads(), 0::bigint, 'an approved Pro account under a ban reads nothing');
select ok(not public.has_aof_access(), '... has_aof_access says no');
select is(public.my_profile() -> 'aofAccess', 'false'::jsonb, '... my_profile says no');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a1');
select is(public.admin_user('00000000-0000-0000-0000-00000000a0a2') -> 'profile' ->> 'aofAccess'
            || '/' || (public.admin_user('00000000-0000-0000-0000-00000000a0a2') -> 'profile' ->> 'aofAllowed'),
  'true/false', '... admin_user: approved, no access');
reset role;
update public.profiles set banned_until = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-00000000a0a2';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a2');
select is(pg_temp.reads(), 1::bigint, 'once the ban runs out it reads again');
reset role;
update public.profiles set banned_until = now() + interval '3 days' where id = '00000000-0000-0000-0000-00000000a0a2';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a2');
select is(pg_temp.reads(), 0::bigint, '... banned again, nothing');
reset role;
update public.profiles set banned_until = null, ban_reason = null where id = '00000000-0000-0000-0000-00000000a0a2';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a2');
select is(pg_temp.reads(), 1::bigint, '... and once the ban is lifted it reads again');
reset role;
update public.profiles set banned_until = now() + interval '3 days' where id = '00000000-0000-0000-0000-00000000a0a1';
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a1');
select is(pg_temp.reads(), 0::bigint, 'a banned admin reads nothing either');
reset role;
update public.profiles set banned_until = null where id = '00000000-0000-0000-0000-00000000a0a1';

-- ---------------------------------------------------------------------------
-- Setting the flag: admins only
-- ---------------------------------------------------------------------------

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a6');
select throws_ok($$select public.admin_set_aof_access('00000000-0000-0000-0000-00000000a0a6', true)$$, '42501', null,
  'an account cannot approve itself');
select throws_ok($$update public.profiles set aof_access = true where id = auth.uid()$$, '42501', null,
  '... nor set its own flag with an update');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a8');
select throws_ok($$select public.admin_set_aof_access('00000000-0000-0000-0000-00000000a0a6', true)$$, '42501', null,
  'a moderator is no admin');
select pg_temp.act_as_anon();
select throws_ok($$select public.admin_set_aof_access('00000000-0000-0000-0000-00000000a0a6', true)$$, '42501', null,
  'anon cannot call it at all');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a1');
select throws_ok($$select public.admin_set_aof_access('00000000-0000-0000-0000-00000000a0a6', null)$$, '22023', null,
  'on or off, nothing else');
select throws_ok($$select public.admin_set_aof_access('00000000-0000-0000-0000-0000000fffff', true)$$, 'P0002', null,
  'an unknown account is refused');
select is(public.admin_set_aof_access('00000000-0000-0000-0000-00000000a0a6', true, 'beta tester'), true,
  'an admin approves a Pro account');
select is(public.admin_user('00000000-0000-0000-0000-00000000a0a6') -> 'profile' -> 'aofAccess', 'true'::jsonb,
  '... admin_user shows the flag');
select is(public.admin_user('00000000-0000-0000-0000-00000000a0a4') -> 'profile' ->> 'aofAccess'
            || '/' || (public.admin_user('00000000-0000-0000-0000-00000000a0a4') -> 'profile' ->> 'aofAllowed'),
  'true/false', '... and the rule: approved without Pro is no access');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a6');
select is(pg_temp.reads(), 1::bigint, '... who now reads the tables');

select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a1');
select is(public.admin_set_aof_access('00000000-0000-0000-0000-00000000a0a6', true), true, 'approving again changes nothing');
select is(public.admin_set_aof_access('00000000-0000-0000-0000-00000000a0a6', false), false, 'an admin withdraws it');
select pg_temp.act_as('00000000-0000-0000-0000-00000000a0a6');
select is(pg_temp.reads(), 0::bigint, '... and the account reads nothing again');

reset role;
select is(
  (select jsonb_agg(jsonb_build_object('actor', m.actor_id, 'reason', m.reason, 'details', m.details) order by m.id)
     from public.moderation_actions m
    where m.action = 'profile.aof_access' and m.target_type = 'profile'
      and m.target_id = '00000000-0000-0000-0000-00000000a0a6'),
  jsonb_build_array(
    jsonb_build_object('actor', '00000000-0000-0000-0000-00000000a0a1', 'reason', 'beta tester',
                       'details', jsonb_build_object('from', false, 'to', true)),
    jsonb_build_object('actor', '00000000-0000-0000-0000-00000000a0a1', 'reason', null,
                       'details', jsonb_build_object('from', true, 'to', false))),
  'each change is logged once in moderation_actions, the repeat not at all');

select * from finish();
rollback;
