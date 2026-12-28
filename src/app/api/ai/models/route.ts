import { NextResponse } from "next/server";
import { freeCatalogue } from "@/lib/aiServer";

// The model picker's list, read live because OpenRouter retires free models every
// few weeks. On failure the picker falls back to FALLBACK_MODELS.

export const revalidate = 21600;

export async function GET() {
  try {
    const models = await freeCatalogue();
    return NextResponse.json({ ok: true, count: models.length, models, fetchedAt: new Date().toISOString(), refreshHours: 6 });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: `MODEL CATALOGUE UNAVAILABLE — ${e instanceof Error ? e.message : "unknown"}`, models: [] });
  }
}
