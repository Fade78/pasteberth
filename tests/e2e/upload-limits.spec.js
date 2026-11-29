const { test, expect } = require("@playwright/test");

const BODY_LIMIT = 2 * 1024 * 1024;
const FILE_LIMIT = 16 * 1024 * 1024;

async function openApp(page, request) {
  const reset = await request.post("/__e2e/reset");
  expect(reset.status()).toBe(204);
  await page.goto("./", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
}

async function dropFiles(page, files) {
  await page.locator('.zone[data-zone="default"]').evaluate((zone, inputs) => {
    const transfer = new DataTransfer();
    for (const input of inputs) {
      transfer.items.add(new File([new Uint8Array(input.size)], input.name, {
        type: "application/octet-stream",
      }));
    }
    zone.dispatchEvent(new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    }));
  }, files);
}

test("reports a multipart request that exceeds the configured limit", async ({ page, request }) => {
  await openApp(page, request);
  const zone = page.locator('.zone[data-zone="default"]');
  let uploads = 0;
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("/api/zones/default/items")) uploads += 1;
  });
  await zone.locator(".zone-count").click();
  await expect(zone.locator(".zone-capacity-panel")).toContainText("Maximum upload: 16.0 MB");
  await expect(zone.locator(".zone-capacity-panel")).toContainText("Multipart request limit: 2.0 MB");

  await dropFiles(page, [{ name: "oversized.bin", size: 3 * 1024 * 1024 }]);
  await expect(page.locator("#toast")).toContainText("Upload request is too large");
  expect(uploads).toBe(0);
  await expect(zone.locator(".thumb-wrap")).toHaveCount(0);
});

test("accepts below the multipart boundary and rejects above it before sending", async ({ page, request }) => {
  await openApp(page, request);
  const zone = page.locator('.zone[data-zone="default"]');
  const framingSize = await page.evaluate(async () => {
    const form = new FormData();
    form.append("file", new File([], "café-1.bin", { type: "application/octet-stream" }));
    form.append("preserve_name", "1");
    form.append("creation_method", "web_mouse_drop");
    const probe = new Request("https://pasteberth.invalid/", { method: "POST", body: form });
    return (await probe.arrayBuffer()).byteLength;
  });
  // Browsers can generate boundaries of different lengths on successive
  // requests; leave a margin rather than assuming this probe has the same one.
  const belowLimit = BODY_LIMIT - framingSize - 1024;
  const aboveLimit = BODY_LIMIT - framingSize + 1024;
  expect(belowLimit).toBeGreaterThan(0);

  let uploads = 0;
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("/api/zones/default/items")) uploads += 1;
  });
  await dropFiles(page, [{ name: "café-1.bin", size: belowLimit }]);
  await expect(zone.locator(".fname")).toHaveText("café-1.bin");
  expect(uploads).toBe(1);

  await dropFiles(page, [{ name: "café-2.bin", size: aboveLimit }]);
  await expect(page.locator("#toast")).toContainText("Upload request is too large");
  expect(uploads).toBe(1);
  await expect(zone.locator(".thumb-wrap")).toHaveCount(1);
});

test("measures native multipart bytes exactly for varied boundaries and filenames", async ({ page, request }) => {
  await page.route("**/static/app.js*", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const marker = "  async function upload(\n";
    expect(source).toContain(marker);
    await route.fulfill({
      response,
      body: source.replace(marker, `  window.__measureMultipart = prepareSizedMultipart;\n${marker}`),
    });
  });
  await openApp(page, request);
  const samples = await page.evaluate(async () => {
    const results = [];
    for (let i = 0; i < 24; i += 1) {
      const form = new FormData();
      const filename = i % 2 ? 'café "quoted".bin' : "line\r\nbreak.bin";
      form.append("file", new File([new Uint8Array(i * 7)], filename, {
        type: "application/octet-stream",
      }));
      form.append("preserve_name", "1");
      form.append("creation_method", "web_mouse_drop");
      const prepared = await window.__measureMultipart("/api/zones/default/items", form);
      const actual = (await prepared.request.clone().arrayBuffer()).byteLength;
      results.push({ estimated: prepared.size, actual });
    }
    return results;
  });
  expect(samples).toHaveLength(24);
  for (const sample of samples) expect(sample.estimated).toBe(sample.actual);
});

test("reports the independent content size limit", async ({ page, request }) => {
  await openApp(page, request);
  let uploads = 0;
  page.on("request", req => {
    if (req.method() === "POST" && req.url().includes("/api/zones/default/items")) uploads += 1;
  });
  await dropFiles(page, [{ name: "too-big.bin", size: FILE_LIMIT + 1 }]);
  await expect(page.locator("#toast")).toContainText("Content is too large");
  expect(uploads).toBe(0);
});

test("reports size failures while retaining successful batch uploads", async ({ page, request }) => {
  await openApp(page, request);
  const zone = page.locator('.zone[data-zone="default"]');
  await dropFiles(page, [
    { name: "small.bin", size: 4 },
    { name: "large.bin", size: BODY_LIMIT + 1 },
  ]);
  await expect(zone.locator(".fname")).toHaveText("small.bin");
  await expect(page.locator("#toast")).toContainText("1 file uploaded, 1 failed; 1 exceeds the size limit");
  await expect(zone.locator(".thumb-wrap")).toHaveCount(1);
});

test("reports when all batch uploads exceed the size limit", async ({ page, request }) => {
  await openApp(page, request);
  await dropFiles(page, [
    { name: "large-1.bin", size: BODY_LIMIT + 1 },
    { name: "large-2.bin", size: BODY_LIMIT + 1 },
  ]);
  await expect(page.locator("#toast")).toContainText("No files were uploaded: the files exceed the size limit");
  await expect(page.locator('.zone[data-zone="default"] .thumb-wrap')).toHaveCount(0);
});

for (const value of ["missing", null]) {
  test(`uploads normally when the multipart limit is ${String(value)}`, async ({ page, request }) => {
    await page.route("**/api/zones?schema=items", async route => {
      const response = await route.fetch();
      const overview = await response.json();
      if (value === "missing") delete overview.max_multipart_body_bytes;
      else overview.max_multipart_body_bytes = value;
      await route.fulfill({ response, json: overview });
    });
    await openApp(page, request);
    await dropFiles(page, [{ name: "small.bin", size: 4 }]);
    await expect(page.locator('.zone[data-zone="default"] .fname')).toHaveText("small.bin");
  });
}

test("uploads normally when multipart sizing is unavailable", async ({ page, request }) => {
  await page.addInitScript(() => {
    Request.prototype.arrayBuffer = async () => { throw new Error("unsupported"); };
  });
  await openApp(page, request);
  await dropFiles(page, [{ name: "small.bin", size: 4 }]);
  await expect(page.locator('.zone[data-zone="default"] .fname')).toHaveText("small.bin");
});

test("does not claim a size limit when the connection fails for a small upload", async ({ page, request }) => {
  await openApp(page, request);
  await page.route("**/api/zones/default/items", route => route.abort());
  await dropFiles(page, [{ name: "small.bin", size: 4 }]);
  await expect(page.locator("#toast")).toContainText("connection error or request-size limit");
});
