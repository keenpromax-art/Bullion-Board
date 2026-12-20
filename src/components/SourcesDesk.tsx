"use client";

// SRC (141) — where every desk's numbers come from, how late they run, and when
// each source last answered this browser. Reads lib/provenance, nothing else.

import { useEffect, useMemo, useState } from "react";
import { ExportButton } from "@/components/ExportKit";
import { deskLink } from "@/lib/functionMenus";
import { MODULE_MAP, MODULES } from "@/lib/modules";
import { deskRoutes, deskSource, lastFail, lastOk, ROUTE_SOURCES, routeSource } from "@/lib/provenance";
import { funcCode } from "@/lib/terminal";

const uniq = (a: string[]) => [...new Set(a)].join(" · ") || "—";
const when = (t: number | null) => (t ? new Date(t).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).toUpperCase() : "—");
type View = "ALL" | "FAILING" | "NOT USED YET";

export default function SourcesDesk({ symbol, onOpen }: { symbol: string; onOpen?: (funcId: string, symbol: string) => void }) {
  const [tick, setTick] = useState(0);
  const [find, setFind] = useState("");
  const [view, setView] = useState<View>("ALL");
  // The log is in local storage, so it is read after mount and refreshed while open.
  useEffect(() => { setTick(1); const t = setInterval(() => setTick((n) => n + 1), 5000); return () => clearInterval(t); }, []);

  const rows = useMemo(() => MODULES.map((m) => {
    const routes = deskRoutes(m.id), specs = routes.map(routeSource).filter((x) => !!x);
    const ok = tick ? lastOk(routes) : null, bad = tick ? lastFail(routes) : null;
    return { id: m.id, code: funcCode(m.id), label: m.label, local: !routes.length, source: deskSource(m.id), delay: uniq(specs.map((s) => s.delay)), refresh: uniq(specs.map((s) => s.refresh)), ok, bad: bad && bad.ts > (ok ?? 0) ? bad : null };
  }), [tick]);
  const shown = rows.filter((r) => (view === "ALL" || (view === "FAILING" ? r.bad : !r.ok && !r.local)) && `${r.code} ${r.label} ${r.source}`.toLowerCase().includes(find.trim().toLowerCase()));
  const failing = rows.filter((r) => r.bad), used = rows.filter((r) => r.ok).length;
  const feeds = useMemo(() => Object.entries(ROUTE_SOURCES).map(([path, s]) => ({ path, ...s, ok: tick ? lastOk([path]) : null })), [tick]);
  const newest = Math.max(0, ...feeds.map((f) => f.ok ?? 0));

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        <div className="cell"><div className="lbl">Desks</div><div className="val">{rows.length}</div><div className="sub">on the board</div></div>
        <div className="cell"><div className="lbl">On device</div><div className="val">{rows.filter((r) => r.local).length}</div><div className="sub">use no feed</div></div>
        <div className="cell"><div className="lbl">Feeds</div><div className="val">{feeds.length}</div><div className="sub">listed below</div></div>
        <div className="cell"><div className="lbl">Loaded here</div><div className="val">{used}</div><div className="sub">sources seen, this browser</div></div>
        <div className="cell"><div className="lbl">Failing now</div><div className={`val ${failing.length ? "neg" : ""}`}>{failing.length}</div><div className="sub">last answer was an error</div></div>
        <div className="cell"><div className="lbl">Last answer</div><div className="val" style={{ fontSize: 14 }}>{when(newest || null)}</div><div className="sub">any source</div></div>
      </div>
      <div className="panel panel-glow"><p className="p-head">Read</p><p style={{ margin: 0, fontSize: 13 }}>{!newest ? "NOTHING HAS LOADED IN THIS BROWSER YET. OPEN A DESK AND COME BACK." : failing.length ? `THE LAST REQUEST FAILED FOR ${failing.slice(0, 6).map((r) => r.code).join(", ")}${failing.length > 6 ? ` AND ${failing.length - 6} MORE` : ""}. THEIR FIGURES MAY BE MISSING.` : "EVERY SOURCE USED IN THIS BROWSER ANSWERED THE LAST TIME IT WAS ASKED."}</p></div>
      <div className="panel">
        <p className="p-head">By desk</p>
        <div className="toolbar" style={{ flexWrap: "wrap", marginBottom: 8 }}>
          <div className="pills" role="group" aria-label="Show">{(["ALL", "FAILING", "NOT USED YET"] as View[]).map((v) => <button key={v} className={`pill${view === v ? " active" : ""}`} aria-pressed={view === v} onClick={() => setView(v)}>{v}</button>)}</div>
          <input className="box" style={{ flex: "1 1 180px" }} value={find} placeholder="DESK OR SOURCE" aria-label="Filter desks" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <ExportButton desk="141" name="Data sources" build={() => ({ source: "BULLION BOARD SOURCE MAP", fetchedAt: null, head: ["CODE", "DESK", "SOURCE", "DELAY", "REFRESH", "LAST GOOD ANSWER", "LAST ERROR"], rows: shown.map((r) => [r.code, r.label, r.source, r.delay, r.refresh, r.ok ? new Date(r.ok).toISOString() : null, r.bad ? new Date(r.bad.ts).toISOString() : null]) })} />
        </div>
        {!shown.length ? <p className="muted">NO DESK MATCHES.</p> : (
          <div className="scrollx" style={{ maxHeight: 560, overflow: "auto" }}>
            <table className="plain">
              <thead><tr><th>CODE</th><th>DESK</th><th>SOURCE</th><th>HOW LATE</th><th>RE-ASKED</th><th>LAST GOOD ANSWER</th></tr></thead>
              <tbody>{shown.map((r) => (
                <tr key={r.id}>
                  <td>{onOpen ? <button className="term-panel-sym as-btn" onClick={() => onOpen(r.id, symbol)}>{r.code}</button> : <a className="sec" href={deskLink(MODULE_MAP[r.id], symbol)}>{r.code}</a>}</td>
                  <td>{r.label}</td><td className="faint" style={{ whiteSpace: "normal" }}>{r.source}</td><td style={{ whiteSpace: "normal" }}>{r.delay}</td><td style={{ whiteSpace: "normal" }}>{r.refresh}</td>
                  <td>{r.local ? <span className="faint">ON DEVICE</span> : when(r.ok)}{r.bad && <span className="neg" title={`Error ${r.bad.status || "network"} at ${when(r.bad.ts)}`}> FAILED {when(r.bad.ts)}</span>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </div>
      <div className="panel">
        <p className="p-head">By feed</p>
        <div className="scrollx" style={{ maxHeight: 420, overflow: "auto" }}>
          <table className="plain">
            <thead><tr><th>FEED</th><th>SOURCE</th><th>HOW LATE</th><th>RE-ASKED</th><th>LAST GOOD ANSWER</th></tr></thead>
            <tbody>{feeds.map((f) => <tr key={f.path}><td>{f.path}</td><td className="faint" style={{ whiteSpace: "normal" }}>{f.source}</td><td>{f.delay}</td><td>{f.refresh}</td><td>{when(f.ok)}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
      <p className="faint" style={{ fontSize: 11 }}>LAST ANSWERS ARE RECORDED IN THIS BROWSER ONLY. A DESK THAT SHARES A SOURCE SHARES ITS TIME. NO FEED HERE IS REAL TIME: LICENSED TICK DATA IS NOT FREE.</p>
    </div>
  );
}
