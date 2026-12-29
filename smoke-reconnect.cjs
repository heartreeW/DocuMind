// Uses a real local server. Disrupt progress only, never the initial upload.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const labels = require("./languages.json");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const base = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/";
  const headers = { "X-DocuMind": "1" };
  try {
    for (const scenario of ["recover", "missing", "leave", "history"]) {
      const p = await browser.newPage();
      p.setDefaultTimeout(30000);
      p.on("dialog", (d) => d.accept());
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      const jobs = [];
      let polls = 0,
        uploads = 0,
        streams = 0;
      const $ = (s) => p.locator(s);
      const button = (name) => p.getByRole("button", { name, exact: true });
      try {
        await p.goto(base);
        await $(".language").selectOption("0");
        const png = await $(".quickWrite").screenshot();
        p.on("request", (r) => {
          if (r.method() === "POST" && r.url() === base + "api/jobs") uploads++;
        });
        await p.route(/\/api\/jobs\/[0-9a-f]+$/, async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const url = route.request().url();
          jobs.push(url);
          if (++streams > 1) return route.continue();
          if (scenario === "missing")
            assert.ok((await p.request.delete(url, { headers })).ok());
          return route.abort("connectionreset");
        });
        await p.route(/\/api\/jobs\/[0-9a-f]+\/status$/, async (route) => {
          polls++;
          if (scenario === "recover" && polls === 1)
            return route.fulfill({ status: 503 });
          return route.continue();
        });
        await $(".quickStart input[type=file]").first().setInputFiles({
          name: "progress.png",
          mimeType: "image/png",
          buffer: png,
        });
        await p.getByText(labels.jobReconnecting[0], { exact: true }).waitFor();
        if (scenario === "missing") {
          await p.getByText(labels.jobMissing[0], { exact: true }).waitFor();
          await $(".quickStart").waitFor();
          assert.equal(polls, 1);
        } else if (scenario === "leave") {
          await button("转换工作台").click();
          await $(".quickStart").waitFor();
          await p.waitForTimeout(1700);
          assert.equal(polls, 0);
          assert.equal(await $(".review").count(), 0);
        } else {
          if (scenario === "history") {
            await p
              .locator("nav")
              .getByRole("button", { name: "任务记录" })
              .click();
            await p
              .locator("button")
              .filter({ hasText: "progress.png" })
              .first()
              .click();
          }
          await $(".review .tabs").waitFor();
          await p.locator('a[href$="DocuMind.zip"]').waitFor();
          if (scenario === "recover") assert.ok(polls >= 2);
          const response = await p.request.get(jobs[0] + "/DocuMind.zip");
          assert.ok(response.ok());
          assert.equal((await response.body()).subarray(0, 2).toString(), "PK");
        }
        assert.equal(uploads, 1);
        assert.equal(new Set(jobs).size, 1);
        assert.deepEqual(errors, []);
        console.log(scenario, "passed", { uploads, streams, polls });
      } finally {
        for (const url of new Set(jobs))
          await p.request.delete(url, { headers });
        await p.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
