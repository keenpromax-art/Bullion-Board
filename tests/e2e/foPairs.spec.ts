import { expect, test, type Page } from "@playwright/test";

// The option-pairs desk on fixed data: list, filters, detail, a feed that is
// down, and every width from a small phone to a wide monitor.

const mv = (z: number, move = "STEADY") => ({ date: "2026-12-24", priceA: 1119.8, priceB: 1065, dayA: -0.4, dayB: 1.2, gap: z * 7, gap1: 1, gap5: 1.3, gap20: 2, z, z5: z, move, tail: Array.from({ length: 60 }, (_, i) => Math.sin(i / 6)) });
const pair = (la: string, lb: string, tier: string, z: number, sector = "Banking", why = "") => ({ a: `${la}.NS`, b: `${lb}.NS`, la, lb, sector, tier, why, corr: 0.6, p: 0.01, pOld: 0.02, q: 0.3, beta: 0.9, alpha: 0, sd: 0.07, halfLife: 12, mv: mv(z) });
const listed = [pair("ALPHA", "BETA", "STRONG", 0.4), pair("GAMMA", "DELTA", "RECENT", -2.6, "Pharma & Healthcare"), pair("CLOSE", "CALL", "NEAR", 1)];
const failed = pair("NOPE", "NEVER", "NONE", 0.1, "Banking", "DAILY MOVES TOO LOOSELY LINKED");
const body = { ok: true, asOf: "2026-12-24", symbols: 212, tested: 4, untested: [{ label: "MIDCPNIFTY", why: "NO PRICES" }], breaks: [], counts: { strong: 1, recent: 1, near: 1, together: 3 }, live: { applied: true, partial: false, sessionDate: "2026-12-24" }, tick: 1798106460 };
const dates = Array.from({ length: 100 }, (_, i) => new Date(Date.UTC(2026, 7, 1) + i * 864e5).toISOString().slice(0, 10));
const series = { dates, z: dates.map((_, i) => Math.sin(i / 9)), a: dates.map((_, i) => 100 + i), b: dates.map((_, i) => 200 - i) };

const day = { time: dates.map((_, i) => 1798083900 + i * 60), a: dates.map((_, i) => i / 50), b: dates.map((_, i) => -i / 90), gap: dates.map((_, i) => i / 40) };

async function mock(page: Page, up = true) {
  let polls = 0;
  await page.route("**/api/pairs/**", (r) => {
    const u = new URL(r.request().url());
    if (!up) return r.fulfill({ json: { ok: false, error: "ONLY 3 OF 214 OPTION TICKERS ANSWERED" } });
    if (u.pathname.endsWith("/fopair")) return r.fulfill({ json: { ok: true, series } });
    if (u.pathname.endsWith("/folive")) return r.fulfill({ json: u.searchParams.has("a") ? { ok: true, day } : { ok: true, open: true, at: 1798084000, quotes: { "GAMMA.NS": [52 + ++polls / 100, 1798084000, 53], "DELTA.NS": [100, 1798084000, 100] } } });
    return r.fulfill({ json: { ...body, rows: u.searchParams.get("scope") === "all" ? [...listed, failed] : listed } });
  });
}
const rows = (page: Page) => page.locator(".fop-row");

for (const path of ["/module/142", "/d/142"]) {
  test(`${path} lists the valid pairs, biggest gap first, and filters them`, async ({ page }) => {
    await mock(page);
    await page.goto(path);
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText("GAMMA");
    await expect(rows(page).first()).toContainText("STRETCHED");
    // GAMMA is far below its usual level, so DELTA is the leg that ran ahead.
    await expect(page.locator(".fop-sides li")).toHaveCount(1);
    await expect(page.locator(".fop-sides li")).toContainText(/DELTA PUT SIDE.*GAMMA CALL SIDE/);
    await expect(page.getByText(/PAST RECORD: A COIN TOSS/)).toBeVisible();
    await page.getByRole("button", { name: /^BOTH PERIODS/ }).click();
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole("button", { name: /^ALL TESTED/ }).click();
    await expect(rows(page)).toHaveCount(4);
    await page.getByLabel("Find a ticker").fill("nope");
    await expect(rows(page)).toHaveCount(1);
    await rows(page).first().click();
    await expect(page.locator(".fop-detail")).toContainText("NOT ON THE VALID LIST: DAILY MOVES TOO LOOSELY LINKED");
    await expect(page.locator(".fop-charts svg").first()).toBeVisible();
  });
}

test("live prices move the row, and LIVE OFF goes back to the last close", async ({ page }) => {
  await page.clock.install();
  await mock(page);
  await page.goto("/module/142");
  const gamma = rows(page).filter({ hasText: "GAMMA" });
  await expect(gamma).toContainText(/₹52/);
  const before = await gamma.textContent();
  await page.clock.runFor(16_000);
  await expect.poll(() => gamma.textContent()).not.toBe(before);
  await page.getByRole("button", { name: "LIVE ON" }).click();
  await expect(gamma).toContainText("₹1,119.8");
});

test("a feed that is down says so and can be retried", async ({ page }) => {
  await mock(page, false);
  await page.goto("/module/142");
  await expect(page.getByText("ONLY 3 OF 214 OPTION TICKERS ANSWERED")).toBeVisible();
  await mock(page);
  await page.getByRole("button", { name: "RETRY" }).click();
  await expect(rows(page)).toHaveCount(2);
});

test("fits every width with a pair open", async ({ page }) => {
  await mock(page);
  for (const path of ["/module/142", "/d/142"]) {
    await page.goto(path);
    await rows(page).first().click();
    await expect(page.locator(".fop-charts svg").first()).toBeVisible();
    for (const width of [320, 360, 390, 600, 768, 1024, 1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over, `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
});
