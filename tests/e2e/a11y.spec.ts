import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// WCAG 2.1 A and AA rules that a machine can check. A screen reader pass by a
// person is still needed.
// scrollable-region-focusable is off: Chrome and Firefox let the keyboard reach a
// scrolling table by themselves. Safari does not, so check tables there by hand.
for (const path of ["/", "/home", "/module/1", "/ochain", "/settings", "/watchlist", "/about", "/privacy", "/no-such-page"]) {
  test(`accessible: ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForTimeout(2500);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).disableRules(["scrollable-region-focusable"]).exclude("iframe").analyze();
    expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
  });
}
