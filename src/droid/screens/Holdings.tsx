"use client";

// PORTFOLIO (S12b) — the same book as desk 101, read and edited by thumb. All
// maths is lib/portfolio through useBook; broker CSV import stays on the desk.

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { istToday } from "@/lib/calendar";
import { isMf } from "@/lib/mf";
import { ALL_PF, heldOn, newId, type Txn } from "@/lib/portfolio";
import { useBook, type LiveHolding } from "@/lib/useBook";
import { useApi } from "../lib/quotes";
import { chg, dir, num, pct } from "../lib/format";
import { ListRow, MetricList, StatStrip, Verdict } from "../ui/Cards";
import { EmptyState, H, Note, Pills, Skeleton } from "../ui/Pills";
import Sheet from "../ui/Sheet";

type Side = "BUY" | "SELL";
const rs = (v: number | null, sign = false) =>
  v === null ? "—" : `${v < 0 ? "-" : sign && v > 0 ? "+" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const units = (q: number) => num(q, q % 1 ? 3 : 0);
const toned = (v: number | null, text: string) => <span className={v === null ? undefined : dir(v)}>{text}</span>;

export default function Holdings() {
  const router = useRouter();
  const b = useBook();
  const { book, live, totals, ledger, label } = b;
  const [view, setView] = useState<LiveHolding | null>(null);
  const [trade, setTrade] = useState<{ side: Side; symbol: string } | null>(null);
  const [msg, setMsg] = useState("");
  const all = book.active === ALL_PF;
  const mine = useMemo(
    () => (view ? b.txns.filter((t) => t.symbol === view.symbol).sort((x, y) => y.date.localeCompare(x.date)) : []),
    [view, b.txns]
  );
  if (!b.ready) return <Skeleton rows={4} height={70} />;

  const priced = live.some((h) => h.value !== null);
  const gap = b.twr?.bookPct != null && b.twr.benchPct != null ? b.twr.bookPct - b.twr.benchPct : null;
  // An unrecorded split leaves the share count wrong, so no figure built on it is called.
  const splits = [...new Set(b.missing.filter((t) => t.type === "SPLIT" || t.type === "BONUS").map((t) => label(t.symbol)))];
  const save = (t: Txn) => {
    const ok = b.commit({ ...book, txns: [...book.txns, t] });
    setMsg(ok ? `${t.type} SAVED` : "THIS BROWSER REFUSED TO SAVE");
    if (ok) setTrade(null);
  };
  const start = (side: Side, symbol: string) => { setView(null); setTrade({ side, symbol }); };

  return (
    <div>
      <div className="dx-toolbar"><span className="dx-meta">EXCHANGE DELAYED</span><button className="dx-btn dx-ghost" aria-label="Refresh prices" onClick={b.refresh} disabled={b.loading}>{b.loading ? "PRICING…" : "⟳ REFRESH"}</button></div>
      {book.portfolios.length > 1 && (
        <Pills ariaLabel="Portfolio" value={book.active} onChange={(id) => b.commit({ ...book, active: id })}
          items={[...book.portfolios.map((p) => ({ id: p.id, label: p.name })), { id: ALL_PF, label: "ALL" }]} />
      )}
      {live.length > 0 && (
        <StatStrip cols={2} cells={[
          { label: "VALUE", value: priced ? rs(totals.value) : "—", sub: `COST ${rs(totals.invested)}` },
          { label: "LAST SESSION", value: priced ? toned(totals.dayPnl, rs(totals.dayPnl, true)) : "—", sub: "CLOSE ON CLOSE" },
          { label: "UNREALISED", value: priced ? toned(totals.pnl, rs(totals.pnl, true)) : "—", sub: priced && totals.invested ? pct((totals.pnl / totals.invested) * 100, 1, true) : "—" },
          { label: "XIRR", value: b.xirr === null ? "—" : toned(b.xirr, pct(b.xirr * 100, 1, true)), sub: `NIFTY ${b.benchXirr === null ? "—" : pct(b.benchXirr * 100, 1, true)}` },
        ]} />
      )}
      {splits.length > 0 ? <Verdict>A SPLIT OR BONUS IN {splits.join(", ")} IS NOT IN YOUR LEDGER, SO VALUE, P&amp;L AND XIRR ARE WRONG UNTIL YOU ADD IT.</Verdict> : gap !== null && <Verdict>SINCE {b.twr?.dates[0]} THE BOOK IS {Math.abs(gap).toFixed(1)} POINTS {gap >= 0 ? "AHEAD OF" : "BEHIND"} NIFTY 50, TIME-WEIGHTED.</Verdict>}
      {b.failed.length > 0 && <Note>NO PRICE FOR {b.failed.map(label).join(", ")}. LEFT OUT OF VALUE AND P&amp;L.</Note>}
      {b.missing.length > 0 && (
        <div className="dx-inline">
          <Note>{b.missing.length} DIVIDENDS OR SPLITS ARE NOT IN YOUR LEDGER. SEE THEM ON THE <Link href="/d/101">FULL DESK</Link>.</Note>
          <span className="dx-spacer" />
          <button className="dx-btn dx-ghost" onClick={() => setMsg(b.commit({ ...book, txns: [...book.txns, ...b.missing] }) ? `${b.missing.length} ENTRIES ADDED` : "THIS BROWSER REFUSED TO SAVE")}>ADD ALL</button>
        </div>
      )}

      <H right={<button className="dx-btn" disabled={all} onClick={() => start("BUY", "")}>＋ TRADE</button>}>HOLDINGS · {live.length}</H>
      {all && <Note>PICK ONE PORTFOLIO TO ADD A TRADE.</Note>}
      {msg && <Note>{msg}</Note>}
      {!live.length ? (
        <EmptyState title="NOTHING HELD" desc="ADD A TRADE HERE, OR IMPORT A BROKER FILE ON THE FULL DESK." action={<Link className="dx-btn" href="/d/101">OPEN FULL DESK</Link>} />
      ) : (
        <div className="dx-list">
          {live.map((h) => (
            <ListRow key={h.symbol} symbol={label(h.symbol)} onClick={() => setView(h)}
              name={`${units(h.qty)} @ ${num(h.avg)}${h.weight === null ? "" : ` · ${h.weight.toFixed(0)}%`}`}
              right={rs(h.value)}
              rightSub={<span className={dir(h.pnl)}>{h.pnl === null ? "—" : `${rs(h.pnl, true)} ${pct(h.pnlPct, 1, true)}`}</span>} />
          ))}
        </div>
      )}
      {ledger.problems.length > 0 && <Note>{ledger.problems.join(" ")}</Note>}
      <div className="dx-inline" style={{ marginTop: 12, flexWrap: "wrap" }}>
        <Link className="dx-pill" href="/d/101">LEDGER + IMPORT</Link>
        <Link className="dx-pill" href="/d/136">RISK</Link>
        <Link className="dx-pill" href="/d/139">FUNDS</Link>
        <Link className="dx-pill" href="/fi/portfolio">BONDS</Link>
      </div>
      <Note>
        STORED IN THIS BROWSER ONLY. SALES MATCH THE OLDEST LOT FIRST. PRICES ARE YAHOO&apos;S, EXCHANGE DELAYED; FUNDS USE
        THE LAST AMFI NAV. REALISED {rs(totals.realised, true)}, DIVIDENDS {rs(totals.dividends)}.
      </Note>

      <Sheet open={!!view} onClose={() => setView(null)} title={view ? label(view.symbol) : ""}>
        {view && (
          <>
            <MetricList rows={[
              { label: "LAST", value: num(view.price) },
              { label: "1 DAY", value: chg(view.dayPct), tone: view.dayPct ?? undefined },
              { label: "COST", value: rs(view.invested) },
              { label: "P&L", value: rs(view.pnl, true), tone: view.pnl ?? undefined },
              { label: "REALISED", value: rs(view.realised, true) },
              { label: "DIVIDENDS", value: rs(view.dividends) },
            ]} />
            <div className="dx-inline" style={{ margin: "10px 0" }}>
              <button className="dx-btn" onClick={() => router.push(isMf(view.symbol) ? `/d/139?symbol=${view.symbol}` : `/s/${encodeURIComponent(view.symbol)}`)}>OPEN</button>
              {!all && <button className="dx-btn dx-ghost" onClick={() => start("BUY", view.symbol)}>BUY</button>}
              {!all && <button className="dx-btn dx-ghost" onClick={() => start("SELL", view.symbol)}>SELL</button>}
            </div>
            <div className="dx-list">
              {mine.slice(0, 20).map((t) => (
                <div key={t.id} className="dx-row">
                  <span className="dx-name">{t.date || "NO DATE"} · {t.type}</span>
                  <span className="dx-right">{t.type === "SPLIT" || t.type === "BONUS" ? `×${num(t.ratio)}` : `${units(t.qty)} @ ${num(t.price)}`}</span>
                </div>
              ))}
            </div>
            {mine.length > 20 && <Note>NEWEST 20 OF {mine.length}. THE REST ARE ON THE FULL DESK.</Note>}
          </>
        )}
      </Sheet>
      <TradeSheet key={trade ? `${trade.side}${trade.symbol}` : "shut"} trade={trade} onClose={() => setTrade(null)} pf={book.active} txns={b.txns} label={label} onSave={save} />
    </div>
  );
}

function TradeSheet({ trade, onClose, pf, txns, label, onSave }: {
  trade: { side: Side; symbol: string } | null;
  onClose: () => void;
  pf: string;
  txns: Txn[];
  label: (s: string) => string;
  onSave: (t: Txn) => void;
}) {
  const [side, setSide] = useState<Side>(trade?.side ?? "BUY");
  const [symbol, setSymbol] = useState(trade?.symbol ?? "");
  const [picked, setPicked] = useState("");
  const [q, setQ] = useState("");
  const [date, setDate] = useState(istToday());
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [fees, setFees] = useState("");
  const [err, setErr] = useState("");
  const ask = q.trim().length > 1 && !symbol;
  const stocks = useApi<{ rows?: Array<{ symbol: string; name: string }> }>(`/api/lookup?q=${encodeURIComponent(q.trim())}`, ask);
  const funds = useApi<{ rows?: Array<{ code: string; name: string; plan: string; option: string }> }>(`/api/mf?q=${encodeURIComponent(q.trim())}`, ask);
  // Yahoo lists funds under bare codes such as 0P0000TDG7.BO; AMFI's named rows cover them.
  const shares = (stocks.data?.rows ?? []).filter((r) => !/^0P/.test(r.symbol));
  const n = (s: string) => Number(s.replace(/,/g, ""));

  function go() {
    if (!symbol) return setErr("PICK A SECURITY FROM THE LIST.");
    if (!date || date > istToday()) return setErr("CHECK THE DATE.");
    if (!(n(qty) > 0) || !(n(price) > 0)) return setErr("ENTER QUANTITY AND PRICE.");
    const f = fees.trim() ? n(fees) : 0;
    if (!(f >= 0)) return setErr("CHECK THE CHARGES.");
    const held = heldOn(txns, symbol, date);
    if (side === "SELL" && n(qty) > held + 1e-6) return setErr(`ONLY ${units(held)} HELD ON ${date}.`);
    onSave({ id: newId(), pf, type: side, symbol, date, qty: n(qty), price: n(price), fees: f, ratio: 1 });
  }

  return (
    <Sheet open={!!trade} onClose={onClose} title="ADD A TRADE" footer={<button className="dx-btn" style={{ width: "100%" }} onClick={go}>SAVE {side}</button>}>
      <div className="dx-col">
        <Pills ariaLabel="Side" value={side} onChange={(v) => setSide(v as Side)} items={[{ id: "BUY", label: "BUY" }, { id: "SELL", label: "SELL" }]} />
        {symbol ? (
          <div className="dx-inline">
            <span className="dx-sym dx-ellipsis">{picked || label(symbol)}</span>
            <span className="dx-spacer" />
            <button className="dx-btn dx-ghost" onClick={() => { setSymbol(""); setPicked(""); setQ(""); }}>CHANGE</button>
          </div>
        ) : (
          <div className="dx-searchbar">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="SHARE OR FUND NAME" aria-label="Find a share or fund" autoComplete="off" spellCheck={false} />
          </div>
        )}
        {ask && (
          <div className="dx-list">
            {shares.slice(0, 5).map((r) => <ListRow key={r.symbol} symbol={r.symbol.replace(/\.NS$/, "")} name={r.name} onClick={() => setSymbol(r.symbol)} />)}
            {(funds.data?.rows ?? []).slice(0, 5).map((r) => <ListRow key={r.code} symbol={r.name} name={`FUND · ${[r.plan, r.option].filter(Boolean).join(" · ")}`} onClick={() => { setSymbol(`MF:${r.code}`); setPicked(r.name); }} />)}
            {!stocks.loading && !funds.loading && !shares.length && !funds.data?.rows?.length && <Note>NO MATCH.</Note>}
          </div>
        )}
        <div className="dx-searchbar"><input type="date" value={date} max={istToday()} onChange={(e) => setDate(e.target.value)} aria-label="Trade date" /></div>
        <div className="dx-searchbar"><input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={isMf(symbol) ? "UNITS" : "SHARES"} aria-label="Quantity" /></div>
        <div className="dx-searchbar"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={isMf(symbol) ? "NAV ₹" : "PRICE ₹"} aria-label="Price" /></div>
        <div className="dx-searchbar"><input inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} placeholder="CHARGES ₹, OPTIONAL" aria-label="Charges" /></div>
        {err && <span className="dx-down" role="alert" style={{ fontSize: 12 }}>{err}</span>}
      </div>
    </Sheet>
  );
}
