-- ===========================================================================
-- All-in or Fold: the Fortune wins entered by hand, on the account
-- ===========================================================================
--
-- docs/AOF-SYNC.md S4. GG's All-In Fortune is not in the hand history, so
-- the tracker's Me tab counts the wins the player enters by hand
-- (docs/AOF-TRACKER.md §7). They were kept in the desktop app only
-- (`core/rail-store/migrations/0035_aof.sql` `aof_fortune`); now they are
-- the account's, so the app and the web's All-in or Fold section count the
-- same wins. Built like the saved filters (`20271130210000_saved_filters.sql`):
-- select-own RLS, writes through one definer function, **the last writer
-- wins by the client's `updated_at`** (ms), a delete kept as a tombstone.
--
--   public.aof_fortune
--       One row per (owner, id); `id` is a uuid the writing client makes
--       (the app's local ids are per computer). A win: when it was won
--       (`won_at`, ms, the time as printed; a date alone is its midnight),
--       its amount in cents of `currency`, the stake key it was won at
--       (`0.5/1 USD`, `rail_aof::stakes::stake_key`), an optional note, and
--       when it was entered (`created_at`, client ms).
--
--   put_aof_fortune(p_rows)            the app's sync and the web's entries
--                                      and deletes: [{id, wonAt, amount,
--                                      currency, stake, note, createdAt,
--                                      deleted, updatedAt}]; says which it
--                                      took
--   aof_fortune_since(at, seq, n)      the app's pull: a keyset page by
--                                      (synced_at, seq), rows at least a
--                                      minute old
--   reads                              plain `select` under RLS (the web)
--
-- Bounds: an amount of 1 cent to 100,000,000; a stake key that names its
-- currency; a note of at most 200 characters; 200 rows a call, 2,000 an
-- account (tombstones count); rate-limited per account
-- (`aof_fortune:<uid>`, 300 calls / 10 minutes). No plan or AoF-access
-- gate: the rows are the caller's own few, and the section that shows them
-- is gated (`aof_access`). Deleted with the account (cascade); "Delete all
-- hands" keeps them, as the app does.
-- ===========================================================================

begin;

create sequence if not exists public.aof_fortune_seq;
revoke all on sequence public.aof_fortune_seq from public, anon, authenticated;

create table if not exists public.aof_fortune (
  owner_id   uuid    not null references auth.users (id) on delete cascade,
  id         uuid    not null,
  -- ms, the time as printed (a hand's playedAt); a date alone is its midnight
  won_at     bigint  not null,
  -- cents of `currency`
  amount     bigint  not null check (amount between 1 and 100000000),
  currency   text    not null check (currency ~ '^[A-Z]{3}$'),
  -- the stake key: `<sb>/<bb> <currency>`
  stake      text    not null check (char_length(stake) between 5 and 40 and stake ~ ('^[0-9.]+/[0-9.]+ ' || currency || '$')),
  note       text    check (note is null or (char_length(note) between 1 and 200)),
  -- the writing client's clock, ms since the epoch
  created_at bigint  not null check (created_at > 0),
  updated_at bigint  not null check (updated_at > 0),
  deleted    boolean not null default false,
  synced_at  timestamptz not null default now(),
  seq        bigint  not null default nextval('public.aof_fortune_seq'),
  primary key (owner_id, id)
);

-- The pull.
create index if not exists aof_fortune_owner_synced_idx on public.aof_fortune (owner_id, synced_at, seq);

comment on table public.aof_fortune is
  'All-in or Fold: the Fortune wins the account entered by hand (docs/AOF-SYNC.md S4), per (owner, id), synced '
  'with the desktop app''s store; deleted is a tombstone; last writer wins by updated_at (client ms). Written '
  'only by put_aof_fortune.';

alter table public.aof_fortune enable row level security;

revoke all on public.aof_fortune from anon, authenticated;
grant select on public.aof_fortune to authenticated;

drop policy if exists aof_fortune_owner_select on public.aof_fortune;
create policy aof_fortune_owner_select on public.aof_fortune
  for select to authenticated using (owner_id = (select auth.uid()));

-- `p_rows`: [{ id, wonAt, amount, currency, stake, note, createdAt, deleted,
-- updatedAt }], at most 200, applied in order. Returns [{ id, applied,
-- deleted }]: `applied` false when the server's row of that id is as new or
-- newer; `deleted` whether the row is a tombstone now.
create or replace function public.put_aof_fortune(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner   uuid := (select auth.uid());
  v_count   integer;
  v_row     record;
  v_note    text;
  v_rows    bigint;
  v_new     bigint;
  v_min_at  constant bigint := 1577836800000;  -- 2020-01-01
  v_max_at  bigint := ((extract(epoch from now()) + 86400) * 1000)::bigint;
  v_stored  bigint;
  v_deleted boolean;
  v_applied boolean;
  v_out     jsonb[] := '{}';
begin
  if v_owner is null then
    raise exception 'You must be signed in to keep Fortune wins.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'put_aof_fortune expects a JSON array.' using errcode = '22023';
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

  perform public.enforce_rate_limit('aof_fortune:' || v_owner::text, 1, 300, interval '10 minutes');

  -- Validated whole before anything is written. (An id that is not a uuid
  -- fails the record's cast.)
  for v_row in
    select x.id, x."wonAt" as won_at, x.amount, x.currency, x.stake, x.note, x."createdAt" as created_at,
           coalesce(x.deleted, false) as deleted, x."updatedAt" as updated_at
    from jsonb_array_elements(p_rows) e,
         jsonb_to_record(e) as x(id uuid, "wonAt" bigint, amount bigint, currency text, stake text, note text,
                                 "createdAt" bigint, deleted boolean, "updatedAt" bigint)
  loop
    if v_row.id is null then
      raise exception 'Each row has an id.' using errcode = '22023';
    end if;
    if v_row.won_at is null or v_row.won_at < v_min_at or v_row.won_at > v_max_at then
      raise exception 'wonAt is a time in ms between 2020 and a day from now.' using errcode = '22023';
    end if;
    if v_row.amount is null or v_row.amount not between 1 and 100000000 then
      raise exception 'A Fortune win is 1 cent to 1,000,000.' using errcode = '22023';
    end if;
    if v_row.currency is null or v_row.currency !~ '^[A-Z]{3}$'
       or v_row.stake is null or char_length(v_row.stake) not between 5 and 40
       or v_row.stake !~ ('^[0-9.]+/[0-9.]+ ' || v_row.currency || '$') then
      raise exception 'A stake key names the win''s currency (0.5/1 USD).' using errcode = '22023';
    end if;
    if char_length(coalesce(btrim(v_row.note), '')) > 200 then
      raise exception 'A note is at most 200 characters.' using errcode = '22023';
    end if;
    if v_row.created_at is null or v_row.created_at < v_min_at or v_row.created_at > v_max_at
       or v_row.updated_at is null or v_row.updated_at < v_min_at or v_row.updated_at > v_max_at then
      raise exception 'createdAt and updatedAt are times in ms between 2020 and a day from now.' using errcode = '22023';
    end if;
  end loop;

  select count(*) into v_rows from public.aof_fortune f where f.owner_id = v_owner;
  select count(*) into v_new
  from (select distinct x.id from jsonb_to_recordset(p_rows) as x(id uuid)) k
  where not exists (select 1 from public.aof_fortune f where f.owner_id = v_owner and f.id = k.id);
  if v_rows + v_new > 2000 then
    raise exception 'Too many Fortune wins.' using errcode = '53400';
  end if;

  for v_row in
    select x.id, x."wonAt" as won_at, x.amount, x.currency, x.stake, x.note, x."createdAt" as created_at,
           coalesce(x.deleted, false) as deleted, x."updatedAt" as updated_at
    from jsonb_array_elements(p_rows) with ordinality as a(e, o),
         jsonb_to_record(a.e) as x(id uuid, "wonAt" bigint, amount bigint, currency text, stake text, note text,
                                   "createdAt" bigint, deleted boolean, "updatedAt" bigint)
    order by a.o
  loop
    v_note := nullif(btrim(coalesce(v_row.note, '')), '');
    v_applied := false;
    v_deleted := v_row.deleted;

    select f.updated_at into v_stored from public.aof_fortune f
     where f.owner_id = v_owner and f.id = v_row.id;
    if not found or v_stored < v_row.updated_at then
      insert into public.aof_fortune as f
        (owner_id, id, won_at, amount, currency, stake, note, created_at, updated_at, deleted)
      values (v_owner, v_row.id, v_row.won_at, v_row.amount, v_row.currency, v_row.stake, v_note,
              v_row.created_at, v_row.updated_at, v_row.deleted)
      on conflict (owner_id, id) do update
        set won_at = excluded.won_at, amount = excluded.amount, currency = excluded.currency,
            stake = excluded.stake, note = excluded.note, created_at = excluded.created_at,
            updated_at = excluded.updated_at, deleted = excluded.deleted,
            synced_at = now(), seq = nextval('public.aof_fortune_seq')
        where f.owner_id = v_owner and f.updated_at < excluded.updated_at;
      v_applied := true;
    else
      select f.deleted into v_deleted from public.aof_fortune f
       where f.owner_id = v_owner and f.id = v_row.id;
    end if;

    v_out := v_out || jsonb_build_object('id', v_row.id, 'applied', v_applied, 'deleted', v_deleted);
  end loop;

  return to_jsonb(v_out);
end;
$$;

comment on function public.put_aof_fortune(jsonb) is
  'The All-in or Fold Fortune wins'' writer (docs/AOF-SYNC.md S4): the app''s sync and the web''s entries and '
  'deletes. Upserts the caller''s rows by id, each only when newer (updated_at, client ms) than the stored one. '
  'Definer: rows are the caller''s own; validated whole; at most 200 a call and 2,000 an account; rate-limited.';

revoke all on function public.put_aof_fortune(jsonb) from public, anon;
grant execute on function public.put_aof_fortune(jsonb) to authenticated;

create or replace function public.aof_fortune_since(
  p_after_at  timestamptz default null,
  p_after_seq bigint      default null,
  p_limit     integer     default 1000)
returns table (id uuid, won_at bigint, amount bigint, currency text, stake text, note text, created_at bigint,
               deleted boolean, updated_at bigint, synced_at timestamptz, seq bigint)
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_owner uuid := (select auth.uid());
begin
  if v_owner is null then
    raise exception 'You must be signed in to sync Fortune wins.' using errcode = '42501';
  end if;
  if (p_after_at is null) <> (p_after_seq is null) then
    raise exception 'aof_fortune_since needs both halves of the cursor, or neither'
      using errcode = '22023';
  end if;
  return query
  select f.id, f.won_at, f.amount, f.currency, f.stake, f.note, f.created_at, f.deleted, f.updated_at,
         f.synced_at, f.seq
  from public.aof_fortune f
  where f.owner_id = v_owner
    and f.synced_at < now() - interval '1 minute'
    and (p_after_at is null or (f.synced_at, f.seq) > (p_after_at, p_after_seq))
  order by f.synced_at, f.seq
  limit least(greatest(coalesce(p_limit, 1000), 1), 1000);
end;
$$;

comment on function public.aof_fortune_since(timestamptz, bigint, integer) is
  'The desktop pull of the Fortune wins (docs/AOF-SYNC.md S4): a keyset page of the caller''s rows by '
  '(synced_at, seq), oldest first, tombstones included, rows at least a minute old. At most 1,000 a page; '
  'invoker, under RLS.';

revoke all on function public.aof_fortune_since(timestamptz, bigint, integer) from public, anon;
grant execute on function public.aof_fortune_since(timestamptz, bigint, integer) to authenticated;

insert into public.account_data_inventory
  (name, kind, owner_columns, export, export_file, export_reader, export_section, export_key, export_omit, on_delete, note)
values
  ('public.aof_fortune', 'table', '{owner_id}', 'file', 'aof_fortune.ndjson', 'rows', 'aof_fortune', '{id}', '{seq}', 'cascade',
   'The All-in or Fold Fortune wins the account entered by hand (when, how much, at which stake, a note); a '
   'deleted one is kept as a tombstone for the desktop sync.')
on conflict (name) do nothing;

commit;
