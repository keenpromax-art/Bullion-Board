import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as fiGET } from "@/app/api/fi/[desk]/route";
import { GET as calendarGET } from "@/app/api/macro/calendar/route";
import { GET as forecastsGET } from "@/app/api/macro/forecasts/route";
import { GET as matrixGET } from "@/app/api/macro/matrix/route";
import { GET as boardGET } from "@/app/api/macro/route";
import { reserveFred } from "@/lib/fred";
import { fredFetch } from "@/lib/fredClient";

// FRED's terms: the reader's own key, and nothing cached or stored.

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const ask = (path: string, key?: string) =>
  new NextRequest(`http://x/api/${path}`, { headers: key ? { "x-fred-key": key } : {} });

type Call = { url: URL; init?: RequestInit };
function fred(answer: (url: URL) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (u: string, init?: RequestInit) => {
    const url = new URL(String(u));
    if (!url.hostname.endsWith("stlouisfed.org")) throw new Error("offline");
    calls.push({ url, init });
    return answer(url);
  });
  return calls;
}

// Monthly prints of 100, 101, … ending 2026-11-01, newest first as FRED sends them.
const months = Array.from({ length: 36 }, (_, i) => ({ date: new Date(Date.UTC(2023, 11 + i, 1)).toISOString().slice(0, 10), value: String(100 + i) })).reverse();
const good = (url: URL) => {
  const to = url.searchParams.get("observation_end") ?? "9999";
  if (url.pathname.endsWith("/observations")) return Response.json({ observations: months.filter((o) => o.date <= to).slice(0, Number(url.searchParams.get("limit") ?? 1e5)) });
  if (url.pathname.endsWith("/release")) return Response.json({ releases: [{ id: 10, name: "R" }] });
  if (url.pathname.endsWith("/dates")) return Response.json({ release_dates: [{ date: new Date().toISOString().slice(0, 10) }] });
  return Response.json({ seriess: [{ id: "MINE", title: "Mine", units: "Index" }] });
};

const routes: Array<[string, (r: NextRequest) => Promise<Response>, string]> = [
  ["board", boardGET, "macro?extra=MINE"], ["calendar", calendarGET, "macro/calendar"],
  ["matrix", matrixGET, "macro/matrix?asof=2026-06-15"], ["forecasts", forecastsGET, "macro/forecasts"],
];

describe("FRED data uses the reader's own key", () => {
  it.each(routes)("%s: no key means no call, even with a server key set", async (_, get, path) => {
    vi.stubEnv("FRED_API_KEY", "server-key");
    const calls = fred(good);
    const r = await get(ask(path));
    vi.unstubAllEnvs();
    expect(r.status).toBe(401);
    expect((await r.json()).error).toMatch(/FRED KEY/);
    expect(calls).toHaveLength(0);
  });

  it.each(routes)("%s: books what it spends, sends that key, keeps nothing", async (name, get, path) => {
    const calls = fred(good);
    const key = `key-${name}`;
    const r = await get(ask(path, key));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(calls.length).toBeGreaterThan(5);
    for (const c of calls) {
      expect(c.url.searchParams.get("api_key")).toBe(key);
      expect(c.init?.cache).toBe("no-store");
      expect(c.init).not.toHaveProperty("next");
    }
    // Exactly the calls made are booked: the rest of the 115 still fits, one more does not.
    expect(() => reserveFred(key, 115 - calls.length)).not.toThrow();
    expect(() => reserveFred(key, 1)).toThrow(/120 REQUESTS/);
    const again = calls.length;
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    await get(ask(path, key));
    expect(calls.length).toBe(again * 2); // nothing came from memory
  });

  it("board: last, change and year-ago read correctly from newest-first rows", async () => {
    fred(good);
    const j = await (await boardGET(ask("macro?groups=US%20LABOR", "k1"))).json();
    const u = j.rows.find((x: any) => x.id === "UNRATE");
    expect(u).toMatchObject({ date: "2026-11-01", latest: "135.0", chg: "+1.00pp", yoy: "+12.00pp", yoyDate: "2025-11-01" });
    expect(u.spark).toHaveLength(24);
    expect(u.spark.at(-1)).toBe(135);
  });

  it("matrix: reads as of the chosen date", async () => {
    fred(good);
    const j = await (await matrixGET(ask("macro/matrix?asof=2026-06-15", "k2"))).json();
    const us = j.rows[0];
    expect(us.une).toEqual({ v: 130, d: "2026-06-01" });
    expect(us.cpi).toEqual({ v: 10.17, d: "2026-06-01" }); // 130 / 118
  });

  it("a refused key says so instead of showing an empty board", async () => {
    fred(() => Response.json({ error_message: "Bad Request. The value for variable api_key is not registered." }, { status: 400 }));
    const r = await boardGET(ask("macro", "bad"));
    expect(r.status).toBe(401);
    expect((await r.json()).error).toMatch(/DID NOT ACCEPT YOUR FRED KEY/);
  });

  it("one missing series leaves a gap, not an error", async () => {
    fred((u) => (u.searchParams.get("series_id") === "GDP" ? Response.json({ error_message: "The series does not exist." }, { status: 400 }) : good(u)));
    const j = await (await boardGET(ask("macro", "k3"))).json();
    expect(j.rows.find((x: any) => x.id === "GDP").ok).toBe(false);
    expect(j.count).toBe(j.of - 1);
  });

  it("fixed income: names the missing key once and calls FRED only with one", async () => {
    const calls = fred(good);
    const at = { params: Promise.resolve({ desk: "credit" }) };
    const none = await (await fiGET(ask("fi/credit"), at)).json();
    expect(none.legs.flatMap((l: any) => l.errors).filter((e: string) => /FRED KEY/.test(e))).toHaveLength(1);
    expect(calls).toHaveLength(0);
    const r = await fiGET(ask("fi/credit", "k4"), at);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect((await r.json()).legs.filter((l: any) => l.observations[0]?.source === "FRED")).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });
});

describe("FRED's 120 a minute", () => {
  it("frees room as calls age, and keys do not share it", () => {
    reserveFred("a", 60, 0);
    reserveFred("a", 50, 30_000);
    expect(() => reserveFred("a", 30, 40_000)).toThrow("TRY AGAIN IN 20S");
    expect(() => reserveFred("b", 115, 40_000)).not.toThrow();
    expect(() => reserveFred("a", 30, 60_000)).not.toThrow();
  });

  it("the browser waits as told, then loads", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { localStorage: { getItem: () => null } });
    let n = 0;
    vi.stubGlobal("fetch", async () => (n++ ? Response.json({ rows: [1] }) : Response.json({ error: "BUSY" }, { status: 429, headers: { "Retry-After": "20" } })));
    const waits: number[] = [];
    const p = fredFetch("/api/macro", { onWait: (s) => waits.push(s) });
    await vi.advanceTimersByTimeAsync(20_500);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(await p).toEqual({ rows: [1] });
    expect(waits).toEqual([20]);
  });
});
