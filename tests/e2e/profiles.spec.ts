import { expect, test, type Page } from "@playwright/test";

// Profiles on one device: separate data, a PIN, and every open tab following.

const watchlist = (page: Page) => page.evaluate(() => localStorage.getItem("iss.watchlist"));
const tile = (page: Page, name: string) => page.locator(".pf-who", { hasText: name });

async function addProfile(page: Page, name: string) {
  await page.getByRole("button", { name: "+ ADD PROFILE" }).click();
  await page.getByLabel("NAME", { exact: true }).fill(name);
  await page.getByRole("button", { name: "CREATE" }).click();
  await expect(page.getByText(`OPEN NOW: ${name}`)).toBeVisible();
}

test("one person never sees the picker, and a second person starts empty", async ({ page, context }) => {
  await page.goto("/settings");
  await page.evaluate(() => localStorage.setItem("iss.watchlist", '["TCS.NS"]'));
  await page.reload();
  await expect(page.getByText("OPEN NOW: Me")).toBeVisible();
  await expect(page.locator(".pf-gate")).toHaveCount(0);

  await addProfile(page, "Ravi");
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("bbu:") && k.endsWith("iss.watchlist")))).toEqual([]);

  await page.getByRole("button", { name: "SWITCH PROFILE" }).click();
  await expect(page.getByRole("heading", { name: "WHO IS USING IT?" })).toBeVisible();
  await expect(page.getByText("OPEN NOW")).toHaveCount(0);
  await tile(page, "Me").click();
  await expect(page.getByText("OPEN NOW: Me")).toBeVisible();
  expect(await watchlist(page)).toBe('["TCS.NS"]');

  // A second tab for the same person opens without asking.
  const second = await context.newPage();
  await second.goto("/settings");
  await expect(second.getByText("OPEN NOW: Me")).toBeVisible();

  // Locking one tab closes the other.
  await page.getByRole("button", { name: "SWITCH PROFILE" }).click();
  await expect(second.getByRole("heading", { name: "WHO IS USING IT?" })).toBeVisible();
  await tile(page, "Ravi").click();
  await expect(page.getByText("OPEN NOW: Ravi")).toBeVisible();
  await expect(second.getByText("OPEN NOW: Ravi")).toBeVisible();
});

test("a PIN is asked for on the next visit, and a wrong one shows nothing", async ({ page, context }) => {
  await page.goto("/settings");
  await page.evaluate(() => localStorage.setItem("bb.experience.theme.v1", '"light"'));
  await page.getByRole("button", { name: "SET PIN" }).click();
  await page.getByLabel("NEW PIN, 4 TO 8 DIGITS").fill("4821");
  await page.getByRole("button", { name: "SAVE", exact: true }).first().click();
  await expect(page.getByText("PIN SAVED")).toBeVisible();
  await page.reload();
  await expect(page.getByText("OPEN NOW: Me")).toBeVisible();

  await page.close();
  const next = await context.newPage();
  await next.goto("/holdings");
  await tile(next, "Me").click();
  await expect(next.locator("html")).toHaveAttribute("data-theme", "light");
  await next.getByLabel("PIN", { exact: true }).fill("0000");
  await next.getByRole("button", { name: "OPEN" }).click();
  await expect(next.getByText("WRONG PIN")).toBeVisible();
  await expect(next.locator("#droid-root")).toHaveCount(0);
  await next.getByLabel("PIN", { exact: true }).fill("4821");
  await next.getByRole("button", { name: "OPEN" }).click();
  await expect(next.locator("#droid-root")).toBeVisible();
});

test("a forgotten PIN can only be cleared by deleting that profile", async ({ page }) => {
  await page.goto("/settings");
  await page.evaluate(() => localStorage.setItem("iss.watchlist", '["TCS.NS"]'));
  await addProfile(page, "Ravi");
  await page.getByRole("button", { name: "SET PIN" }).click();
  await page.getByLabel("NEW PIN, 4 TO 8 DIGITS").fill("4821");
  await page.getByRole("button", { name: "SAVE", exact: true }).first().click();
  await page.getByRole("button", { name: "SWITCH PROFILE" }).click();
  await tile(page, "Ravi").click();
  await page.getByRole("button", { name: "FORGOT PIN" }).click();
  const del = page.getByRole("button", { name: "DELETE THIS PROFILE" });
  await expect(del).toBeDisabled();
  await page.getByRole("textbox").fill("Ravi");
  await del.click();
  await expect(page.getByText("OPEN NOW: Me")).toBeVisible();
  expect(await watchlist(page)).toBe('["TCS.NS"]');
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("bbu:")))).toEqual([]);
});

test("delete everything on this device removes every profile", async ({ page }) => {
  await page.goto("/settings");
  await addProfile(page, "Ravi");
  await page.evaluate(() => localStorage.setItem("iss.watchlist", '["TCS.NS"]'));
  await page.getByRole("button", { name: "DELETE EVERYTHING ON THIS DEVICE" }).click();
  await page.getByRole("button", { name: "YES, DELETE EVERYTHING" }).click();
  await page.waitForURL("**/");
  expect(await watchlist(page)).toBeNull();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /^bbu:|^bbprofile/.test(k)))).toEqual([]);
});

test("the phone can switch from DESKS, and the picker fits a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/preferences");
  await addProfile(page, "Ravi Kumar Sharma");
  await page.goto("/more");
  await page.getByRole("button", { name: /PROFILE: Ravi Kumar Sharma/ }).click();
  await expect(page.getByRole("heading", { name: "WHO IS USING IT?" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
