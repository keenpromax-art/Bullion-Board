// What the browser reports back, and the reader's say in it.
// Errors are always sent, without any identifier. Page views and speed are sent
// only after the reader agrees.

import { userStorage } from "@/lib/profiles";

const CONSENT_KEY = "bb.consent.v1";
export const CONSENT_EVENT = "bb:consent";
export type Consent = "yes" | "no" | null;

export function getConsent(): Consent {
  try {
    const v = userStorage.getItem(CONSENT_KEY);
    return v === "yes" || v === "no" ? v : null;
  } catch { return "no"; }
}

export function setConsent(v: "yes" | "no"): void {
  try { userStorage.setItem(CONSENT_KEY, v); } catch { /* storage off: asked again next visit */ }
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

interface Signal { kind: "error" | "view" | "vital" | "api"; name: string; value?: number; stack?: string }

let sent = 0;
export function sendSignal(s: Signal): void {
  if (typeof window === "undefined" || sent >= 40) return; // One page load cannot flood the log.
  if ((s.kind === "view" || s.kind === "vital") && getConsent() !== "yes") return;
  sent++;
  const body = JSON.stringify({ ...s, path: location.pathname });
  try {
    if (!navigator.sendBeacon?.("/api/telemetry", new Blob([body], { type: "application/json" }))) throw new Error("beacon refused");
  } catch {
    void fetch("/api/telemetry", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  }
}

/** Remove everything the app keeps on this device, for every profile. */
export async function deleteLocalData(): Promise<void> {
  // eslint-disable-next-line no-restricted-globals -- every profile goes, not only this one
  for (const s of [localStorage, sessionStorage]) for (const k of Object.keys(s)) if (/^((iss|bb)[.:-]|bbu:|bbprofile\.)/.test(k)) s.removeItem(k);
  if ("caches" in window) await Promise.all((await caches.keys()).filter((k) => /^(bb-|bullion-)/.test(k)).map((k) => caches.delete(k)));
  const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
  await Promise.all(regs.map((r) => r.unregister()));
  await new Promise<void>((done) => {
    const q = indexedDB.deleteDatabase("bb-books");
    q.onsuccess = q.onerror = q.onblocked = () => done();
  });
}
