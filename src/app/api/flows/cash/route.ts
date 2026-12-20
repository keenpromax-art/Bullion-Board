import { NextResponse } from "next/server";
import { cashFlows } from "@/lib/flowsServer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json(await cashFlows());
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "SOURCE DID NOT ANSWER" }, { status: 502 });
  }
}
