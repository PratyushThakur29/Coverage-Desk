import { sql } from "drizzle-orm";
import {
  bigserial,
  date,
  index,
  integer,
  jsonb,
  customType,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/** numeric(14,4) in Postgres (exact), plain number in TypeScript. */
const money = customType<{ data: number; driverData: string }>({
  dataType: () => "numeric(14, 4)",
  fromDriver: (v) => Number(v),
  toDriver: (v) => String(v),
});

export const roleEnum = pgEnum("role", ["analyst", "rm", "fund_manager", "guest"]);
export const ratingEnum = pgEnum("rating", ["BUY", "HOLD", "SELL"]);
export const callStatusEnum = pgEnum("call_status", ["active", "replaced", "withdrawn"]);
export const actionTypeEnum = pgEnum("action_type", ["split", "bonus", "symbol_change"]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: roleEnum("role").notNull(),
  passwordHash: text("password_hash").notNull(),
});

/** One row per ISIN. `symbol` is the current ticker. */
export const securities = pgTable("securities", {
  isin: text("isin").primaryKey(),
  symbol: text("symbol").notNull(),
});

export const clients = pgTable(
  "clients",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    rmUserId: integer("rm_user_id")
      .notNull()
      .references(() => users.id),
    phone: text("phone"),
    city: text("city"),
    createdOn: date("created_on"),
  },
  (t) => [index("clients_rm_idx").on(t.rmUserId)],
);

export const holdings = pgTable(
  "holdings",
  {
    id: serial("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    isin: text("isin")
      .notNull()
      .references(() => securities.isin),
    quantity: integer("quantity").notNull(),
    avgCost: money("avg_cost"),
    asOf: date("as_of").notNull(),
  },
  (t) => [uniqueIndex("holdings_client_isin_uq").on(t.clientId, t.isin), index("holdings_isin_idx").on(t.isin)],
);

export const calls = pgTable(
  "calls",
  {
    id: text("id").primaryKey(),
    isin: text("isin")
      .notNull()
      .references(() => securities.isin),
    symbolAtCall: text("symbol_at_call").notNull(),
    analystUserId: integer("analyst_user_id")
      .notNull()
      .references(() => users.id),
    rating: ratingEnum("rating").notNull(),
    targetPrice: money("target_price"),
    priceAtCall: money("price_at_call").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    horizonMonths: integer("horizon_months").notNull(),
    rationale: text("rationale"),
    replacesCallId: text("replaces_call_id"),
    status: callStatusEnum("status").notNull().default("active"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    withdrawnReason: text("withdrawn_reason"),
    withdrawnByUserId: integer("withdrawn_by_user_id").references(() => users.id),
    /** Bumped on every status change. Used for optimistic locking. */
    version: integer("version").notNull().default(1),
  },
  (t) => [
    index("calls_isin_idx").on(t.isin),
    // A call can be replaced at most once.
    uniqueIndex("calls_replaces_uq").on(t.replacesCallId).where(sql`${t.replacesCallId} is not null`),
    // At most one live call per stock.
    uniqueIndex("calls_one_active_per_isin").on(t.isin).where(sql`${t.status} = 'active'`),
  ],
);

export const corporateActions = pgTable(
  "corporate_actions",
  {
    id: serial("id").primaryKey(),
    isin: text("isin")
      .notNull()
      .references(() => securities.isin),
    exDate: date("ex_date").notNull(),
    type: actionTypeEnum("type").notNull(),
    ratio: text("ratio").notNull(),
  },
  (t) => [uniqueIndex("corp_actions_uq").on(t.isin, t.exDate, t.type)],
);

export const prices = pgTable(
  "prices",
  {
    isin: text("isin")
      .notNull()
      .references(() => securities.isin),
    date: date("date").notNull(),
    close: money("close").notNull(),
  },
  (t) => [primaryKey({ columns: [t.isin, t.date] })],
);

/** One alert per RM per event. Tabs share it, so two tabs never mean two alerts. */
export const alerts = pgTable(
  "alerts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    callId: text("call_id")
      .notNull()
      .references(() => calls.id),
    kind: text("kind").notNull(), // "replaced" | "withdrawn"
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [index("alerts_user_idx").on(t.userId, t.id), uniqueIndex("alerts_user_call_kind_uq").on(t.userId, t.callId, t.kind)],
);

/** What the importer dropped, merged or fixed, and why. Rewritten on every import run. */
export const importLog = pgTable("import_log", {
  id: serial("id").primaryKey(),
  file: text("file").notNull(),
  line: integer("line"),
  key: text("key"),
  action: text("action").notNull(), // dropped | merged | fixed | warning
  reason: text("reason").notNull(),
  raw: jsonb("raw"),
  loggedAt: timestamp("logged_at", { withTimezone: true }).notNull().defaultNow(),
});
