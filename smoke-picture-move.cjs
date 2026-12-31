// Exercise the web editor and standalone notes bundle with local assets.
const { chromium } = require("playwright-core");
const { zipSync, strToU8, unzipSync } = require("fflate");
const { pathToFileURL } = require("node:url");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const words = require("./languages.json");

async function check(browser, url) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 950 } });
  p.setDefaultTimeout(5500);
  const errors = [],
    requests = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (
      r.url().includes("/api/note-ocr") ||
      r.url().includes("example.invalid")
    )
      requests.push(r.url());
  });
  await p.goto(url);
  const $ = (s) => p.locator(s),
    btn = (name) => p.getByRole("button", { name, exact: true });
  await $(".language").selectOption("1");
  const assets = {
    "assets/1.png": await $("header").screenshot(),
    "assets/2.png": await $(".language").screenshot(),
  };
  const heading = "# 📋 Report";
  const intro = "First **bold** line  \ncontinued";
  const photo = '![A](./assets/1.png "Caption")';
  const other = "![B](assets/2.png)";
  const table = "| Value | Unit |\n| :--- | ---: |\n| 00123 | a \\| b |";
  const list = "- [x] One\n  - nested\n- [ ] Two";
  const quote = "> First\n> Next";
  const blocks = [heading, intro, photo, other, table, list, quote];
  const md = blocks.join("\n\n") + "\n";
  const bundle = zipSync({ "Report.md": strToU8(md), ...assets }, { level: 0 });
  await $("input[type=file]")
    .first()
    .setInputFiles({
      name: "Report.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(bundle),
    });
  const src = $('textarea[aria-label="Markdown"]');
  const visual = () => btn("Visual editor").click(),
    split = () => btn("Split view").click();
  const images = $(".inlinePic img");
  const controls = (alt) =>
    $(".visualGrid article > p").filter({ has: $('img[alt="' + alt + '"]') });
  const button = (direction, alt = "A") =>
    controls(alt).locator('[data-direction="' + direction + '"]');
  const focus = async (direction) =>
    button(direction).evaluate((n) => n === document.activeElement);
  await images.nth(1).evaluate((i) => i.decode());
  assert.equal(await $("[data-direction]").count(), 0);
  assert.equal(await src.inputValue(), md);
  await visual();
  // Never leave a stale insertion offset after typing or include the next block.
  await $("strong .visualText").fill("revised title");
  await button("up").click();
  await split();
  const changed = intro.replace("bold", "revised title");
  assert.equal(
    await src.inputValue(),
    [heading, photo, changed, ...blocks.slice(3)].join("\n\n") + "\n",
  );
  await btn("Undo").click();
  assert.equal(await src.inputValue(), md.replace(intro, changed));
  await btn("Undo").click();
  assert.equal(await src.inputValue(), md);
  await visual();
  await button("up").click();
  await button("up").click();
  assert(await button("up").isDisabled());
  await p.waitForFunction(
    () => document.activeElement?.dataset.direction === "down",
  );
  assert(await focus("down"));
  await p.keyboard.press("Alt+Shift+ArrowDown");
  await p.keyboard.press("Alt+Shift+ArrowDown");
  await p.keyboard.press("Alt+Shift+ArrowDown");
  await split();
  assert.equal(
    await src.inputValue(),
    [heading, intro, other, photo, table, list, quote].join("\n\n") + "\n",
  );
  await visual();
  await button("down").click();
  await button("down").click();
  await button("down").click();
  assert(await button("down").isDisabled());
  await p.waitForFunction(
    () => document.activeElement?.dataset.direction === "up",
  );
  assert(await focus("up"));
  const expected =
    [heading, intro, other, table, list, quote, photo].join("\n\n") + "\n";
  await p.keyboard.press("Control+z");
  await split();
  assert.equal(
    await src.inputValue(),
    [heading, intro, other, table, list, photo, quote].join("\n\n") + "\n",
  );
  await btn("Redo").click();
  assert.equal(await src.inputValue(), expected);
  await visual();
  await p.setViewportSize({ width: 375, height: 810 });
  for (let i = 0; i < 7; i++) {
    await $(".language").selectOption(String(i));
    for (const direction of ["up", "down"]) {
      const label = (
        direction === "up" ? words.movePictureUp : words.movePictureDown
      )[i];
      assert.equal(await button(direction).innerText(), label);
      assert(
        await button(direction).evaluate(
          (n) => n.scrollWidth <= n.clientWidth + 1,
        ),
      );
    }
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
  }
  await $(".language").selectOption("1");
  await p.setViewportSize({ width: 1280, height: 950 });
  await $(".draftTools small").filter({ hasText: "Draft saved" }).waitFor();
  await p.reload();
  await $(".draftShelf summary").click();
  await $(".draftRow button").first().click();
  await images.nth(1).evaluate((i) => i.decode());
  assert.equal(await src.inputValue(), expected);
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    $(".writer .quickActions .primary").click(),
  ]);
  const z = unzipSync(readFileSync(await download.path()));
  for (const [path, data] of Object.entries(assets))
    assert.deepEqual(Buffer.from(z[path]), data);
  assert.equal(
    Buffer.from(z[Object.keys(z).find((k) => k.endsWith(".md"))]).toString(),
    expected,
  );
  // The source offset identifies an occurrence even when paths and titles match.
  await src.fill([photo, intro, photo, "End"].join("\n\n"));
  await visual();
  await button("down").last().click();
  await split();
  assert.equal(
    await src.inputValue(),
    [photo, intro, "End", photo].join("\n\n"),
  );
  for (const sample of [
    "Before " + photo + " after\n\nEnd",
    "# Heading\n\n- " + photo,
    "Before\n\n> " + photo,
    "Before\n\n| P |\n| --- |\n| " + photo + " |",
    "Before\n\n" + photo + " " + other,
    "Before\n\n[" + photo + "](https://example.invalid)",
    "Before\n\n![B][key]\n\n[key]: assets/2.png",
    "Before\n\n[key]: assets/2.png\n\n" + photo,
    "- Item\n\n" + photo + "\n\n- Separate list",
    "Before\n\n![Remote](https://example.invalid/image.png)",
    "Before\n\n![Missing](assets/3.png)",
    photo + "\n\n```\nnot closed",
  ]) {
    await src.fill(sample);
    await visual();
    assert.equal(await $("[data-direction]").count(), 0, sample);
    await split();
    assert.equal(await src.inputValue(), sample);
  }
  assert.deepEqual(requests, []);
  if (url.startsWith("http")) {
    // Do not discard a pending recognition or move a not-yet-saved correction.
    let finish;
    const response = new Promise((resolve) => (finish = resolve));
    await p.route("**/api/note-ocr", async (route) => {
      await response;
      await route.fulfill({ json: { text: "Original text" } });
    });
    await src.fill(md);
    await visual();
    await controls("A").getByRole("button", { name: "Read text" }).click();
    await $(".inlinePic[aria-busy=true]").waitFor();
    assert(await button("up").isHidden());
    finish();
    await $(".ocrResult textarea").fill("Reviewed text");
    assert(await button("up").isHidden());
    await btn("Dismiss").click();
    await button("up").click();
    await split();
    assert.equal(
      await src.inputValue(),
      [heading, photo, intro, ...blocks.slice(3)].join("\n\n") + "\n",
    );
    assert.equal(requests.length, 1);
  }
  assert.deepEqual(errors, []);
  console.log(
    url.split(":")[0],
    "Image moves, keyboard, undo, draft, ZIP, protected contexts and 7 locales passed.",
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
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
