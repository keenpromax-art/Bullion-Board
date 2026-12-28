"use client";

// Module 109 scorecard — the half of the desk that has to be trusted.
//
// Every number here is MEASURED from a zero-lookahead backfill of the same
// engine the live desk runs. The panel's job is to make it hard to quote the
// flattering figure without the one that disciplines it.

import { useMemo, useState } from "react";
import { Cell, f2, f3, toneClass } from "./OpeningDesk";
import { ExportButton } from "./ExportKit";
import type { HeadlineWire, HistoryWire, MoveRowWire } from "./OpeningDesk";

const VERDICT_TEXT: Record<string, string> = {
  GREEN: "GAP UP", RED: "GAP DOWN", FLAT: "STAND ASIDE", NO_DATA: "NO CALL",
};
const OUTCOME_TEXT: Record<string, string> = {
  HIT: "HIT", MISS: "MISS", FLAT_HIT: "FLAT HIT", FLAT_MISS: "FLAT MISS", NO_DATA: "—",
};
const OUTCOME_CLS: Record<string, string> = {
  HIT: "badge ok", MISS: "badge bad", FLAT_HIT: "badge fnc",
  FLAT_MISS: "badge bad", NO_DATA: "badge",
};
/** Below this many genuinely-directional samples a bucket is noise, not a result. */
const MIN_N = 12;

function PctCell({ v, base, n }: { v: number | null; base?: number | null; n: number }) {
  if (v === null || n < MIN_N) {
    return <span className="faint" title={`n=${n} — too small to quote`}>n/a</span>;
  }
  const cls = base === null || base === undefined ? "" : v > base + 3 ? "pos" : v < base - 3 ? "neg" : "";
  return <span className={cls}>{v.toFixed(1)}%</span>;
}

/** The headline, stated so it cannot be quoted out of context. */
function ScorecardHeadline({ h }: { h: HistoryWire }) {
  const o = h.oos;
  const is = h.inSample;
  const flatShare = h.gapGraded ? (h.flatGaps / h.gapGraded) * 100 : 0;
  const alwaysUp = h.gapGraded ? ((h.upGaps + h.flatGaps) / h.gapGraded) * 100 : 0;
const edge = o.dirSignPct !== null && o.dirBasePct !== null ? o.dirSignPct - o.dirBasePct : null;
  const beats = edge !== null && edge > 0;
  const topConf = h.confCalibration?.bands?.find((b) => b.key === h.confCalibration.topBandKey);
  return (
    <div className="panel panel-glow">
<p className="p-head">
        Accuracy scorecard — out-of-sample rebuild of the live engine · {h.target?.label ?? "this index"} ·{" "}
        {h.sessions} sessions through {h.asOf ?? "—"}
        {h.live && <span className="badge warn" style={{ marginLeft: 8 }}>NEWEST SESSION STILL FORMING</span>}
        {h.target && !h.target.fitted && (
          <span className="badge" style={{ marginLeft: 8 }}>FITTED ON NIFTY 50 — TRANSFERRED HERE</span>
        )}
      </p>
      <div className="cells">
        <Cell
          lbl="OOS directional sign agreement"
          val={o.dirN >= MIN_N && o.dirSignPct !== null ? `${o.dirSignPct.toFixed(1)}%` : "n/a"}
          sub={`${o.dirN} DIRECTIONAL GAPS · ${o.folds} WALK-FORWARD FOLDS`}
          cls={beats ? "pos" : "neg"}
        />
        <Cell lbl="Best always-call" val={o.dirBasePct !== null ? `${o.dirBasePct.toFixed(1)}%` : "n/a"} sub={`SAME ${o.dirN} SESSIONS`} />
        <Cell
          lbl="Edge over benchmark"
          val={edge === null ? "n/a" : `${edge >= 0 ? "+" : ""}${edge.toFixed(1)} pts`}
          sub={beats ? "BEATS THE BENCHMARK" : "NO EDGE OVER BENCHMARK"}
          cls={beats ? "pos" : "neg"}
        />
        <Cell
          lbl="Precision on |gap|"
          val={o.precisionPct !== null ? `${o.precisionPct.toFixed(1)}%` : "—"}
          sub="SHARE OF SELECTED MOVE CALLED RIGHT"
          cls={(o.precisionPct ?? 0) > 93 ? "pos" : ""}
        />
        <Cell
          lbl="Points spread"
          val={o.spreadPct === null ? "—" : `${o.spreadPct >= 0 ? "+" : ""}${o.spreadPct.toFixed(2)}%`}
          sub={`GAP-UP CALLS ${o.greenMean !== null ? `+${o.greenMean.toFixed(2)}` : "—"}% vs GAP-DOWN ${o.redMean !== null ? o.redMean.toFixed(2) : "—"}%${o.spreadT !== null ? ` · t=${o.spreadT}` : ""}`}
          cls={toneClass(o.spreadPct)}
        />
        <Cell
          lbl="Forecast r vs gap"
          val={o.corr !== null ? o.corr.toFixed(3) : "—"}
          sub={`PREVIOUS ENGINE ${h.legacy?.corr !== null && h.legacy?.corr !== undefined ? h.legacy.corr.toFixed(3) : "—"} · SAME SESSIONS`}
          cls={(o.corr ?? 0) > (h.legacy?.corr ?? 1) ? "pos" : ""}
        />
        <Cell lbl="Publish gate" val={`±${h.egapMin.toFixed(2)}%`} sub="IN FORECAST UNITS — SEE OPERATING CURVE" />
        <Cell
          lbl="Forecast RMSE"
          val={o.rmseGainPct !== null ? `−${o.rmseGainPct.toFixed(1)}%` : "—"}
          sub={o.rmseModel !== null && o.rmseBase !== null ? `${o.rmseModel.toFixed(3)} vs ${o.rmseBase.toFixed(3)}% BASE RATE` : ""}
          cls={(o.rmseGainPct ?? 0) > 0 ? "pos" : "neg"}
        />
        <Cell lbl="Brier on P(gap up)" val={o.brier !== null ? o.brier.toFixed(3) : "—"} sub="0.250 = A COIN" cls={(o.brier ?? 1) < 0.25 ? "pos" : ""} />
        <Cell lbl="In-sample sign agree" val={is.dirSignPct !== null ? `${is.dirSignPct.toFixed(1)}%` : "—"} sub="FIT ON ITS OWN SAMPLE — NOT THE HEADLINE" cls="faint" />
      </div>

      {h.legacy && <EngineCompare h={h} />}

      <div className="panel" style={{ marginTop: 12, borderColor: "color-mix(in srgb, var(--amber) 35%, transparent)" }}>
        <p className="p-head">Read this before quoting any percentage above</p>
        <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, lineHeight: 1.65 }}>
          <li className="muted">
            <strong className="muted">{flatShare.toFixed(1)}% OF NIFTY SESSIONS OPEN INSIDE ±{h.band}%.</strong>{" "}
            On those days every call — including a wrong one — scores a hit. That is why the whole-sample
            hit rate ({h.gapHitPct.toFixed(1)}%) is near-meaningless: always calling UP scores{" "}
            {alwaysUp.toFixed(1)}% on the same sample. Use the directional row instead.
          </li>
          <li className="muted">
            <strong className="muted">The headline is out-of-sample.</strong> The betas are re-fitted every 20
            sessions after a 240-session warm-up, and each block is scored only on strictly later sessions
            ({o.folds ?? "—"} blocks from {h.oosFrom ?? "—"}). The in-sample figure
            ({is.dirSignPct?.toFixed(1) ?? "—"}%) is printed beside it so the gap between the two cannot be
            quietly dropped.
          </li>
          <li className="muted">
            Each leg is rebuilt as its move from the print at the prior Nifty 15:30 IST close to the last
            settled print at 09:00 IST — the same reading the live desk takes. A market shut over that window
            contributes its real move of zero.
            {!h.noHourlyLegs.length ? "" : ` NO HOURLY HISTORY FOR ${h.noHourlyLegs.join(", ")} — FELL BACK TO PRIOR DAILY CLOSE.`}
          </li>
          <li className="muted">
            Nothing leaves the denominator. Flat calls that missed count as losses. FLAT calls: {o.flatCalls},
            of which {o.flatHitPct !== null ? `${o.flatHitPct.toFixed(1)}%` : "—"} produced a flat gap.
          </li>
          <li className="muted">
            The benchmark is the best single always-call on exactly the {o.dirN} sessions the model actually
            called — not a flattering average, and not a different sample size.
          </li>
          <li className="muted">
            <strong className="muted">Confidence is a probability, and it is graded as one.</strong>{" "}
            It is the model&apos;s own P(this verdict is graded a hit), from the forecast and its measured error.
            {topConf ? <> Stated {topConf.statedPct?.toFixed(1) ?? "—"}% in the {topConf.label} band came true{" "}
              {topConf.hitPct?.toFixed(1) ?? "—"}% of the time.</> : null}{" "}
            {h.confCalibration?.meanAbsCalibPts !== null && h.confCalibration?.meanAbsCalibPts !== undefined
              ? `Mean miss across bands: ${h.confCalibration.meanAbsCalibPts.toFixed(1)} pts.`
              : "Too few sessions per band to quote a mean miss."}{" "}
            Stand-aside calls are graded too: their stated odds of a flat open run low, because forecast
            errors bunch near zero more tightly than a normal curve assumes.
          </li>
          {h._meta.limits.map((l, i) => <li key={i} className="muted">{l}</li>)}
        </ul>
      </div>
    </div>
  );
}

/**
 * The day model's scorecard — the second model has to beat the first on the
 * same rows, and its probability is graded as a probability.
 */
function DayModelScorecard({ h }: { h: HistoryWire }) {
  const d = h.dayModel;
  if (!d) return null;
  const shipped = d.gates.find((g) => Math.abs(g.gate - d.gate) < 1e-9) ?? d.gates[0]!;
  const better = (a: number | null, b: number | null, lowerWins = false) =>
    a === null || b === null ? "" : (lowerWins ? a < b - 0.0005 : a > b + 0.0005) ? "pos" : (lowerWins ? a > b + 0.0005 : a < b - 0.0005) ? "neg" : "";
  const p2 = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)}%`);
  const s2 = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
  return (
    <div className="panel panel-glow">
      <p className="p-head">Day model scorecard — the close vs the prior close, out-of-sample · {d.n} sessions from {d.from}</p>
      <div className="cells">
        <Cell lbl="Forecast r vs day" val={d.corr?.toFixed(3) ?? "—"} sub={`GAP FORECAST ALONE ${d.gapOnlyCorr?.toFixed(3) ?? "—"}`} cls={better(d.corr, d.gapOnlyCorr)} />
        <Cell lbl="Brier on P(close up)" val={d.brier.toFixed(3)} sub={`GAP ALONE ${d.gapOnlyBrier.toFixed(3)} · COIN ${d.baseBrier.toFixed(3)}`} cls={better(d.brier, d.gapOnlyBrier, true)} />
        <Cell lbl={`Day calls at ±${d.gate.toFixed(2)}%`} val={String(shipped.calls)} sub={`GAP CALLS ${shipped.gapOnly.calls}`} cls={better(shipped.calls, shipped.gapOnly.calls)} />
        <Cell lbl="Closed on called side" val={p2(shipped.hitPct)} sub={`GAP CALLS ${p2(shipped.gapOnly.hitPct)} · ${shipped.dirN} MOVED > ±${h.band}%`} />
        <Cell lbl="Total move captured" val={s2(shipped.totalPct)} sub={`GAP CALLS ${s2(shipped.gapOnly.totalPct)}`} cls={better(shipped.totalPct, shipped.gapOnly.totalPct)} />
        <Cell lbl="Stated vs came true" val={`${p2(d.calls.statedPct)} / ${p2(d.calls.hitPct)}`} sub={`${d.calls.n} DAY CALLS · P(HIT) AS PUBLISHED`} />
        <Cell lbl="RMSE gain" val={d.rmseGainPct === null ? "—" : `${d.rmseGainPct.toFixed(1)}%`} sub={`${d.rmseModel.toFixed(3)} vs ${d.rmseBase.toFixed(3)}% BASE RATE`} />
        <Cell lbl="Stability" val={`${d.halves.first?.toFixed(2) ?? "—"} → ${d.halves.second?.toFixed(2) ?? "—"}`} sub="r, FIRST HALF → SECOND HALF" cls={(d.halves.second ?? 0) < 0.4 ? "neg" : ""} />
      </div>

      <div className="pre-cols" style={{ marginTop: 12 }}>
        <div className="scrollx">
          <p className="p-head">Every gate — day model vs gap forecast alone</p>
          <table className="plain">
            <thead>
              <tr>
                <th>GATE</th>
                <th style={{ textAlign: "right" }}>CALLS</th><th style={{ textAlign: "right" }}>HIT</th><th style={{ textAlign: "right" }}>TOTAL</th>
                <th style={{ textAlign: "right" }}>GAP CALLS</th><th style={{ textAlign: "right" }}>HIT</th><th style={{ textAlign: "right" }}>TOTAL</th>
              </tr>
            </thead>
            <tbody>
              {d.gates.map((g) => (
                <tr key={g.gate} style={Math.abs(g.gate - d.gate) < 1e-9 ? { background: "color-mix(in srgb, var(--amber) 6%, transparent)" } : undefined}>
                  <td><strong>±{g.gate.toFixed(2)}%</strong></td>
                  <td style={{ textAlign: "right" }}>{g.calls}</td>
                  <td style={{ textAlign: "right" }}><PctCell v={g.hitPct} n={g.dirN} /></td>
                  <td style={{ textAlign: "right" }} className={better(g.totalPct, g.gapOnly.totalPct)}>{s2(g.totalPct)}</td>
                  <td style={{ textAlign: "right" }} className="faint">{g.gapOnly.calls}</td>
                  <td style={{ textAlign: "right" }} className="faint">{p2(g.gapOnly.hitPct)}</td>
                  <td style={{ textAlign: "right" }} className="faint">{s2(g.gapOnly.totalPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="scrollx">
          <p className="p-head">Calibration — stated P(close up) vs closed up</p>
          <table className="plain">
            <thead><tr><th>BUCKET</th><th style={{ textAlign: "right" }}>N</th><th style={{ textAlign: "right" }}>STATED</th><th style={{ textAlign: "right" }}>CLOSED UP</th></tr></thead>
            <tbody>
              {d.buckets.map((b) => (
                <tr key={b.label}>
                  <td><strong>{b.label}</strong></td>
                  <td style={{ textAlign: "right" }} className="faint">{b.n}</td>
                  <td style={{ textAlign: "right" }} className="faint">{p2(b.statedPct)}</td>
                  <td style={{ textAlign: "right" }}><PctCell v={b.upPct} n={b.n} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="pre-cols" style={{ marginTop: 12 }}>
        <div className="scrollx">
          <p className="p-head">Coefficients — shipped vs this rebuild</p>
          <table className="plain">
            <thead><tr><th>TERM</th><th style={{ textAlign: "right" }}>SHIPPED</th><th style={{ textAlign: "right" }}>REFIT, ALL</th><th style={{ textAlign: "right" }}>MEDIAN OF FOLDS</th></tr></thead>
            <tbody>
              {d.coefs.map((c) => (
                <tr key={c.key}>
                  <td><strong>{c.label}</strong></td>
                  <td style={{ textAlign: "right" }}>{c.shipped.toFixed(3)}</td>
                  <td style={{ textAlign: "right" }} className="faint">{c.refit?.toFixed(3) ?? "—"}</td>
                  <td style={{ textAlign: "right" }} className="faint">{c.measured?.toFixed(3) ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="scrollx">
          <p className="p-head">Error bands — σ of the day forecast</p>
          <table className="plain">
            <thead><tr><th>BAND</th><th style={{ textAlign: "right" }}>N</th><th style={{ textAlign: "right" }}>σ SHIPPED</th><th style={{ textAlign: "right" }}>σ MEASURED</th><th style={{ textAlign: "right" }}>DRIFT</th></tr></thead>
            <tbody>
              {d.bands.map((b) => (
                <tr key={b.key}>
                  <td><strong>{b.key}</strong></td>
                  <td style={{ textAlign: "right" }} className="faint">{b.n}</td>
                  <td style={{ textAlign: "right" }}>{b.residSdShipped.toFixed(3)}%</td>
                  <td style={{ textAlign: "right" }}>{b.residSdMeasured === null ? "—" : `${b.residSdMeasured.toFixed(3)}%`}</td>
                  <td style={{ textAlign: "right" }} className={b.driftPct === null ? "faint" : Math.abs(b.driftPct) > 20 ? "neg" : "pos"}>{b.driftPct === null ? "—" : `${b.driftPct >= 0 ? "+" : ""}${b.driftPct.toFixed(1)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
        <strong className="muted">READ IT STRAIGHT.</strong> THE DAY MODEL IS THE GAP FORECAST RESCALED FOR THE CLOSE, PLUS
        CRUDE AND THE RUPEE. IT EARNS ITS PLACE ONLY WHERE THE GREEN CELLS ABOVE SAY SO: WHERE r AND BRIER TIE WITH THE
        GAP FORECAST, IT IS NOT A BETTER PREDICTOR — IT IS A PROBABILITY STATED FOR THE CLOSE INSTEAD OF THE OPEN, AND A
        GATE THAT CALLS MORE SESSIONS. A SECOND-HALF r FAR BELOW THE FIRST MEANS THE OVERNIGHT EDGE ON THE DAY HAS BEEN
        WEAKER LATELY.
      </p>
      <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0" }}>
        IN-SAMPLE r {d.inSample?.corr?.toFixed(3) ?? "—"} · BRIER {d.inSample?.brier.toFixed(3) ?? "—"} — PRINTED SO THE OUT-OF-SAMPLE GAP IS VISIBLE. {d.note}
      </p>
    </div>
  );
}

/**
 * Price movement — the question a trader actually asks of a gap call: did the
 * session end up on the called side, how much did it pay, and does the move
 * keep going after the open? Graded per gate, beside the previous engine.
 */
function PriceMovement({ h }: { h: HistoryWire }) {
  const mv = h.movement;
  if (!mv?.gates?.length) return null;
  const pc = (v: number | null, n: number) =>
    v === null || n < MIN_N ? <span className="faint" title={`n=${n}`}>n/a</span> : <span className={v > 55 ? "pos" : v < 45 ? "neg" : ""}>{v.toFixed(1)}%</span>;
  const mvp = (v: number | null) => <span className={toneClass(v)}>{v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`}</span>;
  const total = (r: { calls: number; dayCapturedPct: number | null }) => (r.dayCapturedPct === null ? null : r.calls * r.dayCapturedPct);
  const shipped = mv.gates.find((g) => Math.abs(g.gate - h.egapMin) < 1e-9) ?? mv.gates[0]!;
  const tNew = total(shipped), tOld = total(mv.legacy);
  const rows: Array<{ k: string; r: MoveRowWire; live?: boolean; legacy?: boolean }> = [
    ...mv.gates.map((g) => ({ k: `±${g.gate.toFixed(2)}%`, r: g, live: Math.abs(g.gate - h.egapMin) < 1e-9 })),
    { k: `PREVIOUS ±${mv.legacy.gate.toFixed(2)}%`, r: mv.legacy, legacy: true },
  ];
  return (
    <div className="panel">
      <p className="p-head">Price movement — what a published call was worth on the day, out-of-sample</p>
      <div className="cells">
        <Cell
          lbl="Day closed on called side"
          val={shipped.dayHitPct === null ? "n/a" : `${shipped.dayHitPct.toFixed(1)}%`}
          sub={`${shipped.dayN} CALLS THAT MOVED > ±${h.band}% · SHIPPED GATE`}
          cls="pos"
        />
        <Cell lbl="Mean move captured" val={shipped.dayCapturedPct === null ? "—" : `${shipped.dayCapturedPct >= 0 ? "+" : ""}${shipped.dayCapturedPct.toFixed(2)}%`} sub="PRIOR CLOSE → CLOSE, CALLED DIRECTION" cls={toneClass(shipped.dayCapturedPct)} />
        <Cell
          lbl="Total move captured"
          val={tNew === null ? "—" : `${tNew >= 0 ? "+" : ""}${tNew.toFixed(1)}%`}
          sub={`PREVIOUS ENGINE ${tOld === null ? "—" : `${tOld >= 0 ? "+" : ""}${tOld.toFixed(1)}%`} · SAME SESSIONS`}
          cls={tNew !== null && tOld !== null && tNew > tOld ? "pos" : ""}
        />
        <Cell
          lbl="After the open"
          val={shipped.intradayHitPct === null ? "n/a" : `${shipped.intradayHitPct.toFixed(1)}%`}
          sub="OPEN → CLOSE KEPT GOING THE CALLED WAY · A COIN"
          cls="faint"
        />
      </div>
      <div className="scrollx" style={{ marginTop: 10 }}>
        <table className="plain">
          <thead>
            <tr>
              <th>GATE</th>
              <th style={{ textAlign: "right" }}>CALLS</th>
              <th style={{ textAlign: "right" }}>DAY HIT</th>
              <th style={{ textAlign: "right" }}>DAY MOVE</th>
              <th style={{ textAlign: "right" }}>OF WHICH GAP</th>
              <th style={{ textAlign: "right" }}>AFTER-OPEN HIT</th>
              <th style={{ textAlign: "right" }}>AFTER-OPEN MOVE</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ k, r, live, legacy }) => (
              <tr key={k} style={live ? { background: "color-mix(in srgb, var(--amber) 6%, transparent)" } : legacy ? { borderTop: "1px solid var(--grid)" } : undefined}>
                <td>
                  <strong className={legacy ? "faint" : ""}>{k}</strong>
                  {live && <span className="badge fnc" style={{ marginLeft: 6 }}>SHIPPED</span>}
                </td>
                <td style={{ textAlign: "right" }}>{r.calls}</td>
                <td style={{ textAlign: "right" }}>{pc(r.dayHitPct, r.dayN)}</td>
                <td style={{ textAlign: "right" }}>{mvp(r.dayCapturedPct)}</td>
                <td style={{ textAlign: "right" }} className="faint">{r.gapCapturedPct === null ? "—" : `${r.gapCapturedPct.toFixed(2)}%`}</td>
                <td style={{ textAlign: "right" }}>{pc(r.intradayHitPct, r.intradayN)}</td>
                <td style={{ textAlign: "right" }}>{mvp(r.intradayCapturedPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
        <strong className="muted">THE EDGE IS THE GAP.</strong> A CALL GETS THE DAY RIGHT BECAUSE THE GAP IS MOST OF
        THE DAY&apos;S MOVE — DAY MOVE AND OF WHICH GAP ARE NEARLY EQUAL. ONCE THE BELL HAS RUNG THE REST OF THE
        SESSION IS A COIN, AND ON THE BIGGEST CALLS IT FADES SLIGHTLY. A DEDICATED CLOSE-TO-CLOSE MODEL ON THE SAME
        LEGS, AND THE FIRST HOUR&apos;S DIRECTION, WERE BOTH TESTED AND DID NO BETTER, SO THE DESK DOES NOT PUBLISH AN
        INTRADAY CALL. A STRICTER GATE BUYS DAY ACCURACY AT THE COST OF CALLS.
      </p>
      <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0" }}>{mv.note}</p>
    </div>
  );
}

/** The engine this one replaced, on its shipped constants, over the same out-of-sample sessions. */
function EngineCompare({ h }: { h: HistoryWire }) {
  const n = h.oos, o = h.legacy;
  const rows: Array<{ k: string; now: string; was: string; better: boolean | null }> = [
    { k: "FORECAST r vs GAP", now: n.corr?.toFixed(3) ?? "—", was: o.corr?.toFixed(3) ?? "—", better: n.corr !== null && o.corr !== null ? n.corr > o.corr : null },
    { k: "RMSE GAIN vs BASE RATE", now: n.rmseGainPct !== null ? `${n.rmseGainPct.toFixed(1)}%` : "—", was: o.rmseGainPct !== null ? `${o.rmseGainPct.toFixed(1)}%` : "—", better: n.rmseGainPct !== null && o.rmseGainPct !== null ? n.rmseGainPct > o.rmseGainPct : null },
    { k: "BRIER ON P(GAP UP)", now: n.brier?.toFixed(3) ?? "—", was: o.brier?.toFixed(3) ?? "—", better: n.brier !== null && o.brier !== null ? n.brier < o.brier : null },
    { k: "PUBLISHED CALLS", now: `${n.dirCalls} at ±${h.egapMin.toFixed(2)}%`, was: `${o.dirCalls} at ±${o.gate.toFixed(2)}%`, better: n.dirCalls > o.dirCalls },
    { k: "HIT RATE ON CALLS", now: n.dirSignPct !== null ? `${n.dirSignPct.toFixed(1)}% of ${n.dirN}` : "—", was: o.dirSignPct !== null ? `${o.dirSignPct.toFixed(1)}% of ${o.dirN}` : "—", better: n.dirSignPct !== null && o.dirSignPct !== null ? n.dirSignPct >= o.dirSignPct - 1 : null },
    { k: "PRECISION ON |GAP|", now: n.precisionPct !== null ? `${n.precisionPct.toFixed(1)}%` : "—", was: o.precisionPct !== null ? `${o.precisionPct.toFixed(1)}%` : "—", better: null },
  ];
  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <p className="p-head">This engine vs the previous one — same {n.graded} out-of-sample sessions</p>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr><th>MEASURE</th><th style={{ textAlign: "right" }}>THIS ENGINE</th><th style={{ textAlign: "right" }}>PREVIOUS</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k}>
                <td><strong>{r.k}</strong></td>
                <td style={{ textAlign: "right" }} className={r.better === null ? "" : r.better ? "pos" : "neg"}>{r.now}</td>
                <td style={{ textAlign: "right" }} className="faint">{r.was}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0" }}>{o.note}</p>
    </div>
  );
}

/**
 * Per-leg evidence. The point of this table is that a leg's WEIGHT and its
 * measured correlation are shown side by side — a leg that earns weight
 * without evidence should be a visible argument, not a hidden constant.
 */
function LegEvidenceTable({ h }: { h: HistoryWire }) {
  const byGroup = useMemo(() => {
    const m = new Map<string, HistoryWire["weights"]>();
    for (const w of h.weights) {
      const g = w.group;
      m.set(g, [...(m.get(g) ?? []), w]);
    }
    return Array.from(m.entries());
  }, [h.weights]);
  return (
    <div className="panel">
      <p className="p-head">Leg evidence — fitted weight beside measured correlation</p>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr>
              <th>LEG</th><th>SYMBOL</th>
              <th style={{ textAlign: "right" }}>N</th>
              <th style={{ textAlign: "right" }}>r(vs GAP)</th>
              <th style={{ textAlign: "right" }}>SIGN AGREE</th>
              <th style={{ textAlign: "right" }}>β SHIPPED</th>
              <th style={{ textAlign: "right" }}>β REFIT</th>
              <th style={{ textAlign: "right" }}>SHARE</th>
              <th>HOW IT WAS READ</th>
            </tr>
          </thead>
          <tbody>
            {byGroup.flatMap(([group, ws]) =>
              ws.map((w, i) => (
                <tr key={w.key}>
                  <td>
                    {i === 0 ? <span className="faint" style={{ fontSize: 10.5, marginRight: 6 }}>{group}</span> : <span style={{ display: "inline-block", width: 62 }} />}
                    <strong className="sec">{w.short}</strong>
                  </td>
                  <td className="faint" style={{ fontSize: 11 }}>{w.symbol}</td>
                  <td style={{ textAlign: "right" }} className="faint">{w.n}</td>
                  <td style={{ textAlign: "right" }} className={toneClass(w.r)}>{w.r === null ? "—" : w.r.toFixed(3)}</td>
                  <td style={{ textAlign: "right" }}><PctCell v={w.signAgree} base={oBase(h)} n={w.n} /></td>
                  <td style={{ textAlign: "right" }} className={toneClass(w.beta)}>{w.beta.toFixed(4)}</td>
                  <td style={{ textAlign: "right" }} className="faint">{w.betaRefit === null ? "—" : w.betaRefit.toFixed(4)}</td>
                  <td style={{ textAlign: "right" }}>{(w.weight * 100).toFixed(1)}%</td>
                  <td className="faint" style={{ fontSize: 10.5 }}>
                    {Object.entries(w.how).map(([k, v]) => `${k.replace(/_/g, " ").toLowerCase()} ${v}`).join(" · ")}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0" }}>
        β = GAP % PER 1% MOVE IN THE LEG SINCE THE NIFTY CLOSE, FROM A RIDGE FIT HELD TO EACH LEG&apos;S ECONOMIC
        SIGN. β REFIT = THE SAME FIT ON THIS REBUILD&apos;S SAMPLE. SHARE = |β| × THE LEG&apos;S OWN SPREAD, AS A SHARE
        OF THE TOTAL — WHAT THE LEG ACTUALLY MOVES THE FORECAST BY. `HOW IT WAS READ` COUNTS SESSIONS BY SOURCE:
        A LIVE 1H PRINT, A MARKET SHUT OVER THE WINDOW (A REAL ZERO), OR NO PRINT.
      </p>
      <p className="muted" style={{ fontSize: 11, margin: "6px 0 0" }}>
        <strong className="muted">r AND SHARE ARE DIFFERENT QUESTIONS.</strong>{" "}
        ES and YM correlate equally with the gap, but they carry the same news, so the fit hands the weight to one
        of them. Legs tested and cut because the fit sent them to zero once these were in: NQ, the US cash
        closes, the US 10-year, US VIX, the dollar index, Taiwan and Shanghai.
      </p>
    </div>
  );
}
const oBase = (h: HistoryWire) => h.oos.dirBasePct;

/** Monotone check on the gate: does a bigger edge actually buy accuracy? */
function CalibrationTable({ h }: { h: HistoryWire }) {
  const maxAbs = Math.max(0.45, ...h.calibration.map((c) => Math.abs(c.avgGapPct ?? 0)));
  return (
    <div className="panel">
      <p className="p-head">Calibration — stated P(gap up) against what happened, per score bucket, out-of-sample</p>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr>
              <th>SCORE BUCKET</th>
              <th style={{ textAlign: "right" }}>N</th>
              <th style={{ textAlign: "right" }}>STATED P(UP)</th>
              <th style={{ textAlign: "right" }}>GAPPED UP</th>
              <th style={{ textAlign: "right" }}>DIR N</th>
              <th style={{ textAlign: "right" }}>SIGN AGREE</th>
              <th style={{ textAlign: "right" }}>AVG GAP %</th>
              <th style={{ textAlign: "right" }}>AVG GAP</th>
              <th style={{ textAlign: "right" }}>ALL-SAMPLE HIT</th>
            </tr>
          </thead>
          <tbody>
            {h.calibration.map((c) => (
              <tr key={c.key}>
                <td><strong>{c.label}</strong></td>
                <td style={{ textAlign: "right" }} className="faint">{c.n}</td>
                <td style={{ textAlign: "right" }} className="faint">{c.statedUpPct === null ? "—" : `${c.statedUpPct.toFixed(1)}%`}</td>
                <td style={{ textAlign: "right" }}><PctCell v={c.upPct} n={c.n} /></td>
                <td style={{ textAlign: "right" }} className="faint">{c.dirN}</td>
                <td style={{ textAlign: "right" }}><PctCell v={c.dirSignPct} base={h.oos.dirBasePct} n={c.dirN} /></td>
                <td style={{ textAlign: "right" }} className={toneClass(c.avgGapPct)}>{f2(c.avgGapPct, "%")}</td>
                <td style={{ textAlign: "right" }}>
                  <span style={{ display: "inline-block", width: 88, position: "relative", height: 10 }}>
                    <span style={{ position: "absolute", left: 44, top: 0, bottom: 0, width: 1, background: "var(--faint)" }} />
                    {c.avgGapPct !== null && (
                      <span style={{
                        position: "absolute", top: 0, bottom: 0,
                        left: c.avgGapPct >= 0 ? 44 : 44 - (Math.abs(c.avgGapPct) / maxAbs) * 44,
                        width: (Math.abs(c.avgGapPct) / maxAbs) * 44,
                        background: c.avgGapPct >= 0 ? "var(--green)" : "var(--red)",
                      }} />
                    )}
                  </span>
                </td>
                <td style={{ textAlign: "right" }}><PctCell v={c.gapHitPct} n={c.n} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
        STATED P(UP) IS THE MEAN PROBABILITY THE DESK PUBLISHED IN THE BUCKET; GAPPED UP IS HOW OFTEN THE OPEN
        WAS ABOVE THE PRIOR CLOSE. THE CLOSER THE TWO, THE MORE THE SCORE CAN BE READ AS ODDS. SIGN AGREE uses
        only genuinely directional gaps and is struck against the{" "}
        {(h.oos.dirBasePct ?? 0).toFixed(1)}% benchmark. `n/a` means fewer than {MIN_N} directional samples —
        those buckets are printed, not hidden, because a suppressed row reads as a missing measurement.
      </p>
    </div>
  );
}

/**
 * The publish gate is a precision/coverage CHOICE, so the curve is published
 * rather than one number. Precision is the column that compares fairly across
 * thresholds; sign agreement flatters whichever gate happens to select more
 * up-days.
 */
function OperatingCurve({ h }: { h: HistoryWire }) {
  return (
    <div className="panel">
      <p className="p-head">Operating curve — the publish gate is a choice, so here is every choice</p>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr>
              <th>GATE (EXPECTED GAP)</th>
              <th style={{ textAlign: "right" }}>CALLS</th>
              <th style={{ textAlign: "right" }}>DIR N</th>
              <th style={{ textAlign: "right" }}>PRECISION</th>
              <th style={{ textAlign: "right" }}>SIGN AGREE</th>
              <th style={{ textAlign: "right" }}>BENCHMARK</th>
              <th style={{ textAlign: "right" }}>SPREAD</th>
              <th>READS AS</th>
            </tr>
          </thead>
          <tbody>
            {h.gateSweep.map((g) => {
              const live = Math.abs(g.egapMin - h.egapMin) < 1e-9;
              return (
                <tr key={g.egapMin} style={live ? { background: "color-mix(in srgb, var(--amber) 6%, transparent)" } : undefined}>
                  <td>
                    <strong>±{g.egapMin.toFixed(2)}%</strong>
                    {live && <span className="badge fnc" style={{ marginLeft: 6 }}>SHIPPED</span>}
                  </td>
                  <td style={{ textAlign: "right" }}>{g.dirCalls}</td>
                  <td style={{ textAlign: "right" }} className="faint">{g.dirN}</td>
                  <td style={{ textAlign: "right" }}>
                    <span className={g.precisionPct !== null && g.precisionPct > 94 ? "pos" : ""}>
                      {g.precisionPct === null ? "—" : `${g.precisionPct.toFixed(1)}%`}
                    </span>
                  </td>
                  <td style={{ textAlign: "right" }}><PctCell v={g.dirSignPct} base={g.dirBasePct} n={g.dirN} /></td>
                  <td style={{ textAlign: "right" }} className="faint">{g.dirBasePct !== null ? `${g.dirBasePct.toFixed(1)}%` : "—"}</td>
                  <td style={{ textAlign: "right" }} className={toneClass(g.spreadPct)}>{g.spreadPct === null ? "—" : `${g.spreadPct >= 0 ? "+" : ""}${g.spreadPct.toFixed(2)}%`}</td>
                  <td className="faint" style={{ fontSize: 11 }}>
                    {live ? "WHAT THE DESK SHIPS — 2× THE FLAT BAND"
                      : g.egapMin < h.egapMin ? "WIDER — MORE CALLS, LOWER HIT RATE"
                        : "NARROWER — FEWER CALLS"}
                  </td>
                </tr>
              );
            })}
            {h.legacy && <tr style={{ borderTop: "1px solid var(--grid)" }}>
              <td><strong className="faint">previous engine ±{h.legacy.gate.toFixed(2)}%</strong></td>
              <td style={{ textAlign: "right" }} className="faint">{h.legacy.dirCalls}</td>
              <td style={{ textAlign: "right" }} className="faint">{h.legacy.dirN}</td>
              <td style={{ textAlign: "right" }} className="faint">{h.legacy.precisionPct !== null ? `${h.legacy.precisionPct.toFixed(1)}%` : "—"}</td>
              <td style={{ textAlign: "right" }} className="faint">{h.legacy.dirSignPct !== null ? `${h.legacy.dirSignPct.toFixed(1)}%` : "—"}</td>
              <td style={{ textAlign: "right" }} className="faint">{h.legacy.dirBasePct !== null ? `${h.legacy.dirBasePct.toFixed(1)}%` : "—"}</td>
              <td style={{ textAlign: "right" }} className="faint">{h.legacy.spreadPct !== null ? `${h.legacy.spreadPct >= 0 ? "+" : ""}${h.legacy.spreadPct.toFixed(2)}%` : "—"}</td>
              <td className="faint" style={{ fontSize: 11 }}>THE PREVIOUS ENGINE, SAME SESSIONS — FOR COMPARISON ONLY</td>
            </tr>}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
        PRECISION = THE SHARE OF THE TOTAL |GAP| THE GATE SELECTED THAT THE MODEL CALLED IN THE RIGHT
        DIRECTION. IT IS THE COLUMN TO READ ACROSS ROWS: SIGN AGREEMENT MOVES WITH WHETHER A GATE HAPPENS TO
        PICK MORE UP-DAYS, WHICH SAYS NOTHING ABOUT SKILL. THERE IS NO SHARP KNEE ON THIS CURVE — PRECISION
        CLIMB STEADILY AS CALLS VANISH — SO THE RIGHT ROW DEPENDS ON THE READER&apos;S COSTS, WHICH THE DESK
        DOES NOT KNOW. THE SHIPPED ROW IS A BALANCED DEFAULT, NOT A CLAIMED OPTIMUM.
      </p>
      <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0" }}>
        THE GATE IS IN FORECAST PERCENT. ±{h.egapMin.toFixed(2)}% IS TWICE THE ±{h.band}% BAND INSIDE WHICH AN OPEN
        IS GRADED FLAT, SO A PUBLISHED CALL NEEDS THE FORECAST TO CLEAR FLAT BY A FULL BAND&apos;S WIDTH.
      </p>
    </div>
  );
}

/** Regime sets the error bar, not the forecast. */
function RegimeTable({ h }: { h: HistoryWire }) {
  return (
    <div className="panel">
      <p className="p-head">Regime — India VIX sets the forecast&apos;s error bar, not its size</p>
      <div className="scrollx">
        <table className="plain">
          <thead><tr><th>REGIME</th><th>INDIA VIX</th><th>BAND</th><th style={{ textAlign: "right" }}>RESID σ</th><th style={{ textAlign: "right" }}>SESSIONS</th><th style={{ textAlign: "right" }}>CALLS</th><th style={{ textAlign: "right" }}>PRECISION</th><th style={{ textAlign: "right" }}>SPREAD</th><th>GAP-UP / GAP-DOWN CALLS AVG</th></tr></thead>
          <tbody>
            {h.regimeSplit.map((r) => (
              <tr key={r.regime}>
                <td><strong className={r.regime === "STRESS" ? "pos" : r.regime === "CALM" ? "neg" : ""}>{r.regime}</strong></td>
                <td className="faint">{r.regime === "CALM" ? "< 13" : r.regime === "STRESS" ? "> 18" : "13 – 18"}</td>
                <td><span className="badge">{r.band}</span></td>
                <td style={{ textAlign: "right" }}>{r.bandResidSd.toFixed(2)}%</td>
                <td style={{ textAlign: "right" }} className="faint">{r.sessions}</td>
                <td style={{ textAlign: "right" }}>{r.calls}</td>
                <td style={{ textAlign: "right" }}><PctCell v={r.precisionPct} base={94} n={r.n} /></td>
                <td style={{ textAlign: "right" }} className={toneClass(r.spreadPct)}>{r.spreadPct === null ? "n/a" : `${r.spreadPct >= 0 ? "+" : ""}${r.spreadPct.toFixed(2)}%`}</td>
                <td className="faint" style={{ fontSize: 11 }}>
                  {r.greenMean !== null && r.redMean !== null ? `+${r.greenMean.toFixed(2)}% / ${r.redMean.toFixed(2)}%` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
        THE BETAS ARE THE SAME IN EVERY REGIME: A 1% MOVE IN THE RUPEE MEANS THE SAME THING ON A QUIET DAY AND
        A LOUD ONE. WHAT CHANGES IS HOW WRONG THE FORECAST CAN BE — THE RESIDUAL σ ROUGHLY DOUBLES ONCE INDIA
        VIX IS 13 OR HIGHER — SO REGIME MOVES THE PROBABILITY AND THE CONFIDENCE, NEVER THE EXPECTED GAP.
        NORMAL AND STRESS SHARE ONE BAND BECAUSE A SEPARATE STRESS BAND HAD TOO FEW SESSIONS TO MEASURE.
      </p>
    </div>
  );
}

function ConfusionPanel({ h }: { h: HistoryWire }) {
  const c = h.confusion;
  const total = c.greenHit + c.greenMiss + c.redHit + c.redMiss;
  if (!total) return null;
  const Cell2 = ({ v, t, cls }: { v: number; t: string; cls: string }) => (
    <div className="cell">
      <div className="lbl">{t}</div>
      <div className={`val ${cls}`} style={{ fontSize: 17 }}>{v}</div>
      <div className="sub">{((v / total) * 100).toFixed(0)}% OF CALLS</div>
    </div>
  );
  return (
    <div className="panel">
      <p className="p-head">Confusion — every out-of-sample directional call, counted</p>
      <div className="cells">
        <Cell2 v={c.greenHit} t="Called UP · gap up" cls="pos" />
        <Cell2 v={c.greenMiss} t="Called UP · gap down" cls="neg" />
        <Cell2 v={c.redHit} t="Called DOWN · gap down" cls="pos" />
        <Cell2 v={c.redMiss} t="Called DOWN · gap up" cls="neg" />
      </div>
      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
        Misses are shown, not netted away. The two right-hand columns are the model; the two left-hand
        columns are what it cost.
      </p>
    </div>
  );
}

/** Filterable, exportable session log. */
function SessionLog({ h }: { h: HistoryWire }) {
  const [filter, setFilter] = useState("ALL");
  const rows = useMemo(() => {
    if (filter === "ALL") return h.rows;
    if (filter === "CONFLICT") return h.rows.filter((r) => r.conflict);
    return h.rows.filter((r) => r.verdict === filter);
  }, [h.rows, filter]);
  return (
    <div className="panel">
      <p className="p-head">Session log — {rows.length} of {h.rows.length} reconstructed sessions (out-of-sample)</p>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        {["ALL", "GREEN", "RED", "FLAT", "CONFLICT"].map((s) => (
          <button key={s} className={`pill${filter === s ? " active" : ""}`} onClick={() => setFilter(s)}>{s}</button>
        ))}
        <span style={{ flex: 1 }} />
        <ExportButton desk="109" name="Opening scorecard" build={() => ({
          head: ["DATE", "SCORE", "PROB_UP", "CONFIDENCE", "EXPECTED_GAP_PCT", "COVERAGE", "STALE_SHARE", "VERDICT", "REGIME", "CONFLICT", "GAP_PCT", "DAY_PCT", "GAP_OUTCOME", "DAY_OUTCOME"],
          rows: rows.map((r) => [r.date, r.edge, r.probUp ?? null, r.confidence ?? null, r.egap, r.coverage, r.staleShare, r.verdict, r.regime, r.conflict, r.gapPct, r.dayPct, r.gapOutcome, r.dayOutcome]),
        })} />
      </div>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr>
              <th>DATE</th><th style={{ textAlign: "right" }}>SCORE</th>
              <th style={{ textAlign: "right" }}>FORECAST</th><th style={{ textAlign: "right" }}>COV</th>
              <th>CALL</th><th>REGIME</th><th style={{ textAlign: "right" }}>GAP %</th>
              <th style={{ textAlign: "right" }}>DAY %</th><th>GAP OUTCOME</th><th>DAY OUTCOME</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 120).map((r) => (
              <tr key={r.date}>
                <td>{r.date}</td>
                <td style={{ textAlign: "right" }} className={toneClass(r.edge)}>{r.edge === null ? "—" : f3(r.edge)}</td>
                <td style={{ textAlign: "right" }} className={toneClass(r.egap)}>{r.egap === null || r.egap === undefined ? "—" : f2(r.egap, "%")}</td>
                <td style={{ textAlign: "right" }} className="faint">{((r.coverage ?? 0) * 100).toFixed(0)}%</td>
                <td>
                  <span className={`badge ${r.verdict === "GREEN" ? "ok" : r.verdict === "RED" ? "bad" : "fnc"}`}>
                    {VERDICT_TEXT[r.verdict] ?? r.verdict}
                  </span>
                  {r.conflict && <span className="badge" style={{ marginLeft: 4 }}>CONFLICT</span>}
                </td>
                <td className="faint" style={{ fontSize: 11 }}>{r.regime ?? "—"}</td>
                <td style={{ textAlign: "right" }} className={toneClass(r.gapPct)}>{f2(r.gapPct)}</td>
                <td style={{ textAlign: "right" }} className={toneClass(r.dayPct)}>{f2(r.dayPct)}</td>
                <td><span className={OUTCOME_CLS[r.gapOutcome] ?? ""}>{OUTCOME_TEXT[r.gapOutcome] ?? r.gapOutcome}</span></td>
                <td className="faint" style={{ fontSize: 11 }}>{OUTCOME_TEXT[r.dayOutcome] ?? r.dayOutcome}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 120 && (
        <p className="muted" style={{ fontSize: 11.5 }}>
          SHOWING 120 OF {rows.length} — DOWNLOAD CSV FOR THE FULL SET.
        </p>
      )}
    </div>
  );
}

function ProvenancePanel({ h }: { h: HistoryWire }) {
  const m = h._meta.model;
  const d = h.drift;
  return (
    <div className="panel">
      <p className="p-head">Provenance — where every published constant came from</p>
      <div className="cells">
        <Cell lbl="Sample" val={`${m.sessions} sess`} sub={m.sample} />
        <Cell lbl="Legs in engine" val={String(h.legCount)} sub={`MEAN COVERAGE ${h.coverageAvg !== null ? `${(h.coverageAvg * 100).toFixed(0)}%` : "—"}`} />
        <Cell
          lbl="Missing legs"
          val={h.missingLegs.length ? h.missingLegs.join(" ") : "NONE"}
          sub={h.missingLegs.length ? "NO DAILY HISTORY" : "ALL PRESENT"}
          cls={h.missingLegs.length ? "neg" : "pos"}
        />
        <Cell lbl="OOS refits" val={String(h.oos.folds ?? "—")} sub={`SCORED FROM ${h.oosFrom ?? "—"}`} />
        <Cell
          lbl="Conflicted sessions"
          val={String(h.conflict.n)}
          sub={h.conflict.hitPct !== null && h.conflict.cleanHitPct !== null
            ? `${h.conflict.hitPct.toFixed(1)}% HIT vs ${h.conflict.cleanHitPct.toFixed(1)}% UNCLEAN`
            : "TOO FEW TO QUOTE"}
        />
        <Cell
          lbl="Constant drift"
          val={d.stale ? "STALE" : "IN SYNC"}
          sub={d.forecastDriftPct === null ? "—" : `SHIPPED vs REFIT FORECAST ${d.forecastDriftPct.toFixed(1)}% OF GAP σ`}
          cls={d.stale ? "neg" : "pos"}
        />
      </div>

      <p className="p-head" style={{ marginTop: 12 }}>Betas — shipped against this rebuild</p>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr>
              <th>LEG</th><th style={{ textAlign: "right" }}>SHIPPED</th>
              <th style={{ textAlign: "right" }}>REFIT, ALL SESSIONS</th>
              <th style={{ textAlign: "right" }}>MEDIAN OF ROLLING FITS</th>
              <th style={{ textAlign: "right" }}>ROLLING RANGE</th>
            </tr>
          </thead>
          <tbody>
            {d.coefs.map((c) => (
              <tr key={c.key}>
                <td><strong className="sec">{c.short}</strong></td>
                <td style={{ textAlign: "right" }}>{c.shipped.toFixed(4)}</td>
                <td style={{ textAlign: "right" }} className="faint">{c.refit === null ? "—" : c.refit.toFixed(4)}</td>
                <td style={{ textAlign: "right" }} className="faint">{c.measured === null ? "—" : c.measured.toFixed(4)}</td>
                <td style={{ textAlign: "right" }} className="faint">{c.range[0] ?? "—"} … {c.range[1] ?? "—"}</td>
              </tr>
            ))}
            <tr style={{ borderTop: "1px solid var(--grid)" }}>
              <td><strong>INTERCEPT</strong></td>
              <td style={{ textAlign: "right" }}>{d.interceptShipped.toFixed(3)}%</td>
              <td style={{ textAlign: "right" }} className="faint">—</td>
              <td style={{ textAlign: "right" }} className="faint">{d.interceptMeasured === null ? "—" : `${d.interceptMeasured.toFixed(3)}%`}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      <p className="p-head" style={{ marginTop: 12 }}>Error bands — the forecast&apos;s σ by India VIX</p>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr>
              <th>BAND</th><th style={{ textAlign: "right" }}>N</th>
              <th style={{ textAlign: "right" }}>σ SHIPPED</th><th style={{ textAlign: "right" }}>σ MEASURED</th>
              <th style={{ textAlign: "right" }}>DRIFT</th>
            </tr>
          </thead>
          <tbody>
            {d.bands.map((b) => (
              <tr key={b.key}>
                <td><strong>{b.key}</strong> <span className="faint" style={{ fontSize: 10.5 }}>{b.label}</span></td>
                <td style={{ textAlign: "right" }} className="faint">{b.n}</td>
                <td style={{ textAlign: "right" }}>{b.residSdShipped.toFixed(3)}%</td>
                <td style={{ textAlign: "right" }}>{b.residSdMeasured === null ? "—" : `${b.residSdMeasured.toFixed(3)}%`}</td>
                <td style={{ textAlign: "right" }} className={b.driftPct === null ? "faint" : Math.abs(b.driftPct) > 20 ? "neg" : "pos"}>
                  {b.driftPct === null ? "—" : `${b.driftPct >= 0 ? "+" : ""}${b.driftPct.toFixed(1)}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>
        σ MEASURED IS THE OUT-OF-SAMPLE FORECAST ERROR IN EACH BAND. IT IS WHAT TURNS AN EXPECTED GAP INTO P(UP)
        AND INTO EACH VERDICT&apos;S CONFIDENCE, SO A σ THAT HAS DRIFTED MAKES EVERY PROBABILITY ON THE DESK WRONG
        BY THE SAME FACTOR.
      </p>
      {d.stale && (
        <p className="neg" style={{ fontSize: 12, margin: "10px 0 0", fontWeight: 700 }}>
          ⚠ THE SHIPPED BETAS OR ERROR BANDS HAVE DRIFTED FROM WHAT THIS REBUILD MEASURES — THE LIVE
          FORECAST AND ITS PROBABILITIES ARE OFF BY THAT MUCH. {d.note}
        </p>
      )}
      <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>{m.method}.</p>
      <p className="muted" style={{ fontSize: 11, margin: "4px 0 0" }}>{m.validation}.</p>
      <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0" }}>{m.ensembleNote}</p>
    </div>
  );
}

/**
 * Confidence calibration — the desk publishes confidence as P(this verdict is
 * graded a hit), so every verdict, FLAT included, is graded against it.
 *
 * The three numbers that matter per band:
 *   STATED   the average confidence the desk published for those sessions
 *   HIT      the share of its directional calls in that band that were right
 *   CALIBR   HIT − STATED. Negative means the desk over-promises in that band,
 *            which is the only figure here that can embarrass the model.
 *
 * "Helped" is measured, not asserted: AVG GAP RIGHT − AVG GAP WRONG. If a band
 * is accurate but the calls it got right moved no more than the ones it got
 * wrong, the accuracy bought nothing.
 */
function ConfidenceCalibration({ h }: { h: HistoryWire }) {
  const cc = h.confCalibration;
  if (!cc?.bands?.length) return null;
  const widest = Math.max(0.05, ...cc.bands.map((b) => Math.max(b.ptsRight, b.ptsWrong)));
  const graded = cc.bands.filter((b) => b.hitPct !== null);
  const top = graded[0];
  return (
    <div className="panel">
      <p className="p-head">Confidence calibration — stated odds of a hit against the hit rate, every verdict</p>
      <div className="scrollx">
        <table className="plain">
          <thead>
            <tr>
              <th>CONFIDENCE</th>
              <th style={{ textAlign: "right" }}>SESSIONS</th>
              <th style={{ textAlign: "right" }}>CALLS</th>
              <th style={{ textAlign: "right" }}>RIGHT</th>
              <th style={{ textAlign: "right" }}>WRONG</th>
              <th style={{ textAlign: "right" }}>STATED</th>
              <th style={{ textAlign: "right" }}>HIT RATE</th>
              <th style={{ textAlign: "right" }}>CALIBRATION</th>
              <th style={{ textAlign: "right" }}>MOVE CAUGHT</th>
              <th style={{ textAlign: "right" }}>MOVE LOST</th>
              <th style={{ textAlign: "right" }}>SPREAD</th>
            </tr>
          </thead>
          <tbody>
            {cc.bands.map((b) => {
              const thin = b.dirN < cc.minN;
              const over = b.calibPts !== null && b.calibPts < -5;
              return (
                <tr key={b.key}>
                  <td>
                    <strong>{b.label}</strong>
                    {b.key === cc.topBandKey && <span className="badge fnc" style={{ marginLeft: 6 }}>TOP</span>}
                  </td>
                  <td style={{ textAlign: "right" }} className="faint">{b.n}</td>
                  <td style={{ textAlign: "right" }}>{b.calls}</td>
                  <td style={{ textAlign: "right" }} className="pos">{b.right}</td>
                  <td style={{ textAlign: "right" }} className={b.wrong ? "neg" : "faint"}>{b.wrong}</td>
                  <td style={{ textAlign: "right" }} className="faint">
                    {b.statedPct === null ? "—" : `${b.statedPct.toFixed(1)}%`}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {b.hitPct === null || thin ? (
                      <span className="faint" title={`only ${b.dirN} directional calls — under ${cc.minN}`}>n/a</span>
                    ) : (
                      <strong>{b.hitPct.toFixed(1)}%</strong>
                    )}
                  </td>
                  <td style={{ textAlign: "right" }} className={over ? "neg" : b.calibPts === null || thin ? "faint" : "pos"}>
                    {b.calibPts === null || thin ? "—" : `${b.calibPts >= 0 ? "+" : "−"}${Math.abs(b.calibPts).toFixed(1)} pts`}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <span style={{ display: "inline-block", width: 78, position: "relative", height: 10 }}>
                      <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: (b.ptsRight / widest) * 78, background: "var(--green)" }} />
                      <span style={{ position: "absolute", left: 0, top: 6, bottom: 0, width: (b.ptsWrong / widest) * 78, background: "var(--red)" }} />
                    </span>
                  </td>
                  <td style={{ textAlign: "right" }} className="pos">+{b.ptsRight.toFixed(1)}%</td>
                  <td style={{ textAlign: "right" }} className={b.ptsWrong ? "neg" : "faint"}>−{b.ptsWrong.toFixed(1)}%</td>
                  <td style={{ textAlign: "right" }} className={toneClass(b.spreadPct)}>
                    {b.spreadPct === null || thin ? "—" : `${b.spreadPct >= 0 ? "+" : ""}${b.spreadPct.toFixed(2)}%`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="cells" style={{ marginTop: 12 }}>
        <Cell
          lbl="Confidence ordering"
          val={cc.monotone === null ? "n/a" : cc.monotone ? "HOLDS" : "FAILS"}
          sub={cc.verdict}
          cls={cc.monotone === null ? "faint" : cc.monotone ? "pos" : "neg"}
        />
        <Cell
          lbl={`Highest band (${top?.label ?? "—"})`}
          val={top?.hitPct === null || top === undefined ? "n/a" : `${top.hitPct.toFixed(1)}%`}
          sub={top?.statedPct === null || top === undefined ? "TOO FEW CALLS" : `STATED ${top.statedPct.toFixed(1)}% · N=${top.dirN}`}
          cls={top && top.hitPct !== null && top.statedPct !== null && top.hitPct >= top.statedPct ? "pos" : "neg"}
        />
        <Cell
          lbl="Net move captured"
          val={`${cc.bands.reduce((s, b) => s + b.ptsRight, 0) >= 0 ? "+" : ""}${(cc.bands.reduce((s, b) => s + b.ptsRight, 0) - cc.bands.reduce((s, b) => s + b.ptsWrong, 0)).toFixed(1)}%`}
          sub="MOVE CAUGHT MINUS MOVE LOST, ALL BANDS"
          cls={cc.bands.reduce((s, b) => s + b.ptsRight, 0) - cc.bands.reduce((s, b) => s + b.ptsWrong, 0) >= 0 ? "pos" : "neg"}
        />
      </div>

      <p className="muted" style={{ fontSize: 11, margin: "10px 0 0" }}>
        <strong className="muted">HOW TO READ THIS.</strong> FIND THE BAND MATCHING A LIVE CALL&apos;S CONFIDENCE AND
        COMPARE HIT RATE WITH STATED. BELOW STATED MEANS THE DESK OVER-PROMISES IN THAT BAND; ABOVE MEANS IT
        UNDER-PROMISES. CALIBRATION IS THE ONLY COLUMN HERE THAT CAN DISAGREE WITH THE DESK&apos;S OWN NUMBER.
      </p>
      <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0" }}>
        GRADED OUT-OF-SAMPLE: CONFIDENCE IS RECOMPUTED ON EACH FOLD&apos;S OWN FORECAST, NOT CARRIED OVER FROM
        THE FULL-SAMPLE FIT. `n/a` MEANS FEWER THAN {cc.minN} GENUINELY DIRECTIONAL CALLS IN THE BAND — THOSE
        ROWS ARE PRINTED, NOT HIDDEN. A GAP CALL IS A HIT WHEN THE OPEN LANDS ON ITS SIDE OF ±{h.band}%; A
        STAND-ASIDE IS A HIT WHEN THE OPEN LANDS INSIDE IT. THE LOW BAND IS ALMOST ALL STAND-ASIDE SESSIONS,
        WHOSE STATED ODDS UNDERSHOOT: FORECAST ERRORS BUNCH NEAR ZERO MORE TIGHTLY THAN A NORMAL CURVE ASSUMES.
      </p>
    </div>
  );
}

export function ScorecardPanels({ h }: { h: HistoryWire }) {
  // A TAPE CHECK market has no published call, so there is nothing to grade.
  // Say exactly that rather than rendering NIFTY 50's numbers under a different
  // index's name — which is the one mistake this panel exists to prevent.
  if (h.graded === false) {
    return (
      <div className="panel panel-glow">
        <p className="p-head">
          Accuracy scorecard — not available for {h.target?.label ?? "this market"}
        </p>
        <div className="cell" style={{ borderColor: "color-mix(in srgb, var(--amber) 45%, transparent)" }}>
          <div className="lbl">NO PREDICTION TO SCORE</div>
          <div className="sub" style={{ fontSize: 11.5, lineHeight: 1.6, marginTop: 4 }}>
            {h.skipReason ?? "THE DESK PUBLISHES NO VERDICT FOR THIS MARKET."}
          </div>
        </div>
        <p className="muted" style={{ fontSize: 11, margin: "10px 0 0" }}>
          SWITCH THE LIVE DESK TO AN INDIAN INDEX — NIFTY 50, NIFTY BANK, SENSEX, NIFTY IT, NIFTY PHARMA, NIFTY
          AUTO OR NIFTY MIDCAP 50 — AND THE REBUILD FOLLOWS THE SELECTION AND RE-RUNS ON THAT INDEX&apos;S OWN
          OPENING GAPS.
        </p>
      </div>
    );
  }
  const t = h.target;
  return (
    <div className="grid">
      <ScorecardHeadline h={h} />
      <div className="panel" style={{ borderColor: t?.fitted ? "color-mix(in srgb, var(--green) 35%, transparent)" : "color-mix(in srgb, var(--amber) 40%, transparent)" }}>
        <p className="p-head">What this rebuild graded</p>
        <div className="cells">
          <Cell lbl="Index" val={t?.label ?? "—"} sub={`${t?.symbol ?? "—"} · ${t?.venue ?? "—"}`} />
          <Cell
            lbl="Constants"
            val={t?.fitted ? "FITTED HERE" : "TRANSFERRED"}
            sub={t?.fitted ? "BANDS AND GATE MEASURED ON THIS INDEX" : "FITTED ON NIFTY 50 — SEE BANDS"}
            cls={t?.fitted ? "pos" : "neg"}
          />
          <Cell lbl="Sample" val={`${h.sessions} sess`} sub={h._meta.model.sample} />
        </div>
        <p className="muted" style={{ fontSize: 11, margin: "8px 0 0" }}>{t?.transfer ?? ""}</p>
      </div>
      <DayModelScorecard h={h} />
      <PriceMovement h={h} />
      <ProvenancePanel h={h} />
      <ConfidenceCalibration h={h} />
      <LegEvidenceTable h={h} />
      <CalibrationTable h={h} />
      <OperatingCurve h={h} />      <RegimeTable h={h} />
      <ConfusionPanel h={h} />
      <SessionLog h={h} />
    </div>
  );
}

