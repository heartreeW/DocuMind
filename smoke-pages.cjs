// Run against a local server with Playwright Core, Chrome and the Python dependencies.
const { chromium } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const words = require("./languages.json");
const pdf = execFileSync(process.env.DOCUMIND_PYTHON || "python3", [
  "-c",
  `
import pymupdf, sys
from test_pdf_layout import grid, HEADER, A
d=pymupdf.open()
for i in range(1,13):
    p=d.new_page(width=600,height=800)
    if i==2:
        grid(p,[HEADER,A],680)
        p.insert_text((260,785),"Page 2 of 12",fontsize=9)
    elif i==3:
        p.insert_text((260,24),"Page 3 of 12",fontsize=9)
        grid(p,[HEADER,A],65)
    else:
        for row in range(14):
            p.insert_text((40,60+row*34),f"Repeated text from the source document, row {row}.")
sys.stdout.buffer.write(d.tobytes())
`,
]);
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  const p = await b.newPage();
  const url = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/";
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => p.getByRole("button", { name, exact: true });
  const nav = p.locator(".pageNavigator select");
  const area = p.locator(".review textarea");
  const selection = async (text) =>
    p.waitForFunction(
      (expected) => {
        const editor = document.querySelector(".review textarea");
        return (
          editor &&
          editor.value.slice(editor.selectionStart, editor.selectionEnd) ===
            expected
        );
      },
      text,
      { timeout: 4000 },
    );
  let id;
  try {
    await p.goto(url);
    await p.locator(".language").selectOption("1");
    const created = p.waitForResponse(
      (r) => r.url() === url + "api/jobs" && r.request().method() === "POST",
    );
    await p
      .locator(".quickStart input[type=file]")
      .first()
      .setInputFiles({
        name: "twelve.pdf",
        mimeType: "application/pdf",
        buffer: pdf,
      });
    id = (await (await created).json()).id;
    await button("Compare original").click({ timeout: 45000 });
    assert.equal(await nav.inputValue(), "1");
    const report = await (
      await p.request.get(url + "api/jobs/" + id + "/1/report.json")
    ).json();
    const label = (n) => report.pageAnchors.find((a) => a.page === n).text;
    await nav.selectOption("12");
    await selection(label(12));
    assert.equal(await p.locator(".compare aside img").count(), 1);
    assert(await button("Next page").isDisabled());
    await button("Previous page").click();
    await selection(label(11));
    assert(await area.evaluate((el) => el.scrollTop > el.scrollHeight / 2));
    await p.getByRole("button", { name: /^Quality report/ }).click();
    await p
      .locator(".pdfDetails button")
      .filter({ hasText: "Joined to table" })
      .click();
    await selection("| 01 | Alpha | 1,200 |");
    assert(
      await area.evaluate(
        (el) =>
          el.selectionStart === el.value.lastIndexOf("| 01 | Alpha | 1,200 |"),
      ),
    );
    assert.equal(await nav.inputValue(), "3");
    await button("Full page").click();
    assert.equal(await p.locator(".tableCrop").count(), 0);
    const body = await area.inputValue();
    await area.fill("Intro 🎯\n\n" + body);
    await nav.selectOption("9");
    await selection(label(9));
    await area.fill(body + "\n\n" + label(11));
    await nav.selectOption("11");
    await p.locator(".pageNavigator [role=status]").waitFor();
    assert(await area.evaluate((el) => el.selectionStart === el.selectionEnd));
    await p.setViewportSize({ width: 380, height: 750 });
    for (let i = 0; i < 7; i++) {
      await p.locator(".language").selectOption(String(i));
      assert.equal(await nav.getAttribute("aria-label"), words.pageJump[i]);
      assert(
        await p
          .locator(".pageNavigator")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    }
    await nav.selectOption("0");
    assert.equal(await p.locator(".compare aside img").count(), 12);
    assert.deepEqual(errors, []);
    console.log(
      "PDF comparison passed: 12 pages, joined duplicate rows, edited positions, safe fallback, 7 locales",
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
