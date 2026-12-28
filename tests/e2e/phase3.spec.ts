import { expect, test, type Page } from "@playwright/test";

// FX, funds, flows, sources, the live link and their phone screens, on fixed
// data, once with every feed answering and once with every feed down.

const DAY = 86_400_000;
const at = (i: number) => new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
const party = { idxFutLong: 60, idxFutShort: 40, stkFutLong: 5, stkFutShort: 3, idxCallLong: 1, idxPutLong: 1, idxCallShort: 1, idxPutShort: 1 };
const by = { FII: party, PRO: party, CLIENT: party, DII: party };
const cash = { fpi: [{ date: at(1), equity: -1234, debt: 10, total: -1224 }], months: [{ month: "JAN", equity: 5, debt: 1, total: 6 }], year: 2026, mf: { date: at(2), equity: 900, debt: 1 }, gaps: [] };
const flows = {
  date: at(1), oi: [{ date: at(2), by }, { date: at(1), by }], iv: [{ date: at(1), NIFTY: 12, BANKNIFTY: 14 }], gaps: [],
  futures: [{ sym: "TCS", index: false, spot: 100, expiry: at(-7), near: 101, basis: 1, yearly: null, pxChg: 1, oiCr: 500, oiChg: 2, cls: "LONG BUILD-UP", rolled: 25, rollCost: 0.5 }],
  options: [{ sym: "NIFTY", expiry: at(-2), pcr: 1.1, maxPain: 25000, callWall: 25500, putWall: 24500, iv: 12, ivExpiry: at(-9) }],
};
const scheme = { code: "100002", name: "Some Flexi Fund", plan: "Direct Plan", option: "Growth", house: "Some Mutual Fund", category: "Flexi Cap Fund", isin: "INF000000002", nav: 20, date: at(1) };
const navs = Array.from({ length: 900 }, (_, i) => ({ date: at(900 - i), nav: 10 + i / 90 }));
const fx = (symbol: string, last: number) => ({ symbol, last, date: at(1), d1: 1, w1: 1, m1: 1, y1: 10, lo: last * 0.9, hi: last * 1.1, vol: 8 });
const fxboard = { rows: [fx("USDINR=X", 90), fx("GC=F", 3110.34768)], missing: ["SI=F"], rbi: null, at: new Date().toISOString() };
const bars = navs.map((n) => ({ date: n.date, open: 100, high: 100, low: 100, close: 100, adjClose: 100, volume: 1 }));

async function mock(page: Page, up: boolean) {
  await page.route("**/api/**", (r) => {
    const u = new URL(r.request().url()), q = u.searchParams;
    const json: unknown = !up ? null : {
      "/api/flows": flows, "/api/flows/cash": cash, "/api/fxboard": fxboard, "/api/history": { bars, count: bars.length },
      "/api/mf": q.get("etf") ? { rows: [{ symbol: "GOLDX", name: "Gold ETF", tracks: "GOLD", nav: 100, navDate: at(1), close: 103, premium: 3, tradedCr: 2, code: "1" }], gaps: [], date: at(1) } : { rows: [scheme], total: 1 },
      "/api/mf/history": { navs, gaps: 0, scheme },
    }[u.pathname];
    return json ? r.fulfill({ json }) : r.fulfill({ status: 502, json: { error: "FEED DOWN" } });
  });
}
const body = (page: Page) => page.locator("body");
// Text typed before the page is live is dropped, so type again until it searches.
const search = (page: Page, result: string) => expect(async () => {
  await page.getByLabel("Search schemes").fill("");
  await page.getByLabel("Search schemes").fill("flexi");
  await expect(body(page)).toContainText(result, { timeout: 2000 });
}).toPass();

// /module is the desktop page, /d the same desk on a phone.
for (const path of ["/module/138", "/module/139", "/module/140", "/module/141", "/d/138", "/d/139", "/d/140", "/d/141"]) {
  test(`${path} stays up and says so when every feed is down`, async ({ page }) => {
    await mock(page, false);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(path);
    if (path.endsWith("139")) {
      await search(page, "FEED DOWN");
      await page.getByRole("button", { name: "NSE ETFs" }).click();
    }
    await expect(body(page)).toContainText(path.endsWith("141") ? "BY FEED" : "FEED DOWN", { ignoreCase: true });
    await expect(body(page)).not.toContainText(/stopped working/i);
    expect(errors).toEqual([]);
  });
}

test("FLOW recovers with RETRY, and one side down leaves the other", async ({ page }) => {
  await mock(page, true);
  await page.route("**/api/flows", (r) => r.fulfill({ status: 502, json: { error: "NSE DOWN" } }));
  await page.goto("/module/140");
  await expect(body(page)).toContainText("SOLD ₹1,234 CR");
  await expect(body(page)).toContainText("NSE DOWN");
  await page.unroute("**/api/flows");
  await page.getByRole("button", { name: "RETRY" }).click();
  await expect(body(page)).toContainText("60% LONG");
  await expect(body(page)).toContainText("LONG BUILD-UP 1");
  await expect(body(page)).not.toContainText("NSE DOWN");
});

test("FXCM converts gold to rupees and names a missing price", async ({ page }) => {
  await mock(page, true);
  await page.goto("/module/138");
  await expect(page.getByRole("row", { name: /^GOLD \$/ })).toContainText("90,000");
  await expect(body(page)).toContainText("NO PRICE FOR SILVER");
});

test("FUND: find a scheme, buy it, and see it in the portfolio", async ({ page }) => {
  await mock(page, true);
  await page.goto("/module/139");
  await search(page, "Some Flexi Fund");
  await page.getByRole("button", { name: "Some Flexi Fund" }).click();
  await expect(body(page)).toContainText("HOLDING PERIODS SINCE");
  await page.getByLabel("Units", { exact: true }).fill("50");
  await page.getByLabel("NAV", { exact: true }).fill("10");
  await page.getByRole("button", { name: "+ ADD" }).click();
  await expect(page.getByText("BUY OF 50 UNITS SAVED TO MAIN.")).toBeVisible();
  await page.goto("/portfolio");
  await expect(body(page)).toContainText("Some Flexi Fund", { ignoreCase: true });
});

test("SRC marks a desk whose feed failed", async ({ page }) => {
  await mock(page, false);
  await page.goto("/module/140");
  await expect(body(page)).toContainText("FEED DOWN");
  await page.waitForTimeout(2000); // the log is saved in batches
  await page.goto("/module/141");
  await expect(body(page)).toContainText(/FAILED FOR [A-Z, ]*FLOW/);
});

test("live link answers this computer only", async ({ request }) => {
  const bad = await request.get("/api/live/quotes");
  expect(bad.status()).toBe(502);
  expect((await bad.json()).error).toContain("?symbols=");
  expect((await request.get("/api/live/other")).status()).toBe(404);
  expect((await request.get("/api/live/quotes?symbols=TCS", { headers: { host: "example.com" } })).status()).toBe(403);
});

for (const path of ["/holdings", "/calendar", "/screener", "/wire", "/notifications", "/markets"]) {
  test(`phone ${path} stays up and fits when every feed is down`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mock(page, false);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(path);
    await page.waitForTimeout(1500);
    await expect(body(page)).not.toContainText(/stopped working/i);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}
