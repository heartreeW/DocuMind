// Run against a local DocuMind build. Cloud responses are simulated, never billed.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const words = require("./languages.json");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(6500);
    await p.addInitScript(() =>
      localStorage.setItem("documind.workspace", "full"),
    );
    await p.goto(
      "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/",
    );
    const dialog = p.locator(".modelDialog");
    const button = (name) => p.getByRole("button", { name, exact: true });
    const provider = dialog.locator("#provider");
    const choices = dialog.locator(".modelChoices select");
    const key = dialog.locator("[type=password]");
    const model = dialog.getByLabel("Model ID", { exact: true });
    const fake = "key-for-browser-test";
    let calls = 0;
    let failRefresh = false;
    let probeCount = 0;
    await p.route("**/api/test", async (route) => {
      const cfg = route.request().postDataJSON();
      if (
        cfg.provider === "loopback" &&
        process.env.TEST_ADAPTER &&
        cfg.base === process.env.TEST_ADAPTER
      )
        return route.continue();
      probeCount++;
      if (probeCount === 1) return route.fulfill({ json: { ok: true } });
      return route.abort();
    });
    await p.route("**/api/models", async (route) => {
      const cfg = route.request().postDataJSON();
      assert.deepEqual(Object.keys(cfg).sort(), [
        "account",
        "base",
        "key",
        "provider",
      ]);
      if (
        cfg.provider === "loopback" &&
        process.env.TEST_ADAPTER &&
        cfg.base === process.env.TEST_ADAPTER
      )
        return route.continue();
      calls++;
      if (failRefresh)
        return route.fulfill({ json: { models: [], error: "timeout" } });
      if (cfg.key === "slow")
        await new Promise((resolve) => setTimeout(resolve, 360));
      await route.fulfill({
        json:
          cfg.key === "expired"
            ? { models: [], error: "auth_failed" }
            : {
                imageSupport: {
                  [cfg.provider + "-1"]: "text",
                  [cfg.provider + "-2"]: "noImage",
                  [cfg.provider + "-12"]: "image",
                },
                models: Array.from(
                  { length: 15 },
                  (_, i) => cfg.provider + "-" + i,
                ),
              },
      });
    });
    for (let i = 0; i < 7; i++) {
      await p.setViewportSize({ width: i === 1 ? 1150 : 380, height: 760 });
      await p.locator(".language").selectOption(String(i));
      await button(words.center[i]).click();
      await provider.selectOption("claude");
      assert(await choices.isEnabled());
      await choices.selectOption("claude-sonnet-4-6");
      assert.equal(
        await dialog.locator(".modelCapability strong").innerText(),
        words.visionReference[i],
      );
      assert.equal(
        await dialog.locator("#modelHelp").innerText(),
        words.enterModelKey[i],
      );
      await button(words.loadModels[i]).click();
      assert(await key.evaluate((el) => el === document.activeElement));
      assert.equal(calls, 0);
      assert(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      await p.keyboard.press("Escape");
    }
    await p.setViewportSize({ width: 1150, height: 800 });
    await p.locator(".language").selectOption("1");
    await button("Models").click();
    for (const engine of [
      "openai",
      "gemini",
      "claude",
      "deepseek",
      "grok",
      "cloudflare",
      "custom",
      "loopback",
    ]) {
      await provider.selectOption(engine);
      assert.equal(await key.inputValue(), "");
      if (engine === "cloudflare") {
        await button("Load models").click();
        assert(
          await dialog
            .locator("#modelAccount")
            .evaluate((el) => el === document.activeElement),
        );
        await dialog.getByPlaceholder("Account ID").fill("f".repeat(32));
      }
      if (engine === "custom") {
        await button("Load models").click();
        assert(
          await dialog
            .locator("#modelBase")
            .evaluate((el) => el === document.activeElement),
        );
        await dialog.getByLabel("Base URL").fill("https://models.example/v1");
      }
      if (engine !== "loopback") await key.fill(fake);
      await model.fill("manual-id");
      await button("Load models").click();
      await dialog.getByRole("searchbox").waitFor();
      assert(
        await choices
          .locator('optgroup[label="Text only"]')
          .evaluate((el) => el.disabled),
      );
      assert(
        await choices
          .locator('optgroup[label="No image input"]')
          .evaluate((el) => el.disabled),
      );
      assert.equal(
        await dialog.locator(".modelCapability").getAttribute("data-kind"),
        "unknown",
      );
      await dialog.getByRole("searchbox").fill("-12");
      assert.equal(await choices.locator("option").count(), 2);
      assert.equal(await model.inputValue(), "manual-id");
      await choices.selectOption(engine + "-12");
      assert.equal(await model.inputValue(), engine + "-12");
      assert.equal(
        await dialog.locator(".modelCapability").getAttribute("data-kind"),
        "image",
      );
    }
    assert.equal(calls, 8);
    assert.equal(probeCount, 0);
    await model.fill(" loopback-1 ");
    assert(await button("Use this engine").isDisabled());
    assert(await button("Test image recognition").isDisabled());
    await model.fill("loopback-12");
    failRefresh = true;
    await button("Refresh list").click();
    await dialog.getByText(words.previousModels[1], { exact: false }).waitFor();
    assert.equal(await choices.inputValue(), "loopback-12");
    assert.equal(await choices.locator("option").count(), 16);
    failRefresh = false;
    await button("Test image recognition").click();
    await dialog.getByText(words["图片测试通过"][1]).waitFor();
    await button("Test image recognition").click();
    await dialog.getByText(words["操作失败，请检查本地服务"][1]).waitFor();
    assert.equal(
      await dialog.locator(".modelCapability").getAttribute("data-kind"),
      "image",
    );
    await provider.selectOption("claude");
    await button("Use this engine").click();
    assert(await key.evaluate((el) => el === document.activeElement));
    await key.fill(fake);
    await button("Test image recognition").click();
    assert(await model.evaluate((el) => el === document.activeElement));
    assert.equal(probeCount, 2);
    await key.fill("slow");
    await button("Load models").click();
    await provider.selectOption("gemini");
    await key.fill("expired");
    await button("Load models").click();
    await dialog.getByText(words.auth_failed[1]).waitFor();
    await p.waitForTimeout(420);
    assert(await choices.isEnabled());
    assert.equal(await choices.locator('option[value="claude-12"]').count(), 0);
    assert(await dialog.getByText(words.auth_failed[1]).isVisible());
    await model.fill("my-manual-id");
    await key.fill(fake);
    await dialog.locator(".saveProfile summary").click();
    await dialog.getByPlaceholder(words["配置名称"][1]).fill("saved-model");
    await button("Save profile").click();
    const saved = await p.evaluate(() => JSON.stringify(localStorage));
    assert(!saved.includes(fake));
    assert(saved.includes("my-manual-id"));
    console.log(
      "7 locales, 8 model menus, search, manual fallback, slow response and profile OK",
    );
    if (process.env.TEST_ADAPTER) {
      await provider.selectOption("loopback");
      await dialog.getByLabel("Base URL").fill(process.env.TEST_ADAPTER);
      await button("Load models").click();
      await choices.selectOption("anonymous");
      await button("Test image recognition").click();
      await dialog.getByText("Image test passed").waitFor({ timeout: 30000 });
      assert.equal(
        await dialog.locator(".modelCapability").getAttribute("data-kind"),
        "passed",
      );
      await choices.selectOption("no-image");
      assert.equal(
        await dialog.locator(".modelCapability").getAttribute("data-kind"),
        "unknown",
      );
      await choices.selectOption("anonymous");
      assert.equal(
        await dialog.locator(".modelCapability").getAttribute("data-kind"),
        "passed",
      );
      assert.equal(await dialog.getByText("Image test passed").count(), 0);
      await key.fill("demo-only-4ce");
      assert.equal(
        await dialog.locator(".modelCapability").getAttribute("data-kind"),
        "unknown",
      );
      await button("Load models").click();
      await choices.selectOption("no-image");
      await button("Test image recognition").click();
      await dialog.getByText(words.digits_wrong[1]).waitFor();
      const image = await p.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 1050;
        c.height = 200;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = "black";
        ctx.font = "78px Helvetica";
        ctx.fillText("Payment received 1412", 36, 120);
        return c.toDataURL().split(",")[1];
      });
      for (const [id, source] of [
        ["anonymous", "Local model"],
        ["no-image", "On-device OCR"],
      ]) {
        if (id === "no-image") {
          await button("Models").click();
          await provider.selectOption("loopback");
          await dialog.getByLabel("Base URL").fill(process.env.TEST_ADAPTER);
        }
        await key.fill(id === "anonymous" ? "" : "demo-only-4ce");
        await button("Load models").click();
        await choices.selectOption(id);
        await button("Use this engine").click();
        await p.locator("input[type=file]").setInputFiles({
          name: "test.png",
          mimeType: "image/png",
          buffer: Buffer.from(image, "base64"),
        });
        await p.getByRole("button", { name: /^Convert files/ }).click();
        await p
          .getByRole("button", { name: /^Quality report/ })
          .click({ timeout: 30000 });
        await p.getByText("Text source · " + source).waitFor();
        console.log("Verified adopted text source", source);
        await p.reload();
      }
      console.log(
        "Live localhost list + generated image passed and non-vision failed as expected",
      );
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
