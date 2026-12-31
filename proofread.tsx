// Corrections are patches to the original conversion. Never search and replace
// the same label in unrelated native paragraphs, file paths or other images.
import { useState, useMemo, useEffect } from "react";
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
  evidence?: "matchingGlyph" | "repeatReading";
  offsets?: number[];
};
type Occurrence = Finding & { path: string; at: number; alt: boolean };
type Options = {
  url: string;
  t: (key: string) => string;
  md: string;
  revision: number;
  saving: boolean;
  images: { path: string; checks?: Finding[] }[];
  change: (v: string) => void;
};

export function collectFindings(images: Options["images"], text: string) {
  const result: Occurrence[] = [];
  for (const { path, checks } of images) {
    for (const finding of checks || []) {
      for (const at of finding.offsets || []) {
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

export default function Proofread({
  url,
  t,
  md,
  images,
  change,
  revision,
  saving,
}: Options) {
  // The quality report records the initial conversion. Hide stale suggestions
  // after free-form edits, and re-enable them if those edits are undone.
  const [base] = useState(() => ({
    text: md,
    items: revision ? [] : collectFindings(images, md),
  }));
  const { items, text } = base;
  const [index, move] = useState(0);
  const [open, expand] = useState(false);
  const [values, setValues] = useState(new Map<number, string>());
  const [input, setInput] = useState<string>();
  const rendered = useMemo(
    () => patchFindings(text, items, values),
    [text, items, values],
  );
  useEffect(() => {
    if (md === text && rendered !== text) {
      setValues(new Map());
      move(0);
      setInput(undefined);
    }
  }, [md, text, rendered]);
  if (!items.length || md !== rendered) return null;
  const item = items[index];
  const { at, path, reason, text: word, suggestion, alt } = item;
  const replacement = values.get(at);
  const duplicate = reason === "duplicateLine";
  const value = input ?? replacement ?? suggestion ?? word;
  const left = text
    .slice(Math.max(0, at - 48), at)
    .split("\n")
    .pop();
  const right = text
    .slice(at + word.length, at + word.length + 48)
    .split("\n")[0];
  const done = values.size === items.length;
  function go(to: number) {
    move(to);
    setInput(undefined);
  }
  function decide(value?: string) {
    if (saving) return;
    const next = new Map(values);
    if (value === undefined) next.delete(at);
    else next.set(at, value);
    change(patchFindings(text, items, next));
    setValues(next);
    setInput(undefined);
    if (value !== undefined && next.size < items.length) {
      let i = (index + 1) % items.length;
      while (next.has(items[i].at)) i = (i + 1) % items.length;
      go(i);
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
        <button
          className="small"
          aria-expanded={open}
          onClick={() => expand(!open)}
        >
          {open ? <X /> : null}
          {t(open ? "dismiss" : "checkOcr")}
        </button>
      </div>
      {open && (
        <div className="proofPanel">
          <a href={url + path} target="_blank" rel="noreferrer">
            <img key={path} src={url + path} alt={t("原图") + " · " + path} />
          </a>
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
              <mark>
                {replacement === "" ? <del>{word}</del> : (replacement ?? word)}
              </mark>
              {right}
            </div>
            <small>{t(item.evidence ?? reason)}</small>
            {!duplicate && (
              <label>
                {t("proofInput")}
                <input
                  disabled={saving}
                  value={value}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={180}
                />
              </label>
            )}
            <div className="proofButtons">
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
