import { expect, test } from "@playwright/test";

for (const path of ["/home", "/watchlist", "/screener", "/more", "/preferences", "/settings", "/about"]) {
  test(`fits the screen: ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForTimeout(1200);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
  });
}

test("usable on a slow 3G connection", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "throttling needs Chromium");
  test.setTimeout(90_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 });
  const t0 = Date.now();
  await page.goto("/home", { waitUntil: "commit" });
  await expect(page.getByText(/TODAY|BULLION DROID/).first()).toBeVisible({ timeout: 20_000 });
  console.log(`first words on slow 3G: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
});
