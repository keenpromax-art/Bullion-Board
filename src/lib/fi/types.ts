// Fixed-income domain types — framework-free, shared by math, providers, API
// routes, desks and Droid screens. No numbers are ever fabricated here.

export type DayCount = "ACT/ACT" | "ACT/365F" | "ACT/360" | "ACT/365A" | "30/360" | "30E/360";
export type CouponType = "FIXED" | "ZERO" | "FLOATING" | "STEP" | "PERPETUAL";
export type Compounding = "ANNUAL" | "SEMIANNUAL" | "QUARTERLY" | "MONTHLY" | "CONTINUOUS";
export type InstrumentType =
  | "GSEC" | "TBILL" | "SDL" | "CORP" | "PSU" | "NCD" | "CP" | "CD"
  | "SOVEREIGN" | "MUNICIPAL" | "FRB" | "SGB" | "OTHER";

/** Market-data classification — never conflate a model output with a tape. */
export type MdClassification = "LIVE" | "DELAYED" | "HISTORICAL" | "MODELLED" | "SIMULATED" | "UNAVAILABLE";
export type ObsStatus = "OK" | "STALE" | "NO_DATA" | "ERROR";

export interface Observation<T = number> {
  /** Instrument / series identifier (ISIN, FRED id, NSE symbol, ...). */
  id: string;
  /** Human label used by the UI. */
  label?: string;
  /** Publishing institution, e.g. "RBI", "US TREASURY", "FRED/OECD". */
  source: string;
  /** Canonical source URL for attribution. */
  sourceUrl?: string;
  /** Date/time the observation applies to (ISO). */
  observedAt: string;
  /** UTC ISO timestamp of retrieval. */
  retrievedAt: string;
  currency: string;
  /** DAILY / MONTHLY / ANNUAL / EVENT / INTRADAY. */
  frequency: string;
  status: ObsStatus;
  classification: MdClassification;
  value: T;
  unit?: string;
  note?: string;
}

export interface ProviderLeg<T = number> {
  ok: boolean;
  observations: Observation<T>[];
  errors: string[];
  /** Attribution + licence / access caveat shown even on empty legs. */
  attribution: string;
}

export interface CouponStep {
  from: string;
  rate: number;
}

export interface BondOption {
  type: "CALL" | "PUT";
  date: string;
  price: number;
}

export interface Bond {
  isin?: string;
  name: string;
  issuer: string;
  country: "IN" | "US" | "EU" | "GB" | "JP" | "OTHER";
  currency: string;
  type: InstrumentType;
  couponType: CouponType;
  /** Annual coupon as a decimal: 0.0725 = 7.25%. */
  couponRate: number;
  issueDate: string;
  maturityDate: string;
  /** Redemption per 100 face. */
  redemptionValue: number;
  /** Coupons per year: 1/2/4/12. */
  frequency: number;
  dayCount: DayCount;
  face: number;
  creditRating?: string;
  ratingAgency?: string;
  seniority?: string;
  options?: BondOption[];
  /** Irregular first coupon date, when the issue has a stub. */
  firstCouponDate?: string;
  /** Step-up / step-down schedule; rate effective at each `from` date. */
  couponSteps?: CouponStep[];
  /** Floating-rate reference margin over the projected curve (decimal). */
  floatSpread?: number;
  source?: string;
}

export interface CouponPeriod {
  start: string;
  end: string;
  rate: number;
  coupon: number;
  principal: number;
  irregular: boolean;
}

export interface Cashflow extends CouponPeriod {
  date: string;
  amount: number;
}

export interface CurvePoint {
  tenor: number;
  rate: number;
  /** Continuously compounded zero rate by default; `source` carries convention. */
  source?: string;
}

export interface DiscountPoint {
  t: number;
  df: number;
}

export interface PositionInput {
  isin?: string;
  label: string;
  quantity: number;
  price: number;
  bond: Bond;
  /** Optional credit spread over the risk-free curve, decimal. */
  spread?: number;
  pd?: number;
  lgd?: number;
  sector?: string;
}

export interface PositionAnalytics extends PositionInput {
  marketValue: number;
  weight: number;
  ytm: number;
  modDuration: number;
  convexity: number;
  dv01: number;
  ecl: number;
}
