// Normalised bond instrument master. Live master rows come from the NSE debt
// tape; fields absent from the tape stay explicitly unknown ("â€”" in UI), never
// guessed. Where pricing needs a schedule input the tape does not publish
// (issue date, coupon frequency), a disclosed modelling convention is used.

import { addMonths, iso, toDate } from "./math";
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
  /** Market price per 100 face from the NSE tape, NaN when absent. */
  marketPrice: number;
  /** Raw tape yield when published (often 0 = not supplied). */
  tapeYield: number;
  volume: string;
  turnover: string;
  changePct: number;
  observedAt: string;
  source: string;
  /** Pricing assumptions disclosed whenever this row is valued. */
  assumptions: string[];
}

/**
 * Convert one NSE debt row into the normalised master shape.
 * ASSUMPTIONS (surfaced in the UI): semiannual coupons, ACT/ACT day count,
 * maturity-anchored schedule and a synthetic issue date 40y before maturity
 * used only to generate future coupon dates. No issue-date fact is invented.
 */
export function bondFromNse(row: NseBondRow, kind: NseKind): MasterBond | null {
  const isin = String(row.isin ?? "").toUpperCase().trim();
  const maturity = parseDdMmmYyyy(row.maturity_date);
  if (!/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) || !maturity) return null;
  const faceRaw = num(row.face_value);
  const face = Number.isFinite(faceRaw) && faceRaw > 0 ? faceRaw : 100;
  const last = num(row.ltP);
  const close = num(row.close);
  const rawPx = Number.isFinite(last) && last > 0 ? last : close;
  const marketPrice = Number.isFinite(rawPx) && rawPx > 0 ? rawPx / face * 100 : NaN;
  const couponRaw = num(String(row.coupr ?? "").replace("%", ""));
  const maturityDate = toDate(maturity);
  const syntheticIssue = iso(addMonths(maturityDate, -480));
  const assumptions = [
    "COUPON FREQUENCY ASSUMED SEMIANNUAL â€” NSE TAPE DOES NOT PUBLISH IT",
    "ACT/ACT DAY COUNT; MATURITY-ANCHORED COUPON DATES",
    "SYNTHETIC ISSUE DATE FOR SCHEDULE GENERATION ONLY â€” NOT AN ISSUE-DATE FACT",
  ];
  if (kind === "tbills") assumptions.push("T-BILL: ZERO COUPON, DISCOUNT INSTRUMENT");
  if (row.__derived) assumptions.push(row.__derived);
  return {
    isin,
    name: String(row.symbol ?? isin),
    issuer: "NOT PUBLISHED BY NSE TAPE",
    country: "IN",
    currency: "INR",
    type: FI_KIND_TYPE[kind],
    couponType: kind === "tbills" || !(couponRaw > 0) ? "ZERO" : "FIXED",
    couponRate: couponRaw > 0 ? couponRaw / 100 : 0,
    issueDate: syntheticIssue,
    maturityDate: maturity,
    redemptionValue: 100,
    frequency: kind === "tbills" ? 1 : 2,
    dayCount: "ACT/ACT",
    face: 100,
    creditRating: String(row.credit_rating ?? "").trim() || undefined,
    ratingAgency: String(row.rating_agency ?? "").trim() || undefined,
    seniority: undefined,
    options: undefined,
    source: "NSE DEBT TAPE (DELAYED)",
    marketPrice,
    tapeYield: num(row.bYield),
    volume: String(row.qty ?? "â€”"),
    turnover: String(row.trdVal ?? "â€”"),
    changePct: num(row.per),
    observedAt: "",
    assumptions,
  };
}

export interface BondFilter {
  q?: string;
  rating?: string;
  minYte?: number;
  maxYte?: number;
  minCoupon?: number;
  onlyTraded?: boolean;
  limit?: number;
}

export function bondUniverse(rows: NseBondRow[], kind: NseKind, filter: BondFilter = {}): MasterBond[] {
  const q = (filter.q ?? "").trim().toUpperCase();
  let out = rows.map((r) => bondFromNse(r, kind)).filter((b): b is MasterBond => !!b);
  if (q) out = out.filter((b) => (b.isin ?? "").includes(q) || b.name.toUpperCase().includes(q));
  if (filter.rating) out = out.filter((b) => (b.creditRating ?? "").toUpperCase().includes(filter.rating!.toUpperCase()));
  if (Number.isFinite(filter.minCoupon)) out = out.filter((b) => b.couponRate * 100 >= filter.minCoupon!);
  if (filter.onlyTraded) out = out.filter((b) => Number.isFinite(b.marketPrice) && b.marketPrice > 0);
  if (Number.isFinite(filter.minYte) || Number.isFinite(filter.maxYte)) {
    const now = new Date();
    out = out.filter((b) => {
      const y = (toDate(b.maturityDate).getTime() - now.getTime()) / (365.25 * 86_400_000);
      return (!Number.isFinite(filter.minYte) || y >= filter.minYte!) && (!Number.isFinite(filter.maxYte) || y <= filter.maxYte!);
    });
  }
  return out.slice(0, Math.max(1, Math.min(500, filter.limit ?? 150)));
}

export const BOND_TYPE_LABELS: Array<{ code: string; label: string; kind: NseKind }> = [
  { code: "GSEC", label: "GOVERNMENT SECURITIES", kind: "gsec" },
  { code: "TBILL", label: "TREASURY BILLS", kind: "tbills" },
  { code: "SDL", label: "STATE DEVELOPMENT LOANS", kind: "sdl" },
  { code: "CORP", label: "CORPORATE / PSU / NCD", kind: "bonds" },
];

export function ratingBucket(rating?: string): string {
  const r = String(rating ?? "").toUpperCase();
  if (!r) return "UNRATED";
  if (r.includes("AAA")) return "AAA";
  if (r.includes("AA")) return "AA";
  if (r.includes("A+") || r.includes("A/") || /^A\b/.test(r)) return "A";
  if (r.includes("BBB")) return "BBB";
  if (r.includes("BB")) return "BB";
  if (r.includes("B")) return "B";
  if (/C|D|DEFAULT/.test(r)) return "DISTRESSED";
  return "UNRATED";
}

export function creditQualityNote(rating?: string): string {
  const b = ratingBucket(rating);
  if (b === "UNRATED") return "NO RATING IN TAPE â€” DO NOT ASSUME INVESTMENT GRADE";
  if (["AAA", "AA", "A", "BBB"].includes(b)) return `${b} â€” INVESTMENT GRADE PER TAPE RATING`;
  return `${b} â€” BELOW INVESTMENT GRADE / WATCH REQUIRED`;
}

