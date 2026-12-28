import { NextRequest, NextResponse } from "next/server";
import { log } from "@/lib/log";
import { isCrossSite, ruleFor, takeToken } from "@/lib/rateLimit";

// One gate in front of every /api route: same-site writes only, a body cap, a
// per-visitor rate limit, a request id and one log line. Query strings are never
// logged, because they can carry tickers and a reader's own key.

const MAX_BODY = 1_000_000;

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const id = crypto.randomUUID();
  const refuse = (status: number, error: string, headers: Record<string, string> = {}) => {
    log("warn", "api_refused", { id, path, method: req.method, status });
    return NextResponse.json({ error }, { status, headers: { "x-request-id": id, "Cache-Control": "no-store", ...headers } });
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    if (isCrossSite(req.headers)) return refuse(403, "REQUESTS FROM OTHER SITES ARE NOT ALLOWED");
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return refuse(413, "REQUEST TOO LARGE");
  }

  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  const t = takeToken(ip, ruleFor(path));
  if (!t.ok) return refuse(429, `TOO MANY REQUESTS. TRY AGAIN IN ${t.retryS}S`, { "Retry-After": String(t.retryS) });

  log("info", "api_request", { id, path, method: req.method });
  const headers = new Headers(req.headers);
  headers.set("x-request-id", id);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("x-request-id", id);
  return res;
}

export const config = { matcher: "/api/:path*" };
