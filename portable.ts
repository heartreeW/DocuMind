import { openNoteArchive, type NoteArchive } from "./noteArchive";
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
  const inline =
    /\]\(\s*(?:<((?:\.\/)?assets\/[^<>\s)]+)>|((?:\.\/)?assets\/[^<>\s)]+))(?=\s*\)|\s+["'(])/g;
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

// Draft backups remain restricted to the stored layout written by DocuMind.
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

export type BundleItem = {
  name: string;
  unavailable?: "bundleFailed" | "textLimit" | "bundleMissing";
  open: (
    signal?: AbortSignal,
  ) => Promise<{ name: string; text: string; pictures: Pictures }>;
};

// A Finder or Explorer archive may add a containing folder and metadata.
// Never take the Markdown path or an image path from a manifest field.
function bundlePaths(archive: NoteArchive) {
  const files = new Map<string, number>();
  for (const { name, size } of archive.entries) {
    const directory = name.endsWith("/");
    const path = directory ? name.slice(0, -1) : name;
    if (
      !path ||
      path.length > 1024 ||
      /[\\:\x00-\x1f\x7f]/.test(path) ||
      path.split("/").some((s) => !s || s === "." || s === "..")
    )
      throw Error("badBundle");
    if (directory) {
      if (size) throw Error("badBundle");
      continue;
    }
    if (path.startsWith("__MACOSX/") || /(^|\/)\.DS_Store$/.test(path))
      continue;
    files.set(path, size);
  }
  const all = Array.from(files.keys());
  const first = all[0]?.split("/")[0];
  const prefix =
    all.length && all.every((p) => p.startsWith(first + "/"))
      ? first + "/"
      : "";
  const paths = new Map(
    all.map((p) => [p.slice(prefix.length), files.get(p)!]),
  );
  return {
    paths,
    read: (name: string, signal?: AbortSignal) =>
      archive.read(prefix + name, signal),
  };
}

const maxBatch = 512 * MiB;

export async function openNoteBundle(
  file: File,
  signal?: AbortSignal,
): Promise<BundleItem[]> {
  if (file.size > maxBatch + 5 * MiB) throw Error("bundleArchiveLimit");
  const archive = await openNoteArchive(
    file,
    maxBatch,
    20 * (maxImages + 6) + 2,
    signal,
  );
  const { paths, read } = bundlePaths(archive);
  if (paths.has("DocuMind.json")) throw Error("bundleBackup");

  function entry(
    name: string,
    document: string,
    dir = "",
    problem?: BundleItem["unavailable"],
  ): BundleItem {
    const size = paths.get(document);
    const unavailable =
      problem ??
      (size === undefined
        ? "bundleMissing"
        : size > maxText
          ? "textLimit"
          : undefined);
    return {
      name,
      unavailable,
      async open(signal) {
        if (unavailable) throw Error(unavailable);
        const text = decodeText(await read(document, signal));
        const links = Array.from(references(text)).filter((p) =>
          paths.has(dir + p),
        );
        if (
          links.length > maxImages ||
          links.reduce((n, p) => n + paths.get(dir + p)!, size!) > maxPayload
        )
          throw Error("bundleLimit");
        const pictures: Pictures = {};
        for (const path of links) {
          pictures[path] = picture(path, await read(dir + path, signal));
        }
        return { name, text, pictures };
      },
    };
  }

  if (!paths.has("manifest.json")) {
    const titles = [...paths.keys()].filter((path) => !imagePath.test(path));
    const [title] = titles;
    if (titles.length !== 1 || !/^[^/]+\.md$/i.test(title))
      throw Error("badBundle");
    if (
      paths.size > maxImages + 1 ||
      [...paths.values()].reduce((n, size) => n + size, 0) > maxPayload
    )
      throw Error("bundleLimit");
    return [entry(title.slice(0, -3), title)];
  }

  // The full download may contain failed documents or repeated filenames.
  // Numbered folders, never original filenames, identify a result.
  if (paths.get("manifest.json")! > MiB) throw Error("badBundle");
  let batch: unknown;
  try {
    batch = JSON.parse(decodeText(await read("manifest.json", signal)));
  } catch {
    throw Error("badBundle");
  }
  if (!Array.isArray(batch) || !batch.length || batch.length > 20)
    throw Error("badBundle");
  const folders = new Set<string>();
  const choices = batch.map((item) => {
    if (
      !item ||
      typeof item.name !== "string" ||
      !item.name.trim() ||
      item.name.length > 1024 ||
      /[\/\\\x00-\x1f\x7f]/.test(item.name) ||
      typeof item.folder !== "string" ||
      !/^(?:[1-9]|1[0-9]|20)$/.test(item.folder) ||
      folders.has(item.folder) ||
      typeof item.ok !== "boolean"
    )
      throw Error("badBundle");
    folders.add(item.folder);
    const dir = item.folder + "/";
    const name = item.name.replace(/\.[^.]+$/, "") || item.name;
    const note = entry(
      name,
      dir + "document.md",
      dir,
      !item.ok || item.status === "failed" ? "bundleFailed" : undefined,
    );
    return { ...note, name: item.name };
  });
  for (const path of paths.keys()) {
    if (path === "manifest.json") continue;
    const [folder, ...parts] = path.split("/");
    const relative = parts.join("/");
    if (
      !folders.has(folder) ||
      (!["document.md", "report.json"].includes(relative) &&
        !imagePath.test(relative))
    )
      throw Error("badBundle");
  }
  return choices;
}

export async function importNote(file: File) {
  const choices = await openNoteBundle(file);
  if (choices.length !== 1) throw Error("oneText");
  return choices[0].open();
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
