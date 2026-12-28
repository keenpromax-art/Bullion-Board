import { describe, expect, it } from "vitest";
import { evaluate, newAlert } from "@/lib/alerts";
import { bookReturns, effectiveHoldings, marketModel, replayStress, riskShare, tailRisk } from "@/lib/bookRisk";
import { checkDigest } from "@/lib/digest";
import { monValues, toneOf } from "@/lib/monitors";
import { buildTagger } from "@/lib/newsTags";
import { BLANK_SCREEN, runScreen, screenFromQuery, screenToQuery, showValue, type ScreenRow } from "@/lib/screen";
import { badStep, parseTerminalCommand, savedCommandEdit, splitChain } from "@/lib/terminal/commandParser";
import type { PriceBar } from "@/lib/portfolio";

// Screener, news tags, digest, book risk, monitors and saved commands.
// Expected values are worked out by hand, never by calling the code under test.

const row = (symbol: string, p: Partial<ScreenRow>): ScreenRow => ({
  symbol, name: symbol, sector: "ENERGY", price: 100, chg: 0, mcap: 1000, pe: 10, pb: 1, dy: 1, roe: 15, deLo: 0, deHi: 0.1,
  y1: 0, offHi: 0, offLo: 0, rsi: 50, volx: 1, vs50: 0, vs200: 0, ...p,
});

describe("screener", () => {
  const rows = [row("A", { pe: 8 }), row("B", { pe: null }), row("C", { pe: 30 }), row("D", { pe: 12, deLo: 0.25, deHi: 0.5 })];
  const run = (filters: typeof BLANK_SCREEN.filters, p = {}) => runScreen(rows, { ...BLANK_SCREEN, filters, sort: "symbol", desc: false, ...p }).map((r) => r.symbol);
  it("a company with no figure never passes a filter on it", () => {
    expect(run([{ key: "pe", min: null, max: 15 }])).toEqual(["A", "D"]);
  });
  it("a debt range passes only when all of it fits", () => {
    expect(run([{ key: "de", min: null, max: 0.3 }])).toEqual(["A", "B", "C"]);
    expect(run([{ key: "de", min: null, max: 0.5 }])).toEqual(["A", "B", "C", "D"]);
  });
  it("blanks sort last in both directions", () => {
    expect(run([], { sort: "pe", desc: true })).toEqual(["C", "D", "A", "B"]);
    expect(run([], { sort: "pe", desc: false })).toEqual(["A", "D", "C", "B"]);
  });
  it("a screen survives the trip through a link", () => {
    const s = { ...BLANK_SCREEN, sector: "ENERGY", filters: [{ key: "pe" as const, min: 0, max: 15 }, { key: "offHi" as const, min: -3, max: null }], sort: "roe" as const };
    const back = screenFromQuery(new URLSearchParams(screenToQuery(s).toString()));
    expect(back.filters).toEqual(s.filters);
    expect([back.sector, back.sort, back.desc, back.cols]).toEqual(["ENERGY", "roe", true, s.cols]);
  });
  it("prints a missing figure as a dash", () => expect(showValue(rows[1], "pe")).toBe("—"));
});

describe("news tags", () => {
  const tag = buildTagger([
    { symbol: "SBIN", name: "State Bank of India" }, { symbol: "BANKINDIA", name: "Bank of India Limited" },
    { symbol: "RELIANCE", name: "Reliance Industries Limited" }, { symbol: "TITAN", name: "Titan Company Limited" }, { symbol: "TCS", name: "Tata Consultancy Services Limited" },
  ]);
  it("takes the longest name only", () => {
    expect(tag("State Bank of India raises rates")).toEqual(["SBIN.NS"]);
    expect(tag("Bank of India raises rates")).toEqual(["BANKINDIA.NS"]);
  });
  it("does not tag a regulator or an unlisted arm", () => {
    expect(tag("Reserve Bank of India holds rates")).toEqual([]);
    expect(tag("Reliance Retail opens a store")).toEqual([]);
  });
  it("tags an ordinary word only beside a market word", () => {
    expect(tag("Titan of industry steps down")).toEqual([]);
    expect(tag("Titan shares rise")).toEqual(["TITAN.NS"]);
  });
  it("finds two companies in one headline", () => expect(tag("TCS and Reliance lead gains")).toEqual(["TCS.NS", "RELIANCE.NS"]));
});

describe("cited digest", () => {
  const stories = [{ title: "TCS profit rises 5% to Rs 12,380 crore", source: "X", link: "" }, { title: "Oil slips", source: "Y", link: "" }];
  it("keeps cited lines and drops the rest", () => {
    const d = checkDigest("TCS profit rose 5% to 12380 crore [1]\nOil prices slipped today [2]\nMarkets look strong this week\nOil slipped 3% today [2]\nSomething happened here [7]", stories);
    expect(d.lines.map((l) => l.cites)).toEqual([[1], [2]]);
    expect(d.dropped).toBe(3);
  });
});

const bars = (closes: number[], from = "2024-01-01"): PriceBar[] =>
  closes.map((close, i) => ({ date: new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10), close }) as PriceBar);

describe("book risk", () => {
  // The index alternates +1% and -1%; the holding moves exactly twice as far.
  const step = (k: number) => { const c = [100]; for (let i = 0; i < 200; i++) c.push(c[i] * (1 + (i % 2 ? -k : k))); return bars(c); };
  const bench = step(0.01), two = step(0.02);
  it("finds a beta of two with no unexplained part", () => {
    const r = bookReturns([{ symbol: "A", value: 500, bars: two }], bench);
    const m = marketModel(r.book, r.bench)!;
    expect(m.beta).toBeCloseTo(2, 9);
    expect(m.r2).toBeCloseTo(1, 9);
    expect(tailRisk(r)!.VaR95).toBeCloseTo(-0.02, 9);
  });
  it("splits risk by contribution, not by weight", () => {
    const pos = [{ symbol: "A", value: 100, bars: two }, { symbol: "B", value: 100, bars: bench }];
    const s = riskShare(pos, bookReturns(pos, bench));
    expect(s[0].share).toBeCloseTo(2 / 3, 9);
    expect(s[1].share).toBeCloseTo(1 / 3, 9);
  });
  it("a replay counts only what was listed then, and says how much that is", () => {
    const old = [{ date: "2020-02-19", close: 100 }, { date: "2020-03-23", close: 60 }] as PriceBar[];
    const w = replayStress([{ symbol: "OLD", value: 300, bars: old }, { symbol: "NEW", value: 100, bars: bars([1, 2], "2025-01-01") }], old)
      .find((x) => x.name === "COVID CRASH")!;
    expect(w.ret).toBeCloseTo(-0.4, 12);
    expect(w.pnl).toBeCloseTo(-120, 9);
    expect(w.coverage).toBe(0.75);
    expect(w.missing).toEqual(["NEW"]);
  });
  it("says nothing on too little history", () => {
    expect(tailRisk(bookReturns([{ symbol: "A", value: 1, bars: two.slice(0, 50) }], bench.slice(0, 50)))).toBeNull();
  });
  it("counts effective holdings", () => expect(effectiveHoldings([50, 50])).toBe(2));
});

describe("monitors", () => {
  it("volume compares today with the 20 days before it", () => {
    const b = Array.from({ length: 21 }, (_, i) => ({ date: String(i), high: 100, close: 100, volume: 1000 }));
    expect(monValues(b, { price: 110, chg: 10, volume: 3000 })).toMatchObject({ price: 110, chg: 10, volx: 3, rsi: null });
  });
  it("the last matching colour rule wins and a blank matches none", () => {
    const rules = [{ col: "chg" as const, op: ">" as const, value: 1, tone: "green" as const }, { col: "chg" as const, op: ">" as const, value: 3, tone: "amber" as const }];
    expect([toneOf(rules, "chg", 2), toneOf(rules, "chg", 4), toneOf(rules, "chg", null)]).toEqual(["green", "amber", null]);
  });
});

describe("saved commands", () => {
  it("runs a chain in order and names a step it cannot read", () => {
    expect(splitChain("TCS G1 > CH > RISK NEW")).toEqual(["TCS G1", "CH", "RISK NEW"]);
    expect(badStep(["TCS CH", "HELP"])).toBe("HELP");
    expect(parseTerminalCommand("SCRN").funcId).toBe("135");
    expect(parseTerminalCommand("MON NEW")).toMatchObject({ funcId: "137", openNew: true });
  });
  it("refuses a name that is already a function", () => {
    expect(savedCommandEdit("SAVE RISK = TCS CH", undefined, [])!.ok).toBe(false);
    expect(savedCommandEdit("TCS CH", undefined, [])).toBeNull();
  });
});

describe("alerts", () => {
  it("a price alert fires at its level and not before", () => {
    const a = newAlert([], { symbol: "TCS.NS", kind: "above", value: 100 });
    expect(evaluate(a, { quote: { price: 99.99, pct: 0 } }, "2026-12-25").hit).toBe(false);
    expect(evaluate(a, { quote: { price: 100, pct: 0 } }, "2026-12-25").hit).toBe(true);
    expect(evaluate(a, {}, "2026-12-25")).toMatchObject({ hit: false, gap: "NO QUOTE" });
  });
});
