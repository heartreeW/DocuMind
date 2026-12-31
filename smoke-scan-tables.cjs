// Exercise a real image-only PDF with the installed local OCR service.
const { chromium } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const words = require("./languages.json");
const pdf = execFileSync(process.env.DOCUMIND_PYTHON || "python3", [
  "-c",
  `
import sys
from check_scan_tables import samples
sys.stdout.buffer.write(next(s.payload for s in samples() if s.name=="body-pdf"))
`,
]);
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  const p = await b.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  const url = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/";
  const lang = p.locator(".language");
  const area = p.locator(".review textarea");
  const quality = () =>
    p.getByRole("button", { name: /^Quality report/ }).click();
  const table = p.locator(".review button.scanTable");
  let id;
  try {
    await p.goto(url);
    await lang.selectOption("1");
    const created = p.waitForResponse(
      (r) => r.url() === url + "api/jobs" && r.request().method() === "POST",
    );
    await p
      .locator(".quickStart input[type=file]")
      .first()
      .setInputFiles({
        name: "scan.pdf",
        mimeType: "application/pdf",
        buffer: pdf,
      });
    id = (await (await created).json()).id;
    await p.locator(".review .read table").waitFor({ timeout: 60000 });
    const header = "| Product | Units | Amount |";
    await quality();
    await table.waitFor();
    await p.setViewportSize({ width: 390, height: 800 });
    for (let i = 0; i < 7; i++) {
      await lang.selectOption(String(i));
      assert.equal(
        await table.innerText(),
        words.checkScanTable[i].replace("{r}", "4").replace("{c}", "3"),
      );
      assert(
        await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    }
    await lang.selectOption("1");
    await table.click();
    await p.locator(".tableCrop img").waitFor();
    await p.waitForFunction(
      (t) => {
        const el = document.querySelector(".review textarea");
        return el && el.value.slice(el.selectionStart, el.selectionEnd) === t;
      },
      header,
      { timeout: 5000 },
    );
    assert(
      await p
        .locator(".tableCrop")
        .evaluate(
          (el) => el.clientHeight > 10 && el.clientWidth > el.clientHeight,
        ),
    );
    await p.getByRole("button", { name: "Full page", exact: true }).click();
    assert.equal(await p.locator(".tableCrop").count(), 0);
    const md = await area.inputValue();
    await area.fill(md.replace("Product", "Category"));
    await quality();
    await table.click();
    await p.locator(".compare aside [role=status]").waitFor();
    assert.equal(await area.inputValue(), md.replace("Product", "Category"));
    assert(await area.evaluate((el) => el.selectionStart === el.selectionEnd));
    assert.deepEqual(errors, []);
    console.log(
      "Scanned grid: preview, original crop, selection, edited fallback and 7 languages passed.",
    );
  } finally {
    if (id)
      await p.request.delete(url + "api/jobs/" + id, {
        headers: { "X-DocuMind": "1" },
      });
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
