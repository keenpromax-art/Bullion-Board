"use client";

// FUND (139) — any Indian mutual fund from AMFI's NAV file, and NSE-listed ETFs
// against their own NAV. Funds bought here land in the portfolio as MF:<code>.

import { useEffect, useMemo, useState } from "react";
import { LineChart } from "@/components/charts";
import { ExportButton } from "@/components/ExportKit";
import { istToday } from "@/lib/calendar";
import { calendarYears, isMf, mfKey, paysOut, periodReturn, rolling, worstFall, yearlyVol, type EtfRow, type NavPoint, type Scheme } from "@/lib/mf";
import { ALL_PF, heldSymbols, loadBook, newId, saveBook } from "@/lib/portfolio";
import { useDeskFetch } from "@/lib/useDeskFetch";

const right = { textAlign: "right" } as const;
const pct = (v: number | null | undefined, d = 1) => (typeof v === "number" && isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
const tone = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "pos" : "neg");
const n2 = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: 4 }));
const PERIODS: Array<[string, number]> = [["1M", 1 / 12], ["3M", 0.25], ["6M", 0.5], ["1Y", 1], ["3Y", 3], ["5Y", 5], ["10Y", 10]];
type EtfSort = "premium" | "tradedCr" | "symbol";

export default function FundDesk({ symbol }: { symbol: string }) {
  const [tab, setTab] = useState<"FUNDS" | "ETFS">("FUNDS");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [code, setCode] = useState("");
  const [held, setHeld] = useState<string[]>([]);
  useEffect(() => { setHeld(heldSymbols().filter(isMf).map((s) => s.slice(3))); }, []);
  useEffect(() => { if (isMf(symbol)) { setCode(symbol.slice(3)); setTab("FUNDS"); } }, [symbol]);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);

  const found = useDeskFetch<{ rows: Scheme[]; total: number }>(q.length > 1 ? `/api/mf?q=${encodeURIComponent(q)}` : null);
  const mine = useDeskFetch<{ rows: Scheme[] }>(held.length ? `/api/mf?codes=${held.join(",")}` : null);

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="panel">
        <div className="toolbar" style={{ flexWrap: "wrap" }}>
          <div className="pills" role="group" aria-label="Section">{(["FUNDS", "ETFS"] as const).map((t) => <button key={t} className={`pill${tab === t ? " active" : ""}`} aria-pressed={tab === t} onClick={() => setTab(t)}>{t === "FUNDS" ? "MUTUAL FUNDS" : "NSE ETFs"}</button>)}</div>
          {tab === "FUNDS" && <input className="box" style={{ flex: "1 1 240px" }} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="FUND NAME, HOUSE, AMFI CODE OR ISIN" aria-label="Search schemes" spellCheck={false} />}
        </div>
        {tab === "FUNDS" && !!mine.data?.rows.length && <div className="pills" style={{ marginTop: 8 }} role="group" aria-label="Funds you hold">{mine.data.rows.map((s) => <button key={s.code} className={`pill${code === s.code ? " active" : ""}`} aria-pressed={code === s.code} onClick={() => setCode(s.code)}>{s.name}</button>)}</div>}
        {tab === "FUNDS" && q.length > 1 && (
          found.err ? <p className="neg">{found.err} <button className="ghost" onClick={found.reload}>RETRY</button></p>
            : !found.data ? <p className="muted">SEARCHING AMFI…</p>
              : !found.data.rows.length ? <p className="muted">NO SCHEME MATCHES ALL OF THOSE WORDS.</p> : (
                <div className="scrollx" style={{ maxHeight: 260, overflow: "auto", marginTop: 8 }}>
                  <table className="plain">
                    <thead><tr><th>SCHEME</th><th>PLAN</th><th>OPTION</th><th>CATEGORY</th><th style={right}>NAV</th><th style={right}>DATE</th></tr></thead>
                    <tbody>{found.data.rows.map((s) => (
                      <tr key={s.code} className={code === s.code ? "active" : undefined}>
                        <td><button className="term-panel-sym as-btn" onClick={() => { setCode(s.code); setText(""); }}>{s.name}</button></td>
                        <td>{s.plan || "—"}</td><td>{s.option || "—"}</td><td className="faint">{s.category}</td><td style={right}>{n2(s.nav)}</td><td style={right}>{s.date}</td>
                      </tr>))}</tbody>
                  </table>
                </div>
              )
        )}
      </div>
      {tab === "ETFS" ? <Etfs /> : code ? <Fund key={code} code={code} onAdded={() => setHeld(heldSymbols().filter(isMf).map((s) => s.slice(3)))} />
        : <div className="panel"><p className="muted">SEARCH FOR A SCHEME ABOVE, FOR EXAMPLE: PARAG PARIKH FLEXI CAP.</p></div>}
      <p className="faint" style={{ fontSize: 11 }}>NAVS COME FROM AMFI, PUBLISHED ONCE A BUSINESS DAY. RETURNS OVER MORE THAN A YEAR ARE PER YEAR. PAST RETURNS DO NOT TELL YOU THE NEXT ONES. NOT ADVICE.</p>
    </div>
  );
}

function Fund({ code, onAdded }: { code: string; onAdded: () => void }) {
  const [years, setYears] = useState(5);
  const [hold, setHold] = useState(1);
  const { data, err, loading, reload } = useDeskFetch<{ navs: NavPoint[]; gaps: number; scheme: Scheme | null }>(`/api/mf/history?code=${code}&years=${years}`);
  const navs = useMemo(() => data?.navs ?? [], [data]);
  const calc = useMemo(() => ({
    periods: PERIODS.map(([l, y]) => ({ l, v: periodReturn(navs, y) })), roll: rolling(navs, hold), cal: calendarYears(navs), fall: worstFall(navs), vol: yearlyVol(navs),
  }), [navs, hold]);
  if (!data) return <div className="panel">{loading ? <p className="muted">READING {years} YEARS OF NAVS FROM AMFI…</p> : <p className="neg">{err} <button className="ghost" onClick={reload}>RETRY</button></p>}</div>;
  const s = data.scheme, last = navs[navs.length - 1], prev = navs[navs.length - 2];
  const p = (l: string) => calc.periods.find((x) => x.l === l)?.v ?? null;
  const cagr = `${hold}-YEAR`;

  return (
    <>
      <div className="cells">
        <div className="cell"><div className="lbl">NAV</div><div className="val">₹{n2(last.nav)}</div><div className="sub"><span className={tone(prev && last.nav - prev.nav)}>{prev ? pct((last.nav / prev.nav - 1) * 100, 2) : "—"}</span> {last.date}</div></div>
        {(["1Y", "3Y", "5Y"] as const).map((l) => <div className="cell" key={l}><div className="lbl">{l} return</div><div className={`val ${tone(p(l)) ?? ""}`}>{pct(p(l))}</div><div className="sub">{l === "1Y" ? "total" : "a year"}</div></div>)}
        <div className="cell"><div className="lbl">Volatility</div><div className="val">{calc.vol === null ? "—" : `${calc.vol.toFixed(1)}%`}</div><div className="sub">a year, last 250 NAVs</div></div>
        <div className="cell"><div className="lbl">Worst fall</div><div className="val neg">{pct(calc.fall?.pct)}</div><div className="sub">{calc.fall ? `${calc.fall.from.slice(0, 7)} TO ${calc.fall.to.slice(0, 7)}` : "—"}</div></div>
      </div>

      <div className="panel panel-glow">
        <p className="p-head">{s?.name ?? `SCHEME ${code}`}</p>
        <p style={{ margin: 0, fontSize: 12 }} className="muted">{s ? [s.house, s.category, s.plan, s.option, `AMFI ${s.code}`].filter(Boolean).join(" · ") : `AMFI ${code}`}</p>
        <p style={{ margin: "8px 0 0", fontSize: 13 }}>{calc.roll
          ? `OF ${calc.roll.values.length.toLocaleString("en-IN")} ${cagr} HOLDING PERIODS SINCE ${navs[0].date}, ${calc.roll.negative.toFixed(0)}% LOST MONEY. THE MIDDLE ONE MADE ${pct(calc.roll.median)}${hold > 1 ? " A YEAR" : ""}.`
          : `THE HISTORY LOADED IS TOO SHORT FOR ${cagr} HOLDING PERIODS. PICK A LONGER RANGE.`}</p>
        {s && paysOut(s) && <p className="neg" style={{ margin: "6px 0 0", fontSize: 11 }}>THIS PLAN PAYS MONEY OUT OF ITS NAV, SO THESE RETURNS LEAVE THE PAYOUTS OUT. USE THE GROWTH OPTION TO JUDGE THE FUND.</p>}
        {data.gaps > 0 && <p className="neg" style={{ margin: "6px 0 0", fontSize: 11 }}>AMFI DID NOT SEND PART OF THIS HISTORY. FIGURES THAT NEED IT SHOW — OR LEAVE THOSE DAYS OUT. <button className="ghost" onClick={reload}>RETRY</button></p>}
      </div>

      <div className="panel">
        <p className="p-head">NAV</p>
        <div className="toolbar" style={{ marginBottom: 8, flexWrap: "wrap" }}>
          <div className="pills" role="group" aria-label="History loaded">{[1, 3, 5, 10, 15].map((y) => <button key={y} className={`pill${years === y ? " active" : ""}`} aria-pressed={years === y} onClick={() => setYears(y)}>{y}Y</button>)}</div>
          {loading && <span className="faint" style={{ fontSize: 11 }}>LOADING…</span>}
          <ExportButton desk="139" name={`NAV ${s?.name ?? code}`} build={() => ({ head: ["DATE", "NAV"], rows: navs.map((x) => [x.date, x.nav]) })} />
        </div>
        <LineChart height={190} dates={navs.map((x) => x.date)} yFmt={(v: number) => v.toFixed(v < 100 ? 2 : 0)} series={[{ label: "NAV", color: "var(--amber)", values: navs.map((x) => x.nav) }]} />
      </div>

      <div className="grid grid-2">
        <div className="panel">
          <p className="p-head">Rolling returns</p>
          <div className="pills" role="group" aria-label="Holding period" style={{ marginBottom: 8 }}>{[1, 3, 5].map((y) => <button key={y} className={`pill${hold === y ? " active" : ""}`} aria-pressed={hold === y} onClick={() => setHold(y)}>{y}Y HELD</button>)}</div>
          {calc.roll ? (
            <>
              <LineChart height={150} dates={calc.roll.dates} yFmt={(v: number) => `${v.toFixed(0)}%`} series={[{ label: `${cagr} RETURN`, color: "var(--sec)", values: calc.roll.values }]} />
              <div className="kv"><span>WORST</span><span className={tone(calc.roll.min)}>{pct(calc.roll.min)}</span></div>
              <div className="kv"><span>MIDDLE</span><span className={tone(calc.roll.median)}>{pct(calc.roll.median)}</span></div>
              <div className="kv"><span>BEST</span><span className={tone(calc.roll.max)}>{pct(calc.roll.max)}</span></div>
            </>
          ) : <p className="muted">NEEDS MORE THAN {hold} {hold > 1 ? "YEARS" : "YEAR"} OF NAVS.</p>}
        </div>
        <div className="panel">
          <p className="p-head">Returns to {last.date}</p>
          <table className="plain" style={{ minWidth: 0 }}><tbody>
            {calc.periods.map((x) => <tr key={x.l}><td>{x.l}{["3Y", "5Y", "10Y"].includes(x.l) ? <span className="faint"> A YEAR</span> : ""}</td><td style={right} className={tone(x.v)}>{pct(x.v)}</td></tr>)}
            {calc.cal.map((y) => <tr key={y.year}><td>{y.year}{y.partial ? <span className="faint"> SO FAR</span> : ""}</td><td style={right} className={tone(y.ret)}>{pct(y.ret)}</td></tr>)}
          </tbody></table>
        </div>
      </div>
      <AddFund code={code} name={s?.name ?? code} navs={navs} onAdded={onAdded} />
    </>
  );
}

function AddFund({ code, name, navs, onAdded }: { code: string; name: string; navs: NavPoint[]; onAdded: () => void }) {
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [date, setDate] = useState(istToday());
  const [units, setUnits] = useState("");
  const [nav, setNav] = useState("");
  const [msg, setMsg] = useState("");
  const onDay = navs.find((x) => x.date === date)?.nav ?? null;
  function add() {
    const u = Number(units.replace(/,/g, "")), price = nav.trim() ? Number(nav.replace(/,/g, "")) : onDay;
    const book = loadBook();
    if (!(u > 0)) return setMsg("ENTER THE UNITS FROM YOUR STATEMENT.");
    if (!price || !(price > 0)) return setMsg(`AMFI HAS NO NAV LOADED FOR ${date}. TYPE THE ONE ON YOUR STATEMENT.`);
    if (!date || date > istToday()) return setMsg("CHECK THE DATE.");
    const pf = book.active === ALL_PF ? book.portfolios[0].id : book.active;
    if (side === "SELL") {
      const have = book.txns.filter((t) => t.pf === pf && t.symbol === mfKey(code) && t.date <= date).reduce((a, t) => a + (t.type === "SELL" ? -t.qty : t.type === "BUY" || t.type === "OPEN" ? t.qty : 0), 0);
      if (u > have + 1e-6) return setMsg(`ONLY ${n2(have)} UNITS HELD ON ${date}.`);
    }
    const ok = saveBook({ ...book, txns: [...book.txns, { id: newId(), pf, type: side, symbol: mfKey(code), date, qty: u, price, fees: 0, ratio: 1 }] });
    setMsg(ok ? `${side} OF ${n2(u)} UNITS SAVED TO ${book.portfolios.find((p) => p.id === pf)?.name ?? "PORTFOLIO"}.` : "THIS BROWSER REFUSED TO SAVE.");
    if (ok) { setUnits(""); setNav(""); onAdded(); }
  }
  return (
    <div className="panel">
      <p className="p-head">Add to portfolio</p>
      <div className="toolbar" style={{ flexWrap: "wrap" }}>
        <select className="box" style={{ width: "auto" }} aria-label="Buy or sell" value={side} onChange={(e) => setSide(e.target.value as "BUY" | "SELL")}><option>BUY</option><option>SELL</option></select>
        <input className="box" style={{ flex: "0 1 150px" }} type="date" max={istToday()} value={date} aria-label="Date" onChange={(e) => setDate(e.target.value)} />
        <input className="box" style={{ flex: "0 1 120px" }} inputMode="decimal" value={units} placeholder="UNITS" aria-label="Units" onChange={(e) => setUnits(e.target.value)} />
        <input className="box" style={{ flex: "0 1 150px" }} inputMode="decimal" value={nav} placeholder={onDay ? `NAV ${onDay}` : "NAV ₹"} aria-label="NAV" onChange={(e) => setNav(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button className="btn" onClick={add}>+ ADD</button>
        <span className="faint" role="status" style={{ fontSize: 11 }}>{msg || `${name.toUpperCase()}. KEPT IN THIS BROWSER ONLY.`}</span>
      </div>
    </div>
  );
}

function Etfs() {
  const { data, err, loading, reload } = useDeskFetch<{ rows: EtfRow[]; gaps: string[]; date: string }>("/api/mf?etf=1");
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<{ k: EtfSort; desc: boolean }>({ k: "tradedCr", desc: true });
  const rows = useMemo(() => {
    const w = find.toLowerCase();
    return (data?.rows ?? []).filter((r) => `${r.symbol} ${r.name} ${r.tracks}`.toLowerCase().includes(w)).sort((a, b) => {
      if (sort.k === "symbol") return a.symbol.localeCompare(b.symbol) * (sort.desc ? -1 : 1);
      const x = a[sort.k], y = b[sort.k];
      return x === null ? 1 : y === null ? -1 : sort.desc ? y - x : x - y;
    });
  }, [data, find, sort]);
  if (!data) return <div className="panel">{loading ? <p className="muted">MATCHING NSE ETFs WITH AMFI NAVS…</p> : <p className="neg">{err} <button className="ghost" onClick={reload}>RETRY</button></p>}</div>;
  const known = data.rows.filter((r) => r.premium !== null), far = known.filter((r) => Math.abs(r.premium!) >= 2), thin = data.rows.filter((r) => r.tradedCr !== null && r.tradedCr < 0.1);
  const th = (k: EtfSort, label: string, st?: typeof right) => <th style={st} aria-sort={sort.k === k ? (sort.desc ? "descending" : "ascending") : "none"}><button className="th-sort" onClick={() => setSort({ k, desc: sort.k === k ? !sort.desc : k !== "symbol" })}>{label}{sort.k === k ? (sort.desc ? " ▼" : " ▲") : ""}</button></th>;
  return (
    <>
      <div className="cells">
        <div className="cell"><div className="lbl">ETFs listed</div><div className="val">{data.rows.length}</div><div className="sub">on NSE</div></div>
        <div className="cell"><div className="lbl">2% or more off NAV</div><div className="val">{far.length}</div><div className="sub">of {known.length} compared</div></div>
        <div className="cell"><div className="lbl">Under ₹10 lakh traded</div><div className="val">{thin.length}</div><div className="sub">on {data.date || "—"}</div></div>
      </div>
      <div className="panel panel-glow"><p className="p-head">Read</p><p style={{ margin: 0, fontSize: 13 }}>{far.length ? `${far.length} ETFs CLOSED 2% OR MORE AWAY FROM WHAT THEY HOLD. BUYING ABOVE NAV MEANS PAYING MORE THAN THE BASKET IS WORTH.` : "NO ETF CLOSED 2% OR MORE AWAY FROM ITS NAV."}</p>
        {data.gaps.map((g) => <p key={g} className="neg" style={{ margin: "6px 0 0", fontSize: 11 }}>{g}. <button className="ghost" onClick={reload}>RETRY</button></p>)}</div>
      <div className="panel">
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <input className="box" style={{ flex: "1 1 200px" }} value={find} placeholder="FILTER: GOLD, NASDAQ, BANK…" aria-label="Filter ETFs" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <ExportButton desk="139" name="NSE ETFs" build={() => ({ head: ["SYMBOL", "NAME", "TRACKS", "CLOSE", "NAV", "NAV DATE", "PREMIUM %", "TRADED CR"], rows: rows.map((r) => [r.symbol, r.name, r.tracks, r.close, r.nav, r.navDate, r.premium, r.tradedCr]) })} />
        </div>
        {!rows.length ? <p className="muted">NO ETF MATCHES.</p> : (
          <div className="scrollx" style={{ maxHeight: 560, overflow: "auto" }}>
            <table className="plain">
              <thead><tr>{th("symbol", "SEC")}<th>FUND</th><th style={right}>CLOSE</th><th style={right}>NAV</th>{th("premium", "OFF NAV", right)}{th("tradedCr", "TRADED ₹ CR", right)}</tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.symbol}><td><a className="sec" href={`/module/17?symbol=${encodeURIComponent(`${r.symbol}.NS`)}`}>{r.symbol}</a></td><td className="faint">{r.name}</td><td style={right}>{n2(r.close)}</td><td style={right}>{n2(r.nav)}</td>
                  <td style={{ ...right, color: r.premium !== null && Math.abs(r.premium) >= 2 ? "var(--amber)" : undefined }}>{pct(r.premium, 2)}</td><td style={right}>{r.tradedCr === null ? "—" : r.tradedCr.toFixed(2)}</td></tr>))}</tbody>
            </table>
          </div>
        )}
        <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>NSE CLOSE AND AMFI NAV FOR THE SAME DAY. OVERSEAS FUNDS: FOREIGN MARKETS CLOSE AT OTHER HOURS, AND LIMITS ON NEW UNITS CAN KEEP THE PRICE FAR ABOVE NAV.</p>
      </div>
    </>
  );
}
