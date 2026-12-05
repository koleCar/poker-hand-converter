//! A strategy profile: the probability of `J` for every node and class.

use std::collections::BTreeMap;

use serde::Deserialize;

use crate::cards::{CLASSES, class_index};
use crate::sim::Kernel;
use crate::tree::{Layout, NODE_ACTOR, NODES, SEAT_NODES, SEATS};

/// `freq[class][node]`, the probability of `J`.
#[derive(Debug, Clone, PartialEq)]
pub struct Profile {
    pub freq: Vec<[f64; NODES]>,
}

impl Profile {
    /// Every class jams/calls with probability `p` everywhere.
    pub fn uniform(p: f64) -> Self {
        Self {
            freq: vec![[p; NODES]; CLASSES],
        }
    }

    /// The kernels' copy (`f32`, a cache line per class).
    pub fn kernel(&self) -> Box<Kernel> {
        let mut k: Box<Kernel> = Box::new([[0.0; 16]; CLASSES]);
        for (row, freq) in k.iter_mut().zip(&self.freq) {
            for (slot, &p) in row.iter_mut().zip(freq) {
                *slot = p.clamp(0.0, 1.0) as f32;
            }
        }
        k
    }

    /// Clamps every frequency into `[eps, 1 - eps]`: the evaluator's
    /// trembling profile, which reaches every node so that EVs exist where
    /// the profile itself never goes.
    pub fn trembling(&self, eps: f64) -> Self {
        let mut out = self.clone();
        for row in &mut out.freq {
            for p in row.iter_mut() {
                *p = p.clamp(eps, 1.0 - eps);
            }
        }
        out
    }

    /// Holds the seats a table size does not deal in to folding (3-max:
    /// `CO`), so that the 4-max walk plays the smaller table.
    pub fn restrict(&mut self, layout: &Layout) {
        for (seat, nodes) in SEAT_NODES.iter().enumerate() {
            if layout.seats.contains(&seat) {
                continue;
            }
            for row in &mut self.freq {
                for &n in *nodes {
                    row[n] = 0.0;
                }
            }
        }
    }

    /// Combo-weighted share of `J` at a node (before card removal).
    pub fn jam_pct(&self, node: usize) -> f64 {
        let mut num = 0.0;
        for (c, row) in self.freq.iter().enumerate() {
            num += f64::from(crate::cards::combos_of(c)) * row[node];
        }
        num / 1326.0
    }
}

/// Info sets held fixed during a solve.
#[derive(Debug, Clone)]
pub struct Locks {
    pub locked: Vec<[bool; NODES]>,
    pub value: Profile,
}

impl Locks {
    pub fn none() -> Self {
        Self {
            locked: vec![[false; NODES]; CLASSES],
            value: Profile::uniform(0.0),
        }
    }

    /// Locks every class of the nodes of `seats` to `p`.
    pub fn seats(seats: &[usize], p: f64) -> Self {
        let mut l = Self::none();
        for c in 0..CLASSES {
            for n in 0..NODES {
                if seats.contains(&NODE_ACTOR[n]) {
                    l.locked[c][n] = true;
                    l.value.freq[c][n] = p;
                }
            }
        }
        l
    }

    pub fn count(&self) -> usize {
        self.locked.iter().flatten().filter(|&&x| x).count()
    }

    /// Adds the table size's own locks: a seat not dealt in folds.
    pub fn restrict(&mut self, layout: &Layout) {
        for (seat, nodes) in SEAT_NODES.iter().enumerate() {
            if layout.seats.contains(&seat) {
                continue;
            }
            for c in 0..CLASSES {
                for &n in *nodes {
                    self.locked[c][n] = true;
                    self.value.freq[c][n] = 0.0;
                }
            }
        }
    }
}

#[derive(Debug, Deserialize)]
struct TableIn {
    #[serde(default)]
    nodes: Vec<NodeIn>,
}

#[derive(Debug, Deserialize)]
struct NodeIn {
    id: String,
    #[serde(default)]
    actor: Option<String>,
    #[serde(default)]
    hands: BTreeMap<String, HandIn>,
}

#[derive(Debug, Deserialize)]
struct HandIn {
    freq: f64,
}

/// Reads the `freq`s of a `rail-aof/1` table set (or of any document with
/// its `nodes`) of the table size `layout`: the profile (4-max nodes), and
/// which (class, node) were given.
pub fn read_frequencies(
    text: &str,
    layout: &Layout,
) -> Result<(Profile, Vec<[bool; NODES]>), String> {
    let doc: TableIn = serde_json::from_str(text).map_err(|e| format!("profile: {e}"))?;
    let mut profile = Profile::uniform(0.0);
    let mut given = vec![[false; NODES]; CLASSES];
    for node in &doc.nodes {
        let n = layout.node(&node.id).ok_or_else(|| {
            format!(
                "profile: node id {:?} is not a {}-max node",
                node.id, layout.players
            )
        })?;
        if let Some(actor) = &node.actor
            && !actor.eq_ignore_ascii_case(SEATS[NODE_ACTOR[n]])
        {
            return Err(format!(
                "profile: node {:?} has actor {actor}, expected {}",
                node.id, SEATS[NODE_ACTOR[n]]
            ));
        }
        for (name, hand) in &node.hands {
            let c = class_index(name)
                .ok_or_else(|| format!("profile: node {:?}: not a class: {name}", node.id))?;
            if !(0.0..=1.0).contains(&hand.freq) {
                return Err(format!(
                    "profile: node {:?} {name}: freq {} not in 0..1",
                    node.id, hand.freq
                ));
            }
            profile.freq[c][n] = hand.freq;
            given[c][n] = true;
        }
    }
    profile.restrict(layout);
    Ok((profile, given))
}

/// Reads a complete profile: every node of the table size, every class.
pub fn read_profile(text: &str, layout: &Layout) -> Result<Profile, String> {
    let (profile, given) = read_frequencies(text, layout)?;
    for &(id, n) in layout.nodes {
        let missing = (0..CLASSES).filter(|&c| !given[c][n]).count();
        if missing > 0 {
            return Err(format!(
                "profile: node {id:?} misses {missing} of 169 classes"
            ));
        }
    }
    Ok(profile)
}

/// Reads locks: the (class, node) a document gives are held at its `freq`.
pub fn read_locks(text: &str, layout: &Layout) -> Result<Locks, String> {
    let (value, locked) = read_frequencies(text, layout)?;
    Ok(Locks { locked, value })
}
