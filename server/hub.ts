// WebSocket fan-out. Sockets are grouped by user so every tab of that user hears about an
// alert; the browser then makes sure only one tab pops it (see client/src/alerts.ts).
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import type { RequestHandler } from "express";
import { WebSocketServer, type WebSocket } from "ws";
import type { WsMessage } from "../shared/types";

export class Hub {
  private byUser = new Map<number, Set<WebSocket>>();
  private wss = new WebSocketServer({ noServer: true });

  attach(server: Server, sessionParser: RequestHandler) {
    server.on("upgrade", (req: IncomingMessage, socket, head) => {
      if (!req.url?.startsWith("/ws")) return socket.destroy();
      // Reuse the HTTP session: only logged-in users get a socket.
      sessionParser(req as never, {} as never, () => {
        const userId = (req as unknown as { session?: { userId?: number } }).session?.userId;
        if (!userId) {
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
          return socket.destroy();
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => this.add(userId, ws));
      });
    });
  }

  private add(userId: number, ws: WebSocket) {
    const set = this.byUser.get(userId) ?? new Set();
    set.add(ws);
    this.byUser.set(userId, set);
    ws.on("close", () => set.delete(ws));
    // Heartbeat so dead connections get noticed.
    const timer = setInterval(() => ws.readyState === ws.OPEN && ws.ping(), 25_000);
    ws.on("close", () => clearInterval(timer));
  }

  sendTo(userId: number, msg: WsMessage) {
    const data = JSON.stringify(msg);
    for (const ws of this.byUser.get(userId) ?? []) if (ws.readyState === ws.OPEN) ws.send(data);
  }

  broadcast(msg: WsMessage) {
    const data = JSON.stringify(msg);
    for (const set of this.byUser.values()) for (const ws of set) if (ws.readyState === ws.OPEN) ws.send(data);
  }
}
