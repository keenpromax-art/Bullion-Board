// Provider / data-contract tests (no new dependencies).
// Uses the installed TypeScript compiler to load the .ts modules from Node.
//   node scripts/fi-data-tests.mjs

import fs from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import ts from "typescript";

const require = createRequire(import.meta.url);
require.extensions[".ts"] = (mod, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  mod._compile(out, filename);
};

const P = require("../src/lib/fi/providers.ts");
const B = require("../src/lib/fi/bonds.ts");
const M = require("../src/lib/fi/math.ts");

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log(`  PASS  ${name}`); }
  catch (e) { fail++; console.error(`  FAIL  ${name}\n        ${e.message}`); }
}

console.log("\nFIXED INCOME PROVIDER / DATA CONTRACT TESTS\n");

await test("G-Sec symbol mapping: 750GS2056 -> 7.50% coupon, year 2056", () => {
  const r = P.normaliseGsecRow({ isinCode: "IN0020260017", symbol: "750GS2056", lastPrice: 103.5, faceValue: 100, maturity_date: "-" });
  assert.equal(r.isin, "IN0020260017");
  assert.equal(r.coupr, "7.50");
  assert.equal(r.maturity_date, "01-Jan-2056");
  assert.match(r.__derived, /SYMBOL/);
});

await test("G-Sec symbol mapping: 755MH34 -> 7.55%, year 2034", () => {
  const r = P.normaliseGsecRow({ isinCode: "IN2220260045", symbol: "755MH34", lastPrice: 105, faceValue: 100, maturity_date: "-" });
  assert.equal(r.coupr, "7.55");
  assert.equal(r.maturity_date, "01-Jan-2034");
});

await test("explicit maturity_date is preserved and not flagged derived", () => {
  const r = P.normaliseGsecRow({ isinCode: "X", symbol: "750GS2056", lastPrice: 100, faceValue: 100, maturity_date: "18-May-2056" });
  assert.equal(r.maturity_date, "18-May-2056");
  assert.equal(r.__derived, undefined);
});

await test("normalised G-Sec row becomes a Bond with disclosed assumptions", () => {
  const r = P.normaliseGsecRow({ isinCode: "IN0020260017", symbol: "750GS2056", lastPrice: 103.5, faceValue: 100, maturity_date: "-" });
  const b = B.bondFromNse(r, "gsec");
  assert.ok(b);
  assert.equal(b.type, "GSEC");
  assert.ok(Math.abs(b.couponRate - 0.075) < 1e-12);
  assert.equal(b.maturityDate, "2056-01-01");
  assert.ok(b.assumptions.some((a) => a.includes("SYMBOL")));
});

await test("FRED percent observations are normalised to decimals with attribution", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ observations: [{ date: "2026-10-01", value: "7.38" }, { date: "2026-09-01", value: "7.06" }, { date: "2026-08-01", value: "." }] }),
  });
  try {
    const l = await P.fredObservations("IN_10Y", "test-key", 5);
    assert.equal(l.ok, true);
    assert.equal(l.observations.length, 2, "a blank holiday is skipped, not read as 0%");
    const o = l.observations[l.observations.length - 1];
    assert.ok(Math.abs(o.value - 0.0738) < 1e-12, `value ${o.value}`);
    assert.equal(o.unit, "decimal");
    assert.match(o.note, /CONVERTED TO DECIMAL/);
    assert.equal(o.classification, "HISTORICAL");
    assert.ok(o.retrievedAt && o.observedAt && o.source && o.currency && o.frequency);
  } finally { globalThis.fetch = original; }
});

const R = require("../src/lib/fi/rbi.ts");

await test("T-bill symbol gives an exact maturity and a simple yield", () => {
  const r = P.normaliseGsecRow({ isinCode: "IN002025Z484", symbol: "364D040327", lastPrice: 98, faceValue: 100, maturity_date: "-", totalTradedVolumecsv: 5 });
  assert.equal(r.maturity_date, "04-Mar-2027");
  assert.equal(r.__yearOnly, false);
  const a = B.analyseBond(B.bondFromNse(r, "tbills"), "2026-12-04");
  assert.ok(Math.abs(a.yield - (2 / 98) * (365 / 90)) < 1e-9, String(a.yield));
});

await test("NSE price is dirty: accrued interest is not added a second time", () => {
  const row = { isin: "INE031A07840", symbol: "82HUDCO27", coupr: "8.2", ltP: "1000", face_value: "1000", maturity_date: "05-Mar-2035", qtycsv: 1 };
  const b = B.bondFromNse(row, "bonds");
  const a = B.analyseBond(b, "2026-12-18");
  assert.ok(a.cleanPrice < 98, "clean is below the traded price");
  assert.ok(a.yield > 0.082, "a dirty price of par yields more than the coupon");
});

await test("missing terms give a reason, never a yield", () => {
  const base = { isin: "INE031A07840", ltP: "1079", face_value: "1000", maturity_date: "15-Mar-2031", qtycsv: 1 };
  const get = (o) => B.analyseBond(B.bondFromNse({ ...base, ...o }, "bonds"), "2026-12-18");
  assert.ok(Number.isNaN(get({ symbol: "HUDCOX" }).yield));
  assert.ok(Math.abs(get({ symbol: "769HUDCO31" }).couponRate - 0.0769) < 1e-12);
  assert.match(get({ symbol: "0AEL31", coupr: "0" }).yieldNote, /REDEMPTION/);
  assert.match(get({ symbol: "985SFIL28", coupr: "9.85", face_value: "400", ltP: "401" }).yieldNote, /AMORTISING/);
});

await test("year-only G-Sec maturity yields a band, including beyond 40 years", () => {
  for (const symbol of ["718GS2037", "746GS2073"]) {
    const r = P.normaliseGsecRow({ isinCode: "IN0020230077", symbol, lastPrice: 100, faceValue: 100, maturity_date: "-" });
    const a = B.analyseBond(B.bondFromNse(r, "gsec"), "2026-12-18");
    assert.ok(a.yieldLo < a.yieldHi && a.yieldLo > 0.065 && a.yieldHi < 0.085, `${symbol} ${a.yieldLo} ${a.yieldHi}`);
  }
});

await test("split ratings take the lower agency", () => {
  assert.equal(B.ratingBucket("AAA/Stable, AA+/Negative"), "AA");
  assert.equal(B.ratingBucket("AA-/Stable"), "AA");
  assert.equal(B.ratingBucket("A+/Stable"), "A");
  assert.equal(B.ratingBucket("BBB-/Stable"), "BBB");
  assert.equal(B.ratingBucket(""), "UNRATED");
});

await test("stale series are flagged by their own frequency", () => {
  const now = Date.parse("2026-12-19");
  assert.equal(P.isStale("2026-12-17", "DAILY", now), false);
  assert.equal(P.isStale("2026-11-19", "DAILY", now), true);
  assert.equal(P.isStale("2026-01-01", "MONTHLY", now), true);
});

const tr = (...c) => `<tr>${c.map((x) => `<td>${x}</td>`).join("")}</tr>`;

await test("RBI full auction result parses cut-off, cover and devolvement", () => {
  const html = tr("Date : Dec 18, 2026") + tr("Auction Results", "6.53% GS 2031", "7.71% GS 2066")
    + tr("I.", "Notified Amount", "19,000", "14,000") + tr("II.", "Competitive Bids Received", "", "")
    + tr("(i) Number", "262", "254") + tr("(ii) Amount", "50,658.000", "32,198.000")
    + tr("III.", "Cut-off price (₹) / Yield", "97.59", "99.38") + tr("(YTM: 7.1378%)", "(YTM: 7.7597%)")
    + tr("IV.", "Competitive Bids Accepted", "", "") + tr("(ii) Amount", "18,991.977", "13,966.611")
    + tr("VI.", "Weighted Average Price (₹) / Yield", "97.61", "99.45") + tr("(WAY: 7.1327%)", "(WAY: 7.7540%)")
    + tr("VII.", "Non-Competitive Bids Received", "", "") + tr("(ii) Amount", "8.023", "33.389")
    + tr("XI.", "Devolvement on Primary Dealers", "NIL", "120");
  const [a, b] = R.parseAuctionResult(html);
  assert.equal(a.auctionDate, "2026-12-18");
  assert.equal(a.notifiedCr, 19000); assert.equal(a.cutoffPrice, 97.59);
  assert.ok(Math.abs(a.cutoffYield - 0.071378) < 1e-12 && Math.abs(a.avgYield - 0.071327) < 1e-12);
  assert.ok(Math.abs(a.cover - 50658 / 18991.977) < 1e-9);
  assert.equal(a.devolvedCr, 0); assert.equal(b.devolvedCr, 120);
});

await test("RBI cut-off page and state results parse; rejected bids are skipped", () => {
  const cut = R.parseAuctionResult(tr("", "T-Bill", "91-Day", "364-Day") + tr("II.", "Cut-off Price (₹) and Implicit Yield at Cut-Off Price", "98.4937 (YTM: 6.1342%)", "93.7106 (YTM: 6.7300%)"));
  assert.equal(cut.length, 2); assert.equal(cut[0].cutoffPrice, 98.4937); assert.ok(Math.abs(cut[1].cutoffYield - 0.0673) < 1e-12);
  const sdl = R.parseSdlResult(tr("Date : Dec 15, 2026") + tr("1.", "Gujarat", "1000", "1000", "7.81", "08")
    + tr("5.", "Madhya Pradesh*", "1500", "-", "-", "Re-issue of 7.77% Madhya Pradesh SGS 2030, issued on October 21, 2026")
    + tr("2000", "2000", "100.30/7.8368", "Re-issue of 7.89% X SGS 2034, issued on November 18, 2026"));
  assert.equal(sdl.length, 2); assert.equal(sdl[1].state, "MADHYA PRADESH");
  assert.ok(Math.abs(sdl[1].tenorYears - 7.93) < 0.01 && Math.abs(sdl[1].yield - 0.078368) < 1e-12);
});

await test("an unrecognised RBI page yields nothing rather than a guess", () => {
  assert.deepEqual(R.parseAuctionResult("<html><p>moved</p></html>"), []);
  assert.deepEqual(R.parseSdlResult("<html></html>"), []);
  assert.equal(R.parseMoneyMarket("<html></html>", "Money Market Operations as on December 17, 2026"), null);
});

await test("NSE's security list supplies the exact G-Sec maturity and the issuer", () => {
  const csv = "SYMBOL, NAME OF COMPANY, SERIES, FACE VALUE, PAID UP VALUE, MKT LOT, IP RATE, DATE OF LISTING, DATE OF ALLOTMENT, REDEMPTION DATE, REDEMPTION AMT, CONVERSION DATE, CONVERSION AMT, INTEREST PAYMENT DT\n"
    + "754GS2036,Government of India,GS,100,100,1,7.54,24-MAY-2022,,23-MAY-2036,,,,,IN0020220029\nBAD,A, B Ltd,N0,1,1,1,9,01-JAN-2020,,01-JAN-2030,,,,,INE000000000\n";
  const m = P.parseDebtMaster(csv);
  assert.equal(m.size, 1);
  const raw = P.normaliseGsecRow({ symbol: "754GS2036", isinCode: "IN0020220029", lastPrice: 102.94, faceValue: 100 });
  assert.equal(raw.__yearOnly, true);
  const b = B.bondFromNse(P.withTerms(raw, m.get("IN0020220029")), "gsec");
  assert.equal(b.maturityDate, "2036-05-23"); assert.equal(b.yearOnly, false); assert.equal(b.issuer, "GOVERNMENT OF INDIA");
  const a = B.analyseBond(b, "2026-12-19");
  assert.ok(a.yieldLo === a.yieldHi && a.yield > 0.06 && a.yield < 0.08);
  assert.equal(P.parseDebtMaster("<html>moved</html>").size, 0);
});

await test("no yield is shown when the next coupon may already be stripped from the price", () => {
  const raw = P.normaliseGsecRow({ symbol: "738GS2027", isinCode: "IN0020220037", lastPrice: 100.37, faceValue: 100 });
  const b = B.bondFromNse(P.withTerms(raw, { issuer: "Government of India", coupon: "7.38", listed: "21-JUN-2022", maturity: "20-JUN-2027" }), "gsec");
  assert.match(B.analyseBond(b, "2026-12-19").yieldNote, /MAY EXCLUDE THAT COUPON/);
  assert.ok(B.analyseBond(b, "2026-12-22").yield > 0.06);
});

await test("coupon frequency comes only from a published date that settles it", () => {
  assert.equal(B.inferFrequency("2025-08-09", "2033-05-09"), 4);
  assert.equal(B.inferFrequency("2023-04-25", "2047-10-25"), 2);
  assert.equal(B.inferFrequency("2024-01-24", "2028-02-24"), 12);
  assert.equal(B.inferFrequency("2024-06-30", "2030-12-31"), 2);
  assert.equal(B.inferFrequency("2024-05-09", "2033-05-09"), 0);
  assert.equal(B.inferFrequency("2024-06-30", "2029-05-09"), 0);
});

await test("tax-free flag needs the issuer, the years and a retail face", () => {
  assert.equal(B.likelyTaxFree("National Highways Authority of India", "2012-02-08", 1000, 0.083), true);
  assert.equal(B.likelyTaxFree("REC Limited", "2025-05-27", 100000, 0.0652), false);
  assert.equal(B.likelyTaxFree("Adani Enterprises Limited", "2014-01-01", 1000, 0.09), false);
});

await test("unavailable providers are explicit, never simulated", () => {
  const l = P.unavailableProvider("FBIL");
  assert.equal(l.ok, false);
  assert.equal(l.observations[0].classification, "UNAVAILABLE");
  assert.match(l.errors[0], /NO PUBLIC QUOTE API/);
});

await test("ISIN validation still rejects corrupted check digits", () => {
  assert.equal(M.validateIsin("INE002A01018"), true);
  assert.equal(M.validateIsin("INE002A01019"), false);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
