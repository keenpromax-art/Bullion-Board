import { NextRequest } from "next/server";
import { fredMeta, fredObservations } from "@/lib/fred";
import { orGap, withFred } from "@/lib/fredRoute";

// Macro indicators desk backend, read live from FRED with the reader's own key.
// Each series: latest, prior-period change, ~1Y change, 24-obs spark.

interface SeriesDef {
  id: string;
  label: string;
  group: string;
  unit: string;
  pp?: boolean; // change quoted in percentage points, not %
  dp?: number; // decimals
}

const SERIES: SeriesDef[] = [
  { id: "GDP", label: "GDP SAAR", group: "US GROWTH", unit: "$B" },
  { id: "GNP", label: "GNP SAAR", group: "US GROWTH", unit: "$B" },
  { id: "GACDISA066MSFRBNY", label: "EMPIRE MFG IDX", group: "US GROWTH", unit: "DI", pp: true },
  { id: "RSAFS", label: "RETAIL SALES", group: "US GROWTH", unit: "$M" },
  { id: "INDPRO", label: "IND PRODUCTION", group: "US GROWTH", unit: "IDX" },
  { id: "HOUST", label: "HOUSING STARTS", group: "US GROWTH", unit: "K" },
  { id: "PERMIT", label: "BLDG PERMITS", group: "US GROWTH", unit: "K" },
  { id: "PAYEMS", label: "PAYROLLS", group: "US LABOR", unit: "K" },
  { id: "UNRATE", label: "UNEMP RATE", group: "US LABOR", unit: "%", pp: true },
  { id: "CIVPART", label: "LABOR FORCE PART", group: "US LABOR", unit: "%", pp: true },
  { id: "EMRATIO", label: "EMPLOY-POP RATIO", group: "US LABOR", unit: "%", pp: true },
  { id: "ICSA", label: "JOBLESS CLAIMS", group: "US LABOR", unit: "K" },
  { id: "CPIAUCSL", label: "CPI", group: "US INFLATION", unit: "IDX" },
  { id: "PCEPILFE", label: "CORE PCE", group: "US INFLATION", unit: "IDX" },
  { id: "PPIACO", label: "PPI", group: "US INFLATION", unit: "IDX" },
  { id: "FEDFUNDS", label: "FED FUNDS", group: "US RATES", unit: "%", pp: true },
  { id: "SOFR", label: "SOFR", group: "US RATES", unit: "%", pp: true },
  { id: "DGS2", label: "US 2Y", group: "US RATES", unit: "%", pp: true },
  { id: "DGS10", label: "US 10Y", group: "US RATES", unit: "%", pp: true },
  { id: "DGS30", label: "US 30Y", group: "US RATES", unit: "%", pp: true },
  { id: "MORTGAGE30US", label: "30Y MORTGAGE", group: "US RATES", unit: "%", pp: true },
  { id: "T10Y2Y", label: "10Y−2Y", group: "US RATES", unit: "PP", pp: true },
  { id: "M1SL", label: "M1 MONEY", group: "US MONEY", unit: "$B" },
  { id: "M2SL", label: "M2 MONEY", group: "US MONEY", unit: "$B" },
  { id: "CAUR", label: "CA UNEMP", group: "US STATES", unit: "%", pp: true },
  { id: "TXUR", label: "TX UNEMP", group: "US STATES", unit: "%", pp: true },
  { id: "FLUR", label: "FL UNEMP", group: "US STATES", unit: "%", pp: true },
  { id: "NYUR", label: "NY UNEMP", group: "US STATES", unit: "%", pp: true },
  { id: "ILUR", label: "IL UNEMP", group: "US STATES", unit: "%", pp: true },
  { id: "PAUR", label: "PA UNEMP", group: "US STATES", unit: "%", pp: true },
  { id: "BOPGSTB", label: "TRADE BAL", group: "US EXTERNAL", unit: "$M" },
  { id: "UMCSENT", label: "MICHIGAN SENT", group: "US SENTIMENT", unit: "IDX" },
  { id: "CPALTT01INM659N", label: "INDIA CPI", group: "INDIA", unit: "IDX" },
  { id: "IRSTCI01INM156N", label: "INDIA CALL RATE", group: "INDIA", unit: "%", pp: true },
  { id: "DEXINUS", label: "INR / USD", group: "INDIA", unit: "₹", dp: 2 },
  { id: "IRLTLT01INM156N", label: "INDIA 10Y", group: "INDIA", unit: "%", pp: true },
  { id: "PRMNTO01INM659N", label: "INDIA MFG OUTPUT", group: "INDIA", unit: "IDX" },
  { id: "NGDPRNSAXDCINQ", label: "INDIA GDP NOM", group: "INDIA", unit: "₹B" },
  { id: "DCOILBRENTEU", label: "BRENT CRUDE", group: "GLOBAL", unit: "$" },
  { id: "DCOILWTICO", label: "WTI CRUDE", group: "GLOBAL", unit: "$" },
  { id: "DTWEXBGS", label: "DOLLAR INDEX", group: "GLOBAL", unit: "IDX" },
  { id: "DEXUSEU", label: "USD / EUR", group: "GLOBAL", unit: "$", dp: 4 },
  { id: "DEXJPUS", label: "JPY / USD", group: "GLOBAL", unit: "¥", dp: 2 },
  { id: "DEXCHUS", label: "CNY / USD", group: "GLOBAL", unit: "¥", dp: 2 },
  { id: "GOLDPMGBD228NLBM", label: "GOLD LONDON", group: "GLOBAL", unit: "$" },
];

interface Obs { date: string; v: number }

async function fetchSeries(def: SeriesDef, key: string) {
  // 400 rows reach back a year even for a series printed every calendar day.
  const obs: Obs[] = (await fredObservations(def.id, key, { limit: 400 })).map((o) => ({ date: o.date, v: o.value })).reverse();
  if (obs.length < 2) throw new Error(`fred ${def.id} empty`);
  const last = obs[obs.length - 1];
  const prev = obs[obs.length - 2];
  const chg = last.v - prev.v;
  // ~1Y-ago observation: latest obs dated on/before last − 365d
  const cutoff = new Date(last.date + "T00:00:00").getTime() - 365 * 86400000;
  let yoyObs: Obs | null = null;
  for (let i = obs.length - 1; i >= 0; i--) {
    if (new Date(obs[i].date + "T00:00:00").getTime() <= cutoff) { yoyObs = obs[i]; break; }
  }
  const dp = def.dp ?? (Math.abs(last.v) < 20 ? 2 : Math.abs(last.v) < 2000 ? 1 : 0);
  const fmt = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: dp, minimumFractionDigits: dp });
  const chgStr = def.pp
    ? `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}pp`
    : `${chg >= 0 ? "+" : ""}${((chg / (prev.v || 1)) * 100).toFixed(2)}%`;
  const yoyStr = yoyObs
    ? def.pp
      ? `${(last.v - yoyObs.v >= 0 ? "+" : "")}${(last.v - yoyObs.v).toFixed(2)}pp`
      : `${(((last.v - yoyObs.v) / (yoyObs.v || 1)) * 100 >= 0 ? "+" : "")}${(((last.v - yoyObs.v) / (yoyObs.v || 1)) * 100).toFixed(2)}%`
    : "—";
  return {
    id: def.id, label: def.label, group: def.group, unit: def.unit,
    latest: fmt(last.v), date: last.date,
    chg: chgStr, chgSign: chg > 0 ? 1 : chg < 0 ? -1 : 0,
    yoy: yoyStr, yoyDate: yoyObs?.date ?? null,
    spark: obs.slice(-24).map((o) => o.v),
    ok: true as const,
  };
}

export async function GET(req: NextRequest) {
  const extra = (req.nextUrl.searchParams.get("extra") || "")
    .split(",").map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 8)
    .filter((id) => !SERIES.some((d) => d.id === id))
    .map((id) => ({ id, label: id, group: "CUSTOM", unit: "" }));
  // Optional group pre-filter (e.g. ?groups=INDIA,GLOBAL) so light
  // consumers like the terminal panel skip the full ~45-series board.
  const onlyGroups = (req.nextUrl.searchParams.get("groups") || "")
    .split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const defs = [...SERIES.filter((d) => !onlyGroups.length || onlyGroups.includes(d.group.toUpperCase())), ...extra];
  return withFred(req, defs.length + extra.length, async (key) => {
    const rows = await Promise.all(defs.map(async (def) => {
      const gap = { id: def.id, label: def.label, group: def.group, unit: def.unit, ok: false as const };
      // Only pinned series need FRED's own title and units; the rest are named above.
      const [row, meta] = await Promise.all([
        fetchSeries(def, key).catch(orGap(gap)),
        def.group === "CUSTOM" ? fredMeta(def.id, key).catch(orGap(null)) : null,
      ]);
      if (!row.ok || !meta) return row;
      return {
        ...row,
        title: meta.title.toUpperCase().slice(0, 44),
        unit: meta.units ? meta.units.toUpperCase().slice(0, 18) : row.unit,
        freq: meta.frequency,
        seasonal: meta.seasonal,
      };
    }));
    return { count: rows.filter((r) => r.ok).length, of: defs.length, rows };
  });
}
