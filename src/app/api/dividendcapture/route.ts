import { NextRequest, NextResponse } from "next/server";
import { normalizeTicker } from "@/lib/utils";
import { yahooFetch, yahooHeaders } from "@/lib/yahoo";

const HOLDING_PERIODS: { label: string; months: number }[] = [
  { label: "3M", months: 3 },
  { label: "6M", months: 6 },
  { label: "1Y", months: 12 },
  { label: "2Y", months: 24 },
  { label: "5Y", months: 60 },
  { label: "10Y", months: 120 },
];
const ENTRY_OFFSETS = [1, 2, 3];
const MAX_SANE_YIELD = 0.5;

function lowerBound(arr: string[], target: string): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < target) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function addMonths(iso: string, months: number): string {
  const d = new Date(iso + "T00:00:00Z");
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  const nd = new Date(Date.UTC(ny, nm, d.getUTCDate()));
  // if day overflowed, roll back to last day of target month
  if (nd.getUTCMonth() !== nm) {
    nd.setUTCDate(0);
  }
  return nd.toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = normalizeTicker(sp.get("symbol") || "RELIANCE.NS");
  const lookback = Math.max(1, Math.min(15, parseInt(sp.get("lookback") || "10", 10)));
  try {
    const url = `/v8/finance/chart/${encodeURIComponent(symbol)}?range=max&interval=1d&events=div%7Csplit`;
    const r = await yahooFetch(url, { headers: yahooHeaders(), next: { revalidate: 3600 } } as any);
    if (!r.ok) throw new Error(`chart ${r.status}`);
    const j = await r.json();
    const res = j?.chart?.result?.[0];
    if (!res) throw new Error("no data");
    const ts: number[] = res.timestamp ?? [];
    const q = res.indicators?.quote?.[0] ?? {};
    const closesArr = q.close ?? [];
    const dates: string[] = [];
    const closes: number[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = closesArr[i];
      if (c === null || c === undefined || !isFinite(c)) continue;
      dates.push(new Date(ts[i] * 1000).toISOString().slice(0, 10));
      closes.push(Number(c));
    }
    const n = dates.length;
    if (n < 30) return NextResponse.json({ error: "Insufficient history", symbol }, { status: 502 });

    const divEvents = Object.values((res?.events?.dividends ?? {}) as Record<string, any>)
      .map((d) => ({ date: new Date(d.date * 1000).toISOString().slice(0, 10), amount: Number(d.amount) || 0 }))
      .filter((d) => d.amount > 0)
      .sort((a, b) => (a.date < b.date ? -1 : 1));

    // map ex-date to trading index (lower bound)
    const divPos: number[] = [];
    const divAmt: number[] = [];
    const divDates: string[] = [];
    for (const d of divEvents) {
      const p = lowerBound(dates, d.date);
      if (p >= n) continue;
      // ensure the position points at the first trading day on/after ex-date;
      // if exact match not present, p is next trading day — acceptable.
      divPos.push(p);
      divAmt.push(d.amount);
      divDates.push(d.date);
    }

    // daily dividend array aligned to trading days
    const daily = new Array(n).fill(0);
    for (let i = 0; i < divPos.length; i++) daily[divPos[i]] += divAmt[i];
    const cumDiv = new Array(n).fill(0);
    let acc = 0;
    for (let i = 0; i < n; i++) { acc += daily[i]; cumDiv[i] = acc; }

    const today = new Date();
    const eventStart = new Date(today);
    eventStart.setFullYear(eventStart.getFullYear() - lookback);
    const eventStartIso = eventStart.toISOString().slice(0, 10);
    const lastDate = dates[n - 1];

    const rows: any[] = [];
    for (let di = 0; di < divPos.length; di++) {
      const exPos = divPos[di];
      const exDate = divDates[di];
      if (exDate < eventStartIso) continue;
      const dps = divAmt[di];
      const entryPriceAtEx = closes[exPos];
      if (entryPriceAtEx <= 0) continue;
      if (dps / entryPriceAtEx > MAX_SANE_YIELD) continue;

      for (const k of ENTRY_OFFSETS) {
        const ei = exPos - k;
        if (ei < 0) continue;
        const entryDate = dates[ei];
        const entryPrice = closes[ei];

        for (const hp of HOLDING_PERIODS) {
          const target = addMonths(entryDate, hp.months);
          const finished = target <= lastDate;
          const xi = finished ? (lowerBound(dates, target) - 1 >= ei ? lowerBound(dates, target) - 1 : ei) : (n - 1);
          // adjust xi: lowerBound returns first date >= target; we want last <= target
          let xi2 = lowerBound(dates, target) - 1;
          if (xi2 < ei) xi2 = ei;
          if (xi2 >= n) xi2 = n - 1;

          const row: any = {
            ticker: symbol,
            exDividendDate: exDate,
            triggerDividend: Math.round(dps * 10000) / 10000,
            triggerYieldPct: Math.round((dps / entryPrice) * 10000) / 100,
            exYear: Number(exDate.slice(0, 4)),
            entryYear: Number(entryDate.slice(0, 4)),
            entryQuarter: `${entryDate.slice(0, 4)}-Q${Math.ceil((Number(entryDate.slice(5, 7)) / 3))}`,
            entryMonth: Number(entryDate.slice(5, 7)),
            holdingMonths: hp.months,
            entryDaysBeforeEx: k,
            entryDate,
            entryPrice: Math.round(entryPrice * 10000) / 10000,
            holdingPeriod: hp.label,
            targetExitDate: target,
            holdingCompleted: false,
            exitDate: null,
            exitPrice: null,
            capitalAppreciationPct: null,
            dividendsThrough: null,
            cumulativeDividends: null,
            dividendYieldOnCostPct: null,
            totalReturnPct: null,
            winFlag: null,
            livePrice: null,
            livePriceDate: null,
            liveCapitalAppreciationPct: null,
            liveTotalReturnPct: null,
          };

          if (xi2 > ei) {
            const divsInWindow = cumDiv[xi2] - cumDiv[ei];
            const dy = (divsInWindow / entryPrice) * 100;
            row.dividendsThrough = dates[xi2];
            row.cumulativeDividends = Math.round(divsInWindow * 10000) / 10000;
            row.dividendYieldOnCostPct = Math.round(dy * 100) / 100;
            if (finished) {
              const exitPrice = closes[xi2];
              const cap = (exitPrice / entryPrice - 1) * 100;
              row.holdingCompleted = true;
              row.exitDate = dates[xi2];
              row.exitPrice = Math.round(exitPrice * 10000) / 10000;
              row.capitalAppreciationPct = Math.round(cap * 100) / 100;
              row.totalReturnPct = Math.round((cap + dy) * 100) / 100;
              row.winFlag = cap + dy > 0 ? 1 : 0;
            } else {
              const livePrice = closes[n - 1];
              const liveCap = (livePrice / entryPrice - 1) * 100;
              row.livePrice = Math.round(livePrice * 10000) / 10000;
              row.livePriceDate = dates[n - 1];
              row.liveCapitalAppreciationPct = Math.round(liveCap * 100) / 100;
              row.liveTotalReturnPct = Math.round((liveCap + dy) * 100) / 100;
            }
          }
          rows.push(row);
        }
      }
    }

    // summary aggregation (completed only)
    const groups = new Map<string, number[]>();
    for (const r of rows) {
      if (!r.holdingCompleted) continue;
      const key = `${r.holdingPeriod}|${r.entryDaysBeforeEx}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(r.totalReturnPct);
    }
    // richer summary
    function summarize(list: any[], hp: string, k: number) {
      const sel = list.filter((r) => r.holdingPeriod === hp && r.entryDaysBeforeEx === k && r.holdingCompleted);
      if (!sel.length) return null;
      const caps = sel.map((r) => r.capitalAppreciationPct);
      const dys = sel.map((r) => r.dividendYieldOnCostPct);
      const totes = sel.map((r) => r.totalReturnPct);
      const sorted = [...totes].sort((a, b) => a - b);
      const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      return {
        holdingPeriod: hp,
        entryDaysBeforeEx: k,
        scenarios: sel.length,
        avgCapitalPct: Math.round((caps.reduce((a, b) => a + b, 0) / caps.length) * 100) / 100,
        avgDividendPct: Math.round((dys.reduce((a, b) => a + b, 0) / dys.length) * 100) / 100,
        avgTotalPct: Math.round((totes.reduce((a, b) => a + b, 0) / totes.length) * 100) / 100,
        medianTotalPct: Math.round(median * 100) / 100,
        minTotalPct: Math.round(Math.min(...totes) * 100) / 100,
        maxTotalPct: Math.round(Math.max(...totes) * 100) / 100,
        winRatePct: Math.round((sel.filter((r) => r.winFlag === 1).length / sel.length) * 10000) / 100,
      };
    }
    const summary: any[] = [];
    for (const hp of HOLDING_PERIODS) {
      for (const k of ENTRY_OFFSETS) {
        const s = summarize(rows, hp.label, k);
        if (s) summary.push(s);
      }
    }

    // by year (median total for 1Y ref or each)
    const byYearMap = new Map<string, number[]>();
    for (const r of rows) {
      if (!r.holdingCompleted) continue;
      const key = `${r.entryYear}|${r.holdingPeriod}|${r.entryDaysBeforeEx}`;
      if (!byYearMap.has(key)) byYearMap.set(key, []);
      byYearMap.get(key)!.push(r.totalReturnPct);
    }
    const byYear = [...byYearMap.entries()].map(([key, vals]) => {
      const [yr, hp, k] = key.split("|");
      const sorted = [...vals].sort((a, b) => a - b);
      const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      return {
        entryYear: Number(yr),
        holdingPeriod: hp,
        entryDaysBeforeEx: Number(k),
        scenarios: vals.length,
        medianTotalPct: Math.round(median * 100) / 100,
        avgTotalPct: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100,
      };
    }).sort((a, b) => a.entryYear - b.entryYear);

    const nTrades = new Set(rows.map((r) => `${r.exDividendDate}|${r.entryDaysBeforeEx}`)).size;

    return NextResponse.json({
      symbol,
      lookbackYears: lookback,
      latestPriceDate: lastDate,
      dividendCount: divEvents.length,
      tradeCount: nTrades,
      scenarioCount: rows.length,
      completedCount: rows.filter((r) => r.holdingCompleted).length,
      liveCount: rows.filter((r) => !r.holdingCompleted).length,
      summary,
      byYear,
      events: rows.slice(0, 500),
    });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "dividend capture failed", symbol }, { status: 502 });
  }
}
