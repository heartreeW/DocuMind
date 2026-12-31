// Run after npm run notes, npm run build and starting a local server.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const { zipSync, unzipSync, strToU8 } = require("fflate");

(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    for (const base of [
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
      pathToFileURL(process.cwd() + "/release/DocuMind-Notes.html").href,
    ]) {
      const p = await b.newPage({ viewport: { width: 1280, height: 960 } });
      p.setDefaultTimeout(6500);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      const $ = (s) => p.locator(s),
        btn = (name) => p.getByRole("button", { name, exact: true });
      await p.goto(base);
      await $(".language").selectOption("0");
      const source = $('textarea[aria-label="Markdown"]');
      if (base.startsWith("http")) await btn("新建笔记").click();
      await source.fill("# 日程\n\n- [ ] 周六见");
      const png = await $(".read li").screenshot();
      await p.reload();
      const md =
        "# 周末 🏕️\n\n**同名**，再说一次 **同名**。\n\n[官网](https://example.org/) 和 `a | b`\n\n| 城市 | 时间 |\n| :--- | ---: |\n| Lyon | 09:30 |\n| Paris |   |\n\n- [ ] 任务\n- [ ] 任务\n\n![图](assets/1.png)\n";
      const bundle = zipSync(
        { "行程.md": strToU8(md), "assets/1.png": png },
        { level: 0 },
      );
      await $("input[type=file]")
        .first()
        .setInputFiles({
          name: "行程.zip",
          mimeType: "application/zip",
          buffer: Buffer.from(bundle),
        });
      await $(".inlinePic img").evaluate((img) => img.decode());
      const view = () => btn("直接编辑").click(),
        split = () => btn("双栏编辑").click();
      await view();
      assert.equal(await $("code .visualText").count(), 0);
      await $("h1 .visualText").fill("日程 🏕️");
      await $("strong .visualText").last().fill("新内容");
      await $("td .visualText").last().fill("10:20 | 11:45");
      await $("li input").last().click();
      const expected = md
        .replace("周末", "日程")
        .replace("**同名**。", "**新内容**。")
        .replace("Paris |   |", "Paris | 10:20 \\| 11:45 |")
        .replace("[ ] 任务\n\n", "[x] 任务\n\n");
      await split();
      assert.equal(await source.inputValue(), expected);
      await view();
      await $("td .visualText").last().fill("bad edit");
      await p.keyboard.press("Escape");
      await split();
      assert.equal(await source.inputValue(), expected);
      await view();
      await btn("添加行").click();
      await $("tbody tr").nth(2).locator(".visualText").first().fill("東京");
      await btn("添加列").click();
      await $("th .visualText").nth(2).fill("备注");
      await $("td .visualText").last().fill("ＡＢＣ");
      await btn("撤销").click();
      assert.equal(await $("td .visualText").last().textContent(), "");
      await btn("重做").click();
      assert.equal(await $("td .visualText").last().textContent(), "ＡＢＣ");
      await $(".newBlock").fill("À bientôt");
      await p.keyboard.press("Enter");
      await $(".appendTools button").nth(1).click();
      await $(".newBlock").fill("終わり");
      await split();
      const saved = await source.inputValue();
      assert.ok(saved.endsWith("À bientôt\n\n## 終わり"), saved);
      assert.ok(saved.includes("| :--- | ---: | --- |"));
      assert.ok(saved.includes("| 東京 |   | ＡＢＣ |"));
      await $(".draftTools small").filter({ hasText: "草稿已保存" }).waitFor();
      await p.reload();
      await $(".draftShelf summary").click();
      const query = $('.shelfFilters input[type="search"]');
      await query.fill("東京 abc");
      assert.equal(await $(".draftRow").count(), 1);
      assert.equal(await btn("清空全部草稿").count(), 0);
      await btn("添加星标 行程").click();
      await query.fill("no match");
      await p.getByText("没有匹配的草稿").waitFor();
      await btn("清除筛选").click();
      assert.equal(await $(".draftRow").count(), 2);
      await btn("只看星标").click();
      assert.equal(await $(".draftRow").count(), 1);
      await $(".draftRow button").first().click();
      await $(".inlinePic img").evaluate((img) => img.decode());
      assert.equal(await source.inputValue(), saved);
      await view();
      await $("h1 .visualText").fill("调整后 🏕️");
      const [dl] = await Promise.all([
        p.waitForEvent("download"),
        btn("下载图文包").click(),
      ]);
      const out = unzipSync(fs.readFileSync(await dl.path()));
      assert.equal(
        Buffer.from(out["行程.md"]).toString(),
        saved.replace("日程", "调整后"),
      );
      assert.deepEqual(Buffer.from(out["assets/1.png"]), png);
      await p.reload();
      await $(".draftShelf summary").click();
      assert.equal(await $(".draftRow strong").first().innerText(), "行程");
      await btn("取消星标 行程").click();
      await btn("只看星标").click();
      assert.equal(await $(".draftRow").count(), 0);
      await btn("清除筛选").click();
      await $(".draftRow button").first().click();
      await $(".inlinePic img").evaluate((img) => img.decode());
      await view();
      await btn("添加表格").click();
      await $(".noteTable")
        .last()
        .locator("th .visualText")
        .nth(2)
        .fill("注释");
      await split();
      assert.ok((await source.inputValue()).includes("|   |   | 注释 |"));
      const beforePaste = await source.inputValue();
      await view();
      let ocrCount = 0;
      p.on("request", (r) => {
        if (r.url().endsWith("/api/note-ocr")) ocrCount++;
      });
      await $(".newBlock").fill("贴一张图");
      await $(".newBlock").evaluate((target, b64) => {
        const data = new DataTransfer();
        data.items.add(
          new File(
            [Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))],
            "note.png",
            { type: "image/png" },
          ),
        );
        target.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, png.toString("base64"));
      await $(".inlinePic img")
        .nth(1)
        .evaluate((img) => img.decode());
      await btn("撤销").click();
      assert.equal(await $(".inlinePic img").count(), 1);
      await btn("重做").click();
      await $(".inlinePic img")
        .nth(1)
        .evaluate((img) => img.decode());
      await split();
      const pasted = await source.inputValue();
      assert.ok(pasted.startsWith(beforePaste));
      assert.match(pasted, /贴一张图\n\n!\[\]\(assets\/paste-[a-f0-9]+\.png\)/);
      await $(".draftTools small").filter({ hasText: "草稿已保存" }).waitFor();
      await p.reload();
      await $(".draftShelf summary").click();
      await $(".draftRow button").first().click();
      await $(".inlinePic img")
        .nth(1)
        .evaluate((img) => img.decode());
      assert.equal(await source.inputValue(), pasted);
      assert.equal(ocrCount, 0);
      await p.setViewportSize({ width: 375, height: 820 });
      await view();
      for (const i of [0, 1, 2, 3, 4, 5, 6]) {
        await $(".language").selectOption(String(i));
        assert.equal(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          true,
          "mobile overflow: " + i,
        );
      }
      // Emulate a text-only save in a different tab during removal.
      await p.reload();
      await $(".language").selectOption("0");
      await $(".draftShelf summary").click();
      await p.evaluate(() => {
        const remove = IDBObjectStore.prototype.delete;
        IDBObjectStore.prototype.delete = function (key) {
          IDBObjectStore.prototype.delete = remove;
          const row = JSON.parse(localStorage.getItem(key));
          row.text += "\n\nOther tab";
          row.revision = crypto.randomUUID();
          localStorage.setItem(key, JSON.stringify(row));
          return remove.call(this, key);
        };
      });
      p.once("dialog", (d) => d.accept());
      await $(".draftRow").first().locator("button").last().click();
      await $(".draftShelf .warn")
        .filter({ hasText: "草稿已在其他页面更改" })
        .waitFor();
      await $(".draftRow button").first().click();
      await $(".inlinePic img")
        .nth(1)
        .evaluate((img) => img.decode());
      assert.equal(await source.inputValue(), pasted + "\n\nOther tab");
      assert.deepEqual(errors, []);
      console.log(
        "Visual editing, history, image ZIP, filtered drafts, 7 mobile locales passed",
        base.split(":")[0],
      );
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
