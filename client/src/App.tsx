import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import type { AlertDTO, Me, Role } from "../../shared/types";
import { api, ApiError } from "./api";
import { day } from "./format";
import { useLive } from "./live";
import { CallsPage } from "./pages/Calls";
import { DashboardPage } from "./pages/Dashboard";
import { ImportLogPage } from "./pages/ImportLog";

type Tab = "dashboard" | "calls" | "importlog";
const TABS: Record<Role, Tab[]> = {
  analyst: ["calls"],
  rm: ["dashboard", "calls"],
  fund_manager: ["dashboard", "calls", "importlog"],
  guest: ["calls"],
};
const TAB_LABEL: Record<Tab, string> = { dashboard: "Dashboard", calls: "Calls", importlog: "Import log" };
const ROLE_LABEL: Record<Role, string> = { analyst: "Analyst", rm: "Relationship manager", fund_manager: "Fund manager", guest: "Guest" };

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me").catch(() => null) });
  if (me.isLoading) return null;
  return me.data ? <Shell me={me.data} /> : <Login />;
}

function Login() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("password");
  const login = useMutation({
    mutationFn: () => api<Me>("/api/login", { body: { email, password } }),
    onSuccess: (me) => qc.setQueryData(["me"], me),
  });
  const quick = ["shreya.iyer@example.in", "manish.gupta@example.in", "priya.nair@example.in", "ritu.agarwal@example.in", "guest@example.in"];
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          login.mutate();
        }}
        className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <h1 className="text-xl font-semibold">Coverage Desk</h1>
        <p className="mb-5 text-sm text-slate-500">Sign in to see our calls and your clients.</p>
        <label className="mb-1 block text-sm font-medium">Email</label>
        <input className="mb-3 w-full rounded-md border border-slate-300 px-3 py-2" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <label className="mb-1 block text-sm font-medium">Password</label>
        <input type="password" className="mb-4 w-full rounded-md border border-slate-300 px-3 py-2" value={password} onChange={(e) => setPassword(e.target.value)} />
        {login.error && <p className="mb-3 text-sm text-rose-700">{(login.error as ApiError).message}</p>}
        <button className="w-full rounded-md bg-slate-900 py-2 font-medium text-white hover:bg-slate-700" disabled={login.isPending}>
          Sign in
        </button>
        <div className="mt-5 border-t border-slate-100 pt-4">
          <p className="mb-2 text-xs text-slate-500">Test logins (password: password)</p>
          <div className="flex flex-wrap gap-1">
            {quick.map((q) => (
              <button type="button" key={q} onClick={() => setEmail(q)} className="rounded bg-slate-100 px-2 py-1 text-xs hover:bg-slate-200">
                {q.split("@")[0]}
              </button>
            ))}
          </div>
        </div>
      </form>
    </div>
  );
}

function Shell({ me }: { me: Me }) {
  const qc = useQueryClient();
  const tabs = TABS[me.role];
  const [tab, setTab] = useState<Tab>(tabs[0]!);
  const { toasts, dismiss, connected } = useLive(me);
  const logout = useMutation({
    mutationFn: () => api("/api/logout", { body: {} }),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(["me"], null);
    },
  });

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-6 px-4 py-3">
          <span className="font-semibold">Coverage Desk</span>
          <nav className="flex gap-1">
            {tabs.map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-md px-3 py-1.5 text-sm ${tab === t ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                {TAB_LABEL[t]}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-sm">
            <span title={connected ? "Live updates on" : "Reconnecting…"} className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-500" : "bg-slate-300"}`} />
            {me.role === "rm" && <AlertBell />}
            <span className="hidden text-slate-600 sm:inline">
              {me.name} · <span className="text-slate-400">{ROLE_LABEL[me.role]}</span>
            </span>
            <button onClick={() => logout.mutate()} className="text-slate-500 hover:text-slate-900">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        {tab === "dashboard" && <DashboardPage me={me} />}
        {tab === "calls" && <CallsPage me={me} />}
        {tab === "importlog" && <ImportLogPage />}
      </main>
      <div className="fixed bottom-4 right-4 z-30 flex w-80 flex-col gap-2">
        {toasts.map((a) => (
          <div key={a.id} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm shadow-lg">
            <div className="mb-1 flex justify-between font-medium">
              <span>Call {a.kind}</span>
              <button onClick={() => dismiss(a.id)} className="text-slate-400 hover:text-slate-700">
                ×
              </button>
            </div>
            <p>{a.message}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function AlertBell() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const alerts = useQuery({ queryKey: ["alerts"], queryFn: () => api<AlertDTO[]>("/api/alerts") });
  const unread = (alerts.data ?? []).filter((a) => !a.readAt);
  const markRead = useMutation({
    mutationFn: () => api("/api/alerts/read", { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }),
  });
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-md px-2 py-1 hover:bg-slate-100">
        Alerts
        {unread.length > 0 && <span className="ml-1 rounded-full bg-rose-600 px-1.5 text-xs text-white">{unread.length}</span>}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 max-h-96 w-96 overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b px-3 py-2 text-xs text-slate-500">
            <span>Call changes on stocks your clients hold</span>
            {unread.length > 0 && (
              <button className="text-slate-700 underline" onClick={() => markRead.mutate()}>
                Mark all read
              </button>
            )}
          </div>
          {(alerts.data ?? []).length === 0 && <p className="p-3 text-sm text-slate-500">No alerts yet.</p>}
          {(alerts.data ?? []).map((a) => (
            <div key={a.id} className={`border-b px-3 py-2 text-sm last:border-0 ${a.readAt ? "text-slate-500" : ""}`}>
              <div className="text-xs text-slate-400">{day(a.createdAt)} · {a.kind}</div>
              {a.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
