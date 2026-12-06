"use client";

import { useState, type ReactNode } from "react";
import { adminSetAofAccess, adminSetPlan, adminSetUsername, type AdminUserDetail } from "../../lib/db/admin";
import { banUser, setRole, unbanUser } from "../../lib/db/moderation";
import { useDict } from "../../lib/i18n/client";
import { isFuture, useAdminFormat } from "./format";
import styles from "./admin.module.css";

type Role = "member" | "moderator" | "admin";
type Save = { status: "idle" } | { status: "saving" } | { status: "saved" } | { status: "error"; reason: string };

/** `2026-12-31T23:59:59Z` -> `2026-12-31` (the UTC day, as the date input holds it). */
export function utcDay(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

/** The chosen day's last second, UTC: Pro "until 31 Dec" holds all of that day. */
export function endOfUtcDay(day: string): string {
  return `${day}T23:59:59Z`;
}

/** Today (UTC) plus whole months, as a date input's value. */
export function monthsFromToday(months: number, now = new Date()): string {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, now.getUTCDate()));
  return day.toISOString().slice(0, 10);
}

/** The server's sentence without the function's name in front (`admin_set_plan: ...`). */
function reasonOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^[a-z_]+: /, "");
}

function useSave(onSaved: () => void) {
  const [save, setSave] = useState<Save>({ status: "idle" });
  const run = (action: () => Promise<unknown>) => {
    setSave({ status: "saving" });
    action()
      .then(() => {
        setSave({ status: "saved" });
        onSaved();
      })
      .catch((error: unknown) => setSave({ status: "error", reason: reasonOf(error) }));
  };
  return [save, run, () => setSave({ status: "idle" })] as const;
}

/**
 * The admin's edits to one account: the plan (Free, or Pro until a day or with
 * no end), All-in or Fold access, the username, the role and a ban. Each row saves on its own; the
 * page reloads the account after a save.
 */
export function UserEdit({ user, onSaved }: { user: AdminUserDetail; onSaved: () => void }) {
  const p = user.profile;
  if (!p) return null;
  return (
    <div className={styles.editRows}>
      <PlanRow user={user} onSaved={onSaved} />
      <AofRow id={user.id} role={p.role} banned={isFuture(p.bannedUntil)} approved={p.aofAccess} allowed={p.aofAllowed} onSaved={onSaved} />
      <UsernameRow id={user.id} username={p.username} onSaved={onSaved} />
      <RoleRow username={p.username} role={p.role as Role} onSaved={onSaved} />
      <BanRow username={p.username} bannedUntil={p.bannedUntil} onSaved={onSaved} />
    </div>
  );
}

function PlanRow({ user, onSaved }: { user: AdminUserDetail; onSaved: () => void }) {
  const e = useDict().admin.user.edit;
  const p = user.profile!;
  const stripe = p.billingCustomer && p.planStatus !== null && p.planStatus !== "canceled";
  const [plan, setPlan] = useState<"free" | "pro">(p.plan === "pro" ? "pro" : "free");
  const [day, setDay] = useState(p.plan === "pro" ? utcDay(p.currentPeriodEnd) : monthsFromToday(1));
  const [save, run, reset] = useSave(onSaved);
  const change = (next: () => void) => {
    next();
    reset();
  };
  return (
    <EditRow label={e.plan} save={save}>
      <div className={styles.segmented} role="group" aria-label={e.plan}>
        {(["free", "pro"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={plan === value ? `${styles.segment} ${styles.segmentOn}` : styles.segment}
            aria-pressed={plan === value}
            disabled={stripe}
            onClick={() => change(() => setPlan(value))}
          >
            {e[value]}
          </button>
        ))}
      </div>
      {plan === "pro" ? (
        <>
          <label className={styles.inline}>
            <span className={styles.dim}>{e.until}</span>
            <input
              type="date"
              className={styles.input}
              value={day}
              min={monthsFromToday(0)}
              disabled={stripe}
              onChange={(event) => change(() => setDay(event.target.value))}
            />
          </label>
          {(
            [
              ["month", 1],
              ["quarter", 3],
              ["year", 12],
            ] as const
          ).map(([key, months]) => (
            <button key={key} type="button" className="btn btn--ghost btn--sm" disabled={stripe} onClick={() => change(() => setDay(monthsFromToday(months)))}>
              {e.quick[key]}
            </button>
          ))}
          <button type="button" className="btn btn--ghost btn--sm" disabled={stripe || day === ""} onClick={() => change(() => setDay(""))}>
            {e.noEnd}
          </button>
        </>
      ) : null}
      <button
        type="button"
        className="btn btn--sm"
        disabled={stripe || save.status === "saving"}
        onClick={() => run(() => adminSetPlan(user.id, plan, plan === "pro" && day ? endOfUtcDay(day) : null))}
      >
        {e.save}
      </button>
      {stripe ? <span className={styles.dim}>{e.stripe}</span> : null}
    </EditRow>
  );
}

/**
 * All-in or Fold access: the admin's approval. It counts while the account
 * has Pro and no ban is in force; an admin has it anyway (unless banned). The
 * line under it is the server's rule now.
 */
function AofRow({
  id,
  role,
  banned,
  approved,
  allowed,
  onSaved,
}: {
  id: string;
  role: string;
  banned: boolean;
  approved: boolean;
  allowed: boolean;
  onSaved: () => void;
}) {
  const e = useDict().admin.user.edit;
  const [next, setNext] = useState(approved);
  const [save, run, reset] = useSave(onSaved);
  const note = allowed
    ? role === "admin"
      ? e.aofAdmin
      : e.aofLive
    : banned && (approved || role === "admin")
      ? e.aofBanned
      : approved
        ? e.aofNoPro
        : null;
  return (
    <EditRow label={e.aof} save={save}>
      <div className={styles.segmented} role="group" aria-label={e.aof}>
        {([false, true] as const).map((value) => (
          <button
            key={String(value)}
            type="button"
            className={next === value ? `${styles.segment} ${styles.segmentOn}` : styles.segment}
            aria-pressed={next === value}
            onClick={() => {
              setNext(value);
              reset();
            }}
          >
            {value ? e.aofOn : e.aofOff}
          </button>
        ))}
      </div>
      <button type="button" className="btn btn--sm" disabled={next === approved || save.status === "saving"} onClick={() => run(() => adminSetAofAccess(id, next))}>
        {e.save}
      </button>
      {note ? <span className={styles.dim}>{note}</span> : null}
    </EditRow>
  );
}

function UsernameRow({ id, username, onSaved }: { id: string; username: string; onSaved: () => void }) {
  const e = useDict().admin.user.edit;
  const [name, setName] = useState(username);
  const [save, run, reset] = useSave(onSaved);
  const changed = name.trim() !== username && name.trim() !== "";
  return (
    <EditRow label={e.username} save={save}>
      <input
        className={styles.input}
        value={name}
        maxLength={24}
        aria-label={e.username}
        onChange={(event) => {
          setName(event.target.value);
          reset();
        }}
      />
      <button type="button" className="btn btn--sm" disabled={!changed || save.status === "saving"} onClick={() => run(() => adminSetUsername(id, name.trim()))}>
        {e.save}
      </button>
    </EditRow>
  );
}

function RoleRow({ username, role, onSaved }: { username: string; role: Role; onSaved: () => void }) {
  const e = useDict().admin.user.edit;
  const [next, setNext] = useState<Role>(role);
  const [save, run, reset] = useSave(onSaved);
  return (
    <EditRow label={e.role} save={save}>
      <select
        className={styles.input}
        value={next}
        aria-label={e.role}
        onChange={(event) => {
          setNext(event.target.value as Role);
          reset();
        }}
      >
        {(["member", "moderator", "admin"] as const).map((value) => (
          <option key={value} value={value}>
            {e.roles[value]}
          </option>
        ))}
      </select>
      <button type="button" className="btn btn--sm" disabled={next === role || save.status === "saving"} onClick={() => run(() => setRole(username, next))}>
        {e.save}
      </button>
    </EditRow>
  );
}

function BanRow({ username, bannedUntil, onSaved }: { username: string; bannedUntil: string | null; onSaved: () => void }) {
  const e = useDict().admin.user.edit;
  const fmt = useAdminFormat();
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const [save, run, reset] = useSave(onSaved);
  const banned = isFuture(bannedUntil);
  const dayCount = days.trim() === "" ? null : Math.round(Number(days));
  const daysOk = dayCount === null || (Number.isFinite(dayCount) && dayCount >= 1);
  return (
    <EditRow label={e.ban} save={save}>
      {banned ? (
        <>
          <span className={styles.dim}>{e.bannedUntil(fmt.dateTime(bannedUntil) ?? "")}</span>
          <button type="button" className="btn btn--sm" disabled={save.status === "saving"} onClick={() => run(() => unbanUser(username))}>
            {e.unban}
          </button>
        </>
      ) : (
        <>
          <input
            className={`${styles.input} ${styles.inputShort}`}
            inputMode="numeric"
            placeholder={e.banDays}
            aria-label={e.banDays}
            value={days}
            onChange={(event) => {
              setDays(event.target.value.replace(/[^0-9]/g, ""));
              reset();
            }}
          />
          <input
            className={styles.input}
            placeholder={e.banReason}
            aria-label={e.banReason}
            maxLength={500}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              reset();
            }}
          />
          <button
            type="button"
            className="btn btn--sm"
            disabled={!daysOk || reason.trim() === "" || save.status === "saving"}
            onClick={() => run(() => banUser(username, dayCount, reason.trim()))}
          >
            {e.banNow}
          </button>
        </>
      )}
    </EditRow>
  );
}

function EditRow({ label, save, children }: { label: string; save: Save; children: ReactNode }) {
  const e = useDict().admin.user.edit;
  return (
    <div className={styles.editRow}>
      <span className={styles.editLabel}>{label}</span>
      <div className={styles.editControls}>
        {children}
        {save.status === "saving" ? <span className={styles.dim}>{e.saving}</span> : null}
        {save.status === "saved" ? <span className={styles.dim}>{e.saved}</span> : null}
        {save.status === "error" ? (
          <span className={styles.error} role="alert">
            {e.failed(save.reason)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
