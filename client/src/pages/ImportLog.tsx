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
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">What the import dropped, merged or fixed</h2>
      <div className="flex gap-2 text-sm">
        {["all", "dropped", "merged", "fixed", "warning"].map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 ${filter === f ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>
            {f} {f === "all" ? log.data?.length ?? "" : counts.get(f) ?? 0}
          </button>
        ))}
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2">File</th>
              <th className="px-3 py-2">Line</th>
              <th className="px-3 py-2">Key</th>
              <th className="px-3 py-2">Action</th>
              <th className="px-3 py-2">Why</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="border-t align-top">
                <td className="px-3 py-1.5 text-slate-600">{e.file}</td>
                <td className="num px-3 py-1.5 text-slate-500">{e.line ?? ""}</td>
                <td className="px-3 py-1.5 font-mono text-xs">{e.key}</td>
                <td className="px-3 py-1.5">{e.action}</td>
                <td className="px-3 py-1.5">{e.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
