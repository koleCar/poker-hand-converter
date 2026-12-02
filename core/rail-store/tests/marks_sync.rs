//! (Web parity S1) Tags, notes and saved filters synced with the account:
//! migration 33, the tombstones every reader leaves out, the dirty marks a
//! push clears, the parked rows, and the pull's merge (last writer wins by
//! `updated_at`, a tie keeps the local row).

mod common;

use rail_store::hand_list::{self, HandFilter};
use rail_store::{FilterRow, MarkKind, MarkRow, MarkSent, Store, migrate};
use rusqlite::Connection;

use common::scratch_dir;

/// A time the server takes (2026-11-30).
const T: i64 = 1_796_000_000_000;

fn fresh(name: &str) -> (Store, std::path::PathBuf) {
    let dir = scratch_dir(name);
    let path = dir.join("rail.db");
    (Store::open(&path).expect("open"), path)
}

fn raw(path: &std::path::Path, sql: &str) -> Vec<Vec<String>> {
    let conn = Connection::open(path).expect("open");
    let mut stmt = conn.prepare(sql).expect("prepare");
    let n = stmt.column_count();
    stmt.query_map([], |row| {
        (0..n)
            .map(|i| {
                Ok(match row.get_ref(i)? {
                    rusqlite::types::ValueRef::Null => "NULL".to_owned(),
                    rusqlite::types::ValueRef::Integer(v) => v.to_string(),
                    rusqlite::types::ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
                    _ => "?".to_owned(),
                })
            })
            .collect()
    })
    .expect("query")
    .collect::<Result<_, _>>()
    .expect("rows")
}

fn tag(key: &str, tag: &str, deleted: bool, at: i64) -> MarkRow {
    MarkRow {
        kind: MarkKind::Tag,
        hand_key: key.into(),
        tag: tag.into(),
        note: None,
        deleted,
        updated_at: at,
    }
}

fn note(key: &str, text: Option<&str>, at: i64) -> MarkRow {
    MarkRow {
        kind: MarkKind::Note,
        hand_key: key.into(),
        tag: String::new(),
        note: text.map(str::to_owned),
        deleted: text.is_none(),
        updated_at: at,
    }
}

fn filter(id: &str, name: &str, body: Option<&str>, at: i64) -> FilterRow {
    FilterRow {
        id: id.into(),
        screen: "hands".into(),
        name: name.into(),
        filter: body.map(str::to_owned),
        deleted: body.is_none(),
        updated_at: at,
    }
}

const U1: &str = "00000000-0000-4000-8000-000000000001";
const U2: &str = "00000000-0000-4000-8000-000000000002";

/// A version-32 store's tags, notes and filters: kept, every row dirty, a
/// time the server would refuse made now, each filter given a uuid.
#[test]
fn migration_33_keeps_every_mark_and_marks_it_dirty() {
    let dir = scratch_dir("marks-v32");
    let path = dir.join("rail.db");
    {
        let mut conn = Connection::open(&path).expect("open");
        migrate::migrate_to(&mut conn, 32).expect("to 32");
        conn.execute_batch(&format!(
            "INSERT INTO hand_notes (hand_key, note, updated_at) VALUES ('k1', 'river', {T}), ('k2', 'old', 5);
             INSERT INTO hand_tags (hand_key, tag, added_at) VALUES ('k1', 'Review', {T}), ('k2', 'bluff', 7);
             INSERT INTO saved_filters (screen, name, filter, created_at)
               VALUES ('hands', 'BTN', '{{}}', {T}), ('reports', 'All', '{{\"a\":1}}', 3);"
        ))
        .expect("old rows");
        assert_eq!(migrate::migrate_to(&mut conn, 33).expect("migrate"), [33]);
    }
    let notes = raw(
        &path,
        "SELECT hand_key, note, updated_at >= 1577836800000, dirty, deleted FROM hand_notes ORDER BY hand_key",
    );
    assert_eq!(
        notes,
        [["k1", "river", "1", "1", "0"], ["k2", "old", "1", "1", "0"]]
    );
    let tags = raw(
        &path,
        "SELECT hand_key, tag, added_at, updated_at >= 1577836800000, dirty FROM hand_tags ORDER BY hand_key",
    );
    assert_eq!(tags[0], ["k1", "Review", &T.to_string(), "1", "1"]);
    assert_eq!(tags[1], ["k2", "bluff", "7", "1", "1"], "added_at kept");
    assert_eq!(
        raw(
            &path,
            "SELECT updated_at FROM hand_tags WHERE hand_key = 'k1'"
        )[0][0],
        T.to_string()
    );
    let filters = raw(
        &path,
        "SELECT id, uuid, name, dirty, deleted FROM saved_filters ORDER BY id",
    );
    assert_eq!(filters.len(), 2);
    for row in &filters {
        let uuid = &row[1];
        assert_eq!(uuid.len(), 36);
        assert_eq!(&uuid[14..15], "4", "a v4 uuid: {uuid}");
        assert!("89ab".contains(&uuid[19..20]), "the variant: {uuid}");
        assert_eq!((row[3].as_str(), row[4].as_str()), ("1", "0"));
    }
    assert_ne!(filters[0][1], filters[1][1]);

    let store = Store::open(&path).expect("open");
    let reader = store.reader();
    assert_eq!(reader.marks_sync_dirty(10).expect("dirty").len(), 4);
    assert_eq!(reader.filters_sync_dirty(10).expect("dirty").len(), 2);
    assert_eq!(reader.hand_annotations("k1").expect("k1").tags, ["Review"]);
    store.close();
}

/// Removing writes a tombstone the readers leave out; the push clears what
/// did not change since it was read and drops the tombstones sent.
#[test]
fn tombstones_until_pushed_and_only_unchanged_rows_go_clean() {
    let (store, path) = fresh("marks-local");
    let writer = store.writer().expect("writer");
    let reader = store.reader();
    writer
        .write(|tx| {
            assert!(hand_list::add_tag(tx, "k1", "Review", T)?);
            assert!(hand_list::add_tag(tx, "k1", "bluff", T)?);
            hand_list::set_note(tx, "k1", "check the turn", T)?;
            hand_list::set_note(tx, "k2", "gone soon", T)?;
            Ok(())
        })
        .expect("write");
    writer
        .write(|tx| {
            assert!(hand_list::remove_tag(tx, "k1", "bluff")?);
            assert!(!hand_list::remove_tag(tx, "k1", "bluff")?, "already off");
            hand_list::set_note(tx, "k2", "  ", T)?;
            Ok(())
        })
        .expect("remove");
    // The readers see live rows only.
    let a = reader.hand_annotations("k1").expect("k1");
    assert_eq!(a.tags, ["Review"]);
    assert_eq!(reader.hand_annotations("k2").expect("k2").note, None);
    assert_eq!(
        reader
            .hand_tags()
            .expect("tags")
            .iter()
            .map(|t| t.value.as_str())
            .collect::<Vec<_>>(),
        ["Review"]
    );
    assert_eq!(reader.noted_hands().expect("noted"), 1);
    let only = |filter: HandFilter| {
        reader
            .hand_page(&filter, None, 10)
            .expect("page")
            .rows
            .len()
    };
    assert_eq!(
        only(HandFilter {
            tags: vec!["bluff".into()],
            ..HandFilter::default()
        }),
        0
    );

    let dirty = reader.marks_sync_dirty(100).expect("dirty");
    assert_eq!(dirty.len(), 4, "{dirty:?}");
    let bluff = dirty.iter().find(|r| r.tag == "bluff").expect("bluff");
    assert!(bluff.deleted);
    assert!(bluff.updated_at > T, "a removal is newer than the add");
    let gone = dirty.iter().find(|r| r.hand_key == "k2").expect("k2");
    assert!(gone.deleted && gone.note.is_none());

    // The note of k1 changes after the read: it stays dirty.
    writer
        .write(|tx| hand_list::set_note(tx, "k1", "check the river", T))
        .expect("edit");
    let sent: Vec<MarkSent> = dirty.iter().map(MarkRow::sent).collect();
    writer.marks_sync_pushed(sent).expect("pushed");
    let left = reader.marks_sync_dirty(100).expect("dirty");
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].note.as_deref(), Some("check the river"));
    assert_eq!(
        left[0].updated_at,
        T + 1,
        "stamped past the row it replaced"
    );
    assert_eq!(
        raw(&path, "SELECT count(*) FROM hand_tags WHERE deleted = 1")[0][0],
        "0",
        "the tombstone sent is gone"
    );
    assert_eq!(
        raw(&path, "SELECT count(*) FROM hand_notes WHERE deleted = 1")[0][0],
        "0"
    );

    // Tagged again after a tombstone: live, dirty, a new added_at.
    writer
        .write(|tx| {
            assert!(hand_list::remove_tag(tx, "k1", "Review")?);
            assert!(hand_list::add_tag(tx, "k1", "Review", T + 50)?);
            Ok(())
        })
        .expect("again");
    let rows = raw(
        &path,
        "SELECT deleted, dirty, added_at FROM hand_tags WHERE tag = 'Review'",
    );
    assert_eq!(rows[0][..2], ["0", "1"]);
    drop(writer);
    store.close();
}

/// The pull: the server's newer row wins (written clean), a newer or equal
/// local row is kept (dirty stays), tombstones remove both ways, rows out
/// of bounds are refused, and the cursor commits with the page.
#[test]
fn the_pull_merges_by_last_writer_wins() {
    let (store, path) = fresh("marks-pull");
    let writer = store.writer().expect("writer");
    let reader = store.reader();
    writer
        .write(|tx| {
            hand_list::add_tag(tx, "local-newer", "Review", T + 100)?;
            hand_list::add_tag(tx, "tie", "Review", T)?;
            hand_list::add_tag(tx, "remote-newer", "Review", T)?;
            hand_list::add_tag(tx, "removed-there", "Review", T)?;
            hand_list::set_note(tx, "n-local", "mine", T + 100)?;
            hand_list::set_note(tx, "n-remote", "mine", T)?;
            Ok(())
        })
        .expect("local");
    let merge = writer
        .marks_sync_apply(
            vec![
                tag("local-newer", "Review", true, T + 50),
                tag("tie", "Review", true, T),
                tag("remote-newer", "Review", false, T + 10),
                tag("removed-there", "Review", true, T + 10),
                tag("new-there", "Review", false, T + 20),
                tag("gone-nowhere", "x", true, T + 20),
                tag("bad", "  spaced  ", false, T),
                note("n-local", Some("theirs"), T + 50),
                note("n-remote", Some("theirs"), T + 50),
                note("n-new", None, T + 50),
                note("n-bad", Some(""), T),
            ],
            Some(("sync.marks.u1".into(), r#"{"syncedAt":"x","seq":9}"#.into())),
        )
        .expect("apply");
    assert_eq!((merge.applied, merge.kept, merge.refused), (4, 5, 2));
    assert_eq!(
        reader.kv("sync.marks.u1").expect("kv").as_deref(),
        Some(r#"{"syncedAt":"x","seq":9}"#)
    );
    let tags = raw(
        &path,
        "SELECT hand_key, deleted, dirty, updated_at FROM hand_tags ORDER BY hand_key",
    );
    let get = |key: &str| tags.iter().find(|r| r[0] == key).cloned();
    assert_eq!(
        get("local-newer").expect("kept")[1..3],
        ["0", "1"],
        "a newer local row stays, dirty"
    );
    assert_eq!(
        get("tie").expect("kept")[1..3],
        ["0", "1"],
        "a tie keeps the local row"
    );
    assert_eq!(
        get("remote-newer").expect("taken")[1..],
        ["0", "0", &(T + 10).to_string()],
        "the server's newer row, clean"
    );
    assert!(
        get("removed-there").is_none(),
        "a pulled tombstone removes the row"
    );
    assert_eq!(get("new-there").expect("new")[1..3], ["0", "0"]);
    assert!(
        get("gone-nowhere").is_none(),
        "a tombstone of nothing writes nothing"
    );
    assert_eq!(
        reader
            .hand_annotations("n-local")
            .expect("n")
            .note
            .as_deref(),
        Some("mine")
    );
    assert_eq!(
        reader
            .hand_annotations("n-remote")
            .expect("n")
            .note
            .as_deref(),
        Some("theirs")
    );
    assert_eq!(
        reader.marks_sync_dirty(100).expect("dirty").len(),
        3,
        "the local winners only"
    );

    // A pulled tombstone older than a local dirty tombstone: the local one
    // still goes up.
    writer
        .write(|tx| hand_list::remove_tag(tx, "new-there", "Review").map(|_| ()))
        .expect("remove");
    writer
        .marks_sync_apply(vec![tag("new-there", "Review", false, T + 21)], None)
        .expect("apply");
    assert!(
        reader
            .hand_annotations("new-there")
            .expect("n")
            .tags
            .is_empty(),
        "the newer local removal wins"
    );
    drop(writer);
    store.close();
}

/// A row the server refused is parked: not sent again until it is written
/// again or "Sync now" unparks it.
#[test]
fn refused_rows_park_until_written_or_sync_now() {
    let (store, _path) = fresh("marks-park");
    let writer = store.writer().expect("writer");
    let reader = store.reader();
    writer
        .write(|tx| {
            hand_list::add_tag(tx, "k1", "Review", T)?;
            hand_list::add_tag(tx, "k2", "Review", T)?;
            hand_list::save_filter(tx, "hands", "BTN", "{}", T)?;
            Ok(())
        })
        .expect("write");
    let dirty = reader.marks_sync_dirty(10).expect("dirty");
    writer
        .marks_sync_park(dirty.iter().map(MarkRow::sent).collect())
        .expect("park");
    let filters = reader.filters_sync_dirty(10).expect("filters");
    writer
        .filters_sync_park(
            filters
                .iter()
                .map(|f| (f.id.clone(), f.updated_at))
                .collect(),
        )
        .expect("park");
    assert!(reader.marks_sync_dirty(10).expect("dirty").is_empty());
    assert!(reader.filters_sync_dirty(10).expect("dirty").is_empty());
    assert_eq!(reader.sync_parked().expect("parked"), 3);
    assert_eq!(
        reader.hand_annotations("k1").expect("k1").tags,
        ["Review"],
        "still shown here"
    );
    // Written again: dirty again.
    writer
        .write(|tx| hand_list::remove_tag(tx, "k1", "Review").map(|_| ()))
        .expect("remove");
    assert_eq!(reader.marks_sync_dirty(10).expect("dirty").len(), 1);
    assert_eq!(writer.sync_unpark().expect("unpark"), 2);
    assert_eq!(reader.marks_sync_dirty(10).expect("dirty").len(), 2);
    assert_eq!(reader.filters_sync_dirty(10).expect("dirty").len(), 1);
    drop(writer);
    store.close();
}

/// Saved filters by the server's uuid: a save is dirty with a uuid, a
/// delete a tombstone the screen does not show (and that does not hold its
/// name), the server's answer and rows merge by last writer wins, and one
/// live filter per screen and name.
#[test]
fn saved_filters_round_trip_by_uuid() {
    let (store, path) = fresh("marks-filters");
    let writer = store.writer().expect("writer");
    let reader = store.reader();
    let id = writer
        .write(|tx| hand_list::save_filter(tx, "hands", "BTN", r#"{"a":1}"#, T))
        .expect("save");
    let mine = reader.filters_sync_dirty(10).expect("dirty");
    assert_eq!(mine.len(), 1);
    let uuid = mine[0].id.clone();
    assert_eq!(uuid.len(), 36);
    // The same name replaces: the same uuid, newer.
    let again = writer
        .write(|tx| hand_list::save_filter(tx, "hands", "BTN", r#"{"a":2}"#, T))
        .expect("save");
    assert_eq!(id, again);
    let mine = reader.filters_sync_dirty(10).expect("dirty");
    assert_eq!(
        (mine[0].id.as_str(), mine[0].updated_at),
        (uuid.as_str(), T + 1)
    );
    writer
        .filters_sync_pushed(vec![(uuid.clone(), T + 1, false)])
        .expect("pushed");
    assert!(reader.filters_sync_dirty(10).expect("dirty").is_empty());

    // Renamed on the web (same uuid, newer): renamed here, same local id.
    writer
        .filters_sync_apply(
            vec![filter(&uuid, "BTN open", Some(r#"{"a":3}"#), T + 5)],
            None,
        )
        .expect("apply");
    let saved = reader.saved_filters("hands").expect("saved");
    assert_eq!(
        (
            saved[0].id,
            saved[0].name.as_str(),
            saved[0].filter.as_str()
        ),
        (id, "BTN open", r#"{"a":3}"#)
    );

    // Another computer saved "SB" later than here: theirs stays, ours goes.
    writer
        .write(|tx| hand_list::save_filter(tx, "hands", "SB", "{}", T + 10))
        .expect("save");
    let merge = writer
        .filters_sync_apply(vec![filter(U1, "SB", r#"{"b":1}"#.into(), T + 20)], None)
        .expect("apply");
    assert_eq!(merge.applied, 1);
    let saved = reader.saved_filters("hands").expect("saved");
    let sb: Vec<_> = saved.iter().filter(|s| s.name == "SB").collect();
    assert_eq!(sb.len(), 1);
    assert_eq!(sb[0].filter, r#"{"b":1}"#);
    assert_eq!(
        raw(
            &path,
            "SELECT uuid, dirty FROM saved_filters WHERE name = 'SB'"
        ),
        [[U1, "0"]]
    );
    // And an older one of a name saved here: ours stays.
    writer
        .write(|tx| hand_list::save_filter(tx, "hands", "CO", "{}", T + 30))
        .expect("save");
    let merge = writer
        .filters_sync_apply(vec![filter(U2, "CO", r#"{"c":1}"#.into(), T + 25)], None)
        .expect("apply");
    assert_eq!(merge.kept, 1);

    // The server made ours a tombstone (another of its name was newer).
    let co = reader
        .filters_sync_dirty(10)
        .expect("dirty")
        .into_iter()
        .find(|f| f.name == "CO")
        .expect("CO");
    writer
        .filters_sync_pushed(vec![(co.id.clone(), co.updated_at, true)])
        .expect("pushed");
    assert!(
        reader
            .saved_filters("hands")
            .expect("saved")
            .iter()
            .all(|s| s.name != "CO")
    );

    // A delete is a tombstone until pushed, and frees its name at once.
    assert!(
        writer
            .write(move |tx| hand_list::delete_saved_filter(tx, id))
            .expect("delete")
    );
    assert!(
        reader
            .saved_filters("hands")
            .expect("saved")
            .iter()
            .all(|s| s.id != id)
    );
    writer
        .write(|tx| hand_list::save_filter(tx, "hands", "BTN open", "{}", T + 40))
        .expect("the name is free");
    let tomb = reader
        .filters_sync_dirty(10)
        .expect("dirty")
        .into_iter()
        .find(|f| f.id == uuid)
        .expect("tombstone");
    assert!(tomb.deleted && tomb.filter.is_none());
    writer
        .filters_sync_pushed(vec![(uuid.clone(), tomb.updated_at, true)])
        .expect("pushed");
    assert_eq!(
        raw(
            &path,
            &format!("SELECT count(*) FROM saved_filters WHERE uuid = '{uuid}'")
        )[0][0],
        "0"
    );
    // A pulled tombstone removes the filter; a bad row is refused.
    let merge = writer
        .filters_sync_apply(
            vec![
                filter(U1, "SB", None, T + 50),
                filter(U2, "", Some("{}"), T + 50),
            ],
            None,
        )
        .expect("apply");
    assert_eq!((merge.applied, merge.refused), (1, 1));
    assert!(
        reader
            .saved_filters("hands")
            .expect("saved")
            .iter()
            .all(|s| s.name != "SB")
    );
    drop(writer);
    store.close();
}

/// Uploading this computer's hands to another account sends the marks
/// again too.
#[test]
fn an_account_change_with_upload_sends_the_marks_again() {
    let (store, _path) = fresh("marks-owner");
    let writer = store.writer().expect("writer");
    writer
        .write(|tx| {
            hand_list::add_tag(tx, "k1", "Review", T)?;
            hand_list::save_filter(tx, "reports", "All", "{}", T)?;
            Ok(())
        })
        .expect("write");
    let reader = store.reader();
    let marks = reader.marks_sync_dirty(10).expect("dirty");
    writer
        .marks_sync_pushed(marks.iter().map(MarkRow::sent).collect())
        .expect("pushed");
    let filters = reader.filters_sync_dirty(10).expect("dirty");
    writer
        .filters_sync_pushed(
            filters
                .iter()
                .map(|f| (f.id.clone(), f.updated_at, false))
                .collect(),
        )
        .expect("pushed");
    assert!(reader.marks_sync_dirty(10).expect("dirty").is_empty());
    writer
        .sync_set_owner(r#"{"userId":"b","email":"b@x"}"#.into(), true, T)
        .expect("owner");
    assert_eq!(reader.marks_sync_dirty(10).expect("dirty").len(), 1);
    assert_eq!(reader.filters_sync_dirty(10).expect("dirty").len(), 1);
    drop(writer);
    store.close();
}
