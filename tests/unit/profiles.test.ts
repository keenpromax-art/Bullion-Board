import { beforeEach, describe, expect, it, vi } from "vitest";

// Two people on one device must never see or overwrite each other's data.

class FakeStorage {
  [key: string]: unknown;
  getItem(k: string) { return Object.prototype.hasOwnProperty.call(this, k) ? (this[k] as string) : null; }
  setItem(k: string, v: string) { this[k] = String(v); }
  removeItem(k: string) { delete this[k]; }
  key(i: number) { return Object.keys(this)[i] ?? null; }
  get length() { return Object.keys(this).length; }
}

/** A page load: modules start again, storage stays. */
async function load() {
  vi.resetModules();
  return { p: await import("@/lib/profiles"), store: (await import("@/lib/store")).store, backup: await import("@/lib/backup") };
}
const raw = () => localStorage as unknown as Record<string, string>;

beforeEach(() => {
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("localStorage", new FakeStorage());
  vi.stubGlobal("sessionStorage", new FakeStorage());
  vi.useRealTimers();
});

describe("data", () => {
  it("what was saved before profiles existed belongs to the first one", async () => {
    raw()["iss.watchlist"] = '["TCS.NS"]';
    const { p, store } = await load();
    expect(store.getWatchlist()).toEqual(["TCS.NS"]);
    expect(p.mustAsk()).toBe(false);
  });

  it("a second profile starts empty and changes nothing of the first", async () => {
    let a = await load();
    a.store.setWatchlist(["TCS.NS"]);
    a.store.setFredKey("first");
    expect(a.p.openProfile(a.p.addProfile("Ravi"))).toBe(true);
    const b = await load();
    expect(b.store.getWatchlist()).toEqual([]);
    expect(b.store.getFredKey()).toBe("");
    b.store.setWatchlist(["INFY.NS"]);
    b.p.openProfile("");
    a = await load();
    expect(a.store.getWatchlist()).toEqual(["TCS.NS"]);
    expect(a.store.getFredKey()).toBe("first");
  });

  it("a page left open still writes to its own person after another tab switches", async () => {
    const a = await load();
    a.store.setWatchlist(["TCS.NS"]);
    const id = a.p.addProfile("Ravi");
    const b = await load();
    b.p.openProfile(id);
    a.store.setWatchlist(["SBIN.NS"]);
    expect(JSON.parse(raw()["iss.watchlist"])).toEqual(["SBIN.NS"]);
    expect((await load()).store.getWatchlist()).toEqual([]);
  });

  it("a backup holds the open profile only, under the plain names", async () => {
    const a = await load();
    a.store.setWatchlist(["TCS.NS"]);
    a.p.openProfile(a.p.addProfile("Ravi"));
    const b = await load();
    b.store.setWatchlist(["INFY.NS"]);
    expect(b.backup.collectBackup(true).data).toEqual({ "iss.watchlist": '["INFY.NS"]' });
    b.backup.restoreBackup({ "iss.watchlist": '["SBIN.NS"]' });
    expect(b.store.getWatchlist()).toEqual(["SBIN.NS"]);
    expect(raw()["iss.watchlist"]).toBe('["TCS.NS"]');
  });

  it("names a storage event for its own profile, and ignores the others", async () => {
    const a = await load();
    const id = a.p.addProfile("Ravi");
    expect(a.p.appKey("iss.favorites")).toBe("iss.favorites");
    expect(a.p.appKey(`bbu:${id}:iss.favorites`)).toBeNull();
    expect(a.p.appKey(a.p.REG_KEY)).toBeNull();
    a.p.openProfile(id);
    const b = await load();
    expect(b.p.appKey(`bbu:${id}:iss.favorites`)).toBe("iss.favorites");
    expect(b.p.appKey("iss.favorites")).toBeNull();
  });

  it("deleting one profile keeps the other, and late writes do not bring it back", async () => {
    const a = await load();
    a.store.setWatchlist(["TCS.NS"]);
    const id = a.p.addProfile("Ravi");
    a.p.openProfile(id);
    const b = await load();
    b.store.setWatchlist(["INFY.NS"]);
    await b.p.deleteProfile(id);
    b.store.setWatchlist(["LATE.NS"]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith("bbu:"))).toEqual([]);
    expect(raw()["iss.watchlist"]).toBe('["TCS.NS"]');
    expect(b.p.readRegistry().list.map((x) => x.name)).toEqual(["Me"]);
  });

  it("a damaged profile list falls back to the first profile", async () => {
    raw()["bbprofile.v1"] = "{broken";
    raw()["iss.watchlist"] = '["TCS.NS"]';
    expect((await load()).store.getWatchlist()).toEqual(["TCS.NS"]);
  });
});

describe("asking who is there", () => {
  it("asks on a new visit once there are two profiles, and after a lock", async () => {
    const { p } = await load();
    const id = p.addProfile("Ravi");
    expect(p.mustAsk()).toBe(true);
    p.openProfile(id);
    expect(p.mustAsk()).toBe(false);
    vi.stubGlobal("sessionStorage", new FakeStorage());
    expect(p.mustAsk()).toBe(true);
    p.openProfile(id);
    p.lockProfiles();
    expect(p.mustAsk()).toBe(true);
  });

  it("refuses empty, long and repeated names, and a seventh profile", async () => {
    const { p } = await load();
    expect(() => p.addProfile("  ")).toThrow();
    expect(() => p.addProfile("x".repeat(19))).toThrow();
    expect(() => p.addProfile("me")).toThrow(/TAKEN/);
    for (let i = 2; i <= 6; i++) p.addProfile(`P${i}`);
    expect(() => p.addProfile("P7")).toThrow(/LIMIT/);
  });
});

describe("PIN", () => {
  it("is never stored as typed, and only the right one opens", async () => {
    const { p } = await load();
    await p.setPin("", "4821");
    expect(JSON.stringify(p.readRegistry())).not.toContain("4821");
    expect(await p.tryPin("", "1111")).toBe("WRONG PIN");
    expect(await p.tryPin("", "4821")).toBe("");
    await expect(p.setPin("", "12")).rejects.toThrow();
    await p.setPin("", null);
    expect(p.mustAsk()).toBe(false);
  });

  it("makes the person wait after five wrong tries, even with the right PIN", async () => {
    const { p } = await load();
    await p.setPin("", "4821");
    for (let i = 0; i < 4; i++) expect(await p.tryPin("", "0000")).toBe("WRONG PIN");
    expect(await p.tryPin("", "0000")).toMatch(/WAIT 30/);
    expect(await p.tryPin("", "4821")).toMatch(/WAIT/);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31_000 });
    expect(await p.tryPin("", "4821")).toBe("");
  });
});
