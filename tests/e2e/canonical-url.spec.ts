import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/test-fixtures";

// A crawler reads the HTML the server sends before any script runs, so these
// checks load each page with JavaScript off. Production answers every unknown
// path with the root page and a 200, which leaves the canonical link as the
// only sign that those URLs duplicate the root page.
const SITE_ORIGIN = "https://gsd.vinny.dev";

test.use({ javaScriptEnabled: false });

async function expectCanonical(page: Page, path: string, expected: string): Promise<void> {
  await page.goto(path);
  const canonical = page.locator('link[rel="canonical"]');
  await expect(canonical).toHaveCount(1);
  await expect(canonical).toHaveAttribute("href", expected);
}

test.describe("Canonical URL", () => {
  const routes: ReadonlyArray<readonly [path: string, canonical: string]> = [
    ["/", `${SITE_ORIGIN}/`],
    ["/about", `${SITE_ORIGIN}/about/`],
    ["/about/", `${SITE_ORIGIN}/about/`],
    ["/settings/", `${SITE_ORIGIN}/settings/`],
  ];

  for (const [path, canonical] of routes) {
    test(`${path} names ${canonical} as canonical`, async ({ page }) => {
      await expectCanonical(page, path, canonical);
    });
  }

  test("an unknown path names the root page as canonical", async ({ page, baseURL }) => {
    test.skip(!baseURL?.includes(":3100"), "Only the static export serves the root page for unknown paths");
    await expectCanonical(page, "/no-such-page/", `${SITE_ORIGIN}/`);
  });

  test("every sitemap URL is its page's canonical URL", async ({ page, request }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();
    const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    expect(locations.length).toBeGreaterThan(0);

    for (const location of locations) {
      await expectCanonical(page, new URL(location).pathname, location);
    }
  });
});
