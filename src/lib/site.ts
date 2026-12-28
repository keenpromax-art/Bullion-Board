import type { Metadata } from "next";

// The public face of the site: its address, page titles and search listing.

const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || (vercel ? `https://${vercel}` : "http://localhost:3001")).replace(/\/+$/, "");
export const SITE_NAME = "Bullion Board";
export const SITE_TITLE = "Bullion Board — NSE Quant Terminal";
export const SITE_DESC = "Free research terminal for Indian equities: charts, option chain, fundamentals, risk, screeners, macro and news on one keyboard-driven screen.";
/** Named on each page, because a page with its own share text drops the default picture. */
export const OG_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: SITE_TITLE };

/** Where readers can write to the operator. Pages say so when it is not set. */
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "";
/** Only the live site may be listed. Previews and staging must not compete with it. */
export const INDEXABLE = !process.env.VERCEL_ENV || process.env.VERCEL_ENV === "production";

/** Pages worth finding in a search. Personal and phone-only screens are left out. */
export const PAGES: Record<string, { title: string; desc: string }> = {
  "/about": { title: "About and common questions", desc: "What Bullion Board does, where its numbers come from, what it costs and what it stores." },
  "/ochain": { title: "NSE Option Chain", desc: "Live NSE option chain with open interest, PCR, max pain, IV skew and Greeks for indices and stocks." },
  "/macro": { title: "Macro Dashboard", desc: "Rates, inflation, growth and currency series for India and the world, with a release calendar." },
  "/opening": { title: "Opening Call", desc: "Pre-market read on where the Nifty may open, with the evidence, confidence and past record shown." },
  "/breadth": { title: "Market Breadth", desc: "Advances, declines, movers, volume shocks and the share of stocks above their moving averages." },
  "/compare": { title: "Compare Securities", desc: "Rebased performance, volatility, Sharpe ratio and drawdown side by side." },
  "/corr": { title: "Correlation Matrix", desc: "How closely a basket of securities moves together, with diversification stats." },
  "/events": { title: "Dividends and Splits", desc: "Price history with dividends and splits for any listed security." },
  "/season": { title: "Seasonality Scanner", desc: "Average return and hit rate by calendar month." },
  "/capital": { title: "Capital Structure", desc: "Debt, equity, leverage path and cost of capital." },
  "/analyst": { title: "Analyst Estimates", desc: "Consensus ratings, target prices and how widely they spread." },
  "/calc": { title: "Trader Calculators", desc: "Position size, options and return calculators." },
  "/universe": { title: "World Equity Universe", desc: "Searchable index of listed companies by region, sector and exchange." },
  "/privacy": { title: "Privacy Policy", desc: "What Bullion Board stores, where, and how to delete it." },
  "/terms": { title: "Terms of Use", desc: "The rules for using Bullion Board, and what it does not promise." },
};

/** Personal screens: they work for anyone, but there is nothing to list. */
const PRIVATE: Record<string, string> = { "/alerts": "Alerts", "/notes": "Notes", "/portfolio": "Portfolio", "/settings": "Settings" };

export function pageMeta(path: string): Metadata {
  const p = PAGES[path];
  if (!p) return { title: PRIVATE[path], robots: { index: false } };
  return { title: p.title, description: p.desc, alternates: { canonical: path }, openGraph: { title: `${p.title} · ${SITE_NAME}`, description: p.desc, url: path, images: [OG_IMAGE] } };
}

/** The questions an answer engine is most likely to be asked. Shown on /about too. */
export const FAQ: Array<[string, string]> = [
  ["What is Bullion Board?", "Bullion Board is a free web terminal for researching Indian equities. It puts charts, the NSE option chain, fundamentals, risk, screeners, macro data and news on one keyboard-driven screen."],
  ["Is Bullion Board free?", "Yes. There is no account and no payment. AI answers use free models, or your own OpenRouter key if you add one."],
  ["Where does the data come from?", "Mainly Yahoo Finance, NSE public files, FRED, RBI, AMFI and Screener.in. Every desk names its source, and a missing number shows as a dash instead of an estimate."],
  ["Are the prices real time?", "No. Prices are delayed by the exchange or the free feed. Do not use them to place a trade."],
  ["Is this investment advice?", "No. Everything here is for education and research. Bullion Board is not registered with SEBI as an adviser or analyst."],
  ["What does Bullion Board store about me?", "Watchlists, portfolios, notes and settings stay in your own browser. There is no account, and you can delete everything from the settings page."],
  ["Does it work on a phone?", "Yes. Phones open a touch version that can be installed as an app from the browser."],
];
