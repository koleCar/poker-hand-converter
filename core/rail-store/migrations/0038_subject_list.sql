-- rail-store schema, version 38 (2026-12-15, the owner's "a player's own
-- hands"): an opponent's hands seen from their seat.
--
-- The Players screen's "Hands" opens the opponent's hands with every Hands
-- filter applied to them (their position, their VPIP or 3-bet, what they
-- made on the turn), not to the hero. `hand_list` holds the hero's side
-- only, so `subject_list` holds the same row per hand, written as if the
-- opponent were the hero (`rail_store::subject`): the import's own list row
-- (`recompute::list_values`) of the hand's PHF with the opponent's seat
-- marked hero. `hand_list::source` reads it in place of `hand_list` for a
-- filter with a `subject`, so every clause is the list's own.
--
-- Derived and disposable: written on demand when a player is opened, for
-- the few players opened lately (`subject::KEEP`), and written again when
-- their hands change or the statistics version moves (`subject_built`).

CREATE TABLE IF NOT EXISTS subject_list (
  site                 TEXT    NOT NULL,
  player               TEXT    NOT NULL,
  played_at            TEXT    NOT NULL,
  hand_key             TEXT    NOT NULL,
  site_hand_id         TEXT    NOT NULL,
  segment_id           INTEGER NOT NULL,
  hero_position        TEXT,
  hero_cards           TEXT,
  hero_net             INTEGER,
  hero_net_bb_milli    INTEGER,
  hero_stack_bb_tenths INTEGER,
  board                TEXT    NOT NULL,
  all_in               INTEGER NOT NULL,
  showdown             INTEGER NOT NULL,
  pot_type             TEXT    NOT NULL,
  currency_symbol      TEXT    NOT NULL,
  kind                 INTEGER NOT NULL DEFAULT 0,
  hero_wtsd            INTEGER NOT NULL DEFAULT 0,
  currency             TEXT    NOT NULL DEFAULT '',
  minor_units          INTEGER NOT NULL DEFAULT 0,
  hero_acts            INTEGER NOT NULL DEFAULT 0,
  open_tenths          INTEGER,
  flop_bet_pct         INTEGER,
  turn_bet_pct         INTEGER,
  river_bet_pct        INTEGER,
  flop_made            INTEGER,
  turn_made            INTEGER,
  river_made           INTEGER,
  flop_kicker          INTEGER,
  turn_kicker          INTEGER,
  river_kicker         INTEGER,
  flop_draws           INTEGER NOT NULL DEFAULT 0,
  turn_draws           INTEGER NOT NULL DEFAULT 0,
  players_flop         INTEGER NOT NULL DEFAULT 0,
  hero_ip              INTEGER,
  vs_seats             TEXT    NOT NULL DEFAULT '',
  vs_positions         TEXT    NOT NULL DEFAULT '',
  buy_in_cents         INTEGER,
  bounty               INTEGER NOT NULL DEFAULT 0,
  tour_level           INTEGER,
  hero_bluff           INTEGER NOT NULL DEFAULT 0,
  vs_bluff             INTEGER NOT NULL DEFAULT 0,
  eff_stack_tenths     INTEGER,
  PRIMARY KEY (site, player, played_at, hand_key)
) STRICT, WITHOUT ROWID;

-- What each player's rows were written from: their hands then and the
-- statistics version, so a changed library writes them again.
CREATE TABLE IF NOT EXISTS subject_built (
  site          TEXT    NOT NULL,
  player        TEXT    NOT NULL,
  hands         INTEGER NOT NULL,
  stats_version TEXT    NOT NULL,
  built_at      INTEGER NOT NULL,
  PRIMARY KEY (site, player)
) STRICT, WITHOUT ROWID;
