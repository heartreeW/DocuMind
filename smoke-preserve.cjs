// Exercise the same edited Markdown through both the desktop and offline editor.
const { chromium } = require("playwright-core");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const { unzipSync } = require("fflate");
const fs = require("node:fs");

async function check(browser, url) {
  const p = await browser.newPage();
  const errors = [],
    requests = [];
  p.setDefaultTimeout(7000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url().includes("example.invalid") || r.url().endsWith("note-ocr"))
      requests.push(r.url());
  });
  await p.goto(url);
  const $ = (s) => p.locator(s),
    btn = (name) => p.getByRole("button", { name, exact: true });
  await $(".language").selectOption("1");
  const source = $('textarea[aria-label="Markdown"]');
  const visual = () => btn("Visual editor").click(),
    split = () => btn("Split view").click();
  const png = await $("header").screenshot();
  const paste = (dst, text, html, withPicture = false) =>
    dst.evaluate(
      (el, [plain, rich, image]) => {
        const data = new DataTransfer();
        if (image)
          data.items.add(
            new File(
              [Uint8Array.from(atob(image), (c) => c.charCodeAt(0))],
              "clip.png",
              { type: "image/png" },
            ),
          );
        if (plain) data.setData("text/plain", plain);
        if (rich) data.setData("text/html", rich);
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          }),
        );
      },
      [text, html, withPicture ? png.toString("base64") : null],
    );
  if (url.startsWith("http")) {
    await paste($(".quickStart"), "Caption", "<b>Caption</b>", true);
    await $(".inlinePic img").evaluate((img) => img.decode());
    assert.match(await source.inputValue(), /^Caption\n\n!\[\]\(assets\//);
  }
  const original =
    "# Title\n\n1. [ ] Same\n   - [ ] Same\n   - [x] Same\n2. [ ] Same\n\n| Col A | Col B |\n| :--- | ---: |\n| abc | foo \\| bar |\n| **X** | `a\\|b` |\n||B|\n|A||\n\n# End";
  // GFM hides the last cell of a ragged row. Structural operations must
  // never rewrite it to match the header or discard that hidden value.
  const ragged = "| A | B |\n| --- | --- |\n| one | two | extra 2026.03 |";
  await source.fill(ragged);
  await visual();
  assert.equal(await $(".expandTable").count(), 0);
  await $("td .visualText").first().fill("first");
  await split();
  assert.equal(await source.inputValue(), ragged.replace("one", "first"));
  await source.fill(original);
  await source.evaluate((el) => el.setSelectionRange(2, 7));
  await visual();
  await split();
  assert.deepEqual(
    await source.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [2, 7],
  );
  await visual();
  await $("h1 .visualText").first().fill("Longer title");
  await $("li input").nth(1).click();
  await $("li .visualText").nth(2).fill("More");
  await $("li input").nth(3).click();
  await $("td").nth(4).locator(".visualText").fill("左");
  await $("td").nth(7).locator(".visualText").fill("右");
  await split();
  const edited = original
    .replace("Title", "Longer title")
    .replace("- [ ] Same\n   - [x] Same", "- [x] Same\n   - [x] More")
    .replace("2. [ ]", "2. [x]")
    .replace("||B|", "|左|B|")
    .replace("|A||", "|A|右|");
  assert.equal(await source.inputValue(), edited);
  await visual();
  await $("h1 .visualText").last().fill("Updated");
  await p.keyboard.press("Control+z");
  assert.equal(await $("h1").last().textContent(), "End");
  await p.keyboard.press("Control+Shift+z");
  assert.equal(await $("h1").last().textContent(), "Updated");
  await $("h1 .visualText").last().fill("Cancel");
  await p.keyboard.press("Escape");
  await split();
  await source.press("Meta+z");
  assert.equal(await source.inputValue(), edited);
  await source.evaluate((el) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await paste(
    source,
    "Notes\r\nitem",
    '<h2>Notes</h2><ul><li><input type="checkbox" checked>item</li></ul><img src="https://example.invalid/remote.png">',
    true,
  );
  await $(".inlinePic img").evaluate((img) => img.decode());
  const mixed = await source.inputValue();
  assert(mixed.startsWith(edited + "\n\nNotes\nitem\n\n![]("), mixed);
  await btn("Keep pasted formatting").click();
  const styled = await source.inputValue();
  assert(
    styled.startsWith(edited + "\n\n## Notes\n\n- [x] item\n\n![]("),
    styled,
  );
  assert(!styled.includes("example.invalid"));
  await source.press("Control+z");
  assert.equal(await source.inputValue(), mixed);
  await source.press("Control+z");
  assert.equal(await source.inputValue(), edited);
  await source.press("Control+y");
  assert.equal(await source.inputValue(), mixed);
  await visual();
  await $(".newBlock").fill("Adding");
  await paste($(".newBlock"), "Mixed 2", "<strong>Mixed 2</strong>", true);
  await split();
  const both = await source.inputValue();
  assert(both.startsWith(mixed + "Adding\n\nMixed 2\n\n![]("), both);
  await source.evaluate((el) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await paste(source, "", "<p>HTML only</p><script>alert(1)</script>");
  const final = await source.inputValue();
  assert.equal(final, both + "HTML only");
  await $(".draftTools small").filter({ hasText: "Draft saved" }).waitFor();
  await p.reload();
  await $(".draftShelf summary").click();
  await $(".draftRow button").first().click();
  await $(".inlinePic img")
    .nth(1)
    .evaluate((img) => img.decode());
  assert.equal(await source.inputValue(), final);
  const [file] = await Promise.all([
    p.waitForEvent("download"),
    $(".writer .quickActions .primary").click(),
  ]);
  const entries = unzipSync(fs.readFileSync(await file.path()));
  const assets = Object.keys(entries).filter((k) => k.startsWith("assets/"));
  assert.equal(assets.length, 2);
  for (const path of assets) assert.deepEqual(Buffer.from(entries[path]), png);
  assert.equal(
    Buffer.from(
      entries[Object.keys(entries).find((k) => k.endsWith(".md"))],
    ).toString(),
    final,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log(
    "Switch, task nesting, mixed paste, undo, restore and exact ZIP verified",
    url.split(":")[0],
  );
  await p.close();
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
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
