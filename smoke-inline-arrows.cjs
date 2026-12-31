// Simulated OCR so every OS sees the same two glyphs. The separate Python
// tests feed genuine arrow pixels through the detector and conversion path.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const words = require("./languages.json");
(async () => {
  const browser = await chromium.launch({
    channel: process.env.DOCUMIND_TEST_BROWSER || "chrome",
  });
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(7500);
    const $ = (s) => p.locator(s);
    const button = (key, lang = 0) =>
      p.getByRole("button", { name: words[key][lang], exact: true });
    const original = "📄 Collect - Save\n\nCollect - Save  \nFirst 一 Last";
    const main = original.lastIndexOf("Collect"),
      second = original.indexOf("First");
    const check = {
      reason: "inlineArrow",
      rect: [0.1, 0.2, 0.8, 0.3],
      region: [0, 0.15, 1, 5],
    };
    const report = {
      revision: 0,
      pages: 1,
      formulas: [],
      analysis: [],
      warnings: [],
      images: [
        {
          path: "assets/1.png",
          source: "Scan",
          status: "needs_review",
          checks: [
            {
              ...check,
              text: "Collect - Save",
              suggestion: "Collect → Save",
              arrow: "→",
              offsets: [main],
            },
            { ...check, text: "First 一 Last", arrow: "←", offsets: [second] },
          ],
        },
      ],
    };
    const item = { folder: "1", ok: true, status: "已完成", name: "shape.pdf" };
    let saved;
    await p.goto(
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
    );
    await $(".language").selectOption("0");
    const pic = await $(".quickWrite").screenshot();
    await p.route("**/api/jobs**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/jobs") return route.fulfill({ json: { id: "shape" } });
      if (path.endsWith("/shape"))
        return route.fulfill({
          contentType: "text/event-stream",
          body:
            "data: " + JSON.stringify({ done: true, items: [item] }) + "\n\n",
        });
      if (path.endsWith("text.txt")) return route.fulfill({ body: "" });
      if (path.endsWith("review.json"))
        return route.fulfill({ json: { report, text: original } });
      if (path.endsWith(".png"))
        return route.fulfill({ body: pic, contentType: "image/png" });
      if (path.endsWith("document.md") && route.request().method() === "PUT") {
        saved = route.request().postDataJSON();
        return route.fulfill({ json: { revision: 1 } });
      }
      return route.abort();
    });
    await $(".quickStart input[type=file]")
      .first()
      .setInputFiles({
        name: item.name,
        mimeType: "application/pdf",
        buffer: Buffer.from("shape"),
      });
    await button("checkOcr").click();
    await button("edit").click();
    const input = $(".proofPanel input"),
      doc = $('textarea[aria-label="Markdown"]');
    assert.equal(await doc.inputValue(), original);
    assert.equal(await input.inputValue(), "Collect → Save");
    assert.equal(await $(".arrowPreview mark").textContent(), "→");
    await button("proofChange").click();
    assert.equal(
      await doc.inputValue(),
      original.replace("- Save  ", "→ Save  "),
    );
    assert.equal(await input.inputValue(), "First 一 Last");
    for (const width of [320, 1280]) {
      await p.setViewportSize({ width, height: 920 });
      for (let i = 6; i >= 0; i--) {
        await $(".language").selectOption(String(i));
        const target = words.arrowInsert[i].replace("{arrow}", "←");
        await p.getByRole("button", { name: target, exact: true }).waitFor();
        assert(
          await $(".proof").evaluate(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
          width + " / " + i,
        );
      }
    }
    const insert = p.getByRole("button", {
      name: words.arrowInsert[0].replace("{arrow}", "←"),
      exact: true,
    });
    assert(await insert.isDisabled());
    await input.click();
    await input.evaluate((e) => e.setSelectionRange(6, 7));
    await insert.click();
    assert.equal(await input.inputValue(), "First ← Last");
    assert((await doc.inputValue()).endsWith("First 一 Last"));
    await button("proofChange").click();
    assert((await doc.inputValue()).endsWith("First ← Last"));
    await button("proofUndo").click();
    assert((await doc.inputValue()).endsWith("First 一 Last"));
    await button("proofKeep").click();
    await button("save").click();
    await $(".review a[download]").first().waitFor();
    assert.deepEqual(saved, {
      revision: 0,
      text: original.replace("- Save  ", "→ Save  "),
      reviewPending: [],
    });
    assert.deepEqual(errors, []);
    console.log(
      "Inline arrows: preview, insertion, keep, undo, save, untouched native prose and seven locales passed.",
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
