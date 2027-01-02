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
for (const ending of ["", "  \nOther text"]) {
  const hardBreaks = prefix + [line, line, line].join("  \n") + ending;
  const secondAt = prefix.length + line.length + 3;
  const thirdAt = secondAt + line.length + 3;
  const duplicate = collectFindings(
    [
      {
        path: "assets/1.png",
        checks: [
          { text: line, reason: "duplicateLine", offsets: [secondAt, thirdAt] },
        ],
      },
    ],
    hardBreaks,
  );
  const remove = new Map([
    [secondAt, ""],
    [thirdAt, ""],
  ]);
  assert.equal(
    patchFindings(hardBreaks, duplicate, remove),
    prefix + line + ending,
  );
  remove.delete(secondAt);
  assert.equal(
    patchFindings(hardBreaks, duplicate, remove),
    prefix + line + "  \n" + line + ending,
  );
  remove.clear();
  assert.equal(patchFindings(hardBreaks, duplicate, remove), hardBreaks);
}
const label = prefix + "Bo0k411";
const evidence = collectFindings(
  [
    {
      path: "assets/1.png",
      checks: [
        {
          text: "Bo0k411",
          reason: "ambiguousCode",
          evidence: "matchingGlyph",
          suggestion: "Book411",
          offsets: [prefix.length],
        },
      ],
    },
  ],
  label,
);
assert.equal(evidence[0].evidence, "matchingGlyph");
assert.equal(patchFindings(label, evidence, new Map()), label);
assert.equal(
  patchFindings(
    label,
    evidence,
    new Map([[prefix.length, evidence[0].suggestion]]),
  ),
  prefix + "Book411",
);
console.log(
  "OCR review verified for adjacent duplicates, undo, stale offsets and non-BMP text.",
);

const { remainingFindings, rebaseFindings, mergeEdits } = lib.exports;
const choices = new Map([
  [second, ""],
  [third, line],
]);
const updated = patchFindings(original, findings, choices);
const pending = remainingFindings(original, findings, choices);
assert.deepEqual(pending, [[year, updated.indexOf("2O2S")]]);
assert.deepEqual(
  collectFindings(images, updated, pending).map((i) => i.origin),
  [year],
);
assert.deepEqual(
  rebaseFindings(images, updated, "🎯 new\n" + updated, pending),
  [[year, updated.indexOf("2O2S") + 7]],
);
assert.deepEqual(rebaseFindings(images, updated, updated + "!", pending), []);
assert.deepEqual(rebaseFindings(images, updated, updated, []), []);
assert.deepEqual(
  rebaseFindings(images, updated, updated + "\n2O2S年", pending),
  [],
);
const three = "one\ntwo\nthree";
assert.equal(
  mergeEdits(three, "ONE\ntwo\nthree", "one\ntwo\nTHREE"),
  "ONE\ntwo\nTHREE",
);
assert.equal(mergeEdits(three, "ONE\ntwo\nthree", "1\ntwo\nthree"), undefined);
assert.equal(mergeEdits(three, three, "new"), "new");
assert.equal(mergeEdits(three, "new", "new"), "new");
assert.equal(mergeEdits("a\na\nb", "a\nb", "X\na\nb"), undefined);
console.log(
  "Review progress, conservative rebasing and explicit merge verified.",
);
const movedImages = [
  {
    path: "1.png",
    checks: [{ text: "Al", reason: "ambiguousLetter", offsets: [0] }],
  },
];
assert.deepEqual(rebaseFindings(movedImages, "Al", "Header\nAl"), [[0, 7]]);
assert.deepEqual(rebaseFindings(movedImages, "Al", "Al\nAl"), []);

// A repeated label must stay individually addressable even at the review cap.
{
  const api = { exports: {} };
  const js = buildSync({
    entryPoints: ["proofIndex.tsx"], platform:"node", format:"cjs",
    packages:"external", bundle:true, write:false,
  }).outputFiles[0].text;
  new Function("require","module","exports",js)(require,api,api.exports);
  const { matchingChecks } = api.exports;
  const labels = Array.from({length:5000},(_,i)=>({
    text: "A1", at: 3*i, path: "assets/"+(i+1)+".png", source:"Page "+(i+1),
  }));
  const text = "A1\n".repeat(5000);
  const choices = new Map([[0,"AI"],[3,"A1"]]);
  const find = (filter,query="")=>matchingChecks(labels,choices,text,filter,query);
  assert.deepEqual(find("proofReviewed"),[0,1]);
  assert.equal(find("proofNumbers").length,4998);
  assert.deepEqual(find("all","AI"),[0]);
  assert.deepEqual(find("待核对","PAGE 5000"),[4999]);
  assert.deepEqual(find("all","assets/125.png"),[124]);
  assert.deepEqual(find("all","no such code"),[]);
}
