"use client";

import { useEffect, useState } from "react";
import { normalizeTicker } from "@/lib/utils";
import DeskPlanGate from "@/components/DeskPlanGate";

interface SummaryRow {
  holdingPeriod: string;
  entryDaysBeforeEx: number;
  scenarios: number;
  avgCapitalPct: number;
  avgDividendPct: number;
  avgTotalPct: number;
  medianTotalPct: number;
  minTotalPct: number;
  maxTotalPct: number;
  winRatePct: number;
}
interface ByYearRow {
  entryYear: number;
  holdingPeriod: string;
  entryDaysBeforeEx: number;
  scenarios: number;
  medianTotalPct: number;
  avgTotalPct: number;
}
interface Payload {
  symbol: string;
  latestPriceDate: string;
  dividendCount: number;
  tradeCount: number;
  scenarioCount: number;
  completedCount: number;
  liveCount: number;
  summary: SummaryRow[];
  byYear: ByYearRow[];
}

export function DividendCaptureDesk({ symbol }: { symbol: string }) {
  const [sym, setSym] = useState(symbol);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  async function run(s: string) {
    const clean = normalizeTicker(s);
    setLoading(true); setData(null); setErr("");
    try {
      const r = await fetch(`/api/dividendcapture?symbol=${encodeURIComponent(clean)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "dividend capture failed");
      setSym(clean);
      setData(j as Payload);
    } catch (e: any) {
      setErr(e?.message || "failed");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { setSym(symbol); run(symbol); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [symbol]);

  const refHp = "1Y";

  return (
    <div className="grid" style={{ gap: 10 }}>
      <DeskPlanGate symbol={symbol} />
      {loading && <p className="muted">CRUNCHING DIVIDEND CAPTURE FOR {sym}…</p>}
      {err && <p className="neg">DIVIDEND CAPTURE ERR: {err} <button className="ghost" style={{ marginLeft: 6 }} onClick={() => run(sym)}>RETRY</button></p>}
      {data && (
        <>
          <div className="cells">
            <div className="cell"><div className="lbl">Dividends</div><div className="val" style={{ fontSize: 15 }}>{data.dividendCount}</div><div className="sub">events in window</div></div>
            <div className="cell"><div className="lbl">Trades</div><div className="val" style={{ fontSize: 15 }}>{data.tradeCount}</div><div className="sub">entry scenarios</div></div>
            <div className="cell"><div className="lbl">Completed</div><div className="val" style={{ fontSize: 15 }}>{data.completedCount}</div><div className="sub">of {data.scenarioCount}</div></div>
            <div className="cell"><div className="lbl">Latest price</div><div className="val" style={{ fontSize: 13 }}>{data.latestPriceDate}</div><div className="sub">as of</div></div>
          </div>

          <div className="panel">
            <p className="p-head">Summary — total return % by holding period × entry days before ex</p>
            <div className="scrollx">
              <table className="plain">
                <thead>
                  <tr>
                    <th>Hold</th><th>Entry</th><th>Scn</th>
                    <th style={{ textAlign: "right" }}>Avg Cap %</th>
                    <th style={{ textAlign: "right" }}>Avg Div %</th>
                    <th style={{ textAlign: "right" }}>Avg Total %</th>
                    <th style={{ textAlign: "right" }}>Median %</th>
                    <th style={{ textAlign: "right" }}>Win %</th>
                  </tr>
                </thead>
                <tbody>
                  {data.summary.map((s, i) => (
                    <tr key={i}>
                      <td>{s.holdingPeriod}</td>
                      <td>{s.entryDaysBeforeEx}D</td>
                      <td>{s.scenarios}</td>
                      <td style={{ textAlign: "right" }} className={s.avgCapitalPct >= 0 ? "pos" : "neg"}>{s.avgCapitalPct.toFixed(2)}</td>
                      <td style={{ textAlign: "right" }} className="pos">{s.avgDividendPct.toFixed(2)}</td>
                      <td style={{ textAlign: "right" }} className={s.avgTotalPct >= 0 ? "pos" : "neg"}><strong>{s.avgTotalPct.toFixed(2)}</strong></td>
                      <td style={{ textAlign: "right" }} className={s.medianTotalPct >= 0 ? "pos" : "neg"}>{s.medianTotalPct.toFixed(2)}</td>
                      <td style={{ textAlign: "right" }}>{s.winRatePct.toFixed(0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="faint" style={{ fontSize: 10.5, marginTop: 8 }}>
              Total return = capital appreciation + dividend yield on cost. Completed holding periods only.
            </p>
          </div>

          {data.byYear.filter((r) => r.holdingPeriod === refHp).length > 0 && (
            <div className="panel">
              <p className="p-head">By entry year — {refHp} total return (median %)</p>
              <div className="scrollx">
                <table className="plain">
                  <thead>
                    <tr><th>Year</th><th>Entry</th><th>Scn</th><th style={{ textAlign: "right" }}>Median %</th><th style={{ textAlign: "right" }}>Avg %</th></tr>
                  </thead>
                  <tbody>
                    {data.byYear.filter((r) => r.holdingPeriod === refHp).map((r, i) => (
                      <tr key={i}>
                        <td>{r.entryYear}</td>
                        <td>{r.entryDaysBeforeEx}D</td>
                        <td>{r.scenarios}</td>
                        <td style={{ textAlign: "right" }} className={r.medianTotalPct >= 0 ? "pos" : "neg"}>{r.medianTotalPct.toFixed(2)}</td>
                        <td style={{ textAlign: "right" }} className={r.avgTotalPct >= 0 ? "pos" : "neg"}>{r.avgTotalPct.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default DividendCaptureDesk;
