-- pgTAP: editing an account from the admin page (`20271201100000_admin_edit_user.sql`).
--
--   * `admin_set_plan` and `admin_set_username` refuse a member, a moderator
--     and anon;
--   * Pro until a date is R6.2's `granted` state: Pro until then, Free after,
--     with the end in `my_entitlements()`'s subscription; Free clears it;
--     a past end, an unknown plan and a live Stripe subscription are refused;
--   * a rename keeps set_username's checks, reserves the old name for the
--     account, and is logged.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;

select plan(21);

insert into auth.users (id, email, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-00000000ae01', 'edit.admin@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000ae02', 'edit.member@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000ae03', 'edit.mod@example.com', now(), now()),
  ('00000000-0000-0000-0000-00000000ae04', 'edit.payer@example.com', now(), now());
update public.profiles set username = 'edit_admin', role = 'admin' where id = '00000000-0000-0000-0000-00000000ae01';
update public.profiles set username = 'edit_member' where id = '00000000-0000-0000-0000-00000000ae02';
update public.profiles set username = 'edit_mod', role = 'moderator' where id = '00000000-0000-0000-0000-00000000ae03';
update public.profiles set username = 'edit_payer', plan = 'pro', plan_status = 'active', plan_period = 'month',
       current_period_end = now() + interval '20 days', billing_subscription_id = 'sub_test_edit'
 where id = '00000000-0000-0000-0000-00000000ae04';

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

-- ------------------------------------------------------------- refusals --

select pg_temp.act_as('00000000-0000-0000-0000-00000000ae02');
select throws_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'pro')$$, '42501', null,
  'a member cannot give themselves Pro');
select throws_ok($$select public.admin_set_username('00000000-0000-0000-0000-00000000ae02', 'renamed_me')$$, '42501', null,
  '... nor rename an account');
select pg_temp.act_as('00000000-0000-0000-0000-00000000ae03');
select throws_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'pro')$$, '42501', null,
  'a moderator is no admin');
select pg_temp.act_as_anon();
select throws_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'pro')$$, '42501', null,
  'anon cannot call it at all');

-- ------------------------------------------------------------- the plan --

select pg_temp.act_as('00000000-0000-0000-0000-00000000ae01');
select throws_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'gold')$$, '22023', null,
  'an unknown plan is refused');
select throws_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'pro', now() - interval '1 day')$$,
  '22023', null, 'an end in the past is refused');
select throws_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae04', 'free')$$, '22023', null,
  'an account paying through Stripe is refused');
select lives_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'pro', '2099-01-31T00:00:00Z', 'tester')$$,
  'an admin gives Pro until a date');

reset role;
update public.billing_settings set enforcement_enabled = true;
select is((select plan || ':' || reason || ':' || valid_until::date::text
             from public.billing_plan_state('00000000-0000-0000-0000-00000000ae02')),
  'pro:granted:2099-01-31', 'the account is Pro, granted, until that date');
select is((select plan_status is null and plan_period is null from public.profiles
            where id = '00000000-0000-0000-0000-00000000ae02'), true, '... with no subscription status or period');
select is((select details -> 'to' ->> 'plan' from public.moderation_actions
            where action = 'profile.plan' and target_id = '00000000-0000-0000-0000-00000000ae02'),
  'pro', '... and the change is logged');

select pg_temp.act_as('00000000-0000-0000-0000-00000000ae02');
select is(public.my_entitlements() -> 'subscription' ->> 'status', null, 'the account sees a grant (no status) ...');
select is((public.my_entitlements() -> 'subscription' ->> 'currentPeriodEnd')::timestamptz, '2099-01-31T00:00:00Z'::timestamptz,
  '... and its end');

reset role;
update public.profiles set current_period_end = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-00000000ae02';
select is((select plan || ':' || reason from public.billing_plan_state('00000000-0000-0000-0000-00000000ae02')),
  'free:expired', 'after the end the account is Free (no payment grace for a grant)');

select pg_temp.act_as('00000000-0000-0000-0000-00000000ae01');
select lives_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'pro')$$, 'Pro with no end');
reset role;
select is((select plan || ':' || reason || ':' || coalesce(valid_until::text, 'none')
             from public.billing_plan_state('00000000-0000-0000-0000-00000000ae02')),
  'pro:granted:none', '... holds with no end');
select pg_temp.act_as('00000000-0000-0000-0000-00000000ae01');
select lives_ok($$select public.admin_set_plan('00000000-0000-0000-0000-00000000ae02', 'free', '2099-01-01T00:00:00Z')$$,
  'back to Free (an end given with Free is ignored)');
reset role;
select is((select plan || ':' || coalesce(current_period_end::text, 'none') from public.profiles
            where id = '00000000-0000-0000-0000-00000000ae02'), 'free:none', '... and Free has no end');

-- --------------------------------------------------------------- rename --

select pg_temp.act_as('00000000-0000-0000-0000-00000000ae01');
select throws_ok($$select public.admin_set_username('00000000-0000-0000-0000-00000000ae02', 'edit_mod')$$, '22023', null,
  'a taken name is refused');
select is(public.admin_set_username('00000000-0000-0000-0000-00000000ae02', 'max_renamed', 'support'), 'max_renamed',
  'an admin renames an account');
reset role;
select is((select reserved_for from public.username_reservations where username_lower = 'edit_member'),
  '00000000-0000-0000-0000-00000000ae02'::uuid, '... and its old name stays reserved for it');

select * from finish();
rollback;
