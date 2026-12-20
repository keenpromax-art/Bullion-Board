"use client";

// HOLD (101) — trade ledger, holdings, realised and unrealised P&L, XIRR and
// time-weighted return beside Nifty 50, and broker CSV import. The maths is in
// lib/portfolio; live prices come through lib/useBook, shared with Droid.

import { useMemo, useState } from "react";
import { HBars, LineChart } from "@/components/charts";
import { ExportButton } from "@/components/ExportKit";
import { aiSystem, chatComplete, NO_INVENT } from "@/lib/ai";
import { istToday } from "@/lib/calendar";
import { isMf } from "@/lib/mf";
import {
  ALL_PF, CSV_FIELDS, guessCsv, heldOn, importCsv, newId, parseCsv, sortTxns,
  type CsvField, type CsvMap, type Txn, type TxnType,
} from "@/lib/portfolio";
import { store } from "@/lib/store";
import { useBook } from "@/lib/useBook";
import { normalizeTicker } from "@/lib/utils";

const right = { textAlign: "right" } as const;
const small = { padding: "4px 8px" } as const;
const rs = (v: number, sign = false) => `${v < 0 ? "-" : sign && v > 0 ? "+" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const pct = (v: number | null | undefined, d = 2) => (typeof v === "number" && isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
const n2 = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const tone = (v: number | null | undefined) => (typeof v !== "number" || v === 0 ? "" : v > 0 ? "pos" : "neg");
export const shortSym = (s: string) => s.replace(/\.NS$/, "");

const TYPE_LABEL: Record<TxnType, string> = { OPEN: "OPENING HOLDING", BUY: "BUY", SELL: "SELL", DIV: "DIVIDEND", SPLIT: "SPLIT", BONUS: "BONUS" };
const FIELD_LABEL: Record<CsvField, string> = {
  date: "DATE", symbol: "SYMBOL", side: "BUY / SELL", qty: "QUANTITY", price: "PRICE", fees: "CHARGES", ref: "TRADE ID", segment: "SEGMENT", exchange: "EXCHANGE",
};
const REQUIRED: CsvField[] = ["date", "symbol", "side", "qty", "price"];

export default function PortfolioDesk({ symbol, onOpen }: { symbol: string; onOpen?: (funcId: string, symbol: string) => void }) {
  const b = useBook();
  const { book, txns, ledger, live, totals, twr, label } = b;
  const [type, setType] = useState<TxnType>("BUY");
  const [sym, setSym] = useState("");
  const [date, setDate] = useState(istToday());
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [fees, setFees] = useState("");
  const [ratioNew, setRatioNew] = useState("");
  const [ratioOld, setRatioOld] = useState("");
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const [pfName, setPfName] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [csv, setCsv] = useState<{ file: string; rows: string[][]; header: number; map: CsvMap } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [ai, setAi] = useState({ busy: false, out: "" });

  const all = book.active === ALL_PF;
  const pfOf = (id: string) => book.portfolios.find((p) => p.id === id)?.name ?? "—";
  const say = (text: string, bad = false) => setMsg({ text, bad });
  const commit = (next: typeof book, ok: string) => (b.commit(next) ? say(ok) : say("THIS BROWSER REFUSED TO SAVE. STORAGE IS FULL OR BLOCKED.", true));

  function addTxn() {
    if (all) return say("PICK ONE PORTFOLIO FIRST", true);
    const s = normalizeTicker(sym || symbol);
    const num = (x: string) => Number(x.replace(/,/g, ""));
    const ratioType = type === "SPLIT" || type === "BONUS";
    if (!s) return say("ENTER A SECURITY", true);
    if (type !== "OPEN" && !date) return say("ENTER THE DATE", true);
    if (date > istToday()) return say("THE DATE IS IN THE FUTURE", true);
    let ratio = 1;
    if (ratioType) {
      const a = num(ratioNew), o = num(ratioOld);
      if (!(a > 0) || !(o > 0)) return say("ENTER BOTH SIDES OF THE RATIO", true);
      // Bonus 1:2 gives one extra for two held. Split 5:1 turns one into five.
      ratio = type === "BONUS" ? (o + a) / o : a / o;
    } else if (!(num(qty) > 0) || !(num(price) > 0)) return say("ENTER QUANTITY AND PRICE", true);
    const held = heldOn(txns, s, date || istToday());
    if (type === "SELL" && num(qty) > held + 1e-6) return say(`ONLY ${n2(held)} ${label(s)} HELD ON ${date}`, true);
    if ((ratioType || type === "DIV") && held <= 0) return say(`NO ${label(s)} HELD ON ${date}`, true);
    const f = fees.trim() ? num(fees) : 0;
    const t: Txn = { id: newId(), pf: book.active, type, symbol: s, date, qty: ratioType ? 0 : num(qty), price: ratioType ? 0 : num(price), fees: isFinite(f) ? Math.max(0, f) : 0, ratio };
    commit({ ...book, txns: [...book.txns, t] }, `${TYPE_LABEL[type]} ${label(s)} ADDED`);
    setSym(""); setQty(""); setPrice(""); setFees(""); setRatioNew(""); setRatioOld("");
  }

  function addPf() {
    const name = pfName.trim().toUpperCase().slice(0, 24);
    if (!name) return say("NAME THE PORTFOLIO", true);
    if (book.portfolios.some((p) => p.name === name)) return say(`${name} ALREADY EXISTS`, true);
    const id = newId();
    commit({ ...book, portfolios: [...book.portfolios, { id, name }], active: id }, `PORTFOLIO ${name} CREATED`);
    setPfName("");
  }

  function delPf() {
    const left = book.portfolios.filter((p) => p.id !== book.active);
    commit({ portfolios: left, active: left[0].id, txns: book.txns.filter((t) => t.pf !== book.active) }, "PORTFOLIO DELETED");
    setConfirmDel(false);
  }

  async function pickFile(f: File | undefined) {
    if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) return say("THAT IS AN EXCEL FILE. SAVE IT AS CSV FIRST.", true);
    const rows = parseCsv(await f.text());
    if (rows.length < 2) return say("NO ROWS IN THAT FILE", true);
    setMsg(null);
    setCsv({ file: f.name, rows, ...guessCsv(rows) });
  }

  const preview = useMemo(
    () => (csv && !all && REQUIRED.every((f) => csv.map[f] >= 0) ? importCsv(csv.rows, csv.header, csv.map, book.active, book.txns) : null),
    [csv, all, book]);

  function runImport() {
    if (!preview?.txns.length) return;
    commit({ ...book, txns: [...book.txns, ...preview.txns] }, `${preview.txns.length} TRADES IMPORTED`);
    setCsv(null);
  }

  async function askAI() {
    setAi({ busy: true, out: "" });
    const lines = live.map((h) => `${label(h.symbol)}: qty=${h.qty} avg=₹${h.avg.toFixed(2)} ltp=${h.price === null ? "n/a" : `₹${h.price.toFixed(2)}`} pnl=${h.pnl === null ? "n/a" : rs(h.pnl, true)} weight=${h.weight === null ? "n/a" : `${h.weight.toFixed(1)}%`}`);
    try {
      const out = await chatComplete([
        { role: "system", content: aiSystem.portfolioBlotter() },
        { role: "user", content: `${NO_INVENT}\n\nTOTAL_VALUE=${rs(totals.value)} TOTAL_PNL=${rs(totals.pnl, true)} REALISED=${rs(totals.realised, true)} XIRR=${pct(b.xirr === null ? null : b.xirr * 100)} LINES=${live.length}\n\n${lines.join("\n")}` },
      ], { apiKey: store.getORKey(), model: store.getORModel() });
      setAi({ busy: false, out });
    } catch { setAi({ busy: false, out: "AI UNAVAILABLE." }); }
  }

  const undated = [...ledger.holdings, ...ledger.closed].filter((h) => h.undated).map((h) => label(h.symbol));
  const splits = [...new Set(b.missing.filter((t) => t.type === "SPLIT").map((t) => label(t.symbol)))];
  const priced = live.some((h) => h.value !== null);
  const gap = twr?.bookPct != null && twr.benchPct != null ? twr.bookPct - twr.benchPct : null;
  const ratioType = type === "SPLIT" || type === "BONUS";
  const rows = useMemo(() => sortTxns(txns).reverse(), [txns]);
  const secLink = (s: string) => (onOpen
    ? <button className="term-panel-sym as-btn" onClick={() => onOpen(isMf(s) ? "139" : "17", s)}>{label(s)}</button>
    : <a className="sec" href={`/module/${isMf(s) ? "139" : "17"}?symbol=${encodeURIComponent(s)}`}>{label(s)}</a>);

  if (!b.ready) return <p className="muted">READING YOUR BOOK…</p>;

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="panel">
        <div className="toolbar" style={{ flexWrap: "wrap" }}>
          <div className="pills" role="group" aria-label="Portfolio">
            {book.portfolios.map((p) => <button key={p.id} className={`pill${book.active === p.id ? " active" : ""}`} aria-pressed={book.active === p.id} onClick={() => { b.commit({ ...book, active: p.id }); setConfirmDel(false); }}>{p.name}</button>)}
            {book.portfolios.length > 1 && <button className={`pill${all ? " active" : ""}`} aria-pressed={all} onClick={() => b.commit({ ...book, active: ALL_PF })}>ALL</button>}
          </div>
          <input className="box" style={{ flex: "0 1 170px", minWidth: 120 }} value={pfName} onChange={(e) => setPfName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPf()} placeholder="NEW PORTFOLIO" aria-label="New portfolio name" />
          <button className="ghost" onClick={addPf}>+ CREATE</button>
          {!all && book.portfolios.length > 1 && (confirmDel
            ? <><button className="ghost neg" onClick={delPf}>DELETE {pfOf(book.active)} AND {txns.length} ENTRIES</button><button className="ghost" onClick={() => setConfirmDel(false)}>KEEP</button></>
            : <button className="ghost" onClick={() => setConfirmDel(true)}>DELETE</button>)}
          <button className="ghost" onClick={b.refresh} disabled={b.loading}>{b.loading ? "PRICING…" : "↻ RE-PRICE"}</button>
        </div>
        {msg && <p className={msg.bad ? "neg" : "muted"} role="status" style={{ margin: "8px 0 0" }}>{msg.text}</p>}
      </div>

      <div className="cells">
        <div className="cell"><div className="lbl">Value</div><div className="val">{priced ? rs(totals.value) : "—"}</div><div className="sub">COST {rs(totals.invested)}</div></div>
        <div className="cell"><div className="lbl">Unrealised P&amp;L</div><div className={`val ${priced ? tone(totals.pnl) : ""}`}>{priced ? rs(totals.pnl, true) : "—"}</div><div className="sub">{priced && totals.invested ? pct((totals.pnl / totals.invested) * 100) : "—"}</div></div>
        <div className="cell"><div className="lbl">Last session</div><div className={`val ${priced ? tone(totals.dayPnl) : ""}`}>{priced ? rs(totals.dayPnl, true) : "—"}</div><div className="sub">CLOSE ON CLOSE</div></div>
        <div className="cell"><div className="lbl">Realised P&amp;L</div><div className={`val ${tone(totals.realised)}`}>{rs(totals.realised, true)}</div><div className="sub">DIVIDENDS {rs(totals.dividends)}</div></div>
        <div className="cell"><div className="lbl">XIRR</div><div className={`val ${tone(b.xirr)}`}>{pct(b.xirr === null ? null : b.xirr * 100)}</div><div className="sub">NIFTY, SAME CASH {pct(b.benchXirr === null ? null : b.benchXirr * 100)}</div></div>
        <div className="cell"><div className="lbl">Time-weighted</div><div className={`val ${tone(twr?.bookPct)}`}>{pct(twr?.bookPct)}</div><div className="sub">NIFTY 50 {pct(twr?.benchPct)}</div></div>
      </div>

      {txns.length > 0 && (
        <div className="panel panel-glow">
          <p className="p-head">Against Nifty 50</p>
          <p style={{ margin: 0, fontSize: 13 }}>
            {b.loading ? "PRICING THE BOOK…" : gap === null ? "ADD A DATED TRADE TO COMPARE THIS BOOK WITH NIFTY 50."
              : `SINCE ${twr?.dates[0]} THE BOOK IS ${Math.abs(gap).toFixed(1)} POINTS ${gap >= 0 ? "AHEAD OF" : "BEHIND"} NIFTY 50, TIME-WEIGHTED.`}
          </p>
          {splits.length > 0 && <p className="neg" style={{ margin: "6px 0 0", fontSize: 12 }}>{splits.join(", ")} SPLIT OR GAVE A BONUS THAT IS NOT IN YOUR LEDGER. P&amp;L AND RETURNS ARE WRONG UNTIL YOU ADD IT BELOW.</p>}
          {undated.length > 0 && <p className="faint" style={{ margin: "6px 0 0", fontSize: 11 }}>LEFT OUT OF XIRR AND TIME-WEIGHTED, NO PURCHASE DATE: {undated.join(", ")}. DELETE THE OPENING ENTRY AND ADD THE REAL BUY TO INCLUDE THEM.</p>}
          {b.failed.length > 0 && <p className="neg" style={{ margin: "6px 0 0", fontSize: 11 }}>NO PRICE FOR {b.failed.map(label).join(", ")}. LEFT OUT OF VALUE AND P&amp;L. <button className="ghost" style={small} onClick={b.refresh}>RETRY</button></p>}
          {!all && ledger.problems.map((p) => <p key={p} className="neg" style={{ margin: "6px 0 0", fontSize: 11 }}>{p}</p>)}
        </div>
      )}

      {twr && twr.dates.length > 1 && (
        <div className="panel">
          <p className="p-head">Growth of 100</p>
          <LineChart height={200} dates={twr.dates} yFmt={(v: number) => v.toFixed(0)} series={[
            { label: "BOOK", color: "var(--amber)", values: twr.book },
            { label: "NIFTY 50", color: "var(--sub)", values: twr.bench, dashed: true },
          ]} />
        </div>
      )}

      <div className="panel">
        <p className="p-head">Holdings — {live.length}</p>
        {live.length === 0 ? <p className="muted">NOTHING HELD. ADD A TRADE OR IMPORT A BROKER FILE BELOW.</p> : (
          <div className="scrollx">
            <table className="plain">
              <thead><tr><th>SEC</th><th style={right}>QTY</th><th style={right}>AVG</th><th style={right}>LAST</th><th style={right}>1D</th><th style={right}>VALUE</th><th style={right}>P&amp;L</th><th style={right}>P&amp;L %</th><th style={right}>REALISED</th><th style={right}>DIV</th><th style={right}>WT</th></tr></thead>
              <tbody>
                {live.map((h) => (
                  <tr key={h.symbol}>
                    <td>{secLink(h.symbol)}</td>
                    <td style={right}>{n2(h.qty)}</td>
                    <td style={right}>{n2(h.avg)}</td>
                    <td style={right}>{h.price === null ? "—" : n2(h.price)}</td>
                    <td style={right} className={tone(h.dayPct)}>{pct(h.dayPct)}</td>
                    <td style={right}>{h.value === null ? "—" : rs(h.value)}</td>
                    <td style={right} className={tone(h.pnl)}>{h.pnl === null ? "—" : rs(h.pnl, true)}</td>
                    <td style={right} className={tone(h.pnlPct)}>{pct(h.pnlPct, 1)}</td>
                    <td style={right} className={tone(h.realised)}>{h.realised ? rs(h.realised, true) : "—"}</td>
                    <td style={right}>{h.dividends ? rs(h.dividends) : "—"}</td>
                    <td style={right}>{h.weight === null ? "—" : `${h.weight.toFixed(1)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {live.some((h) => h.pnl !== null) && (
          <div style={{ marginTop: 12 }}>
            <p className="p-head">P&amp;L by holding</p>
            <HBars rows={live.filter((h) => h.pnl !== null).map((h) => ({ label: label(h.symbol), value: Math.round(h.pnl ?? 0), display: rs(h.pnl ?? 0, true), color: (h.pnl ?? 0) >= 0 ? "var(--green)" : "var(--red)" }))} />
          </div>
        )}
      </div>

      {b.missing.length > 0 && (
        <div className="panel">
          <p className="p-head">Not in your ledger — {b.missing.length}</p>
          <p className="muted" style={{ fontSize: 12 }}>YAHOO LISTS THESE WHILE YOU HELD THE SHARE. ADD THE ONES YOU RECEIVED. A BONUS ALSO SHOWS AS A SPLIT.</p>
          <div className="scrollx" style={{ maxHeight: 260, overflow: "auto" }}>
            <table className="plain">
              <thead><tr><th>DATE</th><th>SEC</th><th>TYPE</th><th style={right}>DETAIL</th><th style={right}>ACT</th></tr></thead>
              <tbody>
                {b.missing.slice(0, 60).map((t) => (
                  <tr key={`${t.symbol}${t.date}${t.type}`}>
                    <td>{t.date}</td><td className="sec">{label(t.symbol)}</td><td>{TYPE_LABEL[t.type]}</td>
                    <td style={right}>{t.type === "DIV" ? `₹${n2(t.price)} × ${n2(t.qty)} = ${rs(t.price * t.qty)}` : `×${n2(t.ratio)} SHARES`}</td>
                    <td style={right}><button className="ghost" style={small} onClick={() => commit({ ...book, txns: [...book.txns, t] }, `${TYPE_LABEL[t.type]} ${label(t.symbol)} ADDED`)}>ADD</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="ghost" style={{ marginTop: 8 }} onClick={() => commit({ ...book, txns: [...book.txns, ...b.missing] }, `${b.missing.length} ENTRIES ADDED`)}>ADD ALL {b.missing.length}</button>
        </div>
      )}

      <div className="panel">
        <p className="p-head">Add an entry</p>
        {all ? <p className="muted">PICK ONE PORTFOLIO ABOVE TO ADD ENTRIES OR IMPORT.</p> : (
          <>
            <div className="toolbar" style={{ flexWrap: "wrap" }}>
              <select className="box" style={{ width: "auto" }} value={type} onChange={(e) => setType(e.target.value as TxnType)} aria-label="Entry type">
                {(["BUY", "SELL", "DIV", "SPLIT", "BONUS"] as TxnType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
              </select>
              <input className="box" style={{ flex: "0 1 150px", minWidth: 110 }} value={sym} onChange={(e) => setSym(e.target.value.toUpperCase())} placeholder={label(symbol)} aria-label="Security" spellCheck={false} />
              <input className="box" style={{ flex: "0 1 150px", minWidth: 130 }} type="date" value={date} max={istToday()} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
              {ratioType ? (
                <>
                  <input className="box" style={{ flex: "0 1 130px", minWidth: 90 }} value={ratioNew} onChange={(e) => setRatioNew(e.target.value)} placeholder={type === "BONUS" ? "BONUS SHARES" : "NEW SHARES"} inputMode="decimal" aria-label={type === "BONUS" ? "Bonus shares" : "New shares"} />
                  <span className="faint">FOR EVERY</span>
                  <input className="box" style={{ flex: "0 1 130px", minWidth: 90 }} value={ratioOld} onChange={(e) => setRatioOld(e.target.value)} placeholder="HELD" inputMode="decimal" aria-label="Shares held" />
                </>
              ) : (
                <>
                  <input className="box" style={{ flex: "0 1 110px", minWidth: 80 }} value={qty} onChange={(e) => setQty(e.target.value)} placeholder="SHARES" inputMode="decimal" aria-label="Shares" />
                  <input className="box" style={{ flex: "0 1 130px", minWidth: 100 }} value={price} onChange={(e) => setPrice(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addTxn()} placeholder={type === "DIV" ? "₹ PER SHARE" : "PRICE ₹"} inputMode="decimal" aria-label={type === "DIV" ? "Dividend per share" : "Price"} />
                  <input className="box" style={{ flex: "0 1 130px", minWidth: 100 }} value={fees} onChange={(e) => setFees(e.target.value)} placeholder={type === "DIV" ? "TDS ₹" : "CHARGES ₹"} inputMode="decimal" aria-label={type === "DIV" ? "Tax deducted" : "Charges"} />
                </>
              )}
              <button className="btn" onClick={addTxn}>+ ADD</button>
            </div>
            <div className="toolbar" style={{ marginTop: 10, flexWrap: "wrap" }}>
              <label className="ghost" style={{ cursor: "pointer", padding: "8px 12px" }}>
                IMPORT BROKER CSV
                <input type="file" accept=".csv,.txt,text/csv" style={{ position: "absolute", width: 1, height: 1, minWidth: 0, opacity: 0 }} onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <span className="faint" style={{ fontSize: 11 }}>TRADEBOOK WITH DATE, SYMBOL, BUY/SELL, QUANTITY AND PRICE. READ ON THIS DEVICE, NEVER UPLOADED.</span>
            </div>
          </>
        )}
        {csv && !all && (
          <div style={{ marginTop: 12 }}>
            <p className="p-head">{csv.file} — {csv.rows.length - csv.header - 1} rows</p>
            <div className="grid grid-3">
              {CSV_FIELDS.map((f) => (
                <label key={f} style={{ fontSize: 11 }}>
                  <span className={REQUIRED.includes(f) && csv.map[f] < 0 ? "neg" : "faint"}>{FIELD_LABEL[f]}{REQUIRED.includes(f) ? "" : " (OPTIONAL)"}</span>
                  <select className="box" value={csv.map[f]} onChange={(e) => setCsv({ ...csv, map: { ...csv.map, [f]: Number(e.target.value) } })}>
                    <option value={-1}>NOT IN FILE</option>
                    {csv.rows[csv.header].map((h, i) => <option key={i} value={i}>{h || `COLUMN ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {!preview ? <p className="neg">MATCH THE FIVE REQUIRED COLUMNS TO GO ON.</p> : (
              <>
                <p style={{ fontSize: 12 }}>{preview.txns.length} TRADES READY. {preview.duplicates} ALREADY IN THE LEDGER. {preview.skipped.length} SKIPPED{preview.skipped.length ? `: ${preview.skipped.slice(0, 4).map((s) => `ROW ${s.row} ${s.why}`).join(", ")}${preview.skipped.length > 4 ? ", …" : ""}` : ""}.</p>
                <div className="scrollx">
                  <table className="plain">
                    <thead><tr><th>DATE</th><th>SEC</th><th>SIDE</th><th style={right}>QTY</th><th style={right}>PRICE</th></tr></thead>
                    <tbody>{preview.txns.slice(0, 5).map((t) => <tr key={t.id}><td>{t.date}</td><td className="sec">{label(t.symbol)}</td><td>{t.type}</td><td style={right}>{n2(t.qty)}</td><td style={right}>{n2(t.price)}</td></tr>)}</tbody>
                  </table>
                </div>
              </>
            )}
            <div className="toolbar" style={{ marginTop: 8 }}>
              <button className="btn" onClick={runImport} disabled={!preview?.txns.length}>IMPORT {preview?.txns.length ?? 0} TRADES</button>
              <button className="ghost" onClick={() => setCsv(null)}>CANCEL</button>
            </div>
          </div>
        )}
      </div>

      {ledger.realised.length > 0 && (
        <div className="panel">
          <p className="p-head">Realised — {ledger.realised.length}</p>
          <div className="scrollx" style={{ maxHeight: 300, overflow: "auto" }}>
            <table className="plain">
              <thead><tr><th>SOLD</th><th>SEC</th><th>BOUGHT</th><th style={right}>QTY</th><th style={right}>COST</th><th style={right}>PROCEEDS</th><th style={right}>P&amp;L</th><th style={right}>HELD</th></tr></thead>
              <tbody>
                {ledger.realised.map((r, i) => (
                  <tr key={i}><td>{r.sellDate}</td><td className="sec">{label(r.symbol)}</td><td>{r.buyDate || "—"}</td><td style={right}>{n2(r.qty)}</td><td style={right}>{rs(r.cost)}</td><td style={right}>{rs(r.proceeds)}</td><td style={right} className={tone(r.pnl)}>{rs(r.pnl, true)}</td><td style={right}>{r.days === null ? "—" : `${r.days}D`}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <div className="panel">
          <p className="p-head">Ledger — {rows.length}</p>
          <div className="toolbar" style={{ marginBottom: 8 }}>
            <ExportButton desk="101" name="Trade ledger" build={() => ({ source: "LEDGER ON THIS DEVICE", head: ["DATE", "PORTFOLIO", "TYPE", "SYMBOL", "QUANTITY", "PRICE", "CHARGES", "RATIO", "TRADE ID"], rows: rows.map((t) => [t.date, pfOf(t.pf), t.type, t.symbol, t.qty, t.price, t.fees, t.ratio, t.ref ?? ""]) })} />
          </div>
          <div className="scrollx" style={{ maxHeight: 420, overflow: "auto" }}>
            <table className="plain">
              <thead><tr><th>DATE</th>{all && <th>PORTFOLIO</th>}<th>TYPE</th><th>SEC</th><th style={right}>QTY</th><th style={right}>PRICE</th><th style={right}>CHARGES</th><th style={right}>AMOUNT</th><th style={right}>ACT</th></tr></thead>
              <tbody>
                {rows.slice(0, showAll ? undefined : 50).map((t) => {
                  const r = t.type === "SPLIT" || t.type === "BONUS";
                  return (
                    <tr key={t.id}>
                      <td>{t.date || "NO DATE"}</td>{all && <td>{pfOf(t.pf)}</td>}<td>{TYPE_LABEL[t.type]}</td><td className="sec">{label(t.symbol)}</td>
                      <td style={right}>{r ? `×${n2(t.ratio)}` : n2(t.qty)}</td><td style={right}>{r ? "—" : n2(t.price)}</td><td style={right}>{t.fees ? n2(t.fees) : "—"}</td><td style={right}>{r ? "—" : rs(t.qty * t.price)}</td>
                      <td style={right}><button className="ghost" style={small} aria-label={`Delete ${TYPE_LABEL[t.type]} ${label(t.symbol)} ${t.date}`} onClick={() => commit({ ...book, txns: book.txns.filter((x) => x.id !== t.id) }, "ENTRY DELETED")}>DEL</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > 50 && !showAll && <button className="ghost" style={{ marginTop: 8 }} onClick={() => setShowAll(true)}>SHOW ALL {rows.length}</button>}
        </div>
      )}

      {live.length > 0 && (
        <div className="panel">
          <p className="p-head">AI analyst</p>
          <button className="btn" onClick={askAI} disabled={ai.busy}>{ai.busy ? "ANALYSING…" : "RUN AI"}</button>
          {ai.out && <pre className="ai" style={{ marginTop: 10 }}>{ai.out}</pre>}
        </div>
      )}
      <p className="faint" style={{ fontSize: 11 }}>
        SALES MATCH THE OLDEST LOT FIRST. CHARGES COUNT IN COST AND PROCEEDS. XIRR NEEDS 90 DAYS OF HISTORY. NIFTY 50 IS THE PRICE INDEX, SO ITS DIVIDENDS ARE MISSING WHILE YOURS ARE COUNTED. PRICES ARE YAHOO&apos;S, EXCHANGE DELAYED. FUNDS USE THE LAST AMFI NAV AND ARE ADDED FROM FUND (139). STORED IN THIS BROWSER ONLY.
      </p>
    </div>
  );
}
