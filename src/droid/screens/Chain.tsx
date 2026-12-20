"use client";

// OPTION CHAIN (S18) — the ladder from the security page for any NSE contract,
// indices one tap away. Same /api/ochain feed as desk 110.

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Pills } from "../ui/Pills";
import { INDEX_CHAINS, OptionsSection } from "./securitySections";

export default function Chain() {
  const router = useRouter();
  const symbol = (useSearchParams().get("symbol") || "NIFTY").toUpperCase();
  const [text, setText] = useState("");
  const open = (s: string) => router.replace(`/chain?symbol=${encodeURIComponent(s)}`, { scroll: false });

  return (
    <div>
      <form className="dx-searchbar" style={{ marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); if (text.trim()) { open(text.trim().toUpperCase()); setText(""); } }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`SHOWING ${symbol.replace(/\.(NS|BO)$/, "")} · TYPE A STOCK`} aria-label="Contract" autoCapitalize="characters" enterKeyHint="go" />
        {text.trim() ? <button className="dx-btn" type="submit">GO</button> : null}
      </form>
      <Pills ariaLabel="Index" value={symbol} onChange={open} items={INDEX_CHAINS.map((s) => ({ id: s, label: s }))} />
      <div style={{ height: 10 }} />
      <OptionsSection key={symbol} symbol={symbol} price={null} />
    </div>
  );
}
