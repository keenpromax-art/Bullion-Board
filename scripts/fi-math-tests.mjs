// Independent unit tests for the fixed-income math engine.
// Runs with Node + the already-installed TypeScript compiler (no new deps):
//   node scripts/fi-math-tests.mjs
// Reference numbers are computed here from closed-form formulas, never by
// calling the engine's own pricing helpers to produce the expected value.

import fs from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import ts from "typescript";

const require = createRequire(import.meta.url);
require.extensions[".ts"] = (mod, filename) => {
  const src = fs.readFileSync(filename, "utf8");
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  mod._compile(out, filename);
};

const M = require("../src/lib/fi/math.ts");

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log(`  PASS  ${name}`); }
  catch (e) { fail++; console.error(`  FAIL  ${name}\n        ${e.message}`); }
}
function near(actual, expected, tol, msg) {
  assert.ok(Number.isFinite(actual), `${msg ?? "value"} not finite: ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? "value"}: ${actual} vs ${expected} (tol ${tol})`);
}

const bond = (over = {}) => ({
  name: "TEST", issuer: "TEST", country: "IN", currency: "INR", type: "GSEC",
  couponType: "FIXED", couponRate: 0.08, issueDate: "2020-01-01", maturityDate: "2030-01-01",
  redemptionValue: 100, frequency: 2, dayCount: "ACT/ACT", face: 100, ...over,
});
const SETTLE = "2020-01-01";

console.log("\nFIXED INCOME MATH — INDEPENDENT REFERENCE TESTS\n");

test("zero-coupon price: 10y 5% annual = 100/(1.05)^10", () => {
  const b = bond({ couponType: "ZERO", couponRate: 0, frequency: 1 });
  const p = M.cleanPriceFromYield(b, SETTLE, 0.05, "ANNUAL");
  near(p, 100 / Math.pow(1.05, 10), 1e-9, "zero price");
});

test("fixed-coupon price: 8% semiannual, 10y, y=6% (30/360)", () => {
  const p = M.cleanPriceFromYield(bond({ dayCount: "30/360" }), SETTLE, 0.06, "SEMIANNUAL");
  const n = 20, c = 4, y = 0.03;
  const ref = c * (1 - Math.pow(1 + y, -n)) / y + 100 * Math.pow(1 + y, -n);
  near(p, ref, 1e-9, "coupon price");
});

test("YTM converges to 6% from clean price (bisection round trip)", () => {
  const b = bond({ dayCount: "30/360" });
  const n = 20, c = 4, y = 0.03;
  const px = c * (1 - Math.pow(1 + y, -n)) / y + 100 * Math.pow(1 + y, -n);
  near(M.ytm(px, b, SETTLE), 0.06, 1e-10, "ytm");
});

test("YTM returns NaN for an impossible clean price", () => {
  assert.ok(Number.isNaN(M.ytm(-50, bond(), SETTLE)));
  assert.ok(Number.isNaN(M.ytm(NaN, bond(), SETTLE)));
});

test("cash-flow schedule: 20 coupons + principal at final date", () => {
  const cf = M.generateCashflows(bond());
  assert.equal(cf.length, 20);
  near(cf[0].coupon, 4, 1e-10, "coupon");
  near(cf[19].principal, 100, 1e-10, "principal");
  near(cf[19].amount, 104, 1e-10, "final flow");
  assert.equal(cf[0].date, "2020-07-01");
  assert.equal(cf[19].date, "2030-01-01");
});

test("irregular first coupon stub is pro-rated by day count", () => {
  const b = bond({ firstCouponDate: "2020-04-01", dayCount: "ACT/365F" });
  const cf = M.generateCashflows(b);
  assert.equal(cf[0].irregular, true);
  near(cf[0].coupon, 100 * 0.08 * M.yearFrac("2020-01-01", "2020-04-01", "ACT/365F"), 1e-10, "stub");
});

test("step coupon schedule switches rate at the stated date", () => {
  const b = bond({ couponSteps: [{ from: "2025-01-01", rate: 0.10 }] });
  const cf = M.generateCashflows(b);
  near(cf[cf.length - 1].coupon, 5, 1e-10, "stepped coupon");
  near(cf[0].coupon, 4, 1e-10, "original coupon");
});

test("accrued interest: 30/360 Jan-1 to Feb-15 = 44/360 year", () => {
  const b = bond({ couponRate: 0.06, dayCount: "30/360", issueDate: "2020-01-01", maturityDate: "2030-01-01" });
  near(M.accruedInterest(b, "2020-02-15"), 100 * 0.06 * 44 / 360, 1e-10, "accrued");
});

test("accrued interest is zero on a coupon date and at maturity", () => {
  const b = bond();
  near(M.accruedInterest(b, "2020-07-01"), 0, 1e-12, "coupon date accrued");
  near(M.accruedInterest(b, "2030-01-01"), 0, 1e-12, "maturity accrued");
});

test("Macaulay/modified duration for a zero-coupon bond", () => {
  const b = bond({ couponType: "ZERO", couponRate: 0, frequency: 1 });
  const r = M.bondRisk(b, SETTLE, 100 / Math.pow(1.05, 10));
  near(r.macaulay, 10, 1e-8, "macaulay");
  near(r.modified, 10 / 1.05, 1e-8, "modified");
});

test("convexity for a 10y zero at 5% annual", () => {
  const flows = M.generateCashflows(bond({ couponType: "ZERO", couponRate: 0, frequency: 1 }));
  const r = M.durationConvexity(flows, SETTLE, 0.05, 1, "ANNUAL", "ACT/ACT");
  const ref = 10 * 11 / Math.pow(1.05, 2);
  near(r.convexity, ref, 1e-8, "convexity");
});

test("DV01 equals exact price difference at +1bp (zero, 10y, 5%)", () => {
  const flows = M.generateCashflows(bond({ couponType: "ZERO", couponRate: 0, frequency: 1 }));
  const p0 = 100 / Math.pow(1.05, 10), p1 = 100 / Math.pow(1.0501, 10);
  near(M.dv01(flows, SETTLE, 0.05, 1, "ACT/ACT"), p0 - p1, 1e-12, "dv01");
});

test("effective duration from repriced up/down prices", () => {
  const flows = M.generateCashflows(bond({ couponType: "ZERO", couponRate: 0, frequency: 1 }));
  const f = (y) => M.dirtyPriceFromYield(flows, SETTLE, y, 1, "ANNUAL", "ACT/ACT");
  const p0 = f(0.05), up = f(0.0501), down = f(0.0499);
  near(M.effectiveDuration(up, down, p0, 0.0001), 10 / 1.05, 1e-5, "effective duration");
});

test("bootstrap: 2y par 4.5% gives DF consistent with closed form", () => {
  const d05 = 1 / (1 + 0.04 * 0.5), d1 = 1 / (1 + 0.042 * 1);
  const curve = M.bootstrapZeroCurve([
    { tenor: 0.5, parRate: 0.04, deposit: true },
    { tenor: 1, parRate: 0.042, deposit: true },
    { tenor: 2, parRate: 0.045, frequency: 2 },
  ]);
  assert.equal(curve.length, 4);
  near(curve[1].df, d05, 1e-12, "6m df");
  near(curve[2].df, d1, 1e-12, "1y df");
  const expected = (1 - 0.0225 * d05 - 0.0225 * d1) / 1.0225;
  near(curve[3].df, expected, 1e-12, "2y df");
  near(M.zeroRateFromDf(curve[3].df, 2, "CONTINUOUS"), -Math.log(expected) / 2, 1e-12, "zero rate");
});

test("implied forward from two discount factors", () => {
  near(M.forwardRate(0.96, 1, 0.92, 2), Math.log(0.96 / 0.92), 1e-12, "forward");
});

test("linear interpolation is exact at the midpoint", () => {
  const curve = [{ t: 1, df: 0.95 }, { t: 3, df: 0.85 }];
  near(M.interpolate(2, curve, "linear"), 0.90, 1e-12, "interp");
});

test("credit spread = bond yield minus benchmark", () => {
  near(M.creditSpread(0.0825, 0.07), 0.0125, 1e-14, "spread");
});

test("Z-spread recovers a known constant spread over a flat curve", () => {
  const b = bond();
  const flows = M.generateCashflows(b);
  const spread = 0.0123;
  const s = M.toDate(SETTLE);
  let px = 0;
  const curve = [];
  for (const c of flows) {
    const t = M.yearFrac(s, c.date, "ACT/ACT");
    curve.push({ t, df: Math.exp(-0.05 * t) });
    px += c.amount * Math.exp(-(0.05 + spread) * t);
  }
  near(M.zSpread(px, b, SETTLE, curve), spread, 1e-7, "z-spread");
});

test("YTC/YTW select the earliest low-yield call", () => {
  const b = bond({ options: [{ type: "CALL", date: "2025-01-01", price: 102 }] });
  const px = 101;
  const ycall = M.ytc(px, b, SETTLE, "2025-01-01", 102);
  const ymat = M.ytm(px, b, SETTLE);
  assert.ok(Number.isFinite(ycall) && Number.isFinite(ymat));
  near(M.ytw(px, b, SETTLE), Math.min(ycall, ymat), 1e-12, "ytw");
});

test("portfolio duration is market-value weighted", () => {
  const b1 = bond(), b2 = bond({ couponRate: 0.04 });
  const positions = [
    { label: "A", quantity: 100, price: 100, bond: b1 },
    { label: "B", quantity: 100, price: 100, bond: b2 },
  ];
  const rows = M.portfolioAnalytics(positions, SETTLE);
  const agg = M.aggregatePortfolio(rows);
  near(agg.marketValue, 200, 1e-8, "market value");
  near(rows[0].weight, 0.5, 1e-12, "weight");
  near(agg.duration, (rows[0].modDuration + rows[1].modDuration) / 2, 1e-12, "weighted duration");
});

test("stress: +100bp exact repricing of a 10y zero", () => {
  const b = bond({ couponType: "ZERO", couponRate: 0, frequency: 1 });
  const positions = [{ label: "Z", quantity: 100, price: 100 / Math.pow(1.05, 10), bond: b }];
  const out = M.stressPortfolio(positions, SETTLE, [{ name: "+100BP", parallelBp: 100 }]);
  const expected = 100 / Math.pow(1.06, 10);
  near(out[0].stressed, expected, 1e-6, "stressed value");
  near(out[0].pnl, expected - 100 / Math.pow(1.05, 10), 1e-6, "pnl");
});

test("historical VaR picks the correct loss quantile", () => {
  const pnl = [-1, -2, -3, -4, -5, -6, -7, -8, -9, -10];
  const v = M.fixedIncomeVaR(pnl, 0.90);
  near(v.var, 9, 1e-12, "VaR90");
  near(v.cvar, 9.5, 1e-12, "CVaR90");
});

test("parametric VaR scales DV01 by yield vol and z", () => {
  near(M.parametricFiVaR(100, 10, 0.99), 2326, 1e-9, "parametric VaR");
});

test("expected credit loss = EAD x PD x LGD", () => {
  near(M.expectedCreditLoss(1000, 0.02, 0.6), 12, 1e-12, "ECL");
});

test("day-count conventions differ as expected", () => {
  const d = M.yearFrac("2020-02-29", "2020-03-31", "30/360");
  const e = M.yearFrac("2020-02-29", "2020-03-31", "30E/360");
  assert.ok(Number.isFinite(d) && Number.isFinite(e));
  assert.ok(Math.abs(d - e) > 1e-12, "30/360 vs 30E/360");
});

test("ISIN check digit validates Apple and Reliance, rejects a corrupted digit", () => {
  assert.equal(M.validateIsin("US0378331005"), true);
  assert.equal(M.validateIsin("INE002A01018"), true);
  assert.equal(M.validateIsin("INE002A01019"), false);
});

test("bad inputs return NaN rather than fabricated numbers", () => {
  assert.ok(Number.isNaN(M.yearFrac("bad", "2020-01-01", "ACT/365F")));
  assert.ok(Number.isNaN(M.ytm(100, bond({ issueDate: "bad" }), SETTLE)));
  assert.ok(Number.isNaN(M.interpolate(1, [], "log")));
});

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
