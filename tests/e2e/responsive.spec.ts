import { expect, test } from "@playwright/test";

// The page itself must never scroll sideways, from a small phone to a wide
// monitor. One load per page, then the window is resized through every width.
const WIDTHS = [320, 360, 412, 600, 768, 1024, 1280, 1920, 2560];
const PAGES = ["/home", "/terminal", "/opening", "/macro", "/compare", "/events", "/universe", "/g",
  "/module/1", "/module/12", "/module/18", "/module/60", "/module/70", "/module/125", "/module/140", "/d/1", "/d/33", "/d/140"];

for (const path of PAGES) {
  test(`no sideways scroll at any width: ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(path);
    await page.waitForTimeout(2500);
    const wide: string[] = [];
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(150);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 1) wide.push(`${width}px: ${over}px too wide`);
    }
    expect(wide).toEqual([]);
  });
}

test("stacked workspace tiles stay readable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/terminal");
  const tiles = page.locator(".term-cell:not(.empty)");
  await expect(tiles.first()).toBeVisible();
  for (const tile of await tiles.all()) expect((await tile.boundingBox())!.height).toBeGreaterThanOrEqual(280);
});
