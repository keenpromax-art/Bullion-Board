// Desk slugs served by the single /api/fi/[desk] route. Kept outside the
// route module because Next.js route files may only export HTTP handlers.

export const FI_DESKS = [
  "overview", "gsec", "curve", "corp", "valuation", "rates",
  "credit", "portfolio", "auctions", "money", "global", "research", "value",
] as const;

export type FiDesk = (typeof FI_DESKS)[number];

export const isFiDesk = (x: string): x is FiDesk => (FI_DESKS as readonly string[]).includes(x);

/** Function id to code and desk slug. */
export const FI_MODULES: Record<string, { code: string; desk: string }> = {
  "120": { code: "FI", desk: "overview" }, "121": { code: "YCRV", desk: "curve" },
  "122": { code: "GSEC", desk: "gsec" }, "123": { code: "CORP", desk: "corp" },
  "124": { code: "CREDIT", desk: "credit" }, "125": { code: "BVAL", desk: "valuation" },
  "126": { code: "SWAP", desk: "rates" }, "127": { code: "AUCTION", desk: "auctions" },
  "128": { code: "MM", desk: "money" }, "129": { code: "FIPORT", desk: "portfolio" },
  "130": { code: "GFI", desk: "global" }, "131": { code: "FIRESEARCH", desk: "research" },
  "132": { code: "FIRV", desk: "value" },
};

export const FI_IDS = new Set(Object.keys(FI_MODULES));
