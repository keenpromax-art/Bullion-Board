"use client";

// FLOW (140) — who is buying, who is positioned how, and what futures imply.
// All of it is end-of-day: NSDL and SEBI for cash, NSE's archive for derivatives.

import { useMemo, useState } from "react";
import { BarChart, LineChart } from "@/components/charts";
import { ExportButton } from "@/components/ExportKit";
import { longShare, PARTIES, type Build, type CashFlows, type FlowPayload, type FutRow } from "@/lib/flows";
import { deskLink } from "@/lib/functionMenus";
import { MODULE_MAP } from "@/lib/modules";
import { useDeskFetch } from "@/lib/useDeskFetch";

const right = { textAlign: "right" } as const;
const int = (v: number | null | undefined) => (typeof v === "number" && isFinite(v) ? Math.round(v).toLocaleString("en-IN") : "—");
const sgn = (v: number | null | undefined) => (typeof v === "number" && isFinite(v) ? `${v > 0 ? "+" : ""}${int(v)}` : "—");
const pct = (v: number | null | undefined, d = 1) => (typeof v === "number" && isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
const tone = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "pos" : "neg");
const CLASSES: Build[] = ["LONG BUILD-UP", "SHORT BUILD-UP", "SHORT COVERING", "LONG UNWINDING"];
const PARTY = { FII: "FOREIGN (FII)", PRO: "BROKERS' OWN (PRO)", CLIENT: "CLIENTS", DII: "DOMESTIC (DII)" };
type Col = "oiCr" | "oiChg" | "pxChg" | "basis" | "yearly" | "rolled" | "rollCost";
const COLS: Array<[Col, string]> = [["pxChg", "PRICE 1D"], ["oiChg", "OI 1D"], ["oiCr", "OI ₹ CR"], ["basis", "BASIS"], ["yearly", "BASIS A YEAR"], ["rolled", "ROLLED"], ["rollCost", "ROLL COST"]];

export default function FlowDesk({ onOpen }: { symbol: string; onOpen?: (funcId: string, symbol: string) => void }) {
  const cash = useDeskFetch<CashFlows>("/api/flows/cash");
  const fo = useDeskFetch<FlowPayload>("/api/flows");
  const [cls, setCls] = useState<Build | "">("");
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<{ k: Col; desc: boolean }>({ k: "oiCr", desc: true });

  const days = fo.data?.oi ?? [], today = days[days.length - 1], prev = days[days.length - 2];
  const fii = today?.by.FII, share = fii ? longShare(fii) : null, share0 = prev ? longShare(prev.by.FII) : null;
  const fpi = cash.data?.fpi ?? [], lastDay = fpi[fpi.length - 1];
  const month = fpi.length ? fpi.reduce((a, d) => a + d.equity, 0) : null;
  const nifty = fo.data?.options.find((o) => o.sym === "NIFTY");
  const board = useMemo(() => (fo.data?.futures ?? []).filter((f) => (!cls || f.cls === cls) && f.sym.includes(find.trim().toUpperCase()))
    .sort((a, b) => { const x = a[sort.k], y = b[sort.k]; return x === null ? 1 : y === null ? -1 : sort.desc ? y - x : x - y; }), [fo.data, cls, find, sort]);
  const count = (c: Build) => (fo.data?.futures ?? []).filter((f) => f.cls === c).length;
  const iv = fo.data?.iv ?? [];

  const read = [
    lastDay ? `FOREIGN INVESTORS ${lastDay.equity >= 0 ? "BOUGHT" : "SOLD"} ₹${int(Math.abs(lastDay.equity))} CR OF SHARES NET IN THE ${lastDay.date} REPORT.` : "",
    share !== null ? `IN INDEX FUTURES THEY ARE ${share.toFixed(0)}% LONG${share0 !== null ? `, ${Math.abs(share - share0) < 0.5 ? "LITTLE CHANGED" : share > share0 ? `UP FROM ${share0.toFixed(0)}%` : `DOWN FROM ${share0.toFixed(0)}%`} A SESSION EARLIER` : ""}.` : "",
  ].filter(Boolean).join(" ");

  if (!cash.data && !fo.data && (cash.loading || fo.loading)) return <div className="panel"><p className="muted">READING NSDL, SEBI AND NSE END-OF-DAY FILES…</p></div>;

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        <div className="cell"><div className="lbl">FPI equity, ₹ Cr</div><div className={`val ${tone(lastDay?.equity) ?? ""}`}>{sgn(lastDay?.equity)}</div><div className="sub">{lastDay?.date ?? "—"}</div></div>
        <div className="cell"><div className="lbl">This month, ₹ Cr</div><div className={`val ${tone(month) ?? ""}`}>{sgn(month)}</div><div className="sub">{fpi.length} REPORTS</div></div>
        <div className="cell"><div className="lbl">Funds equity, ₹ Cr</div><div className={`val ${tone(cash.data?.mf?.equity) ?? ""}`}>{sgn(cash.data?.mf?.equity)}</div><div className="sub">SEBI, {cash.data?.mf?.date ?? "—"}</div></div>
        <div className="cell"><div className="lbl">FII index futures</div><div className="val">{share === null ? "—" : `${share.toFixed(0)}% LONG`}</div><div className="sub">{fii ? `${sgn(fii.idxFutLong - fii.idxFutShort)} CONTRACTS NET` : "—"}</div></div>
        <div className="cell"><div className="lbl">Nifty put / call</div><div className="val">{nifty?.pcr == null ? "—" : nifty.pcr.toFixed(2)}</div><div className="sub">OPEN INTEREST, ALL EXPIRIES</div></div>
        <div className="cell"><div className="lbl">Nifty implied vol</div><div className="val">{nifty?.iv == null ? "—" : `${nifty.iv.toFixed(1)}%`}</div><div className="sub">{nifty?.ivExpiry ? `AT THE MONEY, ${nifty.ivExpiry}` : "—"}</div></div>
      </div>

      <div className="panel panel-glow"><p className="p-head">Read</p><p style={{ margin: 0, fontSize: 13 }}>{read || "NEITHER SOURCE ANSWERED."}</p>
        {[...(cash.data?.gaps ?? []), ...(fo.data?.gaps ?? []), cash.err, fo.err].filter(Boolean).map((g) => <p key={g} className="neg" style={{ margin: "6px 0 0", fontSize: 11 }}>{g} <button className="ghost" onClick={() => { cash.reload(); fo.reload(); }}>RETRY</button></p>)}
      </div>

      {cash.data && (
        <div className="grid grid-2">
          <div className="panel">
            <p className="p-head">Foreign investors, shares, this month — ₹ Cr</p>
            {fpi.length ? <BarChart height={150} values={fpi.map((d) => d.equity)} labels={fpi.map((d) => d.date.slice(5))} /> : <p className="muted">NO REPORT YET THIS MONTH.</p>}
            <div className="scrollx" style={{ maxHeight: 190, overflow: "auto" }}>
              <table className="plain" style={{ minWidth: 0 }}>
                <thead><tr><th>REPORTED</th><th style={right}>SHARES</th><th style={right}>DEBT</th><th style={right}>ALL</th></tr></thead>
                <tbody>{[...fpi].reverse().map((d) => <tr key={d.date}><td>{d.date}</td>{[d.equity, d.debt, d.total].map((v, i) => <td key={i} style={right} className={tone(v)}>{sgn(v)}</td>)}</tr>)}</tbody>
              </table>
            </div>
            <div style={{ marginTop: 8 }}><ExportButton desk="140" name="FPI daily" disabled={!fpi.length} build={() => ({ head: ["REPORT DATE", "EQUITY CR", "DEBT CR", "TOTAL CR"], rows: fpi.map((d) => [d.date, d.equity, d.debt, d.total]) })} /></div>
          </div>
          <div className="panel">
            <p className="p-head">By month, {cash.data.year ?? "—"} — ₹ Cr</p>
            {cash.data.months.length ? <BarChart height={150} values={cash.data.months.map((m) => m.equity)} labels={cash.data.months.map((m) => m.month)} /> : <p className="muted">NSDL&apos;S YEAR TABLE DID NOT ANSWER.</p>}
            <table className="plain" style={{ minWidth: 0 }}>
              <thead><tr><th>SEBI, {cash.data.mf?.date ?? "—"}</th><th style={right}>SHARES</th><th style={right}>DEBT</th></tr></thead>
              <tbody>
                <tr><td>MUTUAL FUNDS</td><td style={right} className={tone(cash.data.mf?.equity)}>{sgn(cash.data.mf?.equity)}</td><td style={right} className={tone(cash.data.mf?.debt)}>{sgn(cash.data.mf?.debt)}</td></tr>
                <tr><td>INSURERS, BANKS, OTHER DII</td><td style={right}>—</td><td style={right}>—</td></tr>
              </tbody>
            </table>
            <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>THE ALL-DII FIGURE COMES ONLY FROM NSE&apos;S WEBSITE, WHICH BLOCKS PROGRAMS, SO IT STAYS BLANK. SEBI&apos;S FUND TABLE CAN RUN DAYS BEHIND.</p>
          </div>
        </div>
      )}

      {today && fo.data && (
        <div className="grid grid-2">
          <div className="panel">
            <p className="p-head">Who holds what — {today.date}, contracts</p>
            <div className="scrollx">
              <table className="plain" style={{ minWidth: 520 }}>
                <thead><tr><th>HOLDER</th><th style={right}>INDEX FUT LONG</th><th style={right}>SHORT</th><th style={right}>NET</th><th style={right}>1D</th><th style={right}>STOCK FUT NET</th></tr></thead>
                <tbody>{PARTIES.map((p) => { const x = today.by[p], net = x.idxFutLong - x.idxFutShort, was = prev ? prev.by[p].idxFutLong - prev.by[p].idxFutShort : null; return (
                  <tr key={p}><td>{PARTY[p]}</td><td style={right}>{int(x.idxFutLong)}</td><td style={right}>{int(x.idxFutShort)}</td><td style={right} className={tone(net)}>{sgn(net)}</td><td style={right} className={tone(was === null ? null : net - was)}>{was === null ? "—" : sgn(net - was)}</td><td style={right} className={tone(x.stkFutLong - x.stkFutShort)}>{sgn(x.stkFutLong - x.stkFutShort)}</td></tr>); })}</tbody>
              </table>
            </div>
            <div style={{ marginTop: 8 }}><ExportButton desk="140" name="Participant open interest" build={() => ({ head: ["DATE", "HOLDER", "INDEX FUT LONG", "INDEX FUT SHORT", "STOCK FUT LONG", "STOCK FUT SHORT", "INDEX CALL LONG", "INDEX PUT LONG", "INDEX CALL SHORT", "INDEX PUT SHORT"], rows: days.flatMap((d) => PARTIES.map((p) => { const x = d.by[p]; return [d.date, p, x.idxFutLong, x.idxFutShort, x.stkFutLong, x.stkFutShort, x.idxCallLong, x.idxPutLong, x.idxCallShort, x.idxPutShort]; })) })} /></div>
          </div>
          <div className="panel">
            <p className="p-head">FII long share of index futures — {days.length} sessions</p>
            <LineChart height={170} dates={days.map((d) => d.date)} yFmt={(v: number) => `${v.toFixed(0)}%`} series={[{ label: "FII LONG %", color: "var(--amber)", values: days.map((d) => longShare(d.by.FII) ?? NaN) }]} />
            <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>LONG CONTRACTS AS A SHARE OF ALL THEIR INDEX FUTURES. 50% IS BALANCED. SOME SHORTS HEDGE SHARES THEY OWN.</p>
          </div>
        </div>
      )}

      {fo.data && (
        <div className="panel">
          <p className="p-head">Index options — {fo.data.date}</p>
          <div className="scrollx">
            <table className="plain" style={{ minWidth: 640 }}>
              <thead><tr><th>INDEX</th><th style={right}>PUT / CALL</th><th style={right}>NEXT EXPIRY</th><th style={right}>MAX PAIN</th><th style={right}>MOST PUTS AT</th><th style={right}>MOST CALLS AT</th><th style={right}>IMPLIED VOL</th></tr></thead>
              <tbody>{fo.data.options.map((o) => <tr key={o.sym}><td className="sec">{o.sym}</td><td style={right}>{o.pcr === null ? "—" : o.pcr.toFixed(2)}</td><td style={right}>{o.expiry}</td><td style={right}>{int(o.maxPain)}</td><td style={right}>{int(o.putWall)}</td><td style={right}>{int(o.callWall)}</td><td style={right}>{o.iv === null ? "—" : `${o.iv.toFixed(1)}%`}</td></tr>)}</tbody>
            </table>
          </div>
          {iv.length > 1 && <LineChart height={140} dates={iv.map((x) => x.date)} yFmt={(v: number) => `${v.toFixed(0)}%`} series={[{ label: "NIFTY IV", color: "var(--amber)", values: iv.map((x) => x.NIFTY ?? NaN) }, { label: "BANKNIFTY IV", color: "var(--sub)", values: iv.map((x) => x.BANKNIFTY ?? NaN), dashed: true }]} />}
          <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>IMPLIED VOL HISTORY STARTS {iv[0]?.date ?? "—"}, THE FIRST SESSION THIS BOARD SAVED, AND HAS {iv.length} {iv.length === 1 ? "READING" : "READINGS"}. IT GROWS ON DAYS THE BOARD IS OPENED. IV IS BLACK-76 ON THE FUTURE WITH AT LEAST 7 DAYS LEFT, CALL AND PUT AVERAGED.</p>
        </div>
      )}

      {fo.data && (
        <div className="panel">
          <p className="p-head">Futures — {fo.data.date}</p>
          <div className="toolbar" style={{ flexWrap: "wrap", marginBottom: 8 }}>
            <div className="pills" role="group" aria-label="Build-up class"><button className={`pill${cls ? "" : " active"}`} aria-pressed={!cls} onClick={() => setCls("")}>ALL {fo.data.futures.length}</button>{CLASSES.map((c) => <button key={c} className={`pill${cls === c ? " active" : ""}`} aria-pressed={cls === c} onClick={() => setCls(c)}>{c} {count(c)}</button>)}</div>
            <input className="box" style={{ width: 140 }} value={find} placeholder="TICKER" aria-label="Filter futures" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            <ExportButton desk="140" name="Futures board" build={() => ({ head: ["SYMBOL", "SPOT", "EXPIRY", "FUTURE", ...COLS.map((c) => c[1]), "CLASS"], rows: board.map((f) => [f.sym, f.spot, f.expiry, f.near, ...COLS.map(([k]) => f[k]), f.cls]) })} />
          </div>
          {!board.length ? <p className="muted">NO CONTRACT MATCHES.</p> : (
            <div className="scrollx" style={{ maxHeight: 520, overflow: "auto" }}>
              <table className="plain">
                <thead><tr><th>SEC</th><th>CLASS</th><th style={right}>FUTURE</th>{COLS.map(([k, l]) => <th key={k} style={right} aria-sort={sort.k === k ? (sort.desc ? "descending" : "ascending") : "none"}><button className="th-sort" onClick={() => setSort({ k, desc: sort.k === k ? !sort.desc : true })}>{l}{sort.k === k ? (sort.desc ? " ▼" : " ▲") : ""}</button></th>)}</tr></thead>
                <tbody>{board.map((f) => <FutLine key={f.sym} f={f} onOpen={onOpen} />)}</tbody>
              </table>
            </div>
          )}
          <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>BASIS = NEAR FUTURE OVER SPOT. IT IS NOT SCALED TO A YEAR IN THE LAST 5 DAYS. OI ADDS ALL EXPIRIES. ROLLED = SHARE OF OI ALREADY IN LATER MONTHS. ROLL COST = NEXT MONTH OVER THIS ONE. CLASS READS PRICE AND OI TOGETHER: BOTH UP IS LONG BUILD-UP, PRICE DOWN WITH OI UP IS SHORT BUILD-UP.</p>
        </div>
      )}
      <p className="faint" style={{ fontSize: 11 }}>END-OF-DAY DATA. NSE PUBLISHES ITS FILES IN THE EVENING. NSDL REPORTS TRADES CONFIRMED BY CUSTODIANS, MOSTLY FROM THE SESSION BEFORE THE REPORT DATE. NOT ADVICE.</p>
    </div>
  );
}

function FutLine({ f, onOpen }: { f: FutRow; onOpen?: (funcId: string, symbol: string) => void }) {
  const s = `${f.sym}.NS`, p = (v: number | null, d = 2) => <td style={right} className={tone(v)}>{pct(v, d)}</td>;
  return (
    <tr>
      <td>{f.index ? <span className="sec">{f.sym}</span> : onOpen ? <button className="term-panel-sym as-btn" onClick={() => onOpen("17", s)}>{f.sym}</button> : <a className="sec" href={deskLink(MODULE_MAP["17"], s)}>{f.sym}</a>}</td>
      <td>{f.cls ?? "—"}</td><td style={right}>{f.near.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
      {p(f.pxChg)}{p(f.oiChg, 1)}<td style={right}>{int(f.oiCr)}</td>{p(f.basis)}{p(f.yearly, 1)}
      <td style={right}>{f.rolled === null ? "—" : `${f.rolled.toFixed(0)}%`}</td>{p(f.rollCost)}
    </tr>
  );
}
