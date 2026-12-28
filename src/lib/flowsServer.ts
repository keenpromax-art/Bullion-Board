// Fetches NSE's end-of-day derivatives files and the NSDL and SEBI flow tables.
// Server-side only. Only NSE's public archive is used, never its website API.

import { promises as fs } from "fs";
import path from "path";
import { istToday } from "./calendar";
import { fetchText, fromCache, putCache } from "./fi/providers";
import { tableRows } from "./fi/rbi";
import { futuresBoard, indexOptions, parseBhav, parseNsdlMonth, parseNsdlYear, parseParticipantOi, parseSebiMf, type CashFlows, type FlowPayload, type OiDay } from "./flows";
import { nseArchiveHeaders, nseBhavcopy } from "./nse";

const ARCHIVE = "https://nsearchives.nseindia.com/content/";
const FILE = path.join(process.cwd(), "data", "flows.json");
const INDICES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"];
const SESSIONS = 30;

interface Disk { oi: Record<string, OiDay>; iv: FlowPayload["iv"]; last: FlowPayload | null }
let disk: Disk | null = null;
async function load(): Promise<Disk> {
  if (!disk) {
    try { const d = JSON.parse(await fs.readFile(FILE, "utf8")); disk = { oi: d.oi ?? {}, iv: d.iv ?? [], last: d.last ?? null }; }
    catch { disk = { oi: {}, iv: [], last: null }; }
  }
  return disk;
}

const weekdays = (n: number): string[] => {
  const out: string[] = [], d = new Date(`${istToday()}T00:00:00Z`);
  for (; out.length < n; d.setUTCDate(d.getUTCDate() - 1)) if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  return out;
};

async function oiHistory(d: Disk): Promise<{ days: OiDay[]; failed: number }> {
  const want = weekdays(SESSIONS).filter((x) => !d.oi[x]);
  let failed = 0;
  const run = async () => {
    for (let x = want.shift(); x; x = want.shift()) {
      try {
        const [y, m, dd] = x.split("-");
        const p = parseParticipantOi(await fetchText(`${ARCHIVE}nsccl/fao_participant_oi_${dd}${m}${y}.csv`, { headers: nseArchiveHeaders() }), x);
        if (p) d.oi[x] = p;
      } catch (e) { if (!/HTTP 404/.test(String(e))) failed++; } // 404 = holiday, or not published yet
    }
  };
  await Promise.all([run(), run(), run(), run()]);
  return { days: Object.values(d.oi).sort((a, b) => a.date.localeCompare(b.date)).slice(-SESSIONS), failed };
}

async function build(): Promise<FlowPayload> {
  const d = await load();
  const gaps: string[] = [];
  const [oi, file] = await Promise.all([oiHistory(d), (async () => {
    for (const date of weekdays(8)) {
      if (d.last?.date === date) return null;
      const csv = await nseBhavcopy("FO", date);
      if (csv) return { date, rows: parseBhav(csv) };
    }
    throw new Error("NO NSE DERIVATIVES FILE IN THE LAST EIGHT WEEKDAYS");
  })().catch((e: unknown) => {
    // The last saved session still stands, dated, when NSE cannot be read.
    if (!d.last) throw new Error(e instanceof Error && /^NSE|^NO NSE/.test(e.message) ? e.message : "NSE'S DERIVATIVES ARCHIVE DID NOT ANSWER");
    gaps.push(`NSE'S LATEST DERIVATIVES FILE DID NOT LOAD. SHOWING ${d.last.date}`);
    return null;
  })]);
  if (oi.failed) gaps.push(`${oi.failed} DAYS OF PARTICIPANT FILES DID NOT LOAD`);
  let out: FlowPayload;
  if (file) {
    const options = INDICES.flatMap((s) => indexOptions(file.rows, file.date, s) ?? []);
    const iv = (s: string) => options.find((o) => o.sym === s)?.iv ?? null;
    d.iv = [...d.iv.filter((x) => x.date !== file.date), { date: file.date, NIFTY: iv("NIFTY"), BANKNIFTY: iv("BANKNIFTY") }].sort((a, b) => a.date.localeCompare(b.date)).slice(-750);
    out = { date: file.date, oi: oi.days, futures: futuresBoard(file.rows, file.date), options, iv: d.iv, gaps };
  } else out = { ...d.last!, oi: oi.days, iv: d.iv, gaps };
  d.last = out;
  try { await fs.mkdir(path.dirname(FILE), { recursive: true }); await fs.writeFile(FILE, JSON.stringify(d), "utf8"); } catch { /* read-only host: history lives in memory */ }
  return out;
}

let building: Promise<FlowPayload> | null = null;
export async function flowBoard(): Promise<FlowPayload> {
  const hit = fromCache<FlowPayload>("flows:board", 20 * 60_000);
  if (hit) return hit;
  return (building ??= build().then((p) => (p.gaps.length ? p : putCache("flows:board", p))).finally(() => { building = null; }));
}

export async function cashFlows(): Promise<CashFlows> {
  const hit = fromCache<CashFlows>("flows:cash", 30 * 60_000);
  if (hit) return hit;
  const NSDL = "https://www.fpi.nsdl.co.in/web/Reports/";
  const gaps: string[] = [];
  const leg = async <T,>(url: string, name: string, read: (rows: string[][], html: string) => T, none: T): Promise<T> => {
    try { const html = await fetchText(url, { timeoutMs: 20_000 }); return read(tableRows(html), html); } catch { gaps.push(`${name} DID NOT ANSWER`); return none; }
  };
  const [fpi, yr, mf] = await Promise.all([
    leg(`${NSDL}Monthly.aspx`, "NSDL DAILY TABLE", (r) => parseNsdlMonth(r), []),
    leg(`${NSDL}Yearwise.aspx?RptType=6`, "NSDL MONTHLY TABLE", (r, h) => ({ months: parseNsdlYear(r), year: Number(/Calendar Year - (\d{4})/.exec(h)?.[1]) || null }), { months: [], year: null as number | null }),
    leg("https://www.sebi.gov.in/sebiweb/other/OtherAction.do?doMfd=yes&type=1", "SEBI FUND TABLE", (r) => parseSebiMf(r), null),
  ]);
  if (!fpi.length && !yr.months.length && !mf) throw new Error(gaps.join(". ") || "THE FLOW TABLES CHANGED SHAPE");
  const out: CashFlows = { fpi, months: yr.months, year: yr.year, mf, gaps };
  return gaps.length ? out : putCache("flows:cash", out);
}
