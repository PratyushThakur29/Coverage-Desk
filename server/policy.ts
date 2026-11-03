// Who may do what. Every route goes through these checks; the UI hiding a button is cosmetic.
import { addDays, istDate } from "../shared/dates";
import type { Role } from "../shared/types";

export type Action =
  | "calls:read"
  | "calls:publish"
  | "calls:replace"
  | "calls:withdraw"
  | "clients:read"
  | "alerts:read"
  | "ai:summary"
  | "importlog:read";

const RULES: Record<Action, readonly Role[]> = {
  "calls:read": ["analyst", "rm", "fund_manager", "guest"],
  "calls:publish": ["analyst"],
  "calls:replace": ["analyst"],
  "calls:withdraw": ["fund_manager"],
  "clients:read": ["rm", "fund_manager"],
  "alerts:read": ["rm"],
  "ai:summary": ["rm", "fund_manager"],
  "importlog:read": ["fund_manager"],
};

export function can(role: Role, action: Action): boolean {
  return RULES[action].includes(role);
}

/** Guests see a call only once it is at least 7 days old (by Indian calendar date). */
export const GUEST_DELAY_DAYS = 7;
export function guestCutoffDate(today: string): string {
  return addDays(today, -GUEST_DELAY_DAYS);
}
export function guestCanSee(publishedAt: Date, today: string): boolean {
  return istDate(publishedAt) <= guestCutoffDate(today);
}

/** RMs only see their own clients; fund managers see everyone's. */
export function clientScope(role: Role, userId: number): { allClients: true } | { rmUserId: number } | null {
  if (role === "fund_manager") return { allClients: true };
  if (role === "rm") return { rmUserId: userId };
  return null;
}
