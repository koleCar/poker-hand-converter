//! The single writer: one thread owns the only write connection and takes
//! commands from a bounded channel. Every command is one transaction -
//! except import batches waiting together in the queue, which commit
//! together (see [`run`]'s grouping): each still in its own savepoint, so
//! each batch is stored whole or not at all, as before.
//!
//! SQLite allows one writer at a time anyway; owning it on one thread means
//! no `SQLITE_BUSY` between our own writers, a natural back-pressure point
//! for the import pipeline (a full channel blocks the producers, R1.6), and
//! one place where the invariant of R1.2 lives: **a file's read offset
//! advances in the same transaction as the hands read up to it** (see
//! [`apply_import`]).

use std::sync::mpsc::{self, Receiver, SyncSender};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, Transaction, params};

use crate::batch::{ImportBatch, ImportOutcome};
use crate::error::{Error, Result};
use crate::stats::Pending;

/// Commands waiting for the writer. Small: a command is a whole file's
/// batch, and a full queue should push back on the readers, not buffer
/// thousands of hands in memory.
pub const QUEUE_DEPTH: usize = 16;

/// At most this many import batches, waiting in the queue together, share
/// one transaction (R1.6)...
pub const GROUP_BATCHES: usize = 64;

/// ...and at most about this many hands: a live hand behind a group of
/// backfill batches waits for the group's commit (~35 ms at this size on an
/// M2 Pro), not more.
pub const GROUP_HANDS: usize = 2_000;

/// A group of batches sent with [`WriterHandle::queue`] (producers that do
/// not wait for their commits: the watcher's import threads during a
/// backfill) that found a second one already waiting keeps collecting for
/// up to this long from its first batch. A transaction rewrites every page
/// it touches - the indexes keyed by hand and the rollups' - however few
/// hands it holds, so fewer, larger groups write less (at 3 import threads
/// ~1 600 groups instead of ~3 200 per 100k hands; measured). A lone batch
/// (a hand being played), and any batch someone waits for
/// ([`WriterHandle::import`], [`WriterHandle::import_async`]: a large
/// read's pieces), commits at once.
pub const GROUP_LINGER: Duration = Duration::from_millis(5);

/// A write job: opens its transaction on the writer's connection, commits
/// it, and answers its caller.
type Job = Box<dyn FnOnce(&mut Connection) + Send>;

/// What the writer thread is asked to do.
enum Command {
    /// Store one read of one file (one transaction), and answer; `true`:
    /// sent with [`WriterHandle::queue`] (its group may linger).
    Import(Box<ImportBatch>, SyncSender<Result<ImportOutcome>>, bool),
    /// Any other write, as a closure that answers on its own channel.
    Write(Job),
}

/// A cloneable handle on the writer: what producers (the import pipeline,
/// the sync worker) hold. Every call blocks until its transaction has
/// committed (or failed).
#[derive(Clone)]
pub struct WriterHandle {
    sender: SyncSender<Command>,
}

impl std::fmt::Debug for WriterHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WriterHandle").finish_non_exhaustive()
    }
}

/// An import sent to the writer whose commit has not been waited for
/// ([`WriterHandle::import_async`]).
#[derive(Debug)]
pub struct PendingImport {
    answer: Receiver<Result<ImportOutcome>>,
}

impl PendingImport {
    /// Wait for the batch's commit (or its failure).
    pub fn wait(self) -> Result<ImportOutcome> {
        self.answer.recv().map_err(|_| Error::WriterGone)?
    }
}

impl WriterHandle {
    /// Commit one batch: the file's new state, its new hands (each queued in
    /// `outbox`), its refusals and its registry record, in one transaction.
    pub fn import(&self, batch: ImportBatch) -> Result<ImportOutcome> {
        self.import_async(batch)?.wait()
    }

    /// Queue one batch and return without waiting for its commit; blocks
    /// only while the writer's queue is full. Batches from one thread are
    /// applied in the order they were sent, so consecutive reads of one file
    /// can be queued back to back: each one's `from_offset` is the previous
    /// one's `to_offset`, and if one fails (say [`Error::OffsetMismatch`]),
    /// the ones after it fail the offset check too and store nothing.
    pub fn import_async(&self, batch: ImportBatch) -> Result<PendingImport> {
        self.send_import(batch, false)
    }

    /// [`WriterHandle::import_async`] for a producer that goes on with other
    /// work and leaves the wait to someone else (the watcher's committer):
    /// the writer may hold the batch's group open for [`GROUP_LINGER`] to
    /// commit it together with the batches the other producers send.
    pub fn queue(&self, batch: ImportBatch) -> Result<PendingImport> {
        self.send_import(batch, true)
    }

    fn send_import(&self, batch: ImportBatch, linger: bool) -> Result<PendingImport> {
        let (reply, answer) = mpsc::sync_channel(1);
        self.sender
            .send(Command::Import(Box::new(batch), reply, linger))
            .map_err(|_| Error::WriterGone)?;
        Ok(PendingImport { answer })
    }

    /// Run `job` in a transaction on the writer thread and return what it
    /// returns. The transaction commits when `job` returns `Ok`.
    pub fn write<T, F>(&self, job: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>) -> Result<T> + Send + 'static,
    {
        let (reply, answer) = mpsc::sync_channel(1);
        let job: Job = Box::new(move |conn| {
            let _ = reply.send(in_transaction(conn, job));
        });
        self.sender
            .send(Command::Write(job))
            .map_err(|_| Error::WriterGone)?;
        answer.recv().map_err(|_| Error::WriterGone)?
    }
}

/// The writer thread and the handle that feeds it.
pub(crate) struct Writer {
    handle: Option<WriterHandle>,
    thread: Option<JoinHandle<()>>,
}

impl std::fmt::Debug for Writer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Writer").finish_non_exhaustive()
    }
}

impl Writer {
    /// Start the writer thread on `conn` (already configured and migrated).
    pub(crate) fn start(conn: Connection) -> Result<Self> {
        let (sender, receiver) = mpsc::sync_channel(QUEUE_DEPTH);
        let thread = thread::Builder::new()
            .name("rail-store-writer".to_owned())
            .spawn(move || run(conn, &receiver))
            .map_err(|source| Error::Io {
                path: "rail-store-writer".into(),
                source,
            })?;
        Ok(Self {
            handle: Some(WriterHandle { sender }),
            thread: Some(thread),
        })
    }

    pub(crate) fn handle(&self) -> Result<&WriterHandle> {
        self.handle.as_ref().ok_or(Error::WriterGone)
    }

    /// Close the channel and wait for the queued commands to finish.
    pub(crate) fn shutdown(&mut self) {
        self.handle = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// An import waiting for its commit.
type Queued = (Box<ImportBatch>, SyncSender<Result<ImportOutcome>>);

/// The writer's loop. Import batches that are waiting in the queue together
/// (a backfill: several workers, or one worker's consecutive pieces of a
/// large file) are committed in **one transaction**, up to
/// [`GROUP_BATCHES`] batches or about [`GROUP_HANDS`] hands: one commit
/// instead of many, and the index and counter pages they share written
/// once. Each batch still runs in its own savepoint: one that fails (a
/// stale offset) is rolled back alone and answered with its error, the
/// others commit. A crash before the commit loses the whole group, and
/// with it every offset of the group - so R1.2's invariant (an offset moves
/// with exactly the hands read up to it) holds per batch as before. A group
/// of [`WriterHandle::queue`]d batches that found a second one waiting
/// collects for up to [`GROUP_LINGER`].
fn run(mut conn: Connection, commands: &Receiver<Command>) {
    // Ends when every handle is dropped.
    let mut next = commands.recv().ok();
    while let Some(command) = next.take() {
        match command {
            Command::Import(batch, reply, queued) => {
                let mut hands = batch.hands.len() + batch.aof.len();
                let mut group: Vec<Queued> = vec![(batch, reply)];
                // Nobody waits for any batch of the group yet.
                let mut linger = queued;
                let until = Instant::now() + GROUP_LINGER;
                while group.len() < GROUP_BATCHES && hands < GROUP_HANDS {
                    let left = until.saturating_duration_since(Instant::now());
                    let received = if group.len() < 2 || !linger || left.is_zero() {
                        commands.try_recv().ok()
                    } else {
                        commands.recv_timeout(left).ok()
                    };
                    match received {
                        Some(Command::Import(batch, reply, queued)) => {
                            hands += batch.hands.len() + batch.aof.len();
                            group.push((batch, reply));
                            linger &= queued;
                        }
                        Some(other) => {
                            next = Some(other);
                            break;
                        }
                        None => break,
                    }
                }
                commit_group(&mut conn, group);
            }
            Command::Write(job) => job(&mut conn),
        }
        if next.is_none() {
            next = commands.recv().ok();
        }
    }
    // Leave the WAL small for the next start (best effort).
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
}

/// Apply `group` in one transaction, each batch in a savepoint, and answer
/// every sender once the transaction has committed (or failed: then every
/// batch is answered with the error, none is stored).
fn commit_group(conn: &mut Connection, group: Vec<Queued>) {
    let mut results: Vec<Result<ImportOutcome>> = Vec::with_capacity(group.len());
    let committed = (|| -> Result<()> {
        let mut tx = conn.transaction()?;
        // The group's rollup increments (R2.3): each batch's are taken once
        // its savepoint commits, and added once, before the commit.
        let mut stats = Pending::new(&tx)?;
        for (batch, _) in &group {
            let savepoint = tx.savepoint()?;
            let mut batch_stats = stats.child();
            match apply_import_into(&savepoint, batch, &mut batch_stats) {
                Ok(outcome) => {
                    savepoint.commit()?;
                    stats.merge(batch_stats);
                    results.push(Ok(outcome));
                }
                // Dropping the savepoint rolls this batch back alone.
                Err(error) => results.push(Err(error)),
            }
        }
        stats.flush(&tx)?;
        tx.commit()?;
        Ok(())
    })();
    match committed {
        Ok(()) => {
            for ((_, reply), result) in group.into_iter().zip(results) {
                let _ = reply.send(result);
            }
        }
        Err(error) => {
            let text = error.to_string();
            for (_, reply) in group {
                let _ = reply.send(Err(Error::Commit(text.clone())));
            }
        }
    }
}

/// Run `f` in a transaction: commit on `Ok`, roll back (by drop) on `Err`.
fn in_transaction<T>(
    conn: &mut Connection,
    f: impl FnOnce(&Transaction<'_>) -> Result<T>,
) -> Result<T> {
    let tx = conn.transaction()?;
    let value = f(&tx)?;
    tx.commit()?;
    Ok(value)
}

fn to_i64(value: u64, what: &'static str) -> Result<i64> {
    i64::try_from(value).map_err(|_| Error::OutOfRange(what))
}

/// One batch, inside the caller's transaction:
///
/// 1. the stored offset must be where the batch's read started (or the
///    read started at 0), else [`Error::OffsetMismatch`] and nothing is
///    written;
/// 2. the file's row gets its new offset, size, mtime, encoding, site and
///    error;
/// 3. each hand is inserted unless its `hand_key` is already stored, and a
///    newly inserted hand enters `outbox`, and its seat rows, EV row (or EV
///    queue entry) and rollup increments are written (R2.3, `stats`; a
///    duplicate adds nothing);
/// 4. each All-in or Fold hand (store version 35) goes to `aof_hands` and
///    `aof_decisions` unless its `hand_key` is stored there already, a new
///    one queued in `aof_outbox` (store version 36) - not to `hands`,
///    `outbox` or the statistics, and without a look at
///    `deleted_hands` (an AF hand moved out of `hands` left its key there);
/// 5. refusals go to `quarantine` (one row per file and fingerprint,
///    refreshed on a re-read);
/// 6. a registry record is inserted, or its `count` bumped.
///
/// Because all six happen in one transaction, a crash leaves either the
/// old offset and none of this batch's rows, or the new offset and all of
/// them. Along with them the folder counters of version 4 move
/// (`files.hands`, `source_days`; `quarantine` and `source_totals` by
/// triggers).
///
/// `tx` is the open transaction (or a savepoint in one) the caller commits.
pub fn apply_import(tx: &Connection, batch: &ImportBatch) -> Result<ImportOutcome> {
    let mut stats = Pending::new(tx)?;
    let outcome = apply_import_into(tx, batch, &mut stats)?;
    stats.flush(tx)?;
    Ok(outcome)
}

/// [`apply_import`] with the rollup increments left in `stats`, for the
/// caller to add (a group's, once per transaction).
fn apply_import_into(
    tx: &Connection,
    batch: &ImportBatch,
    stats: &mut Pending,
) -> Result<ImportOutcome> {
    let now = crate::time::now_ms();
    let file = &batch.file;

    let stored: Option<i64> = tx
        .query_row(
            "SELECT read_offset FROM files WHERE path = ?1",
            [&file.path],
            |row| row.get(0),
        )
        .optional()?;
    let stored = u64::try_from(stored.unwrap_or(0)).map_err(|_| Error::OutOfRange("offset"))?;
    if file.from_offset != 0 && file.from_offset != stored {
        return Err(Error::OffsetMismatch {
            path: file.path.clone(),
            stored,
            batch_from: file.from_offset,
        });
    }

    let (file_id, source_id): (i64, Option<i64>) = tx
        .prepare_cached(
            "INSERT INTO files (path, source_id, size, mtime, read_offset, encoding, site,
                                last_error, first_seen, last_import_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
             ON CONFLICT (path) DO UPDATE SET
               source_id      = coalesce(excluded.source_id, files.source_id),
               size           = excluded.size,
               mtime          = excluded.mtime,
               read_offset    = excluded.read_offset,
               encoding       = coalesce(excluded.encoding, files.encoding),
               site           = coalesce(excluded.site, files.site),
               last_error     = excluded.last_error,
               last_import_at = excluded.last_import_at
             RETURNING id, source_id",
        )?
        .query_row(
            params![
                file.path,
                file.source_id,
                to_i64(file.size, "file size")?,
                file.mtime_ms,
                to_i64(file.to_offset, "offset")?,
                file.encoding,
                file.site,
                file.last_error,
                now,
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;

    let mut outcome = ImportOutcome {
        file_id,
        ..ImportOutcome::default()
    };

    let mut insert_hand = tx.prepare_cached(
        "INSERT INTO hands (hand_key, site, site_hand_id, played_at, game_format, variant,
                            limit_type, currency, small_blind, big_blind, ante, table_name,
                            max_seats, hero_seat, hero_name, schema_version, parser_id,
                            parser_version, phf, phf_size, file_id, imported_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                 ?18, ?19, ?20, ?21, ?22)
         ON CONFLICT (hand_key) DO NOTHING",
    )?;
    let mut enqueue = tx.prepare_cached(
        "INSERT INTO outbox (hand_key, enqueued_at, next_attempt_at, played_at)
         VALUES (?1, ?2, ?2, ?3)
         ON CONFLICT (hand_key) DO NOTHING",
    )?;
    // (Store version 26) A hand the user deleted is not stored again.
    let mut deleted = tx.prepare_cached("SELECT 1 FROM deleted_hands WHERE hand_key = ?1")?;
    for hand in &batch.hands {
        if deleted.exists([&hand.hand_key])? {
            outcome.duplicates += 1;
            continue;
        }
        let inserted = insert_hand.execute(params![
            hand.hand_key,
            hand.site,
            hand.site_hand_id,
            hand.played_at,
            hand.game_format,
            hand.variant,
            hand.limit_type,
            hand.currency,
            hand.small_blind,
            hand.big_blind,
            hand.ante,
            hand.table_name,
            hand.max_seats,
            hand.hero_seat,
            hand.hero_name,
            hand.schema_version,
            hand.parser_id,
            hand.parser_version,
            hand.phf_zstd,
            to_i64(hand.phf_size, "PHF size")?,
            file_id,
            now,
        ])?;
        if inserted == 1 {
            enqueue.execute(params![hand.hand_key, now, hand.played_at])?;
            stats.add_hand(tx, &hand.hand_key, &hand.stats)?;
            outcome.inserted += 1;
        } else {
            outcome.duplicates += 1;
        }
    }
    if outcome.inserted > 0 {
        tx.prepare_cached("UPDATE files SET hands = hands + ?2 WHERE id = ?1")?
            .execute(params![file_id, outcome.inserted])?;
        if let Some(source_id) = source_id {
            tx.prepare_cached(
                "INSERT INTO source_days (source_id, day, hands)
                 VALUES (?1, date(?2 / 1000, 'unixepoch', 'localtime'), ?3)
                 ON CONFLICT (source_id, day) DO UPDATE SET hands = hands + excluded.hands",
            )?
            .execute(params![source_id, now, outcome.inserted])?;
        }
    }

    for hand in &batch.aof {
        if crate::aof::insert(tx, hand, Some(file_id), now, crate::aof::Arrival::Local)? {
            outcome.aof_inserted += 1;
        } else {
            outcome.aof_duplicates += 1;
        }
    }

    let read_from = to_i64(file.from_offset, "offset")?;
    let mut quarantine = tx.prepare_cached(
        "INSERT INTO quarantine (file_id, read_offset, chunk_index, fingerprint, stage, reason,
                                 message, detected_site, detection_permille, parser_version,
                                 raw_text, first_seen, last_seen)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)
         ON CONFLICT (file_id, fingerprint) DO UPDATE SET
           read_offset        = excluded.read_offset,
           chunk_index        = excluded.chunk_index,
           stage              = excluded.stage,
           reason             = excluded.reason,
           message            = excluded.message,
           detected_site      = excluded.detected_site,
           detection_permille = excluded.detection_permille,
           parser_version     = excluded.parser_version,
           last_seen          = excluded.last_seen",
    )?;
    for refusal in &batch.refusals {
        quarantine.execute(params![
            file_id,
            read_from,
            refusal.chunk_index,
            refusal.fingerprint,
            refusal.stage,
            refusal.reason,
            refusal.message,
            refusal.detected_site,
            refusal.detection_permille,
            refusal.parser_version,
            refusal.raw_text,
            now,
        ])?;
        outcome.quarantined += 1;
    }

    if let Some(record) = &batch.unrecognized {
        tx.prepare_cached(
            "INSERT INTO unsupported (fingerprint, header_sample, guessed_site, confidence,
                                      guess_basis, shape, file_path, encoding, count,
                                      first_seen, last_seen)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?9)
             ON CONFLICT (fingerprint) DO UPDATE SET
               count         = unsupported.count + 1,
               header_sample = excluded.header_sample,
               guessed_site  = excluded.guessed_site,
               confidence    = excluded.confidence,
               guess_basis   = excluded.guess_basis,
               file_path     = excluded.file_path,
               encoding      = excluded.encoding,
               last_seen     = excluded.last_seen",
        )?
        .execute(params![
            record.fingerprint,
            record.header_sample,
            record.guessed_site,
            record.confidence,
            record.guess_basis,
            record.shape,
            file.path,
            file.encoding.as_deref().unwrap_or(""),
            now,
        ])?;
        outcome.unrecognized = true;
    }

    Ok(outcome)
}
