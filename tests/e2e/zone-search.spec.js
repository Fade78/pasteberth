const { test, expect } = require("@playwright/test");

const zones = [
  { id: "c-exact", label: "Alpha Central" },
  { id: "c-fuzzy", label: "Alxha Central" },
  { id: "c-wild", label: "AxxByyC Atlas" },
  { id: "c-inner", label: "Hidden Alpha" },
  { id: "c-accent", label: "Éclair" },
  { id: "o-exact", label: "Alpha Beyond" },
  { id: "o-fuzzy", label: "Alxha Beyond" },
  { id: "o-ungrouped", label: "Alpha Unassigned" },
];

async function setup(page, request, { fallback = false } = {}) {
  expect((await request.post("/__e2e/reset")).status()).toBe(204);
  if (fallback) {
    await page.addInitScript(() => {
      HTMLDialogElement.prototype.showModal = undefined;
      HTMLDialogElement.prototype.close = undefined;
    });
  }
  await page.addInitScript(() => localStorage.setItem("pb.activeGroup", "Current"));
  await page.route("**/api/zones?schema=items", async route => {
    const response = await route.fetch();
    const overview = await response.json();
    const template = overview.zones.find(zone => zone.id === "default");
    const group = overview.groups.find(item => item.name === "All");
    overview.zones = zones.map(zone => ({ ...template, ...zone, items: [], busy: false }));
    overview.groups = [
      { ...group, name: "Current", layout: "tab", zone_count: 5,
        zone_ids: ["c-exact", "c-fuzzy", "c-wild", "c-inner", "c-accent"] },
      { ...group, name: "Other", layout: "area", zone_count: 2,
        zone_ids: ["o-exact", "o-fuzzy"] },
    ];
    await route.fulfill({ response, json: overview });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await expect(page.locator('.group-tab[data-group="Current"]')).toHaveClass(/active/);
}

async function openSearch(page) {
  await page.keyboard.press("s");
  await expect(page.locator("#zone-search-dialog")).toBeVisible();
  await expect(page.locator("#zone-search-input")).toBeFocused();
}

test("orders exact and approximate matches in the current group before other zones", async ({ page, request }) => {
  await setup(page, request);
  await openSearch(page);
  await page.locator("#zone-search-input").fill("alpha");
  const results = page.locator('#zone-search-results [role="option"]');
  await expect(results).toHaveCount(5);
  expect(await results.evaluateAll(elements => elements.map(element => element.dataset.zone)))
    .toEqual(["c-exact", "c-fuzzy", "o-exact", "o-ungrouped", "o-fuzzy"]);
  await expect(page.locator("#zone-search-results hr")).toHaveCount(1);
  await expect(page.locator('#zone-search-results [aria-label="Current group"] [role="option"]'))
    .toHaveCount(2);
  await expect(page.locator('#zone-search-results [aria-label="Other zones"] [role="option"]'))
    .toHaveCount(3);
});

test("matches multiple wildcards and an implicit trailing wildcard", async ({ page, request }) => {
  await setup(page, request);
  await openSearch(page);
  const input = page.locator("#zone-search-input");
  await input.fill("a*b*c");
  await expect(page.locator('#zone-search-results [data-zone="c-wild"]')).toHaveCount(1);
  await input.fill("HIDDEN");
  await expect(page.locator('#zone-search-results [data-zone="c-inner"]')).toHaveCount(1);
  await input.fill("*alpha");
  await expect(page.locator('#zone-search-results [data-zone="c-inner"]')).toHaveCount(1);
  await input.fill("alpha");
  await expect(page.locator('#zone-search-results [data-zone="c-inner"]')).toHaveCount(0);
  await input.fill("a[");
  await expect(page.locator('#zone-search-results [role="option"]')).toHaveCount(0);
  await input.fill("e\u0301cl");
  await expect(page.locator('#zone-search-results [data-zone="c-accent"]')).toHaveCount(1);
});

test("tolerates typing errors without treating wildcards as ordinary characters", async ({ page, request }) => {
  await setup(page, request);
  await openSearch(page);
  const input = page.locator("#zone-search-input");
  await input.fill("alhpa");
  await expect(page.locator('#zone-search-results [data-zone="c-exact"]')).toHaveCount(1);
  await expect(page.locator('#zone-search-results [aria-label="Current group"]'))
    .toContainText("Approximate matches");
  await input.fill("a*b*c");
  await expect(page.locator('#zone-search-results [data-zone="c-wild"]')).toHaveAttribute("role", "option");
});

test("opens and activates a current-group zone without closing other open zones", async ({ page, request }) => {
  await setup(page, request);
  await page.locator('.tab-zone-link[data-zone="c-fuzzy"]').click();
  await openSearch(page);
  const input = page.locator("#zone-search-input");
  await input.fill("alpha");
  await page.keyboard.press("Enter");
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
  await expect(page.locator('.tab-zone-main .zone[data-zone="c-exact"]')).toBeVisible();
  await expect(page.locator('.tab-zone-main .zone[data-zone="c-fuzzy"]')).toBeVisible();
  await expect(page.locator('.zone[data-zone="c-exact"] .zone-select')).toHaveAttribute("aria-current", "true");
  await expect(page.locator('.zone[data-zone="c-exact"] .zone-select')).toBeFocused();
});

test("opens the group containing a result outside the current group", async ({ page, request }) => {
  await setup(page, request);
  await page.locator('.tab-zone-link[data-zone="c-exact"]').click();
  await openSearch(page);
  await page.locator("#zone-search-input").fill("Alpha Beyond");
  await page.keyboard.press("Enter");
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
  await expect(page.locator('.group-tab[data-group="Other"]')).toHaveClass(/active/);
  await expect(page.locator('.zone[data-zone="o-exact"] .zone-select')).toHaveAttribute("aria-current", "true");
  await page.locator('.group-tab[data-group="Current"]').click();
  await expect(page.locator('.tab-zone-main .zone[data-zone="c-exact"]')).toBeVisible();
});

test("opens a zone absent from all configured groups without changing group membership", async ({ page, request }) => {
  await setup(page, request);
  await page.locator('.tab-zone-link[data-zone="c-exact"]').click();
  await openSearch(page);
  await page.locator("#zone-search-input").fill("Alpha Unassigned");
  await page.keyboard.press("Enter");
  await expect(page.locator('.group-tab[data-group="Current"]')).toHaveClass(/active/);
  await expect(page.locator('.tab-zone-main .zone[data-zone="o-ungrouped"]')).toBeVisible();
  await expect(page.locator('.zone[data-zone="o-ungrouped"] .zone-select')).toHaveAttribute("aria-current", "true");
  await page.locator('.group-tab[data-group="Other"]').click();
  await page.locator('.group-tab[data-group="Current"]').click();
  await expect(page.locator('.zone[data-zone="o-ungrouped"]')).toHaveCount(0);
  await expect(page.locator('.tab-zone-main .zone[data-zone="c-exact"]')).toBeVisible();
});

test("supports arrow keys and Escape without stealing typed characters or browser shortcuts", async ({ page, request }) => {
  await setup(page, request);
  const invoker = page.locator('.tab-zone-link[data-zone="c-exact"]');
  await invoker.focus();
  await openSearch(page);
  const input = page.locator("#zone-search-input");
  await page.keyboard.type("auc");
  await expect(input).toHaveValue("auc");
  await input.fill("alpha");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('#zone-search-results [data-zone="c-fuzzy"]'))
    .toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
  await expect(invoker).toBeFocused();
  const prevented = await page.evaluate(() => {
    const event = new KeyboardEvent("keydown", {
      key: "f", ctrlKey: true, bubbles: true, cancelable: true,
    });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
});

test("does not open from editable controls and supports the fallback dialog", async ({ page, request }) => {
  await setup(page, request, { fallback: true });
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.id = "test-editable";
    document.body.appendChild(input);
    const editable = document.createElement("div");
    editable.id = "test-contenteditable";
    editable.contentEditable = "true";
    document.body.appendChild(editable);
  });
  await page.locator("#test-editable").fill("");
  await page.locator("#test-editable").focus();
  await page.keyboard.type("s");
  await expect(page.locator("#test-editable")).toHaveValue("s");
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
  await page.locator("#test-contenteditable").focus();
  await page.keyboard.type("s");
  await expect(page.locator("#test-contenteditable")).toHaveText("s");
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
  await page.locator("#test-contenteditable").blur();
  await openSearch(page);
  await expect(page.locator("#zone-search-dialog")).toHaveClass(/dialog-fallback/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
});

test("searches all zones when no groups are configured", async ({ page, request }) => {
  expect((await request.post("/__e2e/reset")).status()).toBe(204);
  await page.route("**/api/zones?schema=items", async route => {
    const response = await route.fetch();
    const overview = await response.json();
    overview.groups = [];
    await route.fulfill({ response, json: overview });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#status-text")).toHaveText("online");
  await openSearch(page);
  await page.locator("#zone-search-input").fill("secondary");
  await expect(page.locator('#zone-search-results [aria-label="All zones"] [data-zone="secondary"]'))
    .toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.locator('.zone[data-zone="secondary"] .zone-select'))
    .toHaveAttribute("aria-current", "true");
});

test("does not open over another dialog and offers a visible search button", async ({ page, request }) => {
  await setup(page, request);
  await page.getByRole("button", { name: "Marked items" }).click();
  await page.keyboard.press("s");
  await expect(page.locator("#zone-search-dialog")).toBeHidden();
  await page.locator("#marked-dialog").getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Search zones" }).click();
  await expect(page.locator("#zone-search-dialog")).toBeVisible();
});
