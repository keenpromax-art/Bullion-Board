// Common fixed-income provider abstraction.
//
// Every observation carries: instrument id, source, observation timestamp,
// retrieval timestamp, currency, frequency, status and market-data
// classification. Upstream failures are returned as explicit UNAVAILABLE /
// ERROR legs — never filled with demo numbers.
//
// Access findings (verified against official documentation):
//  * FRED keyless CSV — public graph endpoint, daily/monthly, no key.
//  * US Treasury XML — public, no key, once per US business day ~15:30 ET. The
//    full-year feed is used so 1W/1M comparisons come from the same source.
//  * NY Fed markets API — public JSON, no key, ~08:00 ET each business day.
//  * ECB Data Portal — public SDMX CSV, no key, TARGET2 business days.
//  * NSE debt endpoints — public JSON, unofficial access/vending terms; treat
//    as DELAYED and attribute. No contractual SLA, may block server IPs.
//  * RBI — NO public machine-readable quote API. Auction cut-offs and the daily
//    money-market table are HTML press releases, read in ./rbi.ts.
//  * FBIL / CCIL / SEBI / BSE / BoE / BoJ — no open no-key quote API for this
//    use; their adapters return UNAVAILABLE with a documented reason instead
//    of fabricating a feed. FRED/OECD supplies their rates as attribution.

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

const inflight = new Map<string, Promise<string>>();

/**
 * Caching is the in-memory TTL above, NOT Next's data cache: that one is
 * stale-while-revalidate, so the first load after an idle month would serve
 * month-old observations as if they were current.
 */
export function fetchText(url: string, opts: { timeoutMs?: number; headers?: Record<string, string> } = {}): Promise<string> {
  const pending = inflight.get(url);
  if (pending) return pending;
  const p = fetchTextOnce(url, opts).finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

async function fetchTextOnce(url: string, opts: { timeoutMs?: number; headers?: Record<string, string> }): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 12_000);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Bullion Board FI terminal)", Accept: "*/*", ...(opts.headers ?? {}) },
      signal: ctrl.signal,
      cache: "no-store",
    });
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

/** True when a published series has stopped updating for its own frequency. */
export function isStale(observedAt: string, frequency: string, now = Date.now()): boolean {
  const t = Date.parse(observedAt);
  const maxDays = frequency === "DAILY" ? 10 : frequency === "MONTHLY" ? 100 : NaN;
  return Number.isFinite(t) && Number.isFinite(maxDays) && (now - t) / 86_400_000 > maxDays;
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

/** Blank or null is missing, never zero (FRED leaves holidays blank). */
export function num(v: unknown): number {
  if (v === null || (typeof v === "string" && !v.trim())) return NaN;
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

// FRED answers 403 to a burst of parallel requests, so its calls are queued.
let fredQueue: Promise<unknown> = Promise.resolve();
function fredText(url: string): Promise<string> {
  const run = fredQueue.then(() => fetchText(url, { timeoutMs: 15_000 }));
  fredQueue = run.catch(() => undefined);
  return run;
}

export async function fredObservations(key: FredKey, limit = 30, ttlMs = 6 * 3600_000): Promise<ProviderLeg> {
  const def = FRED_SERIES[key];
  const cacheKey = `fred:${def.id}:${limit}`;
  const cached = fromCache<ProviderLeg>(cacheKey, ttlMs);
  if (cached) return cached;
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(def.id)}`;
  try {
    const text = await fredText(url);
    const rows = text.split(/\r?\n/).slice(1).map((line) => line.trim().split(","))
      .filter((p) => p.length >= 2 && /^\d{4}-\d{2}-\d{2}/.test(p[0]))
      .map((p) => ({ date: p[0].slice(0, 10), value: num(p[1]) }))
      .filter((r) => Number.isFinite(r.value));
    if (!rows.length) throw new Error("empty FRED response");
    // FRED publishes these series in percent. Normalise to decimal so every
    // FI rate observation (FRED / Treasury / NY Fed) shares one unit; the
    // conversion is recorded on each observation, not silently applied.
    const stale = isStale(rows[rows.length - 1].date, def.frequency);
    const out = rows.slice(-limit).map((r) => obs({
      status: stale ? "STALE" : "OK",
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

export interface CurveDay { date: string; points: Array<{ tenor: number; rate: number }> }

export const tenorYears = (label: string): number =>
  Number(label.replace(/[MY]$/, "")) / (label.endsWith("M") ? 12 : 1);

export function parseTreasuryXml(xml: string): CurveDay[] {
  return xml.split(/<entry>/).slice(1).map((entry) => {
    const date = /<d:NEW_DATE[^>]*>(\d{4}-\d{2}-\d{2})/.exec(entry)?.[1] ?? "";
    const points = Object.entries(TREASURY_TENORS).map(([tag, label]) => {
      const m = new RegExp(`<d:${tag}[^>]*>([-0-9.]+)</d:${tag}>`).exec(entry);
      return { tenor: tenorYears(label), rate: m ? num(m[1]) / 100 : NaN };
    }).filter((x) => Number.isFinite(x.rate) && x.rate !== 0);
    return { date, points };
  }).filter((d) => d.date && d.points.length > 1).sort((a, b) => a.date.localeCompare(b.date));
}

/** Official par curve for every published day this year (plus last year in January). */
export async function treasuryCurve(): Promise<{ leg: ProviderLeg; days: CurveDay[] }> {
  const cached = fromCache<{ leg: ProviderLeg; days: CurveDay[] }>("ust", 3600_000);
  if (cached) return cached;
  const year = new Date().getUTCFullYear();
  const load = async (y: number) => parseTreasuryXml(await fetchText(
    `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value=${y}`,
    { timeoutMs: 20_000 },
  ));
  try {
    let days = await load(year);
    if (days.length < 25) days = [...await load(year - 1), ...days];
    if (!days.length) throw new Error("no XML entries");
    const latest = days[days.length - 1];
    const status: ObsStatus = isStale(latest.date, "DAILY") ? "STALE" : "OK";
    const out: Observation[] = [];
    for (const tenor of Object.values(TREASURY_TENORS)) {
      const v = latest.points.find((x) => x.tenor === tenorYears(tenor))?.rate;
      if (v === undefined) continue;
      out.push(obs({
        id: `UST-${tenor}`, label: `US TREASURY ${tenor}`, source: "US TREASURY",
        sourceUrl: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve",
        observedAt: latest.date, currency: "USD", frequency: "DAILY", value: v, status,
        unit: "decimal", classification: "HISTORICAL",
        note: "OFFICIAL PAR YIELD — CLOSING BID, ~15:30 ET.",
      }));
    }
    return putCache("ust", { leg: leg(out, [], "US TREASURY — official daily par yield XML feed (public, no key)"), days });
  } catch (e: unknown) {
    return { leg: leg([], [`UST XML: ${e instanceof Error ? e.message : String(e)}`], "US TREASURY"), days: [] };
  }
}

// ---------------- NY FED reference rates ----------------

export async function nyFedRates(): Promise<ProviderLeg> {
  const cached = fromCache<ProviderLeg>("nyfed:all", 3600_000);
  if (cached) return cached;
  const url = "https://markets.newyorkfed.org/api/rates/all/latest.json";
  try {
    const j = await fetchJson<{ refRates?: Array<Record<string, unknown>> }>(url, { timeoutMs: 12_000 });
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
    const text = await fetchText(
      `https://data-api.ecb.europa.eu/service/data/EXR/D.${ECB_FX.map((f) => f.code).join("+")}.EUR.SP00.A?format=csvdata&lastNObservations=1`,
      { timeoutMs: 15_000 },
    );
    const lines = text.split(/\r?\n/).filter(Boolean).map((l) => l.split(","));
    const [ci, ti, vi] = ["CURRENCY", "TIME_PERIOD", "OBS_VALUE"].map((h) => (lines[0] ?? []).indexOf(h));
    if (ci < 0 || ti < 0 || vi < 0) throw new Error("unexpected ECB CSV");
    for (const fx of ECB_FX) {
      const row = lines.slice(1).find((l) => l[ci] === fx.code);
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
  qtycsv?: number; trdValcsv?: number;
  /** From NSE's daily list of admitted debt securities. */
  __issuer?: string;
  __listed?: string;
  /** Marks fields derived from the exchange symbol rather than published. */
  __derived?: string;
  /** Maturity day/month unknown: any yield is a band, not a point. */
  __yearOnly?: boolean;
  [k: string]: unknown;
}

/**
 * Government rows (G-Sec, SDL, T-Bill, STRIPS) use a different NSE schema from
 * the corporate tape: terms are encoded in the symbol.
 *   750GS2056   7.50% GS 2056      year only, day/month not published
 *   755MH34A    7.55% SDL 2034     year only
 *   364D040327  364-day bill       exact maturity 04-Mar-2027
 *   GS220231C   STRIPS leg         exact maturity 22-Feb-2031
 */
export function normaliseGsecRow(r: Record<string, unknown>): NseBondRow {
  const symbol = String(r.symbol ?? "");
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const coded = /^(?:\d{2,3}D|GS)(\d{2})(\d{2})(\d{2})[CP]?$/.exec(symbol);
  const exact = coded && MON[+coded[2] - 1] ? `${coded[1]}-${MON[+coded[2] - 1]}-20${coded[3]}` : "";
  const m = coded ? null : /^(\d{1,4})[A-Z]{2}(\d{4}|\d{2})[A-Z]?$/.exec(symbol);
  // 750 = 7.50, 74 = 7.4, 6 = 6.0, 1018 = 10.18.
  const coupon = m ? Number(m[1]) / (m[1].length >= 3 ? 100 : m[1].length === 2 ? 10 : 1) : NaN;
  const year = m ? (m[2].length === 4 ? Number(m[2]) : 2000 + Number(m[2])) : NaN;
  const rawMaturity = String(r.maturity_date ?? "");
  const published = /^\d{1,2}-[A-Za-z]{3}-\d{4}/.test(rawMaturity) ? rawMaturity : "";
  const yearOnly = !published && !exact && Number.isFinite(year);
  return {
    isin: String(r.isinCode ?? r.isin ?? ""),
    symbol,
    coupr: coded ? "0" : Number.isFinite(coupon) ? coupon.toFixed(2) : undefined,
    ltP: String(r.lastPrice ?? r.closePrice ?? ""),
    face_value: String(r.faceValue ?? "100"),
    maturity_date: published || exact || (yearOnly ? `01-Jan-${year}` : ""),
    qty: String(r.quantityTraded ?? r.totalTradedVolume ?? "—"),
    trdVal: String(r.totalTradedValue ?? "—"),
    qtycsv: num(r.totalTradedVolumecsv),
    trdValcsv: num(r.totalTradedValuecsv),
    per: String(r.pChange ?? r.change ?? ""),
    bYield: String(r.bYield ?? ""),
    rating_agency: "",
    credit_rating: "",
    __yearOnly: yearOnly,
    __derived: published ? undefined : yearOnly
      ? "COUPON + MATURITY YEAR FROM EXCHANGE SYMBOL; DAY/MONTH NOT PUBLISHED"
      : "TERMS DECODED FROM EXCHANGE SYMBOL",
  };
}

export interface DebtTerms { issuer: string; coupon: string; listed: string; maturity: string }

/** NSE's list of debt securities: issuer, coupon, listing and redemption date. */
export function parseDebtMaster(csv: string): Map<string, DebtTerms> {
  const [head, ...lines] = csv.split(/\r?\n/);
  const cols = head.split(",").map((c) => c.trim().toUpperCase());
  const [name, rate, listed, red] = ["NAME OF COMPANY", "IP RATE", "DATE OF LISTING", "REDEMPTION DATE"].map((c) => cols.indexOf(c));
  const out = new Map<string, DebtTerms>();
  if ([name, rate, listed, red].some((i) => i < 0)) return out;
  for (const line of lines) {
    const c = line.split(",").map((x) => x.trim());
    // ISIN is the last, unlabelled column; a comma inside a name shifts the rest.
    const isin = c[c.length - 1];
    if (c.length !== 15 || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) continue;
    out.set(isin, { issuer: c[name], coupon: c[rate], listed: c[listed], maturity: c[red] });
  }
  return out;
}

async function debtMaster(): Promise<Map<string, DebtTerms>> {
  const cached = fromCache<Map<string, DebtTerms>>("nse:master", 12 * 3600_000);
  if (cached) return cached;
  const map = parseDebtMaster(await fetchText("https://nsearchives.nseindia.com/content/equities/DEBT.csv", { timeoutMs: 25_000 }));
  if (!map.size) throw new Error("unexpected security list");
  return putCache("nse:master", map);
}

/** Fill terms the tape leaves out. A maturity date on the tape is kept. */
export function withTerms(row: NseBondRow, t?: DebtTerms): NseBondRow {
  if (!t) return row;
  const dated = /^\d{1,2}-[A-Za-z]{3}-\d{4}/;
  const useDate = dated.test(t.maturity) && (row.__yearOnly || !dated.test(String(row.maturity_date ?? "")));
  return {
    ...row, __issuer: t.issuer, __listed: t.listed,
    coupr: num(t.coupon) > 0 && !(num(row.coupr) > 0) ? t.coupon : row.coupr,
    maturity_date: useDate ? t.maturity : row.maturity_date,
    __yearOnly: useDate ? false : row.__yearOnly,
    __derived: row.__yearOnly && useDate ? "MATURITY DATE FROM NSE'S SECURITY LIST" : row.__derived,
  };
}

const GOV_SERIES: Record<Exclude<NseKind, "bonds">, string> = { gsec: "GS", tbills: "TB", sdl: "SG" };

interface NseTape { rows: Array<Record<string, unknown>>; asOf: string }

async function nseTape(feed: "bonds" | "gsec"): Promise<NseTape> {
  const key = `nse:${feed}`;
  const cached = fromCache<NseTape>(key, 5 * 60_000);
  if (cached) return cached;
  const j = await fetchJson<{ timeStamp?: string; data?: NseTape["rows"] }>(
    `https://www.nseindia.in/api/liveBonds-traded-on-cm?type=${feed}`,
    {
      timeoutMs: 25_000,
      headers: { Referer: "https://www.nseindia.com/market-data/debt-market-reporting-corporate-bonds-traded-on-exchange" },
    },
  );
  if (!Array.isArray(j?.data) || !j.data.length) throw new Error("empty tape");
  return putCache(key, { rows: j.data, asOf: String(j.timeStamp ?? "") });
}

/**
 * The exchange serves G-Secs, SDLs and T-Bills in ONE feed separated by
 * `series`; its own tbills / sdl feeds answer 200 with an empty list.
 */
export async function nseBonds(kind: NseKind): Promise<{ leg: ProviderLeg; rows: NseBondRow[]; asOf: string }> {
  try {
    let gap = "";
    const [{ rows: raw, asOf }, master] = await Promise.all([
      nseTape(kind === "bonds" ? "bonds" : "gsec"),
      debtMaster().catch((e: unknown) => {
        gap = `NSE SECURITY LIST: ${e instanceof Error ? e.message : String(e)} — ISSUERS UNNAMED, G-SEC YIELDS SHOWN AS RANGES`;
        return new Map<string, DebtTerms>();
      }),
    ]);
    const rows: NseBondRow[] = (kind === "bonds"
      ? raw as NseBondRow[]
      : raw.filter((r) => r.series === GOV_SERIES[kind]).map(normaliseGsecRow))
      .map((r) => withTerms(r, master.get(String(r.isin ?? ""))));
    // Only rows that printed this session are observations of this session.
    const out = rows.filter((r) => num(r.qtycsv) > 0 && /^[A-Z]{2}[A-Z0-9]{10}$/i.test(String(r.isin ?? ""))).slice(0, 400).map((r) => obs({
      id: String(r.isin), label: String(r.symbol ?? r.isin), source: "NSE",
      sourceUrl: "https://www.nseindia.com/market-data/bonds-traded-in-capital-market",
      observedAt: asOf, currency: "INR", frequency: "INTRADAY/DELAYED",
      value: num(r.ltP ?? r.close), unit: "₹ DIRTY", classification: "DELAYED",
      note: "NSE CAPITAL-MARKET DEBT — DELAYED/END-OF-DAY, TRADED ON DIRTY PRICE. NOT A LIVE BINDING QUOTE.",
    }));
    return {
      leg: leg(out, [...(out.length ? [] : [`NSE ${kind}: NOTHING TRADED THIS SESSION`]), ...(gap ? [gap] : [])], "NSE debt segment — public JSON, DELAYED; market data vending terms apply"),
      rows, asOf,
    };
  } catch (e: unknown) {
    return { leg: leg([], [`NSE ${kind}: ${e instanceof Error ? e.message : String(e)}`], "NSE"), rows: [], asOf: "" };
  }
}

/** Providers investigated with no open no-key market-data API for this use. */
export const UNAVAILABLE_PROVIDERS = {
  FBIL: { url: "https://www.fbil.org.in/", reason: "FBIL BENCHMARK RATES PUBLISHED AS SITE/PDF; NO PUBLIC QUOTE API. INDIA CURVE USES RBI AUCTION CUT-OFFS INSTEAD." },
  CCIL: { url: "https://www.ccilindia.com/", reason: "CCIL DEALING DATA IS MEMBER/VENDED; NO OPEN NO-KEY API. CALL/TREPS COME FROM THE RBI DAILY TABLE." },
  SEBI: { url: "https://www.sebi.gov.in/", reason: "REGULATORY DISCLOSURE SITE, NOT A MARKET-DATA FEED. USE NSE DEBT TAPE FOR TRADE PRICES." },
  BSE: { url: "https://www.bseindia.com/markets/debt/CorporateBonds.aspx", reason: "BSE DEBT REPORTS ARE HTML/XLS DOWNLOADS WITH NO STABLE PUBLIC JSON ENDPOINT." },
  BOE: { url: "https://www.bankofengland.co.uk/boeapps/database/", reason: "IADB DATA IS CSV/API-GATED; UK 10Y SUPPLIED BY FRED/OECD WITH ATTRIBUTION." },
  BOJ: { url: "https://www.boj.or.jp/en/statistics/index.htm", reason: "NO OPEN JSON QUOTE API; JAPAN 10Y SUPPLIED BY FRED/OECD WITH ATTRIBUTION." },
} as const;

export function unavailableProvider(k: keyof typeof UNAVAILABLE_PROVIDERS): ProviderLeg {
  const p = UNAVAILABLE_PROVIDERS[k];
  return unavailable(k, p.reason, k, p.url);
}
