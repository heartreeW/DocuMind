import { linkedPictures, pictureStore, type Pictures } from "./pictures";
import { useEffect, useRef, useState } from "react";
import { backupDrafts, readBackup, restoreCopies, type Draft } from "./backup";
import { foldersAvailable, openFolder } from "./folder";
import {
  FolderClock,
  Trash2,
  Star,
  Search,
  FolderOpen,
  ArchiveRestore,
  Archive,
} from "lucide-react";

type Translate = (key: string) => string;
export type Note = {
  name: string;
  text: string;
  formatted?: string;
  fromResult?: boolean;
  pictures?: Pictures;
  draft?: { key: string; revision: string };
};
const prefix = "documind.draft.v1.";
const preference = "documind.autosave";
const updated = "documind:drafts";
function enabled() {
  try {
    return localStorage.getItem(preference) !== "off";
  } catch {
    return false;
  }
}
function keys() {
  return Object.keys(localStorage).filter((k) => k.startsWith(prefix));
}
function read(key: string): Draft | null {
  const value = localStorage.getItem(key);
  if (!value) return null;
  let d;
  try {
    d = JSON.parse(value);
  } catch {
    return null;
  }
  if (
    typeof d?.text !== "string" ||
    typeof d?.name !== "string" ||
    typeof d?.revision !== "string" ||
    !Number.isFinite(d?.time) ||
    !Number.isFinite(new Date(d.time).getTime())
  )
    return null;
  return d;
}
async function erase(key: string, revision: string) {
  const draft = read(key);
  if (draft?.revision !== revision) return false;
  function removeText() {
    if (read(key)?.revision !== revision) return false;
    localStorage.removeItem(key);
    return true;
  }
  if (!draft.paths?.length) return removeText();
  try {
    await pictureStore(key, {}, removeText);
    return true;
  } catch (err) {
    if (read(key)?.revision !== revision) return false;
    throw err;
  }
}

function notify() {
  window.dispatchEvent(new Event(updated));
}
function usePreference() {
  const [on, set] = useState(enabled);
  const [error, fail] = useState(false);
  useEffect(() => {
    function sync() {
      set(enabled());
    }
    window.addEventListener("storage", sync);
    window.addEventListener(updated, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(updated, sync);
    };
  }, []);
  function toggle() {
    try {
      localStorage.setItem(preference, on ? "off" : "on");
      fail(false);
      notify();
      return !on;
    } catch {
      fail(true);
      return false;
    }
  }
  return { on, toggle, error };
}

export function DraftShelf({
  t,
  open,
  showToggle = false,
}: {
  t: Translate;
  open: (note: Note) => void;
  showToggle?: boolean;
}) {
  const dateFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const [list, set] = useState<(Draft & { key: string })[]>([]);
  const [query, search] = useState("");
  const [stars, filterStars] = useState(false);
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase();
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const filtered = stars || terms.length > 0;
  const visible = list.filter((item) => {
    if (stars && !item.starred) return false;
    if (!terms.length) return true;
    const content = normalize(item.name + "\n" + item.text);
    return terms.every((term) => content.includes(term));
  });
  function reset() {
    search("");
    filterStars(false);
  }
  function star(key: string) {
    try {
      const current = read(key);
      // Metadata changes never invalidate a text revision in an open editor.
      if (current)
        localStorage.setItem(
          key,
          JSON.stringify({ ...current, starred: !current.starred }),
        );
      notify();
    } catch {
      fail(true);
    }
  }
  const [error, fail] = useState(false);
  const [changed, setChanged] = useState(false);
  const option = usePreference();
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function refresh() {
      try {
        const all = keys().flatMap((key) => {
          const d = read(key);
          return d
            ? [
                {
                  ...d,
                  key,
                  name:
                    d.name.trim() ||
                    d.text
                      .trim()
                      .split("\n", 1)[0]
                      .replace(/^#+\s*/, "")
                      .slice(0, 60) ||
                    "DocuMind",
                },
              ]
            : [];
        });
        set(
          all.sort(
            (a, b) =>
              Number(!!b.starred) - Number(!!a.starred) || b.time - a.time,
          ),
        );
        fail(false);
      } catch {
        fail(true);
      }
    }
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(updated, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(updated, refresh);
    };
  }, []);
  async function remove(items: typeof list) {
    if (!confirm(t(items.length > 1 ? "deleteDrafts" : "deleteDraft"))) return;
    try {
      for (const d of items) {
        if (!(await erase(d.key, d.revision))) setChanged(true);
      }
      notify();
    } catch {
      fail(true);
    }
  }
  const picker = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);
  const [result, status] = useState<{
    key: string;
    count?: number;
    error?: boolean;
  }>({ key: "" });
  async function transfer(kind: "save" | "restore" | "folder", file?: File) {
    if (working) return;
    setWorking(true);
    status({ key: "" });
    try {
      if (kind === "save") {
        if (!confirm(t("backupConfirm").replace("{n}", String(visible.length))))
          return;
        await backupDrafts(visible, read);
        status({ key: "backupDone", count: visible.length });
      } else if (kind === "restore" && file) {
        const copies = await readBackup(file);
        if (!confirm(t("restoreConfirm").replace("{n}", String(copies.length))))
          return;
        await restoreCopies(copies, prefix).catch(() => {
          throw Error("restoreFull");
        });
        reset();
        notify();
        status({ key: "restoreDone", count: copies.length });
        requestAnimationFrame(() => {
          if (details.current) details.current.open = true;
        });
      } else if (kind === "folder") {
        open(await openFolder());
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      const msg = e instanceof Error ? e.message : "";
      status({
        error: true,
        key: [
          "draftChanged",
          "backupMissing",
          "backupLimit",
          "restoreFull",
          "bundleLimit",
          "textLimit",
        ].includes(msg)
          ? msg
          : kind === "folder"
            ? "folderError"
            : kind === "restore"
              ? "backupInvalid"
              : "saveError",
      });
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="draftShelf">
      {showToggle && (
        <label>
          <input type="checkbox" checked={option.on} onChange={option.toggle} />
          {t("autoDraft")}
        </label>
      )}
      {(error || option.error) && (
        <span className="warn">{t("draftFail")}</span>
      )}
      {changed && (
        <span role="status" className="warn">
          {t("draftChanged")}
        </span>
      )}
      {list.length > 0 && (
        <details ref={details}>
          <summary>
            <FolderClock />
            {t("restoreDraft")} ({list.length})
          </summary>
          <div className="shelfFilters">
            <label>
              <Search />
              <input
                type="search"
                value={query}
                aria-label={t("findDraft")}
                placeholder={t("findDraft")}
                onChange={(e) => search(e.currentTarget.value)}
              />
            </label>
            <button aria-pressed={stars} onClick={() => filterStars(!stars)}>
              <Star />
              {t("starOnly")}
            </button>
            {filtered && (
              <button onClick={reset}>{t("resetDraftFilter")}</button>
            )}
            <small role="status">
              {visible.length} / {list.length}
            </small>
          </div>
          <div className="draftList">
            {!visible.length && <p>{t("noDraftMatch")}</p>}
            {visible.map((item) => (
              <div key={item.key} className="draftRow">
                <button
                  onClick={async () => {
                    try {
                      const d = read(item.key);
                      if (!d) return notify();
                      setChanged(false);
                      const pictures = d.paths?.length
                        ? await pictureStore(item.key).catch(
                            () => ({}) as Pictures,
                          )
                        : {};
                      if (read(item.key)?.revision !== d.revision) {
                        setChanged(true);
                        return notify();
                      }
                      if (details.current) details.current.open = false;
                      if (
                        d.paths?.some(
                          (path) => !(pictures[path] instanceof Blob),
                        )
                      )
                        fail(true);
                      open({
                        pictures,
                        name: d.name,
                        text: d.text,
                        draft: { key: item.key, revision: d.revision },
                      });
                    } catch {
                      fail(true);
                    }
                  }}
                >
                  <strong>{item.name}</strong>
                  <small>{dateFormat.format(item.time)}</small>
                </button>
                <button
                  className="favorite"
                  aria-pressed={!!item.starred}
                  title={t(item.starred ? "unstarNote" : "starNote")}
                  aria-label={
                    t(item.starred ? "unstarNote" : "starNote") +
                    " " +
                    item.name
                  }
                  onClick={() => star(item.key)}
                >
                  <Star />
                </button>
                <button
                  aria-label={t("clearDraft") + " " + item.name}
                  onClick={() => remove([item])}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
          <div className="backupRow">
            <button
              className="small"
              disabled={working || !visible.length}
              onClick={() => transfer("save")}
            >
              <Archive />
              {t("backupDrafts")} ({visible.length})
            </button>
            {!filtered && list.length > 1 && (
              <button className="small" onClick={() => remove(list)}>
                {t("clearDrafts")}
              </button>
            )}
          </div>
        </details>
      )}
      <div className="shelfFiles">
        {foldersAvailable && (
          <button disabled={working} onClick={() => transfer("folder")}>
            <FolderOpen />
            {t("openFolder")}
          </button>
        )}
        <input
          type="file"
          hidden
          className="backupInput"
          accept=".zip"
          ref={picker}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) transfer("restore", f);
          }}
        />
        <button disabled={working} onClick={() => picker.current?.click()}>
          <ArchiveRestore />
          {t("importBackup")}
        </button>
      </div>
      {(working || result.key) && (
        <span
          className={"transferResult" + (result.error ? " warn" : "")}
          role="status"
        >
          {working
            ? t("正在处理…")
            : t(result.key).replace("{n}", String(result.count))}
        </span>
      )}
    </div>
  );
}

export function useDraft(
  note: Note,
  setDirty: (v: boolean) => void,
  pictures: Pictures,
) {
  const pending = useRef(0);
  const retry = useRef(false);
  useEffect(
    () => () => {
      pending.current++;
    },
    [],
  );
  const ref = useRef(note.draft);
  const [status, update] = useState(note.draft ? "draftSaved" : "");
  const option = usePreference();
  function save(name: string, text: string, all = pictures) {
    pending.current++;
    try {
      if (localStorage.getItem(preference) === "off") {
        update("localDraft");
        setDirty(true);
        return;
      }
      const current = ref.current;
      // A stale tab must never overwrite the other tab's version.
      const existing = current && read(current.key);
      const fork = current && existing?.revision !== current.revision;
      const key = current && !fork ? current.key : prefix + crypto.randomUUID();
      const revision = crypto.randomUUID();
      if (!text && !name && !current) {
        setDirty(false);
        return;
      }
      const linked = linkedPictures(all, text);
      const paths = Object.keys(linked);
      localStorage.setItem(
        key,
        JSON.stringify({
          name,
          text,
          time: Date.now(),
          revision,
          paths,
          starred: existing?.starred || undefined,
        }),
      );
      ref.current = { key, revision };
      if (
        retry.current ||
        (fork && paths.length) ||
        JSON.stringify(existing?.paths || []) !== JSON.stringify(paths)
      ) {
        const seq = ++pending.current;
        retry.current = true;
        setDirty(true);
        update("正在处理…");
        pictureStore(key, linked)
          .then(() => {
            if (pending.current !== seq) return;
            retry.current = false;
            setDirty(false);
            update(fork ? "draftFork" : "draftSaved");
          })
          .catch(() => {
            if (pending.current === seq) {
              update("draftFail");
              setDirty(true);
            }
          });
      } else {
        setDirty(false);
        update(fork ? "draftFork" : "draftSaved");
      }
      notify();
    } catch {
      update("draftFail");
      setDirty(true);
    }
  }
  useEffect(() => {
    // A landing-page paste is a new note. Files remain untouched until edited.
    if ((!note.name || note.fromResult) && note.text && !note.draft)
      save(note.name, note.text);
    function observe() {
      if (!ref.current) return;
      try {
        if (read(ref.current.key)?.revision !== ref.current.revision) {
          pending.current++;
          update("localDraft");
          setDirty(true);
        }
      } catch {
        update("draftFail");
        setDirty(true);
      }
    }
    window.addEventListener("storage", observe);
    window.addEventListener(updated, observe);
    return () => {
      window.removeEventListener("storage", observe);
      window.removeEventListener(updated, observe);
    };
  }, []);
  function controls(t: Translate, name: string, text: string) {
    return (
      <div className="draftTools">
        <label>
          <input
            type="checkbox"
            checked={option.on}
            onChange={() => {
              if (option.toggle() && (name || text)) save(name, text);
            }}
          />
          {t("autoDraft")}
        </label>
        <small
          role="status"
          className={option.error || status === "draftFail" ? "warn" : ""}
        >
          {t(
            option.error
              ? "draftFail"
              : status || (option.on ? "draftScope" : "localDraft"),
          )}
        </small>
        {ref.current && (
          <button
            onClick={async () => {
              const cur = ref.current;
              if (!cur || !confirm(t("deleteDraft"))) return;
              try {
                if (
                  !(await erase(cur.key, cur.revision)) ||
                  ref.current !== cur
                )
                  return;
                pending.current++;
                retry.current = false;
                ref.current = undefined;
                update("localDraft");
                setDirty(!!text);
                notify();
              } catch {
                update("draftFail");
              }
            }}
          >
            <Trash2 />
            {t("clearDraft")}
          </button>
        )}
      </div>
    );
  }
  return { save, controls };
}
