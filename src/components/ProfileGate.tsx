"use client";

// "Who is using this?" Shown before anything else when this device has more than
// one profile, or a PIN. The app is taken down before the first paint and stays
// down until someone is chosen, so its screens and alerts do not run behind it. The rules live in lib/profiles.ts.

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  addProfile, deleteProfile, lockProfiles, markOpen, MAX_PROFILES, mustAsk, NAME_MAX, openProfile, profileId,
  readRegistry, REG_KEY, tryPin, type Profile, type Registry,
} from "@/lib/profiles";

const TAB_WAIT_MS = 200;

/** Close the app for this person and ask who is next, in every tab. */
export function switchProfile(): void {
  lockProfiles();
  window.location.reload();
}

const initials = (name: string) => name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();

export default function ProfileGate({ children }: { children: ReactNode }) {
  const [asking, setAsking] = useState(false);
  const [ready, setReady] = useState(false); // the open tabs had their chance to answer

  const theme = useRef<string | undefined>(undefined);

  // Before paint, so the last person's screen never flashes. The boot script in
  // app/layout.tsx has already hidden the page by now.
  useLayoutEffect(() => {
    theme.current = document.documentElement.dataset.theme;
    if (mustAsk()) setAsking(true);
    else delete document.documentElement.dataset.locked;
  }, []);

  // The app resets the theme to its default as it is taken down. Put it back.
  useEffect(() => { if (asking && theme.current) document.documentElement.dataset.theme = theme.current; }, [asking]);

  useEffect(() => {
    // Another tab locked the app or changed person: this one starts again.
    const check = () => {
      const r = readRegistry();
      if (r.active !== profileId() || (r.locked && !asking)) window.location.reload();
      else if (asking && !mustAsk(r)) release();
    };
    const onStorage = (e: StorageEvent) => { if (e.key === REG_KEY || e.key === null) check(); };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) check(); };
    // A second tab does not ask again while the same person has one open.
    const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("bb-profile");
    const release = () => { delete document.documentElement.dataset.locked; setAsking(false); };
    if (tabs) {
      tabs.onmessage = (e: MessageEvent<{ ask?: true; open?: string }>) => {
        if (e.data.ask && !asking && !mustAsk()) tabs.postMessage({ open: profileId() });
        else if (asking && e.data.open !== undefined && e.data.open === profileId() && !readRegistry().locked) {
          markOpen(profileId());
          release();
        }
      };
      tabs.postMessage(asking ? { ask: true } : { open: profileId() });
    }
    const t = asking ? setTimeout(() => setReady(true), TAB_WAIT_MS) : undefined;
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    return () => {
      clearTimeout(t);
      tabs?.close();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
    };
  }, [asking]);

  if (!asking) return <>{children}</>;
  return ready ? <Picker onOpen={(id) => {
    if (openProfile(id)) return window.location.reload();
    delete document.documentElement.dataset.locked;
    setAsking(false);
  }} /> : null;
}

function Picker({ onOpen }: { onOpen: (id: string) => void }) {
  const [reg, setReg] = useState<Registry>(readRegistry);
  const [who, setWho] = useState<Profile | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <main className="pf-gate">
      <div className="pf-card">
        <p className="pf-brand">◈ BULLION BOARD</p>
        <h1 className="pf-title">{who ? who.name : adding ? "NEW PROFILE" : "WHO IS USING IT?"}</h1>
        {who ? (
          <PinEntry profile={who} onOpen={() => onOpen(who.id)} onBack={() => { setWho(null); setReg(readRegistry()); }} />
        ) : adding ? (
          <NewProfile onAdded={onOpen} onCancel={() => setAdding(false)} />
        ) : (
          <div className="pf-list">
            {reg.list.map((p) => (
              <button key={p.id} type="button" className="pf-who" onClick={() => (p.pin ? setWho(p) : onOpen(p.id))}>
                <span className="pf-badge" aria-hidden>{initials(p.name)}</span>
                <span className="pf-name">{p.name}</span>
                {p.pin && <span className="pf-tag">PIN</span>}
              </button>
            ))}
            {reg.list.length < MAX_PROFILES && (
              <button type="button" className="pf-who pf-new" onClick={() => setAdding(true)}>
                <span className="pf-badge" aria-hidden>+</span>
                <span className="pf-name">NEW PROFILE</span>
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

function PinEntry({ profile, onOpen, onBack }: { profile: Profile; onOpen: () => void; onBack: () => void }) {
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [typed, setTyped] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const why = await tryPin(profile.id, pin);
      if (!why) return onOpen();
      setMsg(why);
    } catch { setMsg("THIS PAGE CANNOT CHECK A PIN. OPEN IT OVER HTTPS"); }
    setPin("");
    setBusy(false);
  }

  if (forgot) return (
    <form className="pf-form" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      await deleteProfile(profile.id);
      window.location.reload();
    }}>
      <p className="pf-note">A PIN CANNOT BE RECOVERED. YOU CAN DELETE THIS PROFILE AND EVERYTHING IT SAVED. THAT CANNOT BE UNDONE.</p>
      <label className="pf-label">TYPE “{profile.name}” TO DELETE IT
        <input className="box" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />
      </label>
      <button className="btn" type="submit" disabled={busy || typed.trim() !== profile.name}>DELETE THIS PROFILE</button>
      <button className="ghost" type="button" onClick={() => setForgot(false)}>BACK</button>
    </form>
  );

  return (
    <form className="pf-form" onSubmit={submit}>
      <label className="pf-label">PIN
        <input className="box pf-pin" type="password" inputMode="numeric" maxLength={8} autoComplete="off" autoFocus
          value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, "")); setMsg(""); }} />
      </label>
      <p className="pf-msg" role="alert">{msg}</p>
      <button className="btn" type="submit" disabled={busy || !pin}>OPEN</button>
      <button className="ghost" type="button" onClick={onBack}>BACK</button>
      <button className="pf-link" type="button" onClick={() => setForgot(true)}>FORGOT PIN</button>
    </form>
  );
}

export function NewProfile({ onAdded, onCancel }: { onAdded: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <form className="pf-form" onSubmit={(e) => {
      e.preventDefault();
      try { onAdded(addProfile(name)); } catch (err) { setMsg(err instanceof Error ? err.message : "COULD NOT SAVE"); }
    }}>
      <label className="pf-label">NAME
        <input className="box" value={name} maxLength={NAME_MAX} autoComplete="off" autoFocus onChange={(e) => { setName(e.target.value); setMsg(""); }} />
      </label>
      <p className="pf-msg" role="alert">{msg}</p>
      <button className="btn" type="submit">CREATE</button>
      <button className="ghost" type="button" onClick={onCancel}>CANCEL</button>
    </form>
  );
}
