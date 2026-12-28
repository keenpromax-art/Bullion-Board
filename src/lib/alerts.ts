// Alerts v2: one condition engine for the terminal and Droid. Everything here
// is pure; alertRunner.ts fetches the data, stores results and notifies.

import { rsi, sma } from "./indicators";

export const ALERT_KINDS = [
  "above", "below", "pct_up", "pct_down", "volume", "rsi_up", "rsi_down",
  "ma_up", "ma_down", "hi52", "lo52", "exdate", "announce", "yield",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export interface Alert {
  id: number;
  /** Security, or for a yield alert the rate id ("US_10Y"). */
  symbol: string;
  kind: AlertKind;
  /** Price, percent, multiple, RSI level, days or basis points, by kind. */
  value: number;
  /** Lookback for RSI and moving averages. */
  period?: number;
  /** Optional word an announcement must contain. */
  text?: string;
  active: boolean;
  triggered: boolean;
  /** Stay armed after firing. Fires at most once a day. */
  repeat?: boolean;
  created: string;
  /** Last day the alert may fire, YYYY-MM-DD. */
  expires?: string | null;
  snoozeUntil?: number;
  /** Yield when the alert was first checked, in percent. */
  base?: number | null;
  /** Time of the last fire, unix ms. */
  lastHit?: number;
}

export interface AlertLogRow { id: string; alertId: number; symbol: string; rule: string; detail: string; ts: number }

interface KindSpec { label: string; unit: string; hint: string; def: number; period?: number; needs: "quote" | "bars" | "calendar" | "announce" | "yield"; noValue?: boolean }

export const KIND_SPEC: Record<AlertKind, KindSpec> = {
  above: { label: "PRICE AT OR ABOVE", unit: "₹", hint: "TRIGGER PRICE", def: NaN, needs: "quote" },
  below: { label: "PRICE AT OR BELOW", unit: "₹", hint: "TRIGGER PRICE", def: NaN, needs: "quote" },
  pct_up: { label: "UP ON THE DAY", unit: "%", hint: "PERCENT", def: 3, needs: "quote" },
  pct_down: { label: "DOWN ON THE DAY", unit: "%", hint: "PERCENT", def: 3, needs: "quote" },
  volume: { label: "VOLUME VS 20-DAY AVG", unit: "×", hint: "MULTIPLE", def: 2, needs: "bars" },
  rsi_up: { label: "RSI CROSSES ABOVE", unit: "", hint: "RSI LEVEL", def: 70, period: 14, needs: "bars" },
  rsi_down: { label: "RSI CROSSES BELOW", unit: "", hint: "RSI LEVEL", def: 30, period: 14, needs: "bars" },
  ma_up: { label: "PRICE CROSSES ABOVE SMA", unit: "", hint: "", def: 0, period: 50, needs: "bars", noValue: true },
  ma_down: { label: "PRICE CROSSES BELOW SMA", unit: "", hint: "", def: 0, period: 50, needs: "bars", noValue: true },
  hi52: { label: "NEW 52-WEEK HIGH", unit: "", hint: "", def: 0, needs: "bars", noValue: true },
  lo52: { label: "NEW 52-WEEK LOW", unit: "", hint: "", def: 0, needs: "bars", noValue: true },
  exdate: { label: "EX-DATE WITHIN DAYS", unit: "D", hint: "DAYS", def: 5, needs: "calendar" },
  announce: { label: "NEW NSE ANNOUNCEMENT", unit: "", hint: "", def: 0, needs: "announce", noValue: true },
  yield: { label: "BOND YIELD MOVES BY", unit: "BP", hint: "BASIS POINTS", def: 10, needs: "yield" },
};

/** Reads both shapes: v1 rows were { cond: "above" | "below", price }. */
export function normalizeAlerts(raw: unknown): Alert[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r, i) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Partial<Alert> & { cond?: string; price?: number };
    const kind = o.kind ?? o.cond;
    const value = o.value ?? o.price ?? 0;
    if (!o.symbol || !ALERT_KINDS.includes(kind as AlertKind) || !isFinite(value)) return [];
    const { cond: _c, price: _p, ...rest } = o;
    return [{ ...rest, id: typeof o.id === "number" ? o.id : i + 1, symbol: o.symbol, kind: kind as AlertKind, value, active: o.active !== false, triggered: !!o.triggered, created: o.created ?? new Date(0).toISOString() }];
  });
}

export function newAlert(list: Alert[], a: Pick<Alert, "symbol" | "kind" | "value"> & Partial<Alert>): Alert {
  return { active: true, triggered: false, created: new Date().toISOString(), ...a, id: list.reduce((m, x) => Math.max(m, x.id), 0) + 1 };
}

/** What an entry form holds: raw text, shared by the desk and the Droid sheet. */
export interface AlertDraft { symbol: string; kind: AlertKind; value: string; period: string; text: string; days: string; repeat: boolean }

/** The alert, or the reason it cannot be set. */
export function fromDraft(list: Alert[], d: AlertDraft, now = Date.now()): Alert | string {
  const spec = KIND_SPEC[d.kind];
  const v = spec.noValue ? 0 : Number(d.value.replace(/,/g, ""));
  const p = spec.period ? Math.round(Number(d.period)) : undefined;
  const keep = d.days.trim() ? Math.round(Number(d.days)) : 0;
  if (!d.symbol) return "ENTER A SECURITY";
  if (!spec.noValue && (!d.value.trim() || !(v > 0))) return `ENTER ${spec.hint}`;
  if ((d.kind === "rsi_up" || d.kind === "rsi_down") && v >= 100) return "RSI RUNS FROM 0 TO 100";
  if (p !== undefined && !(p >= 2 && p <= 250)) return "PERIOD RUNS FROM 2 TO 250 DAYS";
  if (!(keep >= 0)) return "EXPIRY IS A NUMBER OF DAYS";
  return newAlert(list, {
    symbol: d.symbol, kind: d.kind, value: v, period: p, repeat: d.repeat,
    text: d.kind === "announce" ? d.text.trim() || undefined : undefined,
    expires: keep ? new Date(now + keep * 86_400_000 + 5.5 * 3600_000).toISOString().slice(0, 10) : null,
  });
}

const short = (s: string) => s.replace(/\.(NS|BO)$/, "");
const n2 = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** "₹" only fits Indian listings; other prices print bare. */
const money = (a: Alert, v: number) => `${/\.(NS|BO)$/.test(a.symbol) ? "₹" : ""}${n2(v)}`;

export function ruleText(a: Alert): string {
  const s = KIND_SPEC[a.kind];
  if (a.kind === "above" || a.kind === "below") return `${s.label} ${money(a, a.value)}`;
  if (a.kind === "volume") return `VOLUME ${n2(a.value)}× 20-DAY AVG`;
  if (a.kind === "rsi_up" || a.kind === "rsi_down") return `RSI ${a.period ?? 14} CROSSES ${a.kind === "rsi_up" ? "ABOVE" : "BELOW"} ${a.value}`;
  if (a.kind === "ma_up" || a.kind === "ma_down") return `PRICE CROSSES ${a.kind === "ma_up" ? "ABOVE" : "BELOW"} SMA ${a.period ?? 50}`;
  if (a.kind === "exdate") return `EX-DATE WITHIN ${a.value} DAYS`;
  if (a.kind === "announce") return a.text ? `ANNOUNCEMENT WITH "${a.text.toUpperCase()}"` : s.label;
  if (a.kind === "yield") return `YIELD MOVES ${a.value} BP`;
  if (s.noValue) return s.label;
  return `${a.kind === "pct_up" ? "UP" : "DOWN"} ${n2(a.value)}% ON THE DAY`;
}

export type AlertState = "ARMED" | "SNOOZED" | "EXPIRED" | "HIT" | "OFF";

export function alertState(a: Alert, today: string, now = Date.now()): AlertState {
  if (a.triggered) return "HIT";
  if (!a.active) return "OFF";
  if (a.expires && a.expires < today) return "EXPIRED";
  if (a.snoozeUntil && a.snoozeUntil > now) return "SNOOZED";
  return "ARMED";
}

export interface AlertBar { date: string; high: number; low: number; close: number; volume: number }
export interface AlertData {
  quote?: { price: number; pct: number };
  /** Daily bars, oldest first, two years for the 52-week tests. */
  bars?: AlertBar[];
  exDate?: { date: string; detail: string };
  announcements?: Array<{ ts: number; subject: string; text: string }>;
  /** Percent. */
  yieldNow?: { label: string; value: number; date: string };
}

export type Verdict = { hit: true; detail: string } | { hit: false; gap?: string };

/**
 * Test one alert. Crossings look at every bar since the alert was set, or last
 * fired, so a cross while the app was closed is still found on the next open.
 */
export function evaluate(a: Alert, d: AlertData, today: string): Verdict {
  const gap = (g: string): Verdict => ({ hit: false, gap: g });
  const no: Verdict = { hit: false };
  // India's date: before 05:30 the UTC one is still yesterday.
  const since = new Date((a.lastHit ?? (Date.parse(a.created) || 0)) + 5.5 * 3600_000).toISOString().slice(0, 10);

  switch (a.kind) {
    case "above": case "below": case "pct_up": case "pct_down": {
      const q = d.quote;
      if (!q || !(q.price > 0)) return gap("NO QUOTE");
      const on = a.kind === "above" ? q.price >= a.value : a.kind === "below" ? q.price <= a.value
        : a.kind === "pct_up" ? q.pct >= a.value : q.pct <= -a.value;
      return on ? { hit: true, detail: `LAST ${money(a, q.price)} · ${q.pct >= 0 ? "+" : ""}${q.pct.toFixed(2)}%` } : no;
    }
    case "exdate": {
      if (!d.exDate) return gap("NO EX-DATE PUBLISHED");
      const left = Math.round((Date.parse(d.exDate.date) - Date.parse(today)) / 86_400_000);
      return left >= 0 && left <= a.value ? { hit: true, detail: `EX-DATE ${d.exDate.date}${d.exDate.detail ? ` · ${d.exDate.detail}` : ""}` } : no;
    }
    case "announce": {
      if (!d.announcements) return gap("NO FEED");
      const from = a.lastHit ?? Date.parse(a.created);
      const word = a.text?.trim().toLowerCase();
      const hit = d.announcements.find((x) => x.ts > from && (!word || `${x.subject} ${x.text}`.toLowerCase().includes(word)));
      return hit ? { hit: true, detail: `${hit.subject || "ANNOUNCEMENT"}: ${hit.text}`.slice(0, 220) } : no;
    }
    case "yield": {
      const y = d.yieldNow;
      if (!y || !isFinite(y.value)) return gap("NO YIELD");
      if (a.base === undefined || a.base === null) return gap("TAKING BASE YIELD");
      const bp = (y.value - a.base) * 100;
      return Math.abs(bp) >= a.value ? { hit: true, detail: `${y.label} ${y.value.toFixed(2)}% · ${bp >= 0 ? "+" : ""}${bp.toFixed(1)} BP SINCE ${a.base.toFixed(2)}%` } : no;
    }
  }

  const b = d.bars;
  if (!b?.length) return gap("NO HISTORY");
  const closes = b.map((x) => x.close);
  // A cross on the day the alert was set counts; the day it last fired does not.
  const fresh = (i: number) => (a.lastHit ? b[i].date > since : b[i].date >= since);
  const scan = (ok: (i: number) => string | null): Verdict => {
    for (let i = b.length - 1; i > 0 && fresh(i); i--) {
      const s = ok(i);
      if (s) return { hit: true, detail: `${b[i].date} · ${s}` };
    }
    return no;
  };

  if (a.kind === "volume") {
    if (b.length < 21) return gap("UNDER 21 DAYS OF VOLUME");
    return scan((i) => {
      if (i < 20) return null;
      const avg = b.slice(i - 20, i).reduce((s, x) => s + x.volume, 0) / 20;
      return avg > 0 && b[i].volume >= a.value * avg ? `VOLUME ${(b[i].volume / avg).toFixed(1)}× THE 20-DAY AVERAGE` : null;
    });
  }
  if (a.kind === "hi52" || a.kind === "lo52") {
    if (b.length < 240) return gap("UNDER A YEAR OF HISTORY");
    return scan((i) => {
      if (i < 240) return null;
      const win = b.slice(Math.max(0, i - 252), i);
      if (a.kind === "hi52") { const m = Math.max(...win.map((x) => x.high)); return b[i].high > m ? `HIGH ${money(a, b[i].high)} BEATS ${money(a, m)}` : null; }
      const m = Math.min(...win.map((x) => x.low));
      return b[i].low < m ? `LOW ${money(a, b[i].low)} BREAKS ${money(a, m)}` : null;
    });
  }
  const p = a.period ?? KIND_SPEC[a.kind].period ?? 14;
  const isRsi = a.kind === "rsi_up" || a.kind === "rsi_down";
  const line = isRsi ? rsi(closes, p) : sma(closes, p);
  if (line[line.length - 1] === null) return gap(`UNDER ${p} DAYS OF HISTORY`);
  return scan((i) => {
    const l0 = line[i - 1], l1 = line[i];
    if (l0 === null || l1 === null) return null;
    const x0 = isRsi ? l0 - a.value : closes[i - 1] - l0, x1 = isRsi ? l1 - a.value : closes[i] - l1;
    const up = a.kind === "rsi_up" || a.kind === "ma_up";
    if (up ? !(x0 < 0 && x1 >= 0) : !(x0 > 0 && x1 <= 0)) return null;
    return isRsi ? `RSI ${l0.toFixed(1)} TO ${l1.toFixed(1)}` : `CLOSE ${money(a, closes[i])} VS SMA ${p} ${money(a, l1)}`;
  });
}

export function alertTitle(a: Alert): string {
  return `${short(a.symbol).replace(/_/g, " ")} · ${ruleText(a)}`;
}
