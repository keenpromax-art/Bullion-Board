import { WATCHLIST } from "./watchlist";

let known: Set<string> | null = null;

export function normalizeTicker(raw: string, fallback = "RELIANCE.NS"): string {
  // Global-aware port of normalize_cli_ticker().
  // Bare Indian names resolve to .NS via the 2,260-symbol watchlist
  // (RELIANCE -> RELIANCE.NS); anything else passes through untouched so
  // US/EU/JP tickers (AAPL, MSFT, SONY.T, VOW.DE, RELIANCE.NS, ^NSEI,
  // GC=F, USDINR=X, BTC-USD) keep working.
  let t = (raw || fallback || "RELIANCE.NS").trim().toUpperCase();
  if (!t) return "RELIANCE.NS";
  if (t.startsWith("^") || t.includes(".") || t.includes("=")) return t;
  // Yahoo crypto pairs (BTC-USD) pass through; hyphenated NSE names
  // (BAJAJ-AUTO) still get .NS — hence the anchored $-USD test.
  if (/-USD$/.test(t)) return t;
  if ((known ??= new Set(WATCHLIST)).has(`${t}.NS`)) return `${t}.NS`;
  return t;
}
