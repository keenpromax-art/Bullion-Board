// FRED API helpers. Every call uses the READER'S OWN key (free, no card:
// https://fred.stlouisfed.org/docs/api/api_key.html). FRED's terms forbid storing,
// caching or archiving its data, so nothing here is kept: no server key, no data
// cache, no database. Do not add `revalidate` or a memory cache to these calls.
// https://fred.stlouisfed.org/docs/api/terms_of_use.html

export const FRED_KEY_NEEDED = "ADD YOUR OWN FREE FRED KEY IN SETTINGS TO SEE THIS DATA";

/** A refusal that affects the whole request, not one series. */
export class FredRefusal extends Error {
  constructor(message: string, readonly status: 401 | 429, readonly retryS = 0) { super(message); }
}

const limitHit = (retryS: number) =>
  new FredRefusal(`FRED ALLOWS 120 REQUESTS A MINUTE FOR EACH KEY. TRY AGAIN IN ${retryS}S`, 429, retryS);

// ---------------- request budget ----------------
// A route books all its calls before the first one, so a busy minute answers
// "try again in N seconds" at once instead of half a screen. Counts only, in the
// memory of one server copy; FRED's own 429 covers the rest.

const LIMIT = 115; // of FRED's 120
const WINDOW = 60_000;
const used = new Map<string, number[]>();

export function reserveFred(key: string, calls: number, now = Date.now()): void {
  for (const [k, times] of used) if (now - times[times.length - 1] >= WINDOW) used.delete(k);
  const times = (used.get(key) ?? []).filter((t) => now - t < WINDOW);
  const over = times.length + calls - LIMIT;
  if (over > 0) throw limitHit(Math.ceil((times[Math.min(over, times.length) - 1] + WINDOW - now) / 1000));
  used.set(key, [...times, ...new Array<number>(calls).fill(now)]);
}

// ---------------- one call ----------------

async function fredGet(path: string, params: Record<string, string | number>, key: string): Promise<any> {
  const qs = new URLSearchParams({ file_type: "json", api_key: key });
  for (const [k, v] of Object.entries(params)) qs.set(k, String(v));
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://api.stlouisfed.org/fred/${path}?${qs}`, {
      cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (r.ok) return r.json();
    if (r.status === 429) throw limitHit(60);
    if (r.status >= 500 && attempt < 1) { await new Promise((done) => setTimeout(done, 1200)); continue; }
    const why = String((await r.json().catch(() => null))?.error_message ?? "");
    if (/api_key/i.test(why)) throw new FredRefusal("FRED DID NOT ACCEPT YOUR FRED KEY. CHECK IT IN SETTINGS", 401);
    throw new Error(`FRED ${path} HTTP ${r.status}`);
  }
}

// ---------------- series ----------------

export interface FredSeriesMeta {
  id: string;
  title: string;
  units: string;
  frequency: string;
  seasonal: string;
  lastUpdated?: string;
}

const toMeta = (s: any, id = String(s?.id ?? "")): FredSeriesMeta => ({
  id,
  title: String(s?.title ?? id),
  units: String(s?.units ?? ""),
  frequency: String(s?.frequency ?? ""),
  seasonal: String(s?.seasonal_adjustment ?? ""),
  lastUpdated: s?.last_updated ? String(s.last_updated) : undefined,
});

export async function fredSearch(query: string, key: string): Promise<FredSeriesMeta[]> {
  const j = await fredGet("series/search", { search_text: query, limit: 10, order_by: "popularity", sort_order: "desc" }, key);
  return ((j?.seriess ?? []) as any[]).map((s) => toMeta(s));
}

export async function fredMeta(id: string, key: string): Promise<FredSeriesMeta> {
  return toMeta((await fredGet("series", { series_id: id }, key))?.seriess?.[0], id);
}

export interface FredObs { date: string; value: number }

/** Observations, newest first. `limit` counts FRED's blank holidays too. */
export async function fredObservations(
  id: string, key: string, opts: { limit?: number; from?: string; to?: string } = {},
): Promise<FredObs[]> {
  const j = await fredGet("series/observations", {
    series_id: id, sort_order: "desc",
    ...(opts.limit ? { limit: opts.limit } : {}),
    ...(opts.from ? { observation_start: opts.from } : {}),
    ...(opts.to ? { observation_end: opts.to } : {}),
  }, key);
  return ((j?.observations ?? []) as any[])
    .filter((o) => String(o?.value ?? "").trim() && o.value !== ".")
    .map((o) => ({ date: String(o.date).slice(0, 10), value: Number(o.value) }))
    .filter((o) => o.date.length >= 8 && isFinite(o.value));
}

// ---------------- release calendar ----------------

/** The release that owns a series, and so its calendar. */
export async function fredSeriesRelease(id: string, key: string): Promise<{ id: number; name: string }> {
  const rel = (await fredGet("series/release", { series_id: id }, key))?.releases?.[0];
  if (!rel?.id) throw new Error(`FRED HAS NO RELEASE FOR ${id}`);
  return { id: Number(rel.id), name: String(rel.name ?? "") };
}

/** Release dates (past + scheduled), newest first. FRED has no times: the caller
 *  attaches typical ET release times per event. */
export async function fredReleaseDates(releaseId: number, key: string, limit = 40): Promise<string[]> {
  const j = await fredGet("release/dates", {
    release_id: releaseId, include_release_dates_with_no_data: "true", limit, sort_order: "desc",
  }, key);
  return ((j?.release_dates ?? []) as any[]).map((d) => String(d.date ?? "").slice(0, 10)).filter((d) => d.length >= 8);
}
