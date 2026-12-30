// Checks the Driver's Ed demo opens on the lesson. There is no intro video and the lesson is not held behind one.
//   node apps/web/e2e/drivers-ed-intro-order.mjs http://127.0.0.1:3100 /tmp/shots
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { chromium, webkit, firefox, devices } = require("playwright");

const BASE = process.argv[2] || "http://127.0.0.1:3100";
const SHOTS = process.argv[3] || "/tmp";
const MATRIX = [
  ["chromium-desktop", chromium, { viewport: { width: 1280, height: 800 } }],
  ["webkit-iphone14", webkit, devices["iPhone 14"]],
  ["chromium-pixel7", chromium, devices["Pixel 7"]],
  ["chromium-ipad", chromium, devices["iPad Pro 11"]],
  ["firefox-desktop", firefox, { viewport: { width: 1280, height: 800 } }],
];

const frameOf = (page) => page.frameLocator('iframe[title^="Driver"]');

// The title text is visible to a person only if the element is rendered and not hidden by the hold.
async function lessonVisible(page) {
  return frameOf(page).locator("body").evaluate((body) => {
    const hold = document.documentElement.classList.contains("sala-intro-hold");
    const stage = document.querySelector("#teach-stage, .teach-stage");
    if (!stage) return { hold, visible: false, exists: false };
    const style = getComputedStyle(stage);
    return { hold, exists: true, visible: style.visibility !== "hidden" && style.display !== "none" };
  });
}

let failed = 0;
for (const [name, engine, opts] of MATRIX) {
  const browser = await engine.launch();
  try {
    const ctx = await browser.newContext({ ...opts });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 120)));
    await page.goto(`${BASE}/demo/drivers-ed`, { waitUntil: "domcontentloaded" });

    // 1. Tutorial first, on top.
    const tut = frameOf(page).locator(".sala-tutorial");
    await tut.waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}/dv-${name}-1-tutorial.png` });
    assert.equal(await page.getByTestId("drivers-ed-intro").count(), 0, `${name}: no intro video`);

    // The lesson is available immediately. The opening video no longer holds it back.
    const held = await lessonVisible(page);
    assert.equal(held.hold, false, `${name}: lesson not held for a video`);

    // 4. Walk the tutorial to the end. Gesture steps are a real click or double-click on the ring.
    // The video must not start before the last step.
    for (let i = 0; i < 8; i += 1) {
      const ring = tut.locator(".ring");
      if (await ring.count()) {
        const clicks = Number(await ring.getAttribute("data-clicks") || "1");
        if (clicks >= 2) await ring.dblclick();
        else await ring.click();
        await page.waitForTimeout(750);
        continue;
      }
      const next = tut.locator(".go");
      const label = (await next.innerText()).trim();
      await next.click();
      if (/start the lesson|done/i.test(label)) break;
      await page.waitForTimeout(150);
    }

    // 4b. The camera question comes after the tutorial and before the video; answer it ("Not now": the test needs no camera).
    const consent = frameOf(page).getByTestId("camera-consent");
    await consent.waitFor({ state: "visible", timeout: 10000 });
    await consent.getByRole("button", { name: /not now|ahora no|pas maintenant/i }).click();

    assert.equal(await page.getByTestId("drivers-ed-intro").count(), 0, `${name}: still no intro video`);
    const done = await lessonVisible(page);
    assert.equal(done.hold, false, `${name}: lesson not held`);
    await page.screenshot({ path: `${SHOTS}/dv-${name}-3-lesson.png` });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    assert.equal(await page.getByTestId("drivers-ed-intro").count(), 0, `${name}: no intro video after reload`);
    assert.equal(await frameOf(page).locator(".sala-tutorial").count(), 0, `${name}: tutorial remembered`);
    assert.equal(errors.length, 0, `${name}: page errors ${errors.join("|")}`);
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(error.message).split("\n")[0]}`);
  } finally {
    await browser.close();
  }
}
process.exit(failed ? 1 : 0);
