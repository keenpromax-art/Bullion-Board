"use client";

// Swipeable tab strip (spec §7): horizontal pan on the CONTENT changes tabs,
// the strip itself scrolls natively. Rubber-banded, threshold 60px.

import { useCallback, useLayoutEffect, useRef } from "react";

export interface TabDef {
  id: string;
  label: string;
}

export default function SwipeTabs({
  tabs,
  value,
  onChange,
  children,
  right,
}: {
  tabs: TabDef[];
  value: string;
  onChange: (id: string) => void;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  const idx = Math.max(0, tabs.findIndex((t) => t.id === value));
  const paneRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const st = useRef({ x: 0, y: 0, dx: 0, t: 0, lock: null as null | "h" | "v", id: 0 });
  const shown = useRef(idx);

  // On a change: bring the tab into the strip, start the new section at its top,
  // and slide it in from the side it came from.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.children[idx] as HTMLElement | undefined;
    const from = shown.current;
    shown.current = idx;
    if (strip && tab) {
      strip.scrollTo({ left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2, behavior: from === idx ? "auto" : "smooth" });
    }
    const pane = paneRef.current;
    if (from === idx || !pane || !strip) return;
    const gap = pane.getBoundingClientRect().top - strip.getBoundingClientRect().bottom;
    if (gap < 0) window.scrollBy({ top: gap, behavior: "instant" });
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches || pane.closest('[data-lite="1"]');
    if (!still) {
      pane.animate(
        [{ transform: `translateX(${idx > from ? 28 : -28}px)`, opacity: 0.3 }, { transform: "none", opacity: 1 }],
        { duration: 170, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" }
      );
    }
  }, [idx]);

  // Moves the pane directly: no React work per finger movement.
  const drag = (dx: number, settle = false) => {
    const el = paneRef.current;
    if (!el) return;
    el.style.transition = settle ? "transform 0.16s ease-out" : "none";
    el.style.transform = dx ? `translateX(${dx}px)` : "";
  };

  const go = useCallback(
    (dir: 1 | -1) => {
      const next = idx + dir;
      if (next < 0 || next >= tabs.length) return;
      onChange(tabs[next].id);
    },
    [idx, tabs, onChange]
  );

  const down = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Charts, inputs and anything that scrolls sideways keep their own gesture.
    for (let el = e.target as HTMLElement | null; el && el !== e.currentTarget; el = el.parentElement) {
      if (el.matches(".dx-chart, input, textarea, select")) return;
      if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return;
    }
    st.current = { x: e.clientX, y: e.clientY, dx: 0, t: e.timeStamp, lock: null, id: e.pointerId };
  };

  const move = (e: React.PointerEvent) => {
    const s = st.current;
    if (!s.id) return;
    const rawX = e.clientX - s.x;
    const rawY = e.clientY - s.y;
    if (!s.lock) {
      if (Math.abs(rawX) > 14 || Math.abs(rawY) > 14) {
        s.lock = Math.abs(rawX) > Math.abs(rawY) ? "h" : "v";
        if (s.lock === "h") {
          try {
            (e.currentTarget as HTMLElement).setPointerCapture(s.id);
          } catch {
            /* ignore */
          }
        }
      } else return;
    }
    if (s.lock !== "h") return;
    // rubber-band at the ends
    const atStart = idx === 0 && rawX > 0;
    const atEnd = idx === tabs.length - 1 && rawX < 0;
    s.dx = atStart || atEnd ? rawX * 0.25 : rawX;
    drag(s.dx);
  };

  const up = (e: React.PointerEvent) => {
    const { dx, t, lock } = st.current;
    st.current = { x: 0, y: 0, dx: 0, t: 0, lock: null, id: 0 };
    if (lock !== "h") return;
    const flick = Math.abs(dx) > 24 && Math.abs(dx) / Math.max(1, e.timeStamp - t) > 0.5;
    const dir = dx < 0 ? 1 : -1;
    const turn = e.type !== "pointercancel" && (Math.abs(dx) >= 60 || flick) && !!tabs[idx + dir];
    drag(0, !turn);
    if (turn) go(dir);
  };

  return (
    <div className="dx-tabwrap">
      <div className="dx-tabs">
        <div ref={stripRef} className="dx-tabs-strip" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={t.id === value}
              className={`dx-tab${t.id === value ? " dx-on" : ""}`}
              onClick={() => onChange(t.id)}
            >
              {t.label}
            </button>
          ))}
          {right}
        </div>
      </div>
      <div
        ref={paneRef}
        className="dx-tabpane"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        role="tabpanel"
      >
        {children}
      </div>
    </div>
  );
}
