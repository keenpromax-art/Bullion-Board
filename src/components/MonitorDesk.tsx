"use client";

// MON (137) — a live grid of chosen tickers and columns with colour rules.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExportButton, LiveLink } from "@/components/ExportKit";
import { alertState, ruleText, type Alert } from "@/lib/alerts";
import { ALERT_EVENT } from "@/lib/alertRunner";
import { daysUntil, istToday, KIND_LABEL, nextEvent } from "@/lib/calendar";
import { deskLink } from "@/lib/functionMenus";
import { MODULE_MAP } from "@/lib/modules";
import {
  loadMonitors, MAX_SYMBOLS, MON_COLS, MON_KEYS, monValues, newMonitor, NUM_KEYS, saveMonitors, showMon, toneOf,
  type MonBar, type MonCol, type Monitor, type MonitorBook, type MonRule,
} from "@/lib/monitors";
import { store } from "@/lib/store";
import { pool } from "@/lib/useBook";
import { isCompany, mySymbols, useCalendar } from "@/lib/useCalendar";
import { normalizeTicker } from "@/lib/utils";

const POLL_MS = 60_000, BARS_MS = 10 * 60_000;
const right = { textAlign: "right" } as const;
const TONE = { amber: "var(--amber)", green: "var(--green)", red: "var(--red)" };
interface Live { price: number | null; chg: number | null; volume: number | null }
interface Feed { live: Live | null; bars: MonBar[]; barsAt: number; failed: boolean }
const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : null);
const short = (s: string) => s.replace(/\.NS$/, "");

export default function MonitorDesk({ symbol, onOpen }: { symbol: string; onOpen?: (funcId: string, symbol: string) => void }) {
  const [book, setBook] = useState<MonitorBook | null>(null);
  const [feeds, setFeeds] = useState<Record<string, Feed>>({});
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [add, setAdd] = useState("");
  const [name, setName] = useState("");
  const [edit, setEdit] = useState(false);
  const [msg, setMsg] = useState("");
  const [sort, setSort] = useState<{ col: MonCol; desc: boolean } | null>(null);

  useEffect(() => {
    setBook(loadMonitors(() => { const { watch, held } = mySymbols(); return [...new Set([...held, ...watch])].slice(0, 12); }));
    const pull = () => setAlerts(store.getAlerts());
    pull();
    window.addEventListener(ALERT_EVENT, pull);
    window.addEventListener("storage", pull);
    return () => { window.removeEventListener(ALERT_EVENT, pull); window.removeEventListener("storage", pull); };
  }, []);

  const mon = book?.monitors[book.active] ?? null;
  const key = mon?.symbols.join(",") ?? "";
  const save = (b: MonitorBook) => { setBook(b); if (!saveMonitors(b)) setMsg("STORAGE IS FULL OR BLOCKED. NOT SAVED."); };
  const patch = (p: Partial<Monitor>) => { if (book) save({ ...book, monitors: book.monitors.map((m, i) => (i === book.active ? { ...m, ...p } : m)) }); };

  const poll = useCallback(async (alive: () => boolean) => {
    if (!key) return;
    setBusy(true);
    await pool(key.split(","), 5, async (s) => {
      const e = encodeURIComponent(s);
      const q = await fetch(`/api/quote?symbol=${e}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      // A quote that came back for another ticker is not this row's price.
      const live: Live | null = q && !q.resolvedFrom ? { price: num(q.regularMarketPrice), chg: num(q.regularMarketChangePercent), volume: num(q.regularMarketVolume) } : null;
      let bars: MonBar[] | null = null;
      if (live && Date.now() - (held.current[s] ?? 0) > BARS_MS) {
        const h = await fetch(`/api/history?symbol=${e}&range=1y&interval=1d`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (Array.isArray(h?.bars) && !h.resolvedFrom) { bars = h.bars; held.current[s] = Date.now(); }
      }
      if (alive()) setFeeds((f) => ({ ...f, [s]: { live: live ?? f[s]?.live ?? null, bars: bars ?? f[s]?.bars ?? [], barsAt: held.current[s] ?? 0, failed: !live } }));
    });
    if (alive()) { setAt(Date.now()); setBusy(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const held = useMemo(() => ({ current: {} as Record<string, number> }), []);

  useEffect(() => {
    let on = true;
    const run = () => { if (document.visibilityState === "visible") void poll(() => on); };
    run();
    const t = setInterval(run, POLL_MS);
    document.addEventListener("visibilitychange", run);
    return () => { on = false; clearInterval(t); document.removeEventListener("visibilitychange", run); };
  }, [poll]);

  const cal = useCalendar(useMemo(() => (key ? key.split(",").filter(isCompany) : []), [key]), false);
  const today = istToday();
  const rows = useMemo(() => {
    const list = (mon?.symbols ?? []).map((s) => {
      const f = feeds[s];
      const v = f ? monValues(f.bars.map((b) => ({ ...b })), f.live) : {};
      const ev = nextEvent(cal.events, s, today);
      const mine = alerts.filter((a) => a.symbol === s);
      const hit = mine.filter((a) => alertState(a, today) === "HIT"), armed = mine.filter((a) => alertState(a, today) === "ARMED");
      return { s, f, v, ev, mine, alert: hit.length ? `${hit.length} HIT` : armed.length ? `${armed.length} ARMED` : "—", hit: hit.length > 0 };
    });
    if (!sort) return list;
    const val = (r: (typeof list)[number]) => (sort.col === "next" ? (r.ev ? daysUntil(r.ev.date, today) : null) : sort.col === "alert" ? r.mine.length : r.v[sort.col] ?? null);
    return [...list].sort((a, b) => { const x = val(a), y = val(b); return x === null ? 1 : y === null ? -1 : sort.desc ? y - x : x - y; });
  }, [mon, feeds, cal.events, alerts, today, sort]);

  if (!book || !mon) return <div className="panel"><p className="muted">LOADING MONITOR…</p></div>;
  const failed = rows.filter((r) => r.f?.failed).length;
  const ups = rows.filter((r) => (r.v.chg ?? 0) > 0).length, downs = rows.filter((r) => (r.v.chg ?? 0) < 0).length;
  const flagged = rows.filter((r) => mon.cols.some((c) => toneOf(mon.rules, c, r.v[c]))).length;
  const chgs = rows.filter((r) => typeof r.v.chg === "number").sort((a, b) => (b.v.chg as number) - (a.v.chg as number));

  function addSymbols(list: string[]) {
    const have = new Set(mon!.symbols), fresh = [...new Set(list)].filter((s) => s && !have.has(s));
    const room = MAX_SYMBOLS - mon!.symbols.length;
    patch({ symbols: [...mon!.symbols, ...fresh.slice(0, room)] });
    setMsg(fresh.length > room ? `A MONITOR HOLDS ${MAX_SYMBOLS}. ${fresh.length - room} LEFT OUT.` : fresh.length ? `${fresh.length} ADDED` : "ALREADY ON THE MONITOR");
  }
  function create() {
    const n = name.trim().toUpperCase().slice(0, 30);
    if (!n || book!.monitors.some((m) => m.name === n)) { setMsg(n ? "THAT NAME IS TAKEN." : "NAME THE MONITOR FIRST."); return; }
    save({ monitors: [...book!.monitors, newMonitor(n, [symbol])], active: book!.monitors.length });
    setName("");
  }
  function drop() {
    if (book!.monitors.length < 2 || !confirm(`DELETE MONITOR ${mon!.name}?`)) return;
    save({ monitors: book!.monitors.filter((_, i) => i !== book!.active), active: 0 });
  }
  const setRule = (i: number, p: Partial<MonRule>) => patch({ rules: mon.rules.map((r, k) => (k === i ? { ...r, ...p } : r)) });

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        <div className="cell"><div className="lbl">Securities</div><div className="val">{rows.length}</div><div className="sub">{failed ? `${failed} NOT ANSWERING` : "OF 40 AT MOST"}</div></div>
        <div className="cell"><div className="lbl">Up / down</div><div className="val"><span className="pos">{ups}</span> / <span className="neg">{downs}</span></div><div className="sub">on the day</div></div>
        <div className="cell"><div className="lbl">Best</div><div className="val">{chgs.length ? `${showMon("chg", chgs[0].v.chg)}%` : "—"}</div><div className="sub">{chgs.length ? short(chgs[0].s) : "—"}</div></div>
        <div className="cell"><div className="lbl">Worst</div><div className="val">{chgs.length ? `${showMon("chg", chgs[chgs.length - 1].v.chg)}%` : "—"}</div><div className="sub">{chgs.length ? short(chgs[chgs.length - 1].s) : "—"}</div></div>
        <div className="cell"><div className="lbl">Flagged</div><div className="val">{flagged}</div><div className="sub">by your colour rules</div></div>
        <div className="cell"><div className="lbl">Updated</div><div className="val" style={{ fontSize: 14 }}>{at ? new Date(at).toLocaleTimeString("en-IN", { hour12: false }) : "—"}</div><div className="sub">{busy ? "REFRESHING" : "EVERY 60 S"}</div></div>
      </div>

      <div className="panel">
        <div className="toolbar" style={{ flexWrap: "wrap" }}>
          <div className="pills" role="group" aria-label="Monitors">
            {book.monitors.map((m, i) => <button key={m.name} className={`pill${i === book.active ? " active" : ""}`} aria-pressed={i === book.active} onClick={() => save({ ...book, active: i })}>{m.name} {m.symbols.length}</button>)}
          </div>
          <input className="box" style={{ width: 190 }} value={add} placeholder="ADD TICKERS, COMMA" aria-label="Add tickers" onChange={(e) => setAdd(e.target.value.toUpperCase())}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && add.trim()) { addSymbols(add.split(/[\s,]+/).filter(Boolean).map((s) => normalizeTicker(s))); setAdd(""); } }} />
          <button className="ghost" aria-expanded={edit} onClick={() => setEdit((v) => !v)}>SET UP</button>
          <ExportButton desk="137" name={`Monitor ${mon.name}`} disabled={!rows.length} build={() => ({
            head: ["SEC", ...mon.cols.map((c) => MON_COLS[c].label)],
            rows: rows.map((r) => [r.s, ...mon.cols.map((c) => (c === "next" ? (r.ev ? `${r.ev.date} ${KIND_LABEL[r.ev.kind]}` : null) : c === "alert" ? r.alert : r.v[c] ?? null))]),
            fetchedAt: at || null,
          })} />
          {rows.length > 0 && <LiveLink path={`/api/live/quotes?symbols=${encodeURIComponent(mon.symbols.join(","))}&cols=${mon.cols.filter((c) => MON_COLS[c].numeric).join(",")}`} />}
          <span className="faint" role="status" style={{ fontSize: 11 }}>{msg}</span>
        </div>
        {edit && (
          <div className="grid" style={{ gap: 8, marginTop: 10 }}>
            <div className="pills" role="group" aria-label="Columns">
              {MON_KEYS.map((c) => <button key={c} className={`pill${mon.cols.includes(c) ? " active" : ""}`} aria-pressed={mon.cols.includes(c)} onClick={() => patch({ cols: mon.cols.includes(c) ? mon.cols.filter((x) => x !== c) : MON_KEYS.filter((x) => x === c || mon.cols.includes(x)) })}>{MON_COLS[c].label}</button>)}
            </div>
            {mon.rules.map((r, i) => (
              <div key={i} className="toolbar">
                <span className="faint" style={{ fontSize: 11 }}>COLOUR</span>
                <select className="box" style={{ width: 150 }} aria-label="Rule column" value={r.col} onChange={(e) => setRule(i, { col: e.target.value as MonCol })}>{NUM_KEYS.map((c) => <option key={c} value={c}>{MON_COLS[c].label}</option>)}</select>
                <select className="box" style={{ width: 100 }} aria-label="Rule test" value={r.op} onChange={(e) => setRule(i, { op: e.target.value as MonRule["op"] })}><option value=">">ABOVE</option><option value="<">BELOW</option></select>
                <input className="box" style={{ width: 90 }} type="number" step="any" aria-label="Rule value" value={r.value} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => { const v = Number(e.target.value); if (isFinite(v)) setRule(i, { value: v }); }} />
                <select className="box" style={{ width: 100 }} aria-label="Rule colour" value={r.tone} onChange={(e) => setRule(i, { tone: e.target.value as MonRule["tone"] })}><option value="amber">AMBER</option><option value="green">GREEN</option><option value="red">RED</option></select>
                <button className="ghost" aria-label="Remove rule" onClick={() => patch({ rules: mon.rules.filter((_, k) => k !== i) })}>✕</button>
              </div>
            ))}
            <div className="toolbar" style={{ flexWrap: "wrap" }}>
              <button className="ghost" onClick={() => patch({ rules: [...mon.rules, { col: "chg", op: ">", value: 3, tone: "green" }] })}>+ COLOUR RULE</button>
              <button className="ghost" onClick={() => addSymbols(mySymbols().watch)}>+ WATCHLIST</button>
              <button className="ghost" onClick={() => addSymbols(mySymbols().held)}>+ PORTFOLIO</button>
              <input className="box" style={{ width: 160 }} value={name} maxLength={30} placeholder="NEW MONITOR NAME" aria-label="New monitor name" onChange={(e) => setName(e.target.value.toUpperCase())} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") create(); }} />
              <button className="ghost" onClick={create}>+ MONITOR</button>
              <button className="ghost" onClick={drop} disabled={book.monitors.length < 2}>DELETE {mon.name}</button>
            </div>
          </div>
        )}
      </div>

      <div className="panel">
        {!rows.length ? <p className="muted">NOTHING ON THIS MONITOR. TYPE TICKERS ABOVE.</p> : (
          <div className="scrollx">
            <table className="plain">
              <thead><tr>
                <th><button className="th-sort" onClick={() => setSort(null)}>SEC</button></th>
                {mon.cols.map((c) => <th key={c} style={right} aria-sort={sort?.col === c ? (sort.desc ? "descending" : "ascending") : "none"}><button className="th-sort" onClick={() => setSort({ col: c, desc: sort?.col === c ? !sort.desc : c !== "next" })}>{MON_COLS[c].label}{sort?.col === c ? (sort.desc ? " ▼" : " ▲") : ""}</button></th>)}
                <th />
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.s}>
                    <td>{onOpen ? <button className="term-panel-sym as-btn" onClick={() => onOpen("17", r.s)}>{short(r.s)}</button> : <a className="sec" href={deskLink(MODULE_MAP["17"], r.s)}>{short(r.s)}</a>}
                      {r.f?.failed && <span className="neg" title="The last refresh failed. Figures are the previous ones."> OLD</span>}</td>
                    {mon.cols.map((c) => {
                      if (c === "next") return <td key={c} style={right} title={r.ev?.title}>{r.ev ? <>{KIND_LABEL[r.ev.kind]} <span className="faint">{daysUntil(r.ev.date, today)}D</span></> : "—"}</td>;
                      if (c === "alert") return <td key={c} style={{ ...right, color: r.hit ? "var(--amber)" : undefined }} title={r.mine.map(ruleText).join("\n")}>{r.alert}</td>;
                      const v = r.v[c], t = toneOf(mon.rules, c, v);
                      return <td key={c} className={!t && MON_COLS[c].signed && v ? (v > 0 ? "pos" : "neg") : undefined} style={t ? { ...right, color: TONE[t], background: `color-mix(in srgb, ${TONE[t]} 16%, transparent)`, fontWeight: 700 } : right}>{r.f ? showMon(c, v) : "…"}</td>;
                    })}
                    <td><button className="ghost" style={{ padding: "2px 7px" }} aria-label={`Remove ${r.s}`} onClick={() => patch({ symbols: mon.symbols.filter((x) => x !== r.s) })}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="faint" style={{ fontSize: 11 }}>PRICES ARE YAHOO&apos;S EXCHANGE-DELAYED FEED. VOL × IS TODAY SO FAR OVER THE 20-DAY AVERAGE, SO IT STARTS LOW EACH MORNING. REFRESH STOPS WHILE THIS TAB IS HIDDEN. MAXIMISE THE PANEL FOR A FULL-SCREEN BOARD.</p>
    </div>
  );
}
