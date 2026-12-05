"use client";

/**
 * What GG's rewards pay (`rail-aof-rewards/1`): per 100 hands, the game's
 * result after rake, each reward, all rewards and the net; then per horizon
 * (a number of hands) the totals' mean and spread - the game, the rewards,
 * the net with its chance of being ahead, and each reward with its chance of
 * paying at least once. The owner's question: do the rewards beat the rake?
 *
 * Opens on the rewards for the chosen table set, else the newest.
 */

import { useEffect, useState } from "react";
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { aofRewardsDocuments, readRewards, type AofHorizon, type AofRewards as Rewards, type AofStats } from "../../../lib/db/aof";
import { isAdminRefusal } from "../../../lib/db/admin";
import { useDict } from "../../../lib/i18n/client";
import { AdminError } from "../AdminShell";
import { useAofFormat } from "./format";
import { Signed } from "./Signed";
import adminStyles from "../admin.module.css";
import styles from "./aof.module.css";

type Load = { status: "loading" } | { status: "ready"; docs: Rewards[] } | { status: "error"; denied: boolean; reason: string };

export function AofRewards({ tableId }: { tableId: string | null }) {
  const t = useDict().admin;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [pick, setPick] = useState<string | null>(null);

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
  const docs = load.docs;
  const shown = docs.find((doc) => doc.id === pick) ?? docs.find((doc) => doc.table === tableId) ?? docs[0];
  if (!shown) return null;

  return (
    <section className={styles.rewards}>
      {docs.length > 1 ? (
        <select
          className={`${adminStyles.input} ${styles.select}`}
          aria-label={t.aof.rewards.pick}
          value={shown.id}
          onChange={(event) => setPick(event.target.value)}
        >
          {docs.map((doc) => (
            <option key={doc.id} value={doc.id}>
              {doc.label}
            </option>
          ))}
        </select>
      ) : (
        <p className={styles.rewardsLabel}>{shown.label}</p>
      )}
      <Rates doc={shown} />
      {shown.horizons.length > 0 ? (
        <div className={styles.horizons}>
          {shown.horizons.map((horizon) => (
            <Horizon key={horizon.hands} doc={shown} horizon={horizon} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** Per 100 hands: the game, each reward, all of them, the net. */
function Rates({ doc }: { doc: Rewards }) {
  const r = useDict().admin.aof.rewards;
  const fmt = useAofFormat();
  const columns: Array<{ key: string; label: string; title?: string; perHand: number | null; strong?: boolean }> = [];
  if (doc.game) columns.push({ key: "game", label: r.game, title: r.gameTitle, perHand: doc.game.evBb });
  for (const item of doc.items) columns.push({ key: `item-${item.id}`, label: item.label, perHand: item.evBb });
  columns.push({ key: "total", label: r.total, perHand: doc.totalBb });
  if (doc.game && doc.totalBb !== null) {
    columns.push({ key: "net", label: r.net, title: r.netTitle, perHand: doc.game.evBb + doc.totalBb, strong: true });
  }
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
              <td key={column.key} className={column.strong ? styles.strong : undefined}>
                <Signed value={column.perHand === null ? null : column.perHand * 100} digits={2} text={fmt.bb} />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** One horizon: the game, the rewards and the net over that many hands, then each reward. */
function Horizon({ doc, horizon }: { doc: Rewards; horizon: AofHorizon }) {
  const r = useDict().admin.aof.rewards;
  const fmt = useAofFormat();
  const stat = (value: number) => <Signed value={value} digits={1} text={fmt.total} />;
  // The hit column only where a reward pays now and then (not every hand).
  const hits = doc.items.some((item) => (horizon.items.get(item.id)?.pAny ?? null) !== null);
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
  const ahead = horizon.net?.pPositive ?? null;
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
          {row("total", r.total, horizon.total, {})}
          {row("net", r.net, horizon.net, { title: r.netTitle, strong: true })}
          {doc.items.map((item) => {
            const stats = horizon.items.get(item.id) ?? null;
            return row(`item-${item.id}`, item.label, stats, { p: stats?.pAny ?? null, item: true });
          })}
        </tbody>
      </table>
    </div>
  );
}
