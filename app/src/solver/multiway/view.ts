/**
 * What the three-way result view shows at a decision (`docs/MULTIWAY.md` §5
 * M6), pure: the acting seat's strategy as the Library's grid model
 * (`StrategyModel`: the 169 classes, each action's share, combos and EV),
 * every seat's EV and range at the node, and the hand filter's data (made
 * hands, draws, suits; no equity buckets: there is no heads-up equity
 * table for three seats).
 *
 * EVs are in big blinds, net from the flop (a river's shifted by
 * `Layer.offset`), each seat's averaged over its own reach at the node.
 */
import {
  actionColours,
  classOfCombo,
  comboCards,
  comboIds,
  comboText,
  cardIndex,
  handFeatures,
  passes,
  filterActive,
  type ExploreCombo,
  type HandFeature,
  type HandFilter,
  type MultiwayChunk,
  type RangeData,
  type SolverDict,
  type StrategyModel,
} from "../door";
import type { Layer } from "./walk";

const RANKS = "AKQJT98765432";

/** A grid cell's class name: pairs on the diagonal, suited above it, offsuit below. */
export function className(k: number): string {
  const row = Math.floor(k / 13);
  const col = k % 13;
  if (row === col) return `${RANKS[row]}${RANKS[col]}`;
  return row < col ? `${RANKS[row]}${RANKS[col]}s` : `${RANKS[col]}${RANKS[row]}o`;
}

/** Combos of a class: 6 of a pair, 4 suited, 12 offsuit. */
export function classSize(k: number): number {
  const row = Math.floor(k / 13);
  const col = k % 13;
  return row === col ? 6 : row < col ? 4 : 12;
}

/**
 * Per hand of `seat`: the weight of the other two seats' deals that share
 * no card with it nor with each other (their reach at the node; a folded
 * seat's too, its hands still block). A hand's EV in the chunk is over
 * those deals, so a seat's EV over its range weighs each hand by its reach
 * times this: the seat's value at the node exactly (at the root, the
 * game's). By inclusion-exclusion over the cards: O(hands × hands).
 */
export function compatibleWeights(chunk: MultiwayChunk, reach: readonly Float64Array[], seat: number): Float64Array {
  const others = [0, 1, 2].filter((p) => p !== seat && p < chunk.header.players);
  const mine = chunk.hands[seat];
  const out = new Float64Array(mine.length);
  if (others.length === 1) {
    const [q] = others;
    const cards = Array.from(chunk.hands[q], (combo) => comboCards(combo));
    mine.forEach((combo, i) => {
      const [a, b] = comboCards(combo);
      let sum = 0;
      cards.forEach(([x, y], j) => {
        if (x !== a && x !== b && y !== a && y !== b) sum += reach[q][j];
      });
      out[i] = sum;
    });
    return out;
  }
  const [q, r] = others;
  // The last seat's reach by card and by card pair, and in all.
  const byCard = new Float64Array(52);
  const byPair = new Float64Array(52 * 52);
  let total = 0;
  chunk.hands[r].forEach((combo, k) => {
    const w = reach[r][k];
    if (w === 0) return;
    const [x, y] = comboCards(combo);
    byCard[x] += w;
    byCard[y] += w;
    byPair[x * 52 + y] += w;
    byPair[y * 52 + x] += w;
    total += w;
  });
  const qCards = Array.from(chunk.hands[q], (combo) => comboCards(combo));
  mine.forEach((combo, i) => {
    const [a, b] = comboCards(combo);
    let sum = 0;
    qCards.forEach(([x, y], j) => {
      const w = reach[q][j];
      if (w === 0 || x === a || x === b || y === a || y === b) return;
      // The last seat's deals with none of a, b, x, y.
      const cards = [a, b, x, y];
      let free = total;
      for (const c of cards) free -= byCard[c];
      for (let u = 0; u < 4; u += 1) for (let v = u + 1; v < 4; v += 1) free += byPair[cards[u] * 52 + cards[v]];
      sum += w * free;
    });
    out[i] = sum;
  });
  return out;
}

/** A seat at a node: in or out, its range's size there and its EV. */
export interface SeatAt {
  seat: number;
  name: string;
  live: boolean;
  acting: boolean;
  /** Combos of its range that get here (reach summed). */
  combos: number;
  /** Its EV over its reach, bb, net from the flop; null when out (or nothing of it gets here). */
  ev: number | null;
  /** Per grid class: how much of the class gets here, 0..1 of its combos on this board. */
  classes: number[];
}

/** Every seat at an action node of a layer. */
export function seatsAt(layer: Layer, node: number, board: readonly string[]): SeatAt[] {
  const { chunk, offset } = layer;
  const at = chunk.nodes[node];
  const reach = chunk.ranges(node);
  const dead = new Set(board.map(cardIndex));
  return chunk.header.seats.map((name, seat) => {
    const hands = chunk.hands[seat];
    const r = reach[seat];
    const ev = at.live[seat] ? chunk.ev(node, seat) : null;
    const weight = new Float64Array(169);
    const count = new Float64Array(169);
    const compatible = ev ? compatibleWeights(chunk, reach, seat) : null;
    let combos = 0;
    let sum = 0;
    let norm = 0;
    hands.forEach((combo, i) => {
      const [x, y] = comboCards(combo);
      if (dead.has(x) || dead.has(y)) return;
      const k = classOfCombo(combo);
      weight[k] += r[i];
      combos += r[i];
      if (ev && compatible) {
        sum += r[i] * compatible[i] * (ev[i] + offset[seat]);
        norm += r[i] * compatible[i];
      }
    });
    // A class's combos on this board: those with no board card.
    for (let k = 0; k < 169; k += 1) count[k] = classSize(k);
    for (const combo of boardFreeCounts(dead)) count[combo.k] -= combo.n;
    return {
      seat,
      name,
      live: at.live[seat],
      acting: at.kind === "action" && at.player === seat,
      combos,
      ev: ev && norm > 0 ? sum / norm : null,
      classes: Array.from(weight, (w, k) => (count[k] > 0 ? Math.min(1, w / count[k]) : 0)),
    };
  });
}

/** Per class, how many of its combos the board's cards take out. */
function boardFreeCounts(dead: ReadonlySet<number>): Array<{ k: number; n: number }> {
  const out = new Map<number, number>();
  for (let combo = 0; combo < 1326; combo += 1) {
    const [a, b] = comboCards(combo);
    if (!dead.has(a) && !dead.has(b)) continue;
    const k = classOfCombo(combo);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return [...out].map(([k, n]) => ({ k, n }));
}

/** The acting seat's hands through the filter (1 passes), or null with none active. */
export function filterMask(data: RangeData | null, filter: HandFilter): Uint8Array | null {
  if (!data || !filterActive(filter)) return null;
  const p = data.ranges.actor;
  return Uint8Array.from(data.ranges.sides[p].hands, (_, i) => (passes(filter, comboIds(data.cards[p][i], data.features[p][i], Number.NaN)) ? 1 : 0));
}

/**
 * The hand filter's data at a decision: the acting seat's hands, what each
 * makes on the board, by class, and its strategy. `HandFilters` reads the
 * actor's side only; both sides are the actor's here.
 */
export function filterData(layer: Layer, node: number, board: readonly string[]): RangeData {
  const { chunk } = layer;
  const at = chunk.nodes[node];
  const a = at.player;
  const hands = chunk.hands[a];
  const reach = chunk.ranges(node)[a];
  const cards = Array.from(hands, (combo) => comboText(combo));
  const boardIdx = board.map(cardIndex);
  const features: HandFeature[] = handFeatures(hands, boardIdx);
  const byClass: number[][] = Array.from({ length: 169 }, () => []);
  hands.forEach((combo, i) => {
    if (reach[i] > 0) byClass[classOfCombo(combo)].push(i);
  });
  const side = { player: 0 as const, position: chunk.header.seats[a], hands, reach, ev: null, invested: 0 };
  return {
    key: `${chunk.header.board.join("")}|${board.join("")}|${node}|${a}`,
    ranges: { board: boardIdx, pot: at.pot, actor: 0, sides: [side, side] },
    cards: [cards, cards],
    features: [features, features],
    byClass: [byClass, byClass],
    equity: null,
    strategy: chunk.strategy(node),
    actions: at.labels.length,
  };
}

/**
 * The acting seat's decision as the Library's grid model. `include` (per
 * hand of the actor) keeps the hands a filter lets through.
 */
export function strategyModel(layer: Layer, node: number, board: readonly string[], t: SolverDict, key: string, include?: Uint8Array | null, category?: (k: number) => string | null): StrategyModel {
  const { chunk, offset } = layer;
  const at = chunk.nodes[node];
  const a = at.player;
  const hands = chunk.hands[a];
  const m = hands.length;
  const reach = chunk.ranges(node)[a];
  const strategy = chunk.strategy(node);
  const actionEv = chunk.actionEv(node);
  const k = at.labels.length;
  const shift = offset[a];
  const dead = new Set(board.map(cardIndex));
  // An action's EV over the hands taking it weighs each by its reach and its opponents' deals (`compatibleWeights`).
  const compatible = compatibleWeights(chunk, chunk.ranges(node), a);

  const combos = new Float64Array(169);
  const weight = new Float64Array(169);
  const freq = new Float64Array(169 * k);
  const ev = new Float64Array(169 * k);
  const plainFreq = new Float64Array(169 * k);
  const plainEv = new Float64Array(169 * k);
  const totals = new Float64Array(k);
  const wholeTotals = new Float64Array(k);
  const evSum = new Float64Array(k);
  const evWeight = new Float64Array(k);
  let all = 0;
  const texts = Array.from(hands, (combo) => comboText(combo));
  for (let i = 0; i < m; i += 1) {
    const [x, y] = comboCards(hands[i]);
    if (dead.has(x) || dead.has(y)) continue;
    const r = reach[i];
    for (let c = 0; c < k; c += 1) wholeTotals[c] += r * strategy[c * m + i];
    if (include && !include[i]) continue;
    const cls = classOfCombo(hands[i]);
    combos[cls] += 1;
    weight[cls] += r;
    all += r;
    for (let c = 0; c < k; c += 1) {
      const s = strategy[c * m + i];
      const e = actionEv[c * m + i] + shift;
      freq[cls * k + c] += r * s;
      ev[cls * k + c] += r * s * e;
      plainFreq[cls * k + c] += s;
      plainEv[cls * k + c] += e;
      totals[c] += r * s;
      evSum[c] += r * s * compatible[i] * e;
      evWeight[c] += r * s * compatible[i];
    }
  }
  const colours = actionColours(at.actions.map((x) => ({ kind: x.kind, amount: x.amount })));
  return {
    id: `mw|${key}`,
    actor: chunk.header.seats[a],
    reach: all,
    board: [...board],
    category,
    actions: at.actions.map((x, c) => ({
      key: x.label,
      label: t.action(x.kind, x.sizePot, x.amount),
      short: t.short(x.kind, x.sizePot, x.amount),
      colour: colours[c],
      kind: x.kind,
      amount: x.amount,
      size: x.kind === "bet" ? t.zoom.size(x.amount) : null,
      share: all > 0 ? totals[c] / all : 0,
      combos: totals[c],
      ev: totals[c] > 1e-9 && evWeight[c] > 0 ? evSum[c] / evWeight[c] : null,
      hidden: wholeTotals[c] < 0.5,
    })),
    classes: Array.from({ length: 169 }, (_, cls) => {
      const w = weight[cls];
      const n = combos[cls];
      const f: number[] = [];
      const e: number[] = [];
      let value = 0;
      for (let c = 0; c < k; c += 1) {
        const fc = n === 0 ? 0 : w > 0 ? freq[cls * k + c] / w : plainFreq[cls * k + c] / n;
        const taken = freq[cls * k + c];
        const ec = n === 0 ? 0 : w > 0 && taken > 0 ? ev[cls * k + c] / taken : plainEv[cls * k + c] / n;
        f.push(fc);
        e.push(ec);
        value += fc * ec;
      }
      return {
        state: n === 0 ? "absent" : w === 0 ? "faint" : "in",
        fill: n > 0 ? Math.min(1, w / n) : 0,
        freq: f,
        ev: e,
        value,
      } as const;
    }),
    combos: (cls) => {
      const out: ExploreCombo[] = [];
      for (let i = 0; i < m; i += 1) {
        if (classOfCombo(hands[i]) !== cls || (include && !include[i])) continue;
        const f: number[] = [];
        const e: number[] = [];
        let value = 0;
        for (let c = 0; c < k; c += 1) {
          const s = strategy[c * m + i];
          const x = actionEv[c * m + i] + shift;
          f.push(s);
          e.push(x);
          value += s * x;
        }
        out.push({ cards: texts[i], weight: reach[i], freq: f, ev: e, value });
      }
      return out.sort((x, y) => y.weight - x.weight || x.cards.localeCompare(y.cards));
    },
  };
}

/** Each action's share of the actor's range at a node (the strip's options). */
export function actionShares(chunk: MultiwayChunk, node: number): number[] {
  return chunk.frequency(node);
}
