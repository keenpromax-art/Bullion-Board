// Research notes: reading, linking and sorting, shared by the desk and the phone.

import { store } from "./store";
import type { Note } from "./types";
import { normalizeTicker } from "./utils";

/** Every security a note is linked to, old single-ticker notes included. */
export function noteTickers(n: Note): string[] {
  return [...new Set((n.tickers ?? (n.ticker ? [n.ticker] : [])).map((t) => normalizeTicker(t)))];
}
export function parseTickers(raw: string): string[] {
  return [...new Set(raw.split(/[\s,]+/).filter(Boolean).map((t) => normalizeTicker(t)))].slice(0, 10);
}
export const linkTo = (list: string[]) => ({ ticker: list[0] ?? null, tickers: list });

export function loadNotes(): Note[] {
  try {
    const ns = store.getNotes();
    return Array.isArray(ns) ? ns : [];
  } catch {
    return [];
  }
}

export function nextId(notes: Note[]): number {
  return notes.length ? Math.max(...notes.map((x) => x.id)) + 1 : 1;
}

export function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  for (const t of raw.split(",")) {
    const v = t.trim().toUpperCase().replace(/\s+/g, "-").slice(0, 24);
    if (v) seen.add(v);
  }
  return [...seen].slice(0, 8);
}

export function stamp(): string {
  return new Date().toISOString();
}

export function downloadNotes(notes: Note[]): void {
  const txt = notes
    .map((n) => `#${n.id} ${n.pinned ? "[PINNED] " : ""}${n.title}\nSEC: ${noteTickers(n).join(", ") || "GEN"}${n.tags.length ? ` · TAGS: ${n.tags.join(", ")}` : ""}\nCREATED: ${n.created} · MODIFIED: ${n.modified}\n\n${n.content}`)
    .join("\n\n---\n\n");
  const blob = new Blob([`RESEARCH NOTES — ${notes.length} RECORDS — EXPORTED ${stamp()}\n\n${txt}`], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `notes-${stamp().slice(0, 10)}-${notes.length}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.modified < b.modified ? 1 : -1));
}
