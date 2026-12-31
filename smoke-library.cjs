// Run after building both editors and starting the local server.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const { zipSync, unzipSync, strToU8 } = require("fflate");

async function check(browser, url) {
  const context = await browser.newContext();
  const p = await context.newPage();
  p.setDefaultTimeout(7000);
  const web = url.startsWith("http");
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) =>
    d.type() === "prompt" ? d.accept("旅行") : d.accept(),
  );
  const $ = (s) => p.locator(s);
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const area = $('textarea[aria-label="Markdown"]');
  const saved = () =>
    $(".draftTools small").filter({ hasText: "草稿已保存" }).waitFor();
  const drafts = () =>
    p.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith("documind.draft.v1."))
        .sort()
        .map((key) => ({ key, ...JSON.parse(localStorage.getItem(key)) })),
    );
  const blobs = () =>
    p.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("documind-notes");
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const keys = db
              .transaction("pictures")
              .objectStore("pictures")
              .getAllKeys();
            keys.onsuccess = () => resolve(keys.result);
            keys.onerror = () => reject(keys.error);
            db.close();
          };
        }),
    );
  const download = async (button) => {
    const [dl] = await Promise.all([
      p.waitForEvent("download"),
      button.click(),
    ]);
    return fs.readFileSync(await dl.path());
  };
  const shelf = async () => {
    await p.reload();
    await $(".draftShelf summary").click();
  };
  await p.goto(url);
  await $(".language").selectOption("0");
  if (web) await btn("新建笔记").click();
  await $(".quickActions input").fill("计划");
  await area.fill("# 周五\n\n老内容");
  await saved();
  const png = await $(".read h1").screenshot();
  await p.reload();
  const orig = "## 行程\n\n![图](assets/1.png)";
  const v1 = orig + "\n\n第一版\n\n- [ ] 待确认";
  await $("input[type=file]")
    .first()
    .setInputFiles({
      name: "计划.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(
        zipSync(
          { "计划.md": strToU8(orig), "assets/1.png": png },
          { level: 0 },
        ),
      ),
    });
  await $(".inlinePic img").evaluate((el) => el.decode());
  await area.fill(v1);
  await saved();
  await $(".versions summary").click();
  const save = btn("保存当前版本");
  // An IndexedDB request can succeed but its containing transaction can
  // still abort. Simulate the abort after the metadata write.
  const before = await drafts();
  const keysBefore = await blobs();
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, k) {
      if (!String(k).includes("/version/")) return put.call(this, data, k);
      IDBObjectStore.prototype.put = put;
      const tx = this.transaction,
        write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        write.call(this, key, value);
        if (key.startsWith("documind.draft.v1.")) {
          Storage.prototype.setItem = write;
          tx.abort();
        }
      };
      return put.call(this, data, k);
    };
  });
  await save.click();
  await $(".versions .warn").waitFor();
  assert.deepEqual(await blobs(), keysBefore);
  assert.deepEqual(
    await drafts(),
    before,
    "An aborted save must leave no version entry",
  );
  await save.click();
  await $(".versionRow").first().waitFor();
  await area.fill("新版文字");
  await saved();
  await shelf();
  assert.deepEqual(await $(".draftRow strong").allTextContents(), [
    "计划",
    "计划",
  ]);
  const row = $(".draftRow").filter({ hasText: "新版文字" });
  await row.locator(".groupPicker select").selectOption("new");
  await $(".groupFilter").selectOption("c:旅行");
  await $(".orderFilter").selectOption("name");
  assert.equal(await $(".draftRow").count(), 1);
  await $(".shelfFilters input").fill("旅行 新版");
  assert.equal(await row.count(), 1);
  await p.setViewportSize({ width: 375, height: 800 });
  for (let i = 6; i >= 0; i--) {
    await $(".language").selectOption(String(i));
    const date = await $(".draftRow button:first-child > small").innerText();
    const format = await p.evaluate(
      (time) =>
        new Intl.DateTimeFormat(document.documentElement.lang, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(time),
      (await drafts()).find((d) => d.text === "新版文字").time,
    );
    assert.equal(date.replace(/\s/g, " "), format.replace(/\s/g, " "));
    assert.ok(
      await $(".draftShelf").evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
      "draft list overflow " + i,
    );
  }
  await row.locator("button").first().click();
  await $(".versions summary").click();
  await $(".versionRow").waitFor();
  assert.ok(
    await $(".versions").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await $(".versionRow button[aria-expanded]").click();
  await $(".versionPreview img").evaluate((el) => el.decode());
  assert.equal(await $(".versionPreview input").isDisabled(), true);
  assert.equal(await $(".versionPreview button").count(), 0);
  assert.equal(await area.inputValue(), "新版文字");
  assert.ok(
    await $(".versions").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await $(".versionRow button[aria-expanded]").click();
  await $(".versionPreview").waitFor({ state: "detached" });
  const out = unzipSync(await download(btn("下载此版本")));
  assert.equal(Buffer.from(out["计划.md"]).toString(), v1);
  assert.deepEqual(Buffer.from(out["assets/1.png"]), png);
  await btn("恢复为副本").click();
  await $(".inlinePic img").evaluate((el) => el.decode());
  assert.equal(await area.inputValue(), v1);
  const list = await drafts();
  const original = list.find((d) => d.text === "新版文字");
  const copy = list.find((d) => d.text === v1);
  assert.equal(list.length, 3);
  assert.equal(copy.category, "旅行");
  assert.equal(copy.versions, undefined);
  assert.equal(original.versions.length, 1);
  await p.setViewportSize({ width: 1200, height: 960 });
  await shelf();
  await $(".groupFilter").selectOption("c:旅行");
  const bundle = await download(btn("备份当前列表 (2)"));
  // A new profile has no <details> until the first restore renders its rows.
  const fresh = await browser.newPage();
  fresh.setDefaultTimeout(10000);
  fresh.on("dialog", (dialog) => dialog.accept());
  fresh.on("pageerror", (e) => errors.push(e.message));
  await fresh.goto(url);
  await fresh.locator(".backupInput").waitFor({ state: "attached" });
  assert.equal(await fresh.locator(".draftShelf details").count(), 0);
  await fresh.locator(".backupInput").setInputFiles({
    name: "backup.zip",
    mimeType: "application/zip",
    buffer: bundle,
  });
  const restored = fresh.locator(".draftShelf details[open] .draftRow");
  await restored.nth(1).waitFor();
  assert.equal(await restored.count(), 2);
  await fresh.locator(".draftShelf summary").click();
  await fresh.locator(".draftShelf details:not([open])").waitFor();
  await fresh.close();
  const entries = unzipSync(bundle);
  const manifest = JSON.parse(Buffer.from(entries["DocuMind.json"]).toString());
  assert.equal(manifest.notes.length, 2);
  assert.ok(manifest.notes.every((d) => d.category === "旅行" && !d.versions));
  assert.equal(Object.keys(entries).length, 4);
  const versionPath = original.key + "/version/" + original.versions[0].id;
  assert.ok((await blobs()).includes(versionPath));
  await p.evaluate(() => {
    const del = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (k) {
      IDBObjectStore.prototype.delete = del;
      const tx = this.transaction,
        remove = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (key) {
        remove.call(this, key);
        if (key.startsWith("documind.draft.v1.")) {
          Storage.prototype.removeItem = remove;
          tx.abort();
        }
      };
      return del.call(this, k);
    };
  });
  await row.locator("button").last().click();
  await $(".draftShelf .warn").waitFor();
  assert.deepEqual(
    await drafts(),
    list,
    "Interrupted deletion must preserve the draft index",
  );
  assert.ok((await blobs()).includes(versionPath));
  await row.locator("button").last().click();
  await p.waitForFunction((key) => !localStorage[key], original.key);
  assert.ok(!(await blobs()).includes(versionPath));
  assert.ok((await blobs()).includes(copy.key));
  await $(".backupInput").setInputFiles({
    name: "backup.zip",
    mimeType: "application/zip",
    buffer: bundle,
  });
  await $(".transferResult").filter({ hasText: "已恢复 2 篇" }).waitFor();
  assert.equal((await drafts()).filter((d) => d.category === "旅行").length, 3);
  // An open editor keeps metadata changes, but a stale text edit forks
  // without sharing the version list or images of the other draft.
  const other = await p.context().newPage();
  other.on("pageerror", (e) => errors.push(e.message));
  other.setDefaultTimeout(6500);
  await other.goto(url);
  await other.locator(".draftShelf summary").click();
  await other
    .locator(".draftRow")
    .filter({ hasText: "新版文字" })
    .locator("button")
    .first()
    .click();
  const stale = other.locator('textarea[aria-label="Markdown"]');
  await stale.waitFor();
  await row.locator(".favorite").click();
  await row.locator("button").first().click();
  await $(".versions summary").click();
  await p.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith("documind.draft.v1.")) {
        Storage.prototype.setItem = write;
        throw new DOMException("Out of space", "QuotaExceededError");
      }
      write.call(this, k, v);
    };
  });
  await save.click();
  await $(".versions .warn").waitFor();
  assert.ok(!(await blobs()).some((k) => k.includes("/version/")));
  for (let i = 0; i < 10; i++) {
    await area.fill("本页修改 " + i);
    await saved();
    await save.click();
    await $(".versionRow").nth(i).waitFor();
  }
  await save.click();
  await $(".versions .warn").filter({ hasText: "10" }).waitFor();
  assert.equal(
    (await blobs()).filter((k) => k.includes("/version/")).length,
    10,
  );
  await btn("删除此版本").first().click();
  await $(".versionRow").nth(9).waitFor({ state: "detached" });
  assert.equal(
    (await blobs()).filter((k) => k.includes("/version/")).length,
    9,
  );
  await stale.fill("另一个页面的内容");
  await other
    .locator(".draftTools small")
    .filter({ hasText: "另存新草稿" })
    .waitFor();
  const latest = await drafts();
  const fork = latest.find((d) => d.text === "另一个页面的内容");
  assert.equal(fork.category, "旅行");
  assert.equal(fork.starred, true);
  assert.equal(fork.versions, undefined);
  assert.equal(latest.find((d) => d.text === "本页修改 9").versions.length, 9);
  await other.close();
  assert.deepEqual(errors, []);
  await context.close();
  console.log(
    web ? "web" : "offline",
    "categories, same names, 7 mobile locales, image versions, restore, backup, rollback, version limit, deletion and stale tabs passed",
  );
}
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    await check(
      b,
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
    );
    await check(
      b,
      pathToFileURL(process.cwd() + "/release/DocuMind-Notes.html").href,
    );
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
