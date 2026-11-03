import path from "node:path";
import { existsSync } from "node:fs";
import bcrypt from "bcryptjs";
import connectPg from "connect-pg-simple";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import express, { type NextFunction, type Request, type Response } from "express";
import session from "express-session";
import { z } from "zod";
import { pool, type DB } from "../db/client";
import * as t from "../db/schema";
import type { AlertDTO, DashboardDTO, Me, PositionDTO, SecurityDTO } from "../shared/types";
import { summarise } from "./ai";
import { callHistory, getCall, HttpError, listCalls, publishCall, replaceCall, withdrawCall } from "./calls";
import { Hub } from "./hub";
import { MarketData, TODAY } from "./market";
import { can, clientScope, type Action } from "./policy";

declare module "express-session" {
  interface SessionData {
    userId: number;
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: Me;
    }
  }
}

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export function createApp(db: DB, market: MarketData, hub: Hub, opts: { memorySessions?: boolean } = {}) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "100kb" }));

  const PgStore = connectPg(session);
  const sessionParser = session({
    store: opts.memorySessions ? undefined : new PgStore({ pool, createTableIfMissing: true }),
    secret: process.env.SESSION_SECRET ?? "dev-only-secret",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", maxAge: 1000 * 60 * 60 * 12 },
  });
  app.use(sessionParser);

  // Load the user on every request from the database, so a role change takes effect immediately.
  app.use((req, _res, next) => {
    if (!req.session.userId) return next();
    db.select({ id: t.users.id, email: t.users.email, name: t.users.name, role: t.users.role })
      .from(t.users)
      .where(eq(t.users.id, req.session.userId))
      .then(([u]) => {
        if (u) req.user = u;
        next();
      }, next);
  });

  const need = (action: Action) => (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new HttpError(401, "Please log in"));
    if (!can(req.user.role, action)) return next(new HttpError(403, "Your role can't do that"));
    next();
  };

  // ------------------------------------------------------------- auth
  app.post(
    "/api/login",
    wrap(async (req, res) => {
      const body = z.object({ email: z.string().trim().toLowerCase(), password: z.string() }).parse(req.body);
      const [u] = await db.select().from(t.users).where(eq(t.users.email, body.email));
      if (!u || !(await bcrypt.compare(body.password, u.passwordHash))) throw new HttpError(401, "Wrong email or password");
      await new Promise<void>((ok, fail) => req.session.regenerate((e) => (e ? fail(e) : ok())));
      req.session.userId = u.id;
      const me: Me = { id: u.id, email: u.email, name: u.name, role: u.role };
      res.json(me);
    }),
  );
  app.post("/api/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));
  app.get("/api/me", (req, res) => (req.user ? res.json(req.user) : res.status(401).json({ error: "Not logged in" })));

  // ------------------------------------------------------------- calls
  app.get(
    "/api/securities",
    need("calls:read"),
    wrap(async (req, res) => {
      const active = await listCalls(db, market, req.user!.role, { activeOnly: true });
      const activeByIsin = new Map(active.map((c) => [c.isin, c.id]));
      const out: SecurityDTO[] = [...market.symbols.entries()]
        .map(([isin, symbol]) => {
          const last = market.lastClose(isin);
          return { isin, symbol, lastClose: last?.close ?? null, lastDate: last?.date ?? null, activeCallId: activeByIsin.get(isin) ?? null };
        })
        .sort((a, b) => a.symbol.localeCompare(b.symbol));
      res.json(out);
    }),
  );

  app.get(
    "/api/calls",
    need("calls:read"),
    wrap(async (req, res) => {
      const q = z.object({ isin: z.string().optional(), active: z.enum(["1", "0"]).optional() }).parse(req.query);
      res.json(await listCalls(db, market, req.user!.role, { isin: q.isin, activeOnly: q.active === "1" }));
    }),
  );
  app.get(
    "/api/calls/:id",
    need("calls:read"),
    wrap(async (req, res) => res.json(await getCall(db, market, req.user!.role, req.params.id!))),
  );
  app.get(
    "/api/calls/:id/history",
    need("calls:read"),
    wrap(async (req, res) => res.json(await callHistory(db, market, req.user!.role, req.params.id!))),
  );

  const callBody = z.object({
    rating: z.enum(["BUY", "HOLD", "SELL"]),
    targetPrice: z.number().positive().max(10_000_000),
    horizonMonths: z.number().int().min(1).max(60),
    rationale: z.string().trim().max(2000).optional(),
  });

  app.post(
    "/api/calls",
    need("calls:publish"),
    wrap(async (req, res) => {
      const body = callBody.extend({ isin: z.string() }).parse(req.body);
      const id = await publishCall(db, market, req.user!.id, body.isin, body);
      hub.broadcast({ type: "calls-changed", isin: body.isin });
      res.status(201).json(await getCall(db, market, req.user!.role, id));
    }),
  );

  app.post(
    "/api/calls/:id/replace",
    need("calls:replace"),
    wrap(async (req, res) => {
      const body = callBody.extend({ expectedVersion: z.number().int() }).parse(req.body);
      const { newId, alerts } = await replaceCall(db, market, req.user!.id, req.params.id!, body.expectedVersion, body);
      const created = await getCall(db, market, req.user!.role, newId);
      for (const a of alerts) hub.sendTo(a.userId, { type: "alert", alert: a.alert });
      hub.broadcast({ type: "calls-changed", isin: created.isin });
      res.status(201).json(created);
    }),
  );

  app.post(
    "/api/calls/:id/withdraw",
    need("calls:withdraw"),
    wrap(async (req, res) => {
      const body = z.object({ expectedVersion: z.number().int(), reason: z.string().trim().min(3).max(1000) }).parse(req.body);
      const { alerts } = await withdrawCall(db, market, req.user!.id, req.params.id!, body.expectedVersion, body.reason);
      const updated = await getCall(db, market, req.user!.role, req.params.id!);
      for (const a of alerts) hub.sendTo(a.userId, { type: "alert", alert: a.alert });
      hub.broadcast({ type: "calls-changed", isin: updated.isin });
      res.json(updated);
    }),
  );

  // ------------------------------------------------------------- clients / dashboard
  async function positionsFor(user: Me, rmFilter?: number, clientId?: string): Promise<PositionDTO[]> {
    const scope = clientScope(user.role, user.id);
    if (!scope) throw new HttpError(403, "Your role can't see client data");
    const conds = [];
    if ("rmUserId" in scope) conds.push(eq(t.clients.rmUserId, scope.rmUserId));
    else if (rmFilter) conds.push(eq(t.clients.rmUserId, rmFilter));
    if (clientId) conds.push(eq(t.clients.id, clientId));
    const rows = await db
      .select({
        clientId: t.clients.id,
        clientName: t.clients.name,
        city: t.clients.city,
        rmName: t.users.name,
        isin: t.holdings.isin,
        quantity: t.holdings.quantity,
        avgCost: t.holdings.avgCost,
        asOf: t.holdings.asOf,
      })
      .from(t.holdings)
      .innerJoin(t.clients, eq(t.clients.id, t.holdings.clientId))
      .innerJoin(t.users, eq(t.users.id, t.clients.rmUserId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(t.clients.name), asc(t.holdings.isin));
    return rows.map((r) => {
      // Holdings are in share terms as of `as_of`; bring them to today's terms.
      const f = market.factorSince(r.isin, r.asOf);
      const last = market.lastClose(r.isin);
      const quantity = r.quantity * f;
      return {
        clientId: r.clientId,
        clientName: r.clientName,
        city: r.city,
        rmName: r.rmName,
        isin: r.isin,
        symbol: market.symbols.get(r.isin) ?? r.isin,
        quantity,
        avgCost: r.avgCost === null ? null : r.avgCost / f,
        lastClose: last?.close ?? null,
        exposure: last ? quantity * last.close : null,
      };
    });
  }

  app.get(
    "/api/dashboard",
    need("clients:read"),
    wrap(async (req, res) => {
      const rm = req.query.rm ? Number(req.query.rm) : undefined;
      const positions = await positionsFor(req.user!, rm);
      const active = await listCalls(db, market, req.user!.role, { activeOnly: true });
      const held = new Set(positions.map((p) => p.isin));
      const out: DashboardDTO = { today: TODAY, positions, calls: Object.fromEntries(active.filter((c) => held.has(c.isin)).map((c) => [c.isin, c])) };
      res.json(out);
    }),
  );

  app.get(
    "/api/rms",
    need("clients:read"),
    wrap(async (req, res) => {
      if (req.user!.role !== "fund_manager") return res.json([]);
      res.json(await db.select({ id: t.users.id, name: t.users.name }).from(t.users).where(eq(t.users.role, "rm")).orderBy(asc(t.users.name)));
    }),
  );

  // ------------------------------------------------------------- alerts
  app.get(
    "/api/alerts",
    need("alerts:read"),
    wrap(async (req, res) => {
      const rows = await db.select().from(t.alerts).where(eq(t.alerts.userId, req.user!.id)).orderBy(desc(t.alerts.id)).limit(50);
      const out: AlertDTO[] = rows.map((a) => ({
        id: a.id,
        callId: a.callId,
        kind: a.kind as AlertDTO["kind"],
        message: a.message,
        createdAt: a.createdAt.toISOString(),
        readAt: a.readAt?.toISOString() ?? null,
      }));
      res.json(out);
    }),
  );
  app.post(
    "/api/alerts/read",
    need("alerts:read"),
    wrap(async (req, res) => {
      const body = z.object({ ids: z.array(z.number().int()).optional() }).parse(req.body);
      const conds = [eq(t.alerts.userId, req.user!.id), isNull(t.alerts.readAt)];
      if (body.ids) conds.push(sql`${t.alerts.id} = any(${body.ids})`);
      await db.update(t.alerts).set({ readAt: new Date() }).where(and(...conds));
      res.json({ ok: true });
    }),
  );

  // ------------------------------------------------------------- AI summary
  app.post(
    "/api/ai/summary",
    need("ai:summary"),
    wrap(async (req, res) => {
      const body = z.object({ callId: z.string(), clientId: z.string().optional() }).parse(req.body);
      const chain = await callHistory(db, market, req.user!.role, body.callId);
      let position: PositionDTO | null = null;
      if (body.clientId) {
        // positionsFor applies the RM scope, so another RM's client simply returns nothing.
        const rows = await positionsFor(req.user!, undefined, body.clientId);
        if (!rows.length) throw new HttpError(404, "Client not found");
        position = rows.find((p) => p.isin === chain[0]?.isin) ?? null;
      }
      res.json(await summarise(chain, position));
    }),
  );

  // ------------------------------------------------------------- import log
  app.get(
    "/api/import-log",
    need("importlog:read"),
    wrap(async (_req, res) => res.json(await db.select().from(t.importLog).orderBy(asc(t.importLog.id)))),
  );

  // ------------------------------------------------------------- static client
  const dist = path.resolve("dist");
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof z.ZodError) return res.status(400).json({ error: "Invalid input", details: err.flatten() });
    console.error(err);
    res.status(500).json({ error: "Something went wrong" });
  });

  return { app, sessionParser };
}
