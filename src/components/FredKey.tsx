"use client";

import { useState } from "react";
import { store } from "@/lib/store";

const KEY_PAGE = "https://fred.stlouisfed.org/docs/api/api_key.html";
const TERMS = "https://fred.stlouisfed.org/docs/api/terms_of_use.html";

/** The notice FRED's terms ask every app to show. */
export function FredNotice() {
  return (
    <p className="faint" style={{ fontSize: 10.5, margin: "6px 0 0 0" }}>
      SOURCE: FRED, FEDERAL RESERVE BANK OF ST. LOUIS. This product uses the FRED® API but is not endorsed or certified by the
      Federal Reserve Bank of St. Louis. By using FRED data here you agree to the{" "}
      <a href={TERMS} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>FRED® API Terms of Use</a>.
    </p>
  );
}

/** Shown in place of FRED data until the reader adds their own key. */
export function FredKeyForm({ onSaved }: { onSaved: () => void }) {
  const [key, setKey] = useState("");
  const save = () => {
    if (!key.trim()) return;
    store.setFredKey(key.trim());
    onSaved();
  };
  return (
    <div>
      <p className="p-head">Add your FRED key</p>
      <p className="muted" style={{ fontSize: 12.5 }}>
        THIS DATA COMES FROM FRED WITH YOUR OWN KEY. IT IS FREE AND NEEDS NO CARD.{" "}
        <a href={KEY_PAGE} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>GET A KEY ↗</a>
      </p>
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input
          className="box" value={key} onChange={(e) => setKey(e.target.value)} placeholder="32-CHARACTER KEY"
          type="password" autoComplete="off" spellCheck={false} aria-label="Your FRED key" style={{ flex: 1, minWidth: 0 }}
        />
        <button className="btn" type="submit" disabled={!key.trim()}>SAVE</button>
      </form>
      <p className="faint" style={{ fontSize: 10.5, margin: 0 }}>KEPT IN THIS BROWSER ONLY. CHANGE IT ANY TIME IN SETTINGS.</p>
      <FredNotice />
    </div>
  );
}
