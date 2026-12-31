const { chromium } = require("playwright-core"),
  a = require("node:assert/strict"),
  { pathToFileURL } = require("node:url");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const web = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
      file = pathToFileURL(process.cwd() + "/release/DocuMind-Notes.html").href;
    for (const base of [web, file]) {
      const c = await b.newContext({ viewport: { width: 1280, height: 970 } });
      const p = await c.newPage();
      p.setDefaultTimeout(9000);
      const err = [];
      p.on("pageerror", (e) => err.push(e.message));
      p.on("dialog", (d) => d.accept());
      const $ = (s) => p.locator(s),
        btn = (s) => p.getByRole("button", { name: s, exact: true }),
        area = $('textarea[aria-label="Markdown"]'),
        all = () =>
          p.evaluate(() =>
            Object.keys(localStorage).filter((k) =>
              k.startsWith("documind.draft.v1."),
            ),
          );
      await p.goto(base);
      if (base === web) {
        await $(".quickStart").waitFor();
        await btn("Full workspace").click();
        await p.reload();
        await $(".workspace").waitFor();
        await p.evaluate(() => {
          localStorage.removeItem("documind.workspace");
          localStorage.setItem("documind.lang", "zh-CN");
        });
        await p.reload();
        await $(".workspace").waitFor();
        await btn("简易模式").click();
        await p.reload();
        await $(".quickStart").waitFor();
        console.log("new & legacy preferences OK");
      }
      const zh = () => $(".language").selectOption("0");
      await zh();
      const write = async () => {
        if (base === web) await btn("新建笔记").click();
      };
      await write();
      await area.fill("# 周末清单\n\n- [ ] 苹果");
      await $(".draftTools small").filter({ hasText: "草稿已保存" }).waitFor();
      a.equal((await all()).length, 1);
      await p.reload();
      await zh();
      async function restore(q) {
        await q.locator(".draftShelf summary").click();
        await q.locator(".draftRow button").first().click();
      }
      await restore(p);
      a.equal(await area.inputValue(), "# 周末清单\n\n- [ ] 苹果");
      await $(".read li input[type=checkbox]").click();
      a.ok((await area.inputValue()).includes("- [x] 苹果"));
      await area.fill("日期\t内容\n周一\tA|B");
      await btn("转成表格").click();
      await $(".read table").waitFor();
      a.equal(await $(".read td").nth(1).innerText(), "A|B");
      const png = await $(".read table").screenshot();
      let calls = 0;
      await p.route("**/api/note-ocr", async (r) => {
        calls++;
        await r.fulfill({ json: { text: "A1 sample" } });
      });
      await area.evaluate((el, encoded) => {
        el.setSelectionRange(el.value.length, el.value.length);
        const clip = new DataTransfer();
        clip.items.add(
          new File(
            [Uint8Array.from(atob(encoded), (x) => x.charCodeAt(0))],
            "sample.png",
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
      await $(".draftTools small").filter({ hasText: "草稿已保存" }).waitFor();
      await p.reload();
      await restore(p);
      await $(".inlinePic img").evaluate((el) => el.decode());
      a.equal(calls, 0);
      if (base === web) {
        await btn("识别文字").click();
        await $(".ocrResult textarea").fill("AI sample");
        await btn("插入到图片下方").click();
        a.equal(calls, 1);
        a.match(await area.inputValue(), /AI sample/);
      }
      const [fileEvent] = await Promise.all([
        p.waitForEvent("download"),
        btn("下载图文包").click(),
      ]);
      const files = require("fflate").unzipSync(
        require("node:fs").readFileSync(await fileEvent.path()),
      );
      const imagePath = Object.keys(files).find((n) => n.startsWith("assets/"));
      a.deepEqual(Buffer.from(files[imagePath]), png);
      const source = Object.keys(files).find((n) => n.endsWith(".md"));
      a.equal(Buffer.from(files[source]).toString(), await area.inputValue());
      // Confirm a fresh editor can open the ZIP without relying on the draft.
      const other = await b.newPage();
      await other.goto(base);
      await other
        .locator("input[type=file]")
        .first()
        .setInputFiles({
          name: "笔记.zip",
          mimeType: "application/zip",
          buffer: require("node:fs").readFileSync(await fileEvent.path()),
        });
      await other
        .locator(".inlinePic img")
        .evaluate((el) => el.decode(), undefined, { timeout: 5000 });
      a.equal(
        await other.locator("textarea").inputValue(),
        await area.inputValue(),
      );
      await other.close();
      const p2 = await c.newPage();
      await p2.goto(base);
      await restore(p2);
      await p2
        .locator(".inlinePic img")
        .evaluate((el) => el.decode(), undefined, { timeout: 6000 });
      await area.fill("第一份");
      await p2.locator("textarea").fill("第二份");
      a.equal((await all()).length, 2);
      await p2.close();
      await p.reload();
      await zh();
      await $(".draftShelf summary").click();
      await btn("清空全部草稿").click();
      await p.waitForFunction(
        () =>
          !Object.keys(localStorage).some((k) =>
            k.startsWith("documind.draft.v1."),
          ),
      );
      a.equal((await all()).length, 0);
      await write();
      await $(".draftTools input[type=checkbox]").uncheck();
      await area.fill("临时内容");
      a.equal((await all()).length, 0);
      await $(".draftTools input[type=checkbox]").check();
      a.equal((await all()).length, 1);
      await $(".draftTools button").click();
      a.equal((await all()).length, 0);
      a.equal(await area.inputValue(), "临时内容");
      await p.evaluate(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (k.startsWith("documind.draft.v1.")) throw Error("full");
          return original.call(this, k, v);
        };
      });
      await area.fill("需要下载");
      await $(".draftTools .warn").waitFor();
      a.deepEqual(err, []);
      console.log("Draft tests passed", base === web ? "web" : "offline");
      await c.close();
    }
    const locked = await b.newPage();
    await locked.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw Error("disabled");
        },
      });
    });
    await locked.goto(web);
    await locked.getByRole("button", { name: "New note", exact: true }).click();
    await locked.locator("textarea").fill("Offline note");
    await locked.locator(".draftTools .warn").waitFor({ timeout: 5000 });
    console.log("Storage disabled fallback OK");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
