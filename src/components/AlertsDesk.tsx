"use client";

// ALRT (102) — price, volume, indicator, calendar, filing and yield alerts.
// The engine (lib/alerts) and runner (lib/alertRunner) are shared with Droid;
// this desk only edits the list and reads the log.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExportButton } from "@/components/ExportKit";
import { ALERT_KINDS, alertState, fromDraft, KIND_SPEC, ruleText, type Alert, type AlertKind, type AlertLogRow } from "@/lib/alerts";
import { ALERT_EVENT, clearAlertLog, lastRun, readAlertLog, runAlerts, startAlertRunner, YIELD_IDS } from "@/lib/alertRunner";
import { istToday } from "@/lib/calendar";
import { store } from "@/lib/store";
import { normalizeTicker } from "@/lib/utils";

const right = { textAlign: "right" } as const;
const clock = (ts: number) => new Date(ts).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).toUpperCase();
const name = (a: { symbol: string }) => YIELD_IDS[a.symbol] ?? a.symbol.replace(/\.NS$/, "");

/** Mounted once in the root layout, so alerts run on every screen. */
export function AlertRunner() {
  useEffect(() => startAlertRunner(), []);
  return null;
}

export default function AlertsDesk({ symbol }: { symbol: string }) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [log, setLog] = useState<AlertLogRow[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [perm, setPerm] = useState("default");
  const [sym, setSym] = useState(symbol);
  const [kind, setKind] = useState<AlertKind>("above");
  const [value, setValue] = useState("");
  const [period, setPeriod] = useState("");
  const [text, setText] = useState("");
  const [days, setDays] = useState("");
  const [repeat, setRepeat] = useState(false);

  const pull = useCallback(() => { setAlerts(store.getAlerts()); setLog(readAlertLog()); }, []);
  useEffect(() => {
    pull();
    setReady(true);
    setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    window.addEventListener(ALERT_EVENT, pull);
    window.addEventListener("storage", pull);
    return () => { window.removeEventListener(ALERT_EVENT, pull); window.removeEventListener("storage", pull); };
  }, [pull]);
  useEffect(() => { if (!YIELD_IDS[sym]) setSym(symbol); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const save = (next: Alert[]) => { setAlerts(next); store.setAlerts(next); };
  const patch = (id: number, p: Partial<Alert>) => save(store.getAlerts().map((a) => (a.id === id ? { ...a, ...p } : a)));

  function pickKind(k: AlertKind) {
    const s = KIND_SPEC[k];
    setKind(k);
    setValue(isFinite(s.def) && !s.noValue ? String(s.def) : "");
    setPeriod(s.period ? String(s.period) : "");
    if (k === "yield") setSym("IN_10Y"); else if (YIELD_IDS[sym]) setSym(symbol);
  }

  async function check() {
    setBusy(true);
    await runAlerts();
    pull();
    setBusy(false);
  }

  function add() {
    const list = store.getAlerts();
    const a = fromDraft(list, { symbol: kind === "yield" ? sym : sym.trim() ? normalizeTicker(sym) : "", kind, value, period, text, days, repeat });
    if (typeof a === "string") return setErr(a);
    setErr("");
    save([...list, a]);
    void check();
  }

  const today = istToday();
  const rows = useMemo(() => {
    const rank = { HIT: 0, ARMED: 1, SNOOZED: 2, EXPIRED: 3, OFF: 4 };
    return alerts.map((a) => ({ a, st: alertState(a, today) })).sort((x, y) => rank[x.st] - rank[y.st] || y.a.id - x.a.id);
  }, [alerts, today]);
  const count = (s: string) => rows.filter((r) => r.st === s).length;
  const day = log.filter((l) => Date.now() - l.ts < 86_400_000).length;
  const spec = KIND_SPEC[kind];
  const run = lastRun();

  return (
    <div className="grid" style={{ gap: 10, gridTemplateColumns: "minmax(0,1fr)" }}>
      <div className="cells">
        <div className="cell"><div className="lbl">Armed</div><div className="val">{ready ? count("ARMED") : "—"}</div><div className="sub">CHECKED EVERY 60 S</div></div>
        <div className="cell"><div className="lbl">Hit, not cleared</div><div className="val">{ready ? count("HIT") : "—"}</div><div className="sub">{day} FIRED IN 24 H</div></div>
        <div className="cell"><div className="lbl">Snoozed</div><div className="val">{ready ? count("SNOOZED") : "—"}</div><div className="sub">BACK ON THEIR OWN</div></div>
        <div className="cell"><div className="lbl">Expired or off</div><div className="val">{ready ? count("EXPIRED") + count("OFF") : "—"}</div><div className="sub">RE-ARM BELOW</div></div>
        <div className="cell"><div className="lbl">Last check</div><div className="val" style={{ fontSize: 15 }}>{run.at ? clock(run.at) : "—"}</div><div className="sub"><button className="ghost" style={{ padding: "4px 10px" }} onClick={check} disabled={busy}>{busy ? "CHECKING…" : "CHECK NOW"}</button></div></div>
        <div className="cell"><div className="lbl">Popups</div><div className="val" style={{ fontSize: 15 }}>{perm === "granted" ? "ON" : perm === "denied" ? "BLOCKED" : perm === "unsupported" ? "NONE" : "OFF"}</div>
          <div className="sub">{perm === "default" ? <button className="ghost" style={{ padding: "4px 10px" }} onClick={() => Notification.requestPermission().then(setPerm)}>ENABLE</button> : perm === "denied" ? "ALLOW IN BROWSER SETTINGS" : "BROWSER NOTICE"}</div></div>
      </div>

      <div className="panel">
        <p className="p-head">Set an alert</p>
        <div className="toolbar" style={{ flexWrap: "wrap" }}>
          <select className="box" style={{ width: "auto", minWidth: 230 }} value={kind} onChange={(e) => pickKind(e.target.value as AlertKind)} aria-label="Condition">
            {ALERT_KINDS.map((k) => <option key={k} value={k}>{KIND_SPEC[k].label}</option>)}
          </select>
          {kind === "yield" ? (
            <select className="box" style={{ width: "auto" }} value={sym} onChange={(e) => setSym(e.target.value)} aria-label="Yield">
              {Object.entries(YIELD_IDS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}
            </select>
          ) : (
            <input className="box" style={{ width: 150 }} value={sym} onChange={(e) => setSym(e.target.value.toUpperCase())} placeholder="SECURITY" aria-label="Security" spellCheck={false} />
          )}
          {!spec.noValue && <input className="box" style={{ width: 130 }} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder={spec.hint} aria-label={spec.hint} inputMode="decimal" />}
          {spec.period !== undefined && <input className="box" style={{ width: 90 }} value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="DAYS" aria-label="Lookback days" title="LOOKBACK, TRADING DAYS" inputMode="numeric" />}
          {kind === "announce" && <input className="box" style={{ width: 170 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="WORD (OPTIONAL)" aria-label="Word the announcement must contain" />}
          <input className="box" style={{ width: 130 }} value={days} onChange={(e) => setDays(e.target.value)} placeholder="EXPIRES, DAYS" aria-label="Expires after days" inputMode="numeric" />
          <button type="button" className={`pill${repeat ? " active" : ""}`} aria-pressed={repeat} onClick={() => setRepeat(!repeat)} title="Stay armed after firing, at most once a day">REPEAT</button>
          <button className="btn" onClick={add}>+ ARM</button>
        </div>
        {err && <p className="neg" role="alert" style={{ marginTop: 8 }}>{err}</p>}
      </div>

      <div className="panel">
        <p className="p-head">Alerts — {alerts.length}</p>
        {!ready ? <p className="muted">READING ALERTS…</p> : rows.length === 0 ? <p className="muted">NO ALERTS YET. PICK A CONDITION ABOVE AND ARM IT.</p> : (
          <div className="scrollx">
            <table className="plain">
              <thead><tr><th>SEC</th><th>RULE</th><th>STATE</th><th>NOTE</th><th style={right}>EXPIRES</th><th style={right}>ACT</th></tr></thead>
              <tbody>
                {rows.map(({ a, st }) => (
                  <tr key={a.id}>
                    <td><span className="sec">{name(a)}</span></td>
                    <td>{ruleText(a)}{a.repeat ? <span className="faint"> · REPEATS</span> : null}</td>
                    <td><span className={`badge${st === "HIT" ? " ok" : st === "ARMED" ? " fnc" : ""}`}>{st}</span></td>
                    <td className="faint" style={{ maxWidth: 340, whiteSpace: "normal" }}>
                      {st === "HIT" || (a.repeat && a.lastHit) ? `${clock(a.lastHit ?? 0)} · ${log.find((l) => l.alertId === a.id)?.detail ?? "FIRED"}`
                        : st === "SNOOZED" ? `UNTIL ${clock(a.snoozeUntil ?? 0)}`
                        : run.gaps[a.id] ?? (a.kind === "yield" && typeof a.base === "number" ? `BASE ${a.base.toFixed(2)}%` : "")}
                    </td>
                    <td style={right}>{a.expires ?? "—"}</td>
                    <td style={{ ...right, whiteSpace: "nowrap" }}>
                      {st === "ARMED" && <button className="ghost" style={{ padding: "4px 8px" }} onClick={() => patch(a.id, { snoozeUntil: Date.now() + 3600_000 })}>1 H</button>}{" "}
                      {st === "ARMED" && <button className="ghost" style={{ padding: "4px 8px" }} onClick={() => patch(a.id, { snoozeUntil: Date.now() + 86_400_000 })}>1 D</button>}{" "}
                      {st === "SNOOZED" && <button className="ghost" style={{ padding: "4px 8px" }} onClick={() => patch(a.id, { snoozeUntil: undefined })}>WAKE</button>}{" "}
                      {st !== "SNOOZED" && <button className="ghost" style={{ padding: "4px 8px" }} onClick={() => patch(a.id, st === "ARMED" ? { active: false } : { active: true, triggered: false, expires: st === "EXPIRED" ? null : a.expires, base: null, created: new Date().toISOString(), lastHit: undefined })}>{st === "ARMED" ? "OFF" : "RE-ARM"}</button>}{" "}
                      <button className="ghost" style={{ padding: "4px 8px" }} aria-label={`Delete alert on ${name(a)}`} onClick={() => save(store.getAlerts().filter((x) => x.id !== a.id))}>DEL</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="faint" style={{ fontSize: 11 }}>1 H AND 1 D SNOOZE THE ALERT. RE-ARM COUNTS FROM NOW.</p>
      </div>

      <div className="panel">
        <p className="p-head">Alert log — {log.length}</p>
        {log.length === 0 ? <p className="muted">NOTHING HAS FIRED ON THIS DEVICE YET.</p> : (
          <>
            <div className="toolbar" style={{ marginBottom: 8 }}>
              <ExportButton desk="102" name="Alert log" build={() => ({ source: "ALERT LOG ON THIS DEVICE", fetchedAt: log[0]?.ts ?? null, head: ["FIRED", "SEC", "RULE", "DETAIL"], rows: log.map((l) => [new Date(l.ts).toISOString(), name(l), l.rule, l.detail]) })} />
              <button className="ghost" style={{ padding: "5px 9px", fontSize: 11 }} onClick={() => { clearAlertLog(); pull(); }}>CLEAR LOG</button>
            </div>
            <div className="scrollx" style={{ maxHeight: 360, overflow: "auto" }}>
              <table className="plain">
                <thead><tr><th>FIRED</th><th>SEC</th><th>RULE</th><th>DETAIL</th></tr></thead>
                <tbody>{log.slice(0, 200).map((l) => <tr key={l.id}><td>{clock(l.ts)}</td><td className="sec">{name(l)}</td><td>{l.rule}</td><td style={{ whiteSpace: "normal" }}>{l.detail}</td></tr>)}</tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <div className="panel panel-glow">
        <p className="p-head">What these alerts cover</p>
        <p style={{ margin: 0, fontSize: 12 }}>ALERTS RUN WHILE BULLION BOARD IS OPEN IN A TAB. INSTALLED ON ANDROID CHROME, THE PHONE ALSO CHECKS PRICE AND DAY-MOVE ALERTS WHEN CLOSED, OFTEN ONCE OR TWICE A DAY. CROSSES AND 52-WEEK BREAKS THAT HAPPENED WHILE IT WAS CLOSED ARE FOUND ON THE NEXT OPEN. A PRICE TOUCHED AND LEFT WHILE IT WAS CLOSED IS NOT.</p>
      </div>
      <p className="faint" style={{ fontSize: 11 }}>
        QUOTES ARE EXCHANGE DELAYED. TODAY&apos;S VOLUME IS A PART-DAY FIGURE UNTIL THE CLOSE. EX-DATES: NSE FILINGS AND YAHOO. ANNOUNCEMENTS: NSE FEED, WHICH RESTARTS EACH MIDNIGHT. INDIA YIELDS CHANGE ONLY WHEN RBI AUCTIONS. STORED IN THIS BROWSER ONLY.
      </p>
    </div>
  );
}
