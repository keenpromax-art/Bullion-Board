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
    text: async () => "observation_date,INDIRLTLT01STM\n2026-09-01,7.06\n2026-10-01,7.38\n",
  });
  try {
    const l = await P.fredObservations("IN_10Y", 5);
    assert.equal(l.ok, true);
    const o = l.observations[l.observations.length - 1];
    assert.ok(Math.abs(o.value - 0.0738) < 1e-12, `value ${o.value}`);
    assert.equal(o.unit, "decimal");
    assert.match(o.note, /CONVERTED TO DECIMAL/);
    assert.equal(o.classification, "HISTORICAL");
    assert.ok(o.retrievedAt && o.observedAt && o.source && o.currency && o.frequency);
  } finally { globalThis.fetch = original; }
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
