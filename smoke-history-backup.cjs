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
  await save.click();
  await $(".versionRow").first().waitFor();
  await area.fill("第二版");
  await saved();
  await save.click();
  await $(".versionRow").nth(1).waitFor();
  await area.fill("新版文字");
  await saved();
  await shelf();
  const before = await drafts();
  const oldKeys = await blobs();
  const only = unzipSync(await download(btn("备份当前列表 (2)")));
  assert.equal(
    JSON.parse(Buffer.from(only["DocuMind.json"]).toString()).format,
    "DocuMind-drafts-v1",
  );
  assert.equal(Object.keys(only).length, 3);
  await p.setViewportSize({ width: 375, height: 820 });
  const words = require("./languages.json");
  for (let i = 6; i >= 0; i--) {
    await $(".language").selectOption(String(i));
    await btn(words.backupWithHistory[i] + " (2)").waitFor();
    assert(
      await $(".backupRow").evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
    );
  }
  const full = await download(btn("连同历史版本备份 (2)"));
  const all = unzipSync(full);
  const info = JSON.parse(Buffer.from(all["DocuMind.json"]).toString());
  assert.equal(info.format, "DocuMind-drafts-v2");
  const pic = Object.keys(all).find((k) =>
    k.endsWith("/versions/02/assets/1.png"),
  );
  assert.deepEqual(Buffer.from(all[pic]), png);
  const restore = async (buffer) =>
    $(".backupInput").setInputFiles({
      name: "history.zip",
      mimeType: "application/zip",
      buffer,
    });
  await restore(
    Buffer.from(zipSync({ ...all, [pic]: strToU8("damaged") }, { level: 0 })),
  );
  await $(".transferResult.warn").filter({ hasText: "无法验证备份" }).waitFor();
  assert.deepEqual(await drafts(), before);
  assert.deepEqual(await blobs(), oldKeys);
  // The first draft index and all snapshots have been staged when the second write fails.
  await p.evaluate(() => {
    let calls = 0;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith("documind.draft.v1.") && ++calls === 2) {
        Storage.prototype.setItem = set;
        throw new DOMException("quota", "QuotaExceededError");
      }
      return set.call(this, k, v);
    };
  });
  await restore(full);
  await $(".transferResult.warn").filter({ hasText: "恢复失败" }).waitFor();
  assert.deepEqual(await drafts(), before);
  assert.deepEqual(await blobs(), oldKeys);
  await restore(full);
  await $(".transferResult").filter({ hasText: "已恢复 2 篇" }).waitFor();
  const copies = (await drafts()).filter(
    (d) => !before.some((b) => b.key === d.key),
  );
  assert.equal(copies.length, 2);
  const newer = copies.find((d) => d.text === "新版文字");
  assert.equal(newer.versions.length, 2);
  assert.notEqual(
    newer.versions[0].id,
    before.find((d) => d.versions)?.versions[0].id,
  );
  assert.equal((await blobs()).length, oldKeys.length + 2);
  // Remove the old pair so the editor can only preview the newly imported notes.
  await p.evaluate(
    (keys) => keys.forEach((k) => localStorage.removeItem(k)),
    before.map((d) => d.key),
  );
  await shelf();
  await $(".draftRow")
    .filter({ hasText: "新版文字" })
    .locator("button")
    .first()
    .click();
  await $(".versions summary").click();
  await $(".versionRow button[aria-expanded]").nth(1).click();
  await $(".versionPreview img").evaluate((i) => i.decode());
  await btn("恢复为副本").nth(1).click();
  await $(".inlinePic img").evaluate((i) => i.decode());
  assert.equal(await area.inputValue(), v1);
  assert.deepEqual(errors, []);
  console.log(
    web ? "web" : "offline",
    "history v1/v2, 7 locales, damaged picture, rollback and restored version images passed",
  );
  await context.close();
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
