import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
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

function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden>
        <rect width="24" height="24" rx="6" className="fill-brand-500" />
        <path d="M5 16l4-4 3 3 6-7" stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Coverage Desk
    </span>
  );
}

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me").catch(() => null) });
  if (me.isLoading) return null;
  return me.data ? <Shell me={me.data} /> : <Login />;
}

const QUICK: { email: string; role: string }[] = [
  { email: "manish.gupta@example.in", role: "Analyst" },
  { email: "shreya.iyer@example.in", role: "Analyst" },
  { email: "priya.nair@example.in", role: "RM" },
  { email: "ritu.agarwal@example.in", role: "Fund manager" },
  { email: "guest@example.in", role: "Guest" },
];

function Login() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("password");
  const login = useMutation({
    mutationFn: () => api<Me>("/api/login", { body: { email, password } }),
    onSuccess: (me) => qc.setQueryData(["me"], me),
  });
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-ink-950 p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-500/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-10 h-80 w-80 rounded-full bg-emerald-400/20 blur-3xl" />
        <Logo className="relative text-lg" />
        <div className="relative mt-auto max-w-md">
          <h2 className="text-4xl font-semibold leading-tight">Every call, every client, one desk.</h2>
          <p className="mt-4 text-slate-300">
            Track how our research is performing on the stocks your clients actually hold, adjusted for splits and bonuses, with live alerts the moment a call changes.
          </p>
          <div className="mt-10 grid grid-cols-3 gap-4 text-sm">
            {[
              ["25", "stocks covered"],
              ["403", "clients"],
              ["< 2s", "alert delivery"],
            ].map(([v, l]) => (
              <div key={l} className="rounded-xl bg-white/5 p-4 ring-1 ring-white/10">
                <div className="num text-2xl font-semibold">{v}</div>
                <div className="text-slate-400">{l}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center p-6">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            login.mutate();
          }}
          className="w-full max-w-sm"
        >
          <Logo className="mb-8 text-lg lg:hidden" />
          <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
          <p className="mb-6 mt-1 text-sm text-slate-500">Use your work email to continue.</p>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">Email</label>
          <input className="input mb-4" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.in" autoFocus />
          <label className="mb-1.5 block text-sm font-medium text-slate-700">Password</label>
          <input type="password" className="input mb-5" value={password} onChange={(e) => setPassword(e.target.value)} />
          {login.error && <p className="mb-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{(login.error as ApiError).message}</p>}
          <button className="btn-primary w-full py-2.5" disabled={login.isPending}>
            {login.isPending ? "Signing in…" : "Sign in"}
          </button>
          <div className="mt-8">
            <p className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-400">Test accounts · password “password”</p>
            <div className="grid gap-1.5">
              {QUICK.map((q) => (
                <button
                  type="button"
                  key={q.email}
                  onClick={() => setEmail(q.email)}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition hover:border-brand-500 hover:bg-brand-50 ${email === q.email ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-white"}`}
                >
                  <span className="text-slate-700">{q.email}</span>
                  <span className="text-xs text-slate-400">{q.role}</span>
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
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
  const initials = me.name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 bg-ink-950 text-white shadow-lg shadow-ink-950/10">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-8 px-4">
          <Logo />
          <nav className="flex h-full gap-1">
            {tabs.map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`relative px-3 text-sm transition ${tab === t ? "text-white" : "text-slate-400 hover:text-white"}`}
              >
                {TAB_LABEL[t]}
                {tab === t && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-brand-500" />}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-sm">
            <span className="hidden items-center gap-1.5 text-xs text-slate-400 md:flex">
              <span className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400" : "bg-slate-500"}`} />
              {connected ? "Live" : "Reconnecting"}
            </span>
            {me.role === "rm" && <AlertBell />}
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-600 text-xs font-semibold">{initials}</span>
              <div className="hidden leading-tight sm:block">
                <div className="text-sm">{me.name}</div>
                <div className="text-[11px] text-slate-400">{ROLE_LABEL[me.role]}</div>
              </div>
            </div>
            <button onClick={() => logout.mutate()} className="text-xs text-slate-400 hover:text-white">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8">
        {tab === "dashboard" && <DashboardPage me={me} />}
        {tab === "calls" && <CallsPage me={me} />}
        {tab === "importlog" && <ImportLogPage />}
      </main>
      <div className="fixed bottom-5 right-5 z-30 flex w-96 flex-col gap-3">
        {toasts.map((a) => (
          <div key={a.id} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-pop">
            <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${a.kind === "withdrawn" ? "bg-rose-100 text-rose-600" : "bg-amber-100 text-amber-600"}`}>
              <BellIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex items-start justify-between">
                <span className="font-semibold">{a.kind === "withdrawn" ? "Call withdrawn" : "Call replaced"}</span>
                <button onClick={() => dismiss(a.id)} className="-mr-1 -mt-1 px-1 text-lg leading-none text-slate-400 hover:text-slate-700">
                  ×
                </button>
              </div>
              <p className="mt-0.5 text-slate-600">{a.message}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BellIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

function AlertBell() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const alerts = useQuery({ queryKey: ["alerts"], queryFn: () => api<AlertDTO[]>("/api/alerts") });
  const unread = (alerts.data ?? []).filter((a) => !a.readAt);
  const markRead = useMutation({
    mutationFn: () => api("/api/alerts/read", { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }),
  });
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative grid h-9 w-9 place-items-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white" aria-label="Alerts">
        <BellIcon className="h-5 w-5" />
        {unread.length > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white ring-2 ring-ink-950">{unread.length}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-96 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-pop">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <div className="text-sm font-semibold">Alerts</div>
              <div className="text-xs text-slate-500">Call changes on stocks your clients hold</div>
            </div>
            {unread.length > 0 && (
              <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => markRead.mutate()}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-auto">
            {(alerts.data ?? []).length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">You're all caught up.</p>}
            {(alerts.data ?? []).map((a) => (
              <div key={a.id} className={`flex gap-3 border-b border-slate-100 px-4 py-3 text-sm last:border-0 ${a.readAt ? "" : "bg-brand-50/50"}`}>
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.readAt ? "bg-transparent" : "bg-brand-500"}`} />
                <div>
                  <p className={a.readAt ? "text-slate-500" : "text-slate-800"}>{a.message}</p>
                  <div className="mt-1 text-xs text-slate-400">
                    {day(a.createdAt)} · {a.kind}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
