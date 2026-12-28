import { describe, expect, it } from "vitest";
import { cointP, fitPair, FO, FO_INDICES, gapSides, grade, liveMovement, logBook, movementOf, pairStory, refitPair, returnCorr, screenFoPairs, together, type FoPair } from "@/lib/foPairs";
import { NB_FO209 } from "@/lib/nbFo";
import type { PriceBars } from "@/lib/pairsResearch";

// Expected values come from published tables or are worked out by hand.

function rng(seed: number) {
  let a = seed;
  const u = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}
const day = (i: number) => new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const bars = (logs: number[]): PriceBars => logs.map((v, i) => ({ date: day(i), close: Math.exp(v) }));
const walk = (n: number, g: () => number, step = 0.01) => { let v = 5; return Array.from({ length: n }, () => (v += g() * step)); };
/** B wanders; A follows it with a gap that halves in about seven sessions. */
function linked(n: number, seed: number) {
  const g = rng(seed), b = walk(n, g);
  let u = 0;
  return { a: b.map((v) => { u = 0.9 * u + g() * 0.006; return 0.5 + 0.9 * v + u; }), b };
}
const row = (p: Partial<FoPair> = {}): FoPair => ({ a: "A.NS", b: "B.NS", la: "A", lb: "B", sector: "S", tier: "NONE", why: "", corr: 0.6, p: 0.01, pOld: 0.01, q: 0.2, beta: 1, alpha: 0, sd: 0.1, halfLife: 10, ...p });

describe("the universe", () => {
  it("is the 209 stocks and 5 indices with listed options", () => {
    expect(new Set(NB_FO209).size).toBe(209);
    expect(FO_INDICES).toHaveLength(5);
  });
});

describe("cointegration test", () => {
  it("matches MacKinnon's critical values for two series with a constant", () => {
    expect(cointP(-3.896)).toBeCloseTo(0.01, 3);
    expect(cointP(-3.336)).toBeCloseTo(0.05, 3);
    expect(cointP(-3.044)).toBeCloseTo(0.1, 2);
  });
  it("passes unrelated prices about as often as it says it will", () => {
    const g = rng(11);
    let hits = 0;
    for (let i = 0; i < 300; i++) if (fitPair(walk(FO.RECENT, g), walk(FO.RECENT, g))!.p < 0.05) hits++;
    expect(hits / 300).toBeLessThan(0.1);
  });
  it("recovers a real link and its hedge", () => {
    const { a, b } = linked(FO.RECENT, 3), f = fitPair(a, b)!;
    expect(f.p).toBeLessThan(0.01);
    expect(f.beta).toBeCloseTo(0.9, 1);
  });
  it("correlates daily moves, not levels", () => {
    expect(returnCorr([0, 1, 0, 1, 0], [0, 2, 0, 2, 0])).toBeCloseTo(1);
    expect(returnCorr([0, 1, 0, 1, 0], [0, -1, 0, -1, 0])).toBeCloseTo(-1);
  });
});

describe("tiers", () => {
  const none = new Set<string>();
  it("needs both periods for the top tier", () => {
    expect(grade(row(), none).tier).toBe("STRONG");
    expect(grade(row({ pOld: 0.2 }), none).tier).toBe("RECENT");
    expect(grade(row({ pOld: null }), none).tier).toBe("RECENT");
    expect(grade(row({ p: 0.07 }), none).tier).toBe("NEAR");
  });
  it("says why a pair failed", () => {
    expect(grade(row(), new Set(["A.NS"])).why).toContain("PRICE BREAK IN A");
    for (const bad of [{ p: 0.3 }, { p: NaN }, { beta: -1 }, { corr: 0.1 }, { halfLife: Infinity }, { halfLife: 1 }]) {
      const g = grade(row(bad), none);
      expect(g.tier).toBe("NONE");
      expect(g.why).not.toBe("");
    }
  });
});

describe("the screen", () => {
  const n = 1200, { a, b } = linked(n, 5), g = rng(9);
  const split = walk(n, g).map((v, i) => (i > n - 50 ? v - Math.log(2) : v));
  const data = new Map<string, PriceBars>([["A", bars(a)], ["B", bars(b)], ["SPLIT", bars(split)], ["NEW", bars(a.slice(-100))], ["IDX", bars(b)]]);
  const u = [["A", "S"], ["B", "S"], ["SPLIT", "S"], ["NEW", "S"], ["GONE", "S"], ["IDX", "Index"]].map(([symbol, sector]) => ({ symbol, label: symbol, sector }));
  const r = screenFoPairs(u, data);
  const find = (x: string, y: string) => r.pairs.find((p) => p.a === x && p.b === y);
  it("finds the linked pair in both periods", () => expect(find("A", "B")?.tier).toBe("STRONG"));
  it("never lists a pair across a price break", () => {
    expect(r.breaks.map((x) => x.label)).toEqual(["SPLIT"]);
    expect(find("A", "SPLIT")?.tier).toBe("NONE");
  });
  it("names what it could not test, and never pairs a stock with an index", () => {
    expect(r.untested).toEqual([{ label: "NEW", why: "ONLY 100 DAYS OF PRICES" }, { label: "GONE", why: "NO PRICES" }]);
    expect(find("A", "IDX")).toBeUndefined();
  });
});

describe("movement", () => {
  // Fit: log A = log B, usual gap size 10%. B stays at 100.
  const fit = { a: "A", b: "B", alpha: 0, beta: 1, sd: 0.1 };
  const at = (gaps: number[]) => logBook(new Map([["A", bars(gaps.map((x) => Math.log(100) + x))], ["B", bars(gaps.map(() => Math.log(100)))]]));
  it("measures the gap and its change", () => {
    const m = movementOf(fit, at([...new Array(30).fill(0), 0.05, 0.1, 0.15, 0.2, 0.25]))!;
    expect(m.z).toBeCloseTo(2.5);
    expect(m.gap).toBeCloseTo((Math.exp(0.25) - 1) * 100);
    expect(m.gap5).toBeCloseTo(m.gap);
    expect(m.move).toBe("WIDENING");
  });
  it("calls a shrinking gap closing on either side", () => {
    for (const s of [1, -1]) expect(movementOf(fit, at([...new Array(30).fill(0.3 * s), 0.25 * s, 0.2 * s, 0.15 * s, 0.1 * s, 0.05 * s]))!.move).toBe("CLOSING");
  });
  it("puts live prices through the same fit", () => {
    const m = movementOf(fit, at(new Array(40).fill(0)))!;
    const l = liveMovement(fit, m, [110, 1, 100], [100, 1, 100]);
    expect([l.dayA, l.dayB]).toEqual([expect.closeTo(10), 0]);
    expect(l.gap).toBeCloseTo(10);
    expect(l.today).toBeCloseTo(10);
    expect(l.z).toBeCloseTo(Math.log(1.1) / 0.1);
    expect(l.move).toBe("WIDENING");
  });
  it("keeps the last close when a live price or its previous close is missing", () => {
    const m = movementOf(fit, at(new Array(40).fill(0.1)))!;
    expect(liveMovement(fit, m, [110, 1, 100], undefined)).toMatchObject({ gap: m.gap, priceA: m.priceA, today: m.gap1 });
    expect(liveMovement(fit, m, [110, 1, null], [100, 1, 100])).toMatchObject({ dayA: null, today: null });
  });
  it("lists closely linked pairs as moving together unless a price broke", () => {
    expect(together(row({ corr: 0.7, why: "GAP DOES NOT RELIABLY CLOSE" }))).toBe(true);
    expect(together(row({ corr: 0.7, why: "PRICE BREAK IN A" }))).toBe(false);
    expect(together(row({ corr: 0.5 }))).toBe(false);
  });
  it("puts the leg that ran ahead on the put side, whichever leg it is", () => {
    const mv = movementOf(fit, at(new Array(40).fill(0.3)))!, down = movementOf(fit, at(new Array(40).fill(-0.3)))!;
    expect(gapSides({ ...row(), mv })).toEqual({ ahead: "A", behind: "B" });
    expect(gapSides({ ...row(), mv: down })).toEqual({ ahead: "B", behind: "A" });
    expect(gapSides({ ...row(), mv: null })).toBeNull();
  });
  it("tells the story in words, with failures named", () => {
    const mv = movementOf(fit, at(new Array(40).fill(0.1)));
    expect(pairStory({ ...row({ tier: "RECENT" }), mv })).toContain("A IS 10.5% ABOVE ITS USUAL LEVEL AGAINST B");
    expect(pairStory({ ...row({ why: "DAILY MOVES TOO LOOSELY LINKED" }), mv })).toContain("NOT ON THE VALID LIST: DAILY MOVES TOO LOOSELY LINKED");
    expect(pairStory({ ...row(), mv: null })).toContain("NO MATCHING PRICES");
  });
  it("refits to the same line the screen used", () => {
    const { a, b } = linked(600, 5), data = new Map([["A", bars(a)], ["B", bars(b)]]);
    const p = screenFoPairs(["A", "B"].map((s) => ({ symbol: s, label: s, sector: "S" })), data).pairs[0], f = refitPair("A", "B", data)!;
    expect([f.alpha, f.beta, f.sd]).toEqual([p.alpha, p.beta, p.sd]);
  });
});
