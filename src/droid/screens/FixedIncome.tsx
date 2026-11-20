"use client";

// BULLION DROID — FIXED INCOME screens (SPEC.md §2/§5/§6).
// Touch-first IA; all data comes from the shared /api/fi/* surface. No desktop
// component is forked and no desktop route is modified.

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  accruedInterest, bondRisk, dv01, expectedCreditLoss, generateCashflows, ytm,
} from "@/lib/fi/math";
import type { Bond } from "@/lib/fi/types";
import { useApi } from "../lib/quotes";
import { chg, num, pct } from "../lib/format";
import { EmptyState, ErrorState, H, Note, Pills, Skeleton } from "../ui/Pills";
import { StatStrip } from "../ui/Cards";

interface FiApi {
  data: Record<string, any>;
  generatedAt: string;
  legs: Array<{ errors: string[]; observations: Array<{ source: string; classification: string; observedAt: string }> }>;
  disclosure?: string;
}

function dec(v: unknown): string {
  return isFinite(Number(v)) ? `${(Number(v) * 100).toFixed(2)}%` : "—";
}

function Loading({ a }: { a: { loading: boolean; error: string | null; refresh: () => void } }) {
  if (a.loading) return <Skeleton rows={4} height={56} />;
  if (a.error) return <ErrorState what="FI TAPE" retry={a.refresh} detail={a.error} />;
  return null;
}

function Provenance({ api }: { api: FiApi }) {
  const notes = api.legs.flatMap((l) => l.errors);
  const sources = [...new Set(api.legs.flatMap((l) => l.observations.map((o) => `${o.source} ${o.classification}`)))];
  return (
    <Note>
      SOURCES: {sources.slice(0, 5).join(" · ") || "NONE"}. OBSERVED AT / CLASSIFICATION SHOWN IN FULL DESK. {notes.slice(0, 1).join(" ")} BUILT {api.generatedAt.slice(11, 19)} UTC. MODELLED VALUES ARE NOT LIVE PRICES.
    </Note>
  );
}

function Row({ title, sub, value, right, href }: { title: string; sub?: string; value?: string; right?: React.ReactNode; href?: string }) {
  const inner = (
    <>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="dx-sub dx-ellipsis">{title}</div>
        {sub && <div className="dx-sub" style={{ color: "var(--dx-faint)" }}>{sub}</div>}
      </div>
      <div style={{ textAlign: "right" }}>
        {value && <div className="dx-mono-num">{value}</div>}
        {right}
      </div>
    </>
  );
  return href
    ? <Link href={href} className="dx-row dx-tap" style={{ gap: 10 }}>{inner}</Link>
    : <div className="dx-row" style={{ gap: 10 }}>{inner}</div>;
}

export function FiOverview() {
  const api = useApi<FiApi>("/api/fi/overview");
  const d = api.data?.data ?? {};
  const rates: Array<{ id: string; value: number }> = d.rates ?? [];
  const find = (id: string) => rates.find((r) => r.id === id)?.value;
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/120">FULL DESK ▸</Link>}>FIXED INCOME</H>
      <Loading a={api} />
      {api.data && <>
        <StatStrip cols={2} cells={[
          { label: "INDIA 10Y", value: dec(find("IN_10Y")), sub: "FRED/OECD MONTHLY" },
          { label: "CALL RATE", value: dec(find("IN_CALL")), sub: "MONTHLY AVG" },
          { label: "US 10Y", value: dec(find("US_10Y")), sub: "FRED DAILY" },
          { label: "US IG OAS", value: dec(find("US_CORP_AAA")), sub: "FRED DAILY" },
        ]} />
        <H>CORPORATE TAPE · DELAYED</H>
        {(d.tape?.corporate ?? []).slice(0, 10).map((b: any) => (
          <Row key={b.isin} title={b.name} sub={b.isin} value={num(b.marketPrice)} right={<span className="dx-sub">{dec(b.couponRate)} CP</span>} href={`/fi/bond/${encodeURIComponent(b.isin)}`} />
        ))}
        {!(d.tape?.corporate ?? []).length && <EmptyState title="NO CORPORATE TAPE" desc="NSE DEBT FEED UNAVAILABLE — NO PRICES INVENTED." />}
        <H>JUMP TO</H>
        <div className="dx-pills">
          {[
            ["/fi/gsec", "G-SEC"], ["/fi/curve", "CURVE"], ["/fi/screener", "BONDS"],
            ["/fi/credit", "CREDIT"], ["/fi/auctions", "AUCTIONS"], ["/fi/portfolio", "RISK"],
          ].map(([href, label]) => <Link key={href} className="dx-pill" href={href}>{label}</Link>)}
        </div>
        <Provenance api={api.data} />
      </>}
    </div>
  );
}

export function GsecMonitor() {
  const [kind, setKind] = useState("gsec");
  const api = useApi<FiApi>(`/api/fi/gsec?kind=${kind}`);
  const bonds: any[] = api.data?.data?.bonds ?? [];
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/122">FULL DESK ▸</Link>}>GOVERNMENT BONDS</H>
      <Pills items={[{ id: "gsec", label: "G-SEC" }, { id: "tbills", label: "T-BILL" }, { id: "sdl", label: "SDL" }]} value={kind} onChange={setKind} />
      <Loading a={api} />
      {api.data && <>
        <Note>INDIA 10Y BENCHMARK {dec(api.data.data?.benchmarkIndia10Y)} · NSE TAPE {api.data.data?.asOf || "—"} · DELAYED. G-SEC COUPON + MATURITY YEAR COME FROM THE EXCHANGE SYMBOL; DAY/MONTH NOT PUBLISHED. SEMIANNUAL / ACT/ACT ASSUMED.</Note>
        {bonds.slice(0, 60).map((b) => (
          <Row key={b.isin} title={b.name} sub={`${b.isin} · ${b.maturityDate}`} value={num(b.marketPrice)}
            right={<span className="dx-sub">{dec(b.couponRate)} CP · {chg(b.changePct)}</span>}
            href={`/fi/bond/${encodeURIComponent(b.isin)}`} />
        ))}
        {!bonds.length && <EmptyState title="NO TAPE ROWS" desc="NSE DEBT FEED UNAVAILABLE — CHECK FULL DESK PROVENANCE." />}
        <Provenance api={api.data} />
      </>}
    </div>
  );
}

export function BondScreener() {
  const [q, setQ] = useState("");
  const [rating, setRating] = useState("");
  const api = useApi<FiApi>(`/api/fi/corp?q=${encodeURIComponent(q)}&rating=${encodeURIComponent(rating)}`);
  const bonds: any[] = api.data?.data?.bonds ?? [];
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/123">FULL DESK ▸</Link>}>BOND SCREENER</H>
      <div className="dx-searchbar">
        <input className="dx-input" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} placeholder="ISIN / SYMBOL" aria-label="Filter bonds" />
      </div>
      <Pills items={[{ id: "", label: "ALL" }, { id: "AAA", label: "AAA" }, { id: "AA", label: "AA" }, { id: "A", label: "A" }]} value={rating} onChange={setRating} />
      <Loading a={api} />
      {api.data && <>
        <StatStrip cols={2} cells={[
          { label: "ROWS", value: String(bonds.length), sub: "NSE DELAYED" },
          { label: "MEDIAN YTM", value: dec(api.data.data?.yieldStats?.median), sub: "COMPUTED" },
        ]} />
        {bonds.slice(0, 60).map((b) => (
          <Row key={b.isin} title={b.name} sub={`${b.isin} · ${b.creditRating ?? "UNRATED"}`} value={num(b.marketPrice)}
            right={<span className="dx-sub">{dec(b.couponRate)} CP · {chg(b.changePct)}</span>}
            href={`/fi/bond/${encodeURIComponent(b.isin)}`} />
        ))}
        {!bonds.length && <EmptyState title="NO MATCHING BONDS" desc="CLEAR FILTERS OR CHECK THE TAPE." />}
        <Provenance api={api.data} />
      </>}
    </div>
  );
}

export function YieldCurveScreen() {
  const [market, setMarket] = useState("US");
  const api = useApi<FiApi>(`/api/fi/curve?market=${market}`);
  const d = api.data?.data ?? {};
  const par: Array<{ tenor: number; rate: number }> = d.par ?? [];
  const zeros: Array<{ tenor: number; rate: number }> = d.zeros ?? [];
  const pts = [...par.map((p) => ({ ...p, kind: "par" })), ...zeros.map((p) => ({ ...p, kind: "zero" }))]
    .filter((p) => isFinite(p.tenor) && isFinite(p.rate));
  const CW = 320, CH = 150;
  const rates = pts.map((p) => p.rate * 100);
  const lo = rates.length ? Math.min(...rates) : 0, hi = rates.length ? Math.max(...rates) : 1;
  const xmin = Math.log(0.1), xmax = Math.log(30);
  const X = (t: number) => 16 + (Math.log(Math.max(t, 0.1)) - xmin) / (xmax - xmin) * (CW - 32);
  const Y = (r: number) => CH - 22 - ((r * 100 - lo) / (hi - lo || 1)) * (CH - 40);
  const path = (arr: typeof pts) => arr.map((p, i) => `${i ? "L" : "M"}${X(p.tenor).toFixed(1)},${Y(p.rate).toFixed(1)}`).join(" ");
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/121">FULL DESK ▸</Link>}>YIELD CURVE</H>
      <Pills items={[{ id: "US", label: "US TREASURY" }, { id: "IN", label: "INDIA NSE" }]} value={market} onChange={setMarket} />
      <Loading a={api} />
      {api.data && <>
        <StatStrip cols={2} cells={[
          { label: "2S10S", value: dec(d.slope2s10s), sub: "PAR DIFFERENCE" },
          { label: "1Y1Y FWD", value: dec(d.forwards?.["1Y1Y"]), sub: "MODELLED" },
          { label: "5Y5Y FWD", value: dec(d.forwards?.["5Y5Y"]), sub: "MODELLED" },
          { label: "PILLARS", value: String(par.length), sub: "PUBLISHED" },
        ]} />
        <div className="dx-card" style={{ padding: 8 }}>
          {pts.length > 1 ? (
            <svg viewBox={`0 0 ${CW} ${CH}`} style={{ width: "100%", height: "auto" }} role="img" aria-label="Yield curve">
              <line x1={16} x2={CW - 16} y1={CH - 22} y2={CH - 22} stroke="var(--dx-grid)" />
              {par.length > 1 && <path d={path(pts.filter((p) => p.kind === "par"))} fill="none" stroke="var(--dx-amber)" strokeWidth={2} />}
              {zeros.length > 1 && <path d={path(pts.filter((p) => p.kind === "zero"))} fill="none" stroke="var(--dx-sec)" strokeWidth={1.5} strokeDasharray="4 3" />}
              {pts.map((p, i) => <circle key={i} cx={X(p.tenor)} cy={Y(p.rate)} r={2} fill={p.kind === "par" ? "var(--dx-amber)" : "var(--dx-sec)"} />)}
            </svg>
          ) : <EmptyState title="NO CURVE PILLARS" desc="PUBLISHED TAPE UNAVAILABLE — NO CURVE IS SYNTHESISED." />}
          <div className="dx-sub" style={{ color: "var(--dx-faint)" }}>— PAR · --- ZERO (MODELLED) · Y-AXIS %</div>
        </div>
        {(zeros ?? []).slice(0, 10).map((z, i) => <Row key={i} title={`ZERO ${z.tenor}Y`} sub="MODELLED FROM PUBLISHED PAR" value={dec(z.rate)} />)}
        <Note>{d.note || "PAR YIELDS ARE PUBLISHED OBSERVATIONS; ZEROS / FORWARDS ARE MODEL OUTPUTS."}</Note>
        <Provenance api={api.data} />
      </>}
    </div>
  );
}

export function BondDetail({ isin }: { isin: string }) {
  const api = useApi<FiApi>(`/api/fi/valuation?isin=${encodeURIComponent(isin)}`);
  const tapeBond = api.data?.data?.valuation?.bond as any;
  const settlement = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ coupon: 7, issue: "2015-01-01", maturity: "2035-01-01", freq: 2, price: 100, dc: "ACT/ACT" });
  const bond = useMemo<Bond>(() => ({
    name: tapeBond?.name ?? isin, issuer: tapeBond?.issuer ?? "NOT PUBLISHED", country: "IN",
    currency: "INR", type: tapeBond?.type ?? "CORP", couponType: (tapeBond?.couponRate ?? f.coupon / 100) > 0 ? "FIXED" : "ZERO",
    couponRate: tapeBond ? Number(tapeBond.couponRate) : f.coupon / 100,
    issueDate: tapeBond?.issueDate ?? f.issue, maturityDate: tapeBond?.maturityDate ?? f.maturity,
    redemptionValue: 100, frequency: tapeBond ? Number(tapeBond.frequency) : f.freq,
    dayCount: (tapeBond?.dayCount ?? f.dc) as Bond["dayCount"], face: 100,
  }), [tapeBond, f, isin]);
  const flows = useMemo(() => generateCashflows(bond), [bond]);
  const px = Number.isFinite(tapeBond?.marketPrice) ? Number(tapeBond.marketPrice) : f.price;
  const y = ytm(px, bond, settlement);
  const risk = isFinite(y) ? bondRisk(bond, settlement, px) : null;
  const ai = accruedInterest(bond, settlement);
  const dv = isFinite(y) ? dv01(flows, settlement, y, bond.frequency, bond.dayCount) : NaN;
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/125">FULL DESK ▸</Link>}>BOND DETAIL</H>
      <Note>{isin} · {tapeBond ? `TAPE PRICE ${num(px)} · DELAYED` : "ISIN NOT IN CURRENT TAPE — ENTER TERMS MANUALLY. NO PRICE INVENTED."}</Note>
      {api.loading && <Skeleton rows={3} height={48} />}
      {api.data && !tapeBond && <Note>{api.data.data?.message}</Note>}
      <StatStrip cols={2} cells={[
        { label: "CLEAN", value: num(px), sub: "TAPE / INPUT" },
        { label: "ACCRUED", value: num(ai, 4), sub: bond.dayCount },
        { label: "YTM", value: dec(y), sub: "BISECTION" },
        { label: "MOD DURATION", value: num(risk?.modified), sub: `CNV ${num(risk?.convexity)}` },
        { label: "DV01", value: num(dv, 4), sub: "PER 1BP" },
        { label: "FLOWS", value: String(flows.length), sub: "PER 100 FACE" },
        ...(tapeBond ? [{
          label: "Z-SPREAD",
          value: Number((api.data?.data?.valuation?.curvePillars ?? 0)) > 2
            ? dec((api.data?.data?.valuation?.zSpread))
            : "—",
          sub: (api.data?.data?.valuation?.curveCurrency ?? "UNAVAILABLE"),
        }] : []),
      ]} />
      {!tapeBond && <div className="dx-card" style={{ padding: 10 }}>
        <div className="dx-sub">CUSTOM CALCULATOR INPUTS</div>
        <div className="dx-grid2" style={{ gap: 8 }}>
          <label>COUPON %<input className="dx-input" type="number" value={f.coupon} onChange={(e) => setF({ ...f, coupon: Number(e.target.value) })} /></label>
          <label>FREQ<input className="dx-input" type="number" min={1} max={12} value={f.freq} onChange={(e) => setF({ ...f, freq: Number(e.target.value) })} /></label>
          <label>PRICE<input className="dx-input" type="number" value={f.price} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} /></label>
          <label>MATURITY<input className="dx-input" type="date" value={f.maturity} onChange={(e) => setF({ ...f, maturity: e.target.value })} /></label>
        </div>
      </div>}
      <H>CASH FLOWS — FIRST 12</H>
      {flows.slice(0, 12).map((c, i) => <Row key={i} title={c.date} sub={c.irregular ? "IRREGULAR STUB" : "REGULAR"} value={num(c.amount, 3)} />)}
      {api.data && <Provenance api={api.data} />}
    </div>
  );
}

export function CreditMonitor() {
  const api = useApi<FiApi>("/api/fi/credit");
  const d = api.data?.data ?? {};
  const [pd, setPd] = useState(2);
  const [lgd, setLgd] = useState(60);
  const [ead, setEad] = useState(1000000);
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/124">FULL DESK ▸</Link>}>CORPORATE CREDIT</H>
      <Loading a={api} />
      {api.data && <>
        <StatStrip cols={2} cells={[
          { label: "INDIA 10Y", value: dec(d.benchmarks?.indiaGsec10Y), sub: "FRED/OECD" },
          { label: "US IG OAS", value: dec(d.benchmarks?.usIgOas), sub: "FRED DAILY" },
          { label: "US HY OAS", value: dec(d.benchmarks?.usHyOas), sub: "FRED DAILY" },
          { label: "TAPE RATINGS", value: String((d.ratingGroups ?? []).reduce((a: number, g: any) => a + g.count, 0)), sub: "NSE FIELD" },
        ]} />
        <H>SPREAD BY RATING BUCKET</H>
        {(d.ratingGroups ?? []).map((g: any) => <Row key={g.rating} title={g.rating} sub={`${g.count} BONDS`} value={dec(g.medianYield)} right={<span className="dx-sub">SPREAD {dec(g.spreadToGsec)}</span>} />)}
        <H>ECL — USER INPUTS ONLY</H>
        <div className="dx-card" style={{ padding: 10 }}>
          <div className="dx-grid2" style={{ gap: 8 }}>
            <label>PD %<input className="dx-input" type="number" min={0} max={100} value={pd} onChange={(e) => setPd(Number(e.target.value))} /></label>
            <label>LGD %<input className="dx-input" type="number" min={0} max={100} value={lgd} onChange={(e) => setLgd(Number(e.target.value))} /></label>
            <label>EAD ₹<input className="dx-input" type="number" min={0} value={ead} onChange={(e) => setEad(Number(e.target.value))} /></label>
            <label>ECL ₹<input className="dx-input" value={num(expectedCreditLoss(ead, pd / 100, lgd / 100), 2)} readOnly /></label>
          </div>
          <Note>PD / LGD ARE NOT PUBLIC TAPE FIELDS — VALUES ABOVE ARE YOUR INPUTS, NOT MARKET FACTS.</Note>
        </div>
        <Provenance api={api.data} />
      </>}
    </div>
  );
}

export function AuctionCalendar() {
  const [filter, setFilter] = useState("ALL");
  const api = useApi<FiApi>("/api/fi/auctions");
  const cal: any[] = api.data?.data?.calendar ?? [];
  const shown = filter === "ALL" ? cal : cal.filter((r) => r.kind === filter);
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/127">FULL DESK ▸</Link>}>AUCTION CALENDAR</H>
      <Pills items={[{ id: "ALL", label: "ALL" }, { id: "AUCTION", label: "NOTICE" }, { id: "RESULT", label: "RESULT" }, { id: "OPERATION", label: "LAF" }]} value={filter} onChange={setFilter} />
      <Loading a={api} />
      {api.data && <>
        {shown.slice(0, 50).map((r, i) => (
          <Row key={i} title={r.title} sub={`${r.kind} · ${r.isinHint}`} value={r.date}
            right={<a className="dx-sub" href={r.href} target="_blank" rel="noopener">RBI DOC ↗</a>} />
        ))}
        {!shown.length && <EmptyState title="NO RELEASES IN INDEX" desc="RBI PUBLISHES AUCTION DATA AS HTML/PDF — NO OPEN JSON API." />}
        <Note>{api.data.data?.note}</Note>
        <Provenance api={api.data} />
      </>}
    </div>
  );
}

interface Hold { isin: string; label: string; quantity: number; price: number; bond: any }

export function PortfolioRisk() {
  const api = useApi<FiApi>("/api/fi/portfolio");
  const universe: any[] = api.data?.data?.universe ?? [];
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState(100);
  const [holds, setHolds] = useState<Hold[]>([]);
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const add = () => {
    const b = universe.find((x) => x.isin === pick);
    if (b) { setHolds((h) => [...h, { isin: b.isin, label: b.name, quantity: qty, price: b.marketPrice, bond: b }]); setPick(""); }
  };
  const run = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/fi/portfolio", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holdings: holds.map((h) => ({ ...h, bond: h.bond })) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "RISK ENGINE ERROR");
      setRes(j.data);
    } catch (e: unknown) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <div>
      <H right={<Link className="dx-btn dx-ghost" href="/d/129">FULL DESK ▸</Link>}>PORTFOLIO RISK</H>
      <Loading a={api} />
      {api.data && <>
        <div className="dx-card" style={{ padding: 10 }}>
          <div className="dx-sub">ADD POSITION FROM TAPE</div>
          <select className="dx-input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Bond">
            <option value="">SELECT ISIN…</option>
            {universe.map((b) => <option key={b.isin} value={b.isin}>{b.name}</option>)}
          </select>
          <div className="dx-inline" style={{ marginTop: 8 }}>
            <input className="dx-input" type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} aria-label="Quantity" />
            <button className="dx-btn" onClick={add} disabled={!pick}>ADD</button>
            <button className="dx-btn dx-ghost" onClick={run} disabled={busy || !holds.length}>{busy ? "…" : "RUN RISK"}</button>
          </div>
        </div>
        {holds.map((h, i) => <Row key={i} title={h.label} sub={`${h.quantity} × 100 FACE`} value={num(h.quantity * h.price / 100)}
          right={<button className="dx-btn dx-ghost" onClick={() => setHolds((x) => x.filter((_, j) => j !== i))}>REMOVE</button>} />)}
        {err && <ErrorState what="RISK ENGINE" detail={err} />}
        {res && <>
          <StatStrip cols={2} cells={[
            { label: "MARKET VALUE", value: num(res.aggregate?.marketValue) },
            { label: "DURATION", value: num(res.aggregate?.duration) },
            { label: "CONVEXITY", value: num(res.aggregate?.convexity) },
            { label: "DV01", value: num(res.aggregate?.dv01, 3) },
          ]} />
          <H>STRESS — EXACT RE-PRICING</H>
          {(res.stress ?? []).map((s: any) => <Row key={s.name} title={s.name} value={num(s.pnl)} right={<span className="dx-sub">{pct(s.pnlPct)}</span>} />)}
        </>}
        <Provenance api={api.data} />
      </>}
    </div>
  );
}
