import type { Status } from "./types";

export const nf = new Intl.NumberFormat("en-IN");
export const fmtNum = (n: number) => nf.format(n);

export const loc = (r: { city?: string; state?: string; country?: string }) =>
  [r.city, r.state, r.country].filter(Boolean).join(", ");

export function initials(name?: string | null, email?: string | null) {
  const parts = (name || email || "?").trim().split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export const statusLabel = (s?: Status) => (s === "client" ? "Client" : "Prospect");

export function money(n: number) {
  return n >= 1e9 ? `US$${+(n / 1e9).toFixed(1)}B` : `US$${+(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`;
}

/** +919811122233 → +91 98111 22233, +971501234567 → +971 50 123 4567, +12125550101 → +1 212 555 0101 */
export function fmtPhone(e: string) {
  const m = /^\+91(\d{5})(\d{5})$/.exec(e) || /^\+971(\d{2})(\d{3})(\d{4})$/.exec(e) || /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e);
  if (!m) return e;
  const cc = e.startsWith("+91") ? "+91" : e.startsWith("+971") ? "+971" : "+1";
  return `${cc} ${m.slice(1).join(" ")}`;
}

export const waLink = (e164: string) => `https://wa.me/${e164.replace(/\D/g, "")}`;

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export function matches(row: object, q: string, fields: string[]) {
  if (!q) return true;
  const s = q.toLowerCase();
  const r = row as Record<string, unknown>;
  return fields.some((f) => String(r[f] ?? "").toLowerCase().includes(s));
}

export function tally<T extends object>(rows: T[], key: keyof T): [string, number][] {
  const m = new Map<string, number>();
  rows.forEach((r) => {
    const v = String(r[key] ?? "").trim();
    if (v) m.set(v, (m.get(v) ?? 0) + 1);
  });
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function lsGet(k: string, d = "") {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
}
export function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
}
