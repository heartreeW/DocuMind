// Regression fixture for editing a single OCR result without touching adjacent text.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const words = require("./languages.json");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on("pageerror", (err) => errors.push(err.message));
    p.setDefaultTimeout(8000);
    const $ = (s) => p.locator(s),
      btn = (name) => p.getByRole("button", { name, exact: true });
    const original = "60|  \n50  \n40  \n20  \n28",
      replacement = "60  \n40  \n20  \n0\n\n50  \n28  \n16";
    const body = "Report\n\n" + original + "  \nTotal 52341";
    const file = "sample.pdf",
      job = {
        done: true,
        items: [{ folder: "1", ok: true, status: "已完成", name: file }],
      };
    const report = {
      revision: 0,
      pages: 2,
      analysis: [],
      formulas: [],
      warnings: [],
      images: [
        {
          path: "assets/1.png",
          source: "Page 1",
          status: "needs_review",
          chart: {
            labels: ["60", "40", "20", "0", "50", "28", "16"].map(
              (candidate, i) => ({
                kind: i < 4 ? "axis" : "bar",
                text: ["60|", "40", "20", "", "50", "28", ""][i],
                candidate,
              }),
            ),
            region: [0, 0, 1, 2],
            proposal: { original, replacement },
          },
        },
      ],
    };
    await p.goto(
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
    );
    await $(".language").selectOption("0");
    const pic = await $(".quickWrite").screenshot();
    let sent = null,
      saved = null,
      delay = false,
      release;
    await p.route("**/api/jobs**", async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === "/api/jobs")
        return route.fulfill({ json: { id: "fixture" } });
      if (path.endsWith("/fixture"))
        return route.fulfill({
          contentType: "text/event-stream",
          body: "data: " + JSON.stringify(job) + "\n\n",
        });
      if (path.endsWith("review.json"))
        return route.fulfill({ json: { report, text: body } });
      if (path.endsWith("document.md")) {
        if (req.method() === "PUT") {
          saved = req.postDataJSON();
          return route.fulfill({ json: { revision: 1 } });
        }
        return route.fulfill({ body });
      }
      if (path.endsWith(".png") || path.endsWith(".jpg"))
        return route.fulfill({ body: pic, contentType: "image/png" });
      if (path.endsWith("text.txt")) return route.fulfill({ body: "" });
      if (path.endsWith("region-ocr")) {
        sent = req.postDataJSON();
        if (delay) await new Promise((resolve) => (release = resolve));
        return route.fulfill({
          json: {
            numbersDiffer: true,
            readings: [
              { engine: "Apple Vision", text: "52341", numbers: ["52341"] },
              { engine: "RapidOCR", text: "52347", numbers: ["52347"] },
            ],
          },
        });
      }
      return route.abort();
    });
    await $(".quickStart input[type=file]")
      .first()
      .setInputFiles({
        name: file,
        mimeType: "application/pdf",
        buffer: Buffer.from("fixture"),
      });
    await $(".chartReview button").first().click();
    await btn("编辑").click();
    const md = $('textarea[aria-label="Markdown"]');
    assert.equal(await md.inputValue(), body);
    await btn("采用右侧数字分组").click();
    assert.equal(await md.inputValue(), body.replace(original, replacement));
    await btn("撤销此处修改").click();
    assert.equal(await md.inputValue(), body);
    await md.fill(body + "\n" + original);
    assert.equal(await btn("采用右侧数字分组").count(), 0);
    await md.fill(body);
    await btn("对照原文").click();
    await btn("框选复读").first().click();
    const surface = $(".regionSurface");
    await surface.locator("img").waitFor();
    await surface.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await surface.boundingBox();
    await p.mouse.move(x + width * 0.9, y + height * 0.9);
    await p.mouse.down();
    await p.mouse.move(x + width * 0.1, y + height * 0.1, { steps: 4 });
    await p.mouse.up();
    await btn("本机识别选区").click();
    await $(".regionReader [role=alert]").waitFor();
    assert.deepEqual(Object.keys(sent).sort(), ["path", "rect"]);
    assert.equal(sent.path, "preview/1.jpg");
    assert(
      sent.rect.every((v, i) => Math.abs(v - (i < 2 ? 0.1 : 0.9)) < 0.04),
      JSON.stringify(sent),
    );
    await $(".reading").last().click();
    await md.evaluate((el) =>
      el.setSelectionRange(el.value.length - 5, el.value.length),
    );
    await btn("预览修改").click();
    assert.equal(await $(".regionConfirm del").textContent(), "52341");
    await btn("替换所选文字").click();
    assert.equal(await md.inputValue(), body.slice(0, -5) + "52347");
    await btn("撤销此处修改").click();
    assert.equal(await md.inputValue(), body);
    // At phone width, all localized controls must stay in the scroll pane.
    const frame = $(".regionViewport");
    const selection = () =>
      surface
        .locator("span")
        .evaluate(({ style }) =>
          [style.left, style.top, style.width, style.height].map(parseFloat),
        );
    await p.setViewportSize({ width: 375, height: 812 });
    for (let i = words.regionLarger.length - 1; i >= 0; i--) {
      await $(".language").selectOption(String(i));
      await btn(words.regionLarger[i]).waitFor();
      assert(await $(".regionSyncPause").isDisabled());
      assert(
        await $(".regionZoom").evaluate(
          (el) => el.scrollWidth <= el.clientWidth,
        ),
      );
    }
    await $(".regionReader .row button").first().click();
    await btn(words.regionLarger[0]).click();
    await btn(words.regionLarger[0]).click();
    await frame.press("=");
    assert.equal(await $(".regionFit").textContent(), "300%");
    await frame.press("ArrowRight");
    const first = await selection();
    await frame.press("Shift+ArrowRight");
    const resized = await selection();
    assert(first[2] < resized[2]);
    await frame.press("ArrowRight");
    const moved = await selection();
    assert(resized[0] < moved[0]);

    await btn(words.regionPan[0]).click();
    await frame.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const drag = async (box, a, b, c, d) => {
      await p.mouse.move(box.x + a * box.width, box.y + b * box.height);
      await p.mouse.down();
      await p.mouse.move(box.x + c * box.width, box.y + d * box.height, {
        steps: 4,
      });
      await p.mouse.up();
    };
    const beforePan = await frame.evaluate((el) => el.scrollLeft);
    await drag(await frame.boundingBox(), 0.6, 0.5, 0.3, 0.5);
    assert((await frame.evaluate((el) => el.scrollLeft)) > beforePan);
    assert.deepEqual(await selection(), moved);
    await btn(words.regionSelect[0]).click();
    // Coordinates refer to the entire image even during a second drag over old results.
    for (const left of [0.3, 0.45]) {
      await frame.evaluate((el) =>
        el.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      const box = await frame.boundingBox();
      const area = await surface.boundingBox();
      const expected = [
        (box.x + left * box.width - area.x) / area.width,
        (box.y + 0.4 * box.height - area.y) / area.height,
        (box.x + 0.7 * box.width - area.x) / area.width,
        (box.y + 0.6 * box.height - area.y) / area.height,
      ];
      await drag(box, left, 0.4, 0.7, 0.6);
      await btn(words.regionRun[0]).click();
      await $(".reading").first().waitFor();
      assert(
        sent.rect.every((v, i) => Math.abs(v - expected[i]) < 0.01),
        JSON.stringify({ sent, expected }),
      );
    }
    const after = await selection();
    await frame.press("0");
    assert.equal(await $(".regionFit").textContent(), "100%");
    assert.deepEqual(await selection(), after);
    delay = true;
    const started = p.waitForRequest("**/region-ocr");
    await btn("本机识别选区").click();
    await started;
    await $(".regionReader button").first().click();
    assert.equal(await $(".regionSyncPause").count(), 0);
    const done = p.waitForResponse("**/region-ocr");
    release();
    await done;
    await btn("框选复读").first().click();
    assert.equal(await $(".reading").count(), 0);
    await btn("框选复读").click();
    assert.equal(await frame.count(), 2);
    await $(".regionReader button").first().click();
    assert(await $(".regionSyncPause").isDisabled());
    await $(".pageNavigator select").selectOption("1");
    assert.equal(await frame.count(), 0);
    await btn("框选复读").click();
    await btn(words.regionLarger[0]).click();
    await $(".regionReader .row button").first().click();
    assert.equal(await $(".regionFit").textContent(), "100%");
    assert.deepEqual(await selection(), [0, 0, 100, 100]);
    await $(".pageNavigator select").selectOption("2");
    assert.equal(await frame.count(), 0);
    await $(".pageNavigator select").selectOption("0");
    assert(await btn(words.sync[0]).isEnabled());
    assert.equal(saved, null);
    assert.deepEqual(errors, []);
    console.log(
      "Region OCR, zoom, keyboard, pan, 375px, conflict, preview, undo, stale response and chart guards passed.",
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
