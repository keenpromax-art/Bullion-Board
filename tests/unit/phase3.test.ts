import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildClass, cr, futuresBoard, impliedVol, indexOptions, longShare, parseBhav, parseNsdlMonth, parseParticipantOi, type Contract } from "@/lib/flows";
import { FX_MAP, inRupees, seriesStats } from "@/lib/fxboard";
import { calendarYears, periodReturn, worstFall, type NavPoint } from "@/lib/mf";
import { parseNavAll, searchSchemes } from "@/lib/mfServer";
import { failReason, readBody } from "@/lib/readResponse";

// FX board, funds, flows and the answers a desk may show when a feed is down.
// Expected values are worked out by hand, never by calling the code under test.

describe("a feed that is down", () => {
  const ask = async (body: string, status: number) => { const r = new Response(body, { status }); return failReason(await readBody(r), r); };
  it("an error status is never data, even without ok: false", async () => {
    expect(await ask('{"error":"NSE DID NOT ANSWER"}', 502)).toBe("NSE DID NOT ANSWER");
    expect(await ask("{}", 500)).toBe("HTTP 500");
    expect(await ask("", 504)).toContain("HTTP 504");
  });
  it("ok: false counts on a 200, and a good answer passes", async () => {
    expect(await ask('{"ok":false,"error":"NO PAIR"}', 200)).toBe("NO PAIR");
    expect(await ask('{"rows":[]}', 200)).toBeNull();
  });
});

const c = (p: Partial<Contract>): Contract => ({ sym: "X", index: false, opt: "", expiry: "2026-12-31", strike: 0, close: 100, prev: 100, spot: 100, oi: 0, oiChg: 0, vol: 1, ...p });

describe("flows and derivatives", () => {
  it("participant file: long share and a missing holder", () => {
    const line = (p: string) => `${p},60,40,1,2,3,4,5,6`;
    const day = parseParticipantOi(["Client", "DII", "FII", "Pro"].map(line).join("\n"), "2026-12-23");
    expect(longShare(day!.by.FII)).toBe(60);
    expect(parseParticipantOi([line("Client"), line("DII")].join("\n"), "2026-12-23")).toBeNull();
  });
  it("futures: basis, roll and class", () => {
    const [f] = futuresBoard([c({ close: 101, prev: 100, oi: 300, oiChg: 100 }), c({ expiry: "2027-01-28", close: 102, oi: 100 })], "2026-12-21");
    expect(f.basis).toBeCloseTo(1, 9);
    expect(f.yearly).toBeCloseTo(36.5, 9); // 1% over 10 days
    expect(f.rolled).toBe(25);
    expect(f.oiChg).toBeCloseTo(33.3333, 3); // 100 on 300
    expect(f.cls).toBe("LONG BUILD-UP");
    expect(futuresBoard([c({ expiry: "2026-12-24" })], "2026-12-21")[0].yearly).toBeNull();
  });
  it("build-up classes", () => {
    expect([buildClass(1, -1), buildClass(-1, 1), buildClass(-1, -1), buildClass(0, 1)]).toEqual(["SHORT COVERING", "SHORT BUILD-UP", "LONG UNWINDING", null]);
  });
  it("max pain, walls and put / call", () => {
    const o = indexOptions([c({ sym: "N", opt: "CE", strike: 100, oi: 10 }), c({ sym: "N", opt: "CE", strike: 110, oi: 50 }), c({ sym: "N", opt: "PE", strike: 90, oi: 40 }), c({ sym: "N", opt: "PE", strike: 100, oi: 80 })], "2026-12-21", "N")!;
    expect(o).toMatchObject({ maxPain: 100, callWall: 110, putWall: 100, pcr: 2, iv: null });
  });
  it("implied vol: at the money, price is about 0.4 x vol x root time", () => {
    expect(impliedVol(100 * 0.398942 * 0.2 * 0.5, 100, 100, 0.25, "CALL")).toBeCloseTo(20, 1);
    expect(impliedVol(5, 110, 100, 0.25, "CALL")).toBeNull();
  });
  it("NSDL month: brackets are negative, a row without a total is dropped", () => {
    expect(cr("(1,136.43)")).toBe(-1136.43);
    const rows = [["18-Dec-2026", "Equity", "a", "b", "c", "d"], ["Sub-total", "0", "0", "(10)"], ["Debt-General Limit", "a", "b", "c", "d", "e"], ["Sub-total", "0", "0", "4"], ["Total", "0", "0", "(6)"], ["19-Dec-2026", "Equity", "a", "b", "c", "d"], ["Sub-total", "0", "0", "9"]];
    expect(parseNsdlMonth(rows)).toEqual([{ date: "2026-12-18", equity: -10, debt: 4, total: -6 }]);
  });
  it("a changed bhavcopy header is an error, not zeros", () => {
    expect(() => parseBhav("A,B\n1,2")).toThrow("NSE FILE HAS NO");
  });
});

describe("FX and commodities", () => {
  it("gold: $3,110.34768 an ounce at ₹90 is ₹90,000 for 10 g", () => {
    const d = "2026-12-24";
    expect(inRupees(FX_MAP["GC=F"], [{ date: d, close: 3110.34768 }, { date: "2026-12-25", close: 1 }], [{ date: d, close: 90 }])).toEqual([{ date: d, close: expect.closeTo(90000, 6) }]);
  });
  it("wheat: 100 cents a bushel at ₹90 is ₹330.69 a quintal", () => {
    expect(inRupees(FX_MAP["ZW=F"], [{ date: "x", close: 100 }], [{ date: "x", close: 90 }])[0].close).toBeCloseTo(330.69, 2);
  });
  it("too little history leaves a blank, not a number", () => {
    expect(seriesStats([{ date: "2026-12-23", close: 100 }, { date: "2026-12-24", close: 110 }])).toMatchObject({ d1: expect.closeTo(10, 9), m1: null, y1: null, vol: null });
  });
});

describe("mutual funds", () => {
  const navs = (...x: Array<[string, number]>): NavPoint[] => x.map(([date, nav]) => ({ date, nav }));
  it("one month before 31 March is the end of February", () => {
    expect(periodReturn(navs(["2026-02-27", 100], ["2026-03-02", 200], ["2026-03-31", 110]), 1 / 12)).toBeCloseTo(10, 9);
  });
  it("two years is per year, and a hole in the history is blank", () => {
    expect(periodReturn(navs(["2024-12-24", 100], ["2026-12-24", 121]), 2)).toBeCloseTo(10, 9);
    expect(periodReturn(navs(["2024-11-01", 100], ["2026-12-24", 121]), 2)).toBeNull();
  });
  it("calendar years and worst fall", () => {
    const n = navs(["2024-12-31", 100], ["2025-06-30", 80], ["2025-12-31", 120], ["2026-06-30", 126]);
    expect(calendarYears(n)).toEqual([{ year: "2025", ret: expect.closeTo(20, 9), partial: false }, { year: "2026", ret: expect.closeTo(5, 9), partial: true }]);
    expect(worstFall(n)).toEqual({ pct: expect.closeTo(-20, 9), from: "2024-12-31", to: "2025-06-30" });
  });
  it("AMFI file: house, category, and direct growth first", () => {
    const list = parseNavAll(["Open Ended Schemes(Equity Scheme - Flexi Cap Fund)", "Some Mutual Fund", "100001;INF000000001;;Some Flexi Fund;Regular Plan;Growth;10;24-Dec-2026", "100002;INF000000002;;Some Flexi Fund;Direct Plan;Growth;11;24-Dec-2026", "100003;INF000000003;;Some Flexi Fund;Direct Plan;IDCW;N.A.;24-Dec-2026"].join("\n"));
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ house: "Some Mutual Fund", category: "Equity Scheme - Flexi Cap Fund", nav: 10, date: "2026-12-24" });
    expect(searchSchemes(list, "flexi").map((s) => s.code)).toEqual(["100002", "100001"]);
  });
});

describe("flow board when NSE goes quiet", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("fs"); vi.resetModules(); vi.useRealTimers(); });
  // Fresh module, no saved file, never writes to data/.
  const board = async (saved: unknown) => {
    vi.resetModules();
    vi.doMock("fs", () => ({ promises: { readFile: async () => { if (!saved) throw new Error("ENOENT"); return JSON.stringify(saved); }, mkdir: async () => {}, writeFile: async () => {} } }));
    return (await import("@/lib/flowsServer")).flowBoard();
  };
  const down = () => vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
  it("shows the last saved session, dated, and says so", async () => {
    down();
    const last = { date: "2026-01-05", oi: [], futures: [], options: [], iv: [], gaps: [] };
    const p = await board({ oi: {}, iv: [], last });
    expect(p.date).toBe("2026-01-05");
    expect(p.gaps[0]).toBe("NSE'S LATEST DERIVATIVES FILE DID NOT LOAD. SHOWING 2026-01-05");
  });
  it("with nothing saved it fails with a reason", async () => {
    down();
    await expect(board(null)).rejects.toThrow("NSE'S DERIVATIVES ARCHIVE DID NOT ANSWER");
  });
  it("a fresh file replaces the saved one", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T15:00:00Z"), toFake: ["Date"] });
    const csv = "FinInstrmTp,TckrSymb,XpryDt,StrkPric,OptnTp,ClsPric,PrvsClsgPric,UndrlygPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol\nSTF,TCS,2026-12-31,,,101,100,100,300,100,5";
    const z = deflateRawSync(csv), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(z.length, 18);
    vi.stubGlobal("fetch", async (u: string | URL) => (String(u).includes("20261223") ? new Response(new Uint8Array(Buffer.concat([h, z]))) : new Response("", { status: 404 })));
    const p = await board({ oi: {}, iv: [], last: { date: "2026-12-22", oi: [], futures: [], options: [], iv: [], gaps: [] } });
    expect(p).toMatchObject({ date: "2026-12-23", gaps: [], futures: [{ sym: "TCS", cls: "LONG BUILD-UP" }] });
  });
});
