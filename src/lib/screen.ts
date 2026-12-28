// Full-NSE screener (SCRN): row shape, fields, filters and saved screens.
// Pure, so the desk, the Droid screen and the CSV link apply one rule set.

import { userStorage } from "@/lib/profiles";

export interface ScreenRow {
  symbol: string; name: string; sector: string;
  price: number | null; chg: number | null;
  /** ₹ crore. */
  mcap: number | null;
  pe: number | null; pb: number | null;
  /** Percent. */
  dy: number | null; roe: number | null;
  /** Debt-to-equity band, as a ratio. Yahoo's screener answers in ranges, not exact values. */
  deLo: number | null; deHi: number | null;
  y1: number | null; offHi: number | null; offLo: number | null;
  rsi: number | null;
  /** Today's volume ÷ 3-month average. */
  volx: number | null;
  vs50: number | null; vs200: number | null;
}

export interface ScreenSnapshot {
  builtAt: string;
  rows: ScreenRow[];
  /** NSE-listed equities in NSE's own file, and how many Yahoo had no quote for. */
  listed: number; unquoted: number;
  gaps: string[];
}

export type ScreenKey = "price" | "chg" | "mcap" | "pe" | "pb" | "dy" | "roe" | "de" | "y1" | "offHi" | "offLo" | "rsi" | "volx" | "vs50" | "vs200";

interface FieldSpec { label: string; unit: string; dp: number; signed?: boolean }
export const SCREEN_FIELDS: Record<ScreenKey, FieldSpec> = {
  price: { label: "PRICE", unit: "₹", dp: 2 },
  chg: { label: "1D %", unit: "%", dp: 2, signed: true },
  mcap: { label: "MCAP ₹ CR", unit: "₹ CR", dp: 0 },
  pe: { label: "P/E", unit: "×", dp: 1 },
  pb: { label: "P/B", unit: "×", dp: 2 },
  dy: { label: "DIV YLD %", unit: "%", dp: 2 },
  roe: { label: "ROE %", unit: "%", dp: 1 },
  de: { label: "D/E", unit: "×", dp: 2 },
  y1: { label: "1Y %", unit: "%", dp: 1, signed: true },
  offHi: { label: "FROM 52W HIGH %", unit: "%", dp: 1 },
  offLo: { label: "FROM 52W LOW %", unit: "%", dp: 1 },
  rsi: { label: "RSI 14", unit: "", dp: 0 },
  volx: { label: "VOL ×", unit: "×", dp: 1 },
  vs50: { label: "VS 50D AVG %", unit: "%", dp: 1, signed: true },
  vs200: { label: "VS 200D AVG %", unit: "%", dp: 1, signed: true },
};
export const SCREEN_KEYS = Object.keys(SCREEN_FIELDS) as ScreenKey[];

export function valueOf(r: ScreenRow, k: ScreenKey): number | null {
  return k === "de" ? r.deLo : r[k];
}

export function showValue(r: ScreenRow, k: ScreenKey): string {
  if (k === "de") return r.deLo === null ? "—" : r.deHi === null ? `>${r.deLo}` : r.deLo === 0 ? `<${r.deHi}` : `${r.deLo}–${r.deHi}`;
  const v = r[k], f = SCREEN_FIELDS[k];
  if (v === null || !isFinite(v)) return "—";
  return `${f.signed && v > 0 ? "+" : ""}${v.toLocaleString("en-IN", { minimumFractionDigits: k === "mcap" ? 0 : f.dp, maximumFractionDigits: f.dp })}`;
}

export interface ScreenFilter { key: ScreenKey; min: number | null; max: number | null }
export interface Screen { name: string; filters: ScreenFilter[]; sector: string; cols: ScreenKey[]; sort: ScreenKey | "symbol"; desc: boolean }

export const DEFAULT_COLS: ScreenKey[] = ["price", "chg", "mcap", "pe", "pb", "dy", "roe", "de", "y1", "offHi", "rsi"];
const f = (key: ScreenKey, min: number | null, max: number | null): ScreenFilter => ({ key, min, max });
export const BLANK_SCREEN: Screen = { name: "", filters: [], sector: "", cols: DEFAULT_COLS, sort: "mcap", desc: true };
export const PRESET_SCREENS: Screen[] = [
  { ...BLANK_SCREEN, name: "LARGE AND PROFITABLE", filters: [f("mcap", 20000, null), f("roe", 18, null), f("de", null, 0.5)], sort: "roe" },
  { ...BLANK_SCREEN, name: "LOW P/E WITH A DIVIDEND", filters: [f("mcap", 1000, null), f("pe", 0, 15), f("dy", 2, null)], sort: "dy" },
  { ...BLANK_SCREEN, name: "NEAR 52-WEEK HIGH", filters: [f("mcap", 2000, null), f("offHi", -3, null), f("volx", 1.5, null)], sort: "volx" },
  { ...BLANK_SCREEN, name: "OVERSOLD ABOVE 200-DAY", filters: [f("mcap", 2000, null), f("rsi", null, 35), f("vs200", 0, null)], sort: "rsi", desc: false },
];

/** A row with no value for a filtered field fails it: unknown is not a pass. */
export function runScreen(rows: ScreenRow[], s: Screen): ScreenRow[] {
  const out = rows.filter((r) => (!s.sector || r.sector === s.sector) && s.filters.every((x) => {
    if (x.min === null && x.max === null) return true;
    if (x.key === "de") {
      if (r.deLo === null) return false;
      // Whole band must sit inside the limits, so a match is certain.
      return (x.min === null || r.deLo >= x.min) && (x.max === null || (r.deHi !== null && r.deHi <= x.max));
    }
    const v = r[x.key];
    return v !== null && (x.min === null || v >= x.min) && (x.max === null || v <= x.max);
  }));
  const dir = s.desc ? -1 : 1;
  return out.sort((a, b) => {
    if (s.sort === "symbol") return dir * a.symbol.localeCompare(b.symbol);
    const x = valueOf(a, s.sort), y = valueOf(b, s.sort);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return dir * (x - y);
  });
}

const KEY = "bb.screens.v1";

function clean(raw: unknown): Screen | null {
  const s = raw as Partial<Screen> | null;
  if (!s || typeof s.name !== "string" || !Array.isArray(s.filters) || !Array.isArray(s.cols)) return null;
  const known = (k: unknown): k is ScreenKey => SCREEN_KEYS.includes(k as ScreenKey);
  const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : null);
  return {
    name: s.name.slice(0, 40), sector: typeof s.sector === "string" ? s.sector : "",
    filters: s.filters.filter((x) => known(x?.key)).map((x) => ({ key: x.key, min: num(x.min), max: num(x.max) })),
    cols: s.cols.filter(known), sort: s.sort === "symbol" || known(s.sort) ? s.sort : "mcap", desc: s.desc !== false,
  };
}

export function loadScreens(): Screen[] {
  try {
    const a = JSON.parse(userStorage.getItem(KEY) ?? "[]");
    return Array.isArray(a) ? a.map(clean).filter((x): x is Screen => !!x) : [];
  } catch { return []; }
}

export function saveScreens(list: Screen[]): boolean {
  try { userStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

/** Query-string form, used by the spreadsheet link: pe=0..15&dy=2.. */
export function screenToQuery(s: Screen): URLSearchParams {
  const q = new URLSearchParams();
  for (const x of s.filters) if (x.min !== null || x.max !== null) q.set(x.key, `${x.min ?? ""}..${x.max ?? ""}`);
  if (s.sector) q.set("sector", s.sector);
  q.set("cols", s.cols.join(","));
  q.set("sort", `${s.desc ? "-" : ""}${s.sort}`);
  return q;
}

export function screenFromQuery(q: URLSearchParams): Screen {
  const num = (v: string) => (v.trim() && isFinite(Number(v)) ? Number(v) : null);
  const filters = SCREEN_KEYS.flatMap((key) => {
    const m = /^(-?[\d.]*)\.\.(-?[\d.]*)$/.exec(q.get(key) ?? "");
    return m ? [{ key, min: num(m[1]), max: num(m[2]) }] : [];
  });
  const sort = q.get("sort") ?? "-mcap";
  const cols = (q.get("cols") ?? "").split(",").filter(Boolean);
  return clean({ name: "QUERY", filters, sector: (q.get("sector") ?? "").toUpperCase(), cols: cols.length ? cols : DEFAULT_COLS, sort: sort.replace(/^-/, ""), desc: sort.startsWith("-") }) ?? BLANK_SCREEN;
}
