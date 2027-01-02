import { useState, useEffect, useRef, useMemo } from "react";
import "./regionZoom.css";
import "./proofIndex.css";
import { AddToLibrary } from "./drafts";
import {
  RegionReader,
  ChartReview,
  Crop,
  PatchUndo,
  type Chart,
} from "./regionReview";
import { downloadBlob, safeTitle } from "./portable";
import Proofread, {
  type Finding,
  type Pending,
  rebaseFindings,
  mergeEdits,
  editSpan,
} from "./proofread";
import { importNote, references } from "./pictures";
import {
  CopyMarkdown,
  ExportMenu,
  FormatBar,
  Preview,
  type Note,
} from "./quick";
import {
  FilePenLine,
  Download,
  Save,
  ArrowUpRight,
  FileText,
  Image as Pic,
  AlertTriangle,
  Calculator,
  Search,
  Link2,
  Undo2,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
} from "lucide-react";

type ReaderProps = {
  onNote: (n: Note) => void;
  url: string;
  name: string;
  t: (s: string) => string;
  request: (a: string, b?: string, c?: BodyInit) => Promise<any>;
  setDirty: (v: boolean) => void;
};
type ImageRecord = {
  path: string;
  source: string;
  page?: number;
  status: string;
  localError?: string;
  engine?: string;
  text?: string;
  checks?: Finding[];
  originalReading?: string;
  chart?: Chart;
  restoredArrows?: number;
  joinedSigns?: number;
  table?: {
    header: string;
    region: Region;
    rows: number;
    columns: number;
    reread: number;
    recovered: number;
  };
};
type Conflict = {
  pdfLayer?: boolean;
  path: string;
  source: string;
  local: string;
  candidate: string;
  reasons: string[];
  values?: string[];
  localNumbers?: string[];
  modelNumbers?: string[];
};
type Formula = {
  cell: string;
  status: string;
  formula: string;
  calculated?: number;
  cache?: number;
};
type Region = [number, number, number, number];
type Report = {
  reviewPending?: Pending;
  revision: number;
  includeImages?: boolean;
  images: ImageRecord[];
  analysis: ImageRecord[];
  formulas: Formula[];
  pages: number;
  sourcePages?: number[];
  totalPages?: number;
  classification?: {
    documentType: string;
    evidence: string;
    recommendation: string;
  };
  reusedOcrPages?: number[];
  pageAnchors?: { page: number; line: number; text: string }[];
  pdfDetails?: {
    page: number;
    kind: string;
    start?: number;
    anchor?: string;
    rows?: number;
    region?: Region;
    line?: number;
  }[];
  conflicts: Conflict[];
  warnings: string[];
  mode: string;
};

// Exact original lines may repeat. After edits only trust a unique match.
function findAnchor(md: string, text: string, line?: number, heading = false) {
  if (!text) return -1;
  if (line) {
    const prefix = md.split("\n", line);
    if (prefix[line - 1] === text)
      return prefix.join("\n").length - text.length;
  }
  const value = heading ? "\n" + text + "\n" : text;
  const body = heading ? "\n" + md + "\n" : md;
  const first = body.indexOf(value);
  return first >= 0 && body.indexOf(value, first + 1) < 0 ? first : -1;
}

// Measure wrapped lines using the editor's own typography and width. A
// character ratio drifts badly on pages containing wide Markdown tables.
function scrollToText(el: HTMLTextAreaElement, pos: number) {
  const mirror = document.createElement("div");
  const css = getComputedStyle(el);
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    left: "0",
    top: "0",
    width: el.clientWidth + "px",
    boxSizing: "border-box",
    padding: css.padding,
    font: css.font,
    lineHeight: css.lineHeight,
    letterSpacing: css.letterSpacing,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    tabSize: css.tabSize,
  });
  mirror.textContent = el.value.slice(0, pos) + "\u200b";
  document.body.append(mirror);
  const top = mirror.offsetHeight;
  mirror.remove();
  el.scrollTop = Math.max(0, top - el.clientHeight * 0.35);
}

// Show each version relative to the same saved text. Keep the actual
// contents selectable, even for a removed line or a very long paragraph.
function VersionText({
  base,
  text,
  label,
}: {
  base: string;
  text: string;
  label: string;
}) {
  const box = useRef<HTMLPreElement>(null);
  const span = useMemo(
    () => (text === base ? undefined : editSpan(base, text)),
    [base, text],
  );
  useEffect(() => {
    const el = box.current;
    const mark = el?.querySelector("mark");
    if (el && mark)
      el.scrollTop = Math.max(0, mark.offsetTop - el.clientHeight / 3);
  }, [span]);
  return (
    <div>
      <strong>{label}</strong>
      <pre ref={box} tabIndex={0} aria-label={label}>
        {span ? (
          <>
            {text.slice(0, span.start)}
            <mark>{span.insert}</mark>
            {text.slice(span.start + span.insert.length)}
          </>
        ) : (
          text
        )}
      </pre>
    </div>
  );
}

export default function Review({
  onNote,
  url,
  name,
  t,
  request,
  setDirty,
}: ReaderProps) {
  const [report, R] = useState<Report>(),
    [original, O] = useState(""),
    [md, M] = useState(""),
    [saved, S] = useState("");
  const [tab, T] = useState("预览"),
    [saving, busy] = useState(false),
    [problem, P] = useState("");
  const [find, Q] = useState(""),
    [replace, W] = useState(""),
    [sync, Y] = useState(true),
    [openReaders, setOpenReaders] = useState(0),
    [pin, pinImage] = useState(""),
    [anchorMiss, setAnchorMiss] = useState(false),
    [crop, setCrop] = useState<Region>();
  const source = useRef<HTMLElement>(null),
    edit = useRef<HTMLTextAreaElement>(null);
  const locked = useRef(false);
  const [copying, copyingNow] = useState(false);
  const leaving = useRef<AbortController | null>(null);
  useEffect(() => () => leaving.current?.abort(), []);
  async function asNote() {
    const controller = new AbortController();
    leaving.current = controller;
    copyingNow(true);
    try {
      const res = await fetch(url + "note.zip", { signal: controller.signal });
      if (!res.ok) throw Error();
      const note = await importNote(new File([await res.blob()], "note.zip"));
      if (controller.signal.aborted) return;
      if (note.text !== md) return P("editConflict");
      onNote({ ...note, fromResult: true });
    } catch {
      if (!controller.signal.aborted) P("noteFailed");
    } finally {
      copyingNow(false);
    }
  }
  const [proofDraft, setProofDraft] = useState<{
    text: string;
    remaining: Pending;
  }>();
  const [openProof, expand] = useState(false);
  const [generation, remount] = useState(0);
  const [remote, setRemote] = useState<{ text: string; report: Report }>();
  const alive = useRef(false);
  const dirty = md !== saved || !!proofDraft;
  useEffect(() => {
    const read = async (path: string) => {
      const res = await fetch(url + path);
      if (!res.ok) throw Error();
      return res.text();
    };
    let live = true;
    alive.current = true;
    Promise.all([request(url + "review.json"), read("preview/text.txt")])
      .then(([{ text: body, report: r }, src]) => {
        if (live) {
          M(body);
          S(body);
          R(r);
          O(src);
        }
      })
      .catch(() => P("saveError"));
    return () => {
      live = false;
      alive.current = false;
    };
  }, [url]);
  const [previous, remember] = useState<string>();
  function patch(v: string) {
    change(v);
    remember(md);
  }
  function change(v: string, decisions: typeof proofDraft | null = proofDraft) {
    if (saving) return;
    remember(undefined);
    leaving.current?.abort();
    M(v);
    if (v === saved && decisions?.text !== saved) decisions = undefined;
    setProofDraft(decisions ?? undefined);
    setDirty(v !== saved || !!decisions);
    P("");
  }
  function reset(text: string, snapshot: Report) {
    leaving.current?.abort();
    M(text);
    S(text);
    R(snapshot);
    remember(undefined);
    setProofDraft(undefined);
    setRemote(undefined);
    remount((n) => n + 1);
    setDirty(false);
    P("");
  }
  function unresolved(snapshot: Report) {
    return snapshot.revision ? (snapshot.reviewPending ?? []) : undefined;
  }
  function pendingForSave(snapshot: Report) {
    return rebaseFindings(
      snapshot.images,
      proofDraft?.text ?? saved,
      md,
      proofDraft?.remaining ?? unresolved(snapshot),
    );
  }
  async function save() {
    if (!dirty || saving || !report || remote) return;
    busy(true);
    try {
      const reviewPending = pendingForSave(report);
      const { revision } = await request(
        url + "document.md",
        "PUT",
        JSON.stringify({
          text: md,
          revision: report.revision || 0,
          reviewPending,
        }),
      );
      if (alive.current) reset(md, { ...report, revision, reviewPending });
    } catch (e: any) {
      if (e.message === "editConflict") {
        try {
          const latest = await request(url + "review.json");
          if (alive.current) {
            setRemote(latest);
            P("");
          }
        } catch {
          P("editConflict");
        }
      } else P(e.message || "saveError");
    } finally {
      busy(false);
    }
  }
  const merged = useMemo(
    () => remote && mergeEdits(saved, md, remote.text),
    [remote, saved, md],
  );
  function useMerged() {
    if (!remote || !report || merged === undefined) return;
    const local = new Set(pendingForSave(report).map(([id]) => id));
    const remaining = rebaseFindings(
      remote.report.images,
      remote.text,
      merged,
      unresolved(remote.report),
    ).filter(([id]) => local.has(id));
    const hasProgress =
      remaining.length !== (remote.report.reviewPending?.length ?? 0);
    reset(remote.text, { ...remote.report });
    M(merged);
    if (hasProgress) setProofDraft({ text: merged, remaining });
    setDirty(merged !== remote.text || hasProgress);
    T("源码");
  }
  function linkScroll(a: HTMLElement, b: HTMLElement | null) {
    if (
      !sync ||
      openReaders > 0 ||
      pin ||
      !b ||
      locked.current ||
      a.scrollHeight <= a.clientHeight
    )
      return;
    locked.current = true;
    b.scrollTop =
      (a.scrollTop / (a.scrollHeight - a.clientHeight)) *
      (b.scrollHeight - b.clientHeight);
    requestAnimationFrame(() => {
      locked.current = false;
    });
  }
  function selectAt(pos: number, length: number) {
    if (pos < 0 || !edit.current) return;
    const el = edit.current;
    el.focus();
    el.setSelectionRange(pos, pos + length);
    scrollToText(el, pos);
  }
  function locate(
    path: string,
    needle = "",
    offset = -1,
    length = 0,
    region?: Region,
  ) {
    setAnchorMiss(false);
    setCrop(region);
    pinImage(path);
    T("对照原文");
    Q(needle);
    requestAnimationFrame(() => {
      const pos =
        offset >= 0
          ? offset
          : path.startsWith("preview/")
            ? -1
            : md.indexOf(needle || path);
      selectAt(pos, length || (needle || path).length);
      if (source.current)
        source.current.scrollTop =
          !path && offset > 0
            ? (offset / md.length) * source.current.scrollHeight
            : 0;
    });
  }
  const preview = (text: string) => (
    <Preview
      text={text}
      url={url}
      change={saving ? undefined : (v) => change(v)}
    />
  );
  if (!report)
    return (
      <section className="card">
        {problem ? t(problem) : t("正在处理…")}
      </section>
    );
  const { images, formulas, analysis, conflicts = [], warnings } = report;
  const shared = { md, t, url, saving, change: patch };
  function reader(path: string, body: React.ReactNode) {
    return (
      <RegionReader
        key={url + path}
        setOpenReaders={setOpenReaders}
        {...shared}
        path={path}
        edit={edit}
        request={request}
      >
        {body}
      </RegionReader>
    );
  }
  const selected =
    images.find((im) => im.path === pin) ??
    (/^preview\/\d+\.jpg$/.test(pin)
      ? { path: pin, source: t("pdfPage").replace("{n}", pin.slice(8, -4)) }
      : undefined);
  const pdfPin = /^preview\/(\d+)\.jpg$/.exec(pin);
  const currentPage = pdfPin ? Number(pdfPin[1]) : 0;
  const pristine = !dirty && !report.revision;
  const pageLabel = (n: number) => t("pdfPage").replace("{n}", String(n));
  const anchors = report.pageAnchors || [];
  const pageCount = report.pages;
  const pages =
    report.sourcePages ?? Array.from({ length: pageCount }, (_, i) => i + 1);
  const pageIndex = pages.indexOf(currentPage);
  function pagePosition(n: number) {
    const entry = anchors.find((a) => a.page === n);
    if (!entry) return -1;
    return findAnchor(md, entry.text, pristine ? entry.line : undefined, true);
  }
  function showPage(
    n: number,
    detail?: { anchor?: string; line?: number; region?: Region },
  ) {
    if (!n) {
      pinImage("");
      setCrop(undefined);
      setAnchorMiss(false);
      if (source.current) source.current.scrollTop = 0;
      return;
    }
    const pageStart = pagePosition(n);
    const text = detail?.anchor || "";
    let pos = -1;
    if (text && detail?.line) {
      pos = findAnchor(md, text, pristine ? detail.line : undefined);
    } else if (text && pageStart >= 0) {
      const next = anchors.find((a) => a.page > n);
      const end = next ? pagePosition(next.page) : md.length;
      if (end > pageStart) {
        const local = findAnchor(md.slice(pageStart, end), text);
        if (local >= 0) pos = pageStart + local;
      }
    } else if (text && !anchors.length) {
      pos = findAnchor(md, text);
    }
    const target = pos >= 0 ? pos : pageStart;
    const len =
      pos >= 0
        ? text.length
        : anchors.find((a) => a.page === n)?.text.length || 0;
    locate("preview/" + n + ".jpg", "", target, len, detail?.region);
    setAnchorMiss(target < 0 || (!!text && pos < 0));
    if (target < 0 && edit.current)
      edit.current.setSelectionRange(
        edit.current.selectionEnd,
        edit.current.selectionEnd,
      );
  }
  function compareTable(im: ImageRecord) {
    if (!im.table) return;
    const { header, region } = im.table;
    // Repeated headings can safely be resolved inside one uniquely identified page.
    let pos = findAnchor(md, header, undefined, true);
    if (im.page && anchors.length) {
      const start = pagePosition(im.page);
      const next = anchors.find((a) => a.page > im.page!);
      const end = next ? pagePosition(next.page) : md.length;
      const local =
        start >= 0 && end > start
          ? findAnchor(md.slice(start, end), header, undefined, true)
          : -1;
      pos = local >= 0 ? start + local : -1;
    }
    locate(im.path, "", pos, pos >= 0 ? header.length : 0, region);
    setAnchorMiss(pos < 0);
    if (pos < 0)
      requestAnimationFrame(() => edit.current?.setSelectionRange(0, 0));
  }
  const editor = tab === "源码" || tab === "对照原文";
  const checkCount = images.reduce(
    (sum, im) => sum + (im.checks?.length ?? 0),
    conflicts.length,
  );
  const items = [
    ["pages", report.pages, FileText],
    ["图片", images.length, Pic],
    ["公式", formulas.length, Calculator],
    ["conflicts", checkCount, AlertTriangle],
  ] as const;
  const sources: Record<string, string> = {
    local: t("deviceOcr"),
    pdf: t("pdfLayer"),
    custom: t("自定义接口"),
    loopback: t("本地模型"),
    openai: "OpenAI",
    claude: "Claude",
    gemini: "Gemini",
    deepseek: "DeepSeek",
    grok: "Grok",
    cloudflare: "Cloudflare Workers AI",
  };
  const refs = images.filter(
    (im) =>
      im.status === "needs_review" ||
      im.status === "failed" ||
      im.status === "unreadable" ||
      im.status === "probe_failed",
  );
  function formulaPos(cell: string) {
    const parts = cell.split("!"),
      coord = parts.pop() || "",
      sheet = parts.join("!");
    const start = md.indexOf("## " + sheet + "\n");
    const num = Number(coord.match(/\d+$/)?.[0]);
    if (start < 0 || !num) return -1;
    let p = start;
    for (let row = 0; row < num + (num > 1 ? 1 : 0);) {
      p = md.indexOf("\n", p) + 1;
      if (!p || md.startsWith("## ", p)) return -1;
      if (md[p] === "|") row++;
    }
    const col = coord
      .replace(/\d/g, "")
      .split("")
      .reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
    const row = md.slice(p).split("\n")[0];
    const cells = [...row.matchAll(/(?<!\\)\|/g)];
    const startCol = cells[col - 1]?.index;
    const endCol = cells[col]?.index;
    if (startCol === undefined || endCol === undefined) return -1;
    const content = row.slice(startCol + 1, endCol);
    return {
      offset: p + startCol + 1 + content.length - content.trimStart().length,
      length: content.trim().length,
    };
  }
  function goCell(cell: string) {
    const match = formulaPos(cell);
    if (typeof match === "number") {
      locate("");
      return;
    }
    locate("", "", match.offset, match.length);
  }
  const hasAssets = report.includeImages !== false && references(md).size > 0;
  return (
    <section className="card min-w-0 review">
      <div className="quickActions">
        <h2 className="truncate">{name}</h2>
        {!dirty && (
          <button className="small" disabled={copying} onClick={asNote}>
            <FilePenLine />
            {t(copying ? "正在处理…" : "makeNote")}
          </button>
        )}
        <CopyMarkdown text={md} t={t} />
        {!dirty && (
          <AddToLibrary
            key={url + ":" + report.revision}
            url={url}
            md={md}
            disabled={copying || saving}
            t={t}
          />
        )}
        <ExportMenu
          name={name.replace(/\.[^.]+$/, "")}
          md={md}
          t={t}
          url={url}
          disabled={saving}
        />
        {dirty ? (
          <button
            className="primary"
            disabled={saving || !!remote}
            onClick={save}
          >
            <Save />
            {t(saving ? "正在处理…" : "save")}
          </button>
        ) : (
          <a
            className={hasAssets ? "small" : "primary"}
            href={url + "document.md"}
            download={name.replace(/\.[^.]+$/, "") + ".md"}
          >
            <Download />
            {t(hasAssets ? "mdOnly" : "下载 MD")}
          </a>
        )}
        {hasAssets && !dirty && (
          <a className="primary" href={url + "note.zip"}>
            <Download />
            {t("portable")}
          </a>
        )}
      </div>
      {hasAssets && !dirty && <p className="assetHint">{t("assetsHint")}</p>}
      {remote && (
        <section className="reviewConflict">
          <strong role="status">{t("reviewChanged")}</strong>
          <div className="reviewCompare">
            <VersionText base={saved} text={md} label={t("myEdits")} />
            <VersionText
              base={saved}
              text={remote.text}
              label={t("otherEdits")}
            />
          </div>
          {merged !== undefined && (
            <details>
              <summary>{t("mergedPreview")}</summary>
              <pre>{merged}</pre>
            </details>
          )}
          <div className="row">
            {merged !== undefined && (
              <button className="primary" onClick={useMerged}>
                {t("mergeDraft")}
              </button>
            )}
            <button
              onClick={() =>
                downloadBlob(
                  safeTitle(name.replace(/\.[^.]+$/, "")) + "-local.md",
                  new Blob([md], { type: "text/markdown;charset=utf-8" }),
                )
              }
            >
              {t("downloadMine")}
            </button>
            <button
              onClick={() => {
                if (confirm(t("discard"))) reset(remote.text, remote.report);
              }}
            >
              {t("loadLatest")}
            </button>
          </div>
        </section>
      )}
      {problem && <div role="alert">{t(problem)}</div>}
      {images.some((im) => im.localError === "localOcrFailed") && (
        <p className="warn" role="alert">
          {t("localOcrFailed")}
        </p>
      )}
      <Proofread
        request={request}
        t={t}
        md={md}
        images={images}
        url={url}
        key={generation}
        baseText={saved}
        change={(v, remaining) =>
          change(v, remaining ? { text: v, remaining } : null)
        }
        pending={unresolved(report)}
        open={openProof}
        expand={expand}
        saving={saving}
      />
      <ChartReview {...shared} images={images} />
      {previous !== undefined && !saving && (
        <PatchUndo t={t} undo={() => change(previous)} />
      )}
      <div className="tabs">
        {[
          "预览",
          "源码",
          "图片",
          "质量报告",
          "对照原文",
          ...(analysis.length ? ["视觉理解"] : []),
        ].map((key) => (
          <button
            key={key}
            className={tab === key ? "active" : ""}
            onClick={() => {
              if (key === "对照原文" && pageCount > 10) {
                showPage(pages[0]);
                return;
              }
              T(key);
              pinImage("");
            }}
          >
            {t(key === "源码" ? "edit" : key)}
            {key === "图片"
              ? " " + images.length
              : key === "质量报告" && (warnings.length || checkCount)
                ? " · " + (warnings.length + checkCount)
                : ""}
          </button>
        ))}
      </div>
      {editor && (
        <div className="tools">
          <input
            placeholder={t("find")}
            value={find}
            onChange={(e) => Q(e.target.value)}
          />
          <button
            className="small"
            disabled={!find}
            onClick={() => {
              let i = md.indexOf(find, edit.current?.selectionEnd || 0);
              selectAt(i < 0 ? md.indexOf(find) : i, find.length);
            }}
          >
            <Search />
            {find ? md.split(find).length - 1 : ""}
          </button>
          <input
            placeholder={t("replace")}
            value={replace}
            onChange={(e) => W(e.target.value)}
          />
          <button
            className="small"
            disabled={!find || !md.includes(find) || saving}
            onClick={() => change(md.split(find).join(replace))}
          >
            {t("replaceAll")}
          </button>
          <button
            title={t("resetEdits")}
            disabled={!dirty || saving}
            onClick={() => {
              if (confirm(t("discard")))
                reset(remote?.text ?? saved, remote?.report ?? report);
            }}
          >
            <Undo2 />
          </button>
          {tab === "对照原文" && !pin && (
            <button
              aria-pressed={sync && !openReaders}
              disabled={openReaders > 0}
              className={openReaders ? "regionSyncPause" : sync ? "active" : ""}
              onClick={() => Y(!sync)}
            >
              <Link2 />
              {t(sync && openReaders ? "regionSyncPaused" : "sync")}
            </button>
          )}
        </div>
      )}
      {editor && (
        <FormatBar t={t} edit={edit} change={change} disabled={saving} />
      )}
      {tab === "对照原文" && pageCount > 0 && (!pin || pdfPin) && (
        <div className="pageNavigator">
          <button
            aria-label={t("pagePrev")}
            title={t("pagePrev")}
            disabled={pageIndex <= 0}
            onClick={() => showPage(pages[pageIndex - 1])}
          >
            <ChevronLeft />
          </button>
          <div className="select">
            <select
              aria-label={t("pageJump")}
              value={currentPage}
              onChange={(e) => showPage(Number(e.target.value))}
            >
              <option value="0">{t("all")}</option>
              {pages.map((n) => (
                <option key={n} value={n}>
                  {pageLabel(n)}
                </option>
              ))}
            </select>
            <ChevronDown />
          </div>
          <span>/ {report.totalPages ?? pageCount}</span>
          <button
            aria-label={t("pageNext")}
            title={t("pageNext")}
            disabled={pageIndex === pages.length - 1}
            onClick={() => showPage(pages[pageIndex + 1])}
          >
            <ChevronRight />
          </button>
          {crop && (
            <button className="small" onClick={() => setCrop(undefined)}>
              {t("pageFull")}
            </button>
          )}
          {currentPage > 0 && (
            <button className="small" onClick={() => showPage(0)}>
              {t("all")}
            </button>
          )}
          {currentPage > 0 && anchorMiss && (
            <small role="status">{t("pageMiss")}</small>
          )}
        </div>
      )}
      {editor ? (
        <div className="compare">
          <aside
            className="read"
            ref={source}
            onScroll={(e) => linkScroll(e.currentTarget, edit.current)}
          >
            <h3>{tab === "源码" ? t("预览") : t("原始内容")}</h3>
            {tab === "源码" ? (
              preview(md)
            ) : selected ? (
              <>
                {!pdfPin && (
                  <div className="row">
                    {crop && (
                      <button
                        className="small"
                        onClick={() => setCrop(undefined)}
                      >
                        {t("pageFull")}
                      </button>
                    )}
                    <button className="small" onClick={() => showPage(0)}>
                      {t("all")}
                    </button>
                    {anchorMiss && <small role="status">{t("pageMiss")}</small>}
                  </div>
                )}
                {reader(
                  selected.path,
                  <a
                    target="_blank"
                    rel="noreferrer"
                    href={url + selected.path}
                  >
                    {crop ? (
                      <Crop
                        src={url + selected.path}
                        alt={selected.source}
                        region={crop}
                      />
                    ) : (
                      <img src={url + selected.path} alt={selected.source} />
                    )}
                    {selected.source}
                  </a>,
                )}
              </>
            ) : report.pages ? (
              pages.map((i) =>
                reader(
                  "preview/" + i + ".jpg",
                  <a
                    key={i}
                    href={url + "preview/" + i + ".jpg"}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <img
                      loading="lazy"
                      alt={pageLabel(i)}
                      src={url + "preview/" + i + ".jpg"}
                    />
                  </a>,
                ),
              )
            ) : original ? (
              <pre>{original}</pre>
            ) : (
              images.map((im) =>
                reader(im.path, <img alt={im.source} src={url + im.path} />),
              )
            )}
          </aside>
          <textarea
            ref={edit}
            aria-label="Markdown"
            readOnly={saving}
            spellCheck={false}
            value={md}
            onScroll={(e) => {
              if (tab === "对照原文")
                linkScroll(e.currentTarget, source.current);
            }}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                e.preventDefault();
                save();
              }
            }}
          />
        </div>
      ) : (
        <div className="read">
          {tab === "预览" ? (
            preview(md)
          ) : tab === "图片" ? (
            images.length ? (
              images.map((im) => (
                <a key={im.path} href={url + im.path} download>
                  <img loading="lazy" src={url + im.path} />
                  {im.source} · {t("下载原图")}
                </a>
              ))
            ) : (
              t("暂无图片")
            )
          ) : tab === "视觉理解" ? (
            analysis.map((a) => (
              <section key={a.path}>
                <h3>
                  {a.source} · {t("待核对")}
                </h3>
                <img src={url + a.path} />
                {a.text
                  ? preview(a.text)
                  : t(
                      a.status === "no_visual"
                        ? "无图表"
                        : a.status === "language_mismatch"
                          ? "语言不符"
                          : a.status === "unverified"
                            ? "unmatched"
                            : "解读失败",
                    )}
              </section>
            ))
          ) : (
            <>
              {report.classification && (
                <p className="docRoute">
                  <b>{t(report.classification.documentType)}</b> ·{" "}
                  {t(report.classification.evidence)}
                  <br />
                  {t(report.classification.recommendation)}
                </p>
              )}
              {!!report.reusedOcrPages?.length && (
                <p>
                  {t("reusedOCR")} {report.reusedOcrPages.join(", ")}
                </p>
              )}
              <div className="metrics">
                {items.map(([label, n, Icon]) => (
                  <div
                    key={label}
                    className={label === "conflicts" && n ? "warn" : ""}
                  >
                    <Icon />
                    <strong>{label === "pages" && !n ? "—" : n}</strong>
                    {t(label)}
                  </div>
                ))}
              </div>
              <div className="row">
                <small>
                  {t("baseline")} · {t("已恢复")}{" "}
                  {formulas.filter((f) => f.status === "recovered").length}
                </small>
                <a
                  className="small"
                  href={url + "report.json"}
                  download={name + ".json"}
                >
                  <Download />
                  JSON
                </a>
              </div>
              {!!report.pdfDetails?.length && (
                <section className="pdfDetails">
                  <h3>{t("pdfDetails")}</h3>
                  {report.pdfDetails.map(
                    (
                      { page, kind, start, anchor, rows, region, line },
                      index,
                    ) => (
                      <button
                        key={index}
                        className="file"
                        onClick={() => showPage(page, { anchor, line, region })}
                      >
                        <span>{t("pdfPage").replace("{n}", String(page))}</span>
                        <strong>
                          {kind === "pdfTable" && !rows
                            ? t("pdfHeader")
                            : t(kind).replace("{n}", String(start))}
                        </strong>
                        {!!rows && (
                          <small>
                            {t("pdfRows").replace("{n}", String(rows))}
                          </small>
                        )}
                        <ArrowUpRight />
                      </button>
                    ),
                  )}
                </section>
              )}
              {conflicts.map((c, i) => (
                <div key={i} className="conflict">
                  <button onClick={() => locate(c.path)}>
                    {c.source} · {c.reasons.map(t).join(" / ")} <ArrowUpRight />
                  </button>
                  <div>
                    <section>
                      {t("localReading")}
                      {c.localNumbers && (
                        <strong className="numberList">
                          {c.localNumbers.join(" · ") || "—"}
                        </strong>
                      )}
                      <pre>{c.local}</pre>
                    </section>
                    <section>
                      {t(c.pdfLayer ? "pdfLayer" : "modelReading")}
                      {c.modelNumbers && (
                        <strong className="numberList">
                          {c.modelNumbers.join(" · ") || "—"}
                        </strong>
                      )}
                      <pre>{c.candidate}</pre>
                    </section>
                  </div>
                  {c.values?.join(" · ")}
                </div>
              ))}
              {warnings.map((w, i) => (
                <p className="warn" key={i}>
                  {w}
                </p>
              ))}
              {refs.length > 0 && (
                <>
                  <p>{t("图片识别内容需对照原图复核。")}</p>
                  {refs.map((im) => (
                    <div key={im.path}>
                      <button className="file" onClick={() => locate(im.path)}>
                        <Pic />
                        <span className="min-w-0 text-left">
                          {im.source} · {im.path}
                          {im.text && im.engine && sources[im.engine] && (
                            <small className="ocrSource">
                              {t("ocrSource")} · {sources[im.engine]}
                            </small>
                          )}
                        </span>
                        <ArrowUpRight />
                      </button>
                      {!!im.joinedSigns && (
                        <small>
                          {t("signSpacing").replace(
                            "{n}",
                            String(im.joinedSigns),
                          )}
                        </small>
                      )}
                      {!!im.restoredArrows && (
                        <small>
                          {t("arrowCount").replace(
                            "{n}",
                            String(im.restoredArrows),
                          )}
                        </small>
                      )}
                      {im.chart && (
                        <button
                          className="file"
                          onClick={() =>
                            locate(im.path, "", -1, 0, im.chart?.region)
                          }
                        >
                          {t("chartVerify")}
                          <ArrowUpRight />
                        </button>
                      )}
                      {im.table && (
                        <>
                          <button
                            className="file scanTable"
                            onClick={() => compareTable(im)}
                          >
                            {t("checkScanTable")
                              .replace("{r}", String(im.table.rows))
                              .replace("{c}", String(im.table.columns))}
                            <ArrowUpRight />
                          </button>
                        </>
                      )}
                      {(!!im.joinedSigns ||
                        !!im.restoredArrows ||
                        !!im.table?.reread ||
                        !!im.table?.recovered) &&
                        im.originalReading && (
                          <details>
                            <summary>{t("originalOCR")}</summary>
                            <pre>{im.originalReading}</pre>
                          </details>
                        )}
                      {im.checks?.map(({ text, reason, offsets, region }) => (
                        <button
                          key={text}
                          className="file warn"
                          onClick={() => {
                            if (
                              offsets?.length &&
                              !dirty &&
                              !report.revision &&
                              md.startsWith(text, offsets[0])
                            ) {
                              locate(
                                im.path,
                                text,
                                offsets[0],
                                text.length,
                                region,
                              );
                              return;
                            }
                            if (offsets?.length) {
                              locate(im.path);
                              return;
                            }
                            const start = Math.max(0, md.indexOf(im.path));
                            const next = md.includes(im.path)
                              ? md.indexOf("![", start + im.path.length)
                              : -1;
                            const part = md.slice(
                              start,
                              next < 0 ? undefined : next,
                            );
                            const pos =
                              reason === "isolatedLetter"
                                ? (Array.from(
                                    part.matchAll(
                                      /^[^\S\r\n]*([A-Za-zΑ-ωА-я])[^\S\r\n]*$/gm,
                                    ),
                                  ).find((m) => m[1] === text)?.index ?? -1)
                                : part.indexOf(text);
                            if (pos < 0) locate(im.path);
                            else
                              locate(
                                im.path,
                                text,
                                start + part.indexOf(text, pos),
                              );
                          }}
                        >
                          <AlertTriangle />
                          {t(reason)} · {text}
                          <ArrowUpRight />
                        </button>
                      ))}
                    </div>
                  ))}
                </>
              )}
              {!!formulas.length && (
                <table>
                  <thead>
                    <tr>
                      <th>{t("cell")}</th>
                      <th>{t("公式")}</th>
                      <th>{t("cache")}</th>
                      <th>{t("calculated")}</th>
                      <th>{t("status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {formulas.map((f) => (
                      <tr key={f.cell}>
                        <td>
                          <button onClick={() => goCell(f.cell)}>
                            {f.cell}
                            <ArrowUpRight />
                          </button>
                        </td>
                        <td>{String(f.formula)}</td>
                        <td>{f.cache ?? "—"}</td>
                        <td>{f.calculated ?? "—"}</td>
                        <td>{t(f.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <details>
                <summary>JSON</summary>
                <pre>{JSON.stringify(report, null, 2)}</pre>
              </details>
            </>
          )}
        </div>
      )}
      <small className="editState">
        {dirty
          ? t("unsaved")
          : report.revision
            ? t("saved") + " · " + report.revision
            : ""}
      </small>
    </section>
  );
}
