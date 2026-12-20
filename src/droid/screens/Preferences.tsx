"use client";

// SETTINGS (S16) — the phone's own settings screen. Writes the same keys the
// desktop /settings page does, so a key saved here works on both.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { THEME_OPTIONS, useExperience } from "@/app/experiences/ExperienceProvider";
import { store } from "@/lib/store";
import { droidStore } from "../lib/droidStore";
import type { DroidMode } from "../lib/types";
import { H, Note, Pills } from "../ui/Pills";

const MODES = [{ id: "simple", label: "SIMPLE" }, { id: "pro", label: "PRO" }, { id: "terminal", label: "TERMINAL" }];

export default function Preferences() {
  const router = useRouter();
  const { theme, setTheme } = useExperience();
  const [mode, setMode] = useState<DroidMode>("simple");
  const [lite, setLite] = useState(false);
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setMode(droidStore.getMode());
    setLite(droidStore.isLite());
    setKey(store.getORKey());
    setModel(store.getORModel());
  }, []);

  function applyMode(m: string) {
    setMode(m as DroidMode);
    droidStore.setMode(m as DroidMode);
    if (m === "terminal") router.push("/terminal");
  }

  return (
    <div>
      <H>APPEARANCE</H>
      <Pills ariaLabel="Theme" value={theme} onChange={(t) => setTheme(t as typeof theme)} items={THEME_OPTIONS.map((t) => ({ id: t.key, label: t.label }))} />

      <H>MODE</H>
      <Pills ariaLabel="Mode" value={mode} onChange={applyMode} items={MODES} />
      <Note>PRO SHOWS DENSER CELLS. TERMINAL OPENS THE FULL DESKTOP LAYOUT.</Note>

      <H>DATA SAVER</H>
      <Pills ariaLabel="Data saver" value={lite ? "on" : "off"} items={[{ id: "off", label: "OFF" }, { id: "on", label: "ON" }]}
        onChange={(v) => { const on = v === "on"; setLite(on); droidStore.setLite(on); }} />
      <Note>60-SECOND PRICE CHECKS AND NO ANIMATION, FOR SLOW NETWORKS.</Note>

      <H>AI</H>
      <div className="dx-col">
        <div className="dx-searchbar">
          <input type="password" value={key} onChange={(e) => { setKey(e.target.value); setMsg(""); }} placeholder="OPENROUTER KEY (OPTIONAL)" aria-label="OpenRouter key" autoComplete="off" />
        </div>
        <div className="dx-searchbar">
          <input value={model} onChange={(e) => { setModel(e.target.value); setMsg(""); }} placeholder="MODEL" aria-label="AI model" autoComplete="off" spellCheck={false} />
        </div>
        <button className="dx-btn" onClick={() => { store.setORKey(key.trim()); store.setORModel(model.trim()); setMsg("SAVED ON THIS DEVICE"); }}>SAVE</button>
        {msg && <Note>{msg}</Note>}
        <Note>LEAVE THE KEY EMPTY TO USE THE SERVER&apos;S. IT STAYS IN THIS BROWSER.</Note>
      </div>

      <H>MORE</H>
      <Link className="dx-row" href="/settings">
        <span>ALL TERMINAL SETTINGS</span>
        <span className="dx-right dx-faint">›</span>
      </Link>
    </div>
  );
}
