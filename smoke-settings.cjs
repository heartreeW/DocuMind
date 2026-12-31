// In-memory endpoints only. No system credential store, GitHub or model calls.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const words = require("./languages.json");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage({ viewport: { width: 950, height: 780 } });
    p.setDefaultTimeout(5500);
    const url = "http://127.0.0.1:" + (process.env.DOCUMIND_PORT || 8765) + "/";
    await p.addInitScript(() =>
      localStorage.setItem("documind.workspace", "full"),
    );
    const secret = "synthetic-not-a-real-key";
    const errors = [],
      saved = new Set(),
      actions = [];
    let checks = 0,
      loads = 0;
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    await p.route("**/api/health", (route) =>
      route.fulfill({ json: { online: true, engine: "Test", vault: true } }),
    );
    await p.route("**/api/credentials/**", (route) => {
      const action = route.request().url().split("/").pop();
      actions.push(action);
      const cfg = route.request().postDataJSON();
      const id = JSON.stringify([cfg.provider, cfg.account, cfg.base]);
      if (action === "save") {
        assert.equal(cfg.key, secret);
        saved.add(id);
      } else {
        assert(!("key" in cfg));
        if (action === "forget") saved.delete(id);
      }
      return route.fulfill({ json: { saved: saved.has(id) } });
    });
    await p.route("**/api/models", (route) => {
      const cfg = route.request().postDataJSON();
      assert.equal(cfg.provider, "openai");
      assert.equal(cfg.key, "");
      assert.equal(cfg.useSaved, true);
      loads++;
      return route.fulfill({ json: { models: ["demo"] } });
    });
    await p.route("**/api/updates/latest", (route) => {
      checks++;
      assert(!route.request().postData());
      return route.fulfill({ json: { tag: "v9.0.1" } });
    });
    await p.goto(url);
    const btn = (name) => p.getByRole("button", { name, exact: true });
    await btn("Models").click();
    const provider = p.locator("#provider"),
      key = p.locator("#modelKey");
    await provider.selectOption("openai");
    await key.fill(secret);
    await btn(words.vaultSave[1]).click();
    await btn(words.vaultStop[1]).waitFor();
    assert.equal(await key.inputValue(), "");
    await btn("Load models").click();
    await p.locator("#modelHelp").waitFor();
    await btn(words.vaultStop[1]).click();
    assert.equal(loads, 1);
    await provider.selectOption("claude");
    await btn(words.vaultSelect[1]).click();
    await p.getByText(words.vaultNone[1], { exact: true }).waitFor();
    await provider.selectOption("openai");
    await btn(words.vaultSelect[1]).click();
    await btn(words.vaultRemove[1]).click();
    await p.getByText(words.vaultRemoved[1], { exact: true }).waitFor();
    assert.equal(saved.size, 0);
    assert.deepEqual(actions, ["save", "select", "select", "forget"]);
    assert(
      !(
        await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
      ).includes(secret),
    );
    await p.keyboard.press("Escape");
    assert.equal(checks, 0);
    await btn(words["使用帮助"][1]).click();
    await p.getByRole("checkbox", { name: words.autoUpdates[1] }).check();
    await p.reload();
    await p.getByText("v9.0.1", { exact: true }).waitFor();
    assert.equal(checks, 1);
    await p.reload();
    await p.getByText("v9.0.1", { exact: true }).waitFor();
    assert.equal(checks, 1);
    assert.deepEqual(errors, []);
    console.log(
      "Credential opt-in, provider isolation, removal and once-daily update notice passed with mock endpoints.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
