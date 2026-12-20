// AMFI and NSE legs for the fund desk. Server-side only.

import { fromCache, putCache, fetchJson, fetchText } from "./fi/providers";
import type { EtfRow, NavPoint, Scheme } from "./mf";
import { nseArchiveHeaders, nseBhavcopy } from "./nse";
import { nseDay } from "./nserss";

const HOUR = 3600_000;

/** "Scheme Code;ISIN;ISIN;Scheme Name;Plan;Option;NAV;Date" under category and fund-house lines. */
export function parseNavAll(text: string): Scheme[] {
  const out: Scheme[] = [];
  let category = "", house = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const c = line.split(";");
    if (c.length < 8) {
      const m = /\((.+)\)\s*$/.exec(line);
      if (/schemes?\s*\(/i.test(line) && m) category = m[1].trim(); else house = line;
      continue;
    }
    const nav = Number(c[6]);
    if (!/^\d+$/.test(c[0]) || !(nav > 0)) continue;
    out.push({ code: c[0], isin: c[1].trim(), name: c[3].trim(), plan: c[4].trim(), option: c[5].trim(), nav, date: nseDay(c[7]), house, category });
  }
  return out;
}

export async function schemes(): Promise<Scheme[]> {
  const hit = fromCache<Scheme[]>("mf:all", HOUR);
  if (hit) return hit;
  const list = parseNavAll(await fetchText("https://portal.amfiindia.com/spages/NAVAll.txt", { timeoutMs: 40_000 }));
  if (list.length < 1000) throw new Error("AMFI NAV FILE CAME BACK SHORT");
  return putCache("mf:all", list);
}

/** Every word must appear. Direct growth plans first, since that is what most people mean. */
export function searchSchemes(list: Scheme[], q: string, limit = 60): Scheme[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (s: Scheme) => (/direct/i.test(s.plan) ? 0 : 2) + (/growth/i.test(s.option) ? 0 : 1);
  return list.filter((s) => { const t = `${s.name} ${s.plan} ${s.option} ${s.house} ${s.code} ${s.isin}`.toLowerCase(); return words.every((w) => t.includes(w)); })
    .sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, limit);
}

interface AmfiHistory { data?: { nav_groups?: Array<{ historical_records?: Array<{ date: string; nav: number | string }> }> } }

/** AMFI refuses five years or more in one request, so a long history is a few of them. */
export async function navHistory(code: string, years: number): Promise<{ navs: NavPoint[]; gaps: number }> {
  const key = `mf:h:${code}:${years}`;
  const hit = fromCache<{ navs: NavPoint[]; gaps: number }>(key, 2 * HOUR);
  if (hit) return hit;
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  // A month extra, so a return over the whole period has a NAV to start from.
  const now = Date.now(), first = now - (years * 365.25 + 31) * 86_400_000, span = 1780 * 86_400_000;
  const parts: string[][] = [];
  for (let to = now; to > first; to -= span) parts.push([day(Math.max(first, to - span + 86_400_000)), day(to)]);
  const seen = new Map<string, number>();
  let gaps = 0;
  // One at a time with a second try: AMFI drops requests that arrive together.
  for (const [from, to] of parts) {
    const url = `https://www.amfiindia.com/api/nav-history?query_type=historical_period&from_date=${from}&to_date=${to}&sd_id=${code}`;
    const ask = () => fetchJson<AmfiHistory>(url, { timeoutMs: 25_000 });
    // A span from before the scheme existed answers "No records", not an error.
    try {
      const j = await ask().catch(ask);
      for (const r of j.data?.nav_groups?.[0]?.historical_records ?? []) if (Number(r.nav) > 0) seen.set(r.date, Number(r.nav));
    } catch { gaps++; }
  }
  const navs = [...seen].map(([date, nav]) => ({ date, nav })).sort((a, b) => a.date.localeCompare(b.date));
  if (!navs.length) throw new Error("AMFI HAS NO NAV HISTORY FOR THIS CODE");
  const out = { navs, gaps };
  return gaps ? out : putCache(key, out);
}

/** NSE-listed ETFs: exchange close against the fund's own NAV for the same day. */
export async function etfs(): Promise<{ rows: EtfRow[]; gaps: string[]; date: string }> {
  const hit = fromCache<{ rows: EtfRow[]; gaps: string[]; date: string }>("mf:etf", HOUR);
  if (hit) return hit;
  const [csv, all] = await Promise.all([
    fetchText("https://nsearchives.nseindia.com/content/equities/eq_etfseclist.csv", { timeoutMs: 20_000, headers: nseArchiveHeaders() }),
    schemes(),
  ]);
  const byIsin = new Map(all.filter((s) => s.isin.length === 12).map((s) => [s.isin, s]));
  const list = csv.split(/\r?\n/).slice(1).map((l) => l.split(",")).filter((c) => c.length >= 7 && c[0])
    .map((c) => ({ symbol: c[0].trim(), tracks: c[1].trim(), isin: c.find((x) => /^INF[A-Z0-9]{9}$/.test(x.trim()))?.trim() ?? "" }));
  // The day most of these funds last published for is the day to price them on.
  const tally = new Map<string, number>();
  for (const e of list) { const d = byIsin.get(e.isin)?.date; if (d) tally.set(d, (tally.get(d) ?? 0) + 1); }
  const date = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const px = new Map<string, { close: number; cr: number }>(), gaps: string[] = [];
  try {
    const file = date ? await nseBhavcopy("CM", date) : null;
    if (!file) gaps.push(`NSE HAS NO PRICE FILE FOR ${date || "THE NAV DATE"} YET`);
    const lines = (file ?? "").split(/\r?\n/), head = lines[0].split(",");
    const [sym, isin, close, val] = ["TckrSymb", "ISIN", "ClsPric", "TtlTrfVal"].map((h) => head.indexOf(h));
    for (const l of lines.slice(1)) { const c = l.split(","); if (Number(c[close]) > 0) px.set(`${c[sym]}|${c[isin]}`, { close: Number(c[close]), cr: Number(c[val]) / 1e7 }); }
  } catch { gaps.push("NSE PRICE FILE DID NOT LOAD"); }
  const rows = list.map((e): EtfRow => {
    const s = byIsin.get(e.isin), p = px.get(`${e.symbol}|${e.isin}`), same = s?.date === date;
    return {
      symbol: e.symbol, name: s?.name ?? e.symbol, tracks: e.tracks, code: s?.code ?? "", nav: s?.nav ?? null, navDate: s?.date ?? "",
      close: p?.close ?? null, premium: s && p && same ? (p.close / s.nav - 1) * 100 : null, tradedCr: p?.cr ?? null,
    };
  });
  const out = { rows, gaps, date };
  return gaps.length ? out : putCache("mf:etf", out);
}
