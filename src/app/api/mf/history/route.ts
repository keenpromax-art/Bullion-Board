import { NextRequest, NextResponse } from "next/server";
import { navHistory, schemes } from "@/lib/mfServer";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const years = Math.min(15, Math.max(1, Number(req.nextUrl.searchParams.get("years")) || 5));
  if (!/^\d{5,6}$/.test(code)) return NextResponse.json({ error: "AN AMFI SCHEME CODE IS 5 OR 6 DIGITS" }, { status: 400 });
  try {
    const [h, all] = await Promise.all([navHistory(code, years), schemes().catch(() => [])]);
    return NextResponse.json({ ...h, scheme: all.find((s) => s.code === code) ?? null });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "AMFI DID NOT ANSWER" }, { status: 502 });
  }
}
