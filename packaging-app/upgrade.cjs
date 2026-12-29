// Run via check-upgrade.py. All profiles and notes belong to this isolated test.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { unzipSync } = require("fflate");

const [phase, folder, origin] = process.argv.slice(2);
const file = (name) => path.join(folder, name);
const plain =
  "# 旅行清单 🏔️\n\n- [ ] 支付 123.45 元\n\n| A | B |\n|---|---|\n| 東京 | été |";
const title = "Beta image 旅行";
const update = "\n\n## 追加记录\n\n- [x] 复核完成";
async function check() {
  const context = await chromium.launchPersistentContext(
    file(phase === "restore" ? "fresh" : "original"),
    {
      channel: "chrome",
      viewport: { width: 1280, height: 950 },
      acceptDownloads: true,
    },
  );
  try {
    const p = context.pages()[0];
    p.setDefaultTimeout(15000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    const $ = (selector) => p.locator(selector);
    const button = (name) => p.getByRole("button", { name, exact: true });
    const area = $('textarea[aria-label="Markdown"]');
    const saved = () =>
      $(".draftTools small").filter({ hasText: "草稿已保存" }).waitFor();
    const download = async (name) => {
      const [item] = await Promise.all([
        p.waitForEvent("download"),
        button(name).click(),
      ]);
      return fs.readFileSync(await item.path());
    };
    const open = async (text) => {
      if (!(await $(".draftShelf details[open]").count()))
        await $(".draftShelf summary").click();
      assert.equal(await $(".draftRow").count(), 2);
      await $(".draftRow")
        .filter({ hasText: text })
        .locator("button")
        .first()
        .click();
      await area.waitFor();
    };
    await p.goto(origin);
    await $(".language").waitFor();
    if (phase === "seed") {
      await $(".quickStart").waitFor();
      await $(".language").selectOption("0");
      await button("新建笔记").click();
      await $(".quickActions input").fill("Beta text");
      await area.fill(plain);
      await saved();
      const png = await $(".read table").screenshot();
      fs.writeFileSync(file("test.png"), png);
      await p.reload();
      await button("新建笔记").click();
      await $(".quickActions input").fill(title);
      await area.fill("# 图文草稿\n\n测试原图\n\n");
      await area.evaluate((el, encoded) => {
        el.setSelectionRange(el.value.length, el.value.length);
        const clip = new DataTransfer();
        clip.items.add(
          new File(
            [Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))],
            "test.png",
            { type: "image/png" },
          ),
        );
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: clip,
          }),
        );
      }, png.toString("base64"));
      await $(".inlinePic img").evaluate((el) => el.decode());
      await saved();
      const md = await area.inputValue();
      assert.match(md, /!\[.*?\]\(assets\/.*?\.png\)/);
      fs.writeFileSync(file("original.md"), md);
      await p.reload();
      await button("完整工作台").click();
      await $(".workspace").waitFor();
      console.log("Beta 1: two drafts, pasted PNG and full workspace saved.");
    } else {
      if (phase === "restore") {
        await $(".quickStart").waitFor();
        await $(".language").selectOption("0");
        assert.equal(await $(".draftRow").count(), 0);
        await $(".backupInput").setInputFiles(file("backup.zip"));
        await $(".transferResult").filter({ hasText: "已恢复 2" }).waitFor();
        await $(".draftShelf details[open]").waitFor();
      } else {
        await (
          phase === "upgrade" ? $(".workspace") : $(".quickStart")
        ).waitFor();
        assert.equal(await $(".language").inputValue(), "0");
        if (phase === "upgrade") await button("简易模式").click();
      }
      await open("Beta text");
      assert.equal(await area.inputValue(), plain);
      await p.reload();
      await open(title);
      const expected =
        fs.readFileSync(file("original.md"), "utf8") +
        (phase === "upgrade" ? "" : update);
      assert.equal(await area.inputValue(), expected);
      await $(".inlinePic img").evaluate((el) => el.decode());
      const zip = unzipSync(await download("下载图文包"));
      const mdPaths = Object.keys(zip).filter((x) => x.endsWith(".md"));
      assert.equal(mdPaths.length, 1);
      assert.equal(Buffer.from(zip[mdPaths[0]]).toString("utf8"), expected);
      const pic = expected.match(/\]\((assets\/[^)]+)\)/)[1];
      assert.deepEqual(
        Buffer.from(zip[pic]),
        fs.readFileSync(file("test.png")),
      );
      if (phase === "upgrade") {
        await area.fill(expected + update);
        await saved();
      } else if (phase === "restart") {
        await p.reload();
        await $(".draftShelf summary").click();
        fs.writeFileSync(
          file("backup.zip"),
          await download("备份当前列表 (2)"),
        );
      }
      console.log(phase + ": both notes, Markdown and original PNG matched.");
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
