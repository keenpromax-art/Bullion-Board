"use client";

// AI (spec §S6) — full-screen chat. Sessions live in `iss.ai.sessions` (shared
// with the desktop AI panel), the context chip reflects the market right now,
// and every prompt carries NO_INVENT.

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { useApi } from "../lib/quotes";
import type { BreadthRow, MarketRow } from "../lib/types";
import { chg, istStamp } from "../lib/format";
import { Badge, ErrorState, Note, Skeleton } from "../ui/Pills";
import AIChatPanel from "../ui/AIChatPanel";

interface BreadthResp {
  adv: number;
  dec: number;
  count: number;
  universe: number;
  pctAbove20: number;
  top: BreadthRow[];
  bottom: BreadthRow[];
}

const WATCH = ["^NSEI", "^NSEBANK", "^BSESN"];

export default function AIScreen() {
  const params = useSearchParams();
  const initial = params.get("q") ?? undefined;

  const market = useApi<{ rows: MarketRow[] }>("/api/market");
  const breadth = useApi<BreadthResp>("/api/breadth");

  const context = useMemo(() => {
    const rows = market.data?.rows ?? [];
    const pick = (s: string) => rows.find((r) => r.sym === s);
    const line = WATCH.map((s) => {
      const r = pick(s);
      return r && isFinite(r.price) ? `${r.label} ${r.price.toFixed(0)} (${r.chgPct.toFixed(2)}%)` : `${s} GAP`;
    }).join(" · ");
    const b = breadth.data;
    const movers = [...(b?.top ?? []), ...(b?.bottom ?? [])].slice(0, 3)
      .map((m) => `${m.symbol.replace(/\.(NS|BO)$/, "")} ${chg(m.dayChgPct)}`)
      .join(", ");
    return [
      line || "INDICES: DATA GAP",
      b ? `BREADTH ${b.adv}/${b.dec} · ${b.pctAbove20}% ABOVE 20D (${b.count}/${b.universe} SCANNED)` : "BREADTH: DATA GAP",
      movers ? `MOVERS: ${movers}` : "MOVERS: DATA GAP",
      `AS OF ${istStamp()}`,
    ].join(" · ");
  }, [market.data, breadth.data]);

  return (
    <div>
      <div className="dx-toolbar">
        <span className="dx-meta">LIVE MARKET CONTEXT{market.loading && breadth.loading ? " · LOADING" : ""}</span>
        <button className="dx-btn dx-ghost" onClick={() => { market.refresh(); breadth.refresh(); }}>⟳ REFRESH</button>
      </div>
      {market.error && !market.data && breadth.error && !breadth.data ? (
        <ErrorState what="CONTEXT TAPE" retry={() => { market.refresh(); breadth.refresh(); }} />
      ) : null}

      <AIChatPanel
        context={context}
        desk="AI HOME"
        symbol={null}
        initialQuery={initial}
        placeholder="ASK ABOUT THE MARKET, A DESK, OR A STRATEGY…"
        sessionTitle="AI HOME"
      />

      <Note>THE AI ANSWERS ONLY FROM THE CONTEXT ABOVE AND CALLS A MISSING NUMBER A GAP. NOT INVESTMENT ADVICE.</Note>
    </div>
  );
}
