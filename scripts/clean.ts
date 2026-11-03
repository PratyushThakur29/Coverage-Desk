// Small parsers for the messy CSV fields. Pure, so they're unit tested.

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function ymd(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Accepts 2023-05-08, "2023-05-08 10:15:00", 16/04/2023 (day first, Indian style) and 23-Aug-2023.
 * Returns YYYY-MM-DD or null.
 */
export function parseLooseDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/.exec(s);
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return ymd(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s);
  if (m) {
    const month = MONTHS[m[2]!.toLowerCase()];
    return month ? ymd(Number(m[3]), month, Number(m[1])) : null;
  }
  return null;
}

/** "  Kabir  Pillai " -> "Kabir Pillai", "DIYA MEHTA" -> "Diya Mehta". Leaves normal casing alone. */
export function cleanName(raw: string): string {
  const s = raw.trim().replace(/\s+/g, " ");
  if (s === s.toUpperCase() && /[A-Z]/.test(s)) {
    return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return s;
}

/**
 * Indian mobile numbers come as +91 98765 43210, +91-9876543210, 919876543210, 09876543210,
 * 9876543210 or 987-654-3210. All become +919876543210. Anything else -> null.
 */
export function cleanPhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits.length === 10 ? `+91${digits}` : null;
}

/** "1,200" -> 1200, "40" -> 40, "-40" -> -40, "abc" / "1.5" -> null. */
export function parseQuantity(raw: string): number | null {
  const s = raw.trim().replace(/,/g, "");
  if (!/^-?\d+$/.test(s)) return null;
  return Number(s);
}
