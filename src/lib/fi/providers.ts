// Common fixed-income provider abstraction.
//
// Every observation carries: instrument id, source, observation timestamp,
// retrieval timestamp, currency, frequency, status and market-data
// classification. Upstream failures are returned as explicit UNAVAILABLE /
// ERROR legs — never filled with demo numbers.
//
// Access findings (verified against official documentation):
//  * FRED keyless CSV — public graph endpoint, daily/monthly, no key.
//  * US Treasury XML — public, no key, once per US business day ~15:30 ET.
//  * NY Fed markets API — public JSON, no key, ~08:00 ET each business day.
//  * ECB Data Portal — public SDMX CSV, no key, TARGET2 business days.
//  * NSE debt endpoints — public JSON, unofficial access/vending terms; treat
//    as DELAYED and attribute. No contractual SLA, may block server IPs.
//  * RBI — NO public machine-readable quote API. Auction data is published in
//    HTML + PDF press releases; we scrape the public index and label EVENT.
//  * FBIL / CCIL / SEBI / BSE / BoE / BoJ — no open no-key quote API for this
//    use; their adapters return UNAVAILABLE with a documented reason instead
//    of fabricating a feed. FRED/OECD supplies their rates as attribution.

import { iso, toDate } from "./math";
import type { MdClassification, ObsStatus, Observation, ProviderLeg } from "./types";

export type { ProviderLeg } from "./types";

interface CacheEntry { ts: number; value: unknown }

const cache = new Map<string, CacheEntry>();

export function fromCache<T>(key: string, ttlMs: number): T | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ttlMs) return hit.value as T;
  return null;
}

export function putCache<T>(key: string, value: T): T {
  cache.set(key, { ts: Date.now(), value });
  if (cache.size > 300) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  return value;
}

export async function fetchText(url: string, opts: { timeoutMs?: number; revalidate?: number; headers?: Record<string, string> } = {}): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 12_000);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Bullion Board FI terminal)", Accept: "*/*", ...(opts.headers ?? {}) },
      signal: ctrl.signal,
      next: { revalidate: opts.revalidate ?? 3600 },
    } as RequestInit);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson<T>(url: string, opts: Parameters<typeof fetchText>[1] = {}): Promise<T> {
  const text = await fetchText(url, opts);
  return JSON.parse(text) as T;
}

export function obs<T = number>(o: {
  id: string; label?: string; source: string; sourceUrl?: string;
  observedAt: string; currency: string; frequency: string; value: T;
  classification: MdClassification; status?: ObsStatus; unit?: string; note?: string;
}): Observation<T> {
  return {
    ...o,
    retrievedAt: new Date().toISOString(),
    status: o.status ?? "OK",
  };
}

export function leg(observations: Observation[], errors: string[], attribution: string): ProviderLeg {
  return { ok: errors.length === 0 && observations.length > 0, observations, errors, attribution };
}

export function unavailable(id: string, reason: string, source: string, sourceUrl: string): ProviderLeg {
  return leg(
    [obs({ id, source, sourceUrl, observedAt: "", currency: "—", frequency: "—", value: NaN, classification: "UNAVAILABLE", status: "NO_DATA", note: reason })],
    [reason],
    `${source} — ${reason}`,
  );
}

export function num(v: unknown): number {
  const n = typeof v === "string" ? Number(v.replace(/,/g, "").trim()) : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

// ---------------- FRED (keyless graph CSV) ----------------

export const FRED_SERIES = {
  // VERIFIED: INDIRLTLT01STM is the live FRED/OECD series for India's 10Y
  // benchmark. IRLTLT01INM156N (used by the legacy macro board) is 404.
  IN_10Y: { id: "INDIRLTLT01STM", label: "INDIA 10Y GOV T", currency: "INR", unit: "% p.a.", frequency: "MONTHLY" },
  IN_CALL: { id: "IRSTCI01INM156N", label: "INDIA CALL RATE", currency: "INR", unit: "% p.a.", frequency: "MONTHLY" },
  US_2Y: { id: "DGS2", label: "US 2Y", currency: "USD", unit: "% p.a.", frequency: "DAILY" },
  US_10Y: { id: "DGS10", label: "US 10Y", currency: "USD", unit: "% p.a.", frequency: "DAILY" },
  US_30Y: { id: "DGS30", label: "US 30Y", currency: "USD", unit: "% p.a.", frequency: "DAILY" },
  US_FF: { id: "FEDFUNDS", label: "FED FUNDS", currency: "USD", unit: "% p.a.", frequency: "MONTHLY" },
  EU_10Y: { id: "IRLTLT01EZM156N", label: "EURO AREA 10Y", currency: "EUR", unit: "% p.a.", frequency: "MONTHLY" },
  GB_10Y: { id: "IRLTLT01GBM156N", label: "UK 10Y", currency: "GBP", unit: "% p.a.", frequency: "MONTHLY" },
  JP_10Y: { id: "IRLTLT01JPM156N", label: "JAPAN 10Y", currency: "JPY", unit: "% p.a.", frequency: "MONTHLY" },
  US_CORP_AAA: { id: "BAMLC0A0CM", label: "US IG CORP OAS", currency: "USD", unit: "%", frequency: "DAILY" },
  US_CORP_HY: { id: "BAMLH0A0HYM2", label: "US HY OAS", currency: "USD", unit: "%", frequency: "DAILY" },
} as const;

export type FredKey = keyof typeof FRED_SERIES;

export async function fredObservations(key: FredKey, limit = 30, ttlMs = 6 * 3600_000): Promise<ProviderLeg> {
  const def = FRED_SERIES[key];
  const cacheKey = `fred:${def.id}:${limit}`;
  const cached = fromCache<ProviderLeg>(cacheKey, ttlMs);
  if (cached) return cached;
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(def.id)}`;
  try {
    const text = await fetchText(url, { revalidate: 21600, timeoutMs: 15_000 });
    const rows = text.split(/\r?\n/).slice(1).map((line) => line.trim().split(","))
      .filter((p) => p.length >= 2 && /^\d{4}-\d{2}-\d{2}/.test(p[0]))
      .map((p) => ({ date: p[0].slice(0, 10), value: num(p[1]) }))
      .filter((r) => Number.isFinite(r.value));
    if (!rows.length) throw new Error("empty FRED response");
    // FRED publishes these series in percent. Normalise to decimal so every
    // FI rate observation (FRED / Treasury / NY Fed) shares one unit; the
    // conversion is recorded on each observation, not silently applied.
    const out = rows.slice(-limit).map((r) => obs({
      id: def.id, label: def.label, source: "FRED", sourceUrl: `https://fred.stlouisfed.org/series/${def.id}`,
      observedAt: r.date, currency: def.currency, frequency: def.frequency,
      value: r.value / 100, unit: "decimal", classification: "HISTORICAL",
      note: `${def.unit} SOURCE — CONVERTED TO DECIMAL FOR CROSS-SOURCE COMPARISON. OFFICIAL HISTORICAL SERIES, NOT A LIVE QUOTE.`,
    }));
    return putCache(cacheKey, leg(out, [], "FRED — keyless graph CSV, published historical observations"));
  } catch (e: unknown) {
    return leg([], [`FRED ${def.id}: ${e instanceof Error ? e.message : String(e)}`], "FRED");
  }
}

// ---------------- US TREASURY XML ----------------

const TREASURY_TENORS: Record<string, string> = {
  BC_1MONTH: "1M", BC_1_5MONTH: "1.5M", BC_2MONTH: "2M", BC_3MONTH: "3M",
  BC_4MONTH: "4M", BC_6MONTH: "6M", BC_1YEAR: "1Y", BC_2YEAR: "2Y",
  BC_3YEAR: "3Y", BC_5YEAR: "5Y", BC_7YEAR: "7Y", BC_10YEAR: "10Y",
  BC_20YEAR: "20Y", BC_30YEAR: "30Y",
};

export async function treasuryCurve(months = 2): Promise<ProviderLeg> {
  const cacheKey = `ust:${months}`;
  const cached = fromCache<ProviderLeg>(cacheKey, 3600_000);
  if (cached) return cached;
  const d = new Date();
  const ym = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=${ym}`;
  try {
    const xml = await fetchText(url, { revalidate: 3600, timeoutMs: 18_000 });
    const entries = xml.split(/<entry>/).slice(1);
    if (!entries.length) throw new Error("no XML entries");
    const latest = entries[entries.length - 1];
    const dateM = /<d:NEW_DATE[^>]*>(\d{4}-\d{2}-\d{2})/.exec(latest);
    if (!dateM) throw new Error("no observation date");
    const out: Observation[] = [];
    for (const [tag, tenor] of Object.entries(TREASURY_TENORS)) {
      const m = new RegExp(`<d:${tag}[^>]*>([-0-9.]+)</d:${tag}>`).exec(latest);
      const v = m ? num(m[1]) : NaN;
      if (!Number.isFinite(v) || v === 0) continue;
      out.push(obs({
        id: `UST-${tenor}`, label: `US TREASURY ${tenor}`, source: "US TREASURY",
        sourceUrl: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve",
        observedAt: dateM[1], currency: "USD", frequency: "DAILY", value: v / 100,
        unit: "decimal", classification: "HISTORICAL",
        note: "OFFICIAL PAR YIELD — CLOSING BID, ~15:30 ET. MONTH FEED MAY LAG.",
      }));
    }
    return putCache(cacheKey, leg(out, [], "US TREASURY — official daily par yield XML feed (public, no key)"));
  } catch (e: unknown) {
    return leg([], [`UST XML: ${e instanceof Error ? e.message : String(e)}`], "US TREASURY");
  }
}

// ---------------- NY FED reference rates ----------------

export async function nyFedRates(): Promise<ProviderLeg> {
  const cached = fromCache<ProviderLeg>("nyfed:all", 3600_000);
  if (cached) return cached;
  const url = "https://markets.newyorkfed.org/api/rates/all/latest.json";
  try {
    const j = await fetchJson<{ refRates?: Array<Record<string, unknown>> }>(url, { revalidate: 3600, timeoutMs: 12_000 });
    const rates = j?.refRates ?? [];
    if (!rates.length) throw new Error("empty refRates");
    const out: Observation[] = [];
    for (const r of rates) {
      const type = String(r.type ?? "");
      const value = type === "SOFRAI" ? num(r.average30day) : num(r.percentRate);
      if (!Number.isFinite(value)) continue;
      out.push(obs({
        id: `NYFED-${type}`, label: `${type}${type === "SOFRAI" ? " 30D AVG" : ""}`,
        source: "FRBNY", sourceUrl: "https://markets.newyorkfed.org/static/docs/markets-api.html",
        observedAt: String(r.effectiveDate ?? ""), currency: "USD", frequency: "DAILY",
        value: value / 100, unit: "decimal", classification: "HISTORICAL",
        note: "ADMINISTERED REFERENCE RATE — PUBLISHED EACH US BUSINESS DAY, SUBJECT TO NY FED TERMS OF USE",
      }));
    }
    return putCache("nyfed:all", leg(out, [], "FRBNY Markets Data API — public JSON, no key"));
  } catch (e: unknown) {
    return leg([], [`NY FED: ${e instanceof Error ? e.message : String(e)}`], "FRBNY");
  }
}

// ---------------- ECB SDMX CSV ----------------

const ECB_FX = [
  { code: "USD", label: "EUR/USD" }, { code: "GBP", label: "EUR/GBP" },
  { code: "JPY", label: "EUR/JPY" },
];

export async function ecbFx(): Promise<ProviderLeg> {
  const cached = fromCache<ProviderLeg>("ecb:fx", 6 * 3600_000);
  if (cached) return cached;
  try {
    const out: Observation[] = [];
    for (const fx of ECB_FX) {
      const url = `https://data-api.ecb.europa.eu/service/data/EXR/D.${fx.code}.EUR.SP00.A?format=csvdata&lastNObservations=2`;
      const text = await fetchText(url, { revalidate: 21600, timeoutMs: 22_000 });
      const lines = text.split(/\r?\n/).filter(Boolean);
      const header = (lines[0] ?? "").split(",");
      const ti = header.indexOf("TIME_PERIOD"), vi = header.indexOf("OBS_VALUE");
      if (ti < 0 || vi < 0) throw new Error("unexpected ECB CSV");
      const data = lines.slice(1).map((l) => l.split(",")).filter((p) => p.length > Math.max(ti, vi));
      const row = data[data.length - 1];
      if (!row) continue;
      out.push(obs({
        id: `ECB-${fx.code}`, label: fx.label, source: "ECB",
        sourceUrl: "https://data.ecb.europa.eu/help/api/data",
        observedAt: row[ti], currency: "EUR", frequency: "DAILY", value: num(row[vi]),
        unit: `${fx.code} PER EUR`, classification: "HISTORICAL",
        note: "ECB EURO REFERENCE RATE — PUBLISHED ~16:00 CET ON TARGET2 BUSINESS DAYS",
      }));
    }
    return putCache("ecb:fx", leg(out, [], "ECB Data Portal — public SDMX CSV, no key"));
  } catch (e: unknown) {
    return leg([], [`ECB: ${e instanceof Error ? e.message : String(e)}`], "ECB");
  }
}

// ---------------- NSE debt tape (DELAYED, attribution required) ----------------

export type NseKind = "bonds" | "gsec" | "tbills" | "sdl";

export interface NseBondRow {
  isin?: string; symbol?: string; coupr?: string; ltP?: string; close?: string;
  maturity_date?: string; credit_rating?: string; rating_agency?: string;
  face_value?: string; qty?: string; trdVal?: string; per?: string; bYield?: string;
  bond_type?: string; series?: string; nxtip_date?: string;
  /** Marks fields derived from the exchange symbol rather than published. */
  __derived?: string;
  [k: string]: unknown;
}

/**
 * G-Sec / SDL master rows use a different NSE schema from the corporate tape:
 * isinCode / lastPrice / faceValue, with coupon + maturity encoded in the
 * symbol (e.g. 750GS2056 = 7.50% GS 2056) and no published day/month. We map
 * them into the shared row shape and flag every derived field explicitly.
 */
export function normaliseGsecRow(r: Record<string, unknown>): NseBondRow {
  const symbol = String(r.symbol ?? "");
  const m = /^(\d{2,3})(?:\.(\d+))?[A-Z]{2,4}(\d{4}|\d{2})/.exec(symbol);
  let coupon = NaN, year = NaN;
  if (m) {
    coupon = m[2] ? Number(`${m[1]}.${m[2]}`) : m[1].length === 3 ? Number(m[1]) / 100 : Number(m[1]) / 10;
    year = m[3].length === 4 ? Number(m[3]) : 2000 + Number(m[3]);
  }
  const rawMaturity = String(r.maturity_date ?? "");
  const hasMaturity = /^\d{1,2}-[A-Za-z]{3}-\d{4}/.test(rawMaturity);
  return {
    isin: String(r.isinCode ?? r.isin ?? ""),
    symbol,
    coupr: Number.isFinite(coupon) ? coupon.toFixed(2) : undefined,
    ltP: String(r.lastPrice ?? r.closePrice ?? ""),
    face_value: String(r.faceValue ?? "100"),
    maturity_date: hasMaturity ? rawMaturity : Number.isFinite(year) ? `01-Jan-${year}` : "",
    qty: String(r.quantityTraded ?? r.totalTradedVolume ?? "—"),
    trdVal: String(r.totalTradedValue ?? "—"),
    per: String(r.pChange ?? r.change ?? ""),
    bYield: String(r.bYield ?? ""),
    rating_agency: "",
    credit_rating: "",
    __derived: hasMaturity ? undefined : "COUPON + MATURITY YEAR FROM EXCHANGE SYMBOL; DAY/MONTH NOT PUBLISHED",
  };
}

export async function nseBonds(kind: NseKind): Promise<{ leg: ProviderLeg; rows: NseBondRow[]; asOf: string }> {
  const cacheKey = `nse:${kind}`;
  type NsePayload = NseBondRow & { timeStamp?: string; data?: NseBondRow[] };
  const cached = fromCache<{ leg: ProviderLeg; rows: NseBondRow[]; asOf: string }>(cacheKey, 5 * 60_000);
  if (cached) return cached;
  const url = `https://www.nseindia.in/api/liveBonds-traded-on-cm?type=${encodeURIComponent(kind)}`;
  try {
    const j = await fetchJson<NsePayload>(url, {
      revalidate: 300, timeoutMs: 18_000,
      headers: { Referer: "https://www.nseindia.com/market-data/debt-market-reporting-corporate-bonds-traded-on-exchange" },
    });
    const rawRows = Array.isArray(j?.data) ? j.data : [];
    const rows: NseBondRow[] = kind === "bonds" ? rawRows : rawRows.map((r) => normaliseGsecRow(r as Record<string, unknown>));
    const asOf = String(j?.timeStamp ?? "");
    const out = rows.slice(0, 400).filter((r) => /^[A-Z]{2}[A-Z0-9]{10}$/i.test(String(r.isin ?? ""))).map((r) => obs({
      id: String(r.isin), label: String(r.symbol ?? r.isin), source: "NSE",
      sourceUrl: "https://www.nseindia.com/market-data/debt-market-reporting-corporate-bonds-traded-on-exchange",
      observedAt: asOf, currency: "INR", frequency: "INTRADAY/DELAYED",
      value: num(r.ltP ?? r.close), unit: "₹ per face", classification: "DELAYED",
      note: "NSE DEBT SEGMENT — DELAYED/END-OF-DAY. NOT A LIVE BINDING QUOTE. VERIFY WITH EXCHANGE.",
    }));
    const res = {
      leg: leg(out, [], "NSE debt segment — public JSON, DELAYED; market data vending terms apply"),
      rows, asOf,
    };
    return putCache(cacheKey, res);
  } catch (e: unknown) {
    const reason = `NSE ${kind}: ${e instanceof Error ? e.message : String(e)}`;
    return { leg: leg([], [reason], "NSE"), rows: [], asOf: "" };
  }
}

export interface RbiRelease {
  title: string;
  date: string;
  href: string;
}

export async function rbiReleases(): Promise<{ leg: ProviderLeg; releases: RbiRelease[] }> {
  const cached = fromCache<{ leg: ProviderLeg; releases: RbiRelease[] }>("rbi:releases", 3600_000);
  if (cached) return cached;
  const url = "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx";
  try {
    const html = await fetchText(url, { revalidate: 3600, timeoutMs: 18_000 });
    // RBI markup uses unquoted hrefs with single-quoted attributes:
    // <a class='link2' href=BS_PressReleaseDisplay.aspx?prid=64004>...
    const anchors = [...html.matchAll(/<a[^>]+href=['"]?([^'"\s>]*prid=\d+)['"]?[^>]*>([\s\S]*?)<\/a>/gi)];
    const releases: RbiRelease[] = anchors.map((m) => ({
      href: m[1].startsWith("http") ? m[1] : `https://www.rbi.org.in/${m[1].replace(/^\//, "")}`,
      title: m[2].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim(),
      date: "",
    })).filter((r) => /auction|government stock|treasury bill|state government|VRRR|VRR|repo/i.test(r.title)).slice(0, 40);
    if (!releases.length) throw new Error("no auction releases in index");
    // Publication dates live on each detail page, not in the index. Resolve a
    // bounded number of them; a blocked page leaves the date empty ("—"),
    // never an assumed date.
    await Promise.all(releases.slice(0, 10).map(async (r) => {
      try {
        const detail = await fetchText(r.href, { revalidate: 86400, timeoutMs: 8_000 });
        const dm = /Date\s*:\s*([A-Za-z]{3}\s+\d{1,2},\s*\d{4})/i.exec(detail.replace(/<[^>]+>/g, " "));
        if (dm) {
          const d = toDate(dm[1].replace(/^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$/, (_x, mon: string, day: string, yr: string) =>
            `${yr}-${String(["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"].indexOf(mon.toUpperCase()) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`));
          r.date = iso(d);
        }
      } catch { /* detail page unavailable — date stays unknown */ }
    }));
    const out = releases.map((r) => obs({
      id: r.href, label: r.title, source: "RBI", sourceUrl: url,
      observedAt: "", currency: "INR", frequency: "EVENT", value: NaN,
      classification: "HISTORICAL", status: "OK",
      note: "OFFICIAL PRESS RELEASE INDEX — OPEN SOURCE DOCUMENT FOR DATE/TERMS. NOT A PRICE FEED.",
    }));
    const res = { leg: leg(out, [], "RBI press-release index — public HTML, EVENT data only"), releases };
    return putCache("rbi:releases", res);
  } catch (e: unknown) {
    const reason = `RBI releases: ${e instanceof Error ? e.message : String(e)} — NO PUBLIC JSON API`;
    return { leg: leg([], [reason], "RBI"), releases: [] };
  }
}

/** Providers investigated with no open no-key market-data API for this use. */
export const UNAVAILABLE_PROVIDERS = {
  FBIL: { url: "https://www.fbil.org.in/", reason: "FBIL BENCHMARK RATES PUBLISHED AS SITE/PDF; NO PUBLIC QUOTE API. INDIA 10Y FROM FRED/OECD INSTEAD." },
  CCIL: { url: "https://www.ccilindia.com/", reason: "CCIL T-BILL/CALL RATE SERIES ARE MEMBER/VENDED; NO OPEN NO-KEY API." },
  SEBI: { url: "https://www.sebi.gov.in/", reason: "REGULATORY DISCLOSURE SITE, NOT A MARKET-DATA FEED. USE NSE DEBT TAPE FOR TRADE PRICES." },
  BSE: { url: "https://www.bseindia.com/markets/debt/CorporateBonds.aspx", reason: "BSE DEBT REPORTS ARE HTML/XLS DOWNLOADS WITH NO STABLE PUBLIC JSON ENDPOINT." },
  BOE: { url: "https://www.bankofengland.co.uk/boeapps/database/", reason: "IADB DATA IS CSV/API-GATED; UK 10Y SUPPLIED BY FRED/OECD WITH ATTRIBUTION." },
  BOJ: { url: "https://www.boj.or.jp/en/statistics/index.htm", reason: "NO OPEN JSON QUOTE API; JAPAN 10Y SUPPLIED BY FRED/OECD WITH ATTRIBUTION." },
} as const;

export function unavailableProvider(k: keyof typeof UNAVAILABLE_PROVIDERS): ProviderLeg {
  const p = UNAVAILABLE_PROVIDERS[k];
  return unavailable(k, p.reason, k, p.url);
}
