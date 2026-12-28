import { expect, test, type Page } from "@playwright/test";

// Screener, wire, linked notes, book risk, monitors, saved commands and
// background alerts, on fixed data so a quiet feed cannot turn them red.

const DAY = 86_400_000;
const bars = Array.from({ length: 700 }, (_, i) => {
  const close = 100 * (1 + (i % 2 ? 0.01 : 0));
  return { date: new Date(Date.now() - (700 - i) * DAY).toISOString().slice(0, 10), open: close, high: close, low: close, close, adjClose: close, volume: 1000 };
});
const row = (symbol: string, pe: number | null) => ({
  symbol, name: `${symbol} CO`, sector: "ENERGY", price: 100, chg: 1, mcap: 5000, pe, pb: 1, dy: 3, roe: 20, deLo: 0, deHi: 0.1,
  y1: 5, offHi: -2, offLo: 10, rsi: 50, volx: 1, vs50: 1, vs200: 1,
});
const quote = (symbol: string, price = 101) => ({ symbol, regularMarketPrice: price, regularMarketChange: 1, regularMarketChangePercent: 1, regularMarketVolume: 3000, currency: "INR" });

async function mock(page: Page, over: Record<string, unknown> = {}) {
  await page.route("**/api/**", (r) => {
    const u = new URL(r.request().url()), s = u.searchParams.get("symbol") ?? "";
    const name = u.pathname.replace("/api/", "");
    if (name in over) return r.fulfill({ json: over[name] });
    if (name === "quote") return r.fulfill({ json: quote(s) });
    if (name === "history") return r.fulfill({ json: { symbol: s, bars, count: bars.length } });
    if (name === "nsescreen") return r.fulfill({ json: { builtAt: new Date().toISOString(), rows: [row("AAA.NS", 9), row("BBB.NS", 40), row("CCC.NS", null)], listed: 3, unquoted: 0, gaps: [], refreshing: false } });
    if (name === "calendar") return r.fulfill({ json: { events: [], gaps: [] } });
    if (name === "announcements") return r.fulfill({ json: { rows: [{ id: "f1", symbol: "TCS.NS", company: "Tata Consultancy", subject: "Board Meeting", text: "Results date", link: "https://nsearchives.nseindia.com/x.pdf", ts: Date.now() }], total: 1, oldest: Date.now() - DAY } });
    if (name === "news") return r.fulfill({ json: { symbol: s, feed: "wire", count: 1, bull: 0, bear: 0, neut: 1, sources: ["X"], tagged: true, items: [{ id: "n1", title: "TCS wins a contract", link: "https://example.com/a", source: "X", published: new Date().toISOString(), ago: "1M", score: 0, label: "NEUT", tickers: ["TCS.NS"] }] } });
    return r.fulfill({ status: 502, json: { error: "FEED DOWN" } });
  });
}
const seed = (page: Page, data: Record<string, unknown>) =>
  page.addInitScript((d) => { for (const [k, v] of Object.entries(d)) if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, data);
const main = (page: Page) => page.locator("body");

test("SCRN filters, says who was left out, and keeps a saved screen", async ({ page }) => {
  await mock(page);
  await page.goto("/module/135");
  await expect(main(page)).toContainText("3 SHARES PASS.");
  await page.getByRole("button", { name: "LOW P/E WITH A DIVIDEND" }).click();
  await expect(main(page)).toContainText("1 SHARES PASS.");
  await expect(main(page)).toContainText("1 LEFT OUT BECAUSE");
  await page.getByLabel("Screen name").fill("CHEAP");
  await page.getByRole("button", { name: "SAVE SCREEN" }).click();
  await page.reload();
  await page.getByRole("button", { name: "★ CHEAP" }).click();
  await expect(main(page)).toContainText("1 SHARES PASS.");
});

test("WIRE merges filings with news and shows the tagged ticker", async ({ page }) => {
  await mock(page);
  await page.goto("/module/47");
  await expect(page.getByText("TCS wins a contract").first()).toBeVisible();
  await expect(page.getByText(/Tata Consultancy: Board Meeting/).first()).toBeVisible();
});

test("a note saved on a security joins its timeline beside filings", async ({ page }) => {
  await mock(page);
  await page.goto("/module/17?symbol=TCS.NS");
  await page.getByLabel("New note").fill("Margin thesis");
  await page.getByRole("button", { name: "+ NOTE" }).click();
  await expect(page.locator("strong", { hasText: "MARGIN THESIS" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Board Meeting" })).toBeVisible();
  await page.goto("/notes");
  await expect(page.getByText("MARGIN THESIS").first()).toBeVisible();
});

test("RISK measures a held book", async ({ page }) => {
  await mock(page);
  await seed(page, { "iss.book.v2": { portfolios: [{ id: "p1", name: "MAIN" }], active: "p1", txns: [{ id: "t1", pf: "p1", type: "BUY", symbol: "AAA.NS", date: bars[10].date, qty: 10, price: 90, fees: 0, ratio: 1 }] } });
  await page.goto("/module/136");
  await expect(main(page)).toContainText("Beta to Nifty");
  await expect(main(page)).toContainText("ON ONE DAY IN TWENTY");
  await page.getByLabel(/NIFTY MOVES/).fill("-10");
  // Holding and index share one tape, so beta is 1 and ₹1,010 loses ₹101.
  await expect(page.locator(".kv", { hasText: "SHARES, THROUGH BETA 1.00" })).toContainText("-₹101");
});

test("MON shows live rows and never another ticker's price", async ({ page }) => {
  await mock(page);
  await page.route("**/api/quote?symbol=OLD.NS*", (r) => r.fulfill({ json: { ...quote("NEWCO.NS", 777), resolvedFrom: "OLD.NS" } }));
  await seed(page, { "bb.monitors.v1": { monitors: [{ name: "MAIN", symbols: ["TCS.NS", "OLD.NS"], cols: ["price", "volx"], rules: [] }], active: 0 } });
  await page.goto("/module/137");
  await expect(page.locator("tr", { hasText: "TCS" })).toContainText("101.00");
  await expect(page.locator("tr", { hasText: "TCS" })).toContainText("3.0");
  await expect(page.locator("tr", { hasText: "OLD" })).not.toContainText("777");
});

test("commands are recalled, chained and saved", async ({ page }) => {
  await mock(page);
  await page.addInitScript(() => localStorage.setItem("bb.workspace.tour", "1"));
  await page.goto("/");
  const line = page.getByLabel("Terminal command line");
  const skip = page.getByRole("button", { name: /SKIP/ });
  if (await skip.isVisible({ timeout: 3000 }).catch(() => false)) await skip.click();
  await line.fill("SAVE DAWN = SCRN > MON NEW"); await line.press("Enter");
  await expect(page.getByText("SAVED DAWN")).toBeVisible();
  await line.fill("DAWN"); await line.press("Enter");
  await expect(main(page)).toContainText("SHARES PASS.");
  await expect(main(page)).toContainText("EVERY 60 S");
  await line.press("ArrowUp");
  await expect(line).toHaveValue("DAWN");
  // All four panels are taken, so each step needs its own and keeps the ticker.
  await line.fill("TCS SCRN > MON NEW > RISK NEW"); await line.press("Enter");
  await expect(main(page)).toContainText("EVERY 60 S");
  const saved = await page.evaluate(() => Object.values(localStorage).filter((v) => v.includes('"funcId":"137"')).join());
  for (const id of ["135", "137", "136"]) expect(saved).toContain(`"funcId":"${id}","symbol":"TCS.NS"`);
});

const alert = (id: number, symbol: string) => ({ id, symbol, kind: "above", value: 100, active: true, triggered: false, created: "2026-01-01T00:00:00Z" });

test("an alert fires on its own price, not on a substitute's", async ({ page }) => {
  await mock(page);
  await page.route("**/api/quote?symbol=OLD.NS*", (r) => r.fulfill({ json: { ...quote("NEWCO.NS", 777), resolvedFrom: "OLD.NS" } }));
  await seed(page, { "iss.alerts": [alert(1, "TCS.NS"), alert(2, "OLD.NS")] });
  await page.goto("/alerts");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("iss.alertlog.v1") ?? "[]").map((x: { symbol: string }) => x.symbol))).toEqual(["TCS.NS"]);
  // The one still armed is handed to the background worker.
  await expect.poll(() => page.evaluate(async () => {
    const r = await (await caches.open("bb-alerts")).match("/__alerts/list");
    return r ? (await r.json()).map((x: { symbol: string }) => x.symbol) : null;
  })).toEqual(["OLD.NS"]);
});
