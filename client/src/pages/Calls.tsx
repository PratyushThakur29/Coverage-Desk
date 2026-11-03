import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import type { CallDTO, Me, SecurityDTO } from "../../../shared/types";
import { api, ApiError } from "../api";
import { day, inr, pct, ratingClass, signClass, statusClass, statusLabel } from "../format";

export function CallsPage({ me }: { me: Me }) {
  const securities = useQuery({ queryKey: ["securities"], queryFn: () => api<SecurityDTO[]>("/api/securities") });
  const [isin, setIsin] = useState<string | null>(null);
  const selected = isin ?? securities.data?.[0]?.isin ?? null;

  return (
    <div className="grid gap-6 md:grid-cols-[280px_1fr]">
      <aside className="card h-fit overflow-hidden md:sticky md:top-20">
        <div className="border-b border-slate-100 px-4 py-3">
          <div className="text-sm font-semibold">Coverage</div>
          <div className="text-xs text-slate-500">{securities.data?.length ?? 0} stocks</div>
        </div>
        <ul className="max-h-[70vh] overflow-auto p-1.5">
          {securities.data?.map((s) => (
            <li key={s.isin}>
              <button
                onClick={() => setIsin(s.isin)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${selected === s.isin ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-700 hover:bg-slate-50"}`}
              >
                <span className="flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 rounded-full ${s.activeCallId ? "bg-emerald-500" : "bg-slate-300"}`} />
                  {s.symbol}
                </span>
                <span className="num text-xs text-slate-500">{inr(s.lastClose, 2)}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section>{selected && <StockCalls me={me} isin={selected} security={securities.data?.find((s) => s.isin === selected)} />}</section>
    </div>
  );
}

function StockCalls({ me, isin, security }: { me: Me; isin: string; security: SecurityDTO | undefined }) {
  const calls = useQuery({ queryKey: ["calls", isin], queryFn: () => api<CallDTO[]>(`/api/calls?isin=${isin}`) });
  const active = calls.data?.find((c) => c.status === "active");
  // The analyst's form remembers the version of the call they were looking at when they opened it.
  const [editing, setEditing] = useState<{ base: CallDTO | null } | null>(null);
  const [withdrawing, setWithdrawing] = useState<CallDTO | null>(null);

  return (
    <div className="space-y-5">
      <div className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <div className="flex items-center gap-3">
            <h2 className="text-2xl font-semibold tracking-tight">{security?.symbol}</h2>
            {active && <span className={`pill ${ratingClass[active.rating]}`}>{active.rating}</span>}
          </div>
          <p className="mt-1 font-mono text-xs text-slate-500">{isin}</p>
        </div>
        <div className="flex items-center gap-6">
          <div className="text-right">
            <div className="text-xs text-slate-500">Last close · {security?.lastDate}</div>
            <div className="num text-xl font-semibold">{inr(security?.lastClose, 2)}</div>
          </div>
        <div className="flex gap-2">
          {me.role === "analyst" && active && !editing && (
            <button onClick={() => setEditing({ base: active })} className="btn-primary">
              Replace current call
            </button>
          )}
          {me.role === "analyst" && !active && !editing && (
            <button onClick={() => setEditing({ base: null })} className="btn-primary">
              Publish a call
            </button>
          )}
          {me.role === "fund_manager" && active && !withdrawing && (
            <button onClick={() => setWithdrawing(active)} className="btn border border-rose-200 bg-white text-rose-700 hover:bg-rose-50">
              Withdraw current call
            </button>
          )}
        </div>
        </div>
      </div>

      {editing && <CallForm isin={isin} base={editing.base} onDone={() => setEditing(null)} />}
      {withdrawing && <WithdrawForm call={withdrawing} onDone={() => setWithdrawing(null)} />}
      {me.role === "guest" && <p className="rounded-xl border border-sky-100 bg-sky-50 px-4 py-3 text-sm text-sky-800">As a guest you see calls once they are at least 7 days old.</p>}

      {calls.data?.length === 0 && <p className="card p-8 text-center text-sm text-slate-500">No calls on this stock yet.</p>}
      {!!calls.data?.length && <h3 className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Call history · newest first</h3>}
      <ol className="relative space-y-4 before:absolute before:bottom-6 before:left-[11px] before:top-6 before:w-px before:bg-slate-200">
        {calls.data?.map((c) => (
          <CallCard key={c.id} c={c} />
        ))}
      </ol>
    </div>
  );
}

export function CallCard({ c, compact = false }: { c: CallDTO; compact?: boolean }) {
  const p = c.performance;
  const live = c.status === "active";
  return (
    <li className="relative pl-9">
      <span
        className={`absolute left-0 top-5 grid h-6 w-6 place-items-center rounded-full ring-4 ring-[#f5f7fb] ${live ? "bg-brand-600" : c.status === "withdrawn" ? "bg-rose-500" : "bg-slate-300"}`}
      >
        <span className="h-2 w-2 rounded-full bg-white" />
      </span>
      <div className={`card p-5 ${live ? "ring-2 ring-brand-500/30" : ""}`}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className={`pill ${ratingClass[c.rating]}`}>{c.rating}</span>
          <span className="font-mono text-xs font-medium text-slate-700">{c.id}</span>
          <span className="text-slate-500">
            {day(c.publishedAt)} · {c.analystName}
            {c.symbolAtCall !== c.symbol && <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs">published as {c.symbolAtCall}</span>}
          </span>
          <span
            className={`ml-auto rounded-full px-2.5 py-0.5 text-xs font-medium ${live ? "bg-emerald-50 text-emerald-700" : c.status === "withdrawn" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}
          >
            {c.status === "replaced" ? `Replaced by ${c.replacedByCallId}` : live ? "Live" : "Withdrawn"}
          </span>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Stat label="Target" value={inr(p.targetPriceAdjusted, 2)} sub={c.targetPrice !== p.targetPriceAdjusted && c.targetPrice ? `${inr(c.targetPrice)} pre-adjustment` : `${c.horizonMonths}-month horizon`} />
          <Stat label="Price at call" value={inr(p.entryPriceAdjusted, 2)} sub={c.priceAtCall !== p.entryPriceAdjusted ? `${inr(c.priceAtCall, 2)} as traded` : undefined} />
          <Stat label={live ? "Return so far" : `Return to ${p.evaluatedOn}`} value={pct(p.returnPct)} cls={signClass(c.rating === "SELL" ? p.callReturnPct : p.returnPct)} big />
          <Stat label="To target" value={pct(p.distanceToTargetPct)} big />
          <div>
            <dt className="text-xs text-slate-500">Target status</dt>
            <dd className="mt-1">
              <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${statusClass[p.targetStatus]}`}>{statusLabel[p.targetStatus]}</span>
            </dd>
            <dd className="mt-1 text-xs text-slate-400">{p.targetHitOn ? `on ${p.targetHitOn}` : `by ${p.horizonEnd}`}</dd>
          </div>
        </dl>
        {!compact && c.rationale && <p className="mt-4 border-t border-slate-100 pt-3 text-sm text-slate-600">{c.rationale}</p>}
        {c.withdrawnReason && <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">Withdrawn: {c.withdrawnReason}</p>}
      </div>
    </li>
  );
}

function Stat({ label, value, sub, cls = "", big = false }: { label: string; value: string; sub?: string | undefined; cls?: string; big?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`num mt-0.5 font-semibold ${big ? "text-lg" : ""} ${cls}`}>{value}</dd>
      {sub && <dd className="text-xs text-slate-400">{sub}</dd>}
    </div>
  );
}

function CallForm({ isin, base, onDone }: { isin: string; base: CallDTO | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [rating, setRating] = useState<"BUY" | "HOLD" | "SELL">(base?.rating ?? "BUY");
  const [target, setTarget] = useState(base?.performance.targetPriceAdjusted?.toFixed(0) ?? "");
  const [horizon, setHorizon] = useState(String(base?.horizonMonths ?? 12));
  const [rationale, setRationale] = useState("");
  const save = useMutation({
    mutationFn: () => {
      const body = { rating, targetPrice: Number(target), horizonMonths: Number(horizon), rationale: rationale || undefined };
      return base
        ? api<CallDTO>(`/api/calls/${base.id}/replace`, { body: { ...body, expectedVersion: base.version } })
        : api<CallDTO>("/api/calls", { body: { ...body, isin } });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["calls"] });
      void qc.invalidateQueries({ queryKey: ["securities"] });
      onDone();
    },
  });
  const err = save.error as ApiError | null;
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
      className="card border-brand-200 p-5 ring-4 ring-brand-50"
    >
      <h3 className="mb-4 font-semibold">{base ? `Replace ${base.id} (version ${base.version})` : "Publish a new call"}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">
          Rating
          <select className="input mt-1.5" value={rating} onChange={(e) => setRating(e.target.value as typeof rating)}>
            <option>BUY</option>
            <option>HOLD</option>
            <option>SELL</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">
          Target price (₹, today's share terms)
          <input required type="number" min="0.01" step="0.01" className="input mt-1.5" value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label className="text-sm font-medium text-slate-700">
          Horizon (months)
          <input required type="number" min="1" max="60" className="input mt-1.5" value={horizon} onChange={(e) => setHorizon(e.target.value)} />
        </label>
      </div>
      <label className="mt-4 block text-sm font-medium text-slate-700">
        Rationale (optional)
        <textarea className="input mt-1.5" rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} />
      </label>
      <p className="mt-2 text-xs text-slate-500">Price at call is set by the server to the latest close. Published calls can't be edited.</p>
      {err && (
        <p className={`mt-4 rounded-lg px-3 py-2.5 text-sm font-medium ${err.code === "CALL_CHANGED" ? "border border-amber-200 bg-amber-50 text-amber-900" : "bg-rose-50 text-rose-800"}`}>
          {err.message}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button className="btn-primary" disabled={save.isPending}>
          {base ? "Publish replacement" : "Publish"}
        </button>
        <button type="button" onClick={onDone} className="btn-ghost">
          Cancel
        </button>
      </div>
    </form>
  );
}

function WithdrawForm({ call, onDone }: { call: CallDTO; onDone: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => api<CallDTO>(`/api/calls/${call.id}/withdraw`, { body: { reason, expectedVersion: call.version } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["calls"] });
      onDone();
    },
  });
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
      className="card border-rose-200 p-5 ring-4 ring-rose-50"
    >
      <h3 className="mb-2 font-medium">Withdraw {call.id}</h3>
      <textarea required minLength={3} placeholder="Reason (shown to RMs)" className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      {save.error && <p className="mt-2 text-sm text-rose-700">{(save.error as ApiError).message}</p>}
      <div className="mt-3 flex gap-2">
        <button className="btn-danger" disabled={save.isPending}>
          Withdraw
        </button>
        <button type="button" onClick={onDone} className="btn-ghost">
          Cancel
        </button>
      </div>
    </form>
  );
}
