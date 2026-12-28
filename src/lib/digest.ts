// Cited AI digest: numbered stories in, only checkable claims out. Pure.
//
// The model must cite stories as [n]. A line that cites nothing, cites a story
// that was not given, or carries a figure its cited headlines do not contain is
// dropped here, so the reader never depends on the model having obeyed.

import { untrusted } from "./ai";

export interface DigestStory { title: string; source: string; link: string }
export interface DigestLine { text: string; cites: number[] }
export interface Digest { lines: DigestLine[]; dropped: number }

export const digestPrompt = (stories: DigestStory[]): string =>
  `HEADLINES (USE ONLY THESE):\n${untrusted("HEADLINES", stories.map((s, i) => `[${i + 1}] ${s.title.replace(/\s+/g, " ")} (${s.source})`).join("\n"))}\nTASK: UP TO 5 LINES, ONE CLAIM EACH, EACH ENDING WITH ITS STORY NUMBER IN SQUARE BRACKETS.`;

const figures = (s: string): string[] => (s.replace(/(\d),(?=\d)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x)));

export function checkDigest(raw: string, stories: DigestStory[]): Digest {
  const lines: DigestLine[] = [];
  let dropped = 0;
  for (const l of raw.split(/\r?\n/)) {
    const cites = [...new Set([...l.matchAll(/\[([\d,\s]+)\]/g)].flatMap((m) => m[1].split(",").map(Number)))].filter((n) => n > 0);
    const text = l.replace(/\[[\d,\s]+\]/g, "").replace(/^[\s>*•\-–]+|^\s*\d+[.)]\s+/g, "").replace(/\*\*/g, "").replace(/\s+([.,;])/g, "$1").trim();
    if (text.length < 12) continue;
    const ok = cites.length > 0 && cites.every((n) => n <= stories.length);
    const have = new Set(ok ? cites.flatMap((n) => figures(stories[n - 1].title)) : []);
    if (ok && figures(text).every((f) => have.has(f))) lines.push({ text, cites });
    else dropped++;
  }
  return { lines, dropped };
}
