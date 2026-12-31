// Exercise version ordering and the initial UI without contacting GitHub.
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const out = buildSync({
  entryPoints: ["UpdateCheck.tsx"],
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
const { isNewerRelease, UpdateCheck, startupCheck, useUpdateNotice } = lib.exports;
global.fetch = () => assert.fail("Should only check on request");
function Sample() {
  return React.createElement(UpdateCheck, {
    t: (k) => k,
    updates: useUpdateNotice(),
  });
}
assert.match(renderToStaticMarkup(React.createElement(Sample)), /checkUpdates/);
const cache = new Map();
global.localStorage = {
  getItem: (key) => cache.get(key) ?? null,
  setItem: (key, value) => cache.set(key, value),
};
const now = Date.now();
assert.equal(startupCheck(now), null);
cache.set("documind.update.enabled", "1");
assert.equal(startupCheck(now).check, true);
assert.equal(startupCheck(now + 86399999).check, false);
cache.set("documind.update.latest", "v1.0.0/evil");
assert.equal(startupCheck(now).tag, "");
cache.set("documind.update.latest", "v1.0.1");
assert.equal(startupCheck(now).tag, "v1.0.1");
assert.equal(startupCheck(now + 86400000).check, true);
cache.set("documind.update.enabled", "0");
assert.equal(startupCheck(now + 172800000), null);
global.localStorage.getItem = () => {
  throw Error("storage unavailable");
};
assert.equal(startupCheck(now), null);
assert.equal(isNewerRelease("v0.10.0", "0.9.9"), true);
assert.equal(isNewerRelease("v0.9.0", "0.9.0-rc.3+123"), true);
assert.equal(isNewerRelease("v0.9.0", "0.9.0+123"), false);
assert.equal(isNewerRelease("v0.9.0", "1.0.0-beta.1"), false);
assert.equal(isNewerRelease("v0.9.0", "0.9.0"), false);
for (const tag of ["v1.0.0-rc.1", "v1.2.0/other", "v1.2.0?x", null, "1.0.0"]) {
  assert.throws(() => isNewerRelease(tag, "0.9.0"));
}
