//! Writing a `rail-aof/1` table set (docs/AOF-DATA.md).
//!
//! The document is assembled by hand so that keys keep the contract's order
//! and every hand sits on one line (about 200 KB for 14 × 169 hands).

use serde_json::{Value, json};

use crate::cards::{CLASSES, class_name};
use crate::evaluate::{Evaluation, Summary};
use crate::game::Game;
use crate::profile::Profile;
use crate::tree::{Layout, NODE_ACTOR, SEATS};

/// The document's header.
#[derive(Debug, Clone)]
pub struct Meta {
    pub id: String,
    pub label: String,
    /// `"solve"`, `"eval"` (or `"gtow"`).
    pub source: String,
    pub notes: Option<String>,
}

/// `solve`.
#[derive(Debug, Clone, Copy)]
pub struct SolveInfo {
    pub iterations: u64,
    pub deals: u64,
    pub exploitability: f64,
    pub seconds: f64,
}

/// `x` rounded to `digits` decimals, as a JSON number (`null` if not
/// finite); never `-0`.
pub fn num(x: f64, digits: i32) -> Value {
    if !x.is_finite() {
        return Value::Null;
    }
    let scale = 10_f64.powi(digits);
    let r = (x * scale).round() / scale;
    let r = if r == 0.0 { 0.0 } else { r };
    json!(r)
}

/// `{"CO": .., "BTN": .., "SB": .., "BB": ..}`, the table size's seats.
fn seats<F: Fn(usize) -> f64>(layout: &Layout, f: F, digits: i32) -> String {
    let parts: Vec<String> = layout
        .seats
        .iter()
        .map(|&i| format!("\"{}\": {}", SEATS[i], num(f(i), digits)))
        .collect();
    format!("{{{}}}", parts.join(", "))
}

/// The summary object, keys in the contract's order, then the extension
/// `chipEvBb` (the chip result after pot rake and fee, before fees, rakeback
/// and bonuses; read by tests/scripts/aof/rewards.mjs).
pub fn summary_json(s: &Summary, layout: &Layout) -> String {
    const D: i32 = 6;
    let l = layout;
    let mut lines = vec![
        format!("\"evBb\": {}", seats(l, |i| s.ev[i], D)),
        format!("\"rakeBb\": {}", num(s.rake, D)),
        format!("\"bonusBb\": {}", seats(l, |i| s.bonus[i], D)),
        format!("\"rakebackBb\": {}", seats(l, |i| s.rakeback[i], D)),
        format!("\"showdownPct\": {}", num(s.showdown, D)),
        format!("\"rakeContribBb\": {}", seats(l, |i| s.rake_contrib[i], D)),
        format!("\"feeContribBb\": {}", seats(l, |i| s.fee_contrib[i], D)),
        format!("\"sdBb\": {}", seats(l, |i| s.sd[i], 4)),
        format!("\"allInPct\": {}", seats(l, |i| s.all_in[i], D)),
        format!("\"showdownWinPct\": {}", seats(l, |i| s.showdown_win[i], D)),
        format!(
            "\"allInShowdownPct\": {}",
            seats(l, |i| s.all_in_showdown[i], D)
        ),
        format!("\"chipEvBb\": {}", seats(l, |i| s.chip_ev[i], D)),
    ];
    let bonuses: Vec<String> = s
        .bonuses
        .iter()
        .map(|(id, v)| {
            let seats: Vec<String> = l
                .seats
                .iter()
                .map(|&i| {
                    format!(
                        "\"{}\": {{\"prob\": {}, \"evBb\": {}}}",
                        SEATS[i],
                        num(v[i].0, 9),
                        num(v[i].1, 9)
                    )
                })
                .collect();
            format!(
                "      {{\"id\": {}, \"seats\": {{{}}}}}",
                Value::String(id.clone()),
                seats.join(", ")
            )
        })
        .collect();
    if bonuses.is_empty() {
        lines.push("\"bonuses\": []".to_owned());
    } else {
        lines.push(format!("\"bonuses\": [\n{}\n    ]", bonuses.join(",\n")));
    }
    format!("{{\n    {}\n  }}", lines.join(",\n    "))
}

/// The UTC time now, ISO 8601 to the second.
pub fn now_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// The table set of an evaluated profile.
pub fn table_json(
    meta: &Meta,
    game: &Game,
    solve: Option<SolveInfo>,
    eval: &Evaluation,
    profile: &Profile,
) -> String {
    let has_bonus = !game.bonuses.is_empty();
    let summary = eval.summary(game);
    let game_json = serde_json::to_string(&game.config).unwrap_or_else(|_| "null".into());
    let solve_json = match solve {
        Some(s) => format!(
            "{{\"iterations\": {}, \"deals\": {}, \"exploitabilityBb\": {}, \"seconds\": {}}}",
            s.iterations,
            s.deals,
            num(s.exploitability, 6),
            num(s.seconds, 1)
        ),
        None => "null".into(),
    };
    let mut out = String::with_capacity(256 * 1024);
    out.push_str("{\n");
    out.push_str("  \"format\": \"rail-aof/1\",\n");
    out.push_str(&format!("  \"id\": {},\n", Value::String(meta.id.clone())));
    out.push_str(&format!(
        "  \"label\": {},\n",
        Value::String(meta.label.clone())
    ));
    out.push_str(&format!(
        "  \"source\": {},\n",
        Value::String(meta.source.clone())
    ));
    out.push_str(&format!("  \"createdAt\": \"{}\",\n", now_iso()));
    out.push_str(&format!(
        "  \"notes\": {},\n",
        meta.notes.clone().map_or(Value::Null, Value::String)
    ));
    out.push_str(&format!("  \"game\": {game_json},\n"));
    out.push_str(&format!("  \"solve\": {solve_json},\n"));
    out.push_str(&format!(
        "  \"summary\": {},\n",
        summary_json(&summary, &game.layout)
    ));
    out.push_str("  \"nodes\": [\n");
    let nodes = game.layout.nodes;
    for (k, &(id, n)) in nodes.iter().enumerate() {
        out.push_str(&format!(
            "    {{\"id\": \"{id}\", \"actor\": \"{}\", \"reach\": {}, \"hands\": {{\n",
            SEATS[NODE_ACTOR[n]],
            num(eval.node_reach(n), 6)
        ));
        for c in 0..CLASSES {
            let (j, f, b) = eval.node_ev(n, c);
            let bonus = if has_bonus {
                format!(", \"bonus\": {{\"J\": {}}}", num(b, 4))
            } else {
                String::new()
            };
            out.push_str(&format!(
                "      \"{}\": {{\"freq\": {}, \"ev\": {{\"J\": {}, \"F\": {}}}{bonus}}}{}\n",
                class_name(c),
                num(profile.freq[c][n], 4),
                num(j, 4),
                num(f, 4),
                if c + 1 < CLASSES { "," } else { "" }
            ));
        }
        out.push_str(&format!(
            "    }}}}{}\n",
            if k + 1 < nodes.len() { "," } else { "" }
        ));
    }
    out.push_str("  ]\n}\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_dates() {
        assert_eq!(num(-0.00001, 4).to_string(), "0.0");
        assert_eq!(num(1.23456, 2).to_string(), "1.23");
        assert_eq!(num(f64::NAN, 2), Value::Null);
        let now = now_iso();
        assert_eq!(now.len(), 20);
        assert!(now.starts_with("20"));
        assert!(now.ends_with('Z'));
    }
}
