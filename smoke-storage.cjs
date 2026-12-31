const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  { pathToFileURL } = require("node:url"),
  { unzipSync, zipSync, strToU8 } = require("fflate");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const web = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/";
    const offline = pathToFileURL(
      process.cwd() + "/release/DocuMind-Notes.html",
    ).href;
    let previous;
    for (const url of [web, offline]) {
      const p = await browser.newPage({
        viewport: { width: 1200, height: 950 },
      });
      p.setDefaultTimeout(8000);
      const errs = [];
      p.on("pageerror", (e) => errs.push(e.message));
      p.on("dialog", (d) => d.accept());
      const $ = (s) => p.locator(s),
        btn = (name) => p.getByRole("button", { name, exact: true }),
        area = $('textarea[aria-label="Markdown"]');
      const pick = async (name, buffer, which = "input[type=file]") =>
        $(which)
          .first()
          .setInputFiles({
            name,
            mimeType: "application/octet-stream",
            buffer: Buffer.from(buffer),
          });
      const drafts = () =>
        p.evaluate(() =>
          Object.keys(localStorage)
            .filter((k) => k.startsWith("documind.draft.v1."))
            .sort()
            .map((key) => ({ key, ...JSON.parse(localStorage.getItem(key)) })),
        );
      const saved = () =>
        $(".draftTools small").filter({ hasText: "草稿已保存" }).waitFor();
      const read = async (button) => {
        const [dl] = await Promise.all([
          p.waitForEvent("download"),
          button.click(),
        ]);
        return fs.readFileSync(await dl.path());
      };
      const zip = (files) => zipSync(files, { level: 0 });
      // Inject just the picker in place of an OS prompt. Use real file handles
      // under this test context's disposable origin-private storage.
      if (url === web)
        await p.addInitScript(() => {
          window.showDirectoryPicker = async ({ mode }) => {
            const root = await navigator.storage.getDirectory();
            if (mode === "readwrite") return root;
            for await (const dir of root.values())
              if (dir.kind === "directory") return dir;
            throw Error("No note");
          };
        });
      await p.goto(url);
      await $(".language").selectOption("0");
      const md = "a".repeat(1048577);
      await pick("large.md", md);
      await $(".previewNotice").waitFor();
      assert.ok((await read(btn("下载 MD"))).toString() === md);
      await p.reload();
      if (url === web) await btn("新建笔记").click();
      await area.fill("# Day one");
      await saved();
      const png = await $(".read h1").screenshot();
      await p.reload();
      const files = {};
      for (let i = 1; i <= 401; i++) files["assets/" + i + ".png"] = png;
      const text = Object.keys(files)
        .map((n) => "![](" + n + ")")
        .join("\n\n");
      await pick("many.zip", zip({ ...files, "many.md": strToU8(text) }));
      await $(".inlinePic img")
        .nth(400)
        .evaluate((el) => el.decode());
      const many = unzipSync(await read(btn("下载图文包")));
      assert.equal(Object.keys(many).length, 402);
      assert.deepEqual(Buffer.from(many["assets/401.png"]), png);
      console.log(url.split(":")[0], "large MD and 401 images passed");
      await p.reload();
      await pick(
        "demo.zip",
        zip({ "demo.md": strToU8("![图](assets/1.png)"), "assets/1.png": png }),
      );
      await $(".inlinePic img").evaluate((el) => el.decode());
      const note = "# Weekend\n\n![图](assets/1.png)";
      await area.fill(note);
      await saved();
      if (url === web) {
        await btn("另存到文件夹").click();
        await $(".folderResult").waitFor();
        await btn("另存到文件夹").click();
        await $(".folderResult").waitFor();
        assert.equal(
          await p.evaluate(async () => {
            let n = 0;
            for await (const entry of (
              await navigator.storage.getDirectory()
            ).values())
              n++;
            return n;
          }),
          2,
        );
        await p.reload();
        await btn("打开笔记文件夹").click();
        await $(".inlinePic img").evaluate((el) => el.decode());
        assert.equal(await area.inputValue(), note);
        console.log("Folder copies verified with origin-private file handles.");
      }
      await p.reload();
      await $(".draftShelf summary").click();
      await $(".draftRow .favorite").first().click();
      const backup = await read(btn("备份当前列表 (2)"));
      const archive = unzipSync(backup);
      assert.deepEqual(Buffer.from(archive["notes/0001/assets/1.png"]), png);
      assert.equal(Buffer.from(archive["notes/0001/note.md"]).toString(), note);
      await $(".shelfFilters input").fill("weekend");
      const subset = unzipSync(await read(btn("备份当前列表 (1)")));
      assert.equal(
        JSON.parse(Buffer.from(subset["DocuMind.json"])).notes.length,
        1,
      );
      const restore = (buffer) => pick("backup.zip", buffer, ".backupInput");
      archive["notes/0002/note.md"] = strToU8("edited");
      await restore(zip(archive));
      await $(".transferResult").filter({ hasText: "无法验证" }).waitFor();
      const before = await drafts();
      assert.equal(before.length, 2);
      await p.evaluate(() => {
        const native = Storage.prototype.setItem;
        let n = 0;
        Storage.prototype.setItem = function (k, v) {
          if (k.startsWith("documind.draft.v1.") && ++n === 2) {
            Storage.prototype.setItem = native;
            throw new DOMException("full", "QuotaExceededError");
          }
          native.call(this, k, v);
        };
      });
      await restore(backup);
      await $(".transferResult").filter({ hasText: "恢复失败" }).waitFor();
      assert.deepEqual(await drafts(), before);
      assert.equal(
        await p.evaluate(
          () =>
            new Promise((resolve) => {
              const req = indexedDB.open("documind-notes");
              req.onsuccess = () => {
                const c = req.result
                  .transaction("pictures")
                  .objectStore("pictures")
                  .count();
                c.onsuccess = () => resolve(c.result);
              };
            }),
        ),
        1,
      );
      await btn("清除筛选").click();
      await btn("清空全部草稿").click();
      await p.waitForFunction(
        () =>
          !Object.keys(localStorage).some((k) =>
            k.startsWith("documind.draft.v1."),
          ),
      );
      await restore(previous || backup);
      await $(".transferResult").filter({ hasText: "已恢复 2" }).waitFor();
      const after = await drafts();
      assert.equal(after.length, 2);
      assert.ok(after.some((x) => x.starred && x.text === note));
      await $(".draftRow button").first().click();
      await $(".inlinePic img").evaluate((el) => el.decode());
      assert.equal(await area.inputValue(), note);
      const active = unzipSync(await read(btn("下载图文包")));
      // When testing file: the imported backup originated in the web app.
      assert.deepEqual(
        Buffer.from(active["assets/1.png"]),
        Buffer.from(unzipSync(previous || backup)["notes/0001/assets/1.png"]),
      );
      assert.deepEqual(errs, []);
      previous = backup;
      console.log(
        url.split(":")[0],
        "backup, filters, corruption detection, quota rollback, restoration passed",
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
