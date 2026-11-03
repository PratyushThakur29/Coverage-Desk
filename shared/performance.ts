// Call performance. Pure functions only: no database, no clock.
//
// Prices are stored UNADJUSTED (what actually traded that day). A call's target and
// price_at_call are in share terms on the day it was published. To compare a later price
// with them we convert everything into one set of share terms using the corporate actions
// that happened in between. Everything is keyed on ISIN, so a ticker change does nothing.

import { addMonths, istDate, istMinutesOfDay } from "./dates";

export type Rating = "BUY" | "HOLD" | "SELL";
export type ActionType = "split" | "bonus" | "symbol_change";

export interface CorporateAction {
  exDate: string; // YYYY-MM-DD
  type: ActionType;
  ratio: string; // as in the CSV, e.g. "10:2", "1:1", "ZOMATO:ETERNAL"
}

export interface PricePoint {
  date: string; // YYYY-MM-DD
  close: number;
}

export interface CallInput {
  rating: Rating;
  targetPrice: number | null;
  priceAtCall: number;
  publishedAt: Date;
  horizonMonths: number;
  /** When the call stopped being live (replaced or withdrawn). Null while active. */
  closedAt: Date | null;
}

/** hit: reached within horizon. missed: horizon ran out. closed: replaced/withdrawn before either. */
export type TargetStatus = "hit" | "missed" | "open" | "closed" | "no_target";

export interface CallPerformance {
  evaluatedOn: string;
  currentPrice: number | null; // latest close on or before evaluatedOn, in today's share terms
  entryPriceAdjusted: number; // price_at_call converted into the same share terms as currentPrice
  targetPriceAdjusted: number | null;
  returnPct: number | null; // stock price return since publication
  callReturnPct: number | null; // same, but sign-flipped for SELL calls (positive = call was right)
  distanceToTargetPct: number | null; // how far the price still has to move to reach target
  targetStatus: TargetStatus;
  targetHitOn: string | null;
  horizonEnd: string;
}

/** NSE close. A call published before this time on a trading day counts that day's close. */
const MARKET_CLOSE_MINUTES = 15 * 60 + 30;

/**
 * How many new shares one old share becomes. Price falls by the same factor on the ex-date.
 *  split "10:2" (old face value : new face value) -> 5
 *  bonus "1:1"  (new : held)                       -> 2
 *  symbol_change                                   -> 1
 */
export function actionFactor(action: Pick<CorporateAction, "type" | "ratio">): number {
  if (action.type === "symbol_change") return 1;
  const parts = action.ratio.split(":").map((p) => Number(p.trim()));
  const [a, b] = parts;
  if (parts.length !== 2 || !a || !b || !Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    throw new Error(`Bad ratio "${action.ratio}" for ${action.type}`);
  }
  return action.type === "split" ? a / b : (a + b) / b;
}

/**
 * Combined factor for actions whose ex-date falls in (fromDate, toDate].
 * Multiply an old share count by this, or divide an old price by it, to get toDate terms.
 */
export function cumulativeFactor(actions: CorporateAction[], fromDate: string, toDate: string): number {
  let f = 1;
  for (const a of actions) {
    if (a.exDate > fromDate && a.exDate <= toDate) f *= actionFactor(a);
  }
  return f;
}

/** Latest close on or before `date`. Prices must be sorted by date ascending. */
export function closeOnOrBefore(prices: PricePoint[], date: string): PricePoint | null {
  let lo = 0;
  let hi = prices.length - 1;
  let found: PricePoint | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = prices[mid]!;
    if (p.date <= date) {
      found = p;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Convert a share quantity held on `asOf` into share terms on `toDate`. */
export function adjustQuantity(quantity: number, actions: CorporateAction[], asOf: string, toDate: string): number {
  return quantity * cumulativeFactor(actions, asOf, toDate);
}

/**
 * Which way the price has to go for the target to count as reached.
 * BUY: up. SELL: down. HOLD: towards wherever the analyst put the target.
 */
export function targetDirection(rating: Rating, target: number, entry: number): "up" | "down" {
  if (rating === "BUY") return "up";
  if (rating === "SELL") return "down";
  return target >= entry ? "up" : "down";
}

export function computePerformance(
  call: CallInput,
  prices: PricePoint[],
  actions: CorporateAction[],
  today: string,
): CallPerformance {
  const publishDate = istDate(call.publishedAt);
  const closedDate = call.closedAt ? istDate(call.closedAt) : null;
  // A replaced or withdrawn call is judged up to the day it stopped being live.
  const evaluatedOn = closedDate && closedDate < today ? closedDate : today;
  const horizonEnd = addMonths(publishDate, call.horizonMonths);

  // First price that counts: same day if published before the close, otherwise the next day.
  const countsPublishDay = istMinutesOfDay(call.publishedAt) < MARKET_CLOSE_MINUTES;

  const latest = closeOnOrBefore(prices, evaluatedOn);
  const factorToEval = cumulativeFactor(actions, publishDate, evaluatedOn);
  const entryAdj = call.priceAtCall / factorToEval;
  const targetAdj = call.targetPrice === null ? null : call.targetPrice / factorToEval;

  // `latest.close` is in share terms of latest.date; bring it to evaluatedOn terms
  // (only matters if an action's ex-date falls on a non-trading gap).
  const currentPrice = latest ? latest.close / cumulativeFactor(actions, latest.date, evaluatedOn) : null;
  // Only count prices after publication.
  const priceIsAfterPublish = latest !== null && (latest.date > publishDate || (latest.date === publishDate && countsPublishDay));
  const current = priceIsAfterPublish ? currentPrice : null;

  const returnPct = current === null ? null : current / entryAdj - 1;
  const callReturnPct = returnPct === null ? null : call.rating === "SELL" ? -returnPct : returnPct;
  const distanceToTargetPct = current === null || targetAdj === null ? null : targetAdj / current - 1;

  let targetStatus: TargetStatus = "no_target";
  let targetHitOn: string | null = null;
  if (call.targetPrice !== null) {
    const dir = targetDirection(call.rating, call.targetPrice, call.priceAtCall);
    const windowEnd = horizonEnd < evaluatedOn ? horizonEnd : evaluatedOn;
    for (const p of prices) {
      if (p.date < publishDate || (p.date === publishDate && !countsPublishDay)) continue;
      if (p.date > windowEnd) break;
      // Bring this day's close back into the share terms the target was written in.
      const inCallTerms = p.close * cumulativeFactor(actions, publishDate, p.date);
      const reached = dir === "up" ? inCallTerms >= call.targetPrice : inCallTerms <= call.targetPrice;
      if (reached) {
        targetHitOn = p.date;
        break;
      }
    }
    if (targetHitOn) targetStatus = "hit";
    else if (horizonEnd <= evaluatedOn) targetStatus = "missed";
    else if (closedDate && closedDate <= today) targetStatus = "closed";
    else targetStatus = "open";
  }

  return {
    evaluatedOn,
    currentPrice: current,
    entryPriceAdjusted: entryAdj,
    targetPriceAdjusted: targetAdj,
    returnPct,
    callReturnPct,
    distanceToTargetPct,
    targetStatus,
    targetHitOn,
    horizonEnd,
  };
}
