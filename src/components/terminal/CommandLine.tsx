"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { WATCHLIST } from "@/lib/watchlist";
import { store } from "@/lib/store";
import {
  parseTerminalCommand,
  suggestFunctions,
  suggestSymbols,
  normalizeSymbolInput,
  loadHistory,
  pushHistory,
  resolveFuncId,
  splitChain,
  badStep,
  loadSaved,
  savedCommandEdit,
  MAX_STEPS,
  type SavedCommand,
  type FuncSuggestion,
  type SpecialCommand,
} from "@/lib/terminal/commandParser";
import type { LinkGroup } from "@/lib/terminal/workspaceStore";
import { useClock } from "@/components/TerminalChrome";
import { toggleAIChat } from "@/components/RootServices";

const TICKER_RE = /^[A-Z0-9&.=\-^]+(\.(NS|BO))?$/;

export default function CommandLine({
  focusedLabel,
  feedOk,
  onSubmit,
  inputRef,
}: {
  focusedLabel: string;
  feedOk: boolean | null;
  onSubmit: (ticker: string | null, funcId: string | null, openNew: boolean, raw: string, special: SpecialCommand, group: LinkGroup | 0 | null, inChain?: boolean) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [cmd, setCmd] = useState("");
  const [hist, setHist] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [hi, setHi] = useState(0);
  const [showHelp, setShowHelp] = useState(false);
  const [saved, setSaved] = useState<SavedCommand[]>([]);
  const [note, setNote] = useState("");
  const [flash, setFlash] = useState<"ok" | "err" | null>(null);
  const clock = useClock();
  const localRef = useRef<HTMLInputElement>(null);
  const effectiveRef = inputRef ?? localRef;
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { setHist(loadHistory()); setSaved(loadSaved()); }, []);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);

  function bump(kind: "ok" | "err") {
    setFlash(kind);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 450);
  }

  const parts = useMemo(() => cmd.toUpperCase().split(/[\s,;]+/).filter(Boolean), [cmd]);
  const universe = useMemo(() => {
    try {
      const w = store.getWatchlist();
      return w.length > 0 ? w : WATCHLIST;
    } catch { return WATCHLIST; }
  }, []);
  const uniSet = useMemo(() => new Set(universe), [universe]);
  const fnQuery = useMemo(() => {
    if (parts.length === 0) return "";
    if (parts.length === 1) return parts[0];
    return parts[1] === "NEW" ? parts[0] : parts[1];
  }, [parts]);
  const symQuery = useMemo(() => {
    if (parts.length === 0) return "";
    return parts[0];
  }, [parts]);

  const fnSugs: FuncSuggestion[] = useMemo(() => suggestFunctions(fnQuery, 8), [fnQuery]);
  const symSugs: string[] = useMemo(() => suggestSymbols(symQuery, universe, 6), [symQuery, universe]);
  // Always offer the exact typed security on top (indices, futures, FX,
  // crypto and deep-list names never live in the equity universe).
  const symSugsPlus: string[] = useMemo(() => {
    const q = symQuery.trim().toUpperCase();
    if (!q || symSugs.includes(q)) return symSugs;
    if (!TICKER_RE.test(q) || !/[A-Z]/.test(q)) return symSugs;
    if (resolveFuncId(q)) return symSugs;
    const norm = normalizeSymbolInput(q);
    if (symSugs.includes(norm)) return symSugs;
    return [norm, ...symSugs].slice(0, 6);
  }, [symSugs, symQuery]);

  type Row = { kind: "sym" | "fn" | "saved"; sym?: string; fn?: FuncSuggestion; saved?: SavedCommand };
  // Chains and SAVE/DEL lines run as typed; completing them would rewrite them.
  const literal = cmd.includes(">") || /^(SAVE|DEL)\s/.test(cmd.trimStart()) || saved.some((s) => s.name === cmd.trim());
  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    if (parts.length === 1) saved.filter((s) => s.name.startsWith(parts[0])).slice(0, 4).forEach((s) => out.push({ kind: "saved", saved: s }));
    if (literal) return out;
    if (parts.length <= 1) {
      symSugsPlus.forEach((s) => out.push({ kind: "sym", sym: s }));
      fnSugs.forEach((f) => out.push({ kind: "fn", fn: f }));
    } else {
      fnSugs.forEach((f) => out.push({ kind: "fn", fn: f }));
      symSugsPlus.slice(0, 3).forEach((s) => out.push({ kind: "sym", sym: s }));
    }
    return out.slice(0, 12);
  }, [symSugsPlus, fnSugs, parts, saved, literal]);

  const open = cmd.trim().length > 0 && !showHelp;

  // BBG-style segmented echo: securities yellow, functions amber, flags dim.
  function echo(text: string): React.ReactNode {
    const segs = text.split(/(\s+)/);
    let first = true;
    return segs.map((tok, i) => {
      if (/^\s*$/.test(tok) || tok === "") return <span key={i}>{tok}</span>;
      let cls = "echo-plain";
      if (tok === "NEW" || /^G[0-4]$/.test(tok)) cls = "echo-dim";
      else if (tok === "?" || tok === "MENU" || tok === "CANCEL" || tok === "HELP") cls = "echo-fn";
      else if (resolveFuncId(tok)) cls = "echo-fn";
      else if (TICKER_RE.test(tok) && /[A-Z]/.test(tok) && (first || uniSet.has(tok) || /\./.test(tok) || tok.startsWith("^"))) cls = "echo-sym";
      first = false;
      return <span key={i} className={cls}>{tok}</span>;
    });
  }

  function submit(shiftNew: boolean) {
    const raw = cmd.trim();
    if (!raw) return;
    if (raw === "?") { setShowHelp(true); return; }
    setNote("");
    const edit = savedCommandEdit(raw, hist[0], saved);
    if (edit) {
      setSaved(edit.list); setNote(edit.msg); bump(edit.ok ? "ok" : "err");
      if (edit.ok) { setCmd(""); setHistIdx(-1); }
      return;
    }
    const stored = saved.find((s) => s.name === raw.toUpperCase());
    const steps = splitChain(stored?.cmd ?? raw);
    if (stored || steps.length > 1) {
      const bad = badStep(steps);
      if (bad || steps.length > MAX_STEPS) { setNote(bad ? `STEP NOT UNDERSTOOD: ${bad}` : `AT MOST ${MAX_STEPS} STEPS`); bump("err"); return; }
      setHist(pushHistory(hist, raw)); setHistIdx(-1); setHi(0); setCmd(""); bump("ok");
      steps.forEach((s, i) => { const q = parseTerminalCommand(s); onSubmit(q.ticker, q.funcId, q.openNew, s, q.special, q.special ? null : q.group, i > 0); });
      return;
    }
    const p = parseTerminalCommand(raw, shiftNew);
    if (p.special === "HELP") { setShowHelp(true); return; }
    if (p.special === "MENU" || p.special === "CANCEL") {
      const next = pushHistory(hist, raw);
      setHist(next);
      setHistIdx(-1);
      setHi(0);
      setCmd("");
      bump("ok");
      onSubmit(null, null, p.openNew, raw, p.special, null);
      return;
    }
    if (p.unknown && !p.ticker && !p.funcId) {
      setCmd(`? ${p.unknown} — UNKNOWN. TRY: TICKER FNC, E.G. RELIANCE STRAT`);
      bump("err");
      return;
    }
    const next = pushHistory(hist, raw + (p.openNew && !raw.toUpperCase().endsWith(" NEW") ? " NEW" : ""));
    setHist(next);
    setHistIdx(-1);
    setHi(0);
    setCmd("");
    bump("ok");
    onSubmit(p.ticker, p.funcId, p.openNew, raw, null, p.group);
  }

  function applyRow(r: Row) {
    if (r.kind === "saved" && r.saved) setCmd(r.saved.name);
    if (r.kind === "sym" && r.sym) {
      const rest = parts.slice(1).join(" ");
      setCmd(rest ? `${r.sym} ${rest} ` : `${r.sym} `);
    } else if (r.kind === "fn" && r.fn) {
      const first = parts[0] ?? "";
      const hasSym = symSugs.includes(first) || (TICKER_RE.test(first) && /[A-Z]/.test(first));
      const sym = parts.length > 0 && hasSym ? first : "";
      setCmd(sym ? `${sym} ${r.fn.code} ` : `${r.fn.code} `);
    }
    (effectiveRef as React.RefObject<HTMLInputElement | null>).current?.focus();
    setHi(0);
  }

  // Mouse must mirror Enter: clicking the exact match GOes in the focused
  // panel instead of pointlessly re-completing the same text. E.g. with
  // "SUZLON.NS ANR" typed, clicking the ANR <GO> row opens ANR for
  // SUZLON.NS in the currently selected panel. Partial queries still
  // complete. Shift+click = new panel (mirrors Shift+Enter).
  function pickRow(r: Row, shiftNew: boolean) {
    if (r.kind === "saved" && r.saved && cmd.trim() === r.saved.name) { submit(false); return; }
    if (r.kind === "sym" && r.sym && parts.length === 1 && r.sym === parts[0]) {
      submit(shiftNew);
      return;
    }
    if (r.kind === "fn" && r.fn && fnQuery === r.fn.code) {
      submit(shiftNew);
      return;
    }
    applyRow(r);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // Once recall has started, the arrows keep walking history.
      if (!open || rows.length === 0 || histIdx >= 0) {
        e.preventDefault();
        if (hist.length === 0) return;
        const next = e.key === "ArrowUp"
          ? Math.min(histIdx + 1, hist.length - 1)
          : Math.max(histIdx - 1, -1);
        setHistIdx(next);
        setCmd(next === -1 ? "" : hist[next]);
        return;
      }
      e.preventDefault();
      setHi((h) => (e.key === "ArrowDown" ? (h + 1) % rows.length : (h - 1 + rows.length) % rows.length));
      return;
    }
    if (e.key === "Enter") {
      // G0–G4 is complete as typed; never let Enter fuzzy-complete it away.
      if (/^G[0-4]$/.test(parts[parts.length - 1] ?? "")) { e.preventDefault(); submit(e.shiftKey); return; }
      if (literal) { e.preventDefault(); submit(false); return; }
      if (e.shiftKey) { e.preventDefault(); submit(true); return; }
      if (open && rows[hi]) {
        const cur = rows[hi];
        // Exact symbol already typed → GO there instead of re-completing.
        if (cur.kind === "sym" && cur.sym && parts.length === 1 && cur.sym === parts[0]) {
          e.preventDefault(); submit(false); return;
        }
        // Exact function code already typed → OPEN in the focused panel.
        if (cur.kind === "fn" && cur.fn && fnQuery === cur.fn.code) {
          e.preventDefault(); submit(false); return;
        }
        e.preventDefault(); applyRow(cur); return;
      }
      submit(false);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (showHelp) { setShowHelp(false); return; }
      setCmd("");
      setHistIdx(-1);
      (effectiveRef as React.RefObject<HTMLInputElement | null>).current?.blur();
      return;
    }
    if (e.key === "Tab" && open && rows.length > 0) {
      e.preventDefault();
      applyRow(rows[hi] ?? rows[0]);
    }
  }

  return (
    <div className={`cmdbar term-cmdbar${flash === "ok" ? " go-ok" : flash === "err" ? " go-err" : ""}`}>
      <span className="cmd-prompt" aria-hidden>&gt;</span>
      <div className="cmd-field">
        <div className="cmd-echo" aria-hidden>
          {cmd ? echo(cmd) : <span className="cmd-ph">TICKER FNC &lt;GO&gt;</span>}
        </div>
        <input
          ref={effectiveRef as any}
          data-cmdline="true"
          className="cmd-input cmd-live"
          value={cmd}
          onChange={(e) => { setCmd(e.target.value.toUpperCase()); setHi(0); setHistIdx(-1); setNote(""); }}
          onKeyDown={onKey}
          onBlur={() => setTimeout(() => setHi(0), 150)}
          aria-label="Terminal command line"
          spellCheck={false}
          autoComplete="off"
        />
      </div>
      <div className="cmd-right">
        {note && <span role="status" style={{ color: "var(--amber)", fontSize: 11 }}>{note}</span>}
        {focusedLabel && <span className="fn-tag" title="Focused panel function">{focusedLabel}</span>}
        <span className="cmd-feed" title={feedOk === false ? "Last fetch errored or stale" : "Data fresh"}>
          <span className="feed-dot" style={feedOk === false ? { background: "var(--red)", boxShadow: "0 0 6px var(--red)" } : feedOk === null ? { background: "var(--amber)", boxShadow: "0 0 6px var(--amber)" } : undefined} />
          FEED · {feedOk === false ? "STALE" : feedOk === null ? "SYNC" : "LIVE"}
        </span>
        <span className="cmd-clock">{clock} IST</span>
        <button className="ai-inline" onClick={toggleAIChat} title="Desk chat (?)">◈ AI</button>
        <button
          className="cfa-inline"
          onClick={(e) => onSubmit(null, "114", e.shiftKey, "NEXUS", null, null)}
          title="Nexus Chat — open in focused panel (Shift+click = new panel)"
        >✎ CFA</button>
      </div>

      {showHelp && (
        <div className="suggest term-helpbox" role="dialog" aria-label="Command help">
          <div className="sug-head">COMMAND SYNTAX{focusedLabel ? ` — FOCUSED: ${focusedLabel}` : ""}</div>
          <div className="sug-row"><span className="sug-sym">SYM FNC + ENTER</span><span className="sug-name">REPLACE FOCUSED PANEL — E.G. RELIANCE STRAT</span></div>
          <div className="sug-row"><span className="sug-sym">SYM FNC + SHIFT+ENTER</span><span className="sug-name">OPEN IN NEW PANEL (OR APPEND “ NEW” · MAX 4, REUSES FOCUS AT CAP)</span></div>
          <div className="sug-row"><span className="sug-sym">FNC / ID + ENTER</span><span className="sug-name">REUSE FOCUSED SYMBOL — E.G. STRAT · 70 · OCH</span></div>
          <div className="sug-row"><span className="sug-sym">SYM + ENTER</span><span className="sug-name">REOPEN LAST FNC FOR SYM (ELSE DIRECTORY)</span></div>
          <div className="sug-row"><span className="sug-sym fn">G1–G4 + ENTER</span><span className="sug-name">LINK FOCUSED PANEL TO A GROUP · G0 UNLINKS · A LINKED GROUP SHARES ONE SECURITY</span></div>
          <div className="sug-row"><span className="sug-sym">SYM G1 + ENTER</span><span className="sug-name">MOVE EVERY PANEL IN GROUP 1 — E.G. TCS G1</span></div>
          <div className="sug-row"><span className="sug-sym fn">MENU + ENTER</span><span className="sug-name">BACK TO FUNCTION DIRECTORY (SHIFT+ENTER = NEW PANEL)</span></div>
          <div className="sug-row"><span className="sug-sym fn">CANCEL + ENTER</span><span className="sug-name">CLOSE FOCUSED PANEL (CONFIRMS IF LAST)</span></div>
          <div className="sug-row"><span className="sug-sym">A &gt; B &gt; C + ENTER</span><span className="sug-name">RUN SEVERAL COMMANDS IN ORDER — E.G. TCS CN &gt; TCS FA NEW</span></div>
          <div className="sug-row"><span className="sug-sym fn">SAVE NAME</span><span className="sug-name">KEEP THE LAST COMMAND · SAVE NAME = A &gt; B KEEPS THAT ONE · TYPE NAME TO RUN · DEL NAME REMOVES</span></div>
          {saved.map((s) => <div key={s.name} className="sug-row"><span className="sug-sym">{s.name}</span><span className="sug-name">{s.cmd}</span></div>)}
          <div className="sug-row"><span className="sug-sym">` OR CTRL+K</span><span className="sug-name">FOCUS HERE · ESC CLEARS · ↑↓ HISTORY (50 KEPT)</span></div>
          <div className="sug-row"><span className="sug-sym fn">F1–F12</span><span className="sug-name">FUNCTION-KEY BAR MAP (CLICK OR PHYSICAL KEY)</span></div>
          <button className="ghost" style={{ margin: 12 }} onClick={() => setShowHelp(false)}>CLOSE ✕ (ESC)</button>
        </div>
      )}

      {open && rows.length > 0 && !showHelp && (
        <div className="suggest" role="listbox" aria-label="Command suggestions">
          {rows.some((r) => r.kind === "saved") && <div className="sug-head">SAVED COMMANDS</div>}
          {rows.filter((r) => r.kind === "saved").map((r) => {
            const gi = rows.indexOf(r);
            return (
              <div key={`c${r.saved!.name}`} role="option" aria-selected={gi === hi}
                className={`sug-row${gi === hi ? " active" : ""}`}
                onMouseDown={(e) => { e.preventDefault(); pickRow(r, false); }}>
                <span className="sug-sym">{r.saved!.name}</span>
                <span className="sug-name">{r.saved!.cmd}</span>
                <span className="sug-meta">SAVED</span>
              </div>
            );
          })}
          {rows.some((r) => r.kind === "sym") && <div className="sug-head">SECURITIES — TAB/ENTER TO COMPLETE</div>}
          {rows.filter((r) => r.kind === "sym").map((r) => {
            const gi = rows.indexOf(r);
            return (
              <div key={`s${r.sym}`} role="option" aria-selected={gi === hi}
                className={`sug-row${gi === hi ? " active" : ""}`}
                onMouseDown={(e) => { e.preventDefault(); pickRow(r, e.shiftKey); }}>
                <span className="sug-sym">{r.sym}</span>
                <span className="sug-name">SECURITY</span>
                <span className="sug-meta">SYM</span>
              </div>
            );
          })}
          {rows.some((r) => r.kind === "fn") && <div className="sug-head">FUNCTIONS — CODE · DESK · CATEGORY</div>}
          {rows.filter((r) => r.kind === "fn").map((r) => {
            const gi = rows.indexOf(r);
            return (
              <div key={`f${r.fn!.id}`} role="option" aria-selected={gi === hi}
                className={`sug-row${gi === hi ? " active" : ""}`}
                onMouseDown={(e) => { e.preventDefault(); pickRow(r, e.shiftKey); }}>
                <span className="sug-sym fn">{r.fn!.code} &lt;GO&gt;</span>
                <span className="sug-name">{r.fn!.label.toUpperCase()}</span>
                <span className="sug-meta">{r.fn!.category.toUpperCase()}</span>
              </div>
            );
          })}
          <div className="sug-row"><span className="sug-meta">ENTER/CLICK = GO WHEN EXACT IN FOCUSED PANEL · ELSE COMPLETE · SHIFT+ENTER/CLICK = NEW PANEL DIRECTLY · ↑↓ HISTORY WHEN CLOSED · HELP = THIS PANEL</span></div>
        </div>
      )}
    </div>
  );
}
