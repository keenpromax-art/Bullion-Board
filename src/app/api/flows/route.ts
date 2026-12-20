import { NextResponse } from "next/server";
import { flowBoard } from "@/lib/flowsServer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json(await flowBoard());
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "SOURCE DID NOT ANSWER" }, { status: 502 });
  }
}
