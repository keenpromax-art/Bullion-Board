import { NextRequest, NextResponse } from "next/server";
import { yahooFetch } from "@/lib/yahoo";
import {
  DAY_GATE, DAY_MODEL, DECISION_MIN, EGAP_MIN, FLAT_BAND_PCT, GAP_BANDS, GAP_INTERCEPT, MODEL_PROVENANCE,
  NIFTY_CLOSE_HHMM, OPENING_TARGETS, PRE_OPEN_LEGS, RIDGE_LAMBDAS,
  buildDayScore, buildLegVote, buildScore, buildSeries, fitDayModel, linfit, normCdf, gradePrediction, gapBandByKey,
  istDateFromUnix, istUnix, pctChange, round2, round3, settledClose, shouldBeLive, signRidgeFit,
  sinceCloseMove, vixRegime,
} from "@/lib/opening";
import type { Bar, DayModel, LegVote, Outcome, PriorIndex, Regime, Verdict } from "@/lib/opening";

// Zero-lookahead audit of the LIVE model — and of the one it replaced.
//
// This route is not a second model. It rebuilds the engine in
// /api/opening/route.ts session by session, from the same PRE_OPEN_LEGS, the
// same `sinceCloseMove` reading and the same `buildScore`, and publishes what
// it measures. Three things make the number trustworthy:
//
//   1. ZERO LOOKAHEAD. Each leg is read from the last 1h bar that had fully
//      settled by 09:00 IST on the session date, against the last 1h bar
//      settled by Nifty's 15:30 IST close on the session before. Yahoo stamps
//      a bar at its start, so a bar is only readable an hour after its stamp.
//
//   2. THE TARGET IS THE GAP. An "opening" desk predicts the open vs the prior
//      close, so that is what is graded. The close-to-close day return is
//      reported alongside as a secondary, never substituted for the target.
//
//   3. NOTHING LEAVES THE DENOMINATOR, AND THE BENCHMARKS ARE LIKE-FOR-LIKE.
//      Every session with a usable gap counts, including FLAT verdicts that
//      missed. The directional headline is struck against the best single
//      always-call on exactly the sessions the model called; and the PREVIOUS
//      ENGINE is rebuilt on exactly the same sessions, so "better than before"
//      is a measurement on this page rather than a claim in a commit message.
//
// WALK-FORWARD, NOT IN-SAMPLE. The betas are re-fitted every 20 sessions on
// strictly earlier sessions only, and each block is scored before the model has
// seen it. The in-sample numbers are published too, explicitly labelled.
//
// HONEST LIMITS, stated on the payload and rendered on the desk:
//   - The rebuild reads settled 1h bars, so a 24h leg is up to 60 min older at
//     09:00 than the live tick the desk reads. Live is, if anything, better
//     informed than what is graded here.
//   - Breadth has no clean historical snapshot at 09:00 IST, so it is NOT in
//     the model. Only the separately labelled CONFIRM model uses it.
//   - Yahoo serves ~730 days of 1h history, which caps the sample.

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);

// Warm-up before the first scored block, in sessions: a full year, so every
// fold fits ten betas and two residual bands on enough data to be stable.
const WARMUP = 240;
const BLOCK = 20;

interface HourBar { ts: number; close: number }

interface Series2 { bars: Bar[]; rets: Map<string, number>; prior: PriorIndex }

/**
 * Yahoo stamps the newest daily bar with a NULL close for cash indices and
 * back-fills the real close hours later — the 3y series lags the 1d series, and
 * `?range=1d` is the only shape that carries it. The previous build skipped
 * every null-close bar, which deleted the most recent session from the
 * rebuild: the scorecard's last row was always yesterday, the headline
 * denominators were one short, and nothing on the desk said why.
 *
 * `meta.regularMarketPrice` is that same session's close, but it is also the
 * LIVE TICK while the session is still running, so it is admitted only when the
 * session is provably OVER. The test is the current trading period: if it has
 * already opened, the print belongs to the session now forming and is a live
 * price, not a close — that bar stays dropped and today is left ungraded, which
 * is the honest state at 11:00 IST. Once the period has rolled forward, the
 * print is the settled close of the bar being repaired. The IST date must also
 * match, or it is a different session and is refused.
 */
interface YahooMeta {
  regularMarketPrice?: number | null;
  regularMarketTime?: number | null;
  regularMarketDayHigh?: number | null;
  regularMarketDayLow?: number | null;
  currentTradingPeriod?: { regular?: { start?: number | null; end?: number | null } } | null;
}

function settleLastBar(bars: Bar[], meta: YahooMeta | undefined | null): void {
  const last = bars[bars.length - 1];
  if (!last || last.close !== null) return;
  const px = num(meta?.regularMarketPrice);
  const at = num(meta?.regularMarketTime);
  const periodStart = num(meta?.currentTradingPeriod?.regular?.start);
  if (px === null || at === null) return;
  // The session this print belongs to must have been superseded by a new one.
  if (periodStart !== null && periodStart <= at) return;
  if (istDateFromUnix(at) !== last.date) return;
  last.close = px;
  if (last.high === null || last.high === undefined) last.high = num(meta?.regularMarketDayHigh) ?? px;
  if (last.low === null || last.low === undefined) last.low = num(meta?.regularMarketDayLow) ?? px;
}

async function dailySeries(symbol: string, years = 3): Promise<Series2 | null> {
  try {
    const r = await yahooFetch(
      `/v8/finance/chart/${encodeURIComponent(symbol)}?range=${years}y&interval=1d`,
      { next: { revalidate: 3600 } }
    );
    const j = await r.json();
    const res = j?.chart?.result?.[0];
    const ts: number[] = res?.timestamp ?? [];
    const q = res?.indicators?.quote?.[0] ?? {};
    const bars: Bar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const close = num(q.close?.[i]);
      // Keep a bar whose open survived even if its close has not been settled
      // yet: the GAP (open vs prior close) is knowable from 09:15 and is what
      // this desk grades. The day return simply renders "—" until the close
      // lands, instead of the whole session vanishing from the log.
      const open = num(q.open?.[i]);
      if (close === null && open === null) continue;
      bars.push({
        date: istDateFromUnix(ts[i]),
        close,
        open,
        high: num(q.high?.[i]),
        low: num(q.low?.[i]),
      });
    }
    settleLastBar(bars, res?.meta);
    return buildSeries(bars);
  } catch {
    return null;
  }
}

/** ~2y of hourly bars. Yahoo caps 1h history at 730 days. */
async function hourlySeries(symbol: string): Promise<HourBar[] | null> {
  try {
    const r = await yahooFetch(
      `/v8/finance/chart/${encodeURIComponent(symbol)}?range=730d&interval=1h`,
      { next: { revalidate: 3600 } }
    );
    const j = await r.json();
    const res = j?.chart?.result?.[0];
    const ts: number[] = res?.timestamp ?? [];
    const c = res?.indicators?.quote?.[0]?.close ?? [];
    const out: HourBar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const close = c[i];
      if (close === null || close === undefined || !isFinite(close)) continue;
      out.push({ ts: ts[i], close });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}


// ---- the PREVIOUS engine, rebuilt for comparison only -----------------------
// What the desk published before the since-close engine: fifteen legs, each read
// against its OWN previous daily close, turned into a deadbanded tanh vote,
// weight-averaged into an edge, and mapped to a gap through a per-regime band.
// It is never served live. It is here so every rebuild grades the new engine
// against the old one on the same sessions.
interface LegacyLeg {
  key: string; symbol: string; w: number; scale: number; dead: number;
  invert: boolean; plaus: number;
  /** LIVE: 1h bar settled by 09:00 vs prior daily close. CC: prior daily close-to-close. */
  read: "LIVE" | "CC";
}
const LEGACY_LEGS: LegacyLeg[] = [
  { key: "ES", symbol: "ES=F", w: 0.118, scale: 0.45, dead: 0.10, invert: false, plaus: 9, read: "LIVE" },
  { key: "NQ", symbol: "NQ=F", w: 0.099, scale: 0.60, dead: 0.12, invert: false, plaus: 12, read: "LIVE" },
  { key: "YM", symbol: "YM=F", w: 0.116, scale: 0.40, dead: 0.10, invert: false, plaus: 9, read: "LIVE" },
  { key: "N225", symbol: "^N225", w: 0.074, scale: 0.80, dead: 0.25, invert: false, plaus: 9, read: "LIVE" },
  { key: "HSI", symbol: "^HSI", w: 0.075, scale: 0.90, dead: 0.30, invert: false, plaus: 12, read: "LIVE" },
  { key: "STI", symbol: "^STI", w: 0.052, scale: 0.50, dead: 0.20, invert: false, plaus: 6, read: "LIVE" },
  { key: "SPX", symbol: "^GSPC", w: 0.061, scale: 0.70, dead: 0.25, invert: false, plaus: 12, read: "CC" },
  { key: "NDX", symbol: "^IXIC", w: 0.052, scale: 0.90, dead: 0.30, invert: false, plaus: 12, read: "CC" },
  { key: "DJI", symbol: "^DJI", w: 0.071, scale: 0.50, dead: 0.20, invert: false, plaus: 12, read: "CC" },
  { key: "USDINR", symbol: "INR=X", w: 0.060, scale: 0.25, dead: 0.08, invert: true, plaus: 3, read: "LIVE" },
  { key: "CRUDE", symbol: "CL=F", w: 0.049, scale: 2.50, dead: 0.90, invert: true, plaus: 12, read: "LIVE" },
  { key: "GOLD", symbol: "GC=F", w: 0.054, scale: 1.00, dead: 0.40, invert: false, plaus: 8, read: "LIVE" },
  { key: "DXY", symbol: "DX-Y.NYB", w: 0.056, scale: 0.40, dead: 0.12, invert: true, plaus: 3, read: "LIVE" },
  { key: "UST10Y", symbol: "^TNX", w: 0.014, scale: 1.60, dead: 0.60, invert: true, plaus: 6, read: "CC" },
  { key: "USVIX", symbol: "^VIX", w: 0.047, scale: 9.00, dead: 3.00, invert: true, plaus: 60, read: "CC" },
];
/** The previous engine's per-regime gap bands and publish gate. */
const LEGACY_BANDS = { CALM: { a: 0.03, b: 0.43, sd: 0.36 }, REST: { a: 0.04, b: 0.59, sd: 0.49 } };
const LEGACY_GATE = 0.25;

function legacyForecast(
  date: string,
  daily: Array<Series2 | null>,
  hourly: Array<HourBar[] | null>,
  regime: Regime | null
): { egap: number | null; probUp: number | null } {
  const T = istUnix(date, DECISION_HHMM);
  let num_ = 0, den = 0;
  LEGACY_LEGS.forEach((l, k) => {
    const d = daily[k];
    if (!d) return;
    const pi = d.prior.floorIndex(date);
    if (pi < 0) return;
    let chg: number | null = null;
    if (l.read === "LIVE" && hourly[k]) {
      const now = settledClose(hourly[k]!, T);
      chg = now ? pctChange(now.close, d.bars[pi]!.close) : null;
    } else {
      chg = d.rets.get(d.bars[pi]!.date) ?? null;
    }
    if (chg === null || Math.abs(chg) > l.plaus) return;
    const s = l.invert ? -chg : chg;
    const a = Math.abs(s);
    const v = a <= l.dead ? 0 : Math.sign(s) * Math.tanh((a - l.dead) / Math.max(l.scale - l.dead, 1e-6));
    num_ += l.w * v; den += l.w;
  });
  if (den <= 0) return { egap: null, probUp: null };
  const b = regime === "CALM" ? LEGACY_BANDS.CALM : LEGACY_BANDS.REST;
  const egap = b.a + b.b * (num_ / den);
  return { egap, probUp: normCdf(egap / b.sd) };
}

const DECISION_HHMM = `${String(Math.floor(DECISION_MIN / 60)).padStart(2, "0")}:${String(DECISION_MIN % 60).padStart(2, "0")}`;

const hitPct = (xs: number[]) => (xs.length ? round2((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) : null);
const avg = (xs: number[]) => (xs.length ? round3(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

interface Row {
  date: string; edge: number | null; egap: number | null; coverage: number; staleShare: number; verdict: Verdict;
  regime: Regime | null; conflict: boolean;
  /** P(the verdict is graded a hit), as the desk would have printed it. */
  confidence: number; probUp: number | null;
  gapPct: number | null; dayPct: number | null;
  gapOutcome: Outcome; dayOutcome: Outcome;
  /** The day model: expected close vs prior close, P(close up), its verdict and P(hit). */
  dexp?: number | null; dprob?: number | null; dverdict?: Verdict; dconf?: number;
}

/** Directional verdict from a forecast at a gate, in forecast percent. */
const callAt = (egap: number | null, gate: number): Verdict =>
  egap === null ? "NO_DATA" : Math.abs(egap) >= gate ? (egap > 0 ? "GREEN" : "RED") : "FLAT";

/** The like-for-like headline. Model and benchmark on the SAME sessions. */
function headline(rows: Row[]) {
  const graded = rows.filter((r) => r.gapOutcome !== "NO_DATA");
  const dirCall = graded.filter((r) => r.verdict === "GREEN" || r.verdict === "RED");
  const dirSet = dirCall.filter((r) => Math.abs(r.gapPct ?? 0) > FLAT_BAND_PCT);
  const up = dirSet.filter((r) => (r.gapPct ?? 0) > 0).length;
  const dn = dirSet.length - up;
  const agree = dirSet.filter((r) => (r.gapPct ?? 0) > 0 === (r.verdict === "GREEN")).length;
  const g = dirCall.filter((r) => r.verdict === "GREEN").map((r) => r.gapPct).filter((v): v is number => v !== null);
  const rd = dirCall.filter((r) => r.verdict === "RED").map((r) => r.gapPct).filter((v): v is number => v !== null);
  const flat = graded.filter((r) => r.verdict === "FLAT");
  const sd = (a: number[]) => (a.length > 2 ? Math.sqrt(a.reduce((s, v) => s + (v - avg(a)!) ** 2, 0) / (a.length - 1)) : null);
  const greenMean = avg(g), redMean = avg(rd);
  const spreadT = (() => {
    const s1 = sd(g), s2 = sd(rd);
    if (s1 === null || s2 === null || greenMean === null || redMean === null) return null;
    const den = Math.sqrt((s1 * s1) / g.length + (s2 * s2) / rd.length);
    return den > 0 ? round2((greenMean - redMean) / den) : null;
  })();
  /**
   * PRECISION — the share of the total |gap| the model selected that it called
   * in the right direction. Comparable across gates with different call counts.
   */
  const picked = dirCall.reduce((s, r) => s + Math.abs(r.gapPct ?? 0), 0);
  const right = dirCall.filter((r) => (r.gapPct ?? 0) > 0 === (r.verdict === "GREEN")).reduce((s, r) => s + Math.abs(r.gapPct ?? 0), 0);
  const pts = rows.filter((r) => r.egap !== null && r.gapPct !== null);
  const fit = linfit(pts.map((r) => r.egap as number), pts.map((r) => r.gapPct as number));
  return {
    graded: graded.length,
    dirCalls: dirCall.length,
    dirN: dirSet.length,
    dirSignPct: dirSet.length ? round2((agree / dirSet.length) * 100) : null,
    dirBasePct: dirSet.length ? round2((Math.max(up, dn) / dirSet.length) * 100) : null,
    greenMean, redMean,
    spreadPct: greenMean !== null && redMean !== null ? round3(greenMean - redMean) : null,
    spreadT,
    precisionPct: picked > 0 ? round2((right / picked) * 100) : null,
    flatCalls: flat.length,
    flatHitPct: flat.length ? round2((flat.filter((x) => Math.abs(x.gapPct ?? 0) <= FLAT_BAND_PCT).length / flat.length) * 100) : null,
    /** Realised gap per 1% of forecast gap. 1.0 = the forecast is the right size. */
    slope: fit ? round3(fit.b) : null,
    /** Correlation of the forecast gap with the realised gap. */
    corr: fit ? round3(fit.r) : null,
  };
}

/** Brier score on P(gap up). Lower is better; 0.25 = a coin. */
function brier(rows: Row[]): number | null {
  const ps = rows.filter((r) => r.probUp !== null && r.gapPct !== null);
  if (ps.length < 20) return null;
  return round3(ps.reduce((a, r) => a + ((r.probUp as number) - ((r.gapPct as number) > 0 ? 1 : 0)) ** 2, 0) / ps.length);
}

/** RMSE of the forecast vs the unconditional mean gap of the same rows. */
function rmse(rows: Row[]) {
  const ps = rows.filter((r) => r.egap !== null && r.gapPct !== null);
  if (!ps.length) return { rmseModel: null, rmseBase: null, rmseGainPct: null };
  const m = ps.reduce((a, r) => a + (r.gapPct as number), 0) / ps.length;
  const model = Math.sqrt(ps.reduce((a, r) => a + ((r.egap as number) - (r.gapPct as number)) ** 2, 0) / ps.length);
  const base = Math.sqrt(ps.reduce((a, r) => a + (m - (r.gapPct as number)) ** 2, 0) / ps.length);
  return { rmseModel: round3(model), rmseBase: round3(base), rmseGainPct: base ? round2(((base - model) / base) * 100) : null };
}

/**
 * What a published call was worth on PRICE, not just on the gap. For every
 * directional call: did the session close (vs the prior close) on the called
 * side, how much of that move did the call capture, and — separately — did the
 * move AFTER the open (open -> close) keep going the called way. The gap is the
 * part of the day the overnight tape can see; the open -> close leg is graded
 * so nobody reads a gap call as an intraday trade signal it has not earned.
 */
function moveBlock(rows: Row[], gate: number, keepVerdict = false) {
  const calls = rows
    .map((r) => (keepVerdict ? r : { ...r, verdict: callAt(r.egap, gate) }))
    .filter((r) => (r.verdict === "GREEN" || r.verdict === "RED") && r.gapPct !== null && r.dayPct !== null);
  const sgn = (r: { verdict: Verdict }) => (r.verdict === "GREEN" ? 1 : -1);
  const oc = (r: Row) => ((1 + (r.dayPct as number) / 100) / (1 + (r.gapPct as number) / 100) - 1) * 100;
  const dayDir = calls.filter((r) => Math.abs(r.dayPct as number) > FLAT_BAND_PCT);
  const ocDir = calls.filter((r) => Math.abs(oc(r)) > FLAT_BAND_PCT);
  const pct = (k: number, n: number) => (n ? round2((k / n) * 100) : null);
  return {
    gate,
    calls: calls.length,
    /** Close-to-close: the session finished on the called side. */
    dayN: dayDir.length,
    dayHitPct: pct(dayDir.filter((r) => Math.sign(r.dayPct as number) === sgn(r)).length, dayDir.length),
    /** Mean prior-close -> close move in the called direction, %. */
    dayCapturedPct: calls.length ? round3(avg(calls.map((r) => sgn(r) * (r.dayPct as number)))!) : null,
    /** Mean gap in the called direction, % — the part of the day the call is built to see. */
    gapCapturedPct: calls.length ? round3(avg(calls.map((r) => sgn(r) * (r.gapPct as number)))!) : null,
    /** Open -> close: the move after the bell kept going the called way. */
    intradayN: ocDir.length,
    intradayHitPct: pct(ocDir.filter((r) => Math.sign(oc(r)) === sgn(r)).length, ocDir.length),
    intradayCapturedPct: calls.length ? round3(avg(calls.map((r) => sgn(r) * oc(r)))!) : null,
  };
}

/**
 * The day model's scorecard: forecast vs the prior-close -> close move, its
 * probability graded by Brier and by bucket, its calls graded per gate — each
 * beside the gap forecast alone on the same rows, so the second model has to
 * earn its place against the first.
 */
function dayBlock(rows: Row[]) {
  const ps = rows.filter((r) => r.dexp !== null && r.dexp !== undefined && r.dprob !== null && r.dprob !== undefined && r.dayPct !== null && r.egap !== null);
  if (ps.length < 30) return null;
  const day = ps.map((r) => r.dayPct as number);
  const dexp = ps.map((r) => r.dexp as number);
  const egap = ps.map((r) => r.egap as number);
  const fitD = linfit(dexp, day), fitG = linfit(egap, day);
  const upRate = day.filter((v) => v > 0).length / day.length;
  const brierOf = (pr: number[]) => round3(pr.reduce((a, p, i) => a + (p - (day[i]! > 0 ? 1 : 0)) ** 2, 0) / pr.length);
  const gapSd = (() => {
    const res = egap.map((g, i) => day[i]! - g);
    const m = res.reduce((a, v) => a + v, 0) / res.length;
    return Math.sqrt(res.reduce((a, v) => a + (v - m) ** 2, 0) / Math.max(1, res.length - 1));
  })();
  const mean = day.reduce((a, v) => a + v, 0) / day.length;
  const rmseModel = Math.sqrt(dexp.reduce((a, v, i) => a + (v - day[i]!) ** 2, 0) / day.length);
  const rmseBase = Math.sqrt(day.reduce((a, v) => a + (v - mean) ** 2, 0) / day.length);
  const gateRow = (fc: (r: Row) => number, g: number) => {
    const calls = ps.filter((r) => Math.abs(fc(r)) >= g);
    const sg = (r: Row) => Math.sign(fc(r));
    const dir = calls.filter((r) => Math.abs(r.dayPct as number) > FLAT_BAND_PCT);
    const hits = dir.filter((r) => Math.sign(r.dayPct as number) === sg(r)).length;
    const cap = calls.map((r) => sg(r) * (r.dayPct as number));
    return {
      gate: g, calls: calls.length, dirN: dir.length,
      hitPct: dir.length ? round2((hits / dir.length) * 100) : null,
      capturedPct: cap.length ? avg(cap) : null,
      totalPct: round2(cap.reduce((a, v) => a + v, 0)),
    };
  };
  const buckets = [[0, 0.2], [0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 1.01]].map(([lo, hi]) => {
    const b = ps.filter((r) => (r.dprob as number) >= lo! && (r.dprob as number) < hi!);
    return {
      label: `${Math.round(lo! * 100)}–${Math.min(100, Math.round(hi! * 100))}%`,
      n: b.length,
      statedPct: b.length ? round2((b.reduce((a, r) => a + (r.dprob as number), 0) / b.length) * 100) : null,
      upPct: b.length ? round2((b.filter((r) => (r.dayPct as number) > 0).length / b.length) * 100) : null,
    };
  });
  const called = ps.filter((r) => r.dverdict === "GREEN" || r.dverdict === "RED");
  const graded = called.map((r) => gradePrediction(r.dverdict as Verdict, r.dayPct, r.dayPct, FLAT_BAND_PCT).day);
  const half = Math.floor(ps.length / 2);
  const corrOf = (a: Row[]) => {
    const f = linfit(a.map((r) => r.dexp as number), a.map((r) => r.dayPct as number));
    return f ? round3(f.r) : null;
  };
  return {
    n: ps.length,
    from: ps[0]!.date,
    corr: fitD ? round3(fitD.r) : null,
    gapOnlyCorr: fitG ? round3(fitG.r) : null,
    slope: fitD ? round3(fitD.b) : null,
    brier: brierOf(ps.map((r) => r.dprob as number)),
    gapOnlyBrier: brierOf(egap.map((g) => normCdf(g / (gapSd || 1)))),
    baseBrier: round3(upRate * (1 - upRate)),
    rmseModel: round3(rmseModel), rmseBase: round3(rmseBase),
    rmseGainPct: rmseBase ? round2(((rmseBase - rmseModel) / rmseBase) * 100) : null,
    gates: [0.2, 0.3, 0.4, 0.5].map((g) => ({
      ...gateRow((r) => r.dexp as number, g),
      gapOnly: gateRow((r) => r.egap as number, g),
    })),
    buckets,
    calls: {
      n: called.length,
      statedPct: called.length ? round2((called.reduce((a, r) => a + (r.dconf ?? 0), 0) / called.length) * 100) : null,
      hitPct: called.length ? round2((graded.filter((o) => o === "HIT" || o === "FLAT_HIT").length / called.length) * 100) : null,
    },
    halves: { first: corrOf(ps.slice(0, half)), second: corrOf(ps.slice(half)) },
  };
}

function scoreBlock(rows: Row[]) {
  return { ...headline(rows), brier: brier(rows), ...rmse(rows) };
}

export async function GET(req: NextRequest) {
  // Capped at 800 because the 1h reconstruction tops out at Yahoo's 730-day
  // limit; asking for more would silently grade sessions the legs cannot see.
  const days = Math.max(60, Math.min(800, parseInt(req.nextUrl.searchParams.get("days") || "800", 10) || 800));
  // The rebuild follows whatever index the live desk is showing.
  const key = (req.nextUrl.searchParams.get("market") || "NIFTY").toUpperCase();
  const target = OPENING_TARGETS.find((m) => m.key === key) ?? OPENING_TARGETS[0]!;
  const identity = {
    key: target.key, label: target.label, symbol: target.symbol, venue: target.venue,
    group: target.group, mode: target.mode,
    /** TRUE only for the index the engine's constants were fitted on. */
    fitted: target.calibrated,
    /** TRUE when this index is also one of the engine's own legs. */
    alsoLeg: target.alsoLeg,
    /** Why a non-fitted index is graded against fitted constants. */
    transfer: target.calibrated
      ? "MEASURED ON THIS INDEX — EVERY BETA, THE RESIDUAL BANDS AND THE GATE WERE FITTED HERE."
      : `THE BETAS, RESIDUAL BANDS AND GATE WERE FITTED ON NIFTY 50. THE WALK-FORWARD BELOW REFITS THEM ON ${target.label}'S OWN GAPS, SO THE DRIFT TABLE SHOWS HOW WRONG THE TRANSFER IS — DIRECTION CARRIES, MAGNITUDE IS A TRANSFER.`,
  };
  const cacheKey = `rb3:${target.symbol}:${days}`;
  const cached = cacheGet(cacheKey);
  if (cached) return NextResponse.json(cached);
  try {
    if (target.mode === "TAPE_CHECK") {
      const body = skipBody(
        `${target.label} IS A TAPE CHECK, NOT A CALL. THE ENGINE'S LEGS ARE READ AT 09:00 IST AND THIS INDEX OPENS AT ${target.openHHMM} ${target.venue === "NYSE" || target.venue === "NASDAQ" ? "ET" : "LOCAL"}, SO THE LIVE DESK PUBLISHES NO VERDICT, NO GAP FORECAST AND NO PROBABILITY FOR IT. THERE IS NO PREDICTION TO SCORE — GRADING THE ENGINE'S INTERNAL NUMBER ANYWAY WOULD BE SCORING A MODEL NOBODY RAN.`,
        days, identity,
      );
      cacheSet(cacheKey, body);
      return NextResponse.json(body);
    }
    // Every series the two engines need, fetched once: hourly for each new leg
    // (re-used by the old engine wherever the symbol is shared), daily for the
    // old engine's reference closes.
    const legacyHourlyOnly = LEGACY_LEGS.filter((l) => l.read === "LIVE" && !PRE_OPEN_LEGS.some((p) => p.symbol === l.symbol)).map((l) => l.symbol);
    const [series, vix, legHourly, extraHourly, legacyDaily] = await Promise.all([
      dailySeries(target.symbol),
      dailySeries("^INDIAVIX"),
      Promise.all(PRE_OPEN_LEGS.map((l) => hourlySeries(l.symbol))),
      Promise.all(legacyHourlyOnly.map((s) => hourlySeries(s))),
      Promise.all(LEGACY_LEGS.map((l) => dailySeries(l.symbol))),
    ]);
    if (!series || series.bars.length < 60) {
      const have = series?.bars.length ?? 0;
      const body = skipBody(
        `NO REBUILDABLE HISTORY FOR ${target.label} (${target.symbol}). THE PRICE FEED RETURNS ${have} DAILY ${have === 1 ? "BAR" : "BARS"}, AND A WALK-FORWARD REBUILD NEEDS AT LEAST 60. THE LIVE DESK STILL QUOTES THIS INDEX — IT IS THE *SCORECARD* THAT CANNOT BE BUILT, NOT THE MARKET.`,
        days, identity,
      );
      cacheSet(cacheKey, body);
      return NextResponse.json(body);
    }
    const noHourly = PRE_OPEN_LEGS.filter((_, i) => !legHourly[i]).map((l) => l.short);
    const hourlyBySymbol = new Map<string, HourBar[] | null>();
    PRE_OPEN_LEGS.forEach((l, i) => hourlyBySymbol.set(l.symbol, legHourly[i] ?? null));
    legacyHourlyOnly.forEach((s, i) => hourlyBySymbol.set(s, extraHourly[i] ?? null));
    const legacyHourly = LEGACY_LEGS.map((l) => hourlyBySymbol.get(l.symbol) ?? null);

    // Only sessions the 1h history can actually see: a session before the
    // first bar of the most-weighted legs would be graded as all-missing.
    const firstTs = Math.max(...legHourly.filter((h): h is HourBar[] => !!h && h.length > 0).map((h) => h[0]!.ts));
    const firstDate = isFinite(firstTs) ? istDateFromUnix(firstTs + 3 * 86400) : "9999-12-31";

    const vixClose = new Map((vix?.bars ?? []).map((b) => [b.date, b.close]));
    const bars = series.bars;
    const idxs = bars.map((b, i) => i).filter((i) => i > 0 && bars[i]!.date >= firstDate).slice(-days);

    // ---- one pass: readings, the shipped engine, the old engine -------------
    const rows: Row[] = [];
    const legacyRows: Row[] = [];
    const X: Array<Array<number | null>> = [];
    const reads: Array<Array<{ chg: number | null; last: number | null; barDate: string | null; priorOnly: boolean }>> = [];
    const how: Record<string, Record<string, number>> = {};
    const priorOnly = PRE_OPEN_LEGS.map((spec) => !shouldBeLive(spec, DECISION_MIN));

    for (const i of idxs) {
      const session = bars[i]!;
      const prev = bars[i - 1]!;
      const refAt = istUnix(prev.date, NIFTY_CLOSE_HHMM);
      const T = istUnix(session.date, DECISION_HHMM);
      const rd = PRE_OPEN_LEGS.map((spec, k) => {
        const h = legHourly[k];
        const m = h ? sinceCloseMove(h, refAt, T) : { chg: null, last: null, ref: null, at: null };
        const tag = !h ? "NO_HOURLY" : m.chg === null ? "NO_PRINT" : Math.abs(m.chg) > spec.plausiblePct ? "TAIL" : priorOnly[k] ? "SHUT_AT_0900" : "LIVE_1H";
        how[spec.short] ??= {};
        how[spec.short]![tag] = (how[spec.short]![tag] ?? 0) + 1;
        return { chg: m.chg, last: m.last, barDate: m.at !== null ? istDateFromUnix(m.at) : null, priorOnly: priorOnly[k]! };
      });
      reads.push(rd);
      const votes = PRE_OPEN_LEGS.map((spec, k) => buildLegVote(spec, rd[k]!));
      X.push(votes.map((v) => v.chg));
      const vixKey = vix?.prior.floor(session.date) ?? null;
      const regime = vixRegime(vixKey ? vixClose.get(vixKey) ?? null : null);
      const score = buildScore(votes, regime);

      // The gap is what this desk predicts: today's open vs the prior close.
      const gapPct = session.open !== null && session.open !== undefined ? pctChange(session.open, prev.close) : null;
      const dayPct = pctChange(session.close, prev.close);
      const g = gradePrediction(score.verdict, gapPct, dayPct, FLAT_BAND_PCT);
      const base = {
        date: session.date,
        gapPct: gapPct === null ? null : round2(gapPct),
        dayPct: dayPct === null ? null : round2(dayPct),
        regime,
      };
      const ds = buildDayScore(score);
      rows.push({
        ...base, edge: score.edge, egap: score.expectedGapPct, coverage: score.coverage, staleShare: score.staleShare,
        verdict: score.verdict, conflict: score.conflict, confidence: score.confidence, probUp: score.probUp,
        gapOutcome: g.gap, dayOutcome: g.day,
        dexp: ds.expectedPct, dprob: ds.probUp, dverdict: ds.verdict, dconf: ds.confidence,
      });
      const old = legacyForecast(session.date, legacyDaily, legacyHourly, regime);
      const ov = callAt(old.egap, LEGACY_GATE);
      const og = gradePrediction(ov, gapPct, dayPct, FLAT_BAND_PCT);
      legacyRows.push({
        ...base, edge: old.probUp === null ? null : round3(2 * old.probUp - 1), egap: old.egap === null ? null : round3(old.egap),
        coverage: 1, staleShare: 0, verdict: ov, conflict: false, confidence: 0, probUp: old.probUp,
        gapOutcome: og.gap, dayOutcome: og.day,
      });
    }

    const Y = rows.map((r) => r.gapPct ?? 0);
    const bandOf = (i: number) => (rows[i]!.regime === "CALM" ? "CALM" : "REST");

    // ---- WALK-FORWARD: refit on strictly-earlier rows, score the next block --
    const oos: Row[] = [];
    const oosLegacy: Row[] = [];
    const foldBeta: Record<string, number[]> = Object.fromEntries(PRE_OPEN_LEGS.map((l) => [l.key, []]));
    const foldInt: number[] = [];
    const foldResid: Record<string, number[]> = { CALM: [], REST: [] };
    const foldInfo: Array<{ from: string; to: string; lam: number }> = [];
    const kCrude = PRE_OPEN_LEGS.findIndex((l) => l.key === "CRUDE");
    const kInr = PRE_OPEN_LEGS.findIndex((l) => l.key === "USDINR");
    const capX = (v: number | null | undefined) => (v === null || v === undefined || !isFinite(v) ? 0 : Math.max(-3, Math.min(3, v)));
    const foldDay: DayModel[] = [];
    const first = Math.min(WARMUP, Math.max(Math.floor(rows.length * 0.4), 1));
    for (let start = first; start < rows.length; start += BLOCK) {
      const trainIdx = Array.from({ length: start }, (_, i) => i).filter((i) => rows[i]!.gapPct !== null);
      if (trainIdx.length < 60) continue;
      const fit = signRidgeFit(X, Y, trainIdx, bandOf, RIDGE_LAMBDAS);
      PRE_OPEN_LEGS.forEach((l) => foldBeta[l.key]!.push(fit.beta[l.key] ?? 0));
      foldInt.push(fit.intercept);
      for (const b of ["CALM", "REST"]) if (isFinite(fit.residSd[b] ?? NaN)) foldResid[b]!.push(fit.residSd[b]!);
      const legSpread = Object.fromEntries(PRE_OPEN_LEGS.map((l) => [l.key, Math.abs(fit.beta[l.key] ?? 0) * (fit.sd[l.key] ?? 0)]));
      // The day model, fitted on the SAME training rows, on this fold's own gap forecast.
      const dm = fitDayModel(
        trainIdx.filter((i) => rows[i]!.dayPct !== null).map((i) => ({
          egap: fit.intercept + PRE_OPEN_LEGS.reduce((a, l, k) => a + (fit.beta[l.key] ?? 0) * capX(X[i]![k]), 0),
          crude: kCrude >= 0 ? X[i]![kCrude] ?? null : null,
          inr: kInr >= 0 ? X[i]![kInr] ?? null : null,
          day: rows[i]!.dayPct as number,
          band: bandOf(i),
        }))
      );
      if (dm) foldDay.push(dm);
      const to = Math.min(start + BLOCK, rows.length);
      for (let i = start; i < to; i++) {
        const votes: LegVote[] = PRE_OPEN_LEGS.map((spec, k) => buildLegVote(spec, reads[i]![k]!, fit.beta[spec.key] ?? 0));
        const s = buildScore(votes, rows[i]!.regime, { intercept: fit.intercept, residSd: fit.residSd, legSpread });
        const g = gradePrediction(s.verdict, rows[i]!.gapPct, rows[i]!.dayPct, FLAT_BAND_PCT);
        const ds = dm ? buildDayScore(s, dm) : null;
        oos.push({
          ...rows[i]!, edge: s.edge, egap: s.expectedGapPct, verdict: s.verdict, conflict: s.conflict,
          confidence: s.confidence, probUp: s.probUp, gapOutcome: g.gap, dayOutcome: g.day,
          dexp: ds?.expectedPct ?? null, dprob: ds?.probUp ?? null, dverdict: ds?.verdict ?? "NO_DATA", dconf: ds?.confidence ?? 0,
        });
        oosLegacy.push(legacyRows[i]!);
      }
      foldInfo.push({ from: rows[start]!.date, to: rows[to - 1]!.date, lam: fit.lam });
    }
    const allIdx = rows.map((_, i) => i).filter((i) => rows[i]!.gapPct !== null);
    const fullFit = signRidgeFit(X, Y, allIdx, bandOf, RIDGE_LAMBDAS);

    // ---- drift guard: the live route runs on published constants. If what is
    // measured here no longer matches them, the desk says so out loud.
    const median = (a: number[]) => {
      if (!a.length) return null;
      const s = [...a].sort((x, y) => x - y);
      return round3(s[s.length >> 1]!);
    };
    const rng = (a: number[]): [number | null, number | null] => {
      if (!a.length) return [null, null];
      return [round3(Math.min(...a)), round3(Math.max(...a))];
    };
    const coefs = PRE_OPEN_LEGS.map((l) => {
      const fb = foldBeta[l.key] ?? [];
      return {
        key: l.key, short: l.short,
        shipped: l.beta,
        measured: median(fb),
        range: rng(fb),
        refit: round3(fullFit.beta[l.key] ?? 0),
      };
    });
    const oosResid = (bk: string) => {
      const rs = oos.filter((r) => (r.regime === "CALM" ? "CALM" : "REST") === bk && r.egap !== null && r.gapPct !== null)
        .map((r) => (r.gapPct as number) - (r.egap as number));
      if (rs.length < 3) return { sd: null as number | null, n: rs.length };
      const m = rs.reduce((a, v) => a + v, 0) / rs.length;
      return { sd: round3(Math.sqrt(rs.reduce((a, v) => a + (v - m) ** 2, 0) / (rs.length - 1))), n: rs.length };
    };
    const bandsOut = GAP_BANDS.map((b) => {
      const o = oosResid(b.key);
      return {
        key: b.key, label: b.label,
        residSdShipped: b.residSd, residSdMeasured: o.sd, n: o.n,
        driftPct: o.sd === null ? null : round2(((o.sd - b.residSd) / b.residSd) * 100),
      };
    });
    // Drift is judged on the forecast itself: the shipped constants and the
    // full-sample refit, applied to the same sessions. If they disagree by more
    // than a fifth of the gap's own spread, the published constants are stale.
    const shippedPred = rows.map((r) => r.egap);
    const refitPred = rows.map((_, i) => fullFit.intercept + PRE_OPEN_LEGS.reduce((s, l, k) => {
      const v = X[i]![k];
      return s + (fullFit.beta[l.key] ?? 0) * (v === null ? 0 : Math.max(-3, Math.min(3, v)));
    }, 0));
    const diffs = shippedPred.map((p, i) => (p === null ? null : p - refitPred[i]!)).filter((v): v is number => v !== null);
    const gapSd = (() => {
      const g = rows.map((r) => r.gapPct).filter((v): v is number => v !== null);
      const m = g.reduce((a, v) => a + v, 0) / (g.length || 1);
      return Math.sqrt(g.reduce((a, v) => a + (v - m) ** 2, 0) / Math.max(1, g.length - 1));
    })();
    const forecastDrift = diffs.length ? Math.sqrt(diffs.reduce((a, v) => a + v * v, 0) / diffs.length) : null;
    const drift = {
      coefs,
      interceptShipped: GAP_INTERCEPT,
      interceptMeasured: median(foldInt),
      bands: bandsOut,
      /** RMS difference between the shipped and refit forecasts, gap %. */
      forecastDriftPct: forecastDrift === null ? null : round3(forecastDrift),
      stale: forecastDrift !== null && gapSd > 0 ? forecastDrift > 0.2 * gapSd : null,
      note: "IF THE SHIPPED BETAS AND A REFIT ON THE CURRENT SAMPLE DISAGREE BY MORE THAN A FIFTH OF THE GAP'S OWN SPREAD, THE PUBLISHED CONSTANTS ARE STALE AND EVERY LIVE FORECAST IS OFF BY THAT MUCH.",
    };

    // ---- per-leg evidence, on the whole sample, clearly labelled -----------
    const legEvidence = PRE_OPEN_LEGS.map((spec, a) => {
      const pts: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < rows.length; i++) {
        const v = X[i]![a];
        if (v === null || v === undefined || rows[i]!.gapPct === null) continue;
        pts.push({ x: v, y: rows[i]!.gapPct as number });
      }
      const fit = linfit(pts.map((p) => p.x), pts.map((p) => p.y));
      const dirSet = pts.filter((p) => Math.abs(p.y) > FLAT_BAND_PCT && p.x !== 0);
      const agree = dirSet.filter((p) => (p.y > 0) === (p.x * spec.sign > 0)).length;
      return {
        key: spec.key, short: spec.short, group: spec.group, symbol: spec.symbol,
        n: pts.length,
        r: fit ? round3(fit.r) : null,
        signAgree: dirSet.length ? round2((agree / dirSet.length) * 100) : null,
        sign: spec.sign,
        beta: spec.beta,
        betaRefit: round3(fullFit.beta[spec.key] ?? 0),
        weight: round3(spec.weight),
        how: how[spec.short] ?? {},
        note: spec.note,
      };
    });

    // ---- calibration: measured outcome per SCORE bucket ---------------------
    const buckets: Array<{ key: string; label: string; test: (e: number) => boolean }> = [
      { key: "STRONG_UP", label: "SCORE ≥ +0.60 (P UP ≥ 80%)", test: (e) => e >= 0.6 },
      { key: "UP", label: "+0.30 … +0.60", test: (e) => e >= 0.3 && e < 0.6 },
      { key: "MILD_UP", label: "0 … +0.30", test: (e) => e > 0 && e < 0.3 },
      { key: "MILD_DN", label: "−0.30 … 0", test: (e) => e <= 0 && e > -0.3 },
      { key: "DN", label: "−0.60 … −0.30", test: (e) => e > -0.6 && e <= -0.3 },
      { key: "STRONG_DN", label: "SCORE ≤ −0.60 (P UP ≤ 20%)", test: (e) => e <= -0.6 },
    ];
    const calibration = buckets.map((b) => {
      const inB = oos.filter((r) => r.edge !== null && b.test(r.edge));
      const dg = inB.filter((r) => Math.abs(r.gapPct ?? 0) > FLAT_BAND_PCT);
      const stated = avg(inB.map((r) => r.probUp).filter((v): v is number => v !== null));
      return {
        key: b.key, label: b.label, n: inB.length,
        /** Share of these sessions that opened above the prior close. */
        upPct: hitPct(inB.filter((r) => r.gapPct !== null).map((r) => ((r.gapPct as number) > 0 ? 1 : 0))),
        /** Mean P(up) the desk printed for them. */
        statedUpPct: stated === null ? null : round2(stated * 100),
        gapHitPct: hitPct(inB.map((r) => (r.gapOutcome === "HIT" || r.gapOutcome === "FLAT_HIT") ? 1 : 0)),
        avgGapPct: avg(inB.map((r) => r.gapPct).filter((v): v is number => v !== null)),
        dirN: dg.length,
        dirSignPct: dg.length ? hitPct(dg.map((r) => (((r.gapPct as number) > 0) === ((r.edge as number) > 0) ? 1 : 0))) : null,
      };
    });

    // ---- confidence calibration --------------------------------------------
    // Confidence is now a probability — P(this verdict is graded a hit) — so
    // the test is the plain one: in each band, did the stated probability come
    // true as often as it said? Every verdict is graded, FLAT included, with
    // the same grading function the session log uses.
    const CONF_BANDS: Array<{ key: string; label: string; lo: number; hi: number }> = [
      { key: "C90", label: "≥ 90%", lo: 0.9, hi: 1.01 },
      { key: "C80", label: "80 – 90%", lo: 0.8, hi: 0.9 },
      { key: "C70", label: "70 – 80%", lo: 0.7, hi: 0.8 },
      { key: "C60", label: "60 – 70%", lo: 0.6, hi: 0.7 },
      { key: "C50", label: "50 – 60%", lo: 0.5, hi: 0.6 },
      { key: "C00", label: "< 50%", lo: 0, hi: 0.5 },
    ];
    const confBands = CONF_BANDS.map((b) => {
      const inB = oos.filter((r) => r.verdict !== "NO_DATA" && r.confidence >= b.lo && r.confidence < b.hi && r.gapPct !== null);
      const calls = inB.filter((r) => r.verdict === "GREEN" || r.verdict === "RED");
      const right = inB.filter((r) => isHitOutcome(r.gapOutcome));
      const wrong = inB.filter((r) => !isHitOutcome(r.gapOutcome));
      const hitRate = inB.length ? round2((right.length / inB.length) * 100) : null;
      const stated = avg(inB.map((r) => r.confidence));
      const rightGap = right.filter((r) => r.verdict !== "FLAT").map((r) => Math.abs(r.gapPct as number));
      const wrongGap = wrong.filter((r) => r.verdict !== "FLAT").map((r) => Math.abs(r.gapPct as number));
      const avgRight = avg(rightGap), avgWrong = avg(wrongGap);
      return {
        key: b.key, label: b.label,
        lo: b.lo, hi: Math.min(1, b.hi),
        n: inB.length,
        calls: calls.length,
        dirN: inB.length,
        right: right.length,
        wrong: wrong.length,
        hitPct: hitRate,
        statedPct: stated === null ? null : round2(stated * 100),
        calibPts: hitRate !== null && stated !== null ? round2(hitRate - stated * 100) : null,
        ptsRight: round2(rightGap.reduce((s, v) => s + v, 0)),
        ptsWrong: round2(wrongGap.reduce((s, v) => s + v, 0)),
        avgGapRight: avgRight,
        avgGapWrong: avgWrong,
        spreadPct: avgRight !== null && avgWrong !== null ? round3(avgRight - avgWrong) : null,
      };
    });
    const gradedBands = confBands.filter((b) => b.hitPct !== null && b.n >= 12);
    const monotone = gradedBands.length >= 3
      ? gradedBands.every((b, i) => i === 0 || b.hitPct! <= gradedBands[i - 1]!.hitPct! + 3)
      : null;
    const meanAbsCalib = gradedBands.length
      ? round2(gradedBands.reduce((s, b) => s + Math.abs(b.calibPts ?? 0) * b.n, 0) / gradedBands.reduce((s, b) => s + b.n, 0))
      : null;
    const confCalibration = {
      bands: confBands,
      monotone,
      /** n-weighted mean |hit − stated|, in points. */
      meanAbsCalibPts: meanAbsCalib,
      verdict: monotone === null
        ? "TOO FEW BANDS TO JUDGE — PRINTED, NOT HIDDEN"
        : monotone
          ? `HIGHER STATED PROBABILITIES COME TRUE MORE OFTEN — MEAN MISS ${meanAbsCalib ?? "—"} PTS`
          : "STATED PROBABILITY DOES NOT ORDER THE HIT RATE ON THIS SAMPLE — READ IT AS A RANKING, NOT A PROMISE",
      topBandKey: gradedBands[0]?.key ?? null,
      minN: 12,
    };

    // ---- regime split -------------------------------------------------------
    const regimeSplit = (["CALM", "NORMAL", "STRESS"] as Regime[]).map((rg) => {
      const inR = oos.filter((r) => r.regime === rg && r.verdict !== "FLAT");
      const s = headline(inR);
      const band = rg === "CALM" ? "CALM" : "REST";
      return {
        regime: rg,
        band,
        bandResidSd: gapBandByKey(band).residSd,
        sessions: oos.filter((r) => r.regime === rg).length,
        calls: inR.length,
        n: s.dirN,
        hitPct: s.dirSignPct,
        basePct: s.dirBasePct,
        deltaPts: s.dirSignPct !== null && s.dirBasePct !== null ? round2(s.dirSignPct - s.dirBasePct) : null,
        spreadPct: s.spreadPct,
        precisionPct: s.precisionPct,
        greenMean: s.greenMean,
        redMean: s.redMean,
      };
    });

    // ---- operating curve: the publish gate is a CHOICE --------------------
    const gateSweep = [0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.50].map((g) => {
      const rs = oos.map((r) => ({ ...r, verdict: callAt(r.egap, g) }));
      return { egapMin: g, ...headline(rs) };
    });

    // ---- price movement: what a call was worth on the day, and after the open
    const movement = {
      gates: [0.30, 0.40, 0.50].map((g) => moveBlock(oos, g)),
      legacy: moveBlock(oosLegacy, LEGACY_GATE, true),
      note: "DAY = PRIOR CLOSE -> CLOSE, THE MOVE A POSITION HELD FROM THE PRIOR CLOSE EARNS. AFTER THE OPEN = OPEN -> CLOSE, THE MOVE LEFT TO TRADE ONCE THE GAP HAS PRINTED. HIT RATES COUNT ONLY SESSIONS THAT MOVED MORE THAN ±0.15%.",
    };

    const confRows = oos.filter((r) => r.conflict && r.verdict !== "FLAT");
    const cleanRows = oos.filter((r) => !r.conflict && r.verdict !== "FLAT");
    const confusion = {
      greenHit: oos.filter((r) => r.verdict === "GREEN" && r.gapOutcome === "HIT").length,
      greenMiss: oos.filter((r) => r.verdict === "GREEN" && (r.gapOutcome === "MISS" || r.gapOutcome === "FLAT_MISS")).length,
      redHit: oos.filter((r) => r.verdict === "RED" && r.gapOutcome === "HIT").length,
      redMiss: oos.filter((r) => r.verdict === "RED" && (r.gapOutcome === "MISS" || r.gapOutcome === "FLAT_MISS")).length,
    };

    const liveAll = scoreBlock(rows);
    const gapGraded = rows.filter((r) => r.gapOutcome !== "NO_DATA");
    const vixLast = vix?.bars.length ? vix.bars[vix.bars.length - 1] : null;
    const oosBlock = { folds: foldInfo.length, ...scoreBlock(oos) };
    const legacyBlock = scoreBlock(oosLegacy);

    const body = {
      days: rows.length,
      band: FLAT_BAND_PCT,
      sessions: rows.length,
      /** Newest session the rebuild could grade — printed on the desk. */
      asOf: rows.length ? rows[rows.length - 1]!.date : null,
      /** True when the newest session is still forming and is left ungraded. */
      live: rows.length ? rows[rows.length - 1]!.gapPct === null : false,
      gapGraded: gapGraded.length,
      upGaps: gapGraded.filter((r) => (r.gapPct ?? 0) > FLAT_BAND_PCT).length,
      dnGaps: gapGraded.filter((r) => (r.gapPct ?? 0) < -FLAT_BAND_PCT).length,
      flatGaps: gapGraded.filter((r) => Math.abs(r.gapPct ?? 0) <= FLAT_BAND_PCT).length,
      gapHitPct: gapGraded.length
        ? round2((gapGraded.filter((r) => r.gapOutcome === "HIT" || r.gapOutcome === "FLAT_HIT").length / gapGraded.length) * 100)
        : 0,
      oosFrom: oos.length ? oos[0]!.date : null,

      // THE HEADLINE — out-of-sample, like-for-like.
      oos: oosBlock,
      // The engine this one replaced, on the SAME out-of-sample sessions.
      legacy: {
        ...legacyBlock,
        gate: LEGACY_GATE,
        note: "THE PREVIOUS ENGINE: FIFTEEN LEGS EACH READ AGAINST ITS OWN PREVIOUS CLOSE, DEADBANDED TANH VOTES, WEIGHT-AVERAGED, PUBLISHED AT |FORECAST| ≥ 0.25%. RUN ON ITS SHIPPED CONSTANTS — WHICH WERE FITTED ON PART OF THIS WINDOW, SO THE COMPARISON FLATTERS IT.",
      },
      // The same engine scored in-sample. Published so the gap is visible.
      inSample: liveAll,
      drift,

      weights: legEvidence,
      calibration,
      confCalibration,
      regimeSplit,
      gateSweep,
      movement,
      dayModel: (() => {
        const sc = dayBlock(oos);
        if (!sc) return null;
        const med = (k: keyof Omit<DayModel, "residSd">) => median(foldDay.map((d) => d[k]));
        const full = fitDayModel(
          rows.map((r, i) => ({ r, i })).filter(({ r }) => r.dayPct !== null && r.egap !== null).map(({ r, i }) => ({
            egap: r.egap as number,
            crude: kCrude >= 0 ? X[i]![kCrude] ?? null : null,
            inr: kInr >= 0 ? X[i]![kInr] ?? null : null,
            day: r.dayPct as number,
            band: bandOf(i),
          }))
        );
        const resid = (bk: string) => {
          const rs = oos.filter((r) => (r.regime === "CALM" ? "CALM" : "REST") === bk && r.dexp != null && r.dayPct !== null)
            .map((r) => (r.dayPct as number) - (r.dexp as number));
          if (rs.length < 3) return { sd: null as number | null, n: rs.length };
          const m = rs.reduce((a, v) => a + v, 0) / rs.length;
          return { sd: round3(Math.sqrt(rs.reduce((a, v) => a + (v - m) ** 2, 0) / (rs.length - 1))), n: rs.length };
        };
        return {
          ...sc,
          gate: DAY_GATE,
          inSample: dayBlock(rows),
          coefs: (["intercept", "gapSlope", "crude", "inr"] as const).map((k) => ({
            key: k,
            label: k === "intercept" ? "INTERCEPT" : k === "gapSlope" ? "× GAP FORECAST" : k === "crude" ? "× CRUDE MOVE" : "× USDINR MOVE",
            shipped: DAY_MODEL[k],
            measured: med(k),
            refit: full ? round3(full[k]) : null,
          })),
          bands: (["CALM", "REST"] as const).map((bk) => {
            const r = resid(bk);
            const shipped = DAY_MODEL.residSd[bk]!;
            return { key: bk, n: r.n, residSdShipped: shipped, residSdMeasured: r.sd, driftPct: r.sd === null ? null : round2(((r.sd - shipped) / shipped) * 100) };
          }),
          note: "DAY = PRIOR CLOSE -> CLOSE. THE DAY MODEL IS REFITTED ON EVERY FOLD FROM THAT FOLD'S OWN GAP FORECAST, AND SCORED ONLY ON LATER SESSIONS. GAP ONLY = THE GAP FORECAST USED AS A DAY FORECAST, ON THE SAME ROWS.",
        };
      })(),
      egapMin: EGAP_MIN,
      confusion,
      conflict: {
        n: confRows.length,
        directionalGraded: confRows.length,
        hitPct: confRows.length ? round2((confRows.filter((r) => r.gapOutcome === "HIT").length / confRows.length) * 100) : null,
        cleanHitPct: cleanRows.length ? round2((cleanRows.filter((r) => r.gapOutcome === "HIT").length / cleanRows.length) * 100) : null,
      },
      coverageAvg: avg(rows.map((r) => r.coverage)),

      vixLast: vixLast && vixLast.close !== null ? round2(vixLast.close) : null,
      vixDate: vixLast?.date ?? null,
      legCount: PRE_OPEN_LEGS.length,
      missingLegs: [] as string[],
      noHourlyLegs: noHourly,
      rows: oos.slice().reverse().slice(0, 400),
      graded: true,
      target: identity,
      _meta: {
        target: `${target.label} (${target.symbol}, ${target.venue}) — GAP = OPEN vs PRIOR CLOSE`,
        engine: "SAME LEG READING (MOVE SINCE THE NIFTY CLOSE) + FORECAST + GATE + PROBABILITY AS /api/opening",
        model: MODEL_PROVENANCE,
        limits: [
          ...(target.calibrated ? [] : [
            `THIS REBUILD MEASURED ${target.label}; EVERY PUBLISHED CONSTANT WAS FITTED ON NIFTY 50. THE DRIFT TABLE SHOWS THE SIZE OF THAT TRANSFER`,
          ]),
          "THE REBUILD READS SETTLED 1H BARS, SO A 24H LEG IS UP TO 60 MIN OLDER AT 09:00 THAN THE LIVE TICK THE DESK READS",
          "NO BREADTH LEG IN THIS MODEL — HISTORICAL 09:00 IST A/D IS NOT RECONSTRUCTABLE, AND THE LIVE PREDICTION EXCLUDES IT TOO",
          "DAY RETURN IS REPORTED AS A SECONDARY COLUMN, NEVER AS THE PREDICTION TARGET",
          "YAHOO SERVES ~730 DAYS OF 1H HISTORY, WHICH CAPS THE SAMPLE; THE FIRST YEAR IS WARM-UP AND IS NOT SCORED",
          ...(noHourly.length ? [`NO 1H HISTORY FOR ${noHourly.join(", ")} — THESE LEGS ARE MISSING FROM EVERY REBUILT SESSION AND THEIR PULL IS IN THE FORECAST'S σ INSTEAD`] : []),
        ],
      },
    };
    cacheSet(cacheKey, body);
    return NextResponse.json(body);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "history failed" }, { status: 502 });
  }
}

const isHitOutcome = (o: Outcome) => o === "HIT" || o === "FLAT_HIT";

/**
 * A rebuild is deterministic for a given index and window, and it costs 1-3s of
 * upstream series. React mounts twice in dev and the desk re-renders on market
 * and day changes, so without this the same 738 sessions get rebuilt several
 * times per visit. Keyed by symbol+window and held briefly: long enough to
 * absorb a double-mount, short enough that a new session's prints land.
 */
const REBUILD_TTL = 15 * 60_000;
const rebuildCache = new Map<string, { at: number; body: unknown }>();

function cacheGet(key: string): unknown | undefined {
  const hit = rebuildCache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > REBUILD_TTL) { rebuildCache.delete(key); return undefined; }
  return hit.body;
}
function cacheSet(key: string, body: unknown) {
  if (rebuildCache.size > 24) rebuildCache.clear();
  rebuildCache.set(key, { at: Date.now(), body });
}

/** First scored fold must leave room for the ridge's inner validation split. */
function block0(n: number): number {
  return Math.floor(n * 0.25);
}

/**
 * The "there is nothing to grade, and here is why" payload. Deliberately a
 * normal 200 with `graded: false` rather than an error: the desk is reporting a
 * measurement it cannot make, which is information, not a fault. The client
 * renders the reason in the panel so a missing scorecard never reads as a
 * missing market.
 *
 * Returns the BODY, not a response, because this is also what gets cached.
 * The previous build cached a sibling object that had dropped `skipReason`, so
 * the first visit explained itself and every visit inside the rebuild TTL
 * rendered a bare "NOT AVAILABLE" with no reason at all — the one case where
 * the desk had something to say and lost it.
 */
function skipBody(reason: string, days: number, target: unknown) {
  return {
    days, band: 0, gapGraded: 0, sessions: 0,
    upGaps: 0, dnGaps: 0, flatGaps: 0, gapHitPct: 0,
    graded: false,
    asOf: null,
    live: false,
    skipReason: reason,
    target,
    items: [],
  };
}


