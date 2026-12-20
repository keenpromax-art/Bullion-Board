"use client";

// FXCM (138) — rupee crosses beside RBI's reference rate, and global metals,
// energy and crops with a plain rupee conversion.

import { useMemo, useState } from "react";
import { LineChart } from "@/components/charts";
import { ExportButton } from "@/components/ExportKit";
import { FX_ITEMS, FX_MAP, inRupees, type DayClose, type FxItem, type FxPayload, type FxRow } from "@/lib/fxboard";
import { useDeskFetch } from "@/lib/useDeskFetch";

const right = { textAlign: "right" } as const;
const GROUPS: Array<[FxItem["kind"], string]> = [["CCY", "CURRENCIES"], ["METAL", "METALS"], ["ENERGY", "ENERGY"], ["AGRI", "CROPS"], ["INDIA", "NSE METAL ETFs"]];
const CROSS = ["USD", "EUR", "GBP", "JPY", "AED", "SGD"];
const n = (v: number | null | undefined, d = 2) => (typeof v === "number" && isFinite(v) ? v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
const pct = (v: number | null | undefined, d = 2) => (typeof v === "number" && isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
const tone = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "pos" : "neg");
const shown = (i: FxItem, v: number) => v * (i.per ?? 1);

export default function FxDesk() {
  const { data, err, loading, reload } = useDeskFetch<FxPayload>("/api/fxboard");
  const [pick, setPick] = useState("GC=F");
  const [range, setRange] = useState("1y");
  const [rupee, setRupee] = useState(true);
  const item = FX_MAP[pick];
  const hist = useDeskFetch<{ bars: DayClose[] }>(`/api/history?symbol=${encodeURIComponent(pick)}&range=${range}&interval=1d`);
  const usd = useDeskFetch<{ bars: DayClose[] }>(item.inr ? `/api/history?symbol=USDINR%3DX&range=${range}&interval=1d` : null);

  const by = useMemo(() => new Map((data?.rows ?? []).map((r) => [r.symbol, r])), [data]);
  const inr = by.get("USDINR=X")?.last ?? null;
  const asRupee = (i: FxItem, r: FxRow) => (i.inr && inr ? r.last * inr * i.inr.mult : null);
  const series = useMemo(() => {
    const bars = (hist.data?.bars ?? []).filter((b) => b.close > 0);
    const s = item.inr && rupee ? inRupees(item, bars, usd.data?.bars ?? []) : bars;
    return s.map((b) => ({ date: b.date, close: b.close * (item.per ?? 1) }));
  }, [hist.data, usd.data, item, rupee]);

  const gold = by.get("GC=F"), fx = by.get("USDINR=X");
  const read = gold?.y1 != null && fx?.y1 != null
    ? `GOLD IN RUPEES HAS MOVED ${pct(((1 + gold.y1 / 100) * (1 + fx.y1 / 100) - 1) * 100, 1)} IN A YEAR: ${pct(gold.y1, 1)} FROM THE METAL AND ${pct(fx.y1, 1)} FROM THE DOLLAR AGAINST THE RUPEE.`
    : "NOT ENOUGH HISTORY TO SPLIT THE RUPEE GOLD MOVE.";
  const rbiOf = (code: string) => data?.rbi?.rates.find((r) => r.code === code) ?? null;
  const cell = (label: string, sym: string, d = 2) => {
    const i = FX_MAP[sym], r = by.get(sym);
    return <div className="cell"><div className="lbl">{label}</div><div className="val">{r ? n(shown(i, r.last), d) : "—"}</div><div className="sub"><span className={tone(r?.d1)}>{pct(r?.d1)}</span> 1D</div></div>;
  };

  if (!data) return <div className="panel">{loading ? <p className="muted">READING CURRENCIES AND COMMODITIES…</p> : <p className="neg">{err} <button className="ghost" onClick={reload}>RETRY</button></p>}</div>;

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        {cell("USD / INR", "USDINR=X")}
        <div className="cell"><div className="lbl">RBI reference</div><div className="val">{n(rbiOf("USD")?.rate, 4)}</div><div className="sub">{data.rbi ? data.rbi.asOf : "RBI DID NOT ANSWER"}</div></div>
        {cell("Dollar index", "DX-Y.NYB")}
        {cell("Gold $ / oz", "GC=F", 0)}
        {cell("Silver $ / oz", "SI=F")}
        {cell("Brent $ / bbl", "BZ=F")}
      </div>

      <div className="panel panel-glow"><p className="p-head">Read</p><p style={{ margin: 0, fontSize: 13 }}>{read}</p>
        {data.missing.length > 0 && <p className="neg" style={{ margin: "6px 0 0", fontSize: 11 }}>NO PRICE FOR {data.missing.map((s) => FX_MAP[s]?.name ?? s).join(", ")}. <button className="ghost" onClick={reload}>RETRY</button></p>}
      </div>

      <div className="panel">
        <p className="p-head">{item.name} — {item.inr && rupee ? item.inr.unit : item.unit}</p>
        <div className="toolbar" style={{ flexWrap: "wrap", marginBottom: 8 }}>
          <div className="pills" role="group" aria-label="Range">{["6mo", "1y", "5y", "10y"].map((r) => <button key={r} className={`pill${range === r ? " active" : ""}`} aria-pressed={range === r} onClick={() => setRange(r)}>{r.toUpperCase().replace("MO", "M")}</button>)}</div>
          {item.inr && <div className="pills" role="group" aria-label="Currency"><button className={`pill${rupee ? " active" : ""}`} aria-pressed={rupee} onClick={() => setRupee(true)}>RUPEES</button><button className={`pill${rupee ? "" : " active"}`} aria-pressed={!rupee} onClick={() => setRupee(false)}>DOLLARS</button></div>}
        </div>
        {hist.err || usd.err ? <p className="neg">{hist.err || usd.err} <button className="ghost" onClick={() => { hist.reload(); usd.reload(); }}>RETRY</button></p>
          : hist.loading || usd.loading ? <p className="muted">LOADING HISTORY…</p>
            : series.length > 1 ? <LineChart height={200} dates={series.map((b) => b.date)} yFmt={(v: number) => n(v, v < 1000 ? 2 : 0)} series={[{ label: item.name, color: "var(--amber)", values: series.map((b) => b.close) }]} />
              : <p className="muted">NO HISTORY FOR THIS RANGE.</p>}
      </div>

      <div className="panel">
        <p className="p-head">Board</p>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <ExportButton desk="138" name="FX and commodities" build={() => ({
            head: ["NAME", "SYMBOL", "UNIT", "LAST", "IN RUPEES", "RUPEE UNIT", "1D %", "1W %", "1M %", "1Y %", "52W LOW", "52W HIGH", "VOL 30D %", "PRICE DATE"],
            rows: FX_ITEMS.flatMap((i) => { const r = by.get(i.symbol); return r ? [[i.name, i.symbol, i.unit, shown(i, r.last), asRupee(i, r), i.inr?.unit ?? "", r.d1, r.w1, r.m1, r.y1, shown(i, r.lo), shown(i, r.hi), r.vol, r.date]] : []; }),
            fetchedAt: Date.parse(data.at),
          })} />
          <span className="faint" style={{ fontSize: 11 }}>PICK A ROW TO CHART IT</span>
        </div>
        <div className="scrollx">
          <table className="plain">
            <thead><tr><th>NAME</th><th>UNIT</th><th style={right}>LAST</th><th style={right}>IN RUPEES</th><th style={right}>1D</th><th style={right}>1W</th><th style={right}>1M</th><th style={right}>1Y</th><th style={right}>52W RANGE</th><th style={right}>VOL 30D</th></tr></thead>
            {GROUPS.map(([k, label]) => (
              <tbody key={k}>
                <tr><td colSpan={10} style={{ color: "var(--amber)", fontSize: 10, letterSpacing: "0.06em" }}>{label}</td></tr>
                {FX_ITEMS.filter((i) => i.kind === k).map((i) => {
                  const r = by.get(i.symbol), conv = r ? asRupee(i, r) : null;
                  return (
                    <tr key={i.symbol} className={pick === i.symbol ? "active" : undefined}>
                      <td><button className="term-panel-sym as-btn" aria-pressed={pick === i.symbol} onClick={() => setPick(i.symbol)}>{i.name}</button></td>
                      <td className="faint">{i.unit}</td>
                      <td style={right}>{r ? n(shown(i, r.last)) : "—"}</td>
                      <td style={right}>{conv === null ? "—" : <>{n(conv, conv < 1000 ? 2 : 0)} <span className="faint">{i.inr?.unit}</span></>}</td>
                      {([r?.d1, r?.w1, r?.m1, r?.y1] as const).map((v, x) => <td key={x} style={right} className={tone(v)}>{pct(v)}</td>)}
                      <td style={right}>{r ? `${n(shown(i, r.lo))} – ${n(shown(i, r.hi))}` : "—"}</td>
                      <td style={right}>{r?.vol == null ? "—" : `${r.vol.toFixed(1)}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="panel">
          <p className="p-head">RBI reference against the market</p>
          {!data.rbi ? <p className="muted">RBI&apos;S PAGE DID NOT ANSWER. <button className="ghost" onClick={reload}>RETRY</button></p> : (
            <table className="plain" style={{ minWidth: 0 }}>
              <thead><tr><th>CURRENCY</th><th style={right}>RBI {data.rbi.asOf.slice(5)}</th><th style={right}>MARKET</th><th style={right}>GAP</th></tr></thead>
              <tbody>{data.rbi.rates.map((q) => {
                const r = by.get(`${q.code}INR=X`), m = r ? r.last * q.per : null;
                return <tr key={q.code}><td>{q.per > 1 ? `${q.per.toLocaleString("en-IN")} ` : ""}{q.code}</td><td style={right}>{n(q.rate, 4)}</td><td style={right}>{n(m, 4)}</td><td style={right}>{m === null ? "—" : pct((m / q.rate - 1) * 100)}</td></tr>;
              })}</tbody>
            </table>
          )}
          <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>THE REFERENCE RATE IS SET ONCE A BUSINESS DAY BY FBIL AROUND 13:00 IST. THE MARKET QUOTE KEEPS MOVING AFTER IT.</p>
        </div>
        <div className="panel">
          <p className="p-head">Cross rates</p>
          <div className="scrollx">
            <table className="plain" style={{ minWidth: 0 }}>
              <thead><tr><th>1 UNIT OF</th>{CROSS.map((c) => <th key={c} style={right}>{c}</th>)}</tr></thead>
              <tbody>{CROSS.map((a) => <tr key={a}><td>{a}</td>{CROSS.map((b) => {
                const x = by.get(`${a}INR=X`)?.last, y = by.get(`${b}INR=X`)?.last;
                return <td key={b} style={right} className={a === b ? "faint" : undefined}>{x && y ? (x / y).toFixed(4) : "—"}</td>;
              })}</tr>)}</tbody>
            </table>
          </div>
          <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>WORKED OUT THROUGH THE RUPEE, SO THEY CAN DIFFER SLIGHTLY FROM A DIRECT QUOTE.</p>
        </div>
      </div>
      <p className="faint" style={{ fontSize: 11 }}>MCX AND NCDEX PRICES ARE NOT HERE: NEITHER EXCHANGE HAS A FREE FEED. THE RUPEE COLUMN CONVERTS THE GLOBAL FUTURE AT THE MARKET DOLLAR RATE, WITHOUT IMPORT DUTY, GST OR LOCAL PREMIUM, SO INDIAN PRICES RUN HIGHER. PRICES ARE YAHOO&apos;S, EXCHANGE DELAYED. LONG FUTURES CHARTS JOIN FRONT CONTRACTS, SO ROLL DAYS CAN JUMP.</p>
    </div>
  );
}
