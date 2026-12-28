import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// Fetch a reader-supplied address without letting it reach this machine or its
// private network. Every hop is checked, because a public page can redirect to
// a private address.

export function privateIp(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(v) === 6) {
    const m = v.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return privateIp(m[1]);
    // Only 2000::/3 is public. That also refuses ::1, fe80::, fc00:: and ::ffff:7f00:1.
    return !/^[23][0-9a-f]{3}:/.test(v) || v.startsWith("2002:") || v.startsWith("2001:0:") || v.startsWith("2001::");
  }
  const [a, b] = v.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
}

export async function assertPublic(u: URL): Promise<void> {
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || (u.port && !["80", "443"].includes(u.port))) throw new Error("url not allowed");
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((x) => x.address);
  if (!ips.length || ips.some(privateIp)) throw new Error("url not allowed");
}

export async function fetchPublic(url: string, init: RequestInit): Promise<Response> {
  let u = new URL(url);
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(u);
    const r = await fetch(u, { ...init, redirect: "manual" });
    const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (!to) return r;
    u = new URL(to, u);
  }
  throw new Error("too many redirects");
}

/** Read a body as text, giving up once it passes `max` bytes. */
export async function readCapped(r: Response, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = r.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > max) { await reader.cancel(); throw new Error("page too large"); }
    chunks.push(value);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
}
