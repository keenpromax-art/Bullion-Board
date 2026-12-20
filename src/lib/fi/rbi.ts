// RBI press-release adapter: primary-auction cut-offs, upcoming auctions and
// the daily money-market operations table. RBI publishes these as HTML only.
// Parsers are pure and NaN-safe: a cell that is not there stays NaN, and a page
// whose layout changed yields no rows rather than a guessed number.

import { fetchText, fromCache, isStale, leg, obs, putCache } from "./providers";
import { isNum } from "./math";
import type { Observation, ProviderLeg } from "./types";

const BASE = "https://www.rbi.org.in/Scripts/";
const INDEX = `${BASE}BS_PressReleaseDisplay.aspx`;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const YEAR_MS = 365.25 * 86_400_000;

export interface RbiRelease { title: string; date: string; href: string }

export interface AuctionResult {
  kind: "GSEC" | "TBILL";
  name: string;
  auctionDate: string;
  /** Maturity date when an RBI notice states it; else "". */
  maturity: string;
  tenorYears: number;
  tenorApprox: boolean;
  notifiedCr: number;
  bidsCr: number;
  acceptedCr: number;
  /** Competitive bids received / accepted. */
  cover: number;
  cutoffPrice: number;
  cutoffYield: number;
  avgYield: number;
  devolvedCr: number;
  href: string;
}

export interface SdlResult {
  state: string;
  auctionDate: string;
  raisedCr: number;
  acceptedCr: number;
  price: number;
  yield: number;
  tenorYears: number;
  reissue: string;
  href: string;
}

export interface UpcomingAuction {
  kind: "GSEC" | "TBILL" | "SDL";
  name: string;
  amountCr: number;
  auctionDate: string;
  maturity: string;
  href: string;
}

export interface MoneyMarketDay {
  date: string;
  call: number; callLow: number; callHigh: number; callVolumeCr: number;
  treps: number; marketRepo: number; overnight: number;
  sdf: number; sdfCr: number; msf: number; msfCr: number;
  /** Net liquidity injected incl. outstanding operations; negative = surplus. */
  netInjectionCr: number;
  href: string;
}

/** "Dec 18, 2026" / "December 18, 2026" to ISO, "" when absent. */
export function rbiDate(raw: string): string {
  const m = /([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})/.exec(raw ?? "");
  const mo = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  return m && mo >= 0 ? `${m[3]}-${String(mo + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}` : "";
}

/** First number in a cell; Indian digit grouping is removed. */
function cellNum(raw: string | undefined): number {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(raw ?? "");
  return m ? Number(m[0].replace(/,/g, "")) : NaN;
}

const stripCode = (html: string) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "");
const decode = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&")
  .replace(/&#8377;/g, "₹").replace(/\s+/g, " ").trim();

export function tableRows(html: string): string[][] {
  return stripCode(html).split(/<\/tr>/i)
    .map((row) => row.split(/<\/t[dh]>/i).slice(0, -1).map(decode)).filter((c) => c.length > 0);
}

export function parseIndex(html: string): RbiRelease[] {
  const out: RbiRelease[] = [];
  let date = "";
  const re = /tableheader["'][^>]*>\s*<b>\s*([A-Z][a-z]{2}\s+\d{1,2},\s*\d{4})|<a[^>]+href=['"]?([^'"\s>]*prid=\d+)['"]?[^>]*>([\s\S]*?)<\/a>/g;
  for (const m of html.matchAll(re)) {
    if (m[1]) { date = rbiDate(m[1]); continue; }
    out.push({ title: decode(m[3]), date, href: `${BASE}${m[2].replace(/^.*\//, "")}` });
  }
  return out;
}

const SECURITY = /\bGS\s+\d{4}|\bFRB\s+\d{4}|\bSGrB\s+\d{4}|\d{2,3}-Day/i;
const isSecurity = (c: string) => c.length < 40 && SECURITY.test(c);
const pageDate = (rows: string[][]) => rbiDate(rows.flat().find((c) => /^Date\s*:/.test(c)) ?? "");

/** Parses both "Full Auction Result" and "Cut-off" pages (one column per security). */
export function parseAuctionResult(html: string, href = "", fallbackDate = ""): AuctionResult[] {
  const rows = tableRows(html);
  const h = rows.findIndex((r) => r.some(isSecurity));
  if (h < 0) return [];
  const names = rows[h].filter(isSecurity);
  const n = names.length;
  const date = pageDate(rows) || fallbackDate;
  const cols = names.map(() => ({ notified: NaN, bids: NaN, accepted: NaN, price: NaN, y: NaN, way: NaN, dev: NaN }));
  let section = "";
  for (const r of rows.slice(h + 1)) {
    if (r.length < n) continue;
    const label = r.slice(0, r.length - n).join(" ");
    if (/non-competitive/i.test(label)) section = "nc";
    else if (/competitive bids received/i.test(label)) section = "bids";
    else if (/competitive bids accepted/i.test(label)) section = "accepted";
    else if (/partial allotment/i.test(label)) section = "partial";
    else if (/cut.?off price/i.test(label)) section = "cutoff";
    else if (/weighted average/i.test(label)) section = "avg";
    else if (/underwriting/i.test(label)) section = "uw";
    else if (/devolvement/i.test(label)) section = "dev";
    else if (/notified/i.test(label)) section = "notified";
    else if (/accepted/i.test(label)) section = "total";
    r.slice(-n).forEach((v, i) => {
      const c = cols[i];
      const y = /(?:YTM|WAY)\s*:\s*([\d.]+)/i.exec(v) ?? /\/\s*([\d.]+)\s*%/.exec(v);
      if (section === "notified" && !isNum(c.notified)) c.notified = cellNum(v);
      if (section === "bids" && /amount/i.test(label)) c.bids = cellNum(v);
      if (section === "accepted" && /amount/i.test(label)) c.accepted = cellNum(v);
      if (section === "total" && !isNum(c.accepted)) c.accepted = cellNum(v);
      if (section === "cutoff") {
        if (y) c.y = Number(y[1]) / 100;
        if (!isNum(c.price) && !/^\(/.test(v)) c.price = cellNum(v);
      }
      if (section === "avg" && y) c.way = Number(y[1]) / 100;
      if (section === "dev" && !isNum(c.dev)) c.dev = /nil/i.test(v) ? 0 : cellNum(v);
    });
  }
  return names.map((name, i) => {
    const c = cols[i];
    const days = /(\d{2,3})-Day/i.exec(name);
    return {
      kind: days ? "TBILL" as const : "GSEC" as const,
      name: days ? `${days[1]}-DAY T-BILL` : name.toUpperCase(),
      auctionDate: date, maturity: "",
      tenorYears: days ? Number(days[1]) / 365 : NaN, tenorApprox: false,
      notifiedCr: c.notified, bidsCr: c.bids, acceptedCr: c.accepted,
      cover: isNum(c.bids) && c.accepted > 0 ? c.bids / c.accepted : NaN,
      cutoffPrice: c.price, cutoffYield: c.y, avgYield: c.way, devolvedCr: c.dev, href,
    };
  }).filter((a) => isNum(a.cutoffYield));
}

/** State auction results. A re-issue row states its maturity year + issue date. */
export function parseSdlResult(html: string, href = "", fallbackDate = ""): SdlResult[] {
  const rows = tableRows(html);
  const date = pageDate(rows) || fallbackDate;
  const out: SdlResult[] = [];
  let state = "";
  for (const r of rows) {
    let cells = r;
    if (/^\d{1,2}\.$/.test(r[0] ?? "") && r.length >= 6) {
      state = r[1].replace(/[*#@^$]+/g, "").trim();
      cells = r.slice(2);
    }
    if (!state || cells.length !== 4 || !/^[\d,.]+$/.test(cells[0])) continue;
    const [raised, accepted, cut, tenor] = cells;
    const re = /Re-issue of\s+([\d.]+%.*?(\d{4})),\s*issued on\s+(.+)$/i.exec(tenor);
    const slash = /([\d.]+)\s*\/\s*([\d.]+)/.exec(cut);
    const y = slash ? Number(slash[2]) : cellNum(cut);
    if (!isNum(y) || y <= 0) continue;
    let years = cellNum(tenor);
    if (re) {
      const issued = rbiDate(re[3]);
      years = issued && date ? (Date.parse(`${re[2]}${issued.slice(4)}`) - Date.parse(date)) / YEAR_MS : NaN;
    }
    out.push({
      state: state.toUpperCase(), auctionDate: date, raisedCr: cellNum(raised), acceptedCr: cellNum(accepted),
      price: slash ? Number(slash[1]) : NaN, yield: y / 100, tenorYears: years,
      reissue: re ? re[1].toUpperCase() : "", href,
    });
  }
  return out;
}

export function parseNotice(html: string, title: string, href = ""): UpcomingAuction[] {
  const rows = tableRows(html);
  if (/state government/i.test(title)) {
    const text = decode(stripCode(html));
    const total = rows.find((r) => r.some((c) => /^total$/i.test(c)));
    const on = /auction will be conducted[^.]*?\bon\s+(?:[A-Z][a-z]+day,\s*)?([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(text)
      ?? /\(E-Kuber\)[\s\S]{0,60}?([A-Z][a-z]+ \d{1,2}, \d{4})/i.exec(text);
    const amount = cellNum(total?.find((c) => /^[\d,.]+$/.test(c)));
    return isNum(amount)
      ? [{ kind: "SDL", name: "STATE GOVERNMENT SECURITIES", amountCr: amount, auctionDate: rbiDate(on?.[1] ?? ""), maturity: "", href }]
      : [];
  }
  const out: UpcomingAuction[] = [];
  let auctionDate = "";
  for (const r of rows) {
    const i = r.findIndex(isSecurity);
    if (i < 0) continue;
    const rest = r.slice(i + 1);
    const bill = /-Day/i.test(r[i]);
    const maturity = bill ? "" : rbiDate(rest[0] ?? "");
    const amount = rest.find((c) => /^₹?\s*[\d,]+(\.\d+)?$/.test(c));
    // The auction date cell is row-spanned: it only appears on the first row.
    const dated = rest.slice(maturity ? 1 : 0).find((c) => /^[A-Z][a-z]+ \d{1,2}, \d{4}/.test(c));
    if (dated) auctionDate = rbiDate(dated);
    if (!amount) continue;
    out.push({
      kind: bill ? "TBILL" : "GSEC", name: bill ? `${cellNum(r[i])}-DAY T-BILL` : r[i].toUpperCase(),
      amountCr: cellNum(amount), auctionDate, maturity, href,
    });
  }
  return out;
}

export function parseMoneyMarket(html: string, title: string, href = ""): MoneyMarketDay | null {
  const date = rbiDate(/as on\s+(.+)$/i.exec(title)?.[1] ?? "");
  const rows = tableRows(html);
  const line = (re: RegExp) => rows.find((r) => r.length >= 4 && re.test(r[0]) && isNum(cellNum(r[1])));
  const op = (re: RegExp) => rows.find((r) => r.length >= 6 && re.test(r[0]) && isNum(cellNum(r[4])));
  const pct = (v: number) => (v > 0 ? v / 100 : NaN);
  const call = line(/Call Money/i);
  const range = /([\d.]+)\s*-\s*([\d.]+)/.exec(call?.[3] ?? "");
  const sdf = op(/^\d\.\s*SDF/i), msf = op(/^\d\.\s*MSF/i);
  const net = rows.find((r) => /outstanding including today/i.test(r[0]));
  if (!date || !isNum(pct(cellNum(call?.[2])))) return null;
  return {
    date, call: pct(cellNum(call?.[2])),
    callLow: range ? Number(range[1]) / 100 : NaN, callHigh: range ? Number(range[2]) / 100 : NaN,
    callVolumeCr: cellNum(call?.[1]),
    treps: pct(cellNum(line(/Triparty Repo/i)?.[2])), marketRepo: pct(cellNum(line(/Market Repo/i)?.[2])),
    overnight: pct(cellNum(line(/Overnight Segment/i)?.[2])),
    sdf: pct(cellNum(sdf?.[5])), sdfCr: cellNum(sdf?.[4]), msf: pct(cellNum(msf?.[5])), msfCr: cellNum(msf?.[4]),
    netInjectionCr: cellNum([...(net ?? [])].slice(1).reverse().find((c) => /\d/.test(c))), href,
  };
}

/** Attach tenors: notice date first, then new-issue convention, then mid-year. */
export function resolveTenors(results: AuctionResult[], notices: UpcomingAuction[]): AuctionResult[] {
  return results.map((a) => {
    if (a.kind === "TBILL") return a;
    const years = (day: string) => (Date.parse(day) - Date.parse(a.auctionDate)) / YEAR_MS;
    const known = notices.find((x) => x.kind === "GSEC" && x.name === a.name && x.maturity);
    if (known) return { ...a, maturity: known.maturity, tenorYears: years(known.maturity) };
    const year = /(\d{4})/.exec(a.name)?.[1];
    if (!year || !a.auctionDate) return a;
    // A new issue matures a whole number of years after it is sold; a re-issue
    // whose notice has left the index is known only to the year, so mid-year.
    return { ...a, tenorYears: years(/^NEW/.test(a.name) ? `${year}${a.auctionDate.slice(4)}` : `${year}-07-01`), tenorApprox: true };
  });
}

export interface IndiaPillar {
  tenor: number; rate: number; label: string; observedAt: string; approx: boolean; source: string;
}

/** Official India par pillars: newest cut-off per tenor. Never mixes in SDLs. */
export function indiaPillars(auctions: AuctionResult[]): IndiaPillar[] {
  const out: IndiaPillar[] = [];
  for (const a of [...auctions].sort((x, y) => y.auctionDate.localeCompare(x.auctionDate))) {
    if (!isNum(a.tenorYears) || a.tenorYears <= 0 || /FRB|SGRB/.test(a.name)) continue;
    if (out.some((p) => Math.abs(p.tenor - a.tenorYears) < (a.tenorYears > 1 ? 0.25 : 0.02))) continue;
    out.push({
      tenor: a.tenorYears, rate: a.cutoffYield, label: a.name,
      observedAt: a.auctionDate, approx: a.tenorApprox, source: "RBI AUCTION CUT-OFF",
    });
  }
  return out.sort((a, b) => a.tenor - b.tenor);
}

export interface RbiDebt {
  leg: ProviderLeg;
  releases: RbiRelease[];
  auctions: AuctionResult[];
  sdl: SdlResult[];
  upcoming: UpcomingAuction[];
  money: MoneyMarketDay[];
  pillars: IndiaPillar[];
}

export async function rbiDebt(): Promise<RbiDebt> {
  const cached = fromCache<RbiDebt>("rbi:debt", 30 * 60_000);
  if (cached) return cached;
  const errors: string[] = [];
  let all: RbiRelease[];
  try {
    all = parseIndex(await fetchText(INDEX, { timeoutMs: 18_000 }));
    if (!all.length) throw new Error("press-release index had no entries");
  } catch (e: unknown) {
    return {
      leg: leg([], [`RBI INDEX: ${e instanceof Error ? e.message : String(e)}`], "RBI"),
      releases: [], auctions: [], sdl: [], upcoming: [], money: [], pillars: [],
    };
  }
  // A published release does not change, so pages are kept for a day.
  const page = async (r: RbiRelease): Promise<string> => {
    const key = `rbi:page:${r.href}`;
    const hit = fromCache<string>(key, 24 * 3600_000);
    if (hit) return hit;
    try {
      return putCache(key, await fetchText(r.href, { timeoutMs: 15_000 }));
    } catch (e: unknown) {
      errors.push(`RBI "${r.title}": ${e instanceof Error ? e.message : String(e)}`);
      return "";
    }
  };
  const pick = (re: RegExp, n: number) => all.filter((r) => re.test(r.title)).slice(0, n);
  // The cut-off page is out before the full result; use it only until then.
  const withCutoff = (full: RbiRelease[], cut: RbiRelease[]) =>
    [...full, ...cut.filter((c) => !full.some((f) => f.date === c.date))];
  const jobs = {
    results: [
      ...withCutoff(pick(/Government Stock.*Full Auction Result/i, 3), pick(/Government Stock.*Cut-?off/i, 3)),
      ...withCutoff(pick(/Treasury Bills?.*Full Auction Result/i, 1), pick(/T-Bill Auction Result.*Cut-?off/i, 1)),
    ],
    sdl: pick(/Result of Yield\/Price Based Auction of State/i, 2),
    notices: [
      ...pick(/^Auction of Government of India Dated/i, 2), ...pick(/^Auction of 91-Day/i, 1),
      ...pick(/^Auction of State Government/i, 1),
    ],
    money: pick(/^Money Market Operations as on/i, 8),
  };
  const queue = [...jobs.results, ...jobs.sdl, ...jobs.notices, ...jobs.money];
  const pages = new Map<string, string>();
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < queue.length) { const r = queue[next++]; pages.set(r.href, await page(r)); }
  }));
  const body = (r: RbiRelease) => pages.get(r.href) ?? "";
  const upcoming = jobs.notices.flatMap((r) => parseNotice(body(r), r.title, r.href));
  const auctions = resolveTenors(jobs.results.flatMap((r) => parseAuctionResult(body(r), r.href, r.date)), upcoming);
  const sdl = jobs.sdl.flatMap((r) => parseSdlResult(body(r), r.href, r.date));
  const money = jobs.money.map((r) => parseMoneyMarket(body(r), r.title, r.href))
    .filter((m): m is MoneyMarketDay => !!m).sort((a, b) => a.date.localeCompare(b.date));
  const check: Array<[string, number, number]> = [
    ["AUCTION RESULTS", jobs.results.length, auctions.length],
    ["SDL RESULTS", jobs.sdl.length, sdl.length],
    ["MONEY MARKET", jobs.money.length, money.length],
  ];
  for (const [name, wanted, got] of check) {
    if (!got) errors.push(`RBI ${name}: ${wanted ? "PAGE NOT READABLE" : "NONE IN CURRENT INDEX"}`);
  }
  const base = { source: "RBI", currency: "INR", unit: "decimal", classification: "HISTORICAL" as const };
  const day = money[money.length - 1];
  const daily: Array<[string, number]> = day ? [["CALL", day.call], ["TREPS", day.treps], ["SDF", day.sdf], ["MSF", day.msf]] : [];
  const observations: Observation[] = [
    ...auctions.map((a) => obs({
      ...base, id: `RBI-${a.name}`, label: `${a.name} CUT-OFF`, sourceUrl: a.href, observedAt: a.auctionDate,
      frequency: "EVENT", value: a.cutoffYield, note: "PRIMARY AUCTION CUT-OFF YIELD",
    })),
    ...daily.filter(([, v]) => isNum(v)).map(([k, v]) => obs({
      ...base, id: `RBI-${k}`, label: `INDIA ${k}`, sourceUrl: day.href, observedAt: day.date, frequency: "DAILY",
      value: v, status: isStale(day.date, "DAILY") ? "STALE" : "OK", note: "RBI MONEY MARKET OPERATIONS TABLE",
    })),
  ];
  const result: RbiDebt = {
    leg: leg(observations, errors, "RBI press releases — public HTML; auction cut-offs and daily money-market table"),
    releases: all.filter((r) => /auction|government stock|treasury bill|state government|VRRR|VRR|repo|dated securities/i.test(r.title)),
    auctions, sdl, upcoming, money, pillars: indiaPillars(auctions),
  };
  // A partial outage is served once but not remembered.
  return errors.length ? result : putCache("rbi:debt", result);
}

// ---------------- FBIL reference rates, printed on RBI's home page ----------------

export interface ReferenceRates { asOf: string; rates: Array<{ code: string; per: number; rate: number }> }

export function parseReferenceRates(html: string): ReferenceRates | null {
  const rates = tableRows(html).flatMap((c) => {
    const m = /INR \/ (\d+) ([A-Z]{3})\*?$/.exec(c[0] ?? ""); // the first row carries the box heading too
    const rate = cellNum(c[1]);
    return m && rate > 0 ? [{ code: m[2], per: Number(m[1]), rate }] : [];
  });
  // "As at" also heads other boxes on the page, so take the one after the table.
  const asOf = rbiDate(/As at [\d.]+\s*[ap]m of ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(html.slice(html.search(/INR \/ 1 USD/)))?.[1] ?? "");
  return rates.length && asOf ? { asOf, rates } : null;
}

export async function rbiReferenceRates(): Promise<ReferenceRates | null> {
  const hit = fromCache<ReferenceRates>("rbi:ref", 30 * 60_000);
  if (hit) return hit;
  const r = parseReferenceRates(await fetchText("https://www.rbi.org.in/", { timeoutMs: 15_000 }));
  return r ? putCache("rbi:ref", r) : null;
}
