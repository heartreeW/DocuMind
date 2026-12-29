// Corrections are patches to the original conversion. Never search and replace
// the same label in unrelated native paragraphs, file paths or other images.
import { useState, useMemo, useEffect } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Undo2,
  ScanText,
  Check,
  X,
} from "lucide-react";

export type Finding = {
  text: string;
  reason: string;
  suggestion?: string;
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

function collect(images: Options["images"], text: string) {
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
  return result.sort((a, b) => a.at - b.at);
}
function patch(text: string, items: Occurrence[], values: Map<number, string>) {
  let cursor = 0;
  const out: string[] = [];
  for (const { at, text: word } of items) {
    const value = values.get(at);
    if (value === undefined || value === word) continue;
    out.push(text.slice(cursor, at), value);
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
    items: revision ? [] : collect(images, md),
  }));
  const { items, text } = base;
  const [index, move] = useState(0);
  const [open, expand] = useState(false);
  const [values, setValues] = useState(new Map<number, string>());
  const [input, setInput] = useState<string>();
  const rendered = useMemo(
    () => patch(text, items, values),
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
    change(patch(text, items, next));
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
              {left}
              <mark>{replacement ?? word}</mark>
              {right}
            </div>
            <small>{t(reason)}</small>
            <label>
              {t("proofInput")}
              <input
                disabled={saving}
                value={value}
                onChange={(e) => setInput(e.target.value)}
                maxLength={180}
              />
            </label>
            <div className="proofButtons">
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
