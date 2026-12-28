import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeAlerts } from "@/lib/alerts";
import { collectBackup, parseBackup, restoreBackup } from "@/lib/backup";
import { atr, bollinger, ema, macd, rsi, sma } from "@/lib/indicators";
import { MODULES, MODULE_MAP, resolveFuncId } from "@/lib/modules";
import { blackScholes, normCdf } from "@/lib/options";
import { ROUTE_SOURCES } from "@/lib/provenance";
import { maxDrawdown, sharpe, varCvar } from "@/lib/risk";
import { parseCommand } from "@/lib/terminal";
import { fmtNum, normalizeTicker } from "@/lib/utils";
import sitemap from "@/app/sitemap";
import { FAQ, PAGES } from "@/lib/site";

// Expected values are worked out by hand or from the textbook formula, never by
// calling the code under test.

describe("indicators", () => {
  const up = Array.from({ length: 40 }, (_, i) => 100 + i);
  it("moving averages", () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(ema([5, 5, 5, 5], 3).at(-1)).toBeCloseTo(5, 12);
  });
  it("RSI is 100 when a price only rises and 0 when it only falls", () => {
    expect(rsi(up).at(-1)).toBeCloseTo(100, 6);
    expect(rsi([...up].reverse()).at(-1)).toBeCloseTo(0, 6);
  });
  it("bands collapse on a flat price", () => {
    const b = bollinger(Array(30).fill(50)) as unknown as Record<string, (number | null)[]>;
    for (const line of Object.values(b)) if (line.at(-1)) expect(line.at(-1)).toBeCloseTo(50, 9);
  });
  it("ATR of a constant two-point range is two", () => {
    const c = Array(40).fill(100);
    expect(atr(c.map((x) => x + 1), c.map((x) => x - 1), c).at(-1)).toBeCloseTo(2, 9);
  });
  it("survives an empty or one-bar series", () => {
    for (const s of [[], [1]]) for (const f of [rsi, macd, bollinger] as Array<(x: number[]) => unknown>) expect(() => f(s)).not.toThrow();
  });
});

describe("options", () => {
  it("matches the textbook Black-Scholes call (S=42 K=40 r=10% σ=20% T=6m → 4.76)", () => {
    const g = blackScholes(42, 40, 0.5, 0.1, 0.2, "CALL") as unknown as { price: number; delta: number };
    expect(g.price).toBeCloseTo(4.76, 2);
    expect(g.delta).toBeCloseTo(normCdf(0.7693), 3);
  });
  it("keeps put-call parity", () => {
    const p = (side: "CALL" | "PUT") => (blackScholes(100, 105, 1, 0.06, 0.25, side) as unknown as { price: number }).price;
    expect(p("CALL") - p("PUT")).toBeCloseTo(100 - 105 * Math.exp(-0.06), 6);
  });
});

describe("risk", () => {
  it("finds the deepest fall", () => expect(Math.abs(maxDrawdown([100, 120, 60, 90]).pct)).toBeCloseTo(50, 6));
  it("puts expected shortfall at or beyond VaR", () => {
    const r = Array.from({ length: 200 }, (_, i) => Math.sin(i * 1.7) / 50);
    const { VaR, CVaR } = varCvar(r);
    expect(Math.abs(CVaR)).toBeGreaterThanOrEqual(Math.abs(VaR));
  });
  it("gives no infinite Sharpe on a flat series", () => expect(sharpe(Array(30).fill(0))).not.toBe(Infinity));
});

describe("command line", () => {
  it("reads a symbol and a function in either order", () => {
    for (const c of ["RELIANCE TI", "TI RELIANCE", "reliance ti <GO>"]) expect(parseCommand(c)).toMatchObject({ ticker: "RELIANCE.NS", funcId: "1" });
  });
  it("folds retired desks into their survivors", () => {
    for (const id of ["21", "69", "74"]) expect(MODULE_MAP[resolveFuncId(id)]).toBeTruthy();
  });
});

describe("missing data", () => {
  it("shows a dash, never a number", () => {
    for (const v of [null, undefined, NaN]) expect(fmtNum(v)).toBe("—");
  });
  it("keeps a full symbol as typed", () => {
    expect(normalizeTicker("AAPL.US").length).toBeGreaterThan(0);
    expect(normalizeTicker("^NSEI")).toBe("^NSEI");
  });
  it("throws away a damaged alert list and a foreign backup", () => {
    expect(normalizeAlerts("nonsense")).toEqual([]);
    expect(() => parseBackup('{"app":"other"}')).toThrow();
  });
});

describe("site map", () => {
  it("lists every public page once, on one address", () => {
    const urls = sitemap().map((x) => x.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.length).toBeGreaterThan(Object.keys(PAGES).length + 50);
    for (const p of ["/settings", "/portfolio", "/api"]) expect(urls.some((u) => u.endsWith(p))).toBe(false);
  });
  it("has one entry per desk id, and answers for every question", () => {
    expect(new Set(MODULES.map((m) => m.id)).size).toBe(MODULES.length);
    for (const [q, a] of FAQ) { expect(q.endsWith("?")).toBe(true); expect(a.length).toBeGreaterThan(20); }
  });
  it("names a source for the new routes", () => expect(Object.keys(ROUTE_SOURCES)).toEqual(expect.arrayContaining(["/api/health", "/api/telemetry"])));
});

describe("backup and restore", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const device = (start: Record<string, string>) => {
    const kept = new Map(Object.entries(start));
    vi.stubGlobal("window", { localStorage: {
      get length() { return kept.size; },
      key: (i: number) => [...kept.keys()][i] ?? null,
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => { kept.set(k, v); },
    } });
    return kept;
  };
  const mine = { "iss.watchlist": '["TCS.NS","M&M.NS"]', "bb.notes": "₹ 1,200 stop — “tight”\nline two" };

  it("a new device ends up with exactly what the old one held", () => {
    device({ ...mine, "other-site": "x" });
    const file = JSON.stringify(collectBackup(false));
    const fresh = device({});
    expect(restoreBackup(parseBackup(file))).toBe(2);
    expect(Object.fromEntries(fresh)).toEqual(mine);
  });
  it("leaves keys and the contact address out unless asked", () => {
    device({ ...mine, "iss.openrouter.key": "k", "iss.fred.key": "k", "iss.sec.contact": "k" });
    expect(Object.keys(collectBackup(false).data).sort()).toEqual(Object.keys(mine).sort());
    expect(Object.keys(collectBackup(true).data)).toHaveLength(5);
  });
});
