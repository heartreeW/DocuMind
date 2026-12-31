// Run after npm run build, npm run notes and starting a local test server.
const { chromium } = require("playwright-core");
const { unzipSync } = require("fflate");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const base of [
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
      pathToFileURL(process.cwd() + "/release/DocuMind-Notes.html").href,
    ]) {
      const p = await browser.newPage();
      p.setDefaultTimeout(8000);
      const errors = [],
        external = [];
      p.on("pageerror", (err) => errors.push(err.message));
      p.on("request", (req) => {
        if (req.url().includes("example.invalid")) external.push(req.url());
      });
      const $ = (s) => p.locator(s),
        btn = (name) => p.getByRole("button", { name, exact: true });
      await p.goto(base);
      await $(".language").selectOption("1");
      if (base.startsWith("http")) await btn("New note").click();
      const source = $('textarea[aria-label="Markdown"]');
      const md =
        "# List & table\n\n| Date | Sign |\n| :--- | ---: |\n| 2026 | a \\| b |\n| 2027 | 4,332.50 |\n\n- [x] **Done**\n\n![alt](https://example.invalid/tracker)\n\n<script>alert(1)</script>";
      await source.fill(md);
      const visual = () => btn("Visual editor").click(),
        split = () => btn("Split view").click();
      await visual();
      const row = (i) => $("tbody tr").nth(i).locator(".visualText");
      await row(0).first().click();
      await btn("Insert row below").click();
      await row(1).first().fill("新增");
      await btn("Insert column right").click();
      await $("th .visualText").nth(1).fill("New");
      await row(1).nth(1).fill("3|4");
      await split();
      const changed = await source.inputValue();
      assert.match(changed, /\| 新增 \| 3\\\|4 \|   \|/);
      assert(changed.includes("| :--- | --- | ---: |"));
      await visual();
      await row(1).nth(1).click();
      p.once("dialog", (d) => d.dismiss());
      await btn("Delete selected row").click();
      assert.equal(await $("tbody tr").count(), 3);
      p.once("dialog", (d) => d.accept());
      await btn("Delete selected row").click();
      await $("th .visualText").nth(1).click();
      assert(await btn("Delete selected row").isDisabled());
      p.once("dialog", (d) => d.accept());
      await btn("Delete selected column").click();
      await split();
      assert.equal(await source.inputValue(), md);
      await visual();
      await btn("Append Numbered list").click();
      await $(".newBlock").fill("Uno");
      await p.keyboard.press("Enter");
      await $(".newBlock").fill("Dos");
      await split();
      assert(
        (await source.inputValue()).endsWith("1. Uno\n2. Dos"),
        await source.inputValue(),
      );
      const png = await $(".read table").screenshot();
      const choose = p.waitForEvent("filechooser");
      await btn("Insert image").click();
      await (
        await choose
      ).setFiles({ name: "shot.png", mimeType: "image/png", buffer: png });
      await $(".inlinePic img").evaluate((img) => img.decode());
      await visual();
      p.once("dialog", (d) => d.accept("My [image]"));
      await btn("Edit image alt text").click();
      assert.equal(await $(".inlinePic img").getAttribute("alt"), "My [image]");
      p.once("dialog", (d) => d.accept());
      await btn("Remove image").click();
      assert.equal(await $(".inlinePic img").count(), 0);
      await $(".noteHistory button").nth(1).click();
      await $(".inlinePic img").evaluate((img) => img.decode());
      const save = async (fmt) => {
        const [file] = await Promise.all([
          p.waitForEvent("download"),
          $(".exportFormats").selectOption(fmt),
        ]);
        assert(file.suggestedFilename().endsWith("." + fmt));
        return fs.readFileSync(await file.path());
      };
      const txt = (await save("txt")).toString();
      assert(txt.includes("List & table"));
      assert(!txt.includes("**"));
      assert(txt.includes("2027\t4,332.50"), txt);
      assert(txt.includes("2. Dos"));
      assert(txt.includes("<script>alert(1)</script>"));
      const html = (await save("html")).toString();
      assert(html.includes("data:image/png;base64,"));
      assert(html.includes("<table>"));
      assert(!html.includes("example.invalid"));
      assert(!html.includes("<script>"));
      assert(!html.includes("visualText"));
      const word = unzipSync(await save("docx"));
      assert.deepEqual(Buffer.from(word["word/media/1.png"]), png);
      const doc = Buffer.from(word["word/document.xml"]).toString();
      assert(doc.includes("<w:tbl>"));
      assert(doc.includes("List &amp; table"));
      assert(doc.includes("4,332.50"));
      assert(doc.includes("<w:drawing>"));
      assert(doc.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
      assert(doc.includes('<w:pStyle w:val="Heading1"/>'));
      for (const [key, bytes] of Object.entries(word)) {
        if (!key.endsWith(".xml") && !key.endsWith(".rels")) continue;
        assert(
          await p.evaluate(
            (xml) =>
              !new DOMParser()
                .parseFromString(xml, "application/xml")
                .querySelector("parsererror"),
            Buffer.from(bytes).toString(),
          ),
          key,
        );
      }
      await p.emulateMedia({ media: "print" });
      await p.evaluate(() => {
        window.print = () => {
          const out = document.querySelector("body > .documentPage");
          window.printCheck =
            getComputedStyle(document.getElementById("root")).display ===
              "none" &&
            !!out.querySelector("table") &&
            out.querySelector("img").naturalWidth > 0 &&
            !out.querySelector("script,button");
        };
      });
      await $(".exportFormats").selectOption("pdf");
      await p.waitForFunction(() => window.printCheck);
      assert.equal(await $(".documentPage").count(), 0);
      assert.deepEqual(external, []);
      assert.deepEqual(errors, []);
      console.log(
        "Table edits, list continuation, local image tools, TXT/HTML/DOCX/print passed",
        base.split(":")[0],
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
