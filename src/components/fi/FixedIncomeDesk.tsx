"use client";

import { useMemo, useState } from "react";
import { LineChart } from "@/components/charts";
import {
  accruedInterest, bondRisk, cleanPriceFromYield, currentYield, dv01,
  effectiveDuration, expectedCreditLoss, generateCashflows, parametricFiVaR,
  ytm, ytw,
} from "@/lib/fi/math";
import type { Bond } from "@/lib/fi/types";
import {
  AiBlock, BondHeatmap, CashflowBars, decimalPct, FiCells, FiHead, FiPanel,
  FiSourceChips, FiStates, FiVerdict, num, pct, SourcesPanel, useFi, YieldCurveSvg,
} from "./shared";

export const FI_MODULES: Record<string, { code: string; title: string; desk: string; note: string }> = {
  "120": { code: "FI", title: "FIXED INCOME MARKET OVERVIEW", desk: "overview", note: "INDIA-FIRST DEBT BOARD · NSE DELAYED TAPE + FRED/UST/FRBNY PUBLISHED SERIES" },
  "121": { code: "YCRV", title: "YIELD CURVE ANALYTICS", desk: "curve", note: "PAR PILLARS · BOOTSTRAPPED ZEROS · FORWARDS · SLOPE / CURVATURE" },
  "122": { code: "GSEC", title: "GOVERNMENT SECURITIES", desk: "gsec", note: "G-SEC / T-BILL / SDL TAPE · ISIN · COUPON · MATURITY · YTM" },
  "123": { code: "CORP", title: "CORPORATE BONDS & CREDIT", desk: "corp", note: "NSE DEBT TAPE · RATING BUCKETS · SPREADS · IG / HY OAS" },
  "124": { code: "CREDIT", title: "CREDIT RISK ANALYTICS", desk: "credit", note: "RATING MIGRATION PROXY · SPREAD BY BUCKET · USER-INPUT ECL" },
  "125": { code: "BVAL", title: "BOND VALUATION & PRICING", desk: "valuation", note: "EXACT CASH-FLOW DISCOUNTING · YTM / YTW · DURATION · CONVEXITY · DV01" },
  "126": { code: "SWAP", title: "INTEREST RATE DERIVATIVES", desk: "rates", note: "FORWARD RATES · FAIR SWAP / FRA FROM PUBLISHED CURVE · SOFR ANCHOR" },
  "127": { code: "AUCTION", title: "RBI & DEBT AUCTIONS", desk: "auctions", note: "OFFICIAL RBI PRESS-RELEASE INDEX · NOTICE / RESULT EVENTS" },
  "128": { code: "MM", title: "MONEY MARKET", desk: "money", note: "CALL RATE · T-BILLS · SOFR / EFFR · SHORT-END BOARD" },
  "129": { code: "FIPORT", title: "FIXED INCOME PORTFOLIO & RISK", desk: "portfolio", note: "MARKET-VALUE WEIGHTED DURATION / CONVEXITY · EXACT STRESS · ECL" },
  "130": { code: "GFI", title: "GLOBAL FIXED INCOME", desk: "global", note: "US / EURO AREA / UK / JAPAN · ECB FX · NY FED REFERENCE RATES" },
  "131": { code: "FIRESEARCH", title: "FIXED INCOME AI RESEARCH", desk: "research", note: "SIX SPECIALIST ANALYSTS · OBSERVATION PACKET ONLY · NO INVENTED DATA" },
};

export const FI_IDS = new Set(Object.keys(FI_MODULES));

function useSettlement() {
  return new Date().toISOString().slice(0, 10);
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className={active ? "btn" : "ghost"} onClick={onClick} style={{ padding: "5px 10px" }}>{children}</button>;
}

function Table({ headers, rows }: { headers: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="scrollx">
      <table className="plain">
        <thead><tr>{headers.map((h) => <th key={h} style={/YTM|PRICE|SPREAD|%|DV01|VALUE|OAS|MTM|QTY|ECL/i.test(h) ? { textAlign: "right" } : undefined}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={/YTM|PRICE|SPREAD|%|DV01|VALUE|OAS|MTM|QTY|ECL/i.test(headers[j] ?? "") ? { textAlign: "right" } : undefined}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Overview() {
  const { data, loading, error, reload } = useFi("overview");
  const d = data?.data ?? {};
  const rates: Array<{ id: string; value: number }> = d.rates ?? [];
  const find = (id: string) => rates.find((r) => r.id === id)?.value;
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="FI" title="FIXED INCOME MARKET OVERVIEW" note="INDIA FIRST · NSE DEBT TAPE (DELAYED) + PUBLISHED CENTRAL-BANK / TREASURY SERIES · NOT A LIVE BINDING FEED" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "INDIA 10Y G-SEC", value: decimalPct(find("IN_10Y")), sub: "FRED/OECD · MONTHLY" },
          { label: "INDIA CALL RATE", value: decimalPct(find("IN_CALL")), sub: "FRED/OECD · MONTHLY AVG" },
          { label: "US 10Y", value: decimalPct(find("US_10Y")), sub: "FRED · DAILY" },
          { label: "US IG OAS", value: decimalPct(find("US_CORP_AAA")), sub: "FRED · DAILY" },
          { label: "SOFR", value: decimalPct(find("NYFED-SOFR")), sub: "FRBNY · DAILY" },
          { label: "RBI EVENT FEED", value: String(d.auctionCount ?? "—"), sub: "PRESS RELEASE INDEX" },
        ]} />
        <FiVerdict
          label="RATES READ"
          text={`INDIA 10Y ${decimalPct(find("IN_10Y"))} · US 10Y ${decimalPct(find("US_10Y"))} · IG OAS ${decimalPct(find("US_CORP_AAA"))} · ${d.tape?.gsec?.length ?? 0} G-SEC / ${d.tape?.corporate?.length ?? 0} CORP ROWS`}
          tone={isFinite(Number(find("IN_10Y"))) ? "neutral" : "down"}
        />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <div className="panel">
            <p className="p-head">NSE CORPORATE DEBT TAPE — DELAYED</p>
            <Table headers={["ISIN", "NAME", "COUPON", "PRICE", "CHANGE"]} rows={(d.tape?.corporate ?? []).map((b: any) => [
              b.isin, b.name, decimalPct(b.couponRate), num(b.marketPrice), pct(b.changePct),
            ])} />
          </div>
          <div className="panel">
            <p className="p-head">GOVERNMENT SECURITIES — DELAYED</p>
            <Table headers={["ISIN", "NAME", "COUPON", "PRICE", "MATURITY"]} rows={(d.tape?.gsec ?? []).map((b: any) => [
              b.isin, b.name, decimalPct(b.couponRate), num(b.marketPrice), b.maturityDate,
            ])} />
            <p className="faint" style={{ fontSize: 10.5 }}>TAPE AS OF {d.tape?.asOf || "—"} · {d.note || "SOURCE NOTES IN PROVENANCE PANEL"}</p>
          </div>
        </div>
        <div className="panel">
          <p className="p-head">COVERAGE & ACCESS LIMITS — NO ENDPOINT IS ASSUMED</p>
          <Table headers={["PROVIDER", "STATUS", "REASON"]} rows={(d.coverage ?? []).map((c: any) => [c.provider, "UNAVAILABLE", c.reason])} />
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI RATES BRIEF" context={JSON.stringify({ rates, tape: d.tape?.corporate?.slice(0, 4), coverage: d.coverage })} />
      </>}
    </div>
  );
}

function Gsec() {
  const [kind, setKind] = useState("gsec");
  const [q, setQ] = useState("");
  const settlement = useSettlement();
  const { data, loading, error, reload } = useFi("gsec", `kind=${kind}&q=${encodeURIComponent(q)}`);
  const bonds: any[] = data?.data?.bonds ?? [];
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="GSEC" title="GOVERNMENT SECURITIES" note="NSE DEBT SEGMENT · DELAYED/END-OF-DAY · YTM COMPUTED FROM TAPE PRICE WITH DISCLOSED STUB ASSUMPTIONS" />
      <div className="toolbar">
        {(["gsec", "tbills", "sdl"] as const).map((k) => <Pill key={k} active={kind === k} onClick={() => setKind(k)}>{k.toUpperCase()}</Pill>)}
        <input className="box" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} placeholder="FILTER ISIN / SYMBOL" />
        <span className="muted" style={{ fontSize: 11 }}>{bonds.length} ROWS · BENCHMARK 10Y {decimalPct(data?.data?.benchmarkIndia10Y)}</span>
      </div>
      <FiStates loading={loading} error={error} empty={!data || !bonds.length} onRetry={reload} />
      {data && <>
        <FiVerdict
          label="TAPE READ"
          text={`${bonds.length} ${kind.toUpperCase()} ROWS · AS OF ${data.data?.asOf || "—"} · BENCHMARK 10Y ${decimalPct(data.data?.benchmarkIndia10Y)}`}
          tone={bonds.length ? "neutral" : "down"}
        />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="panel">
          <p className="p-head">{kind.toUpperCase()} MASTER — {data.data?.asOf || "NO TAPE STAMP"}</p>
          <Table headers={["ISIN", "SECURITY", "COUPON", "MATURITY", "PRICE", "YTM", "CHANGE", "VOLUME"]} rows={bonds.map((b) => {
            const y = isFinite(Number(b.marketPrice)) ? ytm(Number(b.marketPrice), b as Bond, settlement) : NaN;
            return [b.isin, b.name, decimalPct(b.couponRate), b.maturityDate, num(b.marketPrice), decimalPct(y), pct(b.changePct), b.volume];
          })} />
          <p className="faint" style={{ fontSize: 10.5 }}>
            {kind === "gsec" || kind === "sdl"
              ? "COUPON + MATURITY YEAR ARE DERIVED FROM THE EXCHANGE SYMBOL (e.g. 750GS2056); DAY/MONTH IS NOT PUBLISHED AND 01-JAN IS A SCHEDULE CONVENTION, NOT A FACT. SEMIANNUAL COUPONS + ACT/ACT ASSUMED."
              : "SEMIANNUAL COUPONS + MATURITY-ANCHORED DATES ASSUMED — NSE TAPE DOES NOT PUBLISH ISSUE DATE OR FREQUENCY. T-BILLS ARE TREATED AS ZERO-COUPON."}
          </p>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
      </>}
    </div>
  );
}

function Curve() {
  const [market, setMarket] = useState("US");
  const { data, loading, error, reload } = useFi("curve", `market=${market}`);
  const d = data?.data ?? {};
  const hist2 = data?.legs.find((l) => l.observations.some((o) => o.id === "DGS2"));
  const hist10 = data?.legs.find((l) => l.observations.some((o) => o.id === "DGS10"));
  const s2 = (hist2?.observations ?? []).filter((o) => !!o.observedAt && isFinite(Number(o.value))).slice(-80).map((o) => Number(o.value));
  const s10 = (hist10?.observations ?? []).filter((o) => !!o.observedAt && isFinite(Number(o.value))).slice(-80).map((o) => Number(o.value));
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="YCRV" title="YIELD CURVE ANALYTICS" note="US PAR PILLARS FROM OFFICIAL TREASURY XML · INDIA PILLARS DERIVED FROM NSE G-SEC PRICES (MODELLED) · ZEROS / FORWARDS ARE MODEL OUTPUTS" />
      <div className="toolbar">
        <Pill active={market === "US"} onClick={() => setMarket("US")}>US TREASURY</Pill>
        <Pill active={market === "IN"} onClick={() => setMarket("IN")}>INDIA NSE</Pill>
      </div>
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiVerdict
          label="CURVE READ"
          text={`${(d.par?.length ?? 0)} PILLARS · 2S10S ${decimalPct(d.slope2s10s)} · 1Y1Y FWD ${decimalPct(d.forwards?.["1Y1Y"])} · ${d.note || "MODELLED CURVE"}`}
          tone={isFinite(d.slope2s10s) ? (d.slope2s10s > 0 ? "up" : "down") : "neutral"}
        />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <FiCells cells={[
          { label: "2S10S SLOPE", value: decimalPct(d.slope2s10s), sub: "PAR YIELD DIFFERENCE" },
          { label: "1Y1Y FORWARD", value: decimalPct(d.forwards?.["1Y1Y"]), sub: "BOOTSTRAPPED · MODELLED" },
          { label: "5Y5Y FORWARD", value: decimalPct(d.forwards?.["5Y5Y"]), sub: "BOOTSTRAPPED · MODELLED" },
          { label: "FAIR FIXED (5Y)", value: decimalPct(d.swap?.fairFixed), sub: "PAR SWAP FROM ZERO CURVE" },
          { label: "PILLARS", value: String(d.par?.length ?? 0), sub: "OBSERVED / DERIVED" },
        ]} />
        <div className="panel">
          <p className="p-head">CURVE — {market === "IN" ? "INDIA" : "UNITED STATES"}</p>
          <YieldCurveSvg par={d.par ?? []} zeros={d.zeros ?? []} />
        </div>
        <div className="grid grid-2">
          <div className="panel">
            <p className="p-head">ZERO / FORWARD STRUCTURE</p>
            <Table headers={["TENOR", "ZERO %", "SOURCE"]} rows={(d.zeros ?? []).map((z: any) => [z.tenor, decimalPct(z.rate), z.source ?? "MODELLED"])} />
          </div>
          <div className="panel">
            <p className="p-head">FORWARD LADDER — MODELLED</p>
            <Table headers={["HORIZON", "IMPLIED FWD", "SOURCE"]} rows={[
              ["1Y1Y", decimalPct(d.forwards?.["1Y1Y"]), "BOOTSTRAPPED ZERO CURVE"],
              ["5Y5Y", decimalPct(d.forwards?.["5Y5Y"]), "BOOTSTRAPPED ZERO CURVE"],
              ["5Y FAIR FIXED", decimalPct(d.swap?.fairFixed), "PAR SWAP FROM ZEROS"],
            ]} />
            <p className="faint" style={{ fontSize: 10.5 }}>{d.par?.[0]?.source || "PAR PILLARS: PUBLISHED OR TAPE-DERIVED"}</p>
          </div>
          <div className="panel">
            <p className="p-head">US 2Y / 10Y HISTORY — FRED DAILY</p>
            {s2.length > 1 && <LineChart series={[
              { label: "DGS2", color: "var(--amber)", values: s2 },
              { label: "DGS10", color: "var(--sec)", values: s10 },
            ]} height={140} yFmt={(v) => `${(v * 100).toFixed(2)}%`} />}
            {s2.length <= 1 && <p className="muted">FRED HISTORY UNAVAILABLE.</p>}
          </div>
        </div>
        <div className="panel">
          <p className="p-head">CURVE CAVEAT</p>
          <p className="faint" style={{ fontSize: 11 }}>{d.note || "PUBLISHED PAR YIELDS ARE HISTORICAL OBSERVATIONS; ZEROS AND FORWARDS ARE MODEL-DERIVED."}</p>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI CURVE ANALYST" context={JSON.stringify({ market, par: d.par, zeros: d.zeros, forwards: d.forwards, slope: d.slope2s10s, note: d.note })} />
      </>}
    </div>
  );
}

function Corp() {
  const [q, setQ] = useState("");
  const [rating, setRating] = useState("");
  const settlement = useSettlement();
  const { data, loading, error, reload } = useFi("corp", `q=${encodeURIComponent(q)}&rating=${encodeURIComponent(rating)}`);
  const d = data?.data ?? {};
  const ig = data?.legs.find((l) => l.observations.some((o) => o.id === "BAMLC0A0CM"));
  const hy = data?.legs.find((l) => l.observations.some((o) => o.id === "BAMLH0A0HYM2"));
  const igVals = (ig?.observations ?? []).slice(-80).map((o) => Number(o.value)).filter(isFinite);
  const hyVals = (hy?.observations ?? []).slice(-80).map((o) => Number(o.value)).filter(isFinite);
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="CORP" title="CORPORATE BONDS & CREDIT" note="NSE CBRICS / CORPORATE DEBT TAPE (DELAYED) · TAPE RATINGS ONLY · SPREAD VS FRED INDIA 10Y" />
      <div className="toolbar">
        <input className="box" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} placeholder="ISIN / SYMBOL" />
        {(["", "AAA", "AA", "A", "BBB"] as const).map((r) => <Pill key={r || "ALL"} active={rating === r} onClick={() => setRating(r)}>{r || "ALL"}</Pill>)}
        <span className="muted" style={{ fontSize: 11 }}>{(d.bonds ?? []).length} ROWS</span>
      </div>
      <FiStates loading={loading} error={error} empty={!data || !(d.bonds ?? []).length} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "BONDS IN TAPE", value: String(d.bonds?.length ?? 0), sub: "NSE DELAYED" },
          { label: "MEDIAN YIELD", value: decimalPct(d.yieldStats?.median), sub: "COMPUTED FROM TAPE PRICES" },
          { label: "INDIA 10Y", value: decimalPct(d.benchmarkIndia10Y), sub: "FRED/OECD MONTHLY" },
          { label: "US IG OAS", value: decimalPct(ig?.observations?.[ig.observations.length - 1]?.value), sub: "FRED · DAILY" },
          { label: "US HY OAS", value: decimalPct(hy?.observations?.[hy.observations.length - 1]?.value), sub: "FRED · DAILY" },
        ]} />
        <FiVerdict
          label="CREDIT READ"
          text={`${d.bonds?.length ?? 0} TAPE BONDS · MEDIAN YTM ${decimalPct(d.yieldStats?.median)} · INDIA 10Y ${decimalPct(d.benchmarkIndia10Y)} · RATINGS ARE TAPE FACTS`}
          tone="neutral"
        />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="panel">
          <p className="p-head">RATING BUCKETS — TAPE RATINGS ONLY</p>
          <Table headers={["BUCKET", "BONDS", "SHARE"]} rows={(d.ratingGroups ?? []).map((g: any) => [
            g.rating, g.count, pct((g.count / Math.max(1, d.bonds?.length ?? 1)) * 100, false, 1),
          ])} />
          <p className="faint" style={{ fontSize: 10.5 }}>{d.qualityNote || "UNRATED IS NOT INVESTMENT GRADE."}</p>
        </div>
        <div className="panel">
          <p className="p-head">BOND HEATMAP — YTM SPREAD ACROSS TAPE</p>
          <BondHeatmap bonds={d.bonds ?? []} settlement={settlement} />
        </div>
        <div className="grid grid-2">
          <div className="panel">
            <p className="p-head">SPREAD TO INDIA 10Y — BY BOND</p>
            <Table headers={["ISIN", "NAME", "YTM", "SPREAD", "RATING"]} rows={(d.spreads ?? []).slice(0, 40).map((s: any) => [
              s.isin, s.name, decimalPct(s.yte), decimalPct(s.spread), (d.bonds ?? []).find((b: any) => b.isin === s.isin)?.creditRating ?? "—",
            ])} />
          </div>
          <div className="panel">
            <p className="p-head">US CREDIT OAS HISTORY — FRED</p>
            {igVals.length > 1 && <LineChart series={[
              { label: "IG OAS", color: "var(--amber)", values: igVals },
              { label: "HY OAS", color: "var(--sec)", values: hyVals },
            ]} height={140} yFmt={(v) => `${(v * 100).toFixed(1)}%`} />}
            {igVals.length <= 1 && <p className="muted">OAS HISTORY UNAVAILABLE.</p>}
            <p className="faint" style={{ fontSize: 10.5 }}>{d.qualityNote || "RATINGS FROM TAPE — NOT OUR ASSESSMENT."}</p>
          </div>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="credit" title="AI CREDIT ANALYST" context={JSON.stringify({ ratingGroups: d.ratingGroups, spreads: d.spreads?.slice(0, 12), benchmark: d.benchmarkIndia10Y, note: d.qualityNote })} />
      </>}
    </div>
  );
}

function Valuation() {
  const settlement = useSettlement();
  const [f, setF] = useState({ coupon: 8, issue: "2015-01-01", maturity: "2035-01-01", freq: 2, price: 100, dayCount: "ACT/ACT" });
  const [isin, setIsin] = useState("");
  const [looked, setLooked] = useState("");
  const tape = useFi("valuation", looked ? `isin=${encodeURIComponent(looked)}` : "");
  const bond = useMemo<Bond>(() => ({
    name: "CUSTOM BOND", issuer: "USER INPUT", country: "IN", currency: "INR", type: "CORP",
    couponType: f.coupon > 0 ? "FIXED" : "ZERO", couponRate: f.coupon / 100,
    issueDate: f.issue, maturityDate: f.maturity, redemptionValue: 100,
    frequency: f.freq, dayCount: f.dayCount as Bond["dayCount"], face: 100,
  }), [f]);
  const flows = useMemo(() => generateCashflows(bond), [bond]);
  const y = isFinite(f.price) && f.price > 0 ? ytm(f.price, bond, settlement) : NaN;
  const risk = isFinite(y) ? bondRisk(bond, settlement, f.price) : null;
  const dv = isFinite(y) ? dv01(flows, settlement, y, bond.frequency, bond.dayCount) : NaN;
  const ai = accruedInterest(bond, settlement);
  const yw = isFinite(f.price) && f.price > 0 ? ytw(f.price, bond, settlement) : NaN;
  const cy = currentYield(bond.face * bond.couponRate, f.price, bond.face);
  const effDur = isFinite(y) ? effectiveDuration(
    cleanPriceFromYield(bond, settlement, y + 0.0025),
    cleanPriceFromYield(bond, settlement, y - 0.0025), f.price, 0.0025,
  ) : NaN;
  const curvePillars = (tape.data as any)?.data?.valuation?.curvePillars ?? 0;
  const zNote = curvePillars > 2
    ? `INR Z-SPREAD ${decimalPct((tape.data as any)?.data?.valuation?.zSpread)}`
    : "Z-SPREAD UNAVAILABLE — NO INR CURVE PILLARS";
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="BVAL" title="BOND VALUATION & PRICING" note="EXACT DISCOUNTING · BRACKETED ROOT FINDING · CLEAN/DIRTY · YTM · DURATION · CONVEXITY · DV01" />
      <div className="grid grid-2">
        <div className="panel">
          <p className="p-head">BOND INPUTS — ALL USER SUPPLIED</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label>COUPON %<input className="box" type="number" value={f.coupon} onChange={(e) => setF({ ...f, coupon: Number(e.target.value) })} /></label>
            <label>FREQUENCY<input className="box" type="number" min={1} max={12} value={f.freq} onChange={(e) => setF({ ...f, freq: Number(e.target.value) })} /></label>
            <label>ISSUE DATE<input className="box" type="date" value={f.issue} onChange={(e) => setF({ ...f, issue: e.target.value })} /></label>
            <label>MATURITY<input className="box" type="date" value={f.maturity} onChange={(e) => setF({ ...f, maturity: e.target.value })} /></label>
            <label>CLEAN PRICE<input className="box" type="number" step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} /></label>
            <label>DAY COUNT<select className="box" value={f.dayCount} onChange={(e) => setF({ ...f, dayCount: e.target.value })}>
              {["ACT/ACT", "ACT/365F", "ACT/360", "30/360", "30E/360"].map((d) => <option key={d}>{d}</option>)}
            </select></label>
          </div>
          <div className="toolbar" style={{ marginTop: 8 }}>
            <input className="box" value={isin} onChange={(e) => setIsin(e.target.value.toUpperCase())} placeholder="NSE ISIN (OPTIONAL)" />
            <button className="ghost" onClick={() => setLooked(isin)} disabled={!isin}>LOAD TAPE PRICE ▸</button>
          </div>
          {tape.loading && <p className="muted">LOOKING UP ISIN…</p>}
          {tape.data?.data?.valuation && (
            <p className="faint" style={{ fontSize: 10.5 }}>
              TAPE FOUND — {num(tape.data.data.valuation.cleanPrice)} · CLICK TO COPY PRICE{" "}
              <button className="ghost" onClick={() => setF({ ...f, price: Number((tape.data as any)?.data?.valuation?.cleanPrice) })}>USE PRICE</button>
            </p>
          )}
          {looked && tape.data && !(tape.data as any)?.data?.valuation && <p className="faint" style={{ fontSize: 10.5 }}>{(tape.data as any)?.data?.message ?? "ISIN NOT FOUND."}</p>}
        </div>
        <div className="panel">
          <p className="p-head">OUTPUT — PER 100 FACE · SETTLEMENT {settlement}</p>
          <FiCells cells={[
            { label: "CLEAN PRICE", value: num(f.price), sub: "INPUT / TAPE" },
            { label: "ACCRUED", value: num(ai, 4), sub: bond.dayCount },
            { label: "DIRTY PRICE", value: num(Number.isFinite(f.price) ? f.price + ai : NaN), sub: "CLEAN + ACCRUED" },
            { label: "YTM", value: decimalPct(y), sub: "BISECTION 1E-12" },
            { label: "YTW", value: decimalPct(yw), sub: "WORST OF OPTIONS" },
            { label: "CURRENT YIELD", value: decimalPct(cy), sub: "ANNUAL COUPON / PRICE" },
            { label: "MOD DURATION", value: num(risk?.modified), sub: `MAC ${num(risk?.macaulay)}` },
            { label: "EFFECTIVE DUR", value: num(effDur), sub: "±25BP RE-PRICE" },
            { label: "CONVEXITY", value: num(risk?.convexity), sub: "ANNUALISED" },
            { label: "DV01", value: num(dv, 4), sub: "EXACT +1BP RE-PRICE" },
            { label: "CASH FLOWS", value: String(flows.length), sub: "IRREGULAR STUBS PRO-RATED" },
          ]} />
          <FiVerdict label="PRICING READ" text={`YTM ${decimalPct(y)} · MOD DUR ${num(risk?.modified)} · DV01 ${num(dv, 4)} · ${zNote}`} tone="neutral" />
          <p className="faint" style={{ fontSize: 10.5 }}>ASSUMPTIONS: STANDARD COUPONS = FACE×RATE/FREQ; IRREGULAR STUBS USE face×rate×yearFrac; YTM COMPOUNDS AT COUPON FREQUENCY. Z-SPREAD / OAS REQUIRE A CURRENCY-MATCHED CURVE + OPTION VOL; OAS IS NOT SHOWN WITHOUT BOTH. NO SETTLEMENT CALENDAR BEYOND WEEKENDS UNLESS SUPPLIED.</p>
        </div>
      </div>
      <div className="panel"><p className="p-head">CASH-FLOW SCHEDULE</p><CashflowBars flows={flows} />
        <Table headers={["DATE", "PERIOD", "COUPON", "PRINCIPAL", "TOTAL"]} rows={flows.slice(0, 40).map((c) => [c.date, c.irregular ? "STUB" : "REG", num(c.coupon, 3), num(c.principal, 3), num(c.amount, 3)])} />
      </div>
      <AiBlock kind="valuation" title="AI BOND VALUATION" context={JSON.stringify({ face: 100, coupon: f.coupon, issue: f.issue, maturity: f.maturity, freq: f.freq, dayCount: f.dayCount, price: f.price, accrued: ai, ytm: y, modDuration: risk?.modified, convexity: risk?.convexity, dv01: dv })} />
    </div>
  );
}

function Rates() {
  const [fixed, setFixed] = useState("");
  const { data, loading, error, reload } = useFi("rates", fixed ? `fixed=${encodeURIComponent(fixed)}` : "");
  const d = data?.data ?? {};
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="SWAP" title="INTEREST RATE DERIVATIVES" note="FORWARD / FAIR SWAP AND FRA RATES ARE MODELLED FROM PUBLISHED PAR YIELDS — NOT DEALER QUOTES" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "FAIR FIXED 5Y", value: decimalPct(d.swap?.fairFixed), sub: "PAR SWAP · MODELLED" },
          { label: "1Y1Y FWD", value: decimalPct(d.forwards?.["1Y1Y"]), sub: "BOOTSTRAPPED" },
          { label: "5Y5Y FWD", value: decimalPct(d.forwards?.["5Y5Y"]), sub: "BOOTSTRAPPED" },
          { label: "FED FUNDS", value: decimalPct(data.legs.find((l) => l.observations.some((o) => o.id === "FEDFUNDS"))?.observations.slice(-1)[0]?.value), sub: "FRED · MONTHLY" },
          { label: "SOFR", value: decimalPct(data.legs.find((l) => l.observations.some((o) => o.id === "NYFED-SOFR"))?.observations.slice(-1)[0]?.value), sub: "FRBNY · DAILY" },
        ]} />
        <FiVerdict
          label="DERIVATIVES READ"
          text={`FAIR FIXED 5Y ${decimalPct(d.swap?.fairFixed)} · 1Y1Y FWD ${decimalPct(d.forwards?.["1Y1Y"])} · 5Y5Y FWD ${decimalPct(d.forwards?.["5Y5Y"])} · MODELLED FROM PUBLISHED CURVE`}
          tone="neutral"
        />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="panel">
          <p className="p-head">SWAP MTM CALCULATOR — INPUT YOUR OWN FIXED RATE</p>
          <div className="toolbar">
            <input className="box" type="number" step="0.01" value={fixed} onChange={(e) => setFixed(e.target.value)} placeholder="FIXED RATE % (e.g. 4.25)" />
            <span className="muted" style={{ fontSize: 11 }}>MTM ON 1 CRORE NOTIONAL: <strong className={Number(d.swap?.mtm) >= 0 ? "pos" : "neg"}>{num(d.swap?.mtm)}</strong></span>
          </div>
          <p className="faint" style={{ fontSize: 10.5 }}>MTM = NOTIONAL × (FAIR FIXED − INPUT FIXED) × ANNUITY. LINEAR PAR-SWAP APPROXIMATION; NO DEALER SPREAD / COLLATERAL / DAY-COUNT AGREEMENT MODELED.</p>
        </div>
        <div className="panel"><p className="p-head">DISCOUNT CURVE USED</p><YieldCurveSvg par={d.par ?? []} zeros={d.zeros ?? []} /></div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="rates" title="AI RATES & SWAPS" context={JSON.stringify({ fairFixed: d.swap?.fairFixed, forwards: d.forwards, sofr: d.legs.length, note: d.note })} />
      </>}
    </div>
  );
}

function Credit() {
  const [pd, setPd] = useState(0.02);
  const [lgd, setLgd] = useState(0.6);
  const [ead, setEad] = useState(10000000);
  const { data, loading, error, reload } = useFi("credit");
  const d = data?.data ?? {};
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="CREDIT" title="CREDIT RISK ANALYTICS" note="RATINGS COME FROM THE TAPE · PD / LGD / ECL REQUIRE USER INPUT · NO RATING OR PD IS ASSUMED" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "INDIA 10Y", value: decimalPct(d.benchmarks?.indiaGsec10Y), sub: "FRED/OECD" },
          { label: "US IG OAS", value: decimalPct(d.benchmarks?.usIgOas), sub: "FRED · DAILY" },
          { label: "US HY OAS", value: decimalPct(d.benchmarks?.usHyOas), sub: "FRED · DAILY" },
          { label: "TAPE RATINGS", value: String((d.ratingGroups ?? []).reduce((a: number, g: any) => a + g.count, 0)), sub: "NSE CREDIT RATING FIELD" },
        ]} />
        <FiVerdict
          label="CREDIT READ"
          text={`IG OAS ${decimalPct(d.benchmarks?.usIgOas)} · HY OAS ${decimalPct(d.benchmarks?.usHyOas)} · INDIA 10Y ${decimalPct(d.benchmarks?.indiaGsec10Y)} · RATINGS FROM TAPE ONLY`}
          tone="neutral"
        />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <div className="panel">
            <p className="p-head">SPREAD BY RATING BUCKET</p>
            <Table headers={["BUCKET", "BONDS", "MEDIAN YTM", "SPREAD TO GSEC"]} rows={(d.ratingGroups ?? []).map((g: any) => [g.rating, g.count, decimalPct(g.medianYield), decimalPct(g.spreadToGsec)])} />
          </div>
          <div className="panel">
            <p className="p-head">EXPECTED CREDIT LOSS — USER INPUTS</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label>PD (%)<input className="box" type="number" min={0} max={100} step="0.1" value={pd * 100} onChange={(e) => setPd(Number(e.target.value) / 100)} /></label>
              <label>LGD (%)<input className="box" type="number" min={0} max={100} step="1" value={lgd * 100} onChange={(e) => setLgd(Number(e.target.value) / 100)} /></label>
              <label>EAD (₹)<input className="box" type="number" min={0} value={ead} onChange={(e) => setEad(Number(e.target.value))} /></label>
              <label>ECL (₹)<input className="box" value={num(expectedCreditLoss(ead, pd, lgd), 2)} readOnly /></label>
            </div>
            <p className="faint" style={{ fontSize: 10.5 }}>ECL = EAD × PD × LGD. NO DISCOUNTING APPLIED. PD/LGD ARE NOT AVAILABLE FROM PUBLIC TAPES — YOU MUST SUPPLY THEM.</p>
          </div>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="credit" title="AI CREDIT RISK" context={JSON.stringify({ ratingGroups: d.ratingGroups, benchmarks: d.benchmarks, ecl: { pd, lgd, ead } })} />
      </>}
    </div>
  );
}

interface Hold { isin: string; label: string; quantity: number; price: number; bond: any }

function Portfolio() {
  const { data, loading, error, reload } = useFi("portfolio");
  const universe: any[] = data?.data?.universe ?? [];
  const [holds, setHolds] = useState<Hold[]>([]);
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState(100);
  const [vol, setVol] = useState(25);
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const settle = useSettlement();

  const add = () => {
    const b = universe.find((x) => x.isin === pick);
    if (!b) return;
    setHolds((h) => [...h, { isin: b.isin, label: b.name, quantity: qty, price: b.marketPrice, bond: b }]);
    setPick("");
  };
  const run = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/fi/portfolio", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settlement: settle, holdings: holds.map((h) => ({ ...h, bond: h.bond })) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "calc failed");
      setRes(j.data);
    } catch (e: unknown) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  // Client-side preview while the server calculation is pending.
  const preview = useMemo(() => {
    if (!holds.length) return null;
    const rows = holds.filter((h) => isFinite(Number(h.price))).map((h) => ({
      label: h.label, quantity: h.quantity, price: h.price, bond: h.bond as Bond,
    }));
    if (!rows.length) return null;
    const ys = rows.map((r) => ytm(r.price, r.bond, settle));
    const mvs = rows.map((r, i) => r.quantity * r.price / 100);
    const tot = mvs.reduce((a, b) => a + b, 0);
    const durs = rows.map((r, i) => bondRisk(r.bond, settle, r.price).modified);
    return { mv: tot, duration: tot > 0 ? mvs.reduce((a, m, i) => a + m * (durs[i] ?? 0), 0) / tot : NaN, yields: ys };
  }, [holds, settle]);

  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="FIPORT" title="FIXED INCOME PORTFOLIO & RISK" note="HOLDINGS ARE USER-ENTERED · AGGREGATION BY MARKET VALUE · STRESS RE-PRICES EXACTLY" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <div className="panel">
          <p className="p-head">ADD POSITION FROM NSE TAPE (DELAYED)</p>
          <div className="toolbar">
            <select className="box" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">SELECT ISIN…</option>
              {universe.map((b) => <option key={b.isin} value={b.isin}>{b.name} · {b.isin}</option>)}
            </select>
            <input className="box" type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} />
            <button className="btn" onClick={add} disabled={!pick}>ADD ▸</button>
            <button className="ghost" onClick={run} disabled={busy || !holds.length}>{busy ? "RUNNING…" : "RUN RISK REPORT"}</button>
          </div>
          <p className="faint" style={{ fontSize: 10.5 }}>QUANTITY IS UNITS OF 100 FACE. PRICE IS TAKEN FROM THE DELAYED TAPE — EDIT IT BELOW IF YOU HAVE A BETTER INPUT.</p>
        </div>
        {!!holds.length && <div className="panel">
          <p className="p-head">HOLDINGS — EDIT QUANTITY / PRICE</p>
          <Table headers={["ISIN", "BOND", "QTY", "PRICE", "MV (₹)", "ACTION"]} rows={holds.map((h, i) => [
            h.isin, h.label,
            <input className="box" type="number" value={h.quantity} onChange={(e) => setHolds((x) => x.map((y, j) => j === i ? { ...y, quantity: Number(e.target.value) } : y))} />,
            <input className="box" type="number" value={isFinite(h.price) ? h.price : ""} onChange={(e) => setHolds((x) => x.map((y, j) => j === i ? { ...y, price: Number(e.target.value) } : y))} />,
            num(isFinite(h.price) ? h.quantity * h.price / 100 : NaN),
            <button className="ghost" onClick={() => setHolds((x) => x.filter((_, j) => j !== i))}>REMOVE</button>,
          ])} />
          {preview && <p className="faint" style={{ fontSize: 10.5 }}>LIVE PREVIEW — MV {num(preview.mv)} · DURATION {num(preview.duration)} · {holds.length} POSITIONS</p>}
        </div>}
        {err && <p className="neg">RISK ENGINE ERROR — {err}</p>}
        {res && <>
          <FiCells cells={[
            { label: "MARKET VALUE", value: num(res.aggregate?.marketValue), sub: "SUM OF POSITIONS" },
            { label: "DURATION", value: num(res.aggregate?.duration), sub: "MV-WEIGHTED" },
            { label: "CONVEXITY", value: num(res.aggregate?.convexity), sub: "MV-WEIGHTED" },
            { label: "DV01", value: num(res.aggregate?.dv01, 3), sub: "CURRENCY / 1BP" },
            { label: "ECL", value: num(res.aggregate?.ecl), sub: "PD/LGD INPUT" },
            { label: "YIELD VOL INPUT", value: `${vol} BP`, sub: "USER SUPPLIED" },
          ]} />
          <FiVerdict
            label="PORTFOLIO READ"
            text={`${(res.positions ?? []).length} POSITIONS · DURATION ${num(res.aggregate?.duration)} · DV01 ${num(res.aggregate?.dv01, 3)} · WORST STRESS ${decimalPct(Math.min(...(res.stress ?? []).map((s: any) => s.pnlPct).filter(isFinite)))}`}
            tone="neutral"
          />
          <div className="panel">
            <p className="p-head">PARAMETRIC VaR — REQUIRES YOUR YIELD VOLATILITY INPUT</p>
            <div className="toolbar">
              <input className="box" type="number" min={0} value={vol} onChange={(e) => setVol(Number(e.target.value))} />
              <span className="muted" style={{ fontSize: 11 }}>99% 1-DAY VaR: <strong>{num(parametricFiVaR(res.aggregate?.dv01, vol, 0.99))}</strong></span>
            </div>
            <p className="faint" style={{ fontSize: 10.5 }}>VaR = |DV01| × YIELD VOL (BP) × 2.326. NO VOLATILITY IS ESTIMATED FROM MISSING DATA.</p>
          </div>
          <div className="grid grid-2">
            <div className="panel">
              <p className="p-head">POSITION RISK</p>
              <Table headers={["BOND", "WT", "YTM", "DUR", "DV01", "ECL"]} rows={(res.positions ?? []).map((p: any) => [
                p.label, pct(p.weight, true), decimalPct(p.ytm), num(p.modDuration), num(p.dv01, 3), num(p.ecl),
              ])} />
            </div>
            <div className="panel">
              <p className="p-head">STRESS — EXACT RE-PRICING</p>
              <Table headers={["SCENARIO", "P&L", "P&L %", "STRESSED MV"]} rows={(res.stress ?? []).map((s: any) => [
                s.name, num(s.pnl), pct(s.pnlPct), num(s.stressed),
              ])} />
            </div>
          </div>
          <AiBlock kind="portfolio" title="AI PORTFOLIO RISK" context={JSON.stringify({ aggregate: res.aggregate, stress: res.stress, positions: (res.positions ?? []).slice(0, 10), yieldVolBp: vol })} />
        </>}
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
      </>}
    </div>
  );
}

function Auctions() {
  const [filter, setFilter] = useState("ALL");
  const { data, loading, error, reload } = useFi("auctions");
  const cal: any[] = data?.data?.calendar ?? [];
  const shown = filter === "ALL" ? cal : cal.filter((r) => r.kind === filter);
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="AUCTION" title="RBI & DEBT AUCTIONS" note="OFFICIAL RBI PRESS-RELEASE INDEX · HTML/PDF SOURCE DOCUMENTS · NO OPEN JSON API · DATE '—' = NOT PUBLISHED ON INDEX PAGE" />
      <div className="toolbar">{(["ALL", "AUCTION", "RESULT", "OPERATION"] as const).map((k) => <Pill key={k} active={filter === k} onClick={() => setFilter(k)}>{k}</Pill>)}
        <span className="muted" style={{ fontSize: 11 }}>{shown.length} EVENTS</span>
      </div>
      <FiStates loading={loading} error={error} empty={!data || !shown.length} onRetry={reload} />
      {data && <>
        <FiVerdict
          label="RBI FEED READ"
          text={`${cal.length} OFFICIAL RELEASES · ${cal.filter((r: any) => r.kind === "RESULT").length} RESULTS · ${cal.filter((r: any) => r.date !== "—").length} DATED · HTML/PDF SOURCE ONLY`}
          tone="neutral"
        />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="panel">
        <p className="p-head">AUCTION CALENDAR & RESULTS</p>
        <Table headers={["DATE", "TYPE", "EVENT", "ISIN HINT", "SOURCE"]} rows={shown.map((r) => [
          r.date, r.kind, r.title, r.isinHint, <a href={r.href} target="_blank" rel="noopener">RBI DOC ↗</a>,
        ])} />
        <p className="faint" style={{ fontSize: 10.5 }}>{data.data?.note}</p>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="auctions" title="AI AUCTION READ" context={JSON.stringify({ calendar: cal.slice(0, 20), note: data.data?.note })} />
      </>}
    </div>
  );
}

function Money() {
  const { data, loading, error, reload } = useFi("money");
  const d = data?.data ?? {};
  const callHist = data?.legs.find((l) => l.observations.some((o) => o.id === "IRSTCI01INM156N"));
  const vals = (callHist?.observations ?? []).slice(-60).map((o) => Number(o.value)).filter(isFinite);
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="MM" title="MONEY MARKET" note="SHORT-END BOARD · CALL RATE IS A MONTHLY AVERAGE (FRED/OECD), NOT AN INTRADAY BOMBAY CALL QUOTE" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={(d.board ?? []).map((b: any) => ({ label: b.label, value: decimalPct(b.value), sub: `${b.source} · ${b.classification}` }))} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <div className="panel">
            <p className="p-head">INDIA CALL RATE HISTORY — FRED MONTHLY</p>
            {vals.length > 1 ? <LineChart series={[{ label: "CALL", color: "var(--amber)", values: vals }]} height={140} yFmt={(v) => `${(v * 100).toFixed(2)}%`} /> : <p className="muted">NO HISTORY.</p>}
          </div>
          <div className="panel">
            <p className="p-head">TREASURY BILLS — NSE DELAYED</p>
            <Table headers={["ISIN", "SYMBOL", "MATURITY", "PRICE"]} rows={(d.tbills ?? []).slice(0, 30).map((b: any) => [b.isin, b.name, b.maturityDate, num(b.marketPrice)])} />
          </div>
        </div>
        <p className="faint" style={{ fontSize: 10.5 }}>{d.note}</p>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
      </>}
    </div>
  );
}

function Global() {
  const { data, loading, error, reload } = useFi("global");
  const d = data?.data ?? {};
  const ust = data?.legs.find((l) => l.observations.some((o) => o.id.startsWith("UST-")));
  const par = (ust?.observations ?? []).filter((o) => isFinite(Number(o.value))).map((o) => ({
    tenor: o.id.endsWith("M") ? Number(o.id.replace(/\D/g, "")) / 12 : Number(o.id.replace(/\D/g, "")),
    rate: Number(o.value),
  }));
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="GFI" title="GLOBAL FIXED INCOME" note="US TREASURY XML · FRED/OECD · FRBNY · ECB · EACH SERIES CARRIES ITS OWN CURRENCY AND CLASSIFICATION" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={(d.global ?? []).map((g: any) => ({ label: g.id, value: decimalPct(g.value), sub: "PUBLISHED SERIES" }))} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="grid grid-2">
          <div className="panel"><p className="p-head">US TREASURY PAR CURVE</p><YieldCurveSvg par={par} /></div>
          <div className="panel">
            <p className="p-head">NY FED REFERENCE RATES / ECB FX</p>
            <Table headers={["SERIES", "VALUE", "SOURCE", "CLASS"]} rows={data.legs.flatMap((l) => l.observations.filter((o) => o.source === "FRBNY" || o.source === "ECB").slice(0, 2)).map((o) => [
              o.label ?? o.id, num(o.value, 4), o.source, o.classification,
            ])} />
          </div>
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
        <AiBlock kind="global" title="AI GLOBAL RATES" context={JSON.stringify({ board: d.global, par: par.slice(0, 12), note: d.note })} />
      </>}
    </div>
  );
}

function Research() {
  const { data, loading, error, reload } = useFi("research");
  const ctx = data?.data?.context ?? {};
  return (
    <div className="grid" style={{ gap: 10 }}>
      <FiHead code="FIRESEARCH" title="FIXED INCOME AI RESEARCH" note="SIX SPECIALIST ANALYSTS · OBSERVATION PACKET ONLY · EVERY OUTPUT CITES SOURCE + DATE + ASSUMPTIONS" />
      <FiStates loading={loading} error={error} empty={!data} onRetry={reload} />
      {data && <>
        <FiCells cells={[
          { label: "OBSERVATIONS", value: String(ctx.observations?.length ?? 0), sub: "WITH SOURCE + TIMESTAMP" },
          { label: "FEED NOTES", value: String(ctx.failures?.length ?? 0), sub: "UNAVAILABLE / ERROR" },
          { label: "UST PILLARS", value: String(ctx.treasuryTenors ?? 0), sub: "OFFICIAL XML" },
          { label: "RESPONSE", value: data.generatedAt.slice(11, 19), sub: "UTC" },
        ]} />
        <FiSourceChips legs={data.legs} generatedAt={data.generatedAt} />
        <div className="panel">
          <p className="p-head">OBSERVATION PACKET — WHAT THE AI IS ALLOWED TO SEE</p>
          <Table headers={["ID", "SOURCE", "OBSERVED", "CLASS", "VALUE"]} rows={(ctx.observations ?? []).slice(0, 40).map((o: any) => [o.id, o.source, o.observedAt, o.classification, num(o.value, 4)])} />
          {(ctx.failures ?? []).map((f: string, i: number) => <p className="faint" key={i} style={{ fontSize: 10.5 }}>⚠ {f}</p>)}
        </div>
        <div className="grid grid-2">
          <AiBlock kind="rates" title="RATES SPECIALIST" context={JSON.stringify(ctx)} />
          <AiBlock kind="valuation" title="VALUATION SPECIALIST" context={JSON.stringify(ctx)} />
          <AiBlock kind="credit" title="CREDIT SPECIALIST" context={JSON.stringify(ctx)} />
          <AiBlock kind="auctions" title="AUCTIONS SPECIALIST" context={JSON.stringify(ctx)} />
          <AiBlock kind="portfolio" title="PORTFOLIO RISK SPECIALIST" context={JSON.stringify(ctx)} />
          <AiBlock kind="global" title="GLOBAL FIXED INCOME SPECIALIST" context={JSON.stringify(ctx)} />
        </div>
        <SourcesPanel legs={data.legs} generatedAt={data.generatedAt} />
      </>}
    </div>
  );
}

const RENDERERS: Record<string, () => React.JSX.Element> = {
  overview: Overview, gsec: Gsec, curve: Curve, corp: Corp, valuation: Valuation,
  rates: Rates, credit: Credit, portfolio: Portfolio, auctions: Auctions,
  money: Money, global: Global, research: Research,
};

export default function FixedIncomeDesk({ id }: { id: string }) {
  const cfg = FI_MODULES[id];
  if (!cfg) return <div className="panel"><p className="neg">UNKNOWN FIXED-INCOME DESK {id}.</p></div>;
  const Body = RENDERERS[cfg.desk];
  return <Body />;
}
