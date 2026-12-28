"use client";

// Loads the event calendar's four feeds in parallel. Each may fail alone: the
// rest still show, and the failed one is named in `legs`. Shared by the desk,
// the Droid screen and the monitors.

import { useCallback, useEffect, useState } from "react";
import { ipoEvents, macroEvents, mergeEvents, type CalendarLeg, type CalendarPayload, type CalEvent } from "./calendar";
import { heldSymbols } from "./portfolio";
import { fredFetch } from "./fredClient";
import { store } from "./store";

export interface CalendarState { events: CalEvent[]; legs: CalendarLeg[]; loading: boolean; reload: () => void }

async function get(url: string): Promise<any> {
  const r = await fetch(url, { cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error ?? `HTTP ${r.status}`);
  return j;
}

/** Equities only: indices, futures and crosses have no company calendar. */
export const isCompany = (s: string) => !/[\^=]/.test(s) && !/-USD$/.test(s) && !s.startsWith("MF:");

export function mySymbols(): { watch: string[]; held: string[] } {
  return { watch: store.getWatchlist().filter(isCompany), held: heldSymbols().filter(isCompany) };
}

export function useCalendar(symbols: string[], full = true): CalendarState {
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [legs, setLegs] = useState<CalendarLeg[]>([]);
  const [loading, setLoading] = useState(true);
  const [n, setN] = useState(0);
  const key = [...new Set(symbols)].sort().join(",");

  useEffect(() => {
    let alive = true;
    const stop = new AbortController();
    setLoading(true);
    const ev: CalEvent[] = [], lg: CalendarLeg[] = [];
    const leg = async (source: string, fn: () => Promise<CalEvent[]>) => {
      try {
        const rows = await fn();
        ev.push(...rows);
        lg.push({ source, ok: true, count: rows.length });
      } catch (e) {
        lg.push({ source, ok: false, count: 0, note: e instanceof Error ? e.message : "FAILED" });
      }
      // Show each feed as it lands instead of waiting for the slowest.
      if (alive) { setEvents(mergeEvents(ev)); setLegs([...lg]); }
    };
    const jobs = [
      get(`/api/calendar?symbols=${encodeURIComponent(key)}`)
        .then((c: CalendarPayload) => { ev.push(...c.events); lg.push(...c.legs); if (alive) { setEvents(mergeEvents(ev)); setLegs([...lg]); } })
        .catch((e) => { lg.push({ source: "NSE, RBI AND COMPANY DATES", ok: false, count: 0, note: e instanceof Error ? e.message : "FAILED" }); if (alive) setLegs([...lg]); }),
    ];
    if (full) {
      jobs.push(leg("SCREENER.IN IPO BOARD", async () => {
        const b = (await get("/api/nb/ipo"))?.boards?.upcoming;
        if (b?.error) throw new Error(b.error);
        return ipoEvents(b);
      }));
      jobs.push(leg("FRED MACRO RELEASES", async () => {
        return macroEvents((await fredFetch("/api/macro/calendar", { signal: stop.signal })).upcoming ?? []);
      }));
    }
    Promise.all(jobs).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; stop.abort(); };
  }, [key, full, n]);

  return { events, legs, loading, reload: useCallback(() => setN((x) => x + 1), []) };
}
