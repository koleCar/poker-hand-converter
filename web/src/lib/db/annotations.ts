/**
 * The web's tags and notes (web parity W1): the shared `AnnotationsSource`
 * (`@rail/ui/hands/model`) over the account's `hand_tags` / `hand_notes`
 * (`20271130200000_hand_annotations.sql`), which sync both ways with the
 * desktop app. A row's key here is `hands.id`.
 *
 * - One hand (`HandNotes`, the open hand's header): `hand_annotation`,
 *   `set_hand_note`, and `mark_hands` with one id.
 * - Several (`MarkPanel`, the Tag menu and bar): their tags read under RLS
 *   (the hands' `hand_key`, then their tag rows), `mark_hands` in calls of
 *   at most 1,000. The tags in use are the Hands list's counts
 *   (`library_facets` `tags`, the whole account's whatever the filter),
 *   remembered from the screen's last count or read once.
 *
 * A mark tells this tab's listeners (`onAnnotated`): the list's rows and
 * the open hand's panel show it.
 */
import type { AnnotationsSource, FacetCount, HandAnnotated, HandAnnotations } from "@rail/ui/hands/model";
import { requireDb, rpc } from "./client";

/** At most this many hands per `mark_hands` call (the server's bound). */
const MARK_BATCH = 1000;
/** Hand ids per read of their keys and tags (an `in (...)` list in the address). */
const READ_BATCH = 150;

const listeners = new Set<(change: HandAnnotated) => void>();

function announce(change: HandAnnotated): void {
  for (const listener of listeners) listener(change);
}

/** The tags in use with their hands, from the screen's last count (null: none read yet). */
let knownTags: FacetCount[] | null = null;

/** The Hands list's counts came in: their `tags` are the account's, whatever the filter. */
export function rememberKnownTags(tags: FacetCount[]): void {
  knownTags = tags;
}

/** The tags in use, the most used first (as the app's `hands_marks`). */
async function known(): Promise<string[]> {
  if (knownTags === null) {
    const raw = await rpc<{ tags?: FacetCount[] }>("library_facets", { p_filter: {} });
    knownTags = Array.isArray(raw.tags) ? raw.tags : [];
  }
  return [...knownTags]
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
    .map((tag) => tag.value);
}

/** A hand's note and tags; nothing when it is not the reader's. */
async function annotationOf(handId: string): Promise<HandAnnotations> {
  const raw = await rpc<{ note?: string | null; tags?: string[] } | null>("hand_annotation", { p_hand_id: handId });
  return { note: raw?.note ?? null, tags: Array.isArray(raw?.tags) ? raw.tags : [] };
}

/** Several hands' notes and tags (in the order of `ids`), read under RLS. */
async function annotationsOf(ids: readonly string[]): Promise<HandAnnotated[]> {
  const client = requireDb();
  const out = new Map<string, HandAnnotations>();
  for (let start = 0; start < ids.length; start += READ_BATCH) {
    const batch = ids.slice(start, start + READ_BATCH);
    const hands = await client.from("hands").select("id, hand_key").in("id", batch);
    if (hands.error) throw new Error(hands.error.message);
    const keyOf = new Map<string, string>();
    for (const row of hands.data ?? []) {
      if (row.hand_key) keyOf.set(row.hand_key, row.id);
      out.set(row.id, { note: null, tags: [] });
    }
    const keys = [...keyOf.keys()];
    if (keys.length === 0) continue;
    const [tags, notes] = await Promise.all([
      client.from("hand_tags").select("hand_key, tag").in("hand_key", keys).eq("deleted", false).order("tag"),
      client.from("hand_notes").select("hand_key, note").in("hand_key", keys).eq("deleted", false),
    ]);
    if (tags.error) throw new Error(tags.error.message);
    if (notes.error) throw new Error(notes.error.message);
    for (const row of tags.data ?? []) {
      const id = keyOf.get(row.hand_key);
      if (id !== undefined) out.get(id)?.tags.push(row.tag);
    }
    for (const row of notes.data ?? []) {
      const id = keyOf.get(row.hand_key);
      const hand = id === undefined ? undefined : out.get(id);
      if (hand) hand.note = row.note;
    }
  }
  return ids.map((handKey) => ({ handKey, annotations: out.get(handKey) ?? { note: null, tags: [] } }));
}

async function markHands(ids: readonly string[], tag: string, on: boolean): Promise<void> {
  for (let start = 0; start < ids.length; start += MARK_BATCH) {
    await rpc<number>("mark_hands", { p_hand_ids: ids.slice(start, start + MARK_BATCH), p_tag: tag, p_on: on });
  }
  // A tag new to the account is among the tags in use from now on.
  if (on && knownTags !== null && !knownTags.some((known) => known.value === tag)) {
    knownTags = [...knownTags, { value: tag, count: ids.length }];
  }
}

export const webAnnotations: AnnotationsSource = {
  get: (handKey) => annotationOf(handKey),
  async setNote(handKey, note) {
    await rpc("set_hand_note", { p_hand_id: handKey, p_note: note });
    return annotationOf(handKey);
  },
  async addTag(handKey, tag) {
    await markHands([handKey], tag, true);
    return annotationOf(handKey);
  },
  async removeTag(handKey, tag) {
    await markHands([handKey], tag, false);
    return annotationOf(handKey);
  },
  async marks(handKeys) {
    const [tags, hands] = await Promise.all([known(), annotationsOf(handKeys)]);
    return { known: tags, hands: hands.map((hand) => ({ handKey: hand.handKey, tags: hand.annotations.tags })) };
  },
  async mark(handKeys, tag, on) {
    await markHands(handKeys, tag, on);
    const changed = await annotationsOf(handKeys);
    for (const hand of changed) announce(hand);
    return changed;
  },
  onAnnotated(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
