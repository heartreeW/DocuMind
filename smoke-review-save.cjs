// Two independent windows, one real conversion. No writes outside the test job.
const { chromium } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { unzipSync } = require("fflate");
const url = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/";
const pdf = execFileSync(process.env.DOCUMIND_PYTHON || "python3", [
  "-c",
  `
import pymupdf,sys
doc=pymupdf.open()
p=doc.new_page()
for i in range(10):
    p.insert_text((40,60+i*30),f"Line {i} from the original file.")
sys.stdout.buffer.write(doc.tobytes())
`,
]);
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  let job;
  const errors = [];
  const button = (p, name) => p.getByRole("button", { name, exact: true });
  const area = (p) => p.locator(".review textarea[aria-label=Markdown]");
  const save = async (p, status = 200) => {
    const done = p.waitForResponse(
      (r) =>
        r.url() === job + "/1/document.md" && r.request().method() === "PUT",
    );
    await button(p, "保存并更新 ZIP").click();
    assert.equal((await done).status(), status);
    if (status === 200)
      await p.locator(".review a[download]").first().waitFor();
    else await p.locator(".reviewConflict").waitFor();
  };
  const name = "merge-" + Date.now() + ".pdf";
  const a = await b.newPage(),
    other = await b.newPage();
  try {
    for (const p of [a, other]) {
      p.setDefaultTimeout(9500);
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(url);
      await p.locator(".language").selectOption("0");
    }
    const create = a.waitForResponse(
      (r) => r.url() === url + "api/jobs" && r.request().method() === "POST",
    );
    await a
      .locator(".quickStart input[type=file]")
      .first()
      .setInputFiles({ name, mimeType: "application/pdf", buffer: pdf });
    job = url + "api/jobs/" + (await (await create).json()).id;
    await button(a, "编辑").click({ timeout: 45000 });
    const openHistory = async (p) => {
      await p.locator("nav").getByRole("button", { name: "任务记录" }).click();
      await p.locator(".file button").filter({ hasText: name }).click();
      await button(p, "编辑").click();
    };
    await openHistory(other);
    const base = await area(a).inputValue();
    assert.equal(await area(other).inputValue(), base);
    assert.match(base, /Line 9/);
    const x = base.replace("Line 0", "🎯 第一行"),
      y = base.replace("Line 9", "🎯 最后一行");
    const both = x.replace("Line 9", "🎯 最后一行");
    await area(a).fill(x);
    await area(other).fill(y);
    await save(a);
    await save(other, 409);
    assert.equal(await area(other).inputValue(), y);
    const compare = other.locator(".reviewConflict");
    await compare.locator("summary").click();
    assert.deepEqual(await compare.locator("pre").allTextContents(), [
      y,
      x,
      both,
    ]);
    const marks = compare.locator("mark");
    assert.match(await marks.first().innerText(), /最后一行/);
    assert.match(await marks.last().innerText(), /第一行/);
    for (const width of [320, 390, 1240]) {
      await other.setViewportSize({ width, height: 850 });
      for (let i = 6; i >= 0; i--) {
        await other.locator(".language").selectOption(String(i));
        assert(
          await compare.evaluate(
            (e) =>
              e.scrollWidth <= e.clientWidth + 2 &&
              [...e.querySelectorAll("button")].every(
                (b) => b.scrollWidth <= b.clientWidth + 2,
              ),
          ),
          width + " / " + i,
        );
      }
    }
    await button(other, "合并到编辑器").click();
    assert.equal(await area(other).inputValue(), both);
    const current = async () =>
      (await (await a.request.get(job + "/1/review.json")).json()).text;
    assert.equal(await current(), x);
    await save(other);
    assert.equal(await current(), both);
    await openHistory(a);
    assert.equal(await area(a).inputValue(), both);
    const mine = both.replace("Line 5", "本地修改"),
      latest = both.replace("Line 5", "对方修改");
    await area(a).fill(latest);
    await area(other).fill(mine);
    await save(a);
    await save(other, 409);
    assert.equal(await button(other, "合并到编辑器").count(), 0);
    const dl = other.waitForEvent("download");
    await button(other, "下载我的 Markdown").click();
    assert.equal(readFileSync(await (await dl).path(), "utf8"), mine);
    other.once("dialog", (d) => d.dismiss());
    await button(other, "放弃我的修改，载入新版").click();
    assert.equal(await area(other).inputValue(), mine);
    other.once("dialog", (d) => d.accept());
    await button(other, "放弃我的修改，载入新版").click();
    assert.equal(await area(other).inputValue(), latest);
    const archive = unzipSync(
      await (await a.request.get(job + "/DocuMind.zip")).body(),
    );
    assert.equal(Buffer.from(archive["1/document.md"]).toString(), latest);
    assert.equal(JSON.parse(Buffer.from(archive["1/report.json"])).revision, 3);
    assert.deepEqual(errors, []);
    console.log(
      "Concurrent windows, preview, manual merge, same-line conflict, download, history and ZIP passed.",
    );
  } finally {
    if (job) await a.request.delete(job, { headers: { "X-DocuMind": "1" } });
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
