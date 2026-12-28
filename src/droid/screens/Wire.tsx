"use client";

// WIRE (S12b) — desk 47's merged stories and NSE filings, tagged by company, with
// the same cited digest.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Digest, DigestStory } from "@/lib/digest";
import { store } from "@/lib/store";
import { mySymbols } from "@/lib/useCalendar";
import { useApiPoll } from "../lib/quotes";
import { ago } from "../lib/format";
import { EmptyState, ErrorState, H, Note, Pills, Skeleton } from "../ui/Pills";

interface Story { id: string; title: string; link: string; source: string; ts: number; label: string; tickers: string[] }
interface NewsResp { items?: Array<{ id: string; title: string; link: string; source: string; published: string; label: string; tickers?: string[] }> }
interface FilingResp { rows?: Array<{ id: string; symbol: string | null; company: string; subject: string; text: string; link: string; ts: number }> }

const PAGE = 30;
const KINDS = ["ALL", "BULL", "BEAR", "NEUT", "FILING"].map((id) => ({ id, label: id === "FILING" ? "NSE FILINGS" : id }));

export default function Wire() {
  const [mine, setMine] = useState<{ watch: string[]; held: string[] }>({ watch: [], held: [] });
  const [scope, setScope] = useState("ALL");
  const [kind, setKind] = useState("ALL");
  const [find, setFind] = useState("");
  const [show, setShow] = useState(PAGE);
  const [ai, setAi] = useState<{ busy: boolean; err: string; digest: (Digest & { stories: DigestStory[] }) | null }>({ busy: false, err: "", digest: null });
  useEffect(() => { setMine(mySymbols()); }, []);

  const want = scope === "WATCH" ? mine.watch : scope === "HELD" ? mine.held : null;
  const news = useApiPoll<NewsResp>("/api/news?feed=wire");
  const filings = useApiPoll<FilingResp>(`/api/announcements?limit=${want ? 200 : 60}${want?.length ? `&symbols=${encodeURIComponent(want.join(","))}` : ""}`);

  const all = useMemo((): Story[] => [
    ...(news.data?.items ?? []).map((n) => ({ id: n.id, title: n.title, link: n.link, source: n.source, ts: Date.parse(n.published) || 0, label: n.label, tickers: n.tickers ?? [] })),
    ...(filings.data?.rows ?? []).map((f) => ({
      id: `nse-${f.id}`, title: `${f.company}: ${f.subject}${f.text && f.text !== f.subject ? `. ${f.text}` : ""}`,
      link: f.link, source: "NSE FILING", ts: f.ts, label: "FILING", tickers: f.symbol ? [f.symbol] : [],
    })),
  ].sort((a, b) => b.ts - a.ts), [news.data, filings.data]);
  const rows = useMemo(() => {
    const set = want ? new Set(want) : null, w = find.trim().toLowerCase();
    return all.filter((s) =>
      (!set || s.tickers.some((t) => set.has(t))) && (kind === "ALL" || s.label === kind) && (!w || `${s.title} ${s.tickers.join(" ")}`.toLowerCase().includes(w)));
  }, [all, want, kind, find]);

  async function run() {
    const stories = rows.slice(0, 15);
    setAi({ busy: true, err: "", digest: null });
    try {
      const [{ aiSystem, chatComplete }, { checkDigest, digestPrompt }] = await Promise.all([import("@/lib/ai"), import("@/lib/digest")]);
      const txt = await chatComplete(
        [{ role: "system", content: aiSystem.wireBrief() }, { role: "user", content: digestPrompt(stories) }],
        { apiKey: store.getORKey(), model: store.getORModel() }
      );
      setAi({ busy: false, err: "", digest: { ...checkDigest(txt, stories), stories } });
    } catch (e: unknown) {
      setAi({ busy: false, err: e instanceof Error ? e.message : "AI DID NOT ANSWER", digest: null });
    }
  }
  const d = ai.digest;

  return (
    <div>
      <div className="dx-toolbar"><span className="dx-meta">STORIES AND NSE FILINGS</span><button className="dx-btn dx-ghost" aria-label="Refresh stories" onClick={() => { news.refresh(); filings.refresh(); }}>⟳ REFRESH</button></div>
      <div className="dx-col">
        <Pills ariaLabel="Companies" value={scope} onChange={(v) => { setScope(v); setShow(PAGE); }}
          items={[{ id: "ALL", label: "ALL" }, { id: "WATCH", label: `WATCHLIST ${mine.watch.length}` }, { id: "HELD", label: `PORTFOLIO ${mine.held.length}` }]} />
        <Pills ariaLabel="Tone" value={kind} onChange={(v) => { setKind(v); setShow(PAGE); }} items={KINDS} />
        <div className="dx-searchbar"><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="FILTER THESE STORIES" aria-label="Filter stories" /></div>
      </div>

      <div className="dx-card" style={{ marginTop: 10 }}>
        <div className="dx-inline">
          <span className="p-head">AI DIGEST</span>
          <span className="dx-spacer" />
          <button className="dx-btn" disabled={ai.busy || !rows.length} onClick={run}>{ai.busy ? "READING…" : "RUN"}</button>
        </div>
        {ai.err && <Note>{ai.err}</Note>}
        {d?.lines.map((l, i) => (
          <p key={i} style={{ margin: "8px 0 0", fontSize: 12.5 }}>
            {l.text} {l.cites.map((c) => <a key={c} href={d.stories[c - 1].link} target="_blank" rel="noopener noreferrer" aria-label={`Source: ${d.stories[c - 1].title}`}>[{c}]</a>)}
          </p>
        ))}
        {d && !d.lines.length && <Note>NO LINE COULD BE TIED TO A STORY, SO NOTHING IS SHOWN.</Note>}
        {d && d.dropped > 0 && <Note>{d.dropped} LINES REMOVED: NO SOURCE, OR A FIGURE NOT IN THE HEADLINE.</Note>}
      </div>

      {filings.error && <Note>NSE FILINGS DID NOT LOAD.</Note>}
      {news.error && all.length > 0 && <Note>THE NEWS FEED DID NOT ANSWER LAST TIME.</Note>}
      {news.loading && !news.data ? <Skeleton rows={6} height={64} />
        : news.error && !all.length ? <ErrorState what="WIRE" retry={news.refresh} detail={news.error} />
          : !rows.length ? <EmptyState title="NO STORY MATCHES" desc={want && !want.length ? "THAT LIST IS EMPTY." : "TRY ANOTHER FILTER."} />
            : (
              <div className="dx-list" style={{ marginTop: 10 }}>
                {rows.slice(0, show).map((s) => (
                  <div key={s.id} className="dx-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                    <a href={s.link} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, lineHeight: 1.4, color: "var(--text)" }}>{s.title}</a>
                    <span className="dx-inline">
                      {s.tickers.slice(0, 3).map((t) => <Link key={t} className="dx-sym" style={{ fontSize: 12, padding: "8px 0" }} href={`/s/${encodeURIComponent(t)}`}>{t.replace(/\.NS$/, "")}</Link>)}
                      <span className="dx-name dx-ellipsis">{s.source}{s.ts ? ` · ${ago(s.ts)}` : ""}</span>
                      <span className="dx-spacer" />
                      <span className={s.label === "BULL" ? "dx-up" : s.label === "BEAR" ? "dx-down" : "dx-faint"} style={{ fontSize: 10 }}>{s.label}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
      {rows.length > show && <button className="dx-btn dx-ghost" style={{ width: "100%", marginTop: 10 }} onClick={() => setShow(show + PAGE)}>SHOW MORE</button>}
      <Note>COMPANY TAGS COME FROM NAMES IN THE HEADLINE. BULL AND BEAR ARE WORD COUNTS, NOT ADVICE.</Note>
    </div>
  );
}
