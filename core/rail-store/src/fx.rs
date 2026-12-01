//! Money across currencies (2026-11-30, the owner: "money ne radi" on a
//! month of USD hands with a few EUR ones).
//!
//! A report whose cash hands are in more than one currency used to withhold
//! its money (big blinds only). Now it converts every hand's money into one
//! currency at the European Central Bank's reference rate of the hand's day,
//! as PokerTracker and Hold'em Manager do:
//!
//! - **The rates** (`fx_rates`, migration 32): units of a currency per 1 EUR
//!   per TARGET business day, filled by the app from the ECB's data API
//!   ([`Reader::fx_needs`] says what to fetch, [`put_rates`] keeps it). A
//!   day without a rate (a weekend, a holiday) takes the latest rate before
//!   it; a day before the first rate, the first one.
//! - **The plan** ([`plan`]): which currencies a report's hands use, read
//!   from the rollups' days (cheap, and the same for every pass of one
//!   report, so the graph, the totals and the breakdowns agree). One
//!   currency, or chips: no plan, nothing changes. More than one: the
//!   target is USD when the hands use it, else EUR, else the first by code;
//!   a currency without rates leaves the report as it was (big blinds
//!   only).
//! - **The conversion** ([`Fx::factor`]): a hand's money in minor units
//!   times (target per EUR / currency per EUR) times the minor units' ratio,
//!   in integers (rates in millionths, Rail's money is never a float),
//!   rounded half away from zero per hand (per rollup day for the
//!   rollups). Big blinds are never converted.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::ops::Bound;
use std::sync::Arc;

use rusqlite::{Connection, OptionalExtension, params};

use crate::error::Result;
use crate::hand_list::segments;
use crate::read::Reader;
use crate::writer::WriterHandle;

/// The base of the ECB's rates.
pub const EUR: &str = "EUR";

/// One reference rate: units of `currency` per 1 EUR on `day`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rate {
    pub currency: String,
    /// `YYYY-MM-DD`.
    pub day: String,
    /// Millionths of a unit of `currency` per 1 EUR (`1.0975` is
    /// `1_097_500`).
    pub per_eur_micro: i64,
}

/// Millionths per unit.
const MICRO: i64 = 1_000_000;

/// A decimal rate (`1.0975`, `160.25`) in millionths, without a float;
/// digits past the sixth decimal are dropped. `None` for anything else.
#[must_use]
pub fn parse_micro(text: &str) -> Option<i64> {
    let (whole, fraction) = text.trim().split_once('.').unwrap_or((text.trim(), ""));
    if whole.is_empty() && fraction.is_empty() {
        return None;
    }
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || !digits(fraction) {
        return None;
    }
    let whole: i64 = if whole.is_empty() {
        0
    } else {
        whole.parse().ok()?
    };
    let mut micro: i64 = 0;
    for byte in fraction.bytes().chain(std::iter::repeat(b'0')).take(6) {
        micro = micro * 10 + i64::from(byte - b'0');
    }
    whole.checked_mul(MICRO)?.checked_add(micro)
}

/// A conversion factor, as an exact fraction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Factor {
    num: i128,
    den: i128,
}

impl Factor {
    pub const ONE: Self = Self { num: 1, den: 1 };

    /// `value` times the factor, rounded half away from zero.
    #[must_use]
    pub fn apply(self, value: i64) -> i64 {
        if self.num == self.den {
            return value;
        }
        let n = i128::from(value) * self.num;
        let half = self.den / 2;
        let q = if n >= 0 {
            (n + half) / self.den
        } else {
            -((-n + half) / self.den)
        };
        i64::try_from(q).unwrap_or(if q < 0 { i64::MIN } else { i64::MAX })
    }
}

/// A currency the app should fetch rates for: from `start` on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FxNeed {
    pub currency: String,
    /// `YYYY-MM-DD`: the day after the last stored rate, or the start of
    /// the year of the currency's first hand when none is stored.
    pub start: String,
}

/// A report's conversion into one currency (see the module header).
#[derive(Debug, Clone, PartialEq)]
pub struct Fx {
    /// The currency the money is shown in (`USD`).
    pub target: String,
    pub symbol: String,
    /// Minor units per unit of the target (100 for cents).
    pub minor_units: i64,
    /// Cash segments: their currency and its minor units.
    segments: HashMap<i64, (String, i64)>,
    /// Millionths per EUR by currency, then day.
    rates: HashMap<String, BTreeMap<String, i64>>,
}

impl Fx {
    /// Units of `currency` per 1 EUR on `day` (the latest rate on or before
    /// it, else the first one).
    fn per_eur(&self, currency: &str, day: &str) -> Option<i64> {
        if currency == EUR {
            return Some(MICRO);
        }
        let days = self.rates.get(currency)?;
        days.range::<str, _>((Bound::Unbounded, Bound::Included(day)))
            .next_back()
            .or_else(|| days.iter().next())
            .map(|(_, rate)| *rate)
    }

    /// What one minor unit of `currency` (`minor_units` per unit) is in the
    /// target's minor units on `day`.
    pub fn factor(&self, currency: &str, minor_units: i64, day: &str) -> Option<Factor> {
        if currency == self.target && minor_units == self.minor_units {
            return Some(Factor::ONE);
        }
        let from = self.per_eur(currency, day)?;
        let to = self.per_eur(&self.target, day)?;
        let den = i128::from(from) * i128::from(minor_units.max(1));
        (den > 0).then(|| Factor {
            num: i128::from(to) * i128::from(self.minor_units),
            den,
        })
    }

    /// [`Fx::factor`] of a cash segment's money; `None` for a segment that
    /// is not converted (chips, unknown).
    pub fn segment_factor(&self, segment_id: i64, played_at: &str) -> Option<Factor> {
        let (currency, minor) = self.segments.get(&segment_id)?;
        self.factor(currency, *minor, day_of(played_at))
    }
}

/// The day of an ISO instant (`2026-11-23T19:37:47.000Z` -> `2026-11-23`);
/// a rollup's day as it is.
fn day_of(played_at: &str) -> &str {
    played_at.get(..10).unwrap_or(played_at)
}

/// A stake's currency (`USD:200` -> `USD`); `None` for chips.
fn stake_currency(stake: &str) -> Option<&str> {
    stake.split_once(':').map(|(code, _)| code)
}

/// The conversion of a report over `segment_ids` (`None`: every one) and
/// the date range `from`..`to` (ISO instants), or `None` when its hands
/// are in one currency, mix chips with cash, or use a currency without
/// rates.
pub(crate) fn plan(
    conn: &Connection,
    segment_ids: Option<&[i64]>,
    from: Option<&str>,
    to: Option<&str>,
) -> Result<Option<Arc<Fx>>> {
    let all = segments(conn)?;
    // The segments with hands on the range's days (whole days: a currency
    // only on the edge days' other hours still counts, the same for every
    // pass).
    let mut stmt = conn.prepare_cached(
        "SELECT DISTINCT segment_id FROM hero_rollups WHERE day >= ?1 AND day <= ?2",
    )?;
    let lo = from.map_or("", day_of);
    let hi = to.map_or("9999-12-31", day_of);
    let present: Vec<i64> = stmt
        .query_map(params![lo, hi], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let mut cash: HashMap<i64, String> = HashMap::new();
    let mut codes: BTreeSet<String> = BTreeSet::new();
    for id in present {
        if segment_ids.is_some_and(|ids| !ids.contains(&id)) {
            continue;
        }
        let Some(dims) = all.get(&id) else {
            continue;
        };
        match stake_currency(&dims.stake) {
            Some(code) if dims.format == "cash" => {
                codes.insert(code.to_owned());
                cash.insert(id, code.to_owned());
            }
            // Chips beside cash: no money at all (the units' refusal).
            _ => return Ok(None),
        }
    }
    if codes.len() < 2 {
        return Ok(None);
    }
    let target = ["USD", EUR]
        .into_iter()
        .find(|code| codes.contains(*code))
        .map_or_else(
            || codes.iter().next().cloned().unwrap_or_default(),
            str::to_owned,
        );
    let mut rates: HashMap<String, BTreeMap<String, i64>> = HashMap::new();
    let mut units: HashMap<String, (String, i64)> = HashMap::new();
    let mut rate_stmt =
        conn.prepare_cached("SELECT day, per_eur_micro FROM fx_rates WHERE currency = ?1")?;
    let mut unit_stmt = conn.prepare_cached(
        "SELECT currency_symbol, minor_units FROM hand_list WHERE currency = ?1 LIMIT 1",
    )?;
    for code in &codes {
        if code != EUR {
            let days: BTreeMap<String, i64> = rate_stmt
                .query_map([code], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            if days.is_empty() {
                return Ok(None);
            }
            rates.insert(code.clone(), days);
        }
        let found: Option<(String, i64)> = unit_stmt
            .query_row([code], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()?;
        units.insert(code.clone(), found.unwrap_or_else(|| (code.clone(), 100)));
    }
    let (symbol, minor_units) = units.get(&target).cloned().unwrap_or((target.clone(), 100));
    let segments = cash
        .into_iter()
        .map(|(id, code)| {
            let minor = units.get(&code).map_or(100, |(_, minor)| *minor);
            (id, (code, minor))
        })
        .collect();
    Ok(Some(Arc::new(Fx {
        target,
        symbol,
        minor_units,
        segments,
        rates,
    })))
}

/// Keep `rates` (a day already stored takes the new rate).
pub fn put_rates(conn: &Connection, rates: &[Rate]) -> Result<usize> {
    let mut stmt = conn.prepare_cached(
        "INSERT INTO fx_rates (currency, day, per_eur_micro) VALUES (?1, ?2, ?3)
         ON CONFLICT (currency, day) DO UPDATE SET per_eur_micro = excluded.per_eur_micro",
    )?;
    let mut written = 0;
    for rate in rates {
        if rate.per_eur_micro > 0 && rate.currency != EUR {
            written += stmt.execute(params![rate.currency, rate.day, rate.per_eur_micro])?;
        }
    }
    Ok(written)
}

/// The currencies of the cash hands (but EUR) and where their rates should
/// start (see [`FxNeed`]).
pub(crate) fn needs(conn: &Connection) -> Result<Vec<FxNeed>> {
    let all = segments(conn)?;
    let mut stmt = conn.prepare_cached(
        "SELECT segment_id, min(day) FROM hero_rollups WHERE day > '' GROUP BY segment_id",
    )?;
    let mut first: BTreeMap<String, String> = BTreeMap::new();
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (id, day) = row?;
        let Some(dims) = all.get(&id) else {
            continue;
        };
        let Some(code) = stake_currency(&dims.stake).filter(|_| dims.format == "cash") else {
            continue;
        };
        if code == EUR {
            continue;
        }
        let entry = first.entry(code.to_owned()).or_insert_with(|| day.clone());
        if day < *entry {
            *entry = day;
        }
    }
    let mut last_stmt = conn.prepare_cached("SELECT max(day) FROM fx_rates WHERE currency = ?1")?;
    let mut out = Vec::new();
    for (currency, first_day) in first {
        let last: Option<String> = last_stmt.query_row([&currency], |row| row.get(0))?;
        let start = match last {
            Some(last) => last,
            None => format!("{}-01-01", first_day.get(..4).unwrap_or("2000")),
        };
        out.push(FxNeed { currency, start });
    }
    Ok(out)
}

impl WriterHandle {
    /// Keep `rates` ([`put_rates`]); how many rows were written.
    pub fn put_fx_rates(&self, rates: Vec<Rate>) -> Result<usize> {
        self.write(move |tx| put_rates(tx, &rates))
    }
}

impl Reader {
    /// The rates the app should fetch ([`FxNeed`]).
    pub fn fx_needs(&self) -> Result<Vec<FxNeed>> {
        self.with(needs)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, HashMap};

    use super::{Factor, Fx, day_of, parse_micro, stake_currency};

    fn fx() -> Fx {
        let mut rates = HashMap::new();
        rates.insert(
            "USD".to_owned(),
            BTreeMap::from([
                ("2026-11-20".to_owned(), 1_100_000),
                ("2026-11-23".to_owned(), 1_050_000),
            ]),
        );
        Fx {
            target: "USD".to_owned(),
            symbol: "$".to_owned(),
            minor_units: 100,
            segments: HashMap::from([(1, ("USD".to_owned(), 100)), (2, ("EUR".to_owned(), 100))]),
            rates,
        }
    }

    #[test]
    fn a_day_takes_the_latest_rate_on_or_before_it() {
        let fx = fx();
        let eur = |day: &str| fx.factor("EUR", 100, day).map(|f| f.apply(1000));
        // Saturday: Friday's rate.
        assert_eq!(eur("2026-11-21"), Some(1100));
        assert_eq!(eur("2026-11-23"), Some(1050));
        // Before the first rate: the first.
        assert_eq!(eur("2026-01-01"), Some(1100));
        assert_eq!(
            fx.segment_factor(1, "2026-11-21T10:00:00.000Z"),
            Some(Factor::ONE)
        );
        assert_eq!(
            fx.segment_factor(2, "2026-11-24T10:00:00.000Z")
                .map(|f| f.apply(-333)),
            Some(-350)
        );
        assert_eq!(fx.segment_factor(3, "2026-11-24T10:00:00.000Z"), None);
        assert_eq!(fx.factor("GBP", 100, "2026-11-24"), None);
    }

    #[test]
    fn factors_round_half_away_from_zero() {
        let half = Factor { num: 1, den: 2 };
        assert_eq!(half.apply(3), 2);
        assert_eq!(half.apply(-3), -2);
        assert_eq!(half.apply(4), 2);
        assert_eq!(Factor::ONE.apply(7), 7);
    }

    #[test]
    fn rates_parse_without_floats() {
        assert_eq!(parse_micro("1.0975"), Some(1_097_500));
        assert_eq!(parse_micro("160.25"), Some(160_250_000));
        assert_eq!(parse_micro("0.83735"), Some(837_350));
        assert_eq!(parse_micro("7"), Some(7_000_000));
        assert_eq!(parse_micro("1.12345678"), Some(1_123_456));
        assert_eq!(parse_micro(""), None);
        assert_eq!(parse_micro("NaN"), None);
        assert_eq!(parse_micro("-1.2"), None);
    }

    #[test]
    fn days_and_stakes() {
        assert_eq!(day_of("2026-11-23T19:37:47.000Z"), "2026-11-23");
        assert_eq!(day_of("2026-11-23"), "2026-11-23");
        assert_eq!(day_of(""), "");
        assert_eq!(stake_currency("USD:200"), Some("USD"));
        assert_eq!(stake_currency("chips"), None);
    }
}
