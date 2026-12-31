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
    p.evaluate(() =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith("documind.draft.v1."))
        .map((key) => localStorage.getItem(key)),
    );
  try {
    await p.goto(url);
    await $(".language").selectOption("1");
    const png = await $(".language").screenshot();
    const text = '![Ticket](<./assets/1.png> "Original")';
    await $("input[type=file]")
      .first()
      .setInputFiles({
        name: "Travel.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(
          zipSync(
            {
              "Trip.md": strToU8(text),
              "assets/1.png": png,
            },
            { level: 0 },
          ),
        ),
      });
    const editor = $('textarea[aria-label="Markdown"]');
    await $(".inlinePic img").evaluate((el) => el.decode());
    await editor.fill(text + "\n\nChecked");
    await saved();
    const before = await index();
    assert.equal(before.length, 1);
    // Abort the deletion of an image just after its new text index is written.
    const abortDelete = (starred) =>
      p.evaluate((starred) => {
        const remove = IDBObjectStore.prototype.delete;
        IDBObjectStore.prototype.delete = function (key) {
          IDBObjectStore.prototype.delete = remove;
          const tx = this.transaction;
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            write.call(this, k, v);
            if (k.startsWith("documind.draft.v1.")) {
              Storage.prototype.setItem = write;
              // A star or folder change in a second tab does not create a revision.
              if (starred)
                write.call(
                  this,
                  k,
                  JSON.stringify({
                    ...JSON.parse(v),
                    starred,
                    category: "Trip",
                  }),
                );
              tx.abort();
            }
          };
          return remove.call(this, key);
        };
      }, starred);
    await abortDelete(false);
    await editor.fill("Next revision");
    await $(".draftTools .warn").waitFor();
    assert.deepEqual(await index(), before);
    assert.equal(await editor.inputValue(), "Next revision");
    const retry = p.getByRole("button", { name: "Retry saving draft" });
    await abortDelete(true);
    await retry.click();
    await $(".draftTools .warn").waitFor();
    assert.deepEqual(JSON.parse((await index())[0]), {
      ...JSON.parse(before[0]),
      starred: true,
      category: "Trip",
    });
    await retry.click();
    await saved();
    const after = await index();
    assert.equal(after.length, 1);
    assert.equal(JSON.parse(after[0]).text, "Next revision");
    assert.deepEqual(JSON.parse(after[0]).paths, []);
    assert.equal(JSON.parse(after[0]).starred, true);
    // Confirm that restoring a reference and typing quickly keeps the last edit.
    await editor.fill(text);
    await editor.fill(text + "\n\nLatest");
    await saved();
    const original = await index();
    const readFailure = async (accept) => {
      await p.evaluate(() => {
        const get = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key) {
          IDBObjectStore.prototype.get = get;
          const request = get.call(this, key);
          this.transaction.abort();
          return request;
        };
      });
      const prompt = p.waitForEvent("dialog", { timeout: 3000 });
      const clicked = $(".draftRow button").first().click();
      const dialog = await prompt;
      await (accept ? dialog.accept() : dialog.dismiss());
      await clicked;
      assert.match(dialog.message(), /separate copy/);
    };
    await p.reload();
    await $(".draftShelf summary").click();
    await readFailure(false);
    assert.deepEqual(await index(), original);
    await readFailure(true);
    await editor.fill("Recovered text");
    await saved();
    assert.equal((await index()).length, 2);
    assert.ok((await index()).includes(original[0]));
    // Pause the first read until a different note has opened.
    await p.reload();
    await $(".draftShelf summary").click();
    await p.evaluate(() => {
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        IDBObjectStore.prototype.get = get;
        const request = get.call(this, key);
        const tx = this.transaction;
        queueMicrotask(() => {
          const done = tx.oncomplete;
          tx.oncomplete = (event) => {
            window.finishRead = () => done.call(tx, event);
          };
        });
        return request;
      };
    });
    await $(".draftRow button").first().click();
    await p.waitForFunction(() => !!window.finishRead);
    await $(".draftRow button:first-child").last().click();
    await p.waitForFunction(
      () =>
        document.querySelector('textarea[aria-label="Markdown"]')?.value ===
        "Recovered text",
    );
    await p.evaluate(() => {
      window.finishRead();
      return new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
    assert.equal(await editor.inputValue(), "Recovered text");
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
    // A synchronous failure after enqueuing history deletes must abort
    // the entire transaction. The indexed version must still be readable.
    await $(".versions summary").click();
    await p.getByRole("button", { name: "Save version" }).click();
    await $(".versionRow").waitFor();
    const history = await index();
    await p.evaluate(() => {
      const remove = IDBObjectStore.prototype.delete;
      let queued = false;
      IDBObjectStore.prototype.delete = function (key) {
        if (queued) {
          IDBObjectStore.prototype.delete = remove;
          throw new DOMException("Storage unavailable", "InvalidStateError");
        }
        queued = true;
        return remove.call(this, key);
      };
    });
    p.once("dialog", (dialog) => dialog.accept());
    await $(".draftTools")
      .getByRole("button", { name: "Delete draft" })
      .click();
    await $(".draftTools .warn").waitFor();
    assert.deepEqual(await index(), history);
    await $(".versionRow button[aria-expanded]").click();
    await $(".versionPreview img").evaluate((el) => el.decode());
    // With image storage unavailable, undoing a failed insertion should
    // immediately bring text-only autosave back, including on a blank note.
    await p.reload();
    if (url.startsWith("http"))
      await p.getByRole("button", { name: "New note", exact: true }).click();
    await p.evaluate(() => {
      IDBDatabase.prototype.transaction = () => {
        throw new DOMException("Unavailable", "InvalidStateError");
      };
    });
    for (const body of ["", "Saved text"]) {
      if (body) {
        await editor.fill(body);
        await saved();
      }
      await $(
        '.writer input[accept="image/png,image/jpeg,image/webp"]',
      ).setInputFiles({
        name: "photo.png",
        mimeType: "image/png",
        buffer: png,
      });
      await $(".draftTools .warn").waitFor();
      await p.getByRole("button", { name: "Undo", exact: true }).click();
      assert.equal(await editor.inputValue(), body);
      await $(".draftTools .warn").waitFor({ state: "detached" });
      await editor.fill(body + " continued");
      await saved();
      assert.ok(
        (await index()).some(
          (raw) => JSON.parse(raw).text === body + " continued",
        ),
      );
    }
    console.log(
      new URL(url).protocol,
      "Autosave rollback, image recovery, latest selection, version protection and image round trip passed",
    );
  } finally {
    await p.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.DOCUMIND_TEST_BROWSER || "chrome",
  });
  try {
    await check(
      browser,
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
    );
    if (process.argv.includes("--offline"))
      await check(
        browser,
        pathToFileURL(process.cwd() + "/release/DocuMind-Notes.html").href,
      );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
