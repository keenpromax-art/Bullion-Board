import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { redact, sentryTarget } from "@/lib/log";
import { isCrossSite, ruleFor, takeToken } from "@/lib/rateLimit";
import { assertPublic, fetchPublic, privateIp } from "@/lib/safeFetch";

const call = (url: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
  middleware(new NextRequest(`https://bullion.test${url}`, init));

describe("rate limits", () => {
  it("stops a visitor at the limit and lets them back in after the window", () => {
    const rule = { name: "t", max: 2, windowMs: 1000 };
    expect([0, 1, 2].map((t) => takeToken("1.1.1.1", rule, t).ok)).toEqual([true, true, false]);
    expect(takeToken("2.2.2.2", rule, 3).ok).toBe(true);
    expect(takeToken("1.1.1.1", rule, 1001).ok).toBe(true);
  });
  it("is strictest where a call costs most", () => {
    expect(ruleFor("/api/ai/chat").max).toBeLessThan(ruleFor("/api/quote").max);
    expect(ruleFor("/api/universe/refresh").max).toBeLessThan(ruleFor("/api/ai/chat").max);
  });
  it("answers 429 with a wait time", () => {
    const go = () => call("/api/ai/testkey", { headers: { "x-real-ip": "9.9.9.9" } });
    for (let i = 0; i < 10; i++) expect(go().status).toBe(200);
    const r = go();
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("requests from other sites", () => {
  it("refuses a cross-site write and allows our own", () => {
    expect(call("/api/ai/chat", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }).status).toBe(403);
    expect(call("/api/ai/chat", { method: "POST", headers: { "sec-fetch-site": "same-origin" } }).status).toBe(200);
  });
  it("falls back to Origin for older browsers", () => {
    const h = (o: string) => new Headers({ origin: o, host: "bullion.test" });
    expect(isCrossSite(h("https://evil.example"))).toBe(true);
    expect(isCrossSite(h("null"))).toBe(true);
    expect(isCrossSite(h("https://bullion.test"))).toBe(false);
  });
  it("refuses an oversized body", () => {
    expect(call("/api/ai/chat", { method: "POST", headers: { "content-length": "2000000" } }).status).toBe(413);
  });
});

describe("reader-supplied addresses", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1"])("treats %s as private", (ip) => {
    expect(privateIp(ip)).toBe(true);
  });
  it.each(["8.8.8.8", "172.32.0.1", "2606:4700::1111"])("treats %s as public", (ip) => expect(privateIp(ip)).toBe(false));
  it.each(["http://localhost/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "file:///etc/passwd", "http://user:pw@8.8.8.8/", "http://8.8.8.8:6379/"])("refuses %s", async (u) => {
    await expect(assertPublic(new URL(u))).rejects.toThrow();
  });
  it("refuses a public page that redirects to a private address", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } })));
    await expect(fetchPublic("http://8.8.8.8/", {})).rejects.toThrow("not allowed");
    vi.unstubAllGlobals();
  });
});

describe("logs", () => {
  it("never carry a key", () => {
    const line = redact('{"a":"sk-or-v1-abcdef0123456789","u":"/x?fkey=abc123&api_key=zzz","h":"Bearer tok.en"}');
    for (const s of ["abcdef0123456789", "abc123", "zzz", "tok.en"]) expect(line).not.toContain(s);
  });
  it("reads a Sentry address", () => {
    expect(sentryTarget("https://pub@o1.ingest.sentry.io/42")).toEqual({ url: "https://o1.ingest.sentry.io/api/42/envelope/", key: "pub" });
    expect(sentryTarget("")).toBeNull();
  });
});

// A new write route must be reviewed before it is added here.
it("only the reviewed routes accept writes", () => {
  const root = path.resolve("src/app/api");
  const writes = (fs.readdirSync(root, { recursive: true }) as string[])
    .filter((f) => f.endsWith("route.ts") && /export (async )?(function|const) (POST|PUT|PATCH|DELETE)/.test(fs.readFileSync(path.join(root, f), "utf8")))
    .map((f) => path.dirname(f).replace(/\\/g, "/")).sort();
  expect(writes).toEqual(["ai/chart", "ai/chat", "ai/testkey", "fi/[desk]", "telemetry", "universe/refresh"]);
});
