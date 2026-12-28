import { NextResponse } from "next/server";
import { DEFAULT_MODEL } from "@/lib/ai";

// Key status WITHOUT leaking the key. The Config page uses this to show
// whether a server default is active; visitors can still override per-browser.
export async function GET() {
  return NextResponse.json({
    hasServerKey: !!process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL || DEFAULT_MODEL,
  });
}
