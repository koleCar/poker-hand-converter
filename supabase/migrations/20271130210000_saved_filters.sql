-- ===========================================================================
-- Web parity M2: saved filters, synced both ways with the app
-- ===========================================================================
--
-- `docs/WEB-PARITY.md`, phase 2, decision 1 (the owner, 2026-11-30): the
-- desktop app's saved filters (`core/rail-store/migrations/0007_hands_screen
-- .sql` `saved_filters`: a screen, a name and the filter bar's state as JSON;
-- the same name replaces) sync two ways with the account, like the HUD's
-- layouts and the hands' tags (`20271130200000_hand_annotations.sql`):
-- select-own RLS, writes through one definer function, **the last writer
-- wins by the client's `updated_at`** (ms), a delete kept as a tombstone.
--
-- A filter is keyed by an id the client makes (a uuid: the app's local ids
-- are per computer). **One live filter per screen and name** (a partial
-- unique index): the app's "the same name replaces". When a row arrives
-- with the name of another live filter, the newer of the two stays and the
-- other becomes a tombstone - so two computers that saved the same name
-- end with one filter, the later one, on both.
--
--   put_saved_filters(p_rows)       the app's sync and the web's saves and
--                                   deletes: [{id, screen, name, filter,
--                                   deleted, updatedAt}]; says which it took
--   saved_filters_since(at, seq, n) the app's pull: a keyset page by
--                                   (synced_at, seq), rows at least a minute
--                                   old (as `hand_annotations_since`)
--   reads                           plain `select` under RLS (the web's list:
--                                   `saved_filters?deleted=is.false&screen=eq.hands`)
--
-- Bounds: `screen` 'hands' or 'reports' (the app's `hands::SCREENS`); a
-- name trimmed, 1-80 characters (`hand_list::save_filter`); the filter a
-- JSON object of at most 16 KiB (the filter bar's state is ~1 KiB); 200
-- rows a call, 1,000 an account (tombstones count); rate-limited per
-- account (`saved_filters:<uid>`, 300 calls / 10 minutes). Free on every
-- plan.
-- ===========================================================================

begin;

create sequence if not exists public.saved_filter_seq;
revoke all on sequence public.saved_filter_seq from public, anon, authenticated;

create table if not exists public.saved_filters (
  owner_id   uuid    not null references auth.users (id) on delete cascade,
  id         uuid    not null,
  screen     text    not null check (screen in ('hands', 'reports')),
  name       text    not null check (char_length(name) between 1 and 80 and name !~ '^\s|\s$'),
  -- null on a tombstone
  filter     jsonb   check (filter is null or (jsonb_typeof(filter) = 'object' and octet_length(filter::text) <= 16384)),
  -- the writing client's clock, ms since the epoch: last writer wins
  updated_at bigint  not null check (updated_at > 0),
  deleted    boolean not null default false,
  synced_at  timestamptz not null default now(),
  seq        bigint  not null default nextval('public.saved_filter_seq'),
  primary key (owner_id, id),
  check (deleted = (filter is null))
);

-- One live filter per screen and name.
create unique index if not exists saved_filters_live_name_uidx
  on public.saved_filters (owner_id, screen, name) where not deleted;
-- The pull.
create index if not exists saved_filters_owner_synced_idx on public.saved_filters (owner_id, synced_at, seq);

comment on table public.saved_filters is
  'The Hands and Reports screens'' saved filters (web parity M2), per (owner, id), synced with the desktop '
  'app''s store; one live filter per (screen, name); deleted is a tombstone (filter null); last writer wins by '
  'updated_at (client ms). Written only by put_saved_filters.';

alter table public.saved_filters enable row level security;

revoke all on public.saved_filters from anon, authenticated;
grant select on public.saved_filters to authenticated;

drop policy if exists saved_filters_owner_select on public.saved_filters;
create policy saved_filters_owner_select on public.saved_filters
  for select to authenticated using (owner_id = (select auth.uid()));

-- `p_rows`: [{ id, screen, name, filter (a live row's), deleted, updatedAt }],
-- at most 200, applied in order. Returns [{ id, applied, deleted }]:
-- `applied` false when the server's row of that id is as new or newer;
-- `deleted` true when the row is a tombstone now - sent as one, or a live
-- filter of the same screen and name was newer (that one stays).
create or replace function public.put_saved_filters(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner   uuid := (select auth.uid());
  v_count   integer;
  v_row     record;
  v_name    text;
  v_rows    bigint;
  v_new     bigint;
  v_max_at  bigint := ((extract(epoch from now()) + 86400) * 1000)::bigint;
  v_stored  bigint;
  v_other   record;
  v_deleted boolean;
  v_applied boolean;
  v_out     jsonb[] := '{}';
begin
  if v_owner is null then
    raise exception 'You must be signed in to save filters.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'put_saved_filters expects a JSON array.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_rows);
  if v_count = 0 then
    return '[]'::jsonb;
  end if;
  if v_count > 200 then
    raise exception 'At most 200 rows at a time (got %).', v_count using errcode = '53400';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) <> 'object') then
    raise exception 'Each row is an object.' using errcode = '22023';
  end if;

  perform public.enforce_rate_limit('saved_filters:' || v_owner::text, 1, 300, interval '10 minutes');

  -- Validated whole before anything is written. (An id that is not a uuid
  -- fails the record's cast.)
  for v_row in
    select x.id, x.screen, x.name, e -> 'filter' as filter, coalesce(x.deleted, false) as deleted,
           x."updatedAt" as updated_at
    from jsonb_array_elements(p_rows) e,
         jsonb_to_record(e) as x(id uuid, screen text, name text, deleted boolean, "updatedAt" bigint)
  loop
    if v_row.id is null then
      raise exception 'Each row has an id.' using errcode = '22023';
    end if;
    if v_row.screen is null or v_row.screen not in ('hands', 'reports') then
      raise exception 'Unknown screen: %', v_row.screen using errcode = '22023';
    end if;
    v_name := regexp_replace(coalesce(v_row.name, ''), '^\s+|\s+$', '', 'g');
    if char_length(v_name) not between 1 and 80 then
      raise exception 'A name is 1-80 characters.' using errcode = '22023';
    end if;
    if not v_row.deleted
       and (v_row.filter is null or jsonb_typeof(v_row.filter) <> 'object'
            or octet_length(v_row.filter::text) > 16384) then
      raise exception 'A filter is a JSON object of at most 16 KiB.' using errcode = '22023';
    end if;
    if v_row.updated_at is null or v_row.updated_at < 1577836800000 or v_row.updated_at > v_max_at then
      raise exception 'updatedAt is a time in ms between 2020 and a day from now.' using errcode = '22023';
    end if;
  end loop;

  -- One writer per account at a time: two calls saving one name must not
  -- both find it free.
  perform pg_advisory_xact_lock(hashtextextended('saved_filters:' || v_owner::text, 0));

  select count(*) into v_rows from public.saved_filters f where f.owner_id = v_owner;
  select count(*) into v_new
  from (select distinct x.id from jsonb_to_recordset(p_rows) as x(id uuid)) k
  where not exists (select 1 from public.saved_filters f where f.owner_id = v_owner and f.id = k.id);
  if v_rows + v_new > 1000 then
    raise exception 'Too many saved filters.' using errcode = '53400';
  end if;

  for v_row in
    select x.id, x.screen, x.name, a.e -> 'filter' as filter, coalesce(x.deleted, false) as deleted,
           x."updatedAt" as updated_at
    from jsonb_array_elements(p_rows) with ordinality as a(e, o),
         jsonb_to_record(a.e) as x(id uuid, screen text, name text, deleted boolean, "updatedAt" bigint)
    order by a.o
  loop
    v_name := regexp_replace(v_row.name, '^\s+|\s+$', '', 'g');
    v_deleted := v_row.deleted;
    v_applied := false;

    select f.updated_at into v_stored from public.saved_filters f
     where f.owner_id = v_owner and f.id = v_row.id;
    if not found or v_stored < v_row.updated_at then
      -- The same name, live, on another filter: the newer stays.
      if not v_deleted then
        select f.id, f.updated_at into v_other from public.saved_filters f
         where f.owner_id = v_owner and f.screen = v_row.screen and f.name = v_name
           and not f.deleted and f.id <> v_row.id;
        if found then
          if v_other.updated_at < v_row.updated_at then
            update public.saved_filters f
               set deleted = true, filter = null, updated_at = v_row.updated_at,
                   synced_at = now(), seq = nextval('public.saved_filter_seq')
             where f.owner_id = v_owner and f.id = v_other.id;
          else
            v_deleted := true;
          end if;
        end if;
      end if;

      insert into public.saved_filters as f (owner_id, id, screen, name, filter, updated_at, deleted)
      values (v_owner, v_row.id, v_row.screen, v_name,
              case when v_deleted then null else v_row.filter end, v_row.updated_at, v_deleted)
      on conflict (owner_id, id) do update
        set screen = excluded.screen, name = excluded.name, filter = excluded.filter,
            updated_at = excluded.updated_at, deleted = excluded.deleted,
            synced_at = now(), seq = nextval('public.saved_filter_seq')
        where f.owner_id = v_owner and f.updated_at < excluded.updated_at;
      v_applied := true;
    else
      select f.deleted into v_deleted from public.saved_filters f
       where f.owner_id = v_owner and f.id = v_row.id;
    end if;

    v_out := v_out || jsonb_build_object('id', v_row.id, 'applied', v_applied, 'deleted', v_deleted);
  end loop;

  return to_jsonb(v_out);
end;
$$;

comment on function public.put_saved_filters(jsonb) is
  'The saved filters'' writer (web parity M2): the app''s sync and the web''s saves and deletes. Upserts the '
  'caller''s rows by id, each only when newer (updated_at, client ms) than the stored one; of two live filters '
  'with one screen and name the newer stays, the other becomes a tombstone. Definer: rows are the caller''s own; '
  'validated whole; at most 200 a call and 1,000 an account; rate-limited.';

revoke all on function public.put_saved_filters(jsonb) from public, anon;
grant execute on function public.put_saved_filters(jsonb) to authenticated;

create or replace function public.saved_filters_since(
  p_after_at  timestamptz default null,
  p_after_seq bigint      default null,
  p_limit     integer     default 1000)
returns table (id uuid, screen text, name text, filter jsonb, deleted boolean, updated_at bigint,
               synced_at timestamptz, seq bigint)
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_owner uuid := (select auth.uid());
begin
  if v_owner is null then
    raise exception 'You must be signed in to sync saved filters.' using errcode = '42501';
  end if;
  if (p_after_at is null) <> (p_after_seq is null) then
    raise exception 'saved_filters_since needs both halves of the cursor, or neither'
      using errcode = '22023';
  end if;
  return query
  select f.id, f.screen, f.name, f.filter, f.deleted, f.updated_at, f.synced_at, f.seq
  from public.saved_filters f
  where f.owner_id = v_owner
    and f.synced_at < now() - interval '1 minute'
    and (p_after_at is null or (f.synced_at, f.seq) > (p_after_at, p_after_seq))
  order by f.synced_at, f.seq
  limit least(greatest(coalesce(p_limit, 1000), 1), 1000);
end;
$$;

comment on function public.saved_filters_since(timestamptz, bigint, integer) is
  'The desktop pull (web parity M2): a keyset page of the caller''s saved filters by (synced_at, seq), oldest '
  'first, tombstones included, rows at least a minute old. At most 1,000 a page; invoker, under RLS.';

revoke all on function public.saved_filters_since(timestamptz, bigint, integer) from public, anon;
grant execute on function public.saved_filters_since(timestamptz, bigint, integer) to authenticated;

insert into public.account_data_inventory
  (name, kind, owner_columns, export, export_file, export_reader, export_section, export_key, export_omit, on_delete, note)
values
  ('public.saved_filters', 'table', '{owner_id}', 'file', 'saved_filters.ndjson', 'rows', 'saved_filters', '{id}', '{seq}', 'cascade',
   'The filters the account saved on the Hands and Reports screens (name and filter); a deleted one is kept as '
   'a tombstone without its filter for the desktop sync.')
on conflict (name) do nothing;

select public.entitlement_gates_apply();

commit;
