/**
 * The hand's tags and note, behind one button in the replayer's header (top
 * right) instead of a block under the table. The button shows how many tags
 * the hand has (a dot for a note alone); it opens a small panel where a tag
 * is picked - the hand lists' ready-made ones first (Review, Mistake, ...;
 * `markers.ts`, as their right-click "Tag" menu offers), then
 * the ones already in use - or typed as a new one, and the note is free
 * text, saved as it is typed.
 *
 * Both surfaces' (W1, 2026-11-30): the app's replayer window and the web's
 * open hand, each over its own `AnnotationsSource` (the app's store, the
 * web's account).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useUiStrings } from "../i18n";
import { Icon } from "../icon/Icon";
import { Dismissible } from "../notice/Dismissible";
import styles from "./HandNotes.module.css";
import { offeredMarkers, REVIEW, sameMarker, typedMarker } from "./markers";
import { errorText, type AnnotationsSource, type HandAnnotations } from "./model";
import { Popover } from "./Popover";

/** How long typing pauses before the note is saved. */
const NOTE_DEBOUNCE_MS = 700;

/** How many of the tags in use are offered at once (the input narrows them). */
const OFFERED = 24;

interface HandNotesProps {
  /** Where the hand's tags and note are kept. */
  source: AnnotationsSource;
  handKey: string;
  /** Every tag in use, offered to pick from. */
  knownTags: string[];
  /** The note or tags changed: the list row shows it. */
  onAnnotated: (handKey: string, annotations: HandAnnotations) => void;
  /** A line under the panel, in the surface's words (the app's "on this computer for now"). */
  footnote?: string;
}

export function HandNotes({ source, handKey, knownTags, onAnnotated, footnote }: HandNotesProps) {
  const dict = useUiStrings().hands;
  const t = dict.notes;
  const markers = dict.markers;
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState("");
  const [noteState, setNoteState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const savedNote = useRef("");
  const timer = useRef<number | undefined>(undefined);
  // The note as last typed, saved on the way out if it has not been yet.
  const pending = useRef<string | null>(null);

  useEffect(() => {
    let current = true;
    source
      .get(handKey)
      .then((value) => {
        if (!current) return;
        setTags(value.tags);
        setNote(value.note ?? "");
        savedNote.current = value.note ?? "";
      })
      .catch((reason: unknown) => {
        if (current) setError(errorText(reason));
      });
    return () => {
      current = false;
    };
  }, [source, handKey]);

  // Marked from a hand list's menu while open here: the tags follow.
  useEffect(
    () =>
      source.onAnnotated((change) => {
        if (change.handKey === handKey) setTags(change.annotations.tags);
      }),
    [source, handKey],
  );

  // A note being typed when the hand changes or the window closes is saved,
  // not lost.
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (pending.current !== null && pending.current !== savedNote.current) {
        source.setNote(handKey, pending.current).catch(() => undefined);
      }
    },
    [source, handKey],
  );

  const applied = (value: HandAnnotations) => {
    setTags(value.tags);
    setError(null);
    onAnnotated(handKey, value);
  };

  const saveNote = (text: string) => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (text === savedNote.current) return;
    setNoteState("saving");
    source
      .setNote(handKey, text)
      .then((value) => {
        savedNote.current = text;
        setNoteState("saved");
        applied(value);
      })
      .catch((reason: unknown) => {
        setNoteState("idle");
        setError(t.noteFailed(errorText(reason)));
      });
  };

  const addTag = (name: string) => {
    const value = typedMarker(name);
    if (!value || tags.some((tag) => sameMarker(tag, value))) {
      setDraft("");
      return;
    }
    source
      .addTag(handKey, value)
      .then((result) => {
        setDraft("");
        applied(result);
      })
      .catch((reason: unknown) => setError(t.tagFailed(errorText(reason))));
  };

  const removeTag = (name: string) => {
    source
      .removeTag(handKey, name)
      .then(applied)
      .catch((reason: unknown) => setError(t.tagFailed(errorText(reason))));
  };

  const typed = typedMarker(draft);
  const offered = offeredMarkers(knownTags, typed)
    .filter((offer) => !tags.some((tag) => sameMarker(tag, offer)))
    .slice(0, OFFERED);
  // Enter takes the tag offered that matches what was typed, ignoring case,
  // so "River" does not become a second "river".
  const exact = offeredMarkers(knownTags, "").find((offer) => sameMarker(offer, typed));
  const isNew = typed !== "" && exact === undefined;

  const onTagKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addTag(exact ?? typed);
    }
  };

  const hasNote = note.trim() !== "";
  const summary = t.notesSummary(tags.length, hasNote);

  return (
    <span ref={anchor} className={styles.anchor}>
      <button
        type="button"
        className={`btn btn--icon ${open ? "is-active" : ""}`.trim()}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${t.notes}: ${summary}`}
        title={`${t.notes} · ${summary}`}
      >
        <Icon name="tag" />
        {tags.length > 0 ? (
          <span className={styles.count} aria-hidden="true">
            {tags.length}
          </span>
        ) : hasNote ? (
          <span className={styles.dot} aria-hidden="true" />
        ) : null}
      </button>
      {open ? (
        <Popover anchor={anchor} label={t.notes} onClose={() => setOpen(false)}>
          {/* The replayer's keys (space, arrows, letters) are not for this
              panel; Escape is the panel's own and goes on to close it. */}
          <div
            className={styles.body}
            onKeyDown={(event) => {
              if (event.key !== "Escape") event.stopPropagation();
            }}
          >
            <div className={styles.section}>
              <span className={styles.label} id={`${handKey}-tags`}>
                {t.tags}
              </span>
              <input
                className={styles.input}
                value={draft}
                maxLength={40}
                placeholder={t.tagPlaceholder}
                aria-label={t.addTag}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onTagKey}
              />
              {tags.length > 0 ? (
                <ul className={styles.tags} aria-labelledby={`${handKey}-tags`}>
                  {tags.map((name) => (
                    <li key={name} className={styles.tag}>
                      {markers.presets[name] ?? name}
                      <button
                        type="button"
                        aria-label={t.removeTag(name)}
                        title={t.removeTag(name)}
                        onClick={() => removeTag(name)}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {offered.length > 0 || isNew ? (
                <div className={styles.offered} role="group" aria-label={t.knownTags}>
                  {isNew ? (
                    <button type="button" className={`${styles.pick} ${styles.pickNew}`} onClick={() => addTag(typed)}>
                      {t.newTag(typed)}
                    </button>
                  ) : null}
                  {offered.map((known) => (
                    <button
                      key={known}
                      type="button"
                      className={styles.pick}
                      title={known === REVIEW ? markers.reviewTitle : undefined}
                      onClick={() => addTag(known)}
                    >
                      {markers.presets[known] ?? known}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <label className={styles.section}>
              <span className={styles.label}>
                {t.note}
                <span className={styles.noteState} aria-live="polite">
                  {noteState === "saving" ? t.noteSaving : noteState === "saved" ? t.noteSaved : null}
                </span>
              </span>
              <textarea
                className={styles.note}
                value={note}
                rows={4}
                maxLength={10000}
                placeholder={t.notePlaceholder}
                onChange={(event) => {
                  const text = event.target.value;
                  setNote(text);
                  setNoteState("idle");
                  pending.current = text;
                  window.clearTimeout(timer.current);
                  timer.current = window.setTimeout(() => saveNote(text), NOTE_DEBOUNCE_MS);
                }}
                onBlur={() => saveNote(note)}
              />
            </label>
            {footnote ? <p className={styles.footnote}>{footnote}</p> : null}
            {error ? (
              <Dismissible className={styles.error} role="alert">
                {error}
              </Dismissible>
            ) : null}
          </div>
        </Popover>
      ) : null}
    </span>
  );
}
