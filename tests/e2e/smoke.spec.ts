import { expect, test, type Page } from "@playwright/test";

// Is the app up, and does it fail politely? These never depend on a live market
// feed, so a quiet Yahoo cannot turn a good deploy red.

function watch(page: Page): string[] {
  const faults: string[] = [];
  page.on("pageerror", (e) => faults.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && /Content Security Policy|Hydration|Minified React/i.test(m.text())) faults.push(m.text()); });
  return faults;
}

for (const path of ["/", "/home", "/module/1", "/ochain", "/macro", "/portfolio", "/settings", "/about", "/privacy", "/terms"]) {
  test(`opens ${path}`, async ({ page }) => {
    const faults = watch(page);
    const r = await page.goto(path);
    expect(r?.status()).toBe(200);
    await expect(page).toHaveTitle(/Bullion/);
    await page.waitForTimeout(1500);
    expect(faults).toEqual([]);
  });
}

test("an unknown page and an unknown desk are real 404s", async ({ page }) => {
  for (const path of ["/no-such-page", "/module/9999"]) {
    expect((await page.goto(path))?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: /404/ })).toBeVisible();
  }
});

test("a desk says so and offers a retry when its feed is down", async ({ page }) => {
  const faults = watch(page);
  await page.route("**/api/**", (r) => r.fulfill({ status: 502, json: { error: "FEED DOWN" } }));
  await page.goto("/module/1?symbol=TCS.NS");
  await expect(page.getByText(/FEED|RETRY|FAILED|UNAVAILABLE/i).first()).toBeVisible();
  await page.goto("/home");
  await page.waitForTimeout(1500);
  expect(faults).toEqual([]);
});

test("search files and share picture", async ({ request, page }) => {
  expect(await (await request.get("/robots.txt")).text()).toMatch(/Sitemap:|Disallow: \/$/m);
  expect(await (await request.get("/sitemap.xml")).text()).toContain("/ochain</loc>");
  expect(await (await request.get("/llms.txt")).text()).toContain("# Bullion Board");
  const og = await request.get("/opengraph-image");
  expect(og.headers()["content-type"]).toContain("image/png");
  await page.goto("/ochain");
  await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/ochain$/);
  await page.goto("/about");
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
  expect(ld["@graph"].map((x: { "@type": string }) => x["@type"])).toEqual(["WebApplication", "FAQPage"]);
});

test("endpoints answer, and refuse what they should", async ({ request }) => {
  const health = await request.get("/api/health");
  expect(await health.json()).toMatchObject({ ok: true });
  expect(health.headers()["x-content-type-options"]).toBe("nosniff");
  expect(health.headers()["x-request-id"]).toBeTruthy();
  const status = async (p: Promise<{ status(): number }>) => (await p).status();
  expect(await status(request.post("/api/ai/chat", { headers: { "sec-fetch-site": "cross-site" }, data: {} }))).toBe(403);
  expect(await status(request.post("/api/ai/chat", { data: { messages: [] } }))).toBe(400);
  expect(await status(request.get("/api/article?url=http://127.0.0.1/"))).toBe(400);
  expect(await status(request.post("/api/telemetry", { data: { kind: "nope" } }))).toBe(400);
  expect(JSON.stringify(await (await request.get("/api/ai/status")).json())).not.toMatch(/sk-/);
  const bond = await request.post("/api/fi/valuation", { data: { settlement: "2026-01-01", ytm: 0.08, bond: { couponRate: 0.08, issueDate: "2024-01-01", maturityDate: "2034-01-01" } } });
  expect(bond.status()).toBe(200);
});

test("the privacy choice is remembered and nothing is sent before it", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/telemetry")) sent.push(r.postData() ?? ""); });
  await page.goto("/about");
  const ask = page.getByRole("region", { name: "Privacy choice" });
  await expect(ask).toBeVisible();
  await page.waitForTimeout(800);
  expect(sent).toEqual([]);
  await ask.getByRole("button", { name: "NO THANKS" }).click();
  await expect(ask).toBeHidden();
  await page.reload();
  await page.waitForTimeout(800);
  await expect(ask).toBeHidden();
  expect(sent).toEqual([]);
});

test("a reader can delete everything on their device", async ({ page }) => {
  await page.goto("/settings");
  await page.evaluate(() => { localStorage.setItem("iss.watchlist", '["TCS.NS"]'); localStorage.setItem("iss.openrouter.key", '"x"'); });
  await page.getByRole("button", { name: "DELETE EVERYTHING ON THIS DEVICE" }).click();
  await page.getByRole("button", { name: "YES, DELETE EVERYTHING" }).click();
  await page.waitForURL("**/");
  expect(await page.evaluate(() => [localStorage.getItem("iss.openrouter.key"), localStorage.getItem("iss.watchlist")])).not.toContain('"x"');
  expect(await page.evaluate(() => localStorage.getItem("iss.openrouter.key"))).toBeNull();
});
