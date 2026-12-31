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
      (el, [plain, rich, images]) => {
        const data = new DataTransfer();
        for (const [filename, image] of images)
          data.items.add(
            new File(
              [Uint8Array.from(atob(image), (c) => c.charCodeAt(0))],
              filename,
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
      [
        text,
        html,
        withPicture === true
          ? [["clip.png", png.toString("base64")]]
          : withPicture || [],
      ],
    );
  if (url.startsWith("http")) {
    await paste($(".quickStart"), "Caption", "<b>Caption</b>", true);
    await $(".inlinePic img").evaluate((img) => img.decode());
    assert.match(await source.inputValue(), /^Caption\n\n!\[\]\(assets\//);
  }
  // Restore the exact image position only when the HTML and the text agree.
  const marker = /!\[\]\((assets\/paste-[a-f0-9]{12}\.png)\)/g;
  const pixels = "data:image/png;base64," + png.toString("base64");
  const html =
    '<p><strong>First</strong> 123</p><a href="https://example.invalid/navigate"><img src="file:///Users/private/clip.png" onload="alert(1)"></a><p>後半</p>';
  const plain = "First  123\n\n後半";
  await source.fill("");
  await paste(source, plain, html, true);
  const ordered = await source.inputValue();
  const ref = [...ordered.matchAll(marker)][0];
  assert(ref, ordered);
  assert.equal(ordered.replace(marker, ""), plain);
  assert.equal(ordered, "First  123\n" + ref[0] + "\n後半");
  await btn("Keep pasted formatting").click();
  const rich = await source.inputValue();
  assert(rich.startsWith("**First** 123"));
  assert(rich.includes(ref[0]) && rich.endsWith("後半"));
  assert(!/(example\.invalid|private|<img|onload|alert)/.test(rich));
  await btn("Restore plain text").click();
  assert.equal(await source.inputValue(), ordered);
  await visual();
  await $(".inlinePic img").evaluate((img) => img.decode());
  await paste($(".newBlock"), "甲\t乙", '甲<img src="' + pixels + '">乙');
  await split();
  const placed = await source.inputValue();
  const dataRef = [...placed.matchAll(marker)][1];
  assert(dataRef, placed.slice(0, 350));
  assert.equal(placed, ordered + "\n\n甲" + dataRef[0] + "\t乙");
  await source.press("Control+z");
  assert.equal(await source.inputValue(), ordered);
  await source.press("Control+Shift+z");
  assert.equal(await source.inputValue(), placed);
  const [zip] = await Promise.all([
    p.waitForEvent("download"),
    $(".writer .quickActions .primary").click(),
  ]);
  const verified = unzipSync(fs.readFileSync(await zip.path()));
  assert.deepEqual(Buffer.from(verified[ref[1]]), png);
  assert.deepEqual(Buffer.from(verified[dataRef[1]]), png);
  const mdPath = Object.keys(verified).find((k) => k.endsWith(".md"));
  assert.equal(Buffer.from(verified[mdPath]).toString(), placed);
  // Attachment order is not placement order. The first picture in the
  // HTML is last in the clipboard. Match by filename and verify each byte.
  const other = await $(".noteToolbar").screenshot();
  const first = ["a.png", png.toString("base64")],
    second = ["b.png", other.toString("base64")];
  await source.fill("");
  await paste(
    source,
    "甲乙丙丁",
    '甲<img src="cid:b.png">乙<img src="' +
      pixels +
      '">丙<img src="file:///tmp/a.png">丁',
    [first, second],
  );
  const multi = await source.inputValue();
  assert.equal(multi.replace(marker, "@"), "甲@乙@丙@丁");
  const [multiZip] = await Promise.all([
    p.waitForEvent("download"),
    $(".writer .quickActions .primary").click(),
  ]);
  const multiFiles = unzipSync(fs.readFileSync(await multiZip.path()));
  const orderedPaths = [...multi.matchAll(marker)].map((m) => m[1]);
  assert.deepEqual(Buffer.from(multiFiles[orderedPaths[0]]), other);
  assert.deepEqual(Buffer.from(multiFiles[orderedPaths[1]]), png);
  assert.deepEqual(Buffer.from(multiFiles[orderedPaths[2]]), png);
  await source.fill("");
  await paste(source, "ABC", 'A<img src="cid:a.png">B<img src="cid:a.png">C', [
    first,
    first,
  ]);
  assert.equal(
    (await source.inputValue()).replace(marker, "@"),
    "ABC\n\n@\n\n@\n\n",
  );
  // An extra number, an external image, or an unrelated name is ambiguous.
  for (const src of [
    "https://example.invalid/clip.png",
    "file:///bad/other.png",
    "cid:other.png",
    "file:///clip.png",
  ]) {
    await source.fill("");
    await paste(
      source,
      "A 123 B",
      "<b>A " +
        (src.endsWith("///clip.png") ? "456" : "123") +
        '</b><img src="' +
        src +
        '"> B',
      true,
    );
    assert.match(await source.inputValue(), /^A 123 B\n\n!\[\]\(assets\//);
  }
  await source.fill("");
  await paste(
    source,
    "Before After",
    '<p>Before</p><img src="data:image/png;base64,ZmFrZQ=="><p>After</p>',
  );
  assert.equal(await source.inputValue(), "Before After");
  await source.fill("");
  await paste(
    source,
    "",
    '<strong>One</strong><img src="' + pixels + '"><em>Two</em>',
  );
  assert.match(
    await source.inputValue(),
    /^\*\*One\*\*!\[\]\(assets\/paste-[a-f0-9]{12}\.png\)\*Two\*$/,
  );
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
