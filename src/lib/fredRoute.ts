import { NextRequest, NextResponse } from "next/server";
import { FRED_KEY_NEEDED, FredRefusal, reserveFred } from "./fred";

const headers = { "Cache-Control": "private, no-store" };

/** Runs a FRED route with the reader's own key, booking its calls first.
 *  A refusal answers 401 or 429, and no answer may be kept by a browser or CDN. */
export async function withFred(req: NextRequest, calls: number, run: (key: string) => Promise<object>): Promise<NextResponse> {
  const key = (req.headers.get("x-fred-key") ?? "").trim();
  if (!key) return NextResponse.json({ error: FRED_KEY_NEEDED }, { status: 401, headers });
  try {
    reserveFred(key, calls);
    return NextResponse.json(await run(key), { headers });
  } catch (e: unknown) {
    if (e instanceof FredRefusal) {
      return NextResponse.json({ error: e.message }, {
        status: e.status, headers: { ...headers, ...(e.retryS ? { "Retry-After": String(e.retryS) } : {}) },
      });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "FRED DID NOT ANSWER" }, { status: 502, headers });
  }
}

/** One failed series leaves a gap; a refused key or a full minute stops the request. */
export function orGap<T>(gap: T) {
  return (e: unknown): T => {
    if (e instanceof FredRefusal) throw e;
    return gap;
  };
}
