// API shapes shared by the server and the React client.
import type { CallPerformance, Rating } from "./performance";

export type Role = "analyst" | "rm" | "fund_manager" | "guest";

export interface Me {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export interface CallDTO {
  id: string;
  isin: string;
  symbol: string; // current ticker
  symbolAtCall: string;
  analystName: string;
  rating: Rating;
  targetPrice: number | null;
  priceAtCall: number;
  publishedAt: string;
  horizonMonths: number;
  rationale: string | null;
  replacesCallId: string | null;
  replacedByCallId: string | null;
  status: "active" | "replaced" | "withdrawn";
  closedAt: string | null;
  withdrawnReason: string | null;
  version: number;
  performance: CallPerformance;
}

export interface SecurityDTO {
  isin: string;
  symbol: string;
  lastClose: number | null;
  lastDate: string | null;
  activeCallId: string | null;
}

export interface PositionDTO {
  clientId: string;
  clientName: string;
  city: string | null;
  rmName: string;
  isin: string;
  symbol: string;
  quantity: number; // in today's share terms
  avgCost: number | null; // per share, today's terms
  lastClose: number | null;
  exposure: number | null; // rupees
}

export interface DashboardDTO {
  today: string;
  positions: PositionDTO[];
  calls: Record<string, CallDTO>; // active call by ISIN
}

export interface AlertDTO {
  id: number;
  callId: string;
  kind: "replaced" | "withdrawn";
  message: string;
  createdAt: string;
  readAt: string | null;
}

export type WsMessage = { type: "alert"; alert: AlertDTO } | { type: "calls-changed"; isin: string };
