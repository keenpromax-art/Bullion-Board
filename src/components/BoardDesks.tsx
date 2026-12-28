"use client";

// One dispatcher for the desks added after Fixed Income, so the deep-link page
// and the workspace panel can never render different versions of one.

import { useEffect, useState } from "react";
import { lazyDesk } from "@/components/lazyDesk";
import { CommandBar, StatusBar } from "@/components/TerminalChrome";
import type { BOARD_DESKS } from "@/lib/modules";
import { store } from "@/lib/store";
import { funcCode } from "@/lib/terminal";
import { normalizeTicker } from "@/lib/utils";
import { DEFAULT_TICKER } from "@/lib/watchlist";

export interface BoardProps { symbol: string; onOpen?: (funcId: string, symbol: string) => void }

const DESKS: Record<(typeof BOARD_DESKS)[number], React.ComponentType<BoardProps>> = {
  "101": lazyDesk<BoardProps>(() => import("@/components/PortfolioDesk").then((m) => m.default)),
  "102": lazyDesk<BoardProps>(() => import("@/components/AlertsDesk").then((m) => m.default)),
  "133": lazyDesk<BoardProps>(() => import("@/components/CalendarDesk").then((m) => m.default)),
  "134": lazyDesk<BoardProps>(() => import("@/components/TearsheetDesk").then((m) => m.default)),
  "135": lazyDesk<BoardProps>(() => import("@/components/NseScreenDesk").then((m) => m.default)),
  "136": lazyDesk<BoardProps>(() => import("@/components/RiskDesk").then((m) => m.default)),
  "137": lazyDesk<BoardProps>(() => import("@/components/MonitorDesk").then((m) => m.default)),
  "138": lazyDesk<BoardProps>(() => import("@/components/FxDesk").then((m) => m.default)),
  "139": lazyDesk<BoardProps>(() => import("@/components/FundDesk").then((m) => m.default)),
  "140": lazyDesk<BoardProps>(() => import("@/components/FlowDesk").then((m) => m.default)),
  "141": lazyDesk<BoardProps>(() => import("@/components/SourcesDesk").then((m) => m.default)),
  "142": lazyDesk<BoardProps>(() => import("@/components/FoPairsDesk").then((m) => m.default)),
};

export default function BoardDesk({ id, ...p }: BoardProps & { id: string }) {
  const Desk = DESKS[id as keyof typeof DESKS];
  return Desk ? <Desk {...p} /> : null;
}

/** Own-route version (/portfolio, /alerts): same desk under the page chrome. */
export function BoardPage({ id }: { id: string }) {
  const [symbol, setSymbol] = useState(DEFAULT_TICKER);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("symbol");
    setSymbol(q ? normalizeTicker(q) : store.getTicker());
  }, []);
  return (
    <>
      <CommandBar ticker={symbol} funcId={funcCode(id)} onTicker={(t) => { store.setTicker(t); setSymbol(t); }} />
      <main className="container grid"><BoardDesk id={id} symbol={symbol} /></main>
      <StatusBar extra={funcCode(id)} />
    </>
  );
}
