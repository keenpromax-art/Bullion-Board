// Structured logs and error tracking. One JSON object per line, so Vercel's log
// search can filter on `event`, `level` or `path`.
//
// Errors also go to whichever of these is set, and to nothing otherwise:
//   SENTRY_DSN         error tracking, over Sentry's plain HTTP endpoint
//   ALERT_WEBHOOK_URL  a Slack or Discord incoming webhook, for alerts

type Fields = Record<string, unknown>;

const SECRETS = /(sk-[a-z0-9-]{4})[\w-]+|((?:api_?key|fkey|key|token|contact)=)[^&\s"]+|(Bearer\s+)\S+/gi;
export const redact = (s: string): string => s.replace(SECRETS, (_, a, b, c) => `${a ?? b ?? c}[REDACTED]`);

export function log(level: "info" | "warn" | "error", event: string, fields: Fields = {}): void {
  if (level === "info" && process.env.NODE_ENV !== "production") return;
  console[level](redact(JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields })));
}

/** Sentry's DSN is https://<public key>@<host>/<project>. */
export function sentryTarget(dsn: string): { url: string; key: string } | null {
  try {
    const u = new URL(dsn);
    const project = u.pathname.replace(/\//g, "");
    return u.username && project ? { url: `${u.origin}/api/${project}/envelope/`, key: u.username } : null;
  } catch { return null; }
}

const lastSent = new Map<string, number>();
const QUIET_MS = 5 * 60_000;

export async function reportError(where: string, err: unknown, fields: Fields = {}): Promise<void> {
  const message = redact(err instanceof Error ? err.message : String(err)).slice(0, 500);
  const stack = err instanceof Error ? redact(err.stack ?? "").slice(0, 4000) : "";
  log("error", "error", { where, message, stack, ...fields });

  // The same fault repeats fast. One notice per fault per five minutes.
  const sig = `${where}|${message}`, now = Date.now();
  if (now - (lastSent.get(sig) ?? 0) < QUIET_MS) return;
  if (lastSent.size > 500) lastSent.clear();
  lastSent.set(sig, now);

  const jobs: Promise<unknown>[] = [];
  const post = (url: string, headers: Record<string, string>, body: string) =>
    jobs.push(fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(5000) }).catch(() => undefined));

  const sentry = sentryTarget(process.env.SENTRY_DSN ?? "");
  if (sentry) {
    const event_id = crypto.randomUUID().replace(/-/g, "");
    post(sentry.url, {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=bullion-board/1.0, sentry_key=${sentry.key}`,
    }, [
      { event_id, sent_at: new Date().toISOString() },
      { type: "event" },
      {
        event_id, timestamp: now / 1000, platform: "javascript", level: "error",
        environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV, release: process.env.VERCEL_GIT_COMMIT_SHA,
        tags: { where }, extra: { ...fields, stack },
        exception: { values: [{ type: err instanceof Error ? err.name : "Error", value: message }] },
      },
    ].map((x) => JSON.stringify(x)).join("\n"));
  }
  const hook = process.env.ALERT_WEBHOOK_URL;
  if (hook) {
    const text = `Bullion Board error in ${where}: ${message}`;
    post(hook, { "Content-Type": "application/json" }, JSON.stringify(hook.includes("discord.com") ? { content: text } : { text }));
  }
  await Promise.all(jobs);
}
