// Parser for GGPoker All-in or Fold Hold'em hand histories (PokerCraft export),
// written against the owner's hands of 2026-12-05 (kept outside the repo).
// No dependencies. Amounts are kept in integer cents; `bb` fields divide by the big blind.
//
//   import { parseHandHistoryText, handClass } from "./parse.mjs";
//   const { hands, preamble } = parseHandHistoryText(text, { source: "file.txt" });
//
// Every line the parser does not recognise is kept in `hand.unknownLines`
// (with its section), so new GG lines (fees, All-In Fortune, jackpot, run it
// twice, cash-out) show up instead of being dropped.

export const RANKS = "23456789TJQKA";

/** "$1,234.5" -> 123450 (cents) */
export function cents(s) {
  const v = Number(String(s).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(v)) throw new Error(`not an amount: ${s}`);
  return Math.round(v * 100);
}

/** ["As","Kd"] -> "AKo"; ["7s","7d"] -> "77" (chart names, high rank first). */
export function handClass(cards) {
  if (!cards || cards.length !== 2) return null;
  const [a, b] = cards;
  const ra = RANKS.indexOf(a[0]);
  const rb = RANKS.indexOf(b[0]);
  if (ra < 0 || rb < 0) throw new Error(`bad cards: ${cards.join(" ")}`);
  if (ra === rb) return a[0] + b[0];
  const [hi, lo] = ra > rb ? [a, b] : [b, a];
  return hi[0] + lo[0] + (a[1] === b[1] ? "s" : "o");
}

/** True when the two hole cards and three board cards make a straight flush (AoF Jackpot rule). */
export function straightFlushWithBothHoleCards(hole, board) {
  if (!hole || hole.length !== 2 || !board || board.length < 3) return false;
  if (hole[0][1] !== hole[1][1]) return false;
  const suit = hole[0][1];
  const have = new Set([...hole, ...board].filter((c) => c[1] === suit).map((c) => RANKS.indexOf(c[0])));
  const h = hole.map((c) => RANKS.indexOf(c[0]));
  // windows of five ranks: A-5 (wheel) up to T-A
  for (let top = 3; top <= 12; top++) {
    const win = top === 3 ? [12, 0, 1, 2, 3] : [top - 4, top - 3, top - 2, top - 1, top];
    if (win.every((r) => have.has(r)) && h.every((r) => win.includes(r))) return true;
  }
  return false;
}

const RE = {
  header:
    /^Poker Hand #(\S+): (Hold'em|Omaha|[^(]+?) (No Limit|Pot Limit|Fixed Limit) \(\$([\d.,]+)\/\$([\d.,]+)(?: - [^)]*)?\) - (\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/,
  table: /^Table '(.+)' (\d+)-max Seat #(\d+) is the button$/,
  seat: /^Seat (\d+): (.+) \(\$([\d.,]+) in chips\)(.*)$/,
  street: /^\*\*\* ([A-Z ]+?) \*\*\*(.*)$/,
  uncalled: /^Uncalled bet \(\$([\d.,]+)\) returned to (.+)$/,
  totalPot: /^Total pot \$([\d.,]+)(.*)$/,
  board: /^Board \[(.+)\]$/,
  cardsList: /\[([^\]]*)\]/g,
};

function splitBlocks(text) {
  const lines = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  const preamble = [];
  let cur = null;
  for (const line of lines) {
    if (line.startsWith("Poker Hand #")) {
      if (cur) blocks.push(cur);
      cur = [line];
    } else if (cur) cur.push(line);
    else if (line.trim()) preamble.push(line);
  }
  if (cur) blocks.push(cur);
  return { blocks, preamble };
}

/** The player name a line starts with ("<name>: ..." or "<name> collected ..."), longest match. */
function lineOwner(line, names, sep) {
  let best = null;
  for (const n of names) if (line.startsWith(n + sep) && (!best || n.length > best.length)) best = n;
  return best;
}

function cardsIn(s) {
  return s.trim().split(/\s+/).filter(Boolean);
}

/**
 * Parse one hand (array of lines). Returns null for text that is not a hand.
 * Positions come from the button and the seats dealt in: clockwise from the
 * button, the next seats are SB and BB; with four players the seat before the
 * button is CO. Heads-up the button is the small blind.
 */
export function parseHand(lines, source = null) {
  const h = {
    id: null,
    source,
    game: null,
    limit: null,
    stake: null, // { sb, bb } in cents
    time: null, // as printed: "YYYY-MM-DDTHH:MM:SS" (client time zone)
    table: null,
    maxSeats: null,
    buttonSeat: null,
    seats: [], // { seat, name, stack (cents), note }
    players: {}, // name -> per-player record
    posts: [], // { name, kind, amount }
    actions: [], // every action line in order: { street, name, type, amount, to, allIn }
    uncalled: [],
    shows: [], // { name, cards }
    boards: [], // street lines: { street, cards }
    board: [],
    collected: [], // { name, amount, from }
    totalPot: null,
    potFields: null, // "| Rake $x | Jackpot $y ..." from the Total pot line, if any
    summary: [], // per-seat summary lines, parsed
    markers: [], // "*** X ***" section markers, in order
    unknownLines: [], // { section, line }
    warnings: [],
    irregular: false, // a preflop actor is missing or out of order
  };
  let section = "header";
  const names = [];
  const isName = (n) => names.includes(n);

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;

    let m;
    if (i === 0) {
      m = RE.header.exec(t);
      if (!m) return null;
      h.id = m[1];
      h.game = m[2];
      h.limit = m[3];
      h.stake = { sb: cents(m[4]), bb: cents(m[5]) };
      h.time = `${m[6]}-${m[7]}-${m[8]}T${m[9]}:${m[10]}:${m[11]}`;
      continue;
    }
    if ((m = RE.street.exec(t))) {
      section = m[1].trim();
      h.markers.push(section);
      const rest = m[2].trim();
      if (rest) {
        const all = [...rest.matchAll(RE.cardsList)].map((x) => cardsIn(x[1]));
        h.boards.push({ street: section, cards: all.flat() });
      }
      continue;
    }
    if (section === "header") {
      if ((m = RE.table.exec(t))) {
        h.table = m[1];
        h.maxSeats = Number(m[2]);
        h.buttonSeat = Number(m[3]);
        continue;
      }
      if ((m = RE.seat.exec(t))) {
        const s = { seat: Number(m[1]), name: m[2], stack: cents(m[3]), note: m[4].trim() || null };
        h.seats.push(s);
        names.push(s.name);
        h.players[s.name] = { name: s.name, seat: s.seat, stack: s.stack, note: s.note, cards: null, dealt: false };
        continue;
      }
      const who = lineOwner(t, names, ": ");
      if (who) {
        const rest = t.slice(who.length + 2);
        if ((m = /^posts (small blind|big blind|ante|straddle|missed blind|dead blind|small & big blinds) \$([\d.,]+)(?: and is all-in)?$/.exec(rest))) {
          h.posts.push({ name: who, kind: m[1], amount: cents(m[2]) });
          continue;
        }
      }
      h.unknownLines.push({ section, line: t });
      continue;
    }
    if (section === "HOLE CARDS" && t.startsWith("Dealt to ")) {
      const rest = t.slice("Dealt to ".length);
      const mm = /^(.*?)(?: \[([^\]]*)\])?$/.exec(rest);
      const who = mm && names.find((n) => n === mm[1]);
      if (who) {
        h.players[who].dealt = true;
        if (mm[2]) h.players[who].cards = cardsIn(mm[2]);
        continue;
      }
      h.unknownLines.push({ section, line: t });
      continue;
    }
    if (section === "SUMMARY") {
      if ((m = RE.totalPot.exec(t))) {
        h.totalPot = cents(m[1]);
        const extra = m[2].trim();
        if (extra) {
          h.potFields = {};
          for (const part of extra.split("|").map((x) => x.trim()).filter(Boolean)) {
            const pm = /^(.+?) \$([\d.,]+)$/.exec(part);
            if (pm) h.potFields[pm[1]] = cents(pm[2]);
            else h.unknownLines.push({ section, line: part });
          }
        }
        continue;
      }
      if ((m = RE.board.exec(t))) {
        h.board = cardsIn(m[1]);
        continue;
      }
      if ((m = /^Seat (\d+): (.+)$/.exec(t))) {
        const seat = Number(m[1]);
        const s = h.seats.find((x) => x.seat === seat);
        if (s && m[2].startsWith(s.name)) {
          let rest = m[2].slice(s.name.length).trim();
          const pos = /^\((button|small blind|big blind)\)\s*/.exec(rest);
          if (pos) rest = rest.slice(pos[0].length);
          const row = { seat, name: s.name, label: pos ? pos[1] : null, text: rest };
          let sm;
          if ((sm = /^showed \[([^\]]+)\] and (won|lost)(?: \(\$([\d.,]+)\))? with (.+)$/.exec(rest))) {
            Object.assign(row, { kind: "showed", cards: cardsIn(sm[1]), result: sm[2], amount: sm[3] ? cents(sm[3]) : 0, made: sm[4] });
          } else if ((sm = /^collected \(\$([\d.,]+)\)$/.exec(rest))) {
            Object.assign(row, { kind: "collected", amount: cents(sm[1]) });
          } else if (/^folded before Flop/.test(rest)) {
            Object.assign(row, { kind: "folded", street: "preflop" });
          } else if ((sm = /^folded on the (Flop|Turn|River)/.exec(rest))) {
            Object.assign(row, { kind: "folded", street: sm[1].toLowerCase() });
          } else if (/^mucked/.test(rest)) {
            Object.assign(row, { kind: "mucked" });
          } else {
            Object.assign(row, { kind: "unknown" });
            h.unknownLines.push({ section, line: t });
          }
          h.summary.push(row);
          continue;
        }
      }
      h.unknownLines.push({ section, line: t });
      continue;
    }
    // action sections (HOLE CARDS, FLOP, TURN, RIVER, SHOWDOWN, and any other street)
    if ((m = RE.uncalled.exec(t)) && isName(m[2])) {
      h.uncalled.push({ name: m[2], amount: cents(m[1]) });
      continue;
    }
    const owner = lineOwner(t, names, ": ");
    if (owner) {
      const rest = t.slice(owner.length + 2);
      const street = section;
      let am;
      if (rest === "folds") {
        h.actions.push({ street, name: owner, type: "fold" });
        continue;
      }
      if (rest === "checks") {
        h.actions.push({ street, name: owner, type: "check" });
        continue;
      }
      if ((am = /^calls \$([\d.,]+)( and is all-in)?$/.exec(rest))) {
        h.actions.push({ street, name: owner, type: "call", amount: cents(am[1]), allIn: !!am[2] });
        continue;
      }
      if ((am = /^bets \$([\d.,]+)( and is all-in)?$/.exec(rest))) {
        h.actions.push({ street, name: owner, type: "bet", amount: cents(am[1]), allIn: !!am[2] });
        continue;
      }
      if ((am = /^raises \$([\d.,]+) to \$([\d.,]+)( and is all-in)?$/.exec(rest))) {
        h.actions.push({ street, name: owner, type: "raise", amount: cents(am[1]), to: cents(am[2]), allIn: !!am[3] });
        continue;
      }
      if ((am = /^shows \[([^\]]*)\](.*)$/.exec(rest))) {
        h.shows.push({ name: owner, cards: cardsIn(am[1]), street });
        continue;
      }
      if ((am = /^(mucks hand|doesn't show hand)/.exec(rest))) {
        h.shows.push({ name: owner, cards: null, street, mucked: true });
        continue;
      }
    }
    const coll = lineOwner(t, names, " collected ");
    if (coll) {
      const rest = t.slice(coll.length);
      const cm = /^ collected \$([\d.,]+) from (?:the )?(.+)$/.exec(rest);
      if (cm) {
        h.collected.push({ name: coll, amount: cents(cm[1]), from: cm[2] });
        continue;
      }
    }
    h.unknownLines.push({ section, line: t });
  }

  derive(h);
  return h;
}

/** Contributions, results, positions and the preflop decision tree of one hand. */
function derive(h) {
  const dealt = h.seats.filter((s) => h.players[s.name].dealt).map((s) => s.seat).sort((a, b) => a - b);
  h.dealtSeats = dealt;
  h.nDealt = dealt.length;
  h.dealtNames = dealt.map((seat) => h.seats.find((s) => s.seat === seat).name);

  // money: what each player put in, and took out
  for (const p of Object.values(h.players)) Object.assign(p, { put: 0, collected: 0, streetPut: 0 });
  for (const ps of h.posts) h.players[ps.name].put += ps.amount;
  // blinds count towards the preflop street total ("raises $X to $Y" is a street total)
  for (const ps of h.posts) if (ps.kind !== "ante") h.players[ps.name].streetPut += ps.amount;
  let street = null;
  for (const a of h.actions) {
    if (a.street !== street) {
      street = a.street;
      if (street !== "HOLE CARDS") for (const p of Object.values(h.players)) p.streetPut = 0;
    }
    const p = h.players[a.name];
    if (a.type === "call" || a.type === "bet") {
      p.put += a.amount;
      p.streetPut += a.amount;
    } else if (a.type === "raise") {
      p.put += a.to - p.streetPut;
      p.streetPut = a.to;
    }
  }
  for (const u of h.uncalled) h.players[u.name].put -= u.amount;
  for (const c of h.collected) h.players[c.name].collected += c.amount;
  for (const p of Object.values(h.players)) {
    p.net = p.collected - p.put;
    p.end = p.stack + p.net; // stack after the hand, before any fee, top-up or chip removal
    delete p.streetPut;
  }
  const sumPut = Object.values(h.players).reduce((s, p) => s + p.put, 0);
  const sumColl = Object.values(h.players).reduce((s, p) => s + p.collected, 0);
  h.check = {
    potEqualsPut: h.totalPot === sumPut,
    collectedEqualsPot: h.totalPot === sumColl,
    netSumsToZero: sumPut === sumColl,
  };
  if (!h.check.potEqualsPut) h.warnings.push(`total pot ${h.totalPot} != chips put in ${sumPut}`);
  if (!h.check.netSumsToZero) h.warnings.push(`collected ${sumColl} != put in ${sumPut} (pot rake or fee?)`);

  // positions: clockwise from the button
  const n = dealt.length;
  const btnIdx = dealt.indexOf(h.buttonSeat);
  h.positions = {};
  h.order = []; // preflop order of names
  if (btnIdx < 0) {
    h.warnings.push(`button seat ${h.buttonSeat} not dealt in`);
  } else if (n === 2) {
    const btn = dealt[btnIdx];
    const bb = dealt[(btnIdx + 1) % n];
    h.positions[seatName(h, btn)] = "BTN"; // heads-up: the button posts the small blind
    h.positions[seatName(h, bb)] = "BB";
    h.order = [seatName(h, btn), seatName(h, bb)];
  } else if (n >= 3) {
    const after = (k) => dealt[(btnIdx + k) % n];
    const labels = n === 3 ? ["BTN", "SB", "BB"] : n === 4 ? ["CO", "BTN", "SB", "BB"] : null;
    if (!labels) h.warnings.push(`${n} players dealt in`);
    else {
      // seats clockwise from the button: BTN, SB, BB, (CO)
      const cw = [after(0), after(1), after(2), ...(n === 4 ? [after(3)] : [])];
      const byLabel = n === 3 ? { BTN: cw[0], SB: cw[1], BB: cw[2] } : { BTN: cw[0], SB: cw[1], BB: cw[2], CO: cw[3] };
      for (const l of labels) h.positions[seatName(h, byLabel[l])] = l;
      h.order = labels.map((l) => seatName(h, byLabel[l]));
    }
  }
  for (const [name, pos] of Object.entries(h.positions)) h.players[name].position = pos;
  // blinds must agree with the positions
  const sbPost = h.posts.filter((p) => p.kind === "small blind").map((p) => p.name);
  const bbPost = h.posts.filter((p) => p.kind === "big blind").map((p) => p.name);
  const sbName = Object.keys(h.positions).find((k) => h.positions[k] === (n === 2 ? "BTN" : "SB"));
  const bbName = Object.keys(h.positions).find((k) => h.positions[k] === "BB");
  h.blindsOk = sbPost.length === 1 && bbPost.length === 1 && sbPost[0] === sbName && bbPost[0] === bbName;
  if (!h.blindsOk) h.warnings.push(`blinds do not match positions (SB ${sbPost}, BB ${bbPost})`);

  // preflop decisions: every voluntary action is all chips in (J) or fold (F)
  const pre = h.actions.filter((a) => a.street === "HOLE CARDS");
  h.decisions = [];
  let id = "";
  let expected = 0;
  for (const a of pre) {
    const letter = a.type === "fold" ? "F" : a.type === "call" || a.type === "raise" || a.type === "bet" ? "J" : null;
    if (!letter) {
      h.warnings.push(`preflop action ${a.type} by ${a.name}`);
      continue;
    }
    while (expected < h.order.length && h.order[expected] !== a.name) {
      h.warnings.push(`no preflop action for ${h.positions[h.order[expected]]}`);
      h.irregular = true;
      expected++;
    }
    if (expected >= h.order.length) {
      h.warnings.push(`out-of-order preflop action by ${a.name}`);
      h.irregular = true;
    }
    const p = h.players[a.name];
    h.decisions.push({ name: a.name, position: p.position ?? null, node: id, act: letter, type: a.type, allIn: !!a.allIn, raw: a });
    id += letter;
    expected++;
  }
  h.preflopId = id;

  // effective stacks of the players still in at each decision (8 bb tree or not)
  for (const d of h.decisions) {
    const idx = h.decisions.indexOf(d);
    const folded = new Set(h.decisions.slice(0, idx).filter((x) => x.act === "F").map((x) => x.name));
    const live = h.order.filter((nm) => !folded.has(nm));
    d.liveStacks = live.map((nm) => {
      const own = h.players[nm].stack;
      const others = live.filter((x) => x !== nm).map((x) => h.players[x].stack);
      return { name: nm, eff: Math.min(own, Math.max(0, ...others)) };
    });
  }

  // showdown: two or more players showed cards and the pot was contested
  const shown = h.shows.filter((s) => s.cards && s.cards.length === 2);
  h.showdown = shown.length >= 2;
  for (const s of shown) {
    h.players[s.name].shown = s.cards;
    if (!h.players[s.name].cards) h.players[s.name].cards = s.cards;
  }
  const fullBoard = h.board.length ? h.board : lastBoard(h);
  h.board = fullBoard;
  h.jackpotHands = shown
    .filter((s) => fullBoard.length >= 5 && straightFlushWithBothHoleCards(s.cards, fullBoard))
    .map((s) => s.name);

  // GG reward and fee lines, wherever they appear (none in the 2026-12-05 export)
  const REWARD = /fortune|jackpot|bingo|cash ?drop|rake|fee|prize|bounty|insurance|cash ?out/i;
  h.rewardLines = [
    ...h.unknownLines.filter((u) => REWARD.test(u.line)).map((u) => u.line),
    ...Object.entries(h.potFields ?? {}).map(([k, v]) => `${k} ${v}`),
  ];
  h.seatsNotDealt = h.seats.filter((s) => !h.players[s.name].dealt).length;
}

function lastBoard(h) {
  if (!h.boards.length) return [];
  const last = h.boards[h.boards.length - 1];
  return last.cards;
}

function seatName(h, seat) {
  return h.seats.find((s) => s.seat === seat).name;
}

/** Parse a whole export file. */
export function parseHandHistoryText(text, { source = null } = {}) {
  const { blocks, preamble } = splitBlocks(text);
  const hands = [];
  const rejected = [];
  for (const b of blocks) {
    const hand = parseHand(b, source);
    if (hand) hands.push(hand);
    else rejected.push(b[0]);
  }
  return { hands, preamble, rejected };
}
