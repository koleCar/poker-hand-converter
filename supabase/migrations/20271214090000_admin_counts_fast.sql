-- ===========================================================================
-- Admin: the account list and one account's page without counting hands
-- ===========================================================================
--
-- `admin_users` (20271119100000_admin.sql) counted every account's hands with
-- `count(*) ... group by owner_id` over all of `public.hands` on every load,
-- and `admin_user` counted one account's hands three times (total, by site,
-- by origin). On production (97k hands, a visibility map mostly not
-- all-visible, so the index-only scans fetch the heap) the list took ~1.8 s
-- warm and the owner's page ~4 s warm; cold they ran into the
-- `authenticated` role's 8 s statement timeout ("canceling statement due to
-- statement timeout" on /admin).
--
--   * Hands per account now come from `public.billing_stored_hands`
--     (20270908090000_entitlements.sql): the library's counts kept by
--     triggers (`library_hand_counts`), or a real count for an account
--     marked `library_counts_stale`.
--   * One account's page: total and by-site from `library_hand_counts`
--     (real counts when stale); first/last played from the ends of
--     `hands_owner_played_asc_idx`; by-origin from a new small index
--     `(owner_id, origin)`.
--   * `public.hands` is vacuumed more often, so its visibility map stays
--     fresh and index-only scans stay index-only (autovacuum had last run
--     2026-11-29: 6.4k of 31.7k pages all-visible).
--
-- Same signatures, same results.

begin;

alter table public.hands set (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_vacuum_insert_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.02
);

create index if not exists hands_owner_origin_idx on public.hands (owner_id, origin);

create or replace function public.admin_users(
  p_search text default null,
  p_sort   text default 'created',
  p_desc   boolean default true,
  p_limit  integer default 50,
  p_offset integer default 0
)
returns table (
  id               uuid,
  email            text,
  username         text,
  role             text,
  plan             text,
  plan_status      text,
  created_at       timestamptz,
  last_sign_in_at  timestamptz,
  email_confirmed  boolean,
  banned           boolean,
  hands            bigint,
  last_hand_at     timestamptz,
  posts            bigint,
  feedback         bigint,
  total            bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return query
  with base as (
    select u.id, u.email::text as email, p.username, p.role::text as role, p.plan, p.plan_status,
           u.created_at, u.last_sign_in_at, u.email_confirmed_at is not null as email_confirmed,
           coalesce(p.banned_until > now(), false) as banned
    from auth.users u
    left join public.profiles p on p.id = u.id
    where v_search is null
       or u.email ilike '%' || v_search || '%'
       or p.username ilike '%' || v_search || '%'
       or u.id::text = v_search
  ),
  arrivals as (
    select a.owner_id, max(a.arrived_at) as at
    from public.hand_arrivals a
    where a.owner_id in (select b.id from base b)
    group by a.owner_id
  ),
  writing as (
    select w.author_id, count(*) as n
    from (
      select po.author_id from public.posts po where po.author_id in (select b.id from base b)
      union all
      select c.author_id from public.comments c where c.author_id in (select b.id from base b)
    ) w
    group by w.author_id
  ),
  reports as (
    select f.user_id, count(*) as n
    from public.feedback f
    where f.user_id in (select b.id from base b)
    group by f.user_id
  ),
  listed as (
    select b.*, public.billing_stored_hands(b.id) as hands, ar.at as last_hand_at,
           coalesce(wr.n, 0) as posts, coalesce(rp.n, 0) as feedback
    from base b
    left join arrivals ar on ar.owner_id = b.id
    left join writing wr on wr.author_id = b.id
    left join reports rp on rp.user_id = b.id
  )
  select r.id, r.email, r.username, r.role, r.plan, r.plan_status, r.created_at, r.last_sign_in_at,
         r.email_confirmed, r.banned, r.hands, r.last_hand_at, r.posts, r.feedback,
         count(*) over () as total
  from listed r
  order by
    case when p_desc then
      case p_sort
        when 'hands'      then r.hands::numeric
        when 'posts'      then r.posts::numeric
        when 'feedback'   then r.feedback::numeric
        when 'signed_in'  then extract(epoch from r.last_sign_in_at)::numeric
        when 'last_hand'  then extract(epoch from r.last_hand_at)::numeric
        when 'created'    then extract(epoch from r.created_at)::numeric
      end
    end desc nulls last,
    case when not p_desc then
      case p_sort
        when 'hands'      then r.hands::numeric
        when 'posts'      then r.posts::numeric
        when 'feedback'   then r.feedback::numeric
        when 'signed_in'  then extract(epoch from r.last_sign_in_at)::numeric
        when 'last_hand'  then extract(epoch from r.last_hand_at)::numeric
        when 'created'    then extract(epoch from r.created_at)::numeric
      end
    end asc nulls last,
    case when p_desc and p_sort = 'email' then r.email end desc,
    case when not p_desc and p_sort = 'email' then r.email end asc,
    case when p_desc and p_sort = 'username' then lower(r.username) end desc,
    case when not p_desc and p_sort = 'username' then lower(r.username) end asc,
    r.created_at desc, r.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- One account, everything the admin page shows, as one JSON object (as in
-- 20271206120000_aof_access.sql, only `hands` is built differently).
create or replace function public.admin_user(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v       jsonb;
  v_stale boolean;
  v_hands jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_id) then
    return null;
  end if;

  v_stale := exists (select 1 from public.library_counts_stale s where s.owner_id = p_id);

  v_hands := jsonb_build_object(
    'total', public.billing_stored_hands(p_id),
    'firstPlayedAt', (select h.played_at from public.hands h
                      where h.owner_id = p_id and h.played_at is not null
                      order by h.played_at asc limit 1),
    'lastPlayedAt', (select h.played_at from public.hands h
                     where h.owner_id = p_id and h.played_at is not null
                     order by h.played_at desc limit 1),
    'bySite', coalesce((
      select jsonb_agg(jsonb_build_object('site', s.site, 'hands', s.n) order by s.n desc)
      from (
        select c.site, sum(c.hands)::bigint as n
        from public.library_hand_counts c
        where not v_stale and c.owner_id = p_id
        group by c.site
        having sum(c.hands) > 0
        union all
        select h.site, count(*) as n
        from public.hands h
        where v_stale and h.owner_id = p_id
        group by h.site
      ) s
    ), '[]'::jsonb),
    'byOrigin', coalesce((
      select jsonb_object_agg(o.origin, o.n)
      from (select h.origin, count(*) as n from public.hands h where h.owner_id = p_id group by h.origin) o
    ), '{}'::jsonb)
  );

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
    'hands', v_hands,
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
