"use client";

// Alert creation sheet (spec §S13/§18) — writes the SAME Alert shape the
// desktop /alerts desk reads (iss.alerts), so both surfaces stay in sync.

import { useEffect, useState } from "react";
import { store } from "@/lib/store";
import { ALERT_KINDS, fromDraft, KIND_SPEC, ruleText, type Alert, type AlertKind } from "@/lib/alerts";
import { runAlerts } from "@/lib/alertRunner";
import Sheet from "./Sheet";
import { inr } from "../lib/format";

// Yields belong to a rate, not to the security this sheet opened on.
const KINDS = ALERT_KINDS.filter((k) => k !== "yield");

export default function AlertSheet({
  open,
  onClose,
  symbol,
  current,
}: {
  open: boolean;
  onClose: () => void;
  symbol: string;
  current?: number | null;
}) {
  const [kind, setKind] = useState<AlertKind>("above");
  const [value, setValue] = useState("");
  const [period, setPeriod] = useState("");
  const [text, setText] = useState("");
  const [days, setDays] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [saved, setSaved] = useState<Alert | null>(null);
  const [err, setErr] = useState("");
  const spec = KIND_SPEC[kind];

  function pick(k: AlertKind) {
    const s = KIND_SPEC[k];
    setKind(k);
    setErr("");
    setPeriod(s.period ? String(s.period) : "");
    const px = current && isFinite(current) ? current : null;
    setValue(s.noValue ? "" : isFinite(s.def) ? String(s.def) : px ? String(Math.round(px * (k === "above" ? 1.01 : 0.99))) : "");
  }

  useEffect(() => {
    if (open) {
      setSaved(null);
      setText("");
      setDays("");
      setRepeat(false);
      pick("above");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, symbol]);

  function save() {
    const list = store.getAlerts();
    const a = fromDraft(list, { symbol, kind, value, period, text, days, repeat });
    if (typeof a === "string") return setErr(a);
    store.setAlerts([...list, a]);
    if (!store.getAlerts().some((x) => x.id === a.id)) return setErr("STORAGE UNAVAILABLE");
    setErr("");
    setSaved(a);
    void runAlerts();
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={saved ? "ALERT CREATED" : `SET ALERT · ${symbol.replace(/\.(NS|BO)$/, "")}`}
      half
      footer={
        saved ? (
          <button className="dx-btn" style={{ flex: 1 }} onClick={onClose}>
            DONE
          </button>
        ) : (
          <>
            <button className="dx-btn" style={{ flex: 1 }} onClick={save}>
              CREATE ALERT
            </button>
            <button className="dx-btn dx-ghost" onClick={onClose}>
              CANCEL
            </button>
          </>
        )
      }
    >
      {saved ? (
        <div>
          <div className="dx-sec-px" style={{ fontSize: 24 }}>{symbol.replace(/\.(NS|BO)$/, "")}</div>
          <div style={{ color: "var(--dx-amber)", marginTop: 4 }}>{ruleText(saved)}</div>
          <div className="dx-sec-meta" style={{ marginTop: 4 }}>
            CURRENT {current ? inr(current, 2) : "—"}{saved.expires ? ` · UNTIL ${saved.expires}` : ""}{saved.repeat ? " · REPEATS" : ""}
          </div>
          <div className="dx-note" style={{ marginTop: 12 }}>
            YOU&apos;LL BE NOTIFIED WHEN THE CONDITION IS TRIGGERED WHILE THE APP IS OPEN.
            THE SAME LIST SHOWS ON THE ALERTS DESK IN THIS BROWSER.
          </div>
        </div>
      ) : (
        <div className="dx-col">
          <div className="dx-searchbar">
            <select value={kind} onChange={(e) => pick(e.target.value as AlertKind)} aria-label="Condition">
              {KINDS.map((k) => <option key={k} value={k}>{KIND_SPEC[k].label}</option>)}
            </select>
          </div>
          {!spec.noValue ? (
            <div className="dx-searchbar">
              {spec.unit ? <span className="dx-amber">{spec.unit}</span> : null}
              <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={spec.hint} aria-label={spec.hint} />
            </div>
          ) : null}
          {spec.period !== undefined ? <div className="dx-searchbar"><input inputMode="numeric" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="LOOKBACK DAYS" aria-label="Lookback days" /></div> : null}
          {kind === "announce" ? <div className="dx-searchbar"><input inputMode="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="WORD IT MUST CONTAIN (OPTIONAL)" aria-label="Word the announcement must contain" /></div> : null}
          <div className="dx-searchbar"><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} placeholder="EXPIRES AFTER DAYS (OPTIONAL)" aria-label="Expires after days" /></div>
          <div className="dx-pills">
            <button className={`dx-pill${repeat ? " dx-on" : ""}`} aria-pressed={repeat} onClick={() => setRepeat(!repeat)}>REPEAT, ONCE A DAY</button>
          </div>
          {current && isFinite(current) ? (
            <div className="dx-note">CURRENT LAST {inr(current, 2)}</div>
          ) : null}
          {err ? <div className="dx-note" style={{ color: "var(--dx-red)" }}>{err}</div> : null}
        </div>
      )}
    </Sheet>
  );
}
