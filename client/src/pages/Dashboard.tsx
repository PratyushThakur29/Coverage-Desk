import { useMutation, useQuery } from "@tanstack/react-query";
import { Fragment, useDeferredValue, useEffect, useMemo, useState } from "react";
import type { CallDTO, DashboardDTO, Me, PositionDTO } from "../../../shared/types";
import { api, ApiError } from "../api";
import { inr, pct, ratingClass, signClass, statusLabel } from "../format";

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

  if (dash.isLoading) return <p className="text-slate-500">Loading…</p>;
  if (dash.error) return <p className="text-rose-700">{(dash.error as Error).message}</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid flex-1 grid-cols-3 gap-3">
          <Kpi label="Clients" value={clients.length.toLocaleString("en-IN")} />
          <Kpi label="Positions" value={(dash.data?.positions.length ?? 0).toLocaleString("en-IN")} />
          <Kpi label="Total exposure" value={inr(total)} />
        </div>
        {me.role === "fund_manager" && (
          <select value={rm} onChange={(e) => setRm(e.target.value)} className="rounded-md border border-slate-300 bg-white px-2 py-2 text-sm">
            <option value="">All RMs</option>
            {rms.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <p className="-mt-3 text-xs text-slate-500">Prices as of {dash.data?.today}. Quantities and prices adjusted for splits and bonuses.</p>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 className="border-b px-4 py-2 text-sm font-medium">Exposure by stock, with our current call</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2">Stock</th>
                <th className="px-4 py-2 text-right">Exposure</th>
                <th className="px-4 py-2 text-right">Clients</th>
                <th className="px-4 py-2">Our call</th>
                <th className="px-4 py-2 text-right">Target</th>
                <th className="px-4 py-2 text-right">Return since call</th>
                <th className="px-4 py-2 text-right">To target</th>
                <th className="px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {stocks.map((s) => (
                <tr
                  key={s.isin}
                  onClick={() => setStockFilter((f) => (f === s.isin ? null : s.isin))}
                  className={`cursor-pointer border-t hover:bg-slate-50 ${stockFilter === s.isin ? "bg-sky-50" : ""}`}
                >
                  <td className="px-4 py-2 font-medium">{s.symbol}</td>
                  <td className="num px-4 py-2 text-right">{inr(s.exposure)}</td>
                  <td className="num px-4 py-2 text-right">{s.clients}</td>
                  <td className="px-4 py-2">
                    {s.call ? (
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${ratingClass[s.call.rating]}`}>{s.call.rating}</span>
                    ) : (
                      <span className="text-xs text-slate-400">no live call</span>
                    )}
                  </td>
                  <td className="num px-4 py-2 text-right">{inr(s.call?.performance.targetPriceAdjusted)}</td>
                  <td className={`num px-4 py-2 text-right ${signClass(s.call?.performance.returnPct)}`}>{pct(s.call?.performance.returnPct)}</td>
                  <td className="num px-4 py-2 text-right">{pct(s.call?.performance.distanceToTargetPct)}</td>
                  <td className="px-4 py-2 text-xs">{s.call ? statusLabel[s.call.performance.targetStatus] : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2">
          <h2 className="text-sm font-medium">Clients</h2>
          {stockFilter && (
            <button onClick={() => setStockFilter(null)} className="rounded-full bg-sky-100 px-2 py-0.5 text-xs text-sky-800">
              holding {stocks.find((s) => s.isin === stockFilter)?.symbol} ×
            </button>
          )}
          <input placeholder="Search name, ID or city" value={search} onChange={(e) => setSearch(e.target.value)} className="ml-auto w-64 rounded-md border border-slate-300 px-2 py-1 text-sm" />
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2">Client</th>
              <th className="px-4 py-2">City</th>
              {me.role === "fund_manager" && <th className="px-4 py-2">RM</th>}
              <th className="px-4 py-2 text-right">Stocks</th>
              <th className="px-4 py-2 text-right">Exposure</th>
            </tr>
          </thead>
          <tbody>
            {visibleClients.slice(0, 300).map((c) => (
              <Fragment key={c.id}>
                <tr onClick={() => setOpenClient((o) => (o === c.id ? null : c.id))} className="cursor-pointer border-t hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <span className="font-medium">{c.name}</span> <span className="text-xs text-slate-400">{c.id}</span>
                  </td>
                  <td className="px-4 py-2 text-slate-600">{c.city}</td>
                  {me.role === "fund_manager" && <td className="px-4 py-2 text-slate-600">{c.rmName}</td>}
                  <td className="num px-4 py-2 text-right">{c.positions.length}</td>
                  <td className="num px-4 py-2 text-right">{inr(c.exposure)}</td>
                </tr>
                {openClient === c.id && (
                  <tr>
                    <td colSpan={5} className="bg-slate-50 px-4 py-3">
                      <ClientPositions client={c} calls={dash.data?.calls ?? {}} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {visibleClients.length > 300 && <p className="border-t px-4 py-2 text-xs text-slate-500">Showing 300 of {visibleClients.length}. Search to narrow down.</p>}
      </section>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="num text-lg font-semibold">{value}</div>
    </div>
  );
}

function ClientPositions({ client, calls }: { client: ClientRow; calls: Record<string, CallDTO> }) {
  const [summaryFor, setSummaryFor] = useState<string | null>(null);
  return (
    <div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-500">
          <tr>
            <th className="py-1">Stock</th>
            <th className="py-1 text-right">Qty</th>
            <th className="py-1 text-right">Avg cost</th>
            <th className="py-1 text-right">Last</th>
            <th className="py-1 text-right">Exposure</th>
            <th className="py-1 pl-4">Our call</th>
            <th className="py-1 text-right">Since call</th>
            <th className="py-1" />
          </tr>
        </thead>
        <tbody>
          {client.positions.map((p) => {
            const call = calls[p.isin];
            return (
              <Fragment key={p.isin}>
                <tr className="border-t border-slate-200">
                  <td className="py-1.5 font-medium">{p.symbol}</td>
                  <td className="num py-1.5 text-right">{p.quantity.toLocaleString("en-IN")}</td>
                  <td className="num py-1.5 text-right">{inr(p.avgCost, 2)}</td>
                  <td className="num py-1.5 text-right">{inr(p.lastClose, 2)}</td>
                  <td className="num py-1.5 text-right">{inr(p.exposure)}</td>
                  <td className="py-1.5 pl-4">
                    {call ? (
                      <>
                        <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${ratingClass[call.rating]}`}>{call.rating}</span>{" "}
                        <span className="text-xs text-slate-500">target {inr(call.performance.targetPriceAdjusted)}</span>
                      </>
                    ) : (
                      <span className="text-xs text-slate-400">none</span>
                    )}
                  </td>
                  <td className={`num py-1.5 text-right ${signClass(call?.performance.returnPct)}`}>{pct(call?.performance.returnPct)}</td>
                  <td className="py-1.5 text-right">
                    {call && (
                      <button onClick={() => setSummaryFor((s) => (s === p.isin ? null : p.isin))} className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs hover:bg-slate-100">
                        Client summary
                      </button>
                    )}
                  </td>
                </tr>
                {summaryFor === p.isin && call && (
                  <tr>
                    <td colSpan={8} className="pb-3">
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
    <div className="mt-1 rounded-lg border border-slate-200 bg-white p-3 text-sm">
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
