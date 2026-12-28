"use client";

// MORE (spec §S10) — every desk in groups, in-drawer search, ★ favorites,
// mode switch (SIMPLE/PRO/TERMINAL), Lite toggle, settings, about.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { switchProfile } from "@/components/ProfileGate";
import { useProfile } from "@/components/ProfilesPanel";
import { store } from "@/lib/store";
import { droidStore } from "../lib/droidStore";
import { useMounted } from "../lib/quotes";
import type { DroidMode } from "../lib/types";
import { ALL_DESKS, deskHref, DESK_GROUPS, GROUP_BLURB, GROUP_ORDER } from "../lib/categories";
import { H, Note } from "../ui/Pills";
import Tiles, { ASSET_TILES, TOOL_TILES, type Tile } from "../ui/Tiles";

const MINE: Tile[] = [
  { href: "/holdings", label: "Portfolio", icon: "portfolio" },
  { href: "/watchlist", label: "Watchlist", icon: "watch" },
  { href: "/notifications", label: "Alerts", icon: "bell" },
  { href: "/brief", label: "Morning brief", icon: "today" },
  { href: "/memos", label: "Notes", icon: "news" },
  { href: "/ai", label: "Ask AI", icon: "ai" },
  { href: "/preferences", label: "Settings", icon: "settings" },
  { href: "/search", label: "Search", icon: "search" },
];

export default function More() {
  const mounted = useMounted();
  const { me, count } = useProfile();
  const [mode, setMode] = useState<DroidMode>("simple");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string[]>([]);
  const [favs, setFavs] = useState<string[]>([]);

  useEffect(() => {
    if (!mounted) return;
    setMode(droidStore.getMode());
    setFavs(store.getFavorites());
  }, [mounted]);

  const termMode = mounted && mode === "terminal";
  const query = q.trim().toUpperCase();

  const groups = useMemo(() => {
    if (query) {
      return GROUP_ORDER.map((g) => ({
        g,
        items: (DESK_GROUPS[g] ?? []).filter(
          (d) =>
            d.m.label.toUpperCase().includes(query) ||
            d.m.category.toUpperCase().includes(query) ||
            (termMode && d.code.toUpperCase() === query)
        ),
      })).filter((x) => x.items.length);
    }
    return GROUP_ORDER.map((g) => ({ g, items: DESK_GROUPS[g] ?? [] }));
  }, [query, termMode]);

  const favDesks = ALL_DESKS.filter((d) => favs.includes(d.m.id));

  return (
    <div>
      <div className="dx-searchbar">
        <span className="dx-amber">⌕</span>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value.toUpperCase())}
          placeholder="FILTER DESKS…"
          aria-label="Filter desks"
        />
      </div>

      {!query && (
        <>
          {me && (count > 1 || me.pin) && (
            <button type="button" className="dx-row" onClick={switchProfile}>
              <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>PROFILE: {me.name}</span>
              <span className="dx-right dx-amber">{count > 1 ? "SWITCH" : "LOCK"}</span>
            </button>
          )}
          <H>TOOLS</H>
          <Tiles items={TOOL_TILES} />
          <H>OTHER MARKETS</H>
          <Tiles items={ASSET_TILES} />
          <H>YOURS</H>
          <Tiles items={MINE} />
        </>
      )}

      {favDesks.length ? (
        <>
          <H right={<span className="dx-faint" style={{ fontSize: 10 }}>FROM THE TERMINAL&apos;S ★</span>}>FAVORITES</H>
          <div className="dx-inline">
            {favDesks.map((d) => (
              <Link key={d.m.id} className="dx-pill" href={deskHref(d.m.id)}>
                ★ {d.m.label}
              </Link>
            ))}
          </div>
        </>
      ) : null}

      <H>{query ? "MATCHES" : `ALL ${ALL_DESKS.length} DESKS`}</H>
      <div className="dx-list">
        {groups.map(({ g, items }) => {
          const isOpen = !!query || open.includes(g);
          return (
            <div key={g} className="dx-list">
              <button type="button" className="dx-row" aria-expanded={isOpen} onClick={() => setOpen((o) => (o.includes(g) ? o.filter((x) => x !== g) : [...o, g]))}>
                <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <span style={{ fontWeight: 700, letterSpacing: "0.06em" }}>{g}</span>
                  <span className="dx-name dx-ellipsis">{GROUP_BLURB[g]}</span>
                </span>
                <span className="dx-right dx-amber">{items.length} {isOpen ? "▴" : "▾"}</span>
              </button>
              {isOpen &&
                items.map((d) => (
                  <Link key={d.m.id} href={deskHref(d.m.id)} className="dx-row" style={{ marginLeft: 10, width: "calc(100% - 10px)" }}>
                    <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                      <span className="dx-sym dx-ellipsis">{d.m.label}</span>
                      <span className="dx-name dx-ellipsis">{d.m.description || d.m.category}</span>
                    </span>
                    <span className="dx-right dx-faint">{termMode ? d.code : "›"}</span>
                  </Link>
                ))}
            </div>
          );
        })}
        {query && !groups.length ? <Note>NO DESK MATCHES “{query}”.</Note> : null}
      </div>

      <H>SETTINGS</H>
      <Link className="dx-row" href="/preferences">
        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span className="dx-sym">APP SETTINGS</span>
          <span className="dx-name">PROFILES · THEME · AI KEY · DATA SAVER · MODE</span>
        </span>
        <span className="dx-right dx-faint">›</span>
      </Link>

      <H>ABOUT</H>
      <Note>
        BULLION DROID IS THE MOBILE COMPANION TO BULLION BOARD — AN INDEPENDENT VISUAL AND
        FUNCTIONAL HOMAGE TO PROFESSIONAL TERMINALS. IT IS NOT AFFILIATED WITH, ENDORSED BY, OR
        CONNECTED TO ANY TERMINAL VENDOR. NO MARKS, LOGOS OR WORDMARKS OF ANY THIRD-PARTY TERMINAL
        APPEAR IN THIS PRODUCT.
      </Note>
      <Note>
        DATA: YAHOO, RSS WIRE, NSE PUBLIC ENDPOINTS (BETA) — GAPS RENDER AS {`—`}, NEVER AS A GUESS.
        NOT INVESTMENT ADVICE.
      </Note>
      <Link className="dx-row" href="/privacy"><span>PRIVACY</span><span className="dx-right dx-faint">›</span></Link>
      <Link className="dx-row" href="/terms"><span>TERMS</span><span className="dx-right dx-faint">›</span></Link>
    </div>
  );
}
