// Run against an isolated installation via check-upgrade.py.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { unzipSync } = require("fflate");

async function check(browser, viewport) {
  const page = await browser.newPage({ viewport, acceptDownloads: true });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const $ = (selector) => page.locator(selector);
  const fits = async (stage) => {
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    assert.ok(
      width <= viewport.width,
      stage + " overflow at " + viewport.width + ": " + width,
    );
  };
  const download = async (selector) => {
    const [item] = await Promise.all([
      page.waitForEvent("download"),
      $(selector).click(),
    ]);
    return fs.readFile(await item.path());
  };
  try {
    await page.goto(process.argv[2]);
    await $(".quickStart").waitFor();
    assert.equal(await $(".language").inputValue(), "1");
    await fits("home");
    const data = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 600;
      canvas.height = 180;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 600, 180);
      ctx.fillStyle = "black";
      ctx.font = "100px Arial";
      ctx.fillText("52347", 50, 120);
      return canvas.toDataURL().split(",")[1];
    });
    const png = Buffer.from(data, "base64");
    const chooser = page.waitForEvent("filechooser");
    await $(".quickDrop").click();
    await (
      await chooser
    ).setFiles({
      name: "Invoice.png",
      mimeType: "image/png",
      buffer: png,
    });
    await $(".review .assetHint").waitFor({ timeout: 60000 });
    await fits("result");
    const md = await download('.review a[download$=".md"]');
    const text = md.toString("utf8");
    assert.match(text, /!\[Image 1\]\(assets\/1\.png\)/);
    assert.equal(text.replace(/\s+/g, "").split("52347").length, 2);
    assert.doesNotMatch(text, /图片|复核/);
    const zip = unzipSync(await download('.review a[href$="/note.zip"]'));
    assert.deepEqual(Object.keys(zip).sort(), ["Invoice.md", "assets/1.png"]);
    assert.deepEqual(Buffer.from(zip["Invoice.md"]), md);
    assert.deepEqual(Buffer.from(zip["assets/1.png"]), png);
    await page
      .getByRole("button", { name: "Open as note", exact: true })
      .click();
    const area = $('textarea[aria-label="Markdown"]');
    assert.equal(await area.inputValue(), text);
    await fits("editor");
    const edited = text + "\n\nChecked.";
    await area.fill(edited);
    await $(".draftTools small").filter({ hasText: "Draft saved" }).waitFor();
    await page.reload();
    await $(".draftShelf summary").click();
    await $(".draftRow")
      .filter({ hasText: "Invoice" })
      .locator("button")
      .first()
      .click();
    assert.equal(await area.inputValue(), edited);
    await $(".inlinePic img").evaluate((el) => el.decode());
    assert.deepEqual(errors, []);
    console.log(
      "First run " +
        viewport.width +
        ": English quick mode, local OCR, MD, original PNG, edited draft and reload passed.",
    );
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    await check(browser, { width: 1366, height: 900 });
    await check(browser, { width: 390, height: 844 });
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
