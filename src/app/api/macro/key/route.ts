import { NextRequest } from "next/server";
import { fredMeta } from "@/lib/fred";
import { withFred } from "@/lib/fredRoute";

// Asks FRED whether it accepts the reader's key.
export async function GET(req: NextRequest) {
  return withFred(req, 1, async (key) => { await fredMeta("GDP", key); return { ok: true }; });
}
