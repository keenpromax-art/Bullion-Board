"use client";

// SCREENER (S12b) — desk 135's daily snapshot with the same filters and the same
// saved screens, one share per row.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BLANK_SCREEN, loadScreens, PRESET_SCREENS, runScreen, saveScreens, SCREEN_FIELDS, SCREEN_KEYS, showValue,
  type Screen, type ScreenFilter, type ScreenKey, type ScreenSnapshot,
} from "@/lib/screen";
import { droidStore } from "../lib/droidStore";
import { useApi } from "../lib/quotes";
import { chg, dir, num } from "../lib/format";
import { ListRow, MetricList } from "../ui/Cards";
import { EmptyState, ErrorState, H, Note, Pills, Skeleton } from "../ui/Pills";
import Sheet from "../ui/Sheet";

const PAGE = 40;
const FIELD_OPTIONS = SCREEN_KEYS.map((k) => <option key={k} value={k}>{SCREEN_FIELDS[k].label}</option>);
const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).toUpperCase();

export default function Screener() {
  const router = useRouter();
  const api = useApi<ScreenSnapshot>("/api/nsescreen");
  const [screen, setScreen] = useState<Screen>(BLANK_SCREEN);
  const [saved, setSaved] = useState<Screen[]>([]);
  const [edit, setEdit] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [show, setShow] = useState(PAGE);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => { setSaved(loadScreens()); }, []);

  const rows = useMemo(() => (api.data ? runScreen(api.data.rows, screen) : []), [api.data, screen]);
  const sectors = useMemo(() => [...new Set((api.data?.rows ?? []).map((r) => r.sector).filter(Boolean))].sort(), [api.data]);
  const list = [...PRESET_SCREENS, ...saved].filter((s) => s.name);
  // The right-hand figure follows the sort, so a ranked list shows its ranking.
  const key: ScreenKey = screen.sort === "symbol" ? "price" : screen.sort;
  const row = pick ? api.data?.rows.find((r) => r.symbol === pick) : undefined;

  const patch = (p: Partial<Screen>) => { setScreen((s) => ({ ...s, ...p })); setShow(PAGE); };
  const setF = (i: number, p: Partial<ScreenFilter>) => patch({ filters: screen.filters.map((f, k) => (k === i ? { ...f, ...p } : f)) });
  const val = (s: string) => (s.trim() && isFinite(Number(s)) ? Number(s) : null);

  function save() {
    const n = name.trim().toUpperCase().slice(0, 40);
    if (!n) return setMsg("NAME THE SCREEN FIRST.");
    if (PRESET_SCREENS.some((s) => s.name === n)) return setMsg("THAT NAME IS A READY-MADE SCREEN.");
    const s = { ...screen, name: n }, next = [...saved.filter((x) => x.name !== n), s];
    if (!saveScreens(next)) return setMsg("THIS BROWSER REFUSED TO SAVE.");
    setSaved(next); setScreen(s); setMsg(`${n} SAVED`);
  }
  function drop() {
    const next = saved.filter((s) => s.name !== screen.name);
    if (!saveScreens(next)) return setMsg("THIS BROWSER REFUSED TO SAVE.");
    setSaved(next); setScreen(BLANK_SCREEN); setMsg("SCREEN DELETED");
  }

  if (!api.data)
    return (
      <div>
        {api.loading ? <><Note>THE FIRST RUN OF THE DAY CAN TAKE A MINUTE.</Note><Skeleton rows={6} height={54} /></>
          : <ErrorState what="SCREENER" retry={api.refresh} detail={api.error ?? undefined} />}
      </div>
    );

  const on = screen.filters.length + (screen.sector ? 1 : 0);
  return (
    <div>
      <div className="dx-toolbar"><span className="dx-meta">ALL NSE SHARES</span><button className="dx-btn" onClick={() => { setName(screen.name); setMsg(""); setEdit(true); }}>FILTERS{on ? ` ${on}` : ""}</button></div>
      <Pills ariaLabel="Screen" value={screen.name} onChange={(id) => { setScreen(list.find((s) => s.name === id) ?? BLANK_SCREEN); setShow(PAGE); }}
        items={[{ id: "", label: "ALL SHARES" }, ...list.map((s) => ({ id: s.name, label: s.name }))]} />
      <div className="dx-searchbar" style={{ marginTop: 8 }}>
        <select aria-label="Sort by" value={screen.sort} onChange={(e) => patch({ sort: e.target.value as Screen["sort"] })}>
          <option value="symbol">TICKER</option>
          {FIELD_OPTIONS}
        </select>
        <button className="dx-btn dx-ghost" aria-label={screen.desc ? "Highest first" : "Lowest first"} onClick={() => patch({ desc: !screen.desc })}>{screen.desc ? "▼" : "▲"}</button>
      </div>
      <Note>
        {rows.length.toLocaleString("en-IN")} OF {api.data.rows.length.toLocaleString("en-IN")} SHARES. SNAPSHOT {stamp(api.data.builtAt)} IST.
        {api.data.gaps.length ? ` GAPS: ${api.data.gaps.join(" · ")}.` : ""}
      </Note>
      {!rows.length ? <EmptyState title="NO SHARE PASSES" desc="LOOSEN A FILTER." /> : (
        <div className="dx-list">
          {rows.slice(0, show).map((r) => {
            const px = key === "price" || key === "chg";
            return (
              <ListRow key={r.symbol} symbol={r.symbol.replace(/\.NS$/, "")} name={r.name} onClick={() => setPick(r.symbol)}
                right={px ? num(r.price) : showValue(r, key)}
                rightSub={px ? <span className={dir(r.chg)}>{chg(r.chg)}</span> : <span className="dx-faint">{SCREEN_FIELDS[key].label}</span>} />
            );
          })}
        </div>
      )}
      {rows.length > show && <button className="dx-btn dx-ghost" style={{ width: "100%", marginTop: 10 }} onClick={() => setShow(show + PAGE)}>SHOW {Math.min(PAGE, rows.length - show)} MORE</button>}

      <Sheet open={!!row} onClose={() => setPick(null)} title={row?.name ?? ""}
        footer={row && <button className="dx-btn" style={{ width: "100%" }} onClick={() => { droidStore.pushRecent(row.symbol); router.push(`/s/${encodeURIComponent(row.symbol)}`); }}>OPEN {row.symbol.replace(/\.NS$/, "")}</button>}>
        {row && <MetricList rows={SCREEN_KEYS.map((k) => ({ label: SCREEN_FIELDS[k].label, value: showValue(row, k) }))} />}
      </Sheet>

      <Sheet open={edit} onClose={() => setEdit(false)} title="FILTERS" footer={<button className="dx-btn" style={{ width: "100%" }} onClick={() => setEdit(false)}>SHOW {rows.length.toLocaleString("en-IN")} SHARES</button>}>
        <div className="dx-col">
          <div className="dx-searchbar">
            <select aria-label="Sector" value={screen.sector} onChange={(e) => patch({ sector: e.target.value })}>
              <option value="">ALL SECTORS</option>
              {sectors.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          {screen.filters.map((f, i) => (
            <div key={`${screen.name}${i}${f.key}${screen.filters.length}`} className="dx-searchbar">
              <select aria-label="Field" value={f.key} onChange={(e) => setF(i, { key: e.target.value as ScreenKey })}>{FIELD_OPTIONS}</select>
              <input inputMode="decimal" style={{ width: 64 }} defaultValue={f.min ?? ""} placeholder="MIN" aria-label="At least" onChange={(e) => setF(i, { min: val(e.target.value) })} />
              <input inputMode="decimal" style={{ width: 64 }} defaultValue={f.max ?? ""} placeholder="MAX" aria-label="At most" onChange={(e) => setF(i, { max: val(e.target.value) })} />
              <button className="dx-btn dx-ghost" aria-label="Remove filter" onClick={() => patch({ filters: screen.filters.filter((_, k) => k !== i) })}>✕</button>
            </div>
          ))}
          <button className="dx-btn dx-ghost" onClick={() => patch({ filters: [...screen.filters, { key: "pe", min: null, max: null }] })}>＋ FILTER</button>
          <div className="dx-searchbar">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="NAME THIS SCREEN" aria-label="Screen name" />
            <button className="dx-btn" onClick={save}>SAVE</button>
          </div>
          {saved.some((s) => s.name === screen.name) && <button className="dx-btn dx-ghost" onClick={drop}>DELETE {screen.name}</button>}
          {msg && <span className="dx-sub" role="status">{msg}</span>}
        </div>
      </Sheet>
    </div>
  );
}
