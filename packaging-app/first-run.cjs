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
    const labels = require("../languages.json");
    for (let lang = 0; lang < labels.portable.length; lang++) {
      await $(".language").selectOption(String(lang));
      const bundle = $('.review a.primary[href$="/note.zip"]');
      const plain = $('.review a.small[download$=".md"]');
      await page.getByRole("link", {
        name: labels.portable[lang], exact: true,
      }).waitFor();
      assert.equal((await bundle.innerText()).trim(), labels.portable[lang]);
      assert.equal((await plain.innerText()).trim(), labels.mdOnly[lang]);
      assert.equal(await $(".review .assetHint").innerText(), labels.assetsHint[lang]);
      await fits("result " + lang);
    }
    await $(".language").selectOption("1");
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
    // The downloaded ZIP must also work without access to the source draft.
    const note = await download(".writer .quickActions button.primary");
    const clean = await browser.newPage({ viewport });
    try {
      await clean.goto(process.argv[2]);
      await clean.locator(".quickStart input[type=file]").first().setInputFiles({
        name: "旅行 Invoice.zip", mimeType: "application/zip", buffer: note,
      });
      await clean.locator(".inlinePic img").evaluate((el) => el.decode());
      assert.equal(
        await clean.locator('textarea[aria-label="Markdown"]').inputValue(),
        edited,
      );
      assert.deepEqual(Buffer.from(unzipSync(note)["assets/1.png"]), png);
    } finally {
      await clean.close();
    }
    assert.deepEqual(errors, []);
    console.log(
      "First run " +
        viewport.width +
        ": English quick mode, local OCR, MD, original PNG, draft restore, 7 download locales and clean ZIP import passed.",
    );
  } finally {
    await page.close();
  }
}

(async () => {
  const channel = process.env.DOCUMIND_TEST_BROWSER || "chrome";
  const browser = await chromium.launch({ channel });
  console.log("First-run browser", channel, browser.version());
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
