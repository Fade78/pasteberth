const { test, expect } = require("@playwright/test");

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwaDgAAAKEAYEml6crAAAAAElFTkSuQmCC";

test.describe.configure({ mode: "serial" });

async function resetServer(request) {
  const response = await request.post("/__e2e/reset");
  expect(response.status()).toBe(204);
}

async function openApp(page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".zone")).toHaveCount(2);
  await expect(page.locator("#status-text")).toHaveText("online");
}

async function deferClipboard(page) {
  await page.addInitScript(() => {
    window.__clipboardWrites = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: text => new Promise((resolve, reject) => {
          window.__clipboardWrites.push({ text, resolve, reject });
        }),
      },
    });
  });
}

async function addTertiaryTabZone(page) {
  await page.route("**/api/zones/tertiary/items", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    });
  });
  await page.route("**/api/zones?schema=items", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const overview = await response.json();
    const template = overview.zones.find((zone) => zone.id === "secondary");
    overview.zones.push({ ...template, id: "tertiary", label: "Tertiary", busy: false });
    for (const groupName of ["All", "Tabbed"]) {
      const group = overview.groups.find((item) => item.name === groupName);
      group.zone_ids = [...group.zone_ids, "tertiary"];
      group.zone_count = group.zone_ids.length;
    }
    overview.groups.find((group) => group.name === "Secondary").layout = "tab";
    await route.fulfill({ response, json: overview });
  });
}

async function addMasonryTabZones(page) {
  await page.route("**/api/zones?schema=items", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const overview = await response.json();
    const makeItem = (zoneId, comment = "", kind = "binary") => ({
      id: `${zoneId}-item`,
      filename: `${zoneId}.txt`,
      kind,
      mime: kind === "image" ? "image/png" : "text/plain",
      size: 4,
      reference: `@${zoneId}.txt`,
      content_url: `data:image/png;base64,${ONE_PIXEL_PNG}`,
      created_at: "2026-01-01T12:00:00Z",
      comment,
      ...(kind === "image" ? { width: 320, height: 180 } : {}),
    });
    const defaultZone = overview.zones.find(zone => zone.id === "default");
    const secondaryZone = overview.zones.find(zone => zone.id === "secondary");
    defaultZone.items = [makeItem("default"), makeItem("default-history")];
    secondaryZone.items = [makeItem(
      "secondary",
      "A long comment keeps this zone taller than its neighbors. ".repeat(40),
    )];
    const extras = Array.from({ length: 40 }, (_, index) => ({
      ...defaultZone,
      id: `tab-${index}`,
      label: `Tab zone ${index}`,
      items: [],
    }));
    extras[0].items = [makeItem("tab-0", "", "image")];
    overview.zones.push(...extras);
    const zoneIds = overview.zones.map(zone => zone.id);
    for (const groupName of ["All", "Tabbed"]) {
      const group = overview.groups.find(item => item.name === groupName);
      group.zone_ids = zoneIds;
      group.zone_count = zoneIds.length;
    }
    await route.fulfill({ response, json: overview });
  });
}

async function dispatchPaste(page) {
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const file = new File([bytes], "clipboard.png", { type: "image/png" });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, ONE_PIXEL_PNG);
}

async function dispatchClipboardFile(page, name, bytes, type) {
  await page.evaluate(({ name, bytes, type }) => {
    const file = new File([Uint8Array.from(bytes)], name, { type });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, { name, bytes, type });
}

async function dispatchDistinctPaste(page, variant) {
  await page.evaluate((variant) => {
    const canvas = document.createElement("canvas");
    canvas.width = variant + 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    context.fillStyle = `rgb(${(variant * 37) % 256}, ${(variant * 53) % 256}, ${(variant * 71) % 256})`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL("image/png").split(",", 2)[1];
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const file = new File([bytes], "clipboard.png", { type: "image/png" });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, variant);
}

async function dispatchTextPaste(page, text, type = "text/plain") {
  await page.evaluate(({ text, type }) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData(type, text);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, { text, type });
}

async function readClipboardHtml(page) {
  return page.evaluate(async () => {
    for (const item of await navigator.clipboard.read({ unsanitized: ["text/html"] })) {
      if (item.types.includes("text/html")) {
        return (await item.getType("text/html")).text();
      }
    }
    return null;
  });
}

async function dispatchTextPasteFlavors(page, flavors) {
  await page.evaluate((flavors) => {
    const dataTransfer = new DataTransfer();
    for (const [type, text] of flavors) dataTransfer.setData(type, text);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, flavors);
}

async function dispatchTextDrop(page, selector, name, text) {
  await page.locator(selector).evaluate((element, payload) => {
    const file = new File([payload.text], payload.name, { type: "text/plain" });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
    });
    element.dispatchEvent(event);
  }, { name, text });
}

async function dispatchMixedPaste(page, text = "hello mixed world") {
  await page.evaluate((payload) => {
    const bytes = Uint8Array.from(atob(payload.base64), (char) => char.charCodeAt(0));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([bytes], "clipboard.png", { type: "image/png" }));
    dataTransfer.items.add(payload.text, "text/plain");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, { base64: ONE_PIXEL_PNG, text });
}

async function dispatchCanvasPaste(page, type) {
  const payload = await page.evaluate(async (mime) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 2;
    const context = canvas.getContext("2d");
    context.fillStyle = "#d56b36";
    context.fillRect(0, 0, 2, 2);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime));
    if (!blob) throw new Error(`could not encode ${mime}`);
    const buffer = await blob.arrayBuffer();
    return {
      type: blob.type,
      base64: btoa(String.fromCharCode(...new Uint8Array(buffer))),
    };
  }, type);
  await page.evaluate(({ base64, type }) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const file = new File([bytes], "clipboard-image", { type });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: dataTransfer });
    window.dispatchEvent(event);
  }, payload);
}

async function dispatchDrop(page, selector) {
  await page.locator(selector).evaluate((element, base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const file = new File([bytes], "dropped.png", { type: "image/png" });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
    });
    element.dispatchEvent(event);
  }, ONE_PIXEL_PNG);
}

async function dispatchItemsOnlyDrop(page, selector) {
  await page.locator(selector).evaluate((element) => {
    const file = new File([new Uint8Array([0, 1, 2, 3])], "items-only.zip", {
      type: "application/zip",
    });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files: [],
        items: [{ kind: "file", getAsFile: () => file }],
      },
    });
    element.dispatchEvent(event);
  });
}

async function dispatchMultiDrop(page, selector) {
  await page.locator(selector).evaluate((element, base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const dataTransfer = new DataTransfer();
    for (const name of ["first.png", "second.png"]) {
      dataTransfer.items.add(new File([bytes], name, { type: "image/png" }));
    }
    const event = new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
    });
    element.dispatchEvent(event);
  }, ONE_PIXEL_PNG);
}

async function dispatchInternalDrag(page, sourceSelector, targetSelector, copy = false) {
  await page.evaluate(({ sourceSelector, targetSelector, copy }) => {
    const source = document.querySelector(sourceSelector);
    const target = document.querySelector(targetSelector);
    if (!source || !target) throw new Error("internal transfer elements not found");
    const dataTransfer = new DataTransfer();
    const dragStart = new DragEvent("dragstart", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
    });
    source.dispatchEvent(dragStart);
    const sourceZone = source.closest(".zone").dataset.zone;
    const filename = source.querySelector("img")?.alt;
    dataTransfer.setData(
      "application/x-pasteberth-transfer",
      JSON.stringify({ source_zone: sourceZone, filenames: [filename] }),
    );
    const drop = new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
      ctrlKey: copy,
    });
    target.dispatchEvent(drop);
  }, { sourceSelector, targetSelector, copy });
}

async function dispatchBinaryDrop(page, selector, name = "archive.zip") {
  await page.locator(selector).evaluate((element, name) => {
    const file = new File([new Uint8Array([0, 1, 2, 3])], name, {
      type: "application/zip",
    });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
    });
    element.dispatchEvent(event);
  }, name);
}

async function uploadExternalFile(page, name = "external.txt") {
  const response = await page.request.post("/api/zones/default/images", {
    multipart: {
      image: {
        name,
        mimeType: "text/plain",
        buffer: Buffer.from("external filesystem drop\n"),
      },
      preserve_name: "1",
    },
  });
  expect(response.ok()).toBe(true);
}

async function uploadNamedItem(page, zone, name, contents, mimeType = "text/plain") {
  const response = await page.request.post(`/api/zones/${zone}/items`, {
    multipart: {
      file: {
        name,
        mimeType,
        buffer: Buffer.from(contents),
      },
      preserve_name: "1",
    },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

test.beforeEach(async ({ request }) => {
  await resetServer(request);
});

test.describe("timestamps", () => {
  test.use({ timezoneId: "UTC" });

  async function mockItems(page, items) {
    const response = await page.request.get("/api/zones?schema=items");
    const overview = await response.json();
    overview.zones.find(zone => zone.id === "default").items = items.map(item => ({
      id: item.filename,
      kind: "binary",
      mime: "application/octet-stream",
      size: 4,
      reference: `@${item.filename}`,
      content_url: `data:image/png;base64,${ONE_PIXEL_PNG}`,
      ...item,
    }));
    await page.route("**/api/zones?schema=items", route => route.fulfill({ json: overview }));
  }

  test("compact dates use elapsed 24 hours and preserve full details", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-01-02T12:00:00Z"));
    const cases = [
      ["recent.bin", "2026-01-02T11:00:00Z", "11:00:00 AM", "01/02/2026 11:00:00 AM"],
      ["yesterday.bin", "2026-01-01T13:00:00Z", "01:00:00 PM", "01/01/2026 01:00:00 PM"],
      ["exactly24.bin", "2026-01-01T12:00:00Z", "12:00:00 PM", "01/01/2026 12:00:00 PM"],
      ["over24.bin", "2026-01-01T11:59:59.999Z", "01/01/2026 11:59:59 AM", "01/01/2026 11:59:59 AM"],
      ["older.png", "2025-12-30T09:15:30Z", "12/30/2025 09:15:30 AM", "12/30/2025 09:15:30 AM"],
      ["future.bin", "2026-01-03T13:00:00Z", "01:00:00 PM", "01/03/2026 01:00:00 PM"],
      ["invalid.bin", "not-a-date", "Unknown time", "Unknown time"],
      ["missing.bin", null, "Unknown time", "Unknown time"],
    ];
    await mockItems(page, cases.map(([filename, created_at]) => ({
      filename,
      created_at,
      ...(filename === "older.png" ? { kind: "image", width: 1, height: 1 } : {}),
    })));
    await openApp(page);
    const zone = page.locator('.zone[data-zone="default"]');
    for (const [filename, , compact, full] of cases) {
      const thumbnail = zone.locator(`.thumb-wrap[data-item-id="${filename}"]`);
      await thumbnail.click();
      await expect(zone.locator(".fname")).toHaveText(filename);
      await expect(zone.locator(".dims")).toHaveText(
        `${filename === "older.png" ? "1×1" : "Bin"} · 4 B · ${compact}`,
      );
      for (const locator of [thumbnail, zone.locator(".thumb-big, .file-box")]) {
        const title = await locator.getAttribute("title");
        expect(title.split("\n").find(line => line.startsWith("Created:")))
          .toBe(`Created: ${full}`);
      }
    }

    await zone.locator('.thumb-wrap[data-item-id="recent.bin"]').click();
    await zone.locator('.thumb-wrap[data-item-id="older.png"]').click({ modifiers: ["Control"] });
    await expect(zone.locator(".selection-summary-meta")).toHaveText([
      "4 B · 01/02/2026 11:00:00 AM",
      "4 B · 12/30/2025 09:15:30 AM",
    ]);
  });

  test("compact dates cross 24 hours on an unchanged poll without NEW", async ({ page }) => {
    const now = new Date("2026-01-02T12:00:00Z");
    await page.clock.install({ time: now });
    await page.clock.setFixedTime(now);
    await mockItems(page, [{ filename: "unchanged.bin", created_at: "2026-01-01T12:00:00Z" }]);
    await openApp(page);
    const zone = page.locator('.zone[data-zone="default"]');
    const zoneElement = await zone.elementHandle();
    await expect(zone.locator(".dims")).toHaveText("Bin · 4 B · 12:00:00 PM");
    const tooltip = await zone.locator(".thumb-wrap").getAttribute("title");

    await page.clock.setFixedTime(new Date(now.getTime() + 1));
    const poll = page.waitForResponse(response => response.url().endsWith("/api/zones?schema=items"));
    await page.clock.fastForward(10_000);
    await poll;
    expect(await zoneElement.evaluate(element => element.isConnected)).toBe(true);
    await expect(zone.locator(".dims")).toHaveText("Bin · 4 B · 01/01/2026 12:00:00 PM");
    await expect(zone.locator(".thumb-wrap")).toHaveAttribute("title", tooltip);
    await expect(zone.locator(".new-badge")).toHaveCount(0);
  });

  test("content identity detects same-size replacements but not comments", async ({ page }) => {
    const item = {
      filename: "stable.bin", created_at: "2026-01-01T12:00:00Z",
      sha256: "a".repeat(64), etag: '"version-a"', comment: "original",
    };
    await mockItems(page, [item]);
    await openApp(page);
    const zone = page.locator('.zone[data-zone="default"]');
    await expect(zone.locator(".new-badge")).toHaveCount(0);

    await mockItems(page, [{ ...item, comment: "edited" }]);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(zone.locator(".thumb-wrap")).toHaveAttribute("title", /Comment: edited/);
    await expect(zone.locator(".new-badge")).toHaveCount(0);

    await mockItems(page, [{
      ...item, sha256: "b".repeat(64), etag: '"version-b"',
      marked: true, comment: "A note",
    }]);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(zone.locator(".thumb-wrap .new-badge")).toHaveCount(1);
    await expect(zone.locator(".thumb-wrap .mark-indicator")).toHaveCount(1);
    await expect(zone.locator(".thumb-wrap .comment-indicator")).toHaveCount(1);
    await expect(zone.locator(".thumb-wrap")).toHaveAttribute(
      "aria-label", "Select stable.bin, new, marked, has comment",
    );
  });

  test("limite l'index de contenu avec un défilement interne", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await mockItems(page, Array.from({ length: 30 }, (_, index) => ({
      filename: `item-${index}.txt`,
      created_at: "2026-01-01T12:00:00Z",
    })));
    await openApp(page);

    const thumbs = page.locator('[data-zone="default"] .thumbs');
    await expect(thumbs).toBeVisible();
    await expect(thumbs).toHaveCSS("max-height", "176px");
    const dimensions = await thumbs.evaluate(element => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
    }));
    expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight);
    await expect(page.locator(".grid")).toHaveCSS("align-items", "start");

    const scrolledTop = await thumbs.evaluate(element => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop;
    });
    expect(scrolledTop).toBeGreaterThan(0);
    const refresh = page.waitForResponse(
      response => response.url().endsWith("/api/zones?schema=items"),
    );
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await refresh;
    await expect.poll(() => thumbs.evaluate(element => element.scrollTop)).toBe(scrolledTop);

    const rerenderedTop = await thumbs.evaluate(element => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop;
    });
    await page.locator('[data-zone="default"] .clear-btn').click();
    await expect.poll(() => thumbs.evaluate(element => element.scrollTop)).toBe(rerenderedTop);

    await page.setViewportSize({ width: 500, height: 800 });
    await expect(thumbs).toHaveCSS("max-height", "132px");
  });

  for (const layout of ["area", "tab"]) {
    test(`garde le défilement de l'index pendant la sélection en vue ${layout}`, async ({ page }) => {
      await page.setViewportSize({ width: 1100, height: 800 });
      await mockItems(page, Array.from({ length: 30 }, (_, index) => ({
        filename: `item-${index}.txt`,
        created_at: "2026-01-01T12:00:00Z",
      })));
      await openApp(page);
      if (layout === "tab") {
        await page.locator('.group-tab[data-group="Tabbed"]').click();
        await page.locator('.tab-zone-link[data-zone="default"]').click();
      }
      const zone = page.locator('.zone[data-zone="default"]');
      const thumbs = zone.locator(".thumbs");
      const scrollTop = await thumbs.evaluate(element => {
        element.scrollTop = element.scrollHeight;
        return element.scrollTop;
      });
      expect(scrollTop).toBeGreaterThan(0);
      const visibleId = await thumbs.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return [...element.querySelectorAll(".thumb-wrap")].find(button => {
          const rect = button.getBoundingClientRect();
          return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        })?.dataset.itemId;
      });
      expect(visibleId).toBeTruthy();
      expect(visibleId).not.toBe("item-29.txt");
      const item = zone.locator(`.thumb-wrap[data-item-id="${visibleId}"]`);
      await item.click();
      await expect(zone.locator(".fname")).toHaveText(visibleId);
      await expect.poll(() => thumbs.evaluate(element => element.scrollTop)).toBe(scrollTop);
      await expect(item).toBeFocused();
      await item.press("Enter");
      await expect(item).toBeFocused();
      await expect.poll(() => thumbs.evaluate(element => element.scrollTop)).toBe(scrollTop);
      await zone.locator('.thumb-wrap[data-item-id="item-29.txt"]').click({ modifiers: ["Control"] });
      await expect(zone.locator(".bulk-summary")).toHaveText("2 files selected");
      await expect.poll(() => thumbs.evaluate(element => element.scrollTop)).toBe(scrollTop);
    });
  }

  test("garde l'index fixe au-dessus des commandes entre deux types d'objets", async ({ page }) => {
    await mockItems(page, [
      { filename: "image.png", kind: "image", mime: "image/png", width: 1, height: 1,
        created_at: "2026-01-01T12:00:00Z" },
      { filename: "archive.bin", created_at: "2026-01-01T12:00:00Z" },
    ]);
    await openApp(page);
    const zone = page.locator('.zone[data-zone="default"]');
    const index = zone.locator(".history-index");
    const dimensions = () => index.evaluate(el => ({
      top: el.getBoundingClientRect().top,
      height: el.getBoundingClientRect().height,
      beforeControls: !!(el.compareDocumentPosition(el.parentElement.querySelector(".latest"))
        & Node.DOCUMENT_POSITION_FOLLOWING),
    }));
    const before = await dimensions();
    await zone.locator('.thumb-wrap[data-item-id="archive.bin"]').click();
    const after = await dimensions();
    expect(after).toEqual(before);
    expect(after.beforeControls).toBe(true);
    await expect(zone.locator(".thumbs")).toHaveCSS("height", "176px");
  });
});

test("uses generic uploads and per-zone items with content-only metadata", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  await page.route("**/api/zones?schema=items", async route => {
    const response = await route.fetch();
    const overview = await response.json();
    for (const zone of overview.zones) delete zone.items;
    await route.fulfill({ response, json: overview });
  });
  await page.route("**/api/zones/*/items", async route => {
    const response = await route.fetch();
    const payload = await response.json();
    for (const item of payload.items || [payload]) delete item.preview_url;
    await route.fulfill({ response, json: payload });
  });
  await openApp(page);
  await page.getByRole("button", { name: "Select zone Default" }).click();
  const uploadRequest = page.waitForRequest(request => (
    request.method() === "POST" && request.url().endsWith("/api/zones/default/items")
  ));
  await dispatchPaste(page);
  const upload = await uploadRequest;
  expect(upload.postDataBuffer().includes(Buffer.from('name="file";'))).toBe(true);
  expect(upload.postDataBuffer().includes(Buffer.from('name="image";'))).toBe(false);
  const image = page.locator('[data-zone="default"] .thumb-big');
  await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBe(1);
  await page.reload();
  await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBe(1);
  expect(requests).toContain("/api/zones/default/items");
  expect(requests).toContain("/api/zones/secondary/items");
  expect(requests.some(path => /\/images(?:\/|$)|\/previews\//.test(path))).toBe(false);
});

test("charge les zones et expose une sélection clavier accessible", async ({ page }) => {
  await openApp(page);
  const brandIcon = page.locator(".brand-icon");
  await expect(brandIcon).toHaveAttribute("src", "/static/favicon.svg");
  expect(await brandIcon.evaluate(icon => icon.complete && icon.naturalWidth > 0)).toBe(true);

  const defaultZone = page.locator('[data-zone="default"]');
  const secondary = page.locator('[data-zone="secondary"]');
  await expect(defaultZone.getByRole("button", { name: "Select zone Default" }))
    .toHaveAttribute("aria-current", "false");

  await page.locator("body").press("2");
  await expect(secondary.getByRole("button", { name: "Select zone Secondary" }))
    .toHaveAttribute("aria-current", "true");
  await expect(secondary).toHaveClass(/active/);
  await expect(defaultZone).not.toHaveClass(/active/);
});

test("prune demande confirmation et appelle le serveur uniquement après accord", async ({ page }) => {
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  const order = await zone.locator(".zone-head > button").evaluateAll(
    buttons => buttons.map(button => button.textContent.trim()),
  );
  expect(order.indexOf("Prune")).toBeLessThan(order.indexOf("Confirm"));
  expect(order.indexOf("Confirm")).toBeLessThan(order.indexOf("Add files"));
  let requests = 0;
  await page.route("**/api/zones/default/prune", async route => {
    requests += 1;
    await route.fulfill({ json: { zone: "default", retain: 3, filenames: ["old.txt"] } });
  });
  page.once("dialog", dialog => dialog.dismiss());
  await zone.getByRole("button", { name: "Prune Default" }).click();
  expect(requests).toBe(0);
  page.once("dialog", dialog => dialog.accept());
  await zone.getByRole("button", { name: "Prune Default" }).click();
  await expect(page.locator("#toast")).toContainText("1 files pruned");
  expect(requests).toBe(1);
});

test("passe en mode compact à 500px", async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 525 });
  await openApp(page);

  await page.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);
  await expect(page.locator('[data-zone="default"] .latest')).toBeVisible();
  await expect(page.locator(".grid")).toHaveCSS("gap", "8px");
  await expect(page.locator(".zone").first()).toHaveCSS("min-height", "0px");
  const widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(widths.scroll).toBe(widths.client);
  await page.setViewportSize({ width: 320, height: 844 });
  const narrowWidths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(narrowWidths.scroll).toBe(narrowWidths.client);
});

test("refuse un collage sans zone active", async ({ page }) => {
  await openApp(page);
  const before = await page.locator(".latest").count();

  await dispatchPaste(page);

  await expect(page.locator("#toast")).toContainText("Choose a zone first");
  await expect.poll(() => page.locator(".latest").count()).toBe(before);
});

test("les contrôles d'action ne changent pas la cible de collage", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const secondary = page.locator('[data-zone="secondary"]');
  await defaultZone.locator(".zone-select").click();
  await dispatchPaste(page);
  await secondary.locator(".zone-select").click();
  await defaultZone.locator(".copy-btn").focus();
  await expect(secondary.locator(".zone-select")).toHaveAttribute("aria-current", "true");

  const pasteRequest = page.waitForRequest(request => (
    request.method() === "POST" && request.url().includes("/api/zones/secondary/items")
  ));
  await dispatchPaste(page);
  await pasteRequest;
  await expect(secondary.locator(".latest")).toBeVisible();
  await expect(defaultZone.locator(".zone-select")).toHaveAttribute("aria-current", "false");
});

test("les dialogues isolent le collage et les raccourcis globaux", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const secondary = page.locator('[data-zone="secondary"]');
  await defaultZone.locator(".zone-select").click();
  await dispatchPaste(page);
  await defaultZone.locator(".thumb-big").press("Enter");
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv")).toHaveAttribute("aria-label", /Preview of/);
  await expect(page.locator("#pv-close")).toBeFocused();

  await page.keyboard.press("2");
  await page.keyboard.press("a");
  await page.keyboard.press("u");
  await page.keyboard.press("c");
  await dispatchPaste(page);
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await expect(defaultZone.locator(".zone-select")).toHaveAttribute("aria-current", "true");
  await expect(secondary.locator(".zone-select")).toHaveAttribute("aria-current", "false");
  await page.locator("#pv-close").click();
  await expect(page.locator("#pv")).toBeHidden();
});

test("la confirmation de remplacement commence par Cancel et restaure le focus", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await dispatchBinaryDrop(page, ".zone[data-zone=\"default\"]");
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await defaultZone.locator(".zone-select").focus();
  await dispatchBinaryDrop(page, ".zone[data-zone=\"default\"]");
  await expect(page.locator("#replace")).toBeVisible();
  await expect(page.locator("#replace-cancel")).toBeFocused();
  await expect(page.locator("#replace-message")).toContainText("Default");
  await expect(page.locator("#replace")).toHaveAttribute(
    "aria-describedby",
    "replace-message replace-filename",
  );
  await page.keyboard.press("2");
  await page.keyboard.press("c");
  await dispatchPaste(page);
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await expect(defaultZone.locator(".zone-select")).toHaveAttribute("aria-current", "true");

  const originalZoneSelect = await defaultZone.locator(".zone-select").elementHandle();
  const refreshDone = page.waitForResponse((response) => (
    response.request().method() === "GET"
      && response.url().endsWith("/api/zones?schema=items")
  ));
  await Promise.all([
    refreshDone,
    page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))),
  ]);
  await expect.poll(() => originalZoneSelect.evaluate((element) => element.isConnected))
    .toBe(false);

  await page.keyboard.press("Enter");
  await expect(page.locator("#replace")).toBeHidden();
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await expect(defaultZone.locator(".zone-select")).toBeFocused();
});

test("désélectionne la zone absente du groupe actif", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Select zone Default" }).click();
  await page.locator('.group-tab[data-group="Secondary"]').click();

  await expect(page.locator(".zone")).toHaveCount(1);
  await expect(page.locator('[data-zone="secondary"] .zone-select'))
    .toHaveAttribute("aria-current", "false");

  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator('[data-zone="secondary"] .zone-select'))
    .toHaveAttribute("aria-current", "false");

  await page.locator('.group-tab[data-group="Secondary"]').click();
  await page.locator('[data-zone="secondary"] .zone-select').click();
  await page.getByRole("button", { name: "All" }).click();
  await expect(page.locator('[data-zone="secondary"] .zone-select'))
    .toHaveAttribute("aria-current", "false");

  let uploadSeen = false;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/zones/")) {
      uploadSeen = true;
    }
  });
  await dispatchPaste(page);
  await expect(page.locator("#toast")).toContainText("Choose a zone first");
  expect(uploadSeen).toBe(false);
});

test("le focus Tab sélectionne la première zone visible", async ({ page }) => {
  await openApp(page);
  await page.locator('.group-tab[data-group="Secondary"]').click();
  await page.getByRole("button", { name: "Group options" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.locator('[data-zone="secondary"] .zone-select'))
    .toHaveAttribute("aria-current", "true");
});

test("conserve le focus sur le groupe après son changement au clavier", async ({ page }) => {
  await openApp(page);
  const secondaryTab = page.locator('.group-tab[data-group="Secondary"]');
  await secondaryTab.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.group-tab[data-group="Secondary"]')).toBeFocused();
});

test("le layout tab ouvre une zone et permet une sélection multiple au Shift-clic", async ({ page }) => {
  await openApp(page);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator(".grid")).toHaveClass(/tab-layout/);
  await expect(page.locator(".tab-zone-link")).toHaveCount(2);
  await expect(page.locator(".zone")).toHaveCount(0);

  const defaultLink = page.locator('.tab-zone-link[data-zone="default"]');
  const secondaryLink = page.locator('.tab-zone-link[data-zone="secondary"]');
  await defaultLink.focus();
  await page.keyboard.press("2");
  await expect(secondaryLink).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("a");
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await expect(defaultLink).toBeFocused();
  await expect(secondaryLink).toHaveAttribute("aria-current", "true");
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", {
    key: "a",
    ctrlKey: true,
    bubbles: true,
  })));
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", {
    key: "u",
    ctrlKey: true,
    bubbles: true,
  })));
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await page.keyboard.press("u");
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);
  await expect(defaultLink).toBeFocused();
  await expect(secondaryLink).toHaveAttribute("aria-current", "true");
  await defaultLink.click();
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(1);
  const zoneSelect = page.locator('.tab-zone-main .zone[data-zone="default"] .zone-select');
  await zoneSelect.focus();
  await page.keyboard.press("u");
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(1);
  await defaultLink.click({ modifiers: ["Control"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);
  await secondaryLink.hover();
  await expect(defaultLink).toHaveAttribute("aria-current", "true");
  await expect(secondaryLink).toHaveAttribute("aria-current", "false");
  const pasteRequest = page.waitForRequest(request => (
    request.method() === "POST" && request.url().includes("/api/zones/default/items")
  ));
  await dispatchPaste(page);
  await pasteRequest;
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(1);
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(0);
  await defaultLink.click({ modifiers: ["Control"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);
  await secondaryLink.click({ modifiers: ["Control"] });
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  const dropRequest = page.waitForRequest(request => (
    request.method() === "POST" && request.url().includes("/api/zones/secondary/items")
  ));
  await dispatchDrop(page, '.tab-zone-link[data-zone="secondary"]');
  await dropRequest;
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  await defaultLink.click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(1);
  await page.locator('.group-tab[data-group="All"]').click();
  await expect(page.locator(".grid")).not.toHaveClass(/tab-layout/);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(1);
  await secondaryLink.click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(0);

  await defaultLink.click({ modifiers: ["Shift"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await secondaryLink.click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  await secondaryLink.click({ modifiers: ["Control"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);
  await defaultLink.click();
  await secondaryLink.click({ modifiers: ["Control", "Shift"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await secondaryLink.click({ modifiers: ["Control", "Shift"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);

  await page.getByRole("button", { name: "Group options" }).click();
  await page.getByLabel("Layout").selectOption("area");
  await expect(page.locator(".tab-zone-list")).toHaveCount(0);
  await expect(page.locator(".zone")).toHaveCount(2);
  await page.getByRole("button", { name: "Group options" }).click();
  await page.getByLabel("Layout").selectOption("tab");
  await expect(page.locator(".tab-zone-list")).toBeVisible();
  await secondaryLink.click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator(".tab-zone-list")).toBeVisible();
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(1);
});

test("le layout tab empile les colonnes et fait défiler la liste des zones", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await addMasonryTabZones(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await page.locator('.group-tab[data-group="Tabbed"]').click();

  const sidebar = page.locator(".tab-zone-list");
  await expect(sidebar).toHaveCSS("min-height", "240px");
  await expect(sidebar).toHaveCSS("overflow-y", "auto");
  const sidebarDimensions = await sidebar.evaluate(element => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    viewportHeight: window.innerHeight,
  }));
  expect(sidebarDimensions.scrollHeight).toBeGreaterThan(sidebarDimensions.clientHeight);
  expect(sidebarDimensions.clientHeight).toBeLessThanOrEqual(sidebarDimensions.viewportHeight);
  const sidebarFocusLink = sidebar.locator('.tab-zone-link[data-zone="default"]');
  await sidebarFocusLink.focus();
  const sidebarScrollTop = await sidebar.evaluate(element => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(sidebarScrollTop).toBeGreaterThan(0);
  const refresh = page.waitForResponse(
    response => response.url().endsWith("/api/zones?schema=items"),
  );
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refresh;
  await expect.poll(() => sidebar.evaluate(element => element.scrollTop)).toBe(sidebarScrollTop);
  await expect(sidebarFocusLink).toBeFocused();

  const defaultLink = page.locator('.tab-zone-link[data-zone="default"]');
  const secondaryLink = page.locator('.tab-zone-link[data-zone="secondary"]');
  const tertiaryLink = page.locator('.tab-zone-link[data-zone="tab-0"]');
  await defaultLink.click();
  await secondaryLink.click({ modifiers: ["Control"] });
  await tertiaryLink.click({ modifiers: ["Control"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(3);
  await expect(page.locator('.tab-zone-main .zone[data-zone="tab-0"] .thumb-big'))
    .toHaveAttribute("width", "320");

  const dimensions = await page.locator(".tab-zone-main .zone").evaluateAll(elements => (
    Object.fromEntries(elements.map(element => [element.dataset.zone, {
      top: element.getBoundingClientRect().top,
      bottom: element.getBoundingClientRect().bottom,
      height: element.getBoundingClientRect().height,
    }]))
  ));
  expect(dimensions.secondary.height).toBeGreaterThan(dimensions.default.height);
  expect(dimensions["tab-0"].top).toBeGreaterThan(dimensions.default.bottom);
  expect(dimensions["tab-0"].top).toBeLessThan(dimensions.secondary.bottom);

  await defaultLink.focus();
  await page.setViewportSize({ width: 500, height: 800 });
  await expect.poll(() => page.locator(".tab-zone-main").getAttribute("data-column-count")).toBe("1");
  await expect(defaultLink).toBeFocused();
  await page.setViewportSize({ width: 1200, height: 300 });
  await expect.poll(() => page.locator(".tab-zone-main").getAttribute("data-column-count")).toBe("2");
  await expect.poll(() => page.locator(".tab-zone-list").evaluate(element => (
    element.getBoundingClientRect().bottom <= window.innerHeight
  ))).toBe(true);
  const domOrder = await page.locator(".tab-zone-main > .zone").evaluateAll(elements => (
    elements.map(element => element.dataset.zone)
  ));
  expect(domOrder).toEqual(["default", "secondary", "tab-0"]);
});

test("préserve le focus et l’éditeur pendant les rerendus du layout tab", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await addMasonryTabZones(page);
  await page.route("**/api/zones/default/items/default-item/comment", async route => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }
    const payload = route.request().postDataJSON();
    await route.fulfill({ json: { comment: payload.comment } });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await page.locator('.group-tab[data-group="Tabbed"]').click();

  const defaultLink = page.locator('.tab-zone-link[data-zone="default"]');
  const secondaryLink = page.locator('.tab-zone-link[data-zone="secondary"]');
  const tertiaryLink = page.locator('.tab-zone-link[data-zone="tab-0"]');
  await defaultLink.click();
  await secondaryLink.click({ modifiers: ["Control"] });
  await tertiaryLink.click({ modifiers: ["Control"] });

  const defaultZone = page.locator('.tab-zone-main .zone[data-zone="default"]');
  await defaultZone.locator(".comment-btn").click();
  const editor = defaultZone.locator(".comment-editor");
  const input = editor.locator("textarea");
  const unsavedComment = "Unsaved comment survives responsive reflow";
  await input.fill(unsavedComment);
  await input.evaluate(element => { element.style.height = "220px"; });
  await expect.poll(() => page.evaluate(() => {
    const zone = document.querySelector('.tab-zone-main .zone[data-zone="default"]');
    const next = document.querySelector('.tab-zone-main .zone[data-zone="tab-0"]');
    if (!zone || !next) return true;
    const zoneRect = zone.getBoundingClientRect();
    const nextRect = next.getBoundingClientRect();
    return nextRect.right <= zoneRect.left
      || nextRect.left >= zoneRect.right
      || nextRect.top >= zoneRect.bottom;
  })).toBe(true);

  await page.setViewportSize({ width: 500, height: 800 });
  await expect.poll(() => page.locator(".tab-zone-main").getAttribute("data-column-count")).toBe("1");
  await expect(input).toHaveValue(unsavedComment);
  await expect(input).toBeFocused();

  await page.setViewportSize({ width: 1200, height: 800 });
  await expect.poll(() => page.locator(".tab-zone-main").getAttribute("data-column-count")).toBe("2");
  await expect(input).toHaveValue(unsavedComment);
  await expect(input).toBeFocused();

  const refreshWithDraft = page.waitForResponse(
    response => response.url().endsWith("/api/zones?schema=items"),
  );
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refreshWithDraft;
  await expect(input).toHaveValue(unsavedComment);
  await expect(input).toBeFocused();

  const historyThumbnail = defaultZone.locator(".thumb-wrap").nth(1);
  await historyThumbnail.click();
  await expect(defaultZone.locator('.latest[data-item-id="default-history-item"]')).toHaveCount(1);
  await defaultZone.locator(".thumb-wrap").nth(0).click();
  await expect(defaultZone.locator('.latest[data-item-id="default-item"] .comment-editor textarea'))
    .toHaveValue(unsavedComment);

  const saveResponse = page.waitForResponse(
    response => response.request().method() === "PATCH" && response.url().includes("/comment"),
  );
  await editor.getByRole("button", { name: "Save" }).click();
  await saveResponse;
  await expect(defaultZone.locator(".comment-editor")).toHaveCount(0);
  const commentButton = defaultZone.locator(".comment-btn");
  await commentButton.focus();
  const refresh = page.waitForResponse(
    response => response.url().endsWith("/api/zones?schema=items"),
  );
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refresh;
  await expect(commentButton).toBeFocused();

  const thumbnail = defaultZone.locator(".thumb-wrap").nth(0);
  await thumbnail.click();
  await expect(thumbnail).toBeFocused();
});

test("l'index reste en place pendant la sélection en colonnes TAB", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await addMasonryTabZones(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await page.locator('.tab-zone-link[data-zone="default"]').click();
  await page.locator('.tab-zone-link[data-zone="secondary"]').click({ modifiers: ["Control"] });
  await page.locator('.tab-zone-link[data-zone="tab-0"]').click({ modifiers: ["Control"] });
  const zone = page.locator('.tab-zone-main .zone[data-zone="default"]');
  const index = zone.locator(".history-index");
  const before = await index.boundingBox();
  await zone.locator(".thumb-wrap").nth(1).click();
  await expect(zone.locator('.latest[data-item-id="default-history-item"]')).toBeVisible();
  const after = await index.boundingBox();
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  expect(Math.abs(after.height - before.height)).toBeLessThan(1);
});

test("migre la zone active historique vers les zones ouvertes", async ({ page }) => {
  await openApp(page);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  const secondaryLink = page.locator('.tab-zone-link[data-zone="secondary"]');
  await secondaryLink.click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);

  await page.evaluate(() => {
    sessionStorage.removeItem("pb.openZonesByGroup:/");
    localStorage.removeItem("pb.openZones");
    localStorage.setItem("pb.activeZone", "secondary");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
});

test("mémorise indépendamment les zones ouvertes de chaque groupe pendant la session", async ({ page }) => {
  await addTertiaryTabZone(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");

  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await page.locator('.tab-zone-link[data-zone="default"]').click();
  await page.locator('.tab-zone-link[data-zone="tertiary"]').click({ modifiers: ["Control"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await page.locator('.group-tab[data-group="Secondary"]').click();
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);
  await page.locator('.tab-zone-link[data-zone="secondary"]').click();
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(1);

  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(1);
  await expect(page.locator('.tab-zone-main .zone[data-zone="tertiary"]')).toHaveCount(1);
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(0);
  await expect(page.locator('.tab-zone-link[aria-current="true"]')).toHaveCount(0);

  await page.locator('.group-tab[data-group="Secondary"]').click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(1);
  await expect(page.locator('.tab-zone-main .zone[data-zone="tertiary"]')).toHaveCount(1);
  await page.locator('.group-tab[data-group="Secondary"]').click();
  await page.keyboard.press("u");
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await page.locator('.group-tab[data-group="Secondary"]').click();
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);
});

test("ignore les zones absentes et les valeurs invalides du stockage de session", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pb.activeGroup", "Tabbed");
    sessionStorage.setItem("pb.openZonesByGroup:/", JSON.stringify([
      ["Tabbed", ["default", 42, "missing-zone", "default"]],
    ]));
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(1);
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(1);
});

test("ne rouvre pas une zone retirée du groupe pendant une autre vue", async ({ page }) => {
  await openApp(page);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await page.locator('.tab-zone-link[data-zone="default"]').click();
  await page.locator('.tab-zone-link[data-zone="secondary"]').click({ modifiers: ["Control"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await page.locator('.group-tab[data-group="All"]').click();
  await page.route("**/api/zones?schema=items", async route => {
    const response = await route.fetch();
    const overview = await response.json();
    const group = overview.groups.find(item => item.name === "Tabbed");
    group.zone_ids = ["secondary"];
    group.zone_count = 1;
    await route.fulfill({ response, json: overview });
  });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator('.group-tab[data-group="Tabbed"]')).toContainText("(1)");
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(0);
  await expect(page.locator('.tab-zone-main .zone[data-zone="secondary"]')).toHaveCount(1);
});

test("conserve les sélections entre groupes lorsque le stockage de session est bloqué", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      get() { throw new Error("storage blocked"); },
    });
  });
  await openApp(page);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await page.locator('.tab-zone-link[data-zone="default"]').click();
  await page.locator('.group-tab[data-group="All"]').click();
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="default"]')).toHaveCount(1);
});

test("sélectionne des plages de zones TAB avec les modificateurs et masque la colonne", async ({ page }) => {
  await addTertiaryTabZone(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator(".zone")).toHaveCount(3);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator(".tab-zone-link")).toHaveCount(3);

  const defaultLink = page.locator('.tab-zone-link[data-zone="default"]');
  const secondaryLink = page.locator('.tab-zone-link[data-zone="secondary"]');
  const tertiaryLink = page.locator('.tab-zone-link[data-zone="tertiary"]');

  await defaultLink.click();
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(1);
  await tertiaryLink.click({ modifiers: ["Shift"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(3);
  await expect(tertiaryLink).toHaveAttribute("aria-current", "true");
  await expect(page.locator('.tab-zone-link[aria-pressed="true"]')).toHaveCount(3);

  await secondaryLink.click({ modifiers: ["Control"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);
  await expect(secondaryLink).toHaveAttribute("aria-pressed", "false");
  await secondaryLink.click({ modifiers: ["Meta"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(3);
  await secondaryLink.click({ modifiers: ["Meta"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(2);

  await defaultLink.click();
  await tertiaryLink.click({ modifiers: ["Control", "Shift"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(3);
  await tertiaryLink.click({ modifiers: ["Control", "Shift"] });
  await expect(page.locator(".tab-zone-main .zone")).toHaveCount(0);

  const options = page.getByRole("button", { name: "Group options" });
  await options.click();
  const sidebarToggle = page.getByRole("checkbox", { name: "Show zone column" });
  await expect(sidebarToggle).toBeChecked();
  await sidebarToggle.click();
  await expect(page.locator(".grid")).toHaveClass(/tab-sidebar-hidden/);
  await expect(page.locator(".tab-zone-list")).toHaveCount(0);

  let uploadSeen = false;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/api/zones/")) {
      uploadSeen = true;
    }
  });
  await dispatchPaste(page);
  await expect(page.locator("#toast")).toContainText("Choose a zone first");
  expect(uploadSeen).toBe(false);

  await page.locator('.group-tab[data-group="Secondary"]').click();
  await expect(page.locator(".grid")).toHaveClass(/tab-layout/);
  await expect(page.locator(".tab-zone-list")).toBeVisible();
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator(".tab-zone-list")).toHaveCount(0);

  await options.click();
  await expect(page.getByRole("checkbox", { name: "Show zone column" })).not.toBeChecked();
  await page.getByRole("checkbox", { name: "Show zone column" }).click();
  await expect(page.locator(".tab-zone-list")).toBeVisible();
  await page.locator('.group-tab[data-group="All"]').click();
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  await expect(page.locator(".tab-zone-list")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator(".tab-zone-list")).toBeVisible();
});

test("les options filtrent les groupes vides et les compteurs", async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.group-tab[data-group="Empty"]')).toBeVisible();

  const options = page.getByRole("button", { name: "Group options" });
  await options.click();
  await expect(options).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("checkbox", { name: "Hide empty groups" })).toBeFocused();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".group-options-dropdown")).toBeVisible();
  await expect(options).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(options).toHaveAttribute("aria-expanded", "false");
  await expect(options).toBeFocused();

  await options.click();
  await expect(options).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(options).toHaveAttribute("aria-expanded", "false");
  await expect(options).toBeFocused();

  await options.click();
  await page.getByRole("checkbox", { name: "Hide empty groups" }).click();
  await expect(page.locator('.group-tab[data-group="Empty"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Group options" })).toBeFocused();

  await page.getByRole("button", { name: "Group options" }).click();
  await page.getByRole("checkbox", { name: "Show zone counts" }).click();
  await expect(page.getByRole("button", { name: "All" })).toHaveText("All");
  await expect(page.getByRole("button", { name: "Group options" })).toBeFocused();
});

test("diffère les changements de données pendant l'utilisation d'un menu", async ({ page }) => {
  await uploadNamedItem(page, "default", "before-refresh.txt", "before");
  await openApp(page);
  const defaultZone = page.locator('.zone[data-zone="default"]');
  const secondaryZone = page.locator('.zone[data-zone="secondary"]');
  const secondaryElement = await secondaryZone.elementHandle();
  const options = page.getByRole("button", { name: "Group options" });

  await options.click();
  const dropdown = page.locator(".group-options-dropdown");
  await expect(dropdown).toBeVisible();

  await uploadNamedItem(page, "default", "during-menu.txt", "arrived during menu");
  const refresh = page.waitForResponse(response => (
    response.request().method() === "GET"
      && response.url().endsWith("/api/zones?schema=items")
  ));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refresh;

  await expect(dropdown).toBeVisible();
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);
  expect(await secondaryElement.evaluate(element => element.isConnected)).toBe(true);
});

test("préserve le choix de destination pendant le rafraîchissement", async ({ page }) => {
  await uploadNamedItem(page, "default", "first.txt", "first");
  await uploadNamedItem(page, "default", "second.txt", "second");
  await openApp(page);
  const source = page.locator('.zone[data-zone="default"]');
  const secondary = page.locator('.zone[data-zone="secondary"]');
  await source.locator(".thumb-wrap").nth(0).click();
  await source.locator(".thumb-wrap").nth(1).click({ modifiers: ["Control"] });
  await expect(source.locator(".bulk-summary")).toHaveText("2 files selected");

  const destination = source.locator(".transfer-target");
  await destination.focus();
  await destination.selectOption("secondary");
  const destinationElement = await destination.elementHandle();
  await uploadNamedItem(page, "default", "third.txt", "third");

  const refresh = page.waitForResponse(response => (
    response.request().method() === "GET"
      && response.url().endsWith("/api/zones?schema=items")
  ));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refresh;

  expect(await destinationElement.evaluate(element => element.isConnected)).toBe(true);
  await expect(destination).toHaveValue("secondary");

  const transfer = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await source.getByRole("button", { name: "Copy 2 selected files" }).click();
  await transfer;
  await expect(secondary.locator(".thumb-wrap")).toHaveCount(2);
  await expect(source.locator(".thumb-wrap")).toHaveCount(3);
});

test("configure la confirmation des remplacements et de la retention par zone ou par groupe", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const secondaryZone = page.locator('[data-zone="secondary"]');
  const zoneToggle = defaultZone.locator(".zone-confirm-btn");

  await expect(zoneToggle).toHaveAttribute("aria-pressed", "true");
  await expect(zoneToggle).toHaveAttribute("title", "Confirm before replacing or deleting items");
  await expect(zoneToggle).toBeEnabled();
  await zoneToggle.click();
  await expect(zoneToggle).toHaveAttribute("aria-pressed", "false");
  await expect(zoneToggle).toHaveAttribute("title", "Do not confirm before replacing or deleting items");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator('[data-zone="default"] .zone-confirm-btn'))
    .toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "Group options" }).click();
  await expect(page.getByRole("radio", { name: "Use zone setting" })).toBeChecked();
  await page.getByRole("radio", { name: "Never confirm replacements or cleanup" }).click();
  await expect(defaultZone.locator(".zone-confirm-btn"))
    .toHaveAttribute("aria-pressed", "false");
  await expect(defaultZone.locator(".zone-confirm-btn")).toBeDisabled();
  await expect(secondaryZone.locator(".zone-confirm-btn")).toBeDisabled();

  await page.getByRole("button", { name: "Group options" }).click();
  await page.getByRole("radio", { name: "Use zone setting" }).click();
  await expect(page.locator('[data-zone="default"] .zone-confirm-btn')).toBeEnabled();
  await expect(page.locator('[data-zone="default"] .zone-confirm-btn'))
    .toHaveAttribute("aria-pressed", "false");
});

test("sélectionne automatiquement l'unique zone visible", async ({ page }) => {
  await page.route("**/api/zones?schema=items", async (route) => {
    const response = await route.fetch();
    const overview = await response.json();
    overview.zones = overview.zones.filter((zone) => zone.id === "default");
    await route.fulfill({ response, json: overview });
  });
  await page.addInitScript(() => localStorage.removeItem("pb.activeZone"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator('[data-zone="default"] .zone-select'))
    .toHaveAttribute("aria-current", "true");
});

test("sans groupes configurés, conserve toutes les zones sans barre de groupes", async ({ page }) => {
  await page.route("**/api/zones?schema=items", async (route) => {
    const response = await route.fetch();
    const overview = await response.json();
    overview.groups = [];
    await route.fulfill({ response, json: overview });
  });
  await openApp(page);
  await expect(page.locator("#group-tabs")).toBeHidden();
});

test("ne réaffiche pas les zones quand tous les groupes sont masqués", async ({ page }) => {
  await page.route("**/api/zones?schema=items", async (route) => {
    const response = await route.fetch();
    const overview = await response.json();
    overview.groups = [{
      name: "Empty",
      pattern: ["^missing-.*$"],
      zone_ids: [],
      zone_count: 0,
      hide_empty: false,
      show_count: true,
    }];
    await route.fulfill({ response, json: overview });
  });
  await page.addInitScript(() => localStorage.setItem("pb.hideEmptyGroups", "true"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator(".zone")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Group options" })).toBeVisible();
});

test("colle une image et ouvre son aperçu au clavier", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchPaste(page);

  const defaultZone = page.locator('[data-zone="default"]');
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await expect(defaultZone.locator(".fname")).toHaveText(/\.png$/);
  const reference = await defaultZone.locator(".ref").textContent();
  expect(reference).toMatch(/^@.*\.png$/);
  await expect(defaultZone.locator(".thumb-big")).toHaveAttribute(
    "src",
    /\/api\/zones\/default\/items\/[^/]+\/content/,
  );
  await expect(defaultZone.locator(".history-index")).toBeVisible();
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await expect(defaultZone.locator(".thumb-wrap")).toHaveAttribute("aria-current", "true");
  await expect(defaultZone.locator(".copy-status"))
    .toHaveText(/Link copied|Automatic copy failed - click Copy link/);
  await defaultZone.getByRole("button", { name: "Copy link" }).click();
  await expect(defaultZone.locator(".copy-status")).toHaveText("Link copied");
  await defaultZone.getByRole("button", { name: "Copy image to the clipboard" }).click();
  await expect(page.locator("#toast")).toContainText("Image copied");
  const imageName = await defaultZone.locator(".fname").textContent();
  const imageDownloadPromise = page.waitForEvent("download");
  await defaultZone.locator(".download-btn").click();
  const imageDownload = await imageDownloadPromise;
  expect(imageDownload.suggestedFilename()).toBe(imageName);

  await defaultZone.locator(".thumb-big").press("Enter");
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv-ref")).toHaveText(reference);
  await page.locator("#pv-copy").click();
  await expect(page.locator("#pv-toast")).toBeVisible();
  await expect(page.locator("#pv-toast")).toContainText("Link copied");
  await page.locator("#pv-copy-image").click();
  await expect(page.locator("#pv-toast")).toContainText("Image copied");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("#pv")).not.toBeVisible();

  await defaultZone.getByRole("button", { name: /Enlarge the image/ }).click();
  await expect(page.locator("#pv")).toBeVisible();
  await page.locator("#pv-clear").click();
  await expect(page.locator("#pv-toast")).toContainText("Clipboard cleared");
  await page.getByRole("button", { name: "Close" }).click();
});

test("copie la référence mappée pour l'espace de montage du conteneur", async ({ page, request }) => {
  await resetServer(request);
  await deferClipboard(page);
  await page.route("**/api/zones/default/items", async route => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const item = await response.json();
    item.container_reference = `@/opt/exchange/${item.filename}`;
    await route.fulfill({ response, json: item });
  });
  await openApp(page);
  await page.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);

  const defaultZone = page.locator('[data-zone="default"]');
  await expect(defaultZone.locator(".latest")).toBeVisible();
  const filename = await defaultZone.locator(".fname").textContent();
  const mappedReference = `@/opt/exchange/${filename}`;
  await expect(defaultZone.locator(".ref")).toHaveText(mappedReference);
  await page.waitForFunction(() => window.__clipboardWrites.length === 1);
  expect(await page.evaluate(() => window.__clipboardWrites[0].text)).toBe(mappedReference);
  await page.evaluate(() => window.__clipboardWrites[0].resolve(true));

  await defaultZone.getByRole("button", { name: "Copy link" }).click();
  await page.waitForFunction(() => window.__clipboardWrites.length === 2);
  expect(await page.evaluate(() => window.__clipboardWrites[1].text)).toBe(mappedReference);
  await page.evaluate(() => window.__clipboardWrites[1].resolve(true));

  await defaultZone.locator(".thumb-big").press("Enter");
  await expect(page.locator("#pv-ref")).toHaveText(mappedReference);
});

test("agrandit une image dans l'aperçu sans dépasser quatre fois sa taille native", async ({ page }) => {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 80;
    const context = canvas.getContext("2d");
    context.fillStyle = "#2563eb";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",", 2)[1];
  });
  const upload = await page.request.post("/api/zones/default/items", {
    multipart: {
      file: {
        name: "native-size.png",
        mimeType: "image/png",
        buffer: Buffer.from(base64, "base64"),
      },
      preserve_name: "1",
    },
  });
  expect(upload.ok()).toBe(true);

  await openApp(page);
  await page.locator('[data-zone="default"] .zoom-btn').click();
  const image = page.locator("#pv-img");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBe(100);
  const dimensions = await image.evaluate(img => {
    const bounds = img.getBoundingClientRect();
    const dialogStyle = window.getComputedStyle(document.getElementById("pv"));
    const horizontalChrome = [
      dialogStyle.paddingLeft,
      dialogStyle.paddingRight,
      dialogStyle.borderLeftWidth,
      dialogStyle.borderRightWidth,
    ].reduce((total, value) => total + (Number.parseFloat(value) || 0), 0);
    const maxWidth = Math.max(
      1,
      (Number.parseFloat(dialogStyle.maxWidth) || window.innerWidth * 0.92)
        - horizontalChrome,
    );
    const maxHeight = Math.max(1, window.innerHeight * 0.68);
    const scale = Math.min(4, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
    return {
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      width: bounds.width,
      height: bounds.height,
      expectedWidth: Math.floor(img.naturalWidth * scale),
      expectedHeight: Math.floor(img.naturalHeight * scale),
    };
  });
  expect(dimensions.width).toBe(dimensions.expectedWidth);
  expect(dimensions.height).toBe(dimensions.expectedHeight);
  expect(dimensions.width / dimensions.naturalWidth).toBeLessThanOrEqual(4);
  expect(dimensions.height / dimensions.naturalHeight).toBeLessThanOrEqual(4);
  expect(dimensions.width).toBeGreaterThan(dimensions.naturalWidth);
  await page.getByRole("button", { name: "Close" }).click();
});

test("utilise la hauteur disponible du dialogue pour une image pleine résolution", async ({ page }) => {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 700;
    canvas.height = 900;
    const context = canvas.getContext("2d");
    context.fillStyle = "#b45309";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",", 2)[1];
  });
  const upload = await page.request.post("/api/zones/default/items", {
    multipart: {
      file: {
        name: "full-resolution.png",
        mimeType: "image/png",
        buffer: Buffer.from(base64, "base64"),
      },
      preserve_name: "1",
    },
  });
  expect(upload.ok()).toBe(true);

  await openApp(page);
  await page.locator('[data-zone="default"] .zoom-btn').click();
  const image = page.locator("#pv-img");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(img => img.naturalHeight)).toBe(900);
  const dimensions = await page.evaluate(() => {
    const imageElement = document.getElementById("pv-img");
    const dialog = document.getElementById("pv");
    const toolbar = dialog.querySelector(".pv-bar");
    return {
      imageHeight: imageElement.getBoundingClientRect().height,
      toolbarHeight: toolbar.getBoundingClientRect().height,
      dialogHeight: dialog.getBoundingClientRect().height,
      dialogScrollHeight: dialog.scrollHeight,
      viewportHeight: window.innerHeight,
    };
  });
  expect(dimensions.imageHeight).toBeGreaterThan(dimensions.viewportHeight * 0.68);
  expect(dimensions.dialogHeight).toBeLessThanOrEqual(dimensions.viewportHeight * 0.92 + 1);
  expect(dimensions.dialogScrollHeight).toBeLessThanOrEqual(dimensions.dialogHeight + 1);
  expect(dimensions.imageHeight + dimensions.toolbarHeight)
    .toBeLessThan(dimensions.dialogHeight);
  await page.getByRole("button", { name: "Close" }).click();
});

test("le preview panoramique utilise la largeur disponible sur écran large", async ({ page }) => {
  await page.setViewportSize({ width: 3440, height: 1323 });
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 540;
    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
    gradient.addColorStop(0, "#1d4ed8");
    gradient.addColorStop(1, "#f59e0b");
    context.fillStyle = gradient;
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",", 2)[1];
  });
  const upload = await page.request.post("/api/zones/default/items", {
    multipart: {
      file: {
        name: "panorama.png",
        mimeType: "image/png",
        buffer: Buffer.from(base64, "base64"),
      },
      preserve_name: "1",
    },
  });
  expect(upload.ok()).toBe(true);

  await openApp(page);
  await page.locator('[data-zone="default"] .zoom-btn').click();
  const image = page.locator("#pv-img");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBe(1920);
  const layout = await page.evaluate(() => {
    const imageElement = document.getElementById("pv-img");
    const dialog = document.getElementById("pv");
    return {
      imageWidth: imageElement.getBoundingClientRect().width,
      imageHeight: imageElement.getBoundingClientRect().height,
      naturalWidth: imageElement.naturalWidth,
      naturalHeight: imageElement.naturalHeight,
      dialogWidth: dialog.getBoundingClientRect().width,
    };
  });
  expect(layout.dialogWidth).toBeGreaterThan(1100);
  expect(layout.imageWidth).toBeGreaterThan(1100);
  expect(layout.imageWidth / layout.imageHeight).toBeCloseTo(
    layout.naturalWidth / layout.naturalHeight,
    2,
  );
  expect(layout.imageWidth / layout.naturalWidth).toBeLessThanOrEqual(4);
  await page.getByRole("button", { name: "Close" }).click();
});

test("ignore le résultat tardif d'une copie automatique dépassée", async ({ page }) => {
  await deferClipboard(page);
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await dispatchDrop(page, '[data-zone="default"]');
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await page.waitForFunction(() => window.__clipboardWrites.length === 1);

  await defaultZone.getByRole("button", { name: "Copy link" }).click();
  await page.waitForFunction(() => window.__clipboardWrites.length === 2);
  await page.evaluate(() => window.__clipboardWrites[1].resolve(true));
  await expect(defaultZone.locator(".copy-status")).toHaveText("Link copied");

  await page.evaluate(() => window.__clipboardWrites[0].reject(new Error("stale copy")));
  await page.waitForTimeout(100);
  await expect(defaultZone.locator(".copy-status")).toHaveText("Link copied");
});

test("le raccourci clavier invalide une copie automatique dépassée", async ({ page }) => {
  await deferClipboard(page);
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchDrop(page, '[data-zone="default"]');
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await page.waitForFunction(() => window.__clipboardWrites.length === 1);

  await defaultZone.locator(".latest").evaluate(latest => latest.remove());
  await expect(defaultZone.locator(".latest")).toHaveCount(0);
  await page.keyboard.press("c");
  await page.waitForFunction(() => window.__clipboardWrites.length === 2);
  await page.evaluate(() => window.__clipboardWrites[1].resolve(true));
  await page.getByRole("button", { name: "Secondary (1)" }).click();
  await page.getByRole("button", { name: "All (2)" }).click();
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await expect(defaultZone.locator(".copy-status")).toHaveText("Link copied");
  await page.evaluate(() => window.__clipboardWrites[0].reject(new Error("stale copy")));
  await page.waitForTimeout(100);
  await expect(defaultZone.locator(".copy-status")).toHaveText("Link copied");
});

test("la copie depuis l'aperçu invalide une copie automatique dépassée", async ({ page }) => {
  await deferClipboard(page);
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await page.waitForFunction(() => window.__clipboardWrites.length === 1);

  await defaultZone.locator(".thumb-big").press("Enter");
  await expect(page.locator("#pv")).toBeVisible();
  await defaultZone.locator(".latest").evaluate(latest => latest.remove());
  await expect(defaultZone.locator(".latest")).toHaveCount(0);
  await page.locator("#pv-copy").click();
  await page.waitForFunction(() => window.__clipboardWrites.length === 2);
  await page.evaluate(() => window.__clipboardWrites[1].resolve(true));
  await expect(page.locator("#pv-toast")).toContainText("Link copied");
  await page.locator("#pv-close").click();
  await page.getByRole("button", { name: "Secondary (1)" }).click();
  await page.getByRole("button", { name: "All (2)" }).click();
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await expect(defaultZone.locator(".copy-status")).toHaveText("Link copied");
  await page.evaluate(() => window.__clipboardWrites[0].reject(new Error("stale copy")));
  await page.waitForTimeout(100);
  await expect(defaultZone.locator(".copy-status")).toHaveText("Link copied");
});

test("colle des fichiers binaires et texte depuis le presse-papiers", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Select zone Default" }).click();
  const defaultZone = page.locator('[data-zone="default"]');

  await dispatchClipboardFile(page, "archive.zip", [0, 1, 2, 3], "application/zip");
  await expect(defaultZone.locator(".fname")).toHaveText("archive.zip");

  const checksum = Array.from(Buffer.from("0123456789abcdef\n"));
  await dispatchClipboardFile(page, "archive.sha256", checksum, "text/plain");
  await expect(defaultZone.locator(".fname")).toHaveText("archive.sha256");
});

test("dépose plusieurs fichiers séquentiellement et permet la sélection groupée", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchMultiDrop(page, '.zone[data-zone="default"]');

  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);
  await expect(defaultZone.locator(".selection-latest")).toBeVisible();
  await expect(defaultZone.locator(".selection-summary-item")).toHaveCount(2);
  await expect(defaultZone.locator(".selection-summary-meta")).toHaveCount(2);
  const summaryNames = defaultZone.locator(".selection-summary-name");
  await expect(summaryNames).toHaveCount(2);
  expect(await summaryNames.evaluateAll(names => names.map(name => ({
    text: name.textContent,
    title: name.title,
  })))).toEqual([
    { text: "second.png", title: "second.png" },
    { text: "first.png", title: "first.png" },
  ]);
  await expect(defaultZone.locator(".selection-latest .download-btn")).toHaveText("Download ZIP");
  await expect(defaultZone.locator(".selection-latest .zoom-btn")).toHaveCount(0);
  await expect(defaultZone.locator(".bulk-actions")).toHaveCount(1);
  await expect(defaultZone.locator(".bulk-summary")).toHaveText("2 files selected");

  const thumbnails = defaultZone.locator(".thumb-wrap");
  await thumbnails.nth(0).click();
  await thumbnails.nth(1).click({ modifiers: ["Shift"] });
  await expect(defaultZone.locator(".bulk-summary")).toHaveText("2 files selected");
  await expect(thumbnails).toHaveCount(2);
  await expect(thumbnails.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(thumbnails.nth(1)).toHaveAttribute("aria-pressed", "true");
});

test("le bouton d'une zone ouvre le sélecteur de fichiers multiple", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const chooserPromise = page.waitForEvent("filechooser");
  await defaultZone.getByRole("button", { name: "Add files to Default" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles([
    { name: "picker-one.txt", mimeType: "text/plain", buffer: Buffer.from("one") },
    { name: "picker-two.txt", mimeType: "text/plain", buffer: Buffer.from("two") },
  ]);

  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);
  await expect(defaultZone.locator(".selection-summary-name")).toHaveCount(2);
});

test("les entrees web partagent le contrat de provenance", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  const uploadResponse = () => page.waitForResponse(response => (
    response.request().method() === "POST"
      && response.url().includes("/api/zones/default/items")
      && [200, 201].includes(response.status())
  ));
  const assertUpload = async (responsePromise, method, filename) => {
    const item = await (await responsePromise).json();
    expect(item.creation_method).toBe(method);
    expect(item.filename).toBe(filename);
  };

  const pasteResponse = uploadResponse();
  await dispatchClipboardFile(page, "provenance-paste.zip", [0, 1, 2], "application/zip");
  await assertUpload(pasteResponse, "web_paste", "provenance-paste.zip");

  const dropResponse = uploadResponse();
  await dispatchItemsOnlyDrop(page, '.zone[data-zone="default"]');
  await assertUpload(dropResponse, "web_mouse_drop", "items-only.zip");

  const chooserPromise = page.waitForEvent("filechooser");
  const pickerResponse = uploadResponse();
  await defaultZone.getByRole("button", { name: "Add files to Default" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "provenance-picker.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("picker"),
  });
  await assertUpload(pickerResponse, "web_mouse_drop", "provenance-picker.txt");
});

test("affiche les détails d'upload depuis le compteur de zone", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const count = defaultZone.locator(".zone-count");
  const panel = defaultZone.locator(".zone-capacity-panel");

  await count.hover();
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Maximum upload:");
  await expect(panel).toContainText("Retention: 5 files");
  await expect(panel).not.toContainText(/free|available|disk/i);

  await page.mouse.move(10, 10);
  await expect(panel).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await count.click();
  await expect(panel).toBeVisible();
  await expect(count).toHaveAttribute("aria-expanded", "true");
});

test("avertit avant de dépasser la rétention d'une zone", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  for (let index = 1; index <= 5; index += 1) {
    await dispatchDistinctPaste(page, index);
    await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(index);
  }

  let confirmation = "";
  page.once("dialog", async (dialog) => {
    confirmation = dialog.message();
    await dialog.accept();
  });
  await dispatchMultiDrop(page, '.zone[data-zone="default"]');

  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(5);
  await expect(page.locator("#toast")).toContainText("Zone is full");
  expect(confirmation).toContain("will remove 2 oldest managed items");

  await defaultZone.locator(".zone-confirm-btn").click();
  await expect(defaultZone.locator(".zone-confirm-btn"))
    .toHaveAttribute("aria-pressed", "false");
  let unexpectedConfirmation = false;
  page.once("dialog", async dialog => {
    unexpectedConfirmation = true;
    await dialog.dismiss();
  });
  await dispatchMultiDrop(page, '.zone[data-zone="default"]');
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(5);
  expect(unexpectedConfirmation).toBe(false);
});

test("reste utilisable avec des cibles tactiles sur petit écran", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const targets = await defaultZone.locator("button").evaluateAll((buttons) => (
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    })
  ));
  expect(targets.length).toBe(5);
  expect(targets.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);

  const widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(widths.scroll).toBe(widths.client);
});

test("copie, télécharge et supprime la sélection d'une zone", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchMultiDrop(page, '[data-zone="default"]');
  await expect(defaultZone.locator(".bulk-summary")).toHaveText("2 files selected");

  const bulkButtonWidths = await defaultZone.locator(".bulk-actions > button").evaluateAll(
    buttons => buttons.map(button => Math.round(button.getBoundingClientRect().width)),
  );
  expect(new Set(bulkButtonWidths).size).toBe(1);

  await defaultZone.getByRole("button", { name: "Copy 2 links" }).click();
  await expect(page.locator("#toast")).toContainText("2 links copied");

  const downloadPromise = page.waitForEvent("download");
  await defaultZone.getByRole("button", { name: "Download 2 files as ZIP" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("pasteberth-default.zip");
  await expect.poll(async () => {
    const response = await page.request.get("/api/zones");
    const overview = await response.json();
    return overview.zones.find((zone) => zone.id === "default").busy;
  }).toBe(false);
  await page.waitForTimeout(500);

  page.once("dialog", (dialog) => dialog.accept());
  const deleteResponse = page.waitForResponse((response) => (
    response.url().includes("/api/zones/default/items/batch-delete")
      && response.status() === 200
  ));
  await defaultZone.getByRole("button", { name: "Delete 2 selected files" }).click();
  await deleteResponse;
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(0);
});

for (const { name, limit, count, blocked } of [
  { name: "rejects selections above the published maximum", limit: 2, count: 3, blocked: true },
  { name: "submits at the published maximum", limit: 2, count: 2, blocked: false },
  { name: "submits without a client cap when unlimited", limit: null, count: 65, blocked: false },
  { name: "submits without a client cap for older APIs", limit: undefined, count: 65, blocked: false },
]) {
  test(`ZIP preflight ${name}`, async ({ page }) => {
    const filenames = Array.from({ length: count }, (_, index) => `file-${index}.bin`);
    await page.route("**/api/zones?schema=items", async (route) => {
      const response = await route.fetch();
      const overview = await response.json();
      if (limit === undefined) delete overview.max_archive_files;
      else overview.max_archive_files = limit;
      overview.zones.find(zone => zone.id === "default").items = filenames.map(filename => ({
        id: filename,
        filename,
        kind: "binary",
        size: 4,
        created_at: "2026-01-01T12:00:00Z",
        reference: `@${filename}`,
        content_url: `data:image/png;base64,${ONE_PIXEL_PNG}`,
      }));
      await route.fulfill({ response, json: overview });
    });
    const archiveRequests = [];
    page.on("request", request => {
      if (request.url().endsWith("/items/archive")) archiveRequests.push(request);
    });
    await page.route("**/items/archive", route => route.fulfill({ status: 204 }));
    await page.addInitScript(() => {
      window.__archiveFormSubmits = 0;
      const submit = HTMLFormElement.prototype.submit;
      HTMLFormElement.prototype.submit = function () {
        window.__archiveFormSubmits += 1;
        return submit.call(this);
      };
    });
    await openApp(page);
    const zone = page.locator('.zone[data-zone="default"]');
    await zone.locator(".thumb-wrap").first().click();
    await zone.locator(".thumb-wrap").last().click({ modifiers: ["Shift"] });
    await expect(zone.locator(".bulk-summary")).toHaveText(`${count} files selected`);
    const button = zone.getByRole("button", { name: `Download ${count} files as ZIP` });

    if (blocked) {
      await button.click();
      await expect(page.locator("#toast")).toHaveText(
        "ZIP downloads allow a maximum of 2 files; 3 selected",
      );
      expect(await page.evaluate(() => window.__archiveFormSubmits)).toBe(0);
      await expect(page.locator('form[action$="/items/archive"]')).toHaveCount(0);
      expect(archiveRequests).toHaveLength(0);
    } else {
      const requestPromise = page.waitForRequest("**/items/archive");
      await button.click();
      const request = await requestPromise;
      expect(request.method()).toBe("POST");
      expect(request.isNavigationRequest()).toBe(true);
      expect(new URLSearchParams(request.postData()).getAll("filename")).toEqual(filenames);
      expect(await page.evaluate(() => window.__archiveFormSubmits)).toBe(1);
      expect(archiveRequests).toHaveLength(1);
    }
  });
}

test("copie une sélection vers une autre zone depuis les actions accessibles", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('.zone[data-zone="default"]');
  const secondary = page.locator('.zone[data-zone="secondary"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchMultiDrop(page, '[data-zone="default"]');
  await expect(defaultZone.locator(".bulk-summary")).toHaveText("2 files selected");
  await expect(defaultZone).not.toHaveClass(/busy/);

  await defaultZone.locator(".transfer-target").selectOption({ label: "Secondary" });
  const transferResponse = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await defaultZone.getByRole("button", { name: "Copy 2 selected files" }).click();
  await transferResponse;
  await expect(secondary.locator(".thumb-wrap")).toHaveCount(2);
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);
  await expect(page.locator("#toast")).toContainText("2 files copied to Secondary");
});

test("confirme les remplacements gérés pour copy et move", async ({ page }) => {
  await uploadNamedItem(page, "default", "copy-collision.txt", "new copy");
  await uploadNamedItem(page, "secondary", "copy-collision.txt", "old copy");
  await uploadNamedItem(page, "default", "move-collision.txt", "new move");
  await uploadNamedItem(page, "secondary", "move-collision.txt", "old move");

  await openApp(page);
  const source = page.locator('.zone[data-zone="default"]');
  const target = page.locator('.zone[data-zone="secondary"]');
  await expect(target.locator(".zone-confirm-btn")).toHaveAttribute("aria-pressed", "true");

  await source.locator('.thumb-wrap[data-item-id="copy-collision.txt"]').click();
  await source.locator(".transfer-target").selectOption("secondary");
  await source.getByRole("button", { name: "Copy 1 selected files" }).click();
  await expect(page.locator("#replace")).toBeVisible();
  await expect(page.locator("#replace-filename")).toHaveText("copy-collision.txt");
  const unchangedTarget = await page.request.get(
    "/api/zones/secondary/items/copy-collision.txt/content",
  );
  expect(await unchangedTarget.text()).toBe("old copy");
  await page.locator("#replace-cancel").click();
  await expect(page.locator("#replace")).toBeHidden();

  await source.locator('.thumb-wrap[data-item-id="copy-collision.txt"]').click();
  await source.locator(".transfer-target").selectOption("secondary");
  const copiedResponse = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await source.getByRole("button", { name: "Copy 1 selected files" }).click();
  await expect(page.locator("#replace")).toBeVisible();
  await page.locator("#replace-confirm").click();
  const copied = await copiedResponse;
  expect(copied.request().postDataJSON().replace_filenames)
    .toEqual(["copy-collision.txt"]);
  const copiedContents = await page.request.get(
    "/api/zones/secondary/items/copy-collision.txt/content",
  );
  expect(await copiedContents.text()).toBe("new copy");
  const copySource = await page.request.get("/api/zones/default/items/copy-collision.txt/content");
  expect(await copySource.text()).toBe("new copy");

  await source.locator('.thumb-wrap[data-item-id="move-collision.txt"]').click();
  await source.locator(".transfer-target").selectOption("secondary");
  const movedResponse = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await source.getByRole("button", { name: "Move 1 selected files" }).click();
  await expect(page.locator("#replace")).toBeVisible();
  await page.locator("#replace-confirm").click();
  const moved = await movedResponse;
  expect(moved.request().postDataJSON().replace_filenames)
    .toEqual(["move-collision.txt"]);
  const movedContents = await page.request.get(
    "/api/zones/secondary/items/move-collision.txt/content",
  );
  expect(await movedContents.text()).toBe("new move");
  const sourceItems = await page.request.get("/api/zones/default/items");
  expect((await sourceItems.json()).items.some(item => item.filename === "move-collision.txt"))
    .toBe(false);
});

test("désactive les demandes de confirmation pour les remplacements Web", async ({ page }) => {
  await uploadNamedItem(page, "default", "silent-copy.txt", "new copy");
  await uploadNamedItem(page, "secondary", "silent-copy.txt", "old copy");
  await uploadNamedItem(page, "default", "silent-move.txt", "new move");
  await uploadNamedItem(page, "secondary", "silent-move.txt", "old move");
  await uploadNamedItem(page, "secondary", "silent-upload.zip", "old upload", "application/zip");

  await openApp(page);
  const source = page.locator('.zone[data-zone="default"]');
  const target = page.locator('.zone[data-zone="secondary"]');
  const toggle = target.locator(".zone-confirm-btn");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await source.locator('.thumb-wrap[data-item-id="silent-copy.txt"]').click();
  await source.locator(".transfer-target").selectOption("secondary");
  const transferResponse = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await source.getByRole("button", { name: "Copy 1 selected files" }).click();
  const transferred = await transferResponse;
  expect(transferred.request().postDataJSON().replace_filenames).toEqual(["silent-copy.txt"]);
  await expect(page.locator("#replace")).toBeHidden();
  const copyContents = await page.request.get(
    "/api/zones/secondary/items/silent-copy.txt/content",
  );
  expect(await copyContents.text()).toBe("new copy");

  await source.locator('.thumb-wrap[data-item-id="silent-move.txt"]').click();
  await source.locator(".transfer-target").selectOption("secondary");
  const moveResponse = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await source.getByRole("button", { name: "Move 1 selected files" }).click();
  const moved = await moveResponse;
  expect(moved.request().postDataJSON().replace_filenames).toEqual(["silent-move.txt"]);
  await expect(page.locator("#replace")).toBeHidden();
  const moveContents = await page.request.get(
    "/api/zones/secondary/items/silent-move.txt/content",
  );
  expect(await moveContents.text()).toBe("new move");
  const sourceItems = await page.request.get("/api/zones/default/items");
  expect((await sourceItems.json()).items.some(item => item.filename === "silent-move.txt"))
    .toBe(false);

  const uploadResponse = page.waitForResponse(response => (
    response.request().method() === "POST"
      && response.url().endsWith("/api/zones/secondary/items")
      && response.status() === 201
  ));
  await dispatchBinaryDrop(page, '.zone[data-zone="secondary"]', "silent-upload.zip");
  await uploadResponse;
  await expect(page.locator("#replace")).toBeHidden();
  const uploadContents = await page.request.get(
    "/api/zones/secondary/items/silent-upload.zip/content",
  );
  expect([...await uploadContents.body()]).toEqual([0, 1, 2, 3]);
});

test("déplace une sélection par glisser-déposer interne", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('.zone[data-zone="default"]');
  const secondary = page.locator('.zone[data-zone="secondary"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchMultiDrop(page, '[data-zone="default"]');
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);
  await expect(defaultZone).not.toHaveClass(/busy/);
  await defaultZone.locator(".thumb-wrap").first().click();

  const transferResponse = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await dispatchInternalDrag(
    page,
    '[data-zone="default"] .thumb-wrap',
    '[data-zone="secondary"]',
  );
  await transferResponse;
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await expect(secondary.locator(".thumb-wrap")).toHaveCount(1);
  await expect(page.locator("#toast")).toContainText("1 file moved to Secondary");
});

test("copie par glisser-déposer interne avec Ctrl", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('.zone[data-zone="default"]');
  const secondary = page.locator('.zone[data-zone="secondary"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchMultiDrop(page, '[data-zone="default"]');
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);
  await expect(defaultZone).not.toHaveClass(/busy/);
  await defaultZone.locator(".thumb-wrap").first().click();

  const transferResponse = page.waitForResponse(response => (
    response.url().endsWith("/api/transfers?schema=items") && response.status() === 200
  ));
  await dispatchInternalDrag(
    page,
    '[data-zone="default"] .thumb-wrap',
    '[data-zone="secondary"]',
    true,
  );
  await transferResponse;
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);
  await expect(secondary.locator(".thumb-wrap")).toHaveCount(1);
  await expect(page.locator("#toast")).toContainText("1 file copied to Secondary");
});

test("réessaie une preview temporairement indisponible", async ({ page }) => {
  let previewAttempts = 0;
  await page.route("**/api/zones/*/items/*/content*", async (route) => {
    previewAttempts += 1;
    if (previewAttempts === 1) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "Retry-After": "1" },
        body: JSON.stringify({ error: { code: "preview_busy", message: "busy" } }),
      });
      return;
    }
    await route.continue();
  });

  await openApp(page);
  await page.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);

  const preview = page.locator('[data-zone="default"] .thumb-big');
  await expect.poll(() => previewAttempts).toBeGreaterThan(1);
  await expect.poll(() => preview.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
});

test("réessaie la copie d'une preview temporaire", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "ClipboardItem image support is validated in Chromium");
  let copyAttempts = 0;
  await page.route("**/api/zones/*/items/*/content*", async (route) => {
    if (route.request().headers().accept === "image/*") {
      copyAttempts += 1;
      if (copyAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          headers: { "Retry-After": "1" },
          body: JSON.stringify({ error: { code: "preview_busy", message: "busy" } }),
        });
        return;
      }
    }
    await route.continue();
  });

  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await defaultZone.getByRole("button", { name: "Copy image to the clipboard" }).click();
  await expect(page.locator("#toast")).toContainText("Image copied");
  expect(copyAttempts).toBeGreaterThan(1);
});

test("copie les previews JPEG et WebP comme PNG", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "ClipboardItem image support is validated in Chromium");
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  for (const [index, [type, extension]] of [
    [1, ["image/jpeg", "jpg"]],
    [2, ["image/webp", "webp"]],
  ]) {
    await dispatchCanvasPaste(page, type);
    await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(index);
    await expect(defaultZone.locator(".fname")).toHaveText(new RegExp(`\\.${extension}$`));
    await defaultZone.getByRole("button", { name: "Copy image to the clipboard" }).click();
    await expect(page.locator("#toast")).toContainText("Image copied");
  }
});

test("sélectionne une image depuis l'index", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchPaste(page);
  await expect(defaultZone.locator(".latest")).toBeVisible();
  const firstName = await defaultZone.locator(".fname").textContent();
  await dispatchDistinctPaste(page, 2);
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(2);

  await defaultZone.locator(".thumb-wrap").last().click();
  await expect(defaultZone.locator(".thumb-wrap").last()).toHaveAttribute("aria-current", "true");
  await expect(defaultZone.locator(".latest .fname")).toHaveText(firstName);
});

test("accepte le glisser-déposer sur une zone", async ({ page }) => {
  await openApp(page);
  await dispatchDrop(page, '[data-zone="secondary"]');

  const secondary = page.locator('[data-zone="secondary"]');
  await expect(secondary.locator(".latest")).toBeVisible();
  await expect(secondary.locator(".fname")).toHaveText("dropped.png");
  await expect(secondary.locator(".zone-select")).toHaveAttribute("aria-current", "true");
  await expect(secondary.locator(".new-badge")).toHaveCount(0);
});

test("accepte un glisser-déposer exposé uniquement par les items", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const uploadRequest = page.waitForRequest(request => (
    request.method() === "POST" && request.url().includes("/api/zones/default/items")
  ));

  await dispatchItemsOnlyDrop(page, '[data-zone="default"]');
  await uploadRequest;
  await expect(defaultZone.locator(".fname")).toHaveText("items-only.zip");
});

test("ne confirme pas la copie automatique si le geste de drop a expire", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => { throw new Error("clipboard permission denied"); },
      },
    });
    Document.prototype.execCommand = () => false;
  });
  await openApp(page);
  await dispatchDrop(page, '[data-zone="secondary"]');

  await expect(page.locator('[data-zone="secondary"] .latest')).toBeVisible();
  await expect(page.locator('[data-zone="secondary"] .copy-status'))
    .toHaveText("Automatic copy failed - click Copy link");
  await page.locator('[data-zone="secondary"]')
    .getByRole("button", { name: "Copy link" })
    .click();
  await expect(page.locator('[data-zone="secondary"] .copy-status'))
    .toHaveText("Copy failed - try again");
});

test("conserve le nom et confirme le remplacement d'un binaire déposé", async ({ page }) => {
  await openApp(page);
  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');

  const defaultZone = page.locator('[data-zone="default"]');
  await expect(defaultZone.locator(".fname")).toHaveText("archive.zip");
  await expect(defaultZone.locator(".download-btn")).toHaveText("Download ZIP");
  await expect(defaultZone.locator(".download-btn")).toHaveAttribute(
    "aria-label",
    "Download ZIP",
  );
  await expect(defaultZone.locator(".file-box")).toHaveAttribute(
    "aria-label",
    "Download archive.zip",
  );
  const downloadPromise = page.waitForEvent("download");
  await defaultZone.locator(".download-btn").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("archive.zip");

  await defaultZone.getByRole("button", { name: "Comment for archive.zip" }).click();
  await defaultZone.locator("textarea").fill("Replace this draft");

  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');
  await expect(page.locator("#replace")).toBeVisible();
  await expect(page.locator("#replace-filename")).toHaveText("archive.zip");
  await page.locator("#replace-cancel").click();
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);

  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');
  await expect(page.locator("#replace")).toBeVisible();
  await page.locator("#replace-confirm").click();
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await expect(defaultZone.locator(".comment-editor")).toHaveCount(0);
  await defaultZone.getByRole("button", { name: "Comment for archive.zip" }).click();
  await expect(defaultZone.locator("textarea")).toHaveValue("");
});

test("conserve un brouillon lors d'un upload dédupliqué", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);

  await expect(defaultZone.locator(".latest")).toBeVisible();
  await defaultZone.getByRole("button", { name: /Comment for / }).click();
  const draft = "Keep this draft on a duplicate upload";
  await defaultZone.locator("textarea").fill(draft);

  await dispatchPaste(page);
  await expect(defaultZone.locator("textarea")).toHaveValue(draft);
});

test("affiche l'extension d'un binaire dans la carte principale", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('.zone[data-zone="default"]');

  await dispatchBinaryDrop(page, '.zone[data-zone="default"]', "oversized.png");

  await expect(defaultZone.locator(".file-box")).toHaveText("PNG");
  await expect(defaultZone.locator(".thumb-content")).toHaveText("PNG");
});

test("utilise le fallback du dialogue de remplacement sans API native", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: undefined });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { value: undefined });
  });
  await openApp(page);
  const defaultZone = page.locator('.zone[data-zone="default"]');

  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');
  await expect(defaultZone.locator(".fname")).toHaveText("archive.zip");
  await expect(defaultZone).not.toHaveClass(/busy/);
  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');
  await expect(page.locator("#replace")).toBeVisible();
  await expect(page.locator("#replace")).toHaveClass(/dialog-fallback/);
  const secondaryBox = await page.locator('[data-zone="secondary"]').boundingBox();
  await page.mouse.click(
    secondaryBox.x + secondaryBox.width / 2,
    secondaryBox.y + secondaryBox.height / 2,
  );
  await expect(defaultZone.getByRole("button", { name: "Select zone Default" }))
    .toHaveAttribute("aria-current", "true");
  await expect(page.locator("#replace")).toBeVisible();
  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');
  const confirmedUpload = page.waitForResponse((response) => (
    response.request().method() === "POST"
      && response.url().endsWith("/api/zones/default/items")
  ));
  await page.locator("#replace-confirm").click();
  await expect(page.locator("#replace")).toBeVisible();
  await confirmedUpload;
  await page.keyboard.press("Escape");
  await expect(page.locator("#replace")).toBeHidden();
  await expect(defaultZone).not.toHaveClass(/busy/);

  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');
  await expect(page.locator("#replace")).toBeVisible();
  await page.locator("#replace-confirm").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#replace-cancel")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#replace-confirm")).toBeFocused();
  await page.locator("#replace-cancel").click();
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
  await expect(defaultZone).not.toHaveClass(/busy/);

  await dispatchBinaryDrop(page, '.zone[data-zone="default"]');
  await page.locator("#replace-confirm").click();
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
});

test("utilise le fallback du dialogue de preview sans API native", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: undefined });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { value: undefined });
  });
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const secondary = page.locator('[data-zone="secondary"]');
  await defaultZone.locator(".zone-select").click();
  await dispatchPaste(page);
  await defaultZone.locator(".thumb-big").press("Enter");
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv")).toHaveClass(/dialog-fallback/);
  await expect(page.locator("#pv-backdrop")).toBeVisible();
  await expect(page.locator("#pv-close")).toBeFocused();

  const secondaryBox = await secondary.boundingBox();
  await page.mouse.click(
    secondaryBox.x + secondaryBox.width / 2,
    secondaryBox.y + secondaryBox.height / 2,
  );
  await expect(page.locator("#pv")).toBeVisible();
  await expect(defaultZone.locator(".zone-select")).toHaveAttribute("aria-current", "true");
  await expect(secondary.locator(".zone-select")).toHaveAttribute("aria-current", "false");

  await page.keyboard.press("Tab");
  await expect(page.locator("#pv-copy")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#pv-close")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#pv")).toBeHidden();
  await expect(page.locator("#pv-backdrop")).toBeHidden();
  await expect(defaultZone.locator(".thumb-big")).toBeFocused();
});

test("affiche un fichier cache depose dans l'index apres rechargement", async ({ page }) => {
  await openApp(page);
  await dispatchBinaryDrop(page, '.zone[data-zone="default"]', ".env");

  const defaultZone = page.locator('[data-zone="default"]');
  await expect(defaultZone.locator(".fname")).toHaveText(".env");
  await expect(defaultZone.locator(".download-btn")).toHaveText("Download ENV");
  const downloadPromise = page.waitForEvent("download");
  await defaultZone.locator(".download-btn").click();
  const download = await downloadPromise;
  expect(new URL(download.url()).pathname).toBe("/api/zones/default/items/.env/content");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-zone="default"] .fname')).toHaveText(".env");
  await expect(page.locator('[data-zone="default"] .thumb-content')).toHaveText("ENV");
});

test("synchronise un filesystem drop et conserve NEW jusqu'a la selection", async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await expect(defaultZone.locator(".new-badge")).toHaveCount(0);

  await uploadExternalFile(page);
  await page.clock.fastForward(10_000);

  const thumbnail = defaultZone.locator('.thumb-wrap[data-item-id="external.txt"]');
  await expect(thumbnail).toBeVisible();
  await expect(defaultZone.locator(".zone-new-badge")).toHaveCount(1);
  await expect(defaultZone.locator(".latest .new-badge")).toHaveCount(1);
  await expect(thumbnail.locator(".new-badge")).toHaveCount(1);
  await expect(thumbnail).toHaveAttribute("aria-label", "Select external.txt, new");

  await thumbnail.click();
  await expect(defaultZone.locator(".new-badge")).toHaveCount(0);
  await expect(defaultZone.locator('.thumb-wrap[data-item-id="external.txt"]'))
    .toHaveAttribute("aria-label", "Select external.txt");
});

test("rafraîchit le badge NEW dans la liste des zones TAB", async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  await page.locator('.group-tab[data-group="Tabbed"]').click();
  const defaultLink = page.locator('.tab-zone-link[data-zone="default"]');
  await expect(page.locator(".zone")).toHaveCount(0);

  await uploadExternalFile(page);
  await page.clock.fastForward(10_000);
  await expect(defaultLink.locator(".zone-new-badge")).toHaveCount(1);

  await defaultLink.click();
  const thumbnail = page.locator(
    '.tab-zone-main .zone[data-zone="default"] .thumb-wrap[data-item-id="external.txt"]',
  );
  await expect(thumbnail.locator(".new-badge")).toHaveCount(1);
  await thumbnail.click();
  await expect(defaultLink.locator(".zone-new-badge")).toHaveCount(0);
});

test("marque, retrouve globalement et démarque des objets", async ({ page }) => {
  await uploadNamedItem(page, "default", "marked-one.txt", "one");
  await uploadNamedItem(page, "secondary", "marked-two.txt", "two");
  await openApp(page);
  const first = page.locator('.zone[data-zone="default"]');
  const second = page.locator('.zone[data-zone="secondary"]');
  await first.locator(".mark-btn").click();
  await expect(first.locator(".thumb-wrap .mark-indicator")).toHaveCount(1);
  await second.locator(".mark-btn").click();
  await expect(second.locator(".thumb-wrap .mark-indicator")).toHaveCount(1);
  await page.reload();
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(first.locator(".thumb-wrap .mark-indicator")).toHaveCount(1);
  await page.locator('.group-tab[data-group="Secondary"]').click();
  await expect(first).toHaveCount(0);
  await page.getByRole("button", { name: "Marked items" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.locator("#marked-dialog");
  await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(2);
  await dialog.getByRole("button", { name: "Unmark selected" }).click();
  await expect(dialog.locator('input[type="checkbox"]')).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.locator('.group-tab[data-group="All"]').click();
  await expect(page.locator(".thumb-wrap .mark-indicator")).toHaveCount(0);
});

test("les changements de marque distants ne créent pas de NEW", async ({ page }) => {
  await uploadNamedItem(page, "default", "agent.txt", "agent");
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  const response = await page.request.patch("/api/zones/default/items/agent.txt/mark", {
    data: { marked: true },
  });
  expect(response.status()).toBe(200);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(zone.locator(".thumb-wrap .mark-indicator")).toHaveCount(1);
  await expect(zone.locator(".new-badge")).toHaveCount(0);
  await expect(zone.locator(".thumb-wrap")).toHaveAttribute("aria-label", "Select agent.txt, marked");
});

test("un rafraîchissement différé ne rétablit pas un ancien commentaire", async ({ page }) => {
  await uploadNamedItem(page, "default", "comment.txt", "content");
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  await zone.getByRole("button", { name: "Comment for comment.txt" }).click();
  const input = zone.getByRole("textbox", { name: "Comment for comment.txt" });
  await input.fill("new note");
  const poll = page.waitForResponse(response => response.url().endsWith("/api/zones?schema=items"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await poll;
  await page.waitForTimeout(100);
  await input.press("Control+Enter");
  await expect(zone.locator(".comment-text")).toHaveText("new note");
  await page.waitForTimeout(100);
  await expect(zone.locator(".comment-text")).toHaveText("new note");
});

test("l'index indique les commentaires sans masquer les autres marqueurs", async ({ page }) => {
  await uploadNamedItem(page, "default", "note.txt", "note");
  await uploadNamedItem(page, "default", "plain.txt", "plain");
  expect((await page.request.patch("/api/zones/default/items/note.txt/comment", {
    data: { comment: "Existing note" },
  })).status()).toBe(200);
  expect((await page.request.patch("/api/zones/default/items/note.txt/mark", {
    data: { marked: true },
  })).status()).toBe(200);
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  const note = zone.locator('.thumb-wrap[data-item-id="note.txt"]');
  const plain = zone.locator('.thumb-wrap[data-item-id="plain.txt"]');
  await expect(note.locator(".comment-indicator")).toHaveCount(1);
  await expect(note.locator(".mark-indicator")).toHaveCount(1);
  await expect(note).toHaveAttribute("aria-label", "Select note.txt, marked, has comment");
  await expect(note).toHaveAttribute("title", /Comment: Existing note/);
  await expect(plain.locator(".comment-indicator")).toHaveCount(0);
  const boxes = await note.evaluate(button => {
    const bounds = node => {
      const rect = node.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    };
    return {
      item: bounds(button),
      comment: bounds(button.querySelector(".comment-indicator")),
      mark: bounds(button.querySelector(".mark-indicator")),
    };
  });
  expect(boxes.comment.right).toBeLessThan(boxes.item.right);
  expect(boxes.comment.bottom).toBeLessThan(boxes.item.bottom);
  expect(boxes.comment.left).toBeGreaterThan(boxes.mark.right);
  expect(boxes.comment.top).toBeGreaterThan(boxes.mark.bottom);

  await plain.click();
  await zone.getByRole("button", { name: "Comment for plain.txt" }).click();
  let input = zone.getByRole("textbox", { name: "Comment for plain.txt" });
  await input.fill("Added note");
  await input.press("Control+Enter");
  await expect(plain.locator(".comment-indicator")).toHaveCount(1);
  await expect(plain).toHaveAttribute("aria-label", "Select plain.txt, has comment");

  await zone.getByRole("button", { name: "Edit comment for plain.txt" }).click();
  input = zone.getByRole("textbox", { name: "Comment for plain.txt" });
  await input.fill("");
  await input.press("Control+Enter");
  await expect(plain.locator(".comment-indicator")).toHaveCount(0);
  await expect(plain).toHaveAttribute("aria-label", "Select plain.txt");

  expect((await page.request.patch("/api/zones/default/items/note.txt/comment", {
    data: { comment: "" },
  })).status()).toBe(200);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(note.locator(".comment-indicator")).toHaveCount(0);
  await expect(note.locator(".mark-indicator")).toHaveCount(1);
  await expect(note).toHaveAttribute("aria-label", "Select note.txt, marked");
});

test("marque toute une sélection mixte puis la démarque", async ({ page }) => {
  await uploadNamedItem(page, "default", "one.txt", "one");
  await uploadNamedItem(page, "default", "two.txt", "two");
  await page.request.patch("/api/zones/default/items/one.txt/mark", { data: { marked: true } });
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  await zone.locator('.thumb-wrap[data-item-id="one.txt"]').click();
  await zone.locator('.thumb-wrap[data-item-id="two.txt"]').click({ modifiers: ["Control"] });
  await zone.getByRole("button", { name: "Mark 2 selected files" }).click();
  await expect(zone.locator(".thumb-wrap .mark-indicator")).toHaveCount(2);
  await zone.getByRole("button", { name: "Unmark 2 selected files" }).click();
  await expect(zone.locator(".thumb-wrap .mark-indicator")).toHaveCount(0);
});

test("un rafraîchissement pendant un démarquage multiple ne rétablit pas une ancienne marque", async ({ page }) => {
  for (const name of ["one.txt", "two.txt", "three.txt"]) {
    await uploadNamedItem(page, "default", name, name);
    expect((await page.request.patch(`/api/zones/default/items/${name}/mark`, {
      data: { marked: true },
    })).status()).toBe(200);
  }
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  await zone.locator(".thumb-wrap").nth(0).click();
  await zone.locator(".thumb-wrap").nth(2).click({ modifiers: ["Shift"] });
  await expect(zone.locator(".bulk-summary")).toHaveText("3 files selected");

  let releaseSecond;
  let releaseThird;
  let capturedSecond;
  let capturedThird;
  const secondHeld = new Promise(resolve => { capturedSecond = resolve; });
  const thirdHeld = new Promise(resolve => { capturedThird = resolve; });
  const secondGate = new Promise(resolve => { releaseSecond = resolve; });
  const thirdGate = new Promise(resolve => { releaseThird = resolve; });
  let thirdUrl;
  let count = 0;
  await page.route("**/api/zones/default/items/*/mark", async route => {
    count += 1;
    if (count === 2) { capturedSecond(); await secondGate; }
    if (count === 3) { thirdUrl = route.request().url(); capturedThird(); await thirdGate; }
    await route.continue();
  });

  let releasePoll;
  let capturedPoll;
  const pollHeld = new Promise(resolve => { capturedPoll = resolve; });
  const pollGate = new Promise(resolve => { releasePoll = resolve; });
  await page.route("**/api/zones?schema=items", async route => {
    const response = await route.fetch();
    capturedPoll();
    await pollGate;
    try { await route.fulfill({ response }); } catch (_) { /* aborted on purpose */ }
  });

  try {
    await zone.getByRole("button", { name: "Unmark 3 selected files" }).click();
    await secondHeld;
    await page.evaluate(() => {
      document.activeElement?.blur();
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await pollHeld;
    releaseSecond();
    await thirdHeld;
    const pollResponse = page.waitForResponse(response => (
      response.url().endsWith("/api/zones?schema=items")
      && response.request().method() === "GET"
    ));
    releasePoll();
    await pollResponse;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    await expect(zone.locator(".thumb-wrap .mark-indicator")).toHaveCount(3);
    const thirdResponse = page.waitForResponse(response => response.url() === thirdUrl
      && response.request().method() === "PATCH");
    releaseThird();
    expect((await thirdResponse).status()).toBe(200);
    const response = await page.request.get("/api/zones/default/items");
    const { items } = await response.json();
    expect(items.every(item => !item.marked)).toBe(true);
    await expect(zone.locator(".thumb-wrap .mark-indicator")).toHaveCount(0);
  } finally {
    releaseSecond();
    releaseThird();
    releasePoll();
  }
});

test("démarque l'objet restant sélectionné après retrait d'une sélection multiple", async ({ page }) => {
  for (const name of ["one.txt", "two.txt"]) {
    await uploadNamedItem(page, "default", name, name);
    expect((await page.request.patch(`/api/zones/default/items/${name}/mark`, {
      data: { marked: true },
    })).status()).toBe(200);
  }
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  await zone.locator('.thumb-wrap[data-item-id="one.txt"]').click();
  await zone.locator('.thumb-wrap[data-item-id="two.txt"]').click({ modifiers: ["Control"] });
  await zone.locator('.thumb-wrap[data-item-id="two.txt"]').click({ modifiers: ["Control"] });
  await expect(zone.locator(".thumb-wrap.bulk-selected")).toHaveCount(1);
  await expect(zone.locator(".latest .fname")).toHaveText("one.txt");
  await zone.getByRole("button", { name: "Unmark 1 selected files" }).click();
  await expect(zone.locator('.thumb-wrap[data-item-id="one.txt"] .mark-indicator')).toHaveCount(0);
  await expect(zone.locator('.thumb-wrap[data-item-id="two.txt"] .mark-indicator')).toHaveCount(1);
});

test("signale le nom de l'objet non démarqué après un échec partiel", async ({ page }) => {
  for (const name of ["one.txt", "two.txt"]) {
    await uploadNamedItem(page, "default", name, name);
    expect((await page.request.patch(`/api/zones/default/items/${name}/mark`, {
      data: { marked: true },
    })).status()).toBe(200);
  }
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  await zone.locator(".thumb-wrap").nth(0).click();
  await zone.locator(".thumb-wrap").nth(1).click({ modifiers: ["Control"] });
  await page.route("**/api/zones/default/items/one.txt/mark", route => route.fulfill({
    status: 503,
    json: { error: { code: "destination_error", message: "unavailable" } },
  }));
  await zone.getByRole("button", { name: "Unmark 2 selected files" }).click();
  await expect(page.locator("#toast")).toContainText("default: one.txt");
  await expect(zone.locator('.thumb-wrap[data-item-id="one.txt"] .mark-indicator')).toHaveCount(1);
  await expect(zone.locator('.thumb-wrap[data-item-id="two.txt"] .mark-indicator')).toHaveCount(0);
  await page.getByRole("button", { name: "Marked items" }).click();
  const dialog = page.locator("#marked-dialog");
  await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(1);
  await dialog.getByRole("button", { name: "Unmark selected" }).click();
  await expect(dialog.locator("#marked-status")).toContainText("default: one.txt");
});

test("réessaie une zone temporairement occupée et harmonise le bouton Mark", async ({ page }) => {
  await uploadNamedItem(page, "default", "retry.txt", "retry");
  await openApp(page);
  const zone = page.locator('.zone[data-zone="default"]');
  const colors = await zone.evaluate(element => {
    const properties = ["backgroundColor", "color", "borderRadius", "padding", "fontSize", "fontWeight"];
    const styles = selector => {
      const style = getComputedStyle(element.querySelector(selector));
      return Object.fromEntries(properties.map(property => [property, style[property]]));
    };
    return { mark: styles(".mark-btn"), copy: styles(".copy-btn") };
  });
  expect(colors.mark).toEqual(colors.copy);
  let attempts = 0;
  await page.route("**/api/zones/default/items/retry.txt/mark", route => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill({
        status: 423,
        headers: { "Retry-After": "0" },
        json: { error: { code: "zone_busy", message: "busy" } },
      })
      : route.continue();
  });
  await zone.getByRole("button", { name: "Mark 1 selected files" }).click();
  await expect(zone.locator(".thumb-wrap .mark-indicator")).toHaveCount(1);
  expect(attempts).toBe(2);
});

test("supprime une image depuis la carte", async ({ page }) => {  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);
  await expect(defaultZone.locator(".latest")).toBeVisible();
  const filename = await defaultZone.locator(".fname").textContent();

  page.on("dialog", (dialog) => dialog.accept());
  await defaultZone.getByRole("button", { name: /Delete .* from the disk/ }).click();

  await expect(defaultZone.locator(".latest")).toHaveCount(0);
  await expect(defaultZone.locator(".drop-hint")).toBeVisible();
  const response = await page.request.get(`/api/zones/default/images`);
  const payload = await response.json();
  expect(payload.images.some(i => i.filename === filename)).toBe(false);
});

test("ne restaure pas un brouillon après suppression et recréation du même nom", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await uploadExternalFile(page, "reused.txt");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const item = defaultZone.locator('.latest[data-item-id="reused.txt"]');
  await expect(item).toBeVisible();
  await item.getByRole("button", { name: "Comment for reused.txt" }).click();
  await item.locator("textarea").fill("Do not restore this draft");

  page.on("dialog", (dialog) => dialog.accept());
  await item.getByRole("button", { name: "Delete reused.txt from the disk" }).click();
  await expect(item).toHaveCount(0);

  await uploadExternalFile(page, "reused.txt");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const recreated = defaultZone.locator('.latest[data-item-id="reused.txt"]');
  await expect(recreated).toBeVisible();
  await expect(recreated.locator(".comment-editor")).toHaveCount(0);
  await recreated.getByRole("button", { name: "Comment for reused.txt" }).click();
  await expect(recreated.locator("textarea")).toHaveValue("");
});

test("ne réaffiche pas une image supprimée après un refresh périmé", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);
  await expect(defaultZone.locator(".latest")).toBeVisible();

  let releaseRefresh;
  let refreshCaptured;
  const refreshReady = new Promise((resolve) => { refreshCaptured = resolve; });
  await page.route("**/api/zones?schema=items", async (route) => {
    if (route.request().method() !== "GET" || releaseRefresh) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const body = await response.body();
    refreshCaptured();
    await new Promise((resolve) => { releaseRefresh = resolve; });
    try {
      await route.fulfill({ response, body });
    } catch (_) {
      // The browser may have aborted this deliberately stale response.
    }
  });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refreshReady;

  const filename = await defaultZone.locator(".fname").textContent();
  page.on("dialog", (dialog) => dialog.accept());
  await defaultZone.getByRole("button", { name: /Delete .* from the disk/ }).click();
  await expect(defaultZone.locator(".latest")).toHaveCount(0);
  releaseRefresh();
  await expect.poll(() => defaultZone.locator(".latest").count()).toBe(0);
  const responseAfterDelete = await page.request.get("/api/zones/default/images");
  const payload = await responseAfterDelete.json();
  expect(payload.images.some((item) => item.filename === filename)).toBe(false);
});

test("colle du texte et l'affiche", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchTextPaste(page, "# hello world", "text/markdown");

  await expect(defaultZone.locator(".latest")).toBeVisible();
  await expect(defaultZone.locator(".fname")).toHaveText(/\.md$/);
  await expect(defaultZone.locator(".dims")).not.toContainText("null");
  await expect(defaultZone.locator(".index-title")).toHaveText("Content index");
  await expect(defaultZone.locator(".thumb-content")).toHaveText("MD");
  await expect(defaultZone.locator(".copy-image-btn")).toHaveText("Copy Text");
  await expect(defaultZone.locator(".copy-image-btn")).toHaveAttribute(
    "aria-label",
    "Copy Text to the clipboard",
  );
  await expect(defaultZone.locator(".download-btn")).toHaveText("Download MD");
  const textName = await defaultZone.locator(".fname").textContent();
  const textDownloadPromise = page.waitForEvent("download");
  await defaultZone.locator(".download-btn").click();
  const textDownload = await textDownloadPromise;
  expect(textDownload.suggestedFilename()).toBe(textName);
  await defaultZone.locator(".file-box").click();
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv")).toHaveAttribute("aria-label", `Preview of ${textName}`);
  await expect(page.locator("#pv-text")).toHaveText("# hello world");
  await expect(page.locator("#pv-copy-image")).toHaveText("Copy Text");
  await expect(page.locator("#pv-download")).toHaveText("Download MD");
  await page.getByRole("button", { name: "Close" }).click();
});

test("prévisualise un SVG rendu nativement par le navigateur", async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect width="4" height="3" fill="red"/></svg>';
  const response = await page.request.post("/api/zones/default/items", {
    multipart: {
      file: {
        name: "vector.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from(svg),
      },
      preserve_name: "1",
    },
  });
  expect(response.ok()).toBe(true);

  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const preview = defaultZone.locator(".thumb-big");
  await expect(preview).toBeVisible();
  await expect(defaultZone.locator(".file-box")).toHaveCount(0);
  await expect.poll(() => preview.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await preview.click();
  await expect(page.locator("#pv")).toHaveAttribute("aria-label", "Preview of vector.svg");
  await page.getByRole("button", { name: "Close" }).click();
});

test("copie un CSV UTF-8 sans BOM avec des caractères Unicode", async ({ page }) => {
  await deferClipboard(page);
  const csv = "name,city\nZoë,東京\n";
  const response = await page.request.post("/api/zones/default/images", {
    multipart: {
      image: {
        name: "unicode.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csv, "utf8"),
      },
      preserve_name: "1",
    },
  });
  expect(response.ok()).toBe(true);

  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const copyButton = defaultZone.locator(".copy-image-btn");
  await expect(copyButton).toHaveText("Copy Text");
  await copyButton.click();
  await expect.poll(() => page.evaluate(() => window.__clipboardWrites.length)).toBe(1);
  const copied = await page.evaluate(() => window.__clipboardWrites[0].text);
  expect(copied).toBe(csv);
  await page.evaluate(() => window.__clipboardWrites[0].resolve());
});

test("un Ctrl-V maintenu ne depose le meme buffer qu'une fois", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  const uploads = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().includes("/api/zones/default/items")) {
      uploads.push(request);
    }
  });

  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const file = new File([bytes], "held.png", { type: "image/png" });
    const makePaste = () => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: dataTransfer });
      window.dispatchEvent(paste);
    };
    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "v", ctrlKey: true, bubbles: true,
    }));
    makePaste();
    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "v", ctrlKey: true, repeat: true, bubbles: true,
    }));
    makePaste();
    document.dispatchEvent(new KeyboardEvent("keyup", {
      key: "v", ctrlKey: true, bubbles: true,
    }));
    document.dispatchEvent(new KeyboardEvent("keyup", {
      key: "Control", bubbles: true,
    }));
  }, ONE_PIXEL_PNG);

  await expect.poll(() => uploads.length).toBe(1);
  await expect(defaultZone.locator(".latest")).toBeVisible();
  await page.waitForTimeout(250);
  expect(uploads).toHaveLength(1);
});

test("le serveur deduplique deux collages successifs identiques", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  const statuses = [];
  page.on("response", response => {
    if (response.request().method() === "POST" && response.url().includes("/api/zones/default/items")) {
      statuses.push(response.status());
    }
  });

  await dispatchPaste(page);
  await dispatchPaste(page);

  await expect.poll(() => statuses.length).toBe(2);
  expect([...statuses].sort()).toEqual([200, 201]);
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
});

test("conserve les retours de ligne et enregistre avec Ctrl-Entree", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchPaste(page);
  await expect(defaultZone.locator(".latest")).toBeVisible();

  const filename = await defaultZone.locator(".fname").textContent();
  await defaultZone.getByRole("button", { name: `Comment for ${filename}` }).click();
  const editor = defaultZone.locator(".comment-editor");
  const input = editor.locator("textarea");
  const comment = "C'est un super fichier.\nSecond line.";

  await input.fill("C'est un super fichier.");
  await input.press("Enter");
  await input.type("Second line.");
  await expect(input).toHaveValue(comment);
  await expect(editor).toBeVisible();

  await input.press("Control+Enter");
  await expect(editor).toHaveCount(0);
  await expect(defaultZone.locator(".comment-text")).toHaveText(comment);

  const response = await page.request.get("/api/zones/default/images");
  const payload = await response.json();
  expect(payload.images.find((item) => item.filename === filename).comment).toBe(comment);
});

test("assainit la copie HTML et réserve la copie brute à l'action explicite", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "ClipboardItem HTML support is validated in Chromium");
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  const source = [
    "<!doctype html><html><head><style>p { color: red }</style></head><body>",
    '<p onclick="alert(1)">safe <a href="javascript:alert(1)">link</a></p>',
    '<img alt="remote" src="https://remote.invalid/image.png">',
    `<img alt="embedded" src="data:image/png;base64,${ONE_PIXEL_PNG}">`,
    "<script>alert(1)</script><custom-wrapper><script>nested(1)</script></custom-wrapper></body></html>",
  ].join("");
  await dispatchTextPaste(page, source, "text/html");

  await expect(defaultZone.locator(".fname")).toHaveText(/\.html$/);
  await expect(defaultZone.locator(".file-box")).toHaveText("HTML");
  await expect(defaultZone.locator(".thumb-content")).toHaveText("HTML");
  const filename = await defaultZone.locator(".fname").textContent();
  await defaultZone.locator(".file-box").click();
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv-text")).toHaveText("safe link");
  await expect(page.locator("#pv-copy-raw")).toBeVisible();

  await page.locator("#pv-copy-image").click();
  await expect(page.locator("#pv-toast")).toContainText("Text copied");
  const sanitized = await readClipboardHtml(page);
  expect(sanitized).toContain("safe link");
  expect(sanitized).toContain(`data:image/png;base64,${ONE_PIXEL_PNG}`);
  expect(sanitized).not.toContain("<script");
  expect(sanitized).not.toContain("onclick");
  expect(sanitized).not.toContain("javascript:");
  expect(sanitized).not.toContain("remote.invalid");

  await page.locator("#pv-copy-raw").click();
  await expect(page.locator("#pv-toast")).toContainText("Raw HTML copied");
  const raw = await readClipboardHtml(page);
  expect(raw).toContain("<script>alert(1)</script>");
  expect(raw).toContain("onclick=\"alert(1)\"");
  expect(raw).toContain("remote.invalid");

  const stored = await page.request.get(`/previews/default/${encodeURIComponent(filename)}`);
  expect(await stored.text()).toBe(source);
});

test("n'affiche pas de copie brute pour un HTML déjà sûr", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();
  await dispatchTextPaste(page, "<p>safe <strong>html</strong></p>", "text/html");

  await expect(defaultZone.locator(".fname")).toHaveText(/\.html$/);
  await defaultZone.locator(".file-box").click();
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv-copy-raw")).toHaveCount(0);
});

test("les previews restent utilisables sur un écran étroit", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.locator(".zone-select").click();
  await dispatchPaste(page);
  await defaultZone.locator(".thumb-big").click();
  await expect(page.locator("#pv")).toBeVisible();
  await expect(page.locator("#pv button")).toHaveCount(6);
  for (const button of await page.locator("#pv button").all()) await expect(button).toBeVisible();
  let widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  await page.locator("#pv-close").click();

  await dispatchTextPaste(page, "narrow text");
  await defaultZone.locator(".file-box").click();
  await expect(page.locator("#pv-text")).toHaveText("narrow text");
  for (const button of await page.locator("#pv button").all()) await expect(button).toBeVisible();
  widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
});

test("prefere text plain a html dans un presse-papiers mixte", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchTextPasteFlavors(page, [
    ["text/html", "<p>html value</p>"],
    ["text/plain", "plain value"],
  ]);

  await expect(defaultZone.locator(".fname")).toHaveText(/\.txt$/);
  const filename = await defaultZone.locator(".fname").textContent();
  const response = await page.request.get(
    `/previews/default/${encodeURIComponent(filename)}`,
  );
  expect(await response.text()).toBe("plain value");
});

test("ignore un text plain vide si le html contient du contenu", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchTextPasteFlavors(page, [
    ["text/plain", ""],
    ["text/html", "<p>html value</p>"],
  ]);

  await expect(defaultZone.locator(".fname")).toHaveText(/\.html$/);
  const filename = await defaultZone.locator(".fname").textContent();
  const response = await page.request.get(
    `/previews/default/${encodeURIComponent(filename)}`,
  );
  expect(await response.text()).toBe("<p>html value</p>");
});

test("colle un presse-papiers mixte en un seul document html", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchMixedPaste(page);

  await expect(defaultZone.locator(".latest")).toBeVisible();
  await expect(defaultZone.locator(".fname")).toHaveText(/\.html$/);
  await expect(defaultZone.locator(".index-title")).toHaveText("Content index");
  await defaultZone.locator(".copy-image-btn").click();
  await expect(page.locator("#toast")).toContainText("Text copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("hello mixed world");

  const htmlName = await defaultZone.locator(".fname").textContent();
  const response = await page.request.get(`/previews/default/${encodeURIComponent(htmlName)}`);
  expect(response.status()).toBe(200);
  const body = await response.text();
  expect(body).toContain("hello mixed world");
  expect(body).toContain("data:image/png;base64,");
});

test("supprime depuis l'aperçu dans la bonne zone si les noms sont identiques", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  const secondary = page.locator('[data-zone="secondary"]');
  const name = "duplicate.txt";

  await dispatchTextDrop(page, '[data-zone="default"]', name, "default value");
  await dispatchTextDrop(page, '[data-zone="secondary"]', name, "secondary value");
  await expect(defaultZone.locator(".fname")).toHaveText(name);
  await expect(secondary.locator(".fname")).toHaveText(name);

  await secondary.locator(".file-box").click();
  await expect(page.locator("#pv")).toBeVisible();
  page.on("dialog", (dialog) => dialog.accept());
  await page.locator("#pv-delete").click();

  await expect(secondary.locator(".latest")).toHaveCount(0);
  await expect(defaultZone.locator(".fname")).toHaveText(name);
});

test("colle une image avec un texte vide comme image simple", async ({ page }) => {
  await openApp(page);
  const defaultZone = page.locator('[data-zone="default"]');
  await defaultZone.getByRole("button", { name: "Select zone Default" }).click();

  await dispatchMixedPaste(page, "   ");

  await expect(defaultZone.locator(".latest")).toBeVisible();
  await expect(defaultZone.locator(".fname")).toHaveText(/\.png$/);
  await expect(defaultZone.locator(".copy-image-btn")).toHaveText("Copy Image");
  await expect(defaultZone.locator(".thumb-wrap")).toHaveCount(1);
});
