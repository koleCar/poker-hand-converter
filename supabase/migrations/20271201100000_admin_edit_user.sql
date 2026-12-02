-- Admin: edit an account (owner, 2026-12-01).
--
-- The admin user page (`/admin/users/<id>`) gets an Edit card: the plan, the
-- public name, the role, a ban. Role and ban already have admin writers
-- (`admin_set_role`, `mod_ban`, `mod_unban`, 20261102090000); this adds the
-- other two.
--
--   * `admin_set_plan(id, plan, until, reason)`: Free, or Pro until a chosen
--     instant (null: no end). It writes the state R6.2's
--     `billing_plan_state()` already reads as `granted`: plan 'pro' with no
--     subscription status, `current_period_end` the end. Once that instant
--     passes the account reads as Free (no grace: grace is for a payment
--     that failed). `my_entitlements()` hands the end to the web's Plan panel
--     and the app as `subscription.currentPeriodEnd` with `status` null, so
--     the account sees "Pro until <date>" whether or not enforcement is on.
--     An account that pays through Stripe is refused: the webhook would
--     overwrite the change at the next event.
--   * `admin_set_username(id, name, reason)`: the same checks as
--     `set_username()` (shape, reservations, taken), past "chosen once". The
--     old name stays reserved for the account for a year, as on a change of
--     its own.
--
-- Both refuse a non-admin (42501), log to `moderation_actions` and are on
-- `entitlements.test.sql`'s free list (each refuses a non-admin itself).

begin;

create or replace function public.admin_set_plan(
  p_id uuid,
  p_plan text,
  p_until timestamptz default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p     public.profiles%rowtype;
  v_until timestamptz := case when p_plan = 'pro' then p_until end;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_plan is null or p_plan not in ('free', 'pro') then
    raise exception 'The plan is free or pro.' using errcode = '22023';
  end if;
  if v_until is not null and v_until <= now() then
    raise exception 'The end of the plan must be in the future.' using errcode = '22023';
  end if;
  select * into v_p from public.profiles where id = p_id for update;
  if not found then
    raise exception 'No profile for that account.' using errcode = 'P0002';
  end if;
  if v_p.billing_subscription_id is not null and v_p.plan_status in ('active', 'trialing', 'past_due') then
    raise exception 'This account pays through Stripe. Change the subscription there.' using errcode = '22023';
  end if;

  insert into public.moderation_actions (actor_id, action, target_type, target_id, subject_id, reason, details)
  values ((select auth.uid()), 'profile.plan', 'profile', v_p.id, v_p.id, nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object(
            'from', jsonb_build_object('plan', v_p.plan, 'status', v_p.plan_status, 'until', v_p.current_period_end),
            'to', jsonb_build_object('plan', p_plan, 'until', v_until)));

  update public.profiles
     set plan = p_plan,
         plan_period = null,
         plan_status = null,
         current_period_end = v_until,
         plan_updated_at = now()
   where id = v_p.id;

  return jsonb_build_object('plan', p_plan, 'until', v_until);
end;
$$;

revoke all on function public.admin_set_plan(uuid, text, timestamptz, text) from public;
revoke execute on function public.admin_set_plan(uuid, text, timestamptz, text) from anon;
grant execute on function public.admin_set_plan(uuid, text, timestamptz, text) to authenticated;

comment on function public.admin_set_plan(uuid, text, timestamptz, text) is
  'Admin: set an account to Free, or to Pro until p_until (null: no end) - the granted state of billing_plan_state(). Refuses an account with a live Stripe subscription. Logged in moderation_actions.';

create or replace function public.admin_set_username(p_id uuid, p_username text, p_reason text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name    text := btrim(coalesce(p_username, ''));
  v_lower   text := lower(btrim(coalesce(p_username, '')));
  v_problem text;
  v_p       public.profiles%rowtype;
  v_res     public.username_reservations%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select * into v_p from public.profiles where id = p_id for update;
  if not found then
    raise exception 'No profile for that account.' using errcode = 'P0002';
  end if;
  if v_p.username = v_name then
    return v_name;
  end if;
  v_problem := public.username_shape_problem(v_name);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  select * into v_res
    from public.username_reservations
   where username_lower = v_lower
     and (expires_at is null or expires_at > now())
     for update;
  if found then
    if v_res.reserved_for is distinct from v_p.id then
      raise exception 'That username is not available.' using errcode = '22023';
    end if;
    delete from public.username_reservations where username_lower = v_lower;
  end if;

  insert into public.moderation_actions (actor_id, action, target_type, target_id, subject_id, reason, details)
  values ((select auth.uid()), 'profile.username', 'profile', v_p.id, v_p.id, nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('from', v_p.username, 'to', v_name));

  begin
    update public.profiles
       set username = v_name,
           username_changed_at = now()
     where id = v_p.id;
  exception when unique_violation then
    raise exception 'That username is taken.' using errcode = '22023';
  end;

  -- The old name stays this account's for a year: `/u/<old>` keeps resolving.
  if v_p.username_lower <> v_lower then
    insert into public.username_reservations (username_lower, reserved_for, reason, expires_at)
    values (v_p.username_lower, v_p.id, 'previous-name', now() + interval '1 year')
    on conflict (username_lower) do update
      set reserved_for = excluded.reserved_for,
          reason       = excluded.reason,
          expires_at   = excluded.expires_at;
  end if;
  return v_name;
end;
$$;

revoke all on function public.admin_set_username(uuid, text, text) from public;
revoke execute on function public.admin_set_username(uuid, text, text) from anon;
grant execute on function public.admin_set_username(uuid, text, text) to authenticated;

comment on function public.admin_set_username(uuid, text, text) is
  'Admin: rename an account (set_username''s checks, past "chosen once"); the old name stays reserved for it for a year. Logged in moderation_actions.';

commit;
