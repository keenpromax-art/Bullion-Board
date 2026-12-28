import { NextRequest, NextResponse } from "next/server";
import { log, reportError } from "@/lib/log";

// Browser reports: errors always, page views and speed only after the reader
// agrees (src/components/SiteSignals.tsx). No identifier, no query string.

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const kind = b?.kind;
  const path = text(b?.path, 200).split(/[?#]/)[0];
  const name = text(b?.name, 300);
  if (!b || !name || !["error", "view", "vital", "api"].includes(String(kind))) return NextResponse.json({ error: "BAD REPORT" }, { status: 400 });
  if (kind === "error") {
    const e = new Error(name);
    e.stack = text(b.stack, 4000);
    await reportError("browser", e, { path });
  } else {
    log(kind === "api" ? "warn" : "info", `browser_${kind}`, { name, path, value: typeof b.value === "number" && isFinite(b.value) ? b.value : null });
  }
  return new NextResponse(null, { status: 204 });
}
