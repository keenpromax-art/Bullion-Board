"use client";

// What the root layout runs on every screen. Each part here is only the switch:
// the chat panel and the alert engine download when they are first needed, so a
// phone does not wait for them before showing its first screen.

import { useEffect, useState, type ComponentType } from "react";
import { installFetchLog } from "@/lib/fetchLog";
import { whenIdle } from "@/lib/idle";

// At module load, not in an effect: child effects run first and would fetch
// before the wrapper exists.
installFetchLog();

const AI_TOGGLE_EVENT = "iss:toggle-ai";

export function toggleAIChat(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(AI_TOGGLE_EVENT));
}

function AIChatSwitch() {
  const [open, setOpen] = useState(false);
  const [Chat, setChat] = useState<ComponentType<{ open: boolean; onClose: () => void }> | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = document.activeElement as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
      if (e.key === "?" && !typing) {
        e.preventDefault();
        setOpen((o) => !o);
      }
      if (e.key === "Escape") setOpen(false);
    }
    const onToggle = () => setOpen((o) => !o);
    window.addEventListener("keydown", onKey);
    window.addEventListener(AI_TOGGLE_EVENT, onToggle);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(AI_TOGGLE_EVENT, onToggle); };
  }, []);

  useEffect(() => {
    if (!open || Chat) return;
    // A failed download closes the switch, so the next tap tries again.
    import("@/components/AIChat").then((m) => setChat(() => m.default), () => setOpen(false));
  }, [open, Chat]);

  return (
    <>
      <button className="ai-fab" onClick={() => setOpen((o) => !o)} title="Desk chat (?)">
        {open ? "✕" : "◈ AI"}
      </button>
      {Chat && <Chat open={open} onClose={() => setOpen(false)} />}
    </>
  );
}

export default function RootServices() {
  // Alerts run on every screen, once the first screen has settled.
  useEffect(() => {
    let stop: (() => void) | null = null;
    let gone = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      import("@/lib/alertRunner").then(
        (m) => { if (!gone) stop = m.startAlertRunner(); },
        () => { if (!gone) retry = setTimeout(start, 30_000); }
      );
    };
    const cancel = whenIdle(start);
    return () => { gone = true; cancel(); clearTimeout(retry); stop?.(); };
  }, []);
  return <AIChatSwitch />;
}
