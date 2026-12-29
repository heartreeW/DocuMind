import { strToU8, zipSync, unzipSync } from "fflate";
export type Pictures = Record<string, Blob>;
export const MiB = 1024 * 1024;
export const maxText = 10 * MiB;
export const maxImages = 1000;
export const maxPayload = 110 * MiB;
export const imagePath =
  /^assets\/(?:paste-[0-9a-f]{12}|(?:page-)?\d+)\.(png|jpe?g|webp|gif|bmp|tiff)$/;

// Use one canonical asset key for preview, drafts and portable exports.
// Keep the Markdown (including the user's optional title) untouched.
export function references(text: string) {
  const refs = new Set<string>();
  const inline = /\]\(\s*(?:<((?:\.\/)?assets\/[^<>\s)]+)>|((?:\.\/)?assets\/[^<>\s)]+))(?=\s*\)|\s+["'(])/g;
  for (const match of text.matchAll(inline)) {
    const path = (match[1] || match[2]).replace(/^\.\//, "");
    if (imagePath.test(path)) refs.add(path);
  }
  return refs;
}
export function missingPictures(pictures: Pictures, text: string) {
  return Array.from(references(text)).filter(
    (path) => !(pictures[path] instanceof Blob),
  );
}
export function linkedPictures(pictures: Pictures, text: string) {
  const refs = references(text);
  return Object.fromEntries(
    Object.entries(pictures).filter(([path]) => refs.has(path)),
  );
}
export function decodeText(bytes: Uint8Array) {
  if (bytes.length > maxText) throw Error("textLimit");
  const text = new TextDecoder("utf-8", { fatal: true })
    .decode(bytes)
    .replace(/\r\n?/g, "\n");
  if (text.includes("\0")) throw Error("textLimit");
  return text;
}

export function picture(path: string, bytes: Uint8Array) {
  if (!imagePath.test(path)) throw Error("badBundle");
  const ext = path.split(".").pop();
  return new Blob([bytes.slice()], {
    type: "image/" + (ext === "jpg" ? "jpeg" : ext),
  });
}

// Only stored entries in the specific layouts written by DocuMind are accepted.
export async function storedFiles(
  file: File,
  maxSize: number,
  count: number,
  accept: (name: string, size: number) => boolean,
) {
  if (file.size > maxSize + 2 * MiB) throw Error("badBundle");
  const names = new Set<string>();
  let total = 0;
  return unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: ({ name, compression, size, originalSize }) => {
      total += size;
      if (
        names.has(name) ||
        names.size >= count ||
        compression !== 0 ||
        size !== originalSize ||
        total > maxSize ||
        !accept(name, size)
      )
        throw Error("badBundle");
      names.add(name);
      return true;
    },
  });
}

export async function importNote(file: File) {
  let title = "";
  const entries = await storedFiles(
    file,
    maxPayload,
    maxImages + 1,
    (name, size) => {
      if (imagePath.test(name)) return true;
      if (title || size > maxText || !/^[^/\\\x00-\x1f]+\.md$/i.test(name))
        return false;
      title = name;
      return true;
    },
  );
  if (!title) throw Error("badBundle");
  const text = decodeText(entries[title]);
  const pictures: Pictures = {};
  for (const path of references(text)) {
    if (entries[path]) pictures[path] = picture(path, entries[path]);
  }
  return { name: title.slice(0, -3), text, pictures };
}

export async function readTextNote(file: File) {
  if (/\.zip$/i.test(file.name)) return importNote(file);
  if (!/\.(md|markdown|txt)$/i.test(file.name) || file.size > maxText)
    throw Error("textLimit");
  return {
    name: file.name.replace(/\.[^.]+$/, ""),
    text: decodeText(new Uint8Array(await file.arrayBuffer())),
  };
}

export function safeTitle(title: string) {
  const stem = title
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
    .replace(/\.md$/i, "")
    .trim()
    .replace(/[. ]+$/, "");
  let name = Array.from(stem).slice(0, 100).join("") || "DocuMind";
  while (strToU8(name).length > 210)
    name = Array.from(name).slice(0, -1).join("");
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)
    ? "_" + name
    : name;
}
export function noteLimit(md: string, pics: Pictures) {
  const size = new Blob([md]).size;
  if (md.includes("\0") || size > maxText) return "textLimit";
  const linked = Object.values(linkedPictures(pics, md));
  return linked.length > maxImages ||
    linked.reduce((n, f) => n + f.size, size) > maxPayload
    ? "bundleLimit"
    : "";
}
export function downloadBlob(filename: string, content: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(content);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function exportNote(
  title: string,
  md: string,
  pics: Pictures,
  rescue = false,
) {
  const reason = noteLimit(md, pics);
  if (reason && !rescue) throw Error(reason);
  const links = Object.entries(linkedPictures(pics, md));
  const name = safeTitle(title);
  if (!links.length)
    return downloadBlob(
      name + ".md",
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
    );
  const entries: Record<string, Uint8Array> = { [name + ".md"]: strToU8(md) };
  for (const [path, blob] of links)
    entries[path] = new Uint8Array(await blob.arrayBuffer());
  downloadBlob(
    name + ".zip",
    new Blob([zipSync(entries, { level: 0 })], { type: "application/zip" }),
  );
}
