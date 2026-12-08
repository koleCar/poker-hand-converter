//! The Fortune wins entered by hand sync with the account (store version
//! 37, docs/AOF-SYNC.md S4): a win entered or removed here is dirty until
//! the push has sent it (a removal is a tombstone until then), and a page
//! pulled from the account is applied last writer wins by `updated_at`.

mod common;

use rail_store::{FortuneSyncRow, Store};

use common::scratch_dir;

fn store() -> Store {
    Store::open(scratch_dir("aof-fortune-sync").join("rail.db")).expect("open")
}

fn remote(id: &str, amount: i64, updated_at: i64, deleted: bool) -> FortuneSyncRow {
    FortuneSyncRow {
        id: id.to_owned(),
        won_at: 1_796_486_400_000,
        amount,
        currency: "USD".to_owned(),
        stake: "0.5/1 USD".to_owned(),
        note: None,
        created_at: 1_796_486_400_000,
        deleted,
        updated_at,
    }
}

#[test]
fn a_win_entered_here_is_sent_and_a_removal_is_a_tombstone_until_then() {
    let store = store();
    let writer = store.writer().expect("writer");
    let reader = store.reader();

    let win = writer
        .aof_fortune_add(1_796_486_400_000, 1250, "0.5/1 USD", Some(" Mega ".into()))
        .expect("add");
    assert_eq!(win.uuid.len(), 36, "a uuid for the account");
    assert_eq!(win.note.as_deref(), Some("Mega"));
    let dirty = reader.aof_fortune_sync_dirty(100).expect("dirty");
    assert_eq!(dirty.len(), 1);
    assert_eq!(
        (dirty[0].id.as_str(), dirty[0].amount, dirty[0].deleted),
        (win.uuid.as_str(), 1250, false)
    );

    writer
        .aof_fortune_sync_pushed(vec![(win.uuid.clone(), dirty[0].updated_at)])
        .expect("pushed");
    assert!(
        reader
            .aof_fortune_sync_dirty(100)
            .expect("dirty")
            .is_empty()
    );

    assert!(writer.aof_fortune_delete(win.id).expect("delete"));
    assert!(
        reader.aof_fortune(None).expect("list").is_empty(),
        "gone from the list"
    );
    let tomb = reader.aof_fortune_sync_dirty(100).expect("dirty");
    assert_eq!(tomb.len(), 1);
    assert!(tomb[0].deleted && tomb[0].updated_at > dirty[0].updated_at);
    writer
        .aof_fortune_sync_pushed(vec![(win.uuid.clone(), tomb[0].updated_at)])
        .expect("pushed");
    assert!(
        reader
            .aof_fortune_sync_dirty(100)
            .expect("dirty")
            .is_empty()
    );
    assert!(
        !writer.aof_fortune_delete(win.id).expect("delete"),
        "the tombstone is gone"
    );

    // Parked: kept here, not sent again until "Sync now".
    let other = writer
        .aof_fortune_add(1_796_486_400_000, 300, "0.5/1 USD", None)
        .expect("add");
    let sent = reader.aof_fortune_sync_dirty(100).expect("dirty");
    writer
        .aof_fortune_sync_park(vec![(other.uuid.clone(), sent[0].updated_at)])
        .expect("park");
    assert!(
        reader
            .aof_fortune_sync_dirty(100)
            .expect("dirty")
            .is_empty()
    );
    assert_eq!(reader.sync_parked().expect("parked"), 1);
    assert_eq!(writer.sync_unpark().expect("unpark"), 1);
    assert_eq!(reader.aof_fortune_sync_dirty(100).expect("dirty").len(), 1);
}

#[test]
fn the_accounts_wins_are_applied_last_writer_wins() {
    let store = store();
    let writer = store.writer().expect("writer");
    let reader = store.reader();
    let a = "00000000-0000-4000-8000-0000000000a1";
    let b = "00000000-0000-4000-8000-0000000000b1";

    let merge = writer
        .aof_fortune_sync_apply(
            vec![
                remote(a, 1000, 1_800_000_000_000, false),
                remote(b, 500, 1_800_000_000_000, false),
                FortuneSyncRow {
                    currency: "EUR".into(),
                    ..remote("00000000-0000-4000-8000-0000000000c1", 5, 1, false)
                },
            ],
            Some(("sync.aof_fortune.u".into(), "{}".into())),
        )
        .expect("apply");
    assert_eq!((merge.applied, merge.kept, merge.refused), (2, 0, 1));
    assert_eq!(
        reader.kv("sync.aof_fortune.u").expect("kv").as_deref(),
        Some("{}")
    );
    let listed = reader.aof_fortune(Some("0.5/1 USD")).expect("list");
    assert_eq!(listed.len(), 2);
    assert!(
        reader
            .aof_fortune_sync_dirty(100)
            .expect("dirty")
            .is_empty(),
        "a pulled win is clean"
    );

    // Older than here: kept. Newer: taken. A newer tombstone removes it.
    let merge = writer
        .aof_fortune_sync_apply(
            vec![
                remote(a, 7, 1_799_000_000_000, false),
                remote(a, 1100, 1_800_000_000_001, false),
                remote(b, 500, 1_800_000_000_002, true),
            ],
            None,
        )
        .expect("apply");
    assert_eq!((merge.applied, merge.kept), (2, 1));
    let listed = reader.aof_fortune(None).expect("list");
    assert_eq!(listed.len(), 1);
    assert_eq!((listed[0].uuid.as_str(), listed[0].amount), (a, 1100));
}
