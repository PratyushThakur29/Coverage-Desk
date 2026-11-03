import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import type { CallDTO, Me, SecurityDTO } from "../../../shared/types";
import { api, ApiError } from "../api";
import { day, inr, pct, ratingClass, signClass, statusLabel } from "../format";

export function CallsPage({ me }: { me: Me }) {
  const securities = useQuery({ queryKey: ["securities"], queryFn: () => api<SecurityDTO[]>("/api/securities") });
  const [isin, setIsin] = useState<string | null>(null);
  const selected = isin ?? securities.data?.[0]?.isin ?? null;

  return (
    <div className="grid gap-6 md:grid-cols-[260px_1fr]">
      <aside className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b px-3 py-2 text-xs font-medium uppercase tracking-wide text-slate-500">Stocks</div>
        <ul className="max-h-[75vh] overflow-auto">
          {securities.data?.map((s) => (
            <li key={s.isin}>
              <button onClick={() => setIsin(s.isin)} className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50 ${selected === s.isin ? "bg-slate-100 font-medium" : ""}`}>
                <span>{s.symbol}</span>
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">{security?.symbol}</h2>
          <p className="text-sm text-slate-500">
            {isin} · last close {inr(security?.lastClose, 2)} on {security?.lastDate}
          </p>
        </div>
        <div className="flex gap-2">
          {me.role === "analyst" && active && !editing && (
            <button onClick={() => setEditing({ base: active })} className="rounded-md bg-slate-900 px-3 py-2 text-sm text-white">
              Replace current call
            </button>
          )}
          {me.role === "analyst" && !active && !editing && (
            <button onClick={() => setEditing({ base: null })} className="rounded-md bg-slate-900 px-3 py-2 text-sm text-white">
              Publish a call
            </button>
          )}
          {me.role === "fund_manager" && active && !withdrawing && (
            <button onClick={() => setWithdrawing(active)} className="rounded-md border border-rose-300 px-3 py-2 text-sm text-rose-700">
              Withdraw current call
            </button>
          )}
        </div>
      </div>

      {editing && <CallForm isin={isin} base={editing.base} onDone={() => setEditing(null)} />}
      {withdrawing && <WithdrawForm call={withdrawing} onDone={() => setWithdrawing(null)} />}
      {me.role === "guest" && <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-600">As a guest you see calls once they are at least 7 days old.</p>}

      {calls.data?.length === 0 && <p className="text-sm text-slate-500">No calls on this stock yet.</p>}
      <ol className="space-y-3">
        {calls.data?.map((c) => (
          <CallCard key={c.id} c={c} />
        ))}
      </ol>
    </div>
  );
}

export function CallCard({ c, compact = false }: { c: CallDTO; compact?: boolean }) {
  const p = c.performance;
  return (
    <li className={`rounded-xl border bg-white p-4 ${c.status === "active" ? "border-slate-300 shadow-sm" : "border-slate-200 opacity-80"}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${ratingClass[c.rating]}`}>{c.rating}</span>
        <span className="font-medium">{c.id}</span>
        <span className="text-slate-500">
          {day(c.publishedAt)} · {c.analystName}
          {c.symbolAtCall !== c.symbol && ` · published as ${c.symbolAtCall}`}
        </span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs ${c.status === "active" ? "bg-emerald-50 text-emerald-700" : c.status === "withdrawn" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}>
          {c.status === "replaced" ? `replaced by ${c.replacedByCallId}` : c.status}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-5">
        <Stat label="Target (today's terms)" value={inr(p.targetPriceAdjusted, 2)} sub={c.targetPrice !== p.targetPriceAdjusted && c.targetPrice ? `${inr(c.targetPrice)} when published` : `${c.horizonMonths} months`} />
        <Stat label="Price at call (adj.)" value={inr(p.entryPriceAdjusted, 2)} sub={c.priceAtCall !== p.entryPriceAdjusted ? `${inr(c.priceAtCall, 2)} as traded` : undefined} />
        <Stat label={c.status === "active" ? "Return so far" : `Return to ${p.evaluatedOn}`} value={pct(p.returnPct)} cls={signClass(c.rating === "SELL" ? p.callReturnPct : p.returnPct)} />
        <Stat label="To target" value={pct(p.distanceToTargetPct)} />
        <Stat label="Target status" value={statusLabel[p.targetStatus]} sub={p.targetHitOn ? `on ${p.targetHitOn}` : `by ${p.horizonEnd}`} />
      </dl>
      {!compact && c.rationale && <p className="mt-3 text-sm text-slate-600">{c.rationale}</p>}
      {c.withdrawnReason && <p className="mt-3 text-sm text-rose-700">Withdrawn: {c.withdrawnReason}</p>}
    </li>
  );
}

function Stat({ label, value, sub, cls = "" }: { label: string; value: string; sub?: string | undefined; cls?: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`num font-medium ${cls}`}>{value}</dd>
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
      className="rounded-xl border border-slate-300 bg-white p-4"
    >
      <h3 className="mb-3 font-medium">{base ? `Replace ${base.id} (version ${base.version})` : "Publish a new call"}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm">
          Rating
          <select className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5" value={rating} onChange={(e) => setRating(e.target.value as typeof rating)}>
            <option>BUY</option>
            <option>HOLD</option>
            <option>SELL</option>
          </select>
        </label>
        <label className="text-sm">
          Target price (₹, today's share terms)
          <input required type="number" min="0.01" step="0.01" className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5" value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label className="text-sm">
          Horizon (months)
          <input required type="number" min="1" max="60" className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5" value={horizon} onChange={(e) => setHorizon(e.target.value)} />
        </label>
      </div>
      <label className="mt-3 block text-sm">
        Rationale (optional)
        <textarea className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5" rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} />
      </label>
      <p className="mt-2 text-xs text-slate-500">Price at call is set by the server to the latest close. Published calls can't be edited.</p>
      {err && (
        <p className={`mt-3 rounded-md px-3 py-2 text-sm ${err.code === "CALL_CHANGED" ? "bg-amber-50 text-amber-900" : "bg-rose-50 text-rose-800"}`}>
          {err.message}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button className="rounded-md bg-slate-900 px-3 py-2 text-sm text-white" disabled={save.isPending}>
          {base ? "Publish replacement" : "Publish"}
        </button>
        <button type="button" onClick={onDone} className="rounded-md px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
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
      className="rounded-xl border border-rose-200 bg-white p-4"
    >
      <h3 className="mb-2 font-medium">Withdraw {call.id}</h3>
      <textarea required minLength={3} placeholder="Reason (shown to RMs)" className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      {save.error && <p className="mt-2 text-sm text-rose-700">{(save.error as ApiError).message}</p>}
      <div className="mt-3 flex gap-2">
        <button className="rounded-md bg-rose-700 px-3 py-2 text-sm text-white" disabled={save.isPending}>
          Withdraw
        </button>
        <button type="button" onClick={onDone} className="rounded-md px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
          Cancel
        </button>
      </div>
    </form>
  );
}
