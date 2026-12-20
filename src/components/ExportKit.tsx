"use client";

// The export kit's two faces: ExportButton sits beside one table whose rows the
// desk already holds; ExportMenu scans whatever is rendered (a workspace panel
// or a whole page), so a desk needs no code of its own to be exportable.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { exportChart, exportTables, headingOf, readTable, type ExportFormat, type ExportTable } from "@/lib/export";
import { deskRoutes, deskSource, installFetchLog, lastOk } from "@/lib/provenance";

// At module load, not in an effect: child effects run first and would fetch
// before the wrapper exists.
installFetchLog();

/** Mounted in the root layout so the fetch log is live on every route. */
export function FetchLogger() {
  return null;
}

function useFlash(): [string, (s: string) => void] {
  const [msg, setMsg] = useState("");
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  return [msg, (s) => {
    setMsg(s);
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => setMsg(""), 2400);
  }];
}

const errText = (e: unknown) => (e instanceof Error ? e.message.toUpperCase() : "EXPORT FAILED");

const FORMATS: Array<[ExportFormat, string, string]> = [
  ["csv", "CSV", "Download CSV"],
  ["copy", "COPY", "Copy for pasting into a spreadsheet"],
  ["xlsx", "XLSX", "Download Excel workbook"],
];

export interface ExportPart {
  name?: string;
  head: string[];
  rows: unknown[][];
  source?: string;
  fetchedAt?: number | null;
}

/** `build` runs on click, so a big table costs nothing until it is wanted. */
export function ExportButton({ desk, name, build, disabled, note }: {
  desk: string; name: string; build: () => ExportPart | ExportPart[]; disabled?: boolean; note?: string;
}) {
  const [msg, flash] = useFlash();
  async function run(fmt: ExportFormat) {
    try {
      const parts = build();
      const tables: ExportTable[] = (Array.isArray(parts) ? parts : [parts]).map((t) => ({
        name: t.name ?? name, head: t.head, rows: t.rows,
        source: t.source ?? deskSource(desk),
        fetchedAt: t.fetchedAt === undefined ? lastOk(deskRoutes(desk)) : t.fetchedAt,
      }));
      flash(await exportTables(fmt, tables, name));
    } catch (e) {
      flash(errText(e));
    }
  }
  return (
    <span className="xprt" role="group" aria-label={`Export ${name}`}>
      {FORMATS.map(([f, label, title]) => (
        <button key={f} type="button" className="ghost" title={note ? `${title} · ${note}` : title} disabled={disabled} onClick={() => run(f)}>{label}</button>
      ))}
      <span className="faint" role="status">{msg}</span>
    </span>
  );
}

/** A link Excel can refresh. `path` is an /api/live address. */
export function LiveLink({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  const [msg, flash] = useFlash();
  const local = typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  return (
    <>
      <button type="button" className="ghost" aria-expanded={!!url} onClick={() => setUrl(url ? "" : window.location.origin + path)}>LIVE LINK</button>
      {url && (
        <div style={{ flexBasis: "100%", fontSize: 11 }}>
          <input className="box" readOnly value={window.location.origin + path} aria-label="Live link address" onFocus={(e) => e.target.select()} />
          <p className="faint" style={{ margin: "6px 0 0" }}>
            <button type="button" className="ghost" onClick={() => navigator.clipboard.writeText(window.location.origin + path).then(() => flash("COPIED"), () => flash("SELECT THE ADDRESS AND COPY IT"))}>COPY</button> <span role="status">{msg}</span>{" "}
            IN EXCEL: DATA, FROM WEB, PASTE, LOAD. THEN DATA, REFRESH ALL. ADD &amp;format=json FOR JSON.{" "}
            {local ? "WORKS WHILE BULLION BOARD IS RUNNING ON THIS COMPUTER. GOOGLE SHEETS CANNOT REACH IT." : "ON A HOSTED COPY THE OWNER MUST SET LIVE_LINK_KEY, AND THE LINK NEEDS &key= WITH IT."}{" "}
            FOR YOUR OWN USE: THE FEEDS DO NOT ALLOW REPUBLISHING.
          </p>
        </div>
      )}
    </>
  );
}

/** Fixed to the window, because a panel clips whatever hangs outside it. */
function placeMenu(b: DOMRect): CSSProperties {
  const below = window.innerHeight - b.bottom - 12, up = below < 220 && b.top > below;
  const toLeft = b.right > 320;
  return {
    position: "fixed", margin: 0,
    ...(up ? { bottom: window.innerHeight - b.top + 4, top: "auto" } : { top: b.bottom + 4, bottom: "auto" }),
    ...(toLeft ? { right: document.documentElement.clientWidth - b.right, left: "auto" } : { left: 8, right: "auto" }),
    maxWidth: Math.min(460, toLeft ? b.right - 8 : window.innerWidth - 16), maxHeight: up ? b.top - 12 : below,
  };
}

interface Found { tables: ExportTable[]; charts: Array<{ svg: SVGSVGElement; title: string }> }

function scan(root: ParentNode, desk: string, title: string): Found {
  const source = deskSource(desk), at = lastOk(deskRoutes(desk));
  const out: Found = { tables: [], charts: [] };
  const visit = (r: ParentNode) => {
    r.querySelectorAll("table").forEach((t) => {
      const x = readTable(t as HTMLTableElement, `${title} ${out.tables.length + 1}`, source, at);
      if (x) out.tables.push(x);
    });
    r.querySelectorAll("svg").forEach((s) => {
      const b = s.getBoundingClientRect();
      if (b.width < 180 || b.height < 70) return; // sparklines and icons
      out.charts.push({ svg: s as SVGSVGElement, title: (headingOf(s) || title).slice(0, 90) });
    });
    r.querySelectorAll("iframe").forEach((f) => {
      try { if (f.contentDocument) visit(f.contentDocument); } catch { /* another origin */ }
    });
  };
  visit(root);
  return out;
}

/** Header menu: every table and chart currently rendered inside `root()`. */
export function ExportMenu({ desk, title, root, className = "ghost", label = "⤓" }: {
  desk: string; title: string; root: () => ParentNode | null; className?: string; label?: string;
}) {
  const [found, setFound] = useState<Found | null>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  const [msg, flash] = useFlash();
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!found) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setFound(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFound(null); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [found]);

  async function act(f: () => Promise<string>) {
    setFound(null);
    try { flash(await f()); } catch (e) { flash(errText(e)); }
  }

  return (
    <span ref={box} className="xprt-anchor" onDoubleClick={(e) => e.stopPropagation()}>
      <button
        type="button" className={className} title="Export tables and charts (XPRT)" aria-label="Export tables and charts"
        aria-haspopup="menu" aria-expanded={!!found}
        onClick={(e) => { e.stopPropagation(); const r = root(); setPos(placeMenu(e.currentTarget.getBoundingClientRect())); setFound(found || !r ? null : scan(r, desk, title)); }}
      >{label}</button>
      {msg && <span className="xprt-toast" role="status">{msg}</span>}
      {found && (
        <div className="term-menu xprt-menu" style={pos} role="menu" aria-label="Export">
          {found.tables.length > 1 && (
            <button role="menuitem" onClick={() => act(() => exportTables("xlsx", found.tables, title))}>ALL {found.tables.length} TABLES · ONE XLSX</button>
          )}
          {found.tables.map((t, i) => (
            <div key={i} className="term-menu-row" role="group" aria-label={t.name}>
              <span title={t.name}>{t.rows.length}R · {t.name}</span>
              {FORMATS.map(([f, l, tip]) => (
                <button key={f} role="menuitem" title={tip} onClick={() => act(() => exportTables(f, [t]))}>{l}</button>
              ))}
            </div>
          ))}
          {found.charts.map((c, i) => (
            <div key={`c${i}`} className="term-menu-row" role="group" aria-label={c.title}>
              <span title={c.title}>CHART · {c.title}</span>
              <button role="menuitem" title="Save chart as image" onClick={() => act(() => exportChart(c.svg, c.title, deskSource(desk), lastOk(deskRoutes(desk))))}>PNG</button>
            </div>
          ))}
          {!found.tables.length && !found.charts.length && <div className="term-menu-row"><span>NO TABLE OR CHART ON THIS DESK YET</span></div>}
        </div>
      )}
    </span>
  );
}
