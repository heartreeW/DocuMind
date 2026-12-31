// Run after building both editors and starting the local server.
const { chromium } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const { unzipSync } = require("fflate");
const fs = require("node:fs");

async function check(browser, url) {
  const p = await browser.newPage();
  const errors = [];
  p.on("pageerror", (err) => errors.push(err.message));
  p.setDefaultTimeout(7500);
  const $ = (s) => p.locator(s),
    btn = (name) => p.getByRole("button", { name, exact: true });
  const records = () =>
    p.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith("documind.draft.v1."))
        .map((k) => JSON.parse(localStorage.getItem(k))),
    );
  await p.goto(url);
  await $(".language").selectOption("1");
  if (url.startsWith("http")) {
    const pdf = execFileSync(process.env.DOCUMIND_PYTHON || "python3", [
      "-c",
      "from check_long_pdf import make_pdf;import sys;sys.stdout.buffer.write(make_pdf(2,False))",
    ]);
    const created = p.waitForResponse(
      (r) => r.url() === url + "api/jobs" && r.request().method() === "POST",
    );
    await $(".quickStart input[type=file]")
      .first()
      .setInputFiles({
        name: "Invoice.pdf",
        mimeType: "application/pdf",
        buffer: pdf,
      });
    const { id } = await (await created).json();
    const add = btn("Save to local library");
    await add.waitFor({ timeout: 45000 });
    assert.equal((await records()).length, 0);
    p.once("dialog", (d) => d.dismiss());
    await add.click();
    assert.equal((await records()).length, 0);
    p.once("dialog", (d) => d.accept());
    await add.click();
    await btn("Saved to local library").waitFor();
    const saved = await records();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, "Invoice");
    assert(saved[0].text.includes("0002"));
    assert(!JSON.stringify(saved).includes("%PDF"));
    assert(
      (
        await p.request.delete(url + "api/jobs/" + id, {
          headers: { "X-DocuMind": "1" },
        })
      ).ok(),
    );
    await p.reload();
    await $(".draftShelf summary").click();
    await $(".draftRow button").first().click();
    assert(
      (await $('textarea[aria-label="Markdown"]').inputValue()).includes(
        "0002",
      ),
    );
  }
  await p.evaluate(() => {
    ["Weekly", "Monthly", "Old"].forEach((name, i) => {
      const text = "Start\n".repeat(120) + "ＡＢＣ 2026 / résultat";
      const day = [1, 15, 42][i];
      localStorage.setItem(
        "documind.draft.v1." + name,
        JSON.stringify({
          name,
          text,
          time: Date.now() - day * 86400000,
          revision: crypto.randomUUID(),
          starred: i === 1,
        }),
      );
    });
  });
  await p.reload();
  await $(".draftShelf summary").click();
  await $(".shelfFilters input").fill("abc résultat");
  await $(".scopeFilter").selectOption("title");
  assert.equal(await $(".draftRow").count(), 0);
  await $(".scopeFilter").selectOption("body");
  assert.equal(await $(".draftRow").count(), 3);
  await $(".dateFilter").selectOption("7");
  assert.deepEqual(await $(".draftRow strong").allTextContents(), ["Weekly"]);
  await $(".dateFilter").selectOption("30");
  assert.deepEqual(await $(".draftRow strong").allTextContents(), [
    "Monthly",
    "Weekly",
  ]);
  await $(".shelfFilters button[aria-pressed]").click();
  assert.deepEqual(await $(".draftRow strong").allTextContents(), ["Monthly"]);
  assert.equal(await $(".draftLabel mark").innerText(), "ＡＢＣ");
  p.once("dialog", (d) => d.accept());
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    $(".backupRow button").first().click(),
  ]);
  const entries = unzipSync(fs.readFileSync(await download.path()));
  const notes = JSON.parse(
    Buffer.from(entries["DocuMind.json"]).toString(),
  ).notes;
  assert.deepEqual(
    notes.map((n) => n.name),
    ["Monthly"],
  );
  await $(".draftRow button").first().click();
  const hit = await $('textarea[aria-label="Markdown"]').evaluate((el) =>
    el.value.slice(el.selectionStart, el.selectionEnd),
  );
  assert.equal(hit, "ＡＢＣ");
  assert.deepEqual(errors, []);
  console.log(
    "Library search, date + star filters, backup and highlighted result passed",
    url.split(":")[0],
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
