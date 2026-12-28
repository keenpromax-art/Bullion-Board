// Browser side of the FRED routes: sends the reader's key and waits out FRED's
// 120-a-minute limit, so a full macro page fills in by itself.

import { fredHeaders } from "./store";

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((done, stop) => {
  const id = setTimeout(done, ms);
  signal?.addEventListener("abort", () => { clearTimeout(id); stop(signal.reason); }, { once: true });
});

export async function fredFetch(url: string, opts: { signal?: AbortSignal; onWait?: (seconds: number) => void } = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { cache: "no-store", headers: fredHeaders(), signal: opts.signal });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    const wait = Number(r.headers.get("retry-after"));
    if (r.status !== 429 || !(wait > 0) || attempt >= 2) throw new Error(j?.error ?? `HTTP ${r.status}`);
    opts.onWait?.(wait);
    await pause((wait + 1) * 1000, opts.signal);
  }
}
