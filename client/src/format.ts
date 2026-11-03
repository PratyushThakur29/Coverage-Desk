import type { TargetStatus } from "../../shared/performance";

export const inr = (x: number | null | undefined, digits = 0) =>
  x === null || x === undefined ? "–" : `₹${x.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;

export const pct = (x: number | null | undefined) => (x === null || x === undefined ? "–" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`);

export const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export const ratingClass: Record<string, string> = {
  BUY: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20",
  HOLD: "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20",
  SELL: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20",
};

export const statusClass: Record<TargetStatus, string> = {
  hit: "bg-emerald-50 text-emerald-700",
  missed: "bg-rose-50 text-rose-700",
  open: "bg-sky-50 text-sky-700",
  closed: "bg-slate-100 text-slate-600",
  no_target: "bg-slate-100 text-slate-500",
};

export const statusLabel: Record<TargetStatus, string> = {
  hit: "Target hit",
  missed: "Missed",
  open: "Open",
  closed: "Closed early",
  no_target: "No target",
};

export const signClass = (x: number | null | undefined) => (x === null || x === undefined ? "text-slate-400" : x >= 0 ? "text-emerald-700" : "text-rose-700");
