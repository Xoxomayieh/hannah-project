import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Los Angeles to Phoenix to Dallas, 48 cycle hours used, Jan 5 to 9.
const plan = JSON.parse(readFileSync(new URL("../src/test/plan.json", import.meta.url), "utf8"));

async function open(page: Page, path = "/") {
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: { error: "Not mocked" } }));
  // Nothing may leave the machine: no tiles, no live location search.
  await page.route(/openstreetmap\.org|photon\.komoot\.io/, (route) => route.abort());
  await page.route("**/api/trips/plan/", (route) => route.fulfill({ json: plan }));
  await page.route("**/api/trips/fixture-trip/", (route) => route.fulfill({ json: plan }));
  await page.goto(path);
}

async function openForm(page: Page, path = "/") {
  await open(page, path);
  await page.getByRole("button", { name: /scroll to plan/i }).click();
  await expect(page.getByLabel("Pickup", { exact: true })).toBeVisible();
  await page.waitForTimeout(2800); // the video finishes and gestures unlock
}

test("the headline gives full dates", async ({ page }) => {
  await open(page, "/?trip=fixture-trip");
  await expect(page.getByText("Mon, Jan 5, 6:30 AM")).toBeVisible();
  await expect(page.getByText(/arrive (Thu|Fri), Jan \d, /)).toBeVisible();
});

test("Edit opens the trip on screen", async ({ page }) => {
  await open(page, "/?trip=fixture-trip");
  await expect(page.getByRole("tab", { name: "Timeline" })).toBeVisible();
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Current location", { exact: true })).toHaveValue("Los Angeles, CA");
  await expect(page.getByLabel("Pickup", { exact: true })).toHaveValue("Phoenix, AZ");
  await expect(page.getByLabel("Dropoff", { exact: true })).toHaveValue("Dallas, TX");
  await expect(page.getByRole("slider")).toHaveValue("48");
});

test("scrolling back up a short form doesn't leave it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await openForm(page);
  await page.mouse.move(100, 300);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(500);
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, -60); // one continuous scroll past the top
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(1500);
  await expect(page.getByLabel("Pickup", { exact: true })).toBeVisible();
  await page.mouse.wheel(0, -60); // a new gesture from the top does leave
  await expect(page.getByRole("heading", { name: /open road/i })).toBeVisible();
  await expect(page.getByLabel("Pickup", { exact: true })).toBeHidden();
});

test("swiping a phone form back to the top doesn't leave it", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await openForm(page);
  const cdp = await context.newCDPSession(page);
  const swipe = async (from: number, to: number) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 12, y: from }] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 12, y: from + ((to - from) * i) / 8 }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(1800);
  };
  await swipe(550, 250);
  await swipe(200, 600);
  await expect(page.getByLabel("Pickup", { exact: true })).toBeVisible();
  await context.close();
});

test("late suggestions stay shut once the field is left", async ({ page }) => {
  await openForm(page);
  await page.route("**/photon.komoot.io/**", async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    const memphis = {
      properties: { name: "Memphis", state: "Tennessee", country: "United States", countrycode: "US" },
      geometry: { coordinates: [-90.05, 35.15] },
    };
    await route.fulfill({ json: { features: [memphis] } }).catch(() => {});
  });
  const from = page.getByLabel("Current location", { exact: true });
  await from.fill("Memphi");
  await expect(page.getByRole("option", { name: /Memphis/ })).toBeVisible();
  await from.fill("Memph");
  await page.waitForTimeout(400);
  await page.getByLabel("Pickup", { exact: true }).focus();
  await page.waitForTimeout(1000);
  await expect(page.getByRole("listbox")).toHaveCount(0);
});

test("a half-typed departure is an error, not Now", async ({ page }) => {
  let planned = false;
  await openForm(page);
  await page.route("**/api/trips/plan/", (route) => { planned = true; return route.fulfill({ json: plan }); });
  await page.getByRole("button", { name: "Pick a time" }).click();
  const input = page.getByLabel(/Departure time/);
  await input.fill("");
  await expect(input).toBeVisible();
  await page.getByRole("button", { name: /plan my haul/i }).click();
  await expect(page.getByText("Enter a full date and time")).toBeVisible();
  expect(planned).toBe(false);
});

test("reduced motion scrolls to the plan and can go back to edit", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await open(page);
  await page.getByRole("button", { name: /plan my haul/i }).click();
  await expect(page.locator("#results h2")).toBeInViewport();
  await expect(page.locator("#results h2")).toBeFocused();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Current location", { exact: true })).toBeInViewport();
  await context.close();
});

test("log sheets ask for missing details and fit a phone", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await open(page, "/?trip=fixture-trip");
  const title = page.locator("#results h2");
  await expect(title).toBeVisible();
  expect(await title.evaluate((el) => Math.max(...[...el.children].map((c) => c.getBoundingClientRect().right)))).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Log sheets" }).click();
  const sheet = page.locator("#log-sheet");
  const overflow = () => sheet.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Zoom in" }).click();
  expect(await overflow()).toBeGreaterThan(300);

  await page.getByRole("button", { name: "Add details" }).click();
  for (const label of ["Driver name", "Carrier", "Main office", "Home terminal", "Truck / trailer no.", "Shipping document no.", "Shipper and commodity"]) {
    await page.getByLabel(label).fill("Test entry");
  }
  await page.getByRole("button", { name: "Sheet details" }).click();
  await expect(page.getByRole("button", { name: "Add details" })).toHaveCount(0);
  await expect(sheet.getByText("Test entry").first()).toBeVisible();
  await context.close();
});
