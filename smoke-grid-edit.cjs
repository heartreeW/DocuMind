// Run against a temporary service after building both editors.
const { chromium } = require("playwright-core");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const fs = require("node:fs");

async function check(browser, url) {
  const p = await browser.newPage();
  const errors = [],
    requests = [];
  p.setDefaultTimeout(7500);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url().includes("example.invalid")) requests.push(r.url());
  });
  await p.goto(url);
  const $ = (q) => p.locator(q),
    btn = (name) => p.getByRole("button", { name, exact: true });
  await $(".language").selectOption("1");
  const source = $('textarea[aria-label="Markdown"]');
  const visual = () => btn("Visual editor").click(),
    split = () => btn("Split view").click();
  const paste = (dst, text, html = "") =>
    dst.evaluate(
      (el, [plain, rich]) => {
        const data = new DataTransfer();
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
      [text, html],
    );
  const tsv = "ID\tAmount\r\n00123\t€1,234.50\r\n00007\t-0.00001\r\n";
  const raw = tsv.replaceAll("\r\n", "\n");
  const html =
    '<style>td { color: black }</style><table><thead><tr><th>ID</th><th>Amount</th></tr></thead><tbody><tr><td>00123</td><td><a href="https://example.invalid">€1,234.50</a></td></tr><tr><td>00007</td><td>-0.00001</td></tr></tbody></table>';
  const cell = (r, c) =>
    $(".noteTable tr")
      .nth(r)
      .locator("th,td")
      .nth(c)
      .locator(".visualText")
      .first();
  if (url.startsWith("http")) await paste($(".quickStart"), tsv, html);
  else await paste(source, tsv, html);
  assert.equal(await source.inputValue(), raw);
  await btn("Use first row as headers").click();
  const grid =
    "| ID | Amount |\n| --- | --- |\n| 00123 | €1,234.50 |\n| 00007 | -0.00001 |";
  assert.equal(await source.inputValue(), grid);
  await btn("Undo").click();
  assert.equal(await source.inputValue(), raw);
  await btn("Redo").click();
  assert.equal(await source.inputValue(), grid);
  await source.fill(raw);
  await btn("Make table").click();
  assert.equal(await source.inputValue(), grid);
  await btn("Undo").click();
  assert.equal(await source.inputValue(), raw);
  await source.fill("Intro\nFinish");
  await source.evaluate((el) => el.setSelectionRange(6, 6));
  await paste(source, tsv, html);
  await btn("Use first row as headers").click();
  assert.equal(await source.inputValue(), "Intro\n\n" + grid + "\n\nFinish");
  await btn("Restore plain text").click();
  assert.equal(await source.inputValue(), "Intro\n" + raw + "Finish");
  await source.fill("");
  await visual();
  await paste($(".newBlock"), "", html);
  await btn("Use first row as headers").click();
  await cell(1, 1).waitFor();
  assert.equal(await cell(1, 1).innerText(), "€1,234.50");
  assert.match(await cell(1, 1).getAttribute("aria-label"), /Row 2, column 2/);
  const focused = async (r, c) =>
    p.waitForFunction(
      ([row, col]) =>
        document.activeElement ===
        document
          .querySelector(".noteTable table")
          .rows[row].cells[col].querySelector(".visualText"),
      [r, c],
    );
  await cell(0, 0).click();
  await p.keyboard.press("Tab");
  await focused(0, 1);
  await p.keyboard.press("Enter");
  await focused(1, 1);
  await p.keyboard.press("Shift+Enter");
  await focused(0, 1);
  await p.keyboard.press("Shift+Enter");
  await focused(0, 1);
  const fill =
    "00001\tA|B\t**literal**\r\n12.3400\tC:\\Temp\t+001\r\n-1.00\t0.0%\t2026-03-01";
  const prompts = [];
  p.once("dialog", (d) => {
    prompts.push(d.message());
    return d.dismiss();
  });
  await cell(1, 1).click();
  await paste(cell(1, 1), fill);
  await split();
  assert.equal(await source.inputValue(), grid);
  assert.equal(prompts.length, 1);
  assert(prompts[0].includes("2 filled cells"), prompts[0]);
  await visual();
  await cell(1, 1).click();
  p.once("dialog", (d) => d.accept());
  await paste(cell(1, 1), fill);
  await cell(3, 3).waitFor();
  assert.equal(await cell(1, 2).innerText(), "A|B");
  assert.equal(await cell(1, 3).innerText(), "**literal**");
  await split();
  const expanded = await source.inputValue();
  assert.equal(
    expanded,
    "| ID | Amount |   |   |\n| --- | --- | --- | --- |\n| 00123 | 00001 | A\\|B | \\*\\*literal\\*\\* |\n| 00007 | 12.3400 | C:\\\\Temp | +001 |\n|   | -1.00 | 0.0% | 2026-03-01 |",
  );
  await source.press("Control+z");
  assert.equal(await source.inputValue(), grid);
  await source.press("Control+y");
  assert.equal(await source.inputValue(), expanded);
  await visual();
  const merged =
    '<table><tr><td colspan="2">A</td></tr><tr><td>B</td><td>C</td></tr></table>';
  for (const [plain, markup] of [
    ["a\tb\nc", ""],
    ['a\t"b\nc\td"', ""],
    ["one\ntwo", ""],
    ["A\tX\nB\tC", merged],
    ["ID\tAmount\n1\t200", html],
  ]) {
    await cell(0, 2).click();
    await paste(cell(0, 2), plain, markup);
    await $(".gridGuide[role=alert]").waitFor();
  }
  await cell(0, 2).fill("New heading");
  await paste(cell(0, 2), "X\tY");
  await $(".gridGuide[role=alert]").waitFor();
  await split();
  assert.equal(
    await source.inputValue(),
    expanded.replace("Amount |   |", "Amount | New heading |"),
  );
  await source.fill("| Unused | Empty |\n| --- | --- |\n|   |   |");
  await visual();
  await cell(1, 0).click();
  await paste(
    cell(1, 0),
    "",
    "<table><tr><td>003</td></tr><tr><td>004</td></tr></table>",
  );
  await cell(2, 0).waitFor();
  assert.equal(await cell(2, 0).innerText(), "004");
  await split();
  // Reordering a column also moves its source alignment. A move immediately
  // after typing must use the just-committed field, even for a keyboard move.
  const before = [
    "Intro",
    "",
    "| Name | Code | Price |",
    "| :--- | :---: | ---: |",
    "| A \\| B | **02** | 12.30 |",
    "| [Link](https://example.invalid/) | `x\\|y` | 0004 |",
    "",
    "End",
  ].join("\n");
  await source.fill(before);
  await visual();
  await cell(0, 0).click();
  for (const label of [
    "Insert row above",
    "Move row up",
    "Move row down",
    "Move column left",
    "Delete selected row",
  ]) {
    assert(await btn(label).isDisabled(), label);
  }
  await p.keyboard.press("Alt+Shift+ArrowDown");
  await focused(0, 0);
  await cell(1, 2).fill("12.3100");
  await p.keyboard.press("Alt+Shift+ArrowDown");
  await focused(2, 2);
  assert(await btn("Move row down").isDisabled());
  await btn("Move column left").click();
  await focused(2, 1);
  await split();
  const reordered = [
    "Intro",
    "",
    "| Name | Price | Code |",
    "| :--- | ---: | :---: |",
    "| [Link](https://example.invalid/) | 0004 | `x\\|y` |",
    "| A \\| B | 12.3100 | **02** |",
    "",
    "End",
  ].join("\n");
  assert.equal(await source.inputValue(), reordered);
  await source.press("Control+z");
  await source.press("Control+z");
  assert.equal(await source.inputValue(), before.replace("12.30", "12.3100"));
  await source.press("Control+z");
  assert.equal(await source.inputValue(), before);
  await visual();
  await cell(1, 1).click();
  await btn("Insert row above").click();
  await focused(1, 1);
  assert.equal(await cell(1, 1).textContent(), "");
  await btn("Insert column left").click();
  await focused(1, 1);
  assert.equal(await $(".noteTable th").count(), 4);
  assert.equal(await $(".noteTable tbody tr").count(), 3);
  await btn("Delete selected column").click();
  await focused(1, 1);
  await btn("Delete selected row").click();
  await focused(1, 1);
  await split();
  assert.equal(await source.inputValue(), before);
  await visual();
  await cell(1, 0).click();
  let confirmText = "";
  p.once("dialog", (dialog) => {
    confirmText = dialog.message();
    return dialog.dismiss();
  });
  await btn("Delete selected row").click();
  assert.match(confirmText, /row 2.*3 non-empty/);
  assert.equal(await $(".noteTable tbody tr").count(), 2);
  p.once("dialog", (dialog) => {
    confirmText = dialog.message();
    return dialog.accept();
  });
  await btn("Delete selected column").click();
  assert.match(confirmText, /column 1.*3 non-empty/);
  await focused(1, 0);
  assert.equal(await $(".noteTable th").count(), 2);
  await p.keyboard.press("Control+z");
  await split();
  assert.equal(await source.inputValue(), before);
  // Controls must fit alongside a horizontally scrolling table on a phone.
  await p.setViewportSize({ width: 320, height: 800 });
  await visual();
  await cell(1, 0).click();
  for (const lang of ["0", "1", "2", "3", "4", "5", "6"]) {
    await $(".language").selectOption(lang);
    assert(
      await $(".gridCommands").evaluate(
        (root) =>
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          root.scrollWidth <= root.clientWidth + 1 &&
          [...root.querySelectorAll("button")].every(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 && el.clientHeight >= 40,
          ),
      ),
      "table controls overflow locale " + lang,
    );
  }
  await $(".language").selectOption("1");
  await btn("Move column right").click();
  await focused(1, 1);
  await p.keyboard.press("Alt+Shift+ArrowLeft");
  await focused(1, 0);
  await split();
  assert.equal(await source.inputValue(), before);
  await p.setViewportSize({ width: 1200, height: 850 });
  await source.fill("| Heading |\n| --- |\n| Value |");
  await visual();
  await cell(1, 0).click();
  assert(await btn("Delete selected column").isDisabled());
  assert(await btn("Move row up").isDisabled());
  assert(await btn("Move row down").isDisabled());
  p.once("dialog", (dialog) => dialog.accept());
  await btn("Delete selected row").click();
  await focused(0, 0);
  assert(await btn("Delete selected row").isDisabled());
  await btn("Insert row below").click();
  await focused(1, 0);
  await split();
  assert.equal(await source.inputValue(), "| Heading |\n| --- |\n|   |");

  // One logical cell per Tab, even with multiple Markdown spans or no
  // editable text. A keyboard-only user can still reach every text span.
  const mixed = [
    "| ID | Price | Code | Count |",
    "| --- | ---: | :--- | --- |",
    "| 001 | **22.00** USD | `A\\|9` | 003 |",
    "| 002 | 55.00 | Plain | 004 |",
  ].join("\n");
  await source.fill(mixed);
  await visual();
  const key = (value) => p.keyboard.press(value);
  const codeFocus = () =>
    p.waitForFunction(
      () =>
        document.activeElement ===
        document.querySelector(".noteTable table").rows[1].cells[2],
    );
  await cell(1, 0).fill("00001");
  await key("Tab");
  await focused(1, 1);
  await $(".gridHint").filter({ hasText: "F2" }).waitFor();
  await cell(1, 1).fill("22.3000");
  await key("F2");
  assert.equal(
    await p.evaluate(() => document.activeElement.textContent),
    " USD",
  );
  await key("Shift+F2");
  await focused(1, 1);
  await key("Tab");
  await codeFocus();
  await $(".gridHint").filter({ hasText: "Read-only" }).waitFor();
  await key("Tab");
  await focused(1, 3);
  await cell(1, 3).fill("00003");
  await key("Tab");
  await focused(2, 0);
  await key("Shift+Tab");
  await focused(1, 3);
  await key("Shift+Tab");
  await codeFocus();
  await key("Enter");
  await focused(2, 2);
  await key("Shift+Enter");
  await codeFocus();
  await key("Shift+Tab");
  await focused(1, 1);
  await key("F2");
  assert.equal(
    await p.evaluate(() => document.activeElement.textContent),
    " USD",
  );
  await key("Shift+F2");
  await focused(1, 1);
  await key("F2");
  await key("Tab");
  await codeFocus();
  await split();
  assert.equal(
    await source.inputValue(),
    mixed
      .replace("001", "00001")
      .replace("22.00", "22.3000")
      .replace("003", "00003"),
  );
  for (let i = 0; i < 3; i++) await btn("Undo").click();
  assert.equal(await source.inputValue(), mixed);
  // A table without outer pipes still supports cell navigation. Keyboard
  // focus must leave the table at either end without adding a row.
  const compact = "ID | Account\n--- | ---\n001 | user@example.invalid";
  await source.fill(compact);
  await visual();
  await cell(1, 0).click();
  await key("Tab");
  await $(".gridHint").filter({ hasText: "Read-only" }).waitFor();
  await key("Tab");
  assert.equal(
    await p.evaluate(() => !!document.activeElement.closest("table")),
    false,
  );
  await cell(0, 0).click();
  await key("Shift+Tab");
  assert.equal(
    await p.evaluate(() => !!document.activeElement.closest("table")),
    false,
  );
  await split();
  assert.equal(await source.inputValue(), compact);

  await source.fill("Before\n\n|   |   |\n| :--- | ---: |\n|   |   |\n\nAfter");
  await visual();
  await cell(0, 0).click();
  await paste(cell(0, 0), "A\tB\n0001\t9.00");
  await split();
  const final =
    "Before\n\n| A | B |\n| :--- | ---: |\n| 0001 | 9.00 |\n\nAfter";
  assert.equal(await source.inputValue(), final);
  await $(".draftTools small").filter({ hasText: "Draft saved" }).waitFor();
  await p.reload();
  await $(".draftShelf summary").click();
  await $(".draftRow button").first().click();
  await p.waitForFunction(
    (v) =>
      document.querySelector('textarea[aria-label="Markdown"]')?.value === v,
    final,
  );
  const [file] = await Promise.all([
    p.waitForEvent("download"),
    $(".writer .quickActions .primary").click(),
  ]);
  assert.equal(fs.readFileSync(await file.path(), "utf8"), final);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log(
    "Grid clipboard, confirmation, preservation, keyboard, drafts and download passed",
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
