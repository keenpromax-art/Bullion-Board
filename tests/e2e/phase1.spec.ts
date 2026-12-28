import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Linked panels, export kit, calendar, alerts and portfolio, in a real browser
// on fixed data so a quiet feed cannot turn them red.

test.use({ serviceWorkers: "block" });

const DAY = 86_400_000;
const ist = (add = 0) => new Date(Date.now() + 5.5 * 3600_000 + add * DAY).toISOString().slice(0, 10);
const bars = Array.from({ length: 500 }, (_, i) => ({ date: ist(i - 499), open: 100, high: 101, low: 99, close: 100, adjClose: 100, volume: i === 499 ? 5000 : 1000 }));
const ev = (date: string, kind: string, symbol: string | null, title: string, detail = "") => ({ date, kind, symbol, title, detail, source: "NSE CORPORATE ACTIONS" });
const events = [ev(ist(2), "EXDIV", "TCS.NS", "TCS EX-DATE", "=DIVIDEND RS 5"), ev(ist(3), "SPLIT", "INFY.NS", "INFY EX-DATE", "BONUS 1:1"), ev(ist(4), "MPC", null, "RBI MPC DECISION")];

async function mock(page: Page) {
  await page.route("**/api/**", (r) => {
    const u = new URL(r.request().url()), s = u.searchParams.get("symbol") ?? "", name = u.pathname.replace("/api/", "");
    const json: Record<string, unknown> = {
      quote: { symbol: s, regularMarketPrice: 100, regularMarketChange: 0, regularMarketChangePercent: 0, regularMarketVolume: 5000, currency: "INR" },
      history: { symbol: s, bars, count: bars.length },
      events: { dividends: [], splits: [] },
      calendar: { events, legs: [{ source: "NSE CORPORATE ACTIONS", ok: true, count: 2 }, { source: "RBI AUCTIONS", ok: false, count: 0, note: "TIMED OUT" }], asOf: ist() },
      announcements: { rows: [{ id: "f", symbol: "TCS.NS", company: "TCS", subject: "Press Release", text: "Order win", link: "", ts: Date.now() }], total: 1, oldest: 0 },
      "fi/overview": { data: { rates: [{ id: "US_10Y", value: 0.045, observedAt: ist() }] } },
    };
    return name in json ? r.fulfill({ json: json[name] }) : r.fulfill({ status: 502, json: { error: "FEED DOWN" } });
  });
}
const seed = (page: Page, data: Record<string, unknown>) =>
  page.addInitScript((d) => { for (const [k, v] of Object.entries(d)) if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, { "bb.tour.seen.v1": 1, ...data });
const stored = (page: Page, key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), key);
const body = (page: Page) => page.locator("body");

test("linked panels move together, persist, and a deep link moves them too", async ({ page }) => {
  await mock(page);
  const p = (id: string, funcId: string, group: number | null) => ({ id, funcId, symbol: "TCS.NS", task: null, group });
  await seed(page, { "bb.workspace.shell.v1": { desktops: [{ panels: [p("a", "134", 1), p("b", "134", 1), p("c", "134", 2), p("d", "134", null)], layout: "4-up", focusedId: "a" }], idx: 0, names: ["D"] } });
  await page.goto("/terminal");
  const syms = async () => (await stored(page, "bb.workspace.shell.v1")).desktops[0].panels.map((x: { symbol: string }) => x.symbol.replace(".NS", "")).join();
  const line = page.getByLabel("Terminal command line");
  // The command line targets the focused panel's group.
  await line.fill("INFY.NS"); await line.press("Enter");
  await expect.poll(syms).toBe("INFY,INFY,TCS,TCS");
  await expect(page.locator('[data-panel-id="b"]')).toHaveAttribute("aria-label", /INFY/);
  // Naming another group moves that one instead.
  await line.fill("SBIN G2"); await line.press("Enter");
  await expect.poll(syms).toBe("INFY,INFY,SBIN,TCS");
  // The header button joins group 1 and takes its security.
  await page.locator('[data-panel-id="d"]').getByRole("button", { name: "Link panel to a group" }).click();
  await expect.poll(syms).toBe("INFY,INFY,SBIN,INFY");
  // Changing the ticker in a panel header carries the group.
  await page.locator('[data-panel-id="b"]').getByRole("button", { name: /change ticker/ }).click();
  await page.getByLabel("Change panel symbol and function").fill("WIPRO"); await page.getByLabel("Change panel symbol and function").press("Enter");
  await expect.poll(syms).toBe("WIPRO,WIPRO,SBIN,WIPRO");
  await page.goto("/terminal?symbol=ITC.NS&func=134");
  await expect.poll(syms).toBe(["ITC", "ITC", "SBIN", "ITC"].join());
});

test("CAL names a dead feed, filters to the portfolio, and exports", async ({ page }) => {
  await mock(page);
  await seed(page, { "iss.watchlist": ["INFY.NS"], "iss.positions": [{ id: 1, symbol: "TCS.NS", qty: 5, avg: 80 }] });
  await page.goto("/module/133");
  await expect(body(page)).toContainText("3 EVENTS ON 3 DAYS.");
  await expect(body(page)).toContainText(/SOURCES HAVE NO DATA/);
  await expect(page.locator("tr", { hasText: "RBI AUCTIONS" })).toContainText("NO DATA");
  const save = async (name: string) => {
    const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name, exact: true }).first().click()]);
    return readFileSync(await d.path());
  };
  const csv = (await save("CSV")).toString("utf8");
  expect(csv).toContain("'=DIVIDEND RS 5");
  expect(csv).toMatch(/SOURCE,.+\r\nFETCHED,"?\d{4}-/);
  expect((await save("XLSX")).subarray(0, 2).toString()).toBe("PK");
  expect((await save("ICS")).toString()).toContain("BEGIN:VEVENT");
  await page.getByRole("button", { name: /^PORTFOLIO 1/ }).click();
  await expect(body(page)).toContainText("2 EVENTS ON 2 DAYS.");
  await page.getByRole("button", { name: /^WATCHLIST 1$/ }).click();
  await expect(page.locator("tr", { hasText: "INFY EX-DATE" })).toBeVisible();
  await expect(page.locator("tr", { hasText: "TCS EX-DATE" })).toHaveCount(0);
});

test("XPRT saves the chart as a picture and prints one page", async ({ page }) => {
  await mock(page);
  await seed(page, {});
  await page.goto("/module/134?symbol=TCS.NS");
  const print = page.getByRole("button", { name: "PRINT OR SAVE PDF" });
  await expect(print).toBeEnabled();
  await expect(body(page)).toContainText("NO ANSWER FOR PROFILE, RESULTS");
  await page.getByRole("button", { name: "Export tables and charts" }).first().click();
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "PNG" }).first().click()]);
  const png = readFileSync(await d.path());
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect(png.length).toBeGreaterThan(5000);
  await page.evaluate(() => { window.print = () => undefined; });
  await print.click();
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
});

test("ALRT fires each kind once, logs it, and old alerts come along", async ({ page }) => {
  await mock(page);
  const a = (id: number, kind: string, value: number, more = {}) => ({ id, symbol: "TCS.NS", kind, value, active: true, triggered: false, created: new Date(Date.now() - 60_000).toISOString(), ...more });
  await seed(page, { "iss.alerts": [
    { id: 1, symbol: "TCS.NS", cond: "above", price: 90, active: true, triggered: false, created: "2025-01-01T00:00:00Z" },
    a(2, "volume", 2), a(3, "exdate", 5), a(4, "announce", 0), a(5, "yield", 10, { symbol: "US_10Y", base: 4.2 }),
    a(6, "above", 500), a(7, "below", 200, { snoozeUntil: Date.now() + DAY }), a(8, "below", 200, { expires: ist(-1) }),
  ] });
  await page.goto("/alerts");
  const fired = async () => ((await stored(page, "iss.alertlog.v1")) ?? []).map((x: { alertId: number }) => x.alertId).sort().join();
  await expect.poll(fired).toBe("1,2,3,4,5");
  await expect(page.locator("tr", { hasText: "500" }).first()).toContainText("ARMED");
  await page.locator("tr", { hasText: "500" }).first().getByRole("button", { name: "1 H" }).click();
  await expect.poll(async () => (await stored(page, "iss.alerts")).find((x: { id: number }) => x.id === 6).snoozeUntil > Date.now()).toBe(true);
  await page.goto("/notifications");
  await expect(body(page)).toContainText("SNOOZED");
  await expect(body(page)).toContainText("EXPIRED");
  expect(await fired()).toBe("1,2,3,4,5");
});

test("HOLD carries old holdings in, imports a broker file once, and adds up two portfolios", async ({ page }) => {
  await mock(page);
  await seed(page, { "iss.positions": [{ id: 1, symbol: "TCS.NS", qty: 5, avg: 80 }] });
  await page.goto("/portfolio");
  await expect(body(page)).toContainText("OPENING HOLDING");
  const file = { name: "tradebook.csv", mimeType: "text/csv", buffer: Buffer.from(`symbol,trade_date,exchange,segment,trade_type,quantity,price,trade_id\nINFY,${ist(-200)},NSE,EQ,buy,10,50,1\nINFY,${ist(-100)},NSE,EQ,sell,4,90,2`) };
  const pick = page.locator('input[type="file"]');
  await pick.setInputFiles(file);
  await page.getByRole("button", { name: "IMPORT 2 TRADES" }).click();
  await expect(body(page)).toContainText("2 TRADES IMPORTED");
  await expect(page.locator(".cell", { hasText: /Realised P&L/ })).toContainText("+₹160"); // 4 × (90 − 50)
  await expect(page.locator(".cell", { hasText: /Unrealised P&L/ })).toContainText("+₹400"); // 5 × 20 + 6 × 50
  await pick.setInputFiles(file);
  await expect(body(page)).toContainText("0 TRADES READY. 2 ALREADY IN THE LEDGER.");
  await expect(body(page)).toContainText("NIFTY 50 IS THE PRICE INDEX");
  await page.getByLabel("New portfolio name").fill("TWO");
  await page.getByRole("button", { name: "+ CREATE" }).click();
  await pick.setInputFiles(file);
  await page.getByRole("button", { name: "IMPORT 2 TRADES" }).click();
  await page.getByRole("button", { name: "ALL", exact: true }).click();
  await expect(page.locator(".cell", { hasText: /Realised P&L/ })).toContainText("+₹320");
  // A phone reads the same book.
  await page.goto("/holdings");
  await expect(body(page)).toContainText("INFY");
  await expect(body(page)).toContainText("REALISED +₹320");
});
