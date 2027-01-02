import { strToU8, zipSync } from "fflate";
import { draftExcerpt, versionKey, versionLimit } from "./versions";
import { openNoteArchive } from "./noteArchive";
import { pictureStore } from "./pictures";
import {
  MiB,
  maxText,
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
type Snapshot = {
  name: string;
  time: number;
  files: Record<string, string>;
};
type Entry = Snapshot & {
  category?: string;
  starred: boolean;
  versions?: Snapshot[];
};
const maxBackup = 128 * MiB;
const maxFiles = 4096;
const maxNotes = 500;
const manifest = "DocuMind.json";
const dir = (i: number) => "notes/" + String(i + 1).padStart(4, "0") + "/";
const historyDir = (i: number) =>
  "versions/" + String(i + 1).padStart(2, "0") + "/";
async function checksum(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", bytes.slice());
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

// Each subfolder is readable as plain Markdown even without DocuMind.
export async function backupDrafts(
  items: { key: string; revision: string; versions?: SavedVersion[] }[],
  read: (key: string) => Draft | null,
  withHistory = false,
) {
  const entries: Record<string, Uint8Array> = {};
  const notes: Entry[] = [];
  let total = 0,
    count = 0;
  if (items.length > maxNotes) throw Error("backupLimit");
  // Saving or deleting a version does not change the revision of the text.
  function current(item: (typeof items)[number]) {
    const d = read(item.key);
    if (
      !d ||
      d.revision !== item.revision ||
      (withHistory &&
        JSON.stringify(item.versions) !== JSON.stringify(d.versions))
    )
      throw Error("draftChanged");
    return d;
  }
  async function snapshot(directory: string, text: string, pics: Pictures) {
    if (missingPictures(pics, text).length) throw Error("backupMissing");
    if (noteLimit(text, pics)) throw Error("backupLimit");
    const files: Record<string, string> = {};
    async function add(path: string, bytes: Uint8Array) {
      total += bytes.length;
      if (total > maxBackup || ++count >= maxFiles) throw Error("backupLimit");
      entries[directory + path] = bytes;
      files[path] = await checksum(bytes);
    }
    await add("note.md", strToU8(text));
    for (const [path, blob] of Object.entries(linkedPictures(pics, text))) {
      if (total + blob.size > maxBackup) throw Error("backupLimit");
      await add(path, new Uint8Array(await blob.arrayBuffer()));
    }
    return files;
  }
  for (const item of items) {
    const d = current(item);
    const folder = dir(notes.length);
    const pics = d.paths?.length ? await pictureStore(item.key) : {};
    const note: Entry = {
      name: d.name,
      category: d.category,
      time: d.time,
      starred: !!d.starred,
      files: await snapshot(folder, d.text, pics),
    };
    if (withHistory) {
      note.versions = [];
      if ((d.versions?.length || 0) > versionLimit) throw Error("backupLimit");
      for (const v of d.versions || []) {
        const { body, ...images } = await pictureStore(
          versionKey(item.key, v.id),
        );
        if (
          !(body instanceof Blob) ||
          body.size > maxText ||
          Object.keys(images).length !== v.images
        )
          throw Error("backupHistoryMissing");
        const text = decodeText(new Uint8Array(await body.arrayBuffer()));
        if (
          !text.trim() ||
          Object.keys(linkedPictures(images, text)).length !== v.images ||
          missingPictures(images, text).length
        )
          throw Error("backupHistoryMissing");
        note.versions.push({
          name: v.name,
          time: v.time,
          files: await snapshot(
            folder + historyDir(note.versions.length),
            text,
            images,
          ),
        });
      }
    }
    notes.push(note);
  }
  items.forEach(current);
  entries[manifest] = strToU8(
    JSON.stringify({
      format: withHistory ? "DocuMind-drafts-v2" : "DocuMind-drafts-v1",
      notes,
    }),
  );
  if (
    entries[manifest].length > MiB ||
    total + entries[manifest].length > maxBackup
  )
    throw Error("backupLimit");
  downloadBlob(
    (withHistory ? "DocuMind-history-" : "DocuMind-backup-") +
      new Date().toISOString().slice(0, 19).replace(/:/g, "-") +
      ".zip",
    new Blob([zipSync(entries, { level: 0 })], { type: "application/zip" }),
  );
}

type Copy = {
  draft: Draft;
  pictures: Pictures;
  history?: Map<string, Pictures>;
};
export async function readBackup(file: File): Promise<Copy[]> {
  const archive = await openNoteArchive(file, maxBackup, maxFiles);
  const sizes = new Map(archive.entries.map((e) => [e.name, e.size]));
  if ((sizes.get(manifest) ?? Infinity) > MiB) throw Error();
  const data = JSON.parse(decodeText(await archive.read(manifest)));
  const withHistory = data.format === "DocuMind-drafts-v2";
  if (
    (!withHistory && data.format !== "DocuMind-drafts-v1") ||
    !Array.isArray(data.notes) ||
    !data.notes.length ||
    data.notes.length > maxNotes
  )
    throw Error();
  const copies: Copy[] = [];
  let used = 1;
  async function snapshot(folder: string, item: Snapshot) {
    if (
      typeof item.name !== "string" ||
      !Number.isFinite(item.time) ||
      !Number.isFinite(new Date(item.time).getTime()) ||
      !item.files ||
      !Object.hasOwn(item.files, "note.md") ||
      (sizes.get(folder + "note.md") ?? Infinity) > maxText
    )
      throw Error();
    let text = "";
    const pictures: Pictures = {};
    for (const [path, digest] of Object.entries(item.files)) {
      if (path !== "note.md" && !imagePath.test(path)) throw Error();
      const bytes = await archive.read(folder + path);
      if ((await checksum(bytes)) !== digest) throw Error();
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
    return { text, pictures };
  }
  for (const item of data.notes) {
    if (
      (item.category !== undefined &&
        (typeof item.category !== "string" ||
          item.category.length > 64 ||
          /[\x00-\x1f]/.test(item.category))) ||
      typeof item.starred !== "boolean" ||
      (withHistory
        ? !Array.isArray(item.versions) || item.versions.length > versionLimit
        : item.versions !== undefined)
    )
      throw Error();
    const folder = dir(copies.length);
    const { text, pictures } = await snapshot(folder, item);
    const draft: Draft = {
      name: item.name,
      category: item.category,
      time: item.time,
      starred: item.starred,
      text,
      paths: Object.keys(pictures),
      revision: crypto.randomUUID(),
    };
    const history = new Map<string, Pictures>();
    for (const version of item.versions || []) {
      const saved = await snapshot(folder + historyDir(history.size), version);
      if (!saved.text.trim()) throw Error();
      const id = crypto.randomUUID();
      history.set(id, { ...saved.pictures, body: new Blob([saved.text]) });
      (draft.versions ??= []).push({
        id,
        time: version.time,
        name: version.name,
        excerpt: draftExcerpt(saved.text, version.name),
        images: Object.keys(saved.pictures).length,
      });
    }
    copies.push({ draft, pictures, history });
  }
  if (used !== sizes.size) throw Error();
  return copies;
}

// Only publish text records after every image set is staged. Never reuse keys
// from the archive. Roll back our own new records on a quota error.
export async function restoreCopies(copies: Copy[], prefix: string) {
  const staged = copies.map((entry) => ({
    ...entry,
    key: prefix + crypto.randomUUID(),
  }));
  const written = new Set<string>();
  const saved = new Map<string, string>();
  try {
    for (const { key, draft, pictures, history } of staged) {
      for (const [id, blobs] of history || []) {
        await pictureStore(versionKey(key, id), blobs);
        written.add(key);
      }
      if (draft.paths?.length) {
        await pictureStore(key, pictures);
        written.add(key);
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
      staged
        .filter(({ key }) => written.has(key) && !localStorage.getItem(key))
        .map(({ key, draft }) =>
          pictureStore(
            key,
            {},
            undefined,
            draft.versions?.map((v) => versionKey(key, v.id)),
          ),
        ),
    );
    throw error;
  }
}
