import { describe, expect, it } from "vitest";
import { addMonths, istDate, parseTimestampIST } from "../shared/dates";
import {
  actionFactor,
  adjustQuantity,
  closeOnOrBefore,
  computePerformance,
  cumulativeFactor,
  type CallInput,
  type CorporateAction,
  type PricePoint,
} from "../shared/performance";

const ist = (s: string) => parseTimestampIST(s)!;
const call = (over: Partial<CallInput> = {}): CallInput => ({
  rating: "BUY",
  targetPrice: 120,
  priceAtCall: 100,
  publishedAt: ist("2025-01-10 17:30"), // after market close
  horizonMonths: 12,
  closedAt: null,
  ...over,
});
const series = (...pts: [string, number][]): PricePoint[] => pts.map(([date, close]) => ({ date, close }));

describe("actionFactor", () => {
  it("reads splits as old face value : new face value", () => {
    expect(actionFactor({ type: "split", ratio: "10:2" })).toBe(5);
    expect(actionFactor({ type: "split", ratio: "2:1" })).toBe(2);
  });
  it("reads bonuses as new : held", () => {
    expect(actionFactor({ type: "bonus", ratio: "1:1" })).toBe(2);
    expect(actionFactor({ type: "bonus", ratio: "1:2" })).toBe(1.5);
  });
  it("ignores ticker changes", () => {
    expect(actionFactor({ type: "symbol_change", ratio: "ZOMATO:ETERNAL" })).toBe(1);
  });
  it("rejects nonsense", () => {
    expect(() => actionFactor({ type: "split", ratio: "10:0" })).toThrow();
    expect(() => actionFactor({ type: "bonus", ratio: "x" })).toThrow();
  });
});

describe("cumulativeFactor", () => {
  const acts: CorporateAction[] = [
    { exDate: "2025-03-01", type: "split", ratio: "10:2" },
    { exDate: "2025-06-01", type: "bonus", ratio: "1:1" },
  ];
  it("counts actions with ex-date after `from` and up to `to`", () => {
    expect(cumulativeFactor(acts, "2025-01-01", "2025-12-31")).toBe(10);
    expect(cumulativeFactor(acts, "2025-03-01", "2025-12-31")).toBe(2); // ex-date itself is already in new terms
    expect(cumulativeFactor(acts, "2025-01-01", "2025-03-01")).toBe(5);
    expect(cumulativeFactor(acts, "2025-01-01", "2025-02-28")).toBe(1);
  });
  it("converts holdings quantities", () => {
    expect(adjustQuantity(100, acts, "2025-01-01", "2025-12-31")).toBe(1000);
  });
});

describe("closeOnOrBefore", () => {
  const p = series(["2025-01-02", 1], ["2025-01-03", 2], ["2025-01-06", 3]);
  it("carries the last close over gaps", () => {
    expect(closeOnOrBefore(p, "2025-01-05")?.close).toBe(2);
    expect(closeOnOrBefore(p, "2025-01-06")?.close).toBe(3);
    expect(closeOnOrBefore(p, "2025-01-01")).toBeNull();
  });
});

describe("computePerformance", () => {
  it("plain case: return and distance to target", () => {
    const r = computePerformance(call(), series(["2025-01-10", 100], ["2025-02-03", 110]), [], "2025-03-01");
    expect(r.returnPct).toBeCloseTo(0.1);
    expect(r.distanceToTargetPct).toBeCloseTo(120 / 110 - 1);
    expect(r.targetStatus).toBe("open");
  });

  it("split: a 5-for-1 split is not an 80% loss", () => {
    const acts: CorporateAction[] = [{ exDate: "2025-03-03", type: "split", ratio: "10:2" }];
    const prices = series(["2025-01-10", 1000], ["2025-02-28", 1050], ["2025-03-03", 210]);
    const r = computePerformance(call({ priceAtCall: 1000, targetPrice: 1200 }), prices, acts, "2025-03-05");
    expect(r.entryPriceAdjusted).toBeCloseTo(200);
    expect(r.targetPriceAdjusted).toBeCloseTo(240);
    expect(r.currentPrice).toBe(210);
    expect(r.returnPct).toBeCloseTo(0.05);
    expect(r.distanceToTargetPct).toBeCloseTo(240 / 210 - 1);
  });

  it("bonus: target hit is judged in the call's own share terms", () => {
    const acts: CorporateAction[] = [{ exDate: "2025-04-01", type: "bonus", ratio: "1:1" }];
    // 61 after a 1:1 bonus is 122 in pre-bonus terms -> above the 120 target.
    const prices = series(["2025-01-13", 100], ["2025-03-31", 115], ["2025-04-01", 58], ["2025-04-02", 61]);
    const r = computePerformance(call(), prices, acts, "2025-05-01");
    expect(r.targetStatus).toBe("hit");
    expect(r.targetHitOn).toBe("2025-04-02");
    expect(r.returnPct).toBeCloseTo(61 / 50 - 1);
  });

  it("unadjusted prices would wrongly say the target was missed", () => {
    // Sanity check of the trap itself: raw 61 < 120.
    const acts: CorporateAction[] = [{ exDate: "2025-04-01", type: "bonus", ratio: "1:1" }];
    const prices = series(["2025-04-02", 61]);
    expect(computePerformance(call(), prices, [], "2025-05-01").targetStatus).toBe("open");
    expect(computePerformance(call(), prices, acts, "2025-05-01").targetStatus).toBe("hit");
  });

  it("ticker change changes nothing", () => {
    const acts: CorporateAction[] = [{ exDate: "2025-02-01", type: "symbol_change", ratio: "ZOMATO:ETERNAL" }];
    const prices = series(["2025-01-13", 100], ["2025-03-03", 105]);
    expect(computePerformance(call(), prices, acts, "2025-03-05").returnPct).toBeCloseTo(0.05);
  });

  it("a call published on the ex-date is already in post-action terms", () => {
    const acts: CorporateAction[] = [{ exDate: "2025-01-10", type: "split", ratio: "2:1" }];
    const prices = series(["2025-01-09", 200], ["2025-01-10", 100], ["2025-01-13", 105]);
    const r = computePerformance(call({ publishedAt: ist("2025-01-10 11:00") }), prices, acts, "2025-01-13");
    expect(r.returnPct).toBeCloseTo(0.05);
  });

  it("hitting the target after the horizon ends doesn't count", () => {
    const prices = series(["2025-01-13", 100], ["2026-01-09", 110], ["2026-01-12", 130]);
    const r = computePerformance(call(), prices, [], "2026-02-01");
    expect(r.horizonEnd).toBe("2026-01-10");
    expect(r.targetStatus).toBe("missed");
  });

  it("SELL calls: target reached when price falls to it; call return is sign-flipped", () => {
    const prices = series(["2025-01-13", 100], ["2025-02-03", 79]);
    const r = computePerformance(call({ rating: "SELL", targetPrice: 80 }), prices, [], "2025-03-01");
    expect(r.targetStatus).toBe("hit");
    expect(r.returnPct).toBeCloseTo(-0.21);
    expect(r.callReturnPct).toBeCloseTo(0.21);
  });

  it("HOLD with a target below the price counts a fall as reaching it", () => {
    const prices = series(["2025-01-13", 100], ["2025-02-03", 94]);
    expect(computePerformance(call({ rating: "HOLD", targetPrice: 95 }), prices, [], "2025-03-01").targetStatus).toBe("hit");
  });

  it("published after the close: that day's close doesn't count", () => {
    const prices = series(["2025-01-10", 130]);
    const r = computePerformance(call(), prices, [], "2025-01-10");
    expect(r.targetStatus).toBe("open");
    expect(r.returnPct).toBeNull();
  });

  it("published before the close: that day's close counts", () => {
    const prices = series(["2025-01-10", 130]);
    const r = computePerformance(call({ publishedAt: ist("2025-01-10 10:00") }), prices, [], "2025-01-10");
    expect(r.targetStatus).toBe("hit");
  });

  it("a replaced call is judged up to the day it was replaced", () => {
    const prices = series(["2025-01-13", 100], ["2025-02-03", 105], ["2025-03-03", 125]);
    const r = computePerformance(call({ closedAt: ist("2025-02-10 12:00") }), prices, [], "2025-04-01");
    expect(r.evaluatedOn).toBe("2025-02-10");
    expect(r.returnPct).toBeCloseTo(0.05);
    expect(r.targetStatus).toBe("closed");
  });

  it("no target: distance and status are n/a", () => {
    const r = computePerformance(call({ targetPrice: null }), series(["2025-01-13", 100]), [], "2025-02-01");
    expect(r.distanceToTargetPct).toBeNull();
    expect(r.targetStatus).toBe("no_target");
  });
});

describe("dates", () => {
  it("timestamps without a zone are IST", () => {
    expect(parseTimestampIST("2026-05-22 17:30")!.toISOString()).toBe("2026-05-22T12:00:00.000Z");
    expect(parseTimestampIST("2026-10-22T22:30:00Z")!.toISOString()).toBe("2026-10-22T22:30:00.000Z");
  });
  it("UTC late evening is the next day in India", () => {
    expect(istDate(parseTimestampIST("2026-10-22T22:30:00Z")!)).toBe("2026-10-23");
  });
  it("adds months, clamping month ends", () => {
    expect(addMonths("2025-08-31", 6)).toBe("2026-02-28");
    expect(addMonths("2025-01-10", 12)).toBe("2026-01-10");
  });
});
