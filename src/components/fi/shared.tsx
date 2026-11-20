"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chatComplete, aiSystem } from "@/lib/ai";
import { store } from "@/lib/store";
import { fmtNum, fmtPct } from "@/lib/utils";
import { ytm } from "@/lib/fi/math";
import type { MdClassification, Observation, ProviderLeg } from "@/lib/fi/types";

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
    fetch(url)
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

export function num(v: unknown, dec = 2): string {
  return fmtNum(typeof v === "number" || typeof v === "string" ? Number(v) : NaN, dec);
}

export function pct(v: unknown, asDecimal = false, dec = 2): string {
  return fmtPct(typeof v === "number" || typeof v === "string" ? Number(v) : NaN, asDecimal, dec);
}

export function decimalPct(v: unknown, dec = 2): string {
  return isFinite(Number(v)) ? `${(Number(v) * 100).toFixed(dec)}%` : "—";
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
  const newest = legs.flatMap((l) => l.observations.map((o) => o.observedAt)).filter(Boolean).sort().pop();
  return (
    <div className="toolbar" style={{ flexWrap: "wrap", gap: 6 }}>
      {chips.slice(0, 8).map((c) => <span key={c} className="badge fnc">{c}</span>)}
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

export function FiPanel({ title, right, children, footnote }: {
  title: string; right?: React.ReactNode; children: React.ReactNode; footnote?: string;
}) {
  return (
    <div className="panel">
      <p className="p-head">{title} {right && <span className="faint">— {right}</span>}</p>
      {children}
      {footnote && <p className="faint" style={{ fontSize: 10.5, marginTop: 8 }}>{footnote}</p>}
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
    <div className="cells">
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
  const rows = legs.flatMap((l) => l.observations);
  const errors = legs.flatMap((l) => l.errors);
  return (
    <div className="panel">
      <p className="p-head">DATA PROVENANCE — {rows.length} OBSERVATIONS · {errors.length} FEED NOTES</p>
      {rows.length > 0 && (
        <div className="scrollx">
          <table className="plain">
            <thead><tr><th>INSTRUMENT</th><th>SOURCE</th><th>OBSERVED</th><th>RETRIEVED</th><th>FREQ</th><th>CLASS</th><th style={{ textAlign: "right" }}>VALUE</th></tr></thead>
            <tbody>
              {rows.slice(0, 40).map((o: Observation, i) => (
                <tr key={`${o.id}-${i}`}>
                  <td title={o.label ?? o.id}>{o.label ?? o.id}</td>
                  <td className="faint">{o.source}</td>
                  <td className="faint">{o.observedAt || "—"}</td>
                  <td className="faint">{o.retrievedAt ? o.retrievedAt.replace("T", " ").slice(0, 19) : "—"}</td>
                  <td className="faint">{o.frequency}</td>
                  <td><span className={`badge ${CLS_LABEL[o.classification] ?? ""}`}>{o.classification}</span></td>
                  <td style={{ textAlign: "right" }}>{num(o.value, 4)}{o.unit ? ` ${o.unit}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {errors.map((e, i) => <p className="faint" key={i} style={{ fontSize: 10.5 }}>⚠ {e}</p>)}
      {generatedAt && <p className="faint" style={{ fontSize: 10.5 }}>RESPONSE BUILT {generatedAt.replace("T", " ").slice(0, 19)} UTC · NO SIMULATED VALUE IS LABELLED LIVE</p>}
    </div>
  );
}

/** Par vs bootstrapped zero curve. Empty data renders an honest gap. */
export function YieldCurveSvg({ par, zeros }: {
  par: Array<{ tenor: number; rate: number }>;
  zeros?: Array<{ tenor: number; rate: number }>;
}) {
  const valid = (par ?? []).filter((p) => isFinite(p.tenor) && isFinite(p.rate));
  const zv = (zeros ?? []).filter((p) => isFinite(p.tenor) && isFinite(p.rate));
  if (!valid.length && !zv.length) return <p className="muted">NO CURVE PILLARS — CHART UNAVAILABLE.</p>;
  const all = [...valid, ...zv].map((p) => p.rate * 100);
  const lo = Math.min(...all), hi = Math.max(...all);
  const span = hi - lo || 1;
  const W = 640, H = 190, PAD = 28;
  const xs = [...valid, ...zv].map((p) => Math.log(Math.max(p.tenor, 0.02)));
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const X = (t: number) => PAD + ((Math.log(Math.max(t, 0.02)) - xmin) / (xmax - xmin || 1)) * (W - PAD * 2);
  const Y = (r: number) => H - PAD - ((r * 100 - lo) / span) * (H - PAD * 2);
  const line = (pts: Array<{ tenor: number; rate: number }>) => pts.map((p, i) => `${i ? "L" : "M"}${X(p.tenor).toFixed(1)},${Y(p.rate).toFixed(1)}`).join(" ");
  return (
    <div className="scrollx">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", minWidth: 520, height: "auto" }} role="img" aria-label="Yield curve">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={PAD} x2={W - PAD} y1={PAD + f * (H - 2 * PAD)} y2={PAD + f * (H - 2 * PAD)} stroke="var(--grid)" strokeWidth={1} />
            <text x={2} y={PAD + f * (H - 2 * PAD) + 3} fill="var(--faint)" fontSize={9}>{(hi - f * span).toFixed(2)}</text>
          </g>
        ))}
        {valid.length > 1 && <path d={line(valid)} fill="none" stroke="var(--amber)" strokeWidth={2} />}
        {zv.length > 1 && <path d={line(zv)} fill="none" stroke="var(--sec)" strokeWidth={1.5} strokeDasharray="5 4" />}
        {[...valid, ...zv].map((p, i) => <circle key={i} cx={X(p.tenor)} cy={Y(p.rate)} r={2.5} fill={i < valid.length ? "var(--amber)" : "var(--sec)"} />)}
        {[0.25, 1, 2, 5, 10, 30].filter((t) => Math.log(Math.max(t, 0.02)) >= xmin && Math.log(t) <= xmax).map((t) => (
          <text key={t} x={X(t)} y={H - 7} fill="var(--faint)" fontSize={9} textAnchor="middle">{t}Y</text>
        ))}
      </svg>
      <p className="faint" style={{ fontSize: 10.5 }}>— PAR YIELD (OBSERVATION-DERIVED) · --- ZERO (MODELLED) · Y-AXIS %</p>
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
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", minWidth: 520, height: "auto" }} role="img" aria-label="Bond cash flows">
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
      </svg>
      <p className="faint" style={{ fontSize: 10.5 }}>AMBER = COUPON · YELLOW = REDEMPTION · PER 100 FACE</p>
    </div>
  );
}

export function BondHeatmap({ bonds, settlement }: {
  bonds: Array<Record<string, any>>; settlement: string;
}) {
  const rows = (bonds ?? []).slice(0, 60).map((b) => {
    const price = Number(b.marketPrice);
    const y = isFinite(price) && price > 0 ? ytm(price, b as never, settlement) : NaN;
    return { isin: String(b.isin ?? "—"), name: String(b.name ?? "—"), rating: String(b.creditRating ?? "—"), y, chg: Number(b.changePct) };
  });
  if (!rows.length) return <p className="muted">NO TAPE ROWS FOR HEATMAP.</p>;
  const ys = rows.map((r) => r.y).filter((v) => isFinite(v));
  const lo = ys.length ? Math.min(...ys) : 0, hi = ys.length ? Math.max(...ys) : 1;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(132px,1fr))", gap: 4 }}>
      {rows.map((r) => {
        const t = isFinite(r.y) ? (r.y - lo) / (hi - lo || 1) : 0;
        return (
          <div key={r.isin} className="cell" style={{ borderLeft: `3px solid ${isFinite(r.y) ? "var(--amber)" : "var(--grid)"}`, background: `color-mix(in srgb, var(--amber) ${Math.round(t * 12)}%, transparent)` }}>
            <div className="lbl" title={r.isin}>{r.name.slice(0, 16)}</div>
            <div className="val" style={{ fontSize: 13 }}>{isFinite(r.y) ? (r.y * 100).toFixed(2) : "—"}% <span className="faint">YTM</span></div>
            <div className="sub">{r.rating.slice(0, 12) || "UNRATED"} · {isFinite(r.chg) ? `${r.chg >= 0 ? "▲" : "▼"}${Math.abs(r.chg).toFixed(2)}%` : "—"}</div>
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
