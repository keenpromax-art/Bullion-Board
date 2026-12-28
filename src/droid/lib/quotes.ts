// Bullion Droid — data hooks over the EXISTING /api surface (no new endpoints).
// Convention: parallel legs, fail-open, memoized derivatives, "—" on NaN.

"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fredHeaders } from "@/lib/store";
import type { Quote } from "@/lib/types";
import type { HistResp } from "./types";
import { droidStore } from "./droidStore";

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  /** unix ms of last successful load — drives "UPDATED 12S AGO" copy */
  ts: number;
}

// ---------- shared cache ----------
// In memory only, for this visit. Going back to a screen paints what it last
// showed, with the time that data was really loaded, and refreshes behind it.

const KEEP_MS = 10 * 60_000; // older than this is not worth showing, even for a moment
const FRESH_MS = 8_000; // newer than this is not worth asking for again
const MAX_ENTRIES = 150;
const store = new Map<string, { data: unknown; ts: number }>();
const inflight = new Map<string, Promise<unknown>>();

function peek<T>(key: string): { data: T; ts: number } | null {
  const hit = store.get(key);
  return hit && Date.now() - hit.ts < KEEP_MS ? (hit as { data: T; ts: number }) : null;
}

/** With the reader's FRED key an FI answer holds FRED data, which its terms do not let us keep. */
const holdsFred = (url: string) => url.startsWith("/api/fi/") && "x-fred-key" in fredHeaders();

function keep(key: string, data: unknown): void {
  store.delete(key);
  store.set(key, { data, ts: Date.now() });
  if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value as string);
}

/** GET through the cache. Two screens asking for one URL share one request. */
function load<T>(url: string): Promise<T> {
  const running = inflight.get(url);
  if (running) return running as Promise<T>;
  const p = json<T>(url)
    .then((data) => {
      if (!holdsFred(url)) keep(url, data);
      return data;
    })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

interface Source<T> {
  key: string;
  fetch: () => Promise<T>;
  cached: () => { data: T; ts: number } | null;
}

interface Snap<T> { key: string; data: T | null; ts: number; loading: boolean; error: string | null }

function useAsync<T>(src: Source<T>, pollMs = 0, enabled = true): AsyncState<T> {
  const seed = (): Snap<T> => {
    const hit = enabled ? src.cached() : null;
    return { key: src.key, data: hit?.data ?? null, ts: hit?.ts ?? 0, loading: true, error: null };
  };
  const [snap, setSnap] = useState<Snap<T>>(seed);
  const [tick, setTick] = useState(0);
  const srcRef = useRef(src);
  srcRef.current = src;
  const seenTick = useRef(0);
  // A new key never shows the old key's numbers, not even for one frame.
  const cur = snap.key === src.key ? snap : seed();

  const refresh = useCallback(() => {
    setSnap((s) => ({ ...s, loading: true }));
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const key = src.key;
    const asked = tick !== seenTick.current;
    seenTick.current = tick;
    const hit = srcRef.current.cached();
    if (!asked && hit && Date.now() - hit.ts < FRESH_MS) {
      setSnap({ key, data: hit.data, ts: hit.ts, loading: false, error: null });
      return;
    }
    let cancel = false;
    srcRef.current.fetch().then(
      (data) => {
        if (!cancel) setSnap({ key, data, ts: Date.now(), loading: false, error: null });
      },
      (e: unknown) => {
        if (cancel) return;
        const error = e instanceof Error ? e.message || "TAPE OFF" : "TAPE OFF";
        setSnap((s) => {
          const base = s.key === key ? s : { data: hit?.data ?? null, ts: hit?.ts ?? 0 };
          return { key, data: base.data, ts: base.ts, loading: false, error };
        });
      }
    );
    return () => {
      cancel = true;
    };
  }, [src.key, tick, enabled]);

  useEffect(() => {
    if (!pollMs) return;
    const onVis = () => {
      if (document.visibilityState === "visible") setTick((t) => t + 1);
    };
    // Only tick while the tab is actually on screen. A background interval
    // still spends the user's battery and, for news, still spends an upstream
    // request per tick for a screen nobody is looking at.
    const id = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setTick((t) => t + 1);
    }, pollMs);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pollMs]);

  return { data: cur.data, loading: cur.loading, error: cur.error, refresh, ts: cur.ts };
}

const urlSource = <T>(url: string): Source<T> => ({ key: url, fetch: () => load<T>(url), cached: () => peek<T>(url) });

export function pollMs(): number {
  if (typeof window === "undefined") return 0;
  const lite = droidStore.isLite();
  const prefs = droidStore.getPrefs();
  return lite ? 60_000 : Math.max(10, prefs.refreshSec || 15) * 1000;
}

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store", headers: url.startsWith("/api/fi/") ? fredHeaders() : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.error) {
    throw new Error(String(j?.error ?? `${r.status} TAPE OFF`));
  }
  return j as T;
}

// ---------- quote ----------

const BATCH = 40; // the route takes no more at once

const quoteUrl = (s: string) => `/api/quote?symbol=${encodeURIComponent(s)}`;

export function useQuotes(symbols: string[]): AsyncState<Record<string, Quote>> {
  const source: Source<Record<string, Quote>> = {
    key: `quotes:${symbols.join(",")}`,
    // Each symbol is cached alone, so a stock opened from a list has its price at once.
    cached: () => {
      const out: Record<string, Quote> = {};
      let ts = Infinity;
      for (const s of symbols) {
        const hit = peek<Quote>(quoteUrl(s));
        if (!hit) return null;
        out[s] = hit.data;
        ts = Math.min(ts, hit.ts);
      }
      return symbols.length ? { data: out, ts } : null;
    },
    fetch: async () => {
      const out: Record<string, Quote> = {};
      const chunks: string[][] = [];
      for (let i = 0; i < symbols.length; i += BATCH) chunks.push(symbols.slice(i, i + BATCH));
      // One request for the list, not one per stock: a phone radio pays for each.
      const done = await Promise.allSettled(
        chunks.map(async (part) => {
          const { quotes } = await load<{ quotes: Record<string, Quote> }>(`/api/quote?symbols=${part.map(encodeURIComponent).join(",")}`);
          for (const s of part) {
            if (!quotes[s]) continue;
            out[s] = quotes[s];
            keep(quoteUrl(s), quotes[s]);
          }
        })
      );
      if (!Object.keys(out).length && done.some((r) => r.status === "rejected")) throw new Error("QUOTE TAPE OFF — RETRY");
      return out;
    },
  };
  return useAsync(source, symbols.length ? pollMs() : 0);
}

// ---------- history / chart ----------

export interface RangeSpec {
  label: string;
  range: string;
  interval: string;
}

export const RANGES: RangeSpec[] = [
  { label: "1D", range: "1d", interval: "5m" },
  { label: "1W", range: "5d", interval: "15m" },
  { label: "1M", range: "1mo", interval: "1d" },
  { label: "6M", range: "6mo", interval: "1d" },
  { label: "1Y", range: "1y", interval: "1d" },
  { label: "5Y", range: "5y", interval: "1wk" },
];

export function useHistory(
  symbol: string | null,
  range = "6mo",
  interval = "1d"
): AsyncState<HistResp> {
  return useAsync(
    urlSource<HistResp>(`/api/history?symbol=${encodeURIComponent(symbol || "")}&range=${range}&interval=${interval}`)
  );
}

// ---------- company profile (security page stats) ----------

export interface CompanyProfile {
  name?: string;
  exchange?: string;
  currency?: string;
  sector?: string;
  industry?: string;
  summary?: string;
  price?: {
    px?: number | null; prevClose?: number | null; open?: number | null;
    high?: number | null; low?: number | null; hi52?: number | null; lo52?: number | null;
    ma50?: number | null; ma200?: number | null; vol?: number | null; avgVol?: number | null;
    beta?: number | null;
  };
  valuation?: {
    mktCap?: number | null; ev?: number | null; trailPE?: number | null; fwdPE?: number | null;
    peg?: number | null; pb?: number | null; ps?: number | null; evEbitda?: number | null;
    trailEps?: number | null; fwdEps?: number | null; book?: number | null;
  };
  dividends?: { rate?: number | null; yield?: number | null; payout?: number | null; exDiv?: number | null };
  events?: { earnDate?: number | null };
  financials?: {
    revenue?: number | null; gross?: number | null; ebitda?: number | null; net?: number | null;
    ocf?: number | null; fcf?: number | null; cash?: number | null; debt?: number | null;
    revGrowth?: number | null; earnGrowth?: number | null;
  };
  margins?: { gross?: number | null; oper?: number | null; net?: number | null; ebitda?: number | null; roe?: number | null; roa?: number | null };
  holders?: { sharesOut?: number | null; float?: number | null; shortRatio?: number | null; insider?: number | null; instit?: number | null };
}

export interface CompanyResp {
  symbol: string;
  quote: Quote | null;
  profile: CompanyProfile | null;
  partial?: boolean;
  errors?: { quote?: string | null; history?: string | null; profile?: string | null };
  derived?: {
    offHighPct?: number | null; offLowPct?: number | null; avgVol20?: number | null;
    yieldPct?: number | null; mktCap?: number | null; trailPE?: number | null; fwdPE?: number | null;
  };
  links?: { screener?: string | null; tradingview?: string | null; yahoo?: string | null };
}

export function useCompany(symbol: string | null): AsyncState<CompanyResp> {
  return useAsync(urlSource<CompanyResp>(`/api/company?symbol=${encodeURIComponent(symbol || "")}`));
}

// ---------- generic GET with JSON body ----------

export function useApi<T>(path: string, enabled = true): AsyncState<T> {
  // Disabled legs never ask: loading stays true, data stays null, and the
  // section renders its skeleton without burning a request.
  return useAsync(urlSource<T>(path), 0, enabled);
}

/**
 * A GET that re-fetches on an interval. Use for anything the user reads as a
 * live wire rather than a snapshot — news in particular. `useApi` fires once
 * and never again, which is right for reference data and wrong for a headline
 * feed: a droid home left open overnight would still be showing this morning's
 * tape.
 */
export function useApiPoll<T>(path: string, pollMs = 60_000, enabled = true): AsyncState<T> {
  return useAsync(urlSource<T>(path), enabled ? pollMs : 0, enabled);
}

// ---------- responsive / lifecycle hooks ----------

export function useIsTablet(): boolean {
  return useMedia("(min-width: 768px)");
}

export function useIsDesktop(): boolean {
  return useMedia("(min-width: 1200px)");
}

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (on: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", on);
      return () => mq.removeEventListener("change", on);
    },
    [query]
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

const never = () => () => undefined;

/** False while the server's HTML is being matched, true from the first frame of
 *  every later screen, so saved lists do not blink in on each visit. */
export function useMounted(): boolean {
  return useSyncExternalStore(never, () => true, () => false);
}
