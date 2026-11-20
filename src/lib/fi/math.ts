// FIXED-INCOME MATHEMATICS ENGINE — pure TypeScript, no framework imports.
//
// Scope: exact cash-flow discounting where practical, bracketed root finding,
// bootstrap/forward/interpolation, spread measures, portfolio aggregation,
// stress, VaR and expected credit loss. All functions are NaN-safe: bad input
// returns NaN rather than a fabricated number.
//
// Documented conventions / assumptions (see each function for detail):
//  * Yields are annual decimals (0.0725 = 7.25%).
//  * Coupon frequency drives the compounding exponent: DF = (1+y/f)^(-f*t).
//  * `t` is the year fraction from settlement to the cash-flow date, using the
//    bond's day-count when supplied, else ACT/365F for discounting.
//  * Standard coupons are face*rate/f. Irregular stubs use
//    face*rate*yearFrac(start,end,dayCount); this is the ICMA-style stub
//    approximation, NOT an exchange-specified first-coupon amount.
//  * Zero-curve bootstrap assumes coupon payment dates coincide with earlier
//    pillar tenors; where they do not, use interpolation first.
//  * OAS uses an additive-normal Ho-Lee short-rate tree (50/50 probabilities),
//    not a full term-structure model. Model risk is disclosed in the UI.
//  * Business-day calendars default to weekends only; pass explicit holidays.

import type {
  Bond, Cashflow, Compounding, CouponPeriod, CurvePoint, DayCount,
  DiscountPoint, PositionAnalytics, PositionInput,
} from "./types";

const MS_DAY = 86_400_000;
export const BP = 0.0001;

export function isNum(v: unknown): v is number {
  return typeof v === "number" && isFinite(v);
}

export function toDate(input: string | Date): Date {
  if (input instanceof Date) {
    if (!isFinite(input.getTime())) return new Date(NaN);
    return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(input ?? ""));
  if (!m) return new Date(NaN);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return isFinite(d.getTime()) && d.getUTCMonth() === +m[2] - 1 ? d : new Date(NaN);
}

export function iso(d: Date): string {
  return isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : "";
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d.getTime());
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}

export function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}

export function daysBetween(a: string | Date, b: string | Date): number {
  const d1 = toDate(a), d2 = toDate(b);
  return isFinite(d1.getTime()) && isFinite(d2.getTime()) ? (d2.getTime() - d1.getTime()) / MS_DAY : NaN;
}

function daysInYear(y: number): number {
  return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 366 : 365;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

/** ACT/ACT uses ISDA-style leap-day weighting; 30/360 uses the NASD rule. */
export function yearFrac(start: string | Date, end: string | Date, dc: DayCount = "ACT/365F"): number {
  const d1 = toDate(start), d2 = toDate(end);
  if (!isFinite(d1.getTime()) || !isFinite(d2.getTime())) return NaN;
  if (d2 <= d1) return 0;
  const days = daysBetween(d1, d2);
  if (dc === "ACT/360") return days / 360;
  if (dc === "ACT/365F") return days / 365;
  if (dc === "ACT/ACT") {
    let total = 0;
    let cur = d1;
    while (cur < d2) {
      const yearEnd = new Date(Date.UTC(cur.getUTCFullYear() + 1, 0, 1));
      const stop = yearEnd < d2 ? yearEnd : d2;
      total += (stop.getTime() - cur.getTime()) / MS_DAY / daysInYear(cur.getUTCFullYear());
      cur = stop;
    }
    return total;
  }
  if (dc === "ACT/365A") {
    let total = 0;
    let cur = d1;
    while (cur < d2) {
      const yearEnd = new Date(Date.UTC(cur.getUTCFullYear() + 1, 0, 1));
      const stop = yearEnd < d2 ? yearEnd : d2;
      const nd = (stop.getTime() - cur.getTime()) / MS_DAY;
      const denom = daysInYear(cur.getUTCFullYear()) === 366 && cur < new Date(Date.UTC(cur.getUTCFullYear(), 2, 1))
        ? 366
        : daysInYear(cur.getUTCFullYear()) === 366 && stop > new Date(Date.UTC(cur.getUTCFullYear(), 11, 31))
          ? 366
          : 365;
      total += nd / denom;
      cur = stop;
    }
    return total;
  }
  let y1 = d1.getUTCFullYear(), m1 = d1.getUTCMonth() + 1, dd1 = d1.getUTCDate();
  let y2 = d2.getUTCFullYear(), m2 = d2.getUTCMonth() + 1, dd2 = d2.getUTCDate();
  if (dc === "30E/360") {
    dd1 = Math.min(dd1, 30); dd2 = Math.min(dd2, 30);
  } else {
    if (dd1 === 31) dd1 = 30;
    if (dd2 === 31 && (dd1 === 30 || dd1 === 31)) dd2 = 30;
    if (m1 === 2 && dd1 === daysInMonth(y1, 1) && m2 === 2 && dd2 === daysInMonth(y2, 1)) dd2 = 30;
  }
  return ((y2 - y1) * 360 + (m2 - m1) * 30 + (dd2 - dd1)) / 360;
}

export function businessDayAdjust(date: string, holidays: string[] = []): string {
  const set = new Set(holidays);
  let d = toDate(date);
  for (let i = 0; i < 30; i++) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !set.has(iso(d))) break;
    d = addDays(d, -1);
  }
  return iso(d);
}

/**
 * Generate the full coupon schedule from issue to maturity, backwards from the
 * maturity anchor. Handles irregular first coupons via `firstCouponDate` and
 * step coupons via `couponSteps`. Perpetuals return an empty schedule.
 */
export function generateSchedule(bond: Bond): CouponPeriod[] {
  if (!bond || bond.couponType === "PERPETUAL") return [];
  const issue = toDate(bond.issueDate), maturity = toDate(bond.maturityDate);
  if (!isFinite(issue.getTime()) || !isFinite(maturity.getTime()) || maturity <= issue) return [];
  const n = Math.max(1, Math.round(bond.frequency || 1));
  const stepM = 12 / n;
  const ends: string[] = [];
  const first = bond.firstCouponDate ? toDate(bond.firstCouponDate) : new Date(NaN);
  if (isFinite(first.getTime()) && first > issue && first < maturity) {
    ends.push(iso(first));
    let d = first;
    for (let i = 0; i < 2000; i++) {
      d = addMonths(d, stepM);
      if (d >= maturity) break;
      ends.push(iso(d));
    }
  } else {
    let d = maturity;
    for (let i = 0; i < 2000 && d > issue; i++) {
      ends.push(iso(d));
      const prev = addMonths(d, -stepM);
      if (prev <= issue) break;
      d = prev;
    }
    ends.reverse();
  }
  if (ends[ends.length - 1] !== iso(maturity)) ends.push(iso(maturity));
  const unique = [...new Set(ends)].sort();
  const out: CouponPeriod[] = [];
  let start = iso(issue);
  const redemption = isNum(bond.redemptionValue) ? bond.redemptionValue : 100;
  for (const end of unique) {
    const steps = (bond.couponSteps ?? [])
      .filter((s) => isFinite(toDate(s.from).getTime()) && s.from <= end && isNum(s.rate))
      .sort((a, b) => a.from.localeCompare(b.from));
    const rate = bond.couponType === "ZERO" ? 0 : steps.length ? steps[steps.length - 1].rate : bond.couponRate || 0;
    const irregular = iso(addMonths(toDate(start), stepM)) !== end;
    const coupon = irregular
      ? bond.face * rate * yearFrac(start, end, bond.dayCount || "ACT/365F")
      : bond.face * rate / n;
    out.push({
      start, end, rate,
      coupon: isNum(coupon) ? coupon : NaN,
      principal: end === iso(maturity) ? bond.face * redemption / 100 : 0,
      irregular,
    });
    start = end;
  }
  return out;
}

export function generateCashflows(bond: Bond): Cashflow[] {
  const cf: Cashflow[] = [];
  for (const p of generateSchedule(bond)) {
    cf.push({ ...p, date: p.end, amount: p.coupon + p.principal });
  }
  return cf;
}

/** Accrued interest from the last coupon date to settlement (coupon-bearing). */
export function accruedInterest(bond: Bond, settlement: string): number {
  const s = toDate(settlement);
  if (!isFinite(s.getTime())) return NaN;
  const periods = generateSchedule(bond);
  const accrualDc = bond.dayCount === "ACT/360" ? "ACT/360" : bond.dayCount || "ACT/365F";
  for (const p of periods) {
    const ps = toDate(p.start), pe = toDate(p.end);
    if (s >= ps && s < pe) {
      if (bond.couponType === "ZERO") return 0;
      const ai = bond.face * p.rate * yearFrac(ps, s, accrualDc);
      return isNum(ai) ? ai : NaN;
    }
  }
  return 0;
}

function discountFactor(y: number, t: number, freq: number, comp: Compounding = "SEMIANNUAL"): number {
  if (!isNum(y) || !isNum(t) || t < 0 || freq <= 0) return NaN;
  if (comp === "CONTINUOUS") return Math.exp(-y * t);
  const m = comp === "ANNUAL" ? 1 : comp === "QUARTERLY" ? 4 : comp === "MONTHLY" ? 12 : freq;
  const base = 1 + y / m;
  if (base <= 0) return NaN;
  return Math.pow(base, -m * t);
}

/** Dirty (full) price from a quoted yield. Past cash flows are ignored. */
export function dirtyPriceFromYield(
  flows: Cashflow[], settlement: string, y: number, frequency = 2,
  comp: Compounding = "SEMIANNUAL", discountDc: DayCount = "ACT/365F",
): number {
  if (!isNum(y) || !flows.length) return NaN;
  const s = toDate(settlement);
  if (!isFinite(s.getTime())) return NaN;
  let pv = 0;
  for (const c of flows) {
    if (toDate(c.date) <= s || !isNum(c.amount)) continue;
    const t = yearFrac(s, c.date, discountDc);
    const df = discountFactor(y, t, frequency, comp);
    if (!isNum(df)) return NaN;
    pv += c.amount * df;
  }
  return pv;
}

export function cleanPriceFromYield(
  bond: Bond, settlement: string, y: number, comp: Compounding = "SEMIANNUAL",
): number {
  const flows = generateCashflows(bond);
  const dirty = dirtyPriceFromYield(flows, settlement, y, bond.frequency, comp, bond.dayCount || "ACT/365F");
  return dirty - accruedInterest(bond, settlement);
}

/** Bracketed bisection with expansion — robust for monotonic price/yield. */
export function solveRate(
  target: number, f: (x: number) => number, guess = 0.07,
  lo0 = -0.95, hi0 = 5, tol = 1e-12, maxIter = 250,
): number {
  if (!isNum(target)) return NaN;
  const fLo0 = f(lo0) - target, fHi0 = f(hi0) - target;
  let lo = lo0, hi = hi0, fLo = fLo0, fHi = fHi0;
  if (isNum(fLo) && fLo * fHi <= 0) {
    // already bracketed
  } else if (isNum(fLo) && Math.abs(fLo) < Math.abs(fHi)) {
    for (let i = 0; i < 80 && isNum(fLo) && fLo * fHi > 0; i++) {
      lo = lo - (hi - lo); fLo = f(lo) - target;
      if (!isNum(fLo)) return NaN;
    }
  } else {
    for (let i = 0; i < 80 && isNum(fHi) && fLo * fHi > 0; i++) {
      hi = hi + (hi - lo); fHi = f(hi) - target;
      if (!isNum(fHi)) return NaN;
    }
  }
  if (!isNum(fLo) || !isNum(fHi) || fLo * fHi > 0) return NaN;
  let mid = isNum(guess) && guess > lo && guess < hi ? guess : (lo + hi) / 2;
  for (let i = 0; i < maxIter; i++) {
    const fm = f(mid) - target;
    if (!isNum(fm)) return NaN;
    if (Math.abs(fm) < tol || (hi - lo) / 2 < tol) return mid;
    if (fLo * fm <= 0) { hi = mid; fHi = fm; } else { lo = mid; fLo = fm; }
    mid = (lo + hi) / 2;
  }
  return mid;
}

export function ytmFromDirty(
  dirty: number, flows: Cashflow[], settlement: string, frequency = 2,
  comp: Compounding = "SEMIANNUAL", guess = 0.07, discountDc: DayCount = "ACT/365F",
): number {
  return solveRate(dirty, (y) => dirtyPriceFromYield(flows, settlement, y, frequency, comp, discountDc), guess);
}

/** YTM from the quoted CLEAN price (adds accrued before solving). */
export function ytm(
  cleanPrice: number, bond: Bond, settlement: string, guess = 0.07,
  comp: Compounding = "SEMIANNUAL",
): number {
  const ai = accruedInterest(bond, settlement);
  const flows = generateCashflows(bond);
  return ytmFromDirty(cleanPrice + ai, flows, settlement, bond.frequency, comp, guess, bond.dayCount || "ACT/365F");
}

/** Cash flows retained when an option is exercised on `date`. */
export function flowsToOption(flows: Cashflow[], date: string, exercisePrice: number): Cashflow[] {
  const d = toDate(date);
  if (!isFinite(d.getTime())) return flows;
  const kept = flows.filter((c) => toDate(c.date) <= d);
  if (!kept.length || kept[kept.length - 1].date !== iso(d)) {
    kept.push({ start: kept.length ? kept[kept.length - 1].end : iso(d), end: iso(d), date: iso(d), rate: 0, coupon: 0, principal: exercisePrice, amount: exercisePrice, irregular: true });
  } else {
    const last = kept[kept.length - 1];
    kept[kept.length - 1] = { ...last, principal: last.principal + exercisePrice, amount: last.amount + exercisePrice };
  }
  return kept;
}

export function ytc(
  cleanPrice: number, bond: Bond, settlement: string, callDate: string, callPrice: number,
  guess = 0.07,
): number {
  const flows = flowsToOption(generateCashflows(bond), callDate, callPrice);
  return ytmFromDirty(cleanPrice + accruedInterest(bond, settlement), flows, settlement, bond.frequency, "SEMIANNUAL", guess, bond.dayCount || "ACT/365F");
}

/** Yield to worst = lowest yield across maturity and every embedded option. */
export function ytw(cleanPrice: number, bond: Bond, settlement: string): number {
  const candidates = [ytm(cleanPrice, bond, settlement)];
  for (const o of bond.options ?? []) {
    const y = ytc(cleanPrice, bond, settlement, o.date, o.price);
    if (isNum(y)) candidates.push(y);
  }
  const ok = candidates.filter(isNum);
  return ok.length ? Math.min(...ok) : NaN;
}

export function currentYield(annualCoupon: number, cleanPrice: number, face = 100): number {
  return isNum(annualCoupon) && isNum(cleanPrice) && cleanPrice !== 0 ? annualCoupon * face / cleanPrice / face : NaN;
}

export interface RiskMeasures {
  macaulay: number;
  modified: number;
  convexity: number;
  price: number;
}

export function durationConvexity(
  flows: Cashflow[], settlement: string, y: number, frequency = 2,
  comp: Compounding = "SEMIANNUAL", discountDc: DayCount = "ACT/365F",
): RiskMeasures {
  if (!isNum(y)) return { macaulay: NaN, modified: NaN, convexity: NaN, price: NaN };
  const s = toDate(settlement);
  let pv = 0, wT = 0, convNum = 0;
  const m = comp === "CONTINUOUS" ? 0 : comp === "ANNUAL" ? 1 : comp === "QUARTERLY" ? 4 : comp === "MONTHLY" ? 12 : frequency;
  for (const c of flows) {
    if (toDate(c.date) <= s || !isNum(c.amount)) continue;
    const t = yearFrac(s, c.date, discountDc);
    const df = discountFactor(y, t, frequency, comp);
    if (!isNum(df)) return { macaulay: NaN, modified: NaN, convexity: NaN, price: NaN };
    const pvi = c.amount * df;
    pv += pvi;
    wT += t * pvi;
    if (m > 0 && 1 + y / m > 0) {
      convNum += pvi * t * (t + 1 / m) / Math.pow(1 + y / m, 2);
    } else if (m === 0) {
      convNum += pvi * t * t;
    }
  }
  const mac = pv > 0 ? wT / pv : NaN;
  const mod = m === 0 ? mac : isNum(mac) && 1 + y / m > 0 ? mac / (1 + y / m) : NaN;
  return { macaulay: mac, modified: mod, convexity: pv > 0 ? convNum / pv : NaN, price: pv };
}

export function bondRisk(bond: Bond, settlement: string, cleanPrice: number): RiskMeasures & { ytm: number; accrued: number } {
  const y = ytm(cleanPrice, bond, settlement);
  const flows = generateCashflows(bond);
  const ai = accruedInterest(bond, settlement);
  const r = durationConvexity(flows, settlement, y, bond.frequency, "SEMIANNUAL", bond.dayCount || "ACT/365F");
  return { ...r, ytm: y, accrued: ai };
}

/** Exact re-pricing DV01: absolute dirty-price change for a +1bp yield move. */
export function dv01(flows: Cashflow[], settlement: string, y: number, frequency = 2, discountDc: DayCount = "ACT/365F"): number {
  const p0 = dirtyPriceFromYield(flows, settlement, y, frequency, "SEMIANNUAL", discountDc);
  const p1 = dirtyPriceFromYield(flows, settlement, y + BP, frequency, "SEMIANNUAL", discountDc);
  return isNum(p0) && isNum(p1) ? Math.abs(p1 - p0) : NaN;
}

export function effectiveDuration(priceUp: number, priceDown: number, price0: number, shift: number): number {
  return isNum(priceUp) && isNum(priceDown) && isNum(price0) && price0 > 0 && shift > 0
    ? (priceDown - priceUp) / (2 * price0 * shift) : NaN;
}

export function effectiveConvexity(priceUp: number, priceDown: number, price0: number, shift: number): number {
  return isNum(priceUp) && isNum(priceDown) && isNum(price0) && price0 > 0 && shift > 0
    ? (priceUp + priceDown - 2 * price0) / (price0 * shift * shift) : NaN;
}

export function keyRateDuration(
  flows: Cashflow[], settlement: string, y: number, curve: DiscountPoint[],
  tenor: number, frequency = 2, shift = BP,
): number {
  if (!curve.length || !isNum(y) || !isNum(tenor)) return NaN;
  const s = toDate(settlement);
  const priceFrom = (bumpAt: number | null, bump: number) => {
    let pv = 0;
    for (const c of flows) {
      if (toDate(c.date) <= s) continue;
      const t = yearFrac(s, c.date, "ACT/365F");
      const z = zeroRateFromDf(interpolate(t, curve, "log"), t, "CONTINUOUS");
      const r = bumpAt !== null && Math.abs(t - bumpAt) <= 1 ? z + bump : z;
      pv += c.amount * Math.exp(-r * t);
    }
    return pv;
  };
  const p0 = priceFrom(null, 0);
  const up = priceFrom(tenor, shift), down = priceFrom(tenor, -shift);
  return effectiveDuration(up, down, p0, shift);
}

export function discountFromRate(rate: number, t: number, comp: Compounding = "CONTINUOUS"): number {
  return discountFactor(rate, t, 2, comp);
}

export function zeroRateFromDf(df: number, t: number, comp: Compounding = "CONTINUOUS"): number {
  if (!isNum(df) || df <= 0 || !isNum(t) || t <= 0) return NaN;
  if (comp === "CONTINUOUS") return -Math.log(df) / t;
  const m = comp === "ANNUAL" ? 1 : comp === "QUARTERLY" ? 4 : comp === "MONTHLY" ? 12 : 2;
  return m * (Math.pow(df, -1 / (m * t)) - 1);
}

/** Par-rate bootstrap. Assumes coupon pillars align with previous tenors. */
export function bootstrapZeroCurve(
  nodes: Array<{ tenor: number; parRate: number; frequency?: number; deposit?: boolean }>,
): DiscountPoint[] {
  const pts: DiscountPoint[] = [{ t: 0, df: 1 }];
  for (const n of [...nodes].filter((x) => isNum(x.tenor) && isNum(x.parRate)).sort((a, b) => a.tenor - b.tenor)) {
    let df: number;
    if (n.deposit || n.tenor <= 1) {
      df = 1 / (1 + n.parRate * n.tenor);
    } else {
      const f = Math.max(1, n.frequency ?? 2);
      let sum = 0;
      for (const p of pts) if (p.t > 0 && p.t < n.tenor) sum += (n.parRate / f) * p.df;
      df = (1 - sum) / (1 + n.parRate / f);
    }
    if (!isNum(df) || df <= 0 || df > 1.5) break;
    pts.push({ t: n.tenor, df });
  }
  return pts;
}

export function zeroRateAt(rate: number, t: number, comp: Compounding = "CONTINUOUS"): number {
  // `rate` is the continuously-compputed spot rate from the curve; convert it
  // to the requested compounding convention for display / discounting.
  if (!isNum(rate) || !isNum(t)) return NaN;
  if (comp === "CONTINUOUS" || t <= 0) return rate;
  const m = comp === "ANNUAL" ? 1 : comp === "QUARTERLY" ? 4 : comp === "MONTHLY" ? 12 : 2;
  return m * (Math.exp(rate / m) - 1);
}

/** Linear / log-tenor / Catmull-Rom interpolation on a zero-rate curve. */
export function interpolate(t: number, curve: DiscountPoint[], method: "linear" | "log" | "cubic" = "log"): number {
  if (!curve.length || !isNum(t)) return NaN;
  if (curve.length === 1) return curve[0].df;
  const pts = [...curve].sort((a, b) => a.t - b.t);
  if (t <= pts[0].t) return pts[0].df;
  if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].df;
  let i = pts.findIndex((p) => p.t >= t) - 1;
  i = Math.max(0, Math.min(i, pts.length - 2));
  const p0 = pts[i], p1 = pts[i + 1];
  const key = (p: DiscountPoint) => (method === "log" ? Math.log(Math.max(p.t, 1e-6)) : p.t);
  const x = key({ t, df: 0 });
  if (method === "cubic") {
    const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
    const u = (p1.t - t) / (p1.t - p0.t);
    return 0.5 * ((2 * b.df) + (-a.df + c.df) * u + (2 * a.df - 5 * b.df + 4 * c.df - d.df) * u * u + (-a.df + 3 * b.df - 3 * c.df + d.df) * u * u * u);
  }
  const w = (x - key(p0)) / (key(p1) - key(p0) || 1);
  return p0.df + w * (p1.df - p0.df);
}

export function curvePoints(curve: DiscountPoint[], tenors: number[], comp: Compounding = "SEMIANNUAL"): CurvePoint[] {
  return tenors.map((t) => ({
    tenor: t,
    rate: zeroRateAt(zeroRateFromDf(interpolate(t, curve, "log"), t, "CONTINUOUS"), t, comp),
    source: "MODELLED — BOOTSTRAPPED",
  }));
}

/** Continuous implied forward between two pillars. */
export function forwardRate(df1: number, t1: number, df2: number, t2: number): number {
  if (!isNum(df1) || !isNum(df2) || df1 <= 0 || df2 <= 0 || !isNum(t1) || !isNum(t2) || t2 <= t1) return NaN;
  return Math.log(df1 / df2) / (t2 - t1);
}

export function forwardFromCurve(curve: DiscountPoint[], t1: number, t2: number): number {
  return forwardRate(interpolate(t1, curve, "log"), t1, interpolate(t2, curve, "log"), t2);
}

export function creditSpread(bondYield: number, benchmarkYield: number): number {
  return isNum(bondYield) && isNum(benchmarkYield) ? bondYield - benchmarkYield : NaN;
}

/** Constant spread over a continuously-compounded zero curve (bisection). */
export function zSpread(
  cleanPrice: number, bond: Bond, settlement: string, curve: DiscountPoint[], guess = 0.01,
): number {
  const flows = generateCashflows(bond);
  const s = toDate(settlement);
  const target = cleanPrice + accruedInterest(bond, settlement);
  const price = (spread: number) => {
    let pv = 0;
    for (const c of flows) {
      if (toDate(c.date) <= s) continue;
      const t = yearFrac(s, c.date, bond.dayCount || "ACT/365F");
      const z = zeroRateFromDf(interpolate(t, curve, "log"), t, "CONTINUOUS");
      if (!isNum(z)) return NaN;
      pv += c.amount * Math.exp(-(z + spread) * t);
    }
    return pv;
  };
  return solveRate(target, price, guess, -0.95, 5);
}

/**
 * OAS via additive-normal Ho-Lee short-rate tree. Steps are semiannual by
 * default, capped at 40; rates at node (i,j) = forward(0,t_i) + j*sigma*sqrt(dt)
 * with 50/50 up/down probabilities. Issuer calls cap value at the call price;
 * puts floor it. The solved spread is added to every node rate.
 * ASSUMPTIONS: no stochastic volatility, no issuer-specific recovery model,
 * exercise only on explicit option dates. Model risk is material.
 */
export function oasHoLee(
  cleanPrice: number, bond: Bond, settlement: string, curve: DiscountPoint[],
  sigma: number, stepYears = 0.5,
): number {
  if (!isNum(sigma) || sigma < 0 || !curve.length) return NaN;
  const maturity = toDate(bond.maturityDate);
  const horizon = Math.max(0.5, yearFrac(settlement, maturity, "ACT/365F"));
  const steps = Math.max(1, Math.min(40, Math.round(horizon / stepYears)));
  const dt = horizon / steps;
  const fwd: number[] = [0];
  for (let i = 1; i <= steps; i++) {
    const t0 = (i - 1) * dt, t1 = i * dt;
    const f = forwardFromCurve(curve, t0, t1);
    fwd.push(isNum(f) ? f : 0);
  }
  const flows = generateCashflows(bond);
  const s = toDate(settlement);
  const byStep: number[] = Array(steps + 1).fill(0);
  for (const c of flows) {
    if (toDate(c.date) <= s) continue;
    const t = yearFrac(s, c.date, "ACT/365F");
    const idx = Math.max(1, Math.min(steps, Math.round(t / dt)));
    byStep[idx] += c.amount;
  }
  const optionAt: Array<{ type: "CALL" | "PUT"; price: number } | null> = Array(steps + 1).fill(null);
  for (const o of bond.options ?? []) {
    const idx = Math.round(yearFrac(settlement, o.date, "ACT/365F") / dt);
    if (idx >= 0 && idx <= steps) optionAt[idx] = { type: o.type, price: o.price };
  }
  const treePrice = (spread: number) => {
    let next: number[] = Array(steps + 2).fill(byStep[steps]);
    for (let i = steps - 1; i >= 0; i--) {
      const cur: number[] = [];
      for (let j = 0; j <= i + 1; j++) {
        const r = fwd[i + 1] + j * sigma * Math.sqrt(dt) + spread;
        const cont = 0.5 * ((next[j] ?? 0) + (next[j + 1] ?? 0)) * Math.exp(-r * dt);
        let v = cont;
        const opt = optionAt[i];
        if (opt) v = opt.type === "CALL" ? Math.min(v, opt.price) : Math.max(v, opt.price);
        cur.push(v);
      }
      next = cur;
    }
    return next[0];
  };
  return solveRate(cleanPrice + accruedInterest(bond, settlement), treePrice, 0, -0.95, 5);
}

export function floatBondPrice(
  bond: Bond, settlement: string, curve: DiscountPoint[], quotedSpread = bond.floatSpread ?? 0,
): number {
  const flows = generateCashflows(bond);
  const s = toDate(settlement);
  let pv = 0;
  for (const c of flows) {
    if (toDate(c.date) <= s) continue;
    const t = yearFrac(s, c.date, "ACT/365F");
    const t0 = Math.max(0, t - 1 / Math.max(bond.frequency, 1));
    const f = forwardFromCurve(curve, t0, t);
    const rate = isNum(f) ? f + quotedSpread : c.rate;
    const coupon = bond.face * rate / Math.max(1, bond.frequency);
    const z = zeroRateFromDf(interpolate(t, curve, "log"), t, "CONTINUOUS");
    if (!isNum(z)) return NaN;
    pv += (coupon + c.principal) * Math.exp(-(z + quotedSpread) * t);
  }
  return pv;
}

export function portfolioAnalytics(positions: PositionInput[], settlement: string): PositionAnalytics[] {
  const enriched = positions.map((p) => {
    const y = ytm(p.price, p.bond, settlement);
    const risk = durationConvexity(generateCashflows(p.bond), settlement, y, p.bond.frequency);
    const flows = generateCashflows(p.bond);
    const marketValue = isNum(p.price) && isNum(p.quantity) ? p.quantity * p.price / 100 * (p.bond.face / 100) : NaN;
    const ecl = isNum(p.pd) && isNum(p.lgd) ? marketValue * p.pd * p.lgd : NaN;
    return {
      ...p, marketValue, weight: NaN, ytm: y,
      modDuration: risk.modified, convexity: risk.convexity,
      dv01: isNum(y) ? dv01(flows, settlement, y, p.bond.frequency, p.bond.dayCount || "ACT/365F") * p.quantity / 100 : NaN,
      ecl,
    };
  });
  const total = enriched.reduce((a, p) => a + (isNum(p.marketValue) ? p.marketValue : 0), 0);
  return enriched.map((p) => ({ ...p, weight: total > 0 && isNum(p.marketValue) ? p.marketValue / total : NaN }));
}

export function aggregatePortfolio(rows: PositionAnalytics[]) {
  const wsum = (fn: (p: PositionAnalytics) => number) =>
    rows.reduce((a, p) => a + (isNum(p.weight) && isNum(fn(p)) ? p.weight * fn(p) : 0), 0);
  const total = rows.reduce((a, p) => a + (isNum(p.marketValue) ? p.marketValue : 0), 0);
  const duration = wsum((p) => p.modDuration);
  const convexity = wsum((p) => p.convexity);
  const dv01 = rows.reduce((a, p) => a + (isNum(p.dv01) ? p.dv01 : 0), 0);
  const ecl = rows.reduce((a, p) => a + (isNum(p.ecl) ? p.ecl : 0), 0);
  return { marketValue: total, duration, convexity, dv01, ecl, yield: wsum((p) => p.ytm) };
}

export interface StressScenario {
  name: string;
  parallelBp: number;
  spreadBp?: number;
  slopeBp?: number;
}

/** Exact re-pricing stress (no duration approximation). */
export function stressPortfolio(
  positions: PositionInput[], settlement: string, scenarios: StressScenario[],
): Array<{ name: string; base: number; stressed: number; pnl: number; pnlPct: number }> {
  const baseRows = portfolioAnalytics(positions, settlement);
  const base = baseRows.reduce((a, p) => a + (isNum(p.marketValue) ? p.marketValue : 0), 0);
  return scenarios.map((sc) => {
    let stressed = 0;
    baseRows.forEach((p) => {
      if (!isNum(p.marketValue) || !isNum(p.ytm)) { stressed += isNum(p.marketValue) ? p.marketValue : 0; return; }
      const tenor = yearFrac(settlement, p.bond.maturityDate, "ACT/365F");
      const slope = isNum(sc.slopeBp) ? sc.slopeBp * Math.max(-1, Math.min(1, (tenor - 5) / 5)) : 0;
      const shift = (sc.parallelBp + slope + (sc.spreadBp ?? 0)) * BP;
      const dirty = dirtyPriceFromYield(generateCashflows(p.bond), settlement, p.ytm + shift, p.bond.frequency, "SEMIANNUAL", p.bond.dayCount || "ACT/365F");
      const clean = dirty - accruedInterest(p.bond, settlement);
      stressed += isNum(clean) ? p.quantity * clean / 100 * (p.bond.face / 100) : p.marketValue;
    });
    return {
      name: sc.name, base, stressed,
      pnl: stressed - base,
      pnlPct: base > 0 ? (stressed - base) / base * 100 : NaN,
    };
  });
}

/** Historical-simulation VaR over a P&L sample (losses positive). */
export function fixedIncomeVaR(pnl: number[], confidence = 0.99): { var: number; cvar: number } {
  const ok = pnl.filter(isNum);
  if (ok.length < 2) return { var: NaN, cvar: NaN };
  const sorted = [...ok].map((x) => -x).sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(confidence * sorted.length) - 1));
  const tail = sorted.slice(idx);
  return { var: sorted[idx], cvar: tail.reduce((a, b) => a + b, 0) / tail.length };
}

export function parametricFiVaR(dv01Amount: number, yieldVolBp: number, confidence = 0.99): number {
  const z = confidence >= 0.99 ? 2.326 : confidence >= 0.95 ? 1.645 : 1.282;
  return isNum(dv01Amount) && isNum(yieldVolBp) ? Math.abs(dv01Amount) * yieldVolBp * z : NaN;
}

export function expectedCreditLoss(ead: number, pd: number, lgd: number, discountYears = 0, rate = 0): number {
  if (!isNum(ead) || !isNum(pd) || !isNum(lgd)) return NaN;
  const el = ead * pd * lgd;
  return discountYears > 0 ? el * Math.exp(-rate * discountYears) : el;
}

/** ISIN check digit (ISO 6166, alphanumerics expanded to two digits). */
export function isinCheckDigit(prefix11: string): string | null {
  const s = prefix11.toUpperCase();
  if (!/^[A-Z0-9]{11}$/.test(s)) return null;
  const digits: number[] = [];
  for (const ch of s) {
    if (ch >= "A" && ch <= "Z") digits.push(ch.charCodeAt(0) - 55);
    else digits.push(Number(ch));
  }
  const expanded = digits.flatMap((d) => (d >= 10 ? [Math.floor(d / 10), d % 10] : [d]));
  let sum = 0;
  for (let i = 0; i < expanded.length; i++) {
    const pos = expanded.length - i;
    let d = expanded[i];
    // ISO 6166: double the rightmost payload digit, then alternate.
    if (pos % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}

export function validateIsin(isin: string): boolean {
  const s = String(isin ?? "").toUpperCase().trim();
  return /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(s) && isinCheckDigit(s.slice(0, 11)) === s[11];
}

/** Implied forward rate from spot rates under annual compounding. */
export function impliedForward(shortRate: number, tShort: number, longRate: number, tLong: number): number {
  if (!isNum(shortRate) || !isNum(longRate) || !isNum(tShort) || !isNum(tLong) || tLong <= tShort) return NaN;
  const dfS = Math.pow(1 + shortRate, -tShort), dfL = Math.pow(1 + longRate, -tLong);
  return Math.pow(dfS / dfL, 1 / (tLong - tShort)) - 1;
}
