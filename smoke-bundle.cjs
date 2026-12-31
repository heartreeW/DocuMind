// Reopen a mixed conversion download with no conversion or OCR request.
const { chromium } = require("playwright-core");
const { zipSync, strToU8, unzipSync } = require("fflate");
const { pathToFileURL } = require("node:url");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const words = require("./languages.json");

async function check(browser, mode) {
  const p = await browser.newPage({ viewport: { width: 375, height: 800 } });
  const $ = (s) => p.locator(s);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.method() === "POST") errors.push(r.url());
  });
  p.setDefaultTimeout(6500);
  const offline = mode === "offline";
  await p.goto(
    offline
      ? pathToFileURL(process.cwd() + "/release/DocuMind-Notes.html").href
      : "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
  );
  if (mode === "full")
    await p
      .getByRole("button", { name: words.fullMode[1], exact: true })
      .click();
  const png = await $("header").screenshot();
  const text = "# 账目 00123\n\n![图](assets/1.png)\n";
  const manifest = [
    "账目.pdf",
    "未完成.pdf",
    "账目.pdf",
    "无正文.docx",
    "破损.pdf",
  ].map((name, i) => ({
    name,
    folder: String(i + 1),
    ok: i !== 1,
  }));
  const buffer = Buffer.from(
    zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest)),
      "1/document.md": strToU8("First"),
      "1/assets/1.png": strToU8("wrong"),
      "2/report.json": strToU8("{}"),
      "3/document.md": strToU8(text),
      "3/assets/1.png": png,
      "5/document.md": new Uint8Array([255, 254]),
    }),
  );
  const picker = $("input[type=file][accept*='.zip']").first();
  const choose = () =>
    picker.setInputFiles({
      name: "test.zip",
      mimeType: "application/zip",
      buffer,
    });
  const dialog = $(".bundlePicker[open]");
  const row = (i) => dialog.locator("li button").nth(i - 1);
  const src = $('textarea[aria-label="Markdown"]');
  if (offline) {
    await p.evaluate(() => localStorage.setItem("documind.autosave", "off"));
    await src.fill("My unsaved edits");
  }
  for (const i of [0, 6, 2, 3, 4, 5, 1]) {
    await $(".language").selectOption(String(i));
    await choose();
    await row(3).waitFor();
    assert.equal(
      await dialog.getAttribute("aria-label"),
      words.bundleChoose[i],
    );
    assert(await row(2).isDisabled());
    assert(await row(4).isDisabled());
    assert((await row(2).innerText()).includes(words.bundleFailed[i]));
    assert((await row(4).innerText()).includes(words.bundleMissing[i]));
    assert(
      await dialog.evaluate(
        (n) =>
          n.scrollWidth <= n.clientWidth &&
          n.getBoundingClientRect().right <= innerWidth,
      ),
    );
    if (i === 0 && process.env.DOCUMIND_BUNDLE_SCREENSHOT && mode === "quick")
      await p.screenshot({ path: process.env.DOCUMIND_BUNDLE_SCREENSHOT });
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
  if (offline) {
    assert.equal(await src.inputValue(), "My unsaved edits");
    await choose();
    p.once("dialog", (d) => d.dismiss());
    await row(1).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await src.inputValue(), "My unsaved edits");
    p.once("dialog", (d) => d.accept());
  }
  await choose();
  await row(5).click();
  await dialog.locator("[role=alert]").waitFor();
  await row(3).click();
  await dialog.waitFor({ state: "hidden" });
  await $(".inlinePic img")
    .first()
    .evaluate((i) => i.decode());
  assert.equal(await src.inputValue(), text);
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    $(".writer .quickActions .primary").click(),
  ]);
  const z = unzipSync(readFileSync(await download.path()));
  assert.equal(Buffer.from(z["账目.md"]).toString(), text);
  assert.deepEqual(Buffer.from(z["assets/1.png"]), png);
  assert.deepEqual(errors, []);
  console.log(
    mode,
    "7 locales, cancel, failed and missing items, duplicate names, exact Markdown and image, no POST passed",
  );
  await p.close();
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const mode of ["quick", "full", "offline"]) await check(browser, mode);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
