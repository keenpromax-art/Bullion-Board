import { NextResponse } from "next/server";
import { screenSnapshot } from "@/lib/nsescreen";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Every NSE equity with the screener's columns. The first call of the first
// run builds the snapshot, which takes about a minute.
export async function GET() {
  try {
    const { snap, refreshing } = await screenSnapshot();
    return NextResponse.json({ ...snap, refreshing });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "SCREENER BUILD FAILED" }, { status: 502 });
  }
}
