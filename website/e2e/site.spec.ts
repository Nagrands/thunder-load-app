import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("home navigation and screenshot tabs work", async ({ page }) => {
  await page.goto("ru/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Ваши медиа",
  );
  const toolsTab = page.getByRole("tab", { name: "Инструменты" });
  await toolsTab.click();
  await expect(toolsTab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tabpanel", { name: "Инструменты" }),
  ).toBeVisible();
  await expect(page.getByText(/Linux/i)).toHaveCount(0);
});

test("screenshot gallery advances automatically", async ({ page }) => {
  await page.goto("ru/");
  const toolsTab = page.getByRole("tab", { name: "Инструменты" });
  await expect(toolsTab).toHaveAttribute("aria-selected", "false");
  await page.waitForTimeout(5_400);
  await expect(toolsTab).toHaveAttribute("aria-selected", "true");
});

test("language switch preserves the section", async ({ page }) => {
  await page.goto("ru/docs/");
  await page.getByRole("link", { name: "English version" }).click();
  await expect(page).toHaveURL(/\/en\/docs\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Thunder documentation",
  );
});

test("theme follows the system and remembers a manual choice across pages", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("ru/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  const themeToggle = page.locator("[data-theme-toggle]");
  await themeToggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(themeToggle).toHaveAttribute("aria-pressed", "false");

  await page.goto("ru/docs/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(
    page.getByRole("button", { name: "Включить тёмную тему" }),
  ).toHaveAttribute("aria-pressed", "false");
});

test("download page exposes official assets", async ({ page }) => {
  await page.goto("en/download/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Download Thunder",
  );
  await expect(
    page
      .locator(
        'a[href*="github.com/Nagrands/thunder-load-app/releases/download"]',
      )
      .first(),
  ).toBeVisible();
});

test("home has no serious accessibility violations", async ({ page }) => {
  await page.goto("en/");
  const themeToggle = page.locator("[data-theme-toggle]");
  for (const theme of ["light", "dark"]) {
    if ((await page.locator("html").getAttribute("data-theme")) !== theme) {
      await themeToggle.click();
    }
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter(
        (violation) =>
          violation.impact === "serious" || violation.impact === "critical",
      ),
    ).toEqual([]);
  }
});

test("serves robots.txt and the web manifest from the deploy base", async ({
  request,
}) => {
  const robots = await request.get("robots.txt");
  expect(robots.ok()).toBeTruthy();
  const robotsBody = await robots.text();
  expect(robotsBody).toContain("User-agent: *");
  expect(robotsBody).toContain("/thunder-load-app/sitemap-index.xml");

  const manifest = await request.get("manifest.webmanifest");
  expect(manifest.ok()).toBeTruthy();
  const manifestBody = await manifest.json();
  expect(manifestBody.start_url).toBe("/thunder-load-app/ru/");
  expect(manifestBody.scope).toBe("/thunder-load-app/");
});
