import { useMutation, useQuery } from "@tanstack/react-query";
import { Fragment, useDeferredValue, useEffect, useMemo, useState } from "react";
import type { CallDTO, DashboardDTO, Me, PositionDTO } from "../../../shared/types";
import { api, ApiError } from "../api";
import { inr, pct, ratingClass, signClass, statusClass, statusLabel } from "../format";

interface StockRow {
  isin: string;
  symbol: string;
  exposure: number;
  clients: number;
  call: CallDTO | undefined;
}
interface ClientRow {
  id: string;
  name: string;
  city: string | null;
  rmName: string;
  exposure: number;
  positions: PositionDTO[];
}

export function DashboardPage({ me }: { me: Me }) {
  const [rm, setRm] = useState<string>("");
  const rms = useQuery({ queryKey: ["rms"], queryFn: () => api<{ id: number; name: string }[]>("/api/rms"), enabled: me.role === "fund_manager" });
  const dash = useQuery({ queryKey: ["dashboard", rm], queryFn: () => api<DashboardDTO>(`/api/dashboard${rm ? `?rm=${rm}` : ""}`) });
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim().toLowerCase());
  const [openClient, setOpenClient] = useState<string | null>(null);
  const [stockFilter, setStockFilter] = useState<string | null>(null);

  // All grouping happens once per data change, not per render: cheap even for thousands of rows.
  const { stocks, clients, total } = useMemo(() => {
    const positions = dash.data?.positions ?? [];
    const byStock = new Map<string, StockRow>();
    const byClient = new Map<string, ClientRow>();
    let total = 0;
    for (const p of positions) {
      const e = p.exposure ?? 0;
      total += e;
      const s = byStock.get(p.isin) ?? { isin: p.isin, symbol: p.symbol, exposure: 0, clients: 0, call: dash.data?.calls[p.isin] };
      s.exposure += e;
      s.clients += 1;
      byStock.set(p.isin, s);
      const c = byClient.get(p.clientId) ?? { id: p.clientId, name: p.clientName, city: p.city, rmName: p.rmName, exposure: 0, positions: [] };
      c.exposure += e;
      c.positions.push(p);
      byClient.set(p.clientId, c);
    }
    return {
      stocks: [...byStock.values()].sort((a, b) => b.exposure - a.exposure),
      clients: [...byClient.values()].sort((a, b) => b.exposure - a.exposure),
      total,
    };
  }, [dash.data]);

  const visibleClients = useMemo(
    () =>
      clients.filter(
        (c) => (!q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.city?.toLowerCase().includes(q)) && (!stockFilter || c.positions.some((p) => p.isin === stockFilter)),
      ),
    [clients, q, stockFilter],
  );

  if (dash.isLoading)
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-4">{[0, 1, 2].map((i) => <div key={i} className="card h-24 animate-pulse" />)}</div>
        <div className="card h-96 animate-pulse" />
      </div>
    );
  if (dash.error) return <p className="text-rose-700">{(dash.error as Error).message}</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{me.role === "rm" ? "Your book" : "Firm-wide book"}</h1>
          <p className="mt-1 text-sm text-slate-500">Prices as of {dash.data?.today}. Quantities and prices adjusted for splits and bonuses.</p>
        </div>
        {me.role === "fund_manager" && (
          <select value={rm} onChange={(e) => setRm(e.target.value)} className="input w-56">
            <option value="">All RMs</option>
            {rms.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <Kpi label="Total exposure" value={inr(total)} accent />
        <Kpi label="Clients" value={clients.length.toLocaleString("en-IN")} />
        <Kpi label="Positions" value={(dash.data?.positions.length ?? 0).toLocaleString("en-IN")} />
        <Kpi
          label="Live calls hitting target"
          value={`${stocks.filter((x) => x.call?.performance.targetStatus === "hit").length} / ${stocks.filter((x) => x.call).length}`}
        />
      </div>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-semibold">Exposure by stock</h2>
            <p className="text-xs text-slate-500">With our current call on each. Click a row to filter clients.</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50/80 text-left">
              <tr>
                <th className="th">Stock</th>
                <th className="th text-right">Exposure</th>
                <th className="th w-40" />
                <th className="th text-right">Clients</th>
                <th className="th">Our call</th>
                <th className="th text-right">Target</th>
                <th className="th text-right">Since call</th>
                <th className="th text-right">To target</th>
                <th className="th">Status</th>
              </tr>
            </thead>
            <tbody>
              {stocks.map((s) => (
                <tr
                  key={s.isin}
                  onClick={() => setStockFilter((f) => (f === s.isin ? null : s.isin))}
                  className={`cursor-pointer border-t border-slate-100 transition hover:bg-slate-50 ${stockFilter === s.isin ? "bg-brand-50 hover:bg-brand-50" : ""}`}
                >
                  <td className="td font-semibold">{s.symbol}</td>
                  <td className="num td text-right font-medium">{inr(s.exposure)}</td>
                  <td className="td">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.max(2, (s.exposure / (stocks[0]?.exposure || 1)) * 100)}%` }} />
                    </div>
                  </td>
                  <td className="num td text-right text-slate-600">{s.clients}</td>
                  <td className="td">
                    {s.call ? (
                      <span className={`pill ${ratingClass[s.call.rating]}`}>{s.call.rating}</span>
                    ) : (
                      <span className="text-xs text-slate-400">no live call</span>
                    )}
                  </td>
                  <td className="num td text-right">{inr(s.call?.performance.targetPriceAdjusted)}</td>
                  <td className={`num td text-right font-medium ${signClass(s.call?.performance.returnPct)}`}>{pct(s.call?.performance.returnPct)}</td>
                  <td className="num td text-right text-slate-600">{pct(s.call?.performance.distanceToTargetPct)}</td>
                  <td className="td">
                    {s.call && <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${statusClass[s.call.performance.targetStatus]}`}>{statusLabel[s.call.performance.targetStatus]}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-semibold">Clients</h2>
            <p className="text-xs text-slate-500">{visibleClients.length} shown · click a client to see positions</p>
          </div>
          {stockFilter && (
            <button onClick={() => setStockFilter(null)} className="rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 ring-1 ring-brand-100">
              holding {stocks.find((s) => s.isin === stockFilter)?.symbol} ×
            </button>
          )}
          <input placeholder="Search name, ID or city" value={search} onChange={(e) => setSearch(e.target.value)} className="input ml-auto w-72" />
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50/80 text-left">
            <tr>
              <th className="th">Client</th>
              <th className="th">City</th>
              {me.role === "fund_manager" && <th className="th">RM</th>}
              <th className="th text-right">Stocks</th>
              <th className="th text-right">Exposure</th>
            </tr>
          </thead>
          <tbody>
            {visibleClients.slice(0, 300).map((c) => (
              <Fragment key={c.id}>
                <tr onClick={() => setOpenClient((o) => (o === c.id ? null : c.id))} className={`cursor-pointer border-t border-slate-100 transition hover:bg-slate-50 ${openClient === c.id ? "bg-slate-50" : ""}`}>
                  <td className="td">
                    <div className="flex items-center gap-3">
                      <span className={`text-slate-400 transition ${openClient === c.id ? "rotate-90" : ""}`}>›</span>
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                        {c.name.split(" ").map((x) => x[0]).join("").slice(0, 2)}
                      </span>
                      <div>
                        <div className="font-medium">{c.name}</div>
                        <div className="font-mono text-[11px] text-slate-400">{c.id}</div>
                      </div>
                    </div>
                  </td>
                  <td className="td text-slate-600">{c.city}</td>
                  {me.role === "fund_manager" && <td className="td text-slate-600">{c.rmName}</td>}
                  <td className="num td text-right text-slate-600">{c.positions.length}</td>
                  <td className="num td text-right font-medium">{inr(c.exposure)}</td>
                </tr>
                {openClient === c.id && (
                  <tr>
                    <td colSpan={5} className="bg-slate-50 px-5 pb-5 pt-1">
                      <ClientPositions client={c} calls={dash.data?.calls ?? {}} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {visibleClients.length > 300 && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Showing 300 of {visibleClients.length}. Search to narrow down.</p>}
      </section>
    </div>
  );
}

function Kpi({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl p-5 shadow-card ${accent ? "bg-ink-950 text-white" : "border border-slate-200/80 bg-white"}`}>
      <div className={`text-xs font-medium ${accent ? "text-slate-400" : "text-slate-500"}`}>{label}</div>
      <div className="num mt-1.5 text-2xl font-semibold tracking-tight">{value}</div>
    </div>
  );
}

function ClientPositions({ client, calls }: { client: ClientRow; calls: Record<string, CallDTO> }) {
  const [summaryFor, setSummaryFor] = useState<string | null>(null);
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50/80 text-left text-[11px] uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-3 py-2">Stock</th>
            <th className="px-3 py-2 text-right">Qty</th>
            <th className="px-3 py-2 text-right">Avg cost</th>
            <th className="px-3 py-2 text-right">Last</th>
            <th className="px-3 py-2 text-right">Exposure</th>
            <th className="px-3 py-2 pl-4">Our call</th>
            <th className="px-3 py-2 text-right">Since call</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {client.positions.map((p) => {
            const call = calls[p.isin];
            return (
              <Fragment key={p.isin}>
                <tr className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium">{p.symbol}</td>
                  <td className="num px-3 py-2 text-right">{p.quantity.toLocaleString("en-IN")}</td>
                  <td className="num px-3 py-2 text-right">{inr(p.avgCost, 2)}</td>
                  <td className="num px-3 py-2 text-right">{inr(p.lastClose, 2)}</td>
                  <td className="num px-3 py-2 text-right">{inr(p.exposure)}</td>
                  <td className="px-3 py-2 pl-4">
                    {call ? (
                      <>
                        <span className={`pill ${ratingClass[call.rating]}`}>{call.rating}</span>{" "}
                        <span className="text-xs text-slate-500">target {inr(call.performance.targetPriceAdjusted)}</span>
                      </>
                    ) : (
                      <span className="text-xs text-slate-400">none</span>
                    )}
                  </td>
                  <td className={`num px-3 py-2 text-right ${signClass(call?.performance.returnPct)}`}>{pct(call?.performance.returnPct)}</td>
                  <td className="px-3 py-2 text-right">
                    {call && (
                      <button onClick={() => setSummaryFor((s) => (s === p.isin ? null : p.isin))} className="rounded-md bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100">
                        Client summary
                      </button>
                    )}
                  </td>
                </tr>
                {summaryFor === p.isin && call && (
                  <tr>
                    <td colSpan={8} className="px-3 pb-3">
                      <Summary callId={call.id} clientId={client.id} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Summary({ callId, clientId }: { callId: string; clientId: string }) {
  const m = useMutation({ mutationFn: () => api<{ text: string; source: string }>("/api/ai/summary", { body: { callId, clientId } }) });
  const { mutate } = m;
  useEffect(() => mutate(), [mutate]);
  return (
    <div className="mt-1 rounded-xl border border-brand-100 bg-gradient-to-br from-brand-50 to-white p-4 text-sm">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-brand-700">Client-ready summary</div>
      {m.isPending && <p className="text-slate-500">Writing summary…</p>}
      {m.error && <p className="text-rose-700">{(m.error as ApiError).message}</p>}
      {m.data && (
        <>
          <p className="whitespace-pre-wrap">{m.data.text}</p>
          <div className="mt-2 flex items-center gap-3 text-xs text-slate-400">
            <span>{m.data.source === "template" ? "Written from a template (no AI key configured)" : `Generated by ${m.data.source}`}</span>
            <button onClick={() => navigator.clipboard.writeText(m.data.text)} className="underline">
              Copy
            </button>
          </div>
        </>
      )}
    </div>
  );
}
