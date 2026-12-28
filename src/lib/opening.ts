// Opening-desk prediction engine (module 109 / FNC PRE).
// Pure math only — every fetch lives in /api/opening/*.
//
// MODEL: ten overnight legs, each read as its % MOVE SINCE NIFTY'S 15:30 IST
// CLOSE -> capped at ±3% -> a fitted linear FORECAST of the opening gap in
// percent -> a probability against the regime's measured forecast error ->
// THE OPENING SCORE (2·P(up) − 1) and a gated verdict.
//
// Design rules, and the measurement behind each one. Every constant below was
// produced by /api/opening/history's zero-lookahead rebuild over 589 Nifty
// sessions (2024-08-05 -> 2026-12-21) and checked walk-forward out of sample.
//
//   1. ONE CLOCK. The gap is the open against Nifty's own close, so every leg
//      is measured from that same minute. Reading each market against its own
//      previous close is what the previous engine did, and it is the single
//      largest reason its forecast was weak (see PRE_OPEN_LEGS).
//   2. SIZE, NOT JUST SIGN. The forecast is a weighted sum of the moves, in
//      gap percent; the score is a probability derived from it.
//   3. FITTED WEIGHTS, SIGN-CONSTRAINED. A leg keeps its economic sign or
//      drops to zero; a fit is never allowed to make a weaker rupee bullish.
//   4. COVERAGE. A leg with no tape is not a 0% move. It lowers coverage and
//      widens the forecast's uncertainty; it is never replaced by a guess.
//   5. GATING. |expected gap| below EGAP_MIN is FLAT = STAND ASIDE.
//   6. NO LOOKAHEAD. The rebuild reads only 1h bars that had fully settled by
//      09:00 IST, through the same functions the live route uses.
export const IST_OFFSET_SEC = 19800;
export const VIX_THRESHOLD = 15.0;

// ---- NSE fallback breadth universe (only used if nseindia.com is down) ----
export const OPENING_UNIVERSE = [
  "RELIANCE.NS", "HDFCBANK.NS", "BHARTIARTL.NS", "ICICIBANK.NS", "INFY.NS", "TCS.NS",
  "SBIN.NS", "ITC.NS", "HINDUNILVR.NS", "LT.NS", "BAJFINANCE.NS", "HCLTECH.NS",
  "MARUTI.NS", "SUNPHARMA.NS", "NTPC.NS", "ONGC.NS", "KOTAKBANK.NS", "M&M.NS",
  "AXISBANK.NS", "TATAMOTORS.NS", "TITAN.NS", "ULTRACEMCO.NS", "POWERGRID.NS",
  "ADANIENT.NS", "ADANIPORTS.NS", "TATASTEEL.NS", "JSWSTEEL.NS", "COALINDIA.NS",
  "GRASIM.NS", "TECHM.NS", "WIPRO.NS", "NESTLEIND.NS", "BRITANNIA.NS", "EICHERMOT.NS",
  "HEROMOTOCO.NS", "BAJAJ-AUTO.NS", "DRREDDY.NS", "CIPLA.NS", "APOLLOHOSP.NS",
  "DIVISLAB.NS", "BAJAJFINSV.NS", "SBILIFE.NS", "HDFCLIFE.NS", "INDUSINDBK.NS",
  "SHRIRAMFIN.NS", "TATACONSUM.NS", "TRENT.NS", "BEL.NS", "BPCL.NS", "HINDALCO.NS",
];

export const CAPTURE_SLOTS = [
  "09:00", "09:30", "10:30", "11:30", "12:30",
  "13:30", "14:30", "15:30", "16:00", "21:00",
];

// ---- IST clock + cash session ----
export const CASH_OPEN_MIN = 9 * 60 + 15;   // 09:15
export const CASH_CLOSE_MIN = 15 * 60 + 30;  // 15:30
/** The minute the pre-open call is struck. Everything is read as of here. */
export const DECISION_MIN = 9 * 60;

export type SessionPhase =
  | "OVERNIGHT" | "PRE_OPEN" | "OPENING_WINDOW" | "CASH_OPEN" | "MIDDAY" | "CLOSE" | "POST_CLOSE";

export type Verdict = "GREEN" | "RED" | "FLAT" | "NO_DATA";

export function istNow(): Date {
  return new Date(Date.now() + (330 + new Date().getTimezoneOffset()) * 60000);
}

export function istHHMM(d: Date = istNow()): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function istStamp(d: Date = istNow()): string {
  const days = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return `${days[d.getDay()]}, ${String(d.getDate()).padStart(2, "0")} ${months[d.getMonth()]} ${d.getFullYear()} — ${istHHMM(d)} IST`;
}

export function minutesToHHMM(m: number): string {
  const v = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
}

export function istMinutes(d: Date = istNow()): number {
  return d.getHours() * 60 + d.getMinutes();
}

// Yahoo stamps are epoch seconds. NSE/IST-dated series must be resolved in IST
// or a bar silently lands on the previous calendar day.
export function istDateFromUnix(ts: number): string {
  return new Date((ts + IST_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
}

export function istHHMMFromUnix(ts: number): string {
  const d = new Date((ts + IST_OFFSET_SEC) * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** Unix seconds for `YYYY-MM-DD hhmm` in IST. */
export function istUnix(date: string, hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000) + h * 3600 + m * 60 - IST_OFFSET_SEC;
}

export function sessionPhase(d: Date = istNow()): SessionPhase {
  const m = istMinutes(d);
  if (m < 4 * 60) return "OVERNIGHT";
  if (m < 8 * 60 + 45) return "PRE_OPEN";
  if (m < CASH_OPEN_MIN) return "OPENING_WINDOW";
  if (m < 9 * 60 + 30) return "CASH_OPEN";
  if (m < 13 * 60 + 30) return "MIDDAY";
  if (m < CASH_CLOSE_MIN) return "CLOSE";
  return "POST_CLOSE";
}

/**
 * The calendar date the published call is actually ABOUT.
 *
 * The desk only ever said "TODAY 09:15 IST OPEN" or "NEXT SESSION 09:15 IST
 * OPEN", so "tomorrow" was never a date the reader could pin down — and the
 * accuracy scorecard's session log is keyed by DATE, which made the two
 * surfaces impossible to line up. This resolves the target session to an actual
 * calendar day, rolling forward over Sat/Sun.
 *
 * There is deliberately NO exchange holiday calendar here: NSE holidays are not
 * published as machine data this module can read, and guessing one would mean
 * the desk confidently naming a session that does not exist. A holiday morning
 * therefore reads as the next weekday, which is a defensible answer rather
 * than a fabricated one.
 *
 * Until today's 15:30 IST close the call is about TODAY: after the bell the
 * desk shows the call as it was struck at 09:00, so the realised gap and the
 * confirm model grade the call that was actually made. The next session's
 * call only exists once Nifty has closed, because every leg is measured from
 * that close.
 */
export function predictedSessionDate(phase: SessionPhase, now: Date = istNow()): string {
  const isToday = phase !== "POST_CLOSE";
  // `now` carries IST in its local fields (see istNow), so read those directly.
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  if (!isToday) d.setUTCDate(d.getUTCDate() + 1);
  // Roll off the weekend. At most two hops, so a Saturday rolls to Monday.
  for (let guard = 0; guard < 3; guard++) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.toISOString().slice(0, 10);
}

/** "FRI 09 OCT" — the short form the hero and the session log both use. */
const MONTH_ABBR = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DOW_ABBR = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export function sessionDateLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return "—";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${DOW_ABBR[d.getUTCDay()]} ${m[3]} ${MONTH_ABBR[Number(m[2]) - 1]}`;
}

export function nearestSlot(hhmm: string = istHHMM()): string {
  const [h, m] = hhmm.split(":").map(Number);
  const target = h * 60 + m;
  let best = CAPTURE_SLOTS[0], bestDiff = Infinity;
  for (const s of CAPTURE_SLOTS) {
    const [sh, sm] = s.split(":").map(Number);
    const diff = Math.abs(sh * 60 + sm - target);
    if (diff < bestDiff) { bestDiff = diff; best = s; }
  }
  return best;
}

// ---- Target markets -------------------------------------------------------
// "Which market am I trying to see." The overnight information set is global
// and shared — the same ten legs read the same way for every target. What
// changes with the target is (a) whose OPENING GAP is being called, (b) whose
// own tape, session clock and breadth are shown, and (c) whether the fitted
// gap band and publish gate actually apply to that index.
//
// WHICH MARKETS ARE OFFERED, AND WHY THE LIST STOPS WHERE IT DOES. Every entry
// below was checked against the live Yahoo chart feed; nothing is offered that
// cannot be fetched. A market is NOT offered unless the desk can say something
// defensible about it:
//
//   INDIA  All Indian cash indices ring the same 09:15 IST bell, are
//          conditioned on the same India-VIX regime, and read off the same
//          overnight legs, so the call transfers as a DIRECTION and the
//          magnitude is flagged as a transfer wherever it is not fitted.
//   GLOBAL The engine publishes NO pre-open call for another venue's opening.
//          A US open is a ~19:00 IST decision and the admissible leg set at that
//          minute is not the one read at 09:00 IST; the gap bands were measured
//          on an Indian index; and on top of that, SPX/NDX/DJI/N225/HSI are
//          already legs in the engine, so grading their gap against the tape
//          is partly grading the tape against itself. Those markets are offered
//          as a TAPE CHECK — their own live session, their realised open, and
//          the overnight read attached as context — not as a call.

export type MarketGroup = "INDIA" | "GLOBAL";

/**
 * GAP_CALL — the desk publishes the full pre-open call for this index.
 * TAPE_CHECK — the desk shows this market's own session and the engine's
 *   overnight read as context, and refuses to grade the gap against a tape the
 *   index is itself a component of.
 */
export type TargetMode = "GAP_CALL" | "TAPE_CHECK";

export interface OpeningTarget {
  key: string;
  label: string;
  symbol: string;
  venue: string;
  group: MarketGroup;
  mode: TargetMode;
  /** NSE allIndices row name — that segment's own advance/decline. */
  breadthIndex?: string;
  /** Why the breadth segment is not an exact match for this index. */
  breadthNote?: string;
  /** IANA zone of the target's cash session. IST timing is derived from this. */
  tz: string;
  /** The target's cash session in its own local wall clock. */
  openHHMM: string;
  closeHHMM: string;
  /** The gap band and the publish gate were fitted on THIS index. One only. */
  calibrated: boolean;
  /** What the index is. Composition and structure only — no invented weights. */
  profile: string;
  /** The instrument that actually carries the view. */
  instrument: string;
  /** What a trader should read FIRST on this index out of the overnight tape. */
  read: string;
  /** TRUE when this index is also one of the engine's own legs. */
  alsoLeg: boolean;
}

export const OPENING_TARGETS: OpeningTarget[] = [
  {
    key: "NIFTY", label: "NIFTY 50", symbol: "^NSEI", venue: "NSE", group: "INDIA",
    mode: "GAP_CALL", breadthIndex: "NIFTY 50", tz: "Asia/Kolkata",
    openHHMM: "09:15", closeHHMM: "15:30", calibrated: true, alsoLeg: false,
    profile: "50 NSE-LISTED LARGE CAPS ACROSS EVERY SECTOR. THE BROADEST SINGLE READ ON INDIAN EQUITY RISK — AND THE ONLY INDEX THIS ENGINE WAS MEASURED AGAINST.",
    instrument: "NIFTY FUTURES ON NSE FOR THE CASH SESSION, OR THE NIFTYBEES ETF WHEN THE POSITION IS NOT HELD TO THE BELL.",
    read: "THE ENGINE'S HOME TAPE. EVERY LEG WEIGHT, EVERY GAP BAND AND THE PUBLISH GATE BELOW WERE FITTED ON THIS INDEX'S OWN OPENING GAP, SO THIS IS THE ONE SELECTION WHERE THE MAGNITUDE IS A MEASUREMENT RATHER THAN A TRANSFER.",
  },
  {
    key: "BANKNIFTY", label: "NIFTY BANK", symbol: "^NSEBANK", venue: "NSE", group: "INDIA",
    mode: "GAP_CALL", breadthIndex: "NIFTY BANK", tz: "Asia/Kolkata",
    openHHMM: "09:15", closeHHMM: "15:30", calibrated: false, alsoLeg: false,
    profile: "BANKING HEAVY — LARGE PRIVATE-SECTOR BANKS AND THE HIGHEST-BETA BANK NAMES. IT IS A RATE, CREDIT AND GLOBAL-BANK TAPE BEFORE IT IS A BROAD-MARKET TAPE.",
    instrument: "BANK NIFTY FUTURES ON NSE. THE OTHER INDIAN INDEX WITH A FUTURES CONTRACT DEEP ENOUGH TO CARRY AN OVERNIGHT POSITION.",
    read: "READ THE RATES AND DOLLAR LEGS BEFORE THE EQUITY LEGS. THE US 10-YEAR, THE DOLLAR AND THE US CASH SET MOVE THIS INDEX MORE CLEANLY THAN THEY MOVE NIFTY 50, AND THE INDIA-VOL REGIME CONDITION IS HERE REALLY A US-RATES CONDITION. THE FITTED BAND IS THE NIFTY 50 BAND — DIRECTION CARRIES, MAGNITUDE IS A TRANSFER.",
  },
  {
    key: "MIDCPNIFTY", label: "NIFTY MIDCAP 50", symbol: "^NSEMDCP50", venue: "NSE", group: "INDIA",
    mode: "GAP_CALL", breadthIndex: "NIFTY MIDCAP 150",
    breadthNote: "NSE PUBLISHES ITS ADVANCE/DECLINE UNDER THE MIDCAP 150 NAME; THE MIDCAP 50 SEGMENT IS NOT IN THE FEED.",
    tz: "Asia/Kolkata", openHHMM: "09:15", closeHHMM: "15:30", calibrated: false, alsoLeg: false,
    profile: "THE MID-CAP TIER. SMALLER FLOAT, HIGHER BETA, THINNER LIQUIDITY — ITS GAPS ARE LARGER THAN THE HEADLINE INDEX'S AND ITS FIRST-PRINT DISLOCATION IS BIGGER TOO.",
    instrument: "MIDCAP NIFTY FUTURES ON NSE — CARRY CAPACITY IS THINNER THAN THE HEADLINE INDEX, SO THE SAME POSITION IS HARDER TO EXIT.",
    read: "A NIFTY-SIZED GAP MEANS SOMETHING DIFFERENT HERE. THIS TIER CARRIES MORE DOMESTIC, NON-ARBITRAGED FIRST-PRINT FLOW, SO THE DIRECTION IS USUALLY RIGHT AND THE MAGNITUDE USUALLY OVERSHOOTS. THE FITTED BAND IS NOT THE RIGHT SCALE HERE — READ THE PERCENT AS A DIRECTION ONLY.",
  },
  {
    key: "SENSEX", label: "SENSEX", symbol: "^BSESN", venue: "BSE", group: "INDIA",
    mode: "GAP_CALL", breadthIndex: "SENSEX", tz: "Asia/Kolkata",
    openHHMM: "09:15", closeHHMM: "15:30", calibrated: false, alsoLeg: false,
    profile: "30 BLUE CHIPS ON THE BOMBAY EXCHANGE — THE OTHER HEADLINE INDIA BENCHMARK. HEAVY OVERLAP WITH NIFTY 50 BUT A DIFFERENT WEIGHTING, A DIFFERENT VENUE AND A DIFFERENT CONSTITUENT COUNT.",
    instrument: "BSE SENSEX FUTURES, OR THE SENSEXBEES ETF FOR CASH EXPOSURE.",
    read: "THE CONSTITUENT OVERLAP IS WHY THE DIRECTION CARRIES OVER FROM THE NIFTY FIT AND THE WEIGHTING IS WHY THE MAGNITUDE DOES NOT. BREADTH IS LEGITIMATE HERE: EVERY SENSEX NAME IS ALSO NSE-LISTED, SO THE NSE ADVANCE/DECLINE FEED IS THE RIGHT ONE.",
  },
  {
    key: "NIFTYIT", label: "NIFTY IT", symbol: "^CNXIT", venue: "NSE", group: "INDIA",
    mode: "GAP_CALL", breadthIndex: "NIFTY IT", tz: "Asia/Kolkata",
    openHHMM: "09:15", closeHHMM: "15:30", calibrated: false, alsoLeg: false,
    profile: "INFORMATION TECHNOLOGY ONLY. THE MOST OVERSEAS-EXPOSED INDIAN TIER: US TECH EARNINGS, THE DOLLAR AND THE US CASH TAPE DOMINATE ITS OPEN.",
    instrument: "NIFTY IT FUTURES ON NSE — LIQUID, AND THE PUREST WAY TO EXPRESS THE US-TAPE READ WITHOUT THE REST OF THE MARKET IN THE TRADE.",
    read: "THE MOST DIRECTLY LEGGED TARGET IN THE DESK. NASDAQ, THE DOLLAR, THE US 10-YEAR AND THE VIX ARE ITS OWN COMPONENTS RATHER THAN ITS PROXIES, SO THE CALL IS SHARPEST HERE — AND MOST CIRCULAR, BECAUSE THOSE LEGS ARE ALSO IN THE AVERAGE THAT PRODUCED IT.",
  },
  {
    key: "NIFTYPHARMA", label: "NIFTY PHARMA", symbol: "^CNXPHARMA", venue: "NSE", group: "INDIA",
    mode: "GAP_CALL", breadthIndex: "NIFTY PHARMA", tz: "Asia/Kolkata",
    openHHMM: "09:15", closeHHMM: "15:30", calibrated: false, alsoLeg: false,
    profile: "PHARMA AND HEALTHCARE. DEFENSIVE AND IMPORT-LEANING — RUPEE AND US REGULATORY HEADLINES HIT IT DIRECTLY, AND IT USUALLY DOES THE OPPOSITE OF THE BROAD INDEX.",
    instrument: "NIFTY PHARMA FUTURES ON NSE.",
    read: "READ THE RUPEE LEG FIRST. A DXY MOVE IS A PHARMA EVENT HERE AND MOSTLY NOISE FOR THE BROAD INDEX, SO A RUPEE-LED OVERNIGHT TAPE THAT FLIPS NIFTY SHOULD NOT BE READ AS A PHARMA CALL.",
  },
  {
    key: "NIFTYAUTO", label: "NIFTY AUTO", symbol: "^CNXAUTO", venue: "NSE", group: "INDIA",
    mode: "GAP_CALL", breadthIndex: "NIFTY AUTO", tz: "Asia/Kolkata",
    openHHMM: "09:15", closeHHMM: "15:30", calibrated: false, alsoLeg: false,
    profile: "AUTOMOBILES AND AUTO COMPONENTS. THE MOST GLOBAL DEMAND-SENSITIVE INDIAN TIER — OIL, THE US/EU REGULATORY TAPE AND THE RUPEE ALL FEED IT.",
    instrument: "NIFTY AUTO FUTURES ON NSE.",
    read: "CRUDE IS THE LEAD LEG HERE, NOT THE US FUTURES. AN OIL SPIKE IS DIRECTLY BEARISH FOR THIS INDEX, AND THE ENGINE'S CRUDE LEG IS INVERTED FOR EXACTLY THAT REASON — WATCH IT BEFORE THE EQUITY LEGS.",
  },
  {
    key: "SPX", label: "S&P 500", symbol: "^GSPC", venue: "NYSE", group: "GLOBAL",
    mode: "TAPE_CHECK", tz: "America/New_York", openHHMM: "09:30", closeHHMM: "16:00",
    calibrated: false, alsoLeg: false,
    profile: "THE US LARGE-CAP BENCHMARK. THE ENGINE'S `ES` LEG IS ITS FUTURE, SO IT IS NOT AN INDEPENDENT READ OF THE OVERNIGHT TAPE.",
    instrument: "E-MINI S&P FUTURES (ES) FOR THE OVERNIGHT SESSION; CASH INDEX POSITIONS ARE A DIFFERENT MARKET WITH DIFFERENT HOURS.",
    read: "NO CALL IS PUBLISHED FOR THIS OPEN. THE US CASH OPEN IS ~19:00 IST (18:30 IST DURING US STANDARD TIME) AND THE LEGS THAT ARE ADMISSIBLE AT THAT MINUTE ARE NOT THE ONES READ AT 09:00 IST. WHAT IS SHOWN IS THIS MARKET'S OWN SESSION AND THE INDIAN-SESSION OVERNIGHT READ ATTACHED AS CONTEXT.",
  },
  {
    key: "NDX", label: "NASDAQ COMP", symbol: "^IXIC", venue: "NASDAQ", group: "GLOBAL",
    mode: "TAPE_CHECK", tz: "America/New_York", openHHMM: "09:30", closeHHMM: "16:00",
    calibrated: false, alsoLeg: false,
    profile: "THE NASDAQ COMPOSITE. NOT A LEG IN THE ENGINE — NASDAQ FUTURES WERE TESTED AND FITTED TO ZERO WEIGHT ONCE THE DOW AND S&P FUTURES WERE IN — BUT IT MOVES WITH THEM, SO THE OVERNIGHT READ IS NOT INDEPENDENT OF IT.",
    instrument: "E-MINI NASDAQ FUTURES (NQ).",
    read: "NO CALL IS PUBLISHED FOR THIS OPEN. SEE THE TAPE-CHECK REASON ON THE S&P 500 SELECTION — IT IS IDENTICAL.",
  },
  {
    key: "DJI", label: "DOW JONES", symbol: "^DJI", venue: "NYSE", group: "GLOBAL",
    mode: "TAPE_CHECK", tz: "America/New_York", openHHMM: "09:30", closeHHMM: "16:00",
    calibrated: false, alsoLeg: false,
    profile: "30 US BLUE CHIPS, PRICE-WEIGHTED. ITS FUTURE IS THE ENGINE'S `YM` LEG — THE US INPUT THE FIT WEIGHTS MOST — SO THE OVERNIGHT READ IS LARGELY BUILT FROM IT.",
    instrument: "E-MINI DOW FUTURES (YM).",
    read: "NO CALL IS PUBLISHED FOR THIS OPEN. SEE THE TAPE-CHECK REASON ON THE S&P 500 SELECTION.",
  },
  {
    key: "N225", label: "NIKKEI 225", symbol: "^N225", venue: "TSE", group: "GLOBAL",
    mode: "TAPE_CHECK", tz: "Asia/Tokyo", openHHMM: "09:00", closeHHMM: "15:30",
    calibrated: false, alsoLeg: true,
    profile: "JAPAN'S PRICE-WEIGHTED BLUE CHIP INDEX AND THE ENGINE'S `N225` ASIA LEAD — THE LEG THAT OPENS 05:30 IST, THE EARLIEST PRINT THE INDIAN OPEN GETS TO SEE.",
    instrument: "NIKKEI 225 FUTURES ON CME.",
    read: "NO CALL IS PUBLISHED FOR THIS OPEN. ITS SESSION IS ALREADY HALF OVER BY THE TIME THE INDIAN BELL RINGS, SO ITS PRINT IS PART OF THE INDIAN CALL'S INPUT AND CANNOT ALSO BE ITS OUTPUT.",
  },
  {
    key: "HSI", label: "HANG SENG", symbol: "^HSI", venue: "HKEX", group: "GLOBAL",
    mode: "TAPE_CHECK", tz: "Asia/Hong_Kong", openHHMM: "09:30", closeHHMM: "16:00",
    calibrated: false, alsoLeg: true,
    profile: "HONG KONG'S MAIN INDEX AND THE ENGINE'S `HSI` ASIA LEG — OPENS 07:00 IST AND CLOSES BEFORE THE INDIAN BELL.",
    instrument: "HANG SENG INDEX FUTURES ON HKEX.",
    read: "NO CALL IS PUBLISHED FOR THIS OPEN. LIKE NIKKEI, IT IS AN INPUT TO THE 09:00 IST INDIAN READ, SO IT CANNOT BE GRADED BY IT.",
  },
];

export { DEFAULT_TARGET_KEY } from "./defaults";

/** Why each market group is offered on the terms it is offered. Rendered on the rail. */
export const MARKET_GROUP_NOTE: Record<MarketGroup, string> = {
  INDIA:
    "SAME BELL, SAME INDIA-VOL REGIME, SAME TEN OVERNIGHT LEGS — THE CALL IS PUBLISHED IN FULL. THE BETAS, RESIDUAL BANDS AND GATE WERE FITTED ON NIFTY 50 ALONE, SO EVERY OTHER INDEX HERE IS MARKED AS A TRANSFER.",
  GLOBAL:
    "NO CALL FOR ANOTHER VENUE'S OPEN: THE LEGS ARE READ AT 09:00 IST, THEIR BELLS ARE NOT, AND THE ENGINE IS ITSELF BUILT FROM THESE MARKETS' FUTURES AND ASIAN SESSIONS. YOU GET THE MARKET'S OWN SESSION WITH THE OVERNIGHT READ ATTACHED AS CONTEXT.",
};

export function isTargetKey(k: string | null | undefined): boolean {
  return !!k && OPENING_TARGETS.some((t) => t.key === k);
}

/** Unknown or missing keys fall back to the fitted index rather than 404. */
export function openingTarget(key?: string | null): OpeningTarget {
  const k = (key ?? "").trim().toUpperCase();
  return OPENING_TARGETS.find((t) => t.key === k) ?? OPENING_TARGETS[0]!;
}

/** The leg key that IS this target, when the two overlap. */
export function targetLegOverlap(t: OpeningTarget): string | null {
  if (!t.alsoLeg) return null;
  return PRE_OPEN_LEGS.find((l) => l.symbol === t.symbol)?.short ?? "A LEG";
}

/** Which row of the breadth matrix belongs to this target, if any. */
export function breadthKeyForTarget(t: OpeningTarget): string | null {
  switch (t.breadthIndex) {
    case "NIFTY 50": return "nifty50";
    case "NIFTY 500": return "n500";
    case "NIFTY MIDCAP 150": return "midcap";
    case "NIFTY SMALLCAP 250": return "smallcap";
    case "NIFTY TOTAL MARKET": return "total";
    case "NIFTY BANK": return "bank";
    case "NIFTY IT": return "it";
    case "NIFTY PHARMA": return "pharma";
    case "NIFTY AUTO": return "auto";
    case "SENSEX": return "sensex";
    default: return null;
  }
}

// ---- Target session clock (DST resolved, not hand-tabulated) ---------------
// A US cash open moves between 18:30 and 19:00 IST across the year and the
// Tokyo/Hong Kong opens never move. Publishing one hardcoded IST window for a
// global target would be an hour wrong twice a year, so the window is derived
// from the platform's own tz database.

/** The zone's UTC offset in ms at instant `at`. */
function tzOffsetMs(at: number, tz: string): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(at));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  let hh = g("hour");
  if (!isFinite(hh) || hh === 24) hh = 0;
  const asUTC = Date.UTC(g("year"), g("month") - 1, g("day"), hh, g("minute"), g("second"));
  return asUTC - Math.floor(at / 1000) * 1000;
}

/** Epoch for a wall clock in `tz`, treating `wallUtc` as that clock read as UTC. */
function wallClockToEpoch(wallUtc: number, tz: string): number {
  let e = wallUtc;
  for (let i = 0; i < 3; i++) e = wallUtc - tzOffsetMs(e, tz);
  return e;
}

/** `hhmm` in `tz`, on `now`'s calendar day in that zone, as minutes since IST midnight. */
function zonedSessionMinutes(now: Date, tz: string, hhmm: string): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
  }).formatToParts(now);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  const [h, m] = hhmm.split(":").map(Number);
  const y = g("year"), mo = g("month"), d = g("day");
  if (![y, mo, d, h, m].every((v) => isFinite(v))) return NaN;
  const e = wallClockToEpoch(Date.UTC(y, mo - 1, d, h, m), tz);
  // Absolute IST minutes: NOT wrapped at 1440, because a US close is 02:30 IST
  // the next morning and the window has to survive midnight to compare.
  return Math.round((e + IST_OFFSET_SEC * 1000) / 60000);
}

export type TargetSessionState = "PRE_OPEN" | "OPEN" | "CLOSED" | "WEEKEND" | "UNKNOWN";

export const TARGET_SESSION_LABEL: Record<TargetSessionState, string> = {
  PRE_OPEN: "PRE-OPEN",
  OPEN: "OPEN NOW",
  CLOSED: "CLOSED",
  WEEKEND: "WEEKEND",
  UNKNOWN: "SESSION UNKNOWN",
};

/** How far ahead of the bell the pre-open read is considered live. */
export const TARGET_PREOPEN_MIN = 45;

export interface TargetSession {
  openMin: number | null;
  closeMin: number | null;
  state: TargetSessionState;
  /** Minutes until the next open. 0 when open, negative when already past it. */
  toOpen: number | null;
  /** The window rendered as IST wall clock, wrap-safe. */
  istLabel: string;
}

export function targetSession(t: OpeningTarget, now: Date = istNow()): TargetSession {
  const openMin = zonedSessionMinutes(now, t.tz, t.openHHMM);
  const closeMin = zonedSessionMinutes(now, t.tz, t.closeHHMM);
  if (!isFinite(openMin) || !isFinite(closeMin)) {
    return { openMin: null, closeMin: null, state: "UNKNOWN", toOpen: null, istLabel: "—" };
  }
  const nowAbs = Math.round((now.getTime() + IST_OFFSET_SEC * 1000) / 60000);
  const dow = new Intl.DateTimeFormat("en-US", { timeZone: t.tz, weekday: "short" }).format(now);
  const toOpen = openMin - nowAbs;
  let state: TargetSessionState;
  if (dow === "Sat" || dow === "Sun") state = "WEEKEND";
  else if (nowAbs >= openMin && nowAbs < closeMin) state = "OPEN";
  else if (toOpen > 0 && toOpen <= TARGET_PREOPEN_MIN) state = "PRE_OPEN";
  else state = "CLOSED";
  const close = closeMin > openMin ? closeMin : closeMin + 1440;
  return {
    openMin, closeMin, state, toOpen,
    istLabel: `${minutesToHHMM(((openMin % 1440) + 1440) % 1440)}–${minutesToHHMM(((close % 1440) + 1440) % 1440)} IST`,
  };
}

// ---- Leg catalogue -------------------------------------------------------
export type LegGroup = "FUTURES" | "ASIA" | "FX" | "MACRO";

/**
 * A leg's trading hours in IST minutes, or null for a 24h instrument (futures,
 * FX, metals, oil). Used only to tell a leg that SHOULD be printing (and is
 * therefore stale when its tick is old) from one whose market is simply shut.
 * A shut market's move since the Nifty close is a genuine 0, not a gap: it has
 * not traded since before 15:30 IST, so it has nothing new to say.
 */
export type LegWindow = [number, number] | null;

export interface LegSpec {
  key: string;
  label: string;
  short: string;
  group: LegGroup;
  symbol: string;
  /**
   * The economic sign the fit is constrained to: +1 when a rise in this leg is
   * good for the Indian open, -1 when it is bad (a weaker rupee, an oil bid).
   * The fit may shrink a leg to 0, it may not flip it.
   */
  sign: 1 | -1;
  /** Gap % per 1% move of this leg since the Nifty close. Signed. */
  beta: number;
  /** Share of the forecast's explained spread, |beta| x sd / sum. Sums to 1. */
  weight: number;
  /** Typical (1 sd) move of this leg between the Nifty close and 09:00 IST, %. */
  sd: number;
  /** |move| beyond this is a feed/roll artefact, not information. */
  plausiblePct: number;
  /** IST trading hours; see LegWindow. */
  window: LegWindow;
  /** Measured Pearson r of the since-close move against the realised gap. */
  measuredR: number | null;
  /** Measured sign agreement (in the leg's own direction) on directional gaps, %. */
  measuredSign: number | null;
  /** Why this leg earns its weight. Rendered on the desk — no silent legs. */
  note: string;
}

/**
 * Every input is capped at ±3% before it is weighted. Measured walk-forward,
 * the cap lifted the out-of-sample forecast correlation from 0.69 to 0.72:
 * the handful of 4-16% prints in the sample (KOSPI, crude, Nikkei on crash
 * days) carry the sign of the open but not its size.
 */
export const INPUT_CLIP = 3;

/** Forecast intercept, gap %. Fitted with the betas below; deliberately ~0. */
export const GAP_INTERCEPT = -0.013;

// THE ENGINE, and why it replaced the previous one.
//
// The previous engine read every leg against ITS OWN previous close — ES vs the
// 02:30 IST settlement, INR vs yesterday's daily bar — and turned each reading
// into a deadbanded tanh vote that was then averaged. Two problems, both
// measured on 589 Nifty sessions (2024-08-05 -> 2026-12-21):
//
//   1. WRONG CLOCK. The gap is the open against NIFTY'S 15:30 IST close, so the
//      only new information is what moved AFTER 15:30 IST. Re-reading ES from
//      its 02:30 settlement drops the 15:30-02:30 half of the US move and
//      double-counts the part Nifty already priced while it was open. Aligned
//      to the Nifty close, the same ES print goes from r = 0.37 to r = 0.60
//      against the gap, and USD/INR from -0.31 to -0.54.
//   2. THE VOTE THREW AWAY THE SIZE. A tanh-saturated, weight-averaged vote is
//      a direction score; the gap is a size. A linear forecast on the raw
//      moves keeps the magnitude the votes discarded.
//
// So each leg is now its % move since 15:30 IST on the previous Nifty session,
// capped at ±INPUT_CLIP, and the forecast is
//
//     expected gap % = GAP_INTERCEPT + Σ beta_k × move_k
//
// with the betas from a sign-constrained ridge fit (each leg keeps its economic
// sign or drops to 0). Walk-forward out of sample — refitted every 20 sessions,
// each block scored only on strictly later sessions — on 354 sessions
// (2025-07-15 -> 2026-12-21), against the previous engine on the SAME sessions:
//
//                         previous     this engine
//   r (forecast, gap)       0.58          0.72
//   RMSE gain vs base      12.4%         30.9%
//   Brier, P(gap up)       0.208         0.186
//   calls at its gate        50           122
//   direction hit rate     93.6%         94.0%   (calls whose open was not flat)
//
// i.e. the same hit rate on 2.4x as many published calls, and a gap size that
// is worth reading. The previous engine's numbers are its SHIPPED constants,
// which were themselves fitted on part of that window, so the comparison
// flatters it. /api/opening/history re-runs this comparison on every rebuild.
//
// LEGS THAT WERE TESTED AND CUT: NQ, the US cash closes (SPX/NDX/DJI), the US
// 10-year, US VIX, the dollar index, Taiwan and Shanghai. Every one of them
// was fitted to zero weight once ES/YM, Asia and the rupee were in — they
// carry the same information later or noisier. They stay out rather than ride
// along at a weight of 0.000 with a hopeful note.
export const PRE_OPEN_LEGS: LegSpec[] = [
  {
    key: "ES", label: "E-MINI S&P — SINCE NIFTY CLOSE", short: "ES", group: "FUTURES",
    symbol: "ES=F", sign: 1, beta: 0.0331, weight: 0.042, sd: 0.866,
    plausiblePct: 9, window: null, measuredR: 0.603, measuredSign: 73.7,
    note: "TRADES ~23H, SO IT SEES THE WHOLE US SESSION THAT HAPPENED WHILE INDIA WAS SHUT. MOST OF ITS INFORMATION IS ALSO IN YM, WHICH TAKES THE WEIGHT.",
  },
  {
    key: "YM", label: "E-MINI DOW — SINCE NIFTY CLOSE", short: "YM", group: "FUTURES",
    symbol: "YM=F", sign: 1, beta: 0.1301, weight: 0.162, sd: 0.846,
    plausiblePct: 9, window: null, measuredR: 0.603, measuredSign: 76.6,
    note: "THE US LEG THE FIT KEEPS. BEST SIGN AGREEMENT OF ANY SINGLE INPUT, 76.6% ON DIRECTIONAL GAPS.",
  },
  {
    key: "N225", label: "NIKKEI 225 — SINCE NIFTY CLOSE", short: "N225", group: "ASIA",
    symbol: "^N225", sign: 1, beta: 0.0374, weight: 0.075, sd: 1.358,
    plausiblePct: 9, window: [330, 720],
    measuredR: 0.499, measuredSign: 66.0,
    note: "OPENS 05:30 IST. ITS MORNING SESSION IS THE FIRST ASIAN VERDICT ON THE US NIGHT.",
  },
  {
    key: "HSI", label: "HANG SENG — SINCE NIFTY CLOSE", short: "HSI", group: "ASIA",
    symbol: "^HSI", sign: 1, beta: 0.0392, weight: 0.065, sd: 1.122,
    plausiblePct: 12, window: [420, 810], measuredR: 0.442, measuredSign: 66.2,
    note: "OPENS 07:00 IST — THE CHINA-RISK LEAD.",
  },
  {
    key: "STI", label: "STRAITS TIMES — SINCE NIFTY CLOSE", short: "STI", group: "ASIA",
    symbol: "^STI", sign: 1, beta: 0.0525, weight: 0.051, sd: 0.662,
    plausiblePct: 6, window: [390, 870], measuredR: 0.469, measuredSign: 66.2,
    note: "OPENS 06:30 IST. LOW-VOLATILITY, SO A SMALL MOVE HERE IS A LARGER STATEMENT THAN THE SAME MOVE IN HSI.",
  },
  {
    key: "AXJO", label: "ASX 200 — SINCE NIFTY CLOSE", short: "ASX", group: "ASIA",
    symbol: "^AXJO", sign: 1, beta: 0.1561, weight: 0.169, sd: 0.738,
    plausiblePct: 8, window: [270, 690], measuredR: 0.581, measuredSign: 68.6,
    note: "OPENS 04:30-05:30 IST, THE EARLIEST CASH MARKET OF THE INDIAN NIGHT. THE STRONGEST ASIAN LEG ALONE (r 0.58) AND THE LARGEST EQUITY WEIGHT IN THE FIT.",
  },
  {
    key: "KS11", label: "KOSPI — SINCE NIFTY CLOSE", short: "KOSPI", group: "ASIA",
    symbol: "^KS11", sign: 1, beta: 0.0037, weight: 0.009, sd: 1.554,
    plausiblePct: 12, window: [330, 720], measuredR: 0.389, measuredSign: 66.8,
    note: "OPENS 05:30 IST. SMALL WEIGHT — MOST OF WHAT IT SAYS NIKKEI SAID FIRST.",
  },
  {
    key: "USDINR", label: "USD/INR — SINCE NIFTY CLOSE", short: "INR", group: "FX",
    symbol: "INR=X", sign: -1, beta: -1.3685, weight: 0.297, sd: 0.148,
    plausiblePct: 3, window: null, measuredR: -0.542, measuredSign: 59.0,
    note: "THE LARGEST WEIGHT IN THE ENGINE. A RUPEE THAT WEAKENED OVERNIGHT IS FOREIGN MONEY LEAVING BEFORE THE BELL; IT CARRIES FLOW THE OVERSEAS EQUITY LEGS DO NOT. A RISE (WEAKER RUPEE) IS BEARISH.",
  },
  {
    key: "GOLD", label: "GOLD — SINCE NIFTY CLOSE", short: "AU", group: "MACRO",
    symbol: "GC=F", sign: 1, beta: 0.0213, weight: 0.036, sd: 1.145,
    plausiblePct: 8, window: null, measuredR: 0.299, measuredSign: 61.2,
    note: "GOLD UP ALONGSIDE EQUITIES = A WEAKER DOLLAR. MEASURED POSITIVE, NOT A HAVEN SIGNAL HERE.",
  },
  {
    key: "CRUDE", label: "WTI CRUDE — SINCE NIFTY CLOSE", short: "OIL", group: "MACRO",
    symbol: "CL=F", sign: -1, beta: -0.0387, weight: 0.096, sd: 1.683,
    plausiblePct: 12, window: null, measuredR: -0.322, measuredSign: 58.0,
    note: "INDIA IMPORTS ITS OIL: A CRUDE SPIKE IS AN INFLATION AND MARGIN HIT. A RISE IS BEARISH.",
  },
];

export const LEG_BY_KEY: Record<string, LegSpec> = Object.fromEntries(
  PRE_OPEN_LEGS.map((l) => [l.key, l])
);

export const LEG_GROUPS: LegGroup[] = ["FUTURES", "ASIA", "FX", "MACRO"];

/** Is this leg's market supposed to be printing at `nowMin` IST? */
export function shouldBeLive(spec: LegSpec, nowMin: number): boolean {
  if (spec.window === null) return true;
  const [open, close] = spec.window;
  return nowMin >= open && nowMin < close;
}

// ---- Reading a leg: its move since the Nifty close -----------------------
/** One settled 1h bar: [ts, ts + 3600) closed at `close`. */
export interface HourPrint { ts: number; close: number }

export const HOUR_S = 3600;
/** Nifty's cash close, the reference every leg is measured from. */
export const NIFTY_CLOSE_HHMM = "15:30";

/**
 * Close of the last 1h bar that had fully settled by `at` (unix s), and when it
 * settled. Yahoo stamps a bar at its START, so a bar stamped t is only readable
 * from t + 1h. The live route and the rebuild read through this one function,
 * which is what keeps the scorecard grading the model the desk actually runs.
 */
export function settledClose(bars: HourPrint[], at: number): { close: number; at: number } | null {
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.ts + HOUR_S <= at) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans < 0 ? null : { close: bars[ans]!.close, at: bars[ans]!.ts + HOUR_S };
}

/**
 * The leg's % move between the Nifty close (`refAt`) and the decision minute.
 * `live` is the instrument's own last tick; when it is given it is the decision
 * price, otherwise the last bar settled by `decisionAt` is.
 */
export function sinceCloseMove(
  bars: HourPrint[],
  refAt: number,
  decisionAt: number,
  live?: { price: number; at: number } | null
): { chg: number | null; last: number | null; ref: number | null; at: number | null } {
  const ref = settledClose(bars, refAt);
  const now = live && live.at <= decisionAt + 60 && live.at > refAt ? { close: live.price, at: live.at } : settledClose(bars, decisionAt);
  if (!ref || !now) return { chg: null, last: now?.close ?? null, ref: ref?.close ?? null, at: now?.at ?? null };
  return { chg: pctChange(now.close, ref.close), last: now.close, ref: ref.close, at: now.at };
}

// ---- Vote math -----------------------------------------------------------
export interface LegVote {
  key: string;
  label: string;
  short: string;
  group: LegGroup;
  symbol: string;
  /** % move since the Nifty close. null = no usable tape. */
  chg: number | null;
  last: number | null;
  /** tanh(contribution ÷ FLAT_BAND_PCT): the leg's pull, for display, in [-1,+1]. */
  vote: number | null;
  /** The fitted beta this reading was weighted by. */
  beta: number;
  weight: number;
  /** weight actually applied, after the stale discount. */
  applied: number;
  /** Gap % this leg adds to the forecast: beta × capped move (× stale discount). */
  contribution: number;
  /** |move| hit the ±INPUT_CLIP cap. */
  saturated: boolean;
  stale: boolean;
  /** |move| past the leg's plausibility band — a roll or feed artefact. */
  tail: boolean;
  /** The leg's market is shut at the decision minute; its move is a genuine 0. */
  priorOnly: boolean;
  barDate: string | null;
  measuredR: number | null;
  note: string;
}

/**
 * A stale tape is not the same as a missing one and not the same as a live
 * one. A leg that should be printing but whose last print is old keeps a
 * quarter of its pull, and the other three quarters are added back to the
 * forecast's uncertainty instead of being treated as known.
 */
export const STALE_DISCOUNT = 0.25;

export function buildLegVote(
  spec: LegSpec,
  input: {
    chg: number | null;
    last?: number | null;
    barDate?: string | null;
    stale?: boolean;
    priorOnly?: boolean;
  },
  /** Override for the walk-forward rebuild; the live route uses the shipped beta. */
  beta: number = spec.beta
): LegVote {
  const raw = input.chg !== null && isFinite(input.chg) ? input.chg : null;
  // Past the plausibility band the print is a roll or a bad tick, not news.
  const tail = raw !== null && Math.abs(raw) > spec.plausiblePct;
  const chg = tail ? null : raw;
  const x = chg === null ? 0 : Math.max(-INPUT_CLIP, Math.min(INPUT_CLIP, chg));
  const stale = !!input.stale && chg !== null;
  const f = stale ? STALE_DISCOUNT : 1;
  const contribution = chg === null ? 0 : beta * x * f;
  return {
    key: spec.key, label: spec.label, short: spec.short, group: spec.group, symbol: spec.symbol,
    chg, last: input.last ?? null,
    vote: chg === null ? null : round3(Math.tanh(contribution / FLAT_BAND_PCT)),
    beta,
    weight: spec.weight,
    applied: chg === null ? 0 : spec.weight * f,
    contribution,
    saturated: chg !== null && Math.abs(chg) >= INPUT_CLIP,
    stale,
    tail,
    priorOnly: !!input.priorOnly,
    barDate: input.barDate ?? null,
    measuredR: spec.measuredR,
    note: spec.note,
  };
}

// ---- Regime conditioning -------------------------------------------------
export type Regime = "CALM" | "NORMAL" | "STRESS";

/** India VIX level bands. */
export const REGIME_BANDS: Record<Exclude<Regime, "NORMAL">, number> = { CALM: 13, STRESS: 18 };

/**
 * THE PUBLISH GATE — in forecast percent. A call is published only when the
 * expected gap is at least ±0.30%, i.e. 2x the ±0.15% band inside which an open
 * is graded flat. Walk-forward, that gate published 122 directional calls on
 * 354 sessions at a 94.0% hit rate (on the 100 whose open was not flat); 0.25%
 * bought 28 more calls at 91.5%, 0.35% gave up 24 for 95.1%. The full curve is published on the scorecard because
 * the right point depends on the reader's costs.
 */
export const EGAP_MIN = 0.30;

export function vixRegime(vix: number | null | undefined): Regime | null {
  if (vix === null || vix === undefined || !isFinite(vix)) return null;
  return vix < REGIME_BANDS.CALM ? "CALM" : vix > REGIME_BANDS.STRESS ? "STRESS" : "NORMAL";
}

export function vixCondition(vix: number | null): "VOLATILE" | "STABLE" | null {
  if (vix === null || !isFinite(vix)) return null;
  return vix > VIX_THRESHOLD ? "VOLATILE" : "STABLE";
}

// ---- Gating + the forecast -----------------------------------------------
/** Below this share of total leg weight the model refuses to call direction. */
export const COVERAGE_MIN = 0.42;
/** Share of the reporting weight that is stale before confidence is flagged. */
export const STALE_SHARE_WARN = 0.34;

/**
 * The forecast's residual — what it cannot explain — measured OUT OF SAMPLE,
 * by India VIX regime. The gap is heteroskedastic: the same forecast is a far
 * less certain number in a nervous tape, so every probability on the desk is
 * struck against the residual of the regime it was made in. NORMAL and STRESS
 * share one band; split three ways the STRESS band rested on too few sessions
 * to publish.
 */
export interface GapBand {
  key: string;
  label: string;
  /** Out-of-sample sd of (gap − forecast), %. */
  residSd: number;
  /** Out-of-sample sessions the residual was measured on. */
  n: number;
}
export const GAP_BANDS: GapBand[] = [
  { key: "CALM", label: "INDIA VIX < 13", residSd: 0.306, n: 186 },
  { key: "REST", label: "INDIA VIX ≥ 13", residSd: 0.529, n: 163 },
];

/** The band a regime reads from. STRESS and NORMAL share the wider band. */
export function gapBand(regime: Regime | null): GapBand {
  return regime === "CALM" ? GAP_BANDS[0]! : GAP_BANDS[1]!;
}

/** The same lookup by band key, for the scorecard's band table. */
export function gapBandByKey(key: string): GapBand {
  return GAP_BANDS.find((b) => b.key === key) ?? GAP_BANDS[1]!;
}

/** Provenance for the fitted constants, printed on the desk and the scorecard. */
export const MODEL_PROVENANCE = {
  sample: "2024-08-05 -> 2026-12-21",
  sessions: 589,
  method: "EACH LEG'S % MOVE SINCE THE 15:30 IST NIFTY CLOSE, CAPPED AT ±3%, WEIGHTED BY A SIGN-CONSTRAINED RIDGE FIT AGAINST THE REALISED OPENING GAP",
  validation: "WALK-FORWARD OUT-OF-SAMPLE: REFIT EVERY 20 SESSIONS AFTER A 240-SESSION WARM-UP, EACH BLOCK SCORED ONLY ON STRICTLY LATER SESSIONS — 354 SCORED SESSIONS (2025-07-15 ON)",
  oosSessions: 354,
  oosCorr: 0.72,
  /** Hit rate on the published calls whose open was not itself flat (oosDirN of oosCalls). */
  oosSignAgreement: 94.0,
  oosCalls: 122,
  oosDirN: 100,
  /** Share of those same sessions that opened in the majority direction — the always-call benchmark. */
  oosBenchmark: 54.0,
  oosPrecision: 97.6,
  oosSpreadPct: 1.16,
  oosBrier: 0.186,
  oosRmseGainPct: 30.9,
  /**
   * What a published call was worth on PRICE, walk-forward on the same
   * sessions (measured 2026-12-25 by /api/opening/history `movement`):
   * the session closed on the called side of the prior close dayHitPct of the
   * time, for a mean dayCapturedPct move — almost all of it the gap itself
   * (gapCapturedPct). After the open (open -> close) the move kept going the
   * called way only intradayHitPct of the time, which is a coin: overnight
   * markets and the first hour both failed to predict it, so the desk does not
   * claim it.
   */
  movement: { calls: 121, dayHitPct: 79.4, dayCapturedPct: 0.57, gapCapturedPct: 0.58, intradayHitPct: 51.5, intradayCapturedPct: -0.01 },
  /** The engine this one replaced, scored on the same 354 sessions. */
  previous: {
    corr: 0.58, rmseGainPct: 12.4, brier: 0.208, calls: 50, signAgreement: 93.6,
    movement: { calls: 50, dayHitPct: 79.6, dayCapturedPct: 0.7 },
  },
  ensembleNote:
    "WHAT CHANGED: EVERY LEG IS NOW READ AS ITS MOVE SINCE NIFTY'S OWN 15:30 IST CLOSE, AND THE FORECAST IS A WEIGHTED SUM OF THOSE MOVES RATHER THAN AN AVERAGE OF SATURATED VOTES. OUT OF SAMPLE THE FORECAST'S CORRELATION WITH THE GAP ROSE FROM 0.58 TO 0.72 AND ITS RMSE GAIN FROM 12% TO 31%; AT ITS GATE IT PUBLISHES 2.4x AS MANY CALLS (122 vs 50) AT THE SAME ~94% HIT RATE. THE RUPEE, THE DOW FUTURE AND THE ASX CARRY TWO THIRDS OF THE WEIGHT.",
};

export interface GroupEdge {
  /** What this factor alone implies, on the score scale: 2·Φ(contribution ÷ σ) − 1. */
  edge: number | null;
  /** Gap % this factor adds to the forecast. */
  contribution: number;
  weight: number;
  legs: number;
}

export function groupEdges(legs: LegVote[], sd: number): Record<LegGroup, GroupEdge | null> {
  const out = {} as Record<LegGroup, GroupEdge | null>;
  for (const g of LEG_GROUPS) {
    const mine = legs.filter((l) => l.group === g && l.vote !== null && l.applied > 0);
    if (!mine.length) { out[g] = null; continue; }
    const w = mine.reduce((a, l) => a + l.applied, 0);
    const c = mine.reduce((a, l) => a + l.contribution, 0);
    out[g] = { edge: round3(2 * normCdf(c / sd) - 1), contribution: round3(c), weight: w, legs: mine.length };
  }
  return out;
}

export interface Score {
  /**
   * THE OPENING SCORE, in [-1,+1]: 2 × P(open above the prior close) − 1.
   * +0.40 means a 70% chance of an up-open; 0 means a coin. It is a calibrated
   * probability on a signed scale, not an index of conviction.
   */
  edge: number | null;
  /** Share of total leg weight that actually reported. */
  coverage: number;
  /** Share of the reporting weight that was stale. */
  staleShare: number;
  /** Spread of the factor scores, in score units. Display only. */
  disagreement: number | null;
  /** Which residual band the probability was read from (CALM / REST). */
  band: string;
  /** The forecast's uncertainty, %: the band residual widened for every missing or stale leg. */
  sigmaPct: number;
  /** Legs in the catalogue vs legs that actually reported. */
  legCount: number;
  legsUsed: number;
  verdict: Verdict;
  /** P(the published verdict is graded a hit) — a probability, not a tape-quality index. */
  confidence: number;
  /** P(open above prior close). */
  probUp: number | null;
  /** P(the open lands on the forecast's side of the prior close). */
  probDirectional: number | null;
  /** Forecast gap in percent: GAP_INTERCEPT + Σ beta × move. */
  expectedGapPct: number | null;
  regime: Regime | null;
  /** Publish gate in FORECAST PERCENT — the |expected gap| it must clear. */
  gate: number;
  /** US futures and Asia pulling opposite ways. Flagged; the gate is not raised. */
  conflict: boolean;
  conflictNote: string | null;
  groups: Record<LegGroup, GroupEdge | null>;
  legs: LegVote[];
}

/** Abramowitz-Stegun 7.1.26 normal CDF. */
export function normCdf(z: number): number {
  if (!isFinite(z)) return z > 0 ? 1 : 0;
  const s = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + s * y);
}

/**
 * US futures and the Asian session pulling opposite ways, each by at least
 * 0.10% of forecast gap. Measured, those 25 out-of-sample sessions had a
 * SMALLER forecast error than the rest (0.26% vs 0.29% mean absolute), so the
 * flag is shown and the gate is left alone. The previous engine raised its
 * gate 50% here on a story that the data does not back.
 */
export function detectConflict(groups: Record<LegGroup, GroupEdge | null>): { conflict: boolean; note: string | null } {
  const f = groups.FUTURES, a = groups.ASIA;
  if (!f || !a) return { conflict: false, note: null };
  if (f.contribution * a.contribution >= 0) return { conflict: false, note: null };
  if (Math.min(Math.abs(f.contribution), Math.abs(a.contribution)) < 0.10) return { conflict: false, note: null };
  const dir = (e: number) => (e > 0 ? "UP" : "DOWN");
  return {
    conflict: true,
    note: `US FUTURES ${dir(f.contribution)} vs ASIA ${dir(a.contribution)} — FACTORS CONFLICT`,
  };
}

/**
 * Weighted spread of the factor scores. Shown so a reader can see a split
 * tape; it does not move the forecast or the probability — the forecast
 * already nets the factors against each other, and adding a haircut on top
 * would count the disagreement twice.
 */
export function factorDisagreement(groups: Record<LegGroup, GroupEdge | null>): number | null {
  const live = Object.values(groups).filter((g): g is GroupEdge => !!g && g.edge !== null);
  if (live.length < 3) return null;
  const wsum = live.reduce((a, g) => a + g.weight, 0);
  if (wsum <= 0) return null;
  const mean = live.reduce((a, g) => a + g.weight * (g.edge as number), 0) / wsum;
  const varc = live.reduce((a, g) => a + g.weight * ((g.edge as number) - mean) ** 2, 0) / wsum;
  return round3(Math.sqrt(varc));
}

/** P(the verdict is graded a hit) under a normal forecast error, per gradePrediction. */
export function hitProbability(verdict: Verdict, egap: number, sigma: number): number {
  const b = FLAT_BAND_PCT;
  if (verdict === "GREEN") return normCdf((egap + b) / sigma);        // up or flat
  if (verdict === "RED") return 1 - normCdf((egap - b) / sigma);      // down or flat
  if (verdict === "FLAT") return normCdf((b - egap) / sigma) - normCdf((-b - egap) / sigma);
  return 0;
}

export interface ModelOverride {
  intercept: number;
  /** Residual sd by band key (CALM / REST). */
  residSd: Record<string, number>;
  /** Spread each leg's beta × sd adds back when the leg is missing. */
  legSpread?: Record<string, number>;
}

export function buildScore(legs: LegVote[], regime: Regime | null, model?: ModelOverride): Score {
  const band = gapBand(regime);
  const sd0 = model?.residSd[band.key] ?? band.residSd;
  const intercept = model?.intercept ?? GAP_INTERCEPT;
  const groups = groupEdges(legs, sd0);
  const live = legs.filter((l) => l.vote !== null && l.applied > 0);
  const usedW = live.reduce((a, l) => a + l.applied, 0);
  const staleW = live.filter((l) => l.stale).reduce((a, l) => a + l.applied, 0);
  const totW = legs.reduce((a, l) => a + l.weight, 0);
  const coverage = totW ? usedW / totW : 0;
  const staleShare = usedW ? staleW / usedW : 0;
  // A missing leg is not a 0% move: what it would have added is unknown, so
  // its typical pull (beta x sd) goes into the uncertainty. A stale leg keeps
  // a quarter of its pull and returns the other three quarters the same way.
  let extraVar = 0;
  for (const l of legs) {
    const spread = model?.legSpread?.[l.key] ?? Math.abs(l.beta) * (LEG_BY_KEY[l.key]?.sd ?? 0);
    if (l.vote === null) extraVar += spread ** 2;
    else if (l.stale) extraVar += ((1 - STALE_DISCOUNT) * spread) ** 2;
  }
  const sigma = Math.sqrt(sd0 ** 2 + extraVar);
  const egap = live.length ? intercept + live.reduce((a, l) => a + l.contribution, 0) : null;
  const { conflict, note } = detectConflict(groups);
  const disagree = factorDisagreement(groups);

  let verdict: Verdict = "NO_DATA";
  if (egap === null || coverage < COVERAGE_MIN) verdict = "NO_DATA";
  else if (Math.abs(egap) >= EGAP_MIN) verdict = egap > 0 ? "GREEN" : "RED";
  else verdict = "FLAT";

  const probUp = egap === null ? null : normCdf(egap / sigma);
  return {
    edge: probUp === null ? null : round3(2 * probUp - 1),
    coverage: round3(coverage),
    staleShare: round3(staleShare),
    disagreement: disagree,
    band: band.key,
    sigmaPct: round3(sigma),
    legCount: legs.length,
    legsUsed: live.length,
    verdict,
    confidence: verdict === "NO_DATA" || egap === null ? 0 : round3(hitProbability(verdict, egap, sigma)),
    probUp: probUp === null ? null : round3(probUp),
    probDirectional: egap === null ? null : round3(normCdf(Math.abs(egap) / sigma)),
    expectedGapPct: egap === null ? null : round3(egap),
    regime,
    gate: EGAP_MIN,
    conflict,
    conflictNote: note,
    groups,
    legs,
  };
}
// ---- Gap / in-session confirmation --------------------------------------
/** |move| at or below this counts as a flat gap, not a directional gap. */
export const FLAT_BAND_PCT = 0.15;

export interface GapState {
  open: number | null;
  prevClose: number | null;
  last: number | null;
  /** Opening gap vs prior close, %. */
  gapPct: number | null;
  /** Live move vs prior close, %. */
  livePct: number | null;
  /** Share of the gap already retraced, %. */
  retracePct: number | null;
  /** Gap closed back through the prior close. */
  filled: boolean | null;
  flat: boolean | null;
}

export function gapState(open: number | null, prevClose: number | null, last: number | null): GapState {
  const ok = (v: number | null): v is number => v !== null && isFinite(v) && v > 0;
  const gapPct = ok(open) && ok(prevClose) ? ((open - prevClose) / prevClose) * 100 : null;
  const livePct = ok(last) && ok(prevClose) ? ((last - prevClose) / prevClose) * 100 : null;
  const retracePct = ok(open) && ok(last) ? ((open - last) / open) * 100 : null;
  let filled: boolean | null = null;
  if (gapPct !== null && ok(last)) {
    if (gapPct > 0) filled = last <= prevClose!;
    else if (gapPct < 0) filled = last >= prevClose!;
  }
  const flat = gapPct === null ? null : Math.abs(gapPct) <= FLAT_BAND_PCT;
  return { open, prevClose, last, gapPct, livePct, retracePct, filled, flat };
}

export type ConfirmState = "CONFIRMED" | "FADING" | "NEUTRAL" | "NO_DATA" | "PRE_OPEN";

export interface ConfirmModel {
  active: boolean;
  state: ConfirmState;
  headline: string;
  gapPct: number | null;
  retracePct: number | null;
  filled: boolean | null;
  breadthPct: number | null;
  breadth: { adv: number; dec: number; unc: number } | null;
  verdict: Verdict;
  /** Points the forecast was wrong by, once the bell has rung. */
  forecastErrPts: number | null;
  forecastErrPct: number | null;
}

/**
 * Separate, explicitly-labelled model. Once the bell has rung this is an
 * OBSERVATION of the tape, never a prediction — the pre-open call is already
 * on the record and this leg must not be allowed to rewrite it.
 */
export function buildConfirm(
  gap: GapState,
  breadth: { adv: number; dec: number; unc: number } | null,
  expected: number | null = null
): ConfirmModel {
  const total = breadth ? breadth.adv + breadth.dec + breadth.unc : 0;
  const breadthPct = breadth && total > 0 ? ((breadth.adv - breadth.dec) / total) * 100 : null;
  const errPct = expected !== null && gap.gapPct !== null ? gap.gapPct - expected : null;
  const errPts = errPct !== null && gap.prevClose ? (errPct / 100) * gap.prevClose : null;
  const base = {
    gapPct: gap.gapPct,
    retracePct: gap.retracePct,
    filled: gap.filled,
    breadthPct: breadthPct === null ? null : round2(breadthPct),
    breadth: breadth ?? null,
    forecastErrPct: errPct === null ? null : round2(errPct),
    forecastErrPts: errPts === null ? null : round2(errPts),
  };

  if (gap.gapPct === null) {
    return { ...base, active: false, state: "NO_DATA", headline: "NO NIFTY OPEN TAPE — CONFIRMATION UNAVAILABLE", verdict: "NO_DATA" };
  }
  const dir = gap.gapPct > 0 ? 1 : gap.gapPct < 0 ? -1 : 0;
  if (dir === 0) {
    return { ...base, active: true, state: "NEUTRAL", headline: "OPENED FLAT — NO GAP TO CONFIRM OR FADE", verdict: "FLAT" };
  }
  const against = breadthPct !== null && breadthPct * dir < 0;
  const strongAgainst = breadthPct !== null && breadthPct * dir < -12;
  if (gap.filled === true || (strongAgainst && Math.abs(gap.retracePct ?? 0) > 45)) {
    return {
      ...base, active: true, state: "FADING",
      headline: gap.filled === true
        ? "GAP FULLY FILLED — PRE-OPEN CALL FADED"
        : `GAP ${Math.abs(gap.retracePct ?? 0).toFixed(0)}% RETRACED ON WIDE ADVERSE BREADTH — CALL FADING`,
      verdict: "FLAT",
    };
  }
  if (against) {
    return {
      ...base, active: true, state: "NEUTRAL",
      headline: "GAP HOLDING BUT BREADTH ADVERSE — PARTIAL CONFIRMATION",
      verdict: "FLAT",
    };
  }
  return {
    ...base, active: true, state: "CONFIRMED",
    headline: `GAP HOLDING ON ${breadthPct === null ? "NO BREADTH" : `${breadthPct >= 0 ? "POSITIVE" : "MIXED"} ${Math.abs(breadthPct).toFixed(0)}% BREADTH`}`,
    verdict: dir > 0 ? "GREEN" : "RED",
  };
}

// ---- DAY MODEL — the whole session's price move -------------------------
//
// The gap model above predicts the first print. This one predicts where the
// session CLOSES against the prior close — the move a position held from the
// prior close earns. It is built on top of the gap forecast, not beside it:
//
//   DAY = a + b × GAP FORECAST + c × CRUDE MOVE + d × RUPEE MOVE
//
// (both moves since the Nifty close, capped at ±3%). Crude and the rupee are
// the only legs that measurably move the day beyond what they already put into
// the gap: the rupee's day effect is SMALLER than its gap effect (part of an
// overnight rupee move is given back after the open, d > 0 against a negative
// gap beta), and crude keeps pulling the market the same way through the day.
// Adding the other eight legs, or the first hour of trading, did not help out
// of sample.
//
// Walk-forward on 354 sessions (2025-07 -> 2026-12; refit every 20 sessions on
// each fold's own gap forecast, scored only on later sessions), measured by
// /api/opening/history `dayModel`:
//
//                               gap forecast alone    day model
//   r with the day move               0.484             0.478
//   Brier on P(close up)              0.221             0.220   (0.250 = a coin)
//   calls at ±0.30%                    121               144
//   day hit rate on those              79.4%             79.8%
//   total move captured              +68.8%            +82.8%
//
// So it does NOT forecast the day more accurately than the gap forecast does;
// a research variant that looked better (r 0.52) did not survive this stricter
// rebuild, and the desk says so. What it adds is a probability that is
// calibrated FOR THE CLOSE (stated 84% on its calls, 83% came true) and 19%
// more calls at the same hit rate, which is where the extra move comes from.
// Its accuracy is also uneven: r 0.64 in the first half of the window, 0.31 in
// the second.

export interface DayModel {
  intercept: number;
  /** Day % per 1% of gap forecast. */
  gapSlope: number;
  /** Extra day % per 1% move in crude / in USDINR since the Nifty close. */
  crude: number;
  inr: number;
  /** Out-of-sample residual sd of the day forecast, by band key (CALM / REST). */
  residSd: Record<string, number>;
}

export const DAY_MODEL: DayModel = {
  intercept: -0.013,
  gapSlope: 0.944,
  crude: -0.043,
  inr: 0.225,
  residSd: { CALM: 0.564, REST: 0.88 },
};
/** Spread of each extra leg's capped move, for widening σ when it is missing. */
const DAY_LEG_SD = { CRUDE: 1.683, USDINR: 0.148 };

/** A day call is published when the expected close-to-close move clears this, in %. */
export const DAY_GATE = 0.30;

export const DAY_PROVENANCE = {
  sessions: 354,
  window: "2025-07-18 -> 2026-12",
  oosCorr: 0.478,
  gapOnlyCorr: 0.484,
  oosBrier: 0.22,
  gapOnlyBrier: 0.221,
  calls: 144,
  hitPct: 79.8,
  statedPct: 83.8,
  capturedPct: 0.575,
  totalPct: 82.8,
  gapOnlyCalls: 121,
  gapOnlyTotalPct: 68.8,
  method: "DAY = a + b × GAP FORECAST + c × CRUDE + d × USDINR, EACH MOVE SINCE THE 15:30 IST NIFTY CLOSE CAPPED AT ±3%, ORDINARY LEAST SQUARES ON THE PRIOR-CLOSE → CLOSE MOVE",
};

export interface DayScore {
  /** Expected close vs prior close, %. */
  expectedPct: number | null;
  /** What each input adds to it, %. */
  parts: { intercept: number; gap: number | null; crude: number | null; inr: number | null };
  sigmaPct: number;
  /** P(the session closes above the prior close). */
  probUp: number | null;
  /** THE DAY SCORE: 2 × P(close up) − 1. */
  score: number | null;
  verdict: Verdict;
  /** P(the day verdict is graded a hit) — same grading as the gap call, on the close. */
  confidence: number;
  gate: number;
  band: string;
  /** Inputs the day model could not read, which widened σ. */
  missing: string[];
}

const capMove = (v: number | null | undefined) =>
  v === null || v === undefined || !isFinite(v) ? null : Math.max(-INPUT_CLIP, Math.min(INPUT_CLIP, v));

/**
 * The day forecast from a built gap score. `gapSigma` carries the gap model's
 * own uncertainty through (a missing gap leg widens the day call too).
 */
export function buildDayScore(score: Score, model: DayModel = DAY_MODEL): DayScore {
  const band = gapBand(score.regime);
  const sd0 = model.residSd[band.key] ?? DAY_MODEL.residSd[band.key] ?? 0.8;
  const legOf = (key: string) => score.legs.find((l) => l.key === key);
  const crude = capMove(legOf("CRUDE")?.chg);
  const inr = capMove(legOf("USDINR")?.chg);
  const egap = score.expectedGapPct;
  const missing: string[] = [];
  let extra = 0;
  if (crude === null) { missing.push("CRUDE"); extra += (model.crude * DAY_LEG_SD.CRUDE) ** 2; }
  if (inr === null) { missing.push("USDINR"); extra += (model.inr * DAY_LEG_SD.USDINR) ** 2; }
  // The gap forecast's own widening for missing/stale gap legs, carried through the slope.
  const gapWiden = Math.max(0, score.sigmaPct ** 2 - band.residSd ** 2) * model.gapSlope ** 2;
  const sigma = Math.sqrt(sd0 ** 2 + extra + gapWiden);
  const parts = {
    intercept: round3(model.intercept),
    gap: egap === null ? null : round3(model.gapSlope * egap),
    crude: crude === null ? null : round3(model.crude * crude),
    inr: inr === null ? null : round3(model.inr * inr),
  };
  const exp = egap === null ? null : model.intercept + model.gapSlope * egap + model.crude * (crude ?? 0) + model.inr * (inr ?? 0);
  let verdict: Verdict = "NO_DATA";
  if (exp === null || score.verdict === "NO_DATA") verdict = "NO_DATA";
  else if (Math.abs(exp) >= DAY_GATE) verdict = exp > 0 ? "GREEN" : "RED";
  else verdict = "FLAT";
  const probUp = exp === null ? null : normCdf(exp / sigma);
  return {
    expectedPct: exp === null ? null : round3(exp),
    parts,
    sigmaPct: round3(sigma),
    probUp: probUp === null ? null : round3(probUp),
    score: probUp === null ? null : round3(2 * probUp - 1),
    verdict,
    confidence: exp === null || verdict === "NO_DATA" ? 0 : round3(hitProbability(verdict, exp, sigma)),
    gate: DAY_GATE,
    band: band.key,
    missing,
  };
}

/**
 * Fits the day model on training rows: ordinary least squares of the day move
 * on [1, gap forecast, crude, rupee], residual sd by band. Returns null when
 * there are too few rows or the system is singular.
 */
export function fitDayModel(
  rows: Array<{ egap: number; crude: number | null; inr: number | null; day: number; band: string }>
): DayModel | null {
  if (rows.length < 40) return null;
  const feats = rows.map((r) => [1, r.egap, capMove(r.crude) ?? 0, capMove(r.inr) ?? 0]);
  const K = 4;
  const A = Array.from({ length: K }, () => new Array<number>(K + 1).fill(0));
  rows.forEach((r, n) => {
    const f = feats[n]!;
    for (let i = 0; i < K; i++) {
      for (let j = 0; j < K; j++) A[i]![j]! += f[i]! * f[j]!;
      A[i]![K]! += f[i]! * r.day;
    }
  });
  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < K; c++) {
    let p = c;
    for (let r = c + 1; r < K; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r;
    if (Math.abs(A[p]![c]!) < 1e-9) return null;
    [A[c], A[p]] = [A[p]!, A[c]!];
    for (let r = 0; r < K; r++) {
      if (r === c) continue;
      const k = A[r]![c]! / A[c]![c]!;
      for (let j = c; j <= K; j++) A[r]![j]! -= k * A[c]![j]!;
    }
  }
  const b = A.map((row, i) => row[K]! / row[i]!);
  const res: Record<string, number[]> = { CALM: [], REST: [] };
  rows.forEach((r, n) => {
    const f = feats[n]!;
    const fit = f.reduce((a, v, i) => a + v * b[i]!, 0);
    (res[r.band] ??= []).push(r.day - fit);
  });
  const all = [...(res.CALM ?? []), ...(res.REST ?? [])];
  const sdOf = (a: number[]) => {
    const m = a.reduce((s, v) => s + v, 0) / a.length;
    return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1));
  };
  const residSd: Record<string, number> = {};
  for (const k of ["CALM", "REST"]) residSd[k] = (res[k]?.length ?? 0) >= 20 ? sdOf(res[k]!) : sdOf(all);
  return { intercept: b[0]!, gapSlope: b[1]!, crude: b[2]!, inr: b[3]!, residSd };
}

// ---- Grading (backtest) ---------------------------------------------------
export type Outcome = "HIT" | "MISS" | "FLAT_HIT" | "FLAT_MISS" | "NO_DATA";

/**
 * Grades one call against BOTH the thing the desk actually predicts (the
 * opening gap) and the secondary day move. Every gradable session stays in
 * the denominator — the previous scorer dropped FLAT_MISS days, which
 * inflated the headline win rate by construction.
 */
export function gradePrediction(
  verdict: Verdict,
  gapPct: number | null,
  dayPct: number | null,
  band: number = FLAT_BAND_PCT
): { gap: Outcome; day: Outcome } {
  return { gap: grade(verdict, gapPct, band), day: grade(verdict, dayPct, band) };
}

function grade(verdict: Verdict, move: number | null, band: number): Outcome {
  if (verdict === "NO_DATA" || move === null || !isFinite(move)) return "NO_DATA";
  const flat = Math.abs(move) <= band;
  if (verdict === "FLAT") return flat ? "FLAT_HIT" : "FLAT_MISS";
  if (verdict === "GREEN") return flat ? "FLAT_HIT" : move > 0 ? "HIT" : "MISS";
  return flat ? "FLAT_HIT" : move < 0 ? "HIT" : "MISS";
}

export function isHit(o: Outcome): boolean {
  return o === "HIT" || o === "FLAT_HIT";
}

// ---- Series helpers (shared by both routes) ------------------------------
/**
 * A daily bar. `close` is null while Yahoo has published the session's open
 * but not its settled close — which it does for every cash index, on every
 * session, for hours after the bell. Dropping those bars silently truncates
 * the newest session off the end of every rebuilt series; keeping them lets
 * the caller grade the part that IS knowable (the opening gap) and render "—"
 * for the part that is not (the day return).
 */
export interface Bar { date: string; close: number | null; open?: number | null; high?: number | null; low?: number | null }

export function pctChange(now: number | null, ref: number | null): number | null {
  if (now === null || ref === null || !isFinite(now) || !isFinite(ref) || ref === 0) return null;
  return ((now - ref) / Math.abs(ref)) * 100;
}

/** date -> % change vs the previous bar. */
export function returnMap(bars: Bar[]): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 1; i < bars.length; i++) {
    const r = pctChange(bars[i].close, bars[i - 1].close);
    if (r !== null) m.set(bars[i].date, r);
  }
  return m;
}

export interface PriorIndex {
  /** ascending, de-duplicated ISO dates */
  keys: string[];
  /** Last key strictly before `date`, or null. Binary search: O(log n). */
  floor(date: string): string | null;
  /** Index of that key, or -1. */
  floorIndex(date: string): number;
}

/**
 * Zero-lookahead lookup: the newest observation dated strictly before the
 * decision date. Binary search keeps a 500-session backfill linear-ish instead
 * of the O(n^2) full scan it used to do.
 */
export function buildPriorIndex(dates: string[]): PriorIndex {
  const keys = Array.from(new Set(dates.filter((d) => !!d))).sort();
  const floorIndex = (date: string): number => {
    let lo = 0, hi = keys.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (keys[mid] < date) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return ans;
  };
  return {
    keys,
    floorIndex,
    floor: (date: string) => {
      const i = floorIndex(date);
      return i < 0 ? null : keys[i];
    },
  };
}

// ---- Fitted-weight machinery (used only by /api/opening/history) --------
// The live route runs on the constants published above. This block is how the
// scorecard re-derives them, so the numbers the desk ships can be checked
// rather than believed. It is here, not in the route, because it is pure math
// and the walk-forward audit and the live engine must never drift apart.

export interface Series2 { bars: Bar[]; rets: Map<string, number>; prior: PriorIndex }

/** date-sorted daily bars with de-duplication and a prior-date index. */
export function buildSeries(bars: Bar[]): Series2 | null {
  const uniq = new Map<string, Bar>();
  for (const b of bars) if (b.date) uniq.set(b.date, b);
  const clean = Array.from(uniq.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (clean.length < 30) return null;
  const rets = returnMap(clean);
  return { bars: clean, rets, prior: buildPriorIndex(clean.map((b) => b.date)) };
}

export const RIDGE_LAMBDAS = [1, 3, 10, 30, 100, 300];

export interface SignRidgeFit {
  intercept: number;
  /** Raw beta per leg key: gap % per 1% capped move. */
  beta: Record<string, number>;
  lam: number;
  /** Residual sd on the training rows, by band key (CALM / REST). */
  residSd: Record<string, number>;
  /** sd of each leg's capped move on the training rows. */
  sd: Record<string, number>;
}

/**
 * Ridge regression with every coefficient held to its leg's economic sign,
 * fitted ONLY on `idx`:
 *   - inputs are the capped since-close moves; a missing leg enters as 0
 *   - columns are standardised, so lambda penalises every leg alike
 *   - lambda is picked on the last quarter of the training window, never on
 *     the rows the fold is scored against
 *   - solved by projected coordinate descent, which is exact for this convex
 *     problem and needs no matrix inverse
 */
export function signRidgeFit(
  X: Array<Array<number | null>>,
  y: number[],
  idx: number[],
  bandOf: (i: number) => string,
  lams: number[] = RIDGE_LAMBDAS
): SignRidgeFit {
  const K = PRE_OPEN_LEGS.length;
  const signs = PRE_OPEN_LEGS.map((l) => l.sign);
  const val = (i: number, k: number) => {
    const v = X[i]![k];
    return v === null || !isFinite(v) ? 0 : Math.max(-INPUT_CLIP, Math.min(INPUT_CLIP, v));
  };
  const solve = (rows: number[], lam: number) => {
    const n = rows.length;
    const mean = new Array(K).fill(0), sdv = new Array(K).fill(0);
    let ym = 0;
    for (const i of rows) { ym += y[i]!; for (let k = 0; k < K; k++) mean[k] += val(i, k); }
    ym /= n; for (let k = 0; k < K; k++) mean[k] /= n;
    for (const i of rows) for (let k = 0; k < K; k++) sdv[k] += (val(i, k) - mean[k]) ** 2;
    for (let k = 0; k < K; k++) sdv[k] = Math.sqrt(sdv[k] / n) || 1;
    // Z = sign × standardised column, so every admissible w is ≥ 0.
    const Z = rows.map((i) => Array.from({ length: K }, (_, k) => (signs[k]! * (val(i, k) - mean[k])) / sdv[k]));
    const r = rows.map((i) => y[i]! - ym);
    const zz = Array.from({ length: K }, (_, k) => Z.reduce((a, z) => a + z[k]! * z[k]!, 0));
    const w = new Array(K).fill(0);
    for (let sweep = 0; sweep < 300; sweep++) {
      let moved = 0;
      for (let k = 0; k < K; k++) {
        let g = 0;
        for (let j = 0; j < n; j++) g += Z[j]![k]! * r[j]!;
        const nw = Math.max(0, (g + zz[k]! * w[k]) / (zz[k]! + lam));
        const d = nw - w[k];
        if (d !== 0) {
          for (let j = 0; j < n; j++) r[j] -= d * Z[j]![k]!;
          w[k] = nw;
          moved = Math.max(moved, Math.abs(d));
        }
      }
      if (moved < 1e-9) break;
    }
    const beta = w.map((wk, k) => (wk * signs[k]!) / sdv[k]);
    const a = ym - beta.reduce((s, b, k) => s + b * mean[k], 0);
    return { a, beta, sdv };
  };
  const predict = (i: number, f: { a: number; beta: number[] }) =>
    f.a + f.beta.reduce((s, b, k) => s + b * val(i, k), 0);

  const cut = Math.max(40, Math.floor(idx.length * 0.75));
  const tr = idx.slice(0, cut), va = idx.slice(cut);
  let best: { lam: number; mse: number } | null = null;
  for (const lam of lams) {
    const f = solve(tr, lam);
    const mse = va.length ? va.reduce((s, i) => s + (predict(i, f) - y[i]!) ** 2, 0) / va.length : 0;
    if (!best || mse < best.mse) best = { lam, mse };
  }
  const f = solve(idx, best!.lam);
  const res: Record<string, number[]> = { CALM: [], REST: [] };
  for (const i of idx) (res[bandOf(i)] ??= []).push(y[i]! - predict(i, f));
  const sdOf = (a: number[]) => {
    if (a.length < 3) return NaN;
    const m = a.reduce((s, v) => s + v, 0) / a.length;
    return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
  };
  const all = [...(res.CALM ?? []), ...(res.REST ?? [])];
  const residSd: Record<string, number> = {};
  for (const k of Object.keys(res)) residSd[k] = isFinite(sdOf(res[k]!)) ? sdOf(res[k]!) : sdOf(all);
  return {
    intercept: f.a,
    beta: Object.fromEntries(PRE_OPEN_LEGS.map((l, k) => [l.key, f.beta[k]!])),
    lam: best!.lam,
    residSd,
    sd: Object.fromEntries(PRE_OPEN_LEGS.map((l, k) => [l.key, f.sdv[k]!])),
  };
}
export function linfit(xs: number[], ys: number[]): { a: number; b: number; r: number } | null {
  const n = xs.length;
  if (n < 12) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  if (sxx <= 0) return null;
  return { a: my - (sxy / sxx) * mx, b: sxy / sxx, r: syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0 };
}

/** Sample standard deviation of y - (a + b*x). What the forecast cannot explain. */
export function residualSd(xs: number[], ys: number[], fit: { a: number; b: number }): number {
  const res = ys.map((y, i) => y - (fit.a + fit.b * xs[i]!));
  if (res.length < 3) return 0;
  const m = res.reduce((a, v) => a + v, 0) / res.length;
  return Math.sqrt(res.reduce((a, v) => a + (v - m) ** 2, 0) / (res.length - 1));
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
