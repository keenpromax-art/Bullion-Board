import { NextRequest, NextResponse } from "next/server";
import { etfs, schemes, searchSchemes } from "@/lib/mfServer";

export const dynamic = "force-dynamic";

// ?q= searches AMFI's scheme list, ?codes= looks schemes up, ?etf=1 lists NSE ETFs.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  try {
    if (p.get("etf")) return NextResponse.json(await etfs());
    const list = await schemes();
    const codes = p.get("codes");
    if (codes) { const want = new Set(codes.split(",").slice(0, 100)); return NextResponse.json({ rows: list.filter((s) => want.has(s.code)) }); }
    return NextResponse.json({ rows: searchSchemes(list, (p.get("q") ?? "").slice(0, 80)), total: list.length });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "AMFI DID NOT ANSWER" }, { status: 502 });
  }
}
