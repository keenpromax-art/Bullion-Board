"use client";

import { useEffect, useRef, useState } from "react";
import { store } from "@/lib/store";
import { DEFAULT_MODEL } from "@/lib/ai";
import { useFreeModels } from "@/lib/useFreeModels";
import { downloadBackup, parseBackup, restoreBackup } from "@/lib/backup";
import { CommandBar, StatusBar } from "@/components/TerminalChrome";
import { notifySettingsChanged } from "@/components/terminal/SettingsDesk";
import { EXPERIENCES, THEME_OPTIONS, useExperience } from "../experiences/ExperienceProvider";

export default function SettingsPage() {
  const [key, setKey] = useState("");
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [saved, setSaved] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [verdict, setVerdict] = useState<{ ok: boolean; verdict: string; detail: string } | null>(null);

  async function testKey() {
    setTesting(true); setVerdict(null);
    try {
      const r = await fetch("/api/ai/testkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: key, model }),
      });
      setVerdict(await r.json());
    } catch (e: any) {
      setVerdict({ ok: false, verdict: "UNREACHABLE", detail: e?.message ?? "Request failed." });
    } finally { setTesting(false); }
  }

  async function testServerKey() {
    setTesting(true); setVerdict(null);
    try {
      const r = await fetch("/api/ai/testkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
      });
      setVerdict(await r.json());
    } catch (e: any) {
      setVerdict({ ok: false, verdict: "UNREACHABLE", detail: e?.message ?? "Request failed." });
    } finally { setTesting(false); }
  }
  const [server, setServer] = useState<{ hasServerKey: boolean; model: string } | null>(null);
  const { models: free, live, loading: modelsLoading } = useFreeModels();
  const [fkey, setFkey] = useState("");
  const [fsaved, setFsaved] = useState("");
  const [fserver, setFserver] = useState<{ hasServerKey: boolean } | null>(null);
  const [explainerModel, setExplainerModel] = useState("nvidia/nemotron-3-super-120b-a12b:free");
  const [esaved, setEsaved] = useState("");
  const [withKeys, setWithKeys] = useState(true);
  const [bmsg, setBmsg] = useState("");
  const [explTrigger, setExplTrigger] = useState<"hover+click" | "click" | "off">("click");
  const [explAI, setExplAI] = useState(true);
  const [explCacheSize, setExplCacheSize] = useState(0);
  const [tradePlan, setTradePlan] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const { experience, theme, resolved, setExperience, setTheme } = useExperience();

  useEffect(() => {
    setKey(store.getORKey());
    setModel(store.getORModel());
    // Auto-verify on arrival, so the panel states a FACT rather than asking the
    // reader to trust a stored string. A key that has silently expired is the
    // single most likely reason the AI looks broken days after it was set up.
    (async () => {
      try {
        const [st, tk] = await Promise.all([
          fetch("/api/ai/status").then((r) => r.json()),
          fetch("/api/ai/testkey", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ apiKey: store.getORKey(), model: store.getORModel() }),
          }).then((r) => r.json()),
        ]);
        setServer(st);
        setVerdict(tk);
      } catch {
        setServer(null);
      }
    })();
    setFkey(store.getFredKey());
    fetch("/api/macro/key").then((r) => r.json()).then(setFserver).catch(() => {});
    setExplainerModel(store.getExplainerModel());
    setExplTrigger(store.getExplainTrigger());
    setExplAI(store.getExplainAI());
    setExplCacheSize(store.getExplainCacheSize());
    setTradePlan(store.getTradePlanEnabled());
  }, []);

  return (
    <>
      <CommandBar ticker={store.getTicker()} onTicker={() => {}} />
      <main className="container grid">
        <div className="panel">
          <div className="toolbar">
            <a href="/terminal" className="ghost" style={{ padding: "9px 16px", textDecoration: "none" }}>TERMINAL ▦</a>
            <span className="muted" style={{ fontSize: 12 }}>SETTINGS STAYS A FULL PAGE — KEY NEVER LEAVES THIS BROWSER</span>
          </div>
        </div>
        <div className="panel">
          <p className="p-head">Experience — how Bullion Board looks and behaves</p>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
            THIS SWITCH CHANGES NAVIGATION, TYPOGRAPHY, DENSITY, CARDS, CHARTS, LABELS AND INTERACTION — NOT JUST
            DARK AND LIGHT. THE DATA AND THE ENGINE UNDERNEATH ARE IDENTICAL IN ALL THREE, AND THE PRO TERMINAL IS
            NOT RESTYLED BY EITHER OF THEM: GUIDED READS ITS OWN TOKEN SET, NEVER THE TERMINAL&apos;S.
          </p>
          <div className="grid" style={{ gap: 10, marginTop: 12 }}>
            {EXPERIENCES.map((x) => {
              const on = experience === x.key;
              return (
                <button
                  key={x.key}
                  onClick={() => setExperience(x.key)}
                  aria-pressed={on}
                  style={{
                    textAlign: "left", cursor: "pointer", fontFamily: "inherit",
                    background: on ? "var(--amber-subtle)" : "var(--panel-2)",
                    border: `1px solid ${on ? "var(--amber)" : "var(--grid)"}`,
                    borderRadius: 3, padding: "12px 14px", color: "inherit",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 14, letterSpacing: "0.04em", textTransform: "uppercase" }}>{x.name}</strong>
                    <span className="muted" style={{ fontSize: 11.5 }}>{x.tagline}</span>
                    {on && <span className="badge fnc" style={{ marginLeft: "auto" }}>ACTIVE</span>}
                  </div>
                  <p className="muted" style={{ fontSize: 12, lineHeight: 1.55, margin: "6px 0 0" }}>{x.detail}</p>
                </button>
              );
            })}
          </div>
          <div className="toolbar" style={{ marginTop: 12 }}>
            <span className="muted" style={{ fontSize: 12 }}>APPEARANCE</span>
            {THEME_OPTIONS.map((t) => (
              <button
                key={t.key}
                className="ghost"
                onClick={() => setTheme(t.key)}
                aria-pressed={theme === t.key}
                style={theme === t.key ? { borderColor: "var(--amber)", color: "var(--amber)" } : undefined}
              >
                {t.key === "system" ? `SYSTEM (${resolved.toUpperCase()})` : t.label.toUpperCase()}
              </button>
            ))}
            <a className="ghost" href="/g" style={{ padding: "8px 12px", textDecoration: "none", marginLeft: "auto" }}>
              OPEN GUIDED →
            </a>
            <a className="ghost" href="/terminal" style={{ padding: "8px 12px", textDecoration: "none" }}>
              OPEN TERMINAL →
            </a>
          </div>
          <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.6, marginTop: 10 }}>
            GUIDED IS THE FLAGSHIP AND IT IS DESIGNED PHONE-FIRST — NOT AS A DESKTOP LAYOUT THAT WAS SQUASHED. ON A
            PHONE IT IS A BOTTOM TAB BAR; THE TOP NAV APPEARS ONLY AT 1280PX AND UP. HYBRID KEEPS THE MODERN CARDS
            AND ADDS THE TERMINAL COMMAND BAR BACK, FOR PEOPLE WHO WANT BOTH.
          </p>
        </div>
<div className="panel">
          <p className="p-head">Config — model access</p>
          <div className="cells" style={{ marginBottom: 12 }}>
            <div className="cell">
              <div className="lbl">Server default key</div>
              <div className={`val ${server?.hasServerKey ? "pos" : "neg"}`} style={{ fontSize: 16 }}>
                {server ? (server.hasServerKey ? "● ACTIVE" : "○ ABSENT") : "…"}
              </div>
              <div className="sub">owner reference key</div>
            </div>
            <div className="cell">
              <div className="lbl">Your override</div>
              <div className={`val ${key ? "pos" : ""}`} style={{ fontSize: 16 }}>{key ? "● SET" : "○ SERVER DEFAULT"}</div>
              <div className="sub">this browser wins</div>
            </div>
            <div className="cell">
              <div className="lbl">Model</div>
              <div className="val" style={{ fontSize: 13 }}>{(key ? model : server?.model) || model}</div>
              <div className="sub">effective</div>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 12.5 }}>
            AI WORKS OUT OF THE BOX ON THE SERVER KEY. PASTE YOUR OWN KEY BELOW TO OVERRIDE IT
            IN THIS BROWSER ONLY — NOTHING YOU TYPE HERE LEAVES YOUR MACHINE EXCEPT PER-REQUEST TO OPENROUTER.
          </p>
          <div className="grid" style={{ marginTop: 10 }}>
            <label style={{ display: "grid", gap: 6, fontSize: 12, color: "var(--sub)" }}>YOUR OPENROUTER KEY (OPTIONAL OVERRIDE)
              <input
                className="box"
                value={key}
                onChange={(e) => { setKey(e.target.value); setVerdict(null); }}
                placeholder="sk-or-… (BLANK = USE SERVER DEFAULT)"
                type={showKey ? "text" : "password"}
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <div className="toolbar">
              <button className="ghost" onClick={() => setShowKey((v) => !v)} type="button">
                {showKey ? "HIDE" : "SHOW"}
              </button>
              <button className="btn" onClick={testKey} disabled={testing} type="button">
                {testing ? "TESTING…" : "TEST KEY"}
              </button>
              <button className="ghost" onClick={testServerKey} disabled={testing} type="button" title="Test the server's default key, ignoring yours">
                TEST SERVER KEY
              </button>
            </div>
            {verdict && (
              <p className={verdict.ok ? "pos" : "neg"} style={{ fontSize: 11.5, lineHeight: 1.6 }}>
                {verdict.verdict} — {verdict.detail}
              </p>
            )}
            <p className="faint" style={{ fontSize: 10.5, lineHeight: 1.55 }}>
              A KEY THAT SAYS ● SET ABOVE IS NOT NECESSARILY A KEY THAT WORKS. THIS SENDS ONE
              ONE-TOKEN REQUEST TO OPENROUTER AND NAMES THE FAILURE — REJECTED, NO CREDIT,
              BLOCKED, RATE LIMITED OR MODEL GONE — BECAUSE THOSE LOOK IDENTICAL AS “IT DIDN’T
              WORK” AND NEED COMPLETELY DIFFERENT FIXES.
            </p>
            <label style={{ display: "grid", gap: 6, fontSize: 12, color: "var(--sub)" }}>MODEL
              <select className="box" value={free.some((x) => x.id === model) ? model : "__custom"} onChange={(e) => setModel(e.target.value === "__custom" ? "" : e.target.value)}>
                {free.map((m) => <option key={m.id} value={m.id}>{m.name} — {m.id}</option>)}
                <option value="__custom">CUSTOM…</option>
              </select>
            </label>
            {!free.some((x) => x.id === model) && (
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "var(--sub)" }}>CUSTOM MODEL ID
                <input className="box" value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. openai/gpt-4o-mini" spellCheck={false} />
              </label>
            )}
            <div className="faint" style={{ fontSize: 10.5 }}>
              {free.length} FREE MODELS AVAILABLE · {live ? "LIVE FROM OPENROUTER, REFRESHED DAILY" : modelsLoading ? "LOADING CATALOGUE…" : "OFFLINE SNAPSHOT"}
            </div>
            <div className="toolbar">
              <button className="btn" onClick={() => { store.setORKey(key); store.setORModel(model); setSaved("SAVED ✓"); }}>SAVE OVERRIDE</button>
              <button className="ghost" onClick={() => { store.setORKey(""); setKey(""); setSaved("CLEARED — SERVER DEFAULT ACTIVE"); }}>USE SERVER DEFAULT</button>
              <span className="pos">{saved}</span>
            </div>
          </div>
        </div>
        <div className="panel">
          <p className="p-head">FRED key — macro data upgrade</p>
          <div className="cells" style={{ marginBottom: 12 }}>
            <div className="cell">
              <div className="lbl">Server default key</div>
              <div className={`val ${fserver?.hasServerKey ? "pos" : "neg"}`} style={{ fontSize: 16 }}>
                {fserver ? (fserver.hasServerKey ? "● ACTIVE" : "○ ABSENT") : "…"}
              </div>
              <div className="sub">FRED_API_KEY env</div>
            </div>
            <div className="cell">
              <div className="lbl">Your override</div>
              <div className={`val ${fkey ? "pos" : ""}`} style={{ fontSize: 16 }}>{fkey ? "● SET" : "○ SERVER DEFAULT"}</div>
              <div className="sub">this browser wins</div>
            </div>
            <div className="cell">
              <div className="lbl">Unlocks</div>
              <div className="val" style={{ fontSize: 13 }}>SEARCH + META</div>
              <div className="sub">series finder, titles</div>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 12.5 }}>
            FREE KEY, NO CARD: FRED.STLOUISFED.ORG → MY ACCOUNT → API KEYS.
            VALUES ALREADY FLOW KEYLESS — THE KEY ADDS SERIES SEARCH (E.G. FIND ISM PMI)
            AND OFFICIAL TITLES/UNITS ON THE MACRO DESK.
          </p>
          <div className="grid" style={{ marginTop: 10 }}>
            <label style={{ display: "grid", gap: 6, fontSize: 12, color: "var(--sub)" }}>YOUR FRED KEY (OPTIONAL OVERRIDE)
              <input className="box" value={fkey} onChange={(e) => setFkey(e.target.value)} placeholder="32-char key (BLANK = USE SERVER DEFAULT)" type="password" />
            </label>
            <div className="toolbar">
              <button className="btn" onClick={() => { store.setFredKey(fkey); setFsaved("SAVED ✓"); }}>SAVE OVERRIDE</button>
              <button className="ghost" onClick={() => { store.setFredKey(""); setFkey(""); setFsaved("CLEARED — SERVER DEFAULT ACTIVE"); }}>USE SERVER DEFAULT</button>
              <span className="pos">{fsaved}</span>
            </div>
          </div>
        </div>
        <div className="panel">
          <p className="p-head">EXPLAIN MODE — UNDERSTAND ANY LABEL</p>
          <p className="muted" style={{ fontSize: 12.5 }}>
            ALT+E TOGGLES EXPLAIN MODE. CLICK ANY LABEL, METRIC, OR HEADER TO GET AN INSTANT
            GLOSSARY DEFINITION (TIER 1) OR A STREAMED AI EXPLANATION (TIER 2). SELECT TEXT ANYWHERE TO SEE AN "EXPLAIN" CHIP.
          </p>
          <div className="cells" style={{ marginBottom: 12 }}>
            <div className="cell">
              <div className="lbl">Trigger</div>
              <div className="val" style={{ fontSize: 14 }}>{explTrigger.toUpperCase()}</div>
              <div className="sub">how labels activate</div>
            </div>
            <div className="cell">
              <div className="lbl">AI tier</div>
              <div className={`val ${explAI ? "pos" : ""}`} style={{ fontSize: 14 }}>{explAI ? "ON" : "OFF"}</div>
              <div className="sub">streamed explanations</div>
            </div>
            <div className="cell">
              <div className="lbl">Cache</div>
              <div className="val" style={{ fontSize: 14 }}>{explCacheSize}</div>
              <div className="sub">entries stored</div>
            </div>
          </div>
          <div className="grid" style={{ marginTop: 10 }}>
            <label style={{ display: "grid", gap: 6, fontSize: 12, color: "var(--sub)" }}>TRIGGER MODE
              <select className="box" value={explTrigger} onChange={(e) => setExplTrigger(e.target.value as typeof explTrigger)}>
                <option value="click">CLICK — click labels to explain</option>
                <option value="hover+click">HOVER — hover for tooltip, click for full</option>
                <option value="off">OFF — disable explain on labels</option>
              </select>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--sub)", cursor: "pointer" }}>
              <input type="checkbox" checked={explAI} onChange={(e) => setExplAI(e.target.checked)} style={{ accentColor: "var(--amber)" }} />
              AI EXPLANATIONS (TIER 2)
            </label>
            <label style={{ display: "grid", gap: 6, fontSize: 12, color: "var(--sub)" }}>EXPLAINER MODEL
              <input className="box" value={explainerModel} onChange={(e) => setExplainerModel(e.target.value)} />
            </label>
            <div className="toolbar">
              <button className="btn" onClick={() => {
                store.setExplainerModel(explainerModel);
                store.setExplainTrigger(explTrigger);
                store.setExplainAI(explAI);
                setEsaved("SAVED ✓");
              }}>SAVE</button>
              <button className="ghost" onClick={() => {
                const d = "nvidia/nemotron-3-super-120b-a12b:free";
                store.setExplainerModel(d);
                store.setExplainTrigger("click");
                store.setExplainAI(true);
                setExplainerModel(d);
                setExplTrigger("click");
                setExplAI(true);
                setEsaved("RESET TO DEFAULTS");
              }}>RESET</button>
              <button className="ghost" onClick={() => { store.clearExplainCache(); setExplCacheSize(0); }}>CLEAR CACHE</button>
              <span className="pos">{esaved}</span>
            </div>
          </div>
        </div>
        <div className="panel">
          <p className="p-head">TRADE PLAN PANEL — WHAT TO TRADE / WHEN TO TAKE PROFIT</p>
          <p className="muted" style={{ fontSize: 12.5 }}>
            SHOWS THE PER-DESK READ: STANCE, LEVELS, PROFIT RULES, CONFLUENCE, AGAINST, INVALIDATION.
            TURN OFF TO HIDE IT ON EVERY DESK AND MODULE PAGE.
          </p>
          <div className="cells" style={{ marginBottom: 12 }}>
            <div className="cell">
              <div className="lbl">Trade plan</div>
              <div className={`val ${tradePlan ? "pos" : ""}`} style={{ fontSize: 14 }}>{tradePlan ? "ON" : "OFF"}</div>
              <div className="sub">per-desk panel</div>
            </div>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--sub)", cursor: "pointer" }}>
            <input type="checkbox" checked={tradePlan} onChange={(e) => setTradePlan(e.target.checked)} style={{ accentColor: "var(--amber)" }} />
            SHOW TRADE PLAN PANELS ON DESKS
          </label>
          <div className="toolbar" style={{ marginTop: 10 }}>
            <button className="btn" onClick={() => { store.setTradePlanEnabled(tradePlan); notifySettingsChanged(); setSaved("SAVED ✓"); }}>SAVE</button>
          </div>
        </div>
        <div className="panel">
          <p className="p-head">Backup & restore — move devices</p>
          <p className="muted" style={{ fontSize: 12.5 }}>
            NO ACCOUNTS HERE — WATCHLISTS, WORKSPACES, PORTFOLIO, ALERTS, NOTES,
            CHAT SESSIONS AND KEYS LIVE IN THIS BROWSER ONLY. EXPORT A BACKUP FILE
            AND IMPORT IT ON YOUR OTHER DEVICE TO CARRY EVERYTHING OVER.
          </p>
          <div className="toolbar" style={{ marginTop: 10 }}>
            <label className="muted" style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={withKeys} onChange={(e) => setWithKeys(e.target.checked)} />
              INCLUDE API KEYS
            </label>
            <button className="btn" onClick={() => {
              try {
                const n = downloadBackup(withKeys);
                setBmsg(`EXPORTED ${n} KEYS ✓`);
              } catch (e: unknown) { setBmsg(e instanceof Error ? e.message : "EXPORT FAILED"); }
            }}>↓ EXPORT BACKUP</button>
            <button className="ghost" onClick={() => fileRef.current?.click()}>↑ IMPORT BACKUP</button>
            <input
              ref={fileRef} type="file" accept="application/json,.json" style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (!confirm("REPLACE THIS BROWSER'S STATE WITH THE BACKUP FILE?")) return;
                f.text().then((t) => {
                  try {
                    const n = restoreBackup(parseBackup(t));
                    setBmsg(`RESTORED ${n} KEYS ✓ — RELOADING…`);
                    setTimeout(() => window.location.reload(), 800);
                  } catch (err: unknown) { setBmsg(err instanceof Error ? err.message : "IMPORT FAILED"); }
                }).catch(() => setBmsg("COULD NOT READ FILE"));
              }}
            />
            {bmsg && <span className="pos" style={{ fontSize: 12 }}>{bmsg}</span>}
          </div>
          <p className="muted" style={{ fontSize: 11.5, marginBottom: 0 }}>
            BACKUP FILES WITH KEYS CONTAIN SECRETS — STORE THEM LIKE A PASSWORD.
          </p>
        </div>
      </main>
      <StatusBar extra="CONFIG" />
    </>
  );
}
