import { NextRequest, NextResponse } from "next/server";
import { announcements } from "@/lib/nserss";

export const dynamic = "force-dynamic";

// NSE corporate announcements, newest first. ?symbols=A.NS,B.NS narrows to
// those companies; ?limit= caps the rows.
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const want = new Set((sp.get("symbols") ?? "").toUpperCase().split(",").map((s) => s.trim()).filter(Boolean));
  const limit = Math.min(500, Math.max(1, Number(sp.get("limit")) || 200));
  const { rows, oldest, error } = await announcements();
  if (!rows.length && error) return NextResponse.json({ error, rows: [] }, { status: 502 });
  const hit = want.size ? rows.filter((r) => r.symbol && want.has(r.symbol)) : rows;
  return NextResponse.json({ rows: hit.slice(0, limit), total: hit.length, oldest, stale: error });
}
