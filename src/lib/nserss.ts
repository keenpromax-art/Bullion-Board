// NSE's public RSS feeds and its listed-equity file. Server-side only.
// These sit on the archive host and answer without a session. NSE's JSON
// filing feeds cover longer windows but time out for this app, so the desks
// say what the RSS window is instead of pretending to full history.

import { promises as fs } from "fs";
import path from "path";
import { fetchText, fromCache, putCache } from "./fi/providers";

const RSS = "https://nsearchives.nseindia.com/content/RSS/";
const EQUITY_LIST = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";

export interface Announcement {
  id: string;
  /** Yahoo-style symbol, or null when the company is not in NSE's equity list. */
  symbol: string | null;
  company: string;
  subject: string;
  text: string;
  link: string;
  /** Unix ms. */
  ts: number;
}

export interface NseListing { symbol: string; name: string; isin: string; listed: string }

const decode = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const tag = (item: string, t: string) => decode(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(item)?.[1] ?? "");
const items = (xml: string) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "23-Dec-2026" → "2026-12-23". */
export function nseDay(s: string): string {
  const m = /(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(s);
  const k = m ? MON.findIndex((x) => x.toLowerCase() === m[2].toLowerCase()) : -1;
  return m && k >= 0 ? `${m[3]}-${String(k + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}

/** "19-Dec-2026 22:01:35", India time, → unix ms. */
function nseTs(s: string): number {
  const day = nseDay(s);
  const t = /(\d{2}:\d{2}:\d{2})/.exec(s)?.[1] ?? "00:00:00";
  return day ? Date.parse(`${day}T${t}+05:30`) : NaN;
}

const nameKey = (s: string) => s.toUpperCase().replace(/&/g, "AND").replace(/\b(LIMITED|LTD|THE)\b/g, "").replace(/[^A-Z0-9]/g, "");

export async function nseListings(): Promise<NseListing[]> {
  const hit = fromCache<NseListing[]>("nse:eq", 24 * 3600_000);
  if (hit) return hit;
  const csv = await fetchText(EQUITY_LIST, { timeoutMs: 20_000 });
  const rows = csv.split(/\r?\n/).slice(1).map((l) => l.split(",")).filter((c) => c.length >= 7)
    .map((c) => ({ symbol: c[0].trim(), name: c[1].trim(), isin: c[6].trim(), listed: nseDay(c[3]) }));
  if (rows.length < 1000) throw new Error("NSE EQUITY LIST CAME BACK SHORT");
  return putCache("nse:eq", rows);
}

async function nameIndex(): Promise<Map<string, string>> {
  const hit = fromCache<Map<string, string>>("nse:names", 24 * 3600_000);
  if (hit) return hit;
  try {
    return putCache("nse:names", new Map((await nseListings()).map((r) => [nameKey(r.name), `${r.symbol}.NS`])));
  } catch {
    return new Map(); // announcements still list, untagged
  }
}

// The feed holds about a day. Keeping what we have seen lets a company's
// timeline grow while the app is used.
const STORE = path.join(process.cwd(), "data", "announcements.json");
const KEEP_MS = 60 * 86_400_000;
let seen: Map<string, Announcement> | null = null;

async function loadSeen(): Promise<Map<string, Announcement>> {
  if (seen) return seen;
  let rows: Announcement[] = [];
  try { rows = JSON.parse(await fs.readFile(STORE, "utf8")); } catch { /* first run */ }
  return (seen ??= new Map((Array.isArray(rows) ? rows : []).map((r) => [r.id, r])));
}

/** Newest first. `oldest` is how far back this server's copy reaches. */
export async function announcements(): Promise<{ rows: Announcement[]; oldest: number | null; error: string | null }> {
  const all = await loadSeen();
  let error: string | null = null;
  if (!fromCache("nse:ann", 3 * 60_000)) {
    try {
      const [xml, names] = await Promise.all([fetchText(`${RSS}Online_announcements.xml`, { timeoutMs: 20_000 }), nameIndex()]);
      let added = 0;
      for (const it of items(xml)) {
        const desc = tag(it, "description");
        const subject = /\|SUBJECT:\s*(.*)$/.exec(desc)?.[1]?.trim() ?? "";
        if (/declaration of nav/i.test(subject)) continue; // fund NAV notices, one per scheme
        const company = tag(it, "title"), link = tag(it, "link"), ts = nseTs(tag(it, "pubDate"));
        if (!isFinite(ts)) continue;
        const id = `${ts}|${link}`;
        if (all.has(id)) continue;
        const file = /\/corporate\/([A-Z0-9&-]+)_\d{8}/.exec(link)?.[1];
        all.set(id, {
          id, company, subject, link, ts, symbol: names.get(nameKey(company)) ?? (file ? `${file}.NS` : null),
          text: desc.replace(/\|SUBJECT:.*$/, "").trim(),
        });
        added++;
      }
      for (const [k, v] of all) if (Date.now() - v.ts > KEEP_MS) all.delete(k);
      putCache("nse:ann", true);
      if (added) {
        fs.mkdir(path.dirname(STORE), { recursive: true })
          .then(() => fs.writeFile(STORE, JSON.stringify([...all.values()]), "utf8"))
          .catch(() => undefined); // read-only host: memory only
      }
    } catch (e: unknown) {
      error = e instanceof Error ? e.message : "NSE ANNOUNCEMENTS FAILED";
    }
  }
  const rows = [...all.values()].sort((a, b) => b.ts - a.ts);
  return { rows, oldest: rows.length ? rows[rows.length - 1].ts : null, error };
}

export interface BoardMeeting { symbol: string | null; company: string; date: string; purpose: string; link: string }

/** The board-meeting feed plus intimations filed as announcements. */
export async function boardMeetings(): Promise<BoardMeeting[]> {
  const [xml, names, ann] = await Promise.all([
    fetchText(`${RSS}Board_Meetings.xml`, { timeoutMs: 20_000 }), nameIndex(), announcements(),
  ]);
  const out = new Map<string, BoardMeeting>();
  const add = (b: BoardMeeting) => {
    if (!b.date) return;
    const k = `${b.company.toUpperCase()}|${b.date}`;
    const cur = out.get(k);
    if (!cur || b.purpose.length > cur.purpose.length) out.set(k, b);
  };
  for (const it of items(xml)) {
    const desc = tag(it, "description"), company = tag(it, "title");
    add({ company, symbol: names.get(nameKey(company)) ?? null, date: nseDay(/Meeting Date:\s*(.*)$/.exec(desc)?.[1] ?? ""), purpose: desc.split("|")[0].trim(), link: tag(it, "link") });
  }
  for (const a of ann.rows) {
    if (!/board meeting intimation/i.test(a.subject)) continue;
    const m = /to be held on (\d{1,2}-[A-Za-z]{3}-\d{4})\s*(?:to consider(?: and approve)?\s*)?(.*)$/i.exec(a.text);
    if (m) add({ company: a.company, symbol: a.symbol, date: nseDay(m[1]), purpose: m[2].replace(/\.$/, "") || a.subject, link: a.link });
  }
  return [...out.values()];
}

export interface CorpAction { symbol: string | null; company: string; exDate: string; purpose: string }

export async function corporateActions(): Promise<CorpAction[]> {
  const [xml, names] = await Promise.all([fetchText(`${RSS}Corporate_action.xml`, { timeoutMs: 20_000 }), nameIndex()]);
  return items(xml).flatMap((it) => {
    const m = /^(.*?)\s*-\s*Ex-Date:\s*(.*)$/.exec(tag(it, "title"));
    const exDate = nseDay(m?.[2] ?? "");
    if (!m || !exDate) return [];
    return [{ company: m[1], symbol: names.get(nameKey(m[1])) ?? null, exDate, purpose: /PURPOSE:([^|]*)/.exec(tag(it, "description"))?.[1]?.trim() ?? "" }];
  });
}
