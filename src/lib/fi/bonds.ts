// Normalised bond instrument master. Live rows come from the NSE debt tape;
// fields absent from the tape stay explicitly unknown ("—" in UI), never
// guessed. Where pricing needs a schedule input the tape does not publish
// (coupon frequency, accrual dates), a disclosed modelling convention is used.

import { accruedInterest, addDays, addMonths, daysBetween, generateCashflows, iso, isNum, toDate, yearFrac, ytmFromDirty } from "./math";
import { num } from "./providers";
import type { Bond, InstrumentType } from "./types";
import type { NseBondRow, NseKind } from "./providers";

const MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};

export function parseDdMmmYyyy(raw: unknown): string {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(String(raw ?? "").trim());
  if (!m) return "";
  const mm = MONTHS[m[2].toUpperCase()];
  if (mm === undefined) return "";
  return iso(new Date(Date.UTC(+m[3], mm, +m[1])));
}

export const FI_KIND_TYPE: Record<NseKind, InstrumentType> = {
  bonds: "CORP", gsec: "GSEC", tbills: "TBILL", sdl: "SDL",
};

export interface MasterBond extends Bond {
  /** Last traded price per 100 face. NSE trades debt on DIRTY price. */
  marketPrice: number;
  /** True only when the row printed volume in the tape's own session. */
  tradedToday: boolean;
  volume: string;
  turnover: string;
  /** Session turnover in rupees. */
  turnoverValue: number;
  changePct: number;
  source: string;
  /** Maturity day/month unpublished: yields are a band, not a point. */
  yearOnly: boolean;
  /** Face already part-repaid, so a bullet yield would be wrong. */
  amortising: boolean;
  /** Coupons per year came from a published date, not from a convention. */
  frequencyKnown: boolean;
  /** Inferred from issuer, listing date and face; the tape has no tax field. */
  taxFree: boolean;
  /** Pricing assumptions disclosed whenever this row is valued. */
  assumptions: string[];
}

export interface AnalysedBond extends MasterBond {
  tenor: number;
  /** Yield to maturity from the dirty price; band midpoint when yearOnly. */
  yield: number;
  yieldLo: number;
  yieldHi: number;
  /** Dirty minus accrued. NaN when coupon dates are unknown. */
  cleanPrice: number;
  /** Why there is no yield, or what limits it. */
  yieldNote: string;
}

/**
 * Coupons per year implied by a published interest date (even an old one): its
 * distance from the maturity anniversary. 0 = the date settles nothing.
 */
export function inferFrequency(interestDate: string, maturity: string): number {
  if (!interestDate || !maturity) return 0;
  const a = toDate(interestDate), b = toDate(maturity);
  const end = (d: Date) => d.getUTCMonth() !== addDays(d, 1).getUTCMonth();
  if (a.getUTCDate() !== b.getUTCDate() && !(end(a) && end(b))) return 0;
  const months = Math.abs((b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth()) % 12;
  return months === 0 ? 0 : months === 6 ? 2 : months % 3 === 0 ? 4 : 12;
}

const TAX_FREE_ISSUERS = /^(national highways authority|indian railway finance|housing (?:and|&) urban|power finance corp|rec limited|rural electrification|india infrastructure finance|national bank for agri|ntpc limited|nhpc limited|indian renewable energy|national housing bank)/i;

/** Retail-face public issues by the notified PSUs, FY12 to FY16, were tax-free. NSE relisted some in March 2017. */
export function likelyTaxFree(issuer: string, listed: string, face: number, coupon: number): boolean {
  return TAX_FREE_ISSUERS.test(issuer) && listed >= "2011-06-01" && listed <= "2017-03-31" && face <= 5000 && coupon > 0;
}

/** Coupon from the tape, else from a leading 3-4 digit symbol code (769HUDCO31). */
function readCoupon(row: NseBondRow): { rate: number; decoded: boolean } {
  const raw = String(row.coupr ?? "").replace("%", "").trim();
  const v = raw === "" || raw === "-" ? NaN : num(raw);
  if (isNum(v)) return { rate: v / 100, decoded: false };
  const m = /^(\d{3,4})[A-Z]/.exec(String(row.symbol ?? ""));
  const c = m ? Number(m[1]) / 100 : NaN;
  return c >= 3 && c <= 20 ? { rate: c / 100, decoded: true } : { rate: NaN, decoded: false };
}

/**
 * Convert one NSE debt row into the normalised master shape.
 * ASSUMPTIONS (surfaced in the UI): semiannual coupons, ACT/ACT day count, a
 * maturity-anchored schedule, and a synthetic issue date used only to generate
 * coupon dates. No issue-date fact is invented.
 */
export function bondFromNse(row: NseBondRow, kind: NseKind): MasterBond | null {
  const isin = String(row.isin ?? "").toUpperCase().trim();
  const maturity = parseDdMmmYyyy(row.maturity_date);
  if (!/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) || !maturity) return null;
  const faceRaw = num(row.face_value);
  const face = faceRaw > 0 ? faceRaw : 100;
  const last = num(row.ltP), close = num(row.close);
  const rawPx = last > 0 ? last : close;
  const { rate, decoded } = readCoupon(row);
  const zero = kind === "tbills" || rate === 0;
  // Schedule start only: one coupon year before today, anchored to maturity.
  const yearsLeft = Math.max(0, Math.ceil((toDate(maturity).getTime() - Date.now()) / (365.25 * 86_400_000)));
  const implied = kind === "bonds" ? inferFrequency(parseDdMmmYyyy(row.nxtip_date), maturity) : 0;
  const frequency = kind === "tbills" ? 1 : implied || 2;
  const issuer = (row.__issuer ?? "").toUpperCase();
  const taxFree = kind === "bonds" && likelyTaxFree(issuer, parseDdMmmYyyy(row.__listed), face, rate);
  const assumptions = zero
    ? ["ZERO COUPON, REDEEMED AT PAR"]
    : [
      kind !== "bonds" ? "GOVERNMENT COUPONS ARE PAID SEMIANNUALLY"
        : implied ? `${frequency} COUPONS A YEAR, INFERRED FROM A PUBLISHED INTEREST DATE`
          : "COUPON FREQUENCY ASSUMED SEMIANNUAL — NSE DOES NOT PUBLISH IT",
      "ACT/ACT DAY COUNT; MATURITY-ANCHORED COUPON DATES",
    ];
  if (taxFree) assumptions.push("LIKELY TAX-FREE: PSU ISSUER, RETAIL FACE, LISTED 2011-2017 — CONFIRM ON THE TERM SHEET");
  if (decoded) assumptions.push("COUPON DECODED FROM EXCHANGE SYMBOL");
  if (row.__derived) assumptions.push(row.__derived);
  // Live faces are 1/2/5 x 10^n. 400 or 666.67 means principal was part-repaid.
  const lead = face / Math.pow(10, Math.floor(Math.log10(face) + 1e-9));
  return {
    isin,
    name: String(row.symbol ?? isin),
    issuer: issuer || "NOT PUBLISHED BY NSE TAPE",
    country: "IN",
    currency: "INR",
    type: FI_KIND_TYPE[kind],
    couponType: zero ? "ZERO" : "FIXED",
    couponRate: zero ? 0 : rate,
    issueDate: iso(addMonths(toDate(maturity), -12 * (yearsLeft + 1))),
    maturityDate: maturity,
    redemptionValue: 100,
    frequency,
    dayCount: "ACT/ACT",
    face: 100,
    creditRating: String(row.credit_rating ?? "").trim() || undefined,
    ratingAgency: String(row.rating_agency ?? "").trim() || undefined,
    source: "NSE DEBT TAPE (DELAYED)",
    marketPrice: rawPx > 0 ? (rawPx / face) * 100 : NaN,
    tradedToday: num(row.qtycsv) > 0,
    volume: String(row.qty ?? "—"),
    turnover: String(row.trdVal ?? "—"),
    turnoverValue: num(row.trdValcsv),
    changePct: num(row.per),
    yearOnly: !!row.__yearOnly,
    frequencyKnown: kind !== "bonds" || implied > 0 || zero,
    taxFree,
    amortising: ![1, 2, 5].some((x) => Math.abs(lead - x) < 1e-6),
    assumptions,
  };
}

/** Yield quoted on one basis (semiannual bond-equivalent) whatever the coupon frequency. */
const dirtyYield = (b: Bond, dirty: number, settlement: string) => {
  const y = ytmFromDirty(dirty, generateCashflows(b), settlement, b.frequency, "SEMIANNUAL", 0.07, b.dayCount);
  return b.frequency === 2 ? y : 2 * (Math.pow(1 + y / b.frequency, b.frequency / 2) - 1);
};

/**
 * Yield from the traded (dirty) price. Returns no yield, with the reason, when
 * the tape omits a term the yield depends on.
 */
export function analyseBond(b: MasterBond, settlement: string): AnalysedBond {
  const tenor = yearFrac(settlement, b.maturityDate, "ACT/365F");
  const base = { ...b, tenor, yield: NaN, yieldLo: NaN, yieldHi: NaN, cleanPrice: NaN };
  const px = b.marketPrice;
  if (!(px > 0)) return { ...base, yieldNote: "NO TRADE PRICE" };
  if (!isNum(b.couponRate)) return { ...base, yieldNote: "COUPON NOT PUBLISHED" };
  if (b.amortising) return { ...base, yieldNote: "AMORTISING — REPAYMENT SCHEDULE NOT PUBLISHED" };
  if (!(tenor > 0)) return { ...base, yieldNote: "MATURITY PASSED OR YEAR-ONLY" };
  if (b.type === "TBILL") {
    const y = (100 - px) / px / tenor;
    return y > 0 ? { ...base, yield: y, yieldLo: y, yieldHi: y, cleanPrice: px, yieldNote: "SIMPLE YIELD, RBI CONVENTION" }
      : { ...base, yieldNote: "PRICE AT OR ABOVE PAR" };
  }
  if (b.couponType === "ZERO" && px >= 100) return { ...base, yieldNote: "REDEMPTION VALUE NOT PUBLISHED" };
  if (b.yearOnly) {
    // Yield jumps where the coupon date crosses settlement, so test both sides
    // of that date, its six-month twin and both ends of the year.
    const year = b.maturityDate.slice(0, 4);
    const s = toDate(settlement);
    const near = [0, 6].flatMap((m) => [-1, 1].map((d) => {
      const x = addMonths(s, m);
      return `${year}${iso(new Date(x.getTime() + d * 86_400_000)).slice(4)}`;
    }));
    const ys = [`${year}-01-01`, ...near, `${year}-12-31`].filter((d) => yearFrac(settlement, d) > 0.08).map((maturityDate) =>
      dirtyYield({ ...b, maturityDate, issueDate: iso(addMonths(toDate(maturityDate), -12 * Math.ceil(tenor + 2))) }, px, settlement))
      .filter((y) => isNum(y) && y > 0 && y < 0.5);
    if (!ys.length) return { ...base, yieldNote: "MATURITY DATE UNKNOWN THIS CLOSE TO REDEMPTION" };
    const yieldLo = Math.min(...ys), yieldHi = Math.max(...ys);
    return { ...base, yield: (yieldLo + yieldHi) / 2, yieldLo, yieldHi, yieldNote: "BAND — MATURITY DAY/MONTH NOT PUBLISHED" };
  }
  // Around an interest date the exchange trades without the coming coupon
  // (record date: about two weeks for corporates, days for government paper).
  const next = b.couponType === "ZERO" ? undefined : generateCashflows(b).find((c) => c.date > settlement);
  if (next && daysBetween(settlement, next.date) <= (b.type === "CORP" ? 15 : 5)) {
    return { ...base, yieldNote: "INTEREST DUE WITHIN DAYS — PRICE MAY EXCLUDE THAT COUPON" };
  }
  if (tenor < 0.08) return { ...base, yieldNote: "UNDER 30 DAYS — YIELD NOT MEANINGFUL" };
  // One coupon more or less moves a short bond's yield by many points.
  if (tenor < 1 && !b.frequencyKnown) return { ...base, yieldNote: "UNDER 1Y — YIELD HINGES ON THE UNPUBLISHED COUPON FREQUENCY" };
  const y = dirtyYield(b, px, settlement);
  if (!isNum(y) || y <= 0 || y > 0.5) return { ...base, yieldNote: "PRICE AND TERMS DO NOT RECONCILE" };
  // Unpublished frequency: price the annual case too and carry the gap.
  const annual = b.frequencyKnown ? y : dirtyYield({ ...b, frequency: 1 }, px, settlement);
  const alt = isNum(annual) && annual > 0 && annual < 0.5 ? annual : y;
  return {
    ...base, yield: y, yieldLo: Math.min(y, alt), yieldHi: Math.max(y, alt), cleanPrice: px - accruedInterest(b, settlement),
    yieldNote: Math.abs(alt - y) > 0.0005 ? `SEMIANNUAL COUPONS ASSUMED; ${(alt * 100).toFixed(2)}% IF PAID ANNUALLY` : "",
  };
}

export interface BondFilter {
  q?: string;
  /** Rating bucket (see ratingBucket), not a substring. */
  rating?: string;
  onlyTraded?: boolean;
  limit?: number;
}

/** Filtered universe, rows that traded this session first, by turnover. */
export function bondUniverse(rows: NseBondRow[], kind: NseKind, filter: BondFilter = {}): MasterBond[] {
  const q = (filter.q ?? "").trim().toUpperCase();
  const worth = (b: MasterBond) => (b.tradedToday && isNum(b.turnoverValue) ? b.turnoverValue : 0);
  return rows.map((r) => bondFromNse(r, kind)).filter((b): b is MasterBond => !!b)
    .filter((b) => !q || (b.isin ?? "").includes(q) || b.name.toUpperCase().includes(q) || b.issuer.toUpperCase().includes(q))
    .filter((b) => !filter.rating || ratingBucket(b.creditRating) === filter.rating.toUpperCase())
    .filter((b) => !filter.onlyTraded || (b.tradedToday && b.marketPrice > 0))
    .sort((a, b) => worth(b) - worth(a) || Number(b.marketPrice > 0) - Number(a.marketPrice > 0))
    .slice(0, filter.limit ?? Infinity);
}

export const BOND_TYPE_LABELS: Array<{ code: string; label: string; kind: NseKind }> = [
  { code: "GSEC", label: "GOVERNMENT SECURITIES", kind: "gsec" },
  { code: "TBILL", label: "TREASURY BILLS", kind: "tbills" },
  { code: "SDL", label: "STATE DEVELOPMENT LOANS", kind: "sdl" },
  { code: "CORP", label: "CORPORATE / PSU / NCD", kind: "bonds" },
];

export const RATING_ORDER = ["AAA", "AA", "A", "BBB", "BB", "B", "DISTRESSED", "UNRATED"];

/** Bucket for a tape rating. Where agencies disagree the LOWER one counts. */
export function ratingBucket(rating?: string): string {
  const ranks = String(rating ?? "").toUpperCase().split(",").map((part) => {
    const m = /(?<![A-Z])(AAA|AA|A|BBB|BB|B|C|D)(?![A-Z])/.exec(part);
    return m ? RATING_ORDER.indexOf(/^[CD]$/.test(m[1]) ? "DISTRESSED" : m[1]) : -1;
  }).filter((i) => i >= 0);
  return ranks.length ? RATING_ORDER[Math.max(...ranks)] : "UNRATED";
}
