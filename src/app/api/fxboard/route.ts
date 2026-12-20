import { NextResponse } from "next/server";
import { rbiReferenceRates } from "@/lib/fi/rbi";
import { FX_ITEMS, seriesStats, type FxPayload, type FxRow } from "@/lib/fxboard";
import { fetchHistory } from "@/lib/yahoo";

export const dynamic = "force-dynamic";

// Every instrument on the FX and commodities board, beside RBI's reference rate.
export async function GET() {
  const missing: string[] = [];
  const queue = [...FX_ITEMS], got = new Map<string, FxRow>();
  const worker = async () => {
    for (let it = queue.shift(); it; it = queue.shift()) {
      try {
        const s = seriesStats(await fetchHistory(it.symbol, "2y", "1d"));
        if (s) got.set(it.symbol, { symbol: it.symbol, ...s }); else missing.push(it.symbol);
      } catch { missing.push(it.symbol); }
    }
  };
  const [rbi] = await Promise.all([rbiReferenceRates().catch(() => null), ...Array.from({ length: 6 }, worker)]);
  if (!got.size && !rbi) return NextResponse.json({ error: "NEITHER YAHOO NOR RBI ANSWERED" }, { status: 502 });
  const rows = FX_ITEMS.flatMap((i) => got.get(i.symbol) ?? []);
  return NextResponse.json({ rows, missing, rbi, at: new Date().toISOString() } satisfies FxPayload);
}
