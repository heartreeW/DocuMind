import { draftExcerpt, Versions, versionKey } from "./versions";
import {
  importNote,
  missingPictures,
  linkedPictures,
  pictureStore,
  type Pictures,
} from "./pictures";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  backupDrafts,
  readBackup,
  restoreCopies,
  type Draft,
  type SavedVersion,
} from "./backup";
import { foldersAvailable, openFolder } from "./folder";
import {
  FolderClock,
  BookPlus,
  Check,
  Trash2,
  Star,
  Search,
  FolderOpen,
  ArchiveRestore,
  Archive,
  Folder,
} from "lucide-react";

type Translate = (key: string) => string;
export type Note = {
  name: string;
  text: string;
  formatted?: string;
  fromResult?: boolean;
  pictures?: Pictures;
  draft?: { key: string; revision: string };
  match?: { start: number; end: number };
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
  return parseDraft(localStorage.getItem(key));
}
function parseDraft(value: string | null): Draft | null {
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
  if (typeof d.category !== "string" || d.category.length > 64)
    d.category = undefined;
  if (Array.isArray(d.versions)) {
    d.versions = d.versions.filter(
      (v: SavedVersion) =>
        typeof v?.id === "string" &&
        typeof v.name === "string" &&
        typeof v.excerpt === "string" &&
        Number.isFinite(v.time) &&
        Number.isFinite(new Date(v.time).getTime()) &&
        Number.isSafeInteger(v.images) &&
        v.images >= 0,
    );
  } else d.versions = undefined;
  return d;
}
async function erase(
  key: string,
  revision: string,
  expected: Draft["versions"],
) {
  const draft = read(key);
  const sameVersions = (d: Draft) =>
    JSON.stringify(d.versions) === JSON.stringify(expected);
  if (draft?.revision !== revision || !sameVersions(draft)) return false;
  function removeText() {
    const latest = read(key);
    if (latest?.revision !== revision || !sameVersions(latest)) return false;
    const before = localStorage.getItem(key);
    localStorage.removeItem(key);
    return () => {
      if (before && localStorage.getItem(key) === null) {
        localStorage.setItem(key, before);
        notify();
      }
    };
  }
  if (!draft.paths?.length && !draft.versions?.length) return !!removeText();
  try {
    await pictureStore(
      key,
      {},
      removeText,
      draft.versions?.map((v) => versionKey(key, v.id)),
    );
    return true;
  } catch (err) {
    const latest = read(key);
    if (latest?.revision !== revision || !sameVersions(latest)) return false;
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

// A converted result becomes an independent local copy only on request.
// Reuse the portable archive, which excludes the upload and other batch items.
export function AddToLibrary({
  url,
  md,
  t,
  disabled,
}: {
  url: string;
  md: string;
  t: Translate;
  disabled?: boolean;
}) {
  const [busy, working] = useState(false);
  const [error, fail] = useState("");
  const [saved, savedAs] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!saved) return;
    function refresh() {
      try {
        if (!read(saved)) savedAs("");
      } catch {
        savedAs("");
      }
    }
    window.addEventListener("storage", refresh);
    window.addEventListener(updated, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(updated, refresh);
    };
  }, [saved]);
  async function add() {
    if (busy || disabled || saved || !confirm(t("libraryConfirm"))) return;
    working(true);
    fail("");
    const controller = new AbortController();
    pending.current = controller;
    try {
      const res = await fetch(url + "note.zip", { signal: controller.signal });
      if (!res.ok) throw Error();
      const { name, text, pictures } = await importNote(
        new File([await res.blob()], "note.zip"),
      );
      if (controller.signal.aborted) return;
      if (text !== md.replace(/\r\n?/g, "\n")) return fail("draftChanged");
      if (missingPictures(pictures, text).length) return fail("backupMissing");
      const draft = {
        name,
        text,
        time: Date.now(),
        revision: crypto.randomUUID(),
        paths: Object.keys(pictures),
      };
      const [entry] = await restoreCopies([{ draft, pictures }], prefix);
      savedAs(entry.key);
      notify();
    } catch {
      if (!controller.signal.aborted) fail("draftFail");
    } finally {
      working(false);
    }
  }
  return (
    <>
      <button
        className="small"
        type="button"
        title={t("libraryConfirm")}
        disabled={!!saved || busy || disabled || !md}
        onClick={add}
      >
        {saved ? <Check /> : <BookPlus />}
        {t(saved ? "libraryDone" : busy ? "正在处理…" : "addLibrary")}
      </button>
      {error && (
        <small role="alert" className="warn">
          {t(error)}
        </small>
      )}
    </>
  );
}
const normalize = (s: string) => s.normalize("NFKC").toLowerCase();

// Never use normalized offsets to select original text without checking them.
// Unicode normalization can change length (for example, a ligature or accent).
function bodyMatch(text: string, folded: string, terms: string[]) {
  for (const term of terms) {
    const start = folded.indexOf(term);
    if (start === -1) continue;
    const end = start + term.length;
    if (normalize(text.slice(start, end)) === term) return { start, end };
    const exact = text.indexOf(term);
    if (exact !== -1) return { start: exact, end: exact + term.length };
  }
}

function excerpt(text: string, name: string, match?: Note["match"]) {
  if (!match) return draftExcerpt(text, name);
  const { start, end } = match;
  const left = Array.from(text.slice(Math.max(0, start - 32), start))
    .slice(-14)
    .join("");
  return (
    <>
      {start > left.length ? "…" : ""}
      {left}
      <mark>{text.slice(start, Math.min(end, start + 96))}</mark>
      {text.slice(end, end + 64)}
    </>
  );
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
  const locale = t("uiLocale");
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const [list, set] = useState<(Draft & { key: string })[]>([]);
  const [query, search] = useState("");
  const [stars, filterStars] = useState(false);
  const [category, selectCategory] = useState("");
  const [order, sortBy] = useState("pinned");
  const categories = Array.from(
    new Set(list.map((d) => d.category).filter((x): x is string => !!x)),
  ).sort((a, b) => a.localeCompare(b, locale));
  const [scope, setScope] = useState("");
  const [days, setDays] = useState(0);
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const filtered = stars || terms.length > 0 || !!category || !!days || !!scope;
  // This index only lives in memory. It is rebuilt when the records change,
  // never on each keystroke, and isn't included in backups or local storage.
  const searching = terms.length > 0;
  const index = useMemo(
    () =>
      list.map((item) => ({
        item,
        title: searching ? normalize(item.name) : "",
        body: searching ? normalize(item.text) : "",
        group: searching ? normalize(item.category || "") : "",
      })),
    [list, searching],
  );
  const since = Date.now() - days * 86400000;
  const visible = index.flatMap(({ item, title, body, group }) => {
    if (stars && !item.starred) return [];
    if (category && category !== "c:" + (item.category || "")) return [];
    if (days && item.time < since) return [];
    if (
      !terms.every((term) =>
        scope === "title"
          ? title.includes(term)
          : scope === "body"
            ? body.includes(term)
            : title.includes(term) ||
              group.includes(term) ||
              body.includes(term),
      )
    )
      return [];
    return [
      {
        ...item,
        match:
          scope === "title" ? undefined : bodyMatch(item.text, body, terms),
      },
    ];
  });
  if (order === "recent") visible.sort((a, b) => b.time - a.time);
  if (order === "name")
    visible.sort(
      (a, b) =>
        a.name.localeCompare(b.name, locale, { numeric: true }) ||
        b.time - a.time,
    );
  function reset() {
    selectCategory("");
    setScope("");
    setDays(0);
    search("");
    filterStars(false);
  }
  function move(item: Draft & { key: string }, value: string) {
    let next = value.slice(2);
    if (value === "new") {
      const input = prompt(t("newCategoryHint"))?.trim().normalize("NFC");
      if (!input) return;
      if (Array.from(input).length > 32 || /[\x00-\x1f]/.test(input))
        return status({ key: "newCategoryHint", error: true });
      next = input;
    }
    metadata(item.key, { category: next || undefined });
    if (
      category &&
      category !== "c:" + next &&
      !list.some(
        (row) =>
          row.key !== item.key && "c:" + (row.category || "") === category,
      )
    )
      selectCategory("");
  }
  function metadata(key: string, patch?: Pick<Draft, "category">) {
    try {
      const current = read(key);
      // Metadata changes never invalidate a text revision in an open editor.
      if (current)
        localStorage.setItem(
          key,
          JSON.stringify({
            ...current,
            ...(patch || { starred: !current.starred }),
          }),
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
  // A slow picture read must never replace the note chosen afterwards.
  const opening = useRef(0);
  useLayoutEffect(
    () => () => {
      opening.current++;
    },
    [],
  );
  const expandAfterRestore = useRef(false);
  useLayoutEffect(() => {
    // The first restore creates the shelf. Wait for React to mount it.
    if (expandAfterRestore.current && details.current) {
      details.current.open = true;
      expandAfterRestore.current = false;
    }
  }, [list]);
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
        if (!(await erase(d.key, d.revision, d.versions))) setChanged(true);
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
  const historyCount = visible.reduce(
    (n, d) => n + (d.versions?.length ?? 0),
    0,
  );
  async function transfer(
    kind: "save" | "history" | "restore" | "folder",
    file?: File,
  ) {
    if (working) return;
    setWorking(true);
    status({ key: "" });
    try {
      if (kind === "save" || kind === "history") {
        const history = kind === "history";
        if (
          !confirm(
            t(history ? "backupHistoryConfirm" : "backupConfirm")
              .replace("{n}", String(visible.length))
              .replace("{v}", String(historyCount)),
          )
        )
          return;
        await backupDrafts(visible, read, history);
        status({ key: "backupDone", count: visible.length });
      } else if (kind === "restore" && file) {
        const copies = await readBackup(file);
        const count = copies.reduce(
          (n, copy) => n + (copy.draft.versions?.length ?? 0),
          0,
        );
        if (
          !confirm(
            t(count ? "restoreHistoryConfirm" : "restoreConfirm")
              .replace("{n}", String(copies.length))
              .replace("{v}", String(count)),
          )
        )
          return;
        await restoreCopies(copies, prefix).catch(() => {
          throw Error("restoreFull");
        });
        reset();
        expandAfterRestore.current = true;
        notify();
        status({ key: "restoreDone", count: copies.length });
      } else if (kind === "folder") {
        const request = ++opening.current;
        const note = await openFolder();
        if (request === opening.current) open(note);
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
          "backupHistoryMissing",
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
            {t("libraryTitle")} ({list.length})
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
            <select
              className="scopeFilter"
              aria-label={t("libraryScope")}
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="">{t("libraryAll")}</option>
              <option value="title">{t("libraryName")}</option>
              <option value="body">{t("libraryText")}</option>
            </select>
            <select
              className="dateFilter"
              aria-label={t("libraryTime")}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              <option value="0">{t("libraryAny")}</option>
              <option value="7">{t("libraryWeek")}</option>
              <option value="30">{t("libraryMonth")}</option>
            </select>
            <select
              className="groupFilter"
              aria-label={t("draftGroup")}
              value={category}
              onChange={(e) => selectCategory(e.target.value)}
            >
              <option value="">{t("allGroups")}</option>
              <option value="c:">{t("ungrouped")}</option>
              {categories.map((c) => (
                <option key={c} value={"c:" + c}>
                  {c}
                </option>
              ))}
              {category.length > 2 &&
                !categories.includes(category.slice(2)) && (
                  <option value={category}>{category.slice(2)}</option>
                )}
            </select>
            <select
              className="orderFilter"
              aria-label={t("draftOrder")}
              value={order}
              onChange={(e) => sortBy(e.target.value)}
            >
              <option value="pinned">{t("starsFirst")}</option>
              <option value="recent">{t("lastEdited")}</option>
              <option value="name">{t("byTitle")}</option>
            </select>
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
                    const request = ++opening.current;
                    try {
                      const d = read(item.key);
                      if (!d) return notify();
                      setChanged(false);
                      const pictures = d.paths?.length
                        ? await pictureStore(item.key).catch(
                            () => ({}) as Pictures,
                          )
                        : {};
                      if (request !== opening.current || !details.current?.open)
                        return;
                      if (read(item.key)?.revision !== d.revision) {
                        setChanged(true);
                        return notify();
                      }
                      // Saving an incomplete set under the same key would
                      // overwrite recoverable blobs after a transient error.
                      const partial = d.paths?.some(
                        (path) => !(pictures[path] instanceof Blob),
                      );
                      if (partial && !confirm(t("draftReadCopy"))) return;
                      details.current.open = false;
                      open({
                        pictures,
                        name: partial
                          ? item.name + " · " + t("restoredNote")
                          : d.name,
                        text: d.text,
                        match:
                          item.revision === d.revision ? item.match : undefined,
                        draft: partial
                          ? undefined
                          : { key: item.key, revision: d.revision },
                      });
                    } catch {
                      fail(true);
                    }
                  }}
                >
                  <span className="draftLabel">
                    <strong>{item.name}</strong>
                    <small>{excerpt(item.text, item.name, item.match)}</small>
                  </span>
                  <small>{dateFormat.format(item.time)}</small>
                </button>
                <label className="groupPicker">
                  <Folder />
                  <select
                    aria-label={t("draftGroup") + " " + item.name}
                    title={item.category || t("draftGroup")}
                    value={"c:" + (item.category || "")}
                    onChange={(e) => move(item, e.target.value)}
                  >
                    <option value="c:">{t("ungrouped")}</option>
                    {categories.map((c) => (
                      <option key={c} value={"c:" + c}>
                        {c}
                      </option>
                    ))}
                    <option value="new">＋ {t("newCategory")}</option>
                  </select>
                </label>
                <button
                  className="favorite"
                  aria-pressed={!!item.starred}
                  title={t(item.starred ? "unstarNote" : "starNote")}
                  aria-label={
                    t(item.starred ? "unstarNote" : "starNote") +
                    " " +
                    item.name
                  }
                  onClick={() => metadata(item.key)}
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
            {historyCount > 0 && (
              <span>
                <button
                  className="small"
                  style={{ whiteSpace: "normal" }}
                  disabled={working}
                  onClick={() => transfer("history")}
                >
                  <Archive />
                  {t("backupWithHistory")} ({historyCount})
                </button>
              </span>
            )}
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
  openCopy: (note: Note) => void,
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
        retry.current = false;
        update("");
        setDirty(false);
        return;
      }
      const linked = linkedPictures(all, text);
      const paths = Object.keys(linked);
      function writeIndex(metadata = existing) {
        const value = JSON.stringify({
          name,
          text,
          time: Date.now(),
          revision,
          paths,
          starred: metadata?.starred || undefined,
          category: metadata?.category,
          versions: fork ? undefined : metadata?.versions,
        });
        localStorage.setItem(key, value);
        ref.current = { key, revision };
        return value;
      }
      if (
        retry.current ||
        (fork && paths.length) ||
        JSON.stringify(existing?.paths || []) !== JSON.stringify(paths)
      ) {
        const seq = ++pending.current;
        retry.current = true;
        setDirty(true);
        update("正在处理…");
        // Publish changed links only when the corresponding blob write succeeds.
        // Never roll back a newer save or a different tab's edit.
        pictureStore(key, linked, () => {
          if (pending.current !== seq || !enabled()) return false;
          const before = localStorage.getItem(key);
          const latest = parseDraft(before);
          if (
            current && !fork
              ? latest?.revision !== current.revision
              : before !== null
          )
            return false;
          const value = writeIndex(latest || existing);
          return () => {
            const raw = localStorage.getItem(key);
            const now = parseDraft(raw);
            if (now?.revision !== revision) return;
            if (before === null) localStorage.removeItem(key);
            else if (raw === value) localStorage.setItem(key, before);
            else {
              // A star, category or version change can share our revision.
              // Keep those edits while restoring the previous text and paths.
              localStorage.setItem(
                key,
                JSON.stringify({
                  ...latest,
                  starred: now.starred,
                  category: now.category,
                  versions: now.versions,
                }),
              );
            }
            if (ref.current?.revision === revision) ref.current = current;
            notify();
          };
        })
          .then(() => {
            notify();
            if (pending.current !== seq) return;
            retry.current = false;
            setDirty(false);
            update(fork ? "draftFork" : "draftSaved");
          })
          .catch(() => {
            if (pending.current === seq) {
              // After rollback the old links are authoritative again. Undo
              // can return to plain text even when IndexedDB stays unavailable.
              retry.current = ref.current?.revision === revision;
              update("draftFail");
              setDirty(true);
            }
          });
      } else {
        writeIndex();
        setDirty(false);
        update(fork ? "draftFork" : "draftSaved");
        notify();
      }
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
              if (option.toggle()) {
                if (name || text) save(name, text);
              } else if (status === "正在处理…") {
                pending.current++;
                update("localDraft");
                setDirty(true);
              }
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
        {status === "draftFail" && option.on && (
          <button onClick={() => save(name, text)}>{t("retryDraft")}</button>
        )}
        {ref.current && (
          <button
            onClick={async () => {
              const cur = ref.current;
              if (!cur) return;
              try {
                const expected = read(cur.key)?.versions;
                if (!confirm(t("deleteDraft"))) return;
                if (!(await erase(cur.key, cur.revision, expected))) {
                  update("draftChanged");
                  return;
                }
                if (ref.current !== cur) return;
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
  function versions(t: Translate) {
    const record = ref.current;
    const edit = pending.current;
    if (!record) return null;
    return (
      <Versions
        key={record.key}
        t={t}
        record={record}
        read={read}
        refresh={notify}
        subscribe={updated}
        pictures={pictures}
        ready={option.on && (status === "draftSaved" || status === "draftFork")}
        restore={async (draft, images) => {
          const [saved] = await restoreCopies(
            [{ draft, pictures: images }],
            prefix,
          ).catch(() => {
            throw Error("restoreFull");
          });
          notify();
          if (
            pending.current === edit &&
            ref.current === record &&
            read(record.key)?.revision === record.revision
          )
            openCopy({
              name: draft.name,
              text: draft.text,
              pictures: images,
              draft: { key: saved.key, revision: draft.revision },
            });
        }}
      />
    );
  }
  return { save, controls, versions };
}
