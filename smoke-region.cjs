// Regression fixture for editing a single OCR result without touching adjacent text.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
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
      pages: 1,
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
    await btn("框选复读").click();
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
    delay = true;
    const started = p.waitForRequest("**/region-ocr");
    await btn("本机识别选区").click();
    await started;
    await $(".regionReader button").first().click();
    const done = p.waitForResponse("**/region-ocr");
    release();
    await done;
    await btn("框选复读").click();
    assert.equal(await $(".reading").count(), 0);
    assert.equal(saved, null);
    assert.deepEqual(errors, []);
    console.log(
      "Region OCR, conflict, preview, undo, stale response and chart guards passed.",
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
