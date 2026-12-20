// Reading /api/statements on the phone: which row is which line, what unit a
// table is in, and whether its columns are years or quarters.

export interface StmtTable {
  periods: string[];
  rows: Array<{ label: string; values: (number | null)[]; raw?: string[] }>;
}

export interface StmtPayload {
  symbol: string;
  indian?: boolean;
  currency?: string;
  /** What the vendor's table is reported in: some Indian companies report to it in USD. */
  vendorCurrency?: string | null;
  source?: string;
  unit?: string;
  marketCapCr?: number | null;
  pl?: StmtTable | null;
  bs?: StmtTable | null;
  cf?: StmtTable | null;
  sh?: StmtTable | null;
}

// Whole labels, best first. A loose match once read "Cost Of Revenue" as
// revenue and "Other Non Operating Income" as operating profit.
const LINES = {
  revenue: ["Total Revenue", "Operating Revenue"],
  income: ["Total Income"],
  expenses: ["Total Expenses", "Cost Of Revenue"],
  operating: ["Operating Income"],
  interest: ["Interest Expense", "Finance Costs"],
  pretax: ["Pretax Income"],
  net: ["Net Income"],
  eps: ["Basic EPS", "Diluted EPS"],
  ebitda: ["EBITDA", "Normalized EBITDA"],
} as const;

export type StmtLine = keyof typeof LINES;
export const STMT_LINES = Object.keys(LINES) as StmtLine[];

export function stmtRow(t: StmtTable | null | undefined, line: StmtLine) {
  for (const label of LINES[line]) {
    const row = t?.rows.find((r) => r.label.toLowerCase() === label.toLowerCase());
    if (row) return row;
  }
  return null;
}

/** Change from the column before the last to the last, %. Gaps stay gaps. */
export function stmtChange(row: ReturnType<typeof stmtRow>): number | null {
  const [prev, last] = row?.values.slice(-2) ?? [];
  if (typeof prev !== "number" || typeof last !== "number" || !prev) return null;
  const v = ((last - prev) / Math.abs(prev)) * 100;
  return isFinite(v) ? v : null;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "SEP-26" and "Sep 2026" as a month count. */
function monthNo(p: string | undefined): number | null {
  const m = /^([A-Za-z]{3})[-\s](\d{4}|\d{2})$/.exec(p ?? "");
  const mon = m ? MONTHS.indexOf(m[1].toUpperCase()) : -1;
  return m && mon >= 0 ? (m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2])) * 12 + mon : null;
}

/** An Indian filings table holds quarters; a 10-K one holds years. */
export function isQuarterly(t: StmtTable | null | undefined): boolean {
  const [a, b] = (t?.periods.slice(-2) ?? []).map(monthNo);
  return a != null && b != null && b - a < 11;
}

/** The unit the vendor's annual table is really in. */
export function vendorUnit(p: StmtPayload): string {
  const cur = p.vendorCurrency;
  if (!cur || cur === p.currency) return p.unit ?? "REPORTED UNITS";
  return p.indian ? `${cur}, TENS OF MILLIONS` : `${cur} MILLIONS`;
}
