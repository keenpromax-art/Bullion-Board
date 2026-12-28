import { NextRequest, NextResponse } from "next/server";
import { fetchQuote } from "@/lib/yahoo";

export const dynamic = "force-dynamic";

// For uptime monitors. Plain: is the app answering? `?deep=1`: is the main price
// feed answering too? A dead feed is 503, so a monitor can alert on it.
export async function GET(req: NextRequest) {
  const base = { version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, env: process.env.VERCEL_ENV ?? "local", time: new Date().toISOString() };
  const headers = { "Cache-Control": "no-store" };
  if (req.nextUrl.searchParams.get("deep") !== "1") return NextResponse.json({ ok: true, ...base }, { headers });
  const feed = await fetchQuote("^NSEI").then((q) => q.regularMarketPrice > 0, () => false);
  return NextResponse.json({ ok: feed, feeds: { yahoo: feed }, ...base }, { status: feed ? 200 : 503, headers });
}
