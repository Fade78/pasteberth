const { test, expect } = require("@playwright/test");

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwaDgAAAKEAYEml6crAAAAAElFTkSuQmCC";
const ZONE_ID = "fadeshed.github.io-work-exchange";

test("dotted discovered zone supports upload, preview and copy", async ({ page }) => {
  await page.addInitScript(() => {
    window.__copiedReferences = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async text => window.__copiedReferences.push(text) },
    });
  });
  await page.goto("./", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  const zone = page.locator(`[data-zone="${ZONE_ID}"]`);
  await expect(zone).toBeVisible();
  await zone.locator(".zone-select").click();

  const upload = page.waitForResponse(response =>
    response.request().method() === "POST"
      && response.url().endsWith(`/api/zones/${ZONE_ID}/items`),
  );
  await page.evaluate(base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const file = new File([bytes], "clipboard.png", { type: "image/png" });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, PNG);
  expect((await upload).status()).toBe(201);
  await expect(zone.locator(".fname")).toHaveText(/\.png$/);
  const reference = await zone.locator(".ref").textContent();
  expect(reference).toContain("/fadeshed.github.io/work/exchange/");

  await zone.getByRole("button", { name: "Copy link" }).click();
  await expect.poll(() => page.evaluate(() => window.__copiedReferences.at(-1))).toBe(reference);
  await zone.locator(".zoom-btn").click();
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv-ref")).toHaveText(reference);
  await expect(page.locator("#pv-img")).toBeVisible();
});
