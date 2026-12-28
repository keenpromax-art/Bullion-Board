// Portfolio v2 engine: a trade ledger in, holdings, realised and unrealised
// P&L, XIRR and time-weighted return out. Pure maths first, browser storage at
// the bottom, so the desk, the Droid screen and the risk desk share one book.

import { userStorage } from "@/lib/profiles";

export type TxnType = "OPEN" | "BUY" | "SELL" | "DIV" | "SPLIT" | "BONUS";

export interface Txn {
  id: string;
  pf: string;
  type: TxnType;
  symbol: string;
  /** YYYY-MM-DD. Empty only on OPEN, a holding carried in with no trade date. */
  date: string;
  /** Shares. For DIV, the shares the payout was received on. */
  qty: number;
  /** Per share: trade price, or dividend per share. */
  price: number;
  /** Brokerage and taxes on a trade, or tax withheld on a dividend. */
  fees: number;
  /** SPLIT and BONUS only: shares held after ÷ shares held before. */
  ratio: number;
  /** Broker trade id, used to skip rows already imported. */
  ref?: string;
}

export interface PortfolioDef { id: string; name: string }
export interface Book { portfolios: PortfolioDef[]; active: string; txns: Txn[] }
export const ALL_PF = "*";

export interface Lot { date: string; qty: number; cost: number }
export interface Holding {
  symbol: string; qty: number; avg: number; invested: number; lots: Lot[];
  realised: number; dividends: number; undated: boolean;
}
export interface RealisedRow {
  symbol: string; buyDate: string; sellDate: string; qty: number;
  cost: number; proceeds: number; pnl: number; days: number | null;
}
export interface Ledger { holdings: Holding[]; closed: Holding[]; realised: RealisedRow[]; problems: string[] }

const ORDER: Record<TxnType, number> = { OPEN: 0, SPLIT: 1, BONUS: 1, BUY: 2, DIV: 3, SELL: 4 };
const EPS = 1e-6;

export function sortTxns(txns: Txn[]): Txn[] {
  return [...txns].sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.type] - ORDER[b.type]);
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** One portfolio's position in one security. Portfolios shown together stay
 *  apart in the maths: each books its own splits and sells its own lots. */
const posKey = (t: Txn) => `${t.pf}|${t.symbol}`;

/** Sales cut to the shares held, with their share of the charges, so returns
 *  leave out the same extra the ledger does. */
function fillSells(txns: Txn[]): Txn[] {
  const held = new Map<string, number>();
  return sortTxns(txns).flatMap((t) => {
    const k = posKey(t), q = held.get(k) ?? 0;
    if (t.type === "BUY" || t.type === "OPEN") held.set(k, q + t.qty);
    else if (t.type === "SPLIT" || t.type === "BONUS") held.set(k, q * t.ratio);
    else if (t.type === "SELL") {
      const fill = Math.min(t.qty, q);
      held.set(k, q - fill);
      if (fill <= EPS) return [];
      if (t.qty - fill > EPS) return [{ ...t, qty: fill, fees: (t.fees * fill) / t.qty }];
    }
    return [t];
  });
}

/** First-in first-out matching, the method Indian capital-gains tax uses. */
export function buildLedger(txns: Txn[]): Ledger {
  const by = new Map<string, Holding>();
  const realised: RealisedRow[] = [];
  const problems: string[] = [];
  for (const t of sortTxns(txns)) {
    const h = by.get(posKey(t)) ?? { symbol: t.symbol, qty: 0, avg: 0, invested: 0, lots: [], realised: 0, dividends: 0, undated: false };
    by.set(posKey(t), h);
    if (t.type === "OPEN" || t.type === "BUY") {
      if (!t.date) h.undated = true;
      h.lots.push({ date: t.date, qty: t.qty, cost: t.price + (t.qty ? t.fees / t.qty : 0) });
    } else if (t.type === "DIV") {
      h.dividends += t.qty * t.price - t.fees;
    } else if (t.type === "SPLIT" || t.type === "BONUS") {
      for (const l of h.lots) { l.qty *= t.ratio; l.cost /= t.ratio; }
    } else {
      let left = t.qty;
      const net = t.price - (t.qty ? t.fees / t.qty : 0);
      while (left > EPS && h.lots.length) {
        const l = h.lots[0];
        const q = Math.min(left, l.qty);
        const pnl = q * (net - l.cost);
        realised.push({
          symbol: t.symbol, buyDate: l.date, sellDate: t.date, qty: q, cost: q * l.cost, proceeds: q * net, pnl,
          days: l.date ? dayDiff(l.date, t.date) : null,
        });
        h.realised += pnl;
        l.qty -= q; left -= q;
        if (l.qty <= EPS) h.lots.shift();
      }
      if (left > EPS) problems.push(`${t.symbol} ${t.date}: SOLD ${t.qty}, ONLY ${+(t.qty - left).toFixed(4)} HELD. THE EXTRA IS IGNORED.`);
    }
  }
  const merged = new Map<string, Holding>();
  for (const h of by.values()) {
    const m = merged.get(h.symbol);
    if (!m) { merged.set(h.symbol, h); continue; }
    m.lots = [...m.lots, ...h.lots].sort((a, b) => a.date.localeCompare(b.date));
    m.realised += h.realised; m.dividends += h.dividends; m.undated ||= h.undated;
  }
  for (const h of merged.values()) {
    h.qty = h.lots.reduce((a, l) => a + l.qty, 0);
    h.invested = h.lots.reduce((a, l) => a + l.qty * l.cost, 0);
    h.avg = h.qty > EPS ? h.invested / h.qty : 0;
  }
  const all = [...merged.values()];
  return {
    holdings: all.filter((h) => h.qty > EPS).sort((a, b) => b.invested - a.invested),
    closed: all.filter((h) => h.qty <= EPS),
    realised: realised.reverse(), problems,
  };
}

/** Shares held at the end of `date`. Undated opening lots count as always held. */
export function heldOn(txns: Txn[], symbol: string, date: string): number {
  const q: Record<string, number> = {};
  for (const t of sortTxns(txns)) {
    if (t.symbol !== symbol || t.date > date) continue;
    q[t.pf] ??= 0;
    if (t.type === "OPEN" || t.type === "BUY") q[t.pf] += t.qty;
    else if (t.type === "SELL") q[t.pf] = Math.max(0, q[t.pf] - t.qty);
    else if (t.type === "SPLIT" || t.type === "BONUS") q[t.pf] *= t.ratio;
  }
  return Object.values(q).reduce((a, x) => a + x, 0);
}

// ---------- returns ----------

export interface Flow { date: string; amount: number }

/** Cash out of pocket is negative, cash received is positive. */
export function cashFlows(txns: Txn[]): Flow[] {
  return fillSells(txns).flatMap((t) => {
    if (t.type === "BUY" || (t.type === "OPEN" && t.date)) return [{ date: t.date, amount: -(t.qty * t.price + t.fees) }];
    if (t.type === "SELL" || t.type === "DIV") return [{ date: t.date, amount: t.qty * t.price - t.fees }];
    return [];
  });
}

/** Annualised money-weighted return. Null when the flows do not pin one down. */
export function xirr(flows: Flow[]): number | null {
  if (!flows.some((f) => f.amount > 0) || !flows.some((f) => f.amount < 0)) return null;
  const t0 = flows.reduce((a, f) => (f.date < a ? f.date : a), flows[0].date);
  const pts = flows.map((f) => ({ y: dayDiff(t0, f.date) / 365, a: f.amount }));
  if (Math.max(...pts.map((p) => p.y)) <= 0) return null;
  const npv = (r: number) => pts.reduce((s, p) => s + p.a / Math.pow(1 + r, p.y), 0);
  let lo = -0.9999, hi = 1;
  while (npv(hi) > 0 && hi < 1e6) hi *= 4;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

export interface PriceBar { date: string; close: number }
export interface TwrResult {
  dates: string[]; book: number[]; bench: number[]; value: number[];
  bookPct: number | null; benchPct: number | null;
  /** Symbols with no price history, left out of the line. */
  missing: string[];
}

/** Yahoo closes are already split-adjusted, so shares are too: multiply by
 *  every split or bonus in the ledger that came later. */
function splitFactor(txns: Txn[], symbol: string, after: string): number {
  return txns.reduce((f, t) => (t.symbol === symbol && (t.type === "SPLIT" || t.type === "BONUS") && t.date > after ? f * t.ratio : f), 1);
}

/** Daily time-weighted growth of 100 beside the benchmark over the same days.
 *  Money in counts from the start of its day, money out from the end. */
export function timeWeighted(txns: Txn[], prices: Record<string, PriceBar[]>, bench: PriceBar[]): TwrResult {
  const dated = fillSells(txns.filter((t) => t.date));
  const missing = [...new Set(dated.map((t) => t.symbol))].filter((s) => !prices[s]?.length);
  const use = dated.filter((t) => !missing.includes(t.symbol));
  const none: TwrResult = { dates: [], book: [], bench: [], value: [], bookPct: null, benchPct: null, missing };
  const start = use.find((t) => t.type === "BUY" || t.type === "OPEN")?.date;
  if (!start) return none;
  const days = bench.filter((b) => b.date >= start);
  if (days.length < 2) return none;

  const syms = [...new Set(use.map((t) => t.symbol))];
  const ptr: Record<string, number> = {}, px: Record<string, number> = {}, units: Record<string, number> = {};
  for (const s of syms) { ptr[s] = 0; units[s] = 0; }
  let k = 0, vPrev = 0, idx = 100;
  const out: TwrResult = { ...none, dates: [], book: [], bench: [], value: [] };
  for (const d of days) {
    let inflow = 0, outflow = 0;
    while (k < use.length && use[k].date <= d.date) {
      const t = use[k++];
      const f = splitFactor(use.filter((x) => x.pf === t.pf), t.symbol, t.date);
      if (t.type === "BUY" || t.type === "OPEN") { units[t.symbol] += t.qty * f; inflow += t.qty * t.price + t.fees; px[t.symbol] ??= t.price / f; }
      else if (t.type === "SELL") { units[t.symbol] = Math.max(0, units[t.symbol] - t.qty * f); outflow += t.qty * t.price - t.fees; }
      else if (t.type === "DIV") outflow += t.qty * t.price - t.fees;
    }
    let v = 0;
    for (const s of syms) {
      const b = prices[s];
      while (ptr[s] < b.length && b[ptr[s]].date <= d.date) px[s] = b[ptr[s]++].close;
      if (units[s] > EPS) v += units[s] * px[s];
    }
    if (vPrev + inflow > EPS) idx *= (v + outflow) / (vPrev + inflow);
    vPrev = v;
    out.dates.push(d.date); out.book.push(idx); out.value.push(v);
    out.bench.push((d.close / days[0].close) * 100);
  }
  out.bookPct = idx - 100;
  out.benchPct = out.bench[out.bench.length - 1] - 100;
  return out;
}

/** XIRR had every buy, sale and dividend gone through the benchmark instead. */
export function benchXirr(flows: Flow[], bench: PriceBar[], today: string): number | null {
  if (!bench.length || !flows.length) return null;
  let units = 0;
  for (const f of flows) {
    const b = bench.find((x) => x.date >= f.date) ?? bench[bench.length - 1];
    if (f.date < bench[0].date) return null;
    units -= f.amount / b.close;
  }
  // Sold more than the index would have grown to: the comparison has no answer.
  if (units <= 0) return null;
  return xirr([...flows, { date: today, amount: units * bench[bench.length - 1].close }]);
}

// ---------- corporate actions the ledger has not recorded ----------

export interface ActionFeed {
  dividends?: Array<{ date: string; amount?: number }>;
  splits?: Array<{ date: string; ratio?: string }>;
}

/** Dividends and splits that fell while the share was held but are not booked. */
export function missingActions(txns: Txn[], symbol: string, feed: ActionFeed): Txn[] {
  const mine = txns.filter((t) => t.symbol === symbol);
  const first = sortTxns(mine).find((t) => t.date && (t.type === "BUY" || t.type === "OPEN"))?.date;
  if (!first) return [];
  const pf = mine[0].pf;
  const near = (a: string, b: string) => Math.abs(dayDiff(a, b)) <= 45;
  const out: Txn[] = [];
  const before = (d: string) => new Date(Date.parse(d) - 86_400_000).toISOString().slice(0, 10);
  for (const s of feed.splits ?? []) {
    const m = /^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/.exec(s.ratio ?? "");
    if (!m || s.date <= first) continue;
    if (mine.some((t) => (t.type === "SPLIT" || t.type === "BONUS") && near(t.date, s.date))) continue;
    if (heldOn(mine, symbol, before(s.date)) <= EPS) continue;
    out.push({ id: newId(), pf, type: "SPLIT", symbol, date: s.date, qty: 0, price: 0, fees: 0, ratio: Number(m[1]) / Number(m[2]) });
  }
  for (const d of feed.dividends ?? []) {
    if (!d.amount || d.date <= first) continue;
    if (mine.some((t) => t.type === "DIV" && near(t.date, d.date) && Math.abs(t.price - (d.amount ?? 0)) < 0.01)) continue;
    // The feed's amounts are split-adjusted, so the share count must be too.
    const all = [...mine, ...out.filter((t) => t.type === "SPLIT")];
    const qty = heldOn(all, symbol, before(d.date)) * splitFactor(all, symbol, d.date);
    if (qty <= EPS) continue;
    out.push({ id: newId(), pf, type: "DIV", symbol, date: d.date, qty, price: d.amount, fees: 0, ratio: 1 });
  }
  return out;
}

// ---------- broker CSV ----------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const s = text.replace(/^\ufeff/, "");
  const sep = (s.split(/\r?\n/, 1)[0].match(/\t/g)?.length ?? 0) > 1 ? "\t" : ",";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell.trim()); cell = ""; }
    else if (c === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some(Boolean));
}

export const CSV_FIELDS = ["date", "symbol", "side", "qty", "price", "fees", "ref", "segment", "exchange"] as const;
export type CsvField = (typeof CSV_FIELDS)[number];
export type CsvMap = Record<CsvField, number>;

const GUESS: Record<CsvField, RegExp> = {
  date: /^(trade|order|transaction|txn)?[\s_]*date|^date/i,
  symbol: /^(trading[\s_]*)?symbol|^scrip([\s_]*(name|symbol))?$|^stock([\s_]*(name|symbol))?$|^security|^instrument$/i,
  side: /trade[\s_]*type|transaction[\s_]*type|buy[\s_/]*sell|^side$|^type$|^action$/i,
  qty: /^(trade[\s_]*|filled[\s_]*)?(quantity|qty)/i,
  price: /^(trade[\s_]*|avg\.?[\s_]*|average[\s_]*)?(price|rate)/i,
  fees: /brokerage|charges|fees/i,
  ref: /trade[\s_]*(id|no)|^ref/i,
  segment: /segment/i,
  exchange: /^exchange$/i,
};

/** Brokers put titles above the table: take the first row that maps. */
export function guessCsv(rows: string[][]): { header: number; map: CsvMap } {
  const mapOf = (r: string[]) => {
    const taken = new Set<number>();
    return Object.fromEntries(CSV_FIELDS.map((f) => {
      const i = r.findIndex((c, j) => !taken.has(j) && GUESS[f].test(c.trim()));
      if (i >= 0) taken.add(i);
      return [f, i];
    })) as CsvMap;
  };
  const score = (m: CsvMap) => (["date", "symbol", "side", "qty", "price"] as const).filter((f) => m[f] >= 0).length;
  let best = { header: 0, map: mapOf(rows[0] ?? []) };
  rows.slice(0, 30).forEach((r, i) => { const m = mapOf(r); if (score(m) > score(best.map)) best = { header: i, map: m }; });
  return best;
}

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** ISO, DD-MM-YYYY, DD/MM/YY and DD-Mon-YYYY. Day comes first, as Indian brokers write it. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let y = 0, m = 0, d = 0;
  let x = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (x) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else if ((x = /^(\d{1,2})[-/. ]([A-Za-z]{3})[a-z]*[-/. ,]+(\d{4}|\d{2})/.exec(s))) { d = +x[1]; m = MON.indexOf(x[2].toLowerCase()) + 1; y = +x[3]; }
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})/.exec(s))) { d = +x[1]; m = +x[2]; y = +x[3]; }
  if (y && y < 100) y += 2000;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return y > 1980 && !isNaN(+t) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

const dupKey = (t: Txn) => (t.ref ? `${t.symbol}|${t.date}|${t.ref}` : `${t.symbol}|${t.date}|${t.type}|${t.qty}|${t.price}`);

export interface ImportResult { txns: Txn[]; duplicates: number; skipped: Array<{ row: number; why: string }> }

export function importCsv(rows: string[][], header: number, map: CsvMap, pf: string, existing: Txn[]): ImportResult {
  const seen = new Set(existing.filter((t) => t.pf === pf).map(dupKey));
  const out: ImportResult = { txns: [], duplicates: 0, skipped: [] };
  const num = (s: string) => Number(s.replace(/[₹,\s]/g, ""));
  rows.slice(header + 1).forEach((r, i) => {
    const get = (f: CsvField) => (map[f] >= 0 ? r[map[f]] ?? "" : "");
    const row = header + i + 2;
    const skip = (why: string) => out.skipped.push({ row, why });
    if (get("segment") && !/^(eq|cash|nse[\s_-]*(eq|cash)|bse[\s_-]*(eq|cash)|cm|equity)/i.test(get("segment"))) return skip(`SEGMENT ${get("segment")}`);
    const date = parseDate(get("date"));
    if (!date) return skip("NO DATE");
    const side = /^b/i.test(get("side")) ? "BUY" : /^s/i.test(get("side")) ? "SELL" : null;
    if (!side) return skip("NOT BUY OR SELL");
    const qty = Math.abs(num(get("qty"))), price = num(get("price"));
    if (!(qty > 0) || !(price > 0)) return skip("NO QTY OR PRICE");
    const base = get("symbol").toUpperCase().replace(/^(NSE|BSE):/, "").replace(/-(EQ|BE|BZ|SM)$/, "").trim();
    if (!base || /\s/.test(base)) return skip(base ? `"${base}" IS A NAME, NOT A SYMBOL` : "NO SYMBOL");
    const symbol = /\.(NS|BO)$/.test(base) ? base : `${base}${/^bse/i.test(get("exchange")) ? ".BO" : ".NS"}`;
    const fees = map.fees >= 0 ? num(get("fees")) : 0;
    const t: Txn = { id: newId(), pf, type: side, symbol, date, qty, price, fees: isFinite(fees) ? Math.abs(fees) : 0, ratio: 1, ref: get("ref") || undefined };
    const key = dupKey(t);
    // With a trade id, a repeat is the same fill. Without one, two equal fills
    // in one file are real, so only rows already in the book are dropped.
    if (seen.has(key)) { out.duplicates++; return; }
    if (t.ref) seen.add(key);
    out.txns.push(t);
  });
  return out;
}

// ---------- storage ----------

const KEY = "iss.book.v2";
const LEGACY = "iss.positions";
export const BOOK_EVENT = "bb:book";

export function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Reads the book. The first read carries old positions in as OPEN lots: they
 *  never had a trade date, and the desk says so instead of making one up. */
export function loadBook(): Book {
  const fresh: Book = { portfolios: [{ id: "main", name: "MAIN" }], active: "main", txns: [] };
  if (typeof window === "undefined") return fresh;
  try {
    const raw = JSON.parse(userStorage.getItem(KEY) ?? "null") as Partial<Book> | null;
    if (raw && Array.isArray(raw.portfolios) && raw.portfolios.length && Array.isArray(raw.txns)) {
      const ids = new Set(raw.portfolios.map((p) => p.id));
      return {
        portfolios: raw.portfolios, txns: raw.txns.filter((t) => ids.has(t.pf)),
        active: raw.active && (raw.active === ALL_PF || ids.has(raw.active)) ? raw.active : raw.portfolios[0].id,
      };
    }
    const old = JSON.parse(userStorage.getItem(LEGACY) ?? "[]") as Array<{ symbol: string; qty: number; avg: number }>;
    if (Array.isArray(old)) {
      fresh.txns = old.filter((p) => p?.symbol && p.qty > 0 && p.avg > 0)
        .map((p) => ({ id: newId(), pf: "main", type: "OPEN" as const, symbol: p.symbol, date: "", qty: p.qty, price: p.avg, fees: 0, ratio: 1 }));
    }
    if (fresh.txns.length) saveBook(fresh);
  } catch { /* unreadable storage: start empty, overwrite nothing */ }
  return fresh;
}

/** False when the browser refused the write (private mode or quota). */
export function saveBook(b: Book): boolean {
  try {
    userStorage.setItem(KEY, JSON.stringify(b));
    window.dispatchEvent(new Event(BOOK_EVENT));
    return true;
  } catch {
    return false;
  }
}

export function bookTxns(b: Book, pf = b.active): Txn[] {
  return pf === ALL_PF ? b.txns : b.txns.filter((t) => t.pf === pf);
}

/** Symbols held now, across every portfolio. */
export function heldSymbols(): string[] {
  return buildLedger(loadBook().txns).holdings.map((h) => h.symbol);
}
