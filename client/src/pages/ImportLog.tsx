import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "../api";

interface Entry {
  id: number;
  file: string;
  line: number | null;
  key: string | null;
  action: string;
  reason: string;
}

export function ImportLogPage() {
  const log = useQuery({ queryKey: ["importlog"], queryFn: () => api<Entry[]>("/api/import-log") });
  const [filter, setFilter] = useState("all");
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of log.data ?? []) m.set(e.action, (m.get(e.action) ?? 0) + 1);
    return m;
  }, [log.data]);
  const rows = (log.data ?? []).filter((e) => filter === "all" || e.action === filter);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import log</h1>
        <p className="mt-1 text-sm text-slate-500">Every row the import dropped, merged or fixed, and why.</p>
      </div>
      <div className="flex gap-2 text-sm">
        {["all", "dropped", "merged", "fixed", "warning"].map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3.5 py-1.5 text-sm font-medium capitalize transition ${filter === f ? "bg-ink-950 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
            {f} {f === "all" ? log.data?.length ?? "" : counts.get(f) ?? 0}
          </button>
        ))}
      </div>
      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50/80 text-left">
            <tr>
              <th className="th">File</th>
              <th className="th">Line</th>
              <th className="th">Key</th>
              <th className="th">Action</th>
              <th className="th">Why</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="border-t border-slate-100 align-top">
                <td className="px-3 py-1.5 text-slate-600">{e.file}</td>
                <td className="num px-3 py-1.5 text-slate-500">{e.line ?? ""}</td>
                <td className="px-3 py-1.5 font-mono text-xs">{e.key}</td>
                <td className="px-3 py-1.5"><span className={`rounded-md px-2 py-0.5 text-xs font-medium ${e.action === "dropped" ? "bg-rose-50 text-rose-700" : e.action === "merged" ? "bg-violet-50 text-violet-700" : e.action === "fixed" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{e.action}</span></td>
                <td className="px-3 py-1.5">{e.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
