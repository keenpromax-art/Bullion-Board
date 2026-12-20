// Where every number comes from. One map of route → upstream source, one map of
// desk → routes, and a small client log of when each route last answered.
// The export kit stamps files with it and the SRC desk (141) prints it, so the
// two can never tell a reader different things.

export interface RouteSource {
  source: string;
  /** How far behind the live market the upstream itself runs. */
  delay: string;
  /** How long our server may reuse an answer before asking again. */
  refresh: string;
}

// Longest matching prefix wins, so a sub-route can override its parent.
export const ROUTE_SOURCES: Record<string, RouteSource> = {
  "/api/quote": { source: "YAHOO FINANCE CHART FEED", delay: "EXCHANGE DELAYED", refresh: "60 S" },
  "/api/history": { source: "YAHOO FINANCE CHART FEED", delay: "EXCHANGE DELAYED", refresh: "60 S" },
  "/api/market": { source: "YAHOO FINANCE CHART FEED", delay: "EXCHANGE DELAYED", refresh: "60 S" },
  "/api/guided/home": { source: "YAHOO FINANCE CHART FEED", delay: "EXCHANGE DELAYED", refresh: "30 S" },
  "/api/analysis": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "EXCHANGE DELAYED", refresh: "60 S" },
  "/api/backtest": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "END OF DAY", refresh: "ON LOAD" },
  "/api/breadth": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "EXCHANGE DELAYED", refresh: "ON LOAD" },
  "/api/corr": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "END OF DAY", refresh: "ON LOAD" },
  "/api/pair": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "END OF DAY", refresh: "ON LOAD" },
  "/api/pairs": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "END OF DAY", refresh: "60 S" },
  "/api/sector": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "END OF DAY", refresh: "ON LOAD" },
  "/api/screener": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "EXCHANGE DELAYED", refresh: "1 H" },
  "/api/dividendcapture": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "END OF DAY", refresh: "1 H" },
  "/api/events": { source: "YAHOO FINANCE DIVIDENDS AND SPLITS", delay: "AFTER THE EX-DATE", refresh: "1 H" },
  "/api/dividends": { source: "YAHOO FINANCE DIVIDENDS AND SPLITS", delay: "AFTER THE EX-DATE", refresh: "1 H" },
  "/api/company": { source: "YAHOO FINANCE COMPANY PROFILE", delay: "LATEST FILING", refresh: "10 MIN" },
  "/api/analyst": { source: "YAHOO FINANCE ANALYST ESTIMATES", delay: "AS PUBLISHED", refresh: "10 MIN" },
  "/api/estimates": { source: "YAHOO FINANCE ANALYST ESTIMATES", delay: "AS PUBLISHED", refresh: "10 MIN" },
  "/api/universe": { source: "YAHOO FINANCE SCREENER", delay: "BUILD DATE ON DESK", refresh: "24 H" },
  "/api/lookup": { source: "YAHOO FINANCE SYMBOL SEARCH", delay: "NONE", refresh: "2 MIN" },
  "/api/statements": { source: "SCREENER.IN · YAHOO FINANCE", delay: "LATEST FILING", refresh: "6 H" },
  "/api/schedule": { source: "SCREENER.IN", delay: "LATEST FILING", refresh: "ON LOAD" },
  "/api/ownership": { source: "SCREENER.IN SHAREHOLDING", delay: "LATEST QUARTER", refresh: "6 H" },
  "/api/nb": { source: "YAHOO FINANCE · COMPUTED ON BULLION BOARD", delay: "END OF DAY", refresh: "1 H" },
  "/api/nb/ipo": { source: "SCREENER.IN IPO BOARDS", delay: "AS PUBLISHED", refresh: "1 H" },
  "/api/ochain": { source: "NSE OPTION CHAIN", delay: "NSE WEBSITE DELAY", refresh: "60 S" },
  "/api/documents": { source: "NSE CORPORATE FILINGS", delay: "AS FILED", refresh: "15 MIN" },
  "/api/filings": { source: "NSE FILINGS · SEC EDGAR", delay: "AS FILED", refresh: "24 H" },
  "/api/opening": { source: "YAHOO FINANCE · NSE PRE-OPEN", delay: "EXCHANGE DELAYED", refresh: "60 S" },
  "/api/news": { source: "PUBLISHER RSS · GOOGLE NEWS · YAHOO NEWS", delay: "AS PUBLISHED", refresh: "ON LOAD" },
  "/api/article": { source: "PUBLISHER PAGE", delay: "AS PUBLISHED", refresh: "ON LOAD" },
  "/api/macro": { source: "FRED, ST. LOUIS FED", delay: "AS RELEASED", refresh: "12 H" },
  "/api/macro/calendar": { source: "FRED RELEASE CALENDAR", delay: "AS SCHEDULED", refresh: "ON LOAD" },
  "/api/announcements": { source: "NSE CORPORATE ANNOUNCEMENTS RSS", delay: "AS FILED", refresh: "3 MIN" },
  "/api/calendar": { source: "NSE RSS · NSE CONTRACT LIST · RBI · YAHOO FINANCE", delay: "AS PUBLISHED", refresh: "3 MIN TO 24 H" },
  "/api/nsescreen": { source: "YAHOO FINANCE SCREENER · NSE EQUITY LIST", delay: "LAST NSE CLOSE", refresh: "DAILY AFTER 16:00 IST" },
  "/api/fxboard": { source: "YAHOO FINANCE · RBI / FBIL REFERENCE RATES", delay: "EXCHANGE DELAYED · REFERENCE ONCE A DAY", refresh: "ON LOAD" },
  "/api/mf": { source: "AMFI NAV FILE · NSE PRICE FILE", delay: "LAST PUBLISHED NAV", refresh: "1 TO 2 H" },
  "/api/flows": { source: "NSE DERIVATIVES ARCHIVE", delay: "END OF DAY", refresh: "20 MIN" },
  "/api/flows/cash": { source: "NSDL FPI REPORTS · SEBI FUND TRADES", delay: "ONE SESSION OR MORE", refresh: "30 MIN" },
  "/api/live": { source: "SAME FEEDS AS THE SCREENER AND MONITORS", delay: "EXCHANGE DELAYED", refresh: "WHEN THE SHEET REFRESHES" },
  "/api/fi": { source: "RBI · NSE DEBT SEGMENT · US TREASURY · FRED · ECB · NY FED", delay: "END OF DAY", refresh: "SEE DESK" },
  "/api/poly": { source: "POLYMARKET", delay: "NONE", refresh: "5 MIN" },
  "/api/politicians": { source: "US HOUSE AND SENATE · UK PARLIAMENT · MYNETA", delay: "AS DISCLOSED", refresh: "SEE DESK" },
  "/api/wiki": { source: "WIKIPEDIA", delay: "NONE", refresh: "1 H" },
  "/api/bible": { source: "BOLLS.LIFE", delay: "NONE", refresh: "24 H" },
  "/api/ai": { source: "OPENROUTER MODEL OUTPUT", delay: "NONE", refresh: "ON REQUEST" },
};

// Desks whose routes differ from the generic /api/analysis/[id] fallback.
const DESK_ROUTES: Record<string, string[]> = {
  "11": ["/api/company"], "12": ["/api/statements", "/api/company", "/api/estimates"],
  "13": ["/api/statements"], "14": ["/api/statements"], "15": ["/api/statements"], "16": ["/api/statements"],
  "17": ["/api/company", "/api/history"], "18": ["/api/company", "/api/statements"], "19": ["/api/company", "/api/statements"],
  "20": ["/api/statements"], "22": ["/api/history", "/api/statements", "/api/ochain"], "27": ["/api/pairs"],
  "30": ["/api/backtest"], "34": ["/api/news"], "35": ["/api/sector"], "37": ["/api/news"],
  "38": ["/api/macro", "/api/macro/calendar"], "39": ["/api/ownership"], "40": ["/api/dividends"],
  "41": ["/api/news"], "42": [], "43": ["/api/documents"], "44": ["/api/news"], "45": ["/api/news"], "46": ["/api/news"],
  "47": ["/api/news", "/api/announcements"], "48": ["/api/pairs"], "49": ["/api/bible"], "51": ["/api/wiki"],
  "53": ["/api/market"], "64": ["/api/statements"], "65": ["/api/news"], "66": ["/api/ai"], "67": ["/api/screener"],
  "68": ["/api/backtest"], "71": ["/api/ai"], "72": ["/api/news"], "73": ["/api/poly"], "75": ["/api/screener"],
  "76": ["/api/nb"], "77": ["/api/nb"], "78": ["/api/nb"], "79": ["/api/nb"], "80": ["/api/nb"], "81": ["/api/nb"],
  "82": ["/api/nb"], "83": ["/api/nb/ipo"], "84": ["/api/nb"],
  "101": ["/api/history", "/api/events", "/api/mf"], "102": ["/api/quote", "/api/history", "/api/calendar", "/api/announcements", "/api/fi"],
  "103": ["/api/history"], "104": ["/api/corr"], "105": ["/api/history"], "106": ["/api/history", "/api/events"],
  "107": ["/api/breadth"], "108": [], "109": ["/api/opening"], "110": ["/api/ochain"],
  "111": ["/api/macro", "/api/macro/calendar"], "112": ["/api/analyst"],
  "113": ["/api/company", "/api/statements"], "114": [], "115": [], "116": ["/api/universe"],
  "133": ["/api/calendar", "/api/nb/ipo", "/api/macro/calendar"],
  "134": ["/api/history", "/api/company", "/api/statements", "/api/calendar"],
  "135": ["/api/nsescreen"], "136": ["/api/history", "/api/nsescreen", "/api/corr", "/api/fi"], "137": ["/api/quote", "/api/history", "/api/calendar"],
  "138": ["/api/fxboard", "/api/history"], "139": ["/api/mf"], "140": ["/api/flows", "/api/flows/cash"], "141": [],
  "117": ["/api/filings"], "118": ["/api/politicians"], "119": ["/api/dividendcapture"],
};
for (let i = 120; i <= 132; i++) DESK_ROUTES[String(i)] = ["/api/fi"];

export function deskRoutes(id: string): string[] {
  return DESK_ROUTES[id] ?? ["/api/analysis"];
}

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

export function routeSource(path: string): RouteSource | null {
  const hit = Object.keys(ROUTE_SOURCES)
    .filter((p) => under(path, p))
    .sort((a, b) => b.length - a.length)[0];
  return hit ? ROUTE_SOURCES[hit] : null;
}

export function deskSource(id: string): string {
  const names = deskRoutes(id).map((r) => routeSource(r)?.source).filter((x): x is string => !!x);
  return names.length ? Array.from(new Set(names)).join(" · ") : "ON-DEVICE DATA";
}

// ---------- last-fetch log (client) ----------

export interface FetchStamp {
  /** Last 2xx answer, ms epoch. 0 = never on this device. */
  ok: number;
  /** Last failure, ms epoch. 0 = never. */
  fail: number;
  /** Status of the latest failure (0 = network error). */
  status: number;
}

const LOG_KEY = "bb.fetchlog.v1";
let log: Record<string, FetchStamp> | null = null;
let flush: ReturnType<typeof setTimeout> | null = null;

function readDisk(): Record<string, FetchStamp> {
  try {
    const raw = JSON.parse(localStorage.getItem(LOG_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** Panels can run in iframes that share the key, so disk and memory merge. */
export function readFetchLog(): Record<string, FetchStamp> {
  if (typeof window === "undefined") return {};
  const mem = (log ??= {});
  for (const [k, v] of Object.entries(readDisk())) {
    const mine = mem[k];
    if (!mine) mem[k] = v;
    else {
      if (v.fail > mine.fail) mine.status = v.status;
      mine.ok = Math.max(mine.ok, v.ok);
      mine.fail = Math.max(mine.fail, v.fail);
    }
  }
  return mem;
}

/** Keys are pathnames only: query strings can hold tickers and API keys. */
function stamp(path: string, status: number): void {
  const mem = (log ??= {});
  const cur = (mem[path] ??= { ok: 0, fail: 0, status: 0 });
  if (status >= 200 && status < 300) cur.ok = Date.now();
  else { cur.fail = Date.now(); cur.status = status; }
  flush ??= setTimeout(() => {
    flush = null;
    try { localStorage.setItem(LOG_KEY, JSON.stringify(readFetchLog())); } catch { /* quota: memory only */ }
  }, 1500);
}

/** Wrap window.fetch once so every /api call is stamped. */
export function installFetchLog(): void {
  if (typeof window === "undefined") return;
  const w = window as Window & { __bbFetchLog?: boolean };
  if (w.__bbFetchLog) return;
  w.__bbFetchLog = true;
  const orig = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let path = "";
    try {
      const u = new URL(raw, location.href);
      if (u.origin === location.origin && u.pathname.startsWith("/api/")) path = u.pathname;
    } catch { /* unparseable URL: let fetch report it */ }
    if (!path) return orig(input, init);
    try {
      const r = await orig(input, init);
      stamp(path, r.status);
      return r;
    } catch (e) {
      // An abort is the reader moving on, not the source failing.
      if (!(e instanceof DOMException && e.name === "AbortError")) stamp(path, 0);
      throw e;
    }
  };
}

/** Latest success across a set of route prefixes, or null. */
export function lastOk(routes: string[]): number | null {
  let best = 0;
  for (const [path, s] of Object.entries(readFetchLog())) {
    if (routes.some((r) => under(path, r))) best = Math.max(best, s.ok);
  }
  return best || null;
}

export function lastFail(routes: string[]): { ts: number; status: number } | null {
  let best: { ts: number; status: number } | null = null;
  for (const [path, s] of Object.entries(readFetchLog())) {
    if (s.fail > (best?.ts ?? 0) && routes.some((r) => under(path, r))) best = { ts: s.fail, status: s.status };
  }
  return best;
}
