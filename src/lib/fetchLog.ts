// Wraps window.fetch once, on every screen, so exports can say when each source
// last answered. The source list itself is in provenance.ts.

import { sendSignal } from "./signals";
import { userStorage } from "@/lib/profiles";

export interface FetchStamp {
  /** Last 2xx answer, ms epoch. 0 = never on this device. */
  ok: number;
  /** Last failure, ms epoch. 0 = never. */
  fail: number;
  /** Status of the latest failure (0 = network error). */
  status: number;
}

const LOG_KEY = "bb.fetchlog.v1";
let log: Record<string, FetchStamp> | null = null;
let flush: ReturnType<typeof setTimeout> | null = null;

function readDisk(): Record<string, FetchStamp> {
  try {
    const raw = JSON.parse(userStorage.getItem(LOG_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** Panels can run in iframes that share the key, so disk and memory merge. */
export function readFetchLog(): Record<string, FetchStamp> {
  if (typeof window === "undefined") return {};
  const mem = (log ??= {});
  for (const [k, v] of Object.entries(readDisk())) {
    const mine = mem[k];
    if (!mine) mem[k] = v;
    else {
      if (v.fail > mine.fail) mine.status = v.status;
      mine.ok = Math.max(mine.ok, v.ok);
      mine.fail = Math.max(mine.fail, v.fail);
    }
  }
  return mem;
}

/** Keys are pathnames only: query strings can hold tickers and API keys. */
function stamp(path: string, status: number): void {
  const mem = (log ??= {});
  const cur = (mem[path] ??= { ok: 0, fail: 0, status: 0 });
  if (status >= 200 && status < 300) cur.ok = Date.now();
  else { cur.fail = Date.now(); cur.status = status; }
  flush ??= setTimeout(() => {
    flush = null;
    try { userStorage.setItem(LOG_KEY, JSON.stringify(readFetchLog())); } catch { /* quota: memory only */ }
  }, 1500);
}

/** Wrap window.fetch once so every /api call is stamped. */
export function installFetchLog(): void {
  if (typeof window === "undefined") return;
  const w = window as Window & { __bbFetchLog?: boolean };
  if (w.__bbFetchLog) return;
  w.__bbFetchLog = true;
  const orig = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let path = "";
    try {
      const u = new URL(raw, location.href);
      if (u.origin === location.origin && u.pathname.startsWith("/api/")) path = u.pathname;
    } catch { /* unparseable URL: let fetch report it */ }
    if (!path) return orig(input, init);
    try {
      const r = await orig(input, init);
      stamp(path, r.status);
      if (r.status >= 500) sendSignal({ kind: "api", name: path, value: r.status });
      return r;
    } catch (e) {
      // An abort is the reader moving on, not the source failing.
      if (!(e instanceof DOMException && e.name === "AbortError")) stamp(path, 0);
      throw e;
    }
  };
}
