import { NextRequest, NextResponse } from "next/server";
import { fredSearch } from "@/lib/fred";
import { withFred } from "@/lib/fredRoute";

// Series search: resolves codes like ISM PMI without guessing.
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 80);
  if (!q) return NextResponse.json({ results: [] });
  return withFred(req, 1, async (key) => {
    const results = await fredSearch(q, key);
    return { q, count: results.length, results };
  });
}
