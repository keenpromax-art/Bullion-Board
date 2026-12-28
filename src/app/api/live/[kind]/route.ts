import { NextRequest, NextResponse } from "next/server";
import { istToday } from "@/lib/calendar";
import { safeText } from "@/lib/export";
import { isMf } from "@/lib/mf";
import { schemes } from "@/lib/mfServer";
import { MAX_SYMBOLS, MON_COLS, monValues, NUM_KEYS, type MonCol } from "@/lib/monitors";
import { screenSnapshot } from "@/lib/nsescreen";
import { runScreen, SCREEN_FIELDS, screenFromQuery } from "@/lib/screen";
import { normalizeTicker } from "@/lib/utils";
import { fetchHistory, fetchQuote } from "@/lib/yahoo";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Tables for Excel's Power Query: /api/live/quotes and /api/live/screen, CSV or JSON.
//
// The feeds are for personal use, so this answers only on the machine running
// the app. A hosted copy stays shut unless its owner sets LIVE_LINK_KEY.
function refused(req: NextRequest): string | null {
  const key = process.env.LIVE_LINK_KEY;
  if (key) return req.nextUrl.searchParams.get("key") === key ? null : "WRONG OR MISSING KEY";
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
  return ["localhost", "127.0.0.1", "[::1]"].includes(host) ? null : "LIVE LINKS WORK ONLY ON THE COMPUTER RUNNING BULLION BOARD";
}

type Cell = string | number | null;
interface Table { head: string[]; rows: Cell[][] }

async function quotes(q: URLSearchParams): Promise<Table> {
  const syms = [...new Set((q.get("symbols") ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => normalizeTicker(s)))].slice(0, MAX_SYMBOLS);
  if (!syms.length) throw new Error("ADD ?symbols=RELIANCE,TCS");
  const asked = (q.get("cols") ?? "").split(",").filter((c): c is MonCol => NUM_KEYS.includes(c as MonCol));
  const cols = asked.length ? asked : NUM_KEYS;
  const funds = syms.some(isMf) ? await schemes().catch(() => []) : [];
  const out = new Map<string, Cell[]>(), queue = [...syms];
  const run = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const sym = s;
      if (isMf(sym)) {
        const f = funds.find((x) => `MF:${x.code}` === sym);
        out.set(sym, [sym, ...cols.map((c) => (c === "price" ? f?.nav ?? null : null)), f?.date ?? null]);
        continue;
      }
      const [live, bars] = await Promise.all([fetchQuote(sym).catch(() => null), fetchHistory(sym, "1y", "1d").catch(() => [])]);
      const v = monValues(bars, live && { price: live.regularMarketPrice ?? null, chg: live.regularMarketChangePercent ?? null, volume: live.regularMarketVolume ?? null });
      out.set(sym, [sym, ...cols.map((c) => { const x = v[c]; return typeof x === "number" && isFinite(x) ? Math.round(x * 1e4) / 1e4 : null; }), live || bars.length ? new Date().toISOString() : null]);
    }
  };
  await Promise.all([run(), run(), run(), run()]);
  return { head: ["SYMBOL", ...cols.map((c) => MON_COLS[c].label), "READ AT"], rows: syms.map((s) => out.get(s)!) };
}

async function screen(q: URLSearchParams): Promise<Table> {
  const s = screenFromQuery(q), { snap } = await screenSnapshot();
  return {
    head: ["SYMBOL", "COMPANY", "SECTOR", ...s.cols.flatMap((k) => (k === "de" ? ["D/E FROM", "D/E TO"] : [SCREEN_FIELDS[k].label])), "SNAPSHOT"],
    rows: runScreen(snap.rows, s).map((r) => [r.symbol, r.name, r.sector || null, ...s.cols.flatMap((k): Cell[] => (k === "de" ? [r.deLo, r.deHi] : [r[k]])), snap.builtAt]),
  };
}

const csv = (v: Cell) => { const s = safeText(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const no = refused(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  const q = req.nextUrl.searchParams, read = { quotes, screen }[kind];
  if (!read) return NextResponse.json({ error: "USE /api/live/quotes OR /api/live/screen" }, { status: 404 });
  try {
    const t = await read(q);
    if (q.get("format") === "json") return NextResponse.json(t.rows.map((r) => Object.fromEntries(t.head.map((h, i) => [h, r[i]]))));
    // An empty cell is an unknown figure. The byte-order mark makes Excel read UTF-8.
    return new NextResponse(`\uFEFF${[t.head, ...t.rows].map((r) => r.map(csv).join(",")).join("\r\n")}\r\n`, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `inline; filename="${kind}-${istToday()}.csv"`, "Cache-Control": "no-store" },
    });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "COULD NOT BUILD THE TABLE" }, { status: 502 });
  }
}
