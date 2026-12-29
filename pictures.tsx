import { useEffect, useState } from "react";
import { strToU8, zipSync, unzipSync } from "fflate";
import { ScanText, Plus, LoaderCircle } from "lucide-react";
export type Pictures = Record<string, Blob>;
export type Translate = (key: string) => string;

const pathPattern =
  /^assets\/(?:paste-[0-9a-f]{12}|(?:page-)?\d+)\.(png|jpe?g|webp|gif|bmp|tiff)$/;

// Only the flat, stored ZIP layout written by the single-note exporters.
// Don't unpack a whole batch, arbitrary paths, or compressed content.
export async function importNote(file: File) {
  const limit = 1024 * 1024;
  if (file.size > 112 * limit) throw Error("badBundle");
  const names = new Set<string>();
  let title = "",
    total = 0;
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: ({ name, compression, size, originalSize }) => {
      total += size;
      if (
        names.has(name) ||
        names.size > 400 ||
        compression !== 0 ||
        size !== originalSize ||
        total > 110 * limit
      )
        throw Error("badBundle");
      names.add(name);
      if (/^[^/\\\x00-\x1f]+\.md$/i.test(name)) {
        if (title || size > 10 * limit) throw Error("badBundle");
        title = name;
      } else if (!pathPattern.test(name)) throw Error("badBundle");
      return true;
    },
  });
  if (!title) throw Error("badBundle");
  const text = new TextDecoder("utf-8", { fatal: true })
    .decode(entries[title])
    .replace(/\r\n?/g, "\n");
  if (text.includes("\0")) throw Error("badBundle");
  const pictures: Pictures = {};
  for (const path of names) {
    if (path === title || !text.includes("](" + path + ")")) continue;
    const ext = path.split(".").pop();
    pictures[path] = new Blob([entries[path].slice()], {
      type: "image/" + (ext === "jpg" ? "jpeg" : ext),
    });
  }
  return { name: title.slice(0, -3), text, pictures };
}
export function missingPictures(pictures: Pictures, text: string) {
  const missing = new Set<string>();
  for (const [, path] of text.matchAll(/\]\((assets\/[^)\s]+)\)/g)) {
    if (pathPattern.test(path) && !(pictures[path] instanceof Blob))
      missing.add(path);
  }
  return [...missing];
}
export function linkedPictures(pictures: Pictures, text: string) {
  return Object.fromEntries(
    Object.entries(pictures).filter(
      ([path]) => pathPattern.test(path) && text.includes("](" + path + ")"),
    ),
  );
}

// Keep original blobs outside the small localStorage text budget. A draft owns
// a single set of blobs. Replacing/deleting it removes unreferenced images.
let database: Promise<IDBDatabase> | undefined;
function store() {
  if (!database)
    database = new Promise<IDBDatabase>((ok, fail) => {
      const req = indexedDB.open("documind-notes", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("pictures");
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          database = undefined;
        };
        ok(req.result);
      };
      req.onerror = () => fail(req.error);
    }).catch((e) => {
      database = undefined;
      throw e;
    });
  return database;
}
export async function pictureStore(
  key: string,
  pictures?: Pictures,
  commit?: () => boolean,
) {
  const db = await store();
  return new Promise<Pictures>((ok, fail) => {
    const tx = db.transaction("pictures", pictures ? "readwrite" : "readonly");
    const bin = tx.objectStore("pictures");
    const request = pictures
      ? Object.keys(pictures).length
        ? bin.put(pictures, key)
        : bin.delete(key)
      : bin.get(key);
    // Deleting a draft can race another tab saving text with the same
    // picture keys. Roll back deletion if its revision changed during I/O.
    if (commit)
      request.onsuccess = () => {
        try {
          if (!commit()) tx.abort();
        } catch (err) {
          tx.abort();
          fail(err);
        }
      };
    tx.oncomplete = () => ok(pictures || request.result || {});
    tx.onabort = () => fail(tx.error);
    tx.onerror = () => fail(tx.error);
  });
}

export async function exportNote(title: string, md: string, pics: Pictures) {
  const links = Object.entries(linkedPictures(pics, md));
  let content: Blob;
  if (links.length) {
    const entries: Record<string, Uint8Array> = {
      [title + ".md"]: strToU8(md),
    };
    for (const [name, file] of links)
      entries[name] = new Uint8Array(await file.arrayBuffer());
    content = new Blob([zipSync(entries, { level: 0 })], {
      type: "application/zip",
    });
  } else content = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(content);
  a.download = title + (links.length ? ".zip" : ".md");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// Re-parsing a changed heading can remount a Markdown image. Keep a pending
// correction with its blob only while this note is open.
const pendingText = new WeakMap<Blob, string>();
export function InlinePicture({
  blob,
  alt,
  t,
  insert,
}: {
  blob: Blob;
  alt: string;
  t: Translate;
  insert: (text: string) => void;
}) {
  const [url, show] = useState(""),
    [busy, setBusy] = useState(false);
  const [ocr, updateOcr] = useState<string | null>(
      () => pendingText.get(blob) ?? null,
    ),
    [error, fail] = useState("");
  function setOcr(value: string | null) {
    if (value === null) pendingText.delete(blob);
    else pendingText.set(blob, value);
    updateOcr(value);
  }
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    show(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  async function recognize() {
    setBusy(true);
    fail("");
    try {
      const form = new FormData();
      form.append("file", blob, "paste." + blob.type.split("/")[1]);
      const res = await fetch("/api/note-ocr", {
        method: "POST",
        headers: { "X-DocuMind": "1" },
        body: form,
      });
      if (!res.ok) throw Error();
      const result = await res.json();
      if (!result.text.trim()) fail("未识别出文字，请查看原图");
      else setOcr(result.text);
    } catch {
      fail("ocrFailed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inlinePic">
      {url && <img src={url} alt={alt} />}
      {location.protocol === "file:" ? (
        <small>{t("ocrDesktop")}</small>
      ) : ocr !== null ? (
        <span className="ocrResult">
          <small>{t("ocrEdit")}</small>
          <textarea
            value={ocr}
            aria-label={t("ocrEdit")}
            onChange={(e) => setOcr(e.target.value)}
          />
          <button type="button" onClick={() => setOcr(null)}>
            {t("dismiss")}
          </button>
          <button
            type="button"
            className="small"
            disabled={!ocr.trim()}
            onClick={() => {
              insert(ocr);
              setOcr(null);
            }}
          >
            <Plus />
            {t("appendText")}
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="small"
          disabled={busy}
          onClick={recognize}
        >
          {busy ? <LoaderCircle className="animate-spin" /> : <ScanText />}
          {t(busy ? "正在处理…" : "readImage")}
        </button>
      )}
      {error && (
        <small role="status" className="warn">
          {t(error)}
        </small>
      )}
    </span>
  );
}
