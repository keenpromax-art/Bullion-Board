"use client";

// XPRT (134) — one-page security tearsheet, laid out for paper. PRINT copies
// the sheet to the top of the document so the same button works from a full
// page and from a workspace panel.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LineChart } from "@/components/charts";
import { ExportButton } from "@/components/ExportKit";
import { KIND_LABEL, nextEvent, type CalendarPayload } from "@/lib/calendar";
import { rsi, sma } from "@/lib/indicators";

const n = (v: unknown, d = 2) => (typeof v === "number" && isFinite(v) ? v.toLocaleString("en-IN", { maximumFractionDigits: d }) : "—");
const pc = (v: unknown, d = 1) => (typeof v === "number" && isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
const ratio = (v: unknown) => (typeof v === "number" && isFinite(v) ? `${(v * 100).toFixed(1)}%` : "—");

interface Leg { data: any; err: string }
const NONE: Leg = { data: null, err: "" };

export default function TearsheetDesk({ symbol }: { symbol: string }) {
  const [hist, setHist] = useState<Leg>(NONE);
  const [co, setCo] = useState<Leg>(NONE);
  const [st, setSt] = useState<Leg>(NONE);
  const [cal, setCal] = useState<Leg>(NONE);
  const [loading, setLoading] = useState(true);
  const [at, setAt] = useState<Date | null>(null);
  const [tick, setTick] = useState(0);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const q = encodeURIComponent(symbol);
    const leg = async (url: string, set: (l: Leg) => void) => {
      set(NONE);
      try {
        const r = await fetch(url, { cache: "no-store" });
        const j = await r.json();
        if (!r.ok || j?.error) throw new Error(j?.error ?? `HTTP ${r.status}`);
        if (alive) set({ data: j, err: "" });
      } catch (e) { if (alive) set({ data: null, err: e instanceof Error ? e.message : "FAILED" }); }
    };
    setLoading(true);
    Promise.all([
      leg(`/api/history?symbol=${q}&range=1y&interval=1d`, setHist), leg(`/api/company?symbol=${q}`, setCo),
      leg(`/api/statements?symbol=${q}`, setSt), leg(`/api/calendar?symbols=${q}`, setCal),
    ]).finally(() => { if (alive) { setLoading(false); setAt(new Date()); } });
    return () => { alive = false; };
  }, [symbol, tick]);

  const tape = useMemo(() => {
    const bars: Array<{ date: string; close: number; high: number; low: number; volume: number }> = hist.data?.bars ?? [];
    if (bars.length < 2) return null;
    const c = bars.map((b) => b.close), last = c[c.length - 1];
    const back = (k: number) => (c.length > k ? (last / c[c.length - 1 - k] - 1) * 100 : null);
    const lr = c.slice(1).map((v, i) => Math.log(v / c[i]));
    const mean = lr.reduce((a, b) => a + b, 0) / lr.length;
    const vol = Math.sqrt(lr.reduce((a, b) => a + (b - mean) ** 2, 0) / (lr.length - 1)) * Math.sqrt(252) * 100;
    return {
      dates: bars.map((b) => b.date), c, last, vol, asOf: bars[bars.length - 1].date,
      d1: back(1), m1: back(21), m3: back(63), y1: (last / c[0] - 1) * 100,
      hi: Math.max(...bars.map((b) => b.high)), lo: Math.min(...bars.map((b) => b.low)),
      rsi: rsi(c, 14).at(-1) ?? null, s50: sma(c, 50).at(-1) ?? null, s200: sma(c, 200).at(-1) ?? null, line50: sma(c, 50),
    };
  }, [hist]);

  const p = co.data?.profile;
  const v = p?.valuation ?? {};
  const inr = p?.currency === "INR";
  const unit = inr ? "₹" : `${p?.currency ?? ""} `;
  const facts: Array<[string, string]> = [
    ["MARKET CAP", typeof v.mktCap === "number" ? (inr ? `₹${n(v.mktCap / 1e7, 0)} CR` : `${unit}${n(v.mktCap / 1e9, 1)} BN`) : "—"],
    ["P/E TRAILING", n(v.trailPE, 1)], ["P/E FORWARD", n(v.fwdPE, 1)], ["PRICE TO BOOK", n(v.pb)], ["EV / EBITDA", n(v.evEbitda, 1)],
    ["EPS TRAILING", n(v.trailEps)], ["DIVIDEND YIELD", ratio(p?.dividends?.yield)], ["BETA", n(p?.price?.beta)],
  ];
  const perf: Array<[string, string]> = [
    ["1 DAY", pc(tape?.d1)], ["1 MONTH", pc(tape?.m1)], ["3 MONTHS", pc(tape?.m3)], ["1 YEAR", pc(tape?.y1)],
    ["52W HIGH", n(tape?.hi)], ["52W LOW", n(tape?.lo)], ["RSI 14", n(tape?.rsi, 0)], ["VOLATILITY, 1Y", tape ? `${tape.vol.toFixed(0)}%` : "—"],
  ];
  const q = st.data?.qtr;
  const pick = (re: RegExp) => (q?.rows ?? []).find((r: any) => re.test(r.label));
  const lines = [pick(/^total revenue|^sales/i), pick(/^operating (profit|income)|^ebitda/i), pick(/^net (profit|income)/i)].filter(Boolean);
  const periods: string[] = q?.periods ?? [];
  const next = cal.data ? nextEvent((cal.data as CalendarPayload).events, symbol) : null;
  const blocked = [["PRICES", hist], ["PROFILE", co], ["RESULTS", st], ["EVENTS", cal]].filter(([, l]) => (l as Leg).err).map(([k]) => k as string);
  const read = tape && tape.s50 !== null && tape.s200 !== null
    ? `PRICE IS ${tape.last >= tape.s50 ? "ABOVE" : "BELOW"} ITS 50-DAY AND ${tape.last >= tape.s200 ? "ABOVE" : "BELOW"} ITS 200-DAY AVERAGE, ${Math.abs((tape.last / tape.hi - 1) * 100).toFixed(1)}% UNDER THE 52-WEEK HIGH.`
    : "";

  const print = useCallback(() => {
    if (!sheet.current) return;
    const root = document.createElement("div");
    root.className = "print-root";
    root.appendChild(sheet.current.cloneNode(true));
    document.body.appendChild(root);
    document.body.classList.add("printing");
    const done = () => { root.remove(); document.body.classList.remove("printing"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
  }, []);

  const cell = ([k, x]: [string, string]) => <div className="kv" key={k}><span className="muted">{k}</span><strong>{x}</strong></div>;

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="panel">
        <div className="toolbar">
          <button className="btn" onClick={print} disabled={loading || !tape}>PRINT OR SAVE PDF</button>
          <ExportButton desk="134" name={`${symbol} tearsheet`} disabled={loading || !tape} build={() => [
            { name: "SUMMARY", head: ["ITEM", "VALUE"], rows: [["LAST", tape?.last ?? null], ...perf, ...facts] },
            { name: "QUARTERS", head: ["LINE", ...periods], rows: lines.map((r: any) => [r.label, ...r.values]) },
            { name: "PRICES", head: ["DATE", "CLOSE"], rows: (tape?.dates ?? []).map((d, i) => [d, tape?.c[i] ?? null]) },
          ]} />
          <button className="ghost" onClick={() => setTick((x) => x + 1)} disabled={loading}>{loading ? "LOADING…" : "↻ REFRESH"}</button>
        </div>
        {blocked.length > 0 && <p className="neg" style={{ margin: "8px 0 0" }}>NO ANSWER FOR {blocked.join(", ")}. THOSE FIELDS SHOW —.</p>}
      </div>

      {!tape ? <div className="panel"><p className={hist.err ? "neg" : "muted"}>{hist.err ? `NO PRICE HISTORY FOR ${symbol}: ${hist.err}` : "BUILDING THE SHEET…"}</p></div> : (
        <div className="panel tearsheet" ref={sheet}>
          <div className="ts-head">
            <div>
              <div className="sec" style={{ fontSize: 22, fontWeight: 600 }}>{p?.name ?? symbol}</div>
              <div className="muted" style={{ fontSize: 11 }}>{[symbol, p?.sector, p?.industry].filter(Boolean).join(" · ").toUpperCase()}</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 22, fontWeight: 600 }}>{unit}{n(tape.last)}</div>
              <div className={(tape.d1 ?? 0) >= 0 ? "pos" : "neg"} style={{ fontSize: 12 }}>{pc(tape.d1, 2)} <span className="faint">{tape.asOf}</span></div>
            </div>
          </div>
          <LineChart height={170} dates={tape.dates} series={[{ label: "CLOSE", color: "var(--amber)", values: tape.c }, { label: "SMA 50", color: "var(--sub)", values: tape.line50 as number[], dashed: true }]} />
          {read && <p style={{ fontSize: 12, margin: "8px 0" }}>{read}</p>}
          <div className="ts-cols">
            <div><p className="p-head">Performance</p>{perf.map(cell)}</div>
            <div><p className="p-head">Valuation</p>{facts.map(cell)}</div>
          </div>
          <p className="p-head" style={{ marginTop: 10 }}>Quarterly results{st.data?.unit ? ` — ${st.data.unit}` : ""}</p>
          {lines.length ? (
            <table className="plain">
              <thead><tr><th>LINE</th>{periods.map((x) => <th key={x} style={{ textAlign: "right" }}>{x}</th>)}</tr></thead>
              <tbody>{lines.map((r: any) => <tr key={r.label}><td>{r.label.toUpperCase()}</td>{r.values.map((x: number | null, i: number) => <td key={i} style={{ textAlign: "right" }}>{n(x, 0)}</td>)}</tr>)}</tbody>
            </table>
          ) : <p className="muted">{loading ? "LOADING RESULTS…" : "NO QUARTERLY RESULTS AVAILABLE."}</p>}
          <p style={{ fontSize: 12, margin: "10px 0 0" }}>NEXT EVENT: {next ? `${KIND_LABEL[next.kind]} ${next.date}${next.estimated ? " (ESTIMATED)" : ""}` : "NONE PUBLISHED"}</p>
          <p className="faint" style={{ fontSize: 10, margin: "8px 0 0" }}>
            SOURCES: YAHOO FINANCE PRICES AND PROFILE, {st.data?.sourceDetail ? String(st.data.sourceDetail).toUpperCase() : "COMPANY FILINGS"} RESULTS, NSE AND YAHOO EVENTS. FETCHED {at ? at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }).toUpperCase() : "—"} IST. PRICES ARE DELAYED. NOT INVESTMENT ADVICE. BULLION BOARD.
          </p>
        </div>
      )}
      <p className="faint" style={{ fontSize: 11 }}>TO KEEP A PDF, PICK SAVE AS PDF IN THE PRINT WINDOW. OTHER DESKS EXPORT FROM THE EXPORT MENU IN THEIR HEADER.</p>
    </div>
  );
}
