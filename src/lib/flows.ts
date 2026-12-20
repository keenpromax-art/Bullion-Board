// FLOW (140) — pure parsing and maths for NSE's end-of-day derivatives files and
// the published cash-flow tables. Open interest is in shares, as NSE prints it.

import { blackScholes } from "./options";

export const PARTIES = ["FII", "PRO", "CLIENT", "DII"] as const;
export type Party = (typeof PARTIES)[number];
export interface PartyOi {
  idxFutLong: number; idxFutShort: number; stkFutLong: number; stkFutShort: number;
  idxCallLong: number; idxPutLong: number; idxCallShort: number; idxPutShort: number;
}
export interface OiDay { date: string; by: Record<Party, PartyOi> }

/** Contracts held, long and short, by each class of member. */
export function parseParticipantOi(csv: string, date: string): OiDay | null {
  const by: Partial<Record<Party, PartyOi>> = {};
  for (const line of csv.split(/\r?\n/)) {
    const c = line.split(",").map((x) => x.trim());
    const p = PARTIES.find((x) => x === c[0]?.toUpperCase());
    if (!p) continue;
    const n = c.slice(1, 9).map(Number);
    if (n.length < 8 || n.some((v) => !isFinite(v))) return null;
    by[p] = { idxFutLong: n[0], idxFutShort: n[1], stkFutLong: n[2], stkFutShort: n[3], idxCallLong: n[4], idxPutLong: n[5], idxCallShort: n[6], idxPutShort: n[7] };
  }
  return PARTIES.every((p) => by[p]) ? { date, by: by as Record<Party, PartyOi> } : null;
}

export const longShare = (p: PartyOi): number | null => (p.idxFutLong + p.idxFutShort > 0 ? (p.idxFutLong / (p.idxFutLong + p.idxFutShort)) * 100 : null);

// ---------- bhavcopy ----------

export interface Contract { sym: string; index: boolean; opt: "" | "CE" | "PE"; expiry: string; strike: number; close: number; prev: number; spot: number; oi: number; oiChg: number; vol: number }

export function parseBhav(csv: string): Contract[] {
  const lines = csv.split(/\r?\n/), head = lines[0].split(",");
  const at = (h: string) => { const i = head.indexOf(h); if (i < 0) throw new Error(`NSE FILE HAS NO ${h}`); return i; };
  const [tp, sym, exp, k, opt, close, prev, spot, oi, chg, vol] = ["FinInstrmTp", "TckrSymb", "XpryDt", "StrkPric", "OptnTp", "ClsPric", "PrvsClsgPric", "UndrlygPric", "OpnIntrst", "ChngInOpnIntrst", "TtlTradgVol"].map(at);
  return lines.slice(1).flatMap((l) => {
    const c = l.split(",");
    if (!/^(IDF|STF|IDO|STO)$/.test(c[tp] ?? "")) return [];
    return [{ sym: c[sym], index: c[tp][0] === "I", opt: (c[tp][2] === "O" ? c[opt] : "") as Contract["opt"], expiry: c[exp], strike: Number(c[k]) || 0, close: Number(c[close]), prev: Number(c[prev]), spot: Number(c[spot]), oi: Number(c[oi]), oiChg: Number(c[chg]), vol: Number(c[vol]) }];
  });
}

export type Build = "LONG BUILD-UP" | "SHORT BUILD-UP" | "SHORT COVERING" | "LONG UNWINDING";
export function buildClass(priceChg: number, oiChg: number): Build | null {
  if (!priceChg || !oiChg) return null;
  return priceChg > 0 ? (oiChg > 0 ? "LONG BUILD-UP" : "SHORT COVERING") : oiChg > 0 ? "SHORT BUILD-UP" : "LONG UNWINDING";
}

export interface FutRow {
  sym: string; index: boolean; spot: number; expiry: string; near: number;
  /** Near future over spot, %, and the same a year. Yearly is null inside the last 5 days. */
  basis: number; yearly: number | null;
  pxChg: number; oiCr: number; oiChg: number; cls: Build | null;
  /** Share of open interest already in later months, and what moving there costs. */
  rolled: number | null; rollCost: number | null;
}

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export function futuresBoard(rows: Contract[], date: string): FutRow[] {
  const by = new Map<string, Contract[]>();
  for (const r of rows) if (!r.opt && r.close > 0) by.set(r.sym, [...(by.get(r.sym) ?? []), r]);
  return [...by.values()].flatMap((list): FutRow[] => {
    const s = [...list].sort((a, b) => a.expiry.localeCompare(b.expiry)), near = s[0], next = s[1];
    if (!(near.spot > 0) || !(near.prev > 0)) return [];
    const oi = s.reduce((a, c) => a + c.oi, 0), chg = s.reduce((a, c) => a + c.oiChg, 0), left = days(date, near.expiry);
    const basis = (near.close / near.spot - 1) * 100, pxChg = (near.close / near.prev - 1) * 100;
    return [{
      sym: near.sym, index: near.index, spot: near.spot, expiry: near.expiry, near: near.close, basis, yearly: left >= 5 ? (basis * 365) / left : null,
      pxChg, oiCr: s.reduce((a, c) => a + c.oi * c.close, 0) / 1e7, oiChg: oi - chg > 0 ? (chg / (oi - chg)) * 100 : 0, cls: buildClass(pxChg, chg),
      rolled: next && oi ? ((oi - near.oi) / oi) * 100 : null, rollCost: next ? (next.close / near.close - 1) * 100 : null,
    }];
  }).sort((a, b) => b.oiCr - a.oiCr);
}

/** Black-76 volatility from an option price, futures price in, no discounting. */
export function impliedVol(price: number, fut: number, strike: number, years: number, side: "CALL" | "PUT"): number | null {
  if (!(price > Math.max(side === "CALL" ? fut - strike : strike - fut, 0)) || years <= 0) return null;
  let lo = 0.01, hi = 3;
  if ((blackScholes(fut, strike, years, 0, hi, side)?.price ?? 0) < price) return null;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if ((blackScholes(fut, strike, years, 0, m, side)?.price ?? 0) < price) lo = m; else hi = m; }
  return ((lo + hi) / 2) * 100;
}

export interface IndexOpt { sym: string; expiry: string; pcr: number | null; maxPain: number | null; callWall: number | null; putWall: number | null; iv: number | null; ivExpiry: string }

export function indexOptions(rows: Contract[], date: string, sym: string): IndexOpt | null {
  const opts = rows.filter((r) => r.sym === sym && r.opt && r.expiry >= date);
  if (!opts.length) return null;
  const expiry = opts.map((o) => o.expiry).sort()[0], front = opts.filter((o) => o.expiry === expiry);
  const sum = (t: "CE" | "PE") => opts.filter((o) => o.opt === t).reduce((a, o) => a + o.oi, 0);
  const calls = front.filter((o) => o.opt === "CE" && o.oi > 0), puts = front.filter((o) => o.opt === "PE" && o.oi > 0);
  let maxPain: number | null = null, least = Infinity;
  for (const k of new Set([...calls, ...puts].map((o) => o.strike))) {
    const pay = calls.reduce((a, o) => a + Math.max(k - o.strike, 0) * o.oi, 0) + puts.reduce((a, o) => a + Math.max(o.strike - k, 0) * o.oi, 0);
    if (pay < least) { least = pay; maxPain = k; }
  }
  const wall = (l: Contract[]) => (l.length ? l.reduce((a, o) => (o.oi > a.oi ? o : a)).strike : null);
  // Volatility needs a futures price on the same expiry, at least a week out.
  const fut = rows.filter((r) => r.sym === sym && !r.opt && days(date, r.expiry) >= 7).sort((a, b) => a.expiry.localeCompare(b.expiry))[0];
  let iv: number | null = null;
  if (fut) {
    const live = opts.filter((o) => o.expiry === fut.expiry && o.vol > 0);
    const both = [...new Set(live.map((o) => o.strike))].filter((k) => live.some((o) => o.strike === k && o.opt === "CE") && live.some((o) => o.strike === k && o.opt === "PE"));
    if (both.length) {
      const k = both.reduce((a, b) => (Math.abs(b - fut.close) < Math.abs(a - fut.close) ? b : a)), t = days(date, fut.expiry) / 365;
      const c = impliedVol(live.find((o) => o.strike === k && o.opt === "CE")!.close, fut.close, k, t, "CALL");
      const p = impliedVol(live.find((o) => o.strike === k && o.opt === "PE")!.close, fut.close, k, t, "PUT");
      iv = c !== null && p !== null ? (c + p) / 2 : c ?? p;
    }
  }
  const ce = sum("CE");
  return { sym, expiry, pcr: ce ? sum("PE") / ce : null, maxPain, callWall: wall(calls), putWall: wall(puts), iv, ivExpiry: iv === null ? "" : fut.expiry };
}

// ---------- cash flows, ₹ crore ----------

export interface CashDay { date: string; equity: number; debt: number; total: number }
export interface CashFlows {
  fpi: CashDay[]; months: Array<{ month: string; equity: number; debt: number; total: number }>; year: number | null;
  mf: { date: string; equity: number; debt: number } | null; gaps: string[];
}

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** "18-Dec-2026" or "07 Dec, 2026". */
function day(s: string): string {
  const m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*,?[- ](\d{4})$/.exec(s), k = m ? MON.indexOf(m[2].toUpperCase()) : -1;
  return m && k >= 0 ? `${m[3]}-${String(k + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}
/** "(136.43)" is negative in both tables. */
export function cr(s: string | undefined): number {
  const t = (s ?? "").replace(/,/g, "").trim(), m = /^\(([\d.]+)\)$/.exec(t);
  return m ? -Number(m[1]) : /^-?\d[\d.]*$/.test(t) ? Number(t) : NaN;
}

/** NSDL's month page: a date row, then routes, a sub-total per class, one total. */
export function parseNsdlMonth(rows: string[][]): CashDay[] {
  const out: CashDay[] = [];
  let cur: CashDay | null = null, cls = "";
  for (const r of rows) {
    if (/derivative/i.test(r[0] ?? "")) break;
    const d = day(r[0] ?? "");
    if (d) { cur = { date: d, equity: NaN, debt: 0, total: NaN }; cls = r[1] ?? ""; continue; }
    if (!cur) continue;
    if (/^Sub-total$/i.test(r[0])) { const net = cr(r[3]); if (cls === "Equity") cur.equity = net; else if (/^Debt/.test(cls)) cur.debt += net; }
    else if (/^Total$/i.test(r[0])) { cur.total = cr(r[3]); if ([cur.equity, cur.debt, cur.total].every(isFinite)) out.push(cur); cur = null; }
    else if (r.length >= 6) cls = r[0];
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** NSDL's year page puts all twelve months in one run of cells, twelve columns each after the name. */
export function parseNsdlYear(rows: string[][]): CashFlows["months"] {
  const cells = rows.find((r) => r[0] === "January") ?? [], out: CashFlows["months"] = [];
  for (let i = 0; i + 12 < cells.length; i += 13) {
    if (/^Total/i.test(cells[i])) break;
    const n = cells.slice(i + 1, i + 13).map(cr);
    if (n.every(isFinite)) out.push({ month: cells[i].replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase(), equity: n[0], debt: n[1] + n[2] + n[3], total: n[11] });
  }
  return out;
}

export function parseSebiMf(rows: string[][]): CashFlows["mf"] {
  const i = rows.findIndex((r) => day(r[0] ?? "") && r[1] === "Equity");
  if (i < 0) return null;
  const equity = cr(rows[i][4]), debt = rows[i + 1]?.[0] === "Debt" ? cr(rows[i + 1][3]) : NaN;
  return isFinite(equity) && isFinite(debt) ? { date: day(rows[i][0]), equity, debt } : null;
}

export interface FlowPayload {
  date: string; oi: OiDay[]; futures: FutRow[]; options: IndexOpt[];
  /** One at-the-money reading per session, kept from the first day this ran. */
  iv: Array<{ date: string; NIFTY: number | null; BANKNIFTY: number | null }>; gaps: string[];
}
