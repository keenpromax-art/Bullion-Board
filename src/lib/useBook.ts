"use client";

// The portfolio book with live prices and history attached. Every surface that
// shows holdings (HOLD desk, Droid, RISK) reads through this hook.

import { useCallback, useEffect, useMemo, useState } from "react";
import { istToday } from "./calendar";
import { isMf, type NavPoint, type Scheme } from "./mf";
import {
  benchXirr, BOOK_EVENT, bookTxns, buildLedger, cashFlows, loadBook, missingActions, saveBook, timeWeighted, xirr,
  type ActionFeed, type Book, type Holding, type Ledger, type PriceBar, type TwrResult, type Txn,
} from "./portfolio";

export const BENCH = "^NSEI";

export interface LiveHolding extends Holding {
  price: number | null; dayPct: number | null; value: number | null;
  pnl: number | null; pnlPct: number | null; weight: number | null; dayPnl: number | null;
}

export interface BookTotals {
  invested: number; value: number; pnl: number; dayPnl: number; realised: number; dividends: number;
  /** Holdings with no price, left out of value and P&L. */
  unpriced: string[];
}

export interface PriceSet { bars: PriceBar[]; last: number | null; dayPct: number | null; name?: string }

export async function pool<T>(arr: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, arr.length) }, async () => { while (i < arr.length) await fn(arr[i++]); }));
}

// Yahoo turns "max" into monthly bars, so a long ledger asks for 30 years by number.
function rangeFor(first: string | undefined): string {
  if (!first) return "1y";
  const yrs = (Date.now() - Date.parse(first)) / (365.25 * 86_400_000);
  return yrs < 0.9 ? "1y" : yrs < 1.9 ? "2y" : yrs < 4.9 ? "5y" : yrs < 9.9 ? "10y" : "30y";
}

export async function loadPrices(symbol: string, range: string): Promise<PriceSet> {
  if (isMf(symbol)) return loadNavs(symbol, range);
  const r = await fetch(`/api/history?symbol=${encodeURIComponent(symbol)}&range=${range}&interval=1d`, { cache: "no-store" });
  const j = await r.json();
  // A resolver that quietly swapped the ticker would price the wrong company.
  if (!r.ok || !j?.bars?.length || j.resolvedFrom) throw new Error(j?.error ?? "NO HISTORY");
  const bars: PriceBar[] = j.bars.filter((b: PriceBar) => b.close > 0).map((b: PriceBar) => ({ date: b.date, close: b.close }));
  const n = bars.length;
  return { bars, last: n ? bars[n - 1].close : null, dayPct: n > 1 ? (bars[n - 1].close / bars[n - 2].close - 1) * 100 : null };
}

async function loadNavs(symbol: string, range: string): Promise<PriceSet> {
  const r = await fetch(`/api/mf/history?code=${symbol.slice(3)}&years=${parseInt(range, 10)}`, { cache: "no-store" });
  const j: { navs?: NavPoint[]; scheme?: Scheme | null; error?: string } = await r.json();
  if (!r.ok || !j.navs?.length) throw new Error(j.error ?? "NO NAV HISTORY");
  const bars = j.navs.map((x) => ({ date: x.date, close: x.nav })), n = bars.length;
  return { bars, last: bars[n - 1].close, dayPct: n > 1 ? (bars[n - 1].close / bars[n - 2].close - 1) * 100 : null, name: j.scheme?.name };
}

export interface BookState {
  book: Book; ready: boolean; txns: Txn[]; ledger: Ledger; live: LiveHolding[]; totals: BookTotals;
  loading: boolean; failed: string[]; twr: TwrResult | null; xirr: number | null; benchXirr: number | null;
  /** Dividends and splits the feed has and the ledger lacks. */
  missing: Txn[];
  prices: Record<string, PriceBar[]>; bench: PriceBar[];
  /** Ticker, or the scheme name once a fund has loaded. */
  label: (symbol: string) => string;
  commit: (next: Book) => boolean; refresh: () => void;
}

const EMPTY: Book = { portfolios: [{ id: "main", name: "MAIN" }], active: "main", txns: [] };

export function useBook(pf?: string): BookState {
  const [book, setBook] = useState<Book>(EMPTY);
  const [ready, setReady] = useState(false);
  const [px, setPx] = useState<Record<string, PriceSet>>({});
  const [acts, setActs] = useState<Record<string, ActionFeed>>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [n, setN] = useState(0);

  useEffect(() => {
    const pull = () => { setBook(loadBook()); setReady(true); };
    pull();
    window.addEventListener(BOOK_EVENT, pull);
    window.addEventListener("storage", pull);
    return () => { window.removeEventListener(BOOK_EVENT, pull); window.removeEventListener("storage", pull); };
  }, []);

  const active = pf ?? book.active;
  const txns = useMemo(() => bookTxns(book, active), [book, active]);
  const ledger = useMemo(() => buildLedger(txns), [txns]);
  const syms = useMemo(() => [...new Set(txns.map((t) => t.symbol))].sort().join(","), [txns]);
  const range = useMemo(() => rangeFor(txns.map((t) => t.date).filter(Boolean).sort()[0]), [txns]);

  useEffect(() => {
    if (!ready || !syms) { setPx({}); setFailed([]); return; }
    let alive = true;
    setLoading(true);
    const list = syms.split(",");
    const next: Record<string, PriceSet> = {}, feeds: Record<string, ActionFeed> = {}, bad: string[] = [];
    Promise.all([
      pool([BENCH, ...list], 5, async (s) => { try { next[s] = await loadPrices(s, range); } catch { bad.push(s); } }),
      pool(list.filter((s) => !s.startsWith("MF:")), 4, async (s) => {
        try { const r = await fetch(`/api/events?symbol=${encodeURIComponent(s)}`); if (r.ok) feeds[s] = await r.json(); } catch { /* optional leg */ }
      }),
    ]).finally(() => { if (alive) { setPx(next); setActs(feeds); setFailed(bad); setLoading(false); } });
    return () => { alive = false; };
  }, [ready, syms, range, n]);

  const prices = useMemo(() => Object.fromEntries(Object.entries(px).map(([k, v]) => [k, v.bars])), [px]);
  const bench = useMemo(() => prices[BENCH] ?? [], [prices]);
  const label = useCallback((s: string) => px[s]?.name ?? s.replace(/\.NS$/, ""), [px]);

  const { live, totals } = useMemo(() => {
    const rows = ledger.holdings.map((h): LiveHolding => {
      const p = px[h.symbol], price = p?.last ?? null;
      const value = price === null ? null : price * h.qty;
      const pnl = value === null ? null : value - h.invested;
      const dayPnl = value === null || p.dayPct === null ? null : value - value / (1 + p.dayPct / 100);
      return { ...h, price, dayPct: p?.dayPct ?? null, value, pnl, pnlPct: pnl === null || !h.invested ? null : (pnl / h.invested) * 100, weight: null, dayPnl };
    });
    const priced = rows.filter((r) => r.value !== null);
    const value = priced.reduce((a, r) => a + (r.value ?? 0), 0);
    for (const r of priced) r.weight = value ? ((r.value ?? 0) / value) * 100 : null;
    const sum = (f: (r: LiveHolding) => number | null) => priced.reduce((a, r) => a + (f(r) ?? 0), 0);
    return {
      live: rows.sort((a, b) => (b.value ?? b.invested) - (a.value ?? a.invested)),
      totals: {
        invested: sum((r) => r.invested), value, pnl: sum((r) => r.pnl), dayPnl: sum((r) => r.dayPnl),
        realised: [...ledger.holdings, ...ledger.closed].reduce((a, h) => a + h.realised, 0),
        dividends: [...ledger.holdings, ...ledger.closed].reduce((a, h) => a + h.dividends, 0),
        unpriced: rows.filter((r) => r.value === null).map((r) => r.symbol),
      },
    };
  }, [ledger, px]);

  const returns = useMemo(() => {
    if (loading || !bench.length) return { twr: null, xirr: null, benchXirr: null };
    // Undated or unpriced securities would bend both returns, so they are out.
    const skip = new Set([...ledger.holdings, ...ledger.closed].filter((h) => h.undated).map((h) => h.symbol).concat(totals.unpriced));
    const use = txns.filter((t) => !skip.has(t.symbol));
    const flows = cashFlows(use);
    if (!flows.length) return { twr: null, xirr: null, benchXirr: null };
    const value = live.filter((h) => !skip.has(h.symbol)).reduce((a, h) => a + (h.value ?? 0), 0);
    const today = istToday();
    // Annualising a few weeks of return gives a number nobody earned.
    const long = flows.some((f) => Date.parse(today) - Date.parse(f.date) >= 90 * 86_400_000);
    return {
      twr: timeWeighted(use, prices, bench),
      xirr: long ? xirr([...flows, { date: today, amount: value }]) : null,
      benchXirr: long ? benchXirr(flows, bench, today) : null,
    };
  }, [txns, ledger, live, prices, bench, loading, totals.unpriced]);

  const missing = useMemo(
    () => (active === "*" ? [] : Object.entries(acts).flatMap(([s, f]) => missingActions(txns, s, f))).sort((a, b) => b.date.localeCompare(a.date)),
    [acts, txns, active]);

  const commit = useCallback((next: Book) => { setBook(next); return saveBook(next); }, []);
  return { book, ready, txns, ledger, live, totals, loading, failed, ...returns, missing, prices, bench, label, commit, refresh: useCallback(() => setN((x) => x + 1), []) };
}
