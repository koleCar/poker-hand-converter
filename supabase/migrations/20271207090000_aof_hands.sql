-- ===========================================================================
-- All-in or Fold hands on the account (docs/AOF-SYNC.md, step S1).
-- ===========================================================================
--
-- GG "All-in or Fold" hands (key `ggpoker:AF<digits>`; an older reader keyed
-- them `standard:AF<digits>`) are stored on the account like ordinary hands,
-- but in a table of their own, `public.aof_hands`, so no reader of normal
-- tracking (Hands, Reports, Players, Analysis, the pool, `hand_facts`, the
-- derive queue) sees them. Every such reader keeps reading `public.hands`
-- unchanged.
--
--   public.aof_hands
--       One row per (owner, hand_key); the key is always `ggpoker:AF…`
--       (`aof_key_of`). It holds what `hands` holds of the hand itself - the
--       PHF or its verified standard text, the source text a web row kept,
--       and the columns a text-only row is restored from (site,
--       parser_version, source_filename) - plus the stake columns the
--       tracker groups by and `seq`, the pull's cursor. The owner reads their
--       own rows (RLS); every write and deletion goes through the functions
--       below (validation, tombstones), so clients get SELECT only.
--
--   hands_aof_divert_before_insert (BEFORE INSERT on hands, per row)
--       An AF key goes to `aof_hands` (on conflict do nothing) and the row
--       is dropped (`return null`), so an older app build, a cached web
--       client or any other writer of `hands` lands there too. It runs
--       before `hands_normalize_before_insert` (triggers fire by name). A
--       dropped row is in no AFTER trigger's transition table: the library
--       counts, the derive queue, the plan's caps and day counter, the
--       arrival signal and the statement rate limit never see it. A web row
--       (origin `web`) is charged to the global web budget here instead.
--       What the writers report: `ingest_hands` and `save_hands` count a
--       dropped row as a duplicate (it is not in their RETURNING).
--
--   aof_hands_move(p_limit, p_owner)
--       Moves the AF rows already in `hands` (at most p_limit a call, one
--       owner or all), through `hand_delete_owned`, the path `delete_hands`
--       uses: analysis, EV and statistics rows first, then the hand, so the
--       library counts, report rollups, opponents, analysis and preflop
--       summaries, hand facts, pool seats and rollups, derive queue rows are
--       all taken back exactly. The tombstones that path writes are removed
--       again: the hands are moved, not deleted, and an older app applying
--       them would drop hands it cannot keep anywhere else (the app's own
--       move leaves none either, core/rail-store/src/aof.rs). Returns
--       {moved, remaining}; call it until remaining is 0. Internal (service
--       role, postgres): no client may call it.
--
--   aof_hands_put(p_rows, p_origin)       -> like ingest_hands' answer
--   aof_hands_since(p_after_seq, p_limit) -> (seq, created_at, hand_key)
--   aof_hands_get(p_keys)                 -> the hands' stored content
--   delete_aof_hands_by_key(p_keys)       -> {deleted, keys}
--       The app's sync (S2) and the web's upload (S3).
--
--   Deletion: `delete_all_hands` (via `hand_wipe_continue`) deletes the
--   account's AoF hands stored before the wipe too, counted in its
--   `deleted` / `remaining`; account deletion removes them with the auth user
--   (foreign key, cascade).
--
-- Not changed: a Free plan's stored-hands cap and daily counter count
-- `hands`, so AoF hands are counted by neither.

begin;

-- ---------------------------------------------------------------------------
-- 1. The key
-- ---------------------------------------------------------------------------

-- The AoF key of a hand key: `ggpoker:AF<digits>` for a GG All-in or Fold
-- hand read by GG's parser or the generic reader (`standard:`), else null.
-- The rule of `rail_aof::hh::is_aof_id` and `rail_store::aof::aof_key`.
create or replace function public.aof_key_of(p_key text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when p_key ~ '^(ggpoker|standard):AF[0-9]+$'
              then 'ggpoker:' || split_part(p_key, ':', 2) end;
$$;

comment on function public.aof_key_of(text) is
  'The All-in or Fold key (ggpoker:AF<digits>) of a hand key, or null when it is not an AoF hand.';

revoke all on function public.aof_key_of(text) from public;
revoke execute on function public.aof_key_of(text) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The table
-- ---------------------------------------------------------------------------

create table if not exists public.aof_hands (
  owner_id             uuid not null references auth.users (id) on delete cascade,
  hand_key             text not null,
  -- The pull's cursor (`aof_hands_since`).
  seq                  bigint generated always as identity,
  phf                  jsonb,
  standard_text        text,
  source_text          text,
  schema_version       text not null default 'phf/1',
  parser_version       text,
  site                 text not null,
  site_hand_id         text,
  origin               public.hand_origin not null default 'desktop',
  source_filename      text,
  currency             text,
  currency_minor_units smallint,
  small_blind          bigint,
  big_blind            bigint,
  max_seats            smallint,
  player_count         smallint,
  played_at            timestamptz,
  created_at           timestamptz not null default now(),
  primary key (owner_id, hand_key),
  constraint aof_hands_key check (hand_key ~ '^ggpoker:AF[0-9]{1,190}$'),
  constraint aof_hands_has_payload check (phf is not null or coalesce(standard_text, '') <> ''),
  constraint aof_hands_phf_object check (jsonb_typeof(phf) = 'object'),
  constraint aof_hands_phf_size check (octet_length(phf::text) <= 1048576),
  constraint aof_hands_standard_size check (char_length(standard_text) <= 200000),
  constraint aof_hands_source_size check (source_text is null or char_length(source_text) <= 200000),
  constraint aof_hands_text_by_origin check (
    origin = 'web'
    or (source_text is null and coalesce(phf -> 'meta' ->> 'rawText', '') = '')),
  constraint aof_hands_site_len check (char_length(site) between 1 and 64)
);

create unique index if not exists aof_hands_cursor_idx on public.aof_hands (owner_id, seq);
create index if not exists aof_hands_owner_created_idx on public.aof_hands (owner_id, created_at);

comment on table public.aof_hands is
  'GG All-in or Fold hands of the account (docs/AOF-SYNC.md): kept apart from public.hands, read only by the AoF tracker.';

alter table public.aof_hands enable row level security;
revoke all on public.aof_hands from anon, authenticated;
grant select on public.aof_hands to authenticated;

drop policy if exists aof_hands_owner_select on public.aof_hands;
create policy aof_hands_owner_select on public.aof_hands
  for select to authenticated
  using (owner_id = (select auth.uid()));

insert into public.account_data_inventory
  (name, kind, owner_columns, export, export_file, export_reader, export_section, export_key, export_omit, on_delete, note)
values
  ('public.aof_hands', 'table', '{owner_id}', 'file', 'aof_hands.ndjson', 'rows', 'aof_hands', '{hand_key}', '{seq}', 'cascade',
   'The account''s GG All-in or Fold hands: their PHF or standard text, key, origin and times, kept apart from the other hands.')
on conflict (name) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Writing: the trigger on hands, the RPC
-- ---------------------------------------------------------------------------

create or replace function public.hands_aof_divert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key   text := public.aof_key_of(btrim(new.hand_key));
  v_uid   uuid := (select auth.uid());
  v_owner uuid;
  v_phf   jsonb := new.phf;
begin
  if v_key is null then
    return new;
  end if;
  -- The owner as `hands_normalize` sets it: the caller's, else the row's.
  v_owner := coalesce(v_uid, new.owner_id);
  if v_owner is null then
    return new;  -- hands' own constraints refuse it
  end if;
  if new.origin = 'web' and v_uid is not null then
    -- The global web budget `hands_rate_limit` charges for rows it sees.
    perform public.enforce_rate_limit('hands_insert', 1, 25000, interval '10 minutes');
  end if;
  -- A client-verified standard text replaces the PHF (20271114090000).
  if v_phf is not null and coalesce(new.standard_text, '') <> ''
     and coalesce(current_setting('rail.hands_text_verified', true), '') = 'on' then
    v_phf := null;
  end if;
  insert into public.aof_hands (
    owner_id, hand_key, phf, standard_text, source_text, schema_version, parser_version,
    site, site_hand_id, origin, source_filename,
    currency, currency_minor_units, small_blind, big_blind, max_seats, player_count, played_at)
  values (
    v_owner, v_key, v_phf, nullif(new.standard_text, ''), new.source_text,
    coalesce(new.schema_version, 'phf/1'), new.parser_version,
    lower(btrim(new.site)), new.site_hand_id, new.origin,
    nullif(btrim(coalesce(new.source_filename, '')), ''),
    upper(btrim(new.currency)), new.currency_minor_units, new.small_blind, new.big_blind,
    new.max_seats, coalesce(new.player_count, nullif(cardinality(new.player_names), 0)::smallint),
    new.played_at)
  on conflict (owner_id, hand_key) do nothing;
  return null;
end;
$$;

revoke all on function public.hands_aof_divert() from public;
revoke execute on function public.hands_aof_divert() from anon, authenticated;

drop trigger if exists hands_aof_divert_before_insert on public.hands;
create trigger hands_aof_divert_before_insert
  before insert on public.hands
  for each row execute function public.hands_aof_divert();

-- A page of AoF hands from the app (origin `desktop`) or a web upload
-- (`upload`): the shape and checks of `ingest_hands` - {hand_key, phf,
-- standard_text?} each, at most 500 and 8 MiB a call, the key the PHF's own
-- (or its AoF key: `standard:AF1` and `ggpoker:AF1` are one hand), plus
-- `not-aof` for a hand that is not one. Idempotent: a hand already stored is
-- a duplicate. Returns {received, inserted, duplicates, rejected, rows}.
create or replace function public.aof_hands_put(p_rows jsonb, p_origin public.hand_origin default 'desktop')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner     uuid := (select auth.uid());
  v_received  integer;
  v_elem      jsonb;
  v_phf       jsonb;
  v_text      text;
  v_key       text;
  v_aof       text;
  v_reason    text;
  v_field     text;
  v_row       public.hands;
  v_rows      public.hands[] := '{}';
  v_aofs      text[] := '{}';
  v_seen      text[] := '{}';
  v_keys      text[] := '{}';
  v_canon     text[] := '{}';
  v_statuses  text[] := '{}';
  v_reasons   text[] := '{}';
  v_fields    text[] := '{}';
  v_inserted  text[];
  v_out       jsonb := '[]'::jsonb;
  v_n_ins     integer := 0;
  v_n_dup     integer := 0;
  v_n_rej     integer := 0;
  v_status    text;
begin
  if v_owner is null then
    raise exception 'You must be signed in to sync hands.' using errcode = '42501';
  end if;
  if p_origin is null or p_origin not in ('desktop', 'upload') then
    raise exception 'aof_hands_put stores desktop or upload hands' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'aof_hands_put expects a JSON array of {hand_key, phf, standard_text?}'
      using errcode = '22023';
  end if;
  v_received := jsonb_array_length(p_rows);
  if v_received > 500 then
    raise exception 'aof_hands_put accepts at most 500 hands per call (got %)', v_received
      using errcode = '22023';
  end if;
  if octet_length(p_rows::text) > 8388608 then
    raise exception 'aof_hands_put accepts at most 8 MiB per call' using errcode = '22023';
  end if;
  if v_received = 0 then
    return jsonb_build_object('received', 0, 'inserted', 0, 'duplicates', 0,
                              'rejected', 0, 'rows', '[]'::jsonb);
  end if;
  -- What `hands_enforce_plan` asks of a desktop row of `hands`.
  if p_origin = 'desktop'
     and coalesce((select s.enforcement_enabled from public.billing_settings s where s.id), false)
     and not public.has_entitlement(v_owner, 'desktop_sync') then
    raise exception 'Syncing hands from the desktop app is a Pro feature. Upgrade to Pro to sync.'
      using errcode = 'PT402', hint = 'desktop_sync';
  end if;

  -- The budgets of `ingest_hands`, shared with it.
  perform public.enforce_rate_limit('desktop_ingest:' || v_owner::text,
                                    v_received, 150000, interval '10 minutes');
  perform public.enforce_rate_limit('desktop_ingest_day:' || v_owner::text,
                                    v_received, 2000000, interval '1 day');

  for v_i in 0 .. v_received - 1 loop
    v_elem   := p_rows -> v_i;
    v_phf    := v_elem -> 'phf';
    v_key    := case when jsonb_typeof(v_elem -> 'hand_key') = 'string'
                     then v_elem ->> 'hand_key' end;
    v_reason := null;
    v_field  := null;
    v_aof    := null;
    v_text   := case when jsonb_typeof(v_elem -> 'standard_text') = 'string'
                     then nullif(v_elem ->> 'standard_text', '') end;

    if jsonb_typeof(v_elem) is distinct from 'object'
       or jsonb_typeof(v_phf) is distinct from 'object'
       or jsonb_typeof(v_elem -> 'standard_text') not in ('string', 'null') then
      v_reason := 'shape';
    elsif v_phf ->> 'schema' is distinct from 'phf/1' then
      v_reason := 'schema';
    elsif octet_length(v_phf::text) > 262144 or char_length(v_text) > 200000 then
      v_reason := 'too-large';
    elsif coalesce(v_phf -> 'meta' ->> 'rawText', '') <> '' then
      v_reason := 'raw-text';
    else
      begin
        v_row := public.hand_row_from_phf(v_phf);
      exception when others then
        v_reason := 'shape';
      end;
      if v_reason is null then
        v_aof := public.aof_key_of(v_row.hand_key);
        if v_aof is null then
          v_reason := 'not-aof';
        elsif v_key is null or public.aof_key_of(v_key) is distinct from v_aof then
          v_reason := 'hand-key';
        else
          v_field := public.hand_row_problem(v_row);
          if v_field = 'hand_key' then
            v_reason := 'hand-key';
            v_field := null;
          elsif v_field is not null then
            v_reason := 'invalid';
          end if;
        end if;
      end if;
    end if;

    if v_reason is not null then
      v_status := 'rejected';
    elsif v_aof = any (v_seen) then
      v_status := 'duplicate';
    else
      v_status := 'pending';
      v_seen := v_seen || v_aof;
      -- The verified text replaces the PHF, as on `hands`.
      if v_text is not null then
        v_row.phf := null;
      end if;
      v_row.standard_text := v_text;
      v_rows := v_rows || v_row;
      v_aofs := v_aofs || v_aof;
    end if;

    v_keys     := v_keys || v_key;
    v_canon    := v_canon || v_aof;
    v_statuses := v_statuses || v_status;
    v_reasons  := v_reasons || v_reason;
    v_fields   := v_fields || v_field;
  end loop;

  with ins as (
    insert into public.aof_hands (
      owner_id, hand_key, phf, standard_text, source_text, schema_version, parser_version,
      site, site_hand_id, origin, source_filename,
      currency, currency_minor_units, small_blind, big_blind, max_seats, player_count, played_at)
    select
      v_owner, v_aofs[d.ordinality], d.phf, d.standard_text, null, d.schema_version, d.parser_version,
      lower(btrim(d.site)), d.site_hand_id, p_origin, nullif(btrim(coalesce(d.source_filename, '')), ''),
      upper(btrim(d.currency)), d.currency_minor_units, d.small_blind, d.big_blind,
      d.max_seats, coalesce(d.player_count, nullif(cardinality(d.player_names), 0)::smallint), d.played_at
    from unnest(v_rows) with ordinality as d
    on conflict (owner_id, hand_key) do nothing
    returning hand_key
  )
  select coalesce(array_agg(hand_key), '{}') into v_inserted from ins;

  for v_i in 1 .. v_received loop
    v_status := v_statuses[v_i];
    if v_status = 'pending' then
      v_status := case when v_canon[v_i] = any (v_inserted) then 'inserted' else 'duplicate' end;
    end if;
    if v_status = 'inserted' then
      v_n_ins := v_n_ins + 1;
    elsif v_status = 'duplicate' then
      v_n_dup := v_n_dup + 1;
    else
      v_n_rej := v_n_rej + 1;
    end if;
    v_out := v_out || jsonb_strip_nulls(jsonb_build_object(
      'handKey', v_keys[v_i],
      'status',  v_status,
      'reason',  v_reasons[v_i],
      'field',   v_fields[v_i]));
  end loop;

  return jsonb_build_object(
    'received',   v_received,
    'inserted',   v_n_ins,
    'duplicates', v_n_dup,
    'rejected',   v_n_rej,
    'rows',       v_out
  );
end;
$$;

revoke all on function public.aof_hands_put(jsonb, public.hand_origin) from public;
revoke execute on function public.aof_hands_put(jsonb, public.hand_origin) from anon;
grant execute on function public.aof_hands_put(jsonb, public.hand_origin) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Reading: the pull
-- ---------------------------------------------------------------------------

-- A page of the caller's AoF hands after `p_after_seq` (null: from the
-- start), by `seq`: the keys only (the app fetches what it lacks with
-- `aof_hands_get`). The last row's seq is the next cursor. Rows younger than
-- a minute wait, as in `hands_since`, so a slower transaction's lower seq is
-- not skipped.
create or replace function public.aof_hands_since(
  p_after_seq bigint default null,
  p_limit     integer default 1000)
returns table (seq bigint, created_at timestamptz, hand_key text)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_owner uuid := (select auth.uid());
begin
  perform public.require_entitlement('desktop_sync');  -- as hands_since
  if v_owner is null then
    raise exception 'You must be signed in to sync hands.' using errcode = '42501';
  end if;
  return query
  select a.seq, a.created_at, a.hand_key
  from public.aof_hands a
  where a.owner_id = v_owner
    and a.created_at < now() - interval '1 minute'
    and (p_after_seq is null or a.seq > p_after_seq)
  order by a.seq
  limit least(greatest(coalesce(p_limit, 1000), 1), 1000);
end;
$$;

revoke all on function public.aof_hands_since(bigint, integer) from public;
revoke execute on function public.aof_hands_since(bigint, integer) from anon;
grant execute on function public.aof_hands_since(bigint, integer) to authenticated;

-- These of the caller's AoF hands (at most 200 keys, AoF keys or the
-- `standard:` form), as stored: the PHF, or the standard text and the
-- columns a text-only row is restored from (`RemoteHand` in rail-sync).
create or replace function public.aof_hands_get(p_keys text[])
returns table (seq bigint, created_at timestamptz, hand_key text, phf jsonb, standard_text text,
               source_text text, site text, parser_version text, source_filename text)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_owner uuid := (select auth.uid());
begin
  perform public.require_entitlement('desktop_sync');  -- as hands_since
  if v_owner is null then
    raise exception 'You must be signed in to sync hands.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_keys), 0) > 200 then
    raise exception 'At most 200 hands at a time.' using errcode = '22023';
  end if;
  return query
  select a.seq, a.created_at, a.hand_key, a.phf, a.standard_text, a.source_text,
         a.site, a.parser_version, a.source_filename
  from public.aof_hands a
  where a.owner_id = v_owner
    and a.hand_key = any (array(select public.aof_key_of(k) from unnest(coalesce(p_keys, '{}')) k))
  order by a.seq;
end;
$$;

revoke all on function public.aof_hands_get(text[]) from public;
revoke execute on function public.aof_hands_get(text[]) from anon;
grant execute on function public.aof_hands_get(text[]) to authenticated;

-- The pull is the desktop sync's, like `hands_since`. Storing and deleting
-- one's own hands stays free on every plan (as `ingest_hands`,
-- `delete_hands_by_key`).
insert into public.entitlement_gates (function_sig, feature, note) values
  ('public.aof_hands_since(bigint,integer)', 'desktop_sync', 'the app''s pull of its All-in or Fold hands'),
  ('public.aof_hands_get(text[])', 'desktop_sync', 'the app''s pull of its All-in or Fold hands')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 5. Deleting
-- ---------------------------------------------------------------------------

-- The caller's AoF hands among these keys (at most 200), each with a
-- tombstone (key only, no hand id) for the account's other computers.
create or replace function public.delete_aof_hands_by_key(p_keys text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_keys text[];
begin
  if v_uid is null then
    raise exception 'You must be signed in to delete hands.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_keys), 0) > 200 then
    raise exception 'At most 200 hands at a time.' using errcode = '22023';
  end if;
  with gone as (
    delete from public.aof_hands a
     where a.owner_id = v_uid
       and a.hand_key = any (array(select public.aof_key_of(k) from unnest(coalesce(p_keys, '{}')) k))
    returning a.hand_key
  ), stones as (
    insert into public.hand_tombstones (owner_id, hand_key)
    select v_uid, g.hand_key from gone g
    returning hand_key
  )
  select coalesce(array_agg(s.hand_key order by s.hand_key), '{}') into v_keys from stones s;
  return jsonb_build_object('deleted', cardinality(v_keys), 'keys', to_jsonb(v_keys));
end;
$$;

revoke all on function public.delete_aof_hands_by_key(text[]) from public;
revoke execute on function public.delete_aof_hands_by_key(text[]) from anon;
grant execute on function public.delete_aof_hands_by_key(text[]) to authenticated;

-- The body of 20271119200000, plus the AoF hands stored before the wipe
-- (500 a statement, no summary to keep), counted in `deleted` and
-- `remaining`.
create or replace function public.hand_wipe_continue(p_owner uuid, p_until timestamptz, p_rebuild boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_wipe  public.hand_wipes;
  v_ids   uuid[];
  v_total integer := 0;
  v_n     integer;
  v_left  bigint;
begin
  -- One step per account at a time (a second tab, the cron job).
  perform pg_advisory_xact_lock(hashtextextended('hand_wipe:' || p_owner::text, 0));
  select * into v_wipe from public.hand_wipes w where w.owner_id = p_owner;
  if not found then
    return jsonb_build_object('deleted', 0, 'remaining', 0, 'done', true, 'before', null);
  end if;

  -- The AoF hands: no trigger, no summary.
  loop
    with batch as (
      select a.hand_key from public.aof_hands a
       where a.owner_id = p_owner and a.created_at <= v_wipe.before
       order by a.created_at, a.hand_key
       limit 500
       for update skip locked
    )
    delete from public.aof_hands d using batch where d.owner_id = p_owner and d.hand_key = batch.hand_key;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
    exit when v_n = 0 or clock_timestamp() >= p_until;
  end loop;

  if not v_wipe.rebuild and clock_timestamp() < p_until then
    -- The summary triggers skip these deletes (20271006100000, section 6).
    perform set_config('rail.erasing_account', p_owner::text, true);
    loop
      with batch as (
        select h.id from public.hands h
         where h.owner_id = p_owner and h.created_at <= v_wipe.before
         order by h.created_at, h.id
         limit 500
         for update skip locked
      ), gone as (
        delete from public.hands d using batch where d.id = batch.id and d.owner_id = p_owner
        returning d.id
      )
      select coalesce(array_agg(gone.id), '{}') into v_ids from gone;
      exit when cardinality(v_ids) = 0;
      v_total := v_total + cardinality(v_ids);
      -- The per-hand summary rows without a foreign key to their hand.
      delete from public.hero_report_rows r where r.hand_id = any(v_ids);
      delete from public.analysis_hand_rows r where r.hand_id = any(v_ids);
      delete from public.analysis_leak_rows r where r.hand_id = any(v_ids);
      delete from public.preflop_decision_rows r where r.hand_id = any(v_ids);
      exit when clock_timestamp() >= p_until;
    end loop;
    perform set_config('rail.erasing_account', '', true);
  end if;

  select (select count(*) from public.hands h
           where h.owner_id = p_owner and h.created_at <= v_wipe.before)
       + (select count(*) from public.aof_hands a
           where a.owner_id = p_owner and a.created_at <= v_wipe.before)
    into v_left;

  if v_left = 0 then
    if not exists (select 1 from public.hands h where h.owner_id = p_owner) then
      -- Nothing left: the aggregates are emptied (cheap), in this call when
      -- it has the time, else in the next.
      if clock_timestamp() < p_until then
        perform public.hand_wipe_finish(p_owner);
        delete from public.hand_wipes w where w.owner_id = p_owner;
        return jsonb_build_object('deleted', v_total, 'remaining', 0, 'done', true, 'before', v_wipe.before);
      end if;
    elsif p_rebuild then
      perform public.hand_wipe_finish(p_owner);
      delete from public.hand_wipes w where w.owner_id = p_owner;
      return jsonb_build_object('deleted', v_total, 'remaining', 0, 'done', true, 'before', v_wipe.before);
    else
      -- Hands arrived during the wipe: the aggregates are rebuilt from them
      -- by the cron job (a rebuild can outlast a client's statement timeout).
      -- The client's part is done; the library counts stay stale (read from
      -- the hands) until then.
      update public.hand_wipes w set rebuild = true where w.owner_id = p_owner;
      return jsonb_build_object('deleted', v_total, 'remaining', 0, 'done', true, 'before', v_wipe.before);
    end if;
  end if;
  return jsonb_build_object('deleted', v_total, 'remaining', v_left, 'done', false, 'before', v_wipe.before);
end;
$$;

revoke all on function public.hand_wipe_continue(uuid, timestamptz, boolean) from public;
revoke execute on function public.hand_wipe_continue(uuid, timestamptz, boolean) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Moving the AF rows already in hands
-- ---------------------------------------------------------------------------

create or replace function public.aof_hands_move(p_limit integer default 200, p_owner uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  r       record;
  v_moved integer := 0;
  v_n     integer;
  v_left  bigint;
begin
  for r in
    select c.owner_id, array_agg(c.id order by c.id) as ids
    from (
      select h.owner_id, h.id
      from public.hands h
      where (p_owner is null or h.owner_id = p_owner)
        -- The ranges let the (owner_id, hand_key) index find them; the rule
        -- itself decides.
        and ((h.hand_key >= 'ggpoker:AF' and h.hand_key < 'ggpoker:AG')
             or (h.hand_key >= 'standard:AF' and h.hand_key < 'standard:AG'))
        and public.aof_key_of(h.hand_key) is not null
      order by h.owner_id, h.id
      limit least(greatest(coalesce(p_limit, 200), 1), 2000)
    ) c
    group by c.owner_id
    order by c.owner_id
  loop
    -- Copied first (an AoF row already there wins), then deleted the way
    -- `delete_hands` deletes, every summary taken back.
    insert into public.aof_hands (
      owner_id, hand_key, phf, standard_text, source_text, schema_version, parser_version,
      site, site_hand_id, origin, source_filename,
      currency, currency_minor_units, small_blind, big_blind, max_seats, player_count, played_at)
    select h.owner_id, public.aof_key_of(h.hand_key), h.phf, nullif(h.standard_text, ''), h.source_text,
           h.schema_version, h.parser_version, h.site, h.site_hand_id, h.origin, h.source_filename,
           h.currency, h.currency_minor_units, h.small_blind, h.big_blind, h.max_seats, h.player_count, h.played_at
    from public.hands h
    where h.id = any (r.ids) and h.owner_id = r.owner_id
    order by h.created_at, h.id
    on conflict (owner_id, hand_key) do nothing;

    select count(*)::integer into v_n from public.hand_delete_owned(r.owner_id, r.ids);
    v_moved := v_moved + v_n;
    -- Moved, not deleted: no tombstone (see the header).
    delete from public.hand_tombstones t
     where t.owner_id = r.owner_id and t.hand_id = any (r.ids);
  end loop;

  select count(*) into v_left
  from public.hands h
  where (p_owner is null or h.owner_id = p_owner)
    and ((h.hand_key >= 'ggpoker:AF' and h.hand_key < 'ggpoker:AG')
         or (h.hand_key >= 'standard:AF' and h.hand_key < 'standard:AG'))
    and public.aof_key_of(h.hand_key) is not null;

  return jsonb_build_object('moved', v_moved, 'remaining', v_left);
end;
$$;

comment on function public.aof_hands_move(integer, uuid) is
  'AoF-SYNC S1: moves up to p_limit AF rows of hands (one owner, or all) into aof_hands through hand_delete_owned. Internal; loop until remaining is 0.';

revoke all on function public.aof_hands_move(integer, uuid) from public;
revoke execute on function public.aof_hands_move(integer, uuid) from anon, authenticated;
grant execute on function public.aof_hands_move(integer, uuid) to service_role;

commit;
