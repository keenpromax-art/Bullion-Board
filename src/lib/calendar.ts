// Event calendar (CAL): one event shape, the parsers that fill it, the filters
// and the ICS writer. Framework-free: the desk, the Droid screen, alerts and
// monitors all read events through here.

export const EVENT_KINDS = ["RESULTS", "BOARD", "EXDIV", "SPLIT", "IPO", "MACRO", "RBI", "MPC", "EXPIRY"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const KIND_LABEL: Record<EventKind, string> = {
  RESULTS: "RESULTS", BOARD: "BOARD MEETINGS", EXDIV: "EX-DIVIDEND", SPLIT: "SPLIT / BONUS / RIGHTS", IPO: "IPO",
  MACRO: "MACRO", RBI: "RBI AUCTIONS", MPC: "MPC", EXPIRY: "F&O EXPIRY",
};

export interface CalEvent {
  /** YYYY-MM-DD, India date. */
  date: string;
  kind: EventKind;
  title: string;
  detail: string;
  /** Null = not tied to one listed security. */
  symbol: string | null;
  source: string;
  link?: string;
  /** The source marks the date as an estimate. */
  estimated?: boolean;
}

export interface CalendarLeg { source: string; ok: boolean; count: number; note?: string }
export interface CalendarPayload { events: CalEvent[]; legs: CalendarLeg[]; asOf: string }

/** Today's date in India. */
export function istToday(now = Date.now()): string {
  return new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export function daysUntil(date: string, today = istToday()): number {
  return Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
}

/** Dividend, split, bonus or rights, read from NSE's purpose text. */
export function actionKind(purpose: string): EventKind {
  return /split|sub-?division|bonus|rights|consolidation/i.test(purpose) ? "SPLIT" : "EXDIV";
}

export function meetingKind(purpose: string): EventKind {
  return /financial result|quarterly|half yearly|annual result|audited|results/i.test(purpose) ? "RESULTS" : "BOARD";
}

// RBI press release 2025-2026, prid 62422: the six meetings of FY 2026-27. The
// decision comes on the last day. Later dates are read from the newest minutes.
export const MPC_SOURCE = "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=62422";
export const MPC_FY27: Array<[string, string]> = [
  ["2026-04-06", "2026-04-08"], ["2026-06-03", "2026-06-05"], ["2026-08-03", "2026-08-05"],
  ["2026-10-05", "2026-10-07"], ["2026-12-02", "2026-12-04"], ["2027-02-03", "2027-02-05"],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "21st Dec" has no year: take the one that lands nearest to today. */
export function yearless(raw: string, today = istToday()): string {
  const m = /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[a-z]*(?:\s+(\d{4}))?/.exec(raw);
  const k = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  if (!m || k < 0) return "";
  const md = `${String(k + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (m[3]) return `${m[3]}-${md}`;
  const y = Number(today.slice(0, 4));
  return [y - 1, y, y + 1].map((v) => `${v}-${md}`).reduce((a: string, b: string) => (Math.abs(daysUntil(b, today)) < Math.abs(daysUntil(a, today)) ? b : a));
}

interface IpoBoard { cols: string[]; rows: string[][] }

/** Desk 83's "upcoming" board → open, close and listing events. */
export function ipoEvents(board: IpoBoard | undefined): CalEvent[] {
  if (!board) return [];
  const at = (re: RegExp) => board.cols.findIndex((c) => re.test(c));
  const [nm, sub, px, list] = [at(/^name/i), at(/subscription period/i), at(/price/i), at(/listing/i)];
  if (nm < 0 || sub < 0) return [];
  const out: CalEvent[] = [];
  for (const r of board.rows) {
    // Rows under a name are its bid-by-category breakdown, with no date range.
    const dates: string[] = (r[sub] ?? "").replace(/\s+/g, " ").match(/\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3}[a-z]*(?:\s+\d{4})?/g) ?? [];
    if (!dates.length) continue;
    const name = r[nm].replace(/\s+/g, " ").replace(/\b(BSE|NSE)\b.*$/, "").trim();
    const price = px >= 0 && /\d/.test(r[px] ?? "") ? r[px].replace(/\s+/g, " ").trim() : "PRICE BAND NOT OUT";
    const base = { kind: "IPO" as const, symbol: null, source: "SCREENER.IN IPO BOARD", link: "https://www.screener.in/ipo/" };
    out.push({ ...base, date: yearless(dates[0]), title: `${name} IPO OPENS`, detail: price });
    if (dates[1]) out.push({ ...base, date: yearless(dates[1]), title: `${name} IPO CLOSES`, detail: price });
    const ld = list >= 0 ? yearless(r[list] ?? "") : "";
    if (ld) out.push({ ...base, date: ld, title: `${name} LISTS`, detail: price });
  }
  return out.filter((e) => e.date);
}

interface MacroRow { date: string; timeIST?: string; event: string; period?: string; prior?: string; imp?: string; group?: string }

export function macroEvents(rows: MacroRow[]): CalEvent[] {
  return rows.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date)).map((r) => ({
    date: r.date, kind: "MACRO", symbol: null, title: r.event,
    detail: [r.period, r.timeIST && `${r.timeIST} IST`, r.prior && r.prior !== "—" && `PRIOR ${r.prior}`, r.imp === "HIGH" && "HIGH IMPACT"].filter(Boolean).join(" · "),
    source: "FRED RELEASE CALENDAR",
  }));
}

/** Sorted, one row per event. Securities' own rows beat a vaguer duplicate. */
export function mergeEvents(list: CalEvent[]): CalEvent[] {
  const seen = new Map<string, CalEvent>();
  for (const e of list) {
    // Two sources often report one results date or ex-date for a company.
    const k = e.symbol ? `${e.symbol}|${e.date}|${e.kind}` : `${e.title.toUpperCase()}|${e.date}`;
    const cur = seen.get(k);
    if (!cur || (cur.estimated && !e.estimated)) { seen.set(k, e); continue; }
    if (e.estimated && !cur.estimated) continue;
    if (!cur.detail && e.detail) seen.set(k, e);
    // A bonus and a split, or two dividends, can share one ex-date.
    else if ((e.kind === "SPLIT" || e.kind === "EXDIV") && e.source === cur.source && e.detail && !cur.detail.includes(e.detail)) {
      seen.set(k, { ...cur, detail: `${cur.detail} + ${e.detail}` });
    }
  }
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date) || EVENT_KINDS.indexOf(a.kind) - EVENT_KINDS.indexOf(b.kind) || a.title.localeCompare(b.title));
}

export interface CalFilter { kinds: Set<EventKind>; symbols: Set<string> | null; from: string; to: string }

/** A symbol filter narrows company events. Market-wide ones are ruled by kind. */
export function filterEvents(list: CalEvent[], f: CalFilter): CalEvent[] {
  const company = new Set<EventKind>(["RESULTS", "BOARD", "EXDIV", "SPLIT"]);
  return list.filter((e) =>
    f.kinds.has(e.kind) && e.date >= f.from && e.date <= f.to &&
    (!f.symbols || !company.has(e.kind) || (e.symbol !== null && f.symbols.has(e.symbol))));
}

/** Soonest event for one security from today on. */
export function nextEvent(list: CalEvent[], symbol: string, today = istToday()): CalEvent | null {
  return list.filter((e) => e.symbol === symbol && e.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
}

// ---------- ICS ----------

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** RFC 5545 caps a line at 75 octets; continuation lines start with a space. */
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = "", cur = "", size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 74) { out += `${cur}\r\n `; cur = ""; size = 1; }
    cur += ch; size += n;
  }
  return out + cur;
}

export function toICS(events: CalEvent[], now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const day = (d: string, add = 0) => new Date(Date.parse(d) + add * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Bullion Board//CAL//EN", "CALSCALE:GREGORIAN"];
  for (const e of events) {
    const uid = `${e.date}-${e.kind}-${(e.symbol ?? "") + e.title}`.replace(/[^A-Za-z0-9-]+/g, "").slice(0, 120);
    lines.push(
      "BEGIN:VEVENT", `UID:${uid}@bullion-board`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day(e.date)}`, `DTEND;VALUE=DATE:${day(e.date, 1)}`,
      `SUMMARY:${icsText(`${e.title}${e.estimated ? " (ESTIMATED DATE)" : ""}`)}`,
      `DESCRIPTION:${icsText([e.detail, `SOURCE: ${e.source}`].filter(Boolean).join("\n"))}`,
      ...(e.link ? [`URL:${e.link}`] : []), "TRANSP:TRANSPARENT", "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
