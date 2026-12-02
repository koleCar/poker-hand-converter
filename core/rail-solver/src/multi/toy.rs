//! Kuhn and Leduc poker for two or three players: small games whose answers
//! are known, to check the engine against (docs/MULTIWAY.md §3.5).

use super::game::{Betting, GameSpec, Hands, MultiGame, NO_CARD, Street, build};
use crate::SolverInputError;

fn one_card_hands(deck: &[u8]) -> Result<Hands, SolverInputError> {
    Hands::new(
        deck.iter().map(|&c| [c, NO_CARD]).collect(),
        vec![1.0; deck.len()],
    )
}

fn kuhn_strength(_board: &[u8], hand: [u8; 2]) -> f64 {
    f64::from(hand[0])
}

/// Kuhn poker: `players + 1` cards, one each, an ante of 1, one round in
/// which a player may bet 1 until someone has; then call or fold.
///
/// # Errors
/// On a player count other than 2 or 3.
pub fn kuhn(players: usize) -> Result<MultiGame, SolverInputError> {
    let deck: Vec<u8> = (0..=u8::try_from(players).unwrap_or(3)).collect();
    let hands = one_card_hands(&deck)?;
    build(&GameSpec {
        players,
        deck: deck.clone(),
        hands: vec![hands; players],
        board: Vec::new(),
        streets: vec![Street {
            deal: 0,
            betting: Betting::Limit {
                bet: 1.0,
                raise_cap: 0,
            },
        }],
        contrib: vec![1.0; players],
        dead: 0.0,
        stack: 100.0,
        rake: None,
        folded: 0,
        strength: kuhn_strength,
    })
}

/// Leduc card: rank `card / 2`, two suits.
fn leduc_strength(board: &[u8], hand: [u8; 2]) -> f64 {
    let rank = f64::from(hand[0] / 2);
    match board.first() {
        Some(&b) if b / 2 == hand[0] / 2 => 100.0 + rank,
        _ => rank,
    }
}

/// Leduc hold'em: two suits of `players + 1` ranks (6 cards heads-up, 8 for
/// three), one card each, an ante of 1; a round of bets of 2, one board
/// card, a round of bets of 4; at most a bet and a raise a round. A pair
/// with the board wins, else the higher card.
///
/// # Errors
/// On a player count other than 2 or 3.
pub fn leduc(players: usize) -> Result<MultiGame, SolverInputError> {
    let ranks = u8::try_from(players + 1).unwrap_or(4);
    let deck: Vec<u8> = (0..ranks * 2).collect();
    let hands = one_card_hands(&deck)?;
    build(&GameSpec {
        players,
        deck: deck.clone(),
        hands: vec![hands; players],
        board: Vec::new(),
        streets: vec![
            Street {
                deal: 0,
                betting: Betting::Limit {
                    bet: 2.0,
                    raise_cap: 1,
                },
            },
            Street {
                deal: 1,
                betting: Betting::Limit {
                    bet: 4.0,
                    raise_cap: 1,
                },
            },
        ],
        contrib: vec![1.0; players],
        dead: 0.0,
        stack: 100.0,
        rake: None,
        folded: 0,
        strength: leduc_strength,
    })
}
