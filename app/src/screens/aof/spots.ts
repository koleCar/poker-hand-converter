/**
 * (AoF tracker AT7) The spots of one table size and how the screen moves
 * between them. A spot is a node of the table: its id is the actions before
 * the actor, one letter per seat from the first (`J` all in, `F` fold), so
 * `""` is the first seat opening and `"JJF"` the big blind against CO and
 * BTN (`core/rail-aof/src/tree.rs`). 4-max has 14 spots, 3-handed 6.
 *
 * The matrix (design AT-B on the canvas page `ideas-aoftrack`) has a row per
 * seat to act and a column per number of all-ins before it; within a cell
 * the spots follow the table's order. The keys: 1-4 a row (again: the next
 * spot of the row), the arrows, F / A / Backspace build the line, Esc back to
 * the first seat's open. Pure, so the tests run it
 * (`tests/test/appAof.test.ts`).
 */

export type TableSize = 3 | 4;

const SEATS: Record<TableSize, readonly string[]> = {
  4: ["CO", "BTN", "SB", "BB"],
  3: ["BTN", "SB", "BB"],
};

/** The seats of a size, first to act first. */
export function seatsOf(size: TableSize): readonly string[] {
  return SEATS[size];
}

/** The seats (indices) all in before the actor. */
export function jammers(id: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < id.length; i++) if (id[i] === "J") out.push(i);
  return out;
}

/** Everyone folded to the big blind: no decision. */
function isWalk(id: string, size: number): boolean {
  return id.length === size - 1 && !id.includes("J");
}

const ORDERS = new Map<number, readonly string[]>();

/** Every spot of a size, in the table's order: by seat, then by all-ins before it. */
export function orderedSpots(size: TableSize): readonly string[] {
  const known = ORDERS.get(size);
  if (known) return known;
  const ids: string[] = [];
  for (let len = 0; len < size; len++) {
    for (let mask = 0; mask < 1 << len; mask++) {
      let id = "";
      for (let i = 0; i < len; i++) id += (mask >> (len - 1 - i)) & 1 ? "J" : "F";
      if (!isWalk(id, size)) ids.push(id);
    }
  }
  const rank = (id: string) => [id.length, jammers(id).length, ...jammers(id)];
  ids.sort((a, b) => {
    const x = rank(a);
    const y = rank(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] ?? 0) - (y[i] ?? 0);
      if (d !== 0) return d;
    }
    return 0;
  });
  ORDERS.set(size, ids);
  return ids;
}

/** The matrix: per seat to act, per number of all-ins before it, the spots. */
export function spotRows(size: TableSize): string[][][] {
  return Array.from({ length: size }, (_, seat) => {
    const cols: string[][] = Array.from({ length: size }, () => []);
    for (const id of orderedSpots(size)) if (id.length === seat) cols[jammers(id).length]?.push(id);
    return cols;
  });
}

/** One seat's spots, left to right. */
export function rowSpots(seat: number, size: TableSize): string[] {
  return (spotRows(size)[seat] ?? []).flat();
}

/** The seat to act and the seats all in before it (names; `vs` joined by "+", empty first in). */
export function spotParts(id: string, size: TableSize): { actor: string; allIn: string[]; vs: string } {
  const seats = seatsOf(size);
  const allIn = jammers(id).map((i) => seats[i] ?? "");
  return { actor: seats[id.length] ?? "", allIn, vs: allIn.join("+") };
}

/** All in facing a jam is a call; first in, a jam. */
export function verbOf(id: string): "jam" | "call" {
  return id.includes("J") ? "call" : "jam";
}

/** The spot nearest `id` in another seat's row: the same number of all-ins if it has one. */
export function toSeat(id: string, seat: number, size: TableSize): string {
  const rows = spotRows(size);
  const c = jammers(id).length;
  const from = rows[Math.min(id.length, size - 1)]?.[c] ?? [];
  const index = Math.max(0, from.indexOf(id));
  const cols = rows[seat] ?? [];
  for (let d = 0; d < size; d++) {
    for (const cc of [c - d, c + d]) {
      const cell = cols[cc];
      if (cell && cell.length > 0) return cell[Math.min(index, cell.length - 1)] as string;
    }
  }
  return orderedSpots(size)[0] as string;
}

/** The line one more fold, or all-in, longer; `null` past the last seat (or into the walk). */
export function lineFold(id: string, size: TableSize): string | null {
  return id.length >= size - 1 || isWalk(`${id}F`, size) ? null : `${id}F`;
}

export function lineAllIn(id: string, size: TableSize): string | null {
  return id.length >= size - 1 ? null : `${id}J`;
}

export function lineUndo(id: string): string | null {
  return id.length > 0 ? id.slice(0, -1) : null;
}

/** The same spot by its seats at another size (`SB vs BTN` at 4-max and 3-handed), else the first. */
export function spotAtSize(id: string, from: TableSize, to: TableSize): string {
  const want = spotParts(id, from);
  const found = orderedSpots(to).find((other) => {
    const p = spotParts(other, to);
    return p.actor === want.actor && p.vs === want.vs;
  });
  return found ?? (orderedSpots(to)[0] as string);
}

/**
 * The matrix's keys. `spot` is where the screen stands; `all`: "All spots"
 * is shown (a row's digit then goes to that row's first spot, not the next).
 * Returns the spot to go to, `"bump"` at an edge (nothing to move to), or
 * `null` for a key that is not the matrix's.
 */
export function matrixKey(key: string, spot: string, size: TableSize, all: boolean): string | "bump" | null {
  const seat = Math.min(spot.length, size - 1);
  const row = rowSpots(seat, size);
  const at = row.indexOf(spot);
  const lower = key.length === 1 ? key.toLowerCase() : key;
  if (/^[1-9]$/.test(key)) {
    const r = Number(key) - 1;
    if (r >= size) return null;
    if (r === spot.length && !all) return row[(at + 1) % row.length] ?? spot;
    return toSeat(spot, r, size);
  }
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const to = at + (key === "ArrowRight" ? 1 : -1);
    return to < 0 || to >= row.length ? "bump" : (row[to] as string);
  }
  if (key === "ArrowUp" || key === "ArrowDown") {
    const r = seat + (key === "ArrowDown" ? 1 : -1);
    return r < 0 || r >= size ? "bump" : toSeat(spot, r, size);
  }
  if (lower === "f" || lower === "a" || lower === "j" || key === "Backspace") {
    const next = lower === "f" ? lineFold(spot, size) : key === "Backspace" ? lineUndo(spot) : lineAllIn(spot, size);
    return next ?? "bump";
  }
  return null;
}
