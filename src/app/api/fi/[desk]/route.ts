import { NextRequest, NextResponse } from "next/server";
import {
  ecbFx, fredObservations, FRED_SERIES, leg, nseBonds, nyFedRates,
  treasuryCurve, unavailableProvider, UNAVAILABLE_PROVIDERS,
} from "@/lib/fi/providers";
import type { CurveDay, FredKey, NseBondRow, NseKind } from "@/lib/fi/providers";
import { FRED_KEY_NEEDED, reserveFred } from "@/lib/fred";
import { rbiDebt } from "@/lib/fi/rbi";
import type { RbiDebt } from "@/lib/fi/rbi";
import { analyseBond, bondUniverse, ratingBucket, BOND_TYPE_LABELS, RATING_ORDER } from "@/lib/fi/bonds";
import type { AnalysedBond } from "@/lib/fi/bonds";
import {
  accruedInterest, aggregatePortfolio, bondRisk, bootstrapZeroCurve, BP, carryRoll,
  cleanPriceFromYield, curvePoints, dailyVolBp, dv01, forwardFromCurve, generateCashflows, interpolate, isNum, keyRateDv01,
  lerpAt, logFit, median, nelsonSiegel, oasHoLee, parPrice, percentileOf, portfolioAnalytics, stressPortfolio, ytw, zSpread,
} from "@/lib/fi/math";
import type { StressScenario } from "@/lib/fi/math";
import type { Bond, CurvePoint, DiscountPoint, PositionInput, ProviderLeg } from "@/lib/fi/types";
import { isFiDesk } from "@/lib/fi/desks";
import type { FiDesk as Desk } from "@/lib/fi/desks";

// ONE data endpoint backs every Fixed Income desk, the Droid FI screens and
// the Desk Bridge. Legs resolve independently and fail open: a dead provider
// produces an explicit UNAVAILABLE note, never a fabricated observation.

export const dynamic = "force-dynamic";

const today = () => new Date().toISOString().slice(0, 10);
const diff = (a: number, b: number) => (isNum(a) && isNum(b) ? a - b : NaN);

interface Needs { fred?: FredKey[]; tape?: NseKind[]; rbi?: boolean; ust?: boolean; nyfed?: boolean; ecb?: boolean }

const NEEDS: Record<Desk, Needs> = {
  overview: { fred: ["US_CORP_AAA", "US_CORP_HY"], tape: ["gsec", "bonds"], rbi: true, ust: true, nyfed: true },
  gsec: { tape: ["gsec", "tbills", "sdl"], rbi: true },
  curve: { tape: ["gsec"], rbi: true, ust: true },
  corp: { fred: ["US_CORP_AAA", "US_CORP_HY"], tape: ["bonds"], rbi: true },
  valuation: { tape: ["gsec", "bonds", "tbills", "sdl"], rbi: true },
  rates: { fred: ["US_FF"], rbi: true, ust: true, nyfed: true },
  credit: { fred: ["US_CORP_AAA", "US_CORP_HY"], tape: ["bonds"], rbi: true },
  portfolio: { tape: ["bonds", "gsec", "sdl", "tbills"], rbi: true },
  auctions: { rbi: true },
  money: { fred: ["IN_CALL", "US_FF"], tape: ["tbills"], rbi: true, nyfed: true },
  global: { fred: ["EU_10Y", "GB_10Y", "JP_10Y"], rbi: true, ust: true, nyfed: true, ecb: true },
  research: { fred: ["US_CORP_AAA", "US_CORP_HY", "EU_10Y"], rbi: true, ust: true, nyfed: true },
  value: { tape: ["bonds", "gsec"], rbi: true, ust: true, nyfed: true },
};

const NO_RBI: RbiDebt = { leg: leg([], [], "RBI"), releases: [], auctions: [], sdl: [], upcoming: [], money: [], pillars: [] };

async function load(desk: Desk, fredKey: string) {
  const need = NEEDS[desk];
  const legs: ProviderLeg[] = [];
  const guard = async <T,>(name: string, p: Promise<T>, fallback: T, toLeg: (v: T) => ProviderLeg): Promise<T> => {
    try {
      const v = await p;
      legs.push(toLeg(v));
      return v;
    } catch (e: unknown) {
      legs.push(leg([], [`${name}: ${e instanceof Error ? e.message : String(e)}`], name));
      return fallback;
    }
  };
  const fred: Partial<Record<FredKey, ProviderLeg>> = {};
  const tapes: Partial<Record<NseKind, { rows: NseBondRow[]; asOf: string }>> = {};
  const none = leg([], [], "");
  let series = need.fred ?? [];
  if (series.length) {
    try {
      if (!fredKey) throw new Error(FRED_KEY_NEEDED);
      reserveFred(fredKey, series.length);
    } catch (e: unknown) {
      legs.push(leg([], [(e as Error).message], "FRED"));
      series = [];
    }
  }
  const [rbi, ust, nyfed, ecb] = await Promise.all([
    need.rbi ? guard("RBI", rbiDebt(), NO_RBI, (v) => v.leg) : NO_RBI,
    need.ust ? guard("UST", treasuryCurve(), { leg: none, days: [] as CurveDay[] }, (v) => v.leg) : { leg: none, days: [] as CurveDay[] },
    need.nyfed ? guard("FRBNY", nyFedRates(), none, (v) => v) : none,
    need.ecb ? guard("ECB", ecbFx(), none, (v) => v) : none,
    ...series.map(async (k) => { fred[k] = await guard(`FRED ${k}`, fredObservations(k, fredKey, 260), none, (v) => v); }),
    ...(need.tape ?? []).map(async (k) => {
      tapes[k] = await guard(`NSE ${k}`, nseBonds(k), { leg: none, rows: [], asOf: "" }, (v) => v.leg);
    }),
  ]);
  return { legs, rbi, ust, nyfed, ecb, fred, tape: (k: NseKind) => tapes[k] ?? { rows: [], asOf: "" } };
}

type Loaded = Awaited<ReturnType<typeof load>>;

interface Quote {
  id: string; label: string; value: number; chg1w: number; chg1m: number;
  observedAt: string; source: string; frequency: string; stale: boolean;
}

const quote = (q: Partial<Quote> & { id: string; label: string }): Quote => ({
  value: NaN, chg1w: NaN, chg1m: NaN, observedAt: "", source: "—", frequency: "—", stale: false, ...q,
});

/** Last observation plus its change versus the print nearest N days earlier. */
function fredQuote(d: Loaded, key: FredKey): Quote {
  const def = FRED_SERIES[key];
  const o = (d.fred[key]?.observations ?? []).filter((x) => isNum(x.value));
  const last = o[o.length - 1];
  if (!last) return quote({ id: key, label: def.label });
  const back = (days: number) => {
    const cut = Date.parse(last.observedAt) - days * 86_400_000;
    return [...o].reverse().find((x) => Date.parse(x.observedAt) <= cut)?.value ?? NaN;
  };
  return quote({
    id: key, label: def.label, value: last.value, observedAt: last.observedAt, source: "FRED", frequency: def.frequency,
    chg1w: def.frequency === "DAILY" ? diff(last.value, back(7)) : NaN, chg1m: diff(last.value, back(28)),
    stale: last.status === "STALE",
  });
}

/** Nearest published Treasury day on or before N days ahead of the latest. */
function ustBack(days: CurveDay[], n: number): CurveDay | undefined {
  const last = days[days.length - 1];
  if (!last) return undefined;
  const cut = Date.parse(last.date) - n * 86_400_000;
  return [...days].reverse().find((d) => Date.parse(d.date) <= cut);
}

const at = (points: CurvePoint[] | undefined, tenor: number) =>
  lerpAt((points ?? []).map((p) => ({ x: p.tenor, y: p.rate })), tenor);

function ustQuote(d: Loaded, tenor: number): Quote {
  const last = d.ust.days[d.ust.days.length - 1];
  const value = at(last?.points, tenor);
  return quote({
    id: `US_${tenor}Y`, label: `US ${tenor}Y`, value, observedAt: last?.date ?? "", source: "US TREASURY", frequency: "DAILY",
    chg1w: diff(value, at(ustBack(d.ust.days, 7)?.points, tenor)), chg1m: diff(value, at(ustBack(d.ust.days, 28)?.points, tenor)),
    stale: d.ust.leg.observations[0]?.status === "STALE",
  });
}

function nyfedQuote(d: Loaded, type: string): Quote {
  const o = d.nyfed.observations.find((x) => x.id === `NYFED-${type}`);
  return quote({ id: type, label: type, value: o?.value ?? NaN, observedAt: o?.observedAt ?? "", source: "FRBNY", frequency: "DAILY" });
}

function rbiMoneyQuote(d: Loaded, key: "call" | "treps" | "sdf" | "msf", label: string): Quote {
  const m = d.rbi.money, last = m[m.length - 1];
  const cut = last ? Date.parse(last.date) - 7 * 86_400_000 : NaN;
  const prev = [...m].reverse().find((x) => Date.parse(x.date) <= cut);
  return quote({
    id: key.toUpperCase(), label, value: last?.[key] ?? NaN, observedAt: last?.date ?? "", source: "RBI", frequency: "DAILY",
    chg1w: diff(last?.[key] ?? NaN, prev?.[key] ?? NaN),
  });
}

/** Government curve value at a tenor, from auction cut-offs only. */
const indiaAt = (d: Loaded, tenor: number) => at(d.rbi.pillars, tenor);

function india10(d: Loaded): Quote {
  const p = d.rbi.pillars.filter((x) => Math.abs(x.tenor - 10) < 1)[0];
  return quote({
    id: "IN_10Y", label: "INDIA 10Y", value: p?.rate ?? indiaAt(d, 10), observedAt: p?.observedAt ?? d.rbi.pillars[0]?.observedAt ?? "",
    source: p ? `RBI · ${p.label}` : d.rbi.pillars.length ? "RBI · INTERPOLATED" : "RBI", frequency: "AUCTION",
  });
}

const bootstrap = (par: CurvePoint[]): DiscountPoint[] =>
  par.length >= 4 ? bootstrapZeroCurve(par.map((p) => ({ tenor: p.tenor, parRate: p.rate, frequency: 2 }))) : [];

function parOf(d: Loaded, market: string): Array<CurvePoint & { label?: string; observedAt?: string; approx?: boolean }> {
  if (market === "IN") return d.rbi.pillars;
  const last = d.ust.days[d.ust.days.length - 1];
  return (last?.points ?? []).map((p) => ({ ...p, observedAt: last.date, source: "US TREASURY PAR YIELD" }));
}

const FORWARDS: Array<[string, number, number]> = [["1Y1Y", 1, 2], ["2Y1Y", 2, 3], ["3Y2Y", 3, 5], ["5Y5Y", 5, 10], ["10Y10Y", 10, 20]];

function curvePack(d: Loaded, market: string) {
  const par = parOf(d, market);
  const curve = bootstrap(par);
  const maxT = par.length ? par[par.length - 1].tenor : 0;
  const rate = (t: number) => at(par, t);
  return {
    market, par,
    zeros: curve.length ? curvePoints(curve, [0.25, 0.5, 1, 2, 3, 5, 7, 10, 20, 30].filter((t) => t <= maxT), "SEMIANNUAL") : [],
    forwards: FORWARDS.map(([label, a, b]) => ({ label, rate: curve.length && b <= maxT ? forwardFromCurve(curve, a, b) : NaN })),
    slopes: {
      s1s10: diff(rate(10), rate(1)), s2s10: diff(rate(10), rate(2)), s10s30: diff(rate(30), rate(10)),
      fly2s5s10: isNum(rate(5)) ? 2 * rate(5) - rate(2) - rate(10) : NaN,
    },
    // Annual-pay par swap on the government curve: no swap spread is added.
    swaps: curve.length ? [1, 2, 3, 5, 7, 10, 20, 30].filter((t) => t <= maxT).map((t) => {
      let annuity = 0;
      for (let k = 1; k <= t; k++) annuity += interpolate(k, curve, "log");
      return { tenor: t, fair: (1 - interpolate(t, curve, "log")) / annuity, annuity };
    }) : [],
    note: !par.length
      ? `NO PUBLISHED ${market === "IN" ? "RBI AUCTION CUT-OFFS" : "TREASURY PILLARS"} — CURVE UNAVAILABLE. NO OTHER MARKET IS SUBSTITUTED.`
      : market === "IN"
        ? "INDIA PILLARS ARE PRIMARY-AUCTION CUT-OFF YIELDS (RBI). BETWEEN PILLARS THE CURVE IS INTERPOLATED, NOT OBSERVED."
        : "US PILLARS ARE OFFICIAL PAR YIELDS. ZEROS AND FORWARDS ARE MODELLED FROM THEM.",
  };
}

const HORIZONS = [0.25, 0.5, 1];

function carryTable(par: CurvePoint[], tenors: number[], h: number, funding: number) {
  return tenors.map((tenor) => ({ tenor, ...carryRoll(par, tenor, h, funding) })).filter((r) => isNum(r.yield) && isNum(r.endYield));
}

function analysedTape(d: Loaded, kind: NseKind, filter: Parameters<typeof bondUniverse>[2] = {}) {
  const s = today();
  return bondUniverse(d.tape(kind).rows, kind, filter).map((b) => {
    const a = analyseBond(b, s);
    return { ...a, bucket: ratingBucket(b.creditRating), spread: diff(a.yield, indiaAt(d, a.tenor)) };
  });
}

type TapeBond = AnalysedBond & { bucket: string; spread: number };

/** Likely tax-free bonds yield less by design, so they get a bucket of their own. */
function ratingStats(rows: TapeBond[]) {
  return [...RATING_ORDER, "TAX-FREE"].map((rating) => {
    const inBucket = rows.filter((b) => (b.taxFree ? "TAX-FREE" : b.bucket) === rating);
    const priced = inBucket.filter((b) => isNum(b.yield));
    return {
      rating, count: inBucket.length, priced: priced.length,
      medianYield: median(priced.map((b) => b.yield)), medianSpread: median(priced.map((b) => b.spread)),
      medianTenor: median(priced.map((b) => b.tenor)),
      turnover: inBucket.reduce((a, b) => a + (isNum(b.turnoverValue) ? b.turnoverValue : 0), 0),
    };
  }).filter((g) => g.count > 0);
}

/** Traded bonds grouped by issuer, biggest turnover first. */
function issuerStats(rows: TapeBond[]) {
  const by = new Map<string, TapeBond[]>();
  for (const b of rows) by.set(b.issuer, [...(by.get(b.issuer) ?? []), b]);
  return [...by].map(([issuer, list]) => ({
    issuer, count: list.length, bucket: list[0].bucket,
    turnover: list.reduce((a, b) => a + (isNum(b.turnoverValue) ? b.turnoverValue : 0), 0),
    medianYield: median(list.map((b) => b.yield)), medianSpread: median(list.map((b) => b.spread)), medianTenor: median(list.map((b) => b.tenor)),
  })).sort((a, b) => b.turnover - a.turnover).slice(0, 15);
}

/**
 * A market curve from G-Secs that traded this session on an exact maturity
 * date, and how far each one sits from it. Auction pillars are not mixed in.
 */
function gsecFit(d: Loaded) {
  const rows = analysedTape(d, "gsec", { onlyTraded: true })
    .filter((b) => isNum(b.yield) && !b.yearOnly && b.tenor >= 0.5 && b.couponType !== "ZERO" && b.turnoverValue >= 1e4);
  const fit = nelsonSiegel(rows.map((b) => ({ x: b.tenor, y: b.yield })));
  const maxT = Math.max(0, ...rows.map((b) => b.tenor)), minT = Math.min(Infinity, ...rows.map((b) => b.tenor));
  return {
    line: fit ? [0.5, 1, 2, 3, 5, 7, 10, 15, 20, 30, 40].filter((t) => t >= minT && t <= maxT).map((tenor) => ({ tenor, rate: fit.at(tenor) })) : [],
    rmse: fit?.rmse ?? NaN, used: fit ? fit.used.filter(Boolean).length : 0, count: rows.length,
    rows: fit ? rows.map((b, i) => ({
      isin: b.isin, name: b.name, maturityDate: b.maturityDate, tenor: b.tenor, price: b.marketPrice, yield: b.yield,
      residual: b.yield - fit.at(b.tenor), outlier: !fit.used[i], turnoverValue: b.turnoverValue,
    })).sort((a, b) => b.residual - a.residual) : [],
  };
}

/** State loans against the G-Sec curve, and against a fitted state-loan line. */
function sdlValue(d: Loaded) {
  const rows = d.rbi.sdl.filter((s) => isNum(s.tenorYears) && s.tenorYears > 0);
  const fit = logFit(rows.map((s) => ({ x: s.tenorYears, y: s.yield })));
  return rows.map((s) => ({
    ...s, spread: diff(s.yield, indiaAt(d, s.tenorYears)), residual: fit ? s.yield - fit(s.tenorYears) : NaN,
  })).sort((a, b) => b.residual - a.residual);
}

/** Corporate bonds versus the median spread of their own rating bucket. */
function corpValue(d: Loaded) {
  const rows = analysedTape(d, "bonds", { onlyTraded: true })
    .filter((b) => isNum(b.spread) && b.tenor >= 1 && b.turnoverValue >= 1e5 && b.bucket !== "UNRATED" && !b.taxFree);
  return rows.flatMap((b) => {
    const peers = rows.filter((x) => x.bucket === b.bucket);
    return peers.length < 5 ? [] : [{
      isin: b.isin, name: b.name, issuer: b.issuer, bucket: b.bucket, tenor: b.tenor, yield: b.yield, spread: b.spread,
      yieldNote: b.yieldNote, turnoverValue: b.turnoverValue, peers: peers.length, residual: b.spread - median(peers.map((x) => x.spread)),
    }];
  }).sort((a, b) => b.residual - a.residual);
}

function metricsFor(bond: Bond, cleanPrice: number, settlement: string, curve: DiscountPoint[] = []) {
  const risk = bondRisk(bond, settlement, cleanPrice);
  const flows = generateCashflows(bond);
  const accrued = accruedInterest(bond, settlement);
  const hasCurve = curve.length > 2;
  return {
    cleanPrice, accrued, dirtyPrice: cleanPrice + accrued,
    ytm: risk.ytm, ytw: ytw(cleanPrice, bond, settlement),
    macaulay: risk.macaulay, modifiedDuration: risk.modified, convexity: risk.convexity,
    dv01: isNum(risk.ytm) ? dv01(flows, settlement, risk.ytm, bond.frequency, bond.dayCount) : NaN,
    cashflows: flows.filter((c) => c.date > settlement).map((c) => ({ date: c.date, coupon: c.coupon, principal: c.principal, amount: c.amount })),
    zSpread: hasCurve ? zSpread(cleanPrice, bond, settlement, curve) : NaN,
    oas: hasCurve && bond.options?.length ? oasHoLee(cleanPrice, bond, settlement, curve, 0.01) : NaN,
    assumptions: [
      "NSE TRADES DEBT ON DIRTY PRICE; CLEAN = TRADED PRICE − ACCRUED",
      "YTM SOLVED BY BRACKETED BISECTION TO 1e-12; DV01 = EXACT RE-PRICING AT +1BP",
      "Z-SPREAD IS OVER ZEROS BOOTSTRAPPED FROM RBI AUCTION CUT-OFFS",
    ],
  };
}

/** Terms the caller did not supply stay missing, so the maths returns no number. */
function coerceBond(raw: unknown): Bond {
  const r = (raw ?? {}) as Partial<Bond>;
  return {
    name: String(r.name ?? "CUSTOM BOND"), issuer: String(r.issuer ?? "USER INPUT"),
    country: r.country ?? "IN", currency: String(r.currency ?? "INR"),
    type: r.type ?? "CORP", couponType: r.couponType ?? "FIXED",
    couponRate: isNum(r.couponRate) ? r.couponRate : NaN,
    issueDate: String(r.issueDate ?? ""), maturityDate: String(r.maturityDate ?? ""),
    redemptionValue: isNum(r.redemptionValue) ? r.redemptionValue : 100,
    frequency: isNum(r.frequency) && r.frequency > 0 ? r.frequency : 2,
    dayCount: r.dayCount ?? "ACT/ACT",
    face: isNum(r.face) && r.face > 0 ? r.face : 100,
    options: Array.isArray(r.options) ? r.options : undefined,
    couponSteps: Array.isArray(r.couponSteps) ? r.couponSteps : undefined,
    firstCouponDate: r.firstCouponDate || undefined,
  };
}

const termsOk = (b: Bond) => isNum(b.couponRate) && b.maturityDate > today() && b.issueDate < b.maturityDate;

function build(desk: Desk, d: Loaded, sp: URLSearchParams): Record<string, unknown> {
  const market = (sp.get("market") ?? "IN").toUpperCase() === "US" ? "US" : "IN";

  switch (desk) {
    case "overview": {
      const corp = analysedTape(d, "bonds", { onlyTraded: true });
      const gsec = analysedTape(d, "gsec", { onlyTraded: true });
      const in10 = india10(d), us10 = ustQuote(d, 10);
      const day = d.rbi.money[d.rbi.money.length - 1];
      return {
        rates: [
          in10, quote({ id: "IN_1Y", label: "INDIA 364D BILL", value: indiaAt(d, 364 / 365), observedAt: d.rbi.auctions.find((a) => a.kind === "TBILL")?.auctionDate ?? "", source: "RBI", frequency: "AUCTION" }),
          rbiMoneyQuote(d, "call", "INDIA CALL"), rbiMoneyQuote(d, "treps", "INDIA TREPS"),
          ustQuote(d, 2), us10, nyfedQuote(d, "SOFR"), fredQuote(d, "US_CORP_AAA"), fredQuote(d, "US_CORP_HY"),
        ],
        slopeIndia: curvePack(d, "IN").slopes.s1s10, slopeUs: curvePack(d, "US").slopes.s2s10,
        indiaUsSpread: diff(in10.value, us10.value),
        money: day ?? null,
        tape: {
          corporate: corp.slice(0, 8), gsec: gsec.slice(0, 8), corporateTraded: corp.length, gsecTraded: gsec.length,
          asOf: d.tape("bonds").asOf || d.tape("gsec").asOf,
        },
        ratingGroups: ratingStats(corp),
        auctions: d.rbi.auctions, upcoming: d.rbi.upcoming.filter((u) => !u.auctionDate || u.auctionDate >= today()),
        coverage: Object.entries(UNAVAILABLE_PROVIDERS).map(([k, v]) => ({ provider: k, ...v })),
      };
    }

    case "gsec": {
      const asked = (sp.get("kind") ?? "gsec").toLowerCase();
      const kind: NseKind = asked === "tbills" || asked === "tbill" ? "tbills" : asked === "sdl" ? "sdl" : "gsec";
      const q = sp.get("q") ?? "";
      const all = bondUniverse(d.tape(kind).rows, kind, { q });
      return {
        kind, asOf: d.tape(kind).asOf,
        bonds: analysedTape(d, kind, { q, limit: 150 }),
        listed: all.length, tradedToday: all.filter((b) => b.tradedToday).length,
        turnover: all.reduce((a, b) => a + (b.tradedToday && isNum(b.turnoverValue) ? b.turnoverValue : 0), 0),
        benchmark: india10(d), pillars: d.rbi.pillars,
        auctions: kind === "sdl" ? [] : d.rbi.auctions.filter((a) => a.kind === (kind === "tbills" ? "TBILL" : "GSEC")),
      };
    }

    case "curve": {
      const last = d.ust.days[d.ust.days.length - 1];
      const past = market === "US"
        ? ([["1W AGO", 7], ["1M AGO", 28], ["3M AGO", 91]] as const).map(([label, n]) => ({ label, day: ustBack(d.ust.days, n) }))
          .filter((x) => x.day && x.day.date !== last?.date).map((x) => ({ label: x.label, date: x.day!.date, points: x.day!.points }))
        : [];
      return {
        ...curvePack(d, market), past,
        history: market === "US" ? d.ust.days.slice(-130).map((x) => ({ date: x.date, y2: at(x.points, 2), y10: at(x.points, 10) })) : [],
        moves: past.length ? [0.25, 2, 5, 10, 30].map((tenor) => ({
          tenor, now: at(last?.points, tenor), chg: past.map((p) => ({ label: p.label, value: diff(at(last?.points, tenor), at(p.points, tenor)) })),
        })) : [],
        // Session trades shown beside the auction curve, never used to build it.
        tapePoints: market === "IN" ? analysedTape(d, "gsec", { onlyTraded: true }).filter((b) => isNum(b.yield) && b.tenor >= 1)
          .map((b) => ({ name: b.name, tenor: b.tenor + (b.yearOnly ? 0.5 : 0), rate: b.yield, lo: b.yieldLo, hi: b.yieldHi })) : [],
        tapeAsOf: d.tape("gsec").asOf,
        fit: market === "IN" ? gsecFit(d) : null,
        // How unusual today's level is, on this calendar year's official closes.
        stats: market === "US" ? [
          ...[2, 5, 10, 30].map((t) => ({ label: `${t}Y`, kind: "LEVEL", series: d.ust.days.map((x) => at(x.points, t)) })),
          { label: "2S10S", kind: "SPREAD", series: d.ust.days.map((x) => diff(at(x.points, 10), at(x.points, 2))) },
          { label: "10S30S", kind: "SPREAD", series: d.ust.days.map((x) => diff(at(x.points, 30), at(x.points, 10))) },
        ].map(({ label, kind, series }) => {
          const v = series.filter(isNum), now = v[v.length - 1] ?? NaN;
          return { label, kind, now, low: v.length ? Math.min(...v) : NaN, high: v.length ? Math.max(...v) : NaN, percentile: percentileOf(v, now), volBp: dailyVolBp(v.slice(-61)), days: v.length };
        }) : [],
      };
    }

    case "rates":
      return {
        ...curvePack(d, market),
        anchors: market === "US" ? [nyfedQuote(d, "SOFR"), nyfedQuote(d, "EFFR"), fredQuote(d, "US_FF")]
          : [rbiMoneyQuote(d, "call", "CALL"), rbiMoneyQuote(d, "treps", "TREPS"), rbiMoneyQuote(d, "sdf", "SDF"), rbiMoneyQuote(d, "msf", "MSF")],
      };

    case "global": {
      const us = ustQuote(d, 10);
      const rows = [india10(d), us, fredQuote(d, "GB_10Y"), fredQuote(d, "EU_10Y"), fredQuote(d, "JP_10Y")];
      return {
        board: rows.map((r) => ({ ...r, vsUs: r.id === us.id ? NaN : diff(r.value, us.value) })),
        usCurve: curvePack(d, "US").par, inCurve: d.rbi.pillars,
        fx: d.ecb.observations.map((o) => ({ label: o.label ?? o.id, value: o.value, observedAt: o.observedAt })),
        reference: d.nyfed.observations.map((o) => ({ label: o.label ?? o.id, value: o.value, observedAt: o.observedAt })),
        note: "10Y LEVELS ARE NOT SAME-DAY: US IS DAILY, INDIA IS THE LAST AUCTION, UK/EURO/JAPAN ARE MONTHLY OECD AVERAGES. SPREADS MIX THOSE DATES AND ARE NOT FX-HEDGED.",
      };
    }

    case "corp": {
      const traded = analysedTape(d, "bonds", { onlyTraded: true });
      const taxable = traded.filter((b) => !b.taxFree);
      const all = analysedTape(d, "bonds", { q: sp.get("q") ?? "", rating: sp.get("rating") === "TAX-FREE" ? "" : sp.get("rating") ?? "" });
      const bonds = (sp.get("rating") === "TAX-FREE" ? all.filter((b) => b.taxFree) : all).slice(0, 250);
      return {
        bonds, asOf: d.tape("bonds").asOf, listed: d.tape("bonds").rows.length, tradedToday: traded.length,
        turnover: traded.reduce((a, b) => a + (isNum(b.turnoverValue) ? b.turnoverValue : 0), 0),
        medianYield: median(taxable.map((b) => b.yield)), medianSpread: median(taxable.map((b) => b.spread)), issuers: issuerStats(traded),
        ratingGroups: ratingStats(traded), benchmark: india10(d),
        oas: [fredQuote(d, "US_CORP_AAA"), fredQuote(d, "US_CORP_HY")],
      };
    }

    case "credit": {
      const traded = analysedTape(d, "bonds", { onlyTraded: true });
      const groups = ratingStats(traded);
      const of = (r: string) => groups.find((g) => g.rating === r && g.priced >= 3)?.medianSpread ?? NaN;
      return {
        ratingGroups: groups, traded: traded.length, asOf: d.tape("bonds").asOf,
        compression: { aaToAaa: diff(of("AA"), of("AAA")), aToAa: diff(of("A"), of("AA")) },
        benchmark: india10(d), oas: [fredQuote(d, "US_CORP_AAA"), fredQuote(d, "US_CORP_HY")],
        widest: traded.filter((b) => isNum(b.spread) && b.tenor >= 0.5).sort((a, b) => b.spread - a.spread).slice(0, 12),
        note: "RATINGS ARE TAPE VALUES, NOT OUR ASSESSMENT; WHERE AGENCIES DIFFER THE LOWER ONE COUNTS. SPREADS ARE TO THE RBI AUCTION CURVE AT THE SAME TENOR. CALL AND PUT TERMS ARE NOT ON THE TAPE, SO A WIDE SPREAD CAN BE AN OPTION, NOT CREDIT.",
      };
    }

    case "value": {
      const h = HORIZONS.includes(Number(sp.get("h"))) ? Number(sp.get("h")) : 0.25;
      const treps = rbiMoneyQuote(d, "treps", "TREPS"), sofr = nyfedQuote(d, "SOFR");
      const corp = corpValue(d);
      return {
        horizon: h,
        india: { funding: treps, rows: carryTable(d.rbi.pillars, [2, 3, 5, 7, 10, 15, 20, 30], h, treps.value) },
        us: { funding: sofr, rows: carryTable(parOf(d, "US"), [2, 3, 5, 7, 10, 20, 30], h, sofr.value) },
        sdl: sdlValue(d), sdlDate: d.rbi.sdl[0]?.auctionDate ?? "",
        corpCheap: corp.filter((c) => c.residual > 0).slice(0, 12),
        corpRich: corp.filter((c) => c.residual < 0).slice(-12).reverse(),
        corpCompared: corp.length, asOf: d.tape("bonds").asOf,
        gsec: gsecFit(d), par: { IN: d.rbi.pillars, US: parOf(d, "US") },
        note: "CARRY = (YIELD − OVERNIGHT FUNDING) × HORIZON. ROLL = RE-PRICING DOWN AN UNCHANGED CURVE. BREAKEVEN = RISE IN YIELD THAT ERASES BOTH. ALL MODELLED; NO BID-OFFER, TAX OR HAIRCUT.",
      };
    }

    case "valuation": {
      const isin = (sp.get("isin") ?? "").trim().toUpperCase();
      if (!isin) return { valuation: null, message: "ENTER AN ISIN OR USE THE CUSTOM BOND CALCULATOR." };
      const settlement = sp.get("settlement") || today();
      for (const { kind } of BOND_TYPE_LABELS) {
        const found = bondUniverse(d.tape(kind).rows, kind, { q: isin }).find((b) => b.isin === isin);
        if (!found) continue;
        const a = analyseBond(found, settlement);
        if (!isNum(a.yield)) return { valuation: null, bond: a, asOf: d.tape(kind).asOf, message: `${a.name} — ${a.yieldNote}. NO YIELD IS SHOWN.` };
        const band = a.yearOnly ? { lo: a.yieldLo, hi: a.yieldHi } : null;
        // Year-only terms: value the bond at its band midpoint, mid-year maturity.
        const bond: Bond = a.yearOnly ? { ...a, maturityDate: `${a.maturityDate.slice(0, 4)}-07-01` } : a;
        const clean = a.yearOnly ? cleanPriceFromYield(bond, settlement, a.yield) : a.cleanPrice;
        const curve = bootstrap(d.rbi.pillars);
        return {
          asOf: d.tape(kind).asOf,
          valuation: {
            ...metricsFor(bond, clean, settlement, curve), ...(a.yearOnly ? {} : { ytm: a.yield, ytw: a.yield }),
            yieldAlt: a.yieldHi - a.yieldLo > 0.0005 && !a.yearOnly ? (a.yield === a.yieldLo ? a.yieldHi : a.yieldLo) : NaN,
            taxFree: a.taxFree, bucket: ratingBucket(a.creditRating),
            tradedPrice: a.marketPrice, tradedToday: a.tradedToday, band, yieldNote: a.yieldNote,
            spread: diff(a.yield, indiaAt(d, a.tenor)), bond, bondAssumptions: a.assumptions,
            curveCurrency: curve.length > 2 ? "INR (RBI AUCTION CURVE)" : "UNAVAILABLE", curvePillars: d.rbi.pillars.length,
          },
        };
      }
      return { valuation: null, message: "ISIN NOT IN CURRENT NSE DEBT TAPE — ENTER BOND TERMS MANUALLY." };
    }

    case "portfolio":
      return {
        universe: (["gsec", "bonds", "sdl", "tbills"] as const).flatMap((k) => analysedTape(d, k, { onlyTraded: true }))
          .filter((b) => isNum(b.yield) && isNum(b.cleanPrice)),
        // Benchmarks for sizing a hedge: par bonds at the RBI auction curve.
        hedges: [5, 10, 30].map((tenor) => {
          const y = indiaAt(d, tenor);
          return { tenor, yield: y, dv01: 100 * (1 - parPrice(y, y + BP, tenor)) };
        }).filter((h) => isNum(h.dv01)),
        asOf: d.tape("bonds").asOf,
      };

    case "auctions":
      return {
        results: d.rbi.auctions, sdl: sdlValue(d).sort((a, b) => a.tenorYears - b.tenorYears),
        upcoming: d.rbi.upcoming.filter((u) => !u.auctionDate || u.auctionDate >= today()),
        calendar: d.rbi.releases.map((r) => ({
          ...r, date: r.date || "—",
          kind: /repo|VRR|LAF/i.test(r.title) ? "OPERATION" : /result/i.test(r.title) ? "RESULT" : /auction|underwriting/i.test(r.title) ? "AUCTION" : "OPERATION",
        })),
        note: "COVER = COMPETITIVE BIDS RECEIVED ÷ ACCEPTED. TAIL = CUT-OFF YIELD − WEIGHTED AVERAGE YIELD. ONLY RELEASES STILL IN RBI'S CURRENT INDEX ARE READ.",
      };

    case "money":
      return {
        days: d.rbi.money,
        board: [rbiMoneyQuote(d, "call", "CALL"), rbiMoneyQuote(d, "treps", "TREPS"), rbiMoneyQuote(d, "sdf", "SDF (FLOOR)"), rbiMoneyQuote(d, "msf", "MSF (CEILING)")],
        us: [nyfedQuote(d, "SOFR"), nyfedQuote(d, "EFFR"), fredQuote(d, "US_FF")],
        bills: d.rbi.auctions.filter((a) => a.kind === "TBILL"),
        tbills: analysedTape(d, "tbills").filter((b) => b.marketPrice > 0).sort((a, b) => a.tenor - b.tenor), asOf: d.tape("tbills").asOf,
      };

    case "research":
      return {
        context: {
          // Latest print per series, with its predecessor for direction.
          observations: d.legs.flatMap((l) => (new Set(l.observations.map((o) => o.id)).size === 1 ? l.observations.slice(-2) : l.observations))
            .filter((o) => isNum(o.value)).map((o) => ({
              id: o.id, label: o.label, source: o.source, observedAt: o.observedAt, value: o.value,
              currency: o.currency, frequency: o.frequency, status: o.status, classification: o.classification,
            })),
          india: { slopes: curvePack(d, "IN").slopes, forwards: curvePack(d, "IN").forwards },
          us: { slopes: curvePack(d, "US").slopes, forwards: curvePack(d, "US").forwards },
          auctions: d.rbi.auctions.map(({ href: _h, ...a }) => a), upcoming: d.rbi.upcoming.map(({ href: _h, ...u }) => u),
          liquidity: d.rbi.money.map((m) => ({ date: m.date, call: m.call, netInjectionCr: m.netInjectionCr })),
          failures: d.legs.flatMap((l) => l.errors),
        },
      };
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ desk: string }> }) {
  const { desk } = await params;
  if (!isFiDesk(desk)) return NextResponse.json({ error: `UNKNOWN FI DESK ${desk}` }, { status: 404 });
  const d = await load(desk, (req.headers.get("x-fred-key") ?? "").trim());
  if (desk === "overview") d.legs.push(unavailableProvider("FBIL"), unavailableProvider("CCIL"));
  return NextResponse.json({
    desk, generatedAt: new Date().toISOString(), legs: d.legs, data: build(desk, d, req.nextUrl.searchParams),
    disclosure: "NO SIMULATED OR MODELLED VALUE IS LABELLED AS A LIVE MARKET PRICE. SEE PER-OBSERVATION CLASSIFICATION.",
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ desk: string }> }) {
  const { desk } = await params;
  if (desk !== "valuation" && desk !== "portfolio") {
    return NextResponse.json({ error: "POST SUPPORTED ONLY FOR VALUATION / PORTFOLIO" }, { status: 405 });
  }
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const settlement = String(body.settlement ?? today());
  const opt = (v: unknown) => (v === null || v === undefined || v === "" || !isNum(Number(v)) ? undefined : Number(v));

  if (desk === "valuation") {
    const bond = coerceBond(body.bond);
    if (!termsOk(bond)) return NextResponse.json({ error: "COUPON, ISSUE DATE AND A FUTURE MATURITY ARE REQUIRED." }, { status: 400 });
    const price = opt(body.price) ?? NaN, y = opt(body.ytm) ?? NaN;
    if (!(price > 0) && !isNum(y)) {
      return NextResponse.json({ error: "SUPPLY A POSITIVE PRICE OR A YTM. NO PRICE WILL BE INVENTED." }, { status: 400 });
    }
    const derived = metricsFor(bond, price > 0 ? price : cleanPriceFromYield(bond, settlement, y), settlement);
    return NextResponse.json({
      desk: "valuation", generatedAt: new Date().toISOString(), legs: [], data: { derived, bond, assumptions: derived.assumptions },
    });
  }

  const raw = Array.isArray(body.holdings) ? body.holdings as Array<Record<string, unknown>> : [];
  const holdings: PositionInput[] = raw.map((x) => ({
    label: String(x.label ?? x.isin ?? "POSITION"), isin: String(x.isin ?? ""),
    quantity: opt(x.quantity) ?? NaN, price: opt(x.price) ?? NaN, bond: coerceBond(x.bond),
    pd: opt(x.pd), lgd: opt(x.lgd), spread: opt(x.spread),
  })).filter((h) => h.quantity > 0 && h.price > 0 && termsOk(h.bond));
  if (!holdings.length) return NextResponse.json({ error: "NO VALID HOLDINGS SUPPLIED" }, { status: 400 });
  const rows = portfolioAnalytics(holdings, settlement);
  const scenarios: StressScenario[] = [
    { name: "−100BP PARALLEL", parallelBp: -100 },
    { name: "−50BP PARALLEL", parallelBp: -50 },
    { name: "+50BP PARALLEL", parallelBp: 50 },
    { name: "+100BP PARALLEL", parallelBp: 100 },
    { name: "STEEPENER ±50BP AROUND 5Y", parallelBp: 0, slopeBp: 50 },
    { name: "FLATTENER ±50BP AROUND 5Y", parallelBp: 0, slopeBp: -50 },
    { name: "CREDIT SPREAD +100BP", parallelBp: 0, spreadBp: 100 },
  ];
  const ladder = [[0, 1], [1, 3], [3, 5], [5, 10], [10, Infinity]].map(([lo, hi]) => {
    const inBand = rows.filter((r) => {
      const t = (Date.parse(r.bond.maturityDate) - Date.parse(settlement)) / (365.25 * 86_400_000);
      return t > lo && t <= hi;
    });
    return {
      band: hi === Infinity ? `${lo}Y+` : `${lo}-${hi}Y`, count: inBand.length,
      weight: inBand.reduce((a, r) => a + (isNum(r.weight) ? r.weight : 0), 0), dv01: inBand.reduce((a, r) => a + (isNum(r.dv01) ? r.dv01 : 0), 0),
    };
  });
  return NextResponse.json({
    desk: "portfolio", generatedAt: new Date().toISOString(), legs: [],
    data: {
      positions: rows.map(({ bond, ...r }) => ({ ...r, maturityDate: bond.maturityDate })), rejected: raw.length - holdings.length,
      aggregate: aggregatePortfolio(rows), ladder, keyRates: keyRateDv01(holdings, settlement), stress: stressPortfolio(holdings, settlement, scenarios),
      methodology: "ECL = EAD × PD × LGD WITH USER-SUPPLIED PD/LGD. VaR NEEDS A YIELD-VOL INPUT; NO VOL IS ASSUMED.",
    },
  });
}
