// Monitors (MON): saved live grids. Pure apart from load/save.

import { last, rsi, sma } from "./indicators";
import { userStorage } from "@/lib/profiles";

export type MonCol = "price" | "chg" | "volx" | "rsi" | "offHi" | "vs50" | "m1" | "next" | "alert";
export const MON_COLS: Record<MonCol, { label: string; dp: number; numeric: boolean; signed?: boolean }> = {
  price: { label: "PRICE", dp: 2, numeric: true }, chg: { label: "1D %", dp: 2, numeric: true, signed: true },
  volx: { label: "VOL ×20D", dp: 1, numeric: true }, rsi: { label: "RSI 14", dp: 0, numeric: true },
  offHi: { label: "FROM 52W HIGH %", dp: 1, numeric: true }, vs50: { label: "VS 50D AVG %", dp: 1, numeric: true, signed: true },
  m1: { label: "1M %", dp: 1, numeric: true, signed: true },
  next: { label: "NEXT EVENT", dp: 0, numeric: false }, alert: { label: "ALERTS", dp: 0, numeric: false },
};
export const MON_KEYS = Object.keys(MON_COLS) as MonCol[];
export const NUM_KEYS = MON_KEYS.filter((k) => MON_COLS[k].numeric);

export interface MonRule { col: MonCol; op: ">" | "<"; value: number; tone: "amber" | "green" | "red" }
export interface Monitor { name: string; symbols: string[]; cols: MonCol[]; rules: MonRule[] }
export interface MonitorBook { monitors: Monitor[]; active: number }
/** Each symbol costs a quote a minute, so a grid is capped. */
export const MAX_SYMBOLS = 40;

export interface MonBar { date: string; high: number; close: number; volume: number }
export type MonValues = Partial<Record<MonCol, number | null>>;

/** The live print replaces today's bar so RSI and averages move with the price. */
export function monValues(bars: MonBar[], live: { price: number | null; chg: number | null; volume: number | null } | null): MonValues {
  const c = bars.map((b) => b.close), n = c.length;
  const price = live?.price ?? (n ? c[n - 1] : null);
  if (price === null) return {};
  if (n) c[n - 1] = price;
  const vols = bars.slice(0, -1).map((b) => b.volume).filter((v) => v > 0);
  const avg = vols.length >= 20 ? last(sma(vols, 20)) : null;
  const vol = live?.volume ?? (n ? bars[n - 1].volume : null);
  const hi = bars.length > 200 ? Math.max(price, ...bars.map((b) => b.high)) : null;
  const s50 = n >= 50 ? last(sma(c, 50)) : null;
  return {
    price, chg: live?.chg ?? (n > 1 ? (price / c[n - 2] - 1) * 100 : null),
    volx: avg && vol ? vol / avg : null, rsi: n > 30 ? last(rsi(c, 14)) : null,
    offHi: hi ? (price / hi - 1) * 100 : null, vs50: s50 ? (price / s50 - 1) * 100 : null,
    m1: n > 21 ? (price / c[n - 22] - 1) * 100 : null,
  };
}

/** Last matching rule wins, so a later rule can refine an earlier one. */
export function toneOf(rules: MonRule[], col: MonCol, v: number | null | undefined): MonRule["tone"] | null {
  if (v === null || v === undefined || !isFinite(v)) return null;
  let t: MonRule["tone"] | null = null;
  for (const r of rules) if (r.col === col && (r.op === ">" ? v > r.value : v < r.value)) t = r.tone;
  return t;
}

export const showMon = (k: MonCol, v: number | null | undefined): string =>
  v === null || v === undefined || !isFinite(v) ? "—" : `${MON_COLS[k].signed && v > 0 ? "+" : ""}${v.toLocaleString("en-IN", { minimumFractionDigits: MON_COLS[k].dp, maximumFractionDigits: MON_COLS[k].dp })}`;

const KEY = "bb.monitors.v1";
export const DEFAULT_RULES: MonRule[] = [
  { col: "volx", op: ">", value: 2, tone: "amber" },
  { col: "rsi", op: ">", value: 70, tone: "amber" },
  { col: "rsi", op: "<", value: 30, tone: "amber" },
];
export const newMonitor = (name: string, symbols: string[]): Monitor => ({ name, symbols: symbols.slice(0, MAX_SYMBOLS), cols: MON_KEYS, rules: DEFAULT_RULES });

export function loadMonitors(seed: () => string[]): MonitorBook {
  try {
    const j = JSON.parse(userStorage.getItem(KEY) ?? "null");
    const list: Monitor[] = (Array.isArray(j?.monitors) ? j.monitors : [])
      .filter((m: Monitor) => m && typeof m.name === "string" && Array.isArray(m.symbols))
      .map((m: Monitor) => ({
        name: m.name.slice(0, 30), symbols: m.symbols.filter((s) => typeof s === "string").slice(0, MAX_SYMBOLS),
        cols: (Array.isArray(m.cols) ? m.cols : MON_KEYS).filter((c) => MON_KEYS.includes(c)),
        rules: (Array.isArray(m.rules) ? m.rules : []).filter((r) => NUM_KEYS.includes(r?.col) && isFinite(r.value) && (r.op === ">" || r.op === "<")),
      }));
    if (list.length) return { monitors: list, active: Math.min(Math.max(0, Number(j.active) || 0), list.length - 1) };
  } catch { /* unreadable: start fresh */ }
  return { monitors: [newMonitor("MAIN", seed())], active: 0 };
}
export function saveMonitors(b: MonitorBook): boolean {
  try { userStorage.setItem(KEY, JSON.stringify(b)); return true; } catch { return false; }
}
