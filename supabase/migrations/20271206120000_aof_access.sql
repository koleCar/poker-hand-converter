-- All-in or Fold access (owner, 2026-12-06).
--
-- Pro accounts see the AoF section of the desktop app only once an admin has
-- approved them. The rule, in one place (`aof_access_of`):
--
--   allowed = no ban in force AND (
--               an admin (role 'admin': with no ban, what `is_admin()` checks)
--               OR (Pro right now AND `profiles.aof_access`, set by an admin))
--
-- A ban blocks the section for everyone while it lasts and leaves the flag:
-- once it is lifted or runs out, the access is back.
--
-- "Pro right now" is the account's own plan, whatever the enforcement switch
-- says: a subscription (active, trialing, in its grace, or cancelled but paid
-- to the end of the period) or an admin's grant ("Pro until a day",
-- `admin_set_plan`) that has not ended. While enforcement is off every
-- account's *effective* plan is Pro (`billing_plan_state`), which would make
-- the approval the only gate and let an ended Pro keep the section; so the
-- plan rules move, unchanged, into `billing_account_plan_state(owner)`, which
-- `billing_plan_state` now calls once enforcement is on. A Pro that ends
-- takes the access with it and leaves the flag as it was: Pro again, access
-- again.
--
--   * `profiles.aof_access`: the admin's approval. `profiles` stays sealed (no
--     client grant at all), so nobody sets it but the writer below.
--   * `admin_set_aof_access(id, allowed, reason)`: admins only (42501),
--     logged in `moderation_actions` (`profile.aof_access`), as the other
--     edits of the admin's Edit card are.
--   * `has_aof_access()`: the caller's answer, for RLS. `aof_tables` is read
--     by whoever it lets through (was: admins only); anon still has no grant.
--   * `my_profile()` tells the desktop app `aofAccess` (the rule, now) and
--     `aofAccessUntil` (when the Pro it rests on ends without new
--     information, UTC `...Z`; null: no end known, or an admin), so the app
--     closes the section when that instant passes, offline too. Nothing on
--     the server trusts the app's copy.
--   * `admin_user()` adds `aofAccess` (the flag) and `aofAllowed` (the rule)
--     to the account's profile, for the admin's Edit card.

begin;

-- ---------------------------------------------------------------------------
-- 1. The flag
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists aof_access boolean not null default false;

comment on column public.profiles.aof_access is
  'An admin approved the All-in or Fold section for this account (admin_set_aof_access). It counts only while the account has Pro and no ban is in force (aof_access_of); admins have the section anyway (unless banned).';

-- `profiles` stays sealed.
revoke all on public.profiles from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The account's own plan, whatever the enforcement switch says
-- ---------------------------------------------------------------------------

-- R6.2's rules (20270908090000), moved here unchanged: plan, why, and until
-- when it holds without new information (null: no end known).
create or replace function public.billing_account_plan_state(p_owner uuid)
returns table (plan text, reason text, valid_until timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p record;
  v_grace interval;
begin
  select pr.plan, pr.plan_status, pr.current_period_end into p
    from public.profiles pr where pr.id = p_owner;
  if not found or p.plan is distinct from 'pro' then
    return query select 'free'::text, 'free'::text, null::timestamptz;
    return;
  end if;

  v_grace := make_interval(days => coalesce((select s.payment_grace_days from public.billing_settings s where s.id), 0));

  if p.plan_status is null then
    if p.current_period_end is null or now() < p.current_period_end then
      return query select 'pro'::text, 'granted'::text, p.current_period_end;
      return;
    end if;
  elsif p.plan_status in ('active', 'trialing') then
    if p.current_period_end is null then
      return query select 'pro'::text, 'subscription'::text, null::timestamptz;
      return;
    elsif now() < p.current_period_end then
      return query select 'pro'::text, 'subscription'::text, p.current_period_end + v_grace;
      return;
    elsif now() < p.current_period_end + v_grace then
      return query select 'pro'::text, 'grace'::text, p.current_period_end + v_grace;
      return;
    end if;
  elsif p.plan_status = 'past_due' then
    if now() < coalesce(p.current_period_end, now()) + v_grace then
      return query select 'pro'::text, 'grace'::text, coalesce(p.current_period_end, now()) + v_grace;
      return;
    end if;
  elsif p.plan_status = 'canceled' then
    if p.current_period_end is not null and now() < p.current_period_end then
      return query select 'pro'::text, 'canceled_until_period_end'::text, p.current_period_end;
      return;
    end if;
  end if;

  return query select 'free'::text, 'expired'::text, null::timestamptz;
end;
$$;

-- Takes an owner: an oracle on other accounts' plans, so no client.
revoke all on function public.billing_account_plan_state(uuid) from public;
revoke execute on function public.billing_account_plan_state(uuid) from anon, authenticated;

comment on function public.billing_account_plan_state(uuid) is
  'The account''s own plan (R6.2''s rules), whatever billing_settings.enforcement_enabled says: plan, reason, valid_until. billing_plan_state reads it once enforcement is on; aof_access_of reads it always. Internal.';

-- The effective plan: Pro for everyone while enforcement is off, else the
-- account's own. Same answers as before.
create or replace function public.billing_plan_state(p_owner uuid)
returns table (plan text, reason text, valid_until timestamptz, enforced boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.billing_settings;
begin
  select * into s from public.billing_settings b where b.id;
  if not found or not s.enforcement_enabled then
    return query select 'pro'::text, 'not_enforced'::text, null::timestamptz, false;
    return;
  end if;
  return query select a.plan, a.reason, a.valid_until, true
                 from public.billing_account_plan_state(p_owner) a;
end;
$$;

revoke all on function public.billing_plan_state(uuid) from public;
revoke execute on function public.billing_plan_state(uuid) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The rule
-- ---------------------------------------------------------------------------

-- Whether `p_owner` may see the All-in or Fold section, and until when that
-- holds without new information (null: no end known; always null for an
-- admin and for a refusal). A ban in force refuses anyone. Takes an owner:
-- internal.
create or replace function public.aof_access_of(p_owner uuid)
returns table (allowed boolean, valid_until timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_p  record;
  v_st record;
begin
  select pr.role, pr.banned_until, pr.aof_access into v_p
    from public.profiles pr where pr.id = p_owner;
  if not found then
    return query select false, null::timestamptz;
    return;
  end if;
  -- A ban in force: nobody, admins included (`is_admin()` says no to them too).
  if v_p.banned_until is not null and v_p.banned_until > now() then
    return query select false, null::timestamptz;
    return;
  end if;
  -- An admin, as `is_admin()` has it.
  if v_p.role = 'admin' then
    return query select true, null::timestamptz;
    return;
  end if;
  if not v_p.aof_access then
    return query select false, null::timestamptz;
    return;
  end if;
  select * into v_st from public.billing_account_plan_state(p_owner);
  if v_st.plan = 'pro' then
    return query select true, v_st.valid_until;
    return;
  end if;
  return query select false, null::timestamptz;
end;
$$;

revoke all on function public.aof_access_of(uuid) from public;
revoke execute on function public.aof_access_of(uuid) from anon, authenticated;

comment on function public.aof_access_of(uuid) is
  'All-in or Fold access: no ban in force, and an admin or Pro right now (billing_account_plan_state) with profiles.aof_access. allowed, valid_until (when the Pro ends; null: no end known). Internal.';

-- The caller's answer, for RLS (`(select public.has_aof_access())`). Anon and
-- a call without a user: no.
create or replace function public.has_aof_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.allowed from public.aof_access_of((select auth.uid())) a), false);
$$;

revoke all on function public.has_aof_access() from public;
revoke execute on function public.has_aof_access() from anon;
grant execute on function public.has_aof_access() to authenticated;

comment on function public.has_aof_access() is
  'Whether the caller may see All-in or Fold (aof_access_of): the read policy of aof_tables.';

-- ---------------------------------------------------------------------------
-- 4. The tables: admins and approved Pro accounts
-- ---------------------------------------------------------------------------

drop policy if exists aof_tables_admin_read on public.aof_tables;
drop policy if exists aof_tables_read on public.aof_tables;
create policy aof_tables_read on public.aof_tables
  for select to authenticated
  using ((select public.has_aof_access()));

comment on table public.aof_tables is
  'All-in or Fold (docs/AOF-DATA.md): table sets (rail-aof/1) and rewards summaries (rail-aof-rewards/1), one '
  'JSON document per row. Read by admins (/admin/aof) and approved Pro accounts (has_aof_access, the desktop app); '
  'written only with SQL as the service role.';

-- ---------------------------------------------------------------------------
-- 5. The admin's switch
-- ---------------------------------------------------------------------------

create or replace function public.admin_set_aof_access(p_id uuid, p_allowed boolean, p_reason text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_allowed is null then
    raise exception 'AoF access is on or off.' using errcode = '22023';
  end if;
  select * into v_p from public.profiles where id = p_id for update;
  if not found then
    raise exception 'No profile for that account.' using errcode = 'P0002';
  end if;
  if v_p.aof_access = p_allowed then
    return p_allowed;
  end if;

  insert into public.moderation_actions (actor_id, action, target_type, target_id, subject_id, reason, details)
  values ((select auth.uid()), 'profile.aof_access', 'profile', v_p.id, v_p.id, nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('from', v_p.aof_access, 'to', p_allowed));

  update public.profiles set aof_access = p_allowed where id = v_p.id;
  return p_allowed;
end;
$$;

revoke all on function public.admin_set_aof_access(uuid, boolean, text) from public;
revoke execute on function public.admin_set_aof_access(uuid, boolean, text) from anon;
grant execute on function public.admin_set_aof_access(uuid, boolean, text) to authenticated;

comment on function public.admin_set_aof_access(uuid, boolean, text) is
  'Admin: approve (or withdraw) All-in or Fold for an account. It counts while the account has Pro and no ban is in force (aof_access_of). Logged in moderation_actions.';

-- ---------------------------------------------------------------------------
-- 6. What the desktop app reads: my_profile()
-- ---------------------------------------------------------------------------

-- 20271116130500's projection, plus `aofAccess` and `aofAccessUntil`.
create or replace function public.my_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_p   public.profiles%rowtype;
  v_aof record;
begin
  if v_uid is null then
    return null;
  end if;

  select * into v_p from public.profiles where id = v_uid;
  if not found then
    return null;
  end if;
  select * into v_aof from public.aof_access_of(v_uid);

  return jsonb_build_object(
    'id', v_p.id,
    'username', v_p.username,
    'provisional', v_p.username_changed_at is null,
    'usernameChangedAt', v_p.username_changed_at,
    'nextUsernameChangeAt', null,
    'role', v_p.role,
    'karma', v_p.karma,
    'joinedOn', (v_p.created_at at time zone 'UTC')::date,
    'digest', v_p.digest,
    'bannedUntil', case when v_p.banned_until > now() then v_p.banned_until end,
    'banReason', case when v_p.banned_until > now() then v_p.ban_reason end,
    'postingBlockReason', public.posting_block_reason(v_uid),
    'aofAccess', v_aof.allowed,
    'aofAccessUntil', case when v_aof.allowed and v_aof.valid_until is not null
                           then to_char(v_aof.valid_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
  );
end;
$$;

revoke all on function public.my_profile() from public;
revoke execute on function public.my_profile() from anon;
grant execute on function public.my_profile() to authenticated;

comment on function public.my_profile() is
  'The caller''s own profile as a named projection, plus postingBlockReason and All-in or Fold access (aofAccess, aofAccessUntil). Omits is_shadowbanned and unsubscribe_token. provisional = the username is not chosen yet.';

-- ---------------------------------------------------------------------------
-- 7. The admin page's account: the flag and the rule
-- ---------------------------------------------------------------------------

-- 20271119120000's `admin_user`, plus `profile.aofAccess` and
-- `profile.aofAllowed`.
create or replace function public.admin_user(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', u.id,
    'email', u.email,
    'createdAt', u.created_at,
    'lastSignInAt', u.last_sign_in_at,
    'emailConfirmedAt', u.email_confirmed_at,
    'providers', coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb),
    'profile', case when p.id is null then null else jsonb_build_object(
      'username', p.username,
      'role', p.role,
      'karma', p.karma,
      'plan', p.plan,
      'planStatus', p.plan_status,
      'planPeriod', p.plan_period,
      'currentPeriodEnd', p.current_period_end,
      'billingCustomer', p.billing_customer_id is not null,
      'bannedUntil', p.banned_until,
      'banReason', p.ban_reason,
      'shadowbanned', p.is_shadowbanned,
      'digest', p.digest,
      'aofAccess', p.aof_access,
      'aofAllowed', coalesce((select a.allowed from public.aof_access_of(p.id) a), false)
    ) end,
    'hands', (
      select jsonb_build_object(
        'total', count(*),
        'firstPlayedAt', min(h.played_at),
        'lastPlayedAt', max(h.played_at),
        'bySite', coalesce((
          select jsonb_agg(jsonb_build_object('site', s.site, 'hands', s.n) order by s.n desc)
          from (select h2.site, count(*) as n from public.hands h2 where h2.owner_id = u.id group by h2.site) s
        ), '[]'::jsonb),
        'byOrigin', coalesce((
          select jsonb_object_agg(o.origin, o.n)
          from (select h3.origin, count(*) as n from public.hands h3 where h3.owner_id = u.id group by h3.origin) o
        ), '{}'::jsonb)
      )
      from public.hands h where h.owner_id = u.id
    ),
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', s.kind, 'label', s.label, 'device', s.device_name, 'site', s.site,
        'received', s.hands_received, 'inserted', s.hands_inserted, 'rejected', s.hands_rejected,
        'lastIngestAt', s.last_ingest_at, 'createdAt', s.created_at
      ) order by s.last_ingest_at desc nulls last)
      from public.hand_sources s where s.owner_id = u.id
    ), '[]'::jsonb),
    'arrivals', coalesce((
      select jsonb_agg(jsonb_build_object('at', a.arrived_at, 'hands', a.hands, 'origin', a.origin) order by a.arrived_at desc)
      from (select * from public.hand_arrivals a0 where a0.owner_id = u.id order by a0.arrived_at desc limit 10) a
    ), '[]'::jsonb),
    'content', jsonb_build_object(
      'posts', (select count(*) from public.posts po where po.author_id = u.id),
      'comments', (select count(*) from public.comments c where c.author_id = u.id),
      'publishedHands', (select count(*) from public.published_hands ph where ph.author_id = u.id),
      'shares', (select count(*) from public.shares sh where sh.owner_id = u.id),
      'trainerAnswers', (select count(*) from public.trainer_results tr where tr.owner_id = u.id)
    ),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'createdAt', f.created_at, 'kind', f.kind, 'status', f.status, 'source', f.source,
        'message', left(f.message, 200), 'images', cardinality(f.images)
      ) order by f.created_at desc)
      from public.feedback f where f.user_id = u.id
    ), '[]'::jsonb)
  )
  into v
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = p_id;
  return v;
end;
$$;

commit;
