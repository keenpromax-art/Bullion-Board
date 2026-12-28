"use client";

// Error reports, page views, page speed and the consent notice. Mounted once in
// the root layout.

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { CONSENT_EVENT, deleteLocalData, getConsent, sendSignal, setConsent, type Consent } from "@/lib/signals";

const VERCEL_STATS = process.env.NEXT_PUBLIC_VERCEL_ANALYTICS === "1";
const reportVital = (m: { name: string; value: number }) => sendSignal({ kind: "vital", name: m.name, value: Math.round(m.value * 1000) / 1000 });

function useConsent(): [Consent, boolean] {
  const [state, setState] = useState<[Consent, boolean]>([null, false]);
  useEffect(() => {
    const read = () => setState([getConsent(), true]);
    read();
    window.addEventListener(CONSENT_EVENT, read);
    return () => window.removeEventListener(CONSENT_EVENT, read);
  }, []);
  return state;
}

export default function SiteSignals() {
  const path = usePathname();
  const [consent, ready] = useConsent();
  useReportWebVitals(reportVital);

  useEffect(() => {
    const onError = (e: ErrorEvent) => sendSignal({ kind: "error", name: e.message, stack: e.error?.stack });
    const onReject = (e: PromiseRejectionEvent) => {
      if (e.reason?.name !== "AbortError") sendSignal({ kind: "error", name: String(e.reason?.message ?? e.reason), stack: e.reason?.stack });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onReject);
    return () => { window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onReject); };
  }, []);

  useEffect(() => { if (consent === "yes") sendSignal({ kind: "view", name: path }); }, [path, consent]);

  // Vercel's own dashboards, served from this site's address, after consent only.
  useEffect(() => {
    if (!VERCEL_STATS || consent !== "yes") return;
    for (const src of ["/_vercel/insights/script.js", "/_vercel/speed-insights/script.js"]) {
      if (document.querySelector(`script[src="${src}"]`)) continue;
      const s = document.createElement("script");
      s.src = src; s.defer = true;
      document.head.appendChild(s);
    }
  }, [consent]);

  if (!ready || consent !== null) return null;
  return (
    <section className="consent" aria-label="Privacy choice">
      <p>MAY WE COUNT PAGE VIEWS AND LOADING SPEED? NO ADS, NO TRACKING COOKIES. <a href="/privacy">PRIVACY</a></p>
      <button className="ghost" onClick={() => setConsent("no")}>NO THANKS</button>
      <button className="ghost" onClick={() => setConsent("yes")}>ALLOW</button>
    </section>
  );
}

/** Settings panel: change the choice above, or wipe this device. */
export function PrivacyControls() {
  const [consent] = useConsent();
  const [arm, setArm] = useState(false);
  const [msg, setMsg] = useState("");
  async function wipe() {
    setMsg("DELETING…");
    try { await deleteLocalData(); window.location.href = "/"; } catch { setMsg("COULD NOT DELETE EVERYTHING. CLEAR THIS SITE'S DATA IN YOUR BROWSER SETTINGS."); }
  }
  return (
    <div className="panel" id="delete">
      <p className="p-head">Privacy — your choice and your data</p>
      <div className="toolbar">
        <span className="muted" style={{ fontSize: 12 }}>PAGE VIEWS AND SPEED</span>
        <button className="ghost" aria-pressed={consent === "yes"} style={consent === "yes" ? { borderColor: "var(--amber)", color: "var(--amber)" } : undefined} onClick={() => setConsent("yes")}>ALLOW</button>
        <button className="ghost" aria-pressed={consent === "no"} style={consent === "no" ? { borderColor: "var(--amber)", color: "var(--amber)" } : undefined} onClick={() => setConsent("no")}>NO THANKS</button>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        THERE IS NO ACCOUNT. THIS DELETES EVERY PROFILE ON THIS DEVICE. WATCHLISTS, PORTFOLIOS, NOTES, CHATS, BOOKS AND KEYS EXIST ONLY IN THIS BROWSER. DELETING THEM CANNOT BE UNDONE, SO EXPORT A BACKUP FIRST IF YOU WANT ONE.
      </p>
      <div className="toolbar">
        {arm ? (
          <>
            <button className="btn" onClick={wipe}>YES, DELETE EVERYTHING</button>
            <button className="ghost" onClick={() => setArm(false)}>KEEP MY DATA</button>
          </>
        ) : <button className="ghost" onClick={() => setArm(true)}>DELETE EVERYTHING ON THIS DEVICE</button>}
        <span role="status" className="muted">{msg}</span>
        <span style={{ marginLeft: "auto", fontSize: 12 }}><a href="/privacy">PRIVACY</a> · <a href="/terms">TERMS</a> · <a href="/about">ABOUT</a></span>
      </div>
    </div>
  );
}
