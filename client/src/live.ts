// Live updates over WebSocket.
// - Every tab opens a socket; the server sends each alert to all of the user's sockets.
// - To show ONE alert across tabs, a tab must win a Web Lock named after the alert id and then
//   record it in localStorage. The lock makes check-and-set atomic across tabs, so the other
//   tab sees "already shown" and stays quiet.
// - Offline: alerts are stored on the server; on (re)connect we refetch, and unread ones that
//   no tab has shown yet get shown once.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { AlertDTO, Me, WsMessage } from "../../shared/types";
import { api } from "./api";

const SHOWN_KEY = (id: number) => `cd-alert-shown-${id}`;

async function claimAlert(id: number): Promise<boolean> {
  const check = () => {
    try {
      if (localStorage.getItem(SHOWN_KEY(id))) return false;
      localStorage.setItem(SHOWN_KEY(id), "1");
      return true;
    } catch {
      return true;
    }
  };
  if (navigator.locks) return navigator.locks.request(`cd-alert-${id}`, async () => check());
  return check();
}

export function useLive(me: Me | null) {
  const qc = useQueryClient();
  const [toasts, setToasts] = useState<AlertDTO[]>([]);
  const [connected, setConnected] = useState(false);
  const retry = useRef(0);

  const show = async (alerts: AlertDTO[]) => {
    for (const a of alerts) {
      if (a.readAt) continue;
      if (await claimAlert(a.id)) {
        setToasts((t) => [...t.filter((x) => x.id !== a.id), a]);
        setTimeout(() => setToasts((t) => t.filter((x) => x.id !== a.id)), 10_000);
      }
    }
  };

  useEffect(() => {
    if (!me) return;
    let ws: WebSocket | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const catchUp = async () => {
      if (me.role !== "rm") return;
      const alerts = await api<AlertDTO[]>("/api/alerts");
      qc.setQueryData(["alerts"], alerts);
      await show([...alerts].reverse());
    };

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => {
        retry.current = 0;
        setConnected(true);
        void catchUp(); // anything that happened while we were away
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as WsMessage;
        if (msg.type === "alert") {
          qc.setQueryData<AlertDTO[]>(["alerts"], (old) => [msg.alert, ...(old ?? []).filter((a) => a.id !== msg.alert.id)]);
          void show([msg.alert]);
          void qc.invalidateQueries({ queryKey: ["dashboard"] });
        }
        if (msg.type === "calls-changed") {
          void qc.invalidateQueries({ queryKey: ["calls"] });
          void qc.invalidateQueries({ queryKey: ["securities"] });
          void qc.invalidateQueries({ queryKey: ["dashboard"] });
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (stopped) return;
        const delay = Math.min(10_000, 500 * 2 ** retry.current++);
        timer = setTimeout(connect, delay);
      };
    };
    connect();
    const onOnline = () => ws?.readyState !== WebSocket.OPEN && connect();
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);

  return { toasts, dismiss: (id: number) => setToasts((t) => t.filter((x) => x.id !== id)), connected };
}
