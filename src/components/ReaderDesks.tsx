"use client";

import { ReadNoteGate } from "@/components/DeskPlanGate";
import { useEffect, useMemo, useRef, useState } from "react";
import { chatComplete, streamChat, aiSystem, untrusted } from "@/lib/ai";
import { store } from "@/lib/store";
import { userStorage } from "@/lib/profiles";

/* ---------------- wikipedia ---------------- */

export function WikiDesk() {
  const [q, setQ] = useState("NIFTY 50");
  const [results, setResults] = useState<Array<{ title: string; words: number }>>([]);
  const [article, setArticle] = useState<{ title: string; intro: string; body: string; link: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiOut, setAiOut] = useState("");
  const [aiLoading, setAiLoading] = useState(false);

  async function search(query: string = q) {
    setLoading(true); setArticle(null);
    try {
      const r = await fetch(`/api/wiki?q=${encodeURIComponent(query)}`);
      const j = await r.json();
      setResults(j.results ?? []);
    } catch { setResults([]); }
    finally { setLoading(false); }
  }

  async function open(title: string) {
    setLoading(true);
    try {
      const r = await fetch(`/api/wiki?title=${encodeURIComponent(title)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "open failed");
      setArticle(j);
    } catch { setArticle(null); }
    finally { setLoading(false); }
  }

  useEffect(() => { search("NIFTY 50"); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function financeLens() {
    if (!article) return;
    setAiLoading(true); setAiOut("");
    try {
      const txt = await chatComplete([
        { role: "system", content: aiSystem.financeLens() },
        { role: "user", content: `${untrusted("ARTICLE", `${article.title}\n${article.intro}`, 2200)}\nTASK: FINANCE LENS — WHAT A TRADER MUST KNOW IN 5 LINES + 1 RISK. USE ONLY ARTICLE FACTS.` },
      ], { apiKey: store.getORKey(), model: store.getORModel() });
      setAiOut(txt);
    } catch (e: any) {
      setAiOut(`AI ERR: ${e.message}`);
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="grid">
      <ReadNoteGate family="reader" title="How to use this desk" />
      <div className="panel panel-glow">
        <p className="p-head">Wikipedia — live search</p>
        <div className="toolbar">
          <input className="box" value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") search(); }} placeholder="SEARCH…" style={{ flex: 2 }} />
          <button className="btn" onClick={() => search()}>SEARCH</button>
        </div>
        {loading && <p className="muted">QUERYING…</p>}
        {!article && results.length > 0 && (
          <table className="plain" style={{ marginTop: 10 }}>
            <thead><tr><th>ARTICLE</th><th style={{ textAlign: "right" }}>WORDS</th></tr></thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.title} onClick={() => open(r.title)} style={{ cursor: "pointer" }}>
                  <td><a href="#" onClick={(e) => { e.preventDefault(); open(r.title); }}>{r.title.toUpperCase()}</a></td>
                  <td style={{ textAlign: "right" }}>{r.words?.toLocaleString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {article && (
        <div className="panel">
          <p className="p-head">{article.title.toUpperCase()}</p>
          <p style={{ fontSize: 13.5, lineHeight: 1.7, whiteSpace: "pre-wrap" }}>{article.intro}</p>
          <div className="toolbar" style={{ marginTop: 8 }}>
            <button className="ghost" onClick={() => setArticle(null)}>← RESULTS</button>
            <a href={article.link} target="_blank" rel="noreferrer"><button className="ghost">FULL ARTICLE ↗</button></a>
            <button className="btn" onClick={financeLens} disabled={aiLoading}>{aiLoading ? "…" : "FINANCE LENS"}</button>
          </div>
          {aiOut && <pre className="ai" style={{ marginTop: 10 }}>{aiOut}</pre>}
        </div>
      )}
    </div>
  );
}

/* ---------------- bible ---------------- */

const BIBLE_TRANS = [
  { id: "KJV", name: "KING JAMES" },
  { id: "ASV", name: "AMERICAN STANDARD" },
  { id: "WEB", name: "WORLD ENGLISH" },
  { id: "YLT", name: "YOUNG'S LITERAL" },
  { id: "LSV", name: "LITERAL STANDARD" },
  { id: "NKJV", name: "NEW KING JAMES" },
  { id: "ESV", name: "ENGLISH STANDARD" },
  { id: "NIV", name: "NEW INTERNATIONAL" },
  { id: "CEB", name: "COMMON ENGLISH" },
  { id: "NET", name: "NEW ENGLISH TRANSLATION" },
];

function storedTrans(): string {
  if (typeof window === "undefined") return "KJV";
  const t = userStorage.getItem("iss.bible.trans") ?? "KJV";
  return BIBLE_TRANS.some((x) => x.id === t) ? t : "KJV";
}

export function BibleDesk() {
  const [trans, setTrans] = useState(storedTrans);
  const [books, setBooks] = useState<Array<{ id: number; name: string; chapters: number }>>([]);
  const [book, setBook] = useState(43);
  const [chapter, setChapter] = useState(3);
  const [verses, setVerses] = useState<Array<{ n: number; text: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [aiOut, setAiOut] = useState("");
  const [aiLoading, setAiLoading] = useState(false);

  async function load(b = book, c = chapter, t = trans) {
    setLoading(true); setVerses([]); setAiOut("");
    try {
      const r = await fetch(`/api/bible?book=${b}&chapter=${c}&trans=${encodeURIComponent(t)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "load failed");
      setVerses(j.verses ?? []);
    } catch { setVerses([]); }
    finally { setLoading(false); }
  }

  // Book list follows the active translation (canon order differs per edition).
  useEffect(() => {
    let alive = true;
    fetch(`/api/bible?books=1&trans=${encodeURIComponent(trans)}`)
      .then((r) => r.json())
      .then((j) => { if (alive) setBooks(j.books ?? []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [trans]);

  useEffect(() => { load(43, 3, storedTrans()); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickTrans(t: string) {
    setTrans(t);
    try { userStorage.setItem("iss.bible.trans", t); } catch { /* quota */ }
    load(book, chapter, t);
  }

  const bookName = books.find((b) => b.id === book)?.name ?? `BOOK ${book}`;
  const maxCh = books.find((b) => b.id === book)?.chapters ?? 150;

  async function commentary() {
    if (!verses.length) return;
    setAiLoading(true); setAiOut("");
    try {
      const txt = await chatComplete([
        { role: "system", content: "YOU ARE A CONCISE STUDY ASSISTANT ON A TERMINAL. REPLY IN TERSE NUMBERED LINES, NO SERMON. CITE BOOK CHAPTER:VERSE YOU USE. FORMAT: 3-LINE COMMENTARY + 1 CROSS-REFERENCE. MAX 6 LINES." },
        { role: "user", content: `${bookName} ${chapter} (${trans}):\n${verses.slice(0, 12).map((v) => `${v.n}. ${v.text}`).join("\n")}\nTASK: 3-LINE COMMENTARY + 1 CROSS-REFERENCE.` },
      ], { apiKey: store.getORKey(), model: store.getORModel() });
      setAiOut(txt);
    } catch (e: any) {
      setAiOut(`AI ERR: ${e.message}`);
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="grid">
      <ReadNoteGate family="reader" title="How to use this desk" />
      <div className="panel panel-glow">
        <p className="p-head">Scripture — {trans} · bolls.life feed</p>
        <div className="toolbar">
          <select className="box" value={trans} onChange={(e) => pickTrans(e.target.value)} aria-label="Translation">
            {BIBLE_TRANS.map((t) => <option key={t.id} value={t.id}>{t.id} · {t.name}</option>)}
          </select>
          <select className="box" aria-label="Book" value={book} onChange={(e) => { const b = Number(e.target.value); setBook(b); setChapter(1); load(b, 1); }}>
            {books.map((b) => <option key={b.id} value={b.id}>{b.name.toUpperCase()}</option>)}
          </select>
          <input className="box" aria-label="Chapter" value={chapter} onChange={(e) => setChapter(Math.max(1, parseInt(e.target.value) || 1))} style={{ maxWidth: 90 }} inputMode="numeric" />
          <button className="btn" onClick={() => load()}>READ</button>
          <button className="ghost" onClick={() => { const c = Math.max(1, chapter - 1); setChapter(c); load(book, c); }}>←</button>
          <button className="ghost" onClick={() => { const c = Math.min(maxCh || chapter + 1, chapter + 1); setChapter(c); load(book, c); }}>→</button>
          <button className="ghost" onClick={commentary} disabled={aiLoading || !verses.length}>{aiLoading ? "…" : "COMMENTARY"}</button>
        </div>
        {loading && <p className="muted">LOADING {bookName} {chapter}…</p>}
      </div>
      <div className="panel">
        <p className="p-head">{bookName} {chapter} · {verses.length} verses</p>
        {!loading && verses.length === 0 && (
          <p className="muted">NO TEXT FOR THIS BOOK/CHAPTER IN {trans} — CHAPTER COUNTS DIFFER PER EDITION. PICK ANOTHER CHAPTER.</p>
        )}
        {verses.map((v) => (
          <p key={v.n} style={{ fontSize: 13.5, lineHeight: 1.7, margin: "0 0 8px 0" }}>
            <sup className="sec" style={{ marginRight: 8 }}>{v.n}</sup>{v.text}
          </p>
        ))}
        {aiOut && <pre className="ai" style={{ marginTop: 10 }}>{aiOut}</pre>}
      </div>
    </div>
  );
}

/* ---------------- text reader (.txt/.md upload) ---------------- */

const PAGE = 2200;

export function ReaderDesk() {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    try {
      const raw = userStorage.getItem("iss.reader");
      if (raw) {
        const j = JSON.parse(raw);
        setTitle(j.title ?? ""); setText(j.text ?? ""); setPage(j.page ?? 0);
      }
    } catch { /* empty */ }
  }, []);

  function openFile(f: File) {
    const rd = new FileReader();
    rd.onload = () => {
      const t = String(rd.result ?? "");
      setTitle(f.name.toUpperCase()); setText(t); setPage(0);
      try { userStorage.setItem("iss.reader", JSON.stringify({ title: f.name.toUpperCase(), text: t.slice(0, 900000), page: 0 })); } catch { /* quota */ }
    };
    rd.readAsText(f);
  }

  const pages = Math.max(1, Math.ceil(text.length / PAGE));
  const slice = text.slice(page * PAGE, page * PAGE + PAGE);
  const pct = ((page + 1) / pages) * 100;

  function go(p: number) {
    const np = Math.max(0, Math.min(pages - 1, p));
    setPage(np);
    try {
      const raw = userStorage.getItem("iss.reader");
      if (raw) {
        const j = JSON.parse(raw);
        userStorage.setItem("iss.reader", JSON.stringify({ ...j, page: np }));
      }
    } catch { /* ignore */ }
  }

  return (
    <div className="grid">
      <ReadNoteGate family="reader" title="How to use this desk" />
      <div className="panel panel-glow">
        <p className="p-head">Reader — device-local .txt / .md {title ? `· ${title}` : ""}</p>
        <div className="toolbar">
          <input
            type="file" accept=".txt,.md,.markdown" className="box"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); }}
          />
          {text && <span className="muted" style={{ fontSize: 12 }}>PG {page + 1}/{pages} · {pct.toFixed(0)}%</span>}
        </div>
        {text && (
          <div style={{ height: 6, background: "var(--track)", borderRadius: 2, marginTop: 10 }}>
            <div style={{ width: `${pct}%`, height: "100%", background: "var(--amber)", borderRadius: 2 }} />
          </div>
        )}
      </div>
      {text ? (
        <div className="panel">
          <p style={{ fontSize: 14, lineHeight: 1.8, whiteSpace: "pre-wrap" }}>{slice}</p>
          <div className="toolbar" style={{ marginTop: 10 }}>
            <button className="ghost" onClick={() => go(page - 1)}>← PREV</button>
            <button className="ghost" onClick={() => go(page + 1)}>NEXT →</button>
          </div>
        </div>
      ) : (
        <div className="panel"><p className="muted">NO BOOK LOADED — UPLOAD A .TXT/.MD FILE. EPUB BINARIES ARE NOT PARSEABLE IN-BROWSER; EXPORT AS TEXT FIRST. PROGRESS AUTOSAVES.</p></div>
      )}
    </div>
  );
}

/* ---------------- corporate documents (43) / chart launcher (42) ---------------- */

// The payload shape is the route's, not a copy of it: a second declaration here
// would drift the first time a field was added, and this desk is the only
// consumer. `import type` is erased at compile time, so nothing from the route
// module reaches the client bundle.
type DocsPayload = import("@/app/api/documents/route").DocumentsPayload;

/** Below this a filed text is boilerplate ("…is attached"), not commentary. */
const SUBSTANTIVE = 300;

const docDate = (ts: string | null) => {
  if (!ts) return "—";
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[2]} ${m[3]} ${m[1]}`;
  const d = Date.parse(ts.replace(" ", "T"));
  return isFinite(d) ? new Date(d).toISOString().slice(0, 10) : "—";
};

function DocumentsDesk({ symbol }: { symbol: string }) {
  const [months, setMonths] = useState(18);
  const [d, setD] = useState<DocsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [fam, setFam] = useState<string>("ALL");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  async function load(m: number) {
    setLoading(true); setErr("");
    try {
      const r = await fetch(`/api/documents?symbol=${encodeURIComponent(symbol)}&months=${m}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
      setD(j); setOpen(null); setFam("ALL");
    } catch (e: any) {
      setErr(e?.message ?? "FEED UNAVAILABLE"); setD(null);
    } finally { setLoading(false); }
  }

  useEffect(() => { load(months); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months, symbol]);

  const filings = d?.filings ?? [];
  const needle = q.trim().toUpperCase();
  const shown = useMemo(
    () => filings.filter((f) =>
      (fam === "ALL" || f.family === fam) &&
      (!needle || f.subject.toUpperCase().includes(needle) || f.family.includes(needle))),
    [filings, fam, needle]
  );
  // Ranked by how much the issuer actually wrote, not by date: on most listings
  // the recent filings are one-line Reg-30 boilerplate and the real explanation
  // sits further back, so a date-ordered panel would read as empty.
  const commentary = useMemo(
    () => filings
      .filter((f) => f.text && f.text.length >= SUBSTANTIVE)
      .sort((a, b) => (b.text!.length - a.text!.length) || (a.ts < b.ts ? 1 : -1))
      .slice(0, 8),
    [filings]
  );
  const boilerplate = useMemo(
    () => filings.filter((f) => f.text && f.text.length < SUBSTANTIVE).length,
    [filings]
  );
  // Resolved once: the read-out below used to call this per JSX node, which both
  // repeated the scan and defeated narrowing on `pdf` (string | null).
  const opened = useMemo(() => (open ? filings.find((f) => f.id === open) ?? null : null), [filings, open]);
  const [brief, setBrief] = useState("");
  const [briefBusy, setBriefBusy] = useState(false);
  const [briefErr, setBriefErr] = useState("");

  async function readTheRecord() {
    if (briefBusy) return;
    setBriefBusy(true); setBriefErr(""); setBrief("");
    try {
      // Only the SUBSTANTIVE filings go in. Feeding the model a page of Reg-30
      // one-liners alongside the real prose is how a summariser produces a
      // confident paragraph about nothing; the prompt also tells it to say so
      // when a filing is boilerplate, but not sending the boilerplate is cheaper
      // and more reliable than asking it to ignore it.
      const src = commentary.length
        ? commentary
        : filings.filter((f) => f.text).slice(0, 6);
      if (!src.length) throw new Error("NO FILED TEXT IN THIS WINDOW TO READ");
      const corpus = src
        .map((f) => `--- ${docDate(f.ts)} · ${f.headline} ---\n${f.text}`)
        .join("\n\n")
        .slice(0, 6000);
      const txt = await chatComplete(
        [
          { role: "system", content: aiSystem.filingBrief() },
          { role: "user", content: `SECURITY: ${d?.name ?? symbol} (${d?.base ?? symbol})\nFILINGS READ: ${src.length}, NEWEST ${docDate(src[0]!.ts)}\n\n${untrusted("FILINGS", corpus)}` },
        ],
        { apiKey: store.getORKey(), model: store.getORModel() }
      );
      setBrief(txt);
    } catch (e: any) {
      setBriefErr(e?.message ?? "READ UNAVAILABLE");
    } finally { setBriefBusy(false); }
  }

  if (loading && !d) {
    return (
      <div className="panel">
        <p className="p-head">Corporate documents — {symbol}</p>
        <p className="muted">PULLING THE EXCHANGE FILING RECORD…</p>
      </div>
    );
  }
  if (err) {
    return (
      <div className="panel">
        <p className="p-head">Corporate documents — {symbol}</p>
        <p className="neg">FILINGS FEED ERR: {err}</p>
        <div className="toolbar" style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => load(months)}>RETRY</button>
          <span className="faint" style={{ fontSize: 11 }}>NSE PUBLISHES ~2.5MB PER UNFILTERED REQUEST, SO THIS IS CACHED 15 MIN.</span>
        </div>
      </div>
    );
  }
  if (!d || (!d.ok && !d.filings.length)) {
    return (
      <div className="panel">
        <p className="p-head">Corporate documents — {symbol}</p>
        <p className="warn" style={{ fontSize: 12.5, lineHeight: 1.6 }}>{d?.error ?? "NO FILINGS."}</p>
        <div className="toolbar" style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => load(months)}>RETRY</button>
          <a href="https://www.nseindia.com/companies-listing/corporate-filings-announcements" target="_blank" rel="noreferrer">
            <button className="ghost">NSE ANNOUNCEMENTS ↗</button>
          </a>
        </div>
      </div>
    );
  }

  const cells = [
    ["COMPANY", d.name ?? "—", d.base],
    ["ISIN", d.isin ?? "—", d.venue ?? "—"],
    ["INDUSTRY", d.industry ?? "—", d.venue ? `NSE · ${d.venue}` : "—"],
    ["FILINGS", String(d.total), `${d.from} → ${d.to}`],
    ["WITH TEXT", String(d.withText), `${boilerplate} BOILERPLATE`],
    ["LATEST", docDate(d.latestAt), d.latestAt ? d.latestAt.slice(11, 16) + " IST" : "—"],
  ];

  return (
    <div className="doc-shell">
      <div className="cells">
        {cells.map(([l, v, s]) => (
          <div className="cell" key={l}>
            <div className="lbl">{l}</div>
            <div className="val" style={{ fontSize: l === "COMPANY" || l === "INDUSTRY" ? 14 : 19 }}>{v}</div>
            <div className="sub">{s}</div>
          </div>
        ))}
      </div>

      <div className="panel panel-glow">
        <p className="p-head">Filing record — NSE exchange disclosures, newest first</p>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <input
            className="box"
            value={q}
            onChange={(e) => setQ(e.target.value.toUpperCase())}
            placeholder="FILTER SUBJECT…"
            style={{ maxWidth: 260 }}
          />
          <div className="pills">
            <button className={`pill${fam === "ALL" ? " active" : ""}`} onClick={() => setFam("ALL")}>
              ALL {d.total}
            </button>
            {d.families.map((f) => (
              <button
                key={f.key}
                className={`pill${fam === f.key ? " active" : ""}`}
                onClick={() => setFam(fam === f.key ? "ALL" : f.key)}
                title={`${f.label} · latest ${docDate(f.latest)}`}
              >
                {f.label} {f.count}
              </button>
            ))}
          </div>
          <span className="doc-sp" />
          {[18, 36].map((m) => (
            <button key={m} className={`pill${months === m ? " active" : ""}`} onClick={() => setMonths(m)}>
              {m}M
            </button>
          ))}
          <button className="ghost" onClick={() => load(months)}>REFRESH</button>
        </div>

        <div className="scrollx">
          <table className="plain">
            <thead>
              <tr>
                <th>DATE</th>
                <th>FAMILY</th>
                <th>SUBJECT AS FILED</th>
                <th style={{ textAlign: "right" }}>TEXT</th>
                <th style={{ textAlign: "right" }}>SIZE</th>
                <th>PDF</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, 120).map((f) => {
                const isOpen = open === f.id;
                const tl = f.text ? f.text.length : 0;
                return (
                  <tr key={f.id} className={isOpen ? "active" : undefined}>
                    <td style={{ whiteSpace: "nowrap" }}>{docDate(f.ts)}</td>
                    <td><span className={`doc-fam doc-fam-${f.family.toLowerCase()}`}>{f.family}</span></td>
                    <td>
                      <button
                        className="doc-subj"
                        onClick={() => setOpen(isOpen ? null : f.id)}
                        title={isOpen ? "Collapse filed text" : "Read the text the issuer filed"}
                      >
                        {f.subject}
                      </button>
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {f.text ? (
                        <span className={tl >= SUBSTANTIVE ? "doc-sub" : "faint"}>{tl} ch</span>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }} className="faint">{f.size ?? "—"}</td>
                    <td>
                      {f.pdf ? (
                        <a href={f.pdf} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>PDF ↗</a>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {opened && (
          <div className="doc-read">
            <div className="doc-read-head">
              <span className="sec">{docDate(opened.ts)}</span>
              <span className="muted">{opened.headline}</span>
              <span className="doc-sp" />
              <span className="faint" style={{ fontSize: 10.5 }}>
                FILED WITH NSE · {opened.text?.length ?? 0} CHARS
                {opened.truncated ? " · CLAMPED AT 1400" : ""}
              </span>
            </div>
            <p className="doc-txt">{opened.text ?? "NO FILED TEXT — THIS DISCLOSURE ATTACHED A DOCUMENT ONLY."}</p>
            {opened.pdf && (
              <div className="toolbar" style={{ marginTop: 8 }}>
                <a href={opened.pdf} target="_blank" rel="noreferrer">
                  <button className="ghost">OPEN FILED PDF ↗</button>
                </a>
                {opened.xbrl && <span className="badge ok">XBRL FILED</span>}
              </div>
            )}
          </div>
        )}
        {shown.length === 0 && <p className="muted" style={{ marginTop: 10 }}>NO FILING MATCHES THIS FILTER.</p>}
        {shown.length > 120 && (
          <p className="faint" style={{ fontSize: 10.5, marginTop: 6 }}>
            SHOWING NEWEST 120 OF {shown.length} MATCHES — NARROW THE FAMILY OR SUBJECT FILTER TO SEE THE REST.
          </p>
        )}
      </div>

      <div className="panel">
        <p className="p-head">Management commentary — the issuer's own filed prose, ranked by substance</p>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <button className="cai-btn" style={{ marginTop: 0 }} onClick={readTheRecord} disabled={briefBusy}>
            {briefBusy ? "READING…" : "◈ AI BRIEF ON THE RECORD"}
          </button>
          {brief && <span className="faint" style={{ fontSize: 10.5 }}>GROUNDED IN {commentary.length || 6} FILED TEXTS · NOT ADVICE</span>}
        </div>
        {briefBusy && <p className="cai-busy">READING {commentary.length || 6} FILED TEXTS…</p>}
        {!briefBusy && briefErr && <p className="cai-err">{briefErr}</p>}
        {!briefBusy && brief && (
          <pre className="ai" style={{ marginTop: 4 }}>{brief}</pre>
        )}
        {commentary.length === 0 ? (
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.65 }}>
            NO SUBSTANTIVE FILED TEXT IN THIS WINDOW. MOST ISSUERS ATTACH THE DOCUMENT AND FILE ONE LINE OF
            REG-30 BOILERPLATE — {boilerplate} OF {d.withText} FILINGS CARRYING TEXT FALL UNDER {SUBSTANTIVE}
            CHARACTERS. WIDEN THE WINDOW TO 36M: THE LONGER EXPLANATIONS TEND TO BE FILED WHEN AN EXCHANGE
            ASKS A QUESTION, WHICH HAPPENS MONTHS AFTER THE EVENT.
          </p>
        ) : (
          <div className="doc-cards">
            {commentary.map((f) => (
              <div className="doc-card" key={f.id}>
                <div className="doc-card-top">
                  <span className="sec">{docDate(f.ts)}</span>
                  <span className={`doc-fam doc-fam-${f.family.toLowerCase()}`}>{f.family}</span>
                  <span className="doc-sp" />
                  <span className="faint" style={{ fontSize: 10 }}>{f.text!.length} CH</span>
                  {f.pdf && <a href={f.pdf} target="_blank" rel="noreferrer">PDF ↗</a>}
                </div>
                <p className="doc-card-h">{f.subject}</p>
                <p className="doc-txt">{f.text}</p>
              </div>
            ))}
          </div>
        )}
        <p className="doc-foot">
          FILED TEXT, NOT PARSED PDF. THIS IS WHAT THE ISSUER SUBMITTED TO THE EXCHANGE IN THE DISCLOSURE
          FIELD — VERBATIM, TRIMMED ONLY OF WHITESPACE AND CLAMPED AT 1,400 CHARACTERS. THE FORMAL
          &ldquo;MANAGEMENT DISCUSSION AND ANALYSIS&rdquo; CHAPTER IS A SECTION OF THE ANNUAL REPORT PDF, WHICH
          A BROWSER CANNOT PARSE; OPEN THE LINKED PDF TO READ IT IN FULL. WINDOW {d.from} → {d.to}.
        </p>
      </div>

      <div className="panel">
        <p className="p-head">Venue &amp; external record</p>
        <div className="toolbar">
          <a href={`https://www.nseindia.com/companies-listing/corporate-filings-announcements?symbol=${encodeURIComponent(d.base)}`} target="_blank" rel="noreferrer"><button className="ghost">NSE FILINGS ↗</button></a>
          <a href={`https://www.bseindia.com/corporates/ann.html`} target="_blank" rel="noreferrer"><button className="ghost">BSE ANNOUNCEMENTS ↗</button></a>
          <a href={`https://www.screener.in/company/${encodeURIComponent(d.base)}/`} target="_blank" rel="noreferrer"><button className="ghost">SCREENER.IN ↗</button></a>
          <a href={`https://www.moneycontrol.com/financials/${encodeURIComponent(d.base.toLowerCase())}/results/yearly/`} target="_blank" rel="noreferrer"><button className="ghost">MONEYCONTROL RESULTS ↗</button></a>
        </div>
        <p className="doc-foot">
          NSE ONLY, AND THAT IS A LIMITATION NOT A CHOICE. BSE&rsquo;S ANNOUNCEMENT API ANSWERS 403 WITHOUT A LIVE
          BROWSER SESSION, SO A .BO LISTING CANNOT BE READ SERVER-SIDE AND SAYS SO INSTEAD OF SHOWING AN EMPTY
          TABLE. SCREENER.IN&rsquo;S /documents/ PATH RETURNS 404 AND WAS REMOVED FROM THIS DESK — THE LINK WAS DEAD,
          NOT THE DOCUMENTS.
        </p>
      </div>
    </div>
  );
}

export function LinkDesk({ symbol, mode }: { symbol: string; mode: "charts" | "filings" }) {
  if (mode === "filings") return <DocumentsDesk symbol={symbol} />;
  const base = symbol.replace(/\.NS$|\.BO$/, "");
  const links: Array<[string, string]> = [
    ["TRADINGVIEW", `https://www.tradingview.com/chart/?symbol=${base.endsWith("BO") ? "BSE" : "NSE"}%3A${encodeURIComponent(base)}`],
    ["SCREENER.IN", `https://www.screener.in/company/${encodeURIComponent(base)}/`],
    ["YAHOO FINANCE", `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`],
    ["MONEYCONTROL", `https://www.moneycontrol.com/stocks/cptmarket/compsearchnew.php?search_data=&cid=&mbsearch_str=${encodeURIComponent(base)}`],
    ["TICKERTAPE", `https://www.tickertape.in/stocks/${encodeURIComponent(base)}`],
  ];
  return (
    <div className="panel panel-glow">
      <p className="p-head">Chart launcher — {symbol}</p>
      <div className="toolbar">
        {links.map(([label, url]) => (
          <a key={label} href={url} target="_blank" rel="noreferrer"><button className="ghost">{label} ↗</button></a>
        ))}
      </div>
      <p className="muted" style={{ fontSize: 11.5 }}>THIRD-PARTY CHARTING AND SCREENS — EACH OPENS THE SECURITY ON ITS OWN VENUE.</p>
    </div>
  );
}

/* ---------------- AI chat desk ---------------- */

interface Msg { role: "user" | "assistant"; text: string }

const TEMPLATES: Record<string, string> = {
  BLANK: "",
  EARNINGS: "READ THE LATEST EARNINGS FOR {TICKER} AT ₹{PX}: 3 TAKEAWAYS + GUIDANCE READ + 1 RED FLAG.",
  TECHNICAL: "TECHNICAL READ ON {TICKER} AT ₹{PX}: TREND + 2 LEVELS + INVALIDATION IN 5 LINES.",
  SCAN: "I HAVE ₹100,000. USING {TICKER} AT ₹{PX} AS ANCHOR: 1 SETUP + POSITION SIZE AT 1% RISK + STOP.",
};

interface DMsg extends Msg { time: string }

const nowHHMM = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function AIDesk({ symbol, mode }: { symbol: string; mode: "chat" | "tasks" }) {
  const [msgs, setMsgs] = useState<DMsg[]>([]);
  const [input, setInput] = useState("");
  const [tpl, setTpl] = useState("BLANK");
  const [busy, setBusy] = useState(false);
  const [px, setPx] = useState<number | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const abort = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch(`/api/quote?symbol=${encodeURIComponent(symbol)}`).then((r) => r.json()).then((j) => {
      if (!j.error) setPx(j.regularMarketPrice ?? null);
    }).catch(() => {});
    fetch("/api/ai/status").then((r) => r.json()).then((j) => {
      setHasKey(!!(j.hasServerKey || store.getORKey()));
    }).catch(() => setHasKey(!!store.getORKey()));
  }, [symbol]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, busy]);

  async function send(raw?: string) {
    const text = (raw ?? input).trim();
    if (!text || busy) return;
    setInput(""); setBusy(true);
    const umsg: DMsg = { role: "user", text, time: nowHHMM() };
    const amsg: DMsg = { role: "assistant", text: "", time: nowHHMM() };
    const history = [...msgs, umsg, amsg];
    setMsgs(history);
    abort.current = new AbortController();
    try {
      let full = "";
      await streamChat(
        [
          { role: "system", content: aiSystem.deskChatSecurity(symbol, px, mode === "tasks" ? "TASK EXECUTOR" : "AI CHAT") },
          ...history.slice(-12, -1).map((m) => ({ role: m.role, content: m.text }) as { role: "user" | "assistant"; content: string }),
        ],
        {
          model: store.getORModel(),
          apiKey: store.getORKey(),
          signal: abort.current.signal,
          onToken: (t) => {
            full += t;
            const snapshot = full;
            setMsgs((prev) => {
              const next = [...prev];
              next[next.length - 1] = { ...next[next.length - 1], text: snapshot };
              return next;
            });
          },
        }
      );
      if (!full) throw new Error("empty reply");
    } catch (e: any) {
      const msg = e?.name === "AbortError" ? "STOPPED." : `AI ERR: ${e.message}`;
      setMsgs((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, text: last.text || msg };
        return next;
      });
    } finally {
      setBusy(false);
      abort.current = null;
    }
  }

  function runTemplate() {
    if (tpl === "BLANK") return;
    send(TEMPLATES[tpl].replaceAll("{TICKER}", symbol).replaceAll("{PX}", px !== null ? String(px) : "?"));
  }

  function exportChat() {
    const txt = msgs.map((m) => `[${m.time}] ${m.role.toUpperCase()}:\n${m.text}`).join("\n\n");
    const blob = new Blob([`DESK CHAT — ${symbol}\n\n${txt}`], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `desk-chat-${symbol}-${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const approxTokens = Math.round(msgs.reduce((s, m) => s + m.text.length, 0) / 4);
  const sug = [
    `ANALYZE ${symbol}`,
    `TOP 3 RISKS — ${symbol}`,
    px !== null ? `LEVELS ABOVE ${px}` : "KEY LEVELS",
    "BULL VS BEAR CASE",
  ];

  return (
    <div className="panel panel-glow">
      <p className="p-head">
        {mode === "tasks" ? "Task executor" : "AI chat"} — {symbol}{px !== null ? ` @ ₹${px.toLocaleString("en-IN")}` : ""}
        <span className="faint" style={{ marginLeft: 8 }}>
          {hasKey === null ? "" : hasKey ? "● KEY OK" : "○ NO KEY — SET IN CONFIG"}
        </span>
      </p>
      {mode === "tasks" && (
        <div className="toolbar" style={{ marginBottom: 10 }}>
          {Object.keys(TEMPLATES).map((t) => (
            <button key={t} className={`pill${tpl === t ? " active" : ""}`} onClick={() => setTpl(t)}>{t}</button>
          ))}
          <button className="btn" onClick={runTemplate} disabled={busy || tpl === "BLANK"}>EXECUTE</button>
        </div>
      )}
      <div ref={listRef} style={{ display: "grid", gap: 8, marginBottom: 10, maxHeight: 460, overflowY: "auto" }}>
        {msgs.length === 0 && (
          <div>
            <p className="muted" style={{ fontSize: 12.5, margin: "0 0 4px 0" }}>
              STREAMING REPLIES · {px !== null ? "LIVE QUOTE ATTACHED" : "QUOTE LOADING…"} · HISTORY STAYS IN THIS TAB ONLY.
            </p>
            <div className="pills" style={{ marginTop: 8 }}>
              {sug.map((s) => (
                <button key={s} className="pill" style={{ fontSize: 11.5 }} onClick={() => send(s)}>{s}</button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ai-msg-you" : "ai-msg-ai"}>
            <div className="faint" style={{ fontSize: 10.5 }}>{m.role === "user" ? "YOU" : "DESK"} · {m.time}</div>
            <pre>{m.text}{busy && i === msgs.length - 1 && m.role === "assistant" ? "▊" : ""}</pre>
          </div>
        ))}
      </div>
      <div className="toolbar">
        <input
          className="box" value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") send(); }}
          placeholder="MESSAGE DESK… + ENTER" style={{ flex: 2 }}
        />
        {busy
          ? <button className="ghost" onClick={() => abort.current?.abort()}>STOP</button>
          : <button className="btn" onClick={() => send()}>SEND</button>}
      </div>
      <div className="toolbar" style={{ marginTop: 8 }}>
        <span className="faint" style={{ fontSize: 11 }}>
          {msgs.length >> 1} TURNS · ~{approxTokens.toLocaleString("en-IN")} TOKENS
        </span>
        <button className="ghost" style={{ padding: "4px 10px", fontSize: 11, marginLeft: "auto" }} onClick={exportChat} disabled={!msgs.length}>EXPORT</button>
        <button
          className="ghost" style={{ padding: "4px 10px", fontSize: 11 }}
          onClick={() => { if (!msgs.length || confirm("CLEAR SESSION?")) { abort.current?.abort(); setBusy(false); setMsgs([]); } }}
          disabled={!msgs.length}
        >CLEAR</button>
      </div>
    </div>
  );
}
