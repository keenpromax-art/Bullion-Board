// Builds the daily full-NSE screener snapshot. Server-side only.
//
// Yahoo's screener feed carries nearly every column, 250 companies a page.
// Debt-to-equity is only a filter there, so it is read as bands. RSI comes
// from Yahoo's batched closes. NSE's own list decides what counts as listed.

import { promises as fs } from "fs";
import path from "path";
import { rsi } from "./indicators";
import { nseListings } from "./nserss";
import type { ScreenRow, ScreenSnapshot } from "./screen";
import { screenerPage, SECTORS } from "./universe";
import { yahooCrumb, yahooFetch } from "./yahoo";

const FILE = path.join(process.cwd(), "data", "nse-screen.json");
const PAGE = 250;
const DE_BANDS: Array<[number, number | null]> = [[0, 0.1], [0.1, 0.25], [0.25, 0.5], [0.5, 1], [1, 2], [2, null]];

type Op = { operator: string; operands: unknown[] };
const eq = (k: string, v: string): Op => ({ operator: "eq", operands: [k, v] });

async function pool<T>(arr: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, arr.length) }, async () => { while (i < arr.length) await fn(arr[i++]); }));
}

async function sweep(crumb: string, extra: Op[]): Promise<any[]> {
  const body = (offset: number) => ({
    query: { operator: "AND", operands: [eq("region", "in"), eq("exchange", "NSI"), ...extra] },
    offset, size: PAGE, sortField: "ticker", sortType: "ASC", quoteType: "EQUITY",
  });
  const first = await screenerPage(crumb, body(0));
  if (!first) throw new Error("YAHOO SCREENER GAVE NO ANSWER");
  const out: any[] = [...(first.quotes ?? [])];
  const offsets = Array.from({ length: Math.max(0, Math.ceil((first.total ?? 0) / PAGE) - 1) }, (_, i) => (i + 1) * PAGE);
  await pool(offsets, 3, async (o) => { out.push(...((await screenerPage(crumb, body(o)))?.quotes ?? [])); });
  return out;
}

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const round = (v: number | null, d = 2): number | null => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Twenty symbols a call is the most this feed takes. */
async function rsiBatch(symbols: string[], into: Map<string, number>): Promise<void> {
  const r = await yahooFetch(`/v7/finance/spark?symbols=${symbols.map(encodeURIComponent).join(",")}&range=6mo&interval=1d`, undefined, 1);
  for (const s of (await r.json())?.spark?.result ?? []) {
    const closes: number[] = (s.response?.[0]?.indicators?.quote?.[0]?.close ?? []).filter((v: unknown) => typeof v === "number");
    const v = closes.length > 30 ? rsi(closes, 14)[closes.length - 1] : null;
    if (typeof v === "number" && isFinite(v)) into.set(s.symbol, v);
  }
}

async function build(): Promise<ScreenSnapshot> {
  const listed = (await nseListings()).map((l) => `${l.symbol}.NS`);
  const want = new Set(listed);
  const crumb = await yahooCrumb(true);
  const gaps: string[] = [];
  const quotes = new Map<string, any>();
  const sector = new Map<string, string>();
  const band = new Map<string, [number, number | null]>();
  let sectorMiss = 0, bandMiss = 0;

  for (const q of await sweep(crumb, [])) if (want.has(q.symbol)) quotes.set(q.symbol, q);
  if (quotes.size < 500) throw new Error("YAHOO SCREENER CAME BACK SHORT");

  await Promise.all([
    pool(SECTORS, 2, async (s) => {
      try { for (const q of await sweep(crumb, [eq("sector", s)])) sector.set(q.symbol, s.toUpperCase()); } catch { sectorMiss++; }
    }),
    pool(DE_BANDS, 2, async ([lo, hi]) => {
      const k = "totaldebtequity.lasttwelvemonths"; // percent in this feed
      const ops: Op[] = [{ operator: "gte", operands: [k, lo * 100] }];
      if (hi !== null) ops.push({ operator: "lt", operands: [k, hi * 100] });
      try { for (const q of await sweep(crumb, ops)) band.set(q.symbol, [lo, hi]); } catch { bandMiss++; }
    }),
  ]);

  const syms = [...quotes.keys()], rsis = new Map<string, number>();
  const batches = Array.from({ length: Math.ceil(syms.length / 20) }, (_, i) => syms.slice(i * 20, i * 20 + 20));
  let rsiMiss = 0;
  await pool(batches, 4, async (b) => { try { await rsiBatch(b, rsis); } catch { rsiMiss += b.length; } });

  if (sectorMiss) gaps.push(`${sectorMiss} SECTORS DID NOT ANSWER`);
  if (bandMiss) gaps.push(`${bandMiss} DEBT BANDS DID NOT ANSWER`);
  if (rsiMiss) gaps.push(`RSI MISSING FOR ${rsiMiss}`);

  const rows = [...quotes.values()].map((q): ScreenRow => {
    const eps = num(q.epsTrailingTwelveMonths), bv = num(q.bookValue), mc = num(q.marketCap);
    const avg = num(q.averageDailyVolume3Month), vol = num(q.regularMarketVolume);
    // A foreign reporting currency makes book value and EPS wrong against an INR price.
    const inr = !q.financialCurrency || q.financialCurrency === "INR";
    const pct = (v: unknown) => { const x = num(v); return x === null ? null : round(x * 100, 1); };
    const b = band.get(q.symbol);
    return {
      symbol: q.symbol, name: String(q.longName ?? q.shortName ?? q.symbol), sector: sector.get(q.symbol) ?? "",
      price: num(q.regularMarketPrice), chg: round(num(q.regularMarketChangePercent)), mcap: mc === null ? null : Math.round(mc / 1e7),
      pe: inr ? round(num(q.trailingPE), 1) : null, pb: inr ? round(num(q.priceToBook)) : null, dy: round(num(q.dividendYield)),
      roe: inr && eps !== null && bv !== null && bv > 0 ? round((eps / bv) * 100, 1) : null,
      deLo: b ? b[0] : null, deHi: b ? b[1] : null,
      y1: round(num(q.fiftyTwoWeekChangePercent), 1), offHi: pct(q.fiftyTwoWeekHighChangePercent), offLo: pct(q.fiftyTwoWeekLowChangePercent),
      rsi: round(rsis.get(q.symbol) ?? null, 0), volx: avg && vol !== null ? round(vol / avg, 1) : null,
      vs50: pct(q.fiftyDayAverageChangePercent), vs200: pct(q.twoHundredDayAverageChangePercent),
    };
  });
  return { builtAt: new Date().toISOString(), rows, listed: listed.length, unquoted: listed.length - rows.length, gaps };
}

let snap: ScreenSnapshot | null = null;
let building: Promise<ScreenSnapshot> | null = null;

/** One build per NSE close: due once 16:00 IST has passed since the last one. */
function due(s: ScreenSnapshot): boolean {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  let cut = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 10, 30); // 16:00 IST
  if (cut > Date.now()) cut -= 86_400_000;
  return Date.parse(s.builtAt) < cut;
}

function rebuild(): Promise<ScreenSnapshot> {
  return (building ??= build().then(async (s) => {
    snap = s;
    try { await fs.mkdir(path.dirname(FILE), { recursive: true }); await fs.writeFile(FILE, JSON.stringify(s), "utf8"); } catch { /* read-only host */ }
    return s;
  }).finally(() => { building = null; }));
}

/** An old snapshot is served at once while the new one builds behind it. */
export async function screenSnapshot(): Promise<{ snap: ScreenSnapshot; refreshing: boolean }> {
  if (!snap) {
    try { const s = JSON.parse(await fs.readFile(FILE, "utf8")); if (Array.isArray(s?.rows) && s.rows.length) snap = s; } catch { /* first run */ }
  }
  if (!snap) return { snap: await rebuild(), refreshing: false };
  if (!due(snap)) return { snap, refreshing: false };
  rebuild().catch(() => undefined);
  return { snap, refreshing: true };
}
