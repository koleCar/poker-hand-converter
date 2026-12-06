//! GG's All-in or Fold stakes and rewards, as the tracker counts them
//! (docs/AOF-TRACKER.md §7): the fixed fee per hand, the All-In Fortune's
//! expectation, the AoF Jackpot, the daily leaderboard and the Ocean Rewards
//! tiers' rakeback.
//!
//! The figures are GG's published ones, bundled from
//! `tests/scripts/aof/gg-stakes-2026-12-05.json` as `data/gg-stakes.json`
//! (keep the two the same file). The formulas are those of
//! `tests/scripts/aof/rewards.mjs` and `scenarios.mjs`, so the tracker and
//! the study scripts agree to the digit:
//!
//! - **fee** per hand dealt, folds included: `rakeBb + jackpotBb +
//!   fortuneBb` ([`Stake::fee_bb`]);
//! - **All-In Fortune** per all-in action: from `ρ · fortuneBb / field`,
//!   low = low ρ over the loose field, high = high ρ over the tight one, the
//!   expectation their mean ([`GgStakes::fortune_per_all_in`]);
//! - **AoF Jackpot**: GG's payout over the big blind
//!   ([`Stake::jackpot_payout_bb`]);
//! - **rakeback** share of a tier: `(GEMs per $ / GEMs per $ of the store's
//!   small pack + the tier's quoted %) / 2` ([`GgStakes::rakeback_share`]),
//!   counted on the rake part of the fee only (confirmed 2026-12-05);
//! - **leaderboard** in bb per point (one point per all-in showdown): the
//!   middle of the stake's published estimate where there is one, else
//!   [`LEADERBOARD_DEFAULT_BB_PER_POINT`] ([`Stake::leaderboard_default_bb_per_point`]).
//!   The user's own value (Settings) replaces it.
//!
//! **Stake keys** ([`stake_key`]): `"<sb>/<bb> <currency>"`, the blinds in
//! major units with trailing zeros dropped, e.g. `0.5/1 USD`, `0.25/0.5 USD`,
//! `0.05/0.1 USD`. One key from a hand's blinds (cents) and from a table set's
//! `game.stake` (dollars), so hands, tables and stakes meet on it. The
//! store's `aof_table_sets.stake` holds it.

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

/// GG's public stake table (`tests/scripts/aof/gg-stakes-2026-12-05.json`).
pub const GG_STAKES_JSON: &str = include_str!("../data/gg-stakes.json");

/// How far a table set's rakeback may be from a tier's and still be that
/// tier's ([`GgStakes::tier_by_rakeback`]): under half the narrowest gap
/// between two tiers (5 points).
pub const TIER_NEAR: f64 = 0.02;

/// The leaderboard's value per point when the stake's table has no estimate:
/// the owner's $0.50/$1 figure (the low end of docs/research/GG-AOF-REWARDS.md
/// §8.3's 0.02 to 0.05 bb per point), the Settings default.
pub const LEADERBOARD_DEFAULT_BB_PER_POINT: f64 = 0.02;

/// The Ocean Rewards tier a new user gets in Settings.
pub const DEFAULT_TIER: &str = "crab";

/// The whole table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GgStakes {
    /// When the figures were read (ISO time).
    pub as_of: String,
    /// The AoF Jackpot's pool when it was read, USD.
    #[serde(default)]
    pub jackpot_pool_usd: Option<f64>,
    pub fortune: Fortune,
    pub gem_store: GemStore,
    /// Fish to Shark.
    pub tiers: Vec<Tier>,
    /// Ocean Rewards points per USD of rake.
    pub tp_per_usd_rake: f64,
    /// Lowest to highest.
    pub stakes: Vec<Stake>,
}

/// The All-In Fortune's inputs: GG's hit chance and prize shares, and the
/// assumptions that turn the Fortune fee into an expectation per all-in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fortune {
    /// Chance an all-in action wins a Fortune prize.
    pub hit_per_all_in: f64,
    /// `[share of the Fortune pot, weight]` per prize.
    pub prize_shares: Vec<[f64; 2]>,
    /// The Mega prize's weight among hits.
    pub mega_weight: f64,
    /// Share of the Fortune fees paid back, low and high.
    pub return_rho: [f64; 2],
    /// All-ins per player per hand in the field, loose (low) and tight (high).
    pub field_all_in_per_player_hand: [f64; 2],
}

/// GG's GEM store: GEMs per USD, at the small pack and the largest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GemStore {
    pub gems_per_usd_small: f64,
    pub gems_per_usd_largest: f64,
}

/// One Ocean Rewards tier.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier {
    /// `fish`, `shrimp`, `crab`, `turtle`, `octopus`, `dolphin`, `whale`, `shark`.
    pub id: String,
    pub label: String,
    /// Points a year that reach it.
    pub tp_year: f64,
    /// GEMs per USD of rake.
    pub gems_per_usd: f64,
    /// The share GG quotes.
    pub quoted_pct: f64,
}

/// GG's fixed fees per player per hand dealt, in bb.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fees {
    pub rake_bb: f64,
    pub jackpot_bb: f64,
    pub fortune_bb: f64,
}

/// The stake's daily leaderboard.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Leaderboard {
    pub prize_usd: f64,
    pub paid: u32,
    /// Estimated prize per point in bb, low and high, where GG's ladder was
    /// read.
    #[serde(default)]
    pub lambda_bb_per_point: Option<[f64; 2]>,
}

/// One stake.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stake {
    /// `nl10` … `nl2000`.
    pub id: String,
    /// `$0.50/$1`.
    pub label: String,
    /// Blinds, USD.
    pub sb: f64,
    pub bb: f64,
    pub stack_bb: f64,
    pub sb_bb: f64,
    pub fees: Fees,
    pub jackpot_payout_usd: f64,
    /// The Fortune's Mega prize, bb.
    pub mega_bb: f64,
    #[serde(default)]
    pub leaderboard: Option<Leaderboard>,
    #[serde(default)]
    pub note: Option<String>,
}

/// A figure with its low and high estimate.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spread {
    pub low: f64,
    pub high: f64,
    /// The mean of the two: the figure the scripts use.
    pub mid: f64,
}

impl Spread {
    fn of(low: f64, high: f64) -> Self {
        Self {
            low,
            high,
            mid: f64::midpoint(low, high),
        }
    }
}

/// What one hand is worth beside its chips at a stake and tier, in bb: what
/// the tracker adds to a session (docs/AOF-TRACKER.md §7).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandRewards {
    /// The fixed fee per hand dealt, and its three parts.
    pub fee_bb: f64,
    pub rake_bb: f64,
    pub jackpot_fee_bb: f64,
    pub fortune_fee_bb: f64,
    /// The All-In Fortune per all-in action.
    pub fortune_per_all_in_bb: Spread,
    /// The AoF Jackpot's payout to the qualifier.
    pub jackpot_payout_bb: f64,
    /// The leaderboard per point (all-in showdown).
    pub leaderboard_bb_per_point: f64,
    /// The tier's rakeback share, and what it pays per hand (on the rake part).
    pub rakeback_share: f64,
    pub rakeback_bb: f64,
}

impl GgStakes {
    /// The bundled table (parsed once; `cargo test` checks it parses).
    #[allow(clippy::expect_used)]
    pub fn bundled() -> &'static Self {
        static TABLE: OnceLock<GgStakes> = OnceLock::new();
        TABLE.get_or_init(|| Self::from_json(GG_STAKES_JSON).expect("data/gg-stakes.json parses"))
    }

    /// A stake table in the bundled file's layout.
    pub fn from_json(text: &str) -> Result<Self, String> {
        serde_json::from_str(text).map_err(|e| format!("stake table: {e}"))
    }

    /// A stake by its id (`nl100`).
    pub fn stake(&self, id: &str) -> Option<&Stake> {
        self.stakes.iter().find(|s| s.id == id)
    }

    /// A stake by its key ([`stake_key`], `0.5/1 USD`).
    pub fn stake_by_key(&self, key: &str) -> Option<&Stake> {
        self.stakes.iter().find(|s| s.key() == key)
    }

    /// The stake of a hand's blinds (cents of `currency`); GG's AoF stakes
    /// are USD.
    pub fn stake_by_blinds(
        &self,
        small_blind: i64,
        big_blind: i64,
        currency: &str,
    ) -> Option<&Stake> {
        self.stake_by_key(&stake_key(small_blind, big_blind, currency))
    }

    /// A tier by its id (`crab`).
    pub fn tier(&self, id: &str) -> Option<&Tier> {
        self.tiers.iter().find(|t| t.id == id)
    }

    /// The tier's rakeback, as a share of the rake (`scenarios.mjs`): the
    /// mean of GEMs at the store's small-pack rate and the tier's quoted %.
    pub fn rakeback_share(&self, tier: &Tier) -> f64 {
        f64::midpoint(
            tier.gems_per_usd / self.gem_store.gems_per_usd_small,
            tier.quoted_pct,
        )
    }

    /// The tier a table set was solved for, from its `game.rakebackPct`: the
    /// one whose [`Self::rakeback_share`] is nearest, if within
    /// [`TIER_NEAR`] of it.
    pub fn tier_by_rakeback(&self, rakeback_pct: f64) -> Option<&Tier> {
        self.tiers
            .iter()
            .map(|tier| (tier, (self.rakeback_share(tier) - rakeback_pct).abs()))
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .filter(|&(_, distance)| distance <= TIER_NEAR)
            .map(|(tier, _)| tier)
    }

    /// The All-In Fortune's expectation per all-in action at `stake`, in bb
    /// (`rewards.mjs`: low = low ρ over the loose field, high = high ρ over
    /// the tight field).
    pub fn fortune_per_all_in(&self, stake: &Stake) -> Spread {
        let [rho_low, rho_high] = self.fortune.return_rho;
        let [field_low, field_high] = self.fortune.field_all_in_per_player_hand;
        let fee = stake.fees.fortune_bb;
        Spread::of(rho_low * fee / field_high, rho_high * fee / field_low)
    }

    /// One hand's rewards and fee at `stake` and `tier`, with the
    /// leaderboard at `leaderboard_bb_per_point` (the user's setting).
    pub fn hand_rewards(
        &self,
        stake: &Stake,
        tier: &Tier,
        leaderboard_bb_per_point: f64,
    ) -> HandRewards {
        let share = self.rakeback_share(tier);
        HandRewards {
            fee_bb: stake.fee_bb(),
            rake_bb: stake.fees.rake_bb,
            jackpot_fee_bb: stake.fees.jackpot_bb,
            fortune_fee_bb: stake.fees.fortune_bb,
            fortune_per_all_in_bb: self.fortune_per_all_in(stake),
            jackpot_payout_bb: stake.jackpot_payout_bb(),
            leaderboard_bb_per_point,
            rakeback_share: share,
            rakeback_bb: stake.fees.rake_bb * share,
        }
    }
}

impl Stake {
    /// The stake's key ([`stake_key`]).
    pub fn key(&self) -> String {
        stake_key_major(self.sb, self.bb, "USD")
    }

    /// GG's fixed fee per player per hand dealt: rake + jackpot + Fortune.
    pub fn fee_bb(&self) -> f64 {
        self.fees.rake_bb + self.fees.jackpot_bb + self.fees.fortune_bb
    }

    /// The AoF Jackpot's payout, in bb.
    pub fn jackpot_payout_bb(&self) -> f64 {
        self.jackpot_payout_usd / self.bb
    }

    /// The middle of the published leaderboard estimate, where there is one.
    pub fn leaderboard_estimate_bb_per_point(&self) -> Option<f64> {
        self.leaderboard
            .as_ref()?
            .lambda_bb_per_point
            .map(|[low, high]| f64::midpoint(low, high))
    }

    /// The leaderboard's value per point before the user sets one: the
    /// estimate, else [`LEADERBOARD_DEFAULT_BB_PER_POINT`].
    pub fn leaderboard_default_bb_per_point(&self) -> f64 {
        self.leaderboard_estimate_bb_per_point()
            .unwrap_or(LEADERBOARD_DEFAULT_BB_PER_POINT)
    }
}

/// An amount in cents in major units, trailing zeros dropped: `50` → `0.5`,
/// `100` → `1`, `25` → `0.25`.
fn major(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let cents = cents.unsigned_abs();
    let (whole, frac) = (cents / 100, cents % 100);
    if frac == 0 {
        format!("{sign}{whole}")
    } else {
        let digits = format!("{frac:02}");
        format!("{sign}{whole}.{}", digits.trim_end_matches('0'))
    }
}

/// The stake key of blinds in cents: `"<sb>/<bb> <currency>"`, e.g.
/// `stake_key(50, 100, "USD")` = `0.5/1 USD`.
pub fn stake_key(small_blind: i64, big_blind: i64, currency: &str) -> String {
    format!(
        "{}/{} {}",
        major(small_blind),
        major(big_blind),
        currency.trim()
    )
}

/// The stake key of blinds in major units (a table set's `game.stake`),
/// rounded to the cent.
pub fn stake_key_major(sb: f64, bb: f64, currency: &str) -> String {
    stake_key(
        (sb * 100.0).round() as i64,
        (bb * 100.0).round() as i64,
        currency,
    )
}

/// An amount in major units as cents: `0.5` → `50`, `1` → `100`, `0.25` →
/// `25`; `None` for anything else (a sign, more than two decimals, ...).
fn cents(text: &str) -> Option<i64> {
    let (whole, frac) = text.split_once('.').unwrap_or((text, ""));
    if whole.is_empty() || frac.len() > 2 || !whole.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let whole: i64 = whole.parse().ok()?;
    let frac: i64 = if frac.is_empty() {
        0
    } else {
        format!("{frac:0<2}").parse().ok()?
    };
    whole.checked_mul(100)?.checked_add(frac)
}

/// A stake key back into its blinds in cents and its currency:
/// `0.5/1 USD` → `(50, 100, "USD")`; the inverse of [`stake_key`].
pub fn parse_stake_key(key: &str) -> Option<(i64, i64, String)> {
    let (blinds, currency) = key.trim().split_once(' ')?;
    let (sb, bb) = blinds.split_once('/')?;
    let currency = currency.trim();
    if currency.is_empty() {
        return None;
    }
    let parsed = (cents(sb)?, cents(bb)?, currency.to_owned());
    (stake_key(parsed.0, parsed.1, &parsed.2) == key.trim()).then_some(parsed)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn a_rakeback_names_its_tier() {
        let table = GgStakes::bundled();
        for tier in &table.tiers {
            let share = table.rakeback_share(tier);
            assert_eq!(table.tier_by_rakeback(share).unwrap().id, tier.id);
            assert_eq!(table.tier_by_rakeback(share + 0.01).unwrap().id, tier.id);
        }
        assert!(table.tier_by_rakeback(0.95).is_none());
    }

    #[test]
    fn stake_keys_read_back() {
        for (sb, bb) in [
            (1, 2),
            (2, 5),
            (5, 10),
            (10, 25),
            (25, 50),
            (50, 100),
            (100, 200),
        ] {
            let key = stake_key(sb, bb, "USD");
            assert_eq!(
                parse_stake_key(&key),
                Some((sb, bb, "USD".to_owned())),
                "{key}"
            );
        }
        assert_eq!(parse_stake_key("0.5/1 USD"), Some((50, 100, "USD".into())));
        for bad in [
            "",
            "0.5/1",
            "0.50/1 USD",
            "-1/2 USD",
            "0.555/1 USD",
            "a/1 USD",
            "1 USD",
        ] {
            assert_eq!(parse_stake_key(bad), None, "{bad}");
        }
    }

    fn close(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() <= eps
    }

    /// `Math.round(x * 1e5) / 1e5`, as the scripts print.
    fn r5(x: f64) -> f64 {
        (x * 1e5).round() / 1e5
    }

    #[test]
    fn the_bundled_table_is_the_scripts_table() {
        let script = include_str!("../../../tests/scripts/aof/gg-stakes-2026-12-05.json");
        assert_eq!(GG_STAKES_JSON, script, "keep data/gg-stakes.json a copy");
        let table = GgStakes::bundled();
        assert_eq!(table.tiers.len(), 8);
        assert_eq!(table.tiers[0].id, "fish");
        assert_eq!(table.tiers[7].id, "shark");
        assert!(table.tier(DEFAULT_TIER).is_some());
        assert_eq!(
            table
                .stakes
                .iter()
                .map(|s| s.id.as_str())
                .collect::<Vec<_>>(),
            [
                "nl10", "nl25", "nl50", "nl100", "nl200", "nl400", "nl1000", "nl2000"
            ]
        );
    }

    /// nl100 and Crab, as `rewards.mjs` and `scenarios.mjs` derive them
    /// (docs/research/GG-AOF-REWARDS.md §8, the owner's 2026-12-05 session).
    #[test]
    fn nl100_crab_matches_the_scripts() {
        let table = GgStakes::bundled();
        let stake = table.stake("nl100").unwrap();
        let crab = table.tier("crab").unwrap();

        // Fee 0.15 bb = 0.05 rake + 0.05 jackpot + 0.05 Fortune.
        assert!(close(stake.fees.rake_bb, 0.05, 1e-12));
        assert!(close(stake.fees.jackpot_bb, 0.05, 1e-12));
        assert!(close(stake.fees.fortune_bb, 0.05, 1e-12));
        assert!(close(stake.fee_bb(), 0.15, 1e-12));

        // Rakeback share for Crab: (250 / 1000 + 0.30) / 2.
        assert!(close(table.rakeback_share(crab), 0.275, 1e-12));

        // Fortune per all-in: mean of 0.8·0.05/0.375 and 1.0·0.05/0.298.
        let fortune = table.fortune_per_all_in(stake);
        assert_eq!(r5(fortune.low), 0.10667);
        assert_eq!(r5(fortune.high), 0.16779);
        assert_eq!(r5(fortune.mid), 0.13723);

        // AoF Jackpot: $736.10 at a $1 big blind.
        assert!(close(stake.jackpot_payout_bb(), 736.1, 1e-9));

        // No published leaderboard estimate at nl100: the default.
        assert_eq!(stake.leaderboard_estimate_bb_per_point(), None);
        assert_eq!(stake.leaderboard_default_bb_per_point(), 0.02);

        let rewards = table.hand_rewards(stake, crab, 0.02);
        assert!(close(rewards.fee_bb, 0.15, 1e-12));
        // Rakeback counts the rake part only: 0.05 · 0.275.
        assert!(close(rewards.rakeback_bb, 0.01375, 1e-12));
        assert_eq!(r5(rewards.fortune_per_all_in_bb.mid), 0.13723);
        assert!(close(rewards.jackpot_payout_bb, 736.1, 1e-9));
        assert_eq!(rewards.leaderboard_bb_per_point, 0.02);
    }

    /// Every tier as `rewards.mjs` writes its low/high rakeback per hand at
    /// $0.25/$0.50 (fee 0.04 bb rake), and the scenarios' share.
    #[test]
    fn every_tier_and_stake() {
        let table = GgStakes::bundled();
        let shares: Vec<f64> = table
            .tiers
            .iter()
            .map(|t| table.rakeback_share(t))
            .collect();
        let expected = [0.155, 0.225, 0.275, 0.35, 0.425, 0.5, 0.575, 0.65];
        for (got, want) in shares.iter().zip(expected) {
            assert!(close(*got, want, 1e-12), "{got} vs {want}");
        }
        let nl50 = table.stake("nl50").unwrap();
        assert!(close(nl50.fee_bb(), 0.14, 1e-12));
        assert!(close(nl50.jackpot_payout_bb(), 883.32, 1e-9));
        let nl10 = table.stake("nl10").unwrap();
        assert!(close(nl10.fee_bb(), 0.20, 1e-12));
        assert_eq!(nl10.stack_bb, 10.0);
        // Only $10/$20 has a published leaderboard estimate: 0.01 to 0.045.
        let nl2000 = table.stake("nl2000").unwrap();
        assert!(close(
            nl2000.leaderboard_default_bb_per_point(),
            0.0275,
            1e-12
        ));
    }

    #[test]
    fn stake_keys_meet_from_cents_and_dollars() {
        assert_eq!(stake_key(50, 100, "USD"), "0.5/1 USD");
        assert_eq!(stake_key(25, 50, "USD"), "0.25/0.5 USD");
        assert_eq!(stake_key(5, 10, "USD"), "0.05/0.1 USD");
        assert_eq!(stake_key(10, 25, "USD"), "0.1/0.25 USD");
        assert_eq!(stake_key(1000, 2000, "USD"), "10/20 USD");
        assert_eq!(stake_key_major(0.5, 1.0, "USD"), "0.5/1 USD");
        assert_eq!(stake_key_major(0.1, 0.25, "USD"), "0.1/0.25 USD");
        let table = GgStakes::bundled();
        for stake in &table.stakes {
            let cents = |x: f64| (x * 100.0).round() as i64;
            let found = table
                .stake_by_blinds(cents(stake.sb), cents(stake.bb), "USD")
                .unwrap();
            assert_eq!(found.id, stake.id);
        }
        assert_eq!(table.stake_by_key("0.5/1 USD").unwrap().id, "nl100");
        assert!(table.stake_by_blinds(50, 100, "EUR").is_none());
        assert!(table.stake_by_blinds(2, 5, "USD").is_none());
    }
}
