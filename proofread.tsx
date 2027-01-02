// Corrections are patches to the original conversion. Never search and replace
// the same label in unrelated native paragraphs, file paths or other images.
import ProofIndex, { numberCheck } from "./proofIndex";
import { ListFilter } from "lucide-react";
import { Crop, ComparedText } from "./regionReview";
import { useState, useMemo, useEffect, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Undo2,
  ScanText,
  Check,
  Trash2,
  X,
} from "lucide-react";

export type Finding = {
  text: string;
  reason: string;
  suggestion?: string;
  arrow?: "→" | "←";
  evidence?:
    | "matchingGlyph"
    | "repeatReading"
    | "digitShapes"
    | "letterHeight"
    | "wordGap";
  offsets?: number[];
  region?: [number, number, number, number];
  rect?: [number, number, number, number];
};
export type Occurrence = Finding & {
  source?: string;
  path: string;
  origin: number;
  at: number;
  alt: boolean;
};
type Options = {
  request: (a: string, b?: string, c?: BodyInit) => Promise<any>;
  url: string;
  t: (key: string) => string;
  md: string;
  baseText: string;
  pending?: Pending;
  open: boolean;
  expand: (open: boolean) => void;
  saving: boolean;
  images: { path: string; source?: string; checks?: Finding[] }[];
  change: (v: string, pending?: Pending) => void;
};

export function collectFindings(
  images: Options["images"],
  text: string,
  pending?: Pending,
) {
  const positions = pending && new Map(pending);
  const result: Occurrence[] = [];
  for (const { path, source, checks } of images) {
    for (const finding of checks || []) {
      for (const origin of finding.offsets || []) {
        const at = positions ? (positions.get(origin) ?? -1) : origin;
        if (
          !Number.isSafeInteger(at) ||
          at < 0 ||
          !finding.text ||
          !text.startsWith(finding.text, at)
        )
          continue;
        if (finding.reason === "duplicateLine") {
          const separator = text.endsWith("  \n", at) ? "  \n" : "\n";
          const previous = at - finding.text.length - separator.length;
          const end = at + finding.text.length;
          if (
            previous < 0 ||
            (previous > 0 && text[previous - 1] !== "\n") ||
            !text.startsWith(finding.text + separator, previous) ||
            (end < text.length &&
              text[end] !== "\n" &&
              !text.startsWith("  \n", end))
          )
            continue;
        }
        const line =
          text
            .slice(Math.max(0, at - 512), at)
            .split("\n")
            .pop() || "";
        result.push({
          ...finding,
          path,
          source,
          origin,
          at,
          alt:
            line.startsWith("![") &&
            text
              .slice(at, at + 512)
              .split("\n")[0]
              .includes("](" + path + ")"),
        });
      }
    }
  }
  let end = 0;
  return result
    .sort((a, b) => a.at - b.at)
    .filter((item) => {
      if (item.at < end) return false;
      end = item.at + item.text.length;
      return true;
    });
}
export function patchFindings(
  text: string,
  items: Occurrence[],
  values: Map<number, string>,
) {
  let cursor = 0;
  const out: string[] = [];
  for (const { at, text: word, reason } of items) {
    const value = values.get(at);
    if (value === undefined || value === word) continue;
    const removeLine = reason === "duplicateLine" && value === "";
    const separator = text.endsWith("  \n", at) ? 3 : 1;
    out.push(text.slice(cursor, removeLine ? at - separator : at), value);
    cursor = at + word.length;
  }
  out.push(text.slice(cursor));
  return out.join("");
}

export type Pending = [number, number][];
export function remainingFindings(
  text: string,
  items: Occurrence[],
  values: Map<number, string>,
) {
  const pending: Pending = [];
  let shift = 0;
  for (const { at, origin, text: word, reason } of items) {
    const value = values.get(at);
    if (value === undefined) pending.push([origin, at + shift]);
    else {
      shift += value.length - word.length;
      if (reason === "duplicateLine" && value === "")
        shift -= text.endsWith("  \n", at) ? 3 : 1;
    }
  }
  return pending;
}

// Compare complete lines from both ends independently. If a row is
// repeated on either side of an insertion, include both possible locations
// in the changed span. Do not guess which of the identical rows survived.
export function editSpan(base: string, next: string) {
  const n = Math.min(base.length, next.length);
  let left = 0,
    right = 0;
  while (left < n && base[left] === next[left]) left++;
  while (
    right < n &&
    base[base.length - 1 - right] === next[next.length - 1 - right]
  )
    right++;
  const prefix = Math.min(left, n - right);
  const start = prefix ? base.lastIndexOf("\n", prefix - 1) + 1 : 0;
  const suffix = Math.min(right, n - left);
  const newline = base.indexOf("\n", base.length - suffix);
  const boundary = (s: string) =>
    s.length === suffix || s[s.length - suffix - 1] === "\n";
  const end =
    boundary(base) && boundary(next)
      ? base.length - suffix
      : newline < 0
        ? base.length
        : newline + 1;
  return {
    start,
    end,
    insert: next.slice(start, end + next.length - base.length),
  };
}

export function mergeEdits(base: string, mine: string, latest: string) {
  if (mine === latest || base === mine) return latest;
  if (base === latest) return mine;
  const [a, b] = [editSpan(base, mine), editSpan(base, latest)].sort(
    (a, b) => a.start - b.start,
  );
  if (a.end > b.start || a.start === b.start) return;
  return (
    base.slice(0, a.start) +
    a.insert +
    base.slice(a.end, b.start) +
    b.insert +
    base.slice(b.end)
  );
}

export function rebaseFindings(
  images: Options["images"],
  base: string,
  next: string,
  pending?: Pending,
) {
  const items = collectFindings(images, base, pending);
  if (base === next || !items.length)
    return remainingFindings(base, items, new Map());
  const { start, end } = editSpan(base, next);
  const moved: Pending = [];
  for (const { at, origin, text } of items) {
    if (at + text.length <= start) moved.push([origin, at]);
    else if (at >= end) moved.push([origin, at + next.length - base.length]);
  }
  return remainingFindings(
    next,
    collectFindings(images, next, moved),
    new Map(),
  );
}

// Remount for each finding. A delayed local response must not cross to
// another line, even when the two lines contain exactly the same token.
function SourceLine({
  item,
  url,
  t,
  request,
}: Pick<Options, "url" | "t" | "request"> & { item: Occurrence }) {
  const [full, showFull] = useState(false);
  const [phase, setPhase] = useState("");
  const [result, showResult] = useState<{
    readings: { engine: string; text: string }[];
    numbersDiffer: boolean;
  }>();
  const { region, rect, path } = item;
  async function read() {
    if (!rect || phase === "正在处理…") return;
    setPhase("正在处理…");
    try {
      const data = await request(
        url + "region-ocr",
        "POST",
        JSON.stringify({ path, rect }),
      );
      showResult(data);
      setPhase("");
    } catch {
      setPhase("ocrFailed");
    }
  }
  const src = url + path,
    alt = t("原图") + " · " + path;
  return (
    <div className="proofSource">
      <a href={src} target="_blank" rel="noreferrer">
        {region && !full ? (
          <Crop src={src} alt={alt} region={region} />
        ) : (
          <img src={src} alt={alt} />
        )}
      </a>
      {region && (
        <div className="row">
          <button className="small" onClick={() => showFull(!full)}>
            {t(full ? "proofZoom" : "pageFull")}
          </button>
          {rect && !result && (
            <button
              className="small"
              onClick={read}
              disabled={phase === "正在处理…"}
            >
              {t("proofReread")}
            </button>
          )}
          {phase && <small role="status">{t(phase)}</small>}
        </div>
      )}
      {result && (
        <div className="proofReadings" role="status">
          <small>{t("proofHint")}</small>
          {result.numbersDiffer && <p className="warn">{t("regionDiff")}</p>}
          {result.readings.map(({ engine, text }, index) => (
            <div key={engine}>
              <strong>{engine}</strong>{" "}
              <ComparedText
                t={t}
                text={text}
                other={result.readings[1 - index]?.text}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Proofread({
  request,
  url,
  t,
  md,
  baseText,
  images,
  change,
  pending,
  open,
  expand,
  saving,
}: Options) {
  // The quality report records the initial conversion. Hide stale suggestions
  // after free-form edits, and re-enable them if those edits are undone.
  const [base] = useState(() => ({
    text: baseText,
    items: collectFindings(images, baseText, pending),
  }));
  const { items, text } = base;
  const [index, move] = useState(0);
  const [showIndex, toggleIndex] = useState(false);
  const [numbersFirst, prioritize] = useState(false);
  const previews = useRef(new Map<number, string>());

  const [values, setValues] = useState(new Map<number, string>());
  const [input, setInput] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const [placed, place] = useState(false);
  const rendered = useMemo(
    () => patchFindings(text, items, values),
    [text, items, values],
  );
  useEffect(() => {
    if (md === text && rendered !== text) {
      setValues(new Map());
      previews.current.clear();
      toggleIndex(false);
      move(0);
      setInput(undefined);
      place(false);
    }
  }, [md, text, rendered]);
  if (!items.length || md !== rendered) return null;
  const item = items[index];
  const { at, path, reason, text: word, suggestion, alt, arrow } = item;
  const replacement = values.get(at);
  const duplicate = reason === "duplicateLine";
  const value = input ?? replacement ?? suggestion ?? word;
  const current = replacement ?? word;
  const compare = !duplicate && !arrow && !!value.trim() && current !== value;
  const space =
    item.evidence === "wordGap" &&
    /^[A-Za-z]+[0-9]+$/.test(value) &&
    value.length < 180;
  const left = text
    .slice(Math.max(0, at - 48), at)
    .split("\n")
    .pop();
  const right = text
    .slice(at + word.length, at + word.length + 48)
    .split("\n")[0];
  const done = values.size === items.length;
  const numbers = items.reduce(
    (count, i) => count + Number(!values.has(i.at) && numberCheck(i)),
    0,
  );
  function insertArrow() {
    const el = field.current;
    if (!el || !arrow || !placed || saving || value.includes(arrow)) return;
    const from = el.selectionStart ?? 0,
      to = el.selectionEnd ?? from;
    if (value.length - (to - from) >= 180) return;
    setInput(value.slice(0, from) + arrow + value.slice(to));
    requestAnimationFrame(() => {
      if (el.isConnected) {
        el.focus();
        el.setSelectionRange(from + 1, from + 1);
      }
    });
  }
  function go(to: number, remember = true) {
    if (remember && input !== undefined) previews.current.set(at, input);
    place(false);
    move(to);
    setInput(previews.current.get(items[to].at));
  }
  function decide(value?: string) {
    if (saving) return;
    const next = new Map(values);
    if (value === undefined) next.delete(at);
    else next.set(at, value);
    change(
      patchFindings(text, items, next),
      next.size ? remainingFindings(text, items, next) : undefined,
    );
    place(false);
    previews.current.delete(at);
    setValues(next);
    setInput(undefined);
    if (value !== undefined && next.size < items.length) {
      const numeric =
        numbersFirst && items.some((i) => !next.has(i.at) && numberCheck(i));
      let i = (index + 1) % items.length;
      while (next.has(items[i].at) || (numeric && !numberCheck(items[i])))
        i = (i + 1) % items.length;
      go(i, false);
    }
  }
  return (
    <section className="proof">
      <div className="proofSummary">
        <ScanText />
        <span role="status">
          {done
            ? t("proofFinish")
            : t("proofCount").replace(
                "{n}",
                String(items.length - values.size),
              )}
        </span>
        {open && items.length > 1 && (
          <button
            className="small"
            aria-haspopup="dialog"
            disabled={saving}
            onClick={() => toggleIndex(true)}
          >
            <ListFilter />
            {t("proofIndex")}
          </button>
        )}
        <button
          className="small"
          aria-expanded={open}
          onClick={() => expand(!open)}
        >
          {open ? <X /> : null}
          {t(open ? "dismiss" : "checkOcr")}
        </button>
      </div>
      {open && showIndex && (
        <ProofIndex
          t={t}
          text={text}
          items={items}
          values={values}
          active={index}
          close={() => toggleIndex(false)}
          select={(i) => {
            toggleIndex(false);
            go(i);
          }}
        />
      )}
      {open && numbers > 0 && items.length - values.size > 1 && (
        <button
          className="proofPriority"
          aria-pressed={numbersFirst}
          disabled={saving}
          onClick={() => {
            if (!numbersFirst && (!numberCheck(item) || values.has(item.at)))
              go(items.findIndex((i) => !values.has(i.at) && numberCheck(i)));
            prioritize(!numbersFirst);
          }}
        >
          {numbersFirst && <Check />}
          {t("proofPriority").replace("{n}", String(numbers))}
        </button>
      )}
      {open && (
        <div className="proofPanel">
          <SourceLine
            key={url + path + ":" + at}
            item={item}
            url={url}
            t={t}
            request={request}
          />
          <div>
            <div className="proofNav">
              <button
                aria-label={t("proofPrev")}
                disabled={!index}
                onClick={() => go(index - 1)}
              >
                <ChevronLeft />
              </button>
              <strong>
                {index + 1} / {items.length}
              </strong>
              <button
                aria-label={t("proofNext")}
                disabled={index + 1 === items.length}
                onClick={() => go(index + 1)}
              >
                <ChevronRight />
              </button>
              <small>{alt ? t("proofAlt") : path}</small>
            </div>
            <div className="proofLine">
              {duplicate && (
                <>
                  {word}
                  <br />
                </>
              )}
              {left}
              {arrow ? (
                <ComparedText
                  t={t}
                  text={replacement ?? word}
                  other={replacement === undefined ? value : word}
                />
              ) : (
                <mark>
                  {replacement === "" ? (
                    <del>{word}</del>
                  ) : (
                    (replacement ?? word)
                  )}
                </mark>
              )}
              {right}
            </div>
            <small>
              {arrow
                ? t(suggestion ? "arrowProposed" : "arrowPlace").replace(
                    "{arrow}",
                    arrow,
                  )
                : t(item.evidence ?? reason)}
            </small>
            {!duplicate && (
              <label>
                {t("proofInput")}
                <input
                  key={at}
                  ref={field}
                  onClick={() => arrow && place(true)}
                  onSelect={() => arrow && place(true)}
                  onKeyUp={() => arrow && place(true)}
                  disabled={saving}
                  value={value}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={180}
                />
              </label>
            )}
            {compare && (
              <div className="proofCompare">
                <div>
                  <small>{t("proofBefore")}</small>
                  <ComparedText t={t} text={current} other={value} />
                </div>
                <div>
                  <small>{t("proofAfter")}</small>
                  <ComparedText t={t} text={value} other={current} />
                </div>
              </div>
            )}
            {arrow && value !== word && (
              <div className="proofLine arrowPreview">
                <ComparedText t={t} text={value} other={word} />
              </div>
            )}
            <div className="proofButtons">
              {space && (
                <button
                  className="small"
                  disabled={saving}
                  onClick={() => {
                    setInput(value.replace(/[0-9]+$/, " $&"));
                    field.current?.focus();
                  }}
                >
                  {t("proofSpace")}
                </button>
              )}
              {arrow && !suggestion && (
                <button
                  className="small"
                  disabled={
                    saving ||
                    !placed ||
                    value.includes(arrow) ||
                    value.length >= 180
                  }
                  onClick={insertArrow}
                >
                  {t("arrowInsert").replace("{arrow}", arrow)}
                </button>
              )}
              {duplicate ? (
                <button
                  className="small"
                  disabled={saving || replacement === ""}
                  onClick={() => decide("")}
                >
                  <Trash2 />
                  {t("removeRepeat")}
                </button>
              ) : (
                <button
                  className="small"
                  disabled={
                    saving ||
                    !value.trim() ||
                    value === (replacement ?? word) ||
                    (alt && /[\[\]\\]/.test(value))
                  }
                  onClick={() => decide(value)}
                >
                  <Check />
                  {t("proofChange")}
                </button>
              )}
              {replacement !== undefined ? (
                <button disabled={saving} onClick={() => decide()}>
                  <Undo2 />
                  {t("proofUndo")}
                </button>
              ) : (
                <button disabled={saving} onClick={() => decide(word)}>
                  {t("proofKeep")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
