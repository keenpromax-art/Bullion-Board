// NSE session helper — TypeScript port of NseCore's cookie dance,
// rate limiter, and 401-refresh logic. Server-side only.

import { inflateRawSync } from "zlib";

const NSE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36";

let cookies = "";
let lastFetch = 0;

async function throttle() {
  const wait = 800 - (Date.now() - lastFetch);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastFetch = Date.now();
}

function mergeCookies(res: Response) {
  const h = res.headers as any;
  const raw: string[] =
    typeof h.getSetCookie === "function"
      ? h.getSetCookie()
      : (res.headers.get("set-cookie") ?? "").split(/,(?=[^;,]+=[^;,]+;)/);
  const jar = new Map<string, string>();
  for (const c of cookies.split("; ").filter(Boolean)) {
    const i = c.indexOf("=");
    if (i > 0) jar.set(c.slice(0, i), c.slice(i + 1));
  }
  for (const c of raw.map((x) => x.split(";")[0]).filter(Boolean)) {
    const i = c.indexOf("=");
    if (i > 0) jar.set(c.slice(0, i), c.slice(i + 1));
  }
  cookies = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function nseHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "user-agent": NSE_UA,
    "accept-language": "en,gu;q=0.9,hi;q=0.8",
    accept: "*/*",
    ...(cookies ? { cookie: cookies } : {}),
    ...(extra || {}),
  };
}

export async function nseRefresh(): Promise<void> {
  const r = await fetch("https://www.nseindia.com/option-chain", {
    headers: nseHeaders(),
    signal: AbortSignal.timeout(12000),
  });
  mergeCookies(r);
  if (!r.ok && r.status !== 200) throw new Error(`nse home ${r.status}`);
}

export async function nseGet(url: string, extraHeaders?: Record<string, string>): Promise<Response> {
  await throttle();
  let r = await fetch(url, {
    headers: nseHeaders(extraHeaders),
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 401) {
    await nseRefresh();
    await throttle();
    r = await fetch(url, {
      headers: nseHeaders(extraHeaders),
      signal: AbortSignal.timeout(15000),
    });
  }
  return r;
}

// The XBRL archive at nsearchives.nseindia.com sits behind a different
// referer than the api host and occasionally answers 403 without one.
export function nseArchiveHeaders(): Record<string, string> {
  return {
    referer: "https://www.nseindia.com/companies-listing/corporate-integrated-filing",
    origin: "https://www.nseindia.com",
    accept: "*/*",
  };
}

/** One day's official price file, or null when NSE has none (a holiday, or not out yet). */
export async function nseBhavcopy(segment: "CM" | "FO", date: string): Promise<string | null> {
  const url = `https://nsearchives.nseindia.com/content/${segment.toLowerCase()}/BhavCopy_NSE_${segment}_0_0_0_${date.replace(/-/g, "")}_F_0000.csv.zip`;
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", ...nseArchiveHeaders() }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`NSE ARCHIVE ANSWERED ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length < 30 || b.readUInt32LE(0) !== 0x04034b50) throw new Error("NSE SENT SOMETHING OTHER THAN A ZIP FILE");
  const size = b.readUInt32LE(18), from = 30 + b.readUInt16LE(26) + b.readUInt16LE(28);
  return inflateRawSync(size ? b.subarray(from, from + size) : b.subarray(from)).toString("utf8");
}
