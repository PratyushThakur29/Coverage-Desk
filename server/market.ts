// In-memory copy of prices and corporate actions. ~13k rows, read-only at runtime,
// so loading once makes every performance calculation a memory lookup.
import { asc } from "drizzle-orm";
import type { DB } from "../db/client";
import * as t from "../db/schema";
import {
  adjustQuantity,
  closeOnOrBefore,
  computePerformance,
  type CallPerformance,
  type CorporateAction,
  type PricePoint,
  type Rating,
} from "../shared/performance";

export const TODAY = process.env.APP_TODAY ?? "2026-10-30";

export class MarketData {
  prices = new Map<string, PricePoint[]>();
  actions = new Map<string, CorporateAction[]>();
  symbols = new Map<string, string>();

  async load(db: DB) {
    const [priceRows, actionRows, secRows] = await Promise.all([
      db.select().from(t.prices).orderBy(asc(t.prices.isin), asc(t.prices.date)),
      db.select().from(t.corporateActions).orderBy(asc(t.corporateActions.exDate)),
      db.select().from(t.securities),
    ]);
    this.prices.clear();
    this.actions.clear();
    for (const p of priceRows) {
      const list = this.prices.get(p.isin) ?? [];
      list.push({ date: p.date, close: p.close });
      this.prices.set(p.isin, list);
    }
    for (const a of actionRows) {
      const list = this.actions.get(a.isin) ?? [];
      list.push({ exDate: a.exDate, type: a.type, ratio: a.ratio });
      this.actions.set(a.isin, list);
    }
    this.symbols = new Map(secRows.map((s) => [s.isin, s.symbol]));
  }

  lastClose(isin: string, onOrBefore = TODAY): PricePoint | null {
    return closeOnOrBefore(this.prices.get(isin) ?? [], onOrBefore);
  }

  performance(call: {
    isin: string;
    rating: Rating;
    targetPrice: number | null;
    priceAtCall: number;
    publishedAt: Date;
    horizonMonths: number;
    closedAt: Date | null;
  }): CallPerformance {
    return computePerformance(call, this.prices.get(call.isin) ?? [], this.actions.get(call.isin) ?? [], TODAY);
  }

  quantityToday(isin: string, quantity: number, asOf: string): number {
    return adjustQuantity(quantity, this.actions.get(isin) ?? [], asOf, TODAY);
  }

  factorSince(isin: string, asOf: string): number {
    return this.quantityToday(isin, 1, asOf);
  }
}
