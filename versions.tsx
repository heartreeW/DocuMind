import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { History, Plus, RotateCcw, Trash2, Eye, Download } from "lucide-react";
import type { Draft, SavedVersion } from "./backup";
import type { Note } from "./drafts";
import {
  pictureStore,
  linkedPictures,
  missingPictures,
  exportNote,
  noteLimit,
  MiB,
  type Pictures,
  type Translate,
} from "./pictures";

// Show one short, distinct line. Keep the source Markdown untouched.
export function draftExcerpt(text: string, name: string) {
  for (const raw of text.slice(0, 480).split("\n")) {
    const line = raw
      .trim()
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s*)?/, "")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
      .trim();
    if (line && line !== name.trim()) return line.slice(0, 100);
  }
  return "";
}

export function versionKey(key: string, id: string) {
  return key + "/version/" + id;
}
export const versionLimit = 10;
const Preview = lazy(() => import("./preview"));
type Snapshot = { id: string; text: string; images: Pictures; large: boolean };

export function Versions({
  t,
  record,
  read,
  refresh,
  subscribe,
  pictures,
  ready,
  restore,
}: {
  t: Translate;
  record: NonNullable<Note["draft"]>;
  read: (key: string) => Draft | null;
  refresh: () => void;
  subscribe: string;
  pictures: Pictures;
  ready: boolean;
  restore: (copy: Draft, images: Pictures) => Promise<void>;
}) {
  const { key, revision } = record;
  const dateFormat = new Intl.DateTimeFormat(t("uiLocale"), {
    dateStyle: "medium",
    timeStyle: "medium",
  });
  const [list, setList] = useState<SavedVersion[]>([]);
  const [preview, inspect] = useState<Snapshot | null>(null);
  const panel = useRef<HTMLDetailsElement>(null);
  const [busy, working] = useState(false);
  const [message, show] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    function sync() {
      try {
        const versions = read(key)?.versions || [];
        setList(versions);
        inspect((old) =>
          old && versions.some((v) => v.id === old.id) ? old : null,
        );
      } catch {
        show("versionUnavailable");
      }
    }
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener(subscribe, sync);
    return () => {
      mounted.current = false;
      window.removeEventListener("storage", sync);
      window.removeEventListener(subscribe, sync);
    };
  }, [key, subscribe]);
  useEffect(() => show(""), [revision]);

  function current() {
    const d = read(key);
    if (!mounted.current || d?.revision !== revision)
      throw Error("draftChanged");
    return d;
  }
  function writeHistory(d: Draft, versions: SavedVersion[]) {
    const next = versions.length ? versions : undefined;
    localStorage.setItem(key, JSON.stringify({ ...d, versions: next }));
    return () => {
      // A newer edit may have retained this same index. Undo the index
      // change without replacing the other tab's text, category or star.
      const latest = read(key);
      if (latest && JSON.stringify(latest.versions) === JSON.stringify(next)) {
        localStorage.setItem(
          key,
          JSON.stringify({ ...latest, versions: d.versions }),
        );
        refresh();
      }
    };
  }
  async function act(
    action: "save" | "delete" | "restore" | "download" | "preview",
    version?: SavedVersion,
  ) {
    if (busy) return;
    working(true);
    show("");
    try {
      const d = current();
      if (action === "save") {
        if (!ready || !d.text.trim()) return show("versionUnavailable");
        if (missingPictures(pictures, d.text).length)
          return show("backupMissing");
        const reason = noteLimit(d.text, pictures);
        if (reason) return show(reason);
        if ((d.versions?.length || 0) >= versionLimit)
          return show("versionLimit");
        const linked = linkedPictures(pictures, d.text);
        const snapshot: SavedVersion = {
          id: crypto.randomUUID(),
          time: Date.now(),
          name: d.name,
          excerpt: draftExcerpt(d.text, d.name),
          images: Object.keys(linked).length,
        };
        await pictureStore(
          versionKey(key, snapshot.id),
          { ...linked, body: new Blob([d.text]) },
          () => {
            const latest = current();
            const versions = latest.versions || [];
            if (versions.length >= versionLimit) throw Error("versionLimit");
            return writeHistory(latest, [snapshot, ...versions]);
          },
        );
        show("versionSaved");
        refresh();
        return;
      }
      if (!version || !d.versions?.some((x) => x.id === version.id))
        throw Error("draftChanged");
      const storageKey = versionKey(key, version.id);
      if (action === "preview" && preview?.id === version.id)
        return inspect(null);
      if (action === "delete") {
        if (!confirm(t("versionDeleteConfirm"))) return;
        await pictureStore(storageKey, {}, () => {
          const latest = current();
          if (!latest.versions?.some((x) => x.id === version.id))
            throw Error("draftChanged");
          return writeHistory(
            latest,
            latest.versions.filter((x) => x.id !== version.id),
          );
        });
        refresh();
        return;
      }
      const { body, ...images } = await pictureStore(storageKey);
      if (!body || Object.keys(images).length !== version.images) throw Error();
      const text = await body.text();
      if (missingPictures(images, text).length) throw Error();
      const latest = current();
      if (!latest.versions?.some((x) => x.id === version.id))
        throw Error("draftChanged");
      if (action === "preview") {
        if (panel.current?.open)
          inspect({ id: version.id, text, images, large: body.size > MiB });
        return;
      }
      const name =
        version.name ||
        text
          .trim()
          .split("\n", 1)[0]
          .replace(/^#+\s*/, "")
          .slice(0, 60) ||
        "DocuMind";
      if (action === "download") {
        await exportNote(name, text, images);
        show("downloadStarted");
      } else {
        if (!confirm(t("restoreVersionConfirm"))) return;
        await restore(
          {
            name: name + " · " + t("restoredNote"),
            text,
            category: latest.category,
            paths: Object.keys(images),
            time: Date.now(),
            revision: crypto.randomUUID(),
          },
          images,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      show(
        ["draftChanged", "versionLimit", "restoreFull"].includes(msg)
          ? msg
          : "versionUnavailable",
      );
    } finally {
      working(false);
    }
  }
  return (
    <details
      className="versions"
      ref={panel}
      onToggle={(e) => {
        if (!e.currentTarget.open) inspect(null);
      }}
    >
      <summary>
        <History />
        {t("versions")} ({list.length})
      </summary>
      <div className="versionContent">
        <div className="versionHeader">
          <small>{t("versionHelp")}</small>
          <button
            className="small"
            disabled={!ready || busy}
            onClick={() => act("save")}
          >
            <Plus />
            {t("versionSave")}
          </button>
        </div>
        {message && (
          <p
            role="status"
            className={
              ["versionSaved", "downloadStarted"].includes(message)
                ? ""
                : "warn"
            }
          >
            {t(message)}
          </p>
        )}
        {list.map((v) => (
          <div className="versionRow" key={v.id}>
            <div>
              <strong>{dateFormat.format(v.time)}</strong>
              <small>{[v.name, v.excerpt].filter(Boolean).join(" · ")}</small>
            </div>
            <button
              disabled={busy}
              aria-expanded={preview?.id === v.id}
              onClick={() => act("preview", v)}
            >
              <Eye />
              {t(preview?.id === v.id ? "dismiss" : "预览")}
            </button>
            <button disabled={busy || !ready} onClick={() => act("restore", v)}>
              <RotateCcw />
              {t("versionRestore")}
            </button>
            <button
              disabled={busy}
              aria-label={t("versionExport")}
              title={t("versionExport")}
              onClick={() => act("download", v)}
            >
              <Download />
            </button>
            <button
              disabled={busy}
              aria-label={t("versionDelete")}
              title={t("versionDelete")}
              onClick={() => act("delete", v)}
            >
              <Trash2 />
            </button>
            {preview?.id === v.id && (
              <div
                className="versionPreview read"
                tabIndex={0}
                aria-label={t("预览")}
                role="region"
              >
                {preview.large ? (
                  <pre>{preview.text}</pre>
                ) : (
                  <Suspense fallback={t("正在处理…")}>
                    <Preview text={preview.text} pictures={preview.images} />
                  </Suspense>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
