"use client";

// CALENDAR (S12b) — desk 133's events as a day-by-day agenda.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { daysUntil, EVENT_KINDS, filterEvents, istToday, KIND_LABEL, toICS, type CalEvent, type EventKind } from "@/lib/calendar";
import { saveBlob } from "@/lib/export";
import { mySymbols, useCalendar } from "@/lib/useCalendar";
import { EmptyState, ErrorState, H, Note, Pills, Skeleton } from "../ui/Pills";
import Sheet from "../ui/Sheet";

const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const DAY = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const SPANS = [{ id: "7", label: "7D" }, { id: "30", label: "30D" }, { id: "90", label: "90D" }, { id: "365", label: "1Y" }];

export default function Agenda() {
  const router = useRouter();
  const [mine, setMine] = useState<string[]>([]);
  const [scope, setScope] = useState("ALL");
  const [span, setSpan] = useState("30");
  const [kind, setKind] = useState("");
  const [view, setView] = useState<CalEvent | null>(null);
  useEffect(() => { const m = mySymbols(); setMine([...new Set([...m.held, ...m.watch])]); }, []);
  const { events, legs, loading, reload } = useCalendar(mine);

  const today = istToday();
  const inSpan = useMemo(
    () => filterEvents(events, { kinds: new Set(EVENT_KINDS), symbols: scope === "MINE" ? new Set(mine) : null, from: today, to: plus(today, Number(span)) }),
    [events, scope, mine, today, span]
  );
  const kinds = useMemo(() => {
    const count = new Map<EventKind, number>();
    for (const e of inSpan) count.set(e.kind, (count.get(e.kind) ?? 0) + 1);
    return [{ id: "", label: `ALL ${inSpan.length}` }, ...EVENT_KINDS.filter((k) => count.has(k) || k === kind).map((k) => ({ id: k as string, label: `${KIND_LABEL[k]} ${count.get(k) ?? 0}` }))];
  }, [inSpan, kind]);
  const days = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    for (const e of inSpan) if (!kind || e.kind === kind) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return [...m];
  }, [inSpan, kind]);
  const shown = days.flatMap((d) => d[1]);
  const bad = legs.filter((l) => !l.ok);

  return (
    <div>
      <div className="dx-toolbar"><span className="dx-meta">IST DATES</span><button className="dx-btn dx-ghost" aria-label="Refresh events" onClick={reload} disabled={loading}>{loading ? "…" : "⟳ REFRESH"}</button></div>
      <div className="dx-col">
        <Pills ariaLabel="Securities" value={scope} onChange={setScope} items={[{ id: "ALL", label: "ALL COMPANIES" }, { id: "MINE", label: `MINE · ${mine.length}` }]} />
        <Pills ariaLabel="Window" value={span} onChange={setSpan} items={SPANS} />
        <Pills ariaLabel="Event type" value={kind} onChange={setKind} items={kinds} />
      </div>
      {bad.length > 0 && <Note>NO DATA FROM {bad.map((l) => l.source).join(", ")}. THEIR EVENTS ARE MISSING.{bad.some((l) => /FRED key/i.test(l.note ?? "")) && <> <a href="/preferences">ADD YOUR FREE FRED KEY</a></>}</Note>}

      {loading && !events.length ? <Skeleton rows={5} height={56} />
        : !events.length ? <ErrorState what="CALENDAR" retry={reload} />
          : !days.length ? <EmptyState title="NO EVENTS" desc="NOTHING MATCHES IN THIS WINDOW." />
            : days.map(([d, list]) => (
              <section key={d}>
                <H right={<span className="dx-faint" style={{ fontSize: 10 }}>{daysUntil(d, today) === 0 ? "TODAY" : `IN ${daysUntil(d, today)}D`}</span>}>
                  {DAY[new Date(`${d}T00:00:00Z`).getUTCDay()]} {d}
                </H>
                <div className="dx-list">
                  {list.map((e, i) => (
                    <button key={i} type="button" className="dx-row" onClick={() => setView(e)}>
                      <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                        <span className="dx-sym dx-ellipsis">{e.title}</span>
                        <span className="dx-name dx-ellipsis">{e.detail || e.source}</span>
                      </span>
                      <span className="dx-right"><span className="dx-badge dx-mute">{KIND_LABEL[e.kind]}</span></span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
      {shown.length > 0 && (
        <button className="dx-btn dx-ghost" style={{ marginTop: 12 }}
          onClick={() => saveBlob(new Blob([toICS(shown)], { type: "text/calendar;charset=utf-8" }), `bullion-calendar-${today}.ics`)}>
          SAVE {shown.length} EVENTS AS ICS
        </button>
      )}
      <Note>NSE&apos;S FREE FEEDS LIST ONLY THE NEWEST MEETINGS AND ACTIONS, SO SOME COMPANIES CAN BE MISSING.</Note>

      <Sheet open={!!view} onClose={() => setView(null)} title={view?.title ?? ""} half>
        {view && (
          <div className="dx-col">
            <span>{view.date} · {KIND_LABEL[view.kind]}{view.estimated ? " · ESTIMATED DATE" : ""}</span>
            {view.detail && <span className="dx-sub">{view.detail}</span>}
            <div className="dx-inline">
              {view.symbol && <button className="dx-btn" onClick={() => router.push(`/s/${encodeURIComponent(view.symbol as string)}`)}>OPEN {view.symbol.replace(/\.(NS|BO)$/, "")}</button>}
              {view.link && <a className="dx-btn dx-ghost" href={view.link} target="_blank" rel="noopener noreferrer">SOURCE ↗</a>}
            </div>
            <Note>SOURCE: {view.source}</Note>
          </div>
        )}
      </Sheet>
    </div>
  );
}
