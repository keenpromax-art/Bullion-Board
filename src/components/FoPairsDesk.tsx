"use client";

// FOP — pairs among India's option tickers, and how each gap is moving.
// The screen and the maths live in lib/foPairs; this file only shows them.

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { LineChart } from "@/components/charts";
import { ExportButton } from "@/components/ExportKit";
import { FO, FO_RECORD, gapSides, liveMovement, pairStory, together, type FoIntraday, type FoMovement, type FoQuotes, type FoRow, type FoScreen, type FoSeries } from "@/lib/foPairs";
import { failReason, readBody } from "@/lib/readResponse";
import { useDeskFetch } from "@/lib/useDeskFetch";
import "@/app/styles/fo-pairs.css";

type Row = Omit<FoRow, "mv"> & { mv: (FoMovement & { today?: number | null }) | null };
interface Payload extends Omit<FoScreen, "pairs"> {
  rows: FoRow[];
  counts: { strong: number; recent: number; near: number; together: number };
  /** Today's session state, from the same overlay the PR desk uses. */
  live: { applied: boolean; partial: boolean; sessionDate: string | null };
  /** Newest trade in any leg, epoch seconds. */
  tick: number | null;
}

const VIEWS = ["VALID", "BOTH PERIODS", "MOVE TOGETHER", "NEAR MISSES", "ALL TESTED"] as const;
type View = (typeof VIEWS)[number];
const SORTS = {
  "BIGGEST GAP": (r: Row) => -Math.abs(r.mv?.z ?? 0),
  "MOVING MOST TODAY": (r: Row) => -Math.abs(r.mv?.today ?? r.mv?.gap1 ?? 0),
  "BIGGEST 5-DAY MOVE": (r: Row) => -Math.abs((r.mv?.z ?? 0) - (r.mv?.z5 ?? r.mv?.z ?? 0)),
  "MOST ALIKE DAY TO DAY": (r: Row) => -r.corr,
  "STRONGEST TEST": (r: Row) => r.p,
  "FASTEST TO CLOSE": (r: Row) => r.halfLife,
} as const;
type Sort = keyof typeof SORTS;
const PAGE = 60;
const REFRESH_MS = 5 * 60_000;
/** How often live prices are read while the market is open, and while it is shut. */
const LIVE_MS = 15_000;
const SHUT_MS = 60_000;

const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const num = (v: number | null | undefined, d = 2) => (ok(v) ? v.toFixed(d) : "—");
const pts = (v: number | null | undefined, d = 1) => {
  if (!ok(v)) return "—";
  const s = v.toFixed(d);
  return Number(s) === 0 ? (0).toFixed(d) : v > 0 ? `+${s}` : s;
};
const pct = (v: number | null | undefined, d = 1) => (ok(v) ? `${pts(v, d)}%` : "—");
const tone = (v: number | null | undefined) => (!ok(v) || v === 0 ? "" : v > 0 ? "pos" : "neg");
const pval = (v: number | null) => (!ok(v) ? "—" : v < 0.001 ? "<0.001" : v.toFixed(3));
const price = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const istTime = (epoch: number) => new Date(epoch * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).toUpperCase();
const TIER_LABEL = { STRONG: "BOTH PERIODS", RECENT: "LAST 2 YEARS", NEAR: "NEAR MISS", NONE: "NOT VALID" } as const;
const tierOf = (r: Row) => (r.tier === "NONE" && together(r) ? "MOVES TOGETHER, GAP MAY NOT CLOSE" : TIER_LABEL[r.tier]);
const isValid = (r: Row) => r.tier === "STRONG" || r.tier === "RECENT";

/** Read a URL again and again while the page is on screen. The last good answer stays up. */
function useLive<T>(url: string | null, every: (d: T | null) => number) {
  const [state, setState] = useState<{ data: T | null; failed: boolean }>({ data: null, failed: false });
  const wait = useRef(every);
  wait.current = every;
  useEffect(() => {
    if (!url) { setState({ data: null, failed: false }); return; }
    let on = true, last: T | null = null, timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      clearTimeout(timer);
      if (!document.hidden) {
        let good = false;
        try {
          const res = await fetch(url);
          const body = await readBody(res);
          if (!failReason(body, res)) { last = body.json as T; good = true; }
        } catch { /* reported as failed below */ }
        if (!on) return;
        setState({ data: last, failed: !good });
      }
      timer = setTimeout(run, wait.current(last));
    };
    const shown = () => { if (!document.hidden) void run(); };
    void run();
    document.addEventListener("visibilitychange", shown);
    return () => { on = false; clearTimeout(timer); document.removeEventListener("visibilitychange", shown); };
  }, [url]);
  return state;
}

/** A figure that lights up for a moment when it changes. */
function Tick({ v, text, className = "" }: { v: number | null | undefined; text: string; className?: string }) {
  const was = useRef({ v, text });
  const [dir, setDir] = useState("");
  useEffect(() => {
    const old = was.current;
    was.current = { v, text };
    // A change too small to alter what is printed is not shown as a move.
    if (!ok(old.v) || !ok(v) || old.text === text) return;
    setDir(v > old.v ? "up" : "down");
    const t = setTimeout(() => setDir(""), 900);
    return () => clearTimeout(t);
  }, [v, text]);
  return <i className={`${className}${dir ? ` fop-${dir}` : ""}`}>{text}</i>;
}

function Today({ r, open }: { r: Row; open: boolean }) {
  const { data, failed } = useLive<{ day: FoIntraday }>(`/api/pairs/folive?a=${encodeURIComponent(r.a)}&b=${encodeURIComponent(r.b)}`, () => (open ? SHUT_MS : 10 * SHUT_MS));
  const d = data?.day;
  if (!d) return <p className="muted">{failed ? "NO MINUTE PRICES FOR THIS PAIR RIGHT NOW." : "LOADING TODAY…"}</p>;
  const at = (i: number) => istTime(d.time[i]);
  const labels: [string, string, string] = [at(0), at(Math.floor(d.time.length / 2)), at(d.time.length - 1)];
  return (
    <div className="fop-charts">
      <div>
        <p className="p-head">GAP, LAST SESSION BY THE MINUTE</p>
        <LineChart height={150} yFmt={(v) => `${v.toFixed(2)}%`} xLabels={labels} symbol={r.a} desk="FOP" label={`${r.la} VS ${r.lb} GAP TODAY`} series={[{ label: "GAP", color: "var(--amber)", values: d.gap }]} />
      </div>
      <div>
        <p className="p-head">BOTH PRICES, CHANGE FROM PREVIOUS CLOSE</p>
        <LineChart height={150} yFmt={(v) => `${v.toFixed(2)}%`} xLabels={labels} symbol={r.a} desk="FOP" label={`${r.la} AND ${r.lb} TODAY`} series={[
          { label: r.la, color: "var(--sec)", values: d.a },
          { label: r.lb, color: "var(--sub)", values: d.b },
        ]} />
      </div>
    </div>
  );
}

function Spark({ v }: { v: number[] }) {
  if (v.length < 2) return <span className="faint">—</span>;
  const top = Math.max(FO.STRETCH_Z, ...v.map(Math.abs));
  const y = (z: number) => 12 - (z / top) * 10;
  return (
    <svg className="fop-spark" viewBox="0 0 90 24" aria-hidden="true">
      <line x1="0" x2="90" y1="12" y2="12" stroke="var(--grid)" />
      <polyline fill="none" stroke="var(--amber)" strokeWidth="1.5" points={v.map((z, i) => `${((i / (v.length - 1)) * 90).toFixed(1)},${y(z).toFixed(1)}`).join(" ")} />
    </svg>
  );
}

function Detail({ r, live, market }: { r: Row; live: boolean; market: boolean }) {
  const { data, err, loading, reload } = useDeskFetch<{ series: FoSeries }>(`/api/pairs/fopair?a=${encodeURIComponent(r.a)}&b=${encodeURIComponent(r.b)}`);
  const s = data?.series;
  const n = s?.z.length ?? 0;
  const line = (v: number) => new Array<number>(n).fill(v);
  return (
    <div className="fop-detail">
      <p>{pairStory(r)}</p>
      {live && <Today r={r} open={market} />}
      {err ? <p className="neg">{err} <button className="ghost" onClick={reload}>RETRY</button></p> : null}
      {!s && loading ? <p className="muted">LOADING TWO YEARS OF THIS PAIR…</p> : null}
      {s && (
        <div className="fop-charts">
          <div>
            <p className="p-head">GAP IN Z, 2 YEARS</p>
            <LineChart height={150} yFmt={(v) => v.toFixed(1)} dates={s.dates} symbol={r.a} desk="FOP" label={`${r.la} VS ${r.lb} GAP`} series={[
              { label: "Z", color: "var(--amber)", values: s.z },
              { label: "USUAL", color: "var(--faint)", values: line(0), dashed: true },
              { label: `+${FO.STRETCH_Z}`, color: "var(--sub)", values: line(FO.STRETCH_Z), dashed: true },
              { label: `-${FO.STRETCH_Z}`, color: "var(--sub)", values: line(-FO.STRETCH_Z), dashed: true },
            ]} />
          </div>
          <div>
            <p className="p-head">BOTH PRICES, START = 100</p>
            <LineChart height={150} yFmt={(v) => v.toFixed(0)} dates={s.dates} symbol={r.a} desk="FOP" label={`${r.la} AND ${r.lb} PRICES`} series={[
              { label: r.la, color: "var(--sec)", values: s.a.map((v) => (v / s.a[0]) * 100) },
              { label: r.lb, color: "var(--sub)", values: s.b.map((v) => (v / s.b[0]) * 100) },
            ]} />
          </div>
        </div>
      )}
      <div className="fop-facts">
        <span>TEST, LAST 2 YEARS <b>p {pval(r.p)}</b></span>
        <span>TEST, YEARS BEFORE <b>{r.pOld === null ? (r.p < FO.P_NEAR ? "TOO LITTLE HISTORY" : "NOT RUN") : `p ${pval(r.pOld)}`}</b></span>
        <span>ADJUSTED FOR ALL TESTS <b>q {pval(r.q)}</b></span>
        <span>DAILY CORRELATION <b>{num(r.corr)}</b></span>
        <span>HEDGE <b>₹{num(r.beta)} OF {r.lb} PER ₹1 OF {r.la}</b></span>
        <span>GAP CHANGE, 1 / 5 / 20 SESSIONS <b>{pts(r.mv?.gap1)} / {pts(r.mv?.gap5)} / {pts(r.mv?.gap20)} PTS</b></span>
      </div>
    </div>
  );
}

const PairRow = memo(function PairRow({ r, open, live, market, toggle }: { r: Row; open: boolean; live: boolean; market: boolean; toggle: (k: string) => void }) {
  const m = r.mv;
  const hot = m && Math.abs(m.z) >= FO.STRETCH_Z;
  return (
    <li className={open ? "open" : undefined}>
      <button className="fop-row" aria-expanded={open} onClick={() => toggle(`${r.a}|${r.b}`)}>
        <span className="fop-pair"><b>{r.la}</b> / <b>{r.lb}</b><small>{r.sector} · {tierOf(r)}</small></span>
        <span className="fop-leg" data-l="DAY A"><Tick v={m?.priceA} text={pct(m?.dayA)} className={tone(m?.dayA)} /><small>{m ? `₹${price(m.priceA)}` : "—"}</small></span>
        <span className="fop-leg" data-l="DAY B"><Tick v={m?.priceB} text={pct(m?.dayB)} className={tone(m?.dayB)} /><small>{m ? `₹${price(m.priceB)}` : "—"}</small></span>
        <span data-l="GAP"><Tick v={m?.gap} text={pct(m?.gap)} /><small>{live ? `${pts(m?.today, 2)} IN 1D` : `${pts(m?.gap5)} IN 5D`}</small></span>
        <span data-l="Z"><i className={hot ? "warn" : undefined}>{num(m?.z)}</i><small>{hot ? "STRETCHED" : "NORMAL"}</small></span>
        <span data-l="MOVE"><i>{m?.move ?? "—"}</i><small>HALF IN {Number.isFinite(r.halfLife) ? `${Math.round(r.halfLife)}D` : "—"}</small></span>
        <span className="fop-trend"><Spark v={m?.tail ?? []} /></span>
      </button>
      {open && <Detail r={r} live={live} market={market} />}
    </li>
  );
});

/** Which side of a stretched gap a call or a put would sit on, under the record of doing so. */
function Sides({ rows }: { rows: Row[] }) {
  const R = FO_RECORD;
  const hot = rows.filter((r) => Math.abs(r.mv?.z ?? 0) >= FO.STRETCH_Z).sort((x, y) => Math.abs(y.mv?.z ?? 0) - Math.abs(x.mv?.z ?? 0));
  return (
    <div className="panel panel-glow">
      <p className="p-head">CALL OR PUT? STRETCHED PAIRS</p>
      <p className="warn fop-lead">PAST RECORD: A COIN TOSS. FROM {R.from} TO {R.to} THIS RULE GAVE {R.signals.toLocaleString("en-IN")} SIGNALS AND {R.won}% MADE MONEY, BEFORE COSTS. IT IS NOT A REASON ON ITS OWN TO BUY EITHER ONE.</p>
      <div className="cells">
        {([
          ["PAIR MADE MONEY", `${R.won}%`, "50% IS CHANCE"],
          ["PUT SIDE FELL", `${R.aheadFell}%`, `WITHIN ${R.hold} SESSIONS`],
          ["CALL SIDE ROSE", `${R.behindRose}%`, `WITHIN ${R.hold} SESSIONS`],
          ["GAP CLOSED", `${R.closed}%`, `WITHIN ${R.hold} SESSIONS`],
          ["AVERAGE RESULT", `${R.average.toFixed(1)}%`, "BEFORE COSTS"],
          ["STRETCHED NOW", String(hot.length), `Z BEYOND ±${FO.STRETCH_Z}`],
        ] as const).map(([l, v, s]) => <div className="cell" key={l}><div className="lbl">{l}</div><div className="val">{v}</div><div className="sub">{s}</div></div>)}
      </div>
      {!hot.length ? <p className="muted">NO VALID PAIR IS STRETCHED RIGHT NOW, SO THERE IS NO SIDE TO SHOW.</p> : (
        <ul className="fop-sides">
          {hot.map((r) => {
            const s = gapSides(r);
            return s && (
              <li key={`${r.a}|${r.b}`}>
                <span><small>RAN AHEAD</small><b>{s.ahead}</b> PUT SIDE</span>
                <span><small>FELL BEHIND</small><b>{s.behind}</b> CALL SIDE</span>
                <span><small>GAP</small>{pct(Math.abs(r.mv?.gap ?? NaN)).replace("+", "")} · Z {num(Math.abs(r.mv?.z ?? NaN), 1)}</span>
                <span><small>OVER 5 SESSIONS</small>{r.mv?.move === "WIDENING" ? "STILL WIDENING" : r.mv?.move ?? "—"}</span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="faint fop-note">THE SIDES HOLD ONLY IF THE GAP CLOSES: A PUT GAINS WHEN A SHARE FALLS, A CALL WHEN IT RISES. BOTH ALSO LOSE VALUE EACH DAY AND CAN EXPIRE WORTH NOTHING. THE RECORD USES SHARE PRICES AND LEAVES THAT COST OUT. THIS DESK DOES NOT SAY WHERE TO PUT MONEY OR HOW MUCH.</p>
    </div>
  );
}

export default function FoPairsDesk() {
  const [view, setView] = useState<View>("VALID");
  const [sector, setSector] = useState("ALL");
  const [sort, setSort] = useState<Sort>("BIGGEST GAP");
  const [text, setText] = useState("");
  const [live, setLive] = useState(true);
  const [hot, setHot] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState("");
  const q = useDeferredValue(text.trim().toUpperCase());

  const { data, err, loading, reload } = useDeskFetch<Payload>(`/api/pairs/fo${view === "ALL TESTED" ? "?scope=all" : ""}`);
  const feed = useLive<FoQuotes>(live ? "/api/pairs/folive" : null, (d) => (d?.open ? LIVE_MS : SHUT_MS));
  const quotes = live ? feed.data : null;
  const market = !!quotes?.open;
  const running = market || !!data?.live.partial;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => { if (!document.hidden) reload(); }, REFRESH_MS);
    return () => clearInterval(t);
    // `reload` is a new function on every render but always does the same thing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  useEffect(() => setShown(PAGE), [view, sector, sort, q, hot]);

  const all = useMemo<Row[]>(() => (data?.rows ?? []).map((r) => (r.mv && quotes ? { ...r, mv: liveMovement(r, r.mv, quotes.quotes[r.a], quotes.quotes[r.b]) } : r)), [data, quotes]);
  const byKey = useMemo(() => new Map(all.map((r) => [`${r.a}|${r.b}`, r])), [all]);
  // Live prices change the figures, not the order: a list that reshuffles every
  // few seconds cannot be read. It is put in order again when the first live
  // prices land, when a control changes and when UPDATE brings a new list.
  const latest = useRef(all);
  latest.current = all;
  const priced = !!quotes;
  const inView = useMemo(() => latest.current.filter((r) => {
    switch (view) {
      case "VALID": return isValid(r);
      case "BOTH PERIODS": return r.tier === "STRONG";
      case "MOVE TOGETHER": return together(r);
      case "NEAR MISSES": return r.tier === "NEAR";
      default: return true;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [data, view, priced, sort, hot]);
  const sectors = useMemo(() => ["ALL", ...[...new Set(inView.map((r) => r.sector))].sort()], [inView]);
  const pick = sectors.includes(sector) ? sector : "ALL";
  const order = useMemo(() => inView
    .filter((r) => (pick === "ALL" || r.sector === pick) && (!hot || Math.abs(r.mv?.z ?? 0) >= FO.STRETCH_Z) && (!q || r.la.includes(q) || r.lb.includes(q)))
    .sort((x, y) => SORTS[sort](x) - SORTS[sort](y))
    .map((r) => `${r.a}|${r.b}`), [inView, pick, hot, q, sort]);

  const rows = order.flatMap((k) => byKey.get(k) ?? []);
  const toggle = useCallback((k: string) => setOpen((o) => (o === k ? "" : k)), []);

  const valid = useMemo(() => all.filter(isValid), [all]);
  const count = (f: (r: Row) => boolean) => valid.filter(f).length;
  const c = data?.counts;
  const total: Record<View, number | undefined> = { VALID: c && c.strong + c.recent, "BOTH PERIODS": c?.strong, "MOVE TOGETHER": c?.together, "NEAR MISSES": c?.near, "ALL TESTED": data?.tested };

  if (!data) return (
    <div className="panel">
      <p className="p-head">OPTION PAIRS</p>
      {err ? <p className="neg">{err} <button className="ghost" onClick={reload}>RETRY</button></p>
        : <p className="muted">READING 5 YEARS OF PRICES FOR EVERY OPTION TICKER AND TESTING THE PAIRS. THE FIRST RUN OF THE DAY TAKES LONGEST…</p>}
    </div>
  );

  return (
    <div className="fop">
      <div className="panel">
        <p className="p-head">OPTION PAIRS</p>
        <p className="muted fop-lead">STOCKS WITH LISTED OPTIONS WHOSE PRICES TEND TO MOVE TOGETHER. WHEN ONE RUNS AHEAD, A GAP OPENS. SOME GAPS CLOSE AGAIN, MANY DO NOT.</p>
        <div className="cells">
          {([
            ["VALID PAIRS", String(valid.length), `OF ${data.tested} TESTED`],
            ["BOTH PERIODS", String(data.counts.strong), "THE STRONGEST"],
            ["STRETCHED NOW", String(count((r) => Math.abs(r.mv?.z ?? 0) >= FO.STRETCH_Z)), `Z BEYOND ±${FO.STRETCH_Z}`],
            ["WIDENING", String(count((r) => r.mv?.move === "WIDENING")), "OVER 5 SESSIONS"],
            ["CLOSING", String(count((r) => r.mv?.move === "CLOSING")), "OVER 5 SESSIONS"],
            ["TICKERS READ", `${data.symbols}`, `OF ${data.symbols + data.untested.length}`],
          ] as const).map(([l, v, s]) => <div className="cell" key={l}><div className="lbl">{l}</div><div className="val">{v}</div><div className="sub">{s}</div></div>)}
        </div>
        <p className="faint fop-note">
          <button className={`pill fop-live${live ? " active" : ""}`} aria-pressed={live} onClick={() => setLive(!live)}>LIVE {live ? "ON" : "OFF"}</button>{" "}
          {live && feed.failed ? "LIVE PRICES ARE NOT ANSWERING, TRYING AGAIN" : market ? "MARKET OPEN, PRICES UPDATE EVERY 15 SECONDS" : running ? "MARKET OPEN, FIGURES STILL MOVING" : "MARKET CLOSED"} · LAST TRADE {quotes?.at ?? data.tick ? `${istTime((quotes?.at ?? data.tick)!)} IST` : data.live.sessionDate ?? data.asOf} · PAIRS TESTED ON CLOSES TO {data.asOf}
          {" "}<button className="ghost" onClick={reload} disabled={loading}>{loading ? "UPDATING…" : "UPDATE"}</button>
        </p>
        {err ? <p className="warn">{err} SHOWING THE LAST GOOD ANSWER.</p> : null}
      </div>

      <Sides rows={valid} />

      <div className="panel">
        <div className="pills" role="group" aria-label="Which pairs">
          {VIEWS.map((v) => <button key={v} className={`pill${v === view ? " active" : ""}`} aria-pressed={v === view} onClick={() => setView(v)}>{v}{total[v] === undefined ? "" : ` ${total[v]}`}</button>)}
        </div>
        <div className="fop-tools">
          <input className="box" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="FIND A TICKER" aria-label="Find a ticker" spellCheck={false} />
          <select className="box" value={pick} onChange={(e) => setSector(e.target.value)} aria-label="Sector">{sectors.map((s) => <option key={s} value={s}>{s === "ALL" ? "ALL SECTORS" : s.toUpperCase()}</option>)}</select>
          <select className="box" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort by">{(Object.keys(SORTS) as Sort[]).map((s) => <option key={s}>{s}</option>)}</select>
          <button className={`pill${hot ? " active" : ""}`} aria-pressed={hot} onClick={() => setHot(!hot)}>STRETCHED ONLY</button>
          <ExportButton desk="142" name="Option pairs" build={() => ({
            head: ["A", "B", "SECTOR", "RESULT", "PRICE A", "PRICE B", "DAY A %", "DAY B %", "GAP %", "GAP CHG 1D", "GAP CHG 5D", "GAP CHG 20D", "Z", "MOVE", "HALF-LIFE", "CORR", "P 2Y", "P EARLIER", "Q", "HEDGE"],
            rows: rows.map((r) => [r.la, r.lb, r.sector, tierOf(r), r.mv?.priceA ?? null, r.mv?.priceB ?? null, r.mv?.dayA ?? null, r.mv?.dayB ?? null, r.mv?.gap ?? null, r.mv?.gap1 ?? null, r.mv?.gap5 ?? null, r.mv?.gap20 ?? null, r.mv?.z ?? null, r.mv?.move ?? null, Number.isFinite(r.halfLife) ? r.halfLife : null, r.corr, r.p, r.pOld, r.q, r.beta]),
          })} />
        </div>

        {loading && view === "ALL TESTED" && data.rows.length < data.tested ? <p className="muted">LOADING EVERY TESTED PAIR…</p>
          : !rows.length ? <p className="muted">NO PAIR MATCHES. {hot ? "NOTHING HERE IS STRETCHED RIGHT NOW." : q ? "TRY ALL TESTED TO SEE PAIRS THAT FAILED." : ""}</p> : (
            <>
              <div className="fop-head" aria-hidden="true"><span>PAIR (A / B)</span><span>DAY A</span><span>DAY B</span><span>GAP</span><span>Z</span><span>MOVE</span><span>60 SESSIONS</span></div>
              <ul className="fop-list">{rows.slice(0, shown).map((r) => { const k = `${r.a}|${r.b}`; return <PairRow key={k} r={r} open={open === k} live={live} market={market} toggle={toggle} />; })}</ul>
              {rows.length > shown && <button className="ghost fop-more" onClick={() => setShown(shown + PAGE)}>SHOW {Math.min(PAGE, rows.length - shown)} MORE OF {rows.length}</button>}
            </>
          )}
      </div>

      <div className="panel">
        <p className="p-head">HOW TO READ THIS</p>
        <ul className="fop-help">
          <li>GAP: HOW FAR A SITS ABOVE (+) OR BELOW (-) ITS USUAL LEVEL AGAINST B. Z: THE SAME GAP AGAINST ITS NORMAL SIZE. BEYOND ±{FO.STRETCH_Z} IS RARE.</li>
          <li>VALID: THE GAP PASSED A COINTEGRATION TEST (p UNDER {FO.P_PASS}) ON THE LAST 2 YEARS, DAILY MOVES ARE AT LEAST {FO.MIN_CORR} CORRELATED, AND HALF A GAP CLOSES IN {FO.HL_MIN} TO {FO.HL_MAX} SESSIONS. BOTH PERIODS: IT ALSO PASSED ON THE YEARS BEFORE. A PASS DESCRIBES THE PAST: SEE THE RECORD ABOVE FOR HOW NEW GAPS WENT.</li>
          <li>MOVE TOGETHER: DAILY MOVES AT LEAST {FO.TOGETHER} CORRELATED. THE TWO RISE AND FALL TOGETHER, BUT A GAP BETWEEN THEM MAY STAY OPEN.</li>
          <li>LIVE: PRICES AND GAPS REFRESH WHILE THE MARKET IS OPEN. PAIRS ARE STILL CHOSEN ON SETTLED CLOSES ONLY.</li>
          <li className="warn">TESTING {data.tested} PAIRS FINDS SOME BY LUCK. ONLY {valid.filter((r) => r.q <= 0.1).length} VALID {valid.filter((r) => r.q <= 0.1).length === 1 ? "PAIR STAYS" : "PAIRS STAY"} BELOW q 0.10 ONCE THAT IS ALLOWED FOR. TREAT THE REST AS CANDIDATES.</li>
          <li>TESTED: EVERY PAIR WITHIN A SECTOR, THE INDICES AGAINST EACH OTHER, AND CROSS-SECTOR PAIRS CORRELATED ABOVE {FO.CROSS_CORR}.</li>
          {!!data.untested.length && <li>NOT TESTED: {data.untested.map((u) => `${u.label} (${u.why})`).join(", ")}.</li>}
          {!!data.breaks.length && <li>LEFT OFF THE LIST FOR A ONE-DAY PRICE BREAK, USUALLY A SPLIT OR DEMERGER: {data.breaks.map((b) => `${b.label} ${pct(b.pct, 0)} ON ${b.date}`).join(", ")}.</li>}
          <li>PRICES FROM YAHOO, WHICH CAN RUN BEHIND THE EXCHANGE. WITH LIVE OFF THEY ARE UP TO 10 MINUTES OLD. COSTS, MARGIN AND LOT SIZES ARE NOT INCLUDED. NOT ADVICE.</li>
        </ul>
      </div>
    </div>
  );
}
