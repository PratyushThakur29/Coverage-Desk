import type { TargetStatus } from "../../shared/performance";

export const inr = (x: number | null | undefined, digits = 0) =>
  x === null || x === undefined ? "–" : `₹${x.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;

export const pct = (x: number | null | undefined) => (x === null || x === undefined ? "–" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);

export const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export const ratingClass: Record<string, string> = {
  BUY: "bg-emerald-100 text-emerald-800",
  HOLD: "bg-amber-100 text-amber-800",
  SELL: "bg-rose-100 text-rose-800",
};

export const statusLabel: Record<TargetStatus, string> = {
  hit: "Target hit",
  missed: "Missed",
  open: "Open",
  closed: "Closed early",
  no_target: "No target",
};

export const signClass = (x: number | null | undefined) => (x === null || x === undefined ? "text-slate-400" : x >= 0 ? "text-emerald-700" : "text-rose-700");
