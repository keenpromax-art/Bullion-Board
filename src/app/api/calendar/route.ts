import { NextRequest, NextResponse } from "next/server";
import { actionKind, istToday, meetingKind, mergeEvents, MPC_FY27, MPC_SOURCE, type CalendarLeg, type CalEvent } from "@/lib/calendar";
import { boardMeetings, corporateActions, nseDay } from "@/lib/nserss";
import { fetchText, fromCache, putCache } from "@/lib/fi/providers";
import { rbiDebt, rbiDate } from "@/lib/fi/rbi";
import { yahooQuoteSummary } from "@/lib/yahoo";
import { nseGet } from "@/lib/nse";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_SYMBOLS = 60;

async function pool<T, R>(arr: T[], n: number, fn: (x: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(arr.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, arr.length) }, async () => {
    while (i < arr.length) {
      const k = i++;
      try { out[k] = { status: "fulfilled", value: await fn(arr[k]) }; } catch (reason) { out[k] = { status: "rejected", reason }; }
    }
  }));
  return out;
}

/** Results and ex-dividend dates Yahoo holds for one company. */
async function companyDates(symbol: string): Promise<CalEvent[]> {
  const key = `cal:${symbol}`;
  const hit = fromCache<CalEvent[]>(key, 6 * 3600_000);
  if (hit) return hit;
  const c = (await yahooQuoteSummary(symbol, "calendarEvents"))?.calendarEvents ?? {};
  const day = (v: any): string => (typeof v?.raw === "number" ? new Date(v.raw * 1000).toISOString().slice(0, 10) : "");
  const short = symbol.replace(/\.(NS|BO)$/, ""), source = "YAHOO FINANCE COMPANY CALENDAR";
  const out: CalEvent[] = [];
  const ed: any[] = c.earnings?.earningsDate ?? [];
  if (day(ed[0])) {
    const range = ed.length > 1 && day(ed[1]) !== day(ed[0]);
    out.push({ date: day(ed[0]), kind: "RESULTS", symbol, title: `${short} RESULTS`, detail: range ? `WINDOW TO ${day(ed[1])}` : "", source, estimated: range || c.earnings?.isEarningsDateEstimate === true });
  }
  if (day(c.exDividendDate)) out.push({ date: day(c.exDividendDate), kind: "EXDIV", symbol, title: `${short} EX-DIVIDEND`, detail: "", source });
  return putCache(key, out);
}

/** The newest MPC minutes name the next meeting. */
async function nextMpc(): Promise<[string, string] | null> {
  const hit = fromCache<[string, string] | null>("cal:mpc", 24 * 3600_000);
  if (hit) return hit;
  const root = "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx";
  const idx = await fetchText(root, { timeoutMs: 15_000 });
  const prid = /prid=(\d+)[^>]*>\s*Minutes of the Monetary Policy Committee/i.exec(idx)?.[1];
  if (!prid) return null;
  const text = (await fetchText(`${root}?prid=${prid}`, { timeoutMs: 15_000 })).replace(/<[^>]+>/g, " ").replace(/&nbsp;|\s+/g, " ");
  const m = /next meeting of the MPC is scheduled[^.]*?([A-Z][a-z]+) (\d{1,2})(?:,? \d{1,2})*(?: to | and |, and )(\d{1,2}),? (\d{4})/i.exec(text);
  if (!m) return null;
  const a = rbiDate(`${m[1]} ${m[2]}, ${m[4]}`), b = rbiDate(`${m[1]} ${m[3]}, ${m[4]}`);
  return a && b ? putCache("cal:mpc", [a, b] as [string, string]) : null;
}

/** Expiry dates exactly as NSE lists them, so holidays are already applied. */
async function expiries(symbol: string): Promise<string[]> {
  const key = `cal:exp:${symbol}`;
  const hit = fromCache<string[]>(key, 6 * 3600_000);
  if (hit) return hit;
  const r = await nseGet(`https://www.nseindia.com/api/option-chain-contract-info?symbol=${symbol}`);
  if (!r.ok) throw new Error(`NSE ${r.status}`);
  const j = await r.json();
  const list: string[] = (j?.expiryDates ?? j?.records?.expiryDates ?? []).map(nseDay).filter(Boolean);
  if (!list.length) throw new Error("NO EXPIRIES");
  return putCache(key, list);
}

export async function GET(req: NextRequest) {
  const asked = Array.from(new Set((req.nextUrl.searchParams.get("symbols") ?? "").toUpperCase().split(",").map((s) => s.trim())
    .filter((s) => /^[A-Z0-9&.-]{1,24}$/.test(s) && !s.startsWith("^"))));
  const symbols = asked.slice(0, MAX_SYMBOLS);
  const events: CalEvent[] = [];
  const legs: CalendarLeg[] = [];
  const run = async (source: string, fn: () => Promise<{ rows: CalEvent[]; note?: string }>) => {
    try {
      const { rows, note } = await fn();
      events.push(...rows);
      legs.push({ source, ok: true, count: rows.length, note });
    } catch (e: unknown) {
      legs.push({ source, ok: false, count: 0, note: e instanceof Error ? e.message : "FAILED" });
    }
  };

  await Promise.all([
    run("NSE BOARD MEETINGS", async () => ({
      note: "LATEST FILINGS ONLY",
      rows: (await boardMeetings()).map((b) => {
        const kind = meetingKind(b.purpose);
        return { date: b.date, kind, symbol: b.symbol, title: `${b.company.toUpperCase()} ${kind === "RESULTS" ? "RESULTS" : "BOARD MEETING"}`, detail: b.purpose.toUpperCase(), source: "NSE BOARD MEETINGS", link: b.link };
      }),
    })),
    run("NSE CORPORATE ACTIONS", async () => ({
      note: "LATEST FILINGS ONLY",
      rows: (await corporateActions()).map((a) => ({
        date: a.exDate, kind: actionKind(a.purpose), symbol: a.symbol, title: `${a.company.toUpperCase()} EX-DATE`, detail: a.purpose.toUpperCase(),
        source: "NSE CORPORATE ACTIONS", link: "https://www.nseindia.com/companies-listing/corporate-filings-actions",
      })),
    })),
    run("YAHOO COMPANY CALENDAR", async () => {
      const r = await pool(symbols, 6, companyDates);
      const bad = r.filter((x) => x.status === "rejected").length;
      if (symbols.length && bad === symbols.length) throw new Error("NO SYMBOL ANSWERED");
      const note = [bad && `${bad} OF ${symbols.length} SYMBOLS DID NOT ANSWER`, asked.length > symbols.length && `FIRST ${MAX_SYMBOLS} OF ${asked.length} SYMBOLS`].filter(Boolean).join(" · ");
      return { rows: r.flatMap((x) => (x.status === "fulfilled" ? x.value : [])), note: note || undefined };
    }),
    run("RBI AUCTIONS", async () => {
      const d = await rbiDebt();
      if (!d.leg.ok && !d.upcoming.length) throw new Error(d.leg.errors[0] ?? "RBI DID NOT ANSWER");
      return { rows: d.upcoming.map((u) => ({
        date: u.auctionDate, kind: "RBI", symbol: null, title: `${u.name} AUCTION`,
        detail: isFinite(u.amountCr) ? `₹${u.amountCr.toLocaleString("en-IN")} CR` : "SIZE NOT GIVEN", source: "RBI PRESS RELEASES", link: u.href,
      })) };
    }),
    run("RBI MPC SCHEDULE", async () => {
      const next = await nextMpc().catch(() => null);
      const all = next && !MPC_FY27.some(([, b]) => b === next[1]) ? [...MPC_FY27, next] : MPC_FY27;
      return { rows: all.map(([a, b]) => ({ date: b, kind: "MPC", symbol: null, title: "RBI MPC DECISION", detail: `MEETING ${a} TO ${b}`, source: "RBI PRESS RELEASES", link: MPC_SOURCE })) };
    }),
    run("NSE F&O EXPIRIES", async () => {
      // nseGet shares one cookie jar, so these run in turn.
      const nifty = await expiries("NIFTY"), monthly = new Set(await expiries("BANKNIFTY").catch(() => []));
      return { rows: nifty.map((d) => ({
        date: d, kind: "EXPIRY", symbol: null, title: monthly.has(d) ? "MONTHLY F&O EXPIRY" : "NIFTY EXPIRY",
        detail: monthly.has(d) ? "NIFTY, BANK NIFTY" : "NIFTY OPTIONS", source: "NSE CONTRACT LIST",
      })) };
    }),
  ]);

  return NextResponse.json({ events: mergeEvents(events.filter((e) => e.date)), legs, asOf: istToday() });
}
