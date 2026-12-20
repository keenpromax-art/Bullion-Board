"use client";

// BULLION DROID — FIXED INCOME screens (SPEC.md §2/§5/§6).
// Touch-first IA; all data, yields and formats come from the same /api/fi/*
// surface and helpers as the terminal desks, so both show the same numbers.

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  bp, cr, decimalPct, maturityText, num, pct, rs, useFiHoldings, weightBy, YieldCurveSvg, yieldText,
} from "@/components/fi/shared";
import {
  accruedInterest, bondRisk, dv01, expectedCreditLoss, generateCashflows, horizonReturn, impliedDefaultRate, spreadTrade, ytm,
} from "@/lib/fi/math";
import type { Bond } from "@/lib/fi/types";
import { useApi } from "../lib/quotes";
import { chg } from "../lib/format";
import { EmptyState, ErrorState, H, Note, Pills, Skeleton } from "../ui/Pills";
import { StatStrip, Verdict } from "../ui/Cards";

interface FiApi {
  data: Record<string, any>;
  generatedAt: string;
  legs: Array<{ errors: string[]; observations: Array<{ source: string; classification: string }> }>;
}

const ok = (v: unknown): v is number => typeof v === "number" && isFinite(v);
const years = (t: unknown) => (!ok(t) ? "—" : t < 1 ? `${Number((t * 12).toFixed(1))}M` : `${Number(t.toFixed(1))}Y`);

const JUMPS = [
  ["/fi/gsec", "G-SEC"], ["/fi/curve", "CURVE"], ["/fi/value", "REL VALUE"], ["/fi/money", "MONEY MKT"],
  ["/fi/screener", "BONDS"], ["/fi/credit", "CREDIT"], ["/fi/auctions", "AUCTIONS"], ["/fi/portfolio", "RISK"],
];

/** Screen frame: title, link to the full desk, and the load / error states. */
function Screen({ title, desk, api, controls, children }: {
  title: string; desk: string; api: { data: FiApi | null; loading: boolean; error: string | null; refresh: () => void };
  controls?: ReactNode; children: ReactNode;
}) {
  const errors = api.data?.legs.flatMap((l) => l.errors) ?? [];
  const sources = [...new Set((api.data?.legs ?? []).flatMap((l) => l.observations.map((o) => `${o.source} ${o.classification}`)))];
  return (
    <div className="dx-col">
      <div className="dx-toolbar"><span className="dx-meta">{title}</span><Link className="dx-btn dx-ghost" href={`/d/${desk}`}>FULL DESK ▸</Link></div>
      {controls}
      {api.loading && !api.data ? <Skeleton rows={4} height={56} /> : null}
      {api.error ? <ErrorState what="FI TAPE" retry={api.refresh} detail={api.error} /> : null}
      {api.data && <>
        {children}
        <Note>
          SOURCES: {sources.slice(0, 5).join(" · ") || "NONE"}. {errors.slice(0, 1).join(" ")} BUILT {api.data.generatedAt.slice(11, 19)} UTC. MODELLED VALUES ARE NOT LIVE PRICES.
        </Note>
      </>}
    </div>
  );
}

function Row({ title, sub, value, right, href }: { title: string; sub?: string; value?: string; right?: ReactNode; href?: string }) {
  const inner = (
    <>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="dx-sub dx-ellipsis">{title}</div>
        {sub && <div className="dx-sub" style={{ color: "var(--dx-faint)", fontSize: 10.5 }}>{sub}</div>}
      </div>
      <div style={{ textAlign: "right" }}>
        {value && <div className="dx-mono-num">{value}</div>}
        {right}
      </div>
    </>
  );
  if (!href) return <div className="dx-row" style={{ cursor: "default" }}>{inner}</div>;
  return href.startsWith("http")
    ? <a href={href} target="_blank" rel="noopener noreferrer" className="dx-row dx-tap">{inner}</a>
    : <Link href={href} className="dx-row dx-tap">{inner}</Link>;
}

const Sub = ({ children }: { children: ReactNode }) => <span className="dx-sub" style={{ fontSize: 10.5 }}>{children}</span>;

const cell = (q: any) => ({ label: q?.label ?? "—", value: decimalPct(q?.value), sub: `${q?.stale ? "STALE · " : ""}${q?.observedAt || "NO PRINT"}` });

function BondRow({ b }: { b: any }) {
  return (
    <Row title={b.type === "CORP" ? `${b.name} · ${b.issuer}` : b.name} sub={`${b.taxFree ? "TAX-FREE? · " : b.bucket && b.bucket !== "UNRATED" ? `${b.bucket} · ` : ""}${maturityText(b)} · ${b.tradedToday ? "TRADED TODAY" : "OLD PRINT"}`}
      value={yieldText(b)} right={<Sub>{num(b.marketPrice)} · {b.tradedToday ? chg(b.changePct) : bp(b.spread)}</Sub>}
      href={`/fi/bond/${encodeURIComponent(b.isin)}`} />
  );
}

function AuctionRow({ a }: { a: any }) {
  return <Row title={a.name} sub={`${a.auctionDate} · COVER ${ok(a.cover) ? `${a.cover.toFixed(2)}x` : "—"}${ok(a.devolvedCr) && a.devolvedCr > 0 ? ` · DEVOLVED ${cr(a.devolvedCr)}` : ""}`} value={decimalPct(a.cutoffYield)} right={<Sub>{cr(a.acceptedCr)}</Sub>} href={a.href} />;
}

const UpcomingRow = ({ u }: { u: any }) => <Row title={u.name} sub={`AUCTION ${u.auctionDate || "—"}`} value={cr(u.amountCr)} right={<Sub>RBI NOTICE ↗</Sub>} href={u.href} />;

export function FiOverview() {
  const api = useApi<FiApi>("/api/fi/overview");
  const d = api.data?.data ?? {};
  const find = (id: string) => (d.rates ?? []).find((r: any) => r.id === id);
  const corp: any[] = d.tape?.corporate ?? [];
  return (
    <Screen title="FIXED INCOME" desk="120" api={api} controls={
      <div className="dx-pills">{JUMPS.map(([href, label]) => <Link key={href} className="dx-pill" href={href}>{label}</Link>)}</div>
    }>
      <StatStrip cols={2} cells={["IN_10Y", "CALL", "US_10Y", "US_CORP_AAA"].map((id) => cell(find(id)))} />
      <Verdict>INDIA 1S10S {bp(d.slopeIndia)} · INDIA OVER US 10Y {bp(d.indiaUsSpread)} · CALL {decimalPct(d.money?.call)} IN A {decimalPct(d.money?.sdf)}–{decimalPct(d.money?.msf)} CORRIDOR</Verdict>
      <H>NEXT AUCTIONS</H>
      {(d.upcoming ?? []).map((u: any, i: number) => <UpcomingRow key={i} u={u} />)}
      {!(d.upcoming ?? []).length && <Note>NO OPEN NOTICE IN RBI&apos;S CURRENT INDEX.</Note>}
      <H>MOST TRADED CORPORATES</H>
      {corp.map((b) => <BondRow key={b.isin} b={b} />)}
      {!corp.length && <EmptyState title="NO CORPORATE TRADES" desc="NSE DEBT FEED EMPTY OR UNAVAILABLE — NO PRICES INVENTED." />}
    </Screen>
  );
}

export function GsecMonitor() {
  const [kind, setKind] = useState("gsec");
  const api = useApi<FiApi>(`/api/fi/gsec?kind=${kind}`);
  const d = api.data?.data ?? {};
  const bonds: any[] = d.bonds ?? [];
  return (
    <Screen title="GOVERNMENT BONDS" desk="122" api={api} controls={
      <Pills items={[{ id: "gsec", label: "G-SEC" }, { id: "tbills", label: "T-BILL" }, { id: "sdl", label: "STATE (SDL)" }]} value={kind} onChange={setKind} />
    }>
      <StatStrip cols={2} cells={[cell(d.benchmark), { label: "TRADED / LISTED", value: `${num(d.tradedToday, 0)} / ${num(d.listed, 0)}`, sub: d.asOf || "NO TAPE STAMP" }]} />
      <Note>{d.kind === "tbills" ? "YIELD IS COMPUTED ONLY FOR BILLS THAT TRADED TODAY." : "MATURITY DATES COME FROM NSE'S SECURITY LIST. NO YIELD IS SHOWN WITHIN 5 DAYS OF A COUPON."} PRICES ARE DELAYED.</Note>
      {bonds.slice(0, 60).map((b) => <BondRow key={b.isin} b={b} />)}
      {bonds.length > 60 && <Note>60 OF {d.listed} SHOWN, MOST TRADED FIRST.</Note>}
      {!bonds.length && <EmptyState title="NO TAPE ROWS" desc="NSE DEBT FEED UNAVAILABLE." />}
    </Screen>
  );
}

export function BondScreener() {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [rating, setRating] = useState("");
  useEffect(() => { const id = window.setTimeout(() => setQ(text), 300); return () => window.clearTimeout(id); }, [text]);
  const api = useApi<FiApi>(`/api/fi/corp?q=${encodeURIComponent(q)}&rating=${encodeURIComponent(rating)}`);
  const d = api.data?.data ?? {};
  const bonds: any[] = d.bonds ?? [];
  return (
    <Screen title="BOND SCREENER" desk="123" api={api} controls={<>
      <input className="dx-input" value={text} onChange={(e) => setText(e.target.value.toUpperCase())} placeholder="ISSUER / ISIN / SYMBOL" aria-label="Filter bonds" />
      <Pills items={["", "AAA", "AA", "A", "BBB", "UNRATED", "TAX-FREE"].map((id) => ({ id, label: id || "ALL" }))} value={rating} onChange={setRating} />
    </>}>
      <StatStrip cols={2} cells={[
        { label: "MEDIAN YIELD", value: decimalPct(d.medianYield), sub: "TRADED TODAY" },
        { label: "MEDIAN SPREAD", value: bp(d.medianSpread), sub: "TO G-SEC CURVE" },
      ]} />
      {bonds.slice(0, 60).map((b) => <BondRow key={b.isin} b={b} />)}
      <Note>~ MARKS A YIELD THAT MOVES 25BP OR MORE IF THE BOND PAYS ANNUALLY; OPEN IT FOR BOTH CASES. TAX-FREE? IS INFERRED FROM ISSUER, LISTING DATE AND FACE VALUE.</Note>
      {bonds.length > 60 && <Note>FIRST 60 SHOWN, MOST TRADED FIRST. FILTER TO NARROW.</Note>}
      {!bonds.length && <EmptyState title="NO MATCHING BONDS" desc="CLEAR FILTERS OR CHECK THE TAPE." />}
    </Screen>
  );
}

const MARKETS = [{ id: "IN", label: "INDIA G-SEC" }, { id: "US", label: "US TREASURY" }];

export function YieldCurveScreen() {
  const [market, setMarket] = useState("IN");
  const api = useApi<FiApi>(`/api/fi/curve?market=${market}`);
  const d = api.data?.data ?? {};
  const fwd = (l: string) => decimalPct((d.forwards ?? []).find((f: any) => f.label === l)?.rate);
  const month = (d.past ?? []).find((p: any) => p.label === "1M AGO");
  return (
    <Screen title="YIELD CURVE" desk="121" api={api} controls={<Pills items={MARKETS} value={market} onChange={setMarket} />}>
      <StatStrip cols={2} cells={[
        { label: "2S10S", value: bp(d.slopes?.s2s10), sub: d.market === "IN" ? "2Y INTERPOLATED" : "PAR YIELDS" },
        { label: "1S10S", value: bp(d.slopes?.s1s10), sub: "PAR YIELDS" },
        { label: "1Y1Y FWD", value: fwd("1Y1Y"), sub: "MODELLED" },
        { label: "5Y5Y FWD", value: fwd("5Y5Y"), sub: "MODELLED" },
      ]} />
      <div className="dx-card">
        <YieldCurveSvg compact par={d.par ?? []} zeros={d.zeros ?? []} compare={month ? { label: "1M AGO", points: month.points } : d.fit?.line.length ? { label: "FITTED TO NSE TRADES", points: d.fit.line } : undefined} parLabel={d.market === "IN" ? "AUCTION CUT-OFF" : "PAR YIELD"} />
      </div>
      {!!d.fit?.rows.length && <GsecGaps fit={d.fit} />}
      {!!(d.stats ?? []).length && <>
        <H>WHERE TODAY SITS THIS YEAR</H>
        {d.stats.map((x: any) => <Row key={x.label} title={x.label} sub={x.kind === "SPREAD" ? `${bp(x.low)} TO ${bp(x.high)}` : `${decimalPct(x.low)} TO ${decimalPct(x.high)}`} value={x.kind === "SPREAD" ? bp(x.now) : decimalPct(x.now)} right={<Sub>{pct(x.percentile, true, 0)} PERCENTILE</Sub>} />)}
      </>}
      <H>PILLARS</H>
      {(d.par ?? []).map((p: any) => <Row key={`${p.tenor}`} title={`${p.approx ? "~" : ""}${years(p.tenor)}${p.label ? ` · ${p.label}` : ""}`} sub={p.observedAt} value={decimalPct(p.rate)} />)}
      <Note>{d.note}</Note>
    </Screen>
  );
}

/** Largest gaps to the curve fitted through the session's own trades. */
function GsecGaps({ fit }: { fit: any }) {
  const kept = (fit.rows as any[]).filter((r) => !r.outlier && r.turnoverValue >= 1e5);
  const list = (rows: any[]) => rows.map((r) => <Row key={r.isin} title={r.name} sub={`DUE ${r.maturityDate}`} value={decimalPct(r.yield)} right={<Sub>{bp(r.residual)} VS FIT</Sub>} href={`/fi/bond/${encodeURIComponent(r.isin)}`} />);
  return <>
    <H>G-SECS CHEAP TO THE MARKET CURVE</H>
    {list(kept.filter((r) => r.residual > 0).slice(0, 5))}
    <H>G-SECS RICH TO THE MARKET CURVE</H>
    {list(kept.filter((r) => r.residual < 0).slice(-5).reverse())}
    <Note>FIT USES {fit.used} OF {fit.count} G-SECS TRADED. TYPICAL MISS {ok(fit.rmse) ? `${(fit.rmse * 1e4).toFixed(1)} BP` : "—"}; SMALLER GAPS ARE NOISE.</Note>
  </>;
}

const TENORS = [2, 3, 5, 7, 10, 15, 20, 30];
const SHIFTS = ["-100", "-50", "0", "50", "100"];

function Scenarios({ par, h }: { par: any[]; h: number }) {
  const [shift, setShift] = useState("50");
  const rows = TENORS.map((t) => ({ t, r: horizonReturn(par, t, h, Number(shift)) })).filter((x) => ok(x.r));
  return <>
    <H>RETURN IF THE CURVE MOVES</H>
    <Pills items={SHIFTS.map((s) => ({ id: s, label: s === "0" ? "NO MOVE" : bp(Number(s) / 1e4) }))} value={shift} onChange={setShift} ariaLabel="Curve move" />
    {rows.map((x) => <Row key={x.t} title={`${x.t}Y`} value={decimalPct(x.r)} />)}
    <Note>YIELD + ROLL + PRICE CHANGE OVER THE HORIZON, BEFORE FUNDING. MODELLED ON PAR BONDS.</Note>
  </>;
}

function TradeBuilder({ par, h, funding, cur }: { par: any[]; h: number; funding: number; cur: string }) {
  const [buy, setBuy] = useState(5);
  const [a, setA] = useState(2);
  const [b, setB] = useState(10);
  const [size, setSize] = useState(10_000_000);
  const sell = [...new Set([a, b])].filter((t) => t > 0);
  const t = size > 0 && !sell.includes(buy) ? spreadTrade(par, buy, sell, size, h, funding) : null;
  const pick = (label: string, v: number, set: (n: number) => void, none?: boolean) => (
    <label>{label}<select className="dx-input" value={v} onChange={(e) => set(Number(e.target.value))}>{none && <option value={0}>NONE</option>}{TENORS.map((x) => <option key={x} value={x}>{x}Y</option>)}</select></label>
  );
  return <>
    <H>TRADE BUILDER</H>
    <div className="dx-card"><div className="dx-grid2">
      {pick("BUY", buy, setBuy)}
      <label>AMOUNT {cur}<input className="dx-input" type="number" min={0} step={1000000} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>
      {pick("SELL", a, setA)}{pick("AND SELL", b, setB, true)}
    </div></div>
    {t ? <>
      <StatStrip cols={2} cells={[
        { label: "YIELD GAP", value: bp(t.level, 1), sub: "BUY − SELL" },
        { label: "CARRY + ROLL", value: rs(t.carry, 0, cur), sub: "OVER THE HORIZON" },
        { label: "EACH 1BP", value: rs(t.dv01, 0, cur), sub: "GAIN IF GAP NARROWS" },
        { label: "CUSHION", value: bp(t.cushionBp / 1e4, 1), sub: t.cushionBp >= 0 ? "BEFORE A LOSS" : "NEEDED TO BREAK EVEN" },
      ]} />
      {t.legs.map((l) => <Row key={l.tenor} title={`${l.side} ${l.tenor}Y`} sub={decimalPct(l.yield)} value={rs(l.notional, 0, cur)} />)}
    </> : <Note>{sell.includes(buy) ? "BUY AND SELL TENORS MUST DIFFER." : "NO CURVE OR FUNDING RATE FOR THIS TRADE."}</Note>}
    <Note>SIZED SO A PARALLEL MOVE NETS TO ZERO. NO BID-OFFER OR SHORTING COST. A CALCULATOR, NOT A RECOMMENDATION.</Note>
  </>;
}

export function RelativeValue() {
  const [h, setH] = useState("0.25");
  const [market, setMarket] = useState("IN");
  const api = useApi<FiApi>(`/api/fi/value?h=${h}`);
  const d = api.data?.data ?? {};
  const side = market === "IN" ? d.india : d.us;
  return (
    <Screen title="RELATIVE VALUE & CARRY" desk="132" api={api} controls={<>
      <Pills items={[{ id: "0.25", label: "3M" }, { id: "0.5", label: "6M" }, { id: "1", label: "12M" }]} value={h} onChange={setH} ariaLabel="Horizon" />
      <Pills items={MARKETS} value={market} onChange={setMarket} ariaLabel="Market" />
    </>}>
      <H>CARRY + ROLL</H>
      {(side?.rows ?? []).map((r: any) => <Row key={r.tenor} title={`${r.tenor}Y · ${decimalPct(r.yield)}`} sub={`CARRY ${pct(r.carry, true)} · ROLL ${pct(r.roll, true)}`} value={pct(r.total, true)} right={<Sub>BREAKEVEN {bp(ok(r.breakevenBp) ? r.breakevenBp / 10_000 : null)}</Sub>} />)}
      {!(side?.rows ?? []).length && <EmptyState title="NO CARRY DATA" desc="CURVE OR FUNDING RATE UNAVAILABLE." />}
      <Note>FUNDED AT {side?.funding?.label ?? "—"} {decimalPct(side?.funding?.value)}. {d.note}</Note>
      <Scenarios par={d.par?.[market] ?? []} h={Number(h)} />
      <TradeBuilder par={d.par?.[market] ?? []} h={Number(h)} funding={side?.funding?.value ?? NaN} cur={market === "US" ? "$" : "₹"} />
      {market === "IN" && !!d.gsec?.rows.length && <GsecGaps fit={d.gsec} />}
      <H>STATE LOANS — CHEAPEST FIRST</H>
      {(d.sdl ?? []).slice(0, 12).map((s: any, i: number) => <Row key={i} title={s.state} sub={`${years(s.tenorYears)} · ${bp(s.spread)} OVER G-SEC`} value={decimalPct(s.yield)} right={<Sub>{bp(s.residual, 1)} TO FIT</Sub>} />)}
      {!(d.sdl ?? []).length && <Note>NO STATE AUCTION RESULT IN RBI&apos;S CURRENT INDEX.</Note>}
      <H>CORPORATES CHEAP TO THEIR RATING</H>
      {(d.corpCheap ?? []).map((c: any) => <Row key={c.isin} title={`${c.name} · ${c.issuer}`} sub={`${c.bucket} · ${years(c.tenor)}`} value={decimalPct(c.yield)} right={<Sub>{bp(c.residual)} VS BUCKET</Sub>} href={`/fi/bond/${encodeURIComponent(c.isin)}`} />)}
      <Note>A LARGE GAP OFTEN MEANS A CALL OR DOWNGRADE THE TAPE DOES NOT SHOW, OR AN UNPUBLISHED COUPON FREQUENCY.</Note>
    </Screen>
  );
}

export function MoneyMarket() {
  const api = useApi<FiApi>("/api/fi/money");
  const d = api.data?.data ?? {};
  const last = (d.days ?? [])[(d.days ?? []).length - 1];
  return (
    <Screen title="MONEY MARKET" desk="128" api={api}>
      <StatStrip cols={2} cells={(d.board ?? []).map(cell)} />
      <Verdict>{last ? `${last.date}: RBI NET ${!ok(last.netInjectionCr) ? "—" : `${last.netInjectionCr >= 0 ? "INJECTING" : "ABSORBING"} ${cr(Math.abs(last.netInjectionCr))}`} · CORRIDOR ${decimalPct(last.sdf)}–${decimalPct(last.msf)}` : "RBI DAILY TABLE UNAVAILABLE"}</Verdict>
      <H>DAILY LIQUIDITY</H>
      {[...(d.days ?? [])].reverse().map((x: any) => <Row key={x.date} title={x.date} sub={`TREPS ${decimalPct(x.treps)} · SDF ${cr(x.sdfCr)}`} value={decimalPct(x.call)} right={<Sub>NET {cr(x.netInjectionCr)}</Sub>} href={x.href} />)}
      <H>T-BILL CUT-OFFS</H>
      {(d.bills ?? []).map((a: any, i: number) => <AuctionRow key={i} a={a} />)}
      <H>US OVERNIGHT</H>
      {(d.us ?? []).map((q: any) => <Row key={q.id} title={q.label} sub={q.observedAt} value={decimalPct(q.value)} />)}
    </Screen>
  );
}

const CUSTOM = { coupon: 7, maturity: "2035-01-01", freq: 2, price: 100 };

export function BondDetail({ isin }: { isin: string }) {
  const api = useApi<FiApi>(`/api/fi/valuation?isin=${encodeURIComponent(isin)}`);
  const v = api.data?.data?.valuation;
  const settlement = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState(CUSTOM);
  const custom: Bond = {
    name: isin, issuer: "USER INPUT", country: "IN", currency: "INR", type: "CORP", couponType: f.coupon > 0 ? "FIXED" : "ZERO",
    couponRate: f.coupon / 100, issueDate: "2015-01-01", maturityDate: f.maturity, redemptionValue: 100, frequency: f.freq, dayCount: "ACT/ACT", face: 100,
  };
  const flows: any[] = (v ? v.cashflows : generateCashflows(custom)).filter((c: any) => c.date > settlement);
  const y = v ? v.ytm : ytm(f.price, custom, settlement);
  const risk = !v && isFinite(y) ? bondRisk(custom, settlement, f.price) : null;
  return (
    <Screen title="BOND DETAIL" desk="125" api={api}>
      <Note>{v ? `${v.bond.name} · ${v.bond.issuer}${v.taxFree ? " · LIKELY TAX-FREE" : ""} · ${isin} · TRADED ${num(v.tradedPrice)} ${v.tradedToday ? "TODAY" : "(OLD PRINT)"} · DELAYED` : `${isin} · ${api.data?.data?.message ?? "NOT ON THE TAPE"}`}</Note>
      <StatStrip cols={2} cells={[
        { label: "YIELD", value: v?.band ? `${num(v.band.lo * 100)}–${decimalPct(v.band.hi)}` : decimalPct(y), sub: v?.band ? "MATURITY DATE UNKNOWN" : ok(v?.yieldAlt) ? `${decimalPct(v.yieldAlt)} IF ANNUAL` : "TO MATURITY" },
        { label: "CLEAN PRICE", value: num(v ? v.cleanPrice : f.price), sub: `ACCRUED ${num(v ? v.accrued : accruedInterest(custom, settlement), 4)}` },
        { label: "MOD DURATION", value: num(v ? v.modifiedDuration : risk?.modified), sub: `CONVEXITY ${num(v ? v.convexity : risk?.convexity)}` },
        { label: "DV01", value: num(v ? v.dv01 : isFinite(y) ? dv01(flows, settlement, y, custom.frequency, custom.dayCount) : null, 4), sub: "₹ PER 100 FACE" },
        ...(v ? [
          { label: "SPREAD TO G-SEC", value: bp(v.spread), sub: "SAME TENOR" },
          { label: "Z-SPREAD", value: bp(v.zSpread), sub: v.curveCurrency ?? "—" },
        ] : []),
      ]} />
      {v?.yieldNote && <Note>{v.yieldNote}</Note>}
      {!v && <div className="dx-card">
        <div className="dx-sub">YOUR BOND TERMS</div>
        <div className="dx-grid2">
          <label>COUPON %<input className="dx-input" type="number" value={f.coupon} onChange={(e) => setF({ ...f, coupon: Number(e.target.value) })} /></label>
          <label>FREQUENCY<select className="dx-input" value={f.freq} onChange={(e) => setF({ ...f, freq: Number(e.target.value) })}>{[[1, "ANNUAL"], [2, "SEMIANNUAL"], [4, "QUARTERLY"], [12, "MONTHLY"]].map(([n, l]) => <option key={n} value={n}>{l}</option>)}</select></label>
          <label>CLEAN PRICE<input className="dx-input" type="number" value={f.price} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} /></label>
          <label>MATURITY<input className="dx-input" type="date" value={f.maturity} onChange={(e) => setF({ ...f, maturity: e.target.value })} /></label>
        </div>
      </div>}
      <H>NEXT CASH FLOWS — {Math.min(12, flows.length)} OF {flows.length}</H>
      {flows.slice(0, 12).map((c) => <Row key={c.date} title={c.date} sub={c.principal > 0 ? "COUPON + PRINCIPAL" : c.irregular ? "PART-PERIOD COUPON" : "COUPON"} value={num(c.amount, 3)} />)}
      {v && <Note>{(v.bondAssumptions ?? []).join(" · ")}</Note>}
    </Screen>
  );
}

export function CreditMonitor() {
  const api = useApi<FiApi>("/api/fi/credit");
  const d = api.data?.data ?? {};
  const [pd, setPd] = useState("");
  const [lgd, setLgd] = useState("");
  const [ead, setEad] = useState("");
  const [rec, setRec] = useState("");
  const given = [pd, lgd, ead].every((x) => x.trim() !== "");
  return (
    <Screen title="CORPORATE CREDIT" desk="124" api={api}>
      <StatStrip cols={2} cells={[
        { label: "AA OVER AAA", value: bp(d.compression?.aaToAaa), sub: "MEDIAN SPREAD STEP" },
        { label: "A OVER AA", value: bp(d.compression?.aToAa), sub: "MEDIAN SPREAD STEP" },
        ...(d.oas ?? []).map(cell),
      ]} />
      <H>SPREAD BY RATING</H>
      {(d.ratingGroups ?? []).map((g: any) => <Row key={g.rating} title={g.rating} sub={`${g.count} TRADED TODAY`} value={decimalPct(g.medianYield)} right={<Sub>{bp(g.medianSpread)} TO G-SEC</Sub>} />)}
      <Note>TAX-FREE IS INFERRED FROM ISSUER, LISTING DATE AND FACE VALUE, AND KEPT OUT OF THE OTHER MEDIANS.</Note>
      <H>DEFAULT RISK THE SPREAD PAYS FOR</H>
      <label>RECOVERY IF IT DEFAULTS, %<input className="dx-input" type="number" min={0} max={99} value={rec} onChange={(e) => setRec(e.target.value)} placeholder="E.G. 40" /></label>
      {rec.trim() !== "" && (d.ratingGroups ?? []).filter((g: any) => g.rating !== "TAX-FREE" && ok(g.medianSpread)).map((g: any) => <Row key={g.rating} title={g.rating} sub={`SPREAD ${bp(g.medianSpread)}`} value={decimalPct(impliedDefaultRate(g.medianSpread, Number(rec) / 100))} right={<Sub>A YEAR</Sub>} />)}
      <Note>SPREAD ÷ (1 − RECOVERY): A BREAKEVEN, NOT A FORECAST.</Note>
      <H>WIDEST TRADED TODAY</H>
      {(d.widest ?? []).slice(0, 8).map((b: any) => <Row key={b.isin} title={`${b.name} · ${b.issuer}`} sub={`${b.bucket} · ${years(b.tenor)}`} value={decimalPct(b.yield)} right={<Sub>{bp(b.spread)}</Sub>} href={`/fi/bond/${encodeURIComponent(b.isin)}`} />)}
      <H>EXPECTED LOSS — YOUR INPUTS</H>
      <div className="dx-card">
        <div className="dx-grid2">
          <label>DEFAULT PROB. %<input className="dx-input" type="number" min={0} max={100} value={pd} onChange={(e) => setPd(e.target.value)} placeholder="PD" /></label>
          <label>LOSS IF DEFAULT %<input className="dx-input" type="number" min={0} max={100} value={lgd} onChange={(e) => setLgd(e.target.value)} placeholder="LGD" /></label>
          <label>EXPOSURE ₹<input className="dx-input" type="number" min={0} value={ead} onChange={(e) => setEad(e.target.value)} placeholder="EAD" /></label>
          <label>EXPECTED LOSS ₹<input className="dx-input" value={num(given ? expectedCreditLoss(Number(ead), Number(pd) / 100, Number(lgd) / 100) : null, 0)} readOnly /></label>
        </div>
      </div>
    </Screen>
  );
}

export function AuctionCalendar() {
  const [view, setView] = useState("RESULTS");
  const api = useApi<FiApi>("/api/fi/auctions");
  const d = api.data?.data ?? {};
  const empty = <EmptyState title="NOTHING IN RBI'S CURRENT INDEX" desc="RBI LISTS ONLY ITS RECENT RELEASES." />;
  return (
    <Screen title="AUCTIONS" desk="127" api={api} controls={
      <Pills items={[{ id: "RESULTS", label: "RESULTS" }, { id: "NEXT", label: "UPCOMING" }, { id: "STATES", label: "STATE LOANS" }, { id: "DOCS", label: "RBI RELEASES" }]} value={view} onChange={setView} />
    }>
      {view === "RESULTS" && ((d.results ?? []).length ? d.results.map((a: any, i: number) => <AuctionRow key={i} a={a} />) : empty)}
      {view === "NEXT" && ((d.upcoming ?? []).length ? d.upcoming.map((u: any, i: number) => <UpcomingRow key={i} u={u} />) : empty)}
      {view === "STATES" && ((d.sdl ?? []).length ? d.sdl.map((s: any, i: number) => <Row key={i} title={s.state} sub={`${s.auctionDate} · ${years(s.tenorYears)} · ${cr(s.acceptedCr)}`} value={decimalPct(s.yield)} right={<Sub>{bp(s.spread)} OVER G-SEC</Sub>} />) : empty)}
      {view === "DOCS" && ((d.calendar ?? []).length ? d.calendar.slice(0, 50).map((r: any, i: number) => <Row key={i} title={r.title} sub={`${r.kind} · ${r.date}`} right={<Sub>RBI ↗</Sub>} href={r.href} />) : empty)}
      <Note>{d.note}</Note>
    </Screen>
  );
}

export function PortfolioRisk() {
  const api = useApi<FiApi>("/api/fi/portfolio");
  const universe: any[] = api.data?.data?.universe ?? [];
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState(100_000);
  const [holds, setHolds] = useFiHoldings();
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const change = (next: typeof holds) => { setHolds(next); setRes(null); };
  const add = () => {
    const b = universe.find((x) => x.isin === pick);
    if (b) { change([...holds, { isin: b.isin, label: b.name, quantity: qty, price: b.cleanPrice, bond: b }]); setPick(""); }
  };
  const run = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/fi/portfolio", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ holdings: holds }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "RISK ENGINE ERROR");
      setRes(j.data);
    } catch (e: unknown) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const hedges: any[] = api.data?.data?.hedges ?? [];
  return (
    <Screen title="PORTFOLIO RISK" desk="129" api={api}>
      <div className="dx-card dx-col">
        <select className="dx-input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Bond">
          <option value="">SELECT BOND…</option>
          {universe.map((b) => <option key={b.isin} value={b.isin}>{b.name} · {b.bucket} · {decimalPct(b.yield)}</option>)}
        </select>
        <label>FACE AMOUNT ₹<input className="dx-input" type="number" min={1} step={1000} value={qty} onChange={(e) => setQty(Number(e.target.value))} /></label>
        <div className="dx-grid2">
          <button className="dx-btn" onClick={add} disabled={!pick || !(qty > 0)}>ADD</button>
          <button className="dx-btn dx-ghost" onClick={run} disabled={busy || !holds.length}>{busy ? "RUNNING…" : "RUN RISK"}</button>
        </div>
      </div>
      {!holds.length && <Note>NO POSITIONS YET. HOLDINGS ARE SAVED IN THIS BROWSER ONLY.</Note>}
      {holds.map((h, i) => <Row key={i} title={h.label} sub={`FACE ${rs(h.quantity)} @ ${num(h.price)}`} value={rs(h.quantity * h.price / 100)}
        right={<button className="dx-btn dx-ghost" onClick={() => change(holds.filter((_, j) => j !== i))}>REMOVE</button>} />)}
      {err && <ErrorState what="RISK ENGINE" detail={err} retry={run} />}
      {res && <>
        <StatStrip cols={2} cells={[
          { label: "MARKET VALUE", value: rs(res.aggregate?.marketValue), sub: "CLEAN" },
          { label: "YIELD", value: decimalPct(res.aggregate?.yield), sub: "VALUE-WEIGHTED" },
          { label: "DURATION", value: num(res.aggregate?.duration), sub: "MODIFIED" },
          { label: "DV01", value: rs(res.aggregate?.dv01, 2), sub: "LOSS PER +1BP" },
        ]} />
        <H>STRESS — EXACT RE-PRICING</H>
        {(res.stress ?? []).map((s: any) => <Row key={s.name} title={s.name} value={rs(s.pnl)} right={<Sub>{pct(s.pnlPct)}</Sub>} />)}
        <H>KEY-RATE RISK</H>
        {(res.keyRates ?? []).map((k: any) => <Row key={k.tenor} title={`${k.tenor}Y`} sub="LOSS IF THIS POINT RISES 1BP" value={rs(k.dv01, 2)} />)}
        <H>HEDGE SIZER</H>
        {hedges.map((x) => <Row key={x.tenor} title={`SELL PAR ${x.tenor}Y G-SEC`} sub={`AT ${decimalPct(x.yield)}`} value={rs((res.aggregate?.dv01 / x.dv01) * 100)} right={<Sub>FACE</Sub>} />)}
        <Note>ANY ONE OF THESE NETS A PARALLEL MOVE TO ZERO. A SIZE CALCULATION, NOT ADVICE.</Note>
        <H>ISSUER CONCENTRATION</H>
        {weightBy(holds, (x) => x.bond.issuer).slice(0, 6).map((x) => <Row key={x.name} title={x.name} value={pct(x.weight, true, 1)} />)}
        <H>MATURITY LADDER</H>
        {(res.ladder ?? []).map((l: any) => <Row key={l.band} title={l.band} sub={`${l.count} BONDS`} value={pct(l.weight, true, 1)} right={<Sub>DV01 ₹{num(l.dv01)}</Sub>} />)}
      </>}
    </Screen>
  );
}
