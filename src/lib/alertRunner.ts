// Runs the alert engine in the browser while Bullion Board is open: fetches
// what the armed alerts need, logs what fired, raises a notification. Nothing
// about an alert leaves the device except the ticker in the data request.

import { alertState, alertTitle, evaluate, KIND_SPEC, ruleText, type Alert, type AlertData, type AlertLogRow } from "./alerts";
import { istToday, nextEvent, type CalendarPayload } from "./calendar";
import { store } from "./store";
import { profileId, userStorage } from "@/lib/profiles";

const LOG_KEY = "iss.alertlog.v1";
export const ALERT_EVENT = "bb:alerts";
export const POLL_MS = 60_000;

export function readAlertLog(): AlertLogRow[] {
  try {
    const r = JSON.parse(userStorage.getItem(LOG_KEY) ?? "[]");
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}

export function clearAlertLog(): void {
  try { userStorage.removeItem(LOG_KEY); } catch { /* blocked storage */ }
  window.dispatchEvent(new Event(ALERT_EVENT));
}

/** What the last pass saw, for the desk's "WHY NOT" column. */
export interface RunReport { at: number; gaps: Record<number, string> }
let report: RunReport = { at: 0, gaps: {} };
export const lastRun = (): RunReport => report;

const memo = new Map<string, { ts: number; v: unknown }>();
async function getJson<T>(url: string, ttl: number): Promise<T | null> {
  const hit = memo.get(url);
  if (hit && Date.now() - hit.ts < ttl) return hit.v as T;
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) return null;
    const v = (await r.json()) as T;
    memo.set(url, { ts: Date.now(), v });
    return v;
  } catch {
    return null;
  }
}

async function eachLimit<T>(arr: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, arr.length) }, async () => { while (i < arr.length) await fn(arr[i++]); }));
}

export const YIELD_IDS: Record<string, string> = {
  IN_10Y: "INDIA 10Y (RBI AUCTION CUT-OFF)", IN_1Y: "INDIA 364-DAY BILL", CALL: "INDIA CALL RATE",
  US_2Y: "US 2Y TREASURY", US_10Y: "US 10Y TREASURY", SOFR: "SOFR",
};

async function notify(title: string, body: string, tag: string): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    // Android Chrome only allows notifications through the service worker.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag });
    else new Notification(title, { body, tag });
  } catch { /* the log still has it */ }
}

// ---------- checks with the app closed ----------
// A service worker cannot read localStorage, so price and day-move alerts are
// copied into Cache Storage for public/sw.js, which leaves its hits there too.

const BG_CACHE = "bb-alerts", BG_LIST = "/__alerts/list", BG_HITS = "/__alerts/hits", BG_SYNC = "alerts-check";

async function takeBackgroundHits(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const c = await caches.open(BG_CACHE), r = await c.match(BG_HITS);
    if (!r) return;
    const all: Array<{ id: number; who?: string; detail: string; ts: number }> = await r.json();
    // Hits for another profile wait until that person opens the app.
    const mine = (h: { who?: string }) => (h.who ?? "") === profileId();
    const hits = all.filter(mine), rest = all.filter((h) => !mine(h));
    if (!hits.length) return;
    if (rest.length) await c.put(BG_HITS, new Response(JSON.stringify(rest)));
    else await c.delete(BG_HITS);
    const log: AlertLogRow[] = [];
    store.setAlerts(store.getAlerts().map((a) => {
      const h = hits.find((x) => x.id === a.id);
      if (!h || a.triggered) return a;
      log.push({ id: `${a.id}-${h.ts}`, alertId: a.id, symbol: a.symbol, rule: ruleText(a), detail: h.detail, ts: h.ts });
      return { ...a, lastHit: h.ts, triggered: !a.repeat };
    }));
    if (log.length) writeLog(log);
  } catch { /* storage blocked: the open app still checks */ }
}

async function mirrorForBackground(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const today = istToday();
    const list = store.getAlerts().filter((a) => KIND_SPEC[a.kind].needs === "quote" && alertState(a, today) === "ARMED"
      && !(a.lastHit && istToday(a.lastHit) === today))
      .map((a) => ({ id: a.id, who: profileId(), symbol: a.symbol, kind: a.kind, value: a.value, expires: a.expires ?? null, title: alertTitle(a) }));
    await (await caches.open(BG_CACHE)).put(BG_LIST, new Response(JSON.stringify(list)));
    if (!list.length || Notification.permission !== "granted") return;
    const reg: any = await navigator.serviceWorker?.getRegistration();
    // Installed Chrome on Android only. The browser picks the real times.
    await reg?.periodicSync?.register(BG_SYNC, { minInterval: 12 * 3600_000 });
  } catch { /* unsupported or refused */ }
}

function writeLog(rows: AlertLogRow[]): void {
  try { userStorage.setItem(LOG_KEY, JSON.stringify([...rows, ...readAlertLog()].slice(0, 500))); } catch { /* quota */ }
}

let running = false;

/** One pass over the armed alerts. Returns how many fired. */
export async function runAlerts(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    await takeBackgroundHits();
    const today = istToday();
    const armed = store.getAlerts().filter((a) =>
      alertState(a, today) === "ARMED" && !(a.repeat && a.kind !== "announce" && a.lastHit && istToday(a.lastHit) === today));
    const gaps: Record<number, string> = {};
    if (armed.length) {
      const need = (k: string) => [...new Set(armed.filter((a) => KIND_SPEC[a.kind].needs === k).map((a) => a.symbol))];
      const data: Record<string, AlertData> = {};
      const at = (s: string) => (data[s] ??= {});
      const cal = need("calendar"), ann = need("announce");
      await Promise.all([
        eachLimit(need("quote"), 6, async (s) => {
          const q = await getJson<any>(`/api/quote?symbol=${encodeURIComponent(s)}`, 30_000);
          // A price found for another ticker must never fire this alert.
          if (q?.regularMarketPrice > 0 && !q.resolvedFrom) at(s).quote = { price: q.regularMarketPrice, pct: q.regularMarketChangePercent ?? 0 };
        }),
        eachLimit(need("bars"), 4, async (s) => {
          const h = await getJson<any>(`/api/history?symbol=${encodeURIComponent(s)}&range=2y&interval=1d`, 5 * 60_000);
          if (h?.bars?.length && !h.resolvedFrom) at(s).bars = h.bars;
        }),
        cal.length && getJson<CalendarPayload>(`/api/calendar?symbols=${encodeURIComponent(cal.join(","))}`, 3600_000).then((c) => {
          const ex = (c?.events ?? []).filter((e) => e.kind === "EXDIV" || e.kind === "SPLIT");
          for (const s of cal) { const e = nextEvent(ex, s, today); if (e) at(s).exDate = { date: e.date, detail: e.detail }; }
        }),
        ann.length && getJson<any>(`/api/announcements?symbols=${encodeURIComponent(ann.join(","))}&limit=500`, 3 * 60_000).then((r) => {
          if (r?.rows) for (const s of ann) at(s).announcements = r.rows.filter((x: any) => x.symbol === s);
        }),
        need("yield").length && getJson<any>("/api/fi/overview", 30 * 60_000).then((r) => {
          for (const y of r?.data?.rates ?? []) if (typeof y?.value === "number" && YIELD_IDS[y.id]) at(y.id).yieldNow = { label: YIELD_IDS[y.id], value: y.value * 100, date: y.observedAt };
        }),
      ]);

      const fired = new Map<number, string>();
      const bases = new Map<number, number>();
      for (const a of armed) {
        const v = evaluate(a, data[a.symbol] ?? {}, today);
        if (v.hit) fired.set(a.id, v.detail);
        else if (v.gap) gaps[a.id] = v.gap;
        const y = data[a.symbol]?.yieldNow;
        if (a.kind === "yield" && (a.base === undefined || a.base === null) && y) bases.set(a.id, y.value);
      }
      if (fired.size || bases.size) {
        const now = Date.now();
        const log: AlertLogRow[] = [];
        // Re-read: the reader may have edited the list while data was loading.
        store.setAlerts(store.getAlerts().map((a): Alert => {
          const detail = fired.get(a.id);
          if (detail === undefined) return bases.has(a.id) ? { ...a, base: bases.get(a.id) } : a;
          log.push({ id: `${a.id}-${now}`, alertId: a.id, symbol: a.symbol, rule: ruleText(a), detail, ts: now });
          void notify(alertTitle(a), detail, `bb-alert-${a.id}`);
          // A repeating yield alert measures its next move from here.
          const base = a.kind === "yield" ? data[a.symbol]?.yieldNow?.value ?? a.base : a.base;
          return { ...a, base, lastHit: now, triggered: !a.repeat };
        }));
        if (log.length) writeLog(log);
      }
      report = { at: Date.now(), gaps };
      window.dispatchEvent(new Event(ALERT_EVENT));
      return fired.size;
    }
    report = { at: Date.now(), gaps };
    return 0;
  } finally {
    void mirrorForBackground();
    running = false;
  }
}

/**
 * Start polling in exactly one tab. A web lock picks it: the next tab takes
 * over when that one closes. Embedded panels never run their own copy.
 */
export function startAlertRunner(): () => void {
  if (typeof window === "undefined" || window.top !== window) return () => undefined;
  const stop = new AbortController();
  const loop = () => new Promise<void>((done) => {
    void runAlerts();
    const t = setInterval(() => void runAlerts(), POLL_MS);
    const onWake = () => { if (document.visibilityState === "visible" && Date.now() - report.at > POLL_MS) void runAlerts(); };
    document.addEventListener("visibilitychange", onWake);
    stop.signal.addEventListener("abort", () => { clearInterval(t); document.removeEventListener("visibilitychange", onWake); done(); });
  });
  if (navigator.locks) navigator.locks.request("bb-alert-runner", { signal: stop.signal }, loop).catch(() => undefined);
  else void loop();
  return () => stop.abort();
}
