import { useEffect, useState } from "react";
import type { Pictures } from "./portable";
export * from "./portable";
import { ScanText, Plus, LoaderCircle } from "lucide-react";

export type Translate = (key: string) => string;

// Keep original blobs outside the small localStorage text budget. A draft owns
// a single set of blobs. Replacing/deleting it removes unreferenced images.
let database: Promise<IDBDatabase> | undefined;
function store() {
  if (!database)
    database = new Promise<IDBDatabase>((ok, fail) => {
      const req = indexedDB.open("documind-notes", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("pictures");
      req.onsuccess = () => {
        // Browsers may close a connection under storage pressure. A retry
        // should open a new connection, not reuse the closed one.
        req.result.onclose = () => {
          database = undefined;
        };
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
  commit?: () => boolean | (() => void),
  removeWith: string[] = [],
) {
  const db = await store();
  return new Promise<Pictures>((ok, fail) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction("pictures", pictures ? "readwrite" : "readonly");
    } catch (err) {
      if (err instanceof DOMException && err.name === "InvalidStateError")
        database = undefined;
      throw err;
    }
    const bin = tx.objectStore("pictures");
    let request: IDBRequest;
    try {
      for (const related of removeWith) bin.delete(related);
      request = pictures
        ? Object.keys(pictures).length
          ? bin.put(pictures, key)
          : bin.delete(key)
        : bin.get(key);
    } catch (err) {
      // Synchronous exceptions don't roll back already queued requests.
      // Keep all history entries if the final delete cannot be queued.
      tx.abort();
      throw err;
    }
    // A successful request can still be rolled back by IndexedDB, for
    // example on quota failure. Undo only this change to the local index.
    let rollback: (() => void) | undefined;
    let reason: unknown;
    if (commit)
      request.onsuccess = () => {
        try {
          const result = commit();
          if (!result) tx.abort();
          else if (typeof result === "function") rollback = result;
        } catch (err) {
          reason = err;
          tx.abort();
        }
      };
    tx.oncomplete = () => ok(pictures || request.result || {});
    tx.onabort = () => {
      try {
        rollback?.();
      } catch (err) {
        return fail(err);
      }
      fail(reason ?? tx.error ?? Error("draftChanged"));
    };
  });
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
    <span className="inlinePic" aria-busy={busy}>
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
