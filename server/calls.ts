// Call queries and the two state changes (replace, withdraw), with optimistic locking.
import { and, desc, eq, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import * as t from "../db/schema";
import type { Rating } from "../shared/performance";
import type { AlertDTO, CallDTO, Role } from "../shared/types";
import { MarketData, TODAY } from "./market";
import { guestCanSee } from "./policy";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

type CallRow = typeof t.calls.$inferSelect & { analystName: string; replacedByCallId: string | null };

const callSelect = {
  id: t.calls.id,
  isin: t.calls.isin,
  symbolAtCall: t.calls.symbolAtCall,
  analystUserId: t.calls.analystUserId,
  rating: t.calls.rating,
  targetPrice: t.calls.targetPrice,
  priceAtCall: t.calls.priceAtCall,
  publishedAt: t.calls.publishedAt,
  horizonMonths: t.calls.horizonMonths,
  rationale: t.calls.rationale,
  replacesCallId: t.calls.replacesCallId,
  status: t.calls.status,
  closedAt: t.calls.closedAt,
  withdrawnReason: t.calls.withdrawnReason,
  withdrawnByUserId: t.calls.withdrawnByUserId,
  version: t.calls.version,
  analystName: t.users.name,
  replacedByCallId: sql<string | null>`(select r.id from calls r where r.replaces_call_id = ${t.calls.id})`,
};

export function toDTO(row: CallRow, market: MarketData): CallDTO {
  return {
    id: row.id,
    isin: row.isin,
    symbol: market.symbols.get(row.isin) ?? row.symbolAtCall,
    symbolAtCall: row.symbolAtCall,
    analystName: row.analystName,
    rating: row.rating,
    targetPrice: row.targetPrice,
    priceAtCall: row.priceAtCall,
    publishedAt: row.publishedAt.toISOString(),
    horizonMonths: row.horizonMonths,
    rationale: row.rationale,
    replacesCallId: row.replacesCallId,
    replacedByCallId: row.replacedByCallId,
    status: row.status,
    closedAt: row.closedAt?.toISOString() ?? null,
    withdrawnReason: row.withdrawnReason,
    version: row.version,
    performance: market.performance(row),
  };
}

/**
 * Guests must not learn about calls newer than 7 days, even indirectly. If a visible call
 * was replaced by one they can't see yet, show it to them as still live.
 */
function maskForGuest(dto: CallDTO, visibleIds: Set<string>): CallDTO {
  if (dto.replacedByCallId && !visibleIds.has(dto.replacedByCallId)) {
    return { ...dto, replacedByCallId: null, status: "active", closedAt: null };
  }
  return dto;
}

export async function listCalls(db: DB, market: MarketData, role: Role, filter: { isin?: string; activeOnly?: boolean } = {}): Promise<CallDTO[]> {
  const where = [];
  if (filter.isin) where.push(eq(t.calls.isin, filter.isin));
  if (filter.activeOnly && role !== "guest") where.push(eq(t.calls.status, "active"));
  const rows = await db
    .select(callSelect)
    .from(t.calls)
    .innerJoin(t.users, eq(t.users.id, t.calls.analystUserId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(t.calls.publishedAt));
  if (role !== "guest") return rows.map((r) => toDTO(r, market));

  const visible = rows.filter((r) => guestCanSee(r.publishedAt, TODAY));
  const ids = new Set(visible.map((r) => r.id));
  let dtos = visible.map((r) => maskForGuest(toDTO(r, market), ids));
  // Withdrawals are recent news too; hide one that happened inside the window.
  dtos = dtos.map((d) =>
    d.status === "withdrawn" && d.closedAt && !guestCanSee(new Date(d.closedAt), TODAY) ? { ...d, status: "active", closedAt: null, withdrawnReason: null } : d,
  );
  return filter.activeOnly ? dtos.filter((d) => d.status === "active") : dtos;
}

export async function getCall(db: DB, market: MarketData, role: Role, id: string): Promise<CallDTO> {
  const [row] = await db.select(callSelect).from(t.calls).innerJoin(t.users, eq(t.users.id, t.calls.analystUserId)).where(eq(t.calls.id, id));
  if (!row || (role === "guest" && !guestCanSee(row.publishedAt, TODAY))) throw new HttpError(404, "Call not found");
  return toDTO(row, market);
}

/** The full chain a call belongs to, oldest first. */
export async function callHistory(db: DB, market: MarketData, role: Role, id: string): Promise<CallDTO[]> {
  const call = await getCall(db, market, role, id);
  const all = await listCalls(db, market, role, { isin: call.isin });
  const byId = new Map(all.map((c) => [c.id, c]));
  let first = call;
  while (first.replacesCallId && byId.has(first.replacesCallId)) first = byId.get(first.replacesCallId)!;
  const chain: CallDTO[] = [first];
  let cur = first;
  while (cur.replacedByCallId && byId.has(cur.replacedByCallId)) {
    cur = byId.get(cur.replacedByCallId)!;
    chain.push(cur);
  }
  return chain;
}

export interface NewCallInput {
  rating: Rating;
  targetPrice: number;
  horizonMonths: number;
  rationale?: string | undefined;
}

async function nextCallId(tx: Pick<DB, "execute">): Promise<string> {
  // Advisory lock so two publishes can't pick the same id.
  await tx.execute(sql`select pg_advisory_xact_lock(4242)`);
  // App-published calls are numbered from CL2001 so they never collide with ids in the CSV
  // (including rows the import dropped, which still appear in the import log).
  const res = await tx.execute<{ n: number | null }>(sql`select max(substring(id from 3)::int) as n from calls where id ~ '^CL[0-9]+$' and substring(id from 3)::int >= 2000`);
  return `CL${(res.rows[0]?.n ?? 2000) + 1}`;
}

/** Publish a call on a stock that has no live call. */
export async function publishCall(db: DB, market: MarketData, analystId: number, isin: string, input: NewCallInput): Promise<string> {
  const last = market.lastClose(isin);
  if (!last) throw new HttpError(400, "Unknown stock or no price for it");
  try {
    return await db.transaction(async (tx) => {
      const id = await nextCallId(tx);
      await tx.insert(t.calls).values({
        id,
        isin,
        symbolAtCall: market.symbols.get(isin) ?? isin,
        analystUserId: analystId,
        rating: input.rating,
        targetPrice: input.targetPrice,
        priceAtCall: last.close,
        publishedAt: new Date(),
        horizonMonths: input.horizonMonths,
        rationale: input.rationale ?? null,
      });
      return id;
    });
  } catch (e) {
    if (isUniqueViolation(e, "calls_one_active_per_isin")) {
      throw new HttpError(409, "This stock already has a live call. Replace it instead.", "CALL_EXISTS");
    }
    throw e;
  }
}

const CHANGED = "This call has changed since you opened it (someone else replaced or withdrew it). Reload to see the latest version.";

/**
 * Replace a live call. The UPDATE only matches if the call is still active AND still at the
 * version the analyst was looking at. Two analysts racing: Postgres row-locks the call, the first
 * UPDATE wins, the second re-checks the condition after the lock is released, matches 0 rows
 * and gets a 409. The unique index on replaces_call_id is a second line of defence.
 */
export async function replaceCall(
  db: DB,
  market: MarketData,
  analystId: number,
  oldId: string,
  expectedVersion: number,
  input: NewCallInput,
): Promise<{ newId: string; alerts: { userId: number; alert: AlertDTO }[] }> {
  try {
    return await db.transaction(async (tx) => {
      const now = new Date();
      const [old] = await tx
        .update(t.calls)
        .set({ status: "replaced", closedAt: now, version: sql`${t.calls.version} + 1` })
        .where(and(eq(t.calls.id, oldId), eq(t.calls.status, "active"), eq(t.calls.version, expectedVersion)))
        .returning();
      if (!old) {
        const [exists] = await tx.select({ id: t.calls.id }).from(t.calls).where(eq(t.calls.id, oldId));
        if (!exists) throw new HttpError(404, "Call not found");
        throw new HttpError(409, CHANGED, "CALL_CHANGED");
      }
      const last = market.lastClose(old.isin);
      const newId = await nextCallId(tx);
      await tx.insert(t.calls).values({
        id: newId,
        isin: old.isin,
        symbolAtCall: market.symbols.get(old.isin) ?? old.symbolAtCall,
        analystUserId: analystId,
        rating: input.rating,
        targetPrice: input.targetPrice,
        priceAtCall: last?.close ?? old.priceAtCall,
        publishedAt: now,
        horizonMonths: input.horizonMonths,
        rationale: input.rationale ?? null,
        replacesCallId: oldId,
      });
      const symbol = market.symbols.get(old.isin) ?? old.symbolAtCall;
      const msg = `${symbol}: ${old.rating}${old.targetPrice ? ` (target ₹${old.targetPrice})` : ""} replaced by ${input.rating}, target ₹${input.targetPrice}, ${input.horizonMonths} months.`;
      const alerts = await createAlerts(tx, old.isin, oldId, "replaced", msg);
      return { newId, alerts };
    });
  } catch (e) {
    if (isUniqueViolation(e, "calls_replaces_uq")) throw new HttpError(409, CHANGED, "CALL_CHANGED");
    throw e;
  }
}

export async function withdrawCall(
  db: DB,
  market: MarketData,
  managerId: number,
  id: string,
  expectedVersion: number,
  reason: string,
): Promise<{ alerts: { userId: number; alert: AlertDTO }[] }> {
  return db.transaction(async (tx) => {
    const [old] = await tx
      .update(t.calls)
      .set({ status: "withdrawn", closedAt: new Date(), withdrawnReason: reason, withdrawnByUserId: managerId, version: sql`${t.calls.version} + 1` })
      .where(and(eq(t.calls.id, id), eq(t.calls.status, "active"), eq(t.calls.version, expectedVersion)))
      .returning();
    if (!old) {
      const [exists] = await tx.select({ id: t.calls.id }).from(t.calls).where(eq(t.calls.id, id));
      if (!exists) throw new HttpError(404, "Call not found");
      throw new HttpError(409, CHANGED, "CALL_CHANGED");
    }
    const symbol = market.symbols.get(old.isin) ?? old.symbolAtCall;
    const msg = `${symbol}: our ${old.rating} call was withdrawn. Reason: ${reason}`;
    return { alerts: await createAlerts(tx, old.isin, id, "withdrawn", msg) };
  });
}

/** One alert row per RM who has at least one client holding the stock. */
async function createAlerts(tx: Pick<DB, "execute">, isin: string, callId: string, kind: "replaced" | "withdrawn", message: string) {
  const res = await tx.execute<{ id: string; user_id: number; created_at: Date }>(sql`
    insert into alerts (user_id, call_id, kind, message)
    select distinct c.rm_user_id, ${callId}, ${kind}, ${message}
    from holdings h join clients c on c.id = h.client_id
    where h.isin = ${isin}
    on conflict do nothing
    returning id, user_id, created_at`);
  return res.rows.map((r) => ({
    userId: r.user_id,
    alert: { id: Number(r.id), callId, kind, message, createdAt: new Date(r.created_at).toISOString(), readAt: null } satisfies AlertDTO,
  }));
}

function isUniqueViolation(e: unknown, constraint: string): boolean {
  const err = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const c = err.cause ?? err;
  return c.code === "23505" && c.constraint === constraint;
}
