// Per-visitor request limits for /api/*, applied in src/middleware.ts.
//
// Counts live in the memory of one server instance. That stops a runaway tab or
// a simple script; it is not a shared quota across Vercel instances. For that,
// add a rate-limit rule in the Vercel firewall (docs/OPERATIONS.md).

export interface Rule { name: string; max: number; windowMs: number }

const MIN = 60_000;
const RULES: Array<[RegExp, Rule]> = [
  [/^\/api\/universe\/refresh$/, { name: "refresh", max: 3, windowMs: 60 * MIN }],
  [/^\/api\/ai\/testkey$/, { name: "testkey", max: 10, windowMs: MIN }],
  [/^\/api\/ai\/(chat|chart)$/, { name: "ai", max: 20, windowMs: MIN }],
  [/^\/api\/article$/, { name: "article", max: 30, windowMs: MIN }],
  [/^\/api\/telemetry$/, { name: "telemetry", max: 60, windowMs: MIN }],
];
// Monitors and watchlists poll one symbol per request, so this is generous.
const DEFAULT: Rule = { name: "api", max: 600, windowMs: MIN };

export const ruleFor = (path: string): Rule => RULES.find(([re]) => re.test(path))?.[1] ?? DEFAULT;

const hits = new Map<string, { n: number; reset: number }>();

export function takeToken(ip: string, rule: Rule, now = Date.now()): { ok: boolean; left: number; retryS: number } {
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  const key = `${rule.name}|${ip}`;
  let h = hits.get(key);
  if (!h || h.reset <= now) hits.set(key, (h = { n: 0, reset: now + rule.windowMs }));
  h.n++;
  return { ok: h.n <= rule.max, left: Math.max(0, rule.max - h.n), retryS: Math.ceil((h.reset - now) / 1000) };
}

/** True when a browser says another website sent this request. */
export function isCrossSite(h: { get(name: string): string | null }): boolean {
  const site = h.get("sec-fetch-site");
  if (site) return site === "cross-site";
  const origin = h.get("origin");
  if (!origin) return false; // Not a browser: no visitor session to abuse.
  try { return new URL(origin).host !== h.get("host"); } catch { return true; }
}
