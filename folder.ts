import {
  linkedPictures,
  missingPictures,
  readTextNote,
  safeTitle,
  noteLimit,
  maxPayload,
  picture,
  maxImages,
  type Pictures,
} from "./portable";

type Picker = (options: {
  mode: "read" | "readwrite";
}) => Promise<FileSystemDirectoryHandle>;
const picker =
  typeof window === "undefined"
    ? undefined
    : (window as Window & { showDirectoryPicker?: Picker }).showDirectoryPicker;
export const foldersAvailable = typeof picker === "function";
export async function openFolder() {
  if (!picker) throw Error();
  const dir = await picker.call(window, { mode: "read" });
  const file = await (await dir.getFileHandle("note.md")).getFile();
  const { text } = await readTextNote(file);
  const pictures: Pictures = {};
  const paths = missingPictures(pictures, text);
  if (paths.length > maxImages) throw Error("bundleLimit");
  let total = file.size;
  if (paths.length) {
    try {
      const assets = await dir.getDirectoryHandle("assets");
      for (const path of paths) {
        try {
          const blob = await (
            await assets.getFileHandle(path.slice(7))
          ).getFile();
          if ((total += blob.size) > maxPayload) throw Error("bundleLimit");
          // Detach the editor snapshot from subsequent changes on disk.
          pictures[path] = picture(
            path,
            new Uint8Array(await blob.arrayBuffer()),
          );
        } catch (e) {
          if (!(e instanceof DOMException && e.name === "NotFoundError"))
            throw e;
        }
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "NotFoundError")) throw e;
    }
  }
  return {
    name: dir.name.replace(/ - \d{8}-\d{6}-[a-f0-9]{8}$/, ""),
    text,
    pictures,
  };
}
async function write(
  dir: FileSystemDirectoryHandle,
  name: string,
  content: Blob,
) {
  const handle = await dir.getFileHandle(name, { create: true });
  const stream = await handle.createWritable();
  try {
    await stream.write(content);
    await stream.close();
  } catch (err) {
    await stream.abort().catch(() => {});
    throw err;
  }
  const result = await handle.getFile();
  if (result.size !== content.size) throw Error();
  const original = new Uint8Array(await content.arrayBuffer());
  const copy = new Uint8Array(await result.arrayBuffer());
  if (!original.every((b, i) => b === copy[i])) throw Error();
}
export async function saveFolder(
  title: string,
  text: string,
  pictures: Pictures,
) {
  if (
    !picker ||
    noteLimit(text, pictures) ||
    missingPictures(pictures, text).length
  )
    throw Error();
  const root = await picker.call(window, { mode: "readwrite" });
  const stamp = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, "")
    .replace("T", "-");
  const name =
    Array.from(safeTitle(title)).slice(0, 60).join("") +
    " - " +
    stamp +
    "-" +
    crypto.randomUUID().slice(0, 8);
  try {
    await root.getDirectoryHandle(name);
    throw Error();
  } catch (err) {
    if (!(err instanceof DOMException && err.name === "NotFoundError"))
      throw err;
  }
  const dir = await root.getDirectoryHandle(name, { create: true });
  const links = Object.entries(linkedPictures(pictures, text));
  if (links.length) {
    const assets = await dir.getDirectoryHandle("assets", { create: true });
    for (const [path, blob] of links) await write(assets, path.slice(7), blob);
  }
  await write(
    dir,
    "note.md",
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  return root.name + " / " + dir.name;
}
