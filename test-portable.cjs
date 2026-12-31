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
    await exportNote("title", text, {
      "assets/1.png": png,
      "assets/2.png": png,
    });
    const note = await readTextNote(file);
    assert.equal(note.text, text);
    assert.deepEqual(Object.keys(note.pictures), ["assets/1.png"]);
    assert.deepEqual(
      await note.pictures["assets/1.png"].arrayBuffer(),
      await png.arrayBuffer(),
    );
  }
  for (const path of [
    "../assets/1.png",
    "assets/../1.png",
    "https://a/1.png",
    "./assets/1.html",
  ]) {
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
  const { openNoteBundle } = lib.exports;
  const zipFile = (entries) => new File([zipSync(entries)], "report.zip");
  const nested = await readTextNote(
    zipFile({
      "报告/": new Uint8Array(),
      "报告/笔记.md": strToU8("![](assets/1.png)"),
      "报告/assets/1.png": new Uint8Array(await png.arrayBuffer()),
      "报告/.DS_Store": strToU8("x"),
      "__MACOSX/报告/._笔记.md": strToU8("x"),
    }),
  );
  assert.equal(nested.name, "笔记");
  assert.deepEqual(
    await nested.pictures["assets/1.png"].arrayBuffer(),
    await png.arrayBuffer(),
  );
  const item = { name: "报告.pdf", folder: "1", ok: true };
  const manifest = (...items) => strToU8(JSON.stringify(items));
  const entries = {
    "manifest.json": manifest(
      item,
      { ...item, folder: "2", ok: false },
      { ...item, folder: "3" },
      { ...item, folder: "4" },
    ),
    "1/document.md": strToU8("![](assets/1.png)"),
    "1/assets/1.png": strToU8("first"),
    "2/report.json": strToU8("{}"),
    "3/document.md": strToU8("![](assets/1.png)\n"),
    "3/assets/1.png": strToU8("third"),
    "3/assets/2.png": strToU8("unlinked"),
  };
  const choices = await openNoteBundle(zipFile(entries));
  assert.equal(choices.length, 4);
  assert.equal(choices[2].name, item.name);
  const chosen = await choices[2].open();
  assert.equal(chosen.name, "报告");
  assert.equal(chosen.text, "![](assets/1.png)\n");
  assert.equal(await chosen.pictures["assets/1.png"].text(), "third");
  assert.deepEqual(Object.keys(chosen.pictures), ["assets/1.png"]);
  await assert.rejects(choices[1].open(), /bundleFailed/);
  await assert.rejects(choices[3].open(), /bundleMissing/);
  await assert.rejects(readTextNote(zipFile(entries)), /oneText/);
  await assert.rejects(
    openNoteBundle(zipFile({ "DocuMind.json": manifest() })),
    /bundleBackup/,
  );
  for (const m of [
    manifest(),
    manifest(item, item),
    manifest({ ...item, folder: "../1" }),
    manifest({ ...item, name: "../a" }),
    manifest({ ...item, ok: "true" }),
  ]) {
    await assert.rejects(
      openNoteBundle(zipFile({ "manifest.json": m })),
      /badBundle/,
    );
  }
  for (const bad of [
    "1/extra.js",
    "3/../assets/2.png",
    "9/document.md",
    "1\\document.md",
  ]) {
    await assert.rejects(
      openNoteBundle(zipFile({ ...entries, [bad]: strToU8("x") })),
      /badBundle/,
    );
  }
  const big = await openNoteBundle(
    zipFile({ ...entries, "1/document.md": new Uint8Array(maxText + 1) }),
  );
  await assert.rejects(big[0].open(), /textLimit/);
  assert.equal((await big[2].open()).text, chosen.text);
  console.log(
    "MD/ZIP round trips, UTF-8 limits and unsupported archives passed.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
