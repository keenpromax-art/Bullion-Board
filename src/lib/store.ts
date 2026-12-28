// Browser persistence — replaces my_watchlist.json, my_portfolio.json,
// my_notes.json, my_watchlist_notes.json, app prefs + OR-key files in special.py.
// Uses localStorage so it works on Vercel (serverless has no local disk).

import type { Note } from "./types";
import { DEFAULT_MODEL, DEFAULT_TARGET_KEY, DEFAULT_TICKER } from "./defaults";
import { normalizeAlerts, type Alert } from "./alerts";
import { userStorage } from "@/lib/profiles";


const K = {
  ticker: "iss.activeTicker",
  watchlist: "iss.watchlist",
  favorites: "iss.favorites",
  portfolio: "iss.portfolio",
  alerts: "iss.alerts",
  notes: "iss.notes",
  orKey: "iss.openrouter.key",
  orModel: "iss.openrouter.model",
  fredKey: "iss.fred.key",
  secContact: "iss.sec.contact",
  macroExtra: "iss.macro.extra",
  explainerModel: "iss.explainer.model",
  captureBrowserKeys: "iss.captureBrowserKeys",
  explainCache: "iss.explain.cache.v1",
  explainTrigger: "iss.explain.trigger",
  explainAI: "iss.explain.ai",
  openingMarket: "iss.opening.market",
  tradePlanEnabled: "iss.tradeplan.enabled",
};

// ---------- Explain cache (LRU, capped ~400 entries / ~400KB) ----------

interface ExplainCacheEntry { ts: number; text: string; def?: boolean }
const EXPLAIN_CACHE_MAX = 400;
const EXPLAIN_CACHE_MAX_BYTES = 400 * 1024;
const EXPLAIN_CACHE_TTL = 24 * 60 * 60 * 1000; // 24h for read: entries

function readExplainCache(): Map<string, ExplainCacheEntry> {
  if (typeof window === "undefined") return new Map();
  try {
    const raw = userStorage.getItem(K.explainCache);
    if (!raw) return new Map();
    const arr = JSON.parse(raw) as [string, ExplainCacheEntry][];
    return new Map(arr);
  } catch { return new Map(); }
}

function writeExplainCache(m: Map<string, ExplainCacheEntry>): void {
  if (typeof window === "undefined") return;
  try {
    // Evict oldest if over cap
    if (m.size > EXPLAIN_CACHE_MAX) {
      const arr = [...m.entries()].sort((a, b) => a[1].ts - b[1].ts);
      while (arr.length > EXPLAIN_CACHE_MAX * 0.8) {
        const [k] = arr.shift()!;
        m.delete(k);
      }
    }
    // Check byte size
    const json = JSON.stringify([...m.entries()]);
    if (json.length > EXPLAIN_CACHE_MAX_BYTES) {
      const arr = [...m.entries()].sort((a, b) => a[1].ts - b[1].ts);
      while (JSON.stringify([...m.entries()]).length > EXPLAIN_CACHE_MAX_BYTES * 0.7) {
        const [k] = arr.shift()!;
        if (k) m.delete(k);
        else break;
      }
    }
    userStorage.setItem(K.explainCache, JSON.stringify([...m.entries()]));
  } catch { /* quota */ }
}

// In-flight dedup
const inFlightExplain = new Map<string, Promise<string>>();

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = userStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, val: unknown): void {
  if (typeof window === "undefined") return;
  try {
    userStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* quota — ignore */
  }
}

export const store = {
  getTicker(): string {
    return read<string>(K.ticker, DEFAULT_TICKER);
  },
  setTicker(t: string): void {
    write(K.ticker, t);
  },
  getWatchlist(): string[] {
    return read<string[]>(K.watchlist, []);
  },
  setWatchlist(w: string[]): void {
    write(K.watchlist, w);
  },
  getFavorites(): string[] {
    const raw = read<string[]>(K.favorites, []);
    // Keep only non-empty strings, de-duped, order-preserved.
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of raw) {
      if (typeof id !== "string" || !id) continue;
      const key = id.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(id);
    }
    return out;
  },
  setFavorites(ids: string[]): void {
    write(K.favorites, ids);
  },
  toggleFavorite(id: string): string[] {
    const key = id.toUpperCase();
    const cur = this.getFavorites();
    const has = cur.some((x) => x.toUpperCase() === key);
    const next = has ? cur.filter((x) => x.toUpperCase() !== key) : [...cur, id];
    write(K.favorites, next);
    return next;
  },
  isFavorite(id: string): boolean {
    const key = id.toUpperCase();
    return this.getFavorites().some((x) => x.toUpperCase() === key);
  },
  getPortfolio(): string[] {
    return read<string[]>(K.portfolio, []);
  },
  setPortfolio(p: string[]): void {
    write(K.portfolio, p);
  },
  getAlerts(): Alert[] {
    return normalizeAlerts(read<unknown>(K.alerts, []));
  },
  setAlerts(a: Alert[]): void {
    write(K.alerts, a);
  },
  getNotes(): Note[] {
    return read<Note[]>(K.notes, []);
  },
  setNotes(n: Note[]): void {
    write(K.notes, n);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("bb:notes"));
  },
  getORKey(): string {
    return read<string>(K.orKey, "");
  },
  setORKey(k: string): void {
    write(K.orKey, k);
  },
  getORModel(fallback = DEFAULT_MODEL): string {
    return read<string>(K.orModel, fallback);
  },
  setORModel(m: string): void {
    write(K.orModel, m);
  },
  getFredKey(): string {
    return read<string>(K.fredKey, "");
  },
  setFredKey(k: string): void {
    write(K.fredKey, k);
  },
  // EDGAR asks for a contact email on every request. A person's address, so
  // it is registered in backup.ts SECRET_KEYS and never echoed to a route.
  getSecContact(): string {
    return read<string>(K.secContact, "");
  },
  setSecContact(c: string): void {
    write(K.secContact, c);
  },
  getMacroExtra(): string[] {
    return read<string[]>(K.macroExtra, []);
  },
  setMacroExtra(ids: string[]): void {
    write(K.macroExtra, ids);
  },
  getExplainerModel(fallback = DEFAULT_MODEL): string {
    return read<string>(K.explainerModel, fallback);
  },
  setExplainerModel(m: string): void {
    write(K.explainerModel, m);
  },
  getCaptureBrowserKeys(): boolean {
    return read<boolean>(K.captureBrowserKeys, true);
  },
  setCaptureBrowserKeys(v: boolean): void {
    write(K.captureBrowserKeys, v);
  },
  // Explain cache
  getExplainCacheEntry(key: string): string | null {
    const m = readExplainCache();
    const e = m.get(key);
    if (!e) return null;
    // Def entries never expire; read: entries TTL 24h
    if (!e.def && Date.now() - e.ts > EXPLAIN_CACHE_TTL) {
      m.delete(key);
      writeExplainCache(m);
      return null;
    }
    // Move to end (most recently used)
    m.delete(key);
    m.set(key, e);
    writeExplainCache(m);
    return e.text;
  },
  setExplainCacheEntry(key: string, text: string, def = false): void {
    const m = readExplainCache();
    m.set(key, { ts: Date.now(), text, def });
    writeExplainCache(m);
  },
  getExplainInFlight(key: string): Promise<string> | undefined {
    return inFlightExplain.get(key);
  },
  setExplainInFlight(key: string, p: Promise<string>): void {
    inFlightExplain.set(key, p);
    p.finally(() => inFlightExplain.delete(key));
  },
  clearExplainCache(): void {
    if (typeof window === "undefined") return;
    try { userStorage.removeItem(K.explainCache); } catch { /* noop */ }
  },
  getExplainCacheSize(): number {
    return readExplainCache().size;
  },
  getExplainTrigger(): "hover+click" | "click" | "off" {
    return read<"hover+click" | "click" | "off">(K.explainTrigger, "click");
  },
  setExplainTrigger(v: "hover+click" | "click" | "off"): void {
    write(K.explainTrigger, v);
  },
  getExplainAI(): boolean {
    return read<boolean>(K.explainAI, true);
  },
  setExplainAI(v: boolean): void {
    write(K.explainAI, v);
  },
  // Which market the opening desk is read for. One key, both surfaces: the
  // standalone page and the workspace panel must never disagree about it.
  getOpeningMarket(): string {
    return read<string>(K.openingMarket, DEFAULT_TARGET_KEY);
  },
  setOpeningMarket(k: string): void {
    write(K.openingMarket, k);
  },
  // Show the per-desk trade-plan panel ("what to trade and when to take profit"
  // / "how to read this"). Off hides every DeskPlanPanel on every surface.
  getTradePlanEnabled(): boolean {
    return read<boolean>(K.tradePlanEnabled, true);
  },
  setTradePlanEnabled(v: boolean): void {
    write(K.tradePlanEnabled, v);
  },
};

/** The reader's FRED key travels in a header, never in an address that gets logged. */
export const fredHeaders = (): Record<string, string> => {
  const k = store.getFredKey();
  return k ? { "x-fred-key": k } : {};
};
