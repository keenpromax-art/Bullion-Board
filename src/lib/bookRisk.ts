// Risk of the whole book from real price history. Pure.
//
// Everything here answers "what would today's holdings have done": current
// weights applied to past daily closes. Nothing is simulated.

import type { PriceBar } from "./portfolio";
import { varCvar } from "./risk";

export interface RiskPosition { symbol: string; value: number; bars: PriceBar[] }
export interface BookReturns {
  dates: string[]; book: number[]; bench: number[];
  /** Lowest share of today's value that had a price on any day used. */
  coverage: number;
}
/** A day counts only when holdings worth at least this share of the book traded. */
const MIN_COVER = 0.8;

function closeMap(bars: PriceBar[]): Map<string, number> {
  return new Map(bars.map((b) => [b.date, b.close]));
}

/** Daily returns at today's weights, on days the index traded, newest `days`. */
export function bookReturns(pos: RiskPosition[], bench: PriceBar[], days = 500): BookReturns {
  const total = pos.reduce((a, p) => a + p.value, 0);
  const maps = pos.map((p) => ({ w: total ? p.value / total : 0, m: closeMap(p.bars) }));
  const out: BookReturns = { dates: [], book: [], bench: [], coverage: 1 };
  for (let i = Math.max(1, bench.length - days); i < bench.length; i++) {
    const a = bench[i - 1], b = bench[i];
    let sum = 0, cover = 0;
    for (const { w, m } of maps) {
      const x = m.get(a.date), y = m.get(b.date);
      if (x && y) { sum += w * (y / x - 1); cover += w; }
    }
    if (cover < MIN_COVER) continue;
    out.dates.push(b.date);
    out.book.push(sum / cover);
    out.bench.push(b.close / a.close - 1);
    out.coverage = Math.min(out.coverage, cover);
  }
  return out;
}

export interface MarketModel { beta: number; alpha: number; r2: number; te: number; vol: number; n: number }

/** Single-factor fit against the index: the market-model maths of the FACTOR desk. */
export function marketModel(y: number[], x: number[]): MarketModel | null {
  const n = Math.min(y.length, x.length);
  if (n < 60) return null;
  const my = y.reduce((a, v) => a + v, 0) / n, mx = x.reduce((a, v) => a + v, 0) / n;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) { cov += (y[i] - my) * (x[i] - mx); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2; }
  if (!vx || !vy) return null;
  const beta = cov / vx, a = my - beta * mx;
  let res = 0;
  for (let i = 0; i < n; i++) res += (y[i] - a - beta * x[i]) ** 2;
  const ann = Math.sqrt(252);
  return { beta, alpha: a * 252, r2: (cov * cov) / (vx * vy), te: Math.sqrt(res / n) * ann, vol: Math.sqrt(vy / (n - 1)) * ann, n };
}

export interface TailRisk { VaR95: number; CVaR95: number; VaR99: number; CVaR99: number; worst: { date: string; ret: number } }

/** Historical one-day tail as returns (losses negative). Needs 100 days. */
export function tailRisk(r: BookReturns): TailRisk | null {
  if (r.book.length < 100) return null;
  const a = varCvar(r.book, 0.95), b = varCvar(r.book, 0.99);
  const i = r.book.reduce((k, v, j) => (v < r.book[k] ? j : k), 0);
  return { VaR95: a.VaR, CVaR95: a.CVaR, VaR99: b.VaR, CVaR99: b.CVaR, worst: { date: r.dates[i], ret: r.book[i] } };
}

/** Share of the book's variance each holding supplies. Shares add up to 1. */
export function riskShare(pos: RiskPosition[], r: BookReturns): Array<{ symbol: string; weight: number; share: number | null; beta: number | null }> {
  const total = pos.reduce((a, p) => a + p.value, 0);
  const raw = pos.map((p) => {
    const m = closeMap(p.bars), dates = p.bars.map((b) => b.date), at = new Map(dates.map((d, i) => [d, i]));
    const y: number[] = [], x: number[] = [], k: number[] = [];
    r.dates.forEach((d, i) => {
      const j = at.get(d);
      if (j === undefined || j === 0) return;
      y.push((m.get(d) as number) / p.bars[j - 1].close - 1); x.push(r.book[i]); k.push(r.bench[i]);
    });
    const w = total ? p.value / total : 0;
    const toBook = marketModel(y, x), toIndex = marketModel(y, k);
    return { symbol: p.symbol, weight: w, part: toBook ? w * toBook.beta : null, beta: toIndex?.beta ?? null };
  });
  const sum = raw.reduce((a, x) => a + (x.part ?? 0), 0);
  return raw.map(({ part, ...x }) => ({ ...x, share: part === null || !sum ? null : part / sum }));
}

export interface StressWindow { name: string; from: string; to: string }
/** Real market falls, dated peak close to trough close of the Nifty 50. */
export const STRESS_WINDOWS: StressWindow[] = [
  { name: "2008 FINANCIAL CRISIS", from: "2008-01-08", to: "2008-10-27" },
  { name: "COVID CRASH", from: "2020-02-19", to: "2020-03-23" },
  { name: "2022 RATE SHOCK", from: "2022-01-17", to: "2022-06-17" },
  { name: "2024 ELECTION COUNT", from: "2024-06-03", to: "2024-06-04" },
  { name: "2024-25 SLIDE", from: "2024-09-26", to: "2025-03-04" },
];

/** Last close on or before a date, no more than ten days stale. */
function closeAt(bars: PriceBar[], date: string): number | null {
  let hit: PriceBar | null = null;
  for (const b of bars) { if (b.date > date) break; hit = b; }
  return hit && Date.parse(date) - Date.parse(hit.date) <= 10 * 86_400_000 ? hit.close : null;
}
const move = (bars: PriceBar[], w: StressWindow): number | null => {
  const a = closeAt(bars, w.from), b = closeAt(bars, w.to);
  return a && b ? b / a - 1 : null;
};

export interface StressRow extends StressWindow {
  index: number | null;
  /** Return of the holdings that existed then, and their share of today's value. */
  ret: number | null; coverage: number; pnl: number | null; missing: string[];
}

export function replayStress(pos: RiskPosition[], bench: PriceBar[]): StressRow[] {
  const total = pos.reduce((a, p) => a + p.value, 0);
  return STRESS_WINDOWS.map((w) => {
    let pnl = 0, had = 0;
    const missing: string[] = [];
    for (const p of pos) {
      const m = move(p.bars, w);
      if (m === null) missing.push(p.symbol); else { pnl += p.value * m; had += p.value; }
    }
    return { ...w, index: move(bench, w), ret: had ? pnl / had : null, coverage: total ? had / total : 0, pnl: had ? pnl : null, missing };
  });
}

/** Holdings count that an equal-weight book of the same concentration would have. */
export function effectiveHoldings(values: number[]): number | null {
  const t = values.reduce((a, v) => a + v, 0);
  return t > 0 ? 1 / values.reduce((a, v) => a + (v / t) ** 2, 0) : null;
}
