"use client";

// One dispatcher for the desks added after Fixed Income, so the deep-link page
// and the workspace panel can never render different versions of one.

import { useEffect, useState } from "react";
import AlertsDesk from "@/components/AlertsDesk";
import CalendarDesk from "@/components/CalendarDesk";
import FlowDesk from "@/components/FlowDesk";
import FundDesk from "@/components/FundDesk";
import FxDesk from "@/components/FxDesk";
import MonitorDesk from "@/components/MonitorDesk";
import NseScreenDesk from "@/components/NseScreenDesk";
import PortfolioDesk from "@/components/PortfolioDesk";
import RiskDesk from "@/components/RiskDesk";
import SourcesDesk from "@/components/SourcesDesk";
import TearsheetDesk from "@/components/TearsheetDesk";
import { CommandBar, StatusBar } from "@/components/TerminalChrome";
import { store } from "@/lib/store";
import { funcCode } from "@/lib/terminal";
import { normalizeTicker } from "@/lib/utils";
import { DEFAULT_TICKER } from "@/lib/watchlist";

export interface BoardProps { symbol: string; onOpen?: (funcId: string, symbol: string) => void }

const DESKS: Record<string, (p: BoardProps) => JSX.Element> = {
  "101": PortfolioDesk,
  "102": AlertsDesk,
  "133": CalendarDesk,
  "134": TearsheetDesk,
  "135": NseScreenDesk,
  "136": RiskDesk,
  "137": MonitorDesk,
  "138": FxDesk,
  "139": FundDesk,
  "140": FlowDesk,
  "141": SourcesDesk,
};

export const BOARD_IDS = new Set(Object.keys(DESKS));

export default function BoardDesk({ id, ...p }: BoardProps & { id: string }) {
  const Desk = DESKS[id];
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
