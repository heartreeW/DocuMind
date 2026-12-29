// Exercise the same source as both browser builds, without a DOM or test server.
const assert = require("node:assert/strict");
const { resolveObjectURL } = require("node:buffer");
const { buildSync } = require("esbuild");
const { zipSync, strToU8 } = require("fflate");
const out = buildSync({
  entryPoints: ["portable.ts"],
  platform: "node",
  format: "cjs",
  packages: "external",
  bundle: true,
  write: false,
});
const lib = { exports: {} };
new Function("require", "module", "exports", out.outputFiles[0].text)(
  require,
  lib,
  lib.exports,
);
const { readTextNote, exportNote, MiB, maxText, maxImages } = lib.exports;
let file;
global.document = {
  createElement: () => ({
    click() {
      file = new File([resolveObjectURL(this.href)], this.download);
    },
  }),
};
const timer = global.setTimeout;
global.setTimeout = (...args) => timer(...args).unref();
const png = new Blob(
  [
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
      "base64",
    ),
  ],
  { type: "image/png" },
);
async function check(text, count) {
  const pics = {};
  for (let i = 1; i <= count; i++) {
    const name = "assets/" + i + ".png";
    pics[name] = png;
    text += "\n\n![](" + name + ")";
  }
  await exportNote("行程", text, pics);
  const restored = await readTextNote(file);
  assert.equal(restored.text === text, true);
  assert.equal(Object.keys(restored.pictures || {}).length, count);
  if (count)
    assert.deepEqual(
      await restored.pictures["assets/1.png"].arrayBuffer(),
      await png.arrayBuffer(),
    );
}
(async () => {
  for (const destination of [
    './assets/1.png "ticket"',
    "<./assets/1.png> '旅程'",
    " assets/1.png (行程) ",
    "<assets/1.png>",
  ]) {
    const text = "![图](" + destination + ")";
    await exportNote("title", text, { "assets/1.png": png, "assets/2.png": png });
    const note = await readTextNote(file);
    assert.equal(note.text, text);
    assert.deepEqual(Object.keys(note.pictures), ["assets/1.png"]);
    assert.deepEqual(await note.pictures["assets/1.png"].arrayBuffer(), await png.arrayBuffer());
  }
  for (const path of ["../assets/1.png", "assets/../1.png", "https://a/1.png", "./assets/1.html"]) {
    assert.equal(lib.exports.references("![](" + path + ")").size, 0);
  }
  await check("A".repeat(MiB + 1), 0);
  await check("旅".repeat(Math.floor(maxText / 3)) + "a", 0);
  await check("test", 401);
  await check("test", maxImages);
  await assert.rejects(check("test", maxImages + 1), /bundleLimit/);
  await assert.rejects(check("a".repeat(maxText + 1), 0), /textLimit/);
  await assert.rejects(check("bad\0text", 0), /textLimit/);
  await assert.rejects(
    readTextNote(new File(["x".repeat(maxText + 1)], "x.md")),
    /textLimit/,
  );
  for (const bad of [
    "other.md",
    "../assets/1.png",
    "assets/1.html",
    "folder/2.md",
  ]) {
    const zip = zipSync(
      { "note.md": strToU8("ok"), [bad]: strToU8("x") },
      { level: 0 },
    );
    await assert.rejects(readTextNote(new File([zip], "bad.zip")), /badBundle/);
  }
  console.log(
    "MD/ZIP round trips, UTF-8 limits and unsupported archives passed.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
