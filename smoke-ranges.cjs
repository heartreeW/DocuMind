// Uses synthetic PDFs. Pause/resume runs the machine's local OCR engine.
const { chromium } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
function sample(count, scan) {
  return execFileSync(
    process.env.DOCUMIND_PYTHON || "python3",
    [
      "-c",
      "from check_long_pdf import make_pdf;import sys;sys.stdout.buffer.write(make_pdf(" +
        count +
        "," +
        (scan ? "True" : "False") +
        "))",
    ],
    { maxBuffer: 4000000 },
  );
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  const url = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/";
  const button = (name) => page.getByRole("button", { name, exact: true });
  const ids = new Set();
  try {
    await page.addInitScript(() =>
      localStorage.setItem("documind.workspace", "full"),
    );
    await page.goto(url);
    const select = (count, scan) =>
      page
        .locator("input[type=file]")
        .first()
        .setInputFiles({
          name: "invoice.pdf",
          mimeType: "application/pdf",
          buffer: sample(count, scan),
        });
    const start = async () => {
      const create = page.waitForResponse(
        (r) => r.url() === url + "api/jobs" && r.request().method() === "POST",
      );
      await button("Convert files").click();
      const { id } = await (await create).json();
      ids.add(id);
      return url + "api/jobs/" + id;
    };
    await select(9, false);
    const field = page.locator(".pageRange input");
    await page.locator(".docRoute").first().waitFor();
    for (const value of ["0", "1-10", "3-1", "1,,3", "3.5"]) {
      await field.fill(value);
      await page.waitForFunction(
        () =>
          document
            .querySelector(".pageRange input")
            .getAttribute("aria-invalid") === "true",
      );
    }
    await field.fill("８，2–3、2");
    const path = await start();
    await button("Compare original").click();
    const nav = page.locator(".pageNavigator select");
    assert.deepEqual(
      await nav.locator("option").evaluateAll((os) => os.map((o) => o.value)),
      ["0", "2", "3", "8"],
    );
    await nav.selectOption("3");
    await page.locator(".pageNavigator button").nth(1).click();
    assert.equal(await nav.inputValue(), "8");
    assert.equal(
      await page.locator(".pageNavigator button").nth(1).isDisabled(),
      true,
    );
    assert.equal(
      (await page.request.get(path + "/1/preview/1.jpg")).status(),
      404,
    );
    const get = async (base, name) =>
      (await page.request.get(base + "/1/" + name)).text();
    const md = await get(path, "document.md");
    assert.deepEqual(md.match(/Invoice \d+/g), [
      "Invoice 0002",
      "Invoice 0003",
      "Invoice 0008",
    ]);
    const r = JSON.parse(await get(path, "report.json"));
    assert.equal(r.totalPages, 9);
    assert.deepEqual(r.sourcePages, [2, 3, 8]);
    assert.deepEqual(
      r.pageAnchors.map((x) => x.page),
      [2, 3, 8],
    );
    await page.reload();
    await select(18, true);
    const next = await start();
    await button("Pause").waitFor();
    const state = async () => (await page.request.get(next + "/status")).json();
    const endTime = Date.now() + 45000;
    for (;;) {
      const s = await state();
      if (/Page ([3-9]|1\d) |Reading image ([3-9]|1\d)/.test(s.items[0].status))
        break;
      assert(!s.done && Date.now() < endTime, JSON.stringify(s));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await button("Pause").click();
    await button("Resume conversion").waitFor();
    const paused = await state();
    assert(paused.items[0].cachedPages >= 2);
    assert(paused.paused && paused.done && paused.canResume);
    assert.equal(
      (await page.request.get(next + "/0/source.pdf")).status(),
      404,
    );
    assert.equal(
      (await page.request.get(next + "/DocuMind.zip")).status(),
      409,
    );
    await button("Resume conversion").click();
    await button("Compare original").waitFor({ timeout: 90000 });
    const resumed = JSON.parse(await get(next, "report.json"));
    assert.equal(resumed.pages, 18);
    assert(
      resumed.reusedOcrPages?.includes(1),
      JSON.stringify([resumed.images[0], resumed.warnings, paused]),
    );
    assert(!(await state()).canResume);
    assert.deepEqual(errors, []);
    console.log(
      "Ranges & recovery passed. Original pages 2,3,8 preserved. Cached local OCR pages:",
      resumed.reusedOcrPages,
    );
  } finally {
    for (const id of ids)
      await page.request.delete(url + "api/jobs/" + id, {
        headers: { "X-DocuMind": "1" },
      });
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
