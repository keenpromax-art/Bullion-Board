"use client";

// Bottom sheet (spec §6 / §7 gesture table): drag handle, backdrop tap,
// swipe-down dismiss, Esc, and Android-back consumption.

import { useCallback, useEffect, useRef, useState } from "react";

// The history entry a closed sheet still has to give back. A sheet opening in the
// same commit takes that entry over: back() lands late and would close the new one.
let owedBack: ReturnType<typeof setTimeout> | null = null;
// How many sheets are open: the page behind stays still until the last one closes.
let locks = 0;
const CLOSE_MS = 170;

export default function Sheet({
  open,
  onClose,
  title,
  half = false,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  half?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number; active: boolean }>({ y: 0, dy: 0, active: false });
  const [shown, setShown] = useState(open);
  // What to keep on screen while it slides away: the caller has often cleared it by then.
  const last = useRef({ title, half, children, footer });
  if (open) last.current = { title, half, children, footer };
  const view = last.current;

  useEffect(() => {
    if (open) {
      slide(0);
      setShown(true);
      return;
    }
    const t = setTimeout(() => setShown(false), CLOSE_MS);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (locks++ === 0) document.documentElement.style.overflow = "hidden";
    return () => {
      if (--locks === 0) document.documentElement.style.overflow = "";
    };
  }, [open]);

  const slide = (px: number, settle = false) => {
    const el = sheetRef.current;
    if (!el) return;
    el.style.transition = settle ? "transform 0.16s ease-out" : "none";
    el.style.transform = px ? `translateY(${px}px)` : "";
  };
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Esc closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  // Android / browser back closes the sheet before leaving the route.
  useEffect(() => {
    if (!open) return;
    if (owedBack !== null) {
      clearTimeout(owedBack);
      owedBack = null;
    } else {
      try {
        window.history.pushState({ ...(window.history.state as object | null), dxSheet: 1 }, "");
      } catch {
        /* history unavailable */
      }
    }
    const onPop = () => onCloseRef.current();
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Closed via UI → consume the extra history entry we pushed.
      if (!(window.history.state as { dxSheet?: number } | null)?.dxSheet) return;
      owedBack = setTimeout(() => {
        owedBack = null;
        if ((window.history.state as { dxSheet?: number } | null)?.dxSheet) window.history.back();
      }, 0);
    };
  }, [open]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { y: e.clientY, dy: 0, active: true };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!drag.current.active) return;
    const d = e.clientY - drag.current.y;
    drag.current.dy = Math.max(0, d);
    slide(drag.current.dy);
  }, []);

  const onPointerUp = useCallback(() => {
    if (!drag.current.active) return;
    drag.current.active = false;
    if (drag.current.dy >= 90) onCloseRef.current();
    else slide(0, true);
  }, []);

  if (!open && !shown) return null;

  return (
    <div
      className={`dx-sheet-back${open ? "" : " dx-closing"}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        ref={sheetRef}
        className={`dx-sheet${view.half ? " dx-half" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={view.title ?? "Sheet"}
      >
        <div className="dx-sheet-grip" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <div className="dx-handle" aria-hidden />
          <div className="dx-sheet-head">
            <span className="dx-sheet-title">{view.title ?? ""}</span>
            <button className="dx-iconbtn" onClick={onClose} aria-label="Close sheet" style={{ fontSize: 15 }}>
              ✕
            </button>
          </div>
        </div>
        <div className="dx-sheet-body">{view.children}</div>
        {view.footer ? (
          <div style={{ padding: "0 14px 14px", display: "flex", gap: 8 }}>{view.footer}</div>
        ) : null}
      </div>
    </div>
  );
}

/** List of actions inside a sheet (long-press menu, FAB menu, quick actions). */
export function ActionList({
  items,
  onPick,
}: {
  items: Array<{ key: string; label: string; icon?: string; danger?: boolean; hint?: string }>;
  onPick: (key: string) => void;
}) {
  return (
    <div className="dx-actions">
      {items.map((it) => (
        <button
          key={it.key}
          className="dx-row"
          onClick={() => onPick(it.key)}
          style={it.danger ? { color: "var(--dx-red)" } : undefined}
        >
          <span aria-hidden style={{ width: 20, textAlign: "center" }}>{it.icon ?? "›"}</span>
          <span style={{ fontSize: 13, letterSpacing: "0.05em" }}>{it.label}</span>
          {it.hint ? <span className="dx-right dx-faint" style={{ fontSize: 10 }}>{it.hint}</span> : null}
        </button>
      ))}
    </div>
  );
}
