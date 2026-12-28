import { NextRequest, NextResponse } from "next/server";
import { fetchQuote, pickReplacement, UnknownSymbolError } from "@/lib/yahoo";
import { normalizeTicker } from "@/lib/utils";

const MAX_BATCH = 40;

/** ?symbols=A,B,C: one answer for a whole list. A symbol with no price is left out. */
async function batch(raw: string) {
  const asked = [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX_BATCH);
  const quotes: Record<string, unknown> = {};
  const queue = [...asked];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const r = await one(s);
      if (r.status === 200) quotes[s] = r.body;
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
  if (!Object.keys(quotes).length) return NextResponse.json({ error: "NO QUOTES FOR THAT LIST" }, { status: 502 });
  return NextResponse.json({ quotes });
}

export async function GET(req: NextRequest) {
  const list = req.nextUrl.searchParams.get("symbols");
  if (list) return batch(list);
  const { body, status } = await one(req.nextUrl.searchParams.get("symbol") || "RELIANCE.NS");
  return NextResponse.json(body, { status });
}

async function one(raw: string): Promise<{ body: object; status: number }> {
  const symbol = normalizeTicker(raw);
  try {
    try {
      const q = await fetchQuote(symbol);
      return { body: q, status: 200 };
    } catch (e: unknown) {
      // Typo (APPL) or company name (APPLE) → resolve via Yahoo search.
      if (!(e instanceof UnknownSymbolError)) throw e;
      const { resolved, suggestions } = await pickReplacement(symbol);
      if (!resolved || resolved === symbol) {
        return {
          body: { error: `UNKNOWN TICKER ${symbol} — NO YAHOO TAPE`, code: "UNKNOWN_SYMBOL", symbol, suggestions },
          status: 404,
        };
      }
      const q = await fetchQuote(resolved);
      return { body: { ...q, resolvedFrom: symbol }, status: 200 };
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "quote failed";
    return { body: { error: msg, symbol }, status: 502 };
  }
}
