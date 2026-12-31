// Read-only, single-volume ZIP32 for local notes. Callers decide which names
// constitute a note. No entry is ever expanded to a filesystem path.
type Entry = { name: string; size: number };
export type NoteArchive = {
  entries: readonly Readonly<Entry>[];
  read: (
    name: string,
    signal?: AbortSignal,
  ) => Promise<Uint8Array<ArrayBuffer>>;
};

type Member = Entry & {
  flags: number;
  method: number;
  packed: number;
  crc: number;
  offset: number;
  nameBytes: number;
  data: number;
};

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const u16 = (v: DataView, i: number) => v.getUint16(i, true);
const u32 = (v: DataView, i: number) => v.getUint32(i, true);

function valid(ok: boolean) {
  if (!ok) throw Error("badBundle");
}

async function range(file: Blob, start: number, end: number) {
  valid(start >= 0 && start <= end && end <= file.size);
  return new DataView(await file.slice(start, end).arrayBuffer());
}

async function directory(
  file: Blob,
  maxSize: number,
  maxEntries: number,
  signal?: AbortSignal,
) {
  // Thousands of images in a DocuMind batch add two headers per file.
  const overhead = Math.max(2 * 1024 * 1024, maxEntries * 256);
  valid(file.size >= 22 && file.size <= maxSize + overhead);
  // The end-of-directory record has a variable-length archive comment.
  const start = Math.max(0, file.size - 22 - 0xffff);
  const tail = await range(file, start, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0) {
    if (
      u32(tail, end) === 0x06054b50 &&
      end + 22 + u16(tail, end + 20) === tail.byteLength
    )
      break;
    end--;
  }
  valid(end >= 0 && u32(tail, end + 4) === 0);
  const count = u16(tail, end + 10);
  const length = u32(tail, end + 12);
  const offset = u32(tail, end + 16);
  valid(
    count > 0 &&
      count < 0xffff &&
      count <= maxEntries &&
      count === u16(tail, end + 8) &&
      length <= overhead &&
      offset + length === start + end,
  );
  const index = await range(file, offset, offset + length);
  const members = new Map<string, Member>();
  let pos = 0,
    total = 0;
  for (let i = 0; i < count; i++) {
    valid(u32(index, pos) === 0x02014b50 && u16(index, pos + 34) === 0);
    const flags = u16(index, pos + 8);
    const method = u16(index, pos + 10);
    const crc = u32(index, pos + 16);
    const packed = u32(index, pos + 20);
    const size = u32(index, pos + 24);
    const nameBytes = u16(index, pos + 28);
    const local = u32(index, pos + 42);
    // Permit UTF-8, the optional data descriptor and DEFLATE level bits.
    total += size;
    if (total > maxSize) throw Error("bundleArchiveLimit");
    valid(
      (flags & ~0x080e) === 0 &&
        size < 0xffffffff &&
        (method === 0 ? packed === size : method === 8 && packed > 0),
    );
    const name = utf8.decode(new Uint8Array(index.buffer, pos + 46, nameBytes));
    valid(nameBytes > 0 && !name.includes("\0") && !members.has(name));
    members.set(name, {
      name,
      size,
      flags,
      method,
      packed,
      crc,
      offset: local,
      nameBytes,
      data: 0,
    });
    pos += 46 + nameBytes + u16(index, pos + 30) + u16(index, pos + 32);
  }
  valid(pos === length);
  // Central-directory order can differ from the physical order. Require each
  // record to fit exactly between its own header and the next boundary.
  const sorted = [...members.values()].sort((a, b) => a.offset - b.offset);
  valid(sorted[0].offset === 0);
  for (let i = 0; i < sorted.length; i += 16) {
    signal?.throwIfAborted();
    await Promise.all(
      sorted
        .slice(i, i + 16)
        .map((m, j) =>
          localHeader(file, m, sorted[i + j + 1]?.offset ?? offset),
        ),
    );
  }
  return members;
}

async function localHeader(file: Blob, m: Member, next: number) {
  const afterName = m.offset + 30 + m.nameBytes;
  valid(afterName <= next);
  const h = await range(file, m.offset, afterName);
  valid(
    u32(h, 0) === 0x04034b50 &&
      u16(h, 6) === m.flags &&
      u16(h, 8) === m.method &&
      u16(h, 26) === m.nameBytes &&
      utf8.decode(new Uint8Array(h.buffer, 30)) === m.name,
  );
  m.data = afterName + u16(h, 28);
  const end = m.data + m.packed;
  const descriptor = !!(m.flags & 8);
  const values = [m.crc, m.packed, m.size];
  for (const [i, value] of values.entries()) {
    const header = u32(h, 14 + 4 * i);
    valid(header === value || (descriptor && header === 0));
  }
  if (!descriptor) return valid(end === next);
  // Streaming ZIP writers append the CRC and sizes, optionally with a marker.
  valid(next - end === 12 || next - end === 16);
  const trailer = await range(file, end, next);
  const p = trailer.byteLength - 12;
  valid(!p || u32(trailer, 0) === 0x08074b50);
  valid(values.every((v, i) => u32(trailer, p + 4 * i) === v));
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

async function readMember(file: Blob, m: Member, signal?: AbortSignal) {
  // Feed the native decoder in small pieces so even a false size declaration
  // cannot cause a whole compressed archive to inflate in one write.
  signal?.throwIfAborted();
  const bytes = new Uint8Array(m.size);
  const limit = m.data + m.packed;
  let offset = m.data;
  let buffer = new Uint8Array(0);
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      if (!buffer.length) {
        if (offset === limit) return controller.close();
        const next = Math.min(limit, offset + 262144);
        buffer = new Uint8Array(await file.slice(offset, next).arrayBuffer());
        offset = next;
      }
      const n = m.method ? 8192 : buffer.length;
      controller.enqueue(buffer.subarray(0, n));
      buffer = buffer.subarray(n);
    },
  });
  const stream = m.method
    ? source.pipeThrough(new DecompressionStream("deflate-raw"))
    : source;
  const reader = stream.getReader();
  let written = 0,
    crc = -1,
    lastYield = performance.now();
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      valid(written + value.length <= m.size);
      bytes.set(value, written);
      written += value.length;
      for (let i = 0; i < value.length; i++)
        crc = (crc >>> 8) ^ crcTable[(crc ^ value[i]) & 255];
      if (performance.now() - lastYield > 16) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  valid(written === m.size && ~crc >>> 0 === m.crc);
  return bytes;
}

export async function openNoteArchive(
  file: Blob,
  maxSize: number,
  maxEntries: number,
  signal?: AbortSignal,
): Promise<NoteArchive> {
  try {
    const members = await directory(file, maxSize, maxEntries, signal);
    return {
      entries: [...members.values()].map(({ name, size }) => ({ name, size })),
      async read(name, signal) {
        try {
          const member = members.get(name);
          if (member) return await readMember(file, member, signal);
        } catch {
          // Do not expose input data or native decoder messages in the UI.
        }
        throw Error("badBundle");
      },
    };
  } catch (e) {
    if (e instanceof Error && e.message === "bundleArchiveLimit") throw e;
    throw Error("badBundle");
  }
}
