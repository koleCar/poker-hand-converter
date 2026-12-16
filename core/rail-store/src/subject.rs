//! An opponent's own hands (2026-12-15, the owner: the Players screen's
//! "Hands" opens the player's hands, and every Hands filter - their VPIP,
//! their 3-bet, what they made on the turn - applies to them).
//!
//! `hand_list` holds the hero's side of each hand only. `subject_list`
//! (schema 38) holds the same row for an opponent's hands as if the opponent
//! had been the hero: each hand's PHF is read back, the opponent's seat is
//! marked hero, and the import's own list row is built from it
//! ([`crate::batch::PreparedStats::from_phf`],
//! [`crate::recompute::list_values`]). A filter with a `subject`
//! (`hand_list::HandFilter::subject`) reads those rows in place of
//! `hand_list`, so every clause of the list works unchanged.
//!
//! The rows are derived on demand ([`ensure`], on the writer) when a player
//! is opened and kept for the [`KEEP`] players opened last; they are written
//! again when the player's hands change (an import, a deletion) or the
//! statistics version moves ([`is_current`]).
//!
//! The opponents are those of `player_hands`: villains of rooms with real
//! screen names (R2.7c). Their cards are known only where they showed them.

use rail_core::phf::PhfHand;
use rail_stats::STATS_VERSION;
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, params, params_from_iter};

use crate::batch::{PreparedStats, decompress_phf};
use crate::error::{Error, Result};
use crate::recompute::{LIST_COLUMNS, list_values};

/// The players whose rows are kept (the ones opened last).
pub const KEEP: i64 = 12;

/// Bumped when the rows' derivation here changes, so stored rows are
/// written again.
const SUBJECT_VERSION: &str = "subject/1";

/// What `subject_built.stats_version` holds for rows derived now.
fn stamp() -> String {
    format!("{STATS_VERSION} {SUBJECT_VERSION}")
}

/// The player's hands in the store now: their `player_hands` entries in the
/// room.
fn hands_now(conn: &Connection, site: &str, player: &str) -> Result<i64> {
    Ok(conn
        .prepare_cached(
            "SELECT count(*) FROM player_hands ph
             CROSS JOIN hand_stats hs ON hs.id = ph.hand_id
             CROSS JOIN segments g ON g.id = hs.segment_id
             WHERE ph.player = ?2 AND g.site = ?1",
        )?
        .query_row(params![site, player], |row| row.get(0))?)
}

/// Whether the player's rows are written and still match their hands.
pub fn is_current(conn: &Connection, site: &str, player: &str) -> Result<bool> {
    let built: Option<(i64, String)> = conn
        .prepare_cached(
            "SELECT hands, stats_version FROM subject_built WHERE site = ?1 AND player = ?2",
        )?
        .query_row(params![site, player], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    Ok(match built {
        None => false,
        Some((hands, version)) => version == stamp() && hands == hands_now(conn, site, player)?,
    })
}

/// Write the player's rows unless they are current; `true` when written.
/// Runs on the writer (`WriterHandle::write`), in its transaction.
pub fn ensure(conn: &Connection, site: &str, player: &str, now_ms: i64) -> Result<bool> {
    if is_current(conn, site, player)? {
        return Ok(false);
    }
    build(conn, site, player, now_ms)?;
    Ok(true)
}

/// Drop every player's rows (a rows job rewrote the list): each is written
/// again when the player is next opened.
pub fn forget_all(conn: &Connection) -> Result<()> {
    conn.execute_batch("DELETE FROM subject_list; DELETE FROM subject_built;")?;
    Ok(())
}

/// The list row of `hand` seen from `seat`, `None` when the seat is not in
/// the hand or keeps no statistics row.
pub fn subject_row(
    mut hand: PhfHand,
    seat: u32,
    hand_key: &str,
    segment_id: i64,
) -> Result<Option<Vec<Value>>> {
    if !hand.players.iter().any(|p| p.seat == seat) {
        return Ok(None);
    }
    for p in &mut hand.players {
        p.is_hero = p.seat == seat;
    }
    let stats = PreparedStats::from_phf(&hand);
    if !stats.rows.iter().any(|row| row.row.seat.is_hero) {
        return Ok(None);
    }
    list_values(hand_key, &stats, segment_id).map(Some)
}

fn build(conn: &Connection, site: &str, player: &str, now_ms: i64) -> Result<()> {
    conn.execute(
        "DELETE FROM subject_list WHERE site = ?1 AND player = ?2",
        params![site, player],
    )?;
    let insert = format!(
        "INSERT OR REPLACE INTO subject_list (site, player, {}) VALUES (?1, ?2, {})",
        LIST_COLUMNS.join(", "),
        (3..3 + LIST_COLUMNS.len())
            .map(|i| format!("?{i}"))
            .collect::<Vec<_>>()
            .join(", ")
    );
    let mut write = conn.prepare(&insert)?;
    let mut read = conn.prepare(
        "SELECT ph.seat, hs.hand_key, hs.segment_id, h.phf, h.phf_size FROM player_hands ph
         CROSS JOIN hand_stats hs ON hs.id = ph.hand_id
         CROSS JOIN segments g ON g.id = hs.segment_id
         CROSS JOIN hands h ON h.hand_key = hs.hand_key
         WHERE ph.player = ?2 AND g.site = ?1",
    )?;
    let mut rows = read.query(params![site, player])?;
    let mut hands: i64 = 0;
    while let Some(row) = rows.next()? {
        hands += 1;
        let seat: u32 = row.get(0)?;
        let hand_key: String = row.get(1)?;
        let segment_id: i64 = row.get(2)?;
        let blob: Vec<u8> = row.get(3)?;
        let size =
            u64::try_from(row.get::<_, i64>(4)?).map_err(|_| Error::OutOfRange("PHF size"))?;
        let Some(hand) = decompress_phf(&blob, size)
            .ok()
            .and_then(|json| serde_json::from_str::<PhfHand>(&json).ok())
        else {
            log::warn!("{player}'s hand {hand_key}: the PHF could not be read; left out");
            continue;
        };
        let Some(values) = subject_row(hand, seat, &hand_key, segment_id)? else {
            continue;
        };
        let mut all = Vec::with_capacity(values.len() + 2);
        all.push(Value::Text(site.to_owned()));
        all.push(Value::Text(player.to_owned()));
        all.extend(values);
        write.execute(params_from_iter(all.iter()))?;
    }
    conn.execute(
        "INSERT OR REPLACE INTO subject_built (site, player, hands, stats_version, built_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![site, player, hands, stamp(), now_ms],
    )?;
    // Only the players opened last keep their rows.
    conn.execute(
        "DELETE FROM subject_list WHERE (site, player) IN (
           SELECT site, player FROM subject_built ORDER BY built_at DESC LIMIT -1 OFFSET ?1)",
        [KEEP],
    )?;
    conn.execute(
        "DELETE FROM subject_built WHERE (site, player) IN (
           SELECT site, player FROM subject_built ORDER BY built_at DESC LIMIT -1 OFFSET ?1)",
        [KEEP],
    )?;
    Ok(())
}

impl crate::read::Reader {
    /// Whether the player's own rows are written and current ([`is_current`]):
    /// the list can be read without the writer.
    pub fn subject_current(&self, site: &str, player: &str) -> Result<bool> {
        self.with(|conn| is_current(conn, site, player))
    }
}
