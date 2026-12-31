// Run from test-restart-service.py. The Python harness owns and restarts the
// isolated test service. No active desktop application or user profile is used.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const words = require("./languages.json");
const phase = process.argv[2];
const url = "http://127.0.0.1:" + process.env.DOCUMIND_PORT + "/";
const name = "Source 失敗から再開.pdf";
(async () => {
  assert(
    process.env.DOCUMIND_RECOVERY_HOME &&
      ["pause", "recover", "interrupt", "empty"].includes(phase),
  );
  const b = await chromium.launch({ channel: "chrome" });
  const p = await b.newPage({ viewport: { width: 1000, height: 800 } });
  p.setDefaultTimeout(12000);
  const errors = [],
    uploads = [];
  const button = (label) => p.getByRole("button", { name: label, exact: true });
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url() === url + "api/jobs" && r.method() === "POST") uploads.push(1);
  });
  try {
    await p.addInitScript(() =>
      localStorage.setItem("documind.workspace", "full"),
    );
    await p.goto(url);
    if (phase === "pause" || phase === "interrupt") {
      const pdf = execFileSync(process.env.DOCUMIND_PYTHON, [
        "-c",
        "import sys;from check_long_pdf import make_pdf;sys.stdout.buffer.write(make_pdf(18,True))",
      ]);
      const upload = async () =>
        p
          .locator("input[type=file]")
          .first()
          .setInputFiles({ name, buffer: pdf, mimeType: "application/pdf" });
      await upload();
      const checkbox = p.locator(".resumeOption input");
      assert(!(await checkbox.isChecked()));
      await checkbox.check();
      await p.locator(".queueFile button").last().click();
      await upload();
      assert(!(await checkbox.isChecked()), "new file must not inherit opt-in");
      await checkbox.check();
      await p.locator(".pageRange input").fill("2,4,6-18");
      const created = p.waitForResponse(
        (r) => r.url() === url + "api/jobs" && r.request().method() === "POST",
      );
      await button("Convert files").click();
      const { id } = await (await created).json();
      const state = async () =>
        (await p.request.get(url + "api/jobs/" + id + "/status")).json();
      await button("Pause").waitFor();
      const end = Date.now() + 60000;
      for (;;) {
        const s = await state();
        assert(s.saved);
        if (
          /Page (?:[6-9]|1\d) |Reading image (?:[3-9]|1\d)/.test(
            s.items[0].status,
          )
        )
          break;
        assert(!s.done && Date.now() < end, JSON.stringify(s));
        await new Promise((r) => setTimeout(r, 75));
      }
      if (phase === "pause") {
        await button("Pause").click();
        await button("Resume conversion").waitFor();
        const paused = await state();
        assert(paused.paused && paused.items[0].cachedPages >= 2);
      }
      assert.equal(uploads.length, 1);
    } else if (phase === "recover") {
      const offer = p.locator(".recoverOffer");
      await offer.waitFor();
      for (let i = 0; i < 7; i++) {
        await p.setViewportSize({ width: 375, height: 812 });
        await p.locator(".language").selectOption(String(i));
        assert.equal(
          (await offer.innerText()).trim(),
          words.recoverOffer[i].replace("{n}", "1"),
        );
        assert(
          await p.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
        );
      }
      await p.locator(".language").selectOption("1");
      await p.setViewportSize({ width: 1040, height: 820 });
      await offer.click();
      await p.getByText(name, { exact: true }).click();
      const resumed = p.waitForResponse((r) => r.url().endsWith("/resume"));
      await button("Resume conversion").click();
      const job = await (await resumed).json();
      assert(job.saved);
      await button("Compare original").waitFor({ timeout: 110000 });
      const base = url + "api/jobs/" + job.id + "/1/";
      const r = await (await p.request.get(base + "report.json")).json();
      assert.deepEqual(
        r.sourcePages,
        [2, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
      );
      assert(r.reusedOcrPages?.includes(2) && r.reusedOcrPages.includes(4));
      assert.equal(r.pages, 15);
      assert.equal(r.provider, "local");
      assert(!r.images.some((i) => i.localError));
      const md = await (await p.request.get(base + "document.md")).text();
      assert(
        md.includes("0002") && md.includes("0018") && !md.includes("0003"),
      );
      assert.equal(uploads.length, 0);
      console.log("Reused OCR on original pages", r.reusedOcrPages);
    } else {
      assert.deepEqual(
        await (await p.request.get(url + "api/history")).json(),
        [],
      );
    }
    assert.deepEqual(errors, []);
    console.log(phase, "passed");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
