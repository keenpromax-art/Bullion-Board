import { NextRequest, NextResponse } from "next/server";
import { yahooFetch } from "@/lib/yahoo";
import {
  CAPTURE_SLOTS, DAY_PROVENANCE, DECISION_MIN, GAP_INTERCEPT, INPUT_CLIP, MODEL_PROVENANCE, NIFTY_CLOSE_HHMM, OPENING_UNIVERSE,
  PRE_OPEN_LEGS, STALE_SHARE_WARN, TARGET_SESSION_LABEL, VIX_THRESHOLD,
  buildConfirm, buildDayScore, buildLegVote, buildScore, gapBand, gapState, istDateFromUnix, istHHMMFromUnix,
  istMinutes, istNow, istStamp, istUnix, nearestSlot, openingTarget, breadthKeyForTarget,
  pctChange, predictedSessionDate, round2, sessionDateLabel, sessionPhase, shouldBeLive,
  sinceCloseMove, targetLegOverlap, targetSession,
  vixCondition, vixRegime,
} from "@/lib/opening";
import type { GapState, HourPrint, LegSpec, LegVote, OpeningTarget, SessionPhase } from "@/lib/opening";

// Live pre-market snapshot for module 109 / FNC PRE.
//
// Every leg is fetched INDEPENDENTLY and in parallel. A leg that fails drops
// out of the forecast, lowers COVERAGE and WIDENS the forecast's σ by its
// typical pull — it is never silently replaced by a 0% move, because "no
// tape" and "flat tape" are very different pieces of information and
// conflating them manufactures conviction.
//
// HOW A LEG IS READ: its % move from the last 1h bar settled at Nifty's 15:30
// IST close to its live tick (or, once the 09:00 call has been struck, to the
// last bar settled by 09:00). One clock for every leg, because the gap is the
// open against Nifty's close: anything a market did before 15:30 IST Nifty had
// already seen. A market that has not traded since then (Asia before 04:30 IST)
// reads a genuine 0.
//
// WHICH MARKET. `?market=` picks the index whose opening gap is being called and
// whose own tape, session clock and breadth are shown. The ten legs and their
// reading rules are the SAME for every choice — they are an
// overnight information set, not an index — so switching markets changes the
// target, not the engine. What does change is whether the fitted forecast applies,
// which the wire states per market instead of assuming it: see OPENING_TARGETS
// for why a global market is served as a tape check rather than a call.

// ---- how each leg is read ----
// Every leg is one 60m chart over ten days: enough to find the bar that closed
// at Nifty's 15:30 IST reference after a long weekend or a market holiday, and
// the leg's own live tick rides along in `meta`. One shape for every leg, read
// by the same `sinceCloseMove` the rebuild uses.
const LEG_RANGE = "10d";
const STALE_MIN = 90;
const NSE_BUDGET_MS = 9000;
const NIFTY_SYMBOL = "^NSEI";
const DECISION_HHMM = `${String(Math.floor(DECISION_MIN / 60)).padStart(2, "0")}:${String(DECISION_MIN % 60).padStart(2, "0")}`;

// ---- raw chart plumbing ----
interface RawChart {
  meta: Record<string, any>;
  ts: number[];
  o: Array<number | null>;
  h: Array<number | null>;
  l: Array<number | null>;
  c: Array<number | null>;
}

const num = (v: unknown): number | null =>
  typeof v === "number" && isFinite(v) ? v : null;

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

function lastNonNull(arr: Array<number | null>): number | null {
  for (let i = arr.length - 1; i >= 0; i--) if (num(arr[i]) !== null) return arr[i] as number;
  return null;
}

async function fetchChart(symbol: string, range: string, interval: "60m" | "1d"): Promise<RawChart | null> {
  try {
    const r = await yahooFetch(
      `/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`,
      { next: { revalidate: 60 } }
    );
    const j = await r.json();
    const res = j?.chart?.result?.[0];
    if (!res) return null;
    const q = res.indicators?.quote?.[0] ?? {};
    return {
      meta: res.meta ?? {},
      ts: res.timestamp ?? [],
      o: q.open ?? [], h: q.high ?? [], l: q.low ?? [], c: q.close ?? [],
    };
  } catch {
    return null;
  }
}

/** The settled closes of a 60m chart, oldest first. */
function hourPrints(raw: RawChart): HourPrint[] {
  const out: HourPrint[] = [];
  for (let i = 0; i < raw.ts.length; i++) {
    const c = num(raw.c[i]);
    if (c !== null) out.push({ ts: raw.ts[i]!, close: c });
  }
  return out;
}

interface Reading {
  last: number | null;
  chg: number | null;
  barDate: string | null;
  tickAgeMin: number | null;
  /** true when the leg should be printing right now but the tape is old. */
  stale: boolean;
  /** the leg's market is shut at the decision minute: its move is a real 0. */
  priorOnly: boolean;
  /** set when the leg or its reference could not be trusted */
  issue: string | null;
}

const NO_READING: Reading = {
  last: null, chg: null, barDate: null, tickAgeMin: null,
  stale: false, priorOnly: false, issue: "NO TAPE",
};

/**
 * The leg's move since the Nifty close. `frozen` is the in-session case: the
 * call was struck at 09:00 and is shown as it was struck, from the last bar
 * settled by then — exactly what the rebuild reads — so the realised gap is
 * graded against the call that was made, not one re-struck at 11:00.
 */
async function readLeg(
  spec: LegSpec, refAt: number, decisionAt: number, frozen: boolean, decisionMin: number
): Promise<Reading> {
  const raw = await fetchChart(spec.symbol, LEG_RANGE, "60m");
  if (!raw) return { ...NO_READING, issue: `${spec.symbol} FEED DOWN` };
  const bars = hourPrints(raw);
  const px = num(raw.meta.regularMarketPrice);
  const tick = num(raw.meta.regularMarketTime);
  const live = !frozen && px !== null && tick !== null ? { price: px, at: tick } : null;
  const m = sinceCloseMove(bars, refAt, decisionAt, live);
  const priorOnly = !shouldBeLive(spec, decisionMin);
  const base: Reading = {
    last: m.last, chg: null,
    barDate: m.at !== null ? istDateFromUnix(m.at) : null,
    tickAgeMin: m.at !== null ? Math.max(0, Math.round((decisionAt - m.at) / 60)) : null,
    stale: false, priorOnly, issue: null,
  };
  if (m.ref === null) return { ...base, issue: "NO PRINT AT THE NIFTY CLOSE" };
  if (m.chg === null) return { ...base, issue: "NO PRINT SINCE THE NIFTY CLOSE" };
  if (Math.abs(m.chg) > spec.plausiblePct) return { ...base, issue: `MOVE ${m.chg.toFixed(1)}% PAST PLAUSIBILITY BAND` };
  // A leg that should be printing at the decision minute but whose last print
  // is old keeps a quarter of its pull. Only the live read can go stale: a
  // frozen 09:00 read is a settled 1h bar by construction.
  const stale = !frozen && !priorOnly && (base.tickAgeMin ?? 0) > STALE_MIN;
  return { ...base, chg: m.chg, stale };
}

/** India VIX level + session change from daily closes; the newest bar IS the level. */
function dailyReading(raw: RawChart, plausible: number): { last: number | null; chg: number | null; date: string | null } {
  const pts: Array<{ date: string; close: number }> = [];
  for (let i = 0; i < raw.ts.length; i++) {
    const c = num(raw.c[i]);
    if (c !== null) pts.push({ date: istDateFromUnix(raw.ts[i]!), close: c });
  }
  if (!pts.length) return { last: null, chg: null, date: null };
  const last = pts[pts.length - 1]!;
  const prev = pts.length > 1 ? pts[pts.length - 2]! : null;
  const chg = prev ? pctChange(last.close, prev.close) : null;
  return { last: last.close, chg: chg !== null && Math.abs(chg) <= plausible ? chg : null, date: last.date };
}

// ---- NSE official breadth (nseindia advance-decline scrape) ----
const NSE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

export interface BreadthRow {
  symbol: string; last: number; chgPct: number;
  volume: number; valueCr: number;
  status: "Advance" | "Decline" | "Unchanged";
}

type Triple = [number, number, number];
export interface BreadthFeed {
  adv: number; dec: number; unc: number;
  rows: BreadthRow[];
  matrix: Record<string, Triple>;
  source: "NSE" | "YAHOO";
}

async function nseBreadth(): Promise<BreadthFeed> {
  const base = {
    "User-Agent": NSE_UA, Accept: "*/*", "Accept-Language": "en-US,en;q=0.9",
    Referer: "https://www.nseindia.com/market-data/advance",
  };
  const home = await fetch("https://www.nseindia.com", { headers: base, signal: AbortSignal.timeout(7000) });
  if (!home.ok) throw new Error(`nse home ${home.status}`);
  const rawCookies: string[] =
    typeof (home.headers as any).getSetCookie === "function"
      ? (home.headers as any).getSetCookie()
      : (home.headers.get("set-cookie") ?? "").split(/,(?=[^;,]+=[^;,]+;)/);
  const cookie = rawCookies.map((c) => c.split(";")[0]).join("; ");
  const get = async (path: string) => {
    const r = await fetch(`https://www.nseindia.com${path}`, {
      headers: { ...base, Cookie: cookie }, signal: AbortSignal.timeout(9000),
    });
    if (!r.ok) throw new Error(`nse ${path} ${r.status}`);
    return r.json();
  };
  const j500 = await get("/api/equity-stock-indices?index=NIFTY%20500");
  const data500: any[] = j500?.data ?? [];
  const rows: BreadthRow[] = data500
    .filter((d) => d.symbol && !String(d.symbol).startsWith("NIFTY"))
    .map((d) => {
      const chg = Number(d.pChange ?? 0);
      return {
        symbol: String(d.symbol),
        last: Number(d.lastPrice ?? 0),
        chgPct: chg,
        volume: Number(d.totalTradedVolume ?? 0),
        valueCr: Math.round((Number(d.totalTradedValue ?? 0) / 1e7) * 100) / 100,
        status: chg > 0 ? "Advance" : chg < 0 ? "Decline" : "Unchanged",
      };
    });
  const jAll = await get("/api/allIndices");
  const pick = (name: string): Triple => {
    const f = (jAll?.data ?? []).find((d: any) => d.index === name);
    return [Number(f?.advances ?? 0), Number(f?.declines ?? 0), Number(f?.unchanged ?? 0)];
  };
  // Every segment the market selector can ask for, in one scrape. The headline
  // A/D is the SELECTED target's own segment — showing NIFTY 50 breadth while
  // the desk is calling NIFTY BANK is a mismatch dressed as a measurement.
  const matrix = {
    nifty50: pick("NIFTY 50"), n500: pick("NIFTY 500"),
    midcap: pick("NIFTY MIDCAP 150"), smallcap: pick("NIFTY SMALLCAP 250"),
    total: pick("NIFTY TOTAL MARKET"),
    bank: pick("NIFTY BANK"), it: pick("NIFTY IT"),
    pharma: pick("NIFTY PHARMA"), auto: pick("NIFTY AUTO"),
    sensex: pick("SENSEX"),
  };
  let [a50, d50, u50] = matrix.nifty50;
  if (!a50 && !d50 && rows.length) {
    const first50 = rows.slice(0, 50);
    a50 = first50.filter((r) => r.status === "Advance").length;
    d50 = first50.filter((r) => r.status === "Decline").length;
    u50 = first50.filter((r) => r.status === "Unchanged").length;
  }
  return { adv: a50, dec: d50, unc: u50, rows, matrix, source: "NSE" };
}

/** Yahoo fallback so the desk never renders an empty breadth panel. */
async function fallbackBreadth(): Promise<BreadthFeed> {
  const out: Array<BreadthRow | null> = new Array(OPENING_UNIVERSE.length).fill(null);
  let i = 0;
  async function worker() {
    while (i < OPENING_UNIVERSE.length) {
      const k = i++;
      const raw = await fetchChart(OPENING_UNIVERSE[k], "5d", "1d");
      if (!raw) continue;
      // Indian equities: the newest daily bar IS the latest session, forming or
      // settled — never drop it for staleness.
      const r = dailyReading(raw, 25);
      if (r.chg === null || r.last === null) continue;
      out[k] = {
        symbol: OPENING_UNIVERSE[k].replace(".NS", ""), last: r.last,
        chgPct: Math.round(r.chg * 100) / 100, volume: 0, valueCr: 0,
        status: r.chg > 0 ? "Advance" : r.chg < 0 ? "Decline" : "Unchanged",
      };
    }
  }
  await Promise.all(Array.from({ length: Math.min(12, OPENING_UNIVERSE.length) }, worker));
  const rows = out.filter((r): r is BreadthRow => r !== null);
  const adv = rows.filter((r) => r.status === "Advance").length;
  const dec = rows.filter((r) => r.status === "Decline").length;
  const unc = rows.filter((r) => r.status === "Unchanged").length;
  const z: Triple = [0, 0, 0];
  return {
    adv, dec, unc, rows, source: "YAHOO",
    matrix: { nifty50: [adv, dec, unc], n500: z, midcap: z, smallcap: z, total: z, bank: z, it: z, pharma: z, auto: z, sensex: z },
  };
}

/** NSE first (official), Yahoo universe second. Both fail open to null. */
async function breadthLeg(): Promise<BreadthFeed | null> {
  try {
    const nse = await withTimeout(nseBreadth(), NSE_BUDGET_MS, null);
    if (nse) return nse;
  } catch {
    /* fall through to the Yahoo proxy */
  }
  try {
    return await withTimeout(fallbackBreadth(), 10000, null);
  } catch {
    return null;
  }
}

const PHASE_LABEL: Record<SessionPhase, string> = {
  OVERNIGHT: "OVERNIGHT — FUTURES LIVE, ASIA NOT YET OPEN",
  PRE_OPEN: "PRE-OPEN — OVERNIGHT FUTURES + ASIA LEAD LIVE",
  OPENING_WINDOW: "OPENING WINDOW — FINAL CALL BEFORE THE 09:15 BELL",
  CASH_OPEN: "CASH OPEN — FIRST 15M, GAP FORMING",
  MIDDAY: "MIDDAY SESSION — INTRADAY OBSERVATION",
  CLOSE: "CLOSING SESSION — INTRADAY OBSERVATION",
  POST_CLOSE: "POST-CLOSE — INDIAN CASH SETTLED, TAPES ARE LAST-PRINT",
};

/**
 * Which cash session the published call is actually about.
 *
 * The wording names the DATE, not a relative adverb. "NEXT SESSION" cannot be
 * pinned to a day — on a Friday evening the reader has to work out for
 * themselves whether it means Saturday (there is none) or Monday — and it
 * could not be lined up against the accuracy scorecard's session log, which is
 * keyed by date. `sessionLabel` is the same "FRI 09 OCT" the log prints.
 */
function predictionTarget(
  phase: SessionPhase,
  t: OpeningTarget,
  sess: ReturnType<typeof targetSession>,
  sessionLabel: string
): string {
  if (t.mode === "TAPE_CHECK") {
    // A global market has no 09:15 IST bell. Naming one would be the desk
    // claiming to call an open it has never measured.
    return sess.state === "WEEKEND"
      ? `${t.label} — SHUT FOR THE WEEKEND`
      : `${t.label} — OWN SESSION ${sess.istLabel}`;
  }
  void phase;
  const day = sessionLabel && sessionLabel !== "—" ? sessionLabel : "NEXT SESSION";
  return `${t.label} — ${day} 09:15 IST OPEN`;
}

export async function GET(req: NextRequest) {
  // ?summary=1 is the 5-minute ticker chip: call + forecast + regime only.
  // Skips the NSE scrape, the intraday path and the per-stock rows entirely.
  const lite = req.nextUrl.searchParams.get("summary") === "1";
  // Which market the desk is being read for. An unknown key falls back to the
  // fitted index and says so, rather than silently serving a different market.
  const asked = (req.nextUrl.searchParams.get("market") ?? req.nextUrl.searchParams.get("target") ?? "").trim().toUpperCase();
  const t = openingTarget(asked);
  const unknownMarket = !!asked && t.key !== asked;
  const sess = targetSession(t);
  const now = istNow();
  const nowSec = Math.floor(Date.now() / 1000);
  const nowMin = istMinutes(now);
  const phase = sessionPhase(now);
  const todayIST = istDateFromUnix(nowSec);
  // A tape check never renders the confirm/gap model, so it never pays for the
  // NSE breadth scrape either.
  const wantBreadth = !lite && t.mode === "GAP_CALL";

  // WHICH CALL, FROM WHICH CLOSE. The target session is the one this call is
  // about; the reference is Nifty's 15:30 IST close on the session before it.
  // Once today's 09:00 has passed and today is the target, the call is shown
  // as it was struck at 09:00 rather than re-struck on a tape that already
  // contains the open.
  const targetDate = predictedSessionDate(phase, now);
  const frozen = targetDate === todayIST && nowMin >= DECISION_MIN;
  const decisionAt = frozen ? istUnix(todayIST, DECISION_HHMM) : nowSec;
  const decisionMin = frozen ? DECISION_MIN : nowMin;

  try {
    // Every leg tape, the target index, the Nifty session clock, VIX and the
    // breadth scrape run concurrently. The Nifty clock is needed before a leg
    // can be read, so it is fetched once and the legs wait on that one promise.
    const niftyP = fetchChart(NIFTY_SYMBOL, LEG_RANGE, "60m");
    const refP = niftyP.then((raw) => {
      const dates = raw ? Array.from(new Set(hourPrints(raw).map((b) => istDateFromUnix(b.ts)))).sort() : [];
      const prior = dates.filter((d) => d < targetDate);
      return prior.length ? prior[prior.length - 1]! : null;
    });
    const [refDate, legReads, idxRaw, vixRaw, breadth] = await Promise.all([
      refP,
      refP.then((rd) =>
        Promise.all(PRE_OPEN_LEGS.map((s) =>
          rd === null
            ? Promise.resolve<Reading>({ ...NO_READING, issue: "NO NIFTY CLOSE TO MEASURE FROM" })
            : readLeg(s, istUnix(rd, NIFTY_CLOSE_HHMM), decisionAt, frozen, decisionMin)
        ))
      ),
      t.symbol === NIFTY_SYMBOL ? niftyP : fetchChart(t.symbol, LEG_RANGE, "60m"),
      fetchChart("^INDIAVIX", "10d", "1d"),
      wantBreadth ? breadthLeg() : Promise.resolve(null),
    ]);

    const legs: LegVote[] = PRE_OPEN_LEGS.map((spec, i) =>
      buildLegVote(spec, {
        chg: legReads[i].chg,
        last: legReads[i].last,
        barDate: legReads[i].barDate,
        stale: legReads[i].stale,
        priorOnly: legReads[i].priorOnly,
      })
    );

    // leg-level integrity notes -> visible caveats, never silent drops
    const caveats: string[] = [];
    if (unknownMarket) caveats.push(`UNKNOWN MARKET "${asked}" — ${t.label} SERVED INSTEAD`);
    if (refDate === null) caveats.push("NIFTY SESSION CLOCK OFF — NO 15:30 IST CLOSE TO MEASURE THE LEGS FROM, SO NO CALL");
    if (frozen) caveats.push(`CALL AS STRUCK AT 09:00 IST — THE LEGS ARE READ FROM THE LAST 1H BAR SETTLED BY THEN, THE SAME WAY THE SCORECARD REBUILDS IT. THE NEXT SESSION'S CALL STARTS AT THE 15:30 IST CLOSE.`);
    // Which index the model was fitted on, stated once for every other choice.
    if (!t.calibrated) {
      caveats.push(t.mode === "TAPE_CHECK"
        ? `NO CALL PUBLISHED FOR ${t.label} — TAPE CHECK ONLY. THE FORECAST, THE GATE AND THE LEG WINDOWS BELOW ARE THE 09:00 IST INDIAN DESK'S, NOT ${t.label}'S.`
        : `FORECAST + PUBLISH GATE ARE THE NIFTY 50 FIT APPLIED TO ${t.label} — DIRECTION CARRIES, MAGNITUDE IS NOT MEASURED ON THIS INDEX.`);
    }
    const overlap = targetLegOverlap(t);
    if (overlap) caveats.push(`${t.label} IS ALSO THE \`${overlap}\` LEG IN THIS ENGINE — THE OVERNIGHT READ IS NOT INDEPENDENT OF IT`);
    if (!t.breadthIndex && t.mode === "GAP_CALL") {
      caveats.push(`NO ${t.label} ADVANCE/DECLINE FEED — NSE PUBLISHES A/D PER INDIAN INDEX ONLY`);
    } else if (t.breadthNote) {
      caveats.push(`BREADTH SEGMENT IS "${t.breadthIndex}" — ${t.breadthNote}`);
    }
    PRE_OPEN_LEGS.forEach((spec, i) => {
      const r = legReads[i];
      if (refDate !== null && r.issue) caveats.push(`${spec.short} NO READING — ${r.issue}; ITS PULL IS ADDED TO THE FORECAST'S UNCERTAINTY, NOT GUESSED`);
      else if (r.stale) caveats.push(`${spec.short} TAPE STALE ${r.tickAgeMin ?? "?"}M — PULL QUARTERED`);
      else if (r.chg !== null && Math.abs(r.chg) >= INPUT_CLIP) caveats.push(`${spec.short} MOVED ${r.chg.toFixed(1)}% — CAPPED AT ±${INPUT_CLIP}% BEFORE IT IS WEIGHTED`);
    });
    const shut = PRE_OPEN_LEGS.filter((s, i) => legReads[i].priorOnly && legReads[i].chg !== null);
    if (shut.length) caveats.push(`${shut.map((s) => s.short).join(", ")} ${shut.length === 1 ? "HAS" : "HAVE"} NOT TRADED SINCE THE NIFTY CLOSE — A 0% MOVE THERE IS A MEASUREMENT, NOT A GAP`);

    // ---- India VIX: level + session change, both from daily closes ----
    let vixLast: number | null = null, vixChg: number | null = null, vixDate: string | null = null;
    if (vixRaw) {
      const r = dailyReading(vixRaw, 60);
      vixLast = r.last; vixChg = r.chg; vixDate = r.date;
      if (r.chg === null) caveats.push(`INDIA VIX LEVEL ${vixLast?.toFixed(2) ?? "—"} — NO PRIOR CLOSE, REGIME FROM LEVEL ONLY`);
    } else {
      caveats.push("INDIA VIX TAPE OFF — THE PROBABILITY USES THE WIDER (VIX ≥ 13) RESIDUAL BAND");
    }
    const regime = vixRegime(vixLast);

    // ---- target index: live price, prior close, today's open, intraday path ----
    let nLast: number | null = null, nPrev: number | null = null, nOpen: number | null = null;
    let nHigh: number | null = null, nLow: number | null = null;
    let intraday: Array<{ time: string; open: number; high: number; low: number; close: number }> = [];
    if (idxRaw) {
      nLast = num(idxRaw.meta.regularMarketPrice) ?? lastNonNull(idxRaw.c);
      nPrev = num(idxRaw.meta.previousClose);
      const today: typeof intraday = [];
      for (let k = 0; k < idxRaw.ts.length; k++) {
        const c = num(idxRaw.c[k]);
        if (c === null || istDateFromUnix(idxRaw.ts[k]) !== todayIST) continue;
        today.push({
          time: istHHMMFromUnix(idxRaw.ts[k]),
          open: num(idxRaw.o[k]) ?? c, high: num(idxRaw.h[k]) ?? c,
          low: num(idxRaw.l[k]) ?? c, close: c,
        });
      }
      if (today.length) {
        nOpen = today[0].open;
        nHigh = Math.max(...today.map((b) => b.high));
        nLow = Math.min(...today.map((b) => b.low));
        if (!lite) intraday = today;
      }
      if (nLast === null || nPrev === null) caveats.push(`${t.label} TAPE PARTIAL — THE GAP CANNOT BE MEASURED`);
      else if (!today.length && sess.state !== "WEEKEND") {
        caveats.push(`${t.label} HAS NOT OPENED TODAY ON THIS CLOCK — IT OPENS ${sess.istLabel}. GAP AND CONFIRM STAY DASHED UNTIL THEN.`);
      }
    } else {
      caveats.push(`${t.label} TAPE OFF — GAP AND CONFIRM MODEL UNAVAILABLE`);
    }
    const gap: GapState = gapState(nOpen, nPrev, nLast);

    // ---- the pre-open model ----
    const predict = buildScore(legs, regime);
    const egapPct = predict.expectedGapPct;
    // Points are only published for a market the call is actually about: the
    // percent is a NIFTY 50 fit, so turning it into another index's points
    // would be inventing a number in that index's own units.
    const egapPts = t.mode === "GAP_CALL" && egapPct !== null && nPrev ? (egapPct / 100) * nPrev : null;
    const scope = t.mode === "GAP_CALL" ? "" : "INDIAN OPEN: ";
    if (predict.verdict === "NO_DATA")
      caveats.push(`${scope}LEG COVERAGE ${(predict.coverage * 100).toFixed(0)}% BELOW FLOOR — NO DIRECTION PUBLISHED`);
    else if (predict.verdict === "FLAT")
      caveats.push(`${scope}FORECAST GAP ${egapPct === null ? "—" : `${egapPct >= 0 ? "+" : ""}${egapPct.toFixed(2)}%`} DOES NOT CLEAR THE ±${predict.gate.toFixed(2)}% PUBLISH GATE — STAND ASIDE`);
    if (predict.staleShare >= STALE_SHARE_WARN)
      caveats.push(`${(predict.staleShare * 100).toFixed(0)}% OF REPORTING WEIGHT IS STALE — THE FORECAST'S σ IS WIDENED TO ${predict.sigmaPct.toFixed(2)}%`);
    if (egapPct !== null && Math.abs(egapPct) < 0.15)
      caveats.push(`${scope}FORECAST GAP ${egapPct >= 0 ? "+" : ""}${egapPct.toFixed(2)}% IS INSIDE THE ±0.15% NO-EDGE BAND`);

    // ---- the day model: the whole session's move, built on the gap forecast ----
    // Only for a fitted GAP_CALL market: a transferred index gets the gap call
    // (direction carries) but not a close-to-close probability measured elsewhere.
    const day = t.mode === "GAP_CALL" && t.calibrated ? buildDayScore(predict) : null;
    if (day?.missing.length)
      caveats.push(`DAY MODEL: NO ${day.missing.join(", ")} READING — ITS σ IS WIDENED TO ${day.sigmaPct.toFixed(2)}%`);

    // ---- breadth, and whether it is even admissible ----
    const sessionFresh = !!breadth?.rows.length && !!nOpen;
    let breadthOut: Record<string, unknown> | null = null;
    let breadthProxy = false;
    if (breadth) {
      // The headline A/D is the SELECTED index's own segment when NSE prints
      // one. Falling back to NIFTY 50 is allowed but labelled, because a
      // NIFTY-50 breadth number next to a NIFTY BANK call is a mismatch.
      const bKey = breadthKeyForTarget(t);
      const own = bKey ? breadth.matrix[bKey] : undefined;
      const ownUsable = !!own && own[0] + own[1] + own[2] > 0;
      const head: Triple = ownUsable ? own! : [breadth.adv, breadth.dec, breadth.unc];
      const headLabel = ownUsable ? t.breadthIndex! : "NIFTY 50";
      const proxy = !ownUsable && !!t.breadthIndex;
      breadthProxy = proxy;
      const total = head[0] + head[1] + head[2];
      const sorted = [...breadth.rows].sort((a, c) => c.chgPct - a.chgPct);
      breadthOut = {
        adv: head[0], dec: head[1], unc: head[2], total,
        pct: total ? Math.round(((head[0] - head[1]) / total) * 10000) / 100 : null,
        sentiment: total ? (head[0] > head[1] ? "BULLISH" : head[1] > head[0] ? "BEARISH" : "NEUTRAL") : null,
        matrix: breadth.matrix, source: breadth.source,
        label: headLabel, proxy, note: proxy ? `NSE PRINTED NO A/D FOR "${t.breadthIndex}" — NIFTY 50 IS SHOWN AS A PROXY, NOT AS ${t.label} BREADTH` : t.breadthNote ?? null,
        sessionFresh, universe: breadth.rows.length,
        gainers: lite ? [] : sorted.slice(0, 5),
        losers: lite ? [] : sorted.slice(-5).reverse(),
        rows: lite ? [] : breadth.rows,
      };
      if (proxy) caveats.push(`NO ${t.breadthIndex} ADVANCE/DECLINE IN THE FEED — NIFTY 50 A/D SHOWN AS A PROXY`);
      if (!sessionFresh) caveats.push("BREADTH IS FROM THE LAST COMPLETED SESSION — A 09:00 IST A/D SNAPSHOT IS NOT RECONSTRUCTABLE, SO IT IS EXCLUDED FROM THE CALL");
    } else if (!lite && t.mode === "GAP_CALL") {
      caveats.push("NSE BREADTH FEED OFF — CONFIRM MODEL RUNS ON THE GAP ALONE");
    }
    // A proxy A/D must not grade the call it is standing in for, and a tape
    // check has no call to grade — so the confirm model is not merely hidden in
    // the UI, it is never computed for those cases.
    const confirm = t.mode !== "GAP_CALL"
      ? null
      : buildConfirm(
          gap,
          breadth && !breadthProxy ? { adv: breadth.adv, dec: breadth.dec, unc: breadth.unc } : null,
          egapPct
        );

    return NextResponse.json({
      fetchedAtIST: istStamp(),
      phase, phaseLabel: PHASE_LABEL[phase], target: predictionTarget(phase, t, sess, sessionDateLabel(predictedSessionDate(phase, now))),
      // The calendar day the call is about, so the target string is a date and
      // not an adjective. The scorecard's session log is keyed the same way.
      sessionDate: predictedSessionDate(phase, now),
      sessionDateLabel: sessionDateLabel(predictedSessionDate(phase, now)),
      currentSlot: nearestSlot(), slots: CAPTURE_SLOTS,
      decisionMinuteIST: DECISION_HHMM,
      market: {
        key: t.key, label: t.label, symbol: t.symbol, venue: t.venue, group: t.group,
        mode: t.mode, calibrated: t.calibrated, alsoLeg: t.alsoLeg,
        legOverlap: targetLegOverlap(t),
        profile: t.profile, instrument: t.instrument, read: t.read,
        breadthIndex: t.breadthIndex ?? null, breadthNote: t.breadthNote ?? null,
        session: {
          state: sess.state, label: TARGET_SESSION_LABEL[sess.state],
          istWindow: sess.istLabel, toOpenMin: sess.toOpen,
          localWindow: `${t.openHHMM}–${t.closeHHMM} ${t.tz}`,
        },
      },
      index: {
        label: t.label, symbol: t.symbol,
        last: nLast, prevClose: nPrev, open: nOpen, high: nHigh, low: nLow,
        chg: pctChange(nLast, nPrev), session: sessionFresh,
        range: nHigh !== null && nLow !== null ? nHigh - nLow : null,
        date: todayIST, bars: intraday.length,
      },
      gap,
      vix: { last: vixLast, chg: vixChg, date: vixDate, regime, cond: vixCondition(vixLast), threshold: VIX_THRESHOLD },
      breadth: breadthOut,
      predict,
      forecast: {
        expectedGapPct: egapPct,
        expectedGapPts: egapPts === null ? null : round2(egapPts),
        probUp: t.mode === "GAP_CALL" ? predict.probUp : null,
        probDirectional: t.mode === "GAP_CALL" ? predict.probDirectional : null,
        band: predict.band,
        bandLabel: gapBand(regime).label,
        interceptPct: GAP_INTERCEPT,
        residualSdPct: gapBand(regime).residSd,
        sigmaPct: predict.sigmaPct,
        gate: predict.gate,
        calibrated: t.calibrated,
        note: "GAP = INTERCEPT + Σ BETA × LEG MOVE SINCE THE NIFTY CLOSE (EACH CAPPED AT ±3%). P(UP) = Φ(GAP ÷ σ), σ = THE REGIME'S OUT-OF-SAMPLE RESIDUAL WIDENED FOR ANY MISSING OR STALE LEG. SCORE = 2·P(UP) − 1.",
      },
      day: day ? { ...day, model: DAY_PROVENANCE } : null,
      reference: {
        niftyCloseDate: refDate,
        niftyCloseIST: NIFTY_CLOSE_HHMM,
        frozen,
        decisionIST: frozen ? DECISION_HHMM : istHHMMFromUnix(nowSec),
      },
      model: MODEL_PROVENANCE,
      confirm,
      intraday,
      caveats,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "snapshot failed" },
      { status: 502 }
    );
  }
}
