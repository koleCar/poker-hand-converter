-- rail-store schema, version 32 (2026-11-30): daily exchange rates, so a
-- report over hands in more than one currency can show its money in one
-- (`fx.rs`).
--
-- - `fx_rates`: the European Central Bank's reference rate of `currency`
--   on `day` (`YYYY-MM-DD`, a TARGET business day), as millionths of a
--   unit of the currency per 1 EUR (Rail keeps money out of floats).
--   EUR itself has no rows (always 1). The app fills
--   it from the ECB's data API for the currencies its cash hands use.
-- - Local only, never synced. `IF NOT EXISTS`: the tests step older
--   stores back by version without knowing of this table.

CREATE TABLE IF NOT EXISTS fx_rates (
  currency TEXT NOT NULL,
  day      TEXT NOT NULL,
  per_eur_micro INTEGER NOT NULL CHECK (per_eur_micro > 0),
  PRIMARY KEY (currency, day)
) STRICT, WITHOUT ROWID;
