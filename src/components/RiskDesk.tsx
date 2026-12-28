"use client";

// RISK (136) — the equity book and the bond book on one risk page. Tail risk
// and stress replays come from real closes at today's weights.

import { useEffect, useMemo, useState } from "react";
import { HBars, Histogram } from "@/components/charts";
import { ExportButton } from "@/components/ExportKit";
import { shortSym } from "@/components/PortfolioDesk";
import { useFiHoldings } from "@/components/fi/shared";
import { bookReturns, effectiveHoldings, marketModel, replayStress, riskShare, tailRisk } from "@/lib/bookRisk";
import { istToday } from "@/lib/calendar";
import { ALL_PF, type PriceBar } from "@/lib/portfolio";
import type { ScreenRow } from "@/lib/screen";
import { BENCH, loadPrices, pool, useBook } from "@/lib/useBook";
import { useDeskFetch } from "@/lib/useDeskFetch";

const right = { textAlign: "right" } as const;
const rs = (v: number | null | undefined) => (v === null || v === undefined || !isFinite(v) ? "—" : `${v < 0 ? "-" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`);
const pc = (v: number | null | undefined, dp = 1, sign = false) => (v === null || v === undefined || !isFinite(v) ? "—" : `${sign && v > 0 ? "+" : ""}${(v * 100).toFixed(dp)}%`);
const tone = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "pos" : "neg");

export default function RiskDesk({ onOpen }: { symbol: string; onOpen?: (funcId: string, symbol: string) => void }) {
  const { book, ready, live, totals, loading, label } = useBook(ALL_PF);
  const [bonds] = useFiHoldings();
  const [long, setLong] = useState<Record<string, PriceBar[]>>({});
  const [longBusy, setLongBusy] = useState(false);
  const [bondRes, setBondRes] = useState<{ marketValue: number; duration: number; convexity: number; dv01: number } | null>(null);
  const [bondErr, setBondErr] = useState("");
  const [eqShock, setEqShock] = useState("");
  const [yShock, setYShock] = useState("");
  const snap = useDeskFetch<{ rows: ScreenRow[] }>("/api/nsescreen");

  const priced = useMemo(() => live.filter((h) => h.value !== null && (h.value as number) > 0), [live]);
  const key = priced.map((h) => h.symbol).sort().join(",");
  useEffect(() => {
    if (!key) { setLong({}); return; }
    let on = true;
    setLongBusy(true);
    const next: Record<string, PriceBar[]> = {};
    pool([BENCH, ...key.split(",")], 5, async (s) => { try { next[s] = (await loadPrices(s, "25y")).bars; } catch { /* shown as not covered */ } })
      .finally(() => { if (on) { setLong(next); setLongBusy(false); } });
    return () => { on = false; };
  }, [key]);

  useEffect(() => {
    if (!bonds.length) { setBondRes(null); return; }
    let on = true;
    setBondErr("");
    fetch("/api/fi/portfolio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settlement: istToday(), holdings: bonds }) })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "BOND RISK FAILED"); if (on) setBondRes(j.data?.aggregate ?? null); })
      .catch((e) => { if (on) setBondErr(e instanceof Error ? e.message : "BOND RISK FAILED"); });
    return () => { on = false; };
  }, [bonds]);

  const bench = useMemo(() => long[BENCH] ?? [], [long]);
  const pos = useMemo(() => priced.map((h) => ({ symbol: h.symbol, value: h.value as number, bars: long[h.symbol] ?? [] })), [priced, long]);
  const rets = useMemo(() => bookReturns(pos, bench), [pos, bench]);
  const tail = useMemo(() => tailRisk(rets), [rets]);
  const model = useMemo(() => marketModel(rets.book, rets.bench), [rets]);
  const shares = useMemo(() => riskShare(pos, rets).sort((a, b) => (b.share ?? 0) - (a.share ?? 0)), [pos, rets]);
  const stress = useMemo(() => (bench.length ? replayStress(pos, bench) : []), [pos, bench]);
  const eff = useMemo(() => effectiveHoldings(priced.map((h) => h.value as number)), [priced]);
  const corrSyms = useMemo(() => [...priced].filter((h) => !h.symbol.startsWith("MF:")).slice(0, 12).map((h) => h.symbol), [priced]);
  const corr = useDeskFetch<{ labels: string[]; matrix: (number | null)[][]; n: number }>(corrSyms.length > 1 ? `/api/corr?syms=${encodeURIComponent(corrSyms.join(","))}` : null);

  const eq = totals.value, bondMv = bondRes?.marketValue ?? bonds.reduce((a, b) => a + (b.quantity * b.price) / 100, 0), all = eq + bondMv;
  const facts = useMemo(() => {
    const by = new Map((snap.data?.rows ?? []).map((r) => [r.symbol, r]));
    // AMFI's own cut: the 100 largest are large cap, the next 150 mid cap.
    const rank = new Map([...by.values()].filter((r) => r.mcap !== null).sort((a, b) => (b.mcap as number) - (a.mcap as number)).map((r, i) => [r.symbol, i]));
    const sector = new Map<string, number>(), size = new Map<string, number>();
    const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
    for (const h of priced) {
      const r = by.get(h.symbol), i = rank.get(h.symbol), mf = h.symbol.startsWith("MF:"), v = h.value as number;
      add(sector, mf ? "MUTUAL FUNDS" : r?.sector || "NOT CLASSIFIED", v);
      add(size, mf ? "MUTUAL FUNDS" : i === undefined ? "NOT RANKED" : i < 100 ? "LARGE CAP" : i < 250 ? "MID CAP" : "SMALL CAP", v);
    }
    const style = (f: (r: ScreenRow) => number | null, harmonic = false) => {
      let w = 0, s = 0;
      for (const h of priced) {
        const x = by.get(h.symbol), v = x ? f(x) : null;
        if (v === null || (harmonic && v <= 0)) continue;
        w += h.value as number; s += (h.value as number) * (harmonic ? 1 / v : v);
      }
      return { v: w && s ? (harmonic ? w / s : s / w) : null, cover: eq ? w / eq : 0 };
    };
    const list = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([label, v]) => ({ label, value: v / (eq || 1), display: pc(v / (eq || 1)), color: "var(--amber)" }));
    return {
      sector: list(sector), size: list(size),
      style: [
        { label: "P/E", ...style((r) => r.pe, true), dp: 1, unit: "×" }, { label: "P/B", ...style((r) => r.pb, true), dp: 2, unit: "×" },
        { label: "DIVIDEND YIELD", ...style((r) => r.dy), dp: 2, unit: "%" }, { label: "ROE", ...style((r) => r.roe), dp: 1, unit: "%" },
        { label: "1-YEAR MOVE", ...style((r) => r.y1), dp: 1, unit: "%" },
      ],
    };
  }, [snap.data, priced, eq]);

  const shock = (s: string) => (s.trim() && isFinite(Number(s)) ? Number(s) : null);
  const es = shock(eqShock), ys = shock(yShock);
  const eqHit = es === null || !model ? null : eq * model.beta * (es / 100);
  const bondHit = ys === null || !bondRes ? null : bondRes.marketValue * (-bondRes.duration * (ys / 1e4) + 0.5 * bondRes.convexity * (ys / 1e4) ** 2);
  const worst = stress.filter((s) => s.pnl !== null && s.coverage >= 0.5).sort((a, b) => (a.ret as number) - (b.ret as number))[0];
  const top = priced[0];
  const busy = loading || longBusy;

  if (!ready) return <div className="panel"><p className="muted">LOADING BOOK…</p></div>;
  if (!book.txns.length && !bonds.length) {
    return (
      <div className="panel">
        <p className="p-head">Nothing to measure yet</p>
        <p className="muted">THIS DESK READS YOUR PORTFOLIO AND YOUR BOND HOLDINGS. ADD TRADES ON {onOpen ? <button className="term-panel-sym as-btn" onClick={() => onOpen("101", "")}>HOLD</button> : <a href="/portfolio" style={{ textDecoration: "underline" }}>HOLD</a>} OR BONDS ON {onOpen ? <button className="term-panel-sym as-btn" onClick={() => onOpen("129", "")}>FIPORT</button> : <a href="/module/129" style={{ textDecoration: "underline" }}>FIPORT</a>}.</p>
      </div>
    );
  }

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        <div className="cell"><div className="lbl">Total book</div><div className="val">{rs(all)}</div><div className="sub">SHARES + FUNDS {all ? pc(eq / all, 0) : "—"} · BONDS {all ? pc(bondMv / all, 0) : "—"}</div></div>
        <div className="cell"><div className="lbl">1-day VaR 95%</div><div className="val neg">{tail ? rs(tail.VaR95 * eq) : busy ? "…" : "—"}</div><div className="sub">{tail ? `${pc(tail.VaR95, 2)} OF SHARES` : "NEEDS 100 DAYS"}</div></div>
        <div className="cell"><div className="lbl">1-day VaR 99%</div><div className="val neg">{tail ? rs(tail.VaR99 * eq) : busy ? "…" : "—"}</div><div className="sub">{tail ? `AVERAGE BEYOND IT ${rs(tail.CVaR99 * eq)}` : "—"}</div></div>
        <div className="cell"><div className="lbl">Beta to Nifty</div><div className="val">{model ? model.beta.toFixed(2) : busy ? "…" : "—"}</div><div className="sub">{model ? `R² ${pc(model.r2, 0)} · ${model.n} DAYS` : "—"}</div></div>
        <div className="cell"><div className="lbl">Volatility</div><div className="val">{model ? pc(model.vol) : busy ? "…" : "—"}</div><div className="sub">a year, shares and funds</div></div>
        <div className="cell"><div className="lbl">Bond DV01</div><div className="val">{bondRes ? rs(bondRes.dv01) : "—"}</div><div className="sub">{bondRes ? `DURATION ${bondRes.duration.toFixed(2)}` : bonds.length ? bondErr || "LOADING" : "NO BONDS HELD"}</div></div>
      </div>

      <div className="panel panel-glow">
        <p className="p-head">Read</p>
        <p style={{ margin: 0, fontSize: 13 }}>
          {busy && !tail ? "READING PRICE HISTORY…" : <>
            {tail && `ON ONE DAY IN TWENTY THE SHARES HAVE LOST ${rs(Math.abs(tail.VaR95 * eq))} OR MORE. `}
            {worst && `WORST REPLAY: ${worst.name}, ${rs(worst.pnl)} (${pc(worst.ret)}) AGAINST ${pc(worst.index)} FOR THE NIFTY. `}
            {top?.weight && top.weight > 20 ? `${label(top.symbol)} ALONE IS ${top.weight.toFixed(0)}% OF THE SHARES. ` : ""}
            {bonds.length > 0 && "BONDS ARE NOT IN THE VaR: NO FREE DAILY PRICE HISTORY EXISTS FOR THEM."}
          </>}
          {totals.unpriced.length > 0 && <span className="neg"> NO PRICE FOR {totals.unpriced.map(label).join(", ")}. LEFT OUT.</span>}
        </p>
      </div>

      <div className="grid grid-2">
        <div className="panel">
          <p className="p-head">Replays of real market falls</p>
          <ExportButton desk="136" name="Stress replays" disabled={!stress.length} build={() => ({ head: ["WINDOW", "FROM", "TO", "NIFTY %", "BOOK %", "P&L", "COVERAGE %"], rows: stress.map((s) => [s.name, s.from, s.to, s.index === null ? null : s.index * 100, s.ret === null ? null : s.ret * 100, s.pnl, s.coverage * 100]) })} />
          <div className="scrollx">
            <table className="plain" style={{ minWidth: 0 }}>
              <thead><tr><th>WINDOW</th><th style={right}>NIFTY</th><th style={right}>YOUR SHARES</th><th style={right}>P&amp;L</th><th style={right}>COVERED</th></tr></thead>
              <tbody>{stress.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}<div className="faint" style={{ fontSize: 10.5 }}>{s.from} TO {s.to}</div></td>
                  <td style={right} className={tone(s.index)}>{pc(s.index)}</td>
                  <td style={right} className={tone(s.ret)}>{pc(s.ret)}</td>
                  <td style={right} className={tone(s.pnl)}>{rs(s.pnl)}</td>
                  <td style={right} title={s.missing.length ? `NOT LISTED THEN: ${s.missing.map(label).join(", ")}` : undefined} className={s.coverage < 0.5 ? "neg" : "faint"}>{pc(s.coverage, 0)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {!stress.length && <p className="muted">{busy ? "READING 25 YEARS OF CLOSES…" : "NIFTY HISTORY UNAVAILABLE."}</p>}
          <p className="faint" style={{ fontSize: 11 }}>COVERED = SHARE OF TODAY&apos;S VALUE THAT HAD A PRICE IN THAT WINDOW. P&amp;L COUNTS ONLY THAT PART.</p>
        </div>
        <div className="panel">
          <p className="p-head">Your own shock</p>
          <div className="toolbar" style={{ flexWrap: "wrap" }}>
            <label className="faint" style={{ fontSize: 11 }}>NIFTY MOVES, %<br /><input className="box" type="number" step="any" style={{ width: 120 }} value={eqShock} placeholder="E.G. -10" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setEqShock(e.target.value)} /></label>
            <label className="faint" style={{ fontSize: 11 }}>YIELDS MOVE, BP<br /><input className="box" type="number" step="any" style={{ width: 120 }} value={yShock} placeholder="E.G. 100" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => setYShock(e.target.value)} /></label>
          </div>
          <div className="kv"><span className="muted">SHARES, THROUGH BETA {model ? model.beta.toFixed(2) : "—"}</span><strong className={tone(eqHit)}>{rs(eqHit)}</strong></div>
          <div className="kv"><span className="muted">BONDS, DURATION + CONVEXITY</span><strong className={tone(bondHit)}>{rs(bondHit)}</strong></div>
          <div className="kv"><span className="muted">BOTH</span><strong className={tone((eqHit ?? 0) + (bondHit ?? 0))}>{eqHit === null && bondHit === null ? "—" : rs((eqHit ?? 0) + (bondHit ?? 0))}</strong></div>
          <p className="faint" style={{ fontSize: 11 }}>THESE SIZES ARE YOURS, NOT A FORECAST. A SHARE CAN FALL FAR MORE THAN ITS BETA SAYS.</p>
          <p className="p-head" style={{ marginTop: 12 }}>Daily returns at today&apos;s weights</p>
          <Histogram values={rets.book.map((v) => v * 100)} bins={30} />
          <p className="faint" style={{ fontSize: 11 }}>%, LAST {rets.book.length} SESSIONS. {tail ? `WORST DAY ${tail.worst.date}: ${pc(tail.worst.ret, 2)}.` : ""} {rets.book.length && rets.coverage < 0.999 ? `ON SOME DAYS ONLY ${pc(rets.coverage, 0)} OF THE BOOK HAD A PRICE.` : ""}</p>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="panel">
          <p className="p-head">Where the risk comes from</p>
          <ExportButton desk="136" name="Risk by holding" disabled={!shares.length} build={() => ({ head: ["SEC", "WEIGHT %", "SHARE OF RISK %", "BETA"], rows: shares.map((s) => [s.symbol, s.weight * 100, s.share === null ? null : s.share * 100, s.beta]) })} />
          <div className="scrollx">
            <table className="plain" style={{ minWidth: 0 }}>
              <thead><tr><th>SEC</th><th style={right}>WEIGHT</th><th style={right}>SHARE OF RISK</th><th style={right}>BETA</th></tr></thead>
              <tbody>{shares.slice(0, 20).map((s) => (
                <tr key={s.symbol}>
                  <td className="sec">{label(s.symbol)}</td><td style={right}>{pc(s.weight)}</td>
                  <td style={{ ...right, color: s.share !== null && s.share > s.weight * 1.25 ? "var(--amber)" : undefined }}>{pc(s.share)}</td><td style={right}>{s.beta === null ? "—" : s.beta.toFixed(2)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="faint" style={{ fontSize: 11 }}>AMBER = ADDS OVER A QUARTER MORE RISK THAN ITS WEIGHT. CONCENTRATION EQUALS {eff ? eff.toFixed(1) : "—"} EQUAL HOLDINGS.</p>
        </div>
        <div className="panel">
          <p className="p-head">Sector</p>
          {facts.sector.length ? <HBars rows={facts.sector.slice(0, 12)} /> : <p className="muted">NO SHARES HELD.</p>}
          <p className="p-head" style={{ marginTop: 12 }}>Company size</p>
          {facts.size.length > 0 && <HBars rows={facts.size} />}
          {snap.err && <p className="neg" style={{ fontSize: 11 }}>SECTOR DATA FAILED: {snap.err} <button className="ghost" onClick={snap.reload}>RETRY</button></p>}
          <p className="faint" style={{ fontSize: 11 }}>LARGE = 100 BIGGEST NSE COMPANIES, MID = NEXT 150, BY TODAY&apos;S MARKET CAP.</p>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="panel">
          <p className="p-head">Factor exposure</p>
          <table className="plain" style={{ minWidth: 0 }}><tbody>
            <tr><td className="muted">MARKET BETA</td><td style={right}>{model ? model.beta.toFixed(2) : "—"}</td><td className="faint" style={right}>{model ? `${model.n} DAYS` : ""}</td></tr>
            <tr><td className="muted">ALPHA, A YEAR</td><td style={right} className={tone(model?.alpha)}>{pc(model?.alpha, 1, true)}</td><td className="faint" style={right}>VS NIFTY 50</td></tr>
            <tr><td className="muted">TRACKING ERROR, A YEAR</td><td style={right}>{pc(model?.te)}</td><td className="faint" style={right}>VS NIFTY 50</td></tr>
            {facts.style.map((s) => <tr key={s.label}><td className="muted">{s.label}</td><td style={right}>{s.v === null ? "—" : `${s.v.toFixed(s.dp)}${s.unit}`}</td><td className="faint" style={right}>{pc(s.cover, 0)} COVERED</td></tr>)}
          </tbody></table>
          <p className="faint" style={{ fontSize: 11 }}>VALUE-WEIGHTED. P/E AND P/B ARE HARMONIC AVERAGES AND SKIP LOSS MAKERS. INDIAN SIZE AND VALUE FACTOR RETURNS ARE NOT A FREE FEED, SO THOSE ARE SHOWN AS CHARACTERISTICS.</p>
        </div>
        <div className="panel">
          <p className="p-head">Correlation, 1 year</p>
          {corr.err ? <p className="neg">{corr.err} <button className="ghost" onClick={corr.reload}>RETRY</button></p>
            : corrSyms.length < 2 ? <p className="muted">NEEDS TWO LISTED HOLDINGS.</p>
              : !corr.data ? <p className="muted">LOADING…</p> : (
                <div className="scrollx">
                  <table className="plain" style={{ fontSize: 11, minWidth: 0 }}>
                    <thead><tr><th />{corr.data.labels.map((l) => <th key={l} style={right}>{shortSym(l).slice(0, 7)}</th>)}</tr></thead>
                    <tbody>{corr.data.matrix.map((row, i) => <tr key={corr.data!.labels[i]}><td className="sec">{shortSym(corr.data!.labels[i])}</td>{row.map((v, j) => <td key={j} style={{ ...right, background: v === null || i === j ? undefined : `color-mix(in srgb, var(--amber) ${Math.round(Math.max(0, v) * 45)}%, transparent)` }}>{i === j ? "" : v === null ? "—" : v.toFixed(2)}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              )}
          <p className="faint" style={{ fontSize: 11 }}>DAILY RETURNS. 12 LARGEST LISTED HOLDINGS. BRIGHTER = THEY MOVE TOGETHER.</p>
        </div>
      </div>
      <p className="faint" style={{ fontSize: 11 }}>VaR IS HISTORICAL: THE ACTUAL DISTRIBUTION OF UP TO 500 PAST DAYS AT TODAY&apos;S WEIGHTS, SO A FALL WORSE THAN ANY IN THAT WINDOW IS NOT IN IT. PRICES EXCLUDE DIVIDENDS. NOT ADVICE.</p>
    </div>
  );
}
