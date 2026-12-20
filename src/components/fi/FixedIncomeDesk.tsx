"use client";

import { useEffect, useMemo, useState } from "react";
import { LineChart } from "@/components/charts";
import {
  accruedInterest, afterTaxYield, bondHorizon, bondRisk, cleanPriceFromYield, currentYield, dv01,
  effectiveDuration, expectedCreditLoss, generateCashflows, horizonReturn, impliedDefaultRate, parametricFiVaR,
  spreadTrade, ytm, ytw,
} from "@/lib/fi/math";
import type { Bond } from "@/lib/fi/types";
import {
  AiBlock, BondHeatmap, bp, CashflowBars, cr, decimalPct, FiCells, FiHead,
  FiSourceChips, FiStates, FiVerdict, maturityText, num, pct, rs, SourcesPanel, useFi, useFiHoldings, weightBy, YieldCurveSvg, yieldText,
} from "./shared";

export const FI_MODULES: Record<string, { code: string; desk: string }> = {
  "120": { code: "FI", desk: "overview" }, "121": { code: "YCRV", desk: "curve" },
  "122": { code: "GSEC", desk: "gsec" }, "123": { code: "CORP", desk: "corp" },
  "124": { code: "CREDIT", desk: "credit" }, "125": { code: "BVAL", desk: "valuation" },
  "126": { code: "SWAP", desk: "rates" }, "127": { code: "AUCTION", desk: "auctions" },
  "128": { code: "MM", desk: "money" }, "129": { code: "FIPORT", desk: "portfolio" },
  "130": { code: "GFI", desk: "global" }, "131": { code: "FIRESEARCH", desk: "research" },
  "132": { code: "FIRV", desk: "value" },
};

export const FI_IDS = new Set(Object.keys(FI_MODULES));

const settlementToday = () => new Date().toISOString().slice(0, 10);
const ok = (v: unknown): v is number => typeof v === "number" && isFinite(v);
const tenorText = (t: unknown) => (!ok(t) ? "—" : t < 1 ? `${Number((t * 12).toFixed(1))}M` : `${Number(t.toFixed(1))}Y`);
const lakh = (v: unknown) => (ok(v) ? `${rs(v / 1e5, 2)} L` : "—");

function useDebounced(value: string, ms = 300): string {
  const [v, setV] = useState(value);
  useEffect(() => { const id = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(id); }, [value, ms]);
  return v;
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className={active ? "btn" : "ghost"} aria-pressed={active} onClick={onClick} style={{ padding: "5px 10px" }}>{children}</button>;
}

function MarketPills({ market, set }: { market: string; set: (m: string) => void }) {
  return (
    <div className="toolbar">
      <Pill active={market === "IN"} onClick={() => set("IN")}>INDIA G-SEC</Pill>
      <Pill active={market === "US"} onClick={() => set("US")}>US TREASURY</Pill>
    </div>
  );
}

/** Numeric columns are right-aligned by marking the header with a leading ">". */
function Table({ headers, rows, empty = "NO ROWS." }: { headers: string[]; rows: React.ReactNode[][]; empty?: string }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  const right = headers.map((h) => h.startsWith(">"));
  const style = (j: number) => (right[j] ? { textAlign: "right" as const } : undefined);
  return (
    <div className="scrollx">
      <table className="plain" style={{ minWidth: headers.length * 84 }}>
        <thead><tr>{headers.map((h, j) => <th key={h} style={style(j)}>{h.replace(/^>/, "")}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={typeof c === "string" && c.length < 16 ? { ...style(j), whiteSpace: "nowrap" } : style(j)}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const FIELD = { display: "grid", gap: 3, fontSize: 11, color: "var(--sub)" } as const;

const Foot = ({ children }: { children: React.ReactNode }) => <p className="faint" style={{ fontSize: 10.5, marginTop: 6 }}>{children}</p>;

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="panel"><p className="p-head">{title}</p>{children}</div>;
}

/** Price change: green/red is directional. */
function Chg({ v }: { v: unknown }) {
  if (!ok(v)) return <>—</>;
  return <span className={v > 0 ? "pos" : v < 0 ? "neg" : ""}>{v > 0 ? "▲" : v < 0 ? "▼" : ""}{Math.abs(v).toFixed(2)}%</span>;
}

interface Q { id: string; label: string; value: number | null; chg1w: number | null; chg1m: number | null; observedAt: string; source: string; stale: boolean }

const quoteCell = (q?: Q) => ({
  label: q?.label ?? "—", value: decimalPct(q?.value),
  sub: q?.stale ? `STALE · ${q.observedAt}` : `${ok(q?.chg1w) ? `${bp(q?.chg1w)} 1W · ` : ""}${q?.observedAt || "NO PRINT"}`,
});

function QuoteTable({ rows }: { rows: Q[] }) {
  return (
    <Table headers={["SERIES", ">LEVEL", ">1W", ">1M", "OBSERVED", "SOURCE"]} rows={rows.map((q) => [
      q.label, decimalPct(q.value), bp(q.chg1w), bp(q.chg1m), q.stale ? <span className="neg">STALE {q.observedAt}</span> : q.observedAt || "—", q.source,
    ])} />
  );
}

/** Where overnight cash trades between the SDF floor and the MSF ceiling. */
function corridorRead(m: any): string {
  if (!m || !ok(m.call) || !ok(m.sdf) || !ok(m.msf)) return "POLICY CORRIDOR NOT AVAILABLE";
  const mid = (m.sdf + m.msf) / 2, off = m.call - mid;
  const where = m.call > m.msf ? "ABOVE THE CEILING" : m.call < m.sdf ? "BELOW THE FLOOR" : Math.abs(off) < 0.0005 ? "AT MID-CORRIDOR" : off > 0 ? "IN THE UPPER HALF" : "IN THE LOWER HALF";
  const liq = ok(m.netInjectionCr) ? ` · RBI NET ${m.netInjectionCr >= 0 ? "INJECTING" : "ABSORBING"} ${cr(Math.abs(m.netInjectionCr))}` : "";
  return `CALL ${decimalPct(m.call)} ${where}${liq}`;
}

const AUCTION_HEAD = ["SECURITY", "DATE", ">TENOR", ">CUT-OFF", ">PRICE", ">COVER", ">TAIL", ">ACCEPTED", ">DEVOLVED"];
const auctionRow = (a: any) => [
  <a key="n" href={a.href} target="_blank" rel="noopener noreferrer">{a.name}</a>, a.auctionDate, `${a.tenorApprox ? "~" : ""}${tenorText(a.tenorYears)}`,
  decimalPct(a.cutoffYield), num(a.cutoffPrice), ok(a.cover) ? `${a.cover.toFixed(2)}x` : "—",
  ok(a.cutoffYield) && ok(a.avgYield) ? bp(a.cutoffYield - a.avgYield, 1) : "—", cr(a.acceptedCr), ok(a.devolvedCr) ? (a.devolvedCr === 0 ? "NIL" : cr(a.devolvedCr)) : "—",
];
const upcomingRows = (u: any[]) => u.map((x) => [x.auctionDate || "—", x.name, cr(x.amountCr), x.maturity || "—", <a key="s" href={x.href} target="_blank" rel="noopener noreferrer">RBI ↗</a>]);
const UPCOMING_HEAD = ["AUCTION", "SECURITY", ">SIZE", "MATURITY", "NOTICE"];

function Overview() {
  const { data, loading, error, reload } = useFi("overview", "", 5 * 60_000);
  const d = data?.data ?? {};
  const rates: Q[] = d.rates ?? [];
  const find = (id: string) => rates.find((r) => r.id === id);
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="FI" title="FIXED INCOME MARKET OVERVIEW" note="INDIA FIRST · RBI AUCTION CURVE AND MONEY MARKET · NSE DEBT TRADES (DELAYED) · US TREASURY / FRBNY / FRED" />
      <FiStates loading={loading && !data} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={["IN_10Y", "IN_1Y", "CALL", "US_10Y", "SOFR", "US_CORP_AAA"].map((id) => quoteCell(find(id)))} />
        <FiVerdict label="RATES READ" text={`${corridorRead(d.money)} · INDIA 1S10S ${bp(d.slopeIndia)} · US 2S10S ${bp(d.slopeUs)} · INDIA OVER US 10Y ${bp(d.indiaUsSpread)}`} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <Panel title="RATES BOARD">
            <QuoteTable rows={rates} />
            <Foot>INDIA 10Y = LAST RBI AUCTION CUT-OFF NEAR 10Y, NOT A SCREEN QUOTE. BP = BASIS POINTS.</Foot>
          </Panel>
          <Panel title="NEXT AUCTIONS">
            <Table headers={UPCOMING_HEAD} rows={upcomingRows(d.upcoming ?? [])} empty="NO OPEN AUCTION NOTICE IN RBI'S CURRENT INDEX." />
          </Panel>
        </div>
        <Panel title="LAST AUCTION CUT-OFFS — RBI">
          <Table headers={AUCTION_HEAD} rows={(d.auctions ?? []).map(auctionRow)} empty="NO AUCTION RESULT IN RBI'S CURRENT INDEX." />
        </Panel>
        <div className="grid grid-2">
          <Panel title={`MOST TRADED CORPORATES — ${d.tape?.corporateTraded ?? 0} TRADED`}>
            <Table headers={["BOND", "RATING", ">PRICE", ">YIELD", ">SPREAD", ">TURNOVER"]} rows={(d.tape?.corporate ?? []).map((b: any) => [
              <span key="n" title={b.issuer}>{b.name}</span>, b.taxFree ? "TAX-FREE" : b.bucket, num(b.marketPrice), <span key="y" title={b.yieldNote}>{yieldText(b)}</span>, bp(b.spread), b.turnover,
            ])} empty="NSE CORPORATE TAPE UNAVAILABLE." />
          </Panel>
          <Panel title={`MOST TRADED G-SECS — ${d.tape?.gsecTraded ?? 0} TRADED`}>
            <Table headers={["BOND", ">COUPON", ">PRICE", ">YIELD", ">CHANGE", ">TURNOVER"]} rows={(d.tape?.gsec ?? []).map((b: any) => [
              b.name, decimalPct(b.couponRate), num(b.marketPrice), yieldText(b), <Chg key="c" v={b.changePct} />, b.turnover,
            ])} empty="NSE G-SEC TAPE UNAVAILABLE." />
            <Foot>TAPE {d.tape?.asOf || "—"} · PRICES ARE DIRTY, PER 100 FACE · ~ = COUPON FREQUENCY NOT PUBLISHED, YIELD COULD DIFFER BY 25BP OR MORE (HOVER FOR THE OTHER CASE).</Foot>
          </Panel>
        </div>
        <Panel title="COVERAGE & ACCESS LIMITS">
          <Table headers={["PROVIDER", "REASON"]} rows={(d.coverage ?? []).map((c: any) => [c.provider, c.reason])} />
        </Panel>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI RATES BRIEF" context={JSON.stringify({ rates, money: d.money, slopeIndia: d.slopeIndia, slopeUs: d.slopeUs, auctions: d.auctions, upcoming: d.upcoming, ratingGroups: d.ratingGroups })} />
      </>}
    </div>
  );
}

const GOV_KINDS = [["gsec", "G-SEC"], ["tbills", "T-BILL"], ["sdl", "STATE (SDL)"]] as const;

function Gsec() {
  const [kind, setKind] = useState("gsec");
  const [q, setQ] = useState("");
  const [tradedOnly, setTradedOnly] = useState(true);
  const { data, loading, error, reload } = useFi("gsec", `kind=${kind}&q=${encodeURIComponent(useDebounced(q))}`);
  const d = data?.data ?? {};
  const all: any[] = d.bonds ?? [];
  const bonds = tradedOnly ? all.filter((b) => b.tradedToday) : all;
  const label = GOV_KINDS.find(([k]) => k === (d.kind ?? kind))?.[1];
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="GSEC" title="GOVERNMENT SECURITIES" note="NSE CAPITAL-MARKET DEBT SEGMENT · DELAYED · YIELDS COMPUTED FROM TRADED (DIRTY) PRICE" />
      <div className="toolbar">
        {GOV_KINDS.map(([k, l]) => <Pill key={k} active={kind === k} onClick={() => setKind(k)}>{l}</Pill>)}
        <Pill active={tradedOnly} onClick={() => setTradedOnly((x) => !x)}>TRADED TODAY ONLY</Pill>
        <input className="box" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} placeholder="FILTER ISIN / SYMBOL / STATE" aria-label="Filter government securities" />
      </div>
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "LISTED", value: num(d.listed, 0), sub: label },
          { label: "TRADED THIS SESSION", value: num(d.tradedToday, 0), sub: d.asOf || "NO TAPE STAMP" },
          { label: "SESSION TURNOVER", value: ok(d.turnover) ? cr(d.turnover / 1e7, 2) : "—", sub: "NSE RETAIL SEGMENT" },
          quoteCell(d.benchmark),
        ]} />
        <FiVerdict label="TAPE READ" text={d.tradedToday ? `${d.tradedToday} OF ${d.listed} ${label} LINES PRINTED · THE REST SHOW A LAST TRADE OF UNKNOWN DATE — DO NOT READ THOSE AS TODAY'S LEVEL` : `NO ${label} LINE PRINTED THIS SESSION — NOTHING HERE IS A CURRENT PRICE`} tone={d.tradedToday ? "neutral" : "down"} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <Panel title={`${label} — ${bonds.length} SHOWN`}>
          <Table headers={["ISIN", "SECURITY", ">COUPON", "MATURITY", ">PRICE", ">YIELD", ">VS CURVE", ">CHANGE", ">VOLUME", "PRINT"]} rows={bonds.map((b) => [
            b.isin, <span key="n" title={b.issuer}>{b.name}</span>, b.couponType === "ZERO" ? "ZERO" : decimalPct(b.couponRate), maturityText(b), num(b.marketPrice),
            <span key="y" title={b.yieldNote}>{yieldText(b)}</span>, bp(b.spread), <Chg key="c" v={b.tradedToday ? b.changePct : null} />, b.tradedToday ? b.volume : "—",
            b.tradedToday ? "TODAY" : ok(b.marketPrice) ? <span key="p" className="faint">OLD</span> : "—",
          ])} empty={tradedOnly ? "NOTHING TRADED — TURN OFF “TRADED TODAY ONLY” TO SEE OLDER LAST PRICES." : "NO MATCHING SECURITY."} />
          <Foot>{d.kind === "tbills"
            ? "T-BILL MATURITY IS DECODED FROM THE SYMBOL (364D040327 = 04-MAR-2027). YIELD = (100 − PRICE) ÷ PRICE × 365 ÷ DAYS, RBI CONVENTION."
            : "MATURITY DATES COME FROM NSE'S OWN SECURITY LIST. IF THAT LIST IS DOWN THE YIELD FALLS BACK TO A RANGE. NO YIELD IS SHOWN WITHIN 5 DAYS OF A COUPON. SEMIANNUAL COUPONS."} UP TO 150 LINES, SESSION TURNOVER FIRST.</Foot>
        </Panel>
        {!!(d.auctions ?? []).length && <Panel title="OFFICIAL AUCTION LEVELS — RBI"><Table headers={AUCTION_HEAD} rows={d.auctions.map(auctionRow)} /></Panel>}
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI G-SEC READ" context={JSON.stringify({ kind: d.kind, asOf: d.asOf, benchmark: d.benchmark, auctions: d.auctions, traded: all.filter((b) => b.tradedToday).slice(0, 20).map((b) => ({ name: b.name, price: b.marketPrice, yieldLo: b.yieldLo, yieldHi: b.yieldHi, spread: b.spread })) })} />
      </>}
    </div>
  );
}

function Curve() {
  const [market, setMarket] = useState("IN");
  const [past, setPast] = useState("1M AGO");
  const { data, loading, error, reload } = useFi("curve", `market=${market}`);
  const d = data?.data ?? {};
  const s = d.slopes ?? {};
  const compare = (d.past ?? []).find((p: any) => p.label === past);
  const slope = d.market === "IN" ? s.s1s10 : s.s2s10;
  const shape = !ok(slope) ? "SHAPE UNKNOWN" : slope < -0.0005 ? "INVERTED" : slope < 0.0025 ? "FLAT" : "UPWARD SLOPING";
  const hist: any[] = d.history ?? [];
  const move10 = (d.moves ?? []).find((m: any) => m.tenor === 10)?.chg.find((c: any) => c.label === "1M AGO")?.value;
  const move2 = (d.moves ?? []).find((m: any) => m.tenor === 2)?.chg.find((c: any) => c.label === "1M AGO")?.value;
  const regime = ok(move10) && ok(move2) ? ` · 1M ${move10 + move2 > 0 ? "BEAR" : "BULL"} ${move10 - move2 > 0 ? "STEEPENING" : "FLATTENING"} (2Y ${bp(move2)}, 10Y ${bp(move10)})` : "";
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="YCRV" title="YIELD CURVE ANALYTICS" note="INDIA PILLARS = RBI AUCTION CUT-OFFS · US PILLARS = OFFICIAL TREASURY PAR YIELDS · ZEROS AND FORWARDS ARE MODELLED" />
      <MarketPills market={market} set={setMarket} />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "2S10S", value: bp(s.s2s10), sub: d.market === "IN" ? "2Y INTERPOLATED" : "PAR YIELDS" },
          { label: "1S10S", value: bp(s.s1s10), sub: "PAR YIELDS" },
          { label: "10S30S", value: bp(s.s10s30), sub: d.market === "IN" ? "30Y INTERPOLATED" : "PAR YIELDS" },
          { label: "2S5S10S FLY", value: bp(s.fly2s5s10), sub: "2×5Y − 2Y − 10Y" },
          { label: "5Y5Y FORWARD", value: decimalPct((d.forwards ?? []).find((f: any) => f.label === "5Y5Y")?.rate), sub: "CONTINUOUS · MODELLED" },
          { label: "PILLARS", value: String(d.par?.length ?? 0), sub: d.par?.length ? `TO ${d.par[0].observedAt}` : "NONE" },
        ]} />
        <FiVerdict label="CURVE READ" text={d.par?.length ? `${shape} · ${d.market === "IN" ? "1S10S" : "2S10S"} ${bp(slope)}${regime}` : d.note} tone={d.par?.length ? "neutral" : "down"} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <Panel title={`CURVE — ${d.market === "IN" ? "INDIA" : "UNITED STATES"}`}>
          {!!(d.past ?? []).length && <div className="toolbar">{d.past.map((p: any) => <Pill key={p.label} active={past === p.label} onClick={() => setPast(p.label)}>VS {p.label}</Pill>)}</div>}
          <YieldCurveSvg par={d.par ?? []} zeros={d.zeros ?? []} compare={compare ? { label: `${compare.label} (${compare.date})`, points: compare.points } : d.fit?.line.length ? { label: "FITTED TO NSE TRADES", points: d.fit.line } : undefined} marks={d.tapePoints} parLabel={d.market === "IN" ? "AUCTION CUT-OFF" : "PAR YIELD"} />
          <Foot>{d.note}{d.market === "IN" && d.tapeAsOf ? ` NSE TRADES ${d.tapeAsOf} SHAPE ONLY THE GREY FITTED LINE, NEVER THE AUCTION CURVE.` : ""}</Foot>
        </Panel>
        <div className="grid grid-2">
          <Panel title="PILLARS">
            <Table headers={["TENOR", "INSTRUMENT", ">YIELD", "OBSERVED"]} rows={(d.par ?? []).map((p: any) => [`${p.approx ? "~" : ""}${tenorText(p.tenor)}`, p.label ?? "PAR", decimalPct(p.rate), p.observedAt])} empty="NO PILLARS." />
            {d.market === "IN" && <Foot>~ = EXACT MATURITY NOT IN AN OPEN RBI NOTICE; A NEW ISSUE IS TAKEN AS WHOLE YEARS FROM SALE.</Foot>}
          </Panel>
          <div className="grid" style={{ gap: 10, alignContent: "start", gridTemplateColumns: "minmax(0,1fr)" }}>
            <Panel title="FORWARD LADDER — MODELLED">
              <Table headers={["FORWARD", ">IMPLIED RATE"]} rows={(d.forwards ?? []).map((f: any) => [f.label, decimalPct(f.rate)])} />
            </Panel>
            <Panel title="ZERO CURVE — MODELLED">
              <Table headers={["TENOR", ">ZERO (SEMIANNUAL)"]} rows={(d.zeros ?? []).map((z: any) => [tenorText(z.tenor), decimalPct(z.rate)])} empty="NEEDS FOUR PILLARS TO BOOTSTRAP." />
            </Panel>
          </div>
        </div>
        {!!d.fit?.rows.length && <GsecRichCheap fit={d.fit} />}
        {!!(d.stats ?? []).length && <Panel title="WHERE TODAY SITS — THIS CALENDAR YEAR">
          <Table headers={["MEASURE", ">NOW", ">LOW", ">HIGH", ">PERCENTILE", ">DAILY MOVE (60D)"]} rows={d.stats.map((x: any) => {
            const f = x.kind === "SPREAD" ? (v: unknown) => bp(v) : (v: unknown) => decimalPct(v);
            return [x.label, f(x.now), f(x.low), f(x.high), pct(x.percentile, true, 0), ok(x.volBp) ? `±${x.volBp.toFixed(1)} BP` : "—"];
          })} />
          <Foot>PERCENTILE = SHARE OF THIS YEAR'S {d.stats[0].days} TREASURY CLOSES AT OR BELOW TODAY. DAILY MOVE = ONE STANDARD DEVIATION.</Foot>
        </Panel>}
        {!!(d.moves ?? []).length && <div className="grid grid-2">
          <Panel title="CURVE SHIFT — SAME SOURCE, EARLIER DATES">
            <Table headers={["TENOR", ">NOW", ...d.moves[0].chg.map((c: any) => `>VS ${c.label}`)]} rows={d.moves.map((m: any) => [tenorText(m.tenor), decimalPct(m.now), ...m.chg.map((c: any) => bp(c.value))])} />
          </Panel>
          <Panel title="US 2Y / 10Y — TREASURY DAILY">
            <LineChart series={[
              { label: "2Y", color: "var(--amber)", values: hist.map((h) => h.y2) }, { label: "10Y", color: "var(--sec)", values: hist.map((h) => h.y10) },
            ]} dates={hist.map((h) => h.date)} height={150} yFmt={(v) => `${(v * 100).toFixed(2)}%`} />
          </Panel>
        </div>}
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI CURVE ANALYST" context={JSON.stringify({ market: d.market, par: d.par, zeros: d.zeros, forwards: d.forwards, slopes: s, moves: d.moves, stats: d.stats, marketFit: d.fit && { line: d.fit.line, rmse: d.fit.rmse, cheapest: d.fit.rows.filter((x: any) => !x.outlier).slice(0, 5) }, note: d.note })} />
      </>}
    </div>
  );
}

/** G-Secs against a smooth curve through the session's own trades. */
function GsecRichCheap({ fit }: { fit: any }) {
  const kept = (fit.rows as any[]).filter((r) => !r.outlier && r.turnoverValue >= 1e5);
  const row = (r: any) => [r.name, r.maturityDate, num(r.price), decimalPct(r.yield), bp(r.residual), lakh(r.turnoverValue)];
  const head = ["BOND", "MATURITY", ">PRICE", ">YIELD", ">VS FIT", ">TURNOVER"];
  return (
    <>
      <div className="grid grid-2">
        <Panel title="G-SECS CHEAP TO THE MARKET CURVE"><Table headers={head} rows={kept.filter((r) => r.residual > 0).slice(0, 10).map(row)} empty="NONE ABOVE THE LINE." /></Panel>
        <Panel title="G-SECS RICH TO THE MARKET CURVE"><Table headers={head} rows={kept.filter((r) => r.residual < 0).slice(-10).reverse().map(row)} empty="NONE BELOW THE LINE." /></Panel>
      </div>
      <Foot>MARKET CURVE = NELSON-SIEGEL LINE THROUGH {fit.used} OF {fit.count} G-SECS TRADED THIS SESSION ({fit.count - fit.used} OUTLIERS SET ASIDE). TYPICAL MISS {ok(fit.rmse) ? `${(fit.rmse * 1e4).toFixed(1)} BP` : "—"}: A SMALLER GAP THAN THAT IS NOISE. ₹1 LAKH MINIMUM TURNOVER SHOWN.</Foot>
    </>
  );
}

function OasChart({ legs }: { legs: any[] }) {
  const get = (id: string) => (legs.find((l) => l.observations.some((o: any) => o.id === id))?.observations ?? []) as Array<{ observedAt: string; value: number }>;
  const hy = new Map(get("BAMLH0A0HYM2").map((o) => [o.observedAt, o.value]));
  const ig = get("BAMLC0A0CM").filter((o) => hy.has(o.observedAt));
  if (ig.length < 2) return <p className="muted">OAS HISTORY UNAVAILABLE.</p>;
  return <LineChart series={[
    { label: "IG OAS", color: "var(--amber)", values: ig.map((o) => o.value) }, { label: "HY OAS", color: "var(--sec)", values: ig.map((o) => hy.get(o.observedAt) ?? null) },
  ]} dates={ig.map((o) => o.observedAt)} height={150} yFmt={(v) => `${(v * 100).toFixed(1)}%`} />;
}

const RATING_HEAD = ["BUCKET", ">TRADED", ">MEDIAN YIELD", ">SPREAD TO G-SEC", ">MEDIAN TENOR", ">TURNOVER"];
const ratingRow = (g: any) => [g.rating, g.count, decimalPct(g.medianYield), bp(g.medianSpread), ok(g.medianTenor) ? `${g.medianTenor.toFixed(1)}Y` : "—", lakh(g.turnover)];
const TAX_NOTE = "TAX-FREE IS INFERRED, NOT PUBLISHED: A NOTIFIED PSU ISSUER, RETAIL FACE VALUE AND A LISTING BETWEEN 2011 AND MARCH 2017. THOSE BONDS YIELD LESS BY DESIGN, SO THEY ARE KEPT OUT OF EVERY OTHER MEDIAN.";

const CORP_TENORS: Record<string, [number, number]> = { ALL: [0, Infinity], "1-3Y": [1, 3], "3-5Y": [3, 5], "5-10Y": [5, 10], "10Y+": [10, Infinity] };

function Corp() {
  const [q, setQ] = useState("");
  const [rating, setRating] = useState("");
  const [tenor, setTenor] = useState("ALL");
  const [minYield, setMinYield] = useState("");
  const [sort, setSort] = useState("turnoverValue");
  const [tax, setTax] = useState("");
  const { data, loading, error, reload } = useFi("corp", `q=${encodeURIComponent(useDebounced(q))}&rating=${encodeURIComponent(rating)}`);
  const d = data?.data ?? {};
  const taxRate = tax.trim() ? Number(tax) / 100 : NaN;
  const bonds = useMemo(() => {
    const [lo, hi] = CORP_TENORS[tenor];
    const floor = minYield.trim() ? Number(minYield) / 100 : -Infinity;
    const key = (b: any) => (sort === "turnoverValue" && !b.tradedToday ? 0 : ok(b[sort]) ? b[sort] : -Infinity);
    return ((d.bonds ?? []) as any[])
      .filter((b) => tenor === "ALL" || (b.tenor >= lo && b.tenor < hi))
      .filter((b) => floor === -Infinity || (ok(b.yield) && b.yield >= floor))
      .map((b) => ({ ...b, net: !ok(b.yield) || !ok(taxRate) ? null : b.taxFree ? b.yield : afterTaxYield(b, b.marketPrice, settlementToday(), taxRate) }))
      .sort((a, b) => key(b) - key(a) || 0);
  }, [d.bonds, tenor, minYield, sort, taxRate]);
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="CORP" title="CORPORATE BONDS & CREDIT" note="NSE LISTED DEBT (DELAYED) · TAPE RATINGS ONLY · SPREAD TO RBI AUCTION CURVE AT THE SAME TENOR" />
      <div className="toolbar">
        <input className="box" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} placeholder="ISSUER / ISIN / SYMBOL" aria-label="Filter corporate bonds" />
        {(["", "AAA", "AA", "A", "BBB", "UNRATED", "TAX-FREE"] as const).map((r) => <Pill key={r || "ALL"} active={rating === r} onClick={() => setRating(r)}>{r || "ALL"}</Pill>)}
      </div>
      <div className="toolbar">
        <label style={FIELD}>YEARS LEFT<select className="box" value={tenor} onChange={(e) => setTenor(e.target.value)}>{Object.keys(CORP_TENORS).map((t) => <option key={t}>{t}</option>)}</select></label>
        <label style={FIELD}>MIN YIELD %<input className="box" type="number" step="0.25" value={minYield} onChange={(e) => setMinYield(e.target.value)} placeholder="ANY" /></label>
        <label style={FIELD}>SORT BY<select className="box" value={sort} onChange={(e) => setSort(e.target.value)}>{[["turnoverValue", "TURNOVER"], ["yield", "YIELD"], ["spread", "SPREAD"], ["tenor", "YEARS LEFT"], ["net", "AFTER-TAX YIELD"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label style={FIELD}>YOUR TAX RATE %<input className="box" type="number" min={0} max={60} step="0.1" value={tax} onChange={(e) => setTax(e.target.value)} placeholder="E.G. 31.2" /></label>
      </div>
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "TRADED / LISTED", value: `${num(d.tradedToday, 0)} / ${num(d.listed, 0)}`, sub: d.asOf || "NO TAPE STAMP" },
          { label: "SESSION TURNOVER", value: ok(d.turnover) ? cr(d.turnover / 1e7, 2) : "—", sub: "NSE RETAIL SEGMENT" },
          { label: "MEDIAN YIELD", value: decimalPct(d.medianYield), sub: "TRADED TODAY" },
          { label: "MEDIAN SPREAD", value: bp(d.medianSpread), sub: "MATCHED TENOR" },
          ...(d.oas ?? []).map(quoteCell),
        ]} />
        <FiVerdict label="CREDIT READ" text={d.tradedToday ? `${d.tradedToday} BONDS TRADED · MEDIAN YIELD ${decimalPct(d.medianYield)}, ${bp(d.medianSpread)} OVER G-SEC · SMALL RETAIL PRINTS — CHECK SIZE BEFORE RELYING ON A LEVEL` : "NO CORPORATE BOND PRINTED THIS SESSION"} tone={d.tradedToday ? "neutral" : "down"} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <Panel title={`BOND BOARD — ${bonds.length} SHOWN`}>
          <Table headers={["ISIN", "BOND", "RATING", ">COUPON", "MATURITY", ">PRICE", ">YIELD", ">AFTER TAX", ">SPREAD", ">CHANGE", ">TURNOVER"]} rows={bonds.map((b) => [
            b.isin, <span key="n">{b.name}<br /><span className="faint" style={{ fontSize: 10 }}>{b.issuer}</span></span>, <span key="r" title={b.creditRating}>{b.bucket}{b.taxFree && <span className="badge" style={{ marginLeft: 4 }}>TAX-FREE?</span>}</span>, b.couponType === "ZERO" ? "ZERO" : decimalPct(b.couponRate), maturityText(b), num(b.marketPrice),
            ok(b.yield) ? <span key="y" title={b.yieldNote}>{yieldText(b)}</span> : <span key="y" className="faint" style={{ fontSize: 10 }}>{b.yieldNote}</span>, decimalPct(b.net), bp(b.spread), <Chg key="c" v={b.tradedToday ? b.changePct : null} />, b.tradedToday ? b.turnover : "NO PRINT",
          ])} empty="NO MATCHING BOND." />
          <Foot>PRICE IS DIRTY (INCLUDES ACCRUED), PER 100 FACE. COUPON FREQUENCY IS INFERRED FROM A PUBLISHED INTEREST DATE WHERE ONE SETTLES IT, ELSE SEMIANNUAL IS ASSUMED; ~ MARKS A YIELD THAT MOVES 25BP OR MORE IF THE BOND PAYS ANNUALLY (HOVER). WITHHELD NEAR A COUPON DATE AND WHERE TERMS ARE MISSING. AFTER TAX = COUPONS TAXED AT YOUR RATE; CAPITAL GAINS TAX IS IGNORED. CALL/PUT TERMS ARE NOT PUBLISHED. UP TO 250 LINES, TRADED TODAY FIRST, THEN FILTERED.</Foot>
        </Panel>
        <Panel title="ISSUERS — MOST TRADED TODAY">
          <Table headers={["ISSUER", "RATING", ">BONDS", ">TURNOVER", ">MEDIAN YIELD", ">MEDIAN SPREAD", ">MEDIAN TENOR"]} rows={(d.issuers ?? []).map((x: any) => [
            <button key="i" className="ghost" style={{ padding: "2px 6px", textAlign: "left" }} onClick={() => { setRating(""); setQ(x.issuer.toUpperCase()); }}>{x.issuer}</button>, x.bucket, x.count, lakh(x.turnover), decimalPct(x.medianYield), bp(x.medianSpread), tenorText(x.medianTenor),
          ])} empty="NOTHING TRADED." />
          <Foot>CLICK AN ISSUER TO LIST ALL ITS BONDS. RATING IS THAT OF ITS MOST TRADED BOND.</Foot>
        </Panel>
        <div className="grid grid-2">
          <Panel title="RATING BUCKETS — TRADED TODAY"><Table headers={RATING_HEAD} rows={(d.ratingGroups ?? []).map(ratingRow)} /><Foot>{TAX_NOTE}</Foot></Panel>
          <Panel title="US CREDIT SPREADS (OAS) — FRED DAILY"><OasChart legs={data.legs} /></Panel>
        </div>
        <Panel title="YIELD HEATMAP — DARKER = HIGHER YIELD RANK"><BondHeatmap bonds={bonds.filter((b) => b.tradedToday)} /></Panel>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="credit" title="AI CREDIT ANALYST" context={JSON.stringify({ asOf: d.asOf, ratingGroups: d.ratingGroups, issuers: d.issuers, medianSpread: d.medianSpread, oas: d.oas, traded: bonds.filter((b) => b.tradedToday).slice(0, 15).map((b) => ({ name: b.name, rating: b.creditRating, yield: b.yield, spread: b.spread, tenor: b.tenor })), caveat: TAX_NOTE })} />
      </>}
    </div>
  );
}

const FREQS = [[1, "ANNUAL"], [2, "SEMIANNUAL"], [4, "QUARTERLY"], [12, "MONTHLY"]] as const;

function Valuation() {
  const settlement = settlementToday();
  const [f, setF] = useState({ coupon: 8, issue: "2015-01-01", maturity: "2035-01-01", freq: 2, price: 100, dayCount: "ACT/ACT" });
  const [hold, setHold] = useState("1");
  const [exit, setExit] = useState("");
  const [isin, setIsin] = useState("");
  const [looked, setLooked] = useState("");
  const tape = useFi("valuation", looked ? `isin=${encodeURIComponent(looked)}` : "");
  const found = looked ? tape.data?.data?.valuation : null;
  const bond = useMemo<Bond>(() => ({
    name: "CUSTOM BOND", issuer: "USER INPUT", country: "IN", currency: "INR", type: "CORP",
    couponType: f.coupon > 0 ? "FIXED" : "ZERO", couponRate: f.coupon / 100,
    issueDate: f.issue, maturityDate: f.maturity, redemptionValue: 100,
    frequency: f.freq, dayCount: f.dayCount as Bond["dayCount"], face: 100,
  }), [f]);
  const r = useMemo(() => {
    const flows = generateCashflows(bond).filter((c) => c.date > settlement);
    const priced = isFinite(f.price) && f.price > 0;
    const y = priced ? ytm(f.price, bond, settlement) : NaN;
    return {
      flows, y, ai: accruedInterest(bond, settlement),
      yw: priced ? ytw(f.price, bond, settlement) : NaN,
      risk: isFinite(y) ? bondRisk(bond, settlement, f.price) : null,
      dv: isFinite(y) ? dv01(flows, settlement, y, bond.frequency, bond.dayCount) : NaN,
      effDur: isFinite(y) ? effectiveDuration(cleanPriceFromYield(bond, settlement, y + 0.0025), cleanPriceFromYield(bond, settlement, y - 0.0025), f.price + accruedInterest(bond, settlement), 0.0025) : NaN,
      shocks: isFinite(y) ? [-200, -100, -50, -25, 25, 50, 100, 200].map((b) => ({ b, px: cleanPriceFromYield(bond, settlement, y + b / 10_000) })) : [],
    };
  }, [bond, f.price, settlement]);
  const exitYield = exit.trim() ? Number(exit) / 100 : r.y;
  const hz = bondHorizon(bond, f.price, settlement, Number(hold), exitYield);
  const load = () => setF({
    coupon: Number((found.bond.couponRate * 100).toFixed(4)), issue: found.bond.issueDate, maturity: found.bond.maturityDate,
    freq: found.bond.frequency, price: Number(found.cleanPrice.toFixed(4)), dayCount: found.bond.dayCount,
  });
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="BVAL" title="BOND VALUATION & PRICING" note="EXACT DISCOUNTING · CLEAN/DIRTY · YIELD · DURATION · CONVEXITY · DV01 · PRICE UNDER YIELD SHOCKS" />
      <div className="grid grid-2">
        <div className="panel">
          <p className="p-head">BOND INPUTS</p>
          <form className="toolbar" onSubmit={(e) => { e.preventDefault(); if (looked === isin.trim()) tape.reload(); else setLooked(isin.trim()); }}>
            <input className="box" value={isin} onChange={(e) => setIsin(e.target.value.toUpperCase())} placeholder="NSE ISIN" aria-label="ISIN" />
            <button className="ghost" disabled={!isin.trim()}>LOOK UP ▸</button>
          </form>
          {looked && tape.loading && <p className="muted">LOOKING UP ISIN…</p>}
          {looked && tape.error && <p className="neg">FEED ERROR — {tape.error}</p>}
          {found && <div style={{ margin: "8px 0" }}>
            <p style={{ fontSize: 12 }}>{found.bond.name} · {found.bond.issuer} · {found.bucket}{found.taxFree ? " · LIKELY TAX-FREE" : ""}</p>
            <p style={{ fontSize: 12 }}>TRADED {num(found.tradedPrice)} DIRTY {found.tradedToday ? "TODAY" : "(OLD PRINT)"} · YIELD {found.band ? `${decimalPct(found.band.lo)}–${decimalPct(found.band.hi)}` : decimalPct(found.ytm)} · {bp(found.spread)} TO G-SEC · Z-SPREAD {bp(found.zSpread)}{ok(found.yieldAlt) ? ` · ${decimalPct(found.yieldAlt)} IF PAID ANNUALLY` : ""}</p>
            <button className="btn" onClick={load}>LOAD TERMS + PRICE</button>
            <Foot>{(found.bondAssumptions ?? []).join(" · ")}{found.band ? " · LOADED WITH A 1-JUL MATURITY AND THE BAND MIDPOINT" : ""}</Foot>
          </div>}
          {looked && !tape.loading && tape.data && !found && <p className="faint" style={{ fontSize: 10.5 }}>{tape.data.data?.message ?? "ISIN NOT FOUND."}</p>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
            <label style={FIELD}>COUPON %<input className="box" type="number" step="0.01" min={0} value={f.coupon} onChange={(e) => setF({ ...f, coupon: Number(e.target.value) })} /></label>
            <label style={FIELD}>FREQUENCY<select className="box" value={f.freq} onChange={(e) => setF({ ...f, freq: Number(e.target.value) })}>{FREQS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label style={FIELD}>ISSUE DATE<input className="box" type="date" value={f.issue} onChange={(e) => setF({ ...f, issue: e.target.value })} /></label>
            <label style={FIELD}>MATURITY<input className="box" type="date" value={f.maturity} onChange={(e) => setF({ ...f, maturity: e.target.value })} /></label>
            <label style={FIELD}>CLEAN PRICE<input className="box" type="number" step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} /></label>
            <label style={FIELD}>DAY COUNT<select className="box" value={f.dayCount} onChange={(e) => setF({ ...f, dayCount: e.target.value })}>
              {["ACT/ACT", "ACT/365F", "ACT/360", "30/360", "30E/360"].map((x) => <option key={x}>{x}</option>)}
            </select></label>
          </div>
        </div>
        <div className="panel">
          <p className="p-head">OUTPUT — PER 100 FACE · SETTLEMENT {settlement}</p>
          <FiCells cells={[
            { label: "YTM", value: decimalPct(r.y), sub: r.yw !== r.y ? `WORST ${decimalPct(r.yw)}` : "COUPON-FREQ COMPOUNDING" },
            { label: "ACCRUED", value: num(r.ai, 4), sub: bond.dayCount },
            { label: "DIRTY PRICE", value: num(f.price + r.ai), sub: "CLEAN + ACCRUED" },
            { label: "CURRENT YIELD", value: decimalPct(currentYield(bond.face * bond.couponRate, f.price, bond.face)), sub: "COUPON ÷ CLEAN" },
            { label: "MOD DURATION", value: num(r.risk?.modified), sub: `MACAULAY ${num(r.risk?.macaulay)}` },
            { label: "EFFECTIVE DUR", value: num(r.effDur), sub: "±25BP RE-PRICE" },
            { label: "CONVEXITY", value: num(r.risk?.convexity), sub: "ANNUALISED" },
            { label: "DV01", value: num(r.dv, 4), sub: "₹ PER 100 FACE" },
          ]} />
          <FiVerdict label="PRICING READ" text={isFinite(r.y) ? `YIELDS ${decimalPct(r.y)} · A 100BP RISE COSTS ${num(f.price - (r.shocks.find((s) => s.b === 100)?.px ?? NaN))} POINTS` : "TERMS DO NOT PRICE — CHECK DATES AND PRICE"} tone={isFinite(r.y) ? "neutral" : "down"} />
        </div>
      </div>
      <div className="grid grid-2">
        <Panel title="PRICE UNDER YIELD SHOCKS — EXACT">
          <Table headers={["SHOCK", ">YIELD", ">CLEAN PRICE", ">CHANGE"]} rows={r.shocks.map((s) => [bp(s.b / 10_000), decimalPct(r.y + s.b / 10_000), num(s.px), <span key="c" className={s.px >= f.price ? "pos" : "neg"}>{num(s.px - f.price)}</span>])} empty="NO YIELD — NO SHOCKS." />
        </Panel>
        <Panel title={`REMAINING CASH FLOWS — ${r.flows.length}`}>
          <CashflowBars flows={r.flows} />
        </Panel>
      </div>
      <Panel title="HOLDING-PERIOD RETURN — BUY NOW, SELL LATER">
        <div className="toolbar">
          <label style={FIELD}>YEARS HELD<input className="box" type="number" min={0.1} step="0.25" value={hold} onChange={(e) => setHold(e.target.value)} /></label>
          <label style={FIELD}>YIELD WHEN SOLD %<input className="box" type="number" step="0.05" value={exit} onChange={(e) => setExit(e.target.value)} placeholder={isFinite(r.y) ? (r.y * 100).toFixed(2) : "YIELD"} /></label>
        </div>
        <FiCells cells={[
          { label: "TOTAL RETURN", value: decimalPct(hz.total), sub: "OVER THE PERIOD" },
          { label: "PER YEAR", value: decimalPct(hz.annualised), sub: "ANNUALISED" },
          { label: "COUPONS RECEIVED", value: num(hz.income), sub: "PER 100 FACE" },
          { label: "SALE PRICE", value: num(hz.exitClean), sub: "CLEAN" },
        ]} />
        <Foot>LEFT BLANK, THE SALE YIELD IS TODAY'S YIELD. COUPONS ARE NOT REINVESTED; NO TAX OR DEALING COST. SALE MUST FALL BEFORE MATURITY.</Foot>
      </Panel>
      <Panel title="CASH-FLOW SCHEDULE">
        <Table headers={["DATE", "PERIOD", ">COUPON", ">PRINCIPAL", ">TOTAL"]} rows={r.flows.slice(0, 40).map((c) => [c.date, c.irregular ? "STUB" : "REGULAR", num(c.coupon, 3), num(c.principal, 3), num(c.amount, 3)])} empty="NO CASH FLOWS — CHECK BOND TERMS." />
        <Foot>{r.flows.length > 40 ? `FIRST 40 OF ${r.flows.length}. ` : ""}IRREGULAR STUBS ARE PRO-RATED BY DAY COUNT. WEEKENDS AND HOLIDAYS ARE NOT ADJUSTED. Z-SPREAD NEEDS AN NSE LOOKUP BECAUSE IT USES THE INDIA CURVE.</Foot>
      </Panel>
      <AiBlock kind="valuation" title="AI BOND VALUATION" context={JSON.stringify({ ...f, settlement, accrued: r.ai, ytm: r.y, modDuration: r.risk?.modified, convexity: r.risk?.convexity, dv01: r.dv, shocks: r.shocks })} />
    </div>
  );
}

function Rates() {
  const [market, setMarket] = useState("IN");
  const [fixed, setFixed] = useState("");
  const [tenor, setTenor] = useState(5);
  const [notional, setNotional] = useState(10_000_000);
  const { data, loading, error, reload } = useFi("rates", `market=${market}`);
  const d = data?.data ?? {};
  const swaps: any[] = d.swaps ?? [];
  const s = swaps.find((x) => x.tenor === tenor);
  const cur = d.market === "US" ? "$" : "₹";
  const paid = fixed.trim() ? Number(fixed) / 100 : NaN;
  const mtm = s && isFinite(paid) ? notional * (s.fair - paid) * s.annuity : NaN;
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="SWAP" title="INTEREST RATE DERIVATIVES" note="RATES IMPLIED BY THE GOVERNMENT CURVE · MODELLED · NOT OIS OR DEALER QUOTES, AND NO SWAP SPREAD IS ADDED" />
      <MarketPills market={market} set={setMarket} />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={(d.anchors ?? []).map(quoteCell)} />
        <FiVerdict label="FORWARD READ" text={(() => {
          const f1 = (d.forwards ?? []).find((f: any) => f.label === "1Y1Y")?.rate, on = d.anchors?.[0]?.value;
          return ok(f1) && ok(on) ? `1Y RATE, 1Y FORWARD ${decimalPct(f1)} VS OVERNIGHT ${decimalPct(on)} (${bp(f1 - on)}) · INCLUDES TERM PREMIUM, SO NOT A PURE POLICY FORECAST` : d.note;
        })()} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <Panel title="PAR SWAP LADDER — CURVE-IMPLIED">
            <Table headers={["TENOR", ">FAIR FIXED", ">ANNUITY", `>DV01 PER ${cur}1 CR`]} rows={swaps.map((x) => [`${x.tenor}Y`, decimalPct(x.fair, 3), num(x.annuity, 4), `${cur}${num(x.annuity * 1e7 * 1e-4, 0)}`])} empty="NO CURVE." />
            <Foot>ANNUAL FIXED LEG. DV01 = VALUE OF 1BP ON THE FIXED RATE.</Foot>
          </Panel>
          <Panel title="FORWARD LADDER — MODELLED">
            <Table headers={["FORWARD", ">IMPLIED RATE"]} rows={(d.forwards ?? []).map((f: any) => [f.label, decimalPct(f.rate, 3)])} />
            <Foot>1Y1Y = ONE-YEAR RATE STARTING IN ONE YEAR. CONTINUOUS COMPOUNDING.</Foot>
          </Panel>
        </div>
        <Panel title="PAYER SWAP MARK-TO-MARKET — YOUR FIXED RATE">
          <div className="toolbar">
            <label style={FIELD}>FIXED RATE YOU PAY, %<input className="box" type="number" step="0.01" value={fixed} onChange={(e) => setFixed(e.target.value)} placeholder="E.G. 7.10" /></label>
            <label style={FIELD}>NOTIONAL {cur}<input className="box" type="number" min={0} value={notional} onChange={(e) => setNotional(Number(e.target.value))} /></label>
            <label style={FIELD}>REMAINING TENOR<select className="box" value={tenor} onChange={(e) => setTenor(Number(e.target.value))}>{swaps.map((x) => <option key={x.tenor} value={x.tenor}>{x.tenor}Y</option>)}</select></label>
            <strong className={isFinite(mtm) ? (mtm >= 0 ? "pos" : "neg") : ""}>MTM {isFinite(mtm) ? rs(mtm, 0, cur) : "— ENTER A RATE"}</strong>
          </div>
          <Foot>MTM = NOTIONAL × (FAIR FIXED − YOUR FIXED) × ANNUITY. POSITIVE = GAIN TO THE FIXED PAYER. NO DEALER SPREAD, COLLATERAL OR ACCRUED LEG.</Foot>
        </Panel>
        <Panel title="DISCOUNT CURVE USED"><YieldCurveSvg par={d.par ?? []} zeros={d.zeros ?? []} /><Foot>{d.note}</Foot></Panel>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI RATES & SWAPS" context={JSON.stringify({ market: d.market, swaps, forwards: d.forwards, anchors: d.anchors, note: d.note })} />
      </>}
    </div>
  );
}

function Credit() {
  const [pd, setPd] = useState("");
  const [lgd, setLgd] = useState("");
  const [ead, setEad] = useState("");
  const { data, loading, error, reload } = useFi("credit");
  const d = data?.data ?? {};
  const [rec, setRec] = useState("");
  const recovery = rec.trim() ? Number(rec) / 100 : NaN;
  const given = [pd, lgd, ead].every((x) => x.trim() !== "");
  const ecl = given ? expectedCreditLoss(Number(ead), Number(pd) / 100, Number(lgd) / 100) : NaN;
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="CREDIT" title="CREDIT RISK ANALYTICS" note="SPREADS FROM BONDS THAT TRADED THIS SESSION · RATINGS FROM THE TAPE · PD AND LGD ARE YOURS TO SUPPLY" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "AA OVER AAA", value: bp(d.compression?.aaToAaa), sub: "MEDIAN SPREAD STEP" },
          { label: "A OVER AA", value: bp(d.compression?.aToAa), sub: "MEDIAN SPREAD STEP" },
          { label: "BONDS TRADED", value: num(d.traded, 0), sub: d.asOf || "NO TAPE STAMP" },
          ...(d.oas ?? []).map(quoteCell),
        ]} />
        <FiVerdict label="CREDIT READ" text={ok(d.compression?.aaToAaa) ? `MOVING FROM AAA TO AA PAYS ${bp(d.compression.aaToAaa)}; AA TO A PAYS ${bp(d.compression.aToAa)} · ONE SESSION OF SMALL PRINTS, NOT A DEALER CURVE` : "TOO FEW RATED PRINTS THIS SESSION TO COMPARE BUCKETS"} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <Panel title="SPREAD BY RATING BUCKET"><Table headers={RATING_HEAD} rows={(d.ratingGroups ?? []).map(ratingRow)} empty="NO TRADED BONDS." /><Foot>{TAX_NOTE}</Foot></Panel>
          <Panel title="US CREDIT SPREADS (OAS) — FRED DAILY"><OasChart legs={data.legs} /></Panel>
        </div>
        <Panel title="DEFAULT RISK THE SPREAD PAYS FOR — YOUR RECOVERY ASSUMPTION">
          <div className="toolbar"><label style={FIELD}>RECOVERY IF IT DEFAULTS, %<input className="box" type="number" min={0} max={99} value={rec} onChange={(e) => setRec(e.target.value)} placeholder="E.G. 40" /></label></div>
          <Table headers={["BUCKET", ">SPREAD", ">IMPLIED DEFAULT / YEAR", ">BY MEDIAN MATURITY"]} rows={(d.ratingGroups ?? []).filter((g: any) => g.rating !== "TAX-FREE" && ok(g.medianSpread)).map((g: any) => {
            const rate = impliedDefaultRate(g.medianSpread, recovery);
            return [g.rating, bp(g.medianSpread), decimalPct(rate), ok(g.medianTenor) ? `${decimalPct(1 - Math.exp(-rate * g.medianTenor))} (${g.medianTenor.toFixed(1)}Y)` : "—"];
          })} empty="NO TRADED BONDS." />
          <Foot>IMPLIED DEFAULT RATE = SPREAD ÷ (1 − RECOVERY). — WHERE THE SPREAD IS NEGATIVE. IT IS A BREAKEVEN, NOT A FORECAST: PART OF ANY SPREAD PAYS FOR ILLIQUIDITY AND TAX. NO RECOVERY RATE IS FILLED IN FOR YOU.</Foot>
        </Panel>
        <div className="grid grid-2">
          <Panel title="WIDEST SPREADS TRADED TODAY">
            <Table headers={["BOND", "RATING", ">TENOR", ">YIELD", ">SPREAD", ">TURNOVER"]} rows={(d.widest ?? []).map((b: any) => [<span key="n">{b.name}<br /><span className="faint" style={{ fontSize: 10 }}>{b.issuer}</span></span>, b.bucket, tenorText(b.tenor), decimalPct(b.yield), bp(b.spread), b.turnover])} empty="NO PRICED BONDS." />
            <Foot>{d.note}</Foot>
          </Panel>
          <Panel title="EXPECTED CREDIT LOSS — YOUR INPUTS">
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label style={FIELD}>DEFAULT PROBABILITY %<input className="box" type="number" min={0} max={100} step="0.1" value={pd} onChange={(e) => setPd(e.target.value)} placeholder="PD" /></label>
              <label style={FIELD}>LOSS GIVEN DEFAULT %<input className="box" type="number" min={0} max={100} value={lgd} onChange={(e) => setLgd(e.target.value)} placeholder="LGD" /></label>
              <label style={FIELD}>EXPOSURE ₹<input className="box" type="number" min={0} value={ead} onChange={(e) => setEad(e.target.value)} placeholder="EAD" /></label>
              <label style={FIELD}>EXPECTED LOSS ₹<input className="box" value={num(ecl, 0)} readOnly /></label>
            </div>
            <Foot>LOSS = EXPOSURE × PD × LGD, UNDISCOUNTED. NO PUBLIC TAPE GIVES PD OR LGD, SO NO DEFAULT IS FILLED IN.</Foot>
          </Panel>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="credit" title="AI CREDIT RISK" context={JSON.stringify({ asOf: d.asOf, ratingGroups: d.ratingGroups, compression: d.compression, oas: d.oas, caveat: TAX_NOTE, ecl: given ? { pd, lgd, ead, ecl } : "NOT SUPPLIED" })} />
      </>}
    </div>
  );
}

const SHIFTS = [-100, -50, -25, 0, 25, 50, 100];
const TRADE_TENORS = [2, 3, 5, 7, 10, 15, 20, 30];

/** What each tenor returns if the whole curve moves: the table behind a duration call. */
function ScenarioReturns({ par, h }: { par: any; h: number }) {
  const [market, setMarket] = useState("IN");
  const pts = par?.[market] ?? [];
  const rows = TRADE_TENORS.map((t) => ({ t, r: SHIFTS.map((s) => horizonReturn(pts, t, h, s)) })).filter((x) => x.r.every(ok));
  const best = SHIFTS.map((_, j) => Math.max(...rows.map((x) => x.r[j])));
  return (
    <Panel title={`SCENARIO RETURNS — ${HORIZON_LABEL.find(([v]) => v === h)?.[1]} HOLD, WHOLE CURVE MOVES`}>
      <MarketPills market={market} set={setMarket} />
      <Table headers={["TENOR", ...SHIFTS.map((s) => `>${s === 0 ? "UNCHANGED" : bp(s / 1e4)}`)]} rows={rows.map((x) => [
        `${x.t}Y`, ...x.r.map((v, j) => <span key={j} className={v >= 0 ? "pos" : "neg"} style={{ fontWeight: v === best[j] ? 700 : 400 }}>{decimalPct(v)}{v === best[j] ? " ◄" : ""}</span>),
      ])} empty="NO CURVE." />
      <Foot>YIELD EARNED + ROLL-DOWN + PRICE CHANGE, BEFORE FUNDING, NOT ANNUALISED. ◄ = BEST TENOR IN THAT SCENARIO. PAR BONDS ON THE PUBLISHED CURVE; MODELLED.</Foot>
    </Panel>
  );
}

/** Curve switch or butterfly, sized so that a parallel move nets to zero. */
function TradeBuilder({ par, h, funding }: { par: any; h: number; funding: Record<string, number | null> }) {
  const [market, setMarket] = useState("IN");
  const [buy, setBuy] = useState(5);
  const [a, setA] = useState(2);
  const [b, setB] = useState(10);
  const [size, setSize] = useState(10_000_000);
  const cur = market === "US" ? "$" : "₹";
  const sell = [...new Set([a, b])].filter((t) => t > 0);
  const t = size > 0 && !sell.includes(buy) ? spreadTrade(par?.[market] ?? [], buy, sell, size, h, funding[market] ?? NaN) : null;
  const pick = (label: string, v: number, set: (n: number) => void, none?: boolean) => (
    <label style={FIELD}>{label}<select className="box" value={v} onChange={(e) => set(Number(e.target.value))}>{none && <option value={0}>NONE</option>}{TRADE_TENORS.map((x) => <option key={x} value={x}>{x}Y</option>)}</select></label>
  );
  return (
    <Panel title="TRADE BUILDER — SWITCH OR BUTTERFLY, PARALLEL-NEUTRAL">
      <MarketPills market={market} set={setMarket} />
      <div className="toolbar" style={{ marginTop: 8 }}>
        {pick("BUY", buy, setBuy)}{pick("SELL", a, setA)}{pick("AND SELL", b, setB, true)}
        <label style={FIELD}>BUY AMOUNT {cur}<input className="box" type="number" min={0} step={1000000} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>
      </div>
      {!t ? <p className="muted">{sell.includes(buy) ? "BUY AND SELL TENORS MUST DIFFER." : "NO CURVE OR FUNDING RATE FOR THIS TRADE."}</p> : <>
        <FiCells cells={[
          { label: sell.length > 1 ? "BELLY OVER WINGS" : "YIELD PICK-UP", value: bp(t.level, 1), sub: "BUY YIELD − SELL YIELD" },
          { label: "CARRY + ROLL", value: rs(t.carry, 0, cur), sub: `OVER ${HORIZON_LABEL.find(([v]) => v === h)?.[1]}` },
          { label: "EACH 1BP IN THE SPREAD", value: rs(t.dv01, 0, cur), sub: "GAIN IF IT NARROWS" },
          { label: "CUSHION", value: bp(t.cushionBp / 1e4, 1), sub: t.cushionBp >= 0 ? "WIDENING BEFORE A LOSS" : "NARROWING NEEDED TO BREAK EVEN" },
        ]} />
        <Table headers={["SIDE", "TENOR", ">YIELD", ">AMOUNT", ">DV01"]} rows={t.legs.map((l) => [l.side, `${l.tenor}Y`, decimalPct(l.yield), rs(l.notional, 0, cur), rs(l.dv01, 0, cur)])} />
      </>}
      <Foot>SELL LEGS ARE SIZED TO MATCH THE BUY LEG'S DV01, SPLIT EQUALLY IF THERE ARE TWO. ALL LEGS ARE FUNDED AT THE OVERNIGHT RATE. PAR BONDS ON THE PUBLISHED CURVE: NO BID-OFFER, REPO SPECIALNESS OR SHORTING COST. A CALCULATOR, NOT A RECOMMENDATION.</Foot>
    </Panel>
  );
}

const HORIZON_LABEL: Array<[number, string]> = [[0.25, "3M"], [0.5, "6M"], [1, "12M"]];

function Value() {
  const [h, setH] = useState(0.25);
  const { data, loading, error, reload } = useFi("value", `h=${h}`);
  const d = data?.data ?? {};
  const sdl: any[] = d.sdl ?? [];
  const best = (rows: any[]) => [...(rows ?? [])].filter((r) => ok(r.breakevenBp)).sort((a, b) => b.breakevenBp - a.breakevenBp)[0];
  const bi = best(d.india?.rows), bu = best(d.us?.rows);
  const word = (m: string, b: any) => (b ? `${m}: ${b.breakevenBp > 0 ? `${b.tenor}Y HAS THE WIDEST CUSHION, ${bp(b.breakevenBp / 10_000)} TO BREAKEVEN` : "NO TENOR EARNS ITS FUNDING"}` : `${m}: NO CARRY DATA`);
  const carry = (title: string, x: any) => (
    <Panel title={title}>
      <Table headers={["TENOR", ">YIELD", ">CARRY", ">ROLL", ">TOTAL", ">BREAKEVEN"]} rows={(x?.rows ?? []).map((r: any) => [
        `${r.tenor}Y`, decimalPct(r.yield), pct(r.carry, true), pct(r.roll, true), pct(r.total, true), bp(ok(r.breakevenBp) ? r.breakevenBp / 10_000 : null),
      ])} empty="NO CURVE OR FUNDING RATE." />
      <Foot>FUNDED AT {x?.funding?.label ?? "—"} {decimalPct(x?.funding?.value)} ({x?.funding?.observedAt || "—"}). % OF PRICE OVER THE HORIZON, NOT ANNUALISED.</Foot>
    </Panel>
  );
  const corp = (title: string, rows: any[]) => (
    <Panel title={title}>
      <Table headers={["BOND", "RATING", ">TENOR", ">YIELD", ">SPREAD", ">VS BUCKET", ">TURNOVER"]} rows={(rows ?? []).map((c) => [<span key="n" title={c.yieldNote}>{c.name}<br /><span className="faint" style={{ fontSize: 10 }}>{c.issuer}</span></span>, c.bucket, tenorText(c.tenor), decimalPct(c.yield), bp(c.spread), bp(c.residual), lakh(c.turnoverValue)])} empty="NOT ENOUGH RATED PRINTS TO COMPARE." />
    </Panel>
  );
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="FIRV" title="RELATIVE VALUE & CARRY" note="WHAT A TENOR EARNS IF NOTHING MOVES · WHICH STATE LOANS AND CORPORATES TRADE CHEAP OR RICH TO THEIR PEERS" />
      <div className="toolbar">{HORIZON_LABEL.map(([v, l]) => <Pill key={v} active={h === v} onClick={() => setH(v)}>{l} HORIZON</Pill>)}</div>
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "INDIA BEST CUSHION", value: bi ? `${bi.tenor}Y` : "—", sub: bi ? `${bp(bi.breakevenBp / 10_000)} BREAKEVEN` : "NO DATA" },
          { label: "US BEST CUSHION", value: bu ? `${bu.tenor}Y` : "—", sub: bu ? `${bp(bu.breakevenBp / 10_000)} BREAKEVEN` : "NO DATA" },
          { label: "CHEAPEST STATE LOAN", value: sdl[0]?.state ?? "—", sub: sdl[0] ? `${tenorText(sdl[0].tenorYears)} · ${bp(sdl[0].residual, 1)} TO FIT` : "NO AUCTION" },
          { label: "CORPORATES COMPARED", value: num(d.corpCompared, 0), sub: "RATED · ≥1Y · ≥₹1 LAKH" },
        ]} />
        <FiVerdict label="CARRY READ" text={`${word("INDIA", bi)} · ${word("US", bu)}`} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">{carry("INDIA CARRY + ROLL — MODELLED", d.india)}{carry("US CARRY + ROLL — MODELLED", d.us)}</div>
        <Foot>{d.note}</Foot>
        <ScenarioReturns par={d.par} h={h} />
        <TradeBuilder par={d.par} h={h} funding={{ IN: d.india?.funding?.value, US: d.us?.funding?.value }} />
        {!!d.gsec?.rows.length && <GsecRichCheap fit={d.gsec} />}
        <Panel title={`STATE LOANS — CHEAP TO RICH · AUCTION ${d.sdlDate || "—"}`}>
          <Table headers={["STATE", ">TENOR", ">CUT-OFF", ">OVER G-SEC", ">VS FITTED LINE", ">ACCEPTED", "ISSUE"]} rows={sdl.map((s) => [s.state, tenorText(s.tenorYears), decimalPct(s.yield), bp(s.spread), bp(s.residual, 1), cr(s.acceptedCr), s.reissue || "NEW"])} empty="NO STATE AUCTION RESULT IN RBI'S CURRENT INDEX." />
          <Foot>FIT = LEAST SQUARES ON LOG TENOR ACROSS THE SAME AUCTION. PLUS = YIELDS MORE THAN THE LINE (CHEAP). GAPS OF A FEW BP ARE INSIDE AUCTION NOISE.</Foot>
        </Panel>
        <div className="grid grid-2">{corp("CORPORATES CHEAP TO THEIR RATING", d.corpCheap)}{corp("CORPORATES RICH TO THEIR RATING", d.corpRich)}</div>
        <Foot>VS BUCKET = SPREAD MINUS THE MEDIAN SPREAD OF TRADED BONDS WITH THE SAME RATING ({d.asOf || "—"}). A LARGE GAP USUALLY MEANS A CALL, STEP-UP OR DOWNGRADE THE TAPE DOES NOT SHOW, OR A COUPON FREQUENCY NSE DOES NOT PUBLISH (HOVER A BOND). CHECK THE TERM SHEET FIRST. LIKELY TAX-FREE BONDS ARE LEFT OUT.</Foot>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="valuation" title="AI RELATIVE VALUE" context={JSON.stringify({ horizonYears: d.horizon, india: d.india, us: d.us, gsecVsFit: d.gsec && { rmse: d.gsec.rmse, rows: d.gsec.rows.filter((x: any) => !x.outlier).filter((_: any, i: number, a: any[]) => i < 5 || i >= a.length - 5) }, sdl: sdl.slice(0, 12), corpCheap: d.corpCheap, corpRich: d.corpRich, note: d.note })} />
      </>}
    </div>
  );
}

function Portfolio() {
  const { data, loading, error, reload } = useFi("portfolio");
  const universe: any[] = data?.data?.universe ?? [];
  const [holds, setHolds] = useFiHoldings();
  const [hedge, setHedge] = useState(10);
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState(100_000);
  const [vol, setVol] = useState("");
  const [pd, setPd] = useState("");
  const [lgd, setLgd] = useState("");
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const change = (next: typeof holds) => { setHolds(next); setRes(null); };
  const add = () => {
    const b = universe.find((x) => x.isin === pick);
    if (!b) return;
    change([...holds, { isin: b.isin, label: b.name, quantity: qty, price: Number(b.cleanPrice.toFixed(4)), bond: b }]);
    setPick("");
  };
  const run = async () => {
    setBusy(true); setErr("");
    try {
      const credit = pd.trim() && lgd.trim() ? { pd: Number(pd) / 100, lgd: Number(lgd) / 100 } : {};
      const r = await fetch("/api/fi/portfolio", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settlement: settlementToday(), holdings: holds.map((h) => ({ ...h, ...credit })) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "calc failed");
      setRes(j.data);
    } catch (e: unknown) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const worst = [...(res?.stress ?? [])].filter((s: any) => ok(s.pnl)).sort((a: any, b: any) => a.pnl - b.pnl)[0];
  const hedges: any[] = data?.data?.hedges ?? [];
  const hg = hedges.find((x) => x.tenor === hedge);
  const keyMax = Math.max(0, ...(res?.keyRates ?? []).map((k: any) => k.dv01));
  const volBp = vol.trim() ? Number(vol) : NaN;

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="FIPORT" title="FIXED INCOME PORTFOLIO & RISK" note="YOUR HOLDINGS · MARKET-VALUE WEIGHTED · STRESS RE-PRICES EVERY CASH FLOW" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <Panel title={`ADD POSITION — ${universe.length} BONDS WITH A USABLE PRICE`}>
          <div className="toolbar">
            <select className="box" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Bond">
              <option value="">SELECT BOND…</option>
              {universe.map((b) => <option key={b.isin} value={b.isin}>{b.name} · {b.bucket} · {decimalPct(b.yield)}{b.tradedToday ? "" : " · OLD PRINT"}</option>)}
            </select>
            <label style={FIELD}>FACE AMOUNT ₹<input className="box" type="number" min={1} step={1000} value={qty} onChange={(e) => setQty(Number(e.target.value))} /></label>
            <button className="btn" onClick={add} disabled={!pick || !(qty > 0)}>ADD ▸</button>
          </div>
          <Foot>G-SECS, STATE LOANS, CORPORATES AND BILLS THAT TRADED THIS SESSION. TAPE {data.data?.asOf || "—"}. YOUR HOLDINGS ARE SAVED IN THIS BROWSER ONLY, AT THE PRICE SHOWN; EDIT THE PRICE TO REFRESH IT.</Foot>
        </Panel>
        {!holds.length && <div className="panel"><p className="muted">NO POSITIONS YET — ADD A BOND TO SEE DURATION, DV01 AND STRESS.</p></div>}
        {!!holds.length && <Panel title="HOLDINGS — EDIT FACE / CLEAN PRICE">
          <Table headers={["BOND", "MATURITY", ">FACE ₹", ">CLEAN PRICE", ">VALUE ₹", ""]} rows={holds.map((h, i) => [
            h.label, h.bond.maturityDate,
            <input key="q" className="box" aria-label={`Face amount ${h.label}`} type="number" value={h.quantity} onChange={(e) => change(holds.map((y, j) => j === i ? { ...y, quantity: Number(e.target.value) } : y))} />,
            <input key="p" className="box" aria-label={`Clean price ${h.label}`} type="number" step="0.01" value={h.price} onChange={(e) => change(holds.map((y, j) => j === i ? { ...y, price: Number(e.target.value) } : y))} />,
            num(h.quantity * h.price / 100), <button key="x" className="ghost" onClick={() => change(holds.filter((_, j) => j !== i))}>REMOVE</button>,
          ])} />
          <div className="toolbar" style={{ marginTop: 8 }}>
            <label style={FIELD}>PD % (OPTIONAL)<input className="box" type="number" min={0} max={100} value={pd} onChange={(e) => { setPd(e.target.value); setRes(null); }} /></label>
            <label style={FIELD}>LGD % (OPTIONAL)<input className="box" type="number" min={0} max={100} value={lgd} onChange={(e) => { setLgd(e.target.value); setRes(null); }} /></label>
            <button className="btn" onClick={run} disabled={busy}>{busy ? "RUNNING…" : "RUN RISK REPORT"}</button>
          </div>
        </Panel>}
        {err && <div className="panel"><p className="neg">RISK ENGINE ERROR — {err}</p><button className="ghost" onClick={run}>RETRY ▸</button></div>}
        {res && <>
          <FiCells cells={[
            { label: "MARKET VALUE", value: rs(res.aggregate?.marketValue), sub: "CLEAN" },
            { label: "YIELD", value: decimalPct(res.aggregate?.yield), sub: "VALUE-WEIGHTED" },
            { label: "DURATION", value: num(res.aggregate?.duration), sub: "MODIFIED" },
            { label: "CONVEXITY", value: num(res.aggregate?.convexity), sub: "VALUE-WEIGHTED" },
            { label: "DV01", value: rs(res.aggregate?.dv01, 2), sub: "LOSS PER +1BP" },
            { label: "EXPECTED LOSS", value: num(res.aggregate?.ecl, 0), sub: ok(res.aggregate?.ecl) ? "YOUR PD × LGD" : "NEEDS PD + LGD" },
          ]} />
          <FiVerdict label="PORTFOLIO READ" text={worst ? `WORST CASE ${worst.name}: ${rs(worst.pnl)} (${pct(worst.pnlPct)}) · EACH 1BP COSTS ${rs(res.aggregate?.dv01, 2)}${res.rejected ? ` · ${res.rejected} HOLDING(S) SKIPPED FOR MISSING TERMS` : ""}` : "STRESS UNAVAILABLE"} />
          <div className="grid grid-2">
            <Panel title="STRESS — EXACT RE-PRICING">
              <Table headers={["SCENARIO", ">P&L ₹", ">P&L %", ">STRESSED VALUE"]} rows={(res.stress ?? []).map((s: any) => [s.name, <span key="p" className={s.pnl >= 0 ? "pos" : "neg"}>{num(s.pnl, 0)}</span>, pct(s.pnlPct), num(s.stressed, 0)])} />
            </Panel>
            <Panel title="MATURITY LADDER">
              <Table headers={["BAND", ">BONDS", ">WEIGHT", ">DV01 ₹"]} rows={(res.ladder ?? []).map((l: any) => [l.band, l.count, pct(l.weight, true, 1), num(l.dv01)])} />
            </Panel>
            <Panel title="KEY-RATE RISK — WHERE ON THE CURVE YOU ARE EXPOSED">
              <Table headers={["CURVE POINT", ">DV01 ₹", "SHARE"]} rows={(res.keyRates ?? []).map((k: any) => [`${k.tenor}Y`, rs(k.dv01, 2), <div key="b" style={{ height: 8, width: `${keyMax > 0 ? Math.round((k.dv01 / keyMax) * 100) : 0}%`, background: "var(--amber)", borderRadius: 1 }} />])} />
              <Foot>LOSS IF ONLY THAT PART OF THE CURVE RISES 1BP. THE ROWS ADD UP TO TOTAL DV01.</Foot>
            </Panel>
            <Panel title="HEDGE SIZER — OFFSET THE RATE RISK">
              <div className="toolbar">{hedges.map((x) => <Pill key={x.tenor} active={hedge === x.tenor} onClick={() => setHedge(x.tenor)}>{x.tenor}Y G-SEC</Pill>)}</div>
              {hg ? <p style={{ fontSize: 13, margin: "8px 0" }}>SELL <strong>{rs((res.aggregate?.dv01 / hg.dv01) * 100)}</strong> FACE OF A PAR {hg.tenor}Y G-SEC ({decimalPct(hg.yield)}) TO NET PARALLEL RISK TO ZERO.</p> : <p className="muted">RBI AUCTION CURVE UNAVAILABLE.</p>}
              <Foot>HEDGES A PARALLEL MOVE ONLY. CURVE-SHAPE AND CREDIT-SPREAD RISK REMAIN. A SIZE CALCULATION, NOT ADVICE.</Foot>
            </Panel>
            <Panel title="CONCENTRATION">
              <Table headers={["ISSUER", ">WEIGHT"]} rows={weightBy(holds, (x) => x.bond.issuer).slice(0, 8).map((x) => [x.name, pct(x.weight, true, 1)])} />
              <Table headers={["RATING", ">WEIGHT"]} rows={weightBy(holds, (x) => (x.bond.type === "CORP" ? x.bond.bucket ?? "UNRATED" : "GOVERNMENT")).map((x) => [x.name, pct(x.weight, true, 1)])} />
            </Panel>
            <Panel title="POSITION RISK">
              <Table headers={["BOND", ">WEIGHT", ">YTM", ">DURATION", ">DV01 ₹", ">EXP. LOSS"]} rows={(res.positions ?? []).map((p: any) => [p.label, pct(p.weight, true, 1), decimalPct(p.ytm), num(p.modDuration), num(p.dv01), num(p.ecl, 0)])} />
            </Panel>
            <Panel title="1-DAY VALUE AT RISK — NEEDS YOUR YIELD VOLATILITY">
              <div className="toolbar">
                <label style={FIELD}>DAILY YIELD VOL, BP<input className="box" type="number" min={0} value={vol} onChange={(e) => setVol(e.target.value)} placeholder="E.G. 5" /></label>
                <strong>99%: {isFinite(volBp) ? rs(parametricFiVaR(res.aggregate?.dv01, volBp, 0.99)) : "—"}</strong>
              </div>
              <Foot>VaR = DV01 × VOL × 2.326, ASSUMING NORMAL YIELD MOVES. NO VOLATILITY IS ASSUMED FOR YOU.</Foot>
            </Panel>
          </div>
          <AiBlock kind="portfolio" title="AI PORTFOLIO RISK" context={JSON.stringify({ aggregate: res.aggregate, stress: res.stress, ladder: res.ladder, keyRates: res.keyRates, issuers: weightBy(holds, (x) => x.bond.issuer).slice(0, 8), positions: (res.positions ?? []).slice(0, 10), yieldVolBp: isFinite(volBp) ? volBp : "NOT SUPPLIED" })} />
        </>}
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
      </>}
    </div>
  );
}

function Auctions() {
  const [filter, setFilter] = useState("ALL");
  const { data, loading, error, reload } = useFi("auctions");
  const d = data?.data ?? {};
  const cal: any[] = d.calendar ?? [], results: any[] = d.results ?? [], sdl: any[] = d.sdl ?? [];
  const shown = filter === "ALL" ? cal : cal.filter((r) => r.kind === filter);
  const gs = results.filter((r) => r.kind === "GSEC");
  const latest = gs.filter((r) => r.auctionDate === gs[0]?.auctionDate);
  const devolved = latest.some((r) => ok(r.devolvedCr) && r.devolvedCr > 0);
  const weak = [...latest].filter((r) => ok(r.cover)).sort((a, b) => a.cover - b.cover)[0];
  const next = (d.upcoming ?? []).filter((u: any) => ok(u.amountCr)).reduce((a: number, u: any) => a + u.amountCr, 0);
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="AUCTION" title="RBI & DEBT AUCTIONS" note="CUT-OFFS, DEMAND AND DEVOLVEMENT READ FROM OFFICIAL RBI RESULT PAGES · UPCOMING SALES FROM RBI NOTICES" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "LAST G-SEC SALE", value: gs[0]?.auctionDate ?? "—", sub: latest.map((r) => r.name).join(" · ") || "NONE IN INDEX" },
          { label: "WEAKEST COVER", value: weak ? `${weak.cover.toFixed(2)}x` : "—", sub: weak?.name ?? "—" },
          { label: "DEVOLVEMENT", value: latest.length ? (devolved ? "YES" : "NIL") : "—", sub: "ON PRIMARY DEALERS" },
          { label: "NEXT SUPPLY", value: next > 0 ? cr(next) : "—", sub: `${(d.upcoming ?? []).length} LINES NOTIFIED` },
        ]} />
        <FiVerdict label="DEMAND READ" text={weak ? `${devolved ? "DEALERS WERE LEFT HOLDING STOCK — WEAK DEMAND" : "FULLY PLACED, NO DEVOLVEMENT"} · ${latest.map((r) => `${r.name} ${decimalPct(r.cutoffYield)} AT ${ok(r.cover) ? `${r.cover.toFixed(2)}x` : "—"}`).join(" · ")}` : "NO G-SEC RESULT IN RBI'S CURRENT INDEX"} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <Panel title="UPCOMING"><Table headers={UPCOMING_HEAD} rows={upcomingRows(d.upcoming ?? [])} empty="NO OPEN NOTICE IN RBI'S CURRENT INDEX." /></Panel>
        <Panel title="G-SEC AND T-BILL RESULTS"><Table headers={AUCTION_HEAD} rows={results.map(auctionRow)} empty="NO RESULT IN RBI'S CURRENT INDEX." /><Foot>{d.note}</Foot></Panel>
        <Panel title={`STATE LOAN RESULTS — ${sdl[0]?.auctionDate ?? "—"}`}>
          <Table headers={["STATE", ">TENOR", ">CUT-OFF", ">OVER G-SEC", ">OFFERED", ">ACCEPTED", "ISSUE"]} rows={sdl.map((s) => [s.state, tenorText(s.tenorYears), decimalPct(s.yield), bp(s.spread), cr(s.raisedCr), s.acceptedCr < s.raisedCr ? <strong key="a">{cr(s.acceptedCr)}</strong> : cr(s.acceptedCr), s.reissue || "NEW"])} empty="NO STATE RESULT IN RBI'S CURRENT INDEX." />
          <Foot>BOLD = STATE TOOK LESS THAN IT OFFERED. BIDS REJECTED IN FULL HAVE NO CUT-OFF AND ARE NOT LISTED.</Foot>
        </Panel>
        <Panel title="RBI RELEASES">
          <div className="toolbar">{(["ALL", "AUCTION", "RESULT", "OPERATION"] as const).map((k) => <Pill key={k} active={filter === k} onClick={() => setFilter(k)}>{k}</Pill>)}</div>
          <Table headers={["DATE", "TYPE", "RELEASE"]} rows={shown.map((r) => [r.date, r.kind, <a key="a" href={r.href} target="_blank" rel="noopener noreferrer">{r.title} ↗</a>])} empty="NO RELEASE OF THIS TYPE." />
        </Panel>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="auctions" title="AI AUCTION READ" context={JSON.stringify({ results, upcoming: d.upcoming, sdl: sdl.slice(0, 20), note: d.note })} />
      </>}
    </div>
  );
}

function Money() {
  const { data, loading, error, reload } = useFi("money");
  const d = data?.data ?? {};
  const days: any[] = d.days ?? [];
  const last = days[days.length - 1];
  const call = data?.legs.find((l) => l.observations.some((o) => o.id === "IRSTCI01INM156N"))?.observations ?? [];
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="MM" title="MONEY MARKET" note="RBI DAILY MONEY MARKET OPERATIONS · T-BILL CUT-OFFS AND TAPE · FRBNY OVERNIGHT RATES" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[...(d.board ?? []).map(quoteCell), ...(d.us ?? []).slice(0, 2).map(quoteCell)]} />
        <FiVerdict label="LIQUIDITY READ" text={corridorRead(last)} tone={last ? "neutral" : "down"} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <Panel title="OVERNIGHT RATES IN THE CORRIDOR">
            {days.length > 1 ? <LineChart series={[
              { label: "CALL", color: "var(--amber)", values: days.map((x) => x.call) }, { label: "TREPS", color: "var(--sec)", values: days.map((x) => x.treps) },
              { label: "SDF", color: "var(--sub)", values: days.map((x) => x.sdf), dashed: true }, { label: "MSF", color: "var(--sub)", values: days.map((x) => x.msf), dashed: true },
            ]} dates={days.map((x) => x.date)} height={150} yFmt={(v) => `${(v * 100).toFixed(2)}%`} /> : <p className="muted">NEEDS TWO RBI DAILY TABLES.</p>}
          </Panel>
          <Panel title="SYSTEM LIQUIDITY — RBI DAILY">
            <Table headers={["DATE", ">CALL", ">RANGE", ">SDF PARKED", ">MSF DRAWN", ">NET INJECTION"]} rows={[...days].reverse().map((x) => [
              <a key="d" href={x.href} target="_blank" rel="noopener noreferrer">{x.date}</a>, decimalPct(x.call), ok(x.callLow) ? `${(x.callLow * 100).toFixed(2)}–${(x.callHigh * 100).toFixed(2)}` : "—", cr(x.sdfCr), cr(x.msfCr), cr(x.netInjectionCr),
            ])} empty="RBI DAILY TABLE UNAVAILABLE." />
            <Foot>NET INJECTION INCLUDES OUTSTANDING OPERATIONS. POSITIVE = BANKS ARE BORROWING FROM RBI (DEFICIT); NEGATIVE = SURPLUS CASH PARKED.</Foot>
          </Panel>
          <Panel title="T-BILL CUT-OFFS — RBI">
            <Table headers={["BILL", "DATE", ">CUT-OFF", ">COVER", ">ACCEPTED"]} rows={(d.bills ?? []).map((a: any) => [a.name, a.auctionDate, decimalPct(a.cutoffYield), ok(a.cover) ? `${a.cover.toFixed(2)}x` : "—", cr(a.acceptedCr)])} empty="NO BILL RESULT IN RBI'S CURRENT INDEX." />
          </Panel>
          <Panel title="INDIA CALL RATE — FRED/OECD MONTHLY AVERAGE">
            {call.length > 1 ? <LineChart series={[{ label: "CALL", color: "var(--amber)", values: call.map((o) => Number(o.value)) }]} dates={call.map((o) => o.observedAt)} height={150} yFmt={(v) => `${(v * 100).toFixed(2)}%`} /> : <p className="muted">HISTORY UNAVAILABLE.</p>}
          </Panel>
        </div>
        <Panel title={`T-BILL TAPE — NSE ${d.asOf || ""}`}>
          <Table headers={["BILL", "ISIN", "MATURITY", ">DAYS", ">PRICE", ">YIELD", "PRINT"]} rows={(d.tbills ?? []).map((b: any) => [b.name, b.isin, b.maturityDate, ok(b.tenor) ? Math.round(b.tenor * 365) : "—", num(b.marketPrice), b.tradedToday ? decimalPct(b.yield) : "—", b.tradedToday ? "TODAY" : <span key="o" className="faint">OLD</span>])} empty="NO BILL PRICES ON THE TAPE." />
          <Foot>SMALL RETAIL PRINTS CAN SIT FAR FROM THE AUCTION CUT-OFF. AN OLD PRICE GIVES NO YIELD: THE DAYS LEFT HAVE CHANGED SINCE IT TRADED.</Foot>
        </Panel>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI LIQUIDITY READ" context={JSON.stringify({ days, bills: d.bills, us: d.us })} />
      </>}
    </div>
  );
}

function Global() {
  const { data, loading, error, reload } = useFi("global");
  const d = data?.data ?? {};
  const board: any[] = d.board ?? [];
  const india = board.find((b) => b.id === "IN_10Y");
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="GFI" title="GLOBAL FIXED INCOME" note="10-YEAR GOVERNMENT YIELDS AND SPREADS · INDIA VS US CURVE · OVERNIGHT RATES · EURO FX" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={board.map(quoteCell)} />
        <FiVerdict label="SPREAD READ" text={ok(india?.vsUs) ? `INDIA 10Y PAYS ${bp(india.vsUs)} OVER US 10Y BEFORE HEDGING COST` : "INDIA-US SPREAD UNAVAILABLE"} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <Panel title="10Y BOARD">
            <Table headers={["MARKET", ">10Y", ">VS US", ">1M", "OBSERVED", "BASIS"]} rows={board.map((b) => [b.label, decimalPct(b.value), bp(b.vsUs), bp(b.chg1m), b.stale ? <span key="s" className="neg">STALE {b.observedAt}</span> : b.observedAt || "—", b.frequency])} />
            <Foot>{d.note}</Foot>
          </Panel>
          <Panel title="INDIA VS US CURVE">
            <YieldCurveSvg par={d.inCurve ?? []} compare={{ label: "US TREASURY", points: d.usCurve ?? [] }} parLabel="INDIA AUCTION" />
          </Panel>
          <Panel title="NY FED REFERENCE RATES">
            <Table headers={["RATE", ">LEVEL", "OBSERVED"]} rows={(d.reference ?? []).map((r: any) => [r.label, decimalPct(r.value), r.observedAt])} empty="FRBNY UNAVAILABLE." />
          </Panel>
          <Panel title="ECB EURO REFERENCE FX">
            <Table headers={["PAIR", ">RATE", "OBSERVED"]} rows={(d.fx ?? []).map((r: any) => [r.label, num(r.value, 4), r.observedAt])} empty="ECB UNAVAILABLE." />
          </Panel>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="global" title="AI GLOBAL RATES" context={JSON.stringify({ board, fx: d.fx, reference: d.reference, note: d.note })} />
      </>}
    </div>
  );
}

function Research() {
  const { data, loading, error, reload } = useFi("research");
  const ctx = data?.data?.context ?? {};
  const context = useMemo(() => JSON.stringify(ctx), [ctx]);
  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <FiHead code="FIRESEARCH" title="FIXED INCOME AI RESEARCH" note="SIX SPECIALIST ANALYSTS OVER ONE PACKET OF OBSERVED AND COMPUTED NUMBERS" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "OBSERVATIONS", value: String(ctx.observations?.length ?? 0), sub: "WITH SOURCE + DATE" },
          { label: "AUCTION RESULTS", value: String(ctx.auctions?.length ?? 0), sub: "RBI" },
          { label: "LIQUIDITY DAYS", value: String(ctx.liquidity?.length ?? 0), sub: "RBI DAILY" },
          { label: "FEED GAPS", value: String(ctx.failures?.length ?? 0), sub: "LISTED BELOW" },
        ]} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <Panel title="OBSERVATION PACKET — WHAT THE AI IS ALLOWED TO SEE">
          <Table headers={["SERIES", "SOURCE", "OBSERVED", "CLASS", ">VALUE"]} rows={(ctx.observations ?? []).map((o: any) => [o.label ?? o.id, o.source, o.observedAt, o.status === "STALE" ? "STALE" : o.classification, decimalPct(o.value)])} />
          {(ctx.failures ?? []).map((f: string, i: number) => <p className="faint" key={i} style={{ fontSize: 10.5 }}>⚠ {f}</p>)}
        </Panel>
        <div className="grid grid-2">
          {([["rates", "RATES"], ["valuation", "VALUATION"], ["credit", "CREDIT"], ["auctions", "AUCTIONS"], ["portfolio", "PORTFOLIO RISK"], ["global", "GLOBAL"]] as const)
            .map(([k, l]) => <AiBlock key={k} kind={k} title={`${l} SPECIALIST`} context={context} />)}
        </div>
      </>}
    </div>
  );
}

const RENDERERS: Record<string, () => React.JSX.Element> = {
  overview: Overview, gsec: Gsec, curve: Curve, corp: Corp, valuation: Valuation,
  rates: Rates, credit: Credit, portfolio: Portfolio, auctions: Auctions,
  money: Money, global: Global, research: Research, value: Value,
};

export default function FixedIncomeDesk({ id }: { id: string }) {
  const cfg = FI_MODULES[id];
  if (!cfg) return <div className="panel"><p className="neg">UNKNOWN FIXED-INCOME DESK {id}.</p></div>;
  const Body = RENDERERS[cfg.desk];
  return <Body />;
}
