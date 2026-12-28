"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chatComplete, aiSystem } from "@/lib/ai";
import { fredHeaders, store } from "@/lib/store";
import { fmtNum, fmtPct } from "@/lib/utils";
import type { MdClassification, ProviderLeg } from "@/lib/fi/types";
import { FredNotice } from "@/components/FredKey";
import PlotSvg from "@/components/PlotSvg";
import { userStorage } from "@/lib/profiles";

export interface FiResponse {
  desk: string;
  generatedAt: string;
  legs: ProviderLeg[];
  data: Record<string, any>;
  disclosure?: string;
}

export function useFi(desk: string, query = "", pollMs = 0) {
  const [data, setData] = useState<FiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryN, setRetryN] = useState(0);
  const alive = useRef(true);

  const reload = useCallback(() => setRetryN((n) => n + 1), []);

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    setLoading(true); setError("");
    const url = `/api/fi/${desk}${query ? `?${query}` : ""}`;
    fetch(url, { headers: fredHeaders() })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        return j as FiResponse;
      })
      .then((j) => { if (!cancelled && alive.current) setData(j); })
      .catch((e: unknown) => { if (!cancelled && alive.current) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled && alive.current) setLoading(false); });
    return () => { cancelled = true; alive.current = false; };
  }, [desk, query, retryN]);

  useEffect(() => {
    if (!pollMs) return;
    const id = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") reload();
    }, pollMs);
    return () => window.clearInterval(id);
  }, [pollMs, reload]);

  return { data, loading, error, reload };
}

/** JSON turns NaN into null and Number(null) is 0: unknown must stay unknown. */
const known = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);

export function num(v: unknown, dec = 2): string {
  return fmtNum(known(v), dec);
}

/** Signed basis points from a decimal difference: 0.0012 reads +12 BP. */
export function bp(v: unknown, dec = 0): string {
  const x = known(v) * 10_000;
  if (!isFinite(x)) return "—";
  const r = Number(x.toFixed(dec));
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(dec)} BP`;
}

/** Money with the sign ahead of the symbol: −₹7,627. */
export function rs(v: unknown, dec = 0, cur = "₹"): string {
  const x = known(v);
  return isFinite(x) ? `${x < 0 ? "−" : ""}${cur}${fmtNum(Math.abs(x), dec)}` : "—";
}

/** ₹ crore with Indian digit grouping. */
export function cr(v: unknown, dec = 0): string {
  return isFinite(known(v)) ? `${rs(v, dec)} CR` : "—";
}

/** Yield as a point; "~" when an unpublished coupon frequency could move it 25bp; a band when the maturity date is unknown. */
export function yieldText(b: { yield?: unknown; yieldLo?: unknown; yieldHi?: unknown; yearOnly?: boolean }): string {
  if (!b.yearOnly && known(b.yieldHi) - known(b.yieldLo) > 0.0025) return `~${decimalPct(b.yield)}`;
  return b.yearOnly && isFinite(known(b.yieldLo)) ? `${(known(b.yieldLo) * 100).toFixed(2)}–${decimalPct(b.yieldHi)}` : decimalPct(b.yield);
}

export function maturityText(b: { maturityDate?: string; yearOnly?: boolean }): string {
  return b.yearOnly ? `${b.maturityDate?.slice(0, 4)} (YR)` : b.maturityDate || "—";
}

export function pct(v: unknown, asDecimal = false, dec = 2): string {
  return fmtPct(known(v), asDecimal, dec);
}

export function decimalPct(v: unknown, dec = 2): string {
  return fmtPct(known(v), true, dec);
}

export function FiHead({ code, title, note, right }: { code: string; title: string; note: string; right?: React.ReactNode }) {
  return (
    <div className="panel panel-glow">
      <div className="sec-head">
        <span className="sec-name" style={{ fontSize: 20 }}>
          {title}<span className="suffix"> {code} &lt;GO&gt;</span>
        </span>
        {right}
      </div>
      <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{note}</div>
    </div>
  );
}

/** Compact source/timestamp chips — provenance stays visible on every desk. */
export function FiSourceChips({ legs, generatedAt }: { legs: ProviderLeg[]; generatedAt?: string }) {
  const chips = [...new Set(legs.flatMap((l) => l.observations.map((o) => `${o.source} · ${o.classification}`)))];
  const newest = legs.flatMap((l) => l.observations.map((o) => o.observedAt)).filter((d) => /^\d{4}-/.test(d)).sort().pop();
  const stale = [...new Set(legs.flatMap((l) => l.observations.filter((o) => o.status === "STALE").map((o) => o.label ?? o.id)))];
  return (
    <div className="toolbar" style={{ flexWrap: "wrap", gap: 6 }}>
      {chips.slice(0, 8).map((c) => <span key={c} className="badge fnc">{c}</span>)}
      {stale.slice(0, 3).map((s) => <span key={s} className="badge bad">STALE — {s}</span>)}
      {newest && <span className="faint" style={{ fontSize: 10.5 }}>OBSERVED THROUGH {newest}</span>}
      {generatedAt && <span className="faint" style={{ fontSize: 10.5 }}>BUILT {generatedAt.slice(11, 19)} UTC</span>}
    </div>
  );
}

export function FiVerdict({ label, text, tone = "neutral" }: { label: string; text: string; tone?: "up" | "down" | "neutral" }) {
  return (
    <div className="panel panel-glow">
      <div className="toolbar" style={{ gap: 10 }}>
        <span className={`badge ${tone === "up" ? "ok" : tone === "down" ? "bad" : "fnc"}`}>{label}</span>
        <strong style={{ fontSize: 13 }}>{text}</strong>
      </div>
    </div>
  );
}

export function FiStates({ loading, error, empty, onRetry, emptyText }: {
  loading: boolean; error: string; empty: boolean; onRetry: () => void; emptyText?: string;
}) {
  return (
    <>
      {loading && <p className="muted">PULLING FIXED-INCOME TAPE…</p>}
      {error && (
        <div className="panel">
          <p className="neg">FEED ERROR — {error}</p>
          <button className="ghost" onClick={onRetry}>RETRY ▸</button>
        </div>
      )}
      {!loading && !error && empty && (
        <div className="panel">
          <p className="muted">{emptyText ?? "NO OBSERVATIONS — TAPE UNAVAILABLE. RETRY OR CHECK SOURCE."}</p>
          <button className="ghost" onClick={onRetry}>RETRY ▸</button>
        </div>
      )}
    </>
  );
}

export function FiCells({ cells }: { cells: Array<{ label: string; value: string; sub?: string; cls?: string }> }) {
  return (
    <div className="cells" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))" }}>
      {cells.map((c) => (
        <div className="cell" key={c.label}>
          <div className="lbl">{c.label}</div>
          <div className={`val ${c.cls ?? ""}`} style={{ fontSize: 15 }}>{c.value}</div>
          <div className="sub">{c.sub ?? "—"}</div>
        </div>
      ))}
    </div>
  );
}

const CLS_LABEL: Record<MdClassification, string> = {
  LIVE: "ok", DELAYED: "", HISTORICAL: "", MODELLED: "fnc", SIMULATED: "bad", UNAVAILABLE: "bad",
};

/** Source attribution + observation/retrieval timestamps on every desk. */
export function SourcesPanel({ legs, generatedAt }: { legs: ProviderLeg[]; generatedAt?: string }) {
  // Latest print per series; a 260-day history is one instrument, not 260 rows.
  const rows = [...new Map(legs.flatMap((l) => l.observations).map((o) => [o.id, o])).values()];
  const errors = legs.flatMap((l) => l.errors);
  return (
    <div className="panel">
      <p className="p-head">DATA PROVENANCE — {rows.length} SERIES · {errors.length} FEED NOTES</p>
      {rows.length > 0 && (
        <div className="scrollx">
          <table className="plain">
            <thead><tr><th>INSTRUMENT</th><th>SOURCE</th><th>OBSERVED</th><th>RETRIEVED</th><th>FREQ</th><th>CLASS</th><th style={{ textAlign: "right" }}>VALUE</th></tr></thead>
            <tbody>
              {rows.slice(0, 40).map((o, i) => (
                <tr key={`${o.id}-${i}`}>
                  <td title={o.label ?? o.id}>{o.label ?? o.id}</td>
                  <td className="faint">{o.source}</td>
                  <td className="faint">{o.observedAt || "—"}</td>
                  <td className="faint">{o.retrievedAt ? o.retrievedAt.replace("T", " ").slice(0, 19) : "—"}</td>
                  <td className="faint">{o.frequency}</td>
                  <td><span className={`badge ${o.status === "STALE" ? "bad" : CLS_LABEL[o.classification] ?? ""}`}>{o.status === "STALE" ? "STALE" : o.classification}</span></td>
                  <td style={{ textAlign: "right" }}>{num(o.value, 4)}{o.unit ? ` ${o.unit}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 40 && <p className="faint" style={{ fontSize: 10.5 }}>FIRST 40 OF {rows.length} SHOWN</p>}
        </div>
      )}
      {errors.map((e, i) => <p className="faint" key={i} style={{ fontSize: 10.5 }}>⚠ {e}{/FRED key/i.test(e) && <> · <a href="/settings" style={{ textDecoration: "underline" }}>OPEN SETTINGS ↗</a></>}</p>)}
      {rows.some((o) => o.source === "FRED") && <FredNotice />}
      {generatedAt && <p className="faint" style={{ fontSize: 10.5 }}>RESPONSE BUILT {generatedAt.replace("T", " ").slice(0, 19)} UTC · NO SIMULATED VALUE IS LABELLED LIVE</p>}
    </div>
  );
}

export interface FiHolding { isin: string; label: string; quantity: number; price: number; bond: any }
const HOLDINGS_KEY = "bb.fi.holdings.v1";

/** Bond holdings kept in this browser and shared by the terminal and Droid. */
export function useFiHoldings(): [FiHolding[], (next: FiHolding[]) => void] {
  const [holds, setHolds] = useState<FiHolding[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(userStorage.getItem(HOLDINGS_KEY) ?? "[]");
      if (Array.isArray(saved)) setHolds(saved.filter((h) => h?.isin && h?.bond?.maturityDate && isFinite(h.quantity) && isFinite(h.price)));
    } catch { /* unreadable storage: start empty */ }
  }, []);
  return [holds, (next) => {
    setHolds(next);
    try { userStorage.setItem(HOLDINGS_KEY, JSON.stringify(next)); } catch { /* storage blocked: keep for this visit */ }
  }];
}

/** Portfolio weight by a label, largest first. */
export function weightBy(holds: FiHolding[], label: (h: FiHolding) => string): Array<{ name: string; weight: number }> {
  const total = holds.reduce((a, h) => a + h.quantity * h.price, 0);
  const by = new Map<string, number>();
  holds.forEach((h) => by.set(label(h), (by.get(label(h)) ?? 0) + h.quantity * h.price));
  return total > 0 ? [...by].map(([name, v]) => ({ name, weight: v / total })).sort((a, b) => b.weight - a.weight) : [];
}

type Pt = { tenor: number; rate: number };

/** Par vs bootstrapped zero curve. Empty data renders an honest gap. */
export function YieldCurveSvg({ par, zeros, compare, marks, parLabel = "PAR YIELD", compact = false }: {
  par: Pt[]; zeros?: Pt[];
  /** Earlier par curve, same source. */
  compare?: { label: string; points: Pt[] };
  /** Session trades plotted as points only; lo/hi draws the yield band. */
  marks?: Array<Pt & { name: string; lo: number; hi: number }>;
  parLabel?: string;
  /** Phone width: the whole curve fits without sideways scrolling. */
  compact?: boolean;
}) {
  const valid = (par ?? []).filter((p) => isFinite(p.tenor) && isFinite(p.rate));
  const zv = (zeros ?? []).filter((p) => isFinite(p.tenor) && isFinite(p.rate));
  if (!valid.length && !zv.length) return <p className="muted">NO CURVE PILLARS — CHART UNAVAILABLE.</p>;
  const cv = (compare?.points ?? []).filter((p) => isFinite(p.tenor) && isFinite(p.rate));
  const mk = (marks ?? []).filter((p) => isFinite(p.tenor) && isFinite(p.rate));
  const all = [...valid, ...zv, ...cv, ...mk].map((p) => p.rate * 100);
  const lo = Math.min(...all), hi = Math.max(...all);
  const span = hi - lo || 1;
  const W = compact ? 330 : 640, H = 190, PAD = 28;
  const xs = [...valid, ...zv, ...cv, ...mk].map((p) => Math.log(Math.max(p.tenor, 0.02)));
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const X = (t: number) => PAD + ((Math.log(Math.max(t, 0.02)) - xmin) / (xmax - xmin || 1)) * (W - PAD * 2);
  const Y = (r: number) => H - PAD - ((r * 100 - lo) / span) * (H - PAD * 2);
  const line = (pts: Array<{ tenor: number; rate: number }>) => pts.map((p, i) => `${i ? "L" : "M"}${X(p.tenor).toFixed(1)},${Y(p.rate).toFixed(1)}`).join(" ");
  return (
    <div className="scrollx">
      <PlotSvg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", minWidth: compact ? 0 : 560, height: "auto" }} role="img" aria-label="Yield curve">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={PAD} x2={W - PAD} y1={PAD + f * (H - 2 * PAD)} y2={PAD + f * (H - 2 * PAD)} stroke="var(--grid)" strokeWidth={1} />
            <text x={2} y={PAD + f * (H - 2 * PAD) + 3} fill="var(--faint)" fontSize={9}>{(hi - f * span).toFixed(2)}</text>
          </g>
        ))}
        {mk.map((p) => (
          <g key={p.name} opacity={0.55}>
            <line x1={X(p.tenor)} x2={X(p.tenor)} y1={Math.max(PAD, Y(p.hi))} y2={Math.min(H - PAD, Y(p.lo))} stroke="var(--sub)" strokeWidth={1} />
            <circle cx={X(p.tenor)} cy={Y(p.rate)} r={1.8} fill="var(--sub)"><title>{`${p.name} ${(p.rate * 100).toFixed(2)}%`}</title></circle>
          </g>
        ))}
        {cv.length > 1 && <path d={line(cv)} fill="none" stroke="var(--sub)" strokeWidth={1.2} strokeDasharray="2 3" />}
        {valid.length > 1 && <path d={line(valid)} fill="none" stroke="var(--amber)" strokeWidth={2} />}
        {zv.length > 1 && <path d={line(zv)} fill="none" stroke="var(--sec)" strokeWidth={1.5} strokeDasharray="5 4" />}
        {[...valid, ...zv].map((p, i) => <circle key={i} cx={X(p.tenor)} cy={Y(p.rate)} r={2.5} fill={i < valid.length ? "var(--amber)" : "var(--sec)"} />)}
        {[0.25, 1, 2, 5, 10, 30].filter((t) => Math.log(Math.max(t, 0.02)) >= xmin && Math.log(t) <= xmax).map((t) => (
          <text key={t} x={X(t)} y={H - 7} fill="var(--faint)" fontSize={9} textAnchor="middle">{t}Y</text>
        ))}
      </PlotSvg>
      <p className="faint" style={{ fontSize: 10.5 }}>AMBER — {parLabel} (OBSERVED){zv.length ? " · YELLOW --- ZERO (MODELLED)" : ""}{cv.length ? ` · GREY ··· ${compare?.label}` : ""}{mk.length ? " · GREY DOTS = NSE SESSION TRADES WITH YIELD BAND" : ""} · Y-AXIS % · LOG TENOR</p>
    </div>
  );
}

export function CashflowBars({ flows }: { flows: Array<{ date: string; coupon: number; principal: number }> }) {
  const ok = (flows ?? []).filter((f) => isFinite(f.coupon) && isFinite(f.principal));
  if (!ok.length) return <p className="muted">NO CASH FLOWS — CHECK BOND TERMS.</p>;
  const max = Math.max(...ok.map((f) => f.coupon + f.principal), 1);
  const W = 640, H = 150, PAD = 20;
  const bw = Math.max(2, (W - PAD * 2) / ok.length - 2);
  return (
    <div className="scrollx">
      <PlotSvg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", minWidth: 560, height: "auto" }} role="img" aria-label="Bond cash flows">
        <line x1={PAD} x2={W - PAD} y1={H - 24} y2={H - 24} stroke="var(--grid)" />
        {ok.map((f, i) => {
          const x = PAD + i * ((W - PAD * 2) / ok.length);
          const hc = (f.coupon / max) * (H - 42);
          const hp = (f.principal / max) * (H - 42);
          return (
            <g key={i}>
              <rect x={x} y={H - 24 - hc} width={bw} height={Math.max(hc, 0)} fill="var(--amber)" />
              <rect x={x} y={H - 24 - hc - hp} width={bw} height={Math.max(hp, 0)} fill="var(--sec)" />
              {i % Math.max(1, Math.ceil(ok.length / 8)) === 0 && <text x={x} y={H - 8} fill="var(--faint)" fontSize={8}>{f.date.slice(0, 7)}</text>}
            </g>
          );
        })}
      </PlotSvg>
      <p className="faint" style={{ fontSize: 10.5 }}>AMBER = COUPON · YELLOW = REDEMPTION · PER 100 FACE</p>
    </div>
  );
}

export function BondHeatmap({ bonds }: { bonds: Array<Record<string, any>> }) {
  const rows = (bonds ?? []).filter((b) => isFinite(known(b.yield))).slice(0, 60);
  if (!rows.length) return <p className="muted">NO PRICED ROWS FOR HEATMAP.</p>;
  // Rank shading: one distressed outlier must not flatten every other tile.
  const order = rows.map((b) => known(b.yield)).sort((a, b) => a - b);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(132px,1fr))", gap: 4 }}>
      {rows.map((b) => {
        const chg = known(b.changePct);
        const rank = order.indexOf(known(b.yield)) / Math.max(1, order.length - 1);
        return (
          <div key={b.isin} className="cell" title={`${b.isin} · ${b.creditRating ?? "UNRATED"}`} style={{ background: `color-mix(in srgb, var(--amber) ${Math.round(rank * 24)}%, transparent)` }}>
            <div className="lbl">{String(b.name).slice(0, 16)}</div>
            <div className="val" style={{ fontSize: 13 }}>{decimalPct(b.yield)}</div>
            <div className="sub">{b.bucket} · {num(b.tenor, 1)}Y · {isFinite(chg) ? <span className={chg > 0 ? "pos" : chg < 0 ? "neg" : ""}>{chg > 0 ? "▲" : chg < 0 ? "▼" : ""}{Math.abs(chg).toFixed(2)}%</span> : "—"}</div>
          </div>
        );
      })}
    </div>
  );
}

export function AiBlock({ kind, context, title }: {
  kind: "rates" | "valuation" | "credit" | "auctions" | "portfolio" | "global";
  context: string; title: string;
}) {
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    setBusy(true); setOut("");
    try {
      const txt = await chatComplete([
        { role: "system", content: aiSystem.fiAnalyst(kind) },
        { role: "user", content: `${context}\n\nTASK: SPECIALIST READ ON THE DATA ABOVE. CITE SOURCE + OBSERVATION DATE FOR EVERY NUMBER. STATE ASSUMPTIONS AND LIMITATIONS. USE ONLY NUMBERS GIVEN; ? = DATA GAP.` },
      ], { apiKey: store.getORKey(), model: store.getORModel() });
      setOut(txt);
    } catch (e: unknown) { setOut(`AI ERR: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(false); }
  }, [kind, context]);
  return (
    <div className="panel">
      <p className="p-head">{title}</p>
      <div className="toolbar"><button className="btn" onClick={run} disabled={busy || !context}>{busy ? "RUNNING…" : `RUN ${kind.toUpperCase()} ANALYST`}</button></div>
      {out && <pre className="ai" style={{ marginTop: 8 }}>{out}</pre>}
      <p className="faint" style={{ fontSize: 10.5 }}>AI USES ONLY THE OBSERVATIONS + CALCULATIONS IN THIS PACKET. NO PRICES, RATINGS OR AUCTION OUTCOMES ARE INVENTED.</p>
    </div>
  );
}
