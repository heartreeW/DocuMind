// Inject a late IndexedDB failure in an isolated browser profile. Exercise
// the same autosave path on the installed server and in the offline editor.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { pathToFileURL } = require("node:url");
const { zipSync, strToU8, unzipSync } = require("fflate");

async function check(browser, url) {
  const p = await browser.newPage({ acceptDownloads: true });
  p.setDefaultTimeout(12000);
  const $ = (s) => p.locator(s);
  const saved = () =>
    $(".draftTools small").filter({ hasText: "Draft saved" }).waitFor();
  const index = () =>
    p.evaluate(() => Object.keys(localStorage)
      .filter((key) => key.startsWith("documind.draft.v1."))
      .map((key) => localStorage.getItem(key)));
  try {
    await p.goto(url);
    await $(".language").selectOption("1");
    const png = await $(".language").screenshot();
    const text = '![Ticket](<./assets/1.png> "Original")';
    await $("input[type=file]").first().setInputFiles({
      name: "Travel.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(zipSync({
        "Trip.md": strToU8(text),
        "assets/1.png": png,
      }, { level: 0 })),
    });
    const editor = $('textarea[aria-label="Markdown"]');
    await $(".inlinePic img").evaluate((el) => el.decode());
    await editor.fill(text + "\n\nChecked");
    await saved();
    const before = await index();
    assert.equal(before.length, 1);
    // Abort the deletion of an image just after its new text index is written.
    await p.evaluate(() => {
      const remove = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (key) {
        IDBObjectStore.prototype.delete = remove;
        const tx = this.transaction;
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          write.call(this, k, v);
          if (k.startsWith("documind.draft.v1.")) {
            Storage.prototype.setItem = write;
            tx.abort();
          }
        };
        return remove.call(this, key);
      };
    });
    await editor.fill("Next revision");
    await $(".draftTools .warn").waitFor();
    assert.deepEqual(await index(), before);
    assert.equal(await editor.inputValue(), "Next revision");
    await p.getByRole("button", { name: "Retry saving draft" }).click();
    await saved();
    const after = await index();
    assert.equal(after.length, 1);
    assert.equal(JSON.parse(after[0]).text, "Next revision");
    assert.deepEqual(JSON.parse(after[0]).paths, []);
    // Confirm that restoring a reference and typing quickly keeps the last edit.
    await editor.fill(text);
    await editor.fill(text + "\n\nLatest");
    await saved();
    await p.reload();
    await $(".draftShelf summary").click();
    await $(".draftRow button").first().click();
    await $(".inlinePic img").evaluate((el) => el.decode());
    assert.equal(await editor.inputValue(), text + "\n\nLatest");
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      $(".writer .quickActions button.primary").click(),
    ]);
    const files = unzipSync(await readFile(await download.path()));
    assert.deepEqual(Buffer.from(files["assets/1.png"]), png);
    console.log(new URL(url).protocol, "Autosave rollback, retry and titled image round trip passed");
  } finally {
    await p.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.DOCUMIND_TEST_BROWSER || "chrome",
  });
  try {
    await check(browser, "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/");
    if (process.argv.includes("--offline"))
      await check(browser, pathToFileURL(process.cwd() + "/release/DocuMind-Notes.html").href);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
