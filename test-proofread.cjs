// Verify offset-based OCR review against the same functions used by the UI.
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");
const out = buildSync({
  entryPoints: ["proofread.tsx"],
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
const { collectFindings, patchFindings } = lib.exports;
const line = "Review this repeated sentence.";
const prefix = "🎯 " + line + "\n\n![image](assets/1.png)\n\n";
const suffix = "\n2O2S年";
const original = prefix + [line, line, line].join("\n") + suffix;
const second = prefix.length + line.length + 1;
const third = second + line.length + 1;
const year = original.indexOf("2O2S");
const images = [
  {
    path: "assets/1.png",
    checks: [
      {
        text: line,
        reason: "duplicateLine",
        offsets: [third, second, second, -1, prefix.length],
      },
      { text: "2O2S", reason: "ambiguousNumber", offsets: [year] },
      { text: "O2", reason: "ambiguousCode", offsets: [year + 1] },
    ],
  },
];
const findings = collectFindings(images, original);
assert.deepEqual(
  findings.map((item) => item.at),
  [second, third, year],
);
const changes = new Map();
const render = () => patchFindings(original, findings, changes);
assert.equal(render(), original);
changes.set(second, "");
assert.equal(render(), prefix + line + "\n" + line + suffix);
changes.set(third, "");
assert.equal(render(), prefix + line + suffix);
changes.set(year, "2025");
assert.equal(render(), prefix + line + "\n2025年");
changes.delete(second);
changes.set(third, line);
changes.delete(year);
assert.equal(render(), original);
const stale = original.replaceAll(line, line.slice(0, -1) + "!");
assert.deepEqual(
  collectFindings(images, stale).map((item) => item.at),
  [year],
);
console.log(
  "OCR review verified for adjacent duplicates, undo, stale offsets and non-BMP text.",
);
