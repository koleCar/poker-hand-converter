//! The Hands screen's queries (docs/RAIL-PLAN.md R2.7a) on the corpus: the
//! list's rows are the hands, pages are stable while hands arrive, every
//! filter and every chip's count is what a scan of the hands says, notes,
//! tags and saved filters round-trip, "go to hand" finds ids, and a store
//! from version 6 gets its list.

mod common;

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use rail_core::phf::PhfHand;
use rail_core::phf::hand::primary_board;
use rail_stats::{Segment, stored_rows};
use rail_store::batch::decompress_phf;
use rail_store::hand_list::{self, HandCursor, HandFacets, HandFilter, HandRow, RESULTS};
use rail_store::import::ImportOptions;
use rail_store::{Store, background, import_file};
use rusqlite::Connection;

use common::{
    DOWN_FROM_9, PARSED_AT, Rng, assert_integrity, corpus_files, scratch_dir, stats_snapshot,
};

fn options() -> ImportOptions {
    ImportOptions {
        parsed_at: Some(PARSED_AT.to_owned()),
        source_id: None,
    }
}

fn import_into(store: &Store, files: &[PathBuf]) {
    for file in files {
        import_file(store, file, &options()).expect("import");
    }
}

/// The whole corpus, imported once per test binary.
fn corpus_store() -> &'static Path {
    static STORE: OnceLock<PathBuf> = OnceLock::new();
    STORE.get_or_init(|| {
        let path = scratch_dir("list-corpus").join("corpus.db");
        let store = Store::open(&path).expect("open");
        import_into(&store, &corpus_files());
        store.close();
        path
    })
}

fn copy_of_corpus(name: &str) -> PathBuf {
    let path = scratch_dir(name).join("rail.db");
    std::fs::copy(corpus_store(), &path).expect("copy the corpus store");
    path
}

/// Every page of `filter`, `limit` rows a page.
fn all_pages(store: &Store, filter: &HandFilter, limit: u32) -> Vec<HandRow> {
    let mut rows = Vec::new();
    let mut after: Option<HandCursor> = None;
    loop {
        let page = store
            .reader()
            .hand_page(filter, after.as_ref(), limit)
            .expect("page");
        assert!(page.rows.len() <= usize::try_from(limit).expect("limit"));
        rows.extend(page.rows);
        match page.next {
            Some(next) => after = Some(next),
            None => return rows,
        }
    }
}

fn order_key(row: &HandRow) -> (String, String) {
    (
        row.played_at.clone().unwrap_or_default(),
        row.hand_key.clone(),
    )
}

/// Newest first, each hand once.
fn assert_ordered(rows: &[HandRow]) {
    for pair in rows.windows(2) {
        assert!(
            order_key(&pair[0]) > order_key(&pair[1]),
            "out of order: {} then {}",
            pair[0].hand_key,
            pair[1].hand_key
        );
    }
}

/// A list row with what a scan needs to judge it: the hand, its segment
/// and hero facts from the engine.
struct Item {
    row: HandRow,
    segment: Segment,
    stack: Option<i64>,
}

fn stored_hand(conn: &Connection, hand_key: &str) -> PhfHand {
    let (blob, size): (Vec<u8>, i64) = conn
        .query_row(
            "SELECT phf, phf_size FROM hands WHERE hand_key = ?1",
            [hand_key],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("hand");
    let json = decompress_phf(&blob, u64::try_from(size).expect("size")).expect("phf");
    serde_json::from_str(&json).expect("a stored PHF parses")
}

/// The universe: every row of the list with its engine facts, checked
/// against the PHF on the way.
fn items(store: &Store) -> Vec<Item> {
    let rows = all_pages(store, &HandFilter::default(), 113);
    let conn = Connection::open(store.path()).expect("open");
    rows.into_iter()
        .map(|row| {
            let hand = stored_hand(&conn, &row.hand_key);
            let stored = stored_rows(&hand, true);
            let hero = stored.rows.iter().find(|r| r.seat.is_hero);
            assert_eq!(row.board, primary_board(&hand), "{}: board", row.hand_key);
            assert_eq!(row.played_at, hand.played_at, "{}", row.hand_key);
            assert_eq!(row.site_hand_id, hand.meta.hand_id);
            assert_eq!(row.currency, hand.game.unit.code);
            assert_eq!(row.currency_symbol, hand.game.unit.symbol);
            assert_eq!(row.minor_units, i64::from(hand.game.unit.minor_units));
            assert_eq!(
                (row.small_blind, row.big_blind),
                (hand.game.small_blind, hand.game.big_blind)
            );
            assert_eq!(row.total_pot, hand.results.total_pot);
            assert_eq!(row.showdown, hand.results.went_to_showdown);
            assert_eq!(
                row.hero_position,
                hero.and_then(|h| h.seat.position.map(|p| p.as_str().to_owned()))
            );
            assert_eq!(
                row.hero_cards,
                hero.map(|h| h.seat.hole_cards.clone()).unwrap_or_default()
            );
            assert_eq!(row.hero_net, hero.map(|h| h.seat.money.net));
            assert_eq!(
                row.hero_net_bb_milli,
                hero.map(|h| h.seat.money.net_bb_milli)
            );
            assert_eq!(
                row.pot_type,
                stored.rows.first().expect("rows").hand.pot_type.as_str()
            );
            Item {
                stack: hero.map(|h| h.seat.starting_stack_bb_tenths),
                segment: stored.segment,
                row,
            }
        })
        .collect()
}

fn result_of(item: &Item) -> &'static str {
    match item.row.hero_net {
        None => "",
        Some(net) if net > 0 => "won",
        Some(net) if net < 0 => "lost",
        Some(_) => "even",
    }
}

fn stack_of(item: &Item) -> &'static str {
    let Some(stack) = item.stack else { return "" };
    rail_stats::stack_buckets::bucket_of(rail_stats::stack_buckets::Scheme::Filter, stack)
        .unwrap_or("")
}

/// The values of an item for the eleven chip groups, in `HandFacets` order.
fn values(item: &Item) -> [String; 11] {
    let s = &item.segment;
    [
        s.site.clone(),
        s.format.as_str().to_owned(),
        s.variant.as_str().to_owned(),
        s.limit.as_str().to_owned(),
        s.size.as_str().to_owned(),
        s.stake.key(),
        item.row.hero_position.clone().unwrap_or_default(),
        item.row.pot_type.clone(),
        result_of(item).to_owned(),
        stack_of(item).to_owned(),
        if item.row.all_in { "1" } else { "0" }.to_owned(),
    ]
}

fn groups(filter: &HandFilter) -> [Option<Vec<String>>; 11] {
    let set = |values: &Vec<String>| (!values.is_empty()).then(|| values.clone());
    [
        set(&filter.sites),
        set(&filter.formats),
        set(&filter.variants),
        set(&filter.limits),
        set(&filter.sizes),
        set(&filter.stakes),
        set(&filter.positions),
        set(&filter.pot_types),
        set(&filter.results),
        set(&filter.stacks),
        filter
            .all_in
            .map(|all_in| vec![if all_in { "1" } else { "0" }.to_owned()]),
    ]
}

/// The date range, notes and tags.
fn base_matches(filter: &HandFilter, item: &Item) -> bool {
    let played = item.row.played_at.as_deref().unwrap_or("");
    if let Some(from) = &filter.from
        && (played.is_empty() || played < from.as_str())
    {
        return false;
    }
    if let Some(to) = &filter.to
        && (played.is_empty() || played >= to.as_str())
    {
        return false;
    }
    if let Some(has_note) = filter.has_note
        && item.row.has_note != has_note
    {
        return false;
    }
    filter.tags.is_empty() || item.row.tags.iter().any(|tag| filter.tags.contains(tag))
}

/// Whether `item` matches `filter`, leaving out group `skip`.
fn matches(filter: &HandFilter, item: &Item, skip: Option<usize>) -> bool {
    if !base_matches(filter, item) {
        return false;
    }
    let values = values(item);
    groups(filter)
        .iter()
        .enumerate()
        .all(|(i, group)| Some(i) == skip || group.as_ref().is_none_or(|g| g.contains(&values[i])))
}

/// A random filter over the values the corpus has.
fn random_filter(rng: &mut Rng, items: &[Item], tags: &[String]) -> HandFilter {
    let mut present: [BTreeSet<String>; 11] = Default::default();
    for item in items {
        for (i, value) in values(item).into_iter().enumerate() {
            if !value.is_empty() {
                present[i].insert(value);
            }
        }
    }
    let pick = |i: usize, rng: &mut Rng| -> Vec<String> {
        if rng.below(3) != 0 {
            return Vec::new();
        }
        let all: Vec<&String> = present[i].iter().collect();
        let n = 1 + rng.below(2);
        (0..n)
            .map(|_| all[usize::try_from(rng.below(all.len() as u64)).expect("index")].clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    };
    let mut filter = HandFilter {
        sites: pick(0, rng),
        formats: pick(1, rng),
        variants: pick(2, rng),
        limits: pick(3, rng),
        sizes: pick(4, rng),
        stakes: pick(5, rng),
        positions: pick(6, rng),
        pot_types: pick(7, rng),
        results: pick(8, rng),
        stacks: pick(9, rng),
        ..HandFilter::default()
    };
    if rng.below(5) == 0 {
        filter.all_in = Some(rng.below(2) == 0);
    }
    if rng.below(6) == 0 {
        filter.has_note = Some(rng.below(2) == 0);
    }
    if rng.below(6) == 0 {
        filter.tags = vec![tags[usize::try_from(rng.below(tags.len() as u64)).expect("i")].clone()];
    }
    if rng.below(3) == 0 {
        let dated: Vec<&str> = items
            .iter()
            .filter_map(|item| item.row.played_at.as_deref())
            .collect();
        let a = dated[usize::try_from(rng.below(dated.len() as u64)).expect("i")];
        let b = dated[usize::try_from(rng.below(dated.len() as u64)).expect("i")];
        let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
        match rng.below(3) {
            0 => filter.from = Some(lo.to_owned()),
            1 => filter.to = Some(hi.to_owned()),
            _ => {
                filter.from = Some(lo.to_owned());
                filter.to = Some(hi.to_owned());
            }
        }
    }
    filter
}

/// What `hand_facets` should say for `filter`, from a scan.
fn expected_facets(filter: &HandFilter, items: &[Item]) -> [BTreeMap<String, u64>; 11] {
    let mut out: [BTreeMap<String, u64>; 11] = Default::default();
    for item in items.iter().filter(|item| base_matches(filter, item)) {
        for (i, value) in values(item).into_iter().enumerate() {
            if (i == 8 || i == 9) && value.is_empty() {
                continue;
            }
            let count = out[i].entry(value).or_insert(0);
            if matches(filter, item, Some(i)) {
                *count += 1;
            }
        }
    }
    out
}

fn facet_maps(facets: &HandFacets) -> [BTreeMap<String, u64>; 11] {
    let map = |list: &Vec<hand_list::FacetCount>| -> BTreeMap<String, u64> {
        list.iter().map(|f| (f.value.clone(), f.count)).collect()
    };
    [
        map(&facets.sites),
        map(&facets.formats),
        map(&facets.variants),
        map(&facets.limits),
        map(&facets.sizes),
        facets
            .stakes
            .iter()
            .map(|f| (f.value.clone(), f.count))
            .collect(),
        map(&facets.positions),
        map(&facets.pot_types),
        map(&facets.results),
        map(&facets.stacks),
        map(&facets.all_in),
    ]
}

/// Every hand with statistics rows is in the list once, newest first, with
/// what its PHF and the engine say; after the EV pass its all-in flag is
/// whether it has an EV row.
#[test]
fn the_list_is_the_hands() {
    let path = copy_of_corpus("list-rows");
    let store = Store::open(&path).expect("open");
    let items = items(&store);
    assert_ordered(&items.iter().map(|i| i.row.clone()).collect::<Vec<_>>());
    let conn = Connection::open(&path).expect("open");
    let with_rows: i64 = conn
        .query_row("SELECT count(*) FROM hand_stats", [], |row| row.get(0))
        .expect("count");
    assert_eq!(items.len(), usize::try_from(with_rows).expect("n"));
    assert!(items.len() > 7000, "the corpus has {} hands", items.len());
    // Hands without a hero, and with one in every result, are listed.
    assert!(items.iter().any(|i| i.row.hero_net.is_none()));
    for result in RESULTS {
        assert!(items.iter().any(|i| result_of(i) == result), "{result}");
    }
    assert!(items.iter().any(|i| i.row.board.is_empty()));
    assert!(items.iter().any(|i| i.row.showdown));
    assert!(items.iter().any(|i| i.row.ev_pending && i.row.all_in));
    assert_integrity(&conn);
    drop(conn);

    // The EV pass settles every all-in flag.
    background::drain(store.reader(), &store.writer().expect("writer")).expect("drain");
    let after = all_pages(&store, &HandFilter::default(), 500);
    assert!(after.iter().all(|row| !row.ev_pending));
    assert!(
        after
            .iter()
            .all(|row| row.all_in == row.ev_net_bb_milli.is_some()),
        "all_in is whether the hand has an EV row"
    );
    let pending_before = items.iter().filter(|i| i.row.ev_pending).count();
    let applicable = after.iter().filter(|row| row.all_in).count();
    eprintln!("{applicable} all-in hands, {pending_before} were queued for the pass");
    store.close();
    assert_integrity(&Connection::open(&path).expect("open"));
}

/// Pages read before hands arrive and the pages after them make one list:
/// nothing twice, nothing older than the cursor missed.
#[test]
fn pages_are_stable_while_hands_arrive() {
    let files = corpus_files();
    let (first, second) = files.split_at(files.len() / 2);
    let path = scratch_dir("list-arrive").join("rail.db");
    let store = Store::open(&path).expect("open");
    import_into(&store, first);
    let filter = HandFilter::default();
    let mut seen = Vec::new();
    let mut after = None;
    for _ in 0..3 {
        let page = store
            .reader()
            .hand_page(&filter, after.as_ref(), 50)
            .expect("page");
        seen.extend(page.rows);
        after = page.next;
    }
    let cursor = after.expect("more than three pages");
    import_into(&store, second);
    let mut rest = Vec::new();
    let mut next = Some(cursor.clone());
    while let Some(at) = next {
        let page = store
            .reader()
            .hand_page(&filter, Some(&at), 64)
            .expect("page");
        rest.extend(page.rows);
        next = page.next;
    }
    let everything = all_pages(&store, &filter, 500);
    let older: Vec<&HandRow> = everything
        .iter()
        .filter(|row| order_key(row) < (cursor.played_at.clone(), cursor.hand_key.clone()))
        .collect();
    assert_eq!(rest.iter().collect::<Vec<_>>(), older);
    seen.extend(rest);
    assert_ordered(&seen);
    // A first page of the full store starts with what arrived since.
    assert!(everything.len() > seen.len());
    store.close();
}

/// Random filters: every page of the list and every chip's count are what
/// a scan of the hands says.
#[test]
fn filters_and_counts_match_a_scan() {
    let path = copy_of_corpus("list-filters");
    let store = Store::open(&path).expect("open");
    let writer = store.writer().expect("writer");
    // Notes and tags on a seeded sample of hands.
    let keys: Vec<String> = all_pages(&store, &HandFilter::default(), 500)
        .into_iter()
        .map(|row| row.hand_key)
        .collect();
    let tags: Vec<String> = ["bluff", "hero call", "review later"]
        .iter()
        .map(|t| (*t).to_owned())
        .collect();
    let mut rng = Rng::new(0x5eed_2a7a);
    for key in &keys {
        let roll = rng.below(40);
        let key = key.clone();
        let tag = tags[usize::try_from(roll % 3).expect("i")].clone();
        writer
            .write(move |tx| {
                if roll < 3 {
                    hand_list::set_note(tx, &key, "a note", 1)?;
                }
                if roll < 6 {
                    hand_list::add_tag(tx, &key, &tag, 1)?;
                }
                Ok(())
            })
            .expect("annotate");
    }
    let items = items(&store);
    let seed = 0x0007_2a7a;
    let mut rng = Rng::new(seed);
    let mut nonempty = 0;
    for round in 0..150 {
        let filter = random_filter(&mut rng, &items, &tags);
        let expected: Vec<&str> = items
            .iter()
            .filter(|item| matches(&filter, item, None))
            .map(|item| item.row.hand_key.as_str())
            .collect();
        let limit = u32::try_from(1 + rng.below(120)).expect("limit");
        let got = all_pages(&store, &filter, limit);
        let got: Vec<&str> = got.iter().map(|row| row.hand_key.as_str()).collect();
        assert_eq!(got, expected, "seed {seed:#x} round {round}: {filter:?}");
        if !expected.is_empty() {
            nonempty += 1;
        }
        let facets = store.reader().hand_facets(&filter).expect("facets");
        assert_eq!(
            facets.total,
            u64::try_from(expected.len()).expect("n"),
            "round {round}: total"
        );
        assert_eq!(
            facet_maps(&facets),
            expected_facets(&filter, &items),
            "seed {seed:#x} round {round}: counts for {filter:?}"
        );
        for stake in &facets.stakes {
            if stake.value != "chips" {
                let bb = stake.value.rsplit(':').next().expect("bb");
                assert_eq!(stake.big_blind.map(|b| b.to_string()).as_deref(), Some(bb));
                assert!(stake.small_blind.is_some() && stake.currency_symbol.is_some());
            }
        }
    }
    assert!(nonempty > 60, "only {nonempty} filters matched anything");
    // A segment group no segment has: nothing, fast.
    let none = HandFilter {
        sites: vec!["no-such-room".to_owned()],
        ..HandFilter::default()
    };
    assert!(
        store
            .reader()
            .hand_page(&none, None, 10)
            .expect("page")
            .rows
            .is_empty()
    );
    drop(writer);
    store.close();
}

/// Notes, tags and saved filters round-trip; a note or tag shows on the
/// list row.
#[test]
fn notes_tags_and_saved_filters() {
    let path = copy_of_corpus("list-notes");
    let store = Store::open(&path).expect("open");
    let writer = store.writer().expect("writer");
    let first = store
        .reader()
        .hand_page(&HandFilter::default(), None, 2)
        .expect("page")
        .rows;
    let (a, b) = (first[0].hand_key.clone(), first[1].hand_key.clone());
    let (ka, kb) = (a.clone(), b.clone());
    writer
        .write(move |tx| {
            hand_list::set_note(tx, &ka, "  Check the river sizing.\n", 10)?;
            assert!(hand_list::add_tag(tx, &ka, "  river   spot ", 10)?);
            assert!(!hand_list::add_tag(tx, &ka, "river spot", 11)?);
            assert!(hand_list::add_tag(tx, &ka, "bluff", 12)?);
            assert!(hand_list::add_tag(tx, &kb, "bluff", 12)?);
            assert!(hand_list::add_tag(tx, &kb, "", 12).is_err());
            assert!(hand_list::add_tag(tx, &kb, &"x".repeat(41), 12).is_err());
            Ok(())
        })
        .expect("write");
    let notes = store.reader().hand_annotations(&a).expect("annotations");
    assert_eq!(notes.note.as_deref(), Some("  Check the river sizing."));
    assert_eq!(notes.tags, ["bluff", "river spot"]);
    let tags = store.reader().hand_tags().expect("tags");
    assert_eq!(
        tags.iter()
            .map(|t| (t.value.as_str(), t.count))
            .collect::<Vec<_>>(),
        [("bluff", 2), ("river spot", 1)]
    );
    let rows = store
        .reader()
        .hand_rows(&[a.clone(), b.clone()])
        .expect("rows");
    assert_eq!(rows.len(), 2);
    assert!(rows[0].has_note && rows[0].tags == ["bluff", "river spot"]);
    assert!(!rows[1].has_note && rows[1].tags == ["bluff"]);
    let tagged = HandFilter {
        tags: vec!["river spot".to_owned()],
        ..HandFilter::default()
    };
    let only = all_pages(&store, &tagged, 10);
    assert_eq!(only.len(), 1);
    assert_eq!(only[0].hand_key, a);
    // The counts follow a write (their cache is per committed version).
    let total = |store: &Store| store.reader().hand_facets(&tagged).expect("facets").total;
    assert_eq!((total(&store), total(&store)), (1, 1));
    let kb2 = b.clone();
    writer
        .write(move |tx| hand_list::add_tag(tx, &kb2, "river spot", 13))
        .expect("tag");
    assert_eq!(total(&store), 2);
    let kb2 = b.clone();
    writer
        .write(move |tx| hand_list::remove_tag(tx, &kb2, "river spot"))
        .expect("untag");
    assert_eq!(total(&store), 1);

    let ka = a.clone();
    writer
        .write(move |tx| {
            hand_list::set_note(tx, &ka, "   ", 20)?;
            assert!(hand_list::remove_tag(tx, &ka, "bluff")?);
            assert!(!hand_list::remove_tag(tx, &ka, "bluff")?);
            Ok(())
        })
        .expect("write");
    let notes = store.reader().hand_annotations(&a).expect("annotations");
    assert_eq!(notes.note, None);
    assert_eq!(notes.tags, ["river spot"]);
    assert_eq!(store.reader().noted_hands().expect("noted"), 0);

    let id = writer
        .write(|tx| hand_list::save_filter(tx, "hands", " BTN 3bet ", "{\"a\":1}", 5))
        .expect("save");
    let again = writer
        .write(|tx| hand_list::save_filter(tx, "hands", "BTN 3bet", "{\"a\":2}", 6))
        .expect("save");
    assert_eq!(id, again, "same name: replaced");
    writer
        .write(|tx| hand_list::save_filter(tx, "hands", "all-ins", "{}", 7))
        .expect("save");
    assert!(
        writer
            .write(|tx| hand_list::save_filter(tx, "hands", "  ", "{}", 7))
            .is_err()
    );
    let saved = store.reader().saved_filters("hands").expect("saved");
    assert_eq!(
        saved
            .iter()
            .map(|s| (s.name.as_str(), s.filter.as_str()))
            .collect::<Vec<_>>(),
        [("all-ins", "{}"), ("BTN 3bet", "{\"a\":2}")]
    );
    assert!(
        store
            .reader()
            .saved_filters("reports")
            .expect("saved")
            .is_empty()
    );
    assert!(
        writer
            .write(move |tx| hand_list::delete_saved_filter(tx, id))
            .expect("delete")
    );
    assert_eq!(
        store.reader().saved_filters("hands").expect("saved").len(),
        1
    );

    // The user's tables survive a rebuild of the derived rows.
    writer
        .write(|tx| rail_store::stats::begin_rebuild(tx))
        .expect("rebuild");
    background::drain(store.reader(), &writer).expect("drain");
    let rows = store
        .reader()
        .hand_rows(std::slice::from_ref(&a))
        .expect("rows");
    assert_eq!(rows[0].tags, ["river spot"]);
    drop(writer);
    store.close();
    assert_integrity(&Connection::open(&path).expect("open"));
}

/// "Go to hand": by the room's id, a prefix of it, or the hand key.
#[test]
fn find_hands_by_id() {
    let path = copy_of_corpus("list-find");
    let store = Store::open(&path).expect("open");
    let rows = all_pages(&store, &HandFilter::default(), 500);
    let target = rows
        .iter()
        .find(|row| row.site_hand_id.len() > 6)
        .expect("a hand with a long id");
    let found = store
        .reader()
        .find_hands(&target.site_hand_id, 10)
        .expect("find");
    assert_eq!(found.first().map(|r| &r.hand_key), Some(&target.hand_key));
    let with_hash = store
        .reader()
        .find_hands(&format!(" #{}", target.site_hand_id), 10)
        .expect("find");
    assert_eq!(
        with_hash.first().map(|r| &r.hand_key),
        Some(&target.hand_key)
    );
    let prefix = &target.site_hand_id[..target.site_hand_id.len() - 2];
    let found = store.reader().find_hands(prefix, 50).expect("find");
    assert!(found.iter().any(|r| r.hand_key == target.hand_key));
    assert!(found.iter().all(|r| r.site_hand_id.starts_with(prefix)));
    let by_key = store
        .reader()
        .find_hands(&target.hand_key, 10)
        .expect("find");
    assert_eq!(by_key.first().map(|r| &r.hand_key), Some(&target.hand_key));
    assert!(
        store
            .reader()
            .find_hands("  ", 10)
            .expect("find")
            .is_empty()
    );
    assert!(
        store
            .reader()
            .find_hands("no such hand id", 10)
            .expect("find")
            .is_empty()
    );
    store.close();
}

/// A store from version 6 (statistics, no list) gets its list: the
/// migration forgets the statistics version, opening starts a rebuild, and
/// the pass writes the same rows an import does.
#[test]
fn a_version_6_store_gets_its_list() {
    let reference = stats_snapshot(&Connection::open(corpus_store()).expect("open"));
    assert!(!reference.list.is_empty());
    let path = copy_of_corpus("list-v6");
    {
        let conn = Connection::open(&path).expect("open");
        conn.execute_batch(DOWN_FROM_9).expect("back to version 8");
        conn.execute_batch(
            "DROP TABLE hand_list; DROP TABLE hand_notes; DROP TABLE hand_tags;
             DROP TABLE saved_filters;
             DROP TRIGGER hand_stats_list_delete;
             PRAGMA user_version = 6;",
        )
        .expect("back to version 6");
    }
    let store = Store::open(&path).expect("open");
    let status = store.reader().stats_status().expect("status");
    let hands = store.status().expect("status").hands;
    assert_eq!(status.rebuild.map(|r| (r.done, r.total)), Some((0, hands)));
    assert!(
        store
            .reader()
            .hand_page(&HandFilter::default(), None, 10)
            .expect("page")
            .rows
            .is_empty(),
        "the list fills as the pass goes"
    );
    let writer = store.writer().expect("writer");
    // The recompute alone (not the EV pass: the reference's preflop all-ins
    // are still queued).
    rail_store::recompute::run_rows_job(store.reader(), &writer).expect("recompute");
    drop(writer);
    store.close();
    let conn = Connection::open(&path).expect("open");
    assert_integrity(&conn);
    let upgraded = stats_snapshot(&conn);
    assert!(upgraded.list == reference.list, "the rebuilt list differs");
    assert!(upgraded.seats == reference.seats);
}

/* ---------------------------------------------- the column orders (2026-11) */

/// The hero's two cards as their class (`AKs`), `None` for other hands.
fn class_of(cards: &[String]) -> Option<String> {
    const RANKS: &str = "AKQJT98765432";
    let [a, b] = cards else { return None };
    let (ra, sa) = (a.get(0..1)?, a.get(1..2)?);
    let (rb, sb) = (b.get(0..1)?, b.get(1..2)?);
    if ra == rb {
        return Some(format!("{ra}{rb}"));
    }
    let (high, low) = if RANKS.find(ra)? < RANKS.find(rb)? {
        (ra, rb)
    } else {
        (rb, ra)
    };
    Some(format!("{high}{low}{}", if sa == sb { "s" } else { "o" }))
}

fn position_rank(position: Option<&str>) -> i64 {
    match position {
        Some("UTG") => 1,
        Some("UTG+1") => 2,
        Some("UTG+2" | "EP") => 3,
        Some("MP") => 4,
        Some("MP+1") => 5,
        Some("LJ") => 6,
        Some("HJ") => 7,
        Some("CO") => 8,
        Some("BTN") => 9,
        Some("SB") => 10,
        Some("BB") => 11,
        Some(_) => 12,
        None => 13,
    }
}

fn keys(rows: &[HandRow]) -> BTreeSet<String> {
    rows.iter().map(|row| row.hand_key.clone()).collect()
}

#[test]
fn every_order_lists_the_same_hands_in_its_order() {
    let path = copy_of_corpus("list-orders");
    let store = Store::open(&path).expect("open");
    let all = all_pages(&store, &HandFilter::default(), 500);
    // Pots in big blinds compared without division: a/b >= c/d as a*d >= c*b.
    let pot_cmp = |a: &HandRow, b: &HandRow| -> Option<std::cmp::Ordering> {
        (a.big_blind > 0 && b.big_blind > 0).then(|| {
            (i128::from(a.total_pot) * i128::from(b.big_blind))
                .cmp(&(i128::from(b.total_pot) * i128::from(a.big_blind)))
        })
    };
    for (sort, _) in hand_list::SORTS {
        let filter = HandFilter {
            sort: Some((*sort).to_owned()),
            ..HandFilter::default()
        };
        // A page size that does not divide the corpus: the offsets join up.
        let rows = all_pages(&store, &filter, 377);
        assert_eq!(rows.len(), all.len(), "{sort}: every hand once");
        assert_eq!(keys(&rows), keys(&all), "{sort}: the same hands");
        for pair in rows.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            let ok = match *sort {
                "oldest" => order_key(a) <= order_key(b),
                "won" => match (a.hero_net_bb_milli, b.hero_net_bb_milli) {
                    (Some(x), Some(y)) => x >= y,
                    (Some(_), None) | (None, None) => true,
                    (None, Some(_)) => false,
                },
                "lost" => match (a.hero_net_bb_milli, b.hero_net_bb_milli) {
                    (Some(x), Some(y)) => x <= y,
                    (Some(_), None) | (None, None) => true,
                    (None, Some(_)) => false,
                },
                "pot" => match (a.big_blind > 0, b.big_blind > 0) {
                    (true, true) => pot_cmp(a, b) != Some(std::cmp::Ordering::Less),
                    (true, false) | (false, false) => true,
                    (false, true) => false,
                },
                "potAsc" => match (a.big_blind > 0, b.big_blind > 0) {
                    (true, true) => pot_cmp(a, b) != Some(std::cmp::Ordering::Greater),
                    (true, false) | (false, false) => true,
                    (false, true) => false,
                },
                "stakes" => a.big_blind >= b.big_blind,
                "stakesAsc" => a.big_blind <= b.big_blind,
                "position" => {
                    position_rank(a.hero_position.as_deref())
                        <= position_rank(b.hero_position.as_deref())
                }
                "positionDesc" => {
                    let (x, y) = (a.hero_position.is_none(), b.hero_position.is_none());
                    x <= y
                        && (x != y
                            || position_rank(a.hero_position.as_deref())
                                >= position_rank(b.hero_position.as_deref()))
                }
                other => panic!("an order the test does not know: {other}"),
            };
            assert!(ok, "{sort}: {} then {}", a.hand_key, b.hand_key);
        }
    }
    // In money (2026-11-16): each hand's amount over its minor units, as
    // the list's `$` shows it, which is not the big blinds' order across stakes.
    // Compared without division, as the pots above: a/m >= c/n as a*n >= c*m.
    let money_cmp = |x: i64, a: &HandRow, y: i64, b: &HandRow| {
        (i128::from(x) * i128::from(b.minor_units.max(1)))
            .cmp(&(i128::from(y) * i128::from(a.minor_units.max(1))))
    };
    for (sort, _) in hand_list::MONEY_SORTS {
        let filter = HandFilter {
            sort: Some((*sort).to_owned()),
            sort_in_money: true,
            ..HandFilter::default()
        };
        let rows = all_pages(&store, &filter, 377);
        assert_eq!(keys(&rows), keys(&all), "{sort} in money: the same hands");
        for pair in rows.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            let (x, y) = match *sort {
                "pot" | "potAsc" => (Some(a.total_pot), Some(b.total_pot)),
                _ => (a.hero_net, b.hero_net),
            };
            let ok = match (x, y) {
                (Some(x), Some(y)) => {
                    let order = money_cmp(x, a, y, b);
                    match *sort {
                        "pot" | "won" => order != std::cmp::Ordering::Less,
                        _ => order != std::cmp::Ordering::Greater,
                    }
                }
                (Some(_), None) | (None, None) => true,
                (None, Some(_)) => false,
            };
            assert!(ok, "{sort} in money: {} then {}", a.hand_key, b.hand_key);
        }
    }
    // An unknown order is the newest first.
    let unknown = HandFilter {
        sort: Some("sideways".to_owned()),
        ..HandFilter::default()
    };
    assert_ordered(&all_pages(&store, &unknown, 500));
}

#[test]
fn the_searches_find_what_a_scan_finds() {
    let path = copy_of_corpus("list-searches");
    let store = Store::open(&path).expect("open");
    let all = all_pages(&store, &HandFilter::default(), 500);
    let expect = |filter: &HandFilter, keep: &dyn Fn(&HandRow) -> bool, what: &str| {
        let got = keys(&all_pages(&store, filter, 500));
        let want: BTreeSet<String> = all
            .iter()
            .filter(|row| keep(row))
            .map(|row| row.hand_key.clone())
            .collect();
        assert!(!want.is_empty(), "{what}: the corpus has such hands");
        assert_eq!(got, want, "{what}");
        let facets = store.reader().hand_facets(filter).expect("facets");
        assert_eq!(
            facets.total,
            u64::try_from(want.len()).expect("n"),
            "{what}: the count"
        );
    };

    let classes = vec!["AA".to_owned(), "AKs".to_owned(), "72o".to_owned()];
    expect(
        &HandFilter {
            hero_classes: classes.clone(),
            ..HandFilter::default()
        },
        &|row| class_of(&row.hero_cards).is_some_and(|class| classes.contains(&class)),
        "hero classes",
    );

    let card = all
        .iter()
        .find_map(|row| row.hero_cards.first().cloned())
        .expect("a hero card");
    expect(
        &HandFilter {
            hero_cards: vec![card.clone()],
            ..HandFilter::default()
        },
        &|row| row.hero_cards.contains(&card),
        "a hero card",
    );

    let flop = all
        .iter()
        .find(|row| row.board.len() >= 3)
        .expect("a flop")
        .board[..2]
        .to_vec();
    expect(
        &HandFilter {
            board: flop.clone(),
            ..HandFilter::default()
        },
        &|row| flop.iter().all(|card| row.board.contains(card)),
        "board cards",
    );

    // Ranks whatever the suits: the first flop's ranks (a pair asked twice).
    let sample = all.iter().find(|row| row.board.len() >= 3).expect("a flop");
    let ranks: Vec<String> = sample.board[..3]
        .iter()
        .map(|card| card[..1].to_owned())
        .collect();
    let has_ranks = |row: &HandRow| {
        let mut left: Vec<String> = row.board.iter().map(|card| card[..1].to_owned()).collect();
        ranks
            .iter()
            .all(|rank| match left.iter().position(|r| r == rank) {
                Some(i) => {
                    left.remove(i);
                    true
                }
                None => false,
            })
    };
    expect(
        &HandFilter {
            board_ranks: ranks.clone(),
            ..HandFilter::default()
        },
        &has_ranks,
        "board ranks",
    );

    expect(
        &HandFilter {
            showdown: Some(true),
            ..HandFilter::default()
        },
        &|row| row.showdown,
        "showdown",
    );
    expect(
        &HandFilter {
            showdown: Some(false),
            ..HandFilter::default()
        },
        &|row| !row.showdown,
        "no showdown",
    );

    // A player by name, in any room: the hands they were dealt into (the
    // background pass indexes the players first).
    let writer = store.writer().expect("writer");
    background::drain(store.reader(), &writer).expect("drain");
    drop(writer);
    let conn = Connection::open(&path).expect("open");
    let (name, dealt): (String, BTreeSet<String>) = {
        let name: String = conn
            .query_row(
                "SELECT player FROM player_hands GROUP BY player ORDER BY count(*) DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .expect("a player");
        let mut stmt = conn
            .prepare("SELECT DISTINCT hs.hand_key FROM player_hands ph JOIN hand_stats hs ON hs.id = ph.hand_id WHERE ph.player = ?1")
            .expect("prepare");
        let dealt = stmt
            .query_map([&name], |row| row.get::<_, String>(0))
            .expect("query")
            .collect::<rusqlite::Result<BTreeSet<String>>>()
            .expect("rows");
        (name, dealt)
    };
    expect(
        &HandFilter {
            player_name: Some(name),
            ..HandFilter::default()
        },
        &|row| dealt.contains(&row.hand_key),
        "a player by name",
    );
}

/* ---------------------------------------------- the filter builder (V1) */

/// Day of the week of a `YYYY-MM-DD...` date, 1 Monday ... 7 Sunday.
fn weekday(date: &str) -> Option<u8> {
    let (y, m, d): (i64, i64, i64) = (
        date.get(0..4)?.parse().ok()?,
        date.get(5..7)?.parse().ok()?,
        date.get(8..10)?.parse().ok()?,
    );
    // Sakamoto's: 0 Sunday.
    let t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    let y = if m < 3 { y - 1 } else { y };
    let w = (y + y / 4 - y / 100 + y / 400 + t[usize::try_from(m - 1).ok()?] + d).rem_euclid(7);
    Some(if w == 0 { 7 } else { u8::try_from(w).ok()? })
}

#[test]
fn the_builder_filters_find_what_a_scan_finds() {
    let path = copy_of_corpus("list-builder");
    let store = Store::open(&path).expect("open");
    let all = all_pages(&store, &HandFilter::default(), 500);
    let conn = Connection::open(&path).expect("open");
    // The hero's actions and the hand's facts, read the long way.
    let mut acts: BTreeMap<String, i64> = BTreeMap::new();
    let mut counters: BTreeMap<String, Vec<u32>> = BTreeMap::new();
    let mut players: BTreeMap<String, i64> = BTreeMap::new();
    let mut known: BTreeSet<String> = BTreeSet::new();
    {
        let mut stmt = conn
            .prepare("SELECT d.hand_key, d.player_count, s.is_hero, s.totals, s.hole_cards FROM hand_stats d JOIN seat_stats s ON s.hand_id = d.id")
            .expect("prepare");
        let mut rows = stmt.query([]).expect("query");
        while let Some(row) = rows.next().expect("row") {
            let key: String = row.get(0).expect("key");
            players.insert(key.clone(), row.get(1).expect("players"));
            let hero: bool = row.get(2).expect("hero");
            if hero {
                let values =
                    rail_store::stats::decode_seat(&row.get::<_, Vec<u8>>(3).expect("totals"))
                        .expect("decode");
                acts.insert(key.clone(), rail_store::stats::hero_acts(&values.counters));
                counters.insert(key.clone(), values.counters.to_vec());
            } else if !row.get::<_, String>(4).expect("cards").is_empty() {
                known.insert(key);
            }
        }
    }
    let expect = |filter: &HandFilter, keep: &dyn Fn(&HandRow) -> bool, what: &str, some: bool| {
        let got = keys(&all_pages(&store, filter, 500));
        let want: BTreeSet<String> = all
            .iter()
            .filter(|row| keep(row))
            .map(|row| row.hand_key.clone())
            .collect();
        if some {
            assert!(!want.is_empty(), "{what}: the corpus has such hands");
        }
        assert_eq!(got, want, "{what}");
        let facets = store.reader().hand_facets(filter).expect("facets");
        assert_eq!(
            facets.total,
            u64::try_from(want.len()).expect("n"),
            "{what}: the count"
        );
    };

    // Every action, alone; and two groups together (both must hold).
    let mut seen_any = 0;
    for (i, (name, _)) in hand_list::ACTS.iter().enumerate() {
        let bit = 1i64 << i;
        let filter = HandFilter {
            acts: vec![vec![(*name).to_owned()]],
            ..HandFilter::default()
        };
        let has = |row: &HandRow| acts.get(&row.hand_key).is_some_and(|a| a & bit != 0);
        if all.iter().any(&has) {
            seen_any += 1;
        }
        expect(&filter, &has, name, false);
    }
    assert!(seen_any > 20, "the corpus sets {seen_any} of the actions");
    let both = HandFilter {
        acts: vec![
            vec!["threeBet".to_owned(), "fourBet".to_owned()],
            vec!["sawFlop".to_owned()],
        ],
        ..HandFilter::default()
    };
    let bit = |name: &str| hand_list::act_bit(name).expect("an action");
    expect(
        &both,
        &|row| {
            acts.get(&row.hand_key).is_some_and(|a| {
                a & (bit("threeBet") | bit("fourBet")) != 0 && a & bit("sawFlop") != 0
            })
        },
        "3-bet or 4-bet, and saw the flop",
        true,
    );

    // A statistic's chance or its taking (2026-12-15, Reports' cells): the
    // hero's counter by its key (`c:rfi_opp`), alone or in a group with an
    // action (either holds), and an unknown counter that narrows nothing.
    let has_counter = |row: &HandRow, name: &str| {
        let index = rail_stats::Counter::from_name(name)
            .expect("a counter")
            .index();
        counters
            .get(&row.hand_key)
            .is_some_and(|values| values[index] > 0)
    };
    for name in [
        "hands",
        "rfi_opp",
        "rfi",
        "three_bet_opp",
        "fold_to_three_bet_opp",
        "cbet_flop_opp",
        "fold_to_cbet_flop_opp",
        "wtsd_opp",
        "wsd",
    ] {
        expect(
            &HandFilter {
                acts: vec![vec![format!("c:{name}")]],
                ..HandFilter::default()
            },
            &|row| has_counter(row, name),
            name,
            true,
        );
    }
    expect(
        &HandFilter {
            acts: vec![vec!["c:rfi_opp".to_owned()], vec!["c:rfi".to_owned()]],
            positions: vec!["BTN".to_owned()],
            ..HandFilter::default()
        },
        &|row| {
            row.hero_position.as_deref() == Some("BTN")
                && has_counter(row, "rfi_opp")
                && has_counter(row, "rfi")
        },
        "opened on the button",
        true,
    );
    expect(
        &HandFilter {
            acts: vec![vec!["sawFlop".to_owned(), "c:three_bet".to_owned()]],
            ..HandFilter::default()
        },
        &|row| {
            acts.get(&row.hand_key)
                .is_some_and(|a| a & bit("sawFlop") != 0)
                || has_counter(row, "three_bet")
        },
        "saw the flop or 3-bet",
        true,
    );
    expect(
        &HandFilter {
            acts: vec![vec!["c:no_such_counter".to_owned()]],
            ..HandFilter::default()
        },
        &|_| true,
        "an unknown counter",
        true,
    );

    // The flop's texture.
    let flop = |row: &HandRow| -> Option<[(char, char); 3]> {
        let cards: Vec<(char, char)> = row
            .board
            .iter()
            .take(3)
            .map(|c| {
                (
                    c.chars().next().unwrap_or('?'),
                    c.chars().nth(1).unwrap_or('?'),
                )
            })
            .collect();
        (cards.len() == 3).then(|| [cards[0], cards[1], cards[2]])
    };
    let rank = |r: char| "AKQJT98765432".find(r).map_or(99, |i| i + 1);
    expect(
        &HandFilter {
            flop_suits: vec!["monotone".to_owned()],
            ..HandFilter::default()
        },
        &|row| flop(row).is_some_and(|f| f[0].1 == f[1].1 && f[1].1 == f[2].1),
        "monotone",
        true,
    );
    expect(
        &HandFilter {
            flop_suits: vec!["rainbow".to_owned()],
            ..HandFilter::default()
        },
        &|row| flop(row).is_some_and(|f| f[0].1 != f[1].1 && f[1].1 != f[2].1 && f[0].1 != f[2].1),
        "rainbow",
        true,
    );
    expect(
        &HandFilter {
            flop_pairing: vec!["paired".to_owned(), "trips".to_owned()],
            ..HandFilter::default()
        },
        &|row| flop(row).is_some_and(|f| f[0].0 == f[1].0 || f[1].0 == f[2].0 || f[0].0 == f[2].0),
        "paired or trips",
        true,
    );
    expect(
        &HandFilter {
            flop_high: vec!["K".to_owned()],
            ..HandFilter::default()
        },
        &|row| flop(row).is_some_and(|f| f.iter().map(|c| rank(c.0)).min() == Some(2)),
        "K-high",
        true,
    );
    expect(
        &HandFilter {
            flop_high: vec!["low".to_owned()],
            ..HandFilter::default()
        },
        &|row| flop(row).is_some_and(|f| f.iter().map(|c| rank(c.0)).min().is_some_and(|r| r >= 6)),
        "9-high or lower",
        true,
    );
    let straight = |f: [(char, char); 3]| {
        let mut r: Vec<usize> = f.iter().map(|c| rank(c.0)).collect();
        r.sort_unstable();
        r.dedup();
        if r.len() < 3 {
            return false;
        }
        let low: Vec<usize> = r.iter().map(|&x| if x == 1 { 14 } else { x }).collect();
        r[2] - r[0] <= 4 || low.iter().max().unwrap_or(&0) - low.iter().min().unwrap_or(&0) <= 4
    };
    expect(
        &HandFilter {
            flop_connect: vec!["straight".to_owned()],
            ..HandFilter::default()
        },
        &|row| flop(row).is_some_and(straight),
        "a straight possible",
        true,
    );

    // Players dealt in, the latest hands, the stacks and results as ranges.
    expect(
        &HandFilter {
            players: vec!["2".to_owned(), "7plus".to_owned()],
            ..HandFilter::default()
        },
        &|row| {
            players
                .get(&row.hand_key)
                .is_some_and(|&n| n == 2 || n >= 7)
        },
        "heads-up or 7+",
        true,
    );
    let last: BTreeSet<String> = all
        .iter()
        .take(250)
        .map(|row| row.hand_key.clone())
        .collect();
    let cut = all[249].played_at.clone().unwrap_or_default();
    expect(
        &HandFilter {
            last_hands: Some(250),
            ..HandFilter::default()
        },
        &|row| last.contains(&row.hand_key) || row.played_at.clone().unwrap_or_default() == cut,
        "the latest 250",
        true,
    );
    expect(
        &HandFilter {
            hero_stack_min: Some(80.0),
            hero_stack_max: Some(120.0),
            ..HandFilter::default()
        },
        &|row| {
            let stack = stored_stack(&conn, &row.hand_key);
            stack.is_some_and(|tenths| (800..=1200).contains(&tenths))
        },
        "80-120 bb",
        true,
    );
    expect(
        &HandFilter {
            net_max: Some(-20.0),
            ..HandFilter::default()
        },
        &|row| row.hero_net_bb_milli.is_some_and(|net| net <= -20_000),
        "lost 20 bb or more",
        true,
    );
    // The pot (2026-11-08): big blinds, or the table's money (cash only).
    expect(
        &HandFilter {
            pot_min: Some(10.0),
            pot_max: Some(40.0),
            ..HandFilter::default()
        },
        &|row| {
            row.big_blind > 0 && (10 * row.big_blind..=40 * row.big_blind).contains(&row.total_pot)
        },
        "a pot of 10-40 bb",
        true,
    );
    expect(
        &HandFilter {
            pot_max: Some(5.0),
            ..HandFilter::default()
        },
        &|row| row.big_blind > 0 && row.total_pot <= 5 * row.big_blind,
        "a pot under 5 bb",
        true,
    );
    expect(
        &HandFilter {
            pot_min: Some(1.0),
            pot_in_money: true,
            ..HandFilter::default()
        },
        &|row| row.minor_units > 1 && row.total_pot >= row.minor_units,
        "a pot over 1 in money",
        true,
    );
    expect(
        &HandFilter {
            pot_min: Some(0.0),
            pot_in_money: true,
            ..HandFilter::default()
        },
        &|row| row.minor_units > 1,
        "any pot in money: cash hands only",
        false,
    );
    // The days, in UTC (offset 0).
    expect(
        &HandFilter {
            weekdays: vec![6, 7],
            ..HandFilter::default()
        },
        &|row| {
            row.played_at
                .as_deref()
                .and_then(weekday)
                .is_some_and(|d| d >= 6)
        },
        "the weekend",
        false,
    );
    expect(
        &HandFilter {
            day_parts: vec!["evening".to_owned()],
            ..HandFilter::default()
        },
        &|row| {
            row.played_at
                .as_deref()
                .and_then(|t| t.get(11..13))
                .and_then(|h| h.parse::<u32>().ok())
                .is_some_and(|h| h >= 18)
        },
        "the evening",
        false,
    );
    // Cards seen; the analysis (the corpus store has none yet).
    expect(
        &HandFilter {
            known_cards: Some(true),
            ..HandFilter::default()
        },
        &|row| known.contains(&row.hand_key),
        "villain cards seen",
        true,
    );
    expect(
        &HandFilter {
            grades: vec!["notAnalysed".to_owned()],
            ..HandFilter::default()
        },
        &|_| true,
        "not analysed",
        true,
    );
    expect(
        &HandFilter {
            grades: vec!["blunder".to_owned()],
            ..HandFilter::default()
        },
        &|_| false,
        "a blunder",
        false,
    );
}

fn stored_stack(conn: &Connection, hand_key: &str) -> Option<i64> {
    conn.query_row(
        "SELECT hero_stack_bb_tenths FROM hand_list WHERE hand_key = ?1",
        [hand_key],
        |row| row.get(0),
    )
    .expect("stack")
}

/* ------------------------------------------- the builder's PHF facts (19) */

#[derive(Debug, Clone, PartialEq)]
struct Facts {
    open: Option<i64>,
    bet: [Option<i64>; 3],
    made: [Option<i64>; 3],
    kicker: [Option<i64>; 3],
    draws: [i64; 2],
    players_flop: i64,
    hero_ip: Option<bool>,
    vs_seats: String,
    vs_positions: String,
    buy_in: Option<i64>,
    bounty: bool,
    level: Option<i64>,
    bluff: [i64; 2],
    sizes: i64,
}

fn list_facts(conn: &Connection) -> BTreeMap<String, Facts> {
    let mut stmt = conn
        .prepare(
            "SELECT hand_key, open_tenths, flop_bet_pct, turn_bet_pct, river_bet_pct, flop_made, turn_made,
                    river_made, flop_kicker, turn_kicker, river_kicker, flop_draws, turn_draws, players_flop,
                    hero_ip, vs_seats, vs_positions, buy_in_cents, bounty, tour_level, hero_bluff, vs_bluff, line_sizes FROM hand_list",
        )
        .expect("prepare");
    stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            Facts {
                open: row.get(1)?,
                bet: [row.get(2)?, row.get(3)?, row.get(4)?],
                made: [row.get(5)?, row.get(6)?, row.get(7)?],
                kicker: [row.get(8)?, row.get(9)?, row.get(10)?],
                draws: [row.get(11)?, row.get(12)?],
                players_flop: row.get(13)?,
                hero_ip: row.get(14)?,
                vs_seats: row.get(15)?,
                vs_positions: row.get(16)?,
                buy_in: row.get(17)?,
                bounty: row.get(18)?,
                level: row.get(19)?,
                bluff: [row.get(20)?, row.get(21)?],
                sizes: row.get(22)?,
            },
        ))
    })
    .expect("query")
    .collect::<rusqlite::Result<BTreeMap<_, _>>>()
    .expect("rows")
}

#[test]
fn the_builder_facts_are_the_phf_s_and_filter_as_a_scan_does() {
    let path = copy_of_corpus("list-facts");
    let store = Store::open(&path).expect("open");
    let writer = store.writer().expect("writer");
    background::drain(store.reader(), &writer).expect("drain");
    drop(writer);
    let all = all_pages(&store, &HandFilter::default(), 500);
    let conn = Connection::open(&path).expect("open");
    let facts = list_facts(&conn);
    // What the list holds is what the PHF says, hand by hand.
    for row in &all {
        let hand = stored_hand(&conn, &row.hand_key);
        let derived = rail_store::batch::PreparedStats::from_phf(&hand)
            .list
            .extras;
        let stored = &facts[&row.hand_key];
        let want = Facts {
            open: derived.open_tenths,
            bet: derived.bet_pct,
            made: derived.made,
            kicker: derived.kicker,
            draws: derived.draws,
            players_flop: derived.players_flop,
            hero_ip: derived.hero_ip,
            vs_seats: derived.vs_seats.clone(),
            vs_positions: derived.vs_positions.clone(),
            buy_in: derived.buy_in_cents,
            bounty: derived.bounty,
            level: derived.level,
            bluff: derived.bluff,
            sizes: derived.line_sizes,
        };
        assert_eq!(stored, &want, "{}", row.hand_key);
    }
    let made = |name: &str| {
        i64::try_from(
            rail_store::facts::MADE
                .iter()
                .position(|m| *m == name)
                .expect("made"),
        )
        .expect("i")
    };
    let draw = |name: &str| {
        1i64 << rail_store::facts::DRAWS
            .iter()
            .position(|d| *d == name)
            .expect("draw")
    };
    let f = |row: &HandRow| facts[&row.hand_key].clone();
    let expect = |filter: &HandFilter, keep: &dyn Fn(&HandRow) -> bool, what: &str, some: bool| {
        let got = keys(&all_pages(&store, filter, 500));
        let want: BTreeSet<String> = all
            .iter()
            .filter(|row| keep(row))
            .map(|row| row.hand_key.clone())
            .collect();
        if some {
            assert!(!want.is_empty(), "{what}: the corpus has such hands");
        }
        assert_eq!(got, want, "{what}");
        let counted = store.reader().hand_facets(filter).expect("facets").total;
        assert_eq!(
            counted,
            u64::try_from(want.len()).expect("n"),
            "{what}: the count"
        );
    };
    let strings = |values: &[&str]| values.iter().map(|v| (*v).to_owned()).collect::<Vec<_>>();
    expect(
        &HandFilter {
            open_min: Some(2.0),
            open_max: Some(3.0),
            ..HandFilter::default()
        },
        &|row| f(row).open.is_some_and(|t| (20..=30).contains(&t)),
        "opens to 2-3 bb",
        true,
    );
    expect(
        &HandFilter {
            bet_sizes: [strings(&["small", "overbet"]), vec![], vec![]],
            ..HandFilter::default()
        },
        &|row| f(row).bet[0].is_some_and(|p| p <= 33 || p > 125),
        "a small or overbet flop bet",
        true,
    );
    expect(
        &HandFilter {
            bet_pct: [(Some(40.0), Some(80.0)), (None, None), (None, Some(40.0))],
            ..HandFilter::default()
        },
        &|row| {
            let x = f(row);
            x.bet[0].is_some_and(|p| (40..=80).contains(&p)) && x.bet[2].is_some_and(|p| p <= 40)
        },
        "a 40-80 % flop bet and a river bet up to 40 %",
        false,
    );
    expect(
        &HandFilter {
            bet_pct: [(None, Some(40.0)), (None, None), (None, None)],
            ..HandFilter::default()
        },
        &|row| f(row).bet[0].is_some_and(|p| p <= 40),
        "a flop bet up to 40 %",
        true,
    );
    expect(
        &HandFilter {
            bluffs: [vec![], strings(&["turn", "river"])],
            ..HandFilter::default()
        },
        &|row| f(row).bluff[1] & 6 != 0,
        "an opponent caught bluffing on the turn or river",
        true,
    );
    expect(
        &HandFilter {
            bluffs: [strings(&["flop"]), vec![]],
            ..HandFilter::default()
        },
        &|row| f(row).bluff[0] & 1 != 0,
        "the hero caught bluffing on the flop",
        true,
    );
    // All-ins and overbets join a line group's other actions (any of them).
    expect(
        &HandFilter {
            acts: vec![strings(&["allInFlop", "facingAllInTurn"])],
            ..HandFilter::default()
        },
        &|row| f(row).sizes & (1 | 1 << 5) != 0,
        "the hero all-in on the flop, or facing one on the turn",
        true,
    );
    expect(
        &HandFilter {
            acts: vec![strings(&["overbetRiver", "facingOverbetRiver"])],
            ..HandFilter::default()
        },
        &|row| f(row).sizes & (1 << 10 | 1 << 11) != 0,
        "an overbet on the river, made or faced",
        true,
    );
    expect(
        &HandFilter {
            made: [
                strings(&["topPair", "overpair"]),
                vec![],
                strings(&["flush", "straight"]),
            ],
            ..HandFilter::default()
        },
        &|row| {
            let x = f(row);
            x.made[0].is_some_and(|m| m == made("topPair") || m == made("overpair"))
                && x.made[2].is_some_and(|m| m == made("flush") || m == made("straight"))
        },
        "top pair or an overpair on the flop, a flush or straight by the river",
        false,
    );
    expect(
        &HandFilter {
            made: [strings(&["topPair"]), vec![], vec![]],
            ..HandFilter::default()
        },
        &|row| f(row).made[0] == Some(made("topPair")),
        "top pair on the flop",
        true,
    );
    expect(
        &HandFilter {
            kickers: strings(&["top"]),
            ..HandFilter::default()
        },
        &|row| f(row).kicker.contains(&Some(1)),
        "a top kicker",
        true,
    );
    expect(
        &HandFilter {
            draws: [strings(&["flushDraw", "oesd"]), vec![]],
            ..HandFilter::default()
        },
        &|row| f(row).draws[0] & (draw("flushDraw") | draw("oesd")) != 0,
        "a flush draw or an OESD on the flop",
        true,
    );
    expect(
        &HandFilter {
            vs_positions: strings(&["BB"]),
            ..HandFilter::default()
        },
        &|row| f(row).vs_positions.contains(" BB "),
        "against the big blind",
        true,
    );
    expect(
        &HandFilter {
            position_flop: strings(&["ip"]),
            ..HandFilter::default()
        },
        &|row| f(row).hero_ip == Some(true),
        "in position on the flop",
        true,
    );
    expect(
        &HandFilter {
            players_flop: strings(&["4plus"]),
            ..HandFilter::default()
        },
        &|row| f(row).players_flop >= 4,
        "four or more on the flop",
        true,
    );
    expect(
        &HandFilter {
            bounty: Some(true),
            ..HandFilter::default()
        },
        &|row| f(row).bounty,
        "a bounty tournament",
        false,
    );
    expect(
        &HandFilter {
            levels: strings(&["1-5"]),
            ..HandFilter::default()
        },
        &|row| f(row).level.is_some_and(|l| (1..=5).contains(&l)),
        "levels 1-5",
        false,
    );
    expect(
        &HandFilter {
            buy_in_min: Some(1.0),
            buy_in_max: Some(10.0),
            ..HandFilter::default()
        },
        &|row| f(row).buy_in.is_some_and(|c| (100..=1000).contains(&c)),
        "a $1-10 buy-in",
        false,
    );
    // An opponent in the pot by type: their numbers over every hand.
    type Counts = (i64, i64, i64, i64, i64);
    let mut numbers: BTreeMap<(String, String), Counts> = BTreeMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT site, player, sum(hands), sum(vpip), sum(vpip_opp), sum(pfr), sum(pfr_opp) FROM player_rollups WHERE scope = '' GROUP BY site, player")
            .expect("prepare");
        let mut rows = stmt.query([]).expect("query");
        while let Some(row) = rows.next().expect("row") {
            numbers.insert(
                (row.get(0).expect("site"), row.get(1).expect("player")),
                (
                    row.get(2).expect("h"),
                    row.get(3).expect("v"),
                    row.get(4).expect("vo"),
                    row.get(5).expect("p"),
                    row.get(6).expect("po"),
                ),
            );
        }
    }
    let mut opponents: BTreeMap<String, Vec<(String, String, i64)>> = BTreeMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT hs.hand_key, g.site, ph.player, ph.seat FROM player_hands ph JOIN hand_stats hs ON hs.id = ph.hand_id JOIN segments g ON g.id = hs.segment_id")
            .expect("prepare");
        let mut rows = stmt.query([]).expect("query");
        while let Some(row) = rows.next().expect("row") {
            opponents
                .entry(row.get(0).expect("key"))
                .or_default()
                .push((
                    row.get(1).expect("site"),
                    row.get(2).expect("player"),
                    row.get(3).expect("seat"),
                ));
        }
    }
    let is_fish = |key: &str| {
        let seats = &facts[key].vs_seats;
        opponents.get(key).is_some_and(|list| {
            list.iter().any(|(site, player, seat)| {
                seats.contains(&format!(" {seat} "))
                    && numbers
                        .get(&(site.clone(), player.clone()))
                        .is_some_and(|&(h, v, vo, _, _)| h >= 30 && v * 100 >= 40 * vo.max(1))
            })
        })
    };
    expect(
        &HandFilter {
            vs_types: strings(&["fish"]),
            ..HandFilter::default()
        },
        &|row| is_fish(&row.hand_key),
        "against a fish",
        false,
    );
    // A store from before version 23: the migration fills the columns from
    // the PHF as the import writes them, with no statistics rebuild.
    let bluffs = |conn: &Connection| {
        list_facts(conn)
            .into_iter()
            .map(|(key, facts)| (key, facts.bluff))
            .collect::<BTreeMap<_, _>>()
    };
    let imported = bluffs(&conn);
    assert!(
        imported.values().any(|b| *b != [0, 0]),
        "the corpus has bluffs"
    );
    store.close();
    conn.execute_batch(
        "DROP TABLE pool_player_results; ALTER TABLE hand_list DROP COLUMN line_sizes; ALTER TABLE recompute_list DROP COLUMN line_sizes; ALTER TABLE hand_list DROP COLUMN eff_stack_tenths; ALTER TABLE recompute_list DROP COLUMN eff_stack_tenths; DROP TABLE analysis_checker_rows; DROP INDEX hand_analysis_checker_idx;
         ALTER TABLE hand_analysis DROP COLUMN checker_version; ALTER TABLE hand_analysis DROP COLUMN checker_position;
         DROP TABLE deleted_hands; DROP TABLE range_presets; DROP TABLE node_lock_folders; DROP TABLE node_locks;
         ALTER TABLE hand_list DROP COLUMN hero_bluff; ALTER TABLE hand_list DROP COLUMN vs_bluff;
         ALTER TABLE recompute_list DROP COLUMN hero_bluff; ALTER TABLE recompute_list DROP COLUMN vs_bluff;",
    )
    .expect("back to 22");
    conn.pragma_update(None, "user_version", 22)
        .expect("version 22");
    let stats_version = |conn: &Connection| -> Option<String> {
        conn.query_row(
            "SELECT value FROM kv WHERE key = 'stats.version'",
            [],
            |r| r.get(0),
        )
        .ok()
    };
    let kept = stats_version(&conn);
    assert!(kept.is_some(), "the statistics were built");
    Store::open(&path).expect("migrated").close();
    assert_eq!(bluffs(&conn), imported);
    assert_eq!(stats_version(&conn), kept, "no statistics rebuild");
}
