import { strToU8, zipSync } from "fflate";
import { pictureStore } from "./pictures";
import {
  MiB,
  storedFiles,
  decodeText,
  linkedPictures,
  missingPictures,
  imagePath,
  picture,
  noteLimit,
  downloadBlob,
  type Pictures,
} from "./portable";

export type SavedVersion = {
  id: string;
  time: number;
  name: string;
  excerpt: string;
  images: number;
};
export type Draft = {
  category?: string;
  versions?: SavedVersion[];
  starred?: boolean;
  paths?: string[];
  name: string;
  text: string;
  time: number;
  revision: string;
};
type Entry = {
  category?: string;
  name: string;
  time: number;
  starred: boolean;
  files: Record<string, string>;
};
const maxBackup = 128 * MiB;
const maxFiles = 4096;
const maxNotes = 500;
const manifest = "DocuMind.json";
const dir = (i: number) => "notes/" + String(i + 1).padStart(4, "0") + "/";
async function checksum(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", bytes.slice());
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

// Each subfolder is readable as plain Markdown even without DocuMind.
export async function backupDrafts(
  items: { key: string; revision: string }[],
  read: (key: string) => Draft | null,
) {
  const entries: Record<string, Uint8Array> = {};
  const notes: Entry[] = [];
  let total = 0,
    count = 0;
  if (items.length > maxNotes) throw Error("backupLimit");
  for (const { key, revision } of items) {
    const d = read(key);
    if (!d || d.revision !== revision) throw Error("draftChanged");
    const pics = d.paths?.length ? await pictureStore(key) : {};
    if (missingPictures(pics, d.text).length) throw Error("backupMissing");
    if (noteLimit(d.text, pics)) throw Error("backupLimit");
    const files: Record<string, string> = {};
    const add = async (path: string, bytes: Uint8Array) => {
      total += bytes.length;
      if (total > maxBackup || ++count >= maxFiles) throw Error("backupLimit");
      entries[dir(notes.length) + path] = bytes;
      files[path] = await checksum(bytes);
    };
    await add("note.md", strToU8(d.text));
    for (const [path, blob] of Object.entries(linkedPictures(pics, d.text))) {
      if (total + blob.size > maxBackup) throw Error("backupLimit");
      await add(path, new Uint8Array(await blob.arrayBuffer()));
    }
    notes.push({
      category: d.category,
      name: d.name,
      time: d.time,
      starred: !!d.starred,
      files,
    });
  }
  if (items.some(({ key, revision }) => read(key)?.revision !== revision))
    throw Error("draftChanged");
  entries[manifest] = strToU8(
    JSON.stringify({ format: "DocuMind-drafts-v1", notes }),
  );
  if (
    entries[manifest].length > MiB ||
    total + entries[manifest].length > maxBackup
  )
    throw Error("backupLimit");
  downloadBlob(
    "DocuMind-backup-" +
      new Date().toISOString().slice(0, 19).replace(/:/g, "-") +
      ".zip",
    new Blob([zipSync(entries, { level: 0 })], { type: "application/zip" }),
  );
}

type Copy = { draft: Draft; pictures: Pictures };
export async function readBackup(file: File): Promise<Copy[]> {
  const entries = await storedFiles(file, maxBackup, maxFiles, (name, size) => {
    if (name === manifest) return size <= MiB;
    const sub = /^notes\/\d{4}\/(.+)$/.exec(name)?.[1];
    return !!sub && (sub === "note.md" || imagePath.test(sub));
  });
  const data = JSON.parse(decodeText(entries[manifest]));
  if (
    data.format !== "DocuMind-drafts-v1" ||
    !Array.isArray(data.notes) ||
    !data.notes.length ||
    data.notes.length > maxNotes
  )
    throw Error();
  const copies: Copy[] = [];
  let used = 1;
  for (const item of data.notes) {
    if (
      typeof item.name !== "string" ||
      (item.category !== undefined &&
        (typeof item.category !== "string" ||
          item.category.length > 64 ||
          /[\x00-\x1f]/.test(item.category))) ||
      !Number.isFinite(item.time) ||
      !Number.isFinite(new Date(item.time).getTime()) ||
      typeof item.starred !== "boolean" ||
      !item.files ||
      !Object.hasOwn(item.files, "note.md")
    )
      throw Error();
    let text = "";
    const pictures: Pictures = {};
    for (const [path, digest] of Object.entries(item.files)) {
      if (path !== "note.md" && !imagePath.test(path)) throw Error();
      const bytes = entries[dir(copies.length) + path];
      if (!bytes || (await checksum(bytes)) !== digest) throw Error();
      used++;
      if (path === "note.md") text = decodeText(bytes);
      else pictures[path] = picture(path, bytes);
    }
    if (
      noteLimit(text, pictures) ||
      missingPictures(pictures, text).length ||
      Object.keys(linkedPictures(pictures, text)).length !==
        Object.keys(pictures).length
    )
      throw Error();
    copies.push({
      draft: {
        name: item.name,
        category: item.category,
        time: item.time,
        starred: item.starred,
        text,
        paths: Object.keys(pictures),
        revision: crypto.randomUUID(),
      },
      pictures,
    });
  }
  if (used !== Object.keys(entries).length) throw Error();
  return copies;
}

// Only publish text records after every image set is staged. Never reuse keys
// from the archive. Roll back our own new records on a quota error.
export async function restoreCopies(copies: Copy[], prefix: string) {
  const staged = copies.map((entry) => ({
    ...entry,
    key: prefix + crypto.randomUUID(),
  }));
  const written: string[] = [];
  const saved = new Map<string, string>();
  try {
    for (const { key, draft, pictures } of staged) {
      if (draft.paths?.length) {
        await pictureStore(key, pictures);
        written.push(key);
      }
    }
    for (const { key, draft } of staged) {
      const raw = JSON.stringify(draft);
      localStorage.setItem(key, raw);
      saved.set(key, raw);
    }
    return staged;
  } catch (error) {
    for (const [key, raw] of saved)
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
    await Promise.allSettled(
      written
        .filter((k) => !localStorage.getItem(k))
        .map((k) => pictureStore(k, {})),
    );
    throw error;
  }
}
