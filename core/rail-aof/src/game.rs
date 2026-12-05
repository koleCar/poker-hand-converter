//! The game compiled from its config: what every terminal pays every seat.
//!
//! A terminal's money is fixed by its all-in mask alone (equal stacks, so
//! no side pots): each seat's contribution, the pot, the rake and jackpot fee
//! taken from it, who they are attributed to and the rakeback. Who wins a
//! showdown depends on the cards only through the **outcome pattern**: the
//! order of the four seats' hand strengths, coded as each seat's competition
//! rank (how many seats hold a strictly better hand), two bits per seat.
//! So the payoff table of every terminal is precomputed per pattern
//! ([`Game::totals`]); a deal looks up its pattern's table and only a
//! card-dependent jackpot (`handOutcome`) adds to it, through
//! [`crate::bonus`]. The solver never sees a rake or bonus rule.
//!
//! 3-max is this game with the `CO` not dealt in: it never jams, posts
//! nothing, pays no fee and gets no bonus ([`Game::present`]).
//! The fixed per-hand `fees` are not in any terminal: they are the same
//! whatever anyone does, so they only enter the summary.

use crate::bonus::{self, Bonus};
use crate::config::{Attribution, FeesConfig, GameConfig, default_positions};
use crate::tree::{BB, Layout, PLAYERS, SB, terminal_reachable};

/// One terminal's money.
#[derive(Debug, Clone, Default)]
pub struct Terminal {
    pub mask: u8,
    pub reachable: bool,
    /// Players all in.
    pub count: u32,
    /// Two or more players all in: a board is dealt.
    pub showdown: bool,
    /// The winner when there is no showdown (the lone jammer, or the big
    /// blind on a walk).
    pub uncontested: Option<usize>,
    /// What each seat put in, uncalled chips returned.
    pub contrib: [f64; PLAYERS],
    /// The pot before rake.
    pub pot: f64,
    pub rake: f64,
    pub fee: f64,
    /// What the winners share: pot - rake - fee.
    pub net_pot: f64,
    /// Rake attributed to each seat: `[contributed, dealt]`.
    pub rake_share: [[f64; PLAYERS]; 2],
    /// Jackpot fee attributed to each seat: `[contributed, dealt]`.
    pub fee_share: [[f64; PLAYERS]; 2],
    /// Rakeback paid to each seat (the game's attribution).
    pub rakeback: [f64; PLAYERS],
}

impl Terminal {
    /// The seats in the pot (all in).
    #[inline]
    pub fn members(&self) -> u8 {
        self.mask
    }
}

/// Index of an attribution in [`Terminal::rake_share`].
pub const fn attribution_index(a: Attribution) -> usize {
    match a {
        Attribution::Contributed => 0,
        Attribution::Dealt => 1,
    }
}

/// Outcome patterns: four 2-bit competition ranks.
pub const PATTERNS: usize = 256;

/// The pattern code of four strengths.
#[inline]
pub fn pattern_code(v: [u16; 4]) -> u8 {
    let mut d = [0_u8; 4];
    for i in 0..4 {
        for j in i + 1..4 {
            d[i] += u8::from(v[j] > v[i]);
            d[j] += u8::from(v[i] > v[j]);
        }
    }
    d[0] | (d[1] << 2) | (d[2] << 4) | (d[3] << 6)
}

/// The winners of a showdown among `mask` under a pattern: the members with
/// the lowest competition rank.
pub fn winners(code: u8, mask: u8) -> u8 {
    let rank = |i: usize| (code >> (2 * i)) & 3;
    let best = (0..4)
        .filter(|&i| mask & (1 << i) != 0)
        .map(rank)
        .min()
        .unwrap_or(0);
    (0..4)
        .filter(|&i| mask & (1 << i) != 0 && rank(i) == best)
        .fold(0, |m, i| m | (1 << i))
}

/// Per terminal, per seat, `f32` (the hot path's tables).
pub type Table4 = [[f32; PLAYERS]; 16];
/// Per terminal, per seat, `f64`.
pub type Table4d = [[f64; PLAYERS]; 16];

/// The compiled game.
#[derive(Debug, Clone)]
pub struct Game {
    pub config: GameConfig,
    /// The table size.
    pub layout: Layout,
    /// Mask of the seats dealt in.
    pub present: u8,
    pub stack: f64,
    pub sb: f64,
    pub bb: f64,
    pub ante: f64,
    pub attribution: Attribution,
    pub rakeback_pct: f64,
    /// Per player per hand dealt.
    pub fees: FeesConfig,
    pub terminals: [Terminal; 16],
    pub bonuses: Vec<Bonus>,
    /// Indexes of the card-dependent bonuses (`handOutcome`).
    pub jackpots: Vec<usize>,
    /// Per jackpot (as in [`jackpots`](Self::jackpots)) and seat: the
    /// terminals (bit `mask`) where it can pay the seat.
    pub jackpot_terminals: Vec<[u16; PLAYERS]>,
    /// Per pattern: each seat's net result at each terminal, everything but
    /// card-dependent jackpots included.
    pub totals: Vec<Table4>,
    /// Per pattern: the part of [`totals`](Self::totals) from bonuses.
    pub bonus_part: Vec<Table4>,
    /// Per pattern: chips won or lost at the table (after rake and fee,
    /// before rakeback and bonuses).
    pub chips: Vec<Table4d>,
    /// Per pattern: each seat's share of a showdown pot (ties split).
    pub shares: Vec<Table4d>,
    /// Per pattern: the winners of each terminal (the uncontested winner's
    /// bit for a pot without showdown).
    pub winner_masks: Vec<[u8; 16]>,
}

impl Game {
    pub fn new(config: GameConfig) -> Result<Self, String> {
        let layout = Layout::of(config.players).ok_or_else(|| {
            format!(
                "game.players: {} (4-max and 3-max are modelled)",
                config.players
            )
        })?;
        let positions: Vec<String> = config.positions.iter().map(|p| p.to_uppercase()).collect();
        if positions != default_positions(config.players) {
            return Err(format!(
                "game.positions: {:?} (expected {:?})",
                config.positions,
                default_positions(config.players)
            ));
        }
        let (stack, sb, bb, ante) = (config.stack_bb, config.sb_bb, config.bb_bb, config.ante_bb);
        let finite = [stack, sb, bb, ante].iter().all(|x| x.is_finite());
        if !finite || !(bb > 0.0) || sb < 0.0 || sb > bb || ante < 0.0 || !(stack >= bb + ante) {
            return Err(format!(
                "game: stack {stack}, blinds {sb}/{bb}, ante {ante}: need 0 <= sb <= bb, ante >= 0, stack >= bb + ante"
            ));
        }
        if let Some(rake) = &config.rake
            && (!(0.0..1.0).contains(&rake.pct) || rake.cap_bb.is_some_and(|c| !(c >= 0.0)))
        {
            return Err(format!("game.rake: pct {} cap {:?}", rake.pct, rake.cap_bb));
        }
        if let Some(fee) = &config.jackpot_fee
            && (!(0.0..1.0).contains(&fee.pct)
                || fee.cap_bb.is_some_and(|c| !(c >= 0.0))
                || fee.fixed_bb.is_some_and(|f| !(f >= 0.0)))
        {
            return Err(format!("game.jackpotFee: {fee:?}"));
        }
        let rakeback_pct = config.rakeback_pct.unwrap_or(0.0);
        if !(0.0..=1.0).contains(&rakeback_pct) {
            return Err(format!("game.rakebackPct: {rakeback_pct}"));
        }
        let fees = config.fees.clone().unwrap_or_default();
        if ![fees.rake_bb, fees.jackpot_bb, fees.fortune_bb]
            .iter()
            .all(|x| x.is_finite() && *x >= 0.0)
        {
            return Err(format!("game.fees: {fees:?}"));
        }
        let attribution = config.rakeback_attribution.unwrap_or_default();
        let bonuses = bonus::compile(&config.bonus_specs()?, attribution)?;
        let jackpots = bonuses
            .iter()
            .enumerate()
            .filter(|(_, b)| b.is_card_dependent())
            .map(|(i, _)| i)
            .collect();

        let mut game = Self {
            layout,
            present: layout.present,
            fees,
            stack,
            sb,
            bb,
            ante,
            attribution,
            rakeback_pct,
            terminals: Default::default(),
            bonuses,
            jackpots,
            jackpot_terminals: Vec::new(),
            totals: Vec::new(),
            bonus_part: Vec::new(),
            chips: Vec::new(),
            shares: Vec::new(),
            winner_masks: Vec::new(),
            config,
        };
        for mask in 0..16_u8 {
            game.terminals[usize::from(mask)] = game.terminal(mask);
        }
        game.jackpot_terminals = game
            .jackpots
            .iter()
            .map(|&b| {
                let mut out = [0_u16; PLAYERS];
                for t in game
                    .terminals
                    .iter()
                    .filter(|t| t.reachable && game.bonuses[b].pays_at(t))
                {
                    for (seat, slot) in out.iter_mut().enumerate() {
                        if t.members() & (1 << seat) != 0 {
                            *slot |= 1 << t.mask;
                        }
                    }
                }
                out
            })
            .collect();
        game.build_patterns();
        Ok(game)
    }

    /// Whether a seat is dealt in.
    #[inline]
    pub fn is_present(&self, seat: usize) -> bool {
        self.present & (1 << seat) != 0
    }

    /// What a seat that folds has put in: its blind and ante (nothing for a
    /// seat not dealt in).
    pub fn posted(&self, seat: usize) -> f64 {
        if !self.is_present(seat) {
            return 0.0;
        }
        self.ante
            + match seat {
                SB => self.sb,
                BB => self.bb,
                _ => 0.0,
            }
    }

    /// Every dealt player's fixed fees per hand.
    pub fn fees_per_player(&self) -> f64 {
        self.fees.rake_bb + self.fees.jackpot_bb + self.fees.fortune_bb
    }

    /// A seat's result when it folds (nothing else paid): `-posted`.
    pub fn fold_result(&self, seat: usize) -> f64 {
        -self.posted(seat)
    }

    fn terminal(&self, mask: u8) -> Terminal {
        let count = mask.count_ones();
        let showdown = count >= 2;
        // Bets beyond the ante: the blinds for those who folded, the rest of
        // the stack for those all in; the top bet is matched only up to the
        // second one (an uncalled jam, or the big blind on a walk).
        let mut bets = [0.0_f64; PLAYERS];
        for (seat, bet) in bets.iter_mut().enumerate() {
            *bet = if mask & (1 << seat) != 0 {
                self.stack - self.ante
            } else {
                (self.posted(seat) - self.ante).max(0.0)
            };
        }
        let mut order: Vec<usize> = (0..PLAYERS).collect();
        order.sort_by(|&a, &b| bets[b].total_cmp(&bets[a]));
        let (top, second) = (bets[order[0]], bets[order[1]]);
        if top > second {
            bets[order[0]] = second;
        }
        let mut contrib = [0.0; PLAYERS];
        for seat in 0..PLAYERS {
            if self.is_present(seat) {
                contrib[seat] = self.ante + bets[seat];
            }
        }
        let pot: f64 = contrib.iter().sum();
        let uncontested = match count {
            0 => Some(BB),
            1 => Some(mask.trailing_zeros() as usize),
            _ => None,
        };

        let (mut rake, mut fee) = (0.0, 0.0);
        if let Some(r) = &self.config.rake
            && (showdown || !r.no_flop_no_drop)
        {
            rake = (r.pct * pot).min(r.cap_bb.unwrap_or(f64::INFINITY));
        }
        if let Some(f) = &self.config.jackpot_fee {
            let exempt = f
                .no_flop_no_drop
                .unwrap_or_else(|| self.config.rake.as_ref().is_none_or(|r| r.no_flop_no_drop));
            if (showdown || !exempt) && pot >= f.min_pot_bb {
                fee = (f.fixed_bb.unwrap_or(0.0) + f.pct * pot)
                    .min(f.cap_bb.unwrap_or(f64::INFINITY));
            }
        }
        // Never take more than the pot.
        rake = rake.min(pot);
        fee = fee.min(pot - rake);

        let mut rake_share = [[0.0; PLAYERS]; 2];
        let mut fee_share = [[0.0; PLAYERS]; 2];
        let dealt = f64::from(self.present.count_ones());
        for seat in (0..PLAYERS).filter(|&s| self.is_present(s)) {
            let weight = if pot > 0.0 {
                contrib[seat] / pot
            } else {
                1.0 / dealt
            };
            rake_share[0][seat] = rake * weight;
            fee_share[0][seat] = fee * weight;
            rake_share[1][seat] = rake / dealt;
            fee_share[1][seat] = fee / dealt;
        }
        let a = attribution_index(self.attribution);
        let mut rakeback = [0.0; PLAYERS];
        for seat in 0..PLAYERS {
            rakeback[seat] = self.rakeback_pct * rake_share[a][seat];
        }
        Terminal {
            mask,
            reachable: terminal_reachable(mask) && mask & !self.present == 0,
            count,
            showdown,
            uncontested,
            contrib,
            pot,
            rake,
            fee,
            net_pot: pot - rake - fee,
            rake_share,
            fee_share,
            rakeback,
        }
    }

    fn build_patterns(&mut self) {
        self.totals = vec![[[0.0; PLAYERS]; 16]; PATTERNS];
        self.bonus_part = vec![[[0.0; PLAYERS]; 16]; PATTERNS];
        self.chips = vec![[[0.0; PLAYERS]; 16]; PATTERNS];
        self.shares = vec![[[0.0; PLAYERS]; 16]; PATTERNS];
        self.winner_masks = vec![[0; 16]; PATTERNS];
        for code in 0..PATTERNS {
            for mask in 0..16_u8 {
                let t = &self.terminals[usize::from(mask)];
                if !t.reachable {
                    continue;
                }
                let win = match t.uncontested {
                    Some(seat) => 1 << seat,
                    None => winners(code as u8, mask),
                };
                let k = f64::from(win.count_ones());
                let mut bonus = [0.0; PLAYERS];
                for b in &self.bonuses {
                    if let Some((amounts, _)) = b.terminal_amounts(t, win, self.present) {
                        for seat in 0..PLAYERS {
                            bonus[seat] += amounts[seat];
                        }
                    }
                }
                let m = usize::from(mask);
                self.winner_masks[code][m] = win;
                for seat in 0..PLAYERS {
                    let won = win & (1 << seat) != 0;
                    let share = if won { 1.0 / k } else { 0.0 };
                    let chips = share * t.net_pot - t.contrib[seat];
                    self.chips[code][m][seat] = chips;
                    if t.showdown {
                        self.shares[code][m][seat] = share;
                    }
                    self.totals[code][m][seat] = (chips + t.rakeback[seat] + bonus[seat]) as f32;
                    self.bonus_part[code][m][seat] = bonus[seat] as f32;
                }
            }
        }
    }

    /// Whether any bonus depends on the cards beyond who wins.
    #[inline]
    pub fn has_jackpots(&self) -> bool {
        !self.jackpots.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{JackpotFeeConfig, RakeConfig};

    fn plain() -> Game {
        Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"))
    }

    #[test]
    fn contributions_and_pots() {
        let g = plain();
        let walk = &g.terminals[0];
        assert_eq!(walk.contrib, [0.0, 0.0, 0.5, 0.5]);
        assert_eq!(walk.pot, 1.0);
        let co_steal = &g.terminals[1];
        assert_eq!(co_steal.contrib, [1.0, 0.0, 0.5, 1.0]);
        assert_eq!(co_steal.pot, 2.5);
        let sb_steal = &g.terminals[4];
        assert_eq!(sb_steal.contrib, [0.0, 0.0, 1.0, 1.0]);
        let hu = &g.terminals[12];
        assert_eq!(hu.contrib, [0.0, 0.0, 8.0, 8.0]);
        let three = &g.terminals[7];
        assert_eq!(three.contrib, [8.0, 8.0, 8.0, 1.0]);
        assert_eq!(three.pot, 25.0);
        assert!(!g.terminals[8].reachable);
    }

    #[test]
    fn payoffs_sum_to_zero_without_rake() {
        let g = plain();
        for code in 0..PATTERNS {
            for t in g.terminals.iter().filter(|t| t.reachable) {
                let sum: f64 = g.totals[code][usize::from(t.mask)]
                    .iter()
                    .map(|&x| f64::from(x))
                    .sum();
                assert!(sum.abs() < 1e-5, "code {code} mask {} sum {sum}", t.mask);
            }
        }
        // The walk: the big blind wins the small blind.
        let any = usize::from(pattern_code([1, 2, 3, 4]));
        assert_eq!(g.totals[any][0], [0.0, 0.0, -0.5, 0.5]);
        // CO jam, all fold: +1.5.
        assert_eq!(g.totals[any][1], [1.5, 0.0, -0.5, -1.0]);
    }

    #[test]
    fn rake_comes_out_of_showdowns_only() {
        let mut cfg = GameConfig::plain(8.0);
        cfg.rake = Some(RakeConfig {
            pct: 0.05,
            cap_bb: Some(1.0),
            no_flop_no_drop: true,
        });
        cfg.rakeback_pct = Some(0.3);
        cfg.jackpot_fee = Some(JackpotFeeConfig {
            pct: 0.01,
            cap_bb: Some(0.5),
            min_pot_bb: 2.0,
            fixed_bb: None,
            no_flop_no_drop: None,
        });
        let g = Game::new(cfg).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(g.terminals[1].rake, 0.0);
        assert_eq!(g.terminals[1].fee, 0.0);
        // Heads-up 16bb pot: 5% is 0.8; 1% fee 0.16.
        let hu = &g.terminals[12];
        assert!((hu.rake - 0.8).abs() < 1e-12 && (hu.fee - 0.16).abs() < 1e-12);
        // Four all in, 32bb: capped at 1bb; fee capped at 0.32.
        let all = &g.terminals[15];
        assert!((all.rake - 1.0).abs() < 1e-12 && (all.fee - 0.32).abs() < 1e-12);
        for code in 0..PATTERNS {
            for t in g.terminals.iter().filter(|t| t.reachable) {
                let sum: f64 = g.totals[code][usize::from(t.mask)]
                    .iter()
                    .map(|&x| f64::from(x))
                    .sum();
                let expect = -t.rake - t.fee + t.rakeback.iter().sum::<f64>();
                assert!(
                    (sum - expect).abs() < 1e-5,
                    "mask {} {sum} vs {expect}",
                    t.mask
                );
                let rb: f64 = t.rakeback.iter().sum();
                assert!((rb - 0.3 * t.rake).abs() < 1e-12);
            }
        }
    }

    #[test]
    fn three_max_leaves_the_co_out() {
        let g = Game::new(GameConfig::plain(8.0).with_players(3)).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(g.present, 0b1110);
        assert!(!g.terminals[1].reachable && !g.terminals[3].reachable);
        // The walk and a button steal, as in 4-max without the CO.
        assert_eq!(g.terminals[0].contrib, [0.0, 0.0, 0.5, 0.5]);
        assert_eq!(g.terminals[2].contrib, [0.0, 1.0, 0.5, 1.0]);
        assert!(Game::new(GameConfig::plain(8.0).with_players(5)).is_err());
    }

    #[test]
    fn pattern_codes_order_hands() {
        // Seat 2 best, seats 0 and 3 tied second, seat 1 last.
        let code = pattern_code([50, 10, 90, 50]);
        assert_eq!(winners(code, 0b1111), 0b0100);
        assert_eq!(winners(code, 0b1011), 0b1001);
        assert_eq!(winners(code, 0b0011), 0b0001);
    }
}
