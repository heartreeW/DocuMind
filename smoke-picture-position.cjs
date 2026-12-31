// Run with Chrome, the test server and the offline notes bundle.
const { chromium } = require("playwright-core");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { unzipSync } = require("fflate");
const words = require("./languages.json");

async function check(browser, url) {
  const p = await browser.newPage();
  p.setDefaultTimeout(6000);
  const errors = [],
    requests = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url().endsWith("/api/note-ocr")) requests.push(r.url());
  });
  await p.goto(url);
  const $ = (s) => p.locator(s),
    btn = (name) => p.getByRole("button", { name, exact: true });
  await $(".language").selectOption("1");
  if (url.startsWith("http")) await btn("New note").click();
  const source = $('textarea[aria-label="Markdown"]');
  const png = await $("header").screenshot();
  const file = { name: "shot.png", mimeType: "image/png", buffer: png };
  const visual = () => btn("Visual editor").click(),
    split = () => btn("Split view").click();
  const pick = async (n = 1) => {
    const choose = p.waitForEvent("filechooser");
    await btn("Insert image").click();
    await (await choose).setFiles(Array(n).fill(file));
  };
  const transfer = (el, kind, text = "", html = "") =>
    el.evaluate(
      (node, [type, b64, plain, rich]) => {
        const d = new DataTransfer();
        d.items.add(
          new File(
            [Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))],
            "image.png",
            { type: "image/png" },
          ),
        );
        if (plain) d.setData("text/plain", plain);
        if (rich) d.setData("text/html", rich);
        const opts = { cancelable: true, bubbles: true };
        node.dispatchEvent(
          type === "paste"
            ? new ClipboardEvent("paste", { ...opts, clipboardData: d })
            : new DragEvent("drop", { ...opts, dataTransfer: d }),
        );
      },
      [kind, png.toString("base64"), text, html],
    );
  const readLinks = async (n) => {
    await $(".inlinePic img")
      .nth(n - 1)
      .evaluate((i) => i.decode());
    await split();
    const text = await source.inputValue();
    const links = text.match(/!\[\]\(assets\/paste-[a-f0-9]{12}\.png\)/g);
    assert.equal(links?.length, n, text);
    return { text, links };
  };
  const heading = "# 👋 Title";
  const para = "First **bold** line  \ncontinued";
  const list = "- same\n  - nested\n- same";
  const table = "| A | B |\n| --- | --- |\n| 01 | a \\| b |";
  const quote = "> First\n> second";
  const end = "## End";
  const md = [heading, para, list, table, quote, end].join("\n\n");
  const start = async (value = md) => {
    await source.fill(value);
    await visual();
  };
  // Insert via the picker after an edited heading, never before the last glyph.
  await start();
  await $("h1 .visualText").fill("Edited 新 👋");
  const anchor = $("[data-picture-anchor]");
  assert.equal(await anchor.evaluate((n) => n.tagName), "H1");
  for (let i = 0; i < 7; i++) {
    await p.setViewportSize({ width: 375, height: 812 });
    await $(".language").selectOption(String(i));
    assert.equal(
      await $(".noteToolbar small").innerText(),
      words.picturePosition[i],
    );
    assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth + 1));
  }
  await $(".language").selectOption("1");
  await p.setViewportSize({ width: 1200, height: 900 });
  await pick(2);
  await $(".inlinePic img")
    .nth(1)
    .evaluate((i) => i.decode());
  assert.equal(await $(".folderResult").innerText(), words.visualPasteHere[1]);
  await btn("Undo").click();
  assert.equal(await $(".inlinePic").count(), 0);
  assert.equal(await $(".visualGrid h1").innerText(), "Edited 新 👋");
  await btn("Redo").click();
  let r = await readLinks(2);
  assert.equal(
    r.text,
    md.replace(heading, "# Edited 新 👋\n\n" + r.links.join("\n\n")),
  );
  // Body edits while focused update the offset but must leave the entire block intact.
  await start();
  const strong = $("strong .visualText");
  await strong.fill("longer");
  await transfer(strong, "paste");
  r = await readLinks(1);
  const revised = para.replace("bold", "longer");
  assert.equal(r.text, md.replace(para, revised + "\n\n" + r.links[0]));
  await start();
  await $("li .visualText").nth(1).click();
  assert.equal(await anchor.evaluate((n) => n.tagName), "UL");
  await pick();
  r = await readLinks(1);
  assert.equal(r.text, md.replace(list, list + "\n\n" + r.links[0]));
  await start();
  const first = $("td .visualText").first();
  await first.click();
  await first.press("Tab");
  assert(
    await $("td .visualText")
      .last()
      .evaluate((n) => n === document.activeElement),
  );
  await pick();
  r = await readLinks(1);
  assert.equal(r.text, md.replace(table, table + "\n\n" + r.links[0]));
  await start();
  await strong.click();
  await transfer(
    strong,
    "paste",
    "前后",
    '<b>前</b><img src="file:///image.png"><i>后</i>',
  );
  await btn("Keep pasted formatting").click();
  r = await readLinks(1);
  assert.equal(
    r.text,
    md.replace(para, para + "\n\n**前**" + r.links[0] + "*后*"),
  );
  // Dropping on a different target must use the drop location.
  await start();
  await $("td .visualText").last().click();
  await transfer($("blockquote"), "drop");
  r = await readLinks(1);
  assert.equal(r.text, md.replace(quote, quote + "\n\n" + r.links[0]));
  await start(heading + "\n" + end);
  await $("h1 .visualText").click();
  await pick();
  r = await readLinks(1);
  assert.equal(r.text, heading + "\n\n" + r.links[0] + "\n\n" + end);
  await start();
  await $("h1 .visualText").click();
  await split();
  await visual();
  await pick();
  r = await readLinks(1);
  assert.equal(r.text, md + "\n\n" + r.links[0] + "\n\n");
  await start();
  const cell = $("td .visualText").last();
  await cell.fill("x|y");
  assert.equal(await anchor.evaluate((n) => n.className), "noteTable");
  await transfer(cell, "paste", "Caption", "<strong>Caption</strong>");
  await btn("Keep pasted formatting").click();
  r = await readLinks(1);
  assert.equal(
    r.text,
    md.replace(
      table,
      table.replace("a \\| b", "x\\|y") + "\n\n**Caption**\n\n" + r.links[0],
    ),
  );
  await $(".draftTools small").filter({ hasText: "Draft saved" }).waitFor();
  await p.reload();
  await $(".draftShelf summary").click();
  await $(".draftRow button").first().click();
  await $(".inlinePic img").evaluate((img) => img.decode());
  assert.equal(await source.inputValue(), r.text);
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    $(".writer .quickActions .primary").click(),
  ]);
  const z = unzipSync(readFileSync(await download.path()));
  const assets = Object.keys(z).filter((k) => k.startsWith("assets/"));
  assert.equal(assets.length, 1);
  assert.deepEqual(Buffer.from(z[assets[0]]), png);
  assert.equal(
    Buffer.from(z[Object.keys(z).find((k) => k.endsWith(".md"))]).toString(),
    r.text,
  );
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log(
    url.split(":")[0],
    "Picture position, visual edits, formatted paste, undo/redo, draft, PNG bytes, languages passed.",
  );
  await p.close();
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    await check(
      browser,
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
    );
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
