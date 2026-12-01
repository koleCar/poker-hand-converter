-- ===========================================================================
-- Web parity M1: a hand's tags and note, synced both ways with the app
-- ===========================================================================
--
-- `docs/WEB-PARITY.md`, phase 2, decision 1 (the owner, 2026-11-30): the
-- desktop app's tags and notes (`core/rail-store/migrations/0007_hands_screen
-- .sql`: `hand_tags`, `hand_notes`) sync two ways with the account, built like
-- the HUD's layouts (`20270602090000_hud_layouts.sql`): select-own RLS, writes
-- through definer functions only, **the last writer wins by the client's
-- `updated_at`** (ms), and a delete is kept as a tombstone (`deleted`) so it
-- reaches the other computers. A Review mark set on the web reaches the
-- desktop's store at its next sync, and so the nightly solve queue.
--
-- Keyed by `(owner_id, hand_key)`, the key the desktop sends with every hand
-- (`hands_owner_hand_key_uidx`), and not tied to `hands` by a foreign key:
-- deleting a hand keeps its tags and note, as in the app.
--
--   put_hand_annotations(p_rows)     the desktop's sync: a batch of tag and
--                                    note rows, each taken only when newer
--                                    than the stored one; says which it took
--   hand_annotations_since(at, seq, n) the desktop's pull: a keyset page of
--                                    the account's rows changed since the
--                                    cursor, at least a minute old (as
--                                    `hands_since` / `hand_tombstones_since`:
--                                    a later-committing row can never fall
--                                    behind the cursor)
--   mark_hands(ids, tag, on)         the web: tag or untag hands by `hands.id`
--   set_hand_note(id, note)          the web: a hand's note (blank removes it)
--   hand_annotation(id)              the web: a hand's note and tags
--
-- A web write is stamped with the server's clock, and never older than the
-- row it replaces (`updated_at + 1`): the user's latest click wins even over
-- a computer whose clock runs ahead.
--
-- Readers. The shared filter row's keys (`packages/ui/hands/model.ts`
-- `HandFilter`), as the app reads them (`rail_store::hand_list`):
--
--   tags     string[]  hands with ANY of these tags (the "Review" quick
--                       filter is `{"tags": ["Review"]}`)
--   hasNote  boolean   hands with a note (`true`, the "Noted" quick filter),
--                       or without one (`false`)
--
-- `library_annotation_where` writes them as SQL over `h.owner_id` /
-- `h.hand_key`; `library_where` (the list, the reports, the Analysis tabs),
-- `library_builder_ids` (the counts' hands), `library_beyond_rollups` and
-- `library_facets` (which then read hand by hand, as for the builder's
-- groups) take it. `library_page` fills each row's `hasNote` and `tags` (the
-- page's rows only); `library_facets` returns `tags` (every tag in use with
-- its hands, by name) and `noted`, the whole account's, as the app counts
-- them.
--
-- Bounds: a tag as the app stores it (`hand_list::normalize_tag`: inner
-- whitespace one space, trimmed, 1-40 characters); a note at most 10,000
-- characters (`hand_list::NOTE_MAX_CHARS`: a longer bound here would never
-- be reached, a shorter one would stall the app's sync on a long note);
-- 1,000 rows a sync call, 1,000 hands a mark; 200,000 tag rows and 50,000
-- note rows an account (tombstones count: a key's tombstone is reused when
-- it is marked again); writes rate-limited per account
-- (`hand_annotations:<uid>`, 600 calls / 10 minutes).
--
-- Free on every plan (pgTAP `entitlements`' free list): marking hands is a
-- part of the library, like deleting them.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The tables
-- ---------------------------------------------------------------------------

-- The pull's order within one server time (a sync call writes its rows at
-- one `now()`). Shared by both tables: one cursor pages both.
create sequence if not exists public.hand_annotation_seq;
revoke all on sequence public.hand_annotation_seq from public, anon, authenticated;

create table if not exists public.hand_tags (
  owner_id   uuid    not null references auth.users (id) on delete cascade,
  hand_key   text    not null check (char_length(hand_key) between 1 and 200),
  -- as `hand_list::normalize_tag` stores it
  tag        text    not null check (char_length(tag) between 1 and 40
                                     and tag = btrim(regexp_replace(tag, '\s+', ' ', 'g'))),
  -- the writing client's clock, ms since the epoch: last writer wins
  updated_at bigint  not null check (updated_at > 0),
  -- a tag taken off (a tombstone)
  deleted    boolean not null default false,
  -- when the server took the row, and its order within that time: the pull's cursor
  synced_at  timestamptz not null default now(),
  seq        bigint  not null default nextval('public.hand_annotation_seq'),
  primary key (owner_id, hand_key, tag)
);

-- The hands of a tag (the filter), the tags in use (the counts).
create index if not exists hand_tags_owner_tag_idx on public.hand_tags (owner_id, tag, hand_key);
-- The pull.
create index if not exists hand_tags_owner_synced_idx on public.hand_tags (owner_id, synced_at, seq);

comment on table public.hand_tags is
  'A hand''s tags (web parity M1), per (owner, hand_key, tag), synced with the desktop app''s store; '
  'deleted is a tombstone; last writer wins by updated_at (client ms). Written only by put_hand_annotations '
  'and mark_hands. No foreign key to hands: a deleted hand keeps its tags.';

create table if not exists public.hand_notes (
  owner_id   uuid    not null references auth.users (id) on delete cascade,
  hand_key   text    not null check (char_length(hand_key) between 1 and 200),
  -- null on a tombstone; at most `hand_list::NOTE_MAX_CHARS`
  note       text,
  updated_at bigint  not null check (updated_at > 0),
  deleted    boolean not null default false,
  synced_at  timestamptz not null default now(),
  seq        bigint  not null default nextval('public.hand_annotation_seq'),
  primary key (owner_id, hand_key),
  check (case when deleted then note is null
              else note is not null and note ~ '\S' and char_length(note) <= 10000 end)
);

create index if not exists hand_notes_owner_synced_idx on public.hand_notes (owner_id, synced_at, seq);

comment on table public.hand_notes is
  'A hand''s note (web parity M1), per (owner, hand_key), synced with the desktop app''s store; deleted is '
  'a tombstone (note null); last writer wins by updated_at (client ms). Written only by put_hand_annotations '
  'and set_hand_note. No foreign key to hands: a deleted hand keeps its note.';

-- ---------------------------------------------------------------------------
-- 2. RLS: select-own, nothing else, for anyone
-- ---------------------------------------------------------------------------

alter table public.hand_tags enable row level security;
alter table public.hand_notes enable row level security;

revoke all on public.hand_tags, public.hand_notes from anon, authenticated;
grant select on public.hand_tags, public.hand_notes to authenticated;

drop policy if exists hand_tags_owner_select on public.hand_tags;
create policy hand_tags_owner_select on public.hand_tags
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists hand_notes_owner_select on public.hand_notes;
create policy hand_notes_owner_select on public.hand_notes
  for select to authenticated using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 3. The writers
-- ---------------------------------------------------------------------------

-- A tag as the app stores it (`hand_list::normalize_tag`); null when blank.
create or replace function public.hand_tag_normalize(p_tag text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(regexp_replace(coalesce(p_tag, ''), '\s+', ' ', 'g')), '');
$$;

revoke all on function public.hand_tag_normalize(text) from public, anon, authenticated;

-- `p_rows`: [{ kind: 'tag' | 'note', handKey, tag (a tag's), note (a live
-- note's), deleted, updatedAt }], at most 1,000. Returns [{ kind, handKey,
-- tag, applied }] in the same order: `applied` false when the server's row
-- is as new or newer (the client takes the server's at its next pull).
create or replace function public.put_hand_annotations(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner   uuid := (select auth.uid());
  v_count   integer;
  v_row     record;
  v_tag     text;
  v_note    text;
  v_rows    bigint;
  v_new     bigint;
  v_max_at  bigint := ((extract(epoch from now()) + 86400) * 1000)::bigint;
  v_applied boolean;
  v_out     jsonb[] := '{}';
begin
  if v_owner is null then
    raise exception 'You must be signed in to sync tags and notes.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'put_hand_annotations expects a JSON array.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_rows);
  if v_count = 0 then
    return '[]'::jsonb;
  end if;
  if v_count > 1000 then
    raise exception 'At most 1000 rows at a time (got %).', v_count using errcode = '53400';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) <> 'object') then
    raise exception 'Each row is an object.' using errcode = '22023';
  end if;

  perform public.enforce_rate_limit('hand_annotations:' || v_owner::text, 1, 600, interval '10 minutes');

  -- Validated whole before anything is written.
  for v_row in
    select x.kind, x."handKey" as hand_key, x.tag, x.note, coalesce(x.deleted, false) as deleted,
           x."updatedAt" as updated_at
    from jsonb_array_elements(p_rows) e,
         jsonb_to_record(e) as x(kind text, "handKey" text, tag text, note text, deleted boolean, "updatedAt" bigint)
  loop
    if v_row.kind is null or v_row.kind not in ('tag', 'note') then
      raise exception 'Unknown kind: %', v_row.kind using errcode = '22023';
    end if;
    if v_row.hand_key is null or char_length(v_row.hand_key) not between 1 and 200 then
      raise exception 'A handKey is 1-200 characters.' using errcode = '22023';
    end if;
    if v_row.kind = 'tag' then
      v_tag := public.hand_tag_normalize(v_row.tag);
      if v_tag is null or char_length(v_tag) > 40 then
        raise exception 'A tag is 1-40 characters.' using errcode = '22023';
      end if;
    elsif not v_row.deleted then
      v_note := regexp_replace(coalesce(v_row.note, ''), '\s+$', '');
      if v_note !~ '\S' or char_length(v_note) > 10000 then
        raise exception 'A note is 1-10000 characters (a blank note is a deleted one).' using errcode = '22023';
      end if;
    end if;
    if v_row.updated_at is null or v_row.updated_at < 1577836800000 or v_row.updated_at > v_max_at then
      raise exception 'updatedAt is a time in ms between 2020 and a day from now.' using errcode = '22023';
    end if;
  end loop;

  -- The account's caps (tombstones count).
  select count(*) into v_rows from public.hand_tags t where t.owner_id = v_owner;
  select count(*) into v_new
  from (select distinct x."handKey" as hand_key, public.hand_tag_normalize(x.tag) as tag
          from jsonb_to_recordset(p_rows) as x(kind text, "handKey" text, tag text)
         where x.kind = 'tag') k
  where not exists (select 1 from public.hand_tags t
                     where t.owner_id = v_owner and t.hand_key = k.hand_key and t.tag = k.tag);
  if v_rows + v_new > 200000 then
    raise exception 'Too many tagged hands.' using errcode = '53400';
  end if;
  select count(*) into v_rows from public.hand_notes n where n.owner_id = v_owner;
  select count(*) into v_new
  from (select distinct x."handKey" as hand_key
          from jsonb_to_recordset(p_rows) as x(kind text, "handKey" text)
         where x.kind = 'note') k
  where not exists (select 1 from public.hand_notes n where n.owner_id = v_owner and n.hand_key = k.hand_key);
  if v_rows + v_new > 50000 then
    raise exception 'Too many hand notes.' using errcode = '53400';
  end if;

  for v_row in
    select x.kind, x."handKey" as hand_key, x.tag, x.note, coalesce(x.deleted, false) as deleted,
           x."updatedAt" as updated_at
    from jsonb_array_elements(p_rows) with ordinality as a(e, o),
         jsonb_to_record(a.e) as x(kind text, "handKey" text, tag text, note text, deleted boolean, "updatedAt" bigint)
    order by a.o
  loop
    v_applied := null;
    if v_row.kind = 'tag' then
      v_tag := public.hand_tag_normalize(v_row.tag);
      insert into public.hand_tags as t (owner_id, hand_key, tag, updated_at, deleted)
      values (v_owner, v_row.hand_key, v_tag, v_row.updated_at, v_row.deleted)
      on conflict (owner_id, hand_key, tag) do update
        set deleted = excluded.deleted, updated_at = excluded.updated_at,
            synced_at = now(), seq = nextval('public.hand_annotation_seq')
        where t.owner_id = v_owner and t.updated_at < excluded.updated_at
      returning true into v_applied;
      v_out := v_out || jsonb_build_object('kind', 'tag', 'handKey', v_row.hand_key, 'tag', v_tag,
                                           'applied', coalesce(v_applied, false));
    else
      v_note := case when v_row.deleted then null else regexp_replace(v_row.note, '\s+$', '') end;
      insert into public.hand_notes as n (owner_id, hand_key, note, updated_at, deleted)
      values (v_owner, v_row.hand_key, v_note, v_row.updated_at, v_row.deleted)
      on conflict (owner_id, hand_key) do update
        set note = excluded.note, deleted = excluded.deleted, updated_at = excluded.updated_at,
            synced_at = now(), seq = nextval('public.hand_annotation_seq')
        where n.owner_id = v_owner and n.updated_at < excluded.updated_at
      returning true into v_applied;
      v_out := v_out || jsonb_build_object('kind', 'note', 'handKey', v_row.hand_key,
                                           'applied', coalesce(v_applied, false));
    end if;
  end loop;

  return to_jsonb(v_out);
end;
$$;

comment on function public.put_hand_annotations(jsonb) is
  'The desktop sync (web parity M1): upserts the caller''s tag and note rows, each only when newer '
  '(updated_at, client ms) than the stored one; deleted rows are tombstones; returns which it took. Definer: '
  'rows are the caller''s own; validated whole; at most 1,000 a call, 200,000 tag and 50,000 note rows an '
  'account; rate-limited.';

revoke all on function public.put_hand_annotations(jsonb) from public, anon;
grant execute on function public.put_hand_annotations(jsonb) to authenticated;

-- The web: tag (`p_on`) or untag the caller's hands, by `hands.id`. Returns
-- how many hands changed. A hand that is not the caller's is skipped.
create or replace function public.mark_hands(p_hand_ids uuid[], p_tag text, p_on boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  v_tag   text := public.hand_tag_normalize(p_tag);
  v_now   bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_rows  bigint;
  v_new   bigint;
  v_n     integer;
begin
  if v_owner is null then
    raise exception 'You must be signed in to tag hands.' using errcode = '42501';
  end if;
  if v_tag is null or char_length(v_tag) > 40 then
    raise exception 'A tag is 1-40 characters.' using errcode = '22023';
  end if;
  if p_on is null then
    raise exception 'mark_hands needs on or off.' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_hand_ids), 0) = 0 then
    return 0;
  end if;
  if cardinality(p_hand_ids) > 1000 then
    raise exception 'At most 1000 hands at a time (got %).', cardinality(p_hand_ids) using errcode = '53400';
  end if;

  perform public.enforce_rate_limit('hand_annotations:' || v_owner::text, 1, 600, interval '10 minutes');

  if p_on then
    select count(*) into v_rows from public.hand_tags t where t.owner_id = v_owner;
    select count(*) into v_new
    from public.hands h
    where h.owner_id = v_owner and h.id = any (p_hand_ids)
      and not exists (select 1 from public.hand_tags t
                       where t.owner_id = v_owner and t.hand_key = h.hand_key and t.tag = v_tag);
    if v_rows + v_new > 200000 then
      raise exception 'Too many tagged hands.' using errcode = '53400';
    end if;

    insert into public.hand_tags as t (owner_id, hand_key, tag, updated_at, deleted)
    select v_owner, h.hand_key, v_tag, v_now, false
    from public.hands h
    where h.owner_id = v_owner and h.id = any (p_hand_ids)
    on conflict (owner_id, hand_key, tag) do update
      set deleted = false, updated_at = greatest(excluded.updated_at, t.updated_at + 1),
          synced_at = now(), seq = nextval('public.hand_annotation_seq')
      where t.owner_id = v_owner and t.deleted;
  else
    update public.hand_tags t
       set deleted = true, updated_at = greatest(v_now, t.updated_at + 1),
           synced_at = now(), seq = nextval('public.hand_annotation_seq')
      from public.hands h
     where h.owner_id = v_owner and h.id = any (p_hand_ids)
       and t.owner_id = v_owner and t.hand_key = h.hand_key and t.tag = v_tag and not t.deleted;
  end if;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

comment on function public.mark_hands(uuid[], text, boolean) is
  'The web (web parity M1): tags or untags the caller''s hands by hands.id (at most 1,000), stamped with the '
  'server''s clock and never older than the row it replaces; returns how many hands changed. Definer; '
  'rate-limited with put_hand_annotations.';

revoke all on function public.mark_hands(uuid[], text, boolean) from public, anon;
grant execute on function public.mark_hands(uuid[], text, boolean) to authenticated;

-- The web: a hand's note by `hands.id`; a blank note removes it (as
-- `hand_list::set_note`: trailing whitespace trimmed). Returns {hasNote}.
create or replace function public.set_hand_note(p_hand_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  v_key   text;
  v_note  text := regexp_replace(coalesce(p_note, ''), '\s+$', '');
  v_now   bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_rows  bigint;
begin
  if v_owner is null then
    raise exception 'You must be signed in to write a note.' using errcode = '42501';
  end if;
  if char_length(v_note) > 10000 then
    raise exception 'A note is at most 10000 characters.' using errcode = '22023';
  end if;
  select h.hand_key into v_key from public.hands h where h.owner_id = v_owner and h.id = p_hand_id;
  if v_key is null then
    raise exception 'There is no such hand.' using errcode = 'P0002';
  end if;

  perform public.enforce_rate_limit('hand_annotations:' || v_owner::text, 1, 600, interval '10 minutes');

  if v_note !~ '\S' then
    update public.hand_notes n
       set note = null, deleted = true, updated_at = greatest(v_now, n.updated_at + 1),
           synced_at = now(), seq = nextval('public.hand_annotation_seq')
     where n.owner_id = v_owner and n.hand_key = v_key and not n.deleted;
    return jsonb_build_object('hasNote', false);
  end if;

  if not exists (select 1 from public.hand_notes n where n.owner_id = v_owner and n.hand_key = v_key) then
    select count(*) into v_rows from public.hand_notes n where n.owner_id = v_owner;
    if v_rows + 1 > 50000 then
      raise exception 'Too many hand notes.' using errcode = '53400';
    end if;
  end if;

  insert into public.hand_notes as n (owner_id, hand_key, note, updated_at, deleted)
  values (v_owner, v_key, v_note, v_now, false)
  on conflict (owner_id, hand_key) do update
    set note = excluded.note, deleted = false, updated_at = greatest(excluded.updated_at, n.updated_at + 1),
        synced_at = now(), seq = nextval('public.hand_annotation_seq')
    where n.owner_id = v_owner and (n.deleted or n.note is distinct from excluded.note);
  return jsonb_build_object('hasNote', true);
end;
$$;

comment on function public.set_hand_note(uuid, text) is
  'The web (web parity M1): sets the note of the caller''s hand (hands.id); blank removes it (a tombstone). '
  'Stamped with the server''s clock, never older than the row it replaces. Definer; rate-limited with '
  'put_hand_annotations.';

revoke all on function public.set_hand_note(uuid, text) from public, anon;
grant execute on function public.set_hand_note(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The readers of one hand and of the sync
-- ---------------------------------------------------------------------------

-- The web's hand panel: a hand's note and tags, by `hands.id` (null: not the
-- caller's hand).
create or replace function public.hand_annotation(p_hand_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_owner uuid := (select auth.uid());
  v_key   text;
begin
  if v_owner is null then
    raise exception 'Sign in to read your hands.' using errcode = '42501';
  end if;
  select h.hand_key into v_key from public.hands h where h.owner_id = v_owner and h.id = p_hand_id;
  if v_key is null then
    return null;
  end if;
  return jsonb_build_object(
    'note', (select n.note from public.hand_notes n
              where n.owner_id = v_owner and n.hand_key = v_key and not n.deleted),
    'tags', coalesce((select jsonb_agg(t.tag order by t.tag) from public.hand_tags t
                       where t.owner_id = v_owner and t.hand_key = v_key and not t.deleted), '[]'::jsonb));
end;
$$;

comment on function public.hand_annotation(uuid) is
  'The web''s hand panel (web parity M1): the note and tags of the caller''s hand (hands.id); null when it is '
  'not the caller''s. Invoker, under RLS.';

revoke all on function public.hand_annotation(uuid) from public, anon;
grant execute on function public.hand_annotation(uuid) to authenticated;

-- The desktop's pull: tag and note rows by `(synced_at, seq)`, oldest first,
-- tombstones included, rows at least a minute old (see
-- `20270505090000_desktop_pull.sql`'s cursor). At most 1,000 a page.
create or replace function public.hand_annotations_since(
  p_after_at  timestamptz default null,
  p_after_seq bigint      default null,
  p_limit     integer     default 1000)
returns table (kind text, seq bigint, synced_at timestamptz, hand_key text, tag text, note text,
               deleted boolean, updated_at bigint)
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  v_owner uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 1000), 1), 1000);
begin
  if v_owner is null then
    raise exception 'You must be signed in to sync tags and notes.' using errcode = '42501';
  end if;
  if (p_after_at is null) <> (p_after_seq is null) then
    raise exception 'hand_annotations_since needs both halves of the cursor, or neither'
      using errcode = '22023';
  end if;
  return query
  select u.kind, u.seq, u.synced_at, u.hand_key, u.tag, u.note, u.deleted, u.updated_at
  from (
    (select 'tag'::text as kind, t.seq, t.synced_at, t.hand_key, t.tag, null::text as note, t.deleted, t.updated_at
       from public.hand_tags t
      where t.owner_id = v_owner
        and t.synced_at < now() - interval '1 minute'
        and (p_after_at is null or (t.synced_at, t.seq) > (p_after_at, p_after_seq))
      order by t.synced_at, t.seq
      limit v_limit)
    union all
    (select 'note'::text, n.seq, n.synced_at, n.hand_key, null::text, n.note, n.deleted, n.updated_at
       from public.hand_notes n
      where n.owner_id = v_owner
        and n.synced_at < now() - interval '1 minute'
        and (p_after_at is null or (n.synced_at, n.seq) > (p_after_at, p_after_seq))
      order by n.synced_at, n.seq
      limit v_limit)
  ) u
  order by u.synced_at, u.seq
  limit v_limit;
end;
$$;

comment on function public.hand_annotations_since(timestamptz, bigint, integer) is
  'The desktop pull (web parity M1): a keyset page of the caller''s tag and note rows by (synced_at, seq), '
  'oldest first, tombstones included, rows at least a minute old. At most 1,000 a page; invoker, under RLS.';

revoke all on function public.hand_annotations_since(timestamptz, bigint, integer) from public, anon;
grant execute on function public.hand_annotations_since(timestamptz, bigint, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The list's readers
-- ---------------------------------------------------------------------------

-- The filter's tags and note as SQL over hands h, the filter as $1 (never
-- spliced in): the app's `hand_list::base_clauses`.
create or replace function public.library_annotation_where(p_filter jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_where text := '';
begin
  if cardinality(public.library_list(p_filter, 'tags')) > 0 then
    v_where := v_where || $w$ and exists (select 1 from public.hand_tags t
                where t.owner_id = h.owner_id and t.hand_key = h.hand_key
                  and t.tag = any (public.library_list($1, 'tags')) and not t.deleted)$w$;
  end if;
  if jsonb_typeof(p_filter -> 'hasNote') = 'boolean' then
    v_where := v_where
      || case when (p_filter ->> 'hasNote')::boolean then ' and exists' else ' and not exists' end
      || $w$ (select 1 from public.hand_notes n
                where n.owner_id = h.owner_id and n.hand_key = h.hand_key and not n.deleted)$w$;
  end if;
  return v_where;
end;
$$;

comment on function public.library_annotation_where(jsonb) is
  'The filter''s tags (any of them) and hasNote (with / without) as SQL over hands h, reading the filter as $1 '
  '(web parity M1). Part of library_where and library_builder_ids.';

revoke all on function public.library_annotation_where(jsonb) from public, anon;
grant execute on function public.library_annotation_where(jsonb) to authenticated;

-- library_where: as in 20271116120000_library_builder_filters.sql, with tags and notes.
CREATE OR REPLACE FUNCTION public.library_where(p_filter jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v_where text := '';
begin
  if p_filter ? 'from' and coalesce(p_filter ->> 'from', '') <> '' then
    v_where := v_where || $w$ and h.played_at is not null and h.played_at >= ($1 ->> 'from')::timestamptz$w$;
  end if;
  if p_filter ? 'to' and coalesce(p_filter ->> 'to', '') <> '' then
    v_where := v_where || $w$ and h.played_at is not null and h.played_at < ($1 ->> 'to')::timestamptz$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'heroCards')) > 0 then
    v_where := v_where || $w$ and h.hero_cards @> public.library_list($1, 'heroCards')$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'heroHandClasses')) > 0 then
    v_where := v_where || $w$ and h.hero_hand_class = any (public.library_list($1, 'heroHandClasses'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'board')) > 0 then
    v_where := v_where || $w$ and h.board_cards @> public.library_list($1, 'board')$w$;
  end if;
  if coalesce(btrim(p_filter ->> 'player'), '') <> '' then
    v_where := v_where || $w$ and btrim($1 ->> 'player') = any (h.player_names)$w$;
  end if;
  if jsonb_typeof(p_filter -> 'showdown') = 'boolean' then
    v_where := v_where || $w$ and h.went_to_showdown = ($1 ->> 'showdown')::boolean$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'sites')) > 0 then
    v_where := v_where || $w$ and h.site = any (public.library_list($1, 'sites'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'formats')) > 0 then
    v_where := v_where || $w$ and h.game_format::text = any (public.library_list($1, 'formats'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'variants')) > 0 then
    v_where := v_where || $w$ and coalesce(h.variant, '') = any (public.library_list($1, 'variants'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'limits')) > 0 then
    v_where := v_where || $w$ and coalesce(h.limit_type, '') = any (public.library_list($1, 'limits'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'sizes')) > 0 then
    v_where := v_where || $w$ and public.library_size(h.max_seats, h.player_count) = any (public.library_list($1, 'sizes'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'stakes')) > 0 then
    v_where := v_where || $w$ and public.library_stake(h.game_format, h.currency, h.big_blind) = any (public.library_list($1, 'stakes'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'positions')) > 0 then
    v_where := v_where || $w$ and coalesce(h.hero_position, '') = any (public.library_list($1, 'positions'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'potTypes')) > 0 then
    v_where := v_where || $w$ and coalesce(hs.pot_type, '') = any (public.library_list($1, 'potTypes'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'results')) > 0 then
    v_where := v_where || $w$ and public.library_result(h.hero_profit) = any (public.library_list($1, 'results'))$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'stacks')) > 0 then
    v_where := v_where || $w$ and public.library_stack(hs.starting_stack_bb_tenths) = any (public.library_list($1, 'stacks'))$w$;
  end if;
  if coalesce(btrim(p_filter ->> 'tableName'), '') <> '' then
    v_where := v_where || $w$ and h.table_name ilike '%' || regexp_replace(btrim($1 ->> 'tableName'), '([%_\\])', '\\\1', 'g') || '%'$w$;
  end if;
  if jsonb_typeof(p_filter -> 'minPot') = 'number' then
    v_where := v_where || $w$ and h.total_pot >= ($1 ->> 'minPot')::numeric * h.currency_minor_units$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'showdownPositions')) > 0 then
    v_where := v_where || $w$ and h.showdown_positions && public.library_list($1, 'showdownPositions')$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'winnerPositions')) > 0 then
    v_where := v_where || $w$ and h.winner_positions && public.library_list($1, 'winnerPositions')$w$;
  end if;
  if cardinality(public.library_list(p_filter, 'anonymizations')) > 0 then
    v_where := v_where || $w$ and h.site_anonymization::text = any (public.library_list($1, 'anonymizations'))$w$;
  end if;
  if jsonb_typeof(p_filter -> 'allIn') = 'boolean' then
    v_where := v_where || $w$ and coalesce(e.applicable, false) = ($1 ->> 'allIn')::boolean$w$;
  end if;

  -- Tags and notes (20271130200000): the user's own rows, by the hand's key.
  v_where := v_where || public.library_annotation_where(p_filter);

  -- The filter builder's groups (2026-11-16).
  v_where := v_where || public.library_builder_where(p_filter);
  return v_where;
end;
$function$;

-- library_beyond_rollups: as in 20271116120000_library_builder_filters.sql, with tags and notes.
CREATE OR REPLACE FUNCTION public.library_beyond_rollups(p_filter jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select coalesce(cardinality(public.library_list(p_filter, 'potTypes')) > 0
      or cardinality(public.library_list(p_filter, 'results')) > 0
      or cardinality(public.library_list(p_filter, 'stacks')) > 0
      or cardinality(public.library_list(p_filter, 'heroCards')) > 0
      or cardinality(public.library_list(p_filter, 'heroHandClasses')) > 0
      or cardinality(public.library_list(p_filter, 'board')) > 0
      or coalesce(btrim(p_filter ->> 'player'), '') <> ''
      or jsonb_typeof(p_filter -> 'showdown') = 'boolean'
      or coalesce(btrim(p_filter ->> 'tableName'), '') <> ''
      or jsonb_typeof(p_filter -> 'minPot') = 'number'
      or cardinality(public.library_list(p_filter, 'showdownPositions')) > 0
      or cardinality(public.library_list(p_filter, 'winnerPositions')) > 0
      or cardinality(public.library_list(p_filter, 'anonymizations')) > 0
      or jsonb_typeof(p_filter -> 'allIn') = 'boolean'
      or public.library_builder_where(p_filter) <> ''
      or public.library_annotation_where(p_filter) <> '', false)
$function$;

-- library_builder_ids: as in 20271116120000_library_builder_filters.sql; the hands library_rows
-- (the counts) narrows to now honour tags and notes too.
CREATE OR REPLACE FUNCTION public.library_builder_ids(p_filter jsonb)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare
  v_owner  uuid  := (select auth.uid());
  v_filter jsonb := case when jsonb_typeof(p_filter) = 'object' then p_filter else '{}'::jsonb end;
  -- the builder's groups, and tags and notes (20271130200000)
  v_where  text  := public.library_builder_where(v_filter) || public.library_annotation_where(v_filter);
  v_ids    uuid[];
begin
  if v_owner is null or v_where = '' then
    return null;
  end if;
  execute format($q$
    select coalesce(array_agg(h.id), '{}'::uuid[])
    from public.hands h
    left join public.hand_stats hs
      on hs.hand_id = h.id and hs.owner_id = $4 and hs.is_hero
     and hs.stats_version = coalesce(nullif(btrim(coalesce($1 ->> 'statsVersion', '')), ''), 'stats/1')
    where h.owner_id = $4%s
  $q$, v_where)
  into v_ids
  using v_filter, null::jsonb, null::integer, v_owner;
  return v_ids;
end;
$function$;

-- library_page: as in 20271116100000_report_hands_filter.sql, with each row's tags and
-- whether it has a note.
CREATE OR REPLACE FUNCTION public.library_page(p_filter jsonb DEFAULT '{}'::jsonb, p_after jsonb DEFAULT NULL::jsonb, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare
  v_owner  uuid := auth.uid();
  v_filter jsonb := case when jsonb_typeof(p_filter) = 'object' then p_filter else '{}'::jsonb end;
  v_sort   text := coalesce(nullif(btrim(coalesce(v_filter ->> 'sort', '')), ''), 'newest');
  v_limit  integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_col    text;
  v_type   text;
  v_desc   boolean;
  v_op     text;
  v_dir    text;
  v_has_after boolean := jsonb_typeof(p_after) = 'object' and coalesce(p_after ->> 'id', '') <> '';
  -- The owner is bound ($4), not an InitPlan: the planner sees whose rows
  -- these are and how many.
  v_where  text := 'h.owner_id = $4';
  v_rows   jsonb;
  v_last   jsonb;
  v_more   boolean;
begin
  if v_owner is null then
    raise exception 'Sign in to read your hands.' using errcode = '42501';
  end if;

  case v_sort
    when 'newest' then v_col := 'played_at';   v_type := 'timestamptz'; v_desc := true;
    when 'oldest' then v_col := 'played_at';   v_type := 'timestamptz'; v_desc := false;
    when 'pot'    then v_col := 'total_pot';   v_type := 'bigint';      v_desc := true;
    when 'won'    then v_col := 'hero_profit'; v_type := 'bigint';      v_desc := true;
    when 'lost'   then v_col := 'hero_profit'; v_type := 'bigint';      v_desc := false;
    else
      raise exception 'Unknown sort: %', v_sort using errcode = '22023';
  end case;
  v_op  := case when v_desc then '<' else '>' end;
  v_dir := case when v_desc then 'desc' else 'asc' end;

  -- The predicates, written for the groups that are set only, so the plan
  -- is the owner's index in the sort's order for the common case. Every
  -- value is read from the parameter ($1), never spliced in.
  v_where := v_where || public.library_where(v_filter);

  -- After the cursor: nulls last in either direction, ties by id in the
  -- sort's direction.
  if v_has_after then
    if jsonb_typeof(p_after -> 'value') in ('string', 'number') then
      v_where := v_where || format(
        $w$ and (h.%1$I is null or h.%1$I %2$s ($2 ->> 'value')::%3$s
                 or (h.%1$I = ($2 ->> 'value')::%3$s and h.id %2$s ($2 ->> 'id')::uuid))$w$,
        v_col, v_op, v_type);
    else
      v_where := v_where || format($w$ and h.%1$I is null and h.id %2$s ($2 ->> 'id')::uuid$w$, v_col, v_op);
    end if;
  end if;

  execute format($q$
    select coalesce(jsonb_agg(jsonb_build_object(
      'handKey', p.id,
      'site', p.site,
      'siteHandId', coalesce(p.site_hand_id, ''),
      'playedAt', p.played_at,
      'gameFormat', p.game_format,
      'variant', coalesce(p.variant, ''),
      'limitType', coalesce(p.limit_type, ''),
      'currency', p.currency,
      'currencySymbol', coalesce(p.currency_symbol, ''),
      'minorUnits', p.currency_minor_units,
      'smallBlind', p.small_blind,
      'bigBlind', p.big_blind,
      'ante', coalesce(p.ante, 0),
      'maxSeats', coalesce(p.max_seats, 0),
      'tableName', p.table_name,
      'heroPosition', p.hero_position,
      'heroCards', to_jsonb(p.hero_cards),
      'heroHandClass', p.hero_hand_class,
      'board', to_jsonb(p.board_cards),
      'heroNet', p.hero_profit,
      'heroNetBbMilli', p.net_bb_milli,
      'allIn', p.all_in,
      'evNet', p.ev_net,
      'evNetBbMilli', p.ev_net_bb_milli,
      'evPending', false,
      'potType', coalesce(p.pot_type, ''),
      'totalPot', p.total_pot,
      'showdown', p.went_to_showdown,
      'anonymization', p.site_anonymization,
      -- the page's rows only: a probe of the owner's notes and tags by key
      'hasNote', exists (select 1 from public.hand_notes n
                          where n.owner_id = $4 and n.hand_key = p.hand_key and not n.deleted),
      'tags', coalesce((select jsonb_agg(t.tag order by t.tag) from public.hand_tags t
                         where t.owner_id = $4 and t.hand_key = p.hand_key and not t.deleted), '[]'::jsonb),
      'sortValue', p.%1$I
    ) order by p.%1$I %2$s nulls last, p.id %2$s), '[]'::jsonb)
    from (
      select h.id, h.hand_key, h.site, h.site_hand_id, h.played_at, h.game_format, h.variant, h.limit_type, h.currency,
             h.currency_symbol, h.currency_minor_units, h.small_blind, h.big_blind, h.ante, h.max_seats,
             h.table_name, h.hero_position, h.hero_cards, h.hero_hand_class, h.board_cards, h.hero_profit,
             h.total_pot, h.went_to_showdown, h.site_anonymization,
             hs.net_bb_milli, hs.pot_type,
             coalesce(e.applicable, false) as all_in,
             case when e.applicable then e.ev_net end as ev_net,
             case when e.applicable then e.ev_net_bb_milli end as ev_net_bb_milli
      from public.hands h
      left join public.hand_stats hs
        on hs.hand_id = h.id and hs.owner_id = $4 and hs.is_hero
       and hs.stats_version = coalesce(nullif(btrim(coalesce($1 ->> 'statsVersion', '')), ''), 'stats/1')
      left join public.hand_stats_ev e
        on e.hand_id = h.id and e.owner_id = $4 and e.seat = hs.seat
       and e.ev_version = coalesce(nullif(btrim(coalesce($1 ->> 'evVersion', '')), ''), 'ev/1')
      where %3$s
      order by h.%1$I %2$s nulls last, h.id %2$s
      limit $3 + 1
    ) p
  $q$, v_col, v_dir, v_where)
  into v_rows
  using v_filter, p_after, v_limit, v_owner;

  v_more := jsonb_array_length(v_rows) > v_limit;
  if v_more then
    v_rows := v_rows - v_limit;
    v_last := v_rows -> (v_limit - 1);
  end if;

  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(r - 'sortValue' order by o)
                        from jsonb_array_elements(v_rows) with ordinality as t(r, o)), '[]'::jsonb),
    'next', case when v_more then jsonb_build_object('value', v_last -> 'sortValue', 'id', v_last -> 'handKey') end
  );
end;
$function$;

-- library_facets: as in 20271116120000_library_builder_filters.sql; the summaries do not
-- answer a tag or note filter (read hand by hand, like the builder's groups),
-- and the tags in use and the noted hands are counted.
CREATE OR REPLACE FUNCTION public.library_facets(p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
 SET work_mem TO '64MB'
AS $function$
declare
  v_owner     uuid := auth.uid();
  v_filter    jsonb := case when jsonb_typeof(p_filter) = 'object' then p_filter else '{}'::jsonb end;
  v_stats     text := coalesce(nullif(btrim(coalesce(v_filter ->> 'statsVersion', '')), ''), 'stats/1');
  v_ev        text := coalesce(nullif(btrim(coalesce(v_filter ->> 'evVersion', '')), ''), 'ev/1');
  v_from      timestamptz := nullif(btrim(coalesce(v_filter ->> 'from', '')), '')::timestamptz;
  v_to        timestamptz := nullif(btrim(coalesce(v_filter ->> 'to', '')), '')::timestamptz;
  v_sites     text[] := public.library_list(v_filter, 'sites');
  v_formats   text[] := public.library_list(v_filter, 'formats');
  v_variants  text[] := public.library_list(v_filter, 'variants');
  v_limits    text[] := public.library_list(v_filter, 'limits');
  v_sizes     text[] := public.library_list(v_filter, 'sizes');
  v_stakes    text[] := public.library_list(v_filter, 'stakes');
  v_positions text[] := public.library_list(v_filter, 'positions');
  v_pot_types text[] := public.library_list(v_filter, 'potTypes');
  v_results   text[] := public.library_list(v_filter, 'results');
  v_stacks    text[] := public.library_list(v_filter, 'stacks');
  v_anons     text[] := public.library_list(v_filter, 'anonymizations');
  v_all_in    boolean := case when jsonb_typeof(v_filter -> 'allIn') = 'boolean' then (v_filter ->> 'allIn')::boolean end;
  v_stale     boolean;
  -- The summaries answer: their months [v_lo, v_hi) (a null bound: open),
  -- every month when there is no range at all.
  v_counted   boolean;
  v_lo        date;
  v_hi        date;
  v_lo_at     timestamptz;
  v_hi_at     timestamptz;
  -- What is read hand by hand (`library_rows`' filter; null: nothing).
  v_head      jsonb;
  v_tail      jsonb;
  v_library   bigint;
  v_result    jsonb;
begin
  if v_owner is null then
    raise exception 'Sign in to read your hands.' using errcode = '42501';
  end if;

  v_stale := exists (select 1 from public.library_counts_stale s where s.owner_id = v_owner);
  -- The searches `library_rows` applies to a hand itself.
  v_counted := not v_stale and not coalesce(
       cardinality(public.library_list(v_filter, 'heroCards')) > 0
    or cardinality(public.library_list(v_filter, 'heroHandClasses')) > 0
    or cardinality(public.library_list(v_filter, 'board')) > 0
    or nullif(btrim(coalesce(v_filter ->> 'player', '')), '') is not null
    or jsonb_typeof(v_filter -> 'showdown') = 'boolean'
    or nullif(btrim(coalesce(v_filter ->> 'tableName', '')), '') is not null
    or jsonb_typeof(v_filter -> 'minPot') = 'number'
    or cardinality(public.library_list(v_filter, 'showdownPositions')) > 0
    or cardinality(public.library_list(v_filter, 'winnerPositions')) > 0
    -- the filter builder's groups (2026-11-16) are read from the hands, like the searches
    or public.library_builder_where(v_filter) <> ''
    -- tags and notes (20271130200000) are the user's rows, not the summaries'
    or public.library_annotation_where(v_filter) <> '', false);

  if v_counted and (v_from is not null or v_to is not null) then
    if v_from is not null then
      v_lo := date_trunc('month', v_from at time zone 'UTC')::date;
      if (v_lo::timestamp at time zone 'UTC') < v_from then
        v_lo := (v_lo + interval '1 month')::date;
      end if;
      v_lo_at := v_lo::timestamp at time zone 'UTC';
    end if;
    if v_to is not null then
      v_hi := date_trunc('month', v_to at time zone 'UTC')::date;
      v_hi_at := v_hi::timestamp at time zone 'UTC';
    end if;
    if v_lo is not null and v_hi is not null and v_lo >= v_hi then
      -- Not one whole month in the range.
      v_counted := false;
    else
      if v_from is not null and v_from < v_lo_at then
        v_head := v_filter || jsonb_build_object('from', v_from, 'to', v_lo_at);
      end if;
      if v_to is not null and v_hi_at < v_to then
        v_tail := v_filter || jsonb_build_object('from', v_hi_at, 'to', v_to);
      end if;
    end if;
  end if;
  if not v_counted then
    v_head := v_filter;
    v_tail := null;
  end if;

  with s as (
    -- The summaries' rows, signed (see the tables' comment), summed per key.
    select k.site, k.format, k.variant, k.limit_type, k.size, k.stake, k."position", k.pot_type, k.result,
           k.stack, k.all_in, k.anonymization, k.currency, k.currency_symbol, k.minor_units, k.small_blind,
           k.big_blind, sum(k.n)::bigint as w
    from (
      select a.site, a.game_format::text as format, a.variant, a.limit_type, a.size, a.stake, a."position",
             ''::text as pot_type, a.result, ''::text as stack, false as all_in,
             a.site_anonymization::text as anonymization, a.currency, a.currency_symbol,
             a.currency_minor_units as minor_units, a.small_blind, a.big_blind, a.hands as n
      from public.library_hand_counts a
      where v_counted
        and a.owner_id = v_owner
        and (v_lo is null or a.month >= v_lo)
        and (v_hi is null or a.month < v_hi)
        and (v_from is null and v_to is null or a.month > '-infinity'::date)
      union all
      select b.site, b.game_format::text, b.variant, b.limit_type, b.size, b.stake, b."position",
             v.pot_type, b.result, v.stack, v.all_in,
             b.site_anonymization::text, b.currency, b.currency_symbol,
             b.currency_minor_units, b.small_blind, b.big_blind, v.n
      from public.library_hero_counts b
      cross join lateral (values
        (case when b.ev_version = '' then '' else b.pot_type end,
         case when b.ev_version = '' then '' else b.stack end, false, -b.hands),
        (b.pot_type, b.stack, b.ev_version <> '', b.hands)) v(pot_type, stack, all_in, n)
      where v_counted
        and b.owner_id = v_owner
        and b.stats_version = v_stats
        and b.ev_version in ('', v_ev)
        and (v_lo is null or b.month >= v_lo)
        and (v_hi is null or b.month < v_hi)
        and (v_from is null and v_to is null or b.month > '-infinity'::date)
    ) k
    group by k.site, k.format, k.variant, k.limit_type, k.size, k.stake, k."position", k.pot_type, k.result,
             k.stack, k.all_in, k.anonymization, k.currency, k.currency_symbol, k.minor_units, k.small_blind,
             k.big_blind
    having sum(k.n) > 0
  ),
  d as (
    select s.w, s.site, s.format, s.variant, s.limit_type, s.size, s.stake, s."position", s.pot_type, s.result,
           s.stack, s.all_in, s.anonymization, s.currency, s.currency_symbol, s.minor_units, s.small_blind,
           s.big_blind
    from s
    union all
    select 1::bigint, x.site, x.format, x.variant, x.limit_type, x.size, x.stake, x."position", x.pot_type,
           x.result, x.stack, x.all_in, x.anonymization, x.currency, x.currency_symbol, x.minor_units,
           x.small_blind, x.big_blind
    from public.library_rows(v_head) x
    where v_head is not null
    union all
    select 1::bigint, x.site, x.format, x.variant, x.limit_type, x.size, x.stake, x."position", x.pot_type,
           x.result, x.stack, x.all_in, x.anonymization, x.currency, x.currency_symbol, x.minor_units,
           x.small_blind, x.big_blind
    from public.library_rows(v_tail) x
    where v_tail is not null
  ),
  r as (
    select d.*,
           cardinality(v_sites) = 0 or d.site = any (v_sites) as m_site,
           cardinality(v_formats) = 0 or d.format = any (v_formats) as m_format,
           cardinality(v_variants) = 0 or d.variant = any (v_variants) as m_variant,
           cardinality(v_limits) = 0 or d.limit_type = any (v_limits) as m_limit,
           cardinality(v_sizes) = 0 or d.size = any (v_sizes) as m_size,
           cardinality(v_stakes) = 0 or d.stake = any (v_stakes) as m_stake,
           cardinality(v_positions) = 0 or d."position" = any (v_positions) as m_position,
           cardinality(v_pot_types) = 0 or d.pot_type = any (v_pot_types) as m_pot_type,
           cardinality(v_results) = 0 or d.result = any (v_results) as m_result,
           cardinality(v_stacks) = 0 or d.stack = any (v_stacks) as m_stack,
           v_all_in is null or d.all_in = v_all_in as m_all_in,
           cardinality(v_anons) = 0 or d.anonymization = any (v_anons) as m_anon
    from d
  ),
  g as (
    select
      grouping(site, format, variant, limit_type, size, stake, "position", pot_type, result, stack, all_in, anonymization) as gid,
      site, format, variant, limit_type, size, stake, "position", pot_type, result, stack, all_in, anonymization,
      coalesce(sum(w) filter (where m_format and m_variant and m_limit and m_size and m_stake and m_position
                                and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_site,
      coalesce(sum(w) filter (where m_site and m_variant and m_limit and m_size and m_stake and m_position
                                and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_format,
      coalesce(sum(w) filter (where m_site and m_format and m_limit and m_size and m_stake and m_position
                                and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_variant,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_size and m_stake and m_position
                                and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_limit_type,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_stake and m_position
                                and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_size,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_position
                                and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_stake,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_stake
                                and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_position,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_stake
                                and m_position and m_result and m_stack and m_all_in and m_anon), 0) as c_pot_type,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_stake
                                and m_position and m_pot_type and m_stack and m_all_in and m_anon), 0) as c_result,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_stake
                                and m_position and m_pot_type and m_result and m_all_in and m_anon), 0) as c_stack,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_stake
                                and m_position and m_pot_type and m_result and m_stack and m_anon), 0) as c_all_in,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_stake
                                and m_position and m_pot_type and m_result and m_stack and m_all_in), 0) as c_anonymization,
      coalesce(sum(w) filter (where m_site and m_format and m_variant and m_limit and m_size and m_stake
                                and m_position and m_pot_type and m_result and m_stack and m_all_in and m_anon), 0) as c_total,
      min(currency) as currency,
      min(currency_symbol) as currency_symbol,
      min(minor_units) as minor_units,
      min(small_blind) as small_blind,
      min(big_blind) as big_blind
    from r
    group by grouping sets ((site), (format), (variant), (limit_type), (size), (stake), ("position"), (pot_type), (result), (stack), (all_in), (anonymization), ())
  ),
  -- `grouping()` sets a bit per argument *not* in the row's set, the first
  -- argument highest: the set of argument i (0-based, of 12) is
  -- 4095 - 2^(11 - i).
  f as (
    select
      jsonb_agg(jsonb_build_object('value', site, 'count', c_site) order by c_site desc, site)
        filter (where gid = 4095 - 2048 and site <> '') as sites,
      jsonb_agg(jsonb_build_object('value', format, 'count', c_format) order by c_format desc, format)
        filter (where gid = 4095 - 1024 and format <> '') as formats,
      jsonb_agg(jsonb_build_object('value', variant, 'count', c_variant) order by c_variant desc, variant)
        filter (where gid = 4095 - 512 and variant <> '') as variants,
      jsonb_agg(jsonb_build_object('value', limit_type, 'count', c_limit_type) order by c_limit_type desc, limit_type)
        filter (where gid = 4095 - 256 and limit_type <> '') as limits,
      jsonb_agg(jsonb_build_object('value', size, 'count', c_size) order by c_size desc, size)
        filter (where gid = 4095 - 128 and size <> '') as sizes,
      jsonb_agg(jsonb_build_object('value', stake, 'count', c_stake,
                                   'currency', case when stake <> 'chips' then currency end,
                                   'currencySymbol', case when stake <> 'chips' then coalesce(currency_symbol, '') end,
                                   'minorUnits', case when stake <> 'chips' then minor_units end,
                                   'smallBlind', case when stake <> 'chips' then small_blind end,
                                   'bigBlind', case when stake <> 'chips' then big_blind end)
                order by stake = 'chips', currency, big_blind)
        filter (where gid = 4095 - 64 and stake <> '') as stakes,
      jsonb_agg(jsonb_build_object('value', "position", 'count', c_position) order by c_position desc, "position")
        filter (where gid = 4095 - 32 and "position" <> '') as positions,
      jsonb_agg(jsonb_build_object('value', pot_type, 'count', c_pot_type) order by c_pot_type desc, pot_type)
        filter (where gid = 4095 - 16 and pot_type <> '') as pot_types,
      jsonb_agg(jsonb_build_object('value', result, 'count', c_result) order by c_result desc, result)
        filter (where gid = 4095 - 8 and result <> '') as results,
      jsonb_agg(jsonb_build_object('value', stack, 'count', c_stack) order by c_stack desc, stack)
        filter (where gid = 4095 - 4 and stack <> '') as stacks,
      jsonb_agg(jsonb_build_object('value', case when all_in then '1' else '0' end, 'count', c_all_in)
                order by all_in desc)
        filter (where gid = 4095 - 2) as all_in,
      jsonb_agg(jsonb_build_object('value', anonymization, 'count', c_anonymization) order by c_anonymization desc, anonymization)
        filter (where gid = 4095 - 1 and anonymization <> '') as anonymizations,
      max(c_total) filter (where gid = 4095) as total
    from g
  )
  select jsonb_build_object(
    'total', coalesce(f.total, 0),
    'library', case when v_stale then (select count(*) from public.hands h where h.owner_id = v_owner)
                    else (select coalesce(sum(a.hands), 0) from public.library_hand_counts a where a.owner_id = v_owner) end,
    'sites', coalesce(f.sites, '[]'::jsonb),
    'formats', coalesce(f.formats, '[]'::jsonb),
    'variants', coalesce(f.variants, '[]'::jsonb),
    'limits', coalesce(f.limits, '[]'::jsonb),
    'sizes', coalesce(f.sizes, '[]'::jsonb),
    'stakes', coalesce(f.stakes, '[]'::jsonb),
    'positions', coalesce(f.positions, '[]'::jsonb),
    'potTypes', coalesce(f.pot_types, '[]'::jsonb),
    'results', coalesce(f.results, '[]'::jsonb),
    'stacks', coalesce(f.stacks, '[]'::jsonb),
    'allIn', coalesce(f.all_in, '[]'::jsonb),
    'anonymizations', coalesce(f.anonymizations, '[]'::jsonb),
    -- Every tag in use with its hands, by name, and the hands with a note:
    -- the whole account's, as the app counts them (`hand_list::hand_tags`,
    -- `noted_hands`), deleted hands' marks included.
    'tags', coalesce((select jsonb_agg(jsonb_build_object('value', c.tag, 'count', c.n) order by c.tag)
                        from (select t.tag, count(*) as n from public.hand_tags t
                               where t.owner_id = v_owner and not t.deleted group by t.tag) c), '[]'::jsonb),
    'noted', (select count(*) from public.hand_notes n where n.owner_id = v_owner and not n.deleted)
  ) into v_result
  from f;

  return v_result;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 6. The account's data (`20271006090000_account_export.sql`)
-- ---------------------------------------------------------------------------
--
-- Exported as their own files through `export_my_rows` (select-own RLS);
-- removed with the account by the foreign key. Deleting hands
-- (`20271119200000_hand_deletion.sql`) keeps them, as the app does.

insert into public.account_data_inventory
  (name, kind, owner_columns, export, export_file, export_reader, export_section, export_key, export_omit, on_delete, note)
values
  ('public.hand_tags', 'table', '{owner_id}', 'file', 'hand_tags.ndjson', 'rows', 'hand_tags', '{hand_key,tag}', '{seq}', 'cascade',
   'The tags the account put on its hands (by hand key), with when each was set or taken off (a taken-off tag '
   'is kept as a tombstone for the desktop sync). Kept when a hand is deleted, as in the app.'),
  ('public.hand_notes', 'table', '{owner_id}', 'file', 'hand_notes.ndjson', 'rows', 'hand_notes', '{hand_key}', '{seq}', 'cascade',
   'The notes the account wrote on its hands (by hand key); a removed note is kept as a tombstone without its '
   'text for the desktop sync. Kept when a hand is deleted, as in the app.')
on conflict (name) do nothing;

-- No gated function is replaced here; re-applied as every migration that
-- replaces functions does (idempotent).
select public.entitlement_gates_apply();

commit;
