// FXCM (138) — what the board tracks and the pure maths behind it.
// Global futures are turned into rupees at the market rate. That is a plain
// unit conversion: no import duty, GST or local premium, so it is not an MCX price.

export interface FxItem { symbol: string; name: string; kind: "CCY" | "METAL" | "ENERGY" | "AGRI" | "INDIA"; unit: string; per?: number; inr?: { unit: string; mult: number } }

const OZ = 31.1034768, LB = 0.45359237, BUSHEL = 27.2155422;
const ccy = (c: string, name: string, per = 1): FxItem => ({ symbol: `${c}INR=X`, name, kind: "CCY", unit: `₹ PER ${per > 1 ? `${per} ` : ""}${c}`, per });

export const FX_ITEMS: FxItem[] = [
  ccy("USD", "US DOLLAR"), ccy("EUR", "EURO"), ccy("GBP", "POUND STERLING"), ccy("JPY", "JAPANESE YEN", 100), ccy("AED", "UAE DIRHAM"),
  ccy("SGD", "SINGAPORE DOLLAR"), ccy("AUD", "AUSTRALIAN DOLLAR"), ccy("CHF", "SWISS FRANC"), ccy("CAD", "CANADIAN DOLLAR"),
  { symbol: "DX-Y.NYB", name: "US DOLLAR INDEX", kind: "CCY", unit: "INDEX" },
  { symbol: "GC=F", name: "GOLD", kind: "METAL", unit: "$ / OZ", inr: { unit: "₹ / 10 G", mult: 10 / OZ } },
  { symbol: "SI=F", name: "SILVER", kind: "METAL", unit: "$ / OZ", inr: { unit: "₹ / KG", mult: 1000 / OZ } },
  { symbol: "PL=F", name: "PLATINUM", kind: "METAL", unit: "$ / OZ", inr: { unit: "₹ / 10 G", mult: 10 / OZ } },
  { symbol: "HG=F", name: "COPPER", kind: "METAL", unit: "$ / LB", inr: { unit: "₹ / KG", mult: 1 / LB } },
  { symbol: "ALI=F", name: "ALUMINIUM", kind: "METAL", unit: "$ / TONNE", inr: { unit: "₹ / KG", mult: 1 / 1000 } },
  { symbol: "BZ=F", name: "BRENT CRUDE", kind: "ENERGY", unit: "$ / BBL", inr: { unit: "₹ / BBL", mult: 1 } },
  { symbol: "CL=F", name: "WTI CRUDE", kind: "ENERGY", unit: "$ / BBL", inr: { unit: "₹ / BBL", mult: 1 } },
  { symbol: "NG=F", name: "NATURAL GAS", kind: "ENERGY", unit: "$ / MMBTU", inr: { unit: "₹ / MMBTU", mult: 1 } },
  { symbol: "ZW=F", name: "WHEAT", kind: "AGRI", unit: "¢ / BUSHEL", inr: { unit: "₹ / QUINTAL", mult: 1 / BUSHEL } },
  { symbol: "ZS=F", name: "SOYBEANS", kind: "AGRI", unit: "¢ / BUSHEL", inr: { unit: "₹ / QUINTAL", mult: 1 / BUSHEL } },
  { symbol: "CT=F", name: "COTTON", kind: "AGRI", unit: "¢ / LB", inr: { unit: "₹ / KG", mult: 0.01 / LB } },
  { symbol: "SB=F", name: "RAW SUGAR", kind: "AGRI", unit: "¢ / LB", inr: { unit: "₹ / KG", mult: 0.01 / LB } },
  { symbol: "GOLDBEES.NS", name: "GOLD ETF, NSE", kind: "INDIA", unit: "₹ / UNIT" },
  { symbol: "SILVERBEES.NS", name: "SILVER ETF, NSE", kind: "INDIA", unit: "₹ / UNIT" },
];
export const FX_MAP: Record<string, FxItem> = Object.fromEntries(FX_ITEMS.map((i) => [i.symbol, i]));

export interface DayClose { date: string; close: number }
export interface FxStats { last: number; date: string; d1: number | null; w1: number | null; m1: number | null; y1: number | null; lo: number; hi: number; vol: number | null }
export interface FxRow extends FxStats { symbol: string }
export interface RbiRate { code: string; per: number; rate: number }
export interface FxPayload { rows: FxRow[]; missing: string[]; rbi: { asOf: string; rates: RbiRate[] } | null; at: string }

/** Last close on or before the date `days` before the final bar. */
function ago(bars: DayClose[], days: number): number | null {
  const cut = new Date(Date.parse(bars[bars.length - 1].date) - days * 86_400_000).toISOString().slice(0, 10);
  if (bars[0].date > cut) return null;
  let v: number | null = null;
  for (const b of bars) { if (b.date > cut) break; v = b.close; }
  return v;
}

export function seriesStats(raw: DayClose[]): FxStats | null {
  const bars = raw.filter((b) => b.close > 0);
  const n = bars.length;
  if (n < 2) return null;
  const last = bars[n - 1].close;
  const chg = (from: number | null) => (from ? (last / from - 1) * 100 : null);
  const yr = bars.filter((b) => b.date > new Date(Date.parse(bars[n - 1].date) - 365 * 86_400_000).toISOString().slice(0, 10)).map((b) => b.close);
  const r = bars.slice(-31).map((b, i, a) => (i ? Math.log(b.close / a[i - 1].close) : 0)).slice(1);
  const m = r.reduce((a, v) => a + v, 0) / r.length;
  return {
    last, date: bars[n - 1].date, d1: chg(bars[n - 2].close), w1: chg(ago(bars, 7)), m1: chg(ago(bars, 30)), y1: chg(ago(bars, 365)),
    lo: Math.min(...yr), hi: Math.max(...yr),
    vol: r.length >= 20 ? Math.sqrt(r.reduce((a, v) => a + (v - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252) * 100 : null,
  };
}

/** Commodity in rupees on every day both markets have a close. */
export function inRupees(item: FxItem, bars: DayClose[], usdinr: DayClose[]): DayClose[] {
  if (!item.inr) return bars;
  const fx = new Map(usdinr.map((b) => [b.date, b.close]));
  const mult = item.inr.mult;
  return bars.flatMap((b) => { const f = fx.get(b.date); return f ? [{ date: b.date, close: b.close * f * mult }] : []; });
}
