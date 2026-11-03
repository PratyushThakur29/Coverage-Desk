// Loads data/*.csv into Postgres. Safe to run any number of times: every table is
// upserted on its natural key, so a second run changes nothing and creates no duplicates.
// Every row that is dropped, merged or repaired is written to the import_log table
// (and summarised on stdout).
//
//   npm run import            (uses DATA_DIR, default ./data)

import { readFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { parse } from "csv-parse/sync";
import { sql } from "drizzle-orm";
import { db, pool } from "../db/client";
import * as t from "../db/schema";
import { parseTimestampIST } from "../shared/dates";
import { actionFactor, type ActionType, type Rating } from "../shared/performance";
import { cleanName, cleanPhone, parseLooseDate, parseQuantity } from "./clean";

const DATA_DIR = process.env.DATA_DIR ?? path.resolve("data");
const SEED_PASSWORD = process.env.SEED_PASSWORD ?? "password";

type Row = Record<string, string>;
interface LogEntry {
  file: string;
  line: number | null;
  key: string | null;
  action: "dropped" | "merged" | "fixed" | "warning";
  reason: string;
  raw: Row | null;
}

const log: LogEntry[] = [];
function note(file: string, line: number | null, key: string | null, action: LogEntry["action"], reason: string, raw: Row | null = null) {
  log.push({ file, line, key, action, reason, raw });
}

function readCsv(name: string): { line: number; row: Row }[] {
  const text = readFileSync(path.join(DATA_DIR, name), "utf8");
  const rows = parse(text, { columns: true, skip_empty_lines: true, relax_column_count: true, bom: true }) as Row[];
  // Header is line 1, so data row i is on line i + 2.
  return rows.map((row, i) => ({ line: i + 2, row }));
}

const normSymbol = (s: string) => s.trim().toUpperCase();

// ---------------------------------------------------------------- users
const users = readCsv("users.csv").map(({ row }) => ({
  email: row.email!.trim().toLowerCase(),
  name: row.name!.trim(),
  role: row.role!.trim() as "analyst" | "rm" | "fund_manager" | "guest",
}));

// ---------------------------------------------------------------- corporate actions
interface Action {
  isin: string;
  exDate: string;
  type: ActionType;
  ratio: string;
}
const actions: Action[] = [];
{
  const seen = new Set<string>();
  for (const { line, row } of readCsv("corporate_actions.csv")) {
    const a: Action = {
      isin: row.isin!.trim(),
      exDate: row.ex_date!.trim(),
      type: row.type!.trim().toLowerCase() as ActionType,
      ratio: row.ratio!.trim(),
    };
    const key = `${a.isin}|${a.exDate}|${a.type}`;
    if (seen.has(key)) {
      note("corporate_actions.csv", line, key, "dropped", "Exact duplicate of an earlier action. Applying it twice would double the adjustment (prices confirm only one change happened).", row);
      continue;
    }
    try {
      actionFactor(a);
    } catch (e) {
      note("corporate_actions.csv", line, key, "dropped", (e as Error).message, row);
      continue;
    }
    seen.add(key);
    actions.push(a);
  }
}

// ---------------------------------------------------------------- prices
interface Price {
  isin: string;
  date: string;
  close: number;
}
const pricesByIsin = new Map<string, Price[]>();
for (const { line, row } of readCsv("prices.csv")) {
  const isin = row.isin!.trim();
  const date = row.date!.trim();
  const close = Number(row.close);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close) || close <= 0) {
    note("prices.csv", line, `${isin}|${date}`, "dropped", `Unusable close "${row.close}" (zero, negative or not a number).`, row);
    continue;
  }
  const list = pricesByIsin.get(isin) ?? [];
  list.push({ isin, date, close });
  pricesByIsin.set(isin, list);
}
const actionDates = new Set(actions.map((a) => `${a.isin}|${a.exDate}`));
const cleanPrices: Price[] = [];
for (const [isin, list] of pricesByIsin) {
  list.sort((a, b) => a.date.localeCompare(b.date));
  // A one-day spike that reverts the next day, with no corporate action, is a bad tick
  // (e.g. a misplaced decimal). Left in, it would falsely trigger "target hit".
  for (let i = 0; i < list.length; i++) {
    const p = list[i]!;
    const prev = list[i - 1];
    const next = list[i + 1];
    if (prev && next && !actionDates.has(`${isin}|${p.date}`) && !actionDates.has(`${isin}|${next.date}`)) {
      const up = p.close / prev.close > 3 && p.close / next.close > 3;
      const down = p.close / prev.close < 1 / 3 && p.close / next.close < 1 / 3;
      if (up || down) {
        note("prices.csv", null, `${isin}|${p.date}`, "dropped", `One-day spike to ${p.close} between ${prev.close} and ${next.close} with no corporate action; treated as a bad tick.`, null);
        continue;
      }
    }
    cleanPrices.push(p);
  }
}
const knownIsins = new Set(pricesByIsin.keys());
{
  // Missing trading days: we carry the previous close forward, so just record it.
  const allDates = [...new Set(cleanPrices.map((p) => p.date))].sort();
  for (const isin of knownIsins) {
    const have = new Set(cleanPrices.filter((p) => p.isin === isin).map((p) => p.date));
    const missing = allDates.filter((d) => !have.has(d));
    if (missing.length) note("prices.csv", null, isin, "warning", `No close on ${missing.join(", ")}; previous close is used for those days.`);
  }
}
for (const a of actions) {
  if (!knownIsins.has(a.isin)) note("corporate_actions.csv", null, a.isin, "warning", "Action for an ISIN with no prices.");
}

// ---------------------------------------------------------------- securities (ISIN -> current symbol)
const rawCalls = readCsv("calls.csv");
const rawHoldings = readCsv("holdings.csv");
const symbolToIsin = new Map<string, string>();
const isinSymbolCounts = new Map<string, Map<string, number>>();
for (const { row } of [...rawCalls, ...rawHoldings]) {
  const isin = (row.isin ?? "").trim();
  const sym = normSymbol(row.symbol ?? "");
  if (!isin || !sym || !knownIsins.has(isin)) continue;
  symbolToIsin.set(sym, isin);
  const m = isinSymbolCounts.get(isin) ?? new Map<string, number>();
  m.set(sym, (m.get(sym) ?? 0) + 1);
  isinSymbolCounts.set(isin, m);
}
const currentSymbol = new Map<string, string>();
for (const [isin, counts] of isinSymbolCounts) {
  currentSymbol.set(isin, [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0]);
}
for (const a of [...actions].sort((x, y) => x.exDate.localeCompare(y.exDate))) {
  if (a.type !== "symbol_change") continue;
  const [oldSym, newSym] = a.ratio.split(":").map(normSymbol) as [string, string];
  currentSymbol.set(a.isin, newSym);
  symbolToIsin.set(oldSym, a.isin);
  symbolToIsin.set(newSym, a.isin);
}
for (const isin of knownIsins) if (!currentSymbol.has(isin)) currentSymbol.set(isin, isin);

function resolveIsin(rawIsin: string | undefined, rawSymbol: string | undefined): string | null {
  const isin = (rawIsin ?? "").trim();
  if (isin) return knownIsins.has(isin) ? isin : null;
  return symbolToIsin.get(normSymbol(rawSymbol ?? "")) ?? null;
}

// ---------------------------------------------------------------- clients
const rmEmails = new Set(users.filter((u) => u.role === "rm").map((u) => u.email));
interface Client {
  id: string;
  name: string;
  rmEmail: string;
  phone: string | null;
  city: string | null;
  createdOn: string | null;
}
const clientsById = new Map<string, Client>();
for (const { line, row } of readCsv("clients.csv")) {
  const id = row.client_id!.trim().toUpperCase();
  const rmEmail = row.rm_email!.trim().toLowerCase();
  const c: Client = {
    id,
    name: cleanName(row.name ?? ""),
    rmEmail,
    phone: cleanPhone(row.phone ?? ""),
    city: (row.city ?? "").trim() || null,
    createdOn: parseLooseDate(row.created_at ?? ""),
  };
  if (clientsById.has(id)) {
    note("clients.csv", line, id, "dropped", "Same client_id appears again; kept the first row.", row);
    continue;
  }
  if (!rmEmails.has(rmEmail)) {
    note("clients.csv", line, id, "dropped", `RM "${row.rm_email}" is not an RM user.`, row);
    continue;
  }
  if (row.rm_email !== rmEmail) note("clients.csv", line, id, "fixed", `RM email "${row.rm_email}" trimmed/lower-cased.`);
  if (!c.createdOn && row.created_at) note("clients.csv", line, id, "warning", `Could not read created_at "${row.created_at}".`);
  if (!c.phone) note("clients.csv", line, id, "warning", "No usable phone number.");
  clientsById.set(id, c);
}
// Same person entered twice: same phone, same surname and same first initial.
// Merge into the lower (older) client_id and move holdings across.
const mergedInto = new Map<string, string>();
{
  const byPhone = new Map<string, Client[]>();
  for (const c of clientsById.values()) {
    if (!c.phone) continue;
    byPhone.set(c.phone, [...(byPhone.get(c.phone) ?? []), c]);
  }
  for (const group of byPhone.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.id.localeCompare(b.id));
    const keep = group[0]!;
    const [kFirst, kLast] = nameParts(keep.name);
    for (const dup of group.slice(1)) {
      const [dFirst, dLast] = nameParts(dup.name);
      if (dLast !== kLast || dFirst[0] !== kFirst[0]) {
        note("clients.csv", null, dup.id, "warning", `Shares phone with ${keep.id} but names differ ("${dup.name}" vs "${keep.name}"); kept as separate clients.`);
        continue;
      }
      // Prefer the fuller name ("Nikhil Khan" over "N. Khan").
      if (keep.name.replace(/\./g, "").length < dup.name.replace(/\./g, "").length) keep.name = dup.name;
      const rmNote = dup.rmEmail === keep.rmEmail ? "" : ` RMs disagreed (${dup.rmEmail} vs ${keep.rmEmail}); kept ${keep.rmEmail}.`;
      note("clients.csv", null, dup.id, "merged", `Same person as ${keep.id} (same phone and name).${rmNote}`);
      mergedInto.set(dup.id, keep.id);
      clientsById.delete(dup.id);
    }
  }
}
function nameParts(name: string): [string, string] {
  const parts = name.toLowerCase().replace(/\./g, " ").split(/\s+/).filter(Boolean);
  return [parts[0] ?? "", parts[parts.length - 1] ?? ""];
}

// ---------------------------------------------------------------- holdings
interface Holding {
  clientId: string;
  isin: string;
  quantity: number;
  avgCost: number | null;
  asOf: string;
  line: number;
  rawClientId: string;
}
const holdingsByKey = new Map<string, Holding>();
for (const { line, row } of rawHoldings) {
  const rawId = row.client_id!.trim().toUpperCase();
  const clientId = mergedInto.get(rawId) ?? rawId;
  if (!clientsById.has(clientId)) {
    note("holdings.csv", line, rawId, "dropped", `Unknown client ${rawId}.`, row);
    continue;
  }
  const isin = resolveIsin(row.isin, row.symbol);
  if (!isin) {
    note("holdings.csv", line, rawId, "dropped", `Unknown security (symbol "${row.symbol}", isin "${row.isin}"); no prices for it.`, row);
    continue;
  }
  if (!(row.isin ?? "").trim()) note("holdings.csv", line, rawId, "fixed", `Missing ISIN filled from symbol "${row.symbol?.trim()}" -> ${isin}.`);
  const quantity = parseQuantity(row.quantity ?? "");
  if (quantity === null || quantity <= 0) {
    note("holdings.csv", line, rawId, "dropped", `Quantity "${row.quantity}" is not a positive whole number.`, row);
    continue;
  }
  if (String(quantity) !== (row.quantity ?? "").trim()) note("holdings.csv", line, rawId, "fixed", `Quantity "${row.quantity}" read as ${quantity}.`);
  const avgRaw = (row.avg_cost ?? "").trim();
  const avgCost = avgRaw ? Number(avgRaw) : null;
  if (avgCost === null) note("holdings.csv", line, rawId, "warning", "Missing avg_cost; holding kept, cost shown as unknown.");
  const asOf = parseLooseDate(row.as_of ?? "");
  if (!asOf) {
    note("holdings.csv", line, rawId, "dropped", `Unreadable as_of "${row.as_of}".`, row);
    continue;
  }
  const h: Holding = { clientId, isin, quantity, avgCost: avgCost !== null && Number.isFinite(avgCost) ? avgCost : null, asOf, line, rawClientId: rawId };
  const key = `${clientId}|${isin}`;
  const prev = holdingsByKey.get(key);
  if (prev) {
    const [older, newer] = prev.asOf <= h.asOf ? [prev, h] : [h, prev];
    if (older.asOf === newer.asOf) {
      if (prev.rawClientId !== rawId) {
        // Two client records we merged each held this stock: that's one person with two
        // positions, so add them up (weighted average cost).
        const qty = prev.quantity + h.quantity;
        prev.avgCost = prev.avgCost !== null && h.avgCost !== null ? (prev.avgCost * prev.quantity + h.avgCost * h.quantity) / qty : null;
        prev.quantity = qty;
        note("holdings.csv", line, key, "merged", `Position from merged client ${rawId} added to ${prev.rawClientId}'s position (line ${prev.line}): quantities summed, cost averaged.`, row);
        continue;
      }
      note("holdings.csv", line, key, "dropped", `Second position for the same client and stock on the same date (line ${prev.line} kept).`, row);
      continue;
    }
    note("holdings.csv", older.line, key, "dropped", `Older snapshot (${older.asOf}) superseded by ${newer.asOf} (line ${newer.line}).`);
    holdingsByKey.set(key, newer);
    continue;
  }
  if (rawId !== clientId) note("holdings.csv", line, rawId, "merged", `Holding moved to merged client ${clientId}.`);
  holdingsByKey.set(key, h);
}

// ---------------------------------------------------------------- calls
const analystEmails = new Set(users.filter((u) => u.role === "analyst").map((u) => u.email));
interface Call {
  id: string;
  isin: string;
  symbol: string;
  analystEmail: string;
  rating: Rating;
  targetPrice: number | null;
  priceAtCall: number;
  publishedAt: Date;
  horizonMonths: number;
  replacesCallId: string | null;
  line: number;
  rawKey: string;
}
const callsById = new Map<string, Call>();
for (const { line, row } of rawCalls) {
  const id = row.call_id!.trim().toUpperCase();
  const rawKey = JSON.stringify(row);
  const existing = callsById.get(id);
  if (existing) {
    const same = existing.rawKey === rawKey;
    note("calls.csv", line, id, "dropped", same ? "Exact duplicate row." : `Same call_id as line ${existing.line} with different content; kept the first.`, row);
    continue;
  }
  const isin = resolveIsin(row.isin, row.symbol);
  const rating = (row.rating ?? "").trim().toUpperCase();
  const publishedAt = parseTimestampIST(row.published_at ?? "");
  const priceAtCall = Number(row.price_at_call);
  const targetRaw = (row.target_price ?? "").trim();
  const targetPrice = targetRaw ? Number(targetRaw) : null;
  const horizonMonths = Number(row.horizon_months);
  const analystEmail = (row.analyst_email ?? "").trim().toLowerCase();
  const problems: string[] = [];
  if (!isin) problems.push(`unknown security "${row.symbol}"`);
  if (!["BUY", "HOLD", "SELL"].includes(rating)) problems.push(`rating "${row.rating}"`);
  if (!publishedAt) problems.push(`published_at "${row.published_at}"`);
  if (!(priceAtCall > 0)) problems.push(`price_at_call "${row.price_at_call}"`);
  if (!(Number.isInteger(horizonMonths) && horizonMonths > 0)) problems.push(`horizon "${row.horizon_months}"`);
  if (!analystEmails.has(analystEmail)) problems.push(`analyst "${row.analyst_email}"`);
  if (targetPrice !== null && !(targetPrice > 0)) problems.push(`target "${row.target_price}"`);
  if (problems.length) {
    note("calls.csv", line, id, "dropped", `Unusable: ${problems.join(", ")}.`, row);
    continue;
  }
  if (rating !== row.rating) note("calls.csv", line, id, "fixed", `Rating "${row.rating}" normalised to ${rating}.`);
  if (targetPrice === null) note("calls.csv", line, id, "warning", "No target price; kept, but distance-to-target and target-hit are shown as n/a.");
  if (!/(Z|[+-]\d{2}:\d{2})$/.test((row.published_at ?? "").trim())) note("calls.csv", line, id, "fixed", `Timestamp "${row.published_at}" has no zone; read as IST.`);
  callsById.set(id, {
    id,
    isin: isin!,
    symbol: normSymbol(row.symbol ?? ""),
    analystEmail,
    rating: rating as Rating,
    targetPrice,
    priceAtCall,
    publishedAt: publishedAt!,
    horizonMonths,
    replacesCallId: (row.replaces_call_id ?? "").trim().toUpperCase() || null,
    line,
    rawKey,
  });
}
// Check the replacement chains, oldest call first.
{
  const ordered = [...callsById.values()].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  const replacedBy = new Map<string, string>();
  for (const c of ordered) {
    if (!c.replacesCallId) continue;
    let target = callsById.get(c.replacesCallId);
    if (!target) {
      // Points at a call that doesn't exist. Link it to the latest earlier call on the same stock.
      const prev = ordered.filter((o) => o.isin === c.isin && o.publishedAt < c.publishedAt && o.id !== c.id && !replacedBy.has(o.id)).pop();
      note("calls.csv", c.line, c.id, "fixed", `replaces_call_id ${c.replacesCallId} does not exist; re-linked to ${prev?.id ?? "nothing (first call)"}, the previous call on this stock.`);
      c.replacesCallId = prev?.id ?? null;
      if (!prev) continue;
      target = prev;
    }
    if (target.isin !== c.isin) {
      note("calls.csv", c.line, c.id, "dropped", `Replaces ${target.id}, which is on a different stock.`);
      callsById.delete(c.id);
      continue;
    }
    if (target.publishedAt >= c.publishedAt) {
      note("calls.csv", c.line, c.id, "dropped", `Says it replaces ${target.id}, but ${target.id} was published later (${target.publishedAt.toISOString()}). A call can't replace one that didn't exist yet.`);
      callsById.delete(c.id);
      continue;
    }
    const winner = replacedBy.get(target.id);
    if (winner) {
      note("calls.csv", c.line, c.id, "dropped", `${target.id} was already replaced by ${winner}, published earlier. Same outcome the app gives two analysts racing: first one wins.`);
      callsById.delete(c.id);
      continue;
    }
    replacedBy.set(target.id, c.id);
  }
}
// Status: replaced if a kept call replaces it, else active. At most one active per stock.
const statusById = new Map<string, { status: "active" | "replaced"; closedAt: Date | null }>();
{
  const replacer = new Map<string, Call>();
  for (const c of callsById.values()) if (c.replacesCallId && callsById.has(c.replacesCallId)) replacer.set(c.replacesCallId, c);
  for (const c of callsById.values()) {
    const r = replacer.get(c.id);
    statusById.set(c.id, r ? { status: "replaced", closedAt: r.publishedAt } : { status: "active", closedAt: null });
  }
  const activeByIsin = new Map<string, Call[]>();
  for (const c of callsById.values()) {
    if (statusById.get(c.id)!.status !== "active") continue;
    activeByIsin.set(c.isin, [...(activeByIsin.get(c.isin) ?? []), c]);
  }
  for (const list of activeByIsin.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    for (const old of list.slice(1)) {
      statusById.set(old.id, { status: "replaced", closedAt: list[0]!.publishedAt });
      note("calls.csv", old.line, old.id, "fixed", `Two live calls on the same stock; ${list[0]!.id} is newer so this one is treated as replaced.`);
    }
  }
}

// ---------------------------------------------------------------- write everything in one transaction
const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10);
const BATCH = 1000;
async function inBatches<T>(items: T[], fn: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += BATCH) await fn(items.slice(i, i + BATCH));
}

await db.transaction(async (tx) => {
  await tx
    .insert(t.users)
    .values(users.map((u) => ({ ...u, passwordHash })))
    .onConflictDoUpdate({ target: t.users.email, set: { name: sql`excluded.name`, role: sql`excluded.role` } });
  const userRows = await tx.select().from(t.users);
  const userId = new Map(userRows.map((u) => [u.email, u.id]));

  await tx
    .insert(t.securities)
    .values([...knownIsins].map((isin) => ({ isin, symbol: currentSymbol.get(isin)! })))
    .onConflictDoUpdate({ target: t.securities.isin, set: { symbol: sql`excluded.symbol` } });

  await tx
    .insert(t.corporateActions)
    .values(actions)
    .onConflictDoUpdate({ target: [t.corporateActions.isin, t.corporateActions.exDate, t.corporateActions.type], set: { ratio: sql`excluded.ratio` } });

  await inBatches(cleanPrices, (chunk) =>
    tx
      .insert(t.prices)
      .values(chunk.map((p) => ({ isin: p.isin, date: p.date, close: p.close })))
      .onConflictDoUpdate({ target: [t.prices.isin, t.prices.date], set: { close: sql`excluded.close` } }),
  );
  // Bad ticks dropped by this run must not survive from an earlier run.
  const dropped = log.filter((l) => l.file === "prices.csv" && l.action === "dropped" && l.key);
  for (const d of dropped) {
    const [isin, date] = d.key!.split("|");
    await tx.execute(sql`delete from prices where isin = ${isin} and date = ${date}`);
  }

  await tx
    .insert(t.clients)
    .values(
      [...clientsById.values()].map((c) => ({
        id: c.id,
        name: c.name,
        rmUserId: userId.get(c.rmEmail)!,
        phone: c.phone,
        city: c.city,
        createdOn: c.createdOn,
      })),
    )
    .onConflictDoUpdate({
      target: t.clients.id,
      set: { name: sql`excluded.name`, rmUserId: sql`excluded.rm_user_id`, phone: sql`excluded.phone`, city: sql`excluded.city`, createdOn: sql`excluded.created_on` },
    });

  await inBatches([...holdingsByKey.values()], (chunk) =>
    tx
      .insert(t.holdings)
      .values(chunk.map((h) => ({ clientId: h.clientId, isin: h.isin, quantity: h.quantity, avgCost: h.avgCost, asOf: h.asOf })))
      .onConflictDoUpdate({
        target: [t.holdings.clientId, t.holdings.isin],
        set: { quantity: sql`excluded.quantity`, avgCost: sql`excluded.avg_cost`, asOf: sql`excluded.as_of` },
      }),
  );

  // Calls: insert new ones. Status of calls that already exist is owned by the app from then on
  // (an analyst may have replaced one), so a re-import never resurrects a replaced call.
  const callValues = [...callsById.values()]
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime())
    .map((c) => ({
      id: c.id,
      isin: c.isin,
      symbolAtCall: c.symbol,
      analystUserId: userId.get(c.analystEmail)!,
      rating: c.rating,
      targetPrice: c.targetPrice,
      priceAtCall: c.priceAtCall,
      publishedAt: c.publishedAt,
      horizonMonths: c.horizonMonths,
      replacesCallId: c.replacesCallId,
      status: statusById.get(c.id)!.status,
      closedAt: statusById.get(c.id)!.closedAt,
    }));
  // Replaced calls first, so the "one active call per stock" index never trips mid-insert.
  callValues.sort((a, b) => (a.status === b.status ? 0 : a.status === "replaced" ? -1 : 1));
  await tx.insert(t.calls).values(callValues).onConflictDoNothing({ target: t.calls.id });

  await tx.delete(t.importLog);
  await inBatches(log, (chunk) => tx.insert(t.importLog).values(chunk));
});

// ---------------------------------------------------------------- report
const counts = (await db.execute(sql`
  select (select count(*) from users) users, (select count(*) from clients) clients,
         (select count(*) from holdings) holdings, (select count(*) from calls) calls,
         (select count(*) from corporate_actions) corporate_actions, (select count(*) from prices) prices
`)).rows[0];
console.log("Imported:", counts);
const byKind = new Map<string, number>();
for (const l of log) byKind.set(`${l.file} ${l.action}`, (byKind.get(`${l.file} ${l.action}`) ?? 0) + 1);
console.log("Import log (full detail in the import_log table, or GET /api/import-log as fund manager):");
for (const [k, v] of [...byKind.entries()].sort()) console.log(`  ${k}: ${v}`);
if (process.env.IMPORT_VERBOSE) for (const l of log) console.log(`  [${l.action}] ${l.file}:${l.line ?? "-"} ${l.key ?? ""} ${l.reason}`);
await pool.end();
