"use client";

// SCRN (135) — every NSE-listed equity, filtered on-device from one daily
// snapshot. Saved screens, column picker, sort, export.

import { useEffect, useMemo, useState } from "react";
import { ExportButton, LiveLink } from "@/components/ExportKit";
import { deskLink } from "@/lib/functionMenus";
import { MODULE_MAP } from "@/lib/modules";
import {
  BLANK_SCREEN, loadScreens, PRESET_SCREENS, runScreen, saveScreens, SCREEN_FIELDS, SCREEN_KEYS, screenToQuery, showValue,
  type Screen, type ScreenKey, type ScreenSnapshot,
} from "@/lib/screen";
import { store } from "@/lib/store";
import { useDeskFetch } from "@/lib/useDeskFetch";
import { formatTimestamp } from "@/lib/utils";

const PAGE = 50;
const right = { textAlign: "right" } as const;
const median = (a: number[]): number | null => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export default function NseScreenDesk({ onOpen }: { symbol: string; onOpen?: (funcId: string, symbol: string) => void }) {
  const { data, err, loading, reload } = useDeskFetch<ScreenSnapshot & { refreshing: boolean }>("/api/nsescreen");
  const [screen, setScreen] = useState<Screen>(BLANK_SCREEN);
  const [saved, setSaved] = useState<Screen[]>([]);
  const [draft, setDraft] = useState("");
  const [find, setFind] = useState("");
  const [page, setPage] = useState(0);
  const [pickCols, setPickCols] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { setSaved(loadScreens()); }, []);

  const patch = (p: Partial<Screen>) => { setScreen((s) => ({ ...s, ...p })); setPage(0); };
  const load = (s: Screen) => { setScreen(s); setDraft(PRESET_SCREENS.includes(s) ? "" : s.name); setPage(0); };
  const sectors = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.sector).filter(Boolean))].sort(), [data]);
  const hits = useMemo(() => runScreen(data?.rows ?? [], screen), [data, screen]);
  const shown = useMemo(() => {
    const q = find.trim().toUpperCase();
    return q ? hits.filter((r) => r.symbol.includes(q) || r.name.toUpperCase().includes(q)) : hits;
  }, [hits, find]);
  const rows = shown.slice(page * PAGE, (page + 1) * PAGE);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  // Companies that fail only because a filtered field is blank, so an empty cell is never silent.
  const blank = useMemo(() => {
    const keys = screen.filters.filter((f) => f.min !== null || f.max !== null).map((f) => f.key);
    return (data?.rows ?? []).filter((r) => keys.some((k) => (k === "de" ? r.deLo : r[k]) === null)).length;
  }, [data, screen.filters]);
  const med = (k: "pe" | "roe" | "y1") => median(shown.map((r) => r[k]).filter((v): v is number => v !== null));
  const cell = (v: number | null, dp: number, unit = "") => (v === null ? "—" : `${v.toFixed(dp)}${unit}`);

  function setFilter(i: number, p: Partial<Screen["filters"][number]>) {
    patch({ filters: screen.filters.map((f, k) => (k === i ? { ...f, ...p } : f)) });
  }
  function sortBy(k: Screen["sort"]) { patch({ sort: k, desc: screen.sort === k ? !screen.desc : k !== "symbol" }); }
  function keep(list: Screen[], done: string) {
    setSaved(list);
    setMsg(saveScreens(list) ? done : "STORAGE IS FULL OR BLOCKED. NOT SAVED.");
  }
  function save() {
    const name = draft.trim().toUpperCase().slice(0, 40);
    if (!name) { setMsg("NAME THE SCREEN FIRST."); return; }
    keep([...saved.filter((s) => s.name !== name), { ...screen, name }], `SAVED ${name}`);
  }
  function watch(s: string) {
    const w = store.getWatchlist();
    if (!w.includes(s)) store.setWatchlist([...w, s]);
    setMsg(`${s} ${w.includes(s) ? "ALREADY IN" : "ADDED TO"} WATCHLIST`);
  }
  const arrow = (k: Screen["sort"]) => (screen.sort === k ? (screen.desc ? " ▼" : " ▲") : "");

  if (!data) {
    return (
      <div className="panel">
        {err ? <p className="neg">SCREENER DATA FAILED: {err} <button className="ghost" onClick={reload}>RETRY</button></p>
          : <p className="muted">{loading ? "LOADING EVERY NSE SHARE. THE FIRST LOAD OF THE DAY CAN TAKE A MINUTE…" : "NO DATA."}</p>}
      </div>
    );
  }

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        <div className="cell"><div className="lbl">Matches</div><div className="val">{shown.length.toLocaleString("en-IN")}</div><div className="sub">of {data.rows.length.toLocaleString("en-IN")} shares</div></div>
        <div className="cell"><div className="lbl">Median P/E</div><div className="val">{cell(med("pe"), 1)}</div><div className="sub">loss makers have none</div></div>
        <div className="cell"><div className="lbl">Median ROE</div><div className="val">{cell(med("roe"), 1, "%")}</div><div className="sub">EPS ÷ book value</div></div>
        <div className="cell"><div className="lbl">Median 1Y</div><div className="val">{cell(med("y1"), 1, "%")}</div><div className="sub">price only</div></div>
        <div className="cell"><div className="lbl">Above 200-day</div><div className="val">{shown.length ? `${Math.round((shown.filter((r) => (r.vs200 ?? -1) > 0).length / shown.length) * 100)}%` : "—"}</div><div className="sub">of matches</div></div>
        <div className="cell"><div className="lbl">Snapshot</div><div className="val" style={{ fontSize: 14 }}>{formatTimestamp(data.builtAt)}</div><div className="sub">{data.refreshing ? "NEW ONE BUILDING" : "ONCE A DAY"}</div></div>
      </div>

      <div className="panel">
        <p className="p-head">Screen</p>
        <div className="pills" role="group" aria-label="Screens">
          <button className={`pill${!screen.filters.length && !screen.sector ? " active" : ""}`} onClick={() => load(BLANK_SCREEN)}>ALL SHARES</button>
          {PRESET_SCREENS.map((s) => <button key={s.name} className={`pill${screen.name === s.name ? " active" : ""}`} onClick={() => load(s)}>{s.name}</button>)}
          {saved.map((s) => (
            <span key={`s-${s.name}`} style={{ display: "inline-flex" }}>
              <button className={`pill${screen.name === s.name ? " active" : ""}`} onClick={() => load(s)}>★ {s.name}</button>
              <button className="ghost" aria-label={`Delete screen ${s.name}`} title="Delete saved screen" style={{ padding: "2px 6px" }} onClick={() => keep(saved.filter((x) => x !== s), `DELETED ${s.name}`)}>✕</button>
            </span>
          ))}
        </div>
        <div className="grid" style={{ gap: 6, marginTop: 10 }}>
          {screen.filters.map((f, i) => (
            <div key={i} className="toolbar" style={{ flexWrap: "wrap" }}>
              <select className="box" style={{ width: 190 }} value={f.key} aria-label="Field" onChange={(e) => setFilter(i, { key: e.target.value as ScreenKey })}>
                {SCREEN_KEYS.map((k) => <option key={k} value={k}>{SCREEN_FIELDS[k].label}</option>)}
              </select>
              {(["min", "max"] as const).map((side) => (
                <input key={side} className="box" type="number" step="any" style={{ width: 110 }} aria-label={`${SCREEN_FIELDS[f.key].label} ${side}`} placeholder={side === "min" ? "AT LEAST" : "AT MOST"}
                  value={f[side] ?? ""} onKeyDown={(e) => e.stopPropagation()}
                  onChange={(e) => setFilter(i, { [side]: e.target.value === "" || !isFinite(Number(e.target.value)) ? null : Number(e.target.value) })} />
              ))}
              <button className="ghost" aria-label="Remove filter" onClick={() => patch({ filters: screen.filters.filter((_, k) => k !== i) })}>✕</button>
            </div>
          ))}
          <div className="toolbar" style={{ flexWrap: "wrap" }}>
            <button className="ghost" onClick={() => patch({ filters: [...screen.filters, { key: SCREEN_KEYS.find((k) => k !== "price" && !screen.filters.some((f) => f.key === k)) ?? "pe", min: null, max: null }] })}>+ FILTER</button>
            <select className="box" style={{ width: 210 }} aria-label="Sector" value={screen.sector} onChange={(e) => patch({ sector: e.target.value })}>
              <option value="">ALL SECTORS</option>
              {sectors.map((s) => <option key={s}>{s}</option>)}
            </select>
            <button className="ghost" aria-expanded={pickCols} onClick={() => setPickCols((v) => !v)}>COLUMNS {screen.cols.length}</button>
            <input className="box" style={{ width: 170 }} value={draft} maxLength={40} placeholder="SCREEN NAME" aria-label="Screen name" onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") save(); }} onChange={(e) => setDraft(e.target.value.toUpperCase())} />
            <button className="btn" onClick={save}>SAVE SCREEN</button>
            <span className="faint" role="status" style={{ fontSize: 11 }}>{msg}</span>
          </div>
        </div>
        {pickCols && (
          <div className="pills" style={{ marginTop: 8 }} role="group" aria-label="Columns">
            {SCREEN_KEYS.map((k) => {
              const on = screen.cols.includes(k);
              return <button key={k} className={`pill${on ? " active" : ""}`} aria-pressed={on} onClick={() => patch({ cols: on ? screen.cols.filter((c) => c !== k) : SCREEN_KEYS.filter((c) => c === k || screen.cols.includes(c)) })}>{SCREEN_FIELDS[k].label}</button>;
            })}
          </div>
        )}
      </div>

      <div className="panel panel-glow">
        <p className="p-head">Result</p>
        <p style={{ margin: 0, fontSize: 13 }}>
          {shown.length ? `${shown.length.toLocaleString("en-IN")} SHARES PASS.` : "NO SHARE PASSES. LOOSEN A FILTER."}
          {blank > 0 && <span className="faint"> {blank.toLocaleString("en-IN")} LEFT OUT BECAUSE A FILTERED FIGURE IS NOT PUBLISHED FOR THEM.</span>}
          {data.gaps.length > 0 && <span className="neg"> THIS SNAPSHOT HAS GAPS: {data.gaps.join(" · ")}.</span>}
        </p>
      </div>

      <div className="panel">
        <p className="p-head">Shares</p>
        <div className="toolbar" style={{ marginBottom: 8, flexWrap: "wrap" }}>
          <input className="box" style={{ width: 200 }} value={find} placeholder="FIND IN RESULT" aria-label="Find in result" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => { setFind(e.target.value); setPage(0); }} />
          <ExportButton desk="135" name={screen.name ? `Screen ${screen.name}` : "NSE screen"} disabled={!shown.length} build={() => ({
            head: ["SEC", "COMPANY", "SECTOR", ...screen.cols.map((k) => SCREEN_FIELDS[k].label)],
            rows: shown.map((r) => [r.symbol, r.name, r.sector || null, ...screen.cols.map((k) => (k === "de" ? (r.deLo === null ? null : showValue(r, k)) : r[k]))]),
            fetchedAt: Date.parse(data.builtAt),
          })} />
          <LiveLink path={`/api/live/screen?${screenToQuery(screen)}`} />
          <span style={{ marginLeft: "auto", display: "inline-flex", gap: 6, alignItems: "center" }}>
            <button className="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>‹ PREV</button>
            <span className="faint" style={{ fontSize: 11 }}>PAGE {page + 1} OF {pages}</span>
            <button className="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>NEXT ›</button>
          </span>
        </div>
        {rows.length > 0 && (
          <div className="scrollx">
            <table className="plain">
              <thead><tr>
                <th><button className="th-sort" onClick={() => sortBy("symbol")}>SEC{arrow("symbol")}</button></th>
                <th>COMPANY</th>
                {screen.cols.map((k) => (
                  <th key={k} style={right} aria-sort={screen.sort === k ? (screen.desc ? "descending" : "ascending") : "none"}>
                    <button className="th-sort" onClick={() => sortBy(k)}>{SCREEN_FIELDS[k].label}{arrow(k)}</button>
                  </th>
                ))}
                <th />
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.symbol}>
                    <td>{onOpen
                      ? <button className="term-panel-sym as-btn" onClick={() => onOpen("17", r.symbol)}>{r.symbol.replace(/\.NS$/, "")}</button>
                      : <a className="sec" href={deskLink(MODULE_MAP["17"], r.symbol)}>{r.symbol.replace(/\.NS$/, "")}</a>}</td>
                    <td className="muted" title={r.sector} style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</td>
                    {screen.cols.map((k) => {
                      const v = k === "de" ? null : r[k];
                      return <td key={k} style={right} className={SCREEN_FIELDS[k].signed && v ? (v > 0 ? "pos" : "neg") : undefined}>{showValue(r, k)}</td>;
                    })}
                    <td><button className="ghost" style={{ padding: "2px 7px" }} title="Add to watchlist" aria-label={`Add ${r.symbol} to watchlist`} onClick={() => watch(r.symbol)}>+W</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="faint" style={{ fontSize: 11 }}>
        {data.listed.toLocaleString("en-IN")} EQUITIES ON NSE&apos;S LIST, {data.unquoted} WITHOUT A YAHOO QUOTE. ROE IS TRAILING EPS ÷ BOOK VALUE PER SHARE. D/E COMES FROM YAHOO AS A RANGE, AND A FILTER PASSES ONLY WHEN THE WHOLE RANGE FITS. BANKS HAVE NO D/E.
        P/E, P/B AND ROE ARE BLANK FOR COMPANIES REPORTING IN ANOTHER CURRENCY. A SCREEN IS A STARTING LIST, NOT A RECOMMENDATION.
      </p>
    </div>
  );
}
