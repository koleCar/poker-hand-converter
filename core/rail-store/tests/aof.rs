//! GG All-in or Fold hands (store version 35, docs/AOF-TRACKER.md §2-§3):
//! the import keeps them in the `aof_*` tables, out of `hands`, the outbox
//! and every statistic; a mixed file splits; a second read is a no-op; the
//! AF hands an older build left in `hands` move out once, through the delete
//! path and locally only (no server tombstone, no upload left), and the
//! statistics are then what a store without them holds; an unreadable one
//! stays in `hands` and the move still ends; an AF file still imports after
//! that move; an AF hand the normal pull meets goes to the AoF tables;
//! "delete all hands" here empties the AoF hands, the server's "every
//! hand" takes the synced ones; (store version 36) the AoF outbox: queued
//! on import and once on the upgrade, sent, refused and queued again,
//! deleted by a server tombstone.

mod common;

use std::path::{Path, PathBuf};

use rail_core::phf::PhfHand;
use rail_store::aof::{KV_MOVE_AFTER, KV_MOVED_AT, Moved, is_aof_key};
use rail_store::batch::decompress_phf;
use rail_store::import::{ImportOptions, path_key, whole_file_batch};
use rail_store::{
    FileImport, ImportBatch, ImportOutcome, PreparedHand, Store, background, import_file,
};
use rusqlite::Connection;

use common::{
    PARSED_AT, StatsSnapshot, assert_integrity, corpus_file, scratch_dir, stats_snapshot,
};

/// The repo's AoF fixtures and their hands (36-38).
const AOF_FILES: [(&str, u32); 3] = [
    (
        "fixtures/samples/ggpoker/36-pokercraft-cash-aof-GG20261205-1533 - AFHPurple10 - 0.25 - 0.5 - 4max.txt",
        3,
    ),
    (
        "fixtures/samples/ggpoker/37-pokercraft-cash-aof-GG20261205-1533 - AFHPurple37 - 0.25 - 0.5 - 4max.txt",
        5,
    ),
    (
        "fixtures/samples/ggpoker/38-pokercraft-cash-aof-GG20261205-1334 - AFHSilver5 - 1 - 2 - 4max.txt",
        4,
    ),
];

/// Normal hands beside them: two GG Rush & Cash files and a generic one.
const OTHER_FILES: [&str; 3] = [
    "fixtures/samples/ggpoker/01-repo-cash-rushcash-GG20260217-0405 - NLHPurple70 - 0.25 - 0.5 - 6max.txt",
    "fixtures/samples/ggpoker/02-repo-cash-rushcash-GG20260217-0406 - NLHPurple6 - 0.25 - 0.5 - 6max.txt",
    "fixtures/samples/ggpoker/34-fpdb3-cash-nlh-cash-6max.txt",
];

/// The tables that hold the normal tracking's rows of a hand.
const TRACKING_TABLES: [&str; 8] = [
    "hands",
    "outbox",
    "hand_stats",
    "seat_stats",
    "hand_list",
    "player_hands",
    "ev_rows",
    "ev_pending",
];

fn options(source_id: Option<i64>) -> ImportOptions {
    ImportOptions {
        parsed_at: Some(PARSED_AT.to_owned()),
        source_id,
    }
}

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |row| row.get(0)).expect(sql)
}

fn drain(store: &Store) -> background::Drained {
    background::drain(store.reader(), &store.writer().expect("writer")).expect("drain")
}

fn imported(result: FileImport) -> ImportOutcome {
    match result {
        FileImport::Imported(outcome) => outcome,
        other => panic!("expected an import, got {other:?}"),
    }
}

/// The hands and decisions of the committed golden (`rail_aof::hh`'s parity).
fn golden_counts() -> (i64, i64) {
    let path = common::repo_root().join("core/rail-aof/tests/hh/fixtures.json");
    let json: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("golden")).expect("JSON");
    let hands = json["hands"].as_array().expect("hands");
    let decisions: usize = hands
        .iter()
        .map(|hand| hand["decisions"].as_array().expect("decisions").len())
        .sum();
    (
        i64::try_from(hands.len()).expect("n"),
        i64::try_from(decisions).expect("n"),
    )
}

/// Every row of a table with a `hand_key` column, but the AoF tables and
/// the tombstones, whose key is an AF hand's.
fn af_keys_outside_aof(conn: &Connection) -> Vec<String> {
    let tables: Vec<String> = conn
        .prepare(
            "SELECT m.name FROM sqlite_schema m
             WHERE m.type = 'table'
               AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'hand_key')
               AND m.name NOT LIKE 'aof\\_%' ESCAPE '\\' AND m.name <> 'deleted_hands'",
        )
        .expect("prepare")
        .query_map([], |row| row.get(0))
        .expect("tables")
        .collect::<Result<_, _>>()
        .expect("names");
    assert!(tables.len() > 10, "{tables:?}");
    let mut found = Vec::new();
    for table in tables {
        let keys: Vec<String> = conn
            .prepare(&format!("SELECT hand_key FROM {table}"))
            .expect("prepare")
            .query_map([], |row| row.get(0))
            .expect("keys")
            .collect::<Result<_, _>>()
            .expect("rows");
        found.extend(
            keys.into_iter()
                .filter(|key| is_aof_key(key))
                .map(|key| format!("{table}: {key}")),
        );
    }
    found
}

/// `aof_decisions` as text (`table_rows` reads no REAL column).
fn decision_rows(conn: &Connection) -> Vec<String> {
    conn.prepare(
        "SELECT hand_key || '|' || ord || '|' || node || '|' || coalesce(position, '-') || '|' ||
                player || '|' || coalesce(class, '-') || '|' || act || '|' ||
                printf('%.6f', eff_bb) || '|' || on_tree
         FROM aof_decisions ORDER BY hand_key, ord",
    )
    .expect("prepare")
    .query_map([], |row| row.get(0))
    .expect("rows")
    .collect::<Result<_, _>>()
    .expect("text")
}

fn assert_tracking_empty(conn: &Connection) {
    for table in TRACKING_TABLES {
        assert_eq!(
            count(conn, &format!("SELECT count(*) FROM {table}")),
            0,
            "{table}"
        );
    }
    assert_eq!(stats_snapshot(conn), StatsSnapshot::default());
}

/// `path` read as a build before version 35 read it: its AF hands go to
/// `hands`. With `relabel`, the first of them as the generic reader names
/// it (`standard:AF...`).
fn old_build_batch(path: &Path, source_id: Option<i64>, relabel: bool) -> ImportBatch {
    let mut batch = whole_file_batch(path, &options(source_id)).expect("read");
    for (i, aof) in std::mem::take(&mut batch.aof).into_iter().enumerate() {
        let json = decompress_phf(&aof.phf_zstd, aof.phf_size).expect("PHF");
        let mut hand: PhfHand = serde_json::from_str(&json).expect("parse");
        if relabel && i == 0 {
            "standard".clone_into(&mut hand.meta.site_id);
        }
        batch
            .hands
            .push(PreparedHand::from_phf(&hand).expect("prepare"));
    }
    batch
}

/// A store with the normal files only, drained: what a store without AF
/// hands holds.
fn clean_store(name: &str) -> (Store, PathBuf) {
    let path = scratch_dir(name).join("rail.db");
    let store = Store::open(&path).expect("open");
    let source = store
        .add_source(&path_key(&common::repo_root()), true, None)
        .expect("folder");
    for file in OTHER_FILES {
        import_file(&store, &corpus_file(file), &options(Some(source))).expect("import");
    }
    drain(&store);
    (store, path)
}

#[test]
fn an_aof_file_goes_to_the_aof_tables_only() {
    let path = scratch_dir("aof-only").join("rail.db");
    let store = Store::open(&path).expect("open");
    let conn = Connection::open(&path).expect("open");
    for (file, hands) in AOF_FILES {
        let outcome =
            imported(import_file(&store, &corpus_file(file), &options(None)).expect("import"));
        assert_eq!(
            (outcome.inserted, outcome.duplicates, outcome.aof_inserted),
            (0, 0, hands),
            "{file}"
        );
        assert_eq!(outcome.aof_duplicates, 0);
        assert_eq!(outcome.quarantined, 0, "{file}");
    }
    drain(&store);
    assert_tracking_empty(&conn);
    assert_eq!(af_keys_outside_aof(&conn), Vec::<String>::new());
    assert_integrity(&conn);
    // The files are read to their end, with no hand counted for the folder.
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM files WHERE read_offset = size AND hands = 0"
        ),
        3
    );

    let (hands, decisions) = golden_counts();
    let status = store.reader().aof_status().expect("status");
    assert_eq!(
        (status.hands, status.decisions),
        (
            u64::try_from(hands).expect("n"),
            u64::try_from(decisions).expect("n")
        )
    );
    assert!(status.on_tree > 0 && status.on_tree <= status.decisions);
    assert!(status.moved_at.is_some(), "nothing to move: marked done");
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_hands WHERE hand_key NOT GLOB 'ggpoker:AF[0-9]*'"
        ),
        0
    );
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_hands WHERE file_id IS NULL"
        ),
        0
    );

    // One hand's facts, as `rail_aof::hh` derives them (hh_parity.rs).
    let key = "ggpoker:AF1398802403";
    let row = store
        .reader()
        .aof_hands(100)
        .expect("hands")
        .into_iter()
        .find(|row| row.hand_key == key)
        .expect("the hand");
    assert_eq!(row.hero_position.as_deref(), Some("BTN"));
    assert_eq!((row.hero_net, row.hero_contributed), (Some(800), Some(400)));
    assert_eq!((row.players, row.currency.as_str()), (4, "USD"));
    let nodes: Vec<String> = store
        .reader()
        .aof_decisions(key)
        .expect("decisions")
        .into_iter()
        .map(|d| d.node)
        .collect();
    assert_eq!(nodes, ["", "F", "FJ", "FJJ"]);
    let phf = store.reader().aof_phf(key).expect("phf").expect("stored");
    let hand: PhfHand = serde_json::from_str(&phf).expect("PHF");
    assert_eq!(hand.meta.hand_id, "AF1398802403");
    store.close();
}

#[test]
fn a_mixed_file_splits() {
    let dir = scratch_dir("aof-mixed");
    let mixed = dir.join("mixed.txt");
    let aof = std::fs::read_to_string(corpus_file(AOF_FILES[0].0)).expect("read");
    let cash = std::fs::read_to_string(corpus_file(OTHER_FILES[0])).expect("read");
    std::fs::write(&mixed, format!("{aof}\n\n\n{cash}")).expect("write");

    let alone = Store::open(dir.join("alone.db")).expect("open");
    let cash_only = imported(
        import_file(&alone, &corpus_file(OTHER_FILES[0]), &options(None)).expect("import"),
    );
    assert!(cash_only.inserted > 50);

    let path = dir.join("rail.db");
    let store = Store::open(&path).expect("open");
    let conn = Connection::open(&path).expect("open");
    let outcome = imported(import_file(&store, &mixed, &options(None)).expect("import"));
    assert_eq!(
        (outcome.inserted, outcome.aof_inserted, outcome.quarantined),
        (cash_only.inserted, AOF_FILES[0].1, 0)
    );
    drain(&store);
    drain(&alone);
    assert_eq!(af_keys_outside_aof(&conn), Vec::<String>::new());
    assert_eq!(
        count(&conn, "SELECT count(*) FROM outbox"),
        i64::from(cash_only.inserted)
    );
    assert_eq!(
        count(&conn, "SELECT hands FROM files"),
        i64::from(cash_only.inserted)
    );
    assert_integrity(&conn);
    let alone_conn = Connection::open(dir.join("alone.db")).expect("open");
    assert_eq!(stats_snapshot(&conn), stats_snapshot(&alone_conn));
    store.close();
    alone.close();
}

#[test]
fn reading_aof_hands_again_changes_nothing() {
    let dir = scratch_dir("aof-again");
    let path = dir.join("rail.db");
    let store = Store::open(&path).expect("open");
    let conn = Connection::open(&path).expect("open");
    let (file, hands) = AOF_FILES[1];
    imported(import_file(&store, &corpus_file(file), &options(None)).expect("import"));
    let before = common::table_rows(&conn, "aof_hands");
    let decisions = decision_rows(&conn);

    // The same file read again from the start, and a copy under another name.
    let again = store
        .import(whole_file_batch(&corpus_file(file), &options(None)).expect("read"))
        .expect("import");
    let copy = dir.join("copy.txt");
    std::fs::copy(corpus_file(file), &copy).expect("copy");
    let copied = imported(import_file(&store, &copy, &options(None)).expect("import"));
    for outcome in [again, copied] {
        assert_eq!(
            (
                outcome.inserted,
                outcome.aof_inserted,
                outcome.aof_duplicates
            ),
            (0, 0, hands)
        );
    }
    assert_eq!(common::table_rows(&conn, "aof_hands"), before);
    assert_eq!(decision_rows(&conn), decisions);
    drain(&store);
    assert_tracking_empty(&conn);
    store.close();
}

#[test]
fn the_af_hands_of_an_older_build_move_out_once() {
    let (clean, clean_path) = clean_store("aof-move-clean");
    let path = scratch_dir("aof-move").join("rail.db");
    let store = Store::open(&path).expect("open");
    let conn = Connection::open(&path).expect("open");
    let writer = store.writer().expect("writer");
    // An older build: no move, and the AF hands imported, counted, indexed
    // and evaluated like any other.
    writer.set_kv(KV_MOVED_AT, "1").expect("kv");
    let source = store
        .add_source(&path_key(&common::repo_root()), true, None)
        .expect("folder");
    for (i, (file, hands)) in AOF_FILES.iter().enumerate() {
        let outcome = store
            .import(old_build_batch(&corpus_file(file), Some(source), i == 0))
            .expect("import");
        assert_eq!((outcome.inserted, outcome.aof_inserted), (*hands, 0));
    }
    for file in OTHER_FILES {
        import_file(&store, &corpus_file(file), &options(Some(source))).expect("import");
    }
    let note_key = "ggpoker:AF1398802403".to_owned();
    writer
        .write(move |tx| rail_store::hand_list::set_note(tx, &note_key, "a note", 5))
        .expect("note");
    drain(&store);
    let (hands, decisions) = golden_counts();
    assert!(af_keys_outside_aof(&conn).len() > 12);
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM hands WHERE hand_key GLOB '*:AF[0-9]*'"
        ),
        hands
    );
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM hands WHERE hand_key GLOB 'standard:AF[0-9]*'"
        ),
        1
    );
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_hands"), 0);
    assert_ne!(
        stats_snapshot(&conn),
        stats_snapshot(&Connection::open(&clean_path).expect("open"))
    );

    // This build: the background pass moves them first.
    writer.delete_kv(KV_MOVED_AT).expect("kv");
    let drained = drain(&store);
    assert_eq!(drained.moved, usize::try_from(hands).expect("n"));
    assert_eq!(af_keys_outside_aof(&conn), Vec::<String>::new());
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_hands"), hands);
    assert_eq!(
        count(&conn, "SELECT count(*) FROM aof_decisions"),
        decisions
    );
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_hands WHERE hand_key NOT GLOB 'ggpoker:AF[0-9]*'"
        ),
        0
    );
    // The delivering file and the import time stay with each hand.
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_hands WHERE file_id IS NULL"
        ),
        0
    );
    // Deleted through the delete path, locally only: tombstoned, the
    // account's copy owed nothing, no upload left waiting.
    assert_eq!(
        count(&conn, "SELECT count(*) FROM deleted_hands WHERE server = 1"),
        0
    );
    assert_eq!(
        store.reader().deletions_owed(100).expect("owed"),
        Vec::<String>::new()
    );
    assert_eq!(count(&conn, "SELECT count(*) FROM deleted_hands"), hands);
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM deleted_hands WHERE hand_key GLOB 'standard:AF[0-9]*'"
        ),
        1
    );
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM outbox WHERE hand_key GLOB '*:AF[0-9]*'"
        ),
        0
    );
    assert_eq!(store.reader().kv(KV_MOVE_AFTER).expect("kv"), None);
    assert_eq!(count(&conn, "SELECT count(*) FROM hand_notes"), 0);
    assert_integrity(&conn);
    let clean_conn = Connection::open(&clean_path).expect("open");
    assert_eq!(stats_snapshot(&conn), stats_snapshot(&clean_conn));
    assert_eq!(
        count(&conn, "SELECT count(*) FROM hands"),
        count(&clean_conn, "SELECT count(*) FROM hands")
    );
    assert!(
        store
            .reader()
            .aof_status()
            .expect("status")
            .moved_at
            .is_some()
    );

    // Once: nothing moves again.
    assert_eq!(writer.move_aof_hands().expect("move"), Moved::default());
    assert_eq!(drain(&store).moved, 0);

    // An AF file still imports into the AoF tables after the move: the
    // tombstones are the normal tracking's, not consulted here.
    writer
        .write(|tx| {
            tx.execute("DELETE FROM aof_hands", [])?;
            Ok(())
        })
        .expect("empty the AoF tables");
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_decisions"), 0);
    let kept = count(&conn, "SELECT count(*) FROM hands");
    for (file, hands) in AOF_FILES {
        let outcome = store
            .import(whole_file_batch(&corpus_file(file), &options(Some(source))).expect("read"))
            .expect("import");
        assert_eq!(
            (outcome.inserted, outcome.duplicates, outcome.aof_inserted),
            (0, 0, hands),
            "{file}"
        );
    }
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_hands"), hands);
    assert_eq!(
        count(&conn, "SELECT count(*) FROM aof_decisions"),
        decisions
    );
    assert_eq!(count(&conn, "SELECT count(*) FROM hands"), kept);
    drain(&store);
    assert_eq!(af_keys_outside_aof(&conn), Vec::<String>::new());
    assert_integrity(&conn);
    assert_eq!(stats_snapshot(&conn), stats_snapshot(&clean_conn));
    drop(writer);
    store.close();
    clean.close();
}

/// A store an older build filled: the AoF fixtures' hands in `hands` (the
/// first as the generic reader keys it), the normal files beside them,
/// drained; the move not started.
fn older_build_store(name: &str) -> (Store, PathBuf) {
    let path = scratch_dir(name).join("rail.db");
    let store = Store::open(&path).expect("open");
    let writer = store.writer().expect("writer");
    writer.set_kv(KV_MOVED_AT, "1").expect("kv");
    let source = store
        .add_source(&path_key(&common::repo_root()), true, None)
        .expect("folder");
    for (i, (file, _)) in AOF_FILES.iter().enumerate() {
        store
            .import(old_build_batch(&corpus_file(file), Some(source), i == 0))
            .expect("import");
    }
    for file in OTHER_FILES {
        import_file(&store, &corpus_file(file), &options(Some(source))).expect("import");
    }
    drain(&store);
    writer.delete_kv(KV_MOVED_AT).expect("kv");
    drop(writer);
    (store, path)
}

/// The AF keys in `hands`, in key order.
fn af_keys_in_hands(conn: &Connection) -> Vec<String> {
    conn.prepare("SELECT hand_key FROM hands WHERE hand_key GLOB '*:AF[0-9]*' ORDER BY 1")
        .expect("prepare")
        .query_map([], |row| row.get(0))
        .expect("keys")
        .collect::<Result<_, _>>()
        .expect("rows")
}

/// The move never deletes a hand it did not store: a stored PHF that does
/// not decompress, or decompresses to something that is no PHF, stays in
/// `hands` untouched (its statistics, its tombstone-free key), the good
/// ones move, and the move still ends, past pages of nothing but
/// unreadable hands.
#[test]
fn unreadable_af_hands_stay_in_hands_and_the_move_ends() {
    let (store, path) = older_build_store("aof-move-unreadable");
    let conn = Connection::open(&path).expect("open");
    let (hands, _) = golden_counts();
    let keys = af_keys_in_hands(&conn);
    assert_eq!(i64::try_from(keys.len()).expect("n"), hands);
    // The first three in key order: with pages of two, the first page holds
    // nothing movable.
    let broken = keys[..3].to_vec();
    let not_json = zstd::bulk::compress(b"not a hand", 3).expect("zstd");
    conn.execute(
        "UPDATE hands SET phf = x'00ff00ff', phf_size = 4 WHERE hand_key IN (?1, ?2)",
        [&broken[0], &broken[1]],
    )
    .expect("corrupt");
    conn.execute(
        "UPDATE hands SET phf = ?1, phf_size = 10 WHERE hand_key = ?2",
        rusqlite::params![not_json, broken[2]],
    )
    .expect("corrupt");
    let stats_of = |key: &str| {
        count(
            &conn,
            &format!("SELECT count(*) FROM hand_stats WHERE hand_key = '{key}'"),
        )
    };
    let stored = |key: &str| -> (Vec<u8>, i64, i64, Option<i64>) {
        conn.query_row(
            "SELECT phf, phf_size, imported_at, file_id FROM hands WHERE hand_key = ?1",
            [key],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .expect("stored")
    };
    let blobs_before: Vec<_> = broken.iter().map(|key| stored(key)).collect();
    assert!(broken.iter().all(|key| stats_of(key) == 1));

    let writer = store.writer().expect("writer");
    let moved = writer.move_aof_hands_by(2).expect("move");
    let good = u64::try_from(hands).expect("n") - 3;
    assert_eq!(
        moved,
        Moved {
            moved: good,
            stored: good,
            unreadable: 3,
            done: true,
            left: 3,
        }
    );
    // The broken ones are where they were, as they were.
    assert_eq!(af_keys_in_hands(&conn), broken);
    let blobs_after: Vec<_> = broken.iter().map(|key| stored(key)).collect();
    assert_eq!(blobs_after, blobs_before);
    assert!(broken.iter().all(|key| stats_of(key) == 1));
    assert!(
        broken
            .iter()
            .all(|key| !store.reader().is_deleted(key).expect("tombstone"))
    );
    // The good ones moved, locally only.
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_hands"), hands - 3);
    assert_eq!(
        count(&conn, "SELECT count(*) FROM deleted_hands"),
        hands - 3
    );
    assert_eq!(
        count(&conn, "SELECT count(*) FROM deleted_hands WHERE server = 1"),
        0
    );
    assert_integrity(&conn);
    let status = store.reader().aof_status().expect("status");
    assert!(status.moved_at.is_some());
    assert_eq!(store.reader().kv(KV_MOVE_AFTER).expect("kv"), None);
    // Done: nothing moves again, and the pass does not try.
    assert_eq!(writer.move_aof_hands_by(2).expect("move"), Moved::default());
    assert_eq!(drain(&store).moved, 0);
    assert_eq!(af_keys_in_hands(&conn), broken);

    // The background pass ends the same way, a page at a time.
    let (other, other_path) = older_build_store("aof-move-unreadable-pass");
    let other_conn = Connection::open(&other_path).expect("open");
    let first = af_keys_in_hands(&other_conn).remove(0);
    other_conn
        .execute(
            "UPDATE hands SET phf = x'00', phf_size = 1 WHERE hand_key = ?1",
            [&first],
        )
        .expect("corrupt");
    let drained = drain(&other);
    assert_eq!(drained.moved, usize::try_from(hands - 1).expect("n"));
    assert_eq!(af_keys_in_hands(&other_conn), [first]);
    assert!(
        other
            .reader()
            .aof_status()
            .expect("status")
            .moved_at
            .is_some()
    );
    drop(writer);
    store.close();
    other.close();
}

/// The move sends nothing: an AF hand still waiting to be uploaded leaves
/// the outbox with it, and no deletion is owed to the account.
#[test]
fn the_move_owes_the_server_nothing() {
    let (store, path) = older_build_store("aof-move-local");
    let conn = Connection::open(&path).expect("open");
    let (hands, _) = golden_counts();
    // The older build queued every hand for upload.
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM outbox WHERE hand_key GLOB '*:AF[0-9]*'"
        ),
        hands
    );
    let normal_queued = count(
        &conn,
        "SELECT count(*) FROM outbox WHERE hand_key NOT GLOB '*:AF[0-9]*'",
    );
    let writer = store.writer().expect("writer");
    let moved = writer.move_aof_hands().expect("move");
    assert_eq!(moved.moved, u64::try_from(hands).expect("n"));
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM outbox WHERE hand_key GLOB '*:AF[0-9]*'"
        ),
        0
    );
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM outbox WHERE hand_key NOT GLOB '*:AF[0-9]*'"
        ),
        normal_queued
    );
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM deleted_hands WHERE server <> 0"
        ),
        0
    );
    assert!(
        store
            .reader()
            .deletions_owed(1_000)
            .expect("owed")
            .is_empty()
    );
    assert_eq!(store.reader().server_wipe_owed().expect("wipe"), None);
    // The pull still never brings an AF key back into `hands`.
    let keys = keys_of(AOF_FILES[2].0);
    assert_eq!(
        store.reader().hands_present(&keys).expect("present").len(),
        keys.len()
    );
    let batch = old_build_batch(&corpus_file(AOF_FILES[2].0), None, false);
    let outcome = writer
        .import_pulled(batch.hands, None, rail_store::time::now_ms())
        .expect("pull");
    assert_eq!((outcome.inserted, outcome.present), (0, 4));
    assert_eq!(af_keys_in_hands(&conn), Vec::<String>::new());
    drop(writer);
    store.close();
}

/// The `hands` keys of a file's AF hands, as an older build kept them.
fn keys_of(file: &str) -> Vec<String> {
    old_build_batch(&corpus_file(file), None, false)
        .hands
        .iter()
        .map(|h| h.hand_key.clone())
        .collect()
}

/// "Delete all hands" here empties the AoF hands, their decisions and the
/// cached answers, and keeps the downloaded tables and the Fortune wins
/// entered; the server's "every hand" (another computer's delete-all, or
/// the web's) keeps the AoF hands still waiting to be sent even when it
/// takes every hand of `hands`, and (store version 36) takes those the
/// account confirmed by then.
#[test]
fn delete_all_here_clears_the_aof_hands_and_a_server_wipe_the_synced_ones() {
    let (store, path) = clean_store("aof-delete-all");
    let conn = Connection::open(&path).expect("open");
    for (file, _) in AOF_FILES {
        import_file(&store, &corpus_file(file), &options(None)).expect("import");
    }
    let (hands, decisions) = golden_counts();
    let writer = store.writer().expect("writer");
    writer
        .aof_store_downloaded(
            vec![doc(
                "four",
                "table",
                solver_table("aof-4max-8bb-gg-high.json"),
                1,
            )],
            Vec::new(),
            2,
        )
        .expect("tables");
    writer
        .aof_fortune_add(3, 250, "0.25/0.5 USD", None)
        .expect("fortune");
    writer
        .aof_store_result(
            "adjust",
            "0.25/0.5 USD",
            4,
            rail_store::AofResultRow {
                data_mark: "m".to_owned(),
                table_version: "t".to_owned(),
                result: "{}".to_owned(),
                computed_at: 4,
            },
        )
        .expect("result");

    // Every hand of `hands` synced: the wipe takes them all (the bulk
    // branch), and the AoF tables stay as they were.
    let keys: Vec<String> = conn
        .prepare("SELECT hand_key FROM hands")
        .expect("prepare")
        .query_map([], |row| row.get(0))
        .expect("keys")
        .collect::<Result<_, _>>()
        .expect("rows");
    store.outbox_mark_sent(keys.clone(), 100).expect("sent");
    let applied = writer.apply_server_wipe(200, None, 5).expect("wipe");
    assert_eq!(applied.deleted, u64::try_from(keys.len()).expect("n"));
    assert_eq!(count(&conn, "SELECT count(*) FROM hands"), 0);
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_hands"), hands);
    assert_eq!(
        count(&conn, "SELECT count(*) FROM aof_decisions"),
        decisions
    );
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_results"), 1);

    // (Store version 36) The AoF hands the account confirmed go with the
    // next wipe; one still waiting to be sent stays.
    let aof_keys: Vec<String> = conn
        .prepare("SELECT hand_key FROM aof_hands ORDER BY hand_key")
        .expect("prepare")
        .query_map([], |row| row.get(0))
        .expect("keys")
        .collect::<Result<_, _>>()
        .expect("rows");
    let (sent, waiting) = aof_keys.split_at(aof_keys.len() - 1);
    assert_eq!(
        writer
            .aof_outbox_mark_sent(sent.to_vec(), 300)
            .expect("sent"),
        u64::try_from(sent.len()).expect("n")
    );
    let applied = writer.apply_server_wipe(250, None, 7).expect("wipe");
    assert_eq!((applied.deleted, applied.aof_deleted), (0, 0), "after it");
    let applied = writer.apply_server_wipe(400, None, 8).expect("wipe");
    assert_eq!(
        (applied.deleted, applied.aof_deleted),
        (0, u64::try_from(sent.len()).expect("n"))
    );
    let left: Vec<String> = conn
        .prepare("SELECT hand_key FROM aof_hands")
        .expect("prepare")
        .query_map([], |row| row.get(0))
        .expect("keys")
        .collect::<Result<_, _>>()
        .expect("rows");
    assert_eq!(left, waiting);
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_outbox"), 1);
    assert_integrity(&conn);

    // "Delete all hands" here.
    writer.delete_all_hands(6, false).expect("delete all");
    for (table, left) in [
        ("aof_hands", 0),
        ("aof_decisions", 0),
        ("aof_results", 0),
        ("aof_table_sets", 1),
        ("aof_fortune", 1),
    ] {
        assert_eq!(
            count(&conn, &format!("SELECT count(*) FROM {table}")),
            left,
            "{table}"
        );
    }
    assert_eq!(store.reader().aof_status().expect("status").hands, 0);
    assert_integrity(&conn);
    drop(writer);
    store.close();
}

/// (Store version 36) An AF hand the normal pull still meets (an older
/// server, or one not moved yet) is fetched and stored in the AoF tables,
/// as the account's (never queued), with the decisions a file gives; never
/// in `hands`. A second pull finds it held.
#[test]
fn the_pull_stores_af_hands_in_the_aof_tables() {
    let dir = scratch_dir("aof-pull");
    let batch = old_build_batch(&corpus_file(AOF_FILES[2].0), None, true);
    let keys: Vec<String> = batch.hands.iter().map(|h| h.hand_key.clone()).collect();
    assert_eq!(keys.len(), 4);
    assert!(keys[0].starts_with("standard:AF"), "{keys:?}");
    let path = dir.join("rail.db");
    let store = Store::open(&path).expect("open");
    let conn = Connection::open(&path).expect("open");
    assert!(
        store
            .reader()
            .hands_present(&keys)
            .expect("present")
            .is_empty(),
        "fetched"
    );
    let writer = store.writer().expect("writer");
    let outcome = writer
        .import_pulled(
            batch.hands.clone(),
            Some(("sync.pull.u".into(), "c1".into())),
            rail_store::time::now_ms(),
        )
        .expect("pull");
    assert_eq!(
        (outcome.inserted, outcome.present, outcome.aof_inserted),
        (0, 0, 4)
    );
    assert_eq!(
        store.reader().hands_present(&keys).expect("present").len(),
        4
    );
    let again = writer
        .import_pulled(batch.hands, None, rail_store::time::now_ms())
        .expect("pull");
    assert_eq!(
        (again.inserted, again.present, again.aof_inserted),
        (0, 4, 0)
    );
    drain(&store);
    assert_tracking_empty(&conn);
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_hands"), 4);
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_hands WHERE pulled_at IS NOT NULL AND synced_at IS NOT NULL"
        ),
        4
    );
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_outbox"), 0);
    // The decisions a file read here gives.
    let file_dir = scratch_dir("aof-pull-file");
    let file_store = Store::open(file_dir.join("rail.db")).expect("open");
    import_file(&file_store, &corpus_file(AOF_FILES[2].0), &options(None)).expect("import");
    let file_conn = Connection::open(file_dir.join("rail.db")).expect("open");
    assert_eq!(decision_rows(&conn), decision_rows(&file_conn));
    drop(writer);
    file_store.close();
    store.close();
}

fn aof_store(name: &str) -> (Store, PathBuf) {
    let path = scratch_dir(name).join("rail.db");
    let store = Store::open(&path).expect("open");
    for (file, _) in AOF_FILES {
        import_file(&store, &corpus_file(file), &options(None)).expect("import");
    }
    (store, path)
}

/// (Store version 36) Every imported AoF hand waits in `aof_outbox` (not in
/// `outbox`), oldest first; a sent one leaves it marked synced, a refused
/// one stays out of the send order with its reason (counted and listed with
/// the normal refusals) until the user sends the refused hands again;
/// "Sync now" makes a failed one due; another account gets them all again.
#[test]
fn aof_hands_wait_in_their_own_outbox() {
    let (store, path) = aof_store("aof-outbox");
    let conn = Connection::open(&path).expect("open");
    let (hands, _) = golden_counts();
    let n = u64::try_from(hands).expect("n");
    let reader = store.reader();
    let writer = store.writer().expect("writer");
    let far = i64::MAX / 2;
    let counts = reader.sync_counts(far, far).expect("counts");
    assert_eq!((counts.outbox, counts.aof_outbox), (0, n));
    assert_eq!(reader.local_hands().expect("local"), n);
    let next = reader.aof_outbox_next(far, 1_000).expect("next");
    assert_eq!(next.len(), usize::try_from(hands).expect("n"));
    for entry in &next {
        assert!(entry.hand_key.starts_with("ggpoker:AF"));
        assert_eq!(entry.attempts, 0);
        let phf: PhfHand = serde_json::from_str(&entry.phf).expect("PHF");
        assert_eq!(format!("ggpoker:{}", phf.meta.hand_id), entry.hand_key);
    }
    let keys: Vec<String> = next.iter().map(|e| e.hand_key.clone()).collect();

    // Sent: out, synced (any key form).
    let relabelled = keys[0].replacen("ggpoker:", "standard:", 1);
    assert_eq!(
        writer
            .aof_outbox_mark_sent(vec![relabelled, keys[1].clone()], 50)
            .expect("sent"),
        2
    );
    assert_eq!(
        count(&conn, "SELECT count(*) FROM aof_hands WHERE synced_at = 50"),
        2
    );
    // Failed: due again later, or at once on "Sync now".
    writer
        .aof_outbox_mark_failed(vec![keys[2].clone()], "offline: x", far + 1)
        .expect("failed");
    assert_eq!(
        reader.aof_outbox_next(far, 1_000).expect("next").len(),
        keys.len() - 3
    );
    writer.outbox_retry_now(far).expect("now");
    let due = reader.aof_outbox_next(far, 1_000).expect("next");
    assert_eq!(due.len(), keys.len() - 2);
    assert_eq!(
        due.iter()
            .find(|e| e.hand_key == keys[2])
            .expect("due")
            .attempts,
        1
    );
    // Refused: kept with its reason, counted and listed.
    assert_eq!(
        writer
            .aof_outbox_reject(
                vec![rail_store::AofRejection {
                    hand_key: keys[3].clone(),
                    reason: "not-aof".into(),
                    field: None,
                }],
                60,
            )
            .expect("reject"),
        1
    );
    let counts = reader.sync_counts(far, far).expect("counts");
    assert_eq!(counts.aof_outbox, n - 3);
    assert_eq!(counts.rejected, vec![("not-aof".to_owned(), 1)]);
    let listed = reader.sync_rejected(10).expect("list");
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].hand_key, keys[3]);
    assert_eq!(writer.rejected_requeue(70).expect("requeue"), 1);
    let counts = reader.sync_counts(far, far).expect("counts");
    assert_eq!((counts.aof_outbox, counts.rejected.len()), (n - 2, 0));

    // Another account: every AoF hand from the files goes again.
    let queued = writer
        .sync_set_owner(r#"{"userId":"b","email":"b@x"}"#.into(), true, 80)
        .expect("owner");
    assert_eq!(queued, 2, "the two sent ones; the rest were queued");
    assert_eq!(reader.sync_counts(far, far).expect("counts").aof_outbox, n);
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_hands WHERE synced_at IS NOT NULL"
        ),
        0
    );
    assert_tracking_empty(&conn);
    assert_integrity(&conn);
    drop(writer);
    store.close();
}

/// (Store version 36) A store from version 35 queues the AoF hands it
/// kept, once: the upgrade queues each (in import order), opening the
/// store again queues nothing more, and a hand sent then stays sent.
#[test]
fn the_aof_hands_kept_before_version_36_are_queued_once() {
    let (store, path) = aof_store("aof-upgrade");
    let (hands, _) = golden_counts();
    store.close();
    {
        // Back to version 35: no outbox, no sync columns.
        let conn = Connection::open(&path).expect("open");
        conn.execute_batch(
            "DROP TABLE aof_outbox;
             ALTER TABLE aof_hands DROP COLUMN synced_at;
             ALTER TABLE aof_hands DROP COLUMN pulled_at;
             PRAGMA user_version = 35;",
        )
        .expect("step back");
    }
    let store = Store::open(&path).expect("upgrade");
    let conn = Connection::open(&path).expect("open");
    assert_eq!(
        conn.query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .expect("version"),
        rail_store::migrate::LATEST
    );
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_outbox"), hands);
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_outbox o JOIN aof_hands h USING (hand_key)
             WHERE o.enqueued_at = h.imported_at AND o.attempts = 0"
        ),
        hands
    );
    let keys: Vec<String> = store
        .reader()
        .aof_outbox_next(i64::MAX / 2, 1_000)
        .expect("next")
        .into_iter()
        .map(|e| e.hand_key)
        .collect();
    store
        .writer()
        .expect("writer")
        .aof_outbox_mark_sent(keys, 5)
        .expect("sent");
    store.close();
    let store = Store::open(&path).expect("again");
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_outbox"), 0);
    assert_eq!(
        count(
            &conn,
            "SELECT count(*) FROM aof_hands WHERE synced_at = 5 AND pulled_at IS NULL"
        ),
        hands
    );
    assert_integrity(&conn);
    store.close();
}

/// (Store version 36) A server tombstone of an AF key (either key form)
/// deletes the AoF hand here, its decisions and its place in the outbox.
#[test]
fn a_server_tombstone_deletes_an_aof_hand() {
    let (store, path) = aof_store("aof-tombstone");
    let conn = Connection::open(&path).expect("open");
    let (hands, _) = golden_counts();
    let key = "ggpoker:AF1398802403";
    let decisions = count(
        &conn,
        &format!("SELECT count(*) FROM aof_decisions WHERE hand_key = '{key}'"),
    );
    assert!(decisions > 0);
    let applied = store
        .writer()
        .expect("writer")
        .apply_server_deletions(
            vec!["standard:AF1398802403".into(), "ggpoker:AF1".into()],
            Some(("sync.tombstones.u".into(), "c".into())),
            9,
        )
        .expect("apply");
    assert_eq!((applied.deleted, applied.aof_deleted), (0, 1));
    assert_eq!(count(&conn, "SELECT count(*) FROM aof_hands"), hands - 1);
    for table in ["aof_hands", "aof_decisions", "aof_outbox"] {
        assert_eq!(
            count(
                &conn,
                &format!("SELECT count(*) FROM {table} WHERE hand_key = '{key}'")
            ),
            0,
            "{table}"
        );
    }
    assert_integrity(&conn);
    store.close();
}

/// A committed solver table (`core/rail-aof/out`, chip EV: no owner data).
fn solver_table(name: &str) -> String {
    std::fs::read_to_string(common::repo_root().join("core/rail-aof/out").join(name))
        .expect("solver table")
}

fn doc(id: &str, kind: &str, data: String, updated_at: i64) -> rail_store::DownloadedDoc {
    rail_store::DownloadedDoc {
        id: id.to_owned(),
        kind: kind.to_owned(),
        label: format!("{id} label"),
        data,
        updated_at,
    }
}

/// (AT3) A download of `public.aof_tables` is kept checked: good documents
/// stored with their stake key and table size, a broken one dropped (the
/// copy kept from before stays), an id no longer served removed, and the
/// fetch time kept. An empty download removes nothing.
#[test]
fn downloaded_tables_are_checked_and_mirrored() {
    let path = scratch_dir("aof-tables").join("rail.db");
    let store = Store::open(&path).expect("open");
    let writer = store.writer().expect("writer");
    assert_eq!(store.reader().aof_tables_fetched_at().expect("kv"), None);

    let four = solver_table("aof-4max-8bb-gg-high.json");
    let three = solver_table("aof-3max-8bb-plain.json");
    let rewards = serde_json::json!({
        "format": "rail-aof-rewards/1",
        "id": "rewards-nl100",
        "table": "rail-4max-8bb-gg-high",
        "stake": { "sb": 0.5, "bb": 1, "currency": "USD" },
        "perHand": { "items": [], "totalBb": -0.1 },
        "horizons": []
    })
    .to_string();
    let first = writer
        .aof_store_downloaded(
            vec![
                doc("four", "table", four.clone(), 1_000),
                doc("three", "table", three.clone(), 2_000),
                doc("rewards", "rewards", rewards.clone(), 3_000),
                doc("old", "table", three.clone(), 500),
            ],
            Vec::new(),
            10_000,
        )
        .expect("store");
    assert_eq!(first.stored, ["four", "three", "rewards", "old"]);
    assert!(first.dropped.is_empty() && first.removed.is_empty());
    assert_eq!(
        store.reader().aof_tables_fetched_at().expect("kv"),
        Some(10_000)
    );
    let rows = store.reader().aof_table_sets().expect("rows");
    let summary: Vec<(&str, &str, Option<&str>, Option<u32>)> = rows
        .iter()
        .map(|r| {
            (
                r.id.as_str(),
                r.kind.as_str(),
                r.stake.as_deref(),
                r.players,
            )
        })
        .collect();
    // Table sets first; a set without a stake (chip EV) sorts first.
    assert_eq!(
        summary,
        [
            ("old", "table", None, Some(3)),
            ("three", "table", None, Some(3)),
            ("four", "table", Some("0.5/1 USD"), Some(4)),
            ("rewards", "rewards", Some("0.5/1 USD"), None),
        ]
    );
    let four_row = rows.iter().find(|r| r.id == "four").expect("four");
    assert_eq!(
        (
            four_row.updated_at,
            four_row.fetched_at,
            four_row.label.as_str()
        ),
        (1_000, 10_000, "four label")
    );
    assert_eq!(four_row.bytes, u64::try_from(four.len()).expect("bytes"));
    assert_eq!(
        store
            .reader()
            .aof_table_set("four")
            .expect("data")
            .as_deref(),
        Some(four.as_str())
    );

    // The next download: `three` is broken now, `old` is gone from the
    // server, a document of another kind is refused.
    let mut broken: serde_json::Value = serde_json::from_str(&three).expect("JSON");
    broken["nodes"][0]["hands"]["AA"]["ev"] = serde_json::Value::Null;
    let second = writer
        .aof_store_downloaded(
            vec![
                doc("four", "table", four.clone(), 4_000),
                doc("three", "table", broken.to_string(), 4_000),
                doc("rewards", "rewards", rewards, 3_000),
                doc("odd", "notes", "{}".to_owned(), 4_000),
            ],
            Vec::new(),
            20_000,
        )
        .expect("store");
    assert_eq!(second.stored, ["four", "rewards"]);
    assert_eq!(
        second
            .dropped
            .iter()
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>(),
        ["three", "odd"]
    );
    assert_eq!(second.removed, ["old"]);
    let ids: Vec<String> = store
        .reader()
        .aof_table_sets()
        .expect("rows")
        .into_iter()
        .map(|r| r.id)
        .collect();
    assert_eq!(ids, ["three", "four", "rewards"]);
    // The broken one's earlier copy stays as it was.
    assert_eq!(
        store
            .reader()
            .aof_table_set("three")
            .expect("data")
            .as_deref(),
        Some(three.as_str())
    );
    let four_row = store
        .reader()
        .aof_table_sets()
        .expect("rows")
        .into_iter()
        .find(|r| r.id == "four")
        .expect("four");
    assert_eq!((four_row.updated_at, four_row.fetched_at), (4_000, 20_000));

    // An empty answer keeps everything, and still counts as a download.
    let empty = writer
        .aof_store_downloaded(Vec::new(), Vec::new(), 30_000)
        .expect("store");
    assert_eq!(empty, rail_store::TablesStored::default());
    assert_eq!(store.reader().aof_table_sets().expect("rows").len(), 3);
    assert_eq!(
        store.reader().aof_tables_fetched_at().expect("kv"),
        Some(30_000)
    );
    // The writer stops once every handle on it is gone.
    drop(writer);
    store.close();
}

/// A jackpot grid point as the server lists it: re-solves `base` at `pool`.
fn grid_point(id: &str, base: &str, pool: f64, updated_at: i64) -> rail_store::AofListedRow {
    rail_store::AofListedRow {
        id: id.to_owned(),
        kind: "table".to_owned(),
        label: format!("{id} label"),
        updated_at,
        players: Some(4),
        source: Some("solve".to_owned()),
        stake: Some(serde_json::json!({ "sb": 0.5, "bb": 1, "currency": "USD" })),
        grid: Some(serde_json::json!({ "base": base, "poolUsd": pool })),
    }
}

/// The table set `data` as one point of `base`'s jackpot grid.
fn as_grid_point(data: &str, base: &str, pool: f64) -> String {
    let mut doc: serde_json::Value = serde_json::from_str(data).expect("JSON");
    doc["jackpotGrid"] = serde_json::json!({ "base": base, "poolUsd": pool });
    doc.to_string()
}

/// (All-in or Fold section, Tables tab) The download lists the jackpot
/// grid's points without their documents; a point's document is kept when
/// fetched on its own and stays while the server lists it. The view lists
/// the kept non-grid documents and every listed point, newest first; the
/// tracker never takes a grid point for its stake's table.
#[test]
fn the_jackpot_grid_is_listed_and_its_documents_kept_on_demand() {
    let path = scratch_dir("aof-grid").join("rail.db");
    let store = Store::open(&path).expect("open");
    let writer = store.writer().expect("writer");
    let reader = store.reader();
    let four = solver_table("aof-4max-8bb-gg-high-lb.json");
    let rewards = serde_json::json!({
        "format": "rail-aof-rewards/1",
        "id": "rewards-nl100",
        "table": "four",
        "stake": { "sb": 0.5, "bb": 1, "currency": "USD" },
        "perHand": { "items": [], "totalBb": -0.1 },
        "horizons": []
    })
    .to_string();
    assert!(reader.aof_grid_index().expect("grid").is_empty());

    writer
        .aof_store_downloaded(
            vec![
                doc("four", "table", four.clone(), 1_000),
                doc("rewards", "rewards", rewards.clone(), 2_000),
            ],
            vec![
                grid_point("four-jp700k", "four", 700_000.0, 3_000),
                grid_point("four-jp600k", "four", 600_000.0, 3_000),
            ],
            10_000,
        )
        .expect("store");
    assert_eq!(
        reader
            .aof_grid_index()
            .expect("grid")
            .iter()
            .map(|p| p.id.as_str())
            .collect::<Vec<_>>(),
        ["four-jp700k", "four-jp600k"]
    );
    let rows = reader.aof_view_rows().expect("rows");
    let ids: Vec<&str> = rows.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["four-jp600k", "four-jp700k", "rewards", "four"]);
    let base = rows.iter().find(|r| r.id == "four").expect("four");
    assert_eq!(
        (
            base.kind.as_str(),
            base.players,
            base.source.as_deref(),
            base.grid.is_none()
        ),
        ("table", Some(4), Some("solve"), true)
    );
    let stake = base.stake.as_ref().expect("stake");
    assert_eq!(
        (stake["sb"].as_f64(), stake["bb"].as_f64()),
        (Some(0.5), Some(1.0))
    );
    let reward_row = rows.iter().find(|r| r.id == "rewards").expect("rewards");
    assert_eq!(
        (reward_row.players, reward_row.source.as_deref()),
        (None, None)
    );
    assert_eq!(
        reader.aof_rewards_docs().expect("rewards"),
        std::slice::from_ref(&rewards)
    );
    assert_eq!(reader.aof_table_kept("four-jp600k").expect("kept"), None);

    // The tab asks for one point: fetched and kept, still listed once.
    let point = as_grid_point(&four, "four", 600_000.0);
    assert!(
        writer
            .aof_store_document(doc("four-jp600k", "table", point.clone(), 3_000), 11_000)
            .expect("store")
    );
    assert_eq!(
        reader.aof_table_kept("four-jp600k").expect("kept"),
        Some((point.clone(), 3_000))
    );
    assert_eq!(reader.aof_tables_fetched_at().expect("kv"), Some(10_000));
    let rows = reader.aof_view_rows().expect("rows");
    assert_eq!(rows.iter().filter(|r| r.id == "four-jp600k").count(), 1);
    assert!(
        rows.iter()
            .find(|r| r.id == "four-jp600k")
            .expect("point")
            .grid
            .is_some()
    );
    // The tracker's table for the stake stays the base set.
    let docs = reader.aof_table_docs("0.5/1 USD", 4).expect("docs");
    assert_eq!(
        docs.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(),
        ["four"]
    );
    // A document that does not read is not kept.
    assert!(
        !writer
            .aof_store_document(doc("four-jp700k", "table", "{}".to_owned(), 3_000), 11_000)
            .expect("store")
    );
    assert_eq!(reader.aof_table_kept("four-jp700k").expect("kept"), None);

    // The next download still lists the point: its document stays. Then
    // one that no longer lists it removes it; an empty one keeps the list.
    let again = writer
        .aof_store_downloaded(
            vec![doc("four", "table", four.clone(), 1_000)],
            vec![grid_point("four-jp600k", "four", 600_000.0, 3_000)],
            20_000,
        )
        .expect("store");
    assert_eq!(again.removed, ["rewards"]);
    assert!(
        reader
            .aof_table_kept("four-jp600k")
            .expect("kept")
            .is_some()
    );
    let gone = writer
        .aof_store_downloaded(vec![doc("four", "table", four, 1_000)], Vec::new(), 30_000)
        .expect("store");
    assert_eq!(gone.removed, ["four-jp600k"]);
    assert!(reader.aof_grid_index().expect("grid").is_empty());
    // A grid without a single document: an odd answer, nothing changes.
    let odd = writer
        .aof_store_downloaded(Vec::new(), vec![grid_point("x", "four", 1.0, 1)], 40_000)
        .expect("store");
    assert!(odd.removed.is_empty());
    assert!(reader.aof_grid_index().expect("grid").is_empty());
    assert!(reader.aof_table_kept("four").expect("kept").is_some());
    drop(writer);
    store.close();
}

/// (AT3) The shell's hands per stake and table size, by stake key.
#[test]
fn aof_hands_count_per_stake_and_table_size() {
    let path = scratch_dir("aof-stakes").join("rail.db");
    let store = Store::open(&path).expect("open");
    for (file, _) in AOF_FILES {
        import_file(&store, &corpus_file(file), &options(None)).expect("import");
    }
    let counts = store.reader().aof_stake_counts().expect("counts");
    let total: u64 = counts.iter().map(|c| c.hands).sum();
    assert_eq!(total, store.reader().aof_status().expect("status").hands);
    // $1/$2 first, then $0.25/$0.50; each size once per stake.
    let stakes: Vec<&str> = counts.iter().map(|c| c.stake.as_str()).collect();
    assert_eq!(stakes.first().copied(), Some("1/2 USD"));
    assert_eq!(stakes.last().copied(), Some("0.25/0.5 USD"));
    for c in &counts {
        assert!((2..=4).contains(&c.players), "{c:?}");
        assert_eq!(
            c.stake,
            rail_aof::stakes::stake_key(c.small_blind, c.big_blind, &c.currency)
        );
    }
    store.close();
}

/// (AT4-AT5) The pool's decisions per stake and table size, the hands'
/// mark, the stake's table sets and the cached answers.
#[test]
fn the_pool_reads_its_decisions_and_keeps_its_answers() {
    let path = scratch_dir("aof-pool").join("rail.db");
    let store = Store::open(&path).expect("open");
    let reader = store.reader();
    let key = "0.25/0.5 USD";
    let empty = reader.aof_data_mark(key, 4).expect("mark");
    assert_eq!(empty, "0:0:0");
    for (file, _) in &AOF_FILES[..2] {
        import_file(&store, &corpus_file(file), &options(None)).expect("import");
    }
    let mark = reader.aof_data_mark(key, 4).expect("mark");
    assert_ne!(mark, empty);
    let decisions = reader.aof_pool_decisions(key, 4).expect("decisions");
    let conn = Connection::open(&path).expect("conn");
    let stored = count(
        &conn,
        "SELECT count(*) FROM aof_decisions d JOIN aof_hands h USING (hand_key)
         WHERE h.small_blind = 25 AND h.big_blind = 50 AND h.players = 4",
    );
    assert_eq!(i64::try_from(decisions.len()).expect("count"), stored);
    // The hero's decisions are flagged, one a hand at most; the others
    // are the opponents'.
    let hero: Vec<_> = decisions.iter().filter(|d| d.hero).collect();
    assert!(!hero.is_empty());
    assert!(hero.iter().all(|d| d.player == "Hero"));
    assert!(
        decisions
            .iter()
            .filter(|d| !d.hero)
            .all(|d| d.player != "Hero")
    );
    let pool = rail_aof::pool::analyse(4, &decisions, None).expect("analyse");
    assert_eq!(
        pool.decisions + pool.off_tree,
        (decisions.len() - hero.len()) as u64
    );
    assert!(reader.aof_pool_decisions("not a key", 4).is_err());
    // A third file at another stake leaves this mark alone.
    import_file(&store, &corpus_file(AOF_FILES[2].0), &options(None)).expect("import");
    assert_eq!(reader.aof_data_mark(key, 4).expect("mark"), mark);

    // The stake's table sets, with their documents.
    let writer = store.writer().expect("writer");
    let four = solver_table("aof-4max-8bb-gg-high-lb.json");
    let three = solver_table("aof-3max-8bb-gg-high-lb.json");
    writer
        .aof_store_downloaded(
            vec![
                doc("four", "table", four.clone(), 5),
                doc("three", "table", three, 6),
            ],
            Vec::new(),
            9,
        )
        .expect("store");
    let docs = reader.aof_table_docs("0.5/1 USD", 4).expect("docs");
    assert_eq!(docs.len(), 1);
    assert_eq!((docs[0].id.as_str(), docs[0].updated_at), ("four", 5));
    assert!(rail_aof::pool::EqTable::from_json(&docs[0].data).is_ok());
    assert!(
        reader
            .aof_table_docs("0.5/1 USD", 2)
            .expect("docs")
            .is_empty()
    );

    // Answers: none, kept, replaced.
    assert_eq!(reader.aof_result("adjust", key, 4).expect("read"), None);
    let row = |mark: &str, result: &str| rail_store::AofResultRow {
        data_mark: mark.to_owned(),
        table_version: "four@5".to_owned(),
        result: result.to_owned(),
        computed_at: 7,
    };
    writer
        .aof_store_result("adjust", key, 4, row(&mark, "{\"a\":1}"))
        .expect("keep");
    writer
        .aof_store_result("adjust", key, 4, row("x", "{\"a\":2}"))
        .expect("replace");
    assert_eq!(
        reader.aof_result("adjust", key, 4).expect("read"),
        Some(row("x", "{\"a\":2}"))
    );
    assert_eq!(reader.aof_result("adjust", key, 3).expect("read"), None);
    drop(writer);
    store.close();
}
