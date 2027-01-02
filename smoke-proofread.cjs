// Fixture responses keep ambiguous characters reproducible across OCR engines.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(6500);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    const $ = (s) => p.locator(s);
    const btn = (name) => p.getByRole("button", { name, exact: true });
    const native = "🎯 Al is a name. Office401\n\n";
    const body = native + "Al 1O0.5%\n\nAl Ro0m302\nOffice401";
    const file = "example.pdf";
    const job = {
      done: true,
      items: [{ folder: "1", ok: true, status: "已完成", name: file }],
    };
    const occurrence = (at) => ({
      text: "Al",
      reason: "ambiguousLetter",
      suggestion: "AI",
      offsets: [at],
    });
    const images = [
      {
        path: "assets/1.png",
        status: "needs_review",
        source: "Page 1",
        checks: [
          occurrence(native.length),
          {
            text: "1O0.5%",
            region: [0.02, 0.4, 0.8, 3.1],
            rect: [0.1, 0.42, 0.8, 0.57],
            reason: "ambiguousNumber",
            suggestion: "100.5%",
            offsets: [body.indexOf("1O0")],
          },
        ],
      },
      {
        path: "assets/2.png",
        status: "needs_review",
        source: "Page 2",
        checks: [
          occurrence(body.lastIndexOf("Al")),
          {
            text: "Ro0m302",
            reason: "ambiguousCode",
            offsets: [body.indexOf("Ro0m302")],
          },
          {
            text: "Office401",
            reason: "missingSpace",
            evidence: "wordGap",
            offsets: [body.lastIndexOf("Office401")],
          },
        ],
      },
    ];
    const report = {
      images,
      revision: 0,
      pages: 2,
      formulas: [],
      analysis: [],
      warnings: [],
    };
    let saved = null,
      read = null;
    await p.goto(
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
    );
    await $(".language").selectOption("0");
    const pic = await $(".quickWrite").screenshot();
    await p.route("**/api/history", (route) =>
      route.fulfill({ json: [{ ...job, id: "proof" }] }),
    );
    await p.route("**/api/jobs**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/jobs") return route.fulfill({ json: { id: "proof" } });
      if (path.endsWith("/proof"))
        return route.fulfill({
          contentType: "text/event-stream",
          body: "data: " + JSON.stringify(job) + "\n\n",
        });
      if (path.endsWith("/region-ocr")) {
        read = route.request().postDataJSON();
        return route.fulfill({
          json: {
            numbersDiffer: true,
            readings: [
              { engine: "Apple Vision", text: "Al 1O0.5%" },
              { engine: "RapidOCR", text: "Al 100.5%" },
            ],
          },
        });
      }
      if (path.endsWith("review.json"))
        return route.fulfill({ json: { report, text: saved?.text ?? body } });
      if (path.endsWith("document.md")) {
        if (route.request().method() === "PUT") {
          saved = route.request().postDataJSON();
          assert.equal(saved.revision, report.revision);
          report.reviewPending = saved.reviewPending;
          return route.fulfill({ json: { revision: ++report.revision } });
        }
        return route.fulfill({ body });
      }
      if (path.endsWith(".png"))
        return route.fulfill({ body: pic, contentType: "image/png" });
      if (path.endsWith("text.txt")) return route.fulfill({ body: native });
      return route.abort();
    });
    await $(".quickStart input[type=file]")
      .first()
      .setInputFiles({
        name: file,
        mimeType: "application/pdf",
        buffer: Buffer.from("fixture"),
      });
    await btn("校对图片文字").click();
    await btn("编辑").click();
    const area = $(".review textarea"),
      input = $(".proofPanel input");
    assert.equal(await area.inputValue(), body);
    const labels = require("./languages.json");
    await p.setViewportSize({ width: 375, height: 800 });
    for (let i = 6; i >= 0; i--) {
      await $(".language").selectOption(String(i));
      await btn(labels.proofIndex[i]).click();
      const dialog = $(".proofIndex");
      await dialog.getByText(labels.proofNumbers[i], { exact: true }).click();
      assert.equal(await dialog.locator("li").count(), 3);
      await dialog.locator("input").fill("ro0m");
      assert.equal(await dialog.locator("li").count(), 1);
      assert(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
      await dialog.locator("li button").click();
      assert.equal(await input.inputValue(), "Ro0m302");
    }
    await btn(labels.proofIndex[0]).click();
    await $(".proofIndex li button").first().click();
    await input.fill("Custom");
    await $(".proofPriority").click();
    assert.equal(await input.inputValue(), "100.5%");
    await $(".proofPriority").click();
    await btn("上一处").click();
    assert.equal(await input.inputValue(), "Custom");
    assert.equal(await area.inputValue(), body);
    await p.setViewportSize({ width: 1250, height: 800 });
    await btn("仅修改此处").click();
    assert.equal(
      await area.inputValue(),
      native + "Custom 1O0.5%\n\nAl Ro0m302\nOffice401",
    );
    await btn("上一处").click();
    await btn("撤销此处修改").click();
    assert.equal(await area.inputValue(), body);
    await btn("仅修改此处").click();
    await p.getByTitle("还原到上次保存").click();
    assert.equal(await area.inputValue(), body);
    await btn("保留原文").click();
    assert.equal(await input.inputValue(), "100.5%");
    assert.equal(read, null);
    // Keeping the original is a decision even though no characters changed.
    await btn("保存并更新 ZIP").click();
    await $(".review a[download]").first().waitFor();
    assert.equal(saved.text, body);
    assert.equal(saved.reviewPending.length, 4);
    assert.equal(saved.reviewPending[0][0], body.indexOf("1O0"));
    await p.locator("nav").getByRole("button", { name: "任务记录" }).click();
    await $(".file button").filter({ hasText: file }).click();
    await btn("校对图片文字").click();
    await btn("编辑").click();
    assert.equal(await input.inputValue(), "100.5%");
    const crop = $(".proofSource .tableCrop");
    await crop.locator("img").waitFor();
    await btn("查看整页").click();
    assert.equal(await crop.count(), 0);
    await btn("放大原文行").click();
    const words = require("./languages.json");
    await p.setViewportSize({ width: 390, height: 800 });
    for (let i = 6; i >= 0; i--) {
      await $(".language").selectOption(String(i));
      await btn(words.proofReread[i]).waitFor();
      assert(
        await $(".proofSource").evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      );
    }
    await btn("复读这一行").click();
    await $(".proofReadings .warn").waitFor();
    assert.deepEqual(read, {
      path: "assets/1.png",
      rect: [0.1, 0.42, 0.8, 0.57],
    });
    assert.equal(await $(".proofReadings strong").count(), 2);
    assert.deepEqual(await $(".proofReadings mark").allTextContents(), [
      "O",
      "0",
    ]);
    assert.deepEqual(await $(".proofReadings .glyphName").allTextContents(), [
      "大写字母 O",
      "数字 0",
    ]);
    assert.equal(await area.inputValue(), body);
    assert.equal(await input.inputValue(), "100.5%");
    await p.setViewportSize({ width: 1250, height: 800 });
    await btn("仅修改此处").click();
    assert.equal(await $(".proofReadings").count(), 0);
    assert.match(await $(".proofPanel img").getAttribute("src"), /2\.png$/);
    await btn("仅修改此处").click();
    assert.equal(await input.inputValue(), "Ro0m302");
    assert.equal(await btn("仅修改此处").isDisabled(), true);
    await input.fill("Room302");
    assert.deepEqual(await $(".proofCompare mark").allTextContents(), ["0", "o"]);
    assert.deepEqual(await $(".proofCompare .glyphName").allTextContents(), ["数字 0", "小写字母 o"]);
    await btn("仅修改此处").click();
    const beforeGap = native + "Al 100.5%\n\nAI Room302\nOffice401";
    assert.equal(await area.inputValue(), beforeGap);
    assert.equal(await input.inputValue(), "Office401");
    assert.equal(await btn("仅修改此处").isDisabled(), true);
    await p.setViewportSize({ width: 375, height: 800 });
    for (let i = 6; i >= 0; --i) {
      await $(".language").selectOption(String(i));
      await btn(words.proofSpace[i]).click();
      assert.equal(await input.inputValue(), "Office 401");
      assert.equal(await $(".proofCompare mark").textContent(), "␣");
      assert.equal(await $(".proofCompare .glyphName").textContent(), words.readSpace[i]);
      assert.ok(await $(".proofPanel").evaluate(el=>el.scrollWidth <= el.clientWidth + 1));
      assert.equal(await area.inputValue(), beforeGap);
      if (i) await input.fill("Office401");
    }
    await btn("仅修改此处").click();
    await btn("撤销此处修改").click();
    assert.equal(await area.inputValue(), beforeGap);
    await btn("插入空格").click();
    await btn("仅修改此处").click();
    await $(".proofSummary").filter({ hasText: "已核对全部疑点" }).waitFor();
    const expected = native + "Al 100.5%\n\nAI Room302\nOffice 401";
    assert.equal(await area.inputValue(), expected);
    await area.fill(expected + "\nchanged");
    assert.equal(await $(".proof").count(), 0);
    await area.fill(expected);
    await $(".proof").waitFor();
    await btn("保存并更新 ZIP").click();
    await $(".review a[download]").first().waitFor();
    assert.deepEqual(saved, { text: expected, revision: 1, reviewPending: [] });
    assert.deepEqual(errors, []);
    console.log(
      "OCR review passed: native text, repeated words, custom correction, undo, keep, reset, edit and save.",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
