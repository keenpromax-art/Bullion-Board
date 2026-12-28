import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluate, fromDraft, newAlert, normalizeAlerts, alertState, type AlertBar } from "@/lib/alerts";
import { filterEvents, mergeEvents, toICS, EVENT_KINDS, type CalEvent } from "@/lib/calendar";
import { parseCell, toCSV, toTSV, toXLSX, type ExportTable } from "@/lib/export";
import {
  bookTxns, buildLedger, cashFlows, guessCsv, heldOn, importCsv, loadBook, missingActions, parseCsv, parseDate, timeWeighted, xirr,
  type Txn, type TxnType,
} from "@/lib/portfolio";
import { parseTerminalCommand } from "@/lib/terminal/commandParser";
import { joinGroup, listWorkspaces, loadShell, moveGroup, replacePanel, saveShell, saveWorkspaceSnapshot, type PanelSpec } from "@/lib/terminal/workspaceStore";

// Linked panels, export kit, calendar, alerts and portfolio. Expected values
// are worked out by hand, never by calling the code under test.

afterEach(() => { vi.unstubAllGlobals(); });

function device(start: Record<string, unknown> = {}) {
  const kept = new Map(Object.entries(start).map(([k, v]) => [k, JSON.stringify(v)]));
  const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", { localStorage, dispatchEvent: () => true });
  return kept;
}

let id = 0;
const t = (type: TxnType, date: string, qty: number, price: number, p: Partial<Txn> = {}): Txn =>
  ({ id: `t${id++}`, pf: "a", type, symbol: "X.NS", date, qty, price, fees: 0, ratio: 1, ...p });

describe("portfolio ledger", () => {
  it("a partial sale takes the oldest lot first and counts charges", () => {
    // 10 @ 100 + 10 charges = 101 each; 10 @ 120. Sell 15 @ 150 less 15 = 149 net.
    // 10 × (149 − 101) + 5 × (149 − 120) = 480 + 145 = 625. Left: 5 @ 120.
    const l = buildLedger([t("BUY", "2024-01-01", 10, 100, { fees: 10 }), t("BUY", "2024-02-01", 10, 120), t("SELL", "2024-03-01", 15, 150, { fees: 15 })]);
    expect(l.holdings[0]).toMatchObject({ qty: 5, avg: 120, invested: 600 });
    expect(l.holdings[0].realised).toBeCloseTo(625, 9);
    expect(l.realised.map((r) => [r.buyDate, r.qty])).toEqual([["2024-02-01", 5], ["2024-01-01", 10]]);
  });
  it("split then sell", () => {
    // 10 @ 1000 → 50 @ 200. Sell 20 @ 250: 20 × 50 = 1000. Left 30 @ 200.
    const l = buildLedger([t("BUY", "2024-01-01", 10, 1000), t("SPLIT", "2024-02-01", 0, 0, { ratio: 5 }), t("SELL", "2024-03-01", 20, 250)]);
    expect(l.holdings[0]).toMatchObject({ qty: 30, avg: 200, realised: 1000 });
  });
  it("a 1:2 bonus spreads the same cost over more shares, then dividends add up", () => {
    // 100 @ 300 → 150 @ 200. Dividend 150 × 4 − 60 TDS = 540.
    const l = buildLedger([t("BUY", "2024-01-01", 100, 300), t("BONUS", "2024-02-01", 0, 0, { ratio: 1.5 }), t("DIV", "2024-03-01", 150, 4, { fees: 60 })]);
    expect(l.holdings[0].qty).toBeCloseTo(150, 9);
    expect(l.holdings[0].avg).toBeCloseTo(200, 9);
    expect(l.holdings[0].invested).toBeCloseTo(30000, 9);
    expect(l.holdings[0].dividends).toBe(540);
  });
  it("an oversell counts only the shares held, everywhere, and says so", () => {
    const txns = [t("BUY", "2024-01-01", 10, 100), t("SELL", "2024-07-01", 25, 120, { fees: 25 })];
    const l = buildLedger(txns);
    expect(l.problems).toHaveLength(1);
    expect(l.holdings).toEqual([]);
    expect(l.closed[0].realised).toBeCloseTo(190, 9); // 10 × (119 − 100)
    // The cash flow must be the same 10 shares: 10 × 120 − 10 of the 25 charges.
    expect(cashFlows(txns).map((f) => f.amount)).toEqual([-1000, 1190]);
  });
  it("two portfolios that both booked a split are not split twice when shown together", () => {
    const txns = ["a", "b"].flatMap((pf) => [t("BUY", "2024-01-01", 10, 100, { pf }), t("SPLIT", "2024-02-01", 0, 0, { pf, ratio: 2 })]);
    const l = buildLedger(txns);
    expect(l.holdings).toHaveLength(1);
    expect(l.holdings[0]).toMatchObject({ qty: 40, avg: 50, invested: 2000 });
    expect(heldOn(txns, "X.NS", "2024-03-01")).toBe(40);
    const bar = (date: string) => ({ date, close: 50 });
    const days = ["2024-01-01", "2024-01-15", "2024-02-01", "2024-02-02"].map(bar);
    const r = timeWeighted(txns, { "X.NS": days }, days);
    expect(r.value.at(-1)).toBeCloseTo(2000, 9);
    expect(r.bookPct).toBeCloseTo(0, 9);
  });
  it("one portfolio's sale never uses another's lot", () => {
    // B's own lot cost 200, so selling it at 210 earns 10 a share, not 110.
    const l = buildLedger([t("BUY", "2024-01-01", 10, 100), t("BUY", "2024-02-01", 10, 200, { pf: "b" }), t("SELL", "2024-03-01", 10, 210, { pf: "b" })]);
    expect(l.holdings[0]).toMatchObject({ qty: 10, avg: 100, realised: 100 });
  });
});

describe("portfolio returns", () => {
  it("XIRR: 10% after exactly a year, and a loss", () => {
    expect(xirr([{ date: "2023-01-01", amount: -1000 }, { date: "2024-01-01", amount: 1100 }])).toBeCloseTo(0.1, 6);
    expect(xirr([{ date: "2023-01-01", amount: -1000 }, { date: "2024-01-01", amount: 500 }])).toBeCloseTo(-0.5, 6);
    expect(xirr([{ date: "2023-01-01", amount: -1000 }])).toBeNull();
  });
  const bars = (c: number[]) => c.map((close, i) => ({ date: `2024-01-0${i + 1}`, close }));
  it("time-weighted return ignores the size of money added", () => {
    // +10%, then a hundred times the money on a flat day, then +10%: 1.1 × 1.1.
    const r = timeWeighted([t("BUY", "2024-01-01", 1, 100), t("BUY", "2024-01-03", 100, 110)], { "X.NS": bars([100, 110, 110, 121]) }, bars([100, 100, 100, 105]));
    expect(r.bookPct).toBeCloseTo(21, 9);
    expect(r.benchPct).toBeCloseTo(5, 9);
  });
  it("time-weighted return does not gain from shares that were never held", () => {
    const r = timeWeighted([t("BUY", "2024-01-01", 10, 100), t("SELL", "2024-01-03", 30, 100)], { "X.NS": bars([100, 100, 100]) }, bars([100, 100, 100]));
    expect(r.bookPct).toBeCloseTo(0, 9);
  });
  it("a split on already-adjusted prices is not a gain", () => {
    // Bought 1 at a raw 1000; the feed shows 100 after a later 10-for-1 split.
    const r = timeWeighted([t("BUY", "2024-01-01", 1, 1000), t("SPLIT", "2024-01-02", 0, 0, { ratio: 10 })], { "X.NS": bars([100, 100, 100]) }, bars([1, 1, 1]));
    expect(r.bookPct).toBeCloseTo(0, 9);
    expect(r.value.at(-1)).toBeCloseTo(1000, 9);
  });
  it("lists a split and a dividend the ledger lacks, once", () => {
    const mine = [t("BUY", "2024-01-01", 10, 100)];
    const feed = { splits: [{ date: "2024-06-01", ratio: "2:1" }], dividends: [{ date: "2024-07-01", amount: 3 }] };
    const add = missingActions(mine, "X.NS", feed);
    expect(add.map((x) => [x.type, x.qty, x.ratio])).toEqual([["SPLIT", 0, 2], ["DIV", 20, 1]]);
    expect(missingActions([...mine, ...add], "X.NS", feed)).toEqual([]);
  });
});

describe("broker CSV", () => {
  const zerodha = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id\n" +
    "TCS,INE467B01029,2024-01-05,NSE,EQ,EQ,buy,false,10,3700.5,101,9\nTCS,INE467B01029,2024-01-05,NSE,EQ,EQ,buy,false,10,3700.5,102,9\nNIFTY24JANFUT,,2024-01-05,NSE,FO,,buy,false,50,21700,103,9\nINFY,INE009A01021,2024-02-05,BSE,EQ,A,sell,false,5,1600,104,9";
  it("maps the columns, keeps equal fills, skips futures", () => {
    const rows = parseCsv(zerodha), g = guessCsv(rows);
    const r = importCsv(rows, g.header, g.map, "a", []);
    expect(r.txns.map((x) => [x.type, x.symbol, x.qty, x.price])).toEqual([["BUY", "TCS.NS", 10, 3700.5], ["BUY", "TCS.NS", 10, 3700.5], ["SELL", "INFY.BO", 5, 1600]]);
    expect(r.skipped).toHaveLength(1);
  });
  it("the same file twice adds nothing, with or without trade ids", () => {
    const plain = "Contract note\nDate,Symbol,Buy/Sell,Qty,Rate\n05/01/2024,TCS,B,10,\"3,700.50\"\n05/01/2024,TCS,B,10,\"3,700.50\"";
    for (const text of [zerodha, plain]) {
      const rows = parseCsv(text), g = guessCsv(rows);
      const first = importCsv(rows, g.header, g.map, "a", []);
      expect(first.txns.length).toBeGreaterThanOrEqual(2);
      const again = importCsv(rows, g.header, g.map, "a", first.txns);
      expect([again.txns.length, again.duplicates]).toEqual([0, first.txns.length]);
    }
  });
  it("reads Indian dates day first and refuses impossible ones", () => {
    expect([parseDate("05/01/2024"), parseDate("5-Jan-24"), parseDate("2024-01-05 09:15:00"), parseDate("31/02/2024")]).toEqual(["2024-01-05", "2024-01-05", "2024-01-05", null]);
  });
});

describe("old holdings", () => {
  it("move in once, undated, and stay moved", () => {
    const kept = device({ "iss.positions": [{ id: 1, symbol: "TCS.NS", qty: 5, avg: 3000 }] });
    const b = loadBook();
    expect(b.txns).toMatchObject([{ type: "OPEN", symbol: "TCS.NS", date: "", qty: 5, price: 3000 }]);
    expect(kept.has("iss.book.v2")).toBe(true);
    expect(loadBook().txns).toEqual(b.txns);
    expect(buildLedger(bookTxns(b)).holdings[0]).toMatchObject({ qty: 5, avg: 3000, undated: true });
  });
});

describe("exports", () => {
  const table = (rows: unknown[][]): ExportTable => ({ name: "T", head: ["A", "B"], rows, source: "NSE", fetchedAt: Date.UTC(2026, 0, 2, 3, 4, 5) });
  it("outside text cannot run as a formula, and numbers stay numbers", () => {
    const csv = toCSV(table([["=1+1", "+cmd|x"], ["-2+3", "@SUM(A1)"], ["\t=1", -5.5], ["-5.5", "-₹1,234.50"], ["−3%", "-"]])).split("\r\n");
    expect(csv.slice(1, 6)).toEqual(["'=1+1,'+cmd|x", "'-2+3,'@SUM(A1)", "'\t=1,-5.5", "-5.5,\"-₹1,234.50\"", "−3%,-"]);
  });
  it("a pasted cell cannot shed its quotes and become a formula", () => {
    // Excel strips one pair of quotes on paste, so they have to be doubled.
    expect(toTSV(table([['"=1+1"', "a\tb"]])).split("\n")[1]).toBe('"""=1+1"""\ta b');
  });
  it("carries source and fetch time in every text format", () => {
    for (const s of [toCSV(table([[1, 2]])), toTSV(table([[1, 2]]))]) { expect(s).toMatch(/SOURCE[,\t]NSE/); expect(s).toMatch(/FETCHED[,\t]2026-01-02 03:04:05 UTC/); }
  });
  it("reads displayed numbers and leaves codes alone", () => {
    expect(["₹1,23,456.5", "-2.5%", "007", "TCS"].map((x) => parseCell(x))).toEqual([{ num: 123456.5, pct: false }, { num: -2.5, pct: true }, null, null]);
  });
  it("writes a zip whose parts are all there", () => {
    const s = new TextDecoder("latin1").decode(toXLSX([table([["=1+1", -5]]), table([["<&>", null]])]));
    expect(s.startsWith("PK\u0003\u0004")).toBe(true);
    for (const p of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet3.xml"]) expect(s).toContain(p);
    expect(s).not.toContain("<f>");
  });
});

describe("calendar", () => {
  const e = (p: Partial<CalEvent>): CalEvent => ({ date: "2026-12-28", kind: "SPLIT", title: "X EX-DATE", detail: "", symbol: "X.NS", source: "NSE CORPORATE ACTIONS", ...p });
  it("keeps a bonus and a split that share one ex-date", () => {
    const list = [e({ detail: "BONUS 4:1" }), e({ detail: "FACE VALUE SPLIT FROM RS 2 TO RE 1" })];
    const m = mergeEvents(list);
    expect(m).toHaveLength(1);
    expect(m[0].detail).toContain("BONUS 4:1");
    expect(m[0].detail).toContain("FACE VALUE SPLIT");
    expect(mergeEvents([...m, ...list])).toEqual(m);
    expect(list[0].detail).toBe("BONUS 4:1");
  });
  it("the row that names the dividend beats the bare one, whichever lands first", () => {
    const bare = e({ kind: "EXDIV", source: "YAHOO FINANCE COMPANY CALENDAR" }), full = e({ kind: "EXDIV", detail: "DIVIDEND RS 5" });
    for (const l of [[bare, full], [full, bare]]) expect(mergeEvents(l).map((x) => x.detail)).toEqual(["DIVIDEND RS 5"]);
  });
  it("a watchlist filter narrows companies and keeps market-wide dates", () => {
    const l = [e({}), e({ symbol: "Y.NS" }), e({ symbol: null, title: "UNLISTED" }), e({ kind: "MPC", symbol: null, title: "MPC" })];
    const got = filterEvents(l, { kinds: new Set(EVENT_KINDS), symbols: new Set(["X.NS"]), from: "2026-12-01", to: "2026-12-31" });
    expect(got.map((x) => x.symbol ?? x.title)).toEqual(["X.NS", "MPC"]);
  });
  it("writes ICS that calendars accept", () => {
    const s = toICS([e({ title: "A, B; C", detail: "é".repeat(100), estimated: true })]);
    expect(s).toContain("DTSTART;VALUE=DATE:20261228\r\nDTEND;VALUE=DATE:20261229\r\n");
    expect(s).toContain("SUMMARY:A\\, B\\; C (ESTIMATED DATE)");
    for (const line of s.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});

describe("alert engine", () => {
  const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
  const bars = (c: number[], vol = (_: number) => 1000): AlertBar[] => c.map((close, i) => ({ date: day(i), high: close, low: close, close, volume: vol(i) }));
  const on = (i: number) => `${day(i)}T06:00:00.000Z`;
  const a = (kind: Parameters<typeof newAlert>[1]["kind"], value: number, p = {}) => newAlert([], { symbol: "X.NS", kind, value, created: on(300), ...p });
  const flat = Array(301).fill(100) as number[];
  const last = (v: number) => [...flat.slice(0, 300), v];
  it("day move, volume, averages and 52-week levels", () => {
    expect(evaluate(a("pct_up", 3), { quote: { price: 1, pct: 3 } }, day(300)).hit).toBe(true);
    expect(evaluate(a("pct_down", 3), { quote: { price: 1, pct: -2.9 } }, day(300)).hit).toBe(false);
    expect(evaluate(a("volume", 2), { bars: bars(flat, (i) => (i === 300 ? 2000 : 1000)) }, day(300)).hit).toBe(true);
    expect(evaluate(a("volume", 2.1), { bars: bars(flat, (i) => (i === 300 ? 2000 : 1000)) }, day(300)).hit).toBe(false);
    expect(evaluate(a("ma_up", 0, { period: 50 }), { bars: bars([...flat.slice(0, 299), 99, 110]) }, day(300)).hit).toBe(true);
    expect(evaluate(a("ma_down", 0, { period: 50 }), { bars: bars([...flat.slice(0, 299), 101, 90]) }, day(300)).hit).toBe(true);
    expect(evaluate(a("hi52", 0), { bars: bars(last(100.5)) }, day(300)).hit).toBe(true);
    expect(evaluate(a("hi52", 0), { bars: bars(flat) }, day(300)).hit).toBe(false);
    expect(evaluate(a("lo52", 0), { bars: bars(last(99.5)) }, day(300)).hit).toBe(true);
    expect(evaluate(a("hi52", 0), { bars: bars(flat.slice(0, 100)) }, day(300))).toMatchObject({ hit: false, gap: expect.any(String) });
  });
  it("RSI crossing, not merely being beyond the level", () => {
    const saw = Array.from({ length: 300 }, (_, i) => 100 + (i % 2)); // RSI near 50
    expect(evaluate(a("rsi_up", 70), { bars: bars([...saw, 130]) }, day(300)).hit).toBe(true);
    const rising = Array.from({ length: 301 }, (_, i) => 100 + i); // RSI pinned at 100
    expect(evaluate(a("rsi_up", 70), { bars: bars(rising) }, day(300)).hit).toBe(false);
  });
  it("an alert set at 2 AM in India ignores the day before", () => {
    const early = { created: `${day(299)}T20:30:00.000Z` }; // 02:00 IST on day 300
    const b = bars(flat, (i) => (i === 299 ? 9000 : 1000));
    expect(evaluate(a("volume", 2, early), { bars: b }, day(300)).hit).toBe(false);
  });
  it("ex-date window, announcements and yields", () => {
    const ex = (date: string) => evaluate(a("exdate", 5), { exDate: { date, detail: "" } }, "2026-12-25").hit;
    expect([ex("2026-12-30"), ex("2026-12-31"), ex("2026-12-24")]).toEqual([true, false, false]);
    const at = Date.parse(on(300)), n = (ts: number) => ({ announcements: [{ ts, subject: "Board Meeting", text: "Results" }] });
    expect(evaluate(a("announce", 0), n(at + 1), day(300)).hit).toBe(true);
    expect(evaluate(a("announce", 0), n(at - 1), day(300)).hit).toBe(false);
    expect(evaluate(a("announce", 0, { text: "dividend" }), n(at + 1), day(300)).hit).toBe(false);
    const y = (value: number) => evaluate(a("yield", 10, { base: 6.5 }), { yieldNow: { label: "Y", value, date: "" } }, day(300)).hit;
    expect([y(6.61), y(6.39), y(6.55)]).toEqual([true, true, false]);
  });
  it("snooze, expiry, and the old saved shape", () => {
    const now = Date.parse("2026-12-25T06:00:00Z");
    expect(alertState(a("above", 1, { snoozeUntil: now + 1 }), "2026-12-25", now)).toBe("SNOOZED");
    expect(alertState(a("above", 1, { snoozeUntil: now - 1 }), "2026-12-25", now)).toBe("ARMED");
    expect(alertState(a("above", 1, { expires: "2026-12-24" }), "2026-12-25", now)).toBe("EXPIRED");
    const d = fromDraft([], { symbol: "X.NS", kind: "above", value: "1,200", period: "", text: "", days: "3", repeat: false }, now);
    expect(d).toMatchObject({ value: 1200, expires: "2026-12-28" });
    expect(normalizeAlerts([{ id: 7, symbol: "TCS.NS", cond: "below", price: 3000, active: true, triggered: false, created: "2025-01-01T00:00:00Z" }]))
      .toEqual([{ id: 7, symbol: "TCS.NS", kind: "below", value: 3000, active: true, triggered: false, created: "2025-01-01T00:00:00Z" }]);
  });
});

describe("linked panels", () => {
  const p = (pid: string, symbol: string, group: PanelSpec["group"] = null): PanelSpec => ({ id: pid, funcId: "1", symbol, task: null, group });
  const syms = (l: PanelSpec[]) => l.map((x) => x.symbol);
  const four = [p("1", "A", 1), p("2", "A", 1), p("3", "B", 2), p("4", "C")];
  it("a change in one moves its group only", () => {
    expect(syms(replacePanel(four, "1", { ...four[0], symbol: "Z" }))).toEqual(["Z", "Z", "B", "C"]);
    expect(syms(moveGroup(four, 2, "Z"))).toEqual(["A", "A", "Z", "C"]);
    expect(syms(replacePanel(four, "4", { ...four[3], symbol: "Z" }))).toEqual(["A", "A", "B", "Z"]);
  });
  it("a panel that joins takes the group's security, one that leaves keeps it", () => {
    expect(joinGroup(four, "4", 1)[3]).toMatchObject({ symbol: "A", group: 1 });
    expect(joinGroup(four, "2", null)[1]).toMatchObject({ symbol: "A", group: null });
  });
  it("commands name a group anywhere on the line", () => {
    expect(parseTerminalCommand("TCS G2")).toMatchObject({ ticker: "TCS.NS", group: 2, funcId: null });
    expect(parseTerminalCommand("G0")).toMatchObject({ group: 0, ticker: null });
    expect(parseTerminalCommand("TCS")).toMatchObject({ ticker: "TCS.NS", group: null });
  });
  it("groups survive a save, and layouts from before linking still open", () => {
    device();
    const state = { panels: four, layout: "4-up" as const, focusedId: "1", workspaceName: null, dirty: false };
    saveShell({ desktops: [state], idx: 0, names: ["D"] });
    expect(loadShell().desktops[0].panels.map((x) => x.group)).toEqual([1, 1, 2, null]);
    saveWorkspaceSnapshot("mine", state);
    expect(listWorkspaces()[0].panels.map((x) => x.group)).toEqual([1, 1, 2, null]);
    device({ "bb.workspace.active.v2": { panels: [{ id: "o", funcId: "70", symbol: "TCS.NS" }], layout: "1-up", focusedId: "o" } });
    expect(loadShell().desktops[0].panels).toMatchObject([{ id: "o", funcId: "70", symbol: "TCS.NS" }]);
    device({ "bb.workspace.shell.v1": { desktops: [{ panels: [{ id: "o", funcId: "70", symbol: "A", group: 9 }], layout: "1-up" }], idx: 0 } });
    expect(loadShell().desktops[0].panels[0].group).toBeNull();
  });
});
