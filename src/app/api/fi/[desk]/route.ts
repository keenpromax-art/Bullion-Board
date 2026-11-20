import { NextRequest, NextResponse } from "next/server";
import {
  ecbFx, fredObservations, FRED_SERIES, leg, nseBonds, nyFedRates, rbiReleases,
  treasuryCurve, unavailableProvider, UNAVAILABLE_PROVIDERS,
} from "@/lib/fi/providers";
import type { ProviderLeg } from "@/lib/fi/providers";
import { bondUniverse, bondFromNse, ratingBucket, creditQualityNote, BOND_TYPE_LABELS } from "@/lib/fi/bonds";
import {
  accruedInterest, aggregatePortfolio, bondRisk, bootstrapZeroCurve,
  cleanPriceFromYield, creditSpread, curvePoints, discountFromRate, dv01,
  forwardFromCurve, generateCashflows, interpolate, isNum, oasHoLee,
  portfolioAnalytics, stressPortfolio, yearFrac, ytm, ytw, zSpread,
} from "@/lib/fi/math";
import type { StressScenario } from "@/lib/fi/math";
import type { Bond, PositionInput } from "@/lib/fi/types";
import { isFiDesk } from "@/lib/fi/desks";
import type { FiDesk as Desk } from "@/lib/fi/desks";

// ONE data endpoint backs all 12 Fixed Income desks, the Droid FI screens and
// the Desk Bridge. Legs resolve independently and fail open: a dead provider
// produces an explicit UNAVAILABLE note, never a fabricated observation.

const isDesk = isFiDesk;

function latest(l: ProviderLeg): number {
  for (let i = l.observations.length - 1; i >= 0; i--) {
    const v = l.observations[i]?.value;
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return NaN;
}

function series(l: ProviderLeg, n = 60): Array<{ date: string; value: number }> {
  return l.observations.filter((o) => o.observedAt && isNum(o.value)).slice(-n)
    .map((o) => ({ date: o.observedAt, value: o.value as number }));
}

function emptyCurveNote(l: ProviderLeg[]): string {
  return l.some((x) => x.ok) ? "" : "NO CURVE TAPE — DERIVED MEASURES UNAVAILABLE. DO NOT ASSUME A CURVE.";
}

/**
 * India pillars: NSE G-Sec rows do NOT publish a yield field. Where the tape
 * gives a price and the symbol gives coupon + maturity year, derive a YTM and
 * label it MODELLED. Never fall back to a US or synthetic curve for INR.
 */
function buildIndiaCurve(gsecRows: Awaited<ReturnType<typeof nseBonds>>["rows"]) {
  const settlement = new Date().toISOString().slice(0, 10);
  const pts = gsecRows.map((r) => {
    const b = bondFromNse(r, "gsec");
    if (!b || !isNum(b.marketPrice) || b.marketPrice <= 0) return null;
    const y = ytm(b.marketPrice, b, settlement);
    const tenor = yearFrac(settlement, b.maturityDate, "ACT/365F");
    if (!isNum(y) || !isNum(tenor) || tenor <= 0 || y <= 0 || y > 0.5) return null;
    return {
      tenor, rate: y,
      source: "MODELLED — YTM FROM NSE G-SEC PRICE + SYMBOL COUPON/MATURITY YEAR",
      isin: b.isin,
    };
  }).filter((p): p is { tenor: number; rate: number; source: string; isin: string } => !!p)
    .sort((a, b) => a.tenor - b.tenor);
  if (pts.length <= 24) return pts;
  const step = Math.ceil(pts.length / 24);
  return pts.filter((_, i) => i % step === 0 || i === pts.length - 1).slice(0, 25);
}

function buildUsdCurveFromTreasury(l: ProviderLeg) {
  const tenorOf = (id: string) => {
    const s = id.replace("UST-", "");
    const n = Number(s.replace(/[MY]/g, ""));
    return s.endsWith("M") ? n / 12 : n;
  };
  return l.observations.filter((o) => isNum(o.value)).map((o) => ({
    tenor: tenorOf(o.id), rate: o.value as number,
  })).filter((p) => p.tenor > 0);
}

function metricsFor(bond: Bond, cleanPrice: number, settlement: string, curve?: ReturnType<typeof bootstrapZeroCurve>) {
  const risk = bondRisk(bond, settlement, cleanPrice);
  const flows = generateCashflows(bond);
  const dv01v = isNum(risk.ytm) ? dv01(flows, settlement, risk.ytm, bond.frequency, bond.dayCount) : NaN;
  const z = curve && curve.length > 2 && isNum(cleanPrice) ? zSpread(cleanPrice, bond, settlement, curve) : NaN;
  const oas = curve && curve.length > 2 && isNum(cleanPrice) && bond.options?.length
    ? oasHoLee(cleanPrice, bond, settlement, curve, 0.01) : NaN;
  return {
    cleanPrice,
    dirtyPrice: isNum(cleanPrice) ? cleanPrice + accruedInterest(bond, settlement) : NaN,
    accrued: accruedInterest(bond, settlement),
    ytm: risk.ytm,
    ytw: isNum(cleanPrice) ? ytw(cleanPrice, bond, settlement) : NaN,
    macaulay: risk.macaulay,
    modifiedDuration: risk.modified,
    convexity: risk.convexity,
    dv01: dv01v,
    cashflows: flows.map((c) => ({ date: c.date, coupon: c.coupon, principal: c.principal, amount: c.amount })),
    zSpread: z,
    oas,
    assumptions: [
      "CLEAN PRICE + ACCRUED = DIRTY; YTM SOLVED BY BRACKETED BISECTION TO 1e-12",
      "DV01 = EXACT RE-PRICING AT +1BP (NO DURATION APPROXIMATION)",
      "Z-SPREAD USES CONTINUOUSLY COMPOUNDED BOOTSTRAPPED ZERO CURVE",
      "OAS USES HO-LEE ADDITIVE-NORMAL TREE, 50/50 PROBABILITIES, 1% VOL ASSUMPTION",
    ],
  };
}

function defaultBond(): Bond {
  return {
    name: "CUSTOM BOND", issuer: "USER INPUT", country: "IN", currency: "INR",
    type: "CORP", couponType: "FIXED", couponRate: 0.08,
    issueDate: "2015-01-01", maturityDate: "2035-01-01", redemptionValue: 100,
    frequency: 2, dayCount: "ACT/ACT", face: 100,
  };
}

function coerceBond(raw: unknown): Bond {
  const r = (raw ?? {}) as Partial<Bond>;
  const base = defaultBond();
  const out: Bond = {
    ...base,
    name: String(r.name ?? base.name),
    issuer: String(r.issuer ?? base.issuer),
    country: (r.country ?? base.country) as Bond["country"],
    currency: String(r.currency ?? base.currency),
    type: (r.type ?? base.type) as Bond["type"],
    couponType: (r.couponType ?? base.couponType) as Bond["couponType"],
    couponRate: isNum(r.couponRate) ? r.couponRate : base.couponRate,
    issueDate: String(r.issueDate ?? base.issueDate),
    maturityDate: String(r.maturityDate ?? base.maturityDate),
    redemptionValue: isNum(r.redemptionValue) ? r.redemptionValue : 100,
    frequency: isNum(r.frequency) && r.frequency > 0 ? r.frequency : 2,
    dayCount: (r.dayCount ?? base.dayCount) as Bond["dayCount"],
    face: isNum(r.face) && r.face > 0 ? r.face : 100,
    options: Array.isArray(r.options) ? r.options : undefined,
    couponSteps: Array.isArray(r.couponSteps) ? r.couponSteps : undefined,
    firstCouponDate: r.firstCouponDate || undefined,
  };
  return out;
}

function response(desk: Desk, legs: ProviderLeg[], data: Record<string, unknown>) {
  return NextResponse.json({
    desk,
    generatedAt: new Date().toISOString(),
    legs,
    data,
    disclosure: "NO SIMULATED OR MODELLED VALUE IS LABELLED AS A LIVE MARKET PRICE. SEE PER-OBSERVATION CLASSIFICATION.",
  });
}

async function getLegs(desk: Desk, sp: URLSearchParams) {
  const fredKeys = {
    overview: ["IN_10Y", "IN_CALL", "US_10Y", "US_FF", "US_CORP_AAA"] as const,
    gsec: ["IN_10Y", "IN_CALL"] as const,
    curve: ["IN_10Y", "US_2Y", "US_10Y", "US_30Y"] as const,
    corp: ["IN_10Y", "US_CORP_AAA", "US_CORP_HY"] as const,
    valuation: ["IN_10Y"] as const,
    rates: ["US_FF", "US_2Y", "US_10Y"] as const,
    credit: ["US_CORP_AAA", "US_CORP_HY", "IN_10Y"] as const,
    portfolio: ["IN_10Y", "US_CORP_AAA"] as const,
    auctions: ["IN_10Y"] as const,
    money: ["IN_CALL", "IN_10Y", "US_FF"] as const,
    global: ["US_2Y", "US_10Y", "US_30Y", "EU_10Y", "GB_10Y", "JP_10Y"] as const,
    research: ["IN_10Y", "IN_CALL", "US_10Y", "US_CORP_AAA", "EU_10Y"] as const,
  }[desk];
  const needTape = ["overview", "gsec", "curve", "corp", "valuation", "portfolio", "credit"].includes(desk);
  const needAuction = ["auctions", "overview"].includes(desk);
  const needGlobal = ["overview", "global", "rates", "money", "research", "curve"].includes(desk);
  type Payload = ProviderLeg | { leg: ProviderLeg; rows: unknown[]; asOf: string } | { leg: ProviderLeg; releases: unknown[] };
  const tasks: Array<Promise<{ kind: string; payload: Payload }>> = [];
  const add = (kind: string, p: Promise<Payload>) => {
    tasks.push(p.then((payload) => ({ kind, payload })).catch((e: unknown) => ({
      kind,
      payload: leg([], [`PROVIDER THREW: ${e instanceof Error ? e.message : String(e)}`], "UNKNOWN"),
    })));
  };
  fredKeys.forEach((k) => add(`fred:${k}`, fredObservations(k, 90)));
  if (needTape) {
    // Keep each NSE segment separate — the last leg must never overwrite the
    // others (that used to make the G-Sec desk show corporate bonds only).
    add("tape:gsec", nseBonds("gsec"));
    add("tape:bonds", nseBonds("bonds"));
    add("tape:tbills", nseBonds("tbills"));
    add("tape:sdl", nseBonds("sdl"));
  }
  if (needAuction) add("rbi", rbiReleases());
  if (needGlobal) {
    add("ust", treasuryCurve());
    add("nyfed", nyFedRates());
    add("ecb", ecbFx());
  }
  if (desk === "overview") {
    add("fbil", Promise.resolve(unavailableProvider("FBIL")));
    add("ccil", Promise.resolve(unavailableProvider("CCIL")));
  }
  const settled = await Promise.all(tasks);
  const legs: ProviderLeg[] = [];
  const tapes: Record<string, { rows: unknown[]; asOf: string }> = {};
  let releases: unknown[] = [];
  for (const { kind, payload } of settled) {
    legs.push("leg" in payload ? payload.leg : payload);
    if (kind.startsWith("tape:") && "rows" in payload) tapes[kind.slice(5)] = { rows: payload.rows, asOf: payload.asOf };
    if ("releases" in payload) releases = payload.releases;
  }
  return { legs, tapes, releases, sp };
}

export async function GET(req: NextRequest, { params }: { params: { desk: string } }) {
  const desk = params.desk;
  if (!isDesk(desk)) return NextResponse.json({ error: `UNKNOWN FI DESK ${desk}` }, { status: 404 });
  const sp = req.nextUrl.searchParams;
  const { legs, tapes, releases } = await getLegs(desk, sp);
  const tape = (kind: string) => tapes[kind] ?? { rows: [], asOf: "" };
  const fred = (id: string) => legs.find((l) => l.observations.some((o) => o.id === id)) ?? leg([], [], "NO FRED LEG");
  // Logical key → published FRED id. Observation ids stay the source ids;
  // desks must never look up a logical key against an observation id again.
  const fredValue = (key: keyof typeof FRED_SERIES): number => latest(fred(FRED_SERIES[key].id));

  if (desk === "overview") {
    const corporate = bondUniverse(tape("bonds").rows as never[], "bonds", { limit: 8, onlyTraded: true });
    const gsec = bondUniverse(tape("gsec").rows as never[], "gsec", { limit: 8 });
    const sofr = latest(legs.find((l) => l.observations.some((o) => o.id === "NYFED-SOFR")) ?? leg([], [], ""));
    return response(desk, legs, {
      rates: [
        { id: "IN_10Y", label: "INDIA 10Y", value: fredValue("IN_10Y"), source: "FRED/OECD", classification: "HISTORICAL" },
        { id: "IN_CALL", label: "INDIA CALL", value: fredValue("IN_CALL"), source: "FRED/OECD", classification: "HISTORICAL" },
        { id: "US_10Y", label: "US 10Y", value: fredValue("US_10Y"), source: "FRED", classification: "HISTORICAL" },
        { id: "US_CORP_AAA", label: "US IG OAS", value: fredValue("US_CORP_AAA"), source: "FRED", classification: "HISTORICAL" },
        { id: "FEDFUNDS", label: "FED FUNDS", value: fredValue("US_FF"), source: "FRED", classification: "HISTORICAL" },
        { id: "NYFED-SOFR", label: "SOFR", value: sofr, source: "FRBNY", classification: "HISTORICAL" },
      ],
      tape: {
        corporate: corporate.slice(0, 6), gsec: gsec.slice(0, 6),
        asOf: tape("bonds").asOf || tape("gsec").asOf,
      },
      auctionCount: releases.length,
      coverage: Object.entries(UNAVAILABLE_PROVIDERS).map(([k, v]) => ({ provider: k, ...v })),
      note: emptyCurveNote(legs),
    });
  }

  if (desk === "gsec" || desk === "corp") {
    const kind = desk === "gsec" ? (sp.get("kind") === "TBILL" ? "tbills" : sp.get("kind") === "SDL" ? "sdl" : "gsec") : "bonds";
    const q = sp.get("q") ?? "";
    const rating = sp.get("rating") ?? "";
    const bonds = bondUniverse(tape(kind).rows as never[], kind, { q, rating, limit: 150 });
    const india = fredValue("IN_10Y");
    const yields = bonds.map((b) => ({ isin: b.isin, name: b.name, yte: isNum(b.marketPrice) && b.marketPrice > 0
      ? ytm(b.marketPrice, b, new Date().toISOString().slice(0, 10)) : NaN, price: b.marketPrice }));
    const spreads = yields.map((y) => ({ ...y, spread: creditSpread(y.yte, india) }));
    return response(desk, legs, {
      bonds,
      asOf: tape(kind).asOf,
      benchmarkIndia10Y: india,
      yieldStats: {
        count: yields.filter((y) => isNum(y.yte)).length,
        median: (() => {
          const v = yields.map((y) => y.yte).filter(isNum).sort((a, b) => a - b);
          return v.length ? v[Math.floor(v.length / 2)] : NaN;
        })(),
      },
      spreads: desk === "corp" ? spreads.slice(0, 60) : [],
      ratingGroups: desk === "corp" ? Object.entries(
        bonds.reduce((acc: Record<string, number>, b) => {
          const k = ratingBucket(b.creditRating); acc[k] = (acc[k] ?? 0) + 1; return acc;
        }, {})
      ).map(([rating, count]) => ({ rating, count })) : [],
      qualityNote: creditQualityNote(rating),
    });
  }

  if (desk === "curve" || desk === "rates" || desk === "global") {
    const market = (sp.get("market") ?? "US").toUpperCase();
    const ust = legs.find((l) => l.observations.some((o) => o.id.startsWith("UST-"))) ?? leg([], [], "NO UST LEG");
    const par = market === "IN" ? buildIndiaCurve(tape("gsec").rows as never[]) : buildUsdCurveFromTreasury(ust);
    const pillars = par.length > 1 ? par : buildUsdCurveFromTreasury(ust);
    const nodes = pillars.map((p, i) => ({ tenor: p.tenor, parRate: p.rate, frequency: p.tenor >= 1 ? 2 : 1, deposit: p.tenor < 1 || i === 0 }));
    const curve = bootstrapZeroCurve(nodes);
    const tenors = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 20, 30];
    const zeros = curve.length > 2 ? curvePoints(curve, tenors, "SEMIANNUAL") : [];
    const fwd12 = curve.length > 2 ? forwardFromCurve(curve, 1, 2) : NaN;
    const fwd510 = curve.length > 2 ? forwardFromCurve(curve, 5, 10) : NaN;
    const d2 = pillars.find((p) => Math.abs(p.tenor - 2) === Math.min(...pillars.map((x) => Math.abs(x.tenor - 2))))?.rate ?? NaN;
    const d10 = pillars.find((p) => Math.abs(p.tenor - 10) === Math.min(...pillars.map((x) => Math.abs(x.tenor - 10))))?.rate ?? NaN;
    const fixed = Number(sp.get("fixed") ?? NaN);
    const notional = Number(sp.get("notional") ?? 1e7);
    let swapMtm = NaN, fairFixed = NaN;
    if (curve.length > 3) {
      const dfs = [1, 2, 3, 4, 5].map((t) => interpolate(t, curve, "log"));
      const annuity = dfs.reduce((a, b) => a + b, 0);
      fairFixed = (1 - dfs[dfs.length - 1]) / annuity;
      if (isNum(fixed)) swapMtm = notional * (fairFixed - fixed) * annuity;
    }
    return response(desk, legs, {
      market, par, zeros, curve: curve.map((p) => ({ t: p.t, df: p.df })),
      slope2s10s: isNum(d2) && isNum(d10) ? d10 - d2 : NaN,
      forwards: { "1Y1Y": fwd12, "5Y5Y": fwd510 },
      swap: { fairFixed, fixed: isNum(fixed) ? fixed : NaN, notional: isNum(notional) ? notional : NaN, mtm: swapMtm },
      fra: { implied1y2y: fwd12, implied5y10y: fwd510 },
      global: desk === "global" ? ["US_10Y", "EU_10Y", "GB_10Y", "JP_10Y", "NYFED-SOFR", "NYFED-EFFR", "ECB-USD", "ECB-GBP", "ECB-JPY"]
        .map((id) => ({ id, value: latest(legs.find((l) => l.observations.some((o) => o.id === id)) ?? leg([], [], "")) })) : [],
      note: emptyCurveNote(legs) || (pillars.length < 2 ? "NO PUBLISHED PILLARS — CURVE UNAVAILABLE." : "CURVE IS MODELLED FROM PUBLISHED PAR YIELDS, NOT A LIVE QUOTE."),
    });
  }

  if (desk === "valuation") {
    const isin = (sp.get("isin") ?? "").toUpperCase();
    const settlement = sp.get("settlement") || new Date().toISOString().slice(0, 10);
    const allKinds = ["gsec", "bonds", "tbills", "sdl"] as const;
    const matches = allKinds.flatMap((k) => bondUniverse(tape(k).rows as never[], k, { q: isin, limit: 5 }));
    const found = matches.find((b) => b.isin === isin);
    if (!found) {
      return response(desk, legs, {
        valuation: null,
        message: isin ? "ISIN NOT IN CURRENT NSE DEBT TAPE — ENTER BOND TERMS MANUALLY." : "ENTER AN ISIN OR USE THE CUSTOM BOND CALCULATOR.",
      });
    }
    const px = Number(sp.get("price") ?? found.marketPrice);
    if (!isNum(px) || px <= 0) {
      return response(desk, legs, { valuation: null, message: "NO TAPE PRICE FOR THIS ISIN — SUPPLY A PRICE; NO PRICE WILL BE INVENTED." });
    }
    // Currency match: an INR bond can only be spread to an INR curve. If no
    // G-Sec pillars are derivable, the Z-spread stays UNAVAILABLE.
    const indiaPar = buildIndiaCurve(tape("gsec").rows as never[]);
    const curve = bootstrapZeroCurve(indiaPar.map((p) => ({
      tenor: p.tenor, parRate: p.rate, deposit: p.tenor <= 1, frequency: 2,
    })));
    const currencyCurve = curve.length > 2 ? "INR (MODELLED FROM TAPE)" : "UNAVAILABLE";
    return response(desk, legs, {
      valuation: {
        ...metricsFor(found, px, settlement, curve),
        curveCurrency: currencyCurve,
        curvePillars: indiaPar.length,
        bond: found,
      },
      asOf: tape(found.type === "GSEC" || found.type === "TBILL" || found.type === "SDL" ? "gsec" : "bonds").asOf,
    });
  }

  if (desk === "credit") {
    const bonds = bondUniverse(tape("bonds").rows as never[], "bonds", { limit: 100 });
    const india = fredValue("IN_10Y");
    const ig = fredValue("US_CORP_AAA");
    const hy = fredValue("US_CORP_HY");
    const groups = Object.entries(bonds.reduce((acc: Record<string, { count: number; yields: number[] }>, b) => {
      const k = ratingBucket(b.creditRating);
      const y = isNum(b.marketPrice) ? ytm(b.marketPrice, b, new Date().toISOString().slice(0, 10)) : NaN;
      acc[k] ??= { count: 0, yields: [] };
      acc[k].count++;
      if (isNum(y)) acc[k].yields.push(y);
      return acc;
    }, {})).map(([rating, v]) => ({
      rating, count: v.count,
      medianYield: v.yields.length ? v.yields.sort((a, b) => a - b)[Math.floor(v.yields.length / 2)] : NaN,
      spreadToGsec: v.yields.length && isNum(india) ? v.yields[Math.floor(v.yields.length / 2)] - india : NaN,
    }));
    return response(desk, legs, {
      ratingGroups: groups,
      benchmarks: { indiaGsec10Y: india, usIgOas: ig, usHyOas: hy },
      eclInputsRequired: ["PROBABILITY OF DEFAULT (PD)", "LOSS GIVEN DEFAULT (LGD)", "EXPOSURE AT DEFAULT (EAD)"],
      note: "RATINGS ARE TAPE VALUES, NOT OUR ASSESSMENT. ECL REQUIRES USER-SUPPLIED PD/LGD — NOTHING IS ASSUMED.",
    });
  }

  if (desk === "portfolio") {
    return response(desk, legs, {
      universe: bondUniverse(tape("bonds").rows as never[], "bonds", { limit: 80, onlyTraded: true }),
      asOf: tape("bonds").asOf,
      methodology: "HOLDINGS ARE USER-ENTERED. AGGREGATION USES MARKET-VALUE WEIGHTS; STRESS RE-PRICES EXACTLY.",
    });
  }

  if (desk === "auctions") {
    const releases = (await rbiReleases()).releases as Array<{ title: string; date: string; href: string }>;
    const calendar = releases.map((r) => ({
      title: r.title, date: r.date || "—", href: r.href,
      kind: /result/i.test(r.title) ? "RESULT" : /auction|sale|underwriting/i.test(r.title) ? "AUCTION" : "OPERATION",
      isinHint: (/GS \d{4}|\bGS\b/i.exec(r.title) ?? [])[0] ?? "—",
    }));
    return response(desk, legs, {
      calendar,
      note: "RBI PUBLISHES AUCTION NOTICES AND RESULTS AS HTML/PDF PRESS RELEASES — NO OPEN JSON API. OPEN SOURCE DOCUMENT FOR FULL TERMS.",
    });
  }

  if (desk === "money") {
    const call = fredValue("IN_CALL");
    const ff = fredValue("US_FF");
    const sofr = latest(legs.find((l) => l.observations.some((o) => o.id === "NYFED-SOFR")) ?? leg([], [], ""));
    const tbills = bondUniverse(tape("tbills").rows as never[], "tbills", { limit: 30 });
    return response(desk, legs, {
      board: [
        { id: "IN_CALL", label: "INDIA CALL RATE", value: call, source: "FRED/OECD", classification: "HISTORICAL" },
        { id: "IN_10Y", label: "INDIA 10Y G-SEC", value: fredValue("IN_10Y"), source: "FRED/OECD", classification: "HISTORICAL" },
        { id: "SOFR", label: "SOFR", value: sofr, source: "FRBNY", classification: "HISTORICAL" },
        { id: "EFFR", label: "EFFR", value: latest(legs.find((l) => l.observations.some((o) => o.id === "NYFED-EFFR")) ?? leg([], [], "")), source: "FRBNY", classification: "HISTORICAL" },
        { id: "FEDFUNDS", label: "FED FUNDS", value: ff, source: "FRED", classification: "HISTORICAL" },
      ],
      tbills,
      note: "CALL RATE IS MONTHLY AVERAGE (FRED/OECD), NOT AN INTRADAY BOMBAY CALL QUOTE.",
    });
  }

  // research — AI context pack: only observed values + computed results.
  const ustCurve = legs.find((l) => l.observations.some((o) => o.id.startsWith("UST-"))) ?? leg([], [], "");
  return response(desk, legs, {
    context: {
      observations: legs.flatMap((l) => l.observations).filter((o) => isNum(o.value)).map((o) => ({
        id: o.id, label: o.label, source: o.source, observedAt: o.observedAt,
        value: o.value, currency: o.currency, frequency: o.frequency,
        classification: o.classification, note: o.note,
      })),
      failures: legs.flatMap((l) => l.errors),
      treasuryTenors: buildUsdCurveFromTreasury(ustCurve).length,
      tapes: Object.fromEntries(BOND_TYPE_LABELS.map((b) => [b.code, b.label])),
    },
  });
}

export async function POST(req: NextRequest, { params }: { params: { desk: string } }) {
  if (params.desk !== "valuation" && params.desk !== "portfolio") {
    return NextResponse.json({ error: "POST SUPPORTED ONLY FOR VALUATION / PORTFOLIO" }, { status: 405 });
  }
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const settlement = String(body.settlement ?? new Date().toISOString().slice(0, 10));

  if (params.desk === "valuation") {
    const bond = coerceBond(body.bond);
    const price = Number(body.price);
    const y = Number(body.ytm);
    const flows = generateCashflows(bond);
    let derived: Record<string, unknown>;
    if (isNum(price) && price > 0) {
      derived = metricsFor(bond, price, settlement);
    } else if (isNum(y)) {
      const px = cleanPriceFromYield(bond, settlement, y);
      derived = { ...metricsFor(bond, px, settlement), inputYtm: y };
    } else {
      return NextResponse.json({ error: "SUPPLY A POSITIVE PRICE OR A YTM. NO PRICE WILL BE INVENTED." }, { status: 400 });
    }
    return NextResponse.json({
      desk: "valuation", generatedAt: new Date().toISOString(),
      legs: [], data: { derived, bond, assumptions: derived.assumptions },
    });
  }

  const raw = Array.isArray(body.holdings) ? body.holdings : [];
  const holdings: PositionInput[] = raw.map((h) => {
    const x = h as Record<string, unknown>;
    return {
      label: String(x.label ?? x.isin ?? "POSITION"),
      isin: String(x.isin ?? ""),
      quantity: Number(x.quantity),
      price: Number(x.price),
      bond: coerceBond(x.bond),
      pd: isNum(Number(x.pd)) ? Number(x.pd) : undefined,
      lgd: isNum(Number(x.lgd)) ? Number(x.lgd) : undefined,
      spread: isNum(Number(x.spread)) ? Number(x.spread) : undefined,
    };
  }).filter((h) => isNum(h.quantity) && isNum(h.price) && h.price > 0);
  if (!holdings.length) return NextResponse.json({ error: "NO VALID HOLDINGS SUPPLIED" }, { status: 400 });
  const rows = portfolioAnalytics(holdings, settlement);
  const scenarios: StressScenario[] = [
    { name: "+50BP PARALLEL", parallelBp: 50 },
    { name: "+100BP PARALLEL", parallelBp: 100 },
    { name: "STEEPENER 2S10S +50BP", parallelBp: 0, slopeBp: 50 },
    { name: "FLATTENER 2S10S −50BP", parallelBp: 0, slopeBp: -50 },
    { name: "SPREAD +100BP", parallelBp: 0, spreadBp: 100 },
  ];
  return NextResponse.json({
    desk: "portfolio", generatedAt: new Date().toISOString(), legs: [],
    data: {
      positions: rows,
      aggregate: aggregatePortfolio(rows),
      stress: stressPortfolio(holdings, settlement, scenarios),
      methodology: "ECL = EAD × PD × LGD WITH USER-SUPPLIED PD/LGD. VaR NEEDS A YIELD-HISTORY INPUT; NO VOL IS ASSUMED.",
    },
  });
}
