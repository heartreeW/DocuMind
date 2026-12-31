import "./editor.css";
import { saveFolder, foldersAvailable } from "./folder";
import {
  linkedPictures,
  missingPictures,
  readTextNote,
  maxText,
  maxImages,
  noteLimit,
  MiB,
  exportNote,
  type Pictures,
} from "./pictures";
import { DraftShelf, useDraft, type Note } from "./drafts";
export type { Note } from "./drafts";
import { readClip, placeImages, gridMarkdown, gridRows } from "./clipboard";
import {
  lazy,
  Suspense,
  type ComponentProps,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ArrowRight,
  FolderDown,
  Undo2,
  Redo2,
  Columns2,
  PenLine,
  Bold,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FilePenLine,
  Heading2,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  ImagePlus,
  Plus,
  Quote,
  ShieldCheck,
  Table2,
  LoaderCircle,
} from "lucide-react";

type Translate = (key: string) => string;
export { readTextNote } from "./portable";
const accept =
  ".pdf,.docx,.xlsx,.pptx,.jpeg,.png,.jpg,.webp,.md,.markdown,.txt,.zip";

// Keep image bytes out of Markdown and reuse the same generated links when
// switching between the clipboard's original text and its optional formatting.
function attach(files: File[], pictures: Pictures = {}) {
  if (!files.length) return { all: pictures, links: [] as string[] };
  if (Object.keys(pictures).length + files.length > maxImages)
    throw Error("bundleLimit");
  if (
    files.some(
      (f) =>
        !/^image\/(png|jpeg|webp)$/.test(f.type) ||
        !f.size ||
        f.size > 30 * MiB,
    ) ||
    [...Object.values(pictures), ...files].reduce((n, f) => n + f.size, 0) >
      100 * MiB
  )
    throw Error("pictureLimit");
  const all = { ...pictures };
  const links = files.map((f) => {
    const path =
      "assets/paste-" + crypto.randomUUID().slice(-12) + "." + f.type.slice(6);
    all[path] = f;
    return "![](" + path + ")";
  });
  return { all, links };
}

export function QuickStart({
  t,
  busy,
  open,
  convert,
  fail,
}: {
  t: Translate;
  busy: boolean;
  open: (note: Note) => void;
  convert: (files: File[]) => void;
  fail: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [reading, setReading] = useState(false);
  const locked = reading || busy;
  function textNote(text: string, name = "", formatted?: string) {
    if (new Blob([text]).size > maxText || text.includes("\0"))
      return fail("textLimit");
    open({ name, text: text.replace(/\r\n?/g, "\n"), formatted });
  }
  async function choose(list: FileList) {
    if (locked || !list.length) return;
    const files = Array.from(list);
    const note = files.find((f) => /\.(md|markdown|txt|zip)$/i.test(f.name));
    if (!note) return convert(files);
    if (files.length !== 1) return fail("oneText");
    setReading(true);
    try {
      open(await readTextNote(note));
    } catch {
      fail(/\.zip$/i.test(note.name) ? "badBundle" : "textLimit");
    } finally {
      setReading(false);
    }
  }
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      const data = e.clipboardData;
      if (
        !data ||
        locked ||
        document.querySelector("dialog[open],.overlay") ||
        (e.target instanceof Element &&
          e.target.closest("textarea,input,select,[contenteditable=true]"))
      )
        return;
      const clip = readClip(data);
      const { text, formatted, files } = clip;
      if (!files.length && !text) return;
      e.preventDefault();
      if (!files.length) return textNote(text, "", formatted);
      // A screenshot alone still starts recognition. Mixed clipboard content
      // opens as a note so that neither the text nor the local image is lost.
      if (!text.trim() || files.some((f) => !f.type.startsWith("image/")))
        return data.files.length ? choose(data.files) : convert(files);
      if (new Blob([text]).size > maxText || text.includes("\0"))
        return fail("textLimit");
      try {
        const { all, links } = attach(files);
        const tail = "\n\n" + links.join("\n\n");
        const content = placeImages(clip, links) ?? {
          text: text + tail,
          formatted: formatted && formatted + tail,
        };
        open({ name: "", ...content, pictures: all });
      } catch (e) {
        fail(e instanceof Error ? e.message : "pictureLimit");
      }
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  });
  return (
    <section className="quickStart">
      <input
        hidden
        type="file"
        ref={input}
        multiple
        accept={accept}
        disabled={locked}
        onChange={(e) => {
          if (e.target.files) choose(e.target.files);
          e.target.value = "";
        }}
      />
      <DraftShelf t={t} open={open} showToggle />
      <div className="quickWays">
        <button
          className={"quickDrop" + (drag ? " over" : "")}
          disabled={locked}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            choose(e.dataTransfer.files);
          }}
        >
          <img src="/folder.svg" alt="" />
          <strong>{t("拖拽文件到此处")}</strong>
          <span>
            PDF · Word · PowerPoint · Excel · {t("图片")} · MD · TXT · ZIP
          </span>
          <span className="primary">
            {locked ? <LoaderCircle className="animate-spin" /> : <Plus />}
            {t(locked ? "正在处理…" : "选择文件")}
          </span>
        </button>
        <div className="quickWrite">
          <span className="writeIcon">
            <FilePenLine />
          </span>
          <h2>{t("writeNow")}</h2>
          <p>{t("pasteHint")}</p>
          <button
            className="small"
            disabled={locked}
            onClick={() => open({ text: "", name: "" })}
          >
            {t("newNote")}
            <ArrowRight />
          </button>
        </div>
      </div>
      <div className="quickFooter">
        <span>
          <ShieldCheck />
          {t("文件仅在本机处理，不会上传至云端。")}
        </span>
        <span>{t("quickLimit")}</span>
      </div>
    </section>
  );
}

export function CopyMarkdown({ text, t }: { text: string; t: Translate }) {
  const [feedback, set] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const id = setTimeout(() => set(""), 2600);
    return () => clearTimeout(id);
  }, [feedback]);
  return (
    <button
      className="small"
      disabled={!text}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set("copiedMd");
        } catch {
          set("copyManual");
        }
      }}
    >
      {feedback === "copiedMd" ? <Check /> : <Copy />}
      <span aria-live="polite">{t(feedback || "copyMd")}</span>
    </button>
  );
}

const RenderPreview = lazy(() => import("./preview"));
export function Preview(props: ComponentProps<typeof RenderPreview>) {
  return (
    <Suspense fallback={<LoaderCircle className="animate-spin" />}>
      <RenderPreview {...props} />
    </Suspense>
  );
}

// Convert a rectangular spreadsheet selection only by explicit user action.
export function sheetTable(source: string) {
  return gridMarkdown(gridRows(source));
}

export function FormatBar({
  boundary,
  edit,
  t,
  change,
  disabled,
}: {
  boundary?: () => void;
  edit: RefObject<HTMLTextAreaElement | null>;
  t: Translate;
  change: (v: string) => void;
  disabled?: boolean;
}) {
  const [error, setError] = useState(false);
  useEffect(() => {
    const target = edit.current;
    if (!target) return;
    function shortcut(e: KeyboardEvent) {
      if (e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey))
        return;
      const key = e.key.toLowerCase();
      if (key === "b" || key === "i") {
        e.preventDefault();
        format(key === "b" ? "**" : "_");
      }
    }
    target.addEventListener("keydown", shortcut);
    return () => target.removeEventListener("keydown", shortcut);
  });
  function format(mark: string) {
    const el = edit.current;
    if (!el || el.readOnly) return;
    setError(false);
    let { selectionStart: start, selectionEnd: end, value } = el;
    let content = value.slice(start, end),
      offset = 0,
      size = 0;
    const inline = mark === "**" || mark === "_";
    if (!inline) {
      if (mark === "table" && start === end) {
        start = 0;
        end = value.length;
      } else {
        start = value.slice(0, start).lastIndexOf("\n") + 1;
        if (end > start && value[end - 1] === "\n") end--;
        const nl = value.indexOf("\n", end);
        end = nl < 0 ? value.length : nl;
      }
      content = value.slice(start, end);
    }
    if (mark === "table") {
      const result = sheetTable(content);
      if (!result) {
        setError(true);
        el.focus();
        return;
      }
      content = result;
      size = content.length;
    } else if (inline) {
      if (
        start >= mark.length &&
        value.slice(start - mark.length, start) === mark &&
        value.slice(end, end + mark.length) === mark
      ) {
        start -= mark.length;
        end += mark.length;
        size = content.length;
      } else {
        content = content || t("placeholderText");
        offset = mark.length;
        size = content.length;
        content = mark + content + mark;
      }
    } else {
      const lines = content.split("\n");
      const markers = lines.map((_, i) =>
        mark === "1. " ? i + 1 + ". " : mark,
      );
      const remove = lines.every((line, i) => line.startsWith(markers[i]));
      content = lines
        .map((line, i) =>
          remove ? line.slice(markers[i].length) : markers[i] + line,
        )
        .join("\n");
      if (el.selectionStart === el.selectionEnd)
        offset = Math.max(
          0,
          el.selectionStart - start + (remove ? -mark.length : mark.length),
        );
      else size = content.length;
    }
    el.focus();
    el.setSelectionRange(start, end);
    // Keep formatting separate from both previous and subsequent typing.
    boundary?.();
    // Keep the browser's undo stack where insertText is available.
    if (!document.execCommand?.("insertText", false, content)) {
      el.setRangeText(content, start, end, "end");
      change(el.value);
    }
    boundary?.();
    el.setSelectionRange(start + offset, start + offset + size);
  }
  const actions = [
    ["headingMd", "## ", Heading2],
    ["boldMd", "**", Bold],
    ["italicMd", "_", Italic],
    ["listMd", "- ", List],
    ["orderedMd", "1. ", ListOrdered],
    ["checkMd", "- [ ] ", ListChecks],
    ["quoteMd", "> ", Quote],
    ["tableMd", "table", Table2],
  ] as const;
  return (
    <div className="formatBar">
      {actions.map(([key, mark, Icon]) => (
        <button
          key={key}
          type="button"
          disabled={disabled}
          aria-label={t(key)}
          title={t(key)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => format(mark)}
        >
          <Icon />
          {mark === "table" && t(key)}
        </button>
      ))}
      {error && <span role="status">{t("tableHelp")}</span>}
    </div>
  );
}

export function Writer({
  note,
  t,
  setDirty,
  openCopy,
}: {
  openCopy: (note: Note) => void;
  note: Note;
  t: Translate;
  setDirty: (v: boolean) => void;
}) {
  const [md, set] = useState(note.text),
    [name, rename] = useState(note.name);
  const edit = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!note.match || !edit.current) return;
    const { start, end } = note.match;
    edit.current.focus();
    edit.current.setSelectionRange(start, end);
  }, [note.match]);
  const [paste, setPaste] = useState({
    text: note.text,
    formatted: note.formatted,
    table: !!note.formatted?.startsWith("| ") && note.text.includes("\t"),
  });
  const [pictures, store] = useState<Pictures>(note.pictures || {});
  const draft = useDraft(note, setDirty, pictures, openCopy);
  const [visual, switchView] = useState(false);
  const [pictureTail, targetPicture] = useState<number | null>(null);
  function blockTail(target: EventTarget) {
    if (!(target instanceof Element)) return null;
    const block = target.closest<HTMLElement>("[data-picture-tail]");
    return block ? Number(block.dataset.pictureTail) : null;
  }
  const cursor = useRef<{
    value: string;
    start: number;
    end: number;
    top: number;
  } | null>(null);
  function view(activate: boolean) {
    if (activate === visual) return;
    targetPicture(null);
    const el = edit.current;
    if (el)
      cursor.current = {
        value: el.value,
        start: el.selectionStart,
        end: el.selectionEnd,
        top: el.scrollTop,
      };
    switchView(activate);
  }
  useLayoutEffect(() => {
    if (visual || !cursor.current || !edit.current) return;
    const { value, start, end, top } = cursor.current;
    cursor.current = null;
    if (edit.current.value === value) {
      edit.current.setSelectionRange(start, end);
      edit.current.scrollTop = top;
    }
  }, [visual]);
  const [forcePreview, enablePreview] = useState(false);
  const paused =
    !visual &&
    !forcePreview &&
    md.length > MiB / 3 &&
    new Blob([md]).size > MiB;
  const [notice, announce] = useState("");
  const [savedFolder, setSavedFolder] = useState("");
  async function saveCopy() {
    if (!md || exporting) return;
    const reason = noteLimit(md, pictures);
    if (reason || missing.length) return fail(reason || "backupMissing");
    writing(true);
    fail("");
    setSavedFolder("");
    announce("");
    try {
      const path = await saveFolder(file, md, pictures);
      setSavedFolder(path);
      setDirty(false);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        fail("folderSaveFail");
    } finally {
      writing(false);
    }
  }
  const history = useRef<{ back: string[]; forward: string[]; group?: object }>(
    { back: [], forward: [] },
  ).current;
  const typing = useRef({});
  const [issue, fail] = useState("");
  const [exporting, writing] = useState(false);
  const hasPictures = Object.keys(linkedPictures(pictures, md)).length > 0;
  const missing = missingPictures(pictures, md);
  const repair = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  function reconnect(files: FileList) {
    const all = { ...pictures };
    let count = 0;
    for (const file of Array.from(files)) {
      const path = "assets/" + file.name;
      if (
        !missing.includes(path) ||
        !file.size ||
        file.size > 30 * 1024 * 1024 ||
        !/^image\/(png|jpeg|webp|gif|bmp|tiff)$/.test(file.type)
      )
        continue;
      all[path] = file;
      count++;
    }
    if (!count) return fail("pictureMismatch");
    if (
      Object.values(all).reduce((n, file) => n + file.size, 0) >
      100 * 1024 * 1024
    )
      return fail("pictureLimit");
    if (Object.keys(all).length > maxImages) return fail("bundleLimit");
    fail("");
    store(all);
    draft.save(name, md, all);
  }
  const file =
    name.trim() || md.match(/^#{1,6}[ \t]+(.+)$/m)?.[1] || "DocuMind";
  // Limit the session history by both edit count and total source size.
  // Image blobs stay in the note until closed; exports only use current links.
  function change(v: string, group?: object, all = pictures) {
    if (v === md) return;
    // Only a grouped edit inside the current field can keep its target.
    if (
      pictureTail != null &&
      (!group || !v.endsWith(md.slice(md.length - pictureTail)))
    )
      targetPicture(null);
    if (!group || history.group !== group) {
      history.back.push(md);
      let size = history.back.reduce((total, entry) => total + entry.length, 0);
      while (
        history.back.length > 1 &&
        (size > 2000000 || history.back.length > 50)
      ) {
        size -= history.back.shift()!.length;
      }
    }
    // Escape, or editing a field back to its original value, leaves no edit.
    if (group && history.back.at(-1) === v) {
      history.back.pop();
      history.group = undefined;
    } else history.group = group;
    history.forward = [];
    announce("");
    setSavedFolder("");
    set(v);
    draft.save(name, v, all);
  }
  const surface = useRef<HTMLDivElement>(null);
  function step(redo: boolean) {
    const from = redo ? history.forward : history.back;
    const target = from.pop();
    if (target === undefined) return;
    targetPicture(null);
    // Release the visual Markdown snapshot first, otherwise the next input
    // could replace an undo with the text from the previously focused field.
    if (visual && document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    (redo ? history.back : history.forward).push(md);
    history.group = undefined;
    announce("");
    setSavedFolder("");
    set(target);
    draft.save(name, target);
    if (visual) surface.current?.focus({ preventScroll: true });
    else {
      let end = target.length,
        old = md.length;
      while (end > 0 && old > 0 && target[end - 1] === md[old - 1]) {
        end--;
        old--;
      }
      placeCaret(target, end);
    }
  }
  // Restore selection in the commit that replaces the controlled value.
  // A later animation frame can steal a new caret set by the next click.
  const pendingSelection = useRef<{ value: string; at: number } | null>(null);
  function placeCaret(value: string, at: number) {
    if (edit.current?.value === value) {
      edit.current.setSelectionRange(at, at);
      return;
    }
    pendingSelection.current = { value, at };
  }
  useLayoutEffect(() => {
    const pending = pendingSelection.current;
    pendingSelection.current = null;
    const el = edit.current;
    if (!pending || !el || el.value !== pending.value) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(pending.at, pending.at);
  });
  // Browser undo stacks are local to each textarea/contenteditable and reset
  // on view changes. Use the same document history as the toolbar buttons.
  useEffect(() => {
    const root = surface.current;
    if (!root || exporting) return;
    function historyKey(e: KeyboardEvent | InputEvent) {
      if (e.isComposing || !e.cancelable || e.defaultPrevented) return;
      if (e.target instanceof HTMLTextAreaElement && e.target !== edit.current)
        return;
      if (e instanceof InputEvent) {
        if (!["historyUndo", "historyRedo"].includes(e.inputType)) return;
        e.preventDefault();
        step(e.inputType === "historyRedo");
      } else {
        const key = e.key.toLowerCase();
        if (
          e.altKey ||
          !(e.ctrlKey || e.metaKey) ||
          (key !== "z" && key !== "y")
        )
          return;
        e.preventDefault();
        step(e.shiftKey || key === "y");
      }
    }
    root.addEventListener("keydown", historyKey);
    root.addEventListener("beforeinput", historyKey);
    return () => {
      root.removeEventListener("keydown", historyKey);
      root.removeEventListener("beforeinput", historyKey);
    };
  });
  async function download() {
    if (!md || exporting) return;
    if (missing.length && !confirm(t("partialNote"))) return;
    const reason = noteLimit(md, pictures);
    if (reason && !confirm(t(reason) + " " + t("rawCopy"))) return;
    writing(true);
    fail("");
    try {
      await exportNote(file, md, pictures, !!reason);
      // A browser download may still be cancelled in the Save dialog.
      // Only a verified folder write can clear an unsaved draft warning.
      announce("downloadStarted");
    } catch {
      fail("saveError");
    } finally {
      writing(false);
    }
  }
  function insertContent(
    files: File[],
    clip?: ReturnType<typeof readClip>,
    target = pictureTail,
  ) {
    const el = edit.current;
    if ((!el && !visual) || exporting) return;
    let media: ReturnType<typeof attach>;
    try {
      media = attach(files, pictures);
    } catch (error) {
      fail(error instanceof Error ? error.message : "pictureLimit");
      return;
    }
    const { links, all } = media;
    const placed = clip && placeImages(clip, links);
    // Recheck the parsed block before using a saved target. Never overwrite
    // any part of the selected block or use an offset from another view.
    const anchored =
      !el &&
      links.length > 0 &&
      target != null &&
      target <= md.length &&
      !!surface.current?.querySelector(`[data-picture-tail="${target}"]`);
    const at = anchored ? md.length - target : md.length;
    const {
      selectionStart: start,
      selectionEnd: end,
      value,
    } = el ?? { selectionStart: at, selectionEnd: at, value: md };
    const before = value.slice(0, start),
      after = value.slice(end);
    const inline =
      !!el &&
      links.length &&
      !clip?.text &&
      !!before &&
      !before.endsWith("\n") &&
      !!after &&
      !after.startsWith("\n");
    const newline = anchored && after.startsWith("\r\n") ? "\r\n" : "\n";
    const prefix =
      (!el || (links.length && !placed)) &&
      !inline &&
      before &&
      !before.endsWith("\n")
        ? newline.repeat(2)
        : "";
    const gap =
      !anchored || after.startsWith(newline.repeat(2))
        ? ""
        : newline.repeat(after.startsWith(newline) ? 1 : 2);
    const tail =
      links.length && !placed
        ? (clip?.text ? newline.repeat(2) : "") +
          links.join(inline ? " " : newline.repeat(2)) +
          (inline || anchored ? "" : "\n\n")
        : "";
    const insert = (text: string) =>
      before + prefix + text + tail + gap + after;
    const content = placed ?? clip;
    const result = insert(content?.text || "");
    if (content?.formatted) {
      const table = !!clip?.grid;
      const lead =
        before && !prefix
          ? "\n".repeat(2 - (before.match(/\n{0,2}$/)?.[0].length ?? 0))
          : "";
      const end =
        after && !tail
          ? "\n".repeat(2 - (after.match(/^\n{0,2}/)?.[0].length ?? 0))
          : "";
      const block = table ? lead + content.formatted + end : content.formatted;
      setPaste({ text: result, formatted: insert(block), table });
    }
    fail("");
    if (links.length) store(all);
    change(result, undefined, all);
    if (!el) {
      if (links.length) announce(anchored ? "visualPasteHere" : "visualPaste");
      surface.current?.focus({ preventScroll: true });
      return;
    }
    placeCaret(result, result.length - after.length);
  }
  return (
    <section className="review card writer">
      <div className="quickActions">
        <input
          type="text"
          readOnly={exporting}
          aria-label={t("fileName")}
          placeholder={t("fileName")}
          value={name}
          onChange={(e) => {
            setSavedFolder("");
            announce("");
            rename(e.target.value);
            draft.save(e.target.value, md);
          }}
        />
        <CopyMarkdown text={md} t={t} />
        <ExportMenu
          t={t}
          md={md}
          name={file}
          pictures={pictures}
          disabled={exporting}
        />
        {foldersAvailable && (
          <button
            className="small"
            disabled={!md || exporting}
            onClick={saveCopy}
          >
            <FolderDown />
            {t("saveFolder")}
          </button>
        )}
        <button
          className="primary"
          disabled={!md || exporting}
          onClick={download}
        >
          <Download />
          {t(hasPictures ? "portable" : "下载 MD")}
        </button>
      </div>
      {draft.controls(t, name, md)}
      {draft.versions(t)}
      {notice && (
        <small className="folderResult" role="status">
          {t(notice)}
        </small>
      )}
      {savedFolder && (
        <small className="folderResult" role="status">
          {t("folderSaved")} {savedFolder}
        </small>
      )}
      {!!missing.length && (
        <div className="repairPics" role="status">
          <div>
            <strong>
              {t("missingPics")} ({missing.length})
            </strong>
            <p>{missing.join(" · ")}</p>
          </div>
          <input
            type="file"
            multiple
            hidden
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff"
            ref={repair}
            onChange={(e) => {
              if (e.target.files?.length) reconnect(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="small"
            disabled={exporting}
            onClick={() => repair.current?.click()}
          >
            <Plus />
            {t("reconnect")}
          </button>
        </div>
      )}
      {issue && <div role="alert">{t(issue)}</div>}
      {hasPictures && <p className="assetHint">{t("noteImages")}</p>}
      {paste.formatted &&
        paste.formatted !== paste.text &&
        (md === paste.text || md === paste.formatted) && (
          <button
            className="small pasteStyle"
            onClick={() =>
              change(md === paste.text ? paste.formatted! : paste.text)
            }
          >
            <ClipboardPaste />
            {t(
              md === paste.text
                ? paste.table
                  ? "gridHeaders"
                  : "applyFormat"
                : "plainPaste",
            )}
          </button>
        )}
      <div className="noteToolbar">
        <div className="viewChoices">
          <button
            type="button"
            disabled={exporting}
            aria-pressed={!visual}
            onClick={() => view(false)}
          >
            <Columns2 />
            {t("viewSplit")}
          </button>
          <button
            type="button"
            disabled={exporting || paused}
            aria-pressed={visual}
            onClick={() => view(true)}
          >
            <PenLine />
            {t("viewVisual")}
          </button>
        </div>
        {visual ? (
          <small>
            {t(pictureTail == null ? "inlineEditHint" : "picturePosition")}
          </small>
        ) : (
          <FormatBar
            t={t}
            edit={edit}
            change={change}
            disabled={exporting}
            boundary={() => {
              typing.current = {};
            }}
          />
        )}
        <div className="noteHistory">
          <input
            ref={picker}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            onChange={(e) => {
              if (e.target.files?.length)
                insertContent(Array.from(e.target.files));
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={exporting}
            title={t("insertPicture")}
            aria-label={t("insertPicture")}
            onClick={() => picker.current?.click()}
          >
            <ImagePlus />
          </button>
          <button
            disabled={!history.back.length || exporting}
            aria-label={t("noteUndo")}
            title={t("noteUndo")}
            onClick={() => step(false)}
          >
            <Undo2 />
          </button>
          <button
            disabled={!history.forward.length || exporting}
            aria-label={t("noteRedo")}
            title={t("noteRedo")}
            onClick={() => step(true)}
          >
            <Redo2 />
          </button>
        </div>
      </div>

      <div
        ref={surface}
        tabIndex={-1}
        className={visual ? "writeGrid visualGrid" : "writeGrid"}
      >
        {!visual && (
          <div>
            <h2>Markdown</h2>
            <textarea
              ref={edit}
              autoFocus
              aria-label="Markdown"
              value={md}
              placeholder={t("pasteText")}
              readOnly={exporting}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) e.preventDefault();
              }}
              onDrop={(e) => {
                if (e.dataTransfer.files.length) {
                  e.preventDefault();
                  e.stopPropagation();
                  insertContent(Array.from(e.dataTransfer.files));
                }
              }}
              onPaste={(e) => {
                const clip = readClip(e.clipboardData);
                const { files } = clip;
                if (!files.length && !clip.text) return;
                e.preventDefault();
                insertContent(files, clip);
              }}
              onCut={() => {
                typing.current = {};
              }}
              onChange={(e) => {
                const kind = (e.nativeEvent as InputEvent).inputType;
                const boundary = [
                  "insertLineBreak",
                  "insertFromDrop",
                  "deleteByCut",
                ].includes(kind);
                change(e.target.value, boundary ? undefined : typing.current);
              }}
              onPointerDown={() => {
                typing.current = {};
              }}
              onBlur={() => {
                typing.current = {};
              }}
              onKeyDown={(e) => {
                if (
                  /^(Arrow|Home|End|Page)/.test(e.key) ||
                  ((e.metaKey || e.ctrlKey) && e.key === "a")
                )
                  typing.current = {};
                if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                  e.preventDefault();
                  download();
                }
              }}
            />
          </div>
        )}
        <div>
          {!visual && <h2>{t("预览")}</h2>}
          <div
            className="read"
            onFocusCapture={
              visual ? (e) => targetPicture(blockTail(e.target)) : undefined
            }
            onClickCapture={
              visual ? (e) => targetPicture(blockTail(e.target)) : undefined
            }
            onDragOver={(e) => {
              if (visual && e.dataTransfer.types.includes("Files"))
                e.preventDefault();
            }}
            onDrop={(e) => {
              const files = Array.from(e.dataTransfer.files);
              if (
                !visual ||
                !files.length ||
                !files.some((f) => f.type.startsWith("image/"))
              )
                return;
              e.stopPropagation();
              e.preventDefault();
              if (document.activeElement instanceof HTMLElement)
                document.activeElement.blur();
              insertContent(files, undefined, blockTail(e.target));
            }}
            onPaste={(e) => {
              const target = e.target as HTMLElement;
              if (!visual || target instanceof HTMLTextAreaElement) return;
              const clip = readClip(e.clipboardData);
              const { files } = clip;
              if (!files.length) {
                if (
                  !clip.text ||
                  (!clip.formatted && e.clipboardData.getData("text/plain"))
                )
                  return;
                // Plain inline edits stay with the caret and native IME.
                if (
                  !target.hasAttribute("data-new-paragraph") ||
                  target.textContent
                ) {
                  if (!e.clipboardData.getData("text/plain")) {
                    e.preventDefault();
                    document.execCommand("insertText", false, clip.text);
                  }
                  return;
                }
              }
              e.preventDefault();
              target.blur();
              insertContent(files, clip, blockTail(target));
            }}
            onKeyDown={(e) => {
              if (
                !visual ||
                e.nativeEvent.isComposing ||
                !(e.metaKey || e.ctrlKey)
              )
                return;
              if (e.key.toLowerCase() === "s") {
                e.preventDefault();
                (e.target as HTMLElement).blur();
                download();
              }
            }}
          >
            {paused ? (
              <div className="previewNotice">
                <p>{t("previewPaused")}</p>
                <button className="small" onClick={() => enablePreview(true)}>
                  {t("预览")}
                </button>
              </div>
            ) : md || visual ? (
              <Preview
                key={visual ? "visual" : "split"}
                visual={visual}
                pictureTail={pictureTail}
                text={md}
                change={exporting ? undefined : change}
                pictures={pictures}
                t={t}
              />
            ) : (
              <p>
                <ClipboardPaste />
                {t("tableHelp")}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function ExportMenu({
  name,
  md,
  t,
  pictures,
  url,
  disabled,
}: {
  name: string;
  md: string;
  t: Translate;
  pictures?: Pictures;
  url?: string;
  disabled?: boolean;
}) {
  const [busy, working] = useState(false);
  const [message, show] = useState("");
  async function start(format: string) {
    if (!format || !md || busy || disabled) return;
    const reason = noteLimit(md, pictures || {});
    if (reason) return show(reason);
    if (
      format !== "txt" &&
      pictures &&
      missingPictures(pictures, md).length &&
      !confirm(t("partialNote"))
    )
      return;
    working(true);
    show("");
    try {
      const { exportDocument } = await import("./noteExport");
      await exportDocument(format, name, md, pictures, url, t("uiLocale"));
    } catch {
      show("exportFail");
    } finally {
      working(false);
    }
  }
  return (
    <>
      <select
        className="small exportFormats"
        aria-label={t("moreFormats")}
        disabled={!md || busy || disabled}
        value=""
        onChange={(e) => start(e.target.value)}
      >
        <option value="" disabled>
          {t(busy ? "正在处理…" : "moreFormats")}
        </option>
        <option value="docx">Word (.docx)</option>
        <option value="pdf">{t("printPdf")}</option>
        <option value="html">HTML (.html)</option>
        <option value="txt">{t("textFile")}</option>
      </select>
      {message && (
        <small className="warn" role="alert">
          {t(message)}
        </small>
      )}
    </>
  );
}
