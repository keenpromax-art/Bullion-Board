"use client";

// Bullion Droid app shell: TopBar + (tablet rail) + content + BottomNav +
// SW registration + install prompt. Desktop ≥1200px renders children through
// with a single terminal link — the terminal stays the desktop experience.

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { DEFAULT_TICKER } from "@/lib/defaults";
import { whenIdle } from "@/lib/idle";
import { droidStore } from "../lib/droidStore";
import { checkOpenPing } from "../lib/openAlarm";
import { useIsDesktop, useIsTablet, useMounted } from "../lib/quotes";
import RegisterSW from "./RegisterSW";
import Icon, { type IconName } from "../ui/Icon";
import InstallPrompt from "./InstallPrompt";

const TABS = [
  { href: "/home", label: "TODAY", ico: "today" },
  { href: "/markets", label: "MARKETS", ico: "markets" },
  { href: "/watchlist", label: "WATCH", ico: "watch" },
  { href: "/holdings", label: "PORTFOLIO", ico: "portfolio" },
  { href: "/more", label: "DESKS", ico: "desks" },
] as const;

const TITLES: Array<[RegExp, string]> = [
  [/^\/$/, "BULLION DROID"],
  [/^\/home/, "TODAY"],
  [/^\/markets/, "MARKET PULSE"],
  [/^\/watchlist/, "WATCHLIST"],
  [/^\/s\//, "SECURITY"],
  [/^\/research\/.+/, "RESEARCH MODE"],
  [/^\/research/, "RESEARCH"],
  [/^\/ai/, "ASK AI"],
  [/^\/brief/, "MORNING BRIEF"],
  [/^\/notifications/, "ALERTS"],
  [/^\/more/, "DESKS"],
  [/^\/search/, "SEARCH"],
  [/^\/preferences/, "SETTINGS"],
  [/^\/memos/, "NOTES"],
  [/^\/chain/, "OPTION CHAIN"],
  [/^\/d\//, "DESK"],
  [/^\/holdings/, "PORTFOLIO"],
  [/^\/calendar/, "EVENT CALENDAR"],
  [/^\/screener/, "NSE SCREENER"],
  [/^\/wire/, "NEWS WIRE"],
  [/^\/fi\/bond\//, "BOND DETAIL"],
  [/^\/fi\/gsec/, "GOVERNMENT BONDS"],
  [/^\/fi\/screener/, "BOND SCREENER"],
  [/^\/fi\/curve/, "YIELD CURVE"],
  [/^\/fi\/credit/, "CREDIT MONITOR"],
  [/^\/fi\/auctions/, "AUCTIONS"],
  [/^\/fi\/portfolio/, "PORTFOLIO RISK"],
  [/^\/fi\/value/, "RELATIVE VALUE"],
  [/^\/fi\/money/, "MONEY MARKET"],
  [/^\/fi/, "FIXED INCOME"],
];

const TOP_LEVEL = new Set<string>(TABS.map((t) => t.href));

export default function DroidShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const mounted = useMounted();
  const isTablet = useIsTablet();
  const isDesktop = useIsDesktop();
  const [mode, setMode] = useState<"simple" | "pro">("simple");
  const [lite, setLite] = useState(false);
  const [unread, setUnread] = useState(0);

  const hydrate = useCallback(() => {
    try {
      const m = droidStore.getMode();
      setMode(m === "pro" ? "pro" : "simple");
      setLite(droidStore.isLite());
      setUnread(droidStore.unreadCount());
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    hydrate();
    const onStorage = () => hydrate();
    window.addEventListener("storage", onStorage);
    const t = window.setInterval(() => setUnread(droidStore.unreadCount()), 30_000);
    const t2 = window.setInterval(() => void checkOpenPing(), 30_000);
    void checkOpenPing();
    return () => {
      window.removeEventListener("storage", onStorage);
      window.clearInterval(t);
      window.clearInterval(t2);
    };
  }, [hydrate]);

  // Opening a stock is the likeliest next tap, so its screen is downloaded early
  // (the code only, no prices). Data-saver mode skips it.
  useEffect(() => (droidStore.isLite() ? undefined : whenIdle(() => router.prefetch(`/s/${DEFAULT_TICKER}`))), [router]);

  const title = useMemo(() => {
    const hit = TITLES.find(([re]) => re.test(pathname));
    if (hit) return hit[1];
    if (/^\/d\//.test(pathname)) return "DESK";
    return "BULLION DROID";
  }, [pathname]);

  const showBack = mounted && !TOP_LEVEL.has(pathname) && pathname !== "/";

  // Desktop: children pass through — droid chrome stays out of the terminal.
  if (mounted && isDesktop) {
    return (
      <div className="dx" data-lite={lite ? "1" : "0"} id="droid-root">
        <div style={{ maxWidth: 980, margin: "0 auto", padding: "18px 16px 40px" }}>
          <div className="dx-inline" style={{ marginBottom: 14 }}>
            <span className="dx-amber" style={{ fontWeight: 700, letterSpacing: "0.06em" }}>
              ◈ BULLION DROID
            </span>
            <span className="dx-spacer" />
            <Link className="dx-btn dx-ghost" href="/terminal">
              OPEN TERMINAL ▦
            </Link>
          </div>
          {children}
        </div>
        <InstallPrompt />
      </div>
    );
  }

  return (
    <div className="dx" data-lite={lite ? "1" : "0"} id="droid-root">
      <header className="dx-topbar">
        {showBack ? (
          <button className="dx-iconbtn" aria-label="Back" onClick={() => (window.history.length > 1 ? router.back() : router.push("/home"))}>
            <Icon name="back" />
          </button>
        ) : (
          <span className="dx-brand" aria-hidden>
            <span className="dx-mark">◈</span>
          </span>
        )}
        <h1 className="dx-title">{title}</h1>
        {mode === "pro" ? <span className="dx-mode-chip">PRO</span> : null}
        <Link className="dx-iconbtn" href="/search" aria-label="Search securities and desks">
          <Icon name="search" />
        </Link>
        <Link className="dx-iconbtn" href="/ai" aria-label="Ask AI">
          <Icon name="ai" />
        </Link>
        <Link className="dx-iconbtn" href="/notifications" aria-label="Alerts">
          <Icon name="bell" />
          {unread > 0 ? <span className="dx-dot" /> : null}
        </Link>
      </header>

      <div className="dx-body">
        {isTablet ? (
          <aside className="dx-rail" aria-label="Navigation rail">
            <nav className="dx-col" style={{ gap: 2 }}>
              {[...TABS, { href: "/research", label: "RESEARCH", ico: "news" }, { href: "/ai", label: "ASK AI", ico: "ai" }].map((t) => (
                <Link
                  key={t.href}
                  href={t.href}
                  className="dx-row"
                  style={pathname.startsWith(t.href) ? { borderColor: "var(--dx-amber)", color: "var(--dx-amber)" } : undefined}
                >
                  <Icon name={t.ico as IconName} size={18} />
                  <span style={{ letterSpacing: "0.06em" }}>{t.label}</span>
                </Link>
              ))}
            </nav>
          </aside>
        ) : null}

        <main className="dx-scroll dx-page">{children}</main>
      </div>

      <nav className="dx-nav" aria-label="Primary">
        {TABS.map((t) => {
          const on = pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              className={on ? "dx-on" : ""}
              aria-current={on ? "page" : undefined}
              onClick={(e) => {
                if (pathname !== t.href) return;
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <Icon name={t.ico} />
              {t.label}
            </Link>
          );
        })}
      </nav>

      <RegisterSW />
      <InstallPrompt />
    </div>
  );
}
