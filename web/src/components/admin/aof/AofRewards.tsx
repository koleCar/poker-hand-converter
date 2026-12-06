"use client";

/**
 * What GG's rewards pay (`rail-aof-rewards/1`): per 100 hands, the game's
 * result after rake, each reward (GG's fixed fees as a negative one), all
 * rewards and the net; then per horizon (a number of hands) the totals' mean
 * and spread - the game, the rewards, the net with its chance of being ahead,
 * and each reward with its chance of paying at least once. The owner's
 * question: do the rewards beat the rake?
 *
 * Where the document has GG's Ocean Rewards tiers (Fish to Shark), the reader
 * picks one, Fish first: its rakeback (the only part that depends on the
 * tier) joins the rewards and the net, per 100 hands at the middle of its
 * range and over each horizon. Each tier shows the hands a year at this stake
 * that reach it.
 *
 * Only the rewards worked out with the table sets the page shows; nothing
 * when there are none (rewards from other tables would not be ours).
 */

import { useEffect, useState } from "react";
import { RailLoader } from "@rail/ui/loader/RailLoader";
import {
  aofRewardsDocuments,
  readRewards,
  type AofHorizon,
  type AofRewards as Rewards,
  type AofStats,
  type AofTier,
} from "../../../lib/db/aof";
import { isAdminRefusal } from "../../../lib/db/admin";
import { useDict } from "../../../lib/i18n/client";
import { AdminError } from "../AdminShell";
import { useAofFormat } from "./format";
import { Signed } from "./Signed";
import styles from "./aof.module.css";

type Load = { status: "loading" } | { status: "ready"; docs: Rewards[] } | { status: "error"; denied: boolean; reason: string };

const middle = (range: readonly [number, number]) => (range[0] + range[1]) / 2;

export function AofRewards({ tables }: { tables: readonly string[] }) {
  const t = useDict().admin;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [tierId, setTierId] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    aofRewardsDocuments()
      .then((docs) => {
        if (current) setLoad({ status: "ready", docs: docs.flatMap((doc) => readRewards(doc) ?? []) });
      })
      .catch((error: unknown) => {
        if (!current) return;
        setLoad({ status: "error", denied: isAdminRefusal(error), reason: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  if (load.status === "error") {
    return <AdminError denied={load.denied} reason={load.reason} onRetry={() => setAttempt((a) => a + 1)} />;
  }
  if (load.status === "loading") return <RailLoader label={t.loading} />;
  // Newest first, as they came.
  const shown = load.docs.find((doc) => doc.table !== null && tables.includes(doc.table));
  if (!shown) return null;
  // Fish first.
  const tier = shown.tiers.find((entry) => entry.id === tierId) ?? shown.tiers[0] ?? null;

  return (
    <section className={styles.rewards}>
      <p className={styles.rewardsLabel}>{shown.label}</p>
      {tier ? <Tiers tiers={shown.tiers} picked={tier.id} onPick={setTierId} /> : null}
      <Rates doc={shown} tier={tier} />
      {shown.horizons.length > 0 ? (
        <div className={styles.horizons}>
          {shown.horizons.map((horizon) => (
            <Horizon key={horizon.hands} doc={shown} horizon={horizon} tier={tier} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** The tiers to pick from, each with the hands a year at this stake that reach it. */
function Tiers({ tiers, picked, onPick }: { tiers: readonly AofTier[]; picked: string; onPick: (id: string) => void }) {
  const r = useDict().admin.aof.rewards;
  const fmt = useAofFormat();
  return (
    <div className={styles.spotGroup} role="group" aria-label={r.tiers}>
      {tiers.map((tier) => (
        <button
          key={tier.id}
          type="button"
          className={tier.id === picked ? `${styles.spot} ${styles.spotOn}` : styles.spot}
          aria-pressed={tier.id === picked}
          title={tier.handsToReach === null ? undefined : r.tierHandsTitle(tier.label, fmt.count(tier.handsToReach))}
          onClick={() => onPick(tier.id)}
        >
          <span className={styles.spotName}>{tier.label}</span>
          <span className={styles.spotShare}>
            {tier.handsToReach === null ? "—" : r.tierHands(fmt.compact(tier.handsToReach))}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * Per 100 hands: the game, each reward, the tier's rakeback, all rewards, the
 * net. A range (the rakeback's, a reward's) shows on hover; a reward the
 * document does not know yet is a dash.
 */
function Rates({ doc, tier }: { doc: Rewards; tier: AofTier | null }) {
  const r = useDict().admin.aof.rewards;
  const fmt = useAofFormat();
  const range = (pair: readonly [number, number] | null) =>
    pair ? r.range(fmt.bb(pair[0] * 100), fmt.bb(pair[1] * 100)) : undefined;
  const rakeback = tier?.rakebackBb ? middle(tier.rakebackBb) : null;
  // The rewards from their items: the document's own total may hold the game too.
  const items = doc.items.length > 0 ? doc.items.reduce((sum, item) => sum + item.evBb, 0) : doc.totalBb;
  const total = items === null ? null : items + (rakeback ?? 0);
  const net = tier?.netBb ? middle(tier.netBb) : doc.game && total !== null ? doc.game.evBb + total : null;
  const columns: Array<{ key: string; label: string; title?: string; perHand: number | null; detail?: string; strong?: boolean }> = [];
  if (doc.game) columns.push({ key: "game", label: r.game, title: r.gameTitle, perHand: doc.game.evBb });
  for (const item of doc.items) {
    columns.push({
      key: `item-${item.id}`,
      label: item.label,
      perHand: item.known ? item.evBb : null,
      detail: item.known ? range(item.evRangeBb) : r.unknown,
    });
  }
  if (tier) {
    columns.push({ key: "rakeback", label: r.rakeback, title: r.rakebackTitle, perHand: rakeback, detail: range(tier.rakebackBb) });
  }
  columns.push({ key: "total", label: r.total, perHand: total });
  if (net !== null) columns.push({ key: "net", label: r.net, title: r.netTitle, perHand: net, strong: true });
  return (
    <div className={styles.figuresWrap}>
      <table className={styles.figures}>
        <thead>
          <tr>
            <td />
            {columns.map((column) => (
              <th key={column.key} scope="col" title={column.title}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className={styles.figureUnit}>
              {r.unit}
            </th>
            {columns.map((column) => (
              <td key={column.key} className={column.strong ? styles.strong : undefined} title={column.detail}>
                <Signed value={column.perHand === null ? null : column.perHand * 100} digits={2} text={fmt.bb} />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * One horizon: the game, the rewards and the net over that many hands (with
 * the tier's rakeback where there is a tier), then each reward and the
 * rakeback. Rewards the document does not know yet are left out.
 */
function Horizon({ doc, horizon, tier }: { doc: Rewards; horizon: AofHorizon; tier: AofTier | null }) {
  const r = useDict().admin.aof.rewards;
  const fmt = useAofFormat();
  const stat = (value: number) => <Signed value={value} digits={1} text={fmt.total} />;
  const own = tier ? (horizon.tiers.get(tier.id) ?? null) : null;
  const total = own?.total ?? horizon.total;
  const net = own?.net ?? horizon.net;
  const items = doc.items.filter((item) => item.known);
  // The hit column only where a reward pays now and then (not every hand).
  const hits = items.some((item) => (horizon.items.get(item.id)?.pAny ?? null) !== null);
  const row = (key: string, label: string, stats: AofStats | null, extra: { title?: string; p?: number | null; strong?: boolean; item?: boolean }) =>
    stats ? (
      <tr key={key} className={`${extra.strong ? styles.strong : ""}${extra.item ? ` ${styles.itemRow}` : ""}`}>
        <th scope="row" title={extra.title}>
          {label}
        </th>
        <td>{stat(stats.mean)}</td>
        <td>{stat(stats.p10)}</td>
        <td>{stat(stats.p50)}</td>
        <td>{stat(stats.p90)}</td>
        {hits ? <td className={styles.chance}>{extra.p === null || extra.p === undefined ? null : fmt.share(extra.p)}</td> : null}
      </tr>
    ) : null;
  const ahead = net?.pPositive ?? null;
  return (
    <div className={styles.horizon}>
      <div className={styles.horizonHead}>
        <span className={styles.horizonHands} title={r.totalsTitle}>
          {r.hands(horizon.hands)}
        </span>
        {ahead !== null ? (
          <span className={styles.ahead} title={r.aheadTitle}>
            {r.ahead} <strong>{fmt.share(ahead)}</strong>
          </span>
        ) : null}
      </div>
      <div className={styles.horizonScroll}>
        <table className={styles.horizonTable}>
          <thead>
            <tr>
              <td />
              <th scope="col">{r.mean}</th>
              <th scope="col">{r.p10}</th>
              <th scope="col">{r.p50}</th>
              <th scope="col">{r.p90}</th>
              {hits ? (
                <th scope="col" title={r.hitTitle}>
                  {r.hit}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {row("game", r.game, horizon.game, { title: r.gameTitle })}
            {row("total", r.total, total, {})}
            {row("net", r.net, net, { title: r.netTitle, strong: true })}
            {items.map((item) => {
              const stats = horizon.items.get(item.id) ?? null;
              return row(`item-${item.id}`, item.label, stats, { p: stats?.pAny ?? null, item: true });
            })}
            {own ? row("rakeback", r.rakeback, own.rakeback, { title: r.rakebackTitle, item: true }) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
