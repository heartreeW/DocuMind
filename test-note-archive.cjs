// Exercise the read-only note importer with stored, deflated and streaming ZIPs.
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");
const { Zip, ZipDeflate, ZipPassThrough, zipSync, strToU8 } = require("fflate");
const { outputFiles } = buildSync({
  entryPoints: ["noteArchive.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  write: false,
});
const lib = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(
  require,
  lib,
  lib.exports,
);
const { openNoteArchive } = lib.exports;
const open = (bytes, limit = 4 * 1024 * 1024, count = 10) =>
  openNoteArchive(new Blob([bytes]), limit, count);
const sample = strToU8("第一页\n\n![](assets/1.png)\n");
const entry = "测试.md";
const single = (level) => Buffer.from(zipSync({ [entry]: sample }, { level }));
const central = (bytes) => bytes.readUInt32LE(bytes.length - 6);

function streaming(names, Handler = ZipDeflate) {
  const pieces = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    pieces.push(data);
  });
  for (const name of names) {
    const stream = new Handler(name);
    zip.add(stream);
    stream.push(sample.subarray(0, 4));
    stream.push(sample.subarray(4), true);
  }
  zip.end();
  return Buffer.concat(pieces);
}

async function exercise() {
  for (const level of [0, 1, 6, 9]) {
    const archive = await open(single(level), sample.length, 1);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(archive.read(entry, controller.signal), /badBundle/);
    assert.deepEqual(archive.entries, [{ name: entry, size: sample.length }]);
    assert.deepEqual(await archive.read(entry), sample);
    await assert.rejects(archive.read("missing.md"), /badBundle/);
  }
  for (const Handler of [ZipDeflate, ZipPassThrough]) {
    const bytes = streaming([entry], Handler);
    assert.deepEqual(await (await open(bytes)).read(entry), sample);
    const offset = central(bytes);
    // ZIP permits a data descriptor without the four-byte signature.
    const bare = Buffer.concat([
      bytes.subarray(0, offset - 16),
      bytes.subarray(offset - 12),
    ]);
    bare.writeUInt32LE(offset - 4, bare.length - 6);
    assert.deepEqual(await (await open(bare)).read(entry), sample);
    bytes[offset - 1] ^= 1;
    await assert.rejects(open(bytes), /badBundle/);
  }

  const batch = streaming(["1/document.md", "2/document.md"]);
  await assert.rejects(open(batch, sample.length, 2), /bundleArchiveLimit/);
  await assert.rejects(open(batch, sample.length * 2, 1), /badBundle/);
  await assert.rejects(open(streaming([entry, entry])), /badBundle/);
  await assert.rejects(open(batch.subarray(0, -1)), /badBundle/);
  await assert.rejects(open(Buffer.alloc(20)), /badBundle/);

  // The compressed stream must finish cleanly even when both headers agree
  // with a truncated payload and the end record is in the expected position.
  const full = single(6);
  const index = central(full);
  const truncated = Buffer.concat([
    full.subarray(0, index - 1),
    full.subarray(index),
  ]);
  const packed = full.readUInt32LE(18) - 1;
  truncated.writeUInt32LE(index - 1, truncated.length - 6);
  truncated.writeUInt32LE(packed, 18);
  truncated.writeUInt32LE(packed, index - 1 + 20);
  const short = await open(truncated);
  await assert.rejects(short.read(entry), /badBundle/);

  // The index is checked before reading any payload, even an unselected one.
  for (const change of [
    (b) => {
      b[0] ^= 1;
    },
    (b) => {
      b[30] ^= 1;
    },
    (b, c) => {
      b[30] = b[c + 46] = 255;
    },
    (b, c) => {
      b[6] |= 1;
      b[c + 8] |= 1;
    },
    (b, c) => {
      b[8] = b[c + 10] = 99;
    },
    (b, c) => {
      b[c + 34] = 1;
    },
    (b, c) => {
      b[c + 42] = 1;
    },
    (b, c) => {
      b[c + 16] ^= 1;
    },
    (b) => {
      b[b.length - 18] = 1;
    },
    (b) => {
      b[b.length - 6] ^= 1;
    },
    (b) => {
      b[b.length - 2] = 1;
    },
  ]) {
    const bytes = single(6);
    change(bytes, central(bytes));
    await assert.rejects(open(bytes), /badBundle/);
  }

  const two = Buffer.from(
    zipSync(
      {
        "bad.md": sample,
        "good.md": sample,
      },
      { level: 0 },
    ),
  );
  two[30 + "bad.md".length] ^= 1;
  const archived = await open(two);
  assert.deepEqual(await archived.read("good.md"), sample);
  await assert.rejects(archived.read("bad.md"), /badBundle/);

  // Even consistent metadata cannot override the length or CRC of actual data.
  for (const delta of [-1, 0, 1]) {
    const bytes = single(6);
    const index = central(bytes);
    bytes.writeUInt32LE(sample.length + delta, 22);
    bytes.writeUInt32LE(sample.length + delta, index + 24);
    if (!delta) {
      bytes[14] ^= 1;
      bytes[index + 16] ^= 1;
    }
    const bad = await open(bytes);
    await assert.rejects(bad.read(entry), /badBundle/);
  }

  const content = new Uint8Array(2 * 1024 * 1024);
  const zipped = Buffer.from(zipSync({ [entry]: content }));
  assert.deepEqual(await (await open(zipped)).read(entry), content);
  zipped.writeUInt32LE(1, 22);
  zipped.writeUInt32LE(1, central(zipped) + 24);
  const oversized = await open(zipped, 1);
  await assert.rejects(oversized.read(entry), /badBundle/);

  // Keep the input as a Blob and allow per-item access without loading the
  // rest. Use incompressible data to span multiple decoder input chunks.
  const noisy = require("node:crypto").randomBytes(600000);
  const big = zipSync({ "1/document.md": sample, "2/assets/1.png": noisy });
  class MeteredFile extends Blob {
    total = 0;
    arrayBuffer() {
      throw Error("whole archive read");
    }
    slice(...args) {
      const chunk = super.slice(...args);
      this.total += chunk.size;
      return chunk;
    }
  }
  const file = new MeteredFile([big]);
  const lazy = await openNoteArchive(file, 650000, 2);
  assert.deepEqual(await lazy.read("1/document.md"), sample);
  assert(file.total < 70000);
  assert.deepEqual(Buffer.from(await lazy.read("2/assets/1.png")), noisy);
  console.log(
    "ZIP metadata, limits, streaming, lazy access, byte counts and CRC passed.",
  );
}

exercise().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
