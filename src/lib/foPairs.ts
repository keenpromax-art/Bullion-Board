// India option pairs (FOP) — screen every pairable F&O underlying, then follow
// the pairs that hold.
//
// Screening uses settled closes only. Two separate periods are tested: the last
// RECENT bars, and everything before them. The spread that passed the test is the
// spread whose movement is shown: today's price goes into a hedge ratio fitted
// on settled closes, so a live print moves the gap and never the model.

import { adfTest, bare, bhQvalues, findDatedJumps, halfLife, normCdf } from "./pairs";
import type { PriceBars } from "./pairsResearch";

export const FO = {
  /** Bars in the recent test, about two years. */
  RECENT: 504,
  /** Fewest shared bars either test may run on. */
  MIN_BARS: 400,
  P_PASS: 0.05,
  P_NEAR: 0.1,
  /** Daily-return correlation a listed pair must show. */
  MIN_CORR: 0.4,
  /** Pairs from different sectors are tested only above this. */
  CROSS_CORR: 0.4,
  /** Correlation at which a pair is listed as moving together, gap or no gap. */
  TOGETHER: 0.6,
  HL_MIN: 3,
  HL_MAX: 40,
  /** |Z| at which a gap counts as stretched. */
  STRETCH_Z: 2,
  /** Z change over five sessions that counts as movement. */
  MOVE_Z: 0.25,
} as const;

export interface FoSymbol { symbol: string; label: string; sector: string }

/** NSE's five index option underlyings, as the price feed names them. */
export const FO_INDICES: FoSymbol[] = [
  { symbol: "^NSEI", label: "NIFTY", sector: "Index" },
  { symbol: "^NSEBANK", label: "BANKNIFTY", sector: "Index" },
  { symbol: "NIFTY_FIN_SERVICE.NS", label: "FINNIFTY", sector: "Index" },
  { symbol: "NIFTY_MID_SELECT.NS", label: "MIDCPNIFTY", sector: "Index" },
  { symbol: "^NSMIDCP", label: "NIFTYNXT50", sector: "Index" },
];

/** STRONG passed in both periods, RECENT in the last two years, NEAR just missed. */
export type FoTier = "STRONG" | "RECENT" | "NEAR" | "NONE";

export interface FoPair {
  a: string;
  b: string;
  la: string;
  lb: string;
  sector: string;
  tier: FoTier;
  /** Why the pair is not on the list, or "" when it is. */
  why: string;
  corr: number;
  /** Cointegration p-value over the recent period. */
  p: number;
  /** The same over the earlier period; null when there is too little history or the recent test failed. */
  pOld: number | null;
  /** p adjusted for the number of pairs tested. */
  q: number;
  /** Rupee value of B held against one rupee of A. */
  beta: number;
  alpha: number;
  sd: number;
  halfLife: number;
}

export interface FoScreen {
  asOf: string;
  symbols: number;
  tested: number;
  pairs: FoPair[];
  /** Symbols that could not be tested, with the reason. */
  untested: Array<{ label: string; why: string }>;
  /** One-day price breaks inside the recent period. */
  breaks: Array<{ label: string; date: string; pct: number }>;
}

/**
 * P-value for an Engle-Granger residual test on two series with a constant
 * (MacKinnon's response surface). A plain ADF p-value is too generous here,
 * because the hedge ratio was fitted to make the residual look stationary.
 */
export function cointP(t: number): number {
  if (!Number.isFinite(t)) return NaN;
  if (t > 0.92) return 1;
  if (t < -18.8) return 0;
  return normCdf(t > -2.62 ? 2.1945 + 0.64695 * t - 0.29198 * t * t - 0.042377 * t ** 3 : 2.92 + 1.5012 * t + 0.039796 * t * t);
}

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

/** Correlation of daily changes in two log-price series. */
export function returnCorr(a: number[], b: number[]): number {
  const n = a.length - 1;
  if (n < 2) return NaN;
  const ma = (a[n] - a[0]) / n, mb = (b[n] - b[0]) / n;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 1; i <= n; i++) {
    const x = a[i] - a[i - 1] - ma, y = b[i] - b[i - 1] - mb;
    ab += x * y; aa += x * x; bb += y * y;
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : NaN;
}

/** Fit log A on log B, then test whether what is left keeps returning to its mean. */
export function fitPair(a: number[], b: number[]): { p: number; beta: number; alpha: number; sd: number; halfLife: number } | null {
  if (a.length < FO.MIN_BARS || a.length !== b.length) return null;
  const ma = mean(a), mb = mean(b);
  let xy = 0, xx = 0;
  for (let i = 0; i < a.length; i++) { xy += (a[i] - ma) * (b[i] - mb); xx += (b[i] - mb) ** 2; }
  if (!(xx > 0)) return null;
  const beta = xy / xx, alpha = ma - beta * mb;
  const u = a.map((v, i) => v - alpha - beta * b[i]);
  const test = adfTest(u);
  const sd = Math.sqrt(mean(u.map((v) => v * v)));
  if (!test || !(sd > 0)) return null;
  return { p: cointP(test.tStat), beta, alpha, sd, halfLife: halfLife(u) };
}

type Logs = Map<string, number>;
const logsOf = (bars: PriceBars): Logs => new Map(bars.filter((r) => r.close > 0).map((r) => [r.date, Math.log(r.close)]));

function join(a: Logs, b: Logs): { dates: string[]; x: number[]; y: number[] } {
  const dates: string[] = [], x: number[] = [], y: number[] = [];
  for (const [d, v] of a) {
    const w = b.get(d);
    if (w !== undefined) { dates.push(d); x.push(v); y.push(w); }
  }
  return { dates, x, y };
}

/** Test every same-sector pair, and every cross-sector pair linked enough to be listed. */
export function screenFoPairs(universe: FoSymbol[], bars: Map<string, PriceBars>): FoScreen {
  const untested: FoScreen["untested"] = [];
  const breaks: FoScreen["breaks"] = [];
  const broken = new Set<string>();
  const live: Array<FoSymbol & { logs: Logs }> = [];
  let asOf = "";
  for (const s of universe) {
    const series = bars.get(s.symbol) ?? [];
    if (series.length < FO.MIN_BARS) {
      untested.push({ label: s.label, why: series.length ? `ONLY ${series.length} DAY${series.length === 1 ? "" : "S"} OF PRICES` : "NO PRICES" });
      continue;
    }
    const recent = series.slice(-FO.RECENT);
    for (const j of findDatedJumps(recent.map((r) => r.date), recent.map((r) => r.close))) {
      breaks.push({ label: s.label, date: j.date, pct: j.pct });
      broken.add(s.symbol);
    }
    const last = series[series.length - 1].date;
    if (last > asOf) asOf = last;
    live.push({ ...s, logs: logsOf(series) });
  }

  const pairs: FoPair[] = [];
  for (let i = 0; i < live.length; i++) for (let k = i + 1; k < live.length; k++) {
    const A = live[i], B = live[k];
    const same = A.sector === B.sector;
    // An index holds its own stocks, so a stock against an index is not a pair.
    if (!same && (A.sector === "Index" || B.sector === "Index")) continue;
    const j = join(A.logs, B.logs);
    if (j.x.length < FO.MIN_BARS) continue;
    const x = j.x.slice(-FO.RECENT), y = j.y.slice(-FO.RECENT);
    const corr = returnCorr(x, y);
    if (!same && !(corr >= FO.CROSS_CORR)) continue;
    const now = fitPair(x, y);
    if (!now) continue;
    // Half the work of a screen, so it is skipped when the first test has already failed the pair.
    const old = !(now.p < FO.P_NEAR) ? null : fitPair(j.x.slice(0, -FO.RECENT), j.y.slice(0, -FO.RECENT));
    pairs.push({
      a: A.symbol, b: B.symbol, la: A.label, lb: B.label, sector: same ? A.sector : "Cross-sector",
      tier: "NONE", why: "", corr, p: now.p, pOld: old?.p ?? null, q: NaN,
      beta: now.beta, alpha: now.alpha, sd: now.sd, halfLife: now.halfLife,
    });
  }
  const q = bhQvalues(pairs.map((r) => (Number.isFinite(r.p) ? r.p : null)));
  pairs.forEach((r, i) => { r.q = q[i]; Object.assign(r, grade(r, broken)); });
  return { asOf, symbols: live.length, tested: pairs.length, pairs, untested, breaks };
}

/** Put a tested pair in its tier. Exported for tests. */
export function grade(r: FoPair, broken: Set<string>): { tier: FoTier; why: string } {
  const no = (why: string) => ({ tier: "NONE" as const, why });
  const jump = [r.a, r.b].filter((s) => broken.has(s));
  if (jump.length) return no(`PRICE BREAK IN ${jump.map(bare).join(" AND ")}`);
  if (!(r.p < FO.P_NEAR)) return no("GAP DOES NOT RELIABLY CLOSE");
  if (!(r.beta > 0)) return no("PRICES MOVE IN OPPOSITE DIRECTIONS");
  if (!(r.corr >= FO.MIN_CORR)) return no("DAILY MOVES TOO LOOSELY LINKED");
  if (!(r.halfLife >= FO.HL_MIN && r.halfLife <= FO.HL_MAX)) return no("GAP CLOSES TOO FAST OR TOO SLOWLY");
  if (r.p >= FO.P_PASS) return { tier: "NEAR", why: "" };
  return { tier: r.pOld !== null && r.pOld < FO.P_PASS ? "STRONG" : "RECENT", why: "" };
}

/** Moves together day to day, whether or not the gap between the two closes. */
export const together = (r: FoPair): boolean => r.corr >= FO.TOGETHER && !r.why.startsWith("PRICE BREAK");

export type FoMove = "WIDENING" | "CLOSING" | "STEADY";

export interface FoMovement {
  date: string;
  priceA: number;
  priceB: number;
  /** One-day price changes, percent. */
  dayA: number | null;
  dayB: number | null;
  /** How far A sits above (+) or below (-) its usual level against B, percent. */
  gap: number;
  gap1: number | null;
  gap5: number | null;
  gap20: number | null;
  z: number;
  z5: number | null;
  move: FoMove;
  /** Last 60 sessions of Z, oldest first. */
  tail: number[];
}

/** What it takes to draw a pair's gap: the two symbols and their settled fit. */
export type FoFit = Pick<FoPair, "a" | "b" | "alpha" | "beta" | "sd">;

/** The recent-period fit for one pair, from settled bars. */
export function refitPair(a: string, b: string, bars: Map<string, PriceBars>): FoFit | null {
  const sa = bars.get(a), sb = bars.get(b);
  if (!sa || !sb) return null;
  const j = join(logsOf(sa), logsOf(sb));
  const f = fitPair(j.x.slice(-FO.RECENT), j.y.slice(-FO.RECENT));
  return f && { a, b, alpha: f.alpha, beta: f.beta, sd: f.sd };
}

export interface FoSeries { dates: string[]; z: number[]; a: number[]; b: number[] }

/** Log prices by date for the last `n` bars of every symbol, built once and shared by its pairs. */
export type LogBook = Map<string, Map<string, number>>;
export const logBook = (bars: Map<string, PriceBars>, n: number = FO.RECENT): LogBook => new Map([...bars].map(([s, v]) => [s, logsOf(v.slice(-n))]));

/** Run prices, today's included, through the settled fit. */
export function pairSeries(r: FoFit, book: LogBook): FoSeries | null {
  const la = book.get(r.a), lb = book.get(r.b);
  if (!la || !lb) return null;
  const j = join(la, lb);
  if (j.x.length < 21) return null;
  return { dates: j.dates, z: j.x.map((v, i) => (v - r.alpha - r.beta * j.y[i]) / r.sd), a: j.x.map(Math.exp), b: j.y.map(Math.exp) };
}

const gapPct = (r: Pick<FoFit, "sd">, z: number) => (Math.exp(z * r.sd) - 1) * 100;
function moveOf(z: number, before: number): FoMove {
  const d = Math.abs(z) - Math.abs(before);
  return d > FO.MOVE_Z ? "WIDENING" : d < -FO.MOVE_Z ? "CLOSING" : "STEADY";
}

/** One symbol's last trade: price, time in epoch seconds, previous close. */
export type FoQuote = [price: number, epoch: number, prev: number | null];
export interface FoQuotes { quotes: Record<string, FoQuote>; open: boolean; at: number | null }

/** The gap implied by two prices, in Z. */
export const zAt = (r: FoFit, a: number, b: number): number => (Math.log(a) - r.alpha - r.beta * Math.log(b)) / r.sd;

/** Put two live prices through the same fit. `today` is the gap's change since the previous close. */
export function liveMovement(r: FoFit, m: FoMovement, qa?: FoQuote, qb?: FoQuote): FoMovement & { today: number | null } {
  if (!qa || !qb) return { ...m, today: m.gap1 };
  const day = (q: FoQuote) => (q[2] ? (q[0] / q[2] - 1) * 100 : null);
  const z = zAt(r, qa[0], qb[0]), gap = gapPct(r, z);
  return {
    ...m, priceA: qa[0], priceB: qb[0], dayA: day(qa), dayB: day(qb), z, gap,
    today: qa[2] && qb[2] ? gap - gapPct(r, zAt(r, qa[2], qb[2])) : null,
    move: m.z5 === null ? m.move : moveOf(z, m.z5),
  };
}

/** Today minute by minute: each price against its previous close, and the gap, all in percent. */
export interface FoIntraday { time: number[]; a: number[]; b: number[]; gap: number[] }

export function movementOf(r: FoFit, book: LogBook): FoMovement | null {
  const s = pairSeries(r, book);
  if (!s) return null;
  const n = s.z.length - 1;
  const pct = (v: number[]) => (v[n] / v[n - 1] - 1) * 100;
  const gapAt = (z: number) => gapPct(r, z);
  const gap = gapAt(s.z[n]);
  const z5 = s.z[n - 5];
  return {
    date: s.dates[n], priceA: s.a[n], priceB: s.b[n], dayA: pct(s.a), dayB: pct(s.b),
    gap, gap1: gap - gapAt(s.z[n - 1]), gap5: gap - gapAt(z5), gap20: gap - gapAt(s.z[n - 20]),
    z: s.z[n], z5, move: moveOf(s.z[n], z5),
    tail: s.z.slice(-60).map((v) => Math.round(v * 100) / 100),
  };
}

/** A tested pair with its current movement, as the desk receives it. */
export type FoRow = FoPair & { mv: FoMovement | null };

/** The two sides of a gap, if it closes: the leg that ran ahead falls back, the other catches up. */
export const gapSides = (r: FoRow): { ahead: string; behind: string } | null => (!r.mv || r.mv.z === 0 ? null : r.mv.z > 0 ? { ahead: r.la, behind: r.lb } : { ahead: r.lb, behind: r.la });

/**
 * How acting on every stretched gap would have gone. Pairs were chosen every 63
 * sessions from earlier prices only, taken when |Z| first passed 2, and left at
 * |Z| 0.5 or after 20 sessions. Share prices, before costs; option prices are
 * not in it. Worked out once on closes to 24 Dec 2026: re-run it if the rules in
 * FO change.
 */
export const FO_RECORD = { from: "JAN 2024", to: "DEC 2026", signals: 1238, won: 50, aheadFell: 46, behindRose: 51, closed: 14, average: -0.1, hold: 20 } as const;

/** The row in words, so the figures need no decoding. */
export function pairStory(r: FoRow): string {
  const m = r.mv;
  if (!m) return "NO MATCHING PRICES FOR BOTH TICKERS.";
  const side = Math.abs(m.gap) < 0.05 ? `${r.la} IS AT ITS USUAL LEVEL AGAINST ${r.lb}.` : `${r.la} IS ${Math.abs(m.gap).toFixed(1)}% ${m.gap > 0 ? "ABOVE" : "BELOW"} ITS USUAL LEVEL AGAINST ${r.lb}.`;
  const move = m.move === "STEADY" ? "THE GAP HAS BARELY MOVED IN 5 SESSIONS." : `THE GAP HAS BEEN ${m.move} OVER 5 SESSIONS.`;
  const close = r.tier === "NONE" ? `NOT ON THE VALID LIST: ${r.why}.` : `OVER THE 2 YEARS IT WAS FITTED TO, HALF A GAP CLOSED IN ABOUT ${Math.round(r.halfLife)} SESSIONS.`;
  return `${side} ${move} ${close}`;
}
