// End-to-end checks of the access rules and the concurrent-replace rule against a real
// Postgres (the one docker compose starts). Skipped if no database is reachable.
import { eq, inArray, or } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../db/client";
import * as t from "../db/schema";
import { createApp } from "../server/app";
import { Hub } from "../server/hub";
import { MarketData } from "../server/market";
import type { CallDTO, DashboardDTO } from "../shared/types";

let dbUp = false;
try {
  await pool.query("select 1 from calls limit 1");
  dbUp = true;
} catch {
  console.warn("No database with imported data; skipping API tests. Run `docker compose up` first.");
}

describe.skipIf(!dbUp)("API", () => {
  const market = new MarketData();
  let app: ReturnType<typeof createApp>["app"];
  const created: string[] = [];
  let raced: { id: string; version: number } | null = null;

  beforeAll(async () => {
    await market.load(db);
    app = createApp(db, market, new Hub(), { memorySessions: true }).app;
  });

  afterAll(async () => {
    // Undo what the tests changed so the demo data stays as imported.
    if (created.length) {
      await db.delete(t.alerts).where(or(inArray(t.alerts.callId, created), raced ? eq(t.alerts.callId, raced.id) : undefined));
      await db.delete(t.calls).where(inArray(t.calls.id, created));
    }
    if (raced) await db.update(t.calls).set({ status: "active", closedAt: null, version: raced.version }).where(eq(t.calls.id, raced.id));
    await pool.end();
  });

  async function login(email: string) {
    const agent = request.agent(app);
    const res = await agent.post("/api/login").send({ email, password: "password" });
    expect(res.status).toBe(200);
    return agent;
  }

  it("rejects anonymous requests", async () => {
    expect((await request(app).get("/api/calls")).status).toBe(401);
  });

  it("guest: no client data, and no call younger than 7 days", async () => {
    const guest = await login("guest@example.in");
    expect((await guest.get("/api/dashboard")).status).toBe(403);
    expect((await guest.post("/api/ai/summary").send({ callId: "CL1001" })).status).toBe(403);
    const calls = (await guest.get("/api/calls")).body as CallDTO[];
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.some((c) => c.id === "CL1156")).toBe(false); // published 2026-10-29
    expect(calls.every((c) => c.publishedAt <= "2026-10-23T18:30:00.000Z")).toBe(true);
    expect((await guest.get("/api/calls/CL1156")).status).toBe(404);
  });

  it("RM: sees only their own clients", async () => {
    const rm = await login("priya.nair@example.in");
    const dash = (await rm.get("/api/dashboard?rm=999")).body as DashboardDTO;
    expect(dash.positions.length).toBeGreaterThan(0);
    expect(new Set(dash.positions.map((p) => p.rmName))).toEqual(new Set(["Priya Nair"]));
    // Someone else's client
    const [other] = await db.select().from(t.clients).innerJoin(t.users, eq(t.users.id, t.clients.rmUserId)).where(eq(t.users.email, "arjun.mehta@example.in")).limit(1);
    const res = await rm.post("/api/ai/summary").send({ callId: "CL1001", clientId: other!.clients.id });
    expect(res.status).toBe(404);
    expect((await rm.post("/api/calls/CL1005/replace").send({})).status).toBe(403);
  });

  it("fund manager sees every client; analyst can't withdraw", async () => {
    const fm = await login("ritu.agarwal@example.in");
    const dash = (await fm.get("/api/dashboard")).body as DashboardDTO;
    expect(new Set(dash.positions.map((p) => p.rmName)).size).toBe(8);
    const analyst = await login("manish.gupta@example.in");
    expect((await analyst.post("/api/calls/CL1005/withdraw").send({ expectedVersion: 1, reason: "test" })).status).toBe(403);
    expect((await analyst.get("/api/dashboard")).status).toBe(403);
  });

  it("two analysts replacing the same call at once: one wins, one gets 'call has changed'", async () => {
    const a = await login("manish.gupta@example.in");
    const b = await login("shreya.iyer@example.in");
    const current = (await a.get("/api/calls?isin=INE100X01010&active=1")).body as CallDTO[]; // RELIANCE
    const live = current[0]!;
    raced = { id: live.id, version: live.version };
    const body = { expectedVersion: live.version, rating: "BUY", targetPrice: 3000, horizonMonths: 12 };
    const [r1, r2] = await Promise.all([a.post(`/api/calls/${live.id}/replace`).send(body), b.post(`/api/calls/${live.id}/replace`).send({ ...body, rating: "SELL", targetPrice: 2000 })]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    const winner = r1.status === 201 ? r1 : r2;
    expect(loser.body.code).toBe("CALL_CHANGED");
    created.push((winner.body as CallDTO).id);
    expect((winner.body as CallDTO).replacesCallId).toBe(live.id);

    // History keeps both
    const hist = (await a.get(`/api/calls/${(winner.body as CallDTO).id}/history`)).body as CallDTO[];
    expect(hist.map((c) => c.id)).toContain(live.id);

    // RMs whose clients hold RELIANCE got exactly one alert each
    const alerts = await db.select().from(t.alerts).where(eq(t.alerts.callId, live.id));
    expect(alerts.length).toBeGreaterThan(0);
    expect(new Set(alerts.map((x) => x.userId)).size).toBe(alerts.length);
  });
});
