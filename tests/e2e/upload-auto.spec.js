const { test, expect } = require("@playwright/test");

const FILE_LIMIT_MIB = Number.parseInt(process.env.PASTEBERTH_E2E_MAX_UPLOAD_SIZE || "25MiB", 10);
const FILE_LIMIT = FILE_LIMIT_MIB * 1024 * 1024;
const REQUEST_LIMIT = FILE_LIMIT + 4 * 1024 * 1024;

test("automatic multipart budget accepts a file at the configured content limit", async ({ page, request }) => {
  test.setTimeout(120_000);
  const reset = await request.post("/__e2e/reset");
  expect(reset.status()).toBe(204);
  const response = await request.get("./api/zones?schema=items");
  expect(response.status()).toBe(200);
  const overview = await response.json();
  expect(overview.max_upload_bytes).toBe(FILE_LIMIT);
  expect(overview.max_multipart_body_bytes).toBe(REQUEST_LIMIT);

  await page.goto("./", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  const zone = page.locator('.zone[data-zone="default"]');
  await zone.locator(".zone-count").click();
  await expect(zone.locator(".zone-capacity-panel"))
    .toContainText(`Maximum upload: ${FILE_LIMIT_MIB.toFixed(1)} MB`);
  await expect(zone.locator(".zone-capacity-panel"))
    .toContainText(`Multipart request limit: ${(FILE_LIMIT_MIB + 4).toFixed(1)} MB`);

  await zone.evaluate((element, size) => {
    const file = new File([new Uint8Array(size)], "at-limit.bin", {
      type: "application/octet-stream",
    });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    element.dispatchEvent(new DragEvent("drop", {
      bubbles: true, cancelable: true, dataTransfer,
    }));
  }, FILE_LIMIT);
  await expect(zone.locator(".fname")).toHaveText("at-limit.bin", { timeout: 90_000 });
  await expect(zone.locator(".thumb-wrap")).toHaveCount(1);
});
