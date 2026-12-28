// Mutual funds and ETFs: pure return maths shared by FUND (139) and the portfolio.

export interface Scheme { code: string; name: string; plan: string; option: string; house: string; category: string; isin: string; nav: number; date: string }
export interface NavPoint { date: string; nav: number }
export interface EtfRow { symbol: string; name: string; tracks: string; nav: number | null; navDate: string; close: number | null; premium: number | null; tradedCr: number | null; code: string }

/** Portfolio key for a fund: MF:<AMFI scheme code>. */
export const mfKey = (code: string) => `MF:${code}`;
export const isMf = (s: string) => /^MF:\d{5,6}$/.test(s);

const DAY = 86_400_000;
const back = (date: string, years: number): string => {
  const d = new Date(`${date}T00:00:00Z`), dom = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() - Math.round(years * 12));
  if (d.getUTCDate() !== dom) d.setUTCDate(0); // 31 March less a month is the end of February
  return d.toISOString().slice(0, 10);
};

/** Index of the last NAV on or before a date, -1 when the history starts later. */
function at(navs: NavPoint[], date: string): number {
  let lo = 0, hi = navs.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (navs[mid].date <= date) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best;
}

/** Return over the years to `end`, a year above one year, plain below. Null when the gap to a real NAV is over 10 days. */
export function periodReturn(navs: NavPoint[], years: number, end = navs.length - 1): number | null {
  if (end < 1) return null;
  const from = back(navs[end].date, years), i = at(navs, from);
  if (i < 0 || Date.parse(from) - Date.parse(navs[i].date) > 10 * DAY) return null;
  const g = navs[end].nav / navs[i].nav;
  return (years > 1 ? g ** (1 / years) - 1 : g - 1) * 100;
}

export interface Rolling { dates: string[]; values: number[]; min: number; median: number; max: number; negative: number }

/** Every holding period of that length in the history, one per NAV day. */
export function rolling(navs: NavPoint[], years: number): Rolling | null {
  const dates: string[] = [], values: number[] = [];
  for (let i = 1; i < navs.length; i++) { const r = periodReturn(navs, years, i); if (r !== null) { dates.push(navs[i].date); values.push(r); } }
  if (values.length < 20) return null;
  const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
  return { dates, values, min: s[0], median: s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2, max: s[s.length - 1], negative: (values.filter((v) => v < 0).length / values.length) * 100 };
}

export function calendarYears(navs: NavPoint[]): Array<{ year: string; ret: number; partial: boolean }> {
  const years = [...new Set(navs.map((n) => n.date.slice(0, 4)))];
  return years.flatMap((y) => {
    const end = at(navs, `${y}-12-31`), start = at(navs, `${Number(y) - 1}-12-31`);
    if (start < 0 || end <= start) return [];
    return [{ year: y, ret: (navs[end].nav / navs[start].nav - 1) * 100, partial: navs[end].date < `${y}-12-25` }];
  });
}

export function worstFall(navs: NavPoint[]): { pct: number; from: string; to: string } | null {
  let peak = navs[0], out: { pct: number; from: string; to: string } | null = null;
  for (const n of navs) {
    if (n.nav > peak.nav) peak = n;
    const d = (n.nav / peak.nav - 1) * 100;
    if (d < (out?.pct ?? 0)) out = { pct: d, from: peak.date, to: n.date };
  }
  return out;
}

export function yearlyVol(navs: NavPoint[], days = 250): number | null {
  const r = navs.slice(-days - 1).map((n, i, a) => (i ? Math.log(n.nav / a[i - 1].nav) : 0)).slice(1);
  if (r.length < 60) return null;
  const m = r.reduce((a, v) => a + v, 0) / r.length;
  return Math.sqrt(r.reduce((a, v) => a + (v - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252) * 100;
}

// An IDCW plan pays cash out of its NAV, so NAV change understates its return.
export const paysOut = (s: Pick<Scheme, "option" | "name">) => /idcw|dividend|payout/i.test(`${s.option} ${s.name}`);
