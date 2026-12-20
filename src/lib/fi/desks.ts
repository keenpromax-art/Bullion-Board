// Desk slugs served by the single /api/fi/[desk] route. Kept outside the
// route module because Next.js route files may only export HTTP handlers.

export const FI_DESKS = [
  "overview", "gsec", "curve", "corp", "valuation", "rates",
  "credit", "portfolio", "auctions", "money", "global", "research", "value",
] as const;

export type FiDesk = (typeof FI_DESKS)[number];

export const isFiDesk = (x: string): x is FiDesk => (FI_DESKS as readonly string[]).includes(x);
