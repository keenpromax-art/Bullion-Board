"use client";

// NOTES (S17) — the research notes the terminal keeps, in the same store, with
// a phone editor: list, search, pin, edit, delete.

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { linkTo, loadNotes, nextId, noteTickers, parseTickers, sortNotes, stamp } from "@/components/NotesDesk";
import { store } from "@/lib/store";
import type { Note as Memo } from "@/lib/types";
import { baseSym, istDate } from "../lib/format";
import { EmptyState, Note } from "../ui/Pills";
import Sheet from "../ui/Sheet";

interface Draft { id: number | null; title: string; text: string; symbols: string }

export default function Memos() {
  const symbol = useSearchParams().get("symbol") ?? "";
  const [notes, setNotes] = useState<Memo[]>([]);
  const [find, setFind] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    setNotes(loadNotes());
    if (symbol) setDraft({ id: null, title: "", text: "", symbols: symbol });
  }, [symbol]);

  function commit(next: Memo[]) {
    setNotes(next);
    try { store.setNotes(next); } catch { /* quota: the list still shows this session */ }
    setDraft(null);
    setConfirm(false);
  }

  function save() {
    if (!draft || !draft.text.trim()) return;
    const now = stamp();
    const fields = { title: draft.title.trim().toUpperCase() || "UNTITLED", content: draft.text.trim(), ...linkTo(parseTickers(draft.symbols)), modified: now };
    commit(draft.id === null
      ? [...notes, { id: nextId(notes), tags: [], pinned: false, created: now, ...fields }]
      : notes.map((n) => (n.id === draft.id ? { ...n, ...fields } : n)));
  }

  const current = draft?.id != null ? notes.find((n) => n.id === draft.id) : undefined;
  const q = find.trim().toUpperCase();
  const shown = sortNotes(notes).filter((n) => !q || `${n.title} ${n.content} ${noteTickers(n).join(" ")}`.toUpperCase().includes(q));
  const edit = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <div>
      <div className="dx-toolbar">
        <span className="dx-meta">{notes.length} SAVED ON THIS DEVICE</span>
        <button className="dx-btn" onClick={() => setDraft({ id: null, title: "", text: "", symbols: "" })}>＋ NOTE</button>
      </div>
      {notes.length > 0 && (
        <div className="dx-searchbar" style={{ marginBottom: 10 }}>
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="SEARCH NOTES" aria-label="Search notes" />
        </div>
      )}
      {!notes.length ? (
        <EmptyState title="NO NOTES YET" desc="WRITE DOWN WHY YOU BOUGHT, OR WHAT WOULD CHANGE YOUR MIND." />
      ) : !shown.length ? (
        <Note>NO NOTE MATCHES “{q}”.</Note>
      ) : (
        <div className="dx-list">
          {shown.map((n) => (
            <button key={n.id} className="dx-row" onClick={() => setDraft({ id: n.id, title: n.title, text: n.content, symbols: noteTickers(n).join(" ") })}>
              <span style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, textAlign: "left" }}>
                <span className="dx-sym dx-ellipsis">{n.pinned ? "★ " : ""}{n.title}</span>
                <span className="dx-name dx-ellipsis">{n.content}</span>
                <span className="dx-faint" style={{ fontSize: 11 }}>{noteTickers(n).map(baseSym).join(", ") || "GENERAL"} · {istDate(new Date(n.modified))}</span>
              </span>
              <span className="dx-right dx-faint">›</span>
            </button>
          ))}
        </div>
      )}

      <Sheet open={!!draft} onClose={() => { setDraft(null); setConfirm(false); }} title={draft?.id == null ? "NEW NOTE" : "EDIT NOTE"}>
        {draft && (
          <div className="dx-col">
            <div className="dx-searchbar"><input value={draft.title} onChange={(e) => edit({ title: e.target.value })} placeholder="TITLE" aria-label="Title" /></div>
            <div className="dx-searchbar"><input value={draft.symbols} onChange={(e) => edit({ symbols: e.target.value })} placeholder="SYMBOLS, E.G. RELIANCE TCS" aria-label="Linked symbols" autoCapitalize="characters" /></div>
            <textarea className="dx-textarea" rows={8} value={draft.text} onChange={(e) => edit({ text: e.target.value })} placeholder="YOUR NOTE" aria-label="Note" />
            <button className="dx-btn" disabled={!draft.text.trim()} onClick={save}>SAVE</button>
            {current && (
              <div className="dx-inline">
                <button className="dx-pill" onClick={() => commit(notes.map((n) => (n.id === current.id ? { ...n, pinned: !n.pinned } : n)))}>{current.pinned ? "UNPIN" : "★ PIN"}</button>
                <span className="dx-spacer" />
                <button className="dx-btn dx-danger" onClick={() => (confirm ? commit(notes.filter((n) => n.id !== current.id)) : setConfirm(true))}>{confirm ? "TAP AGAIN TO DELETE" : "DELETE"}</button>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
