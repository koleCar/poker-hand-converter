/**
 * The board a tree row shows (`boardCards`): a nodelock's in the library's
 * suits, as its row stores it; a Custom solver row's (`isCustomRow`) in the
 * suits the spot was entered in, its turn and river relabelled with them.
 */
import { pickedFlop } from "../../door";
import { isCustomRow, type NodeLockRow } from "../data";
import { boardCards } from "./model";

export function rowBoard(row: Pick<NodeLockRow, "flop" | "turn" | "river" | "street" | "set_id" | "summary_json">): string[] {
  const cards = boardCards(row);
  if (!isCustomRow(row)) return cards;
  const entered = (row.summary_json as { view?: { flop?: unknown } } | null)?.view?.flop;
  const flop = typeof entered === "string" && entered.length === 6 ? (entered.match(/../g) ?? []) : null;
  if (!flop) return cards;
  try {
    const picked = pickedFlop(flop);
    return [...flop, ...cards.slice(3).map((card) => picked.toPicked(card))];
  } catch {
    return cards;
  }
}
