"use client";

// CAL (133) — results, board meetings, ex-dates, IPOs, macro releases, RBI
// auctions, MPC decisions and F&O expiries on one agenda, with ICS export.

import { useEffect, useMemo, useState } from "react";
import { ExportButton } from "@/components/ExportKit";
import { daysUntil, EVENT_KINDS, filterEvents, istToday, KIND_LABEL, toICS, type CalEvent, type EventKind } from "@/lib/calendar";
import { saveBlob } from "@/lib/export";
import { mySymbols, useCalendar } from "@/lib/useCalendar";
import { deskLink } from "@/lib/functionMenus";
import { MODULE_MAP } from "@/lib/modules";

type Scope = "ALL" | "WATCHLIST" | "PORTFOLIO" | "BOTH";
const SPANS = [7, 30, 90, 365];
const WEEKDAY = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

export default function CalendarDesk({ symbol, onOpen }: { symbol: string; onOpen?: (funcId: string, symbol: string) => void }) {
  const [mine, setMine] = useState<{ watch: string[]; held: string[] } | null>(null);
  const [scope, setScope] = useState<Scope>("ALL");
  const [span, setSpan] = useState(30);
  const [off, setOff] = useState<Set<EventKind>>(new Set());
  const [msg, setMsg] = useState("");
  useEffect(() => { setMine(mySymbols()); }, []);

  const symbols = useMemo(() => (mine ? [...new Set([symbol, ...mine.held, ...mine.watch])] : [symbol]), [mine, symbol]);
  const { events, legs, loading, reload } = useCalendar(symbols);

  const today = istToday();
  const scopeSet = useMemo(() => {
    if (scope === "ALL" || !mine) return null;
    return new Set(scope === "WATCHLIST" ? mine.watch : scope === "PORTFOLIO" ? mine.held : [...mine.watch, ...mine.held]);
  }, [scope, mine]);
  const kinds = useMemo(() => new Set(EVENT_KINDS.filter((k) => !off.has(k))), [off]);
  const inSpan = useMemo(() => filterEvents(events, { kinds: new Set(EVENT_KINDS), symbols: scopeSet, from: today, to: addDays(today, span) }), [events, scopeSet, today, span]);
  const shown = useMemo(() => inSpan.filter((e) => kinds.has(e.kind)), [inSpan, kinds]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    for (const e of shown) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return [...m.entries()];
  }, [shown]);

  const next = (k: EventKind) => events.find((e) => e.kind === k && e.date >= today && (!scopeSet || !e.symbol || scopeSet.has(e.symbol)));
  const nextCell = (label: string, k: EventKind) => {
    const e = next(k);
    const d = e ? daysUntil(e.date, today) : null;
    return (
      <div className="cell" key={k}>
        <div className="lbl">{label}</div>
        <div className="val">{d === null ? "—" : d === 0 ? "TODAY" : `${d}D`}</div>
        <div className="sub">{e ? `${e.date}${e.symbol ? ` · ${e.symbol.replace(/\.(NS|BO)$/, "")}` : ""}` : loading ? "LOADING" : "NONE PUBLISHED"}</div>
      </div>
    );
  };
  const empty = scope !== "ALL" && mine && scopeSet?.size === 0;
  const failed = legs.filter((l) => !l.ok);
  const busiest = byDay.reduce<[string, CalEvent[]] | null>((a, b) => (!a || b[1].length > a[1].length ? b : a), null);

  function toggle(k: EventKind) {
    setOff((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  }
  function ics() {
    saveBlob(new Blob([toICS(shown)], { type: "text/calendar;charset=utf-8" }), `bullion-calendar-${today}.ics`);
    setMsg(`${shown.length} EVENTS · ICS`);
    setTimeout(() => setMsg(""), 2400);
  }

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        {nextCell("Next results", "RESULTS")}
        {nextCell("Next ex-dividend", "EXDIV")}
        {nextCell("Next F&O expiry", "EXPIRY")}
        {nextCell("Next RBI auction", "RBI")}
        {nextCell("Next MPC decision", "MPC")}
        {nextCell("Next IPO date", "IPO")}
      </div>

      <div className="panel">
        <p className="p-head">Filters</p>
        <div className="toolbar" style={{ flexWrap: "wrap" }}>
          <div className="pills" role="group" aria-label="Securities">
            {(["ALL", "WATCHLIST", "PORTFOLIO", "BOTH"] as Scope[]).map((s) => (
              <button key={s} className={`pill${scope === s ? " active" : ""}`} aria-pressed={scope === s} onClick={() => setScope(s)}>
                {s === "BOTH" ? "WATCHLIST + PORTFOLIO" : s === "ALL" ? "ALL COMPANIES" : `${s} ${mine ? (s === "WATCHLIST" ? mine.watch.length : mine.held.length) : ""}`}
              </button>
            ))}
          </div>
          <div className="pills" role="group" aria-label="Window">
            {SPANS.map((s) => <button key={s} className={`pill${span === s ? " active" : ""}`} aria-pressed={span === s} onClick={() => setSpan(s)}>{s === 365 ? "1Y" : `${s}D`}</button>)}
          </div>
          <button className="ghost" onClick={reload} disabled={loading}>{loading ? "LOADING…" : "↻ REFRESH"}</button>
        </div>
        <div className="pills" style={{ marginTop: 8 }} role="group" aria-label="Event types">
          {EVENT_KINDS.map((k) => (
            <button key={k} className={`pill${off.has(k) ? "" : " active"}`} aria-pressed={!off.has(k)} onClick={() => toggle(k)}>
              {KIND_LABEL[k]} {inSpan.filter((e) => e.kind === k).length}
            </button>
          ))}
        </div>
      </div>

      <div className="panel panel-glow">
        <p className="p-head">Next {span === 365 ? "year" : `${span} days`}</p>
        <p style={{ margin: 0, fontSize: 13 }}>
          {loading && !shown.length ? "LOADING EVENTS…"
            : `${shown.length} EVENTS ON ${byDay.length} DAYS.${busiest && busiest[1].length > 1 ? ` BUSIEST: ${busiest[0]} WITH ${busiest[1].length}.` : ""}`}
          {failed.length > 0 && <span className="neg"> {failed.length} SOURCE{failed.length > 1 ? "S HAVE" : " HAS"} NO DATA, SEE BELOW.</span>}
        </p>
      </div>

      <div className="panel">
        <p className="p-head">Agenda</p>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <button className="ghost" style={{ padding: "5px 9px", fontSize: 11 }} onClick={ics} disabled={!shown.length} title="Open in Google Calendar, Outlook or Apple Calendar">ICS</button>
          <ExportButton desk="133" name="Event calendar" disabled={!shown.length} build={() => ({
            head: ["DATE", "TYPE", "SEC", "EVENT", "DETAIL", "ESTIMATED", "SOURCE"],
            rows: shown.map((e) => [e.date, KIND_LABEL[e.kind], e.symbol, e.title, e.detail, e.estimated ? "YES" : "", e.source]),
          })} />
          <span className="faint" role="status" style={{ fontSize: 11 }}>{msg}</span>
        </div>
        {empty ? (
          <p className="muted">{scope === "PORTFOLIO" ? "YOUR PORTFOLIO IS EMPTY. ADD TRADES ON HOLD." : "YOUR WATCHLIST IS EMPTY. ADD SECURITIES TO IT FIRST."}</p>
        ) : !shown.length ? (
          <p className="muted">{loading ? "LOADING EVENTS…" : "NO EVENT MATCHES THESE FILTERS IN THIS WINDOW."}</p>
        ) : (
          <div className="scrollx">
            <table className="plain">
              <thead><tr><th>DATE</th><th>IN</th><th>TYPE</th><th>EVENT</th><th>DETAIL</th><th>SOURCE</th></tr></thead>
              <tbody>
                {byDay.flatMap(([d, list]) => list.map((e, i) => (
                  <tr key={`${d}-${i}`}>
                    <td style={{ whiteSpace: "nowrap" }}>{i === 0 ? <strong>{WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()]} {d}</strong> : ""}</td>
                    <td className="faint">{i === 0 ? (daysUntil(d, today) === 0 ? "TODAY" : `${daysUntil(d, today)}D`) : ""}</td>
                    <td><span className="badge">{KIND_LABEL[e.kind]}</span></td>
                    <td>
                      {e.symbol ? (
                        onOpen
                          ? <button className="term-panel-sym as-btn" onClick={() => onOpen("17", e.symbol as string)}>{e.title}</button>
                          : <a className="sec" href={deskLink(MODULE_MAP["17"], e.symbol)}>{e.title}</a>
                      ) : e.title}
                      {e.estimated && <span className="faint"> · ESTIMATED DATE</span>}
                    </td>
                    <td className="muted" style={{ whiteSpace: "normal", maxWidth: 380 }}>{e.detail || "—"}</td>
                    <td className="faint">{e.link ? <a href={e.link} target="_blank" rel="noopener noreferrer">{e.source}</a> : e.source}</td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <p className="p-head">Sources</p>
        <div className="scrollx">
          <table className="plain">
            <thead><tr><th>SOURCE</th><th>STATE</th><th style={{ textAlign: "right" }}>EVENTS</th><th>NOTE</th></tr></thead>
            <tbody>
              {legs.map((l) => (
                <tr key={l.source}>
                  <td>{l.source}</td>
                  <td><span className={`badge ${l.ok ? "ok" : "bad"}`}>{l.ok ? "OK" : "NO DATA"}</span></td>
                  <td style={{ textAlign: "right" }}>{l.ok ? l.count : "—"}</td>
                  <td className="faint" style={{ whiteSpace: "normal" }}>{/FRED key/i.test(l.note ?? "") ? <>NEEDS A FREE FRED KEY. <a href="/settings" style={{ textDecoration: "underline" }}>ADD IT IN SETTINGS</a></> : l.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="faint" style={{ fontSize: 11 }}>
        NSE&apos;S FREE FEEDS LIST ONLY THE NEWEST BOARD MEETINGS AND CORPORATE ACTIONS AND RESTART EACH MIDNIGHT, SO OTHER COMPANIES CAN BE MISSING. RESULTS DATES MARKED ESTIMATED ARE YAHOO&apos;S ESTIMATE, NOT THE COMPANY&apos;S NOTICE. EXPIRY DATES ARE NSE&apos;S OWN LIST, HOLIDAYS INCLUDED.
      </p>
    </div>
  );
}
