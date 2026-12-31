import { useState, useRef, type ReactNode, type PointerEvent } from "react";
import { ScanText, Undo2 } from "lucide-react";
type Rect = [number, number, number, number];
type Shared = {
  t: (key: string) => string;
  url: string;
  md: string;
  saving: boolean;
  change: (text: string) => void;
};
type Reading = { engine: string; text: string; numbers: string[] };
export type Chart = {
  region: Rect;
  labels: { kind: "axis" | "bar"; text: string; candidate: string }[];
  proposal?: { original: string; replacement: string } | null;
};

// Compare at Unicode code-point boundaries. Show raw results for whole
// pages, where the engines may use completely different reading orders.
export function ComparedText({
  text,
  other,
  t,
}: {
  text: string;
  other?: string;
  t: Shared["t"];
}) {
  if (!other || text === other || text.length > 2048 || other.length > 2048)
    return <span>{text}</span>;
  const a = Array.from(text),
    b = Array.from(other);
  let start = 0,
    end = a.length,
    right = b.length;
  while (start < end && start < right && a[start] === b[start]) start++;
  while (end > start && right > start && a[end - 1] === b[right - 1]) {
    end--;
    right--;
  }
  const diff = a.slice(start, end).join("");
  const type = diff === " " ? "readSpace" : /^[0-9]$/.test(diff)
    ? "readDigit"
    : /^[A-Z]$/.test(diff)
      ? "readUpper"
      : /^[a-z]$/.test(diff)
        ? "readLower"
        : "";
  if (!diff || diff.length > 80) return <span>{text}</span>;
  return (
    <span>
      {a.slice(0, start).join("")}
      <mark className="readDiff">{diff === " " ? "␣" : diff}</mark>
      {a.slice(end).join("")}
      {type && (
        <small className="glyphName">
          {t(type).replace("{c}", diff)}
        </small>
      )}
    </span>
  );
}

export function Crop({
  src,
  alt,
  region: [x, y, width, ratio],
}: {
  src: string;
  alt: string;
  region: Rect;
}) {
  return (
    <span className="tableCrop" style={{ aspectRatio: ratio }}>
      <img
        src={src}
        alt={alt}
        style={{
          width: 100 / width + "%",
          transform: "translate(" + -100 * x + "%," + -100 * y + "%)",
        }}
      />
    </span>
  );
}

function blockPosition(md: string, original: string) {
  if (!original) return -1;
  const at = md.indexOf(original);
  return at >= 0 &&
    at === md.lastIndexOf(original) &&
    (!at || md[at - 1] === "\n") &&
    /^ {0,2}(?:\n|$)/.test(md.slice(at + original.length))
    ? at
    : -1;
}

export function ChartReview({
  t,
  url,
  md,
  saving,
  change,
  images,
}: Shared & { images: { path: string; source: string; chart?: Chart }[] }) {
  const [open, show] = useState(false);
  const charts = images.filter((im) =>
    im.chart?.labels.some((v) => v.text !== v.candidate),
  );
  if (!charts.length) return null;
  return (
    <div className="chartReview">
      <button
        className="small"
        aria-expanded={open}
        onClick={() => show(!open)}
      >
        {t("chartVerify")} · {charts.length}
      </button>
      {open &&
        charts.map(({ chart, path, source }) => {
          const { labels, proposal, region } = chart!;
          const at = proposal ? blockPosition(md, proposal.original) : -1;
          return (
            <div key={path} className="chartPair">
              <div>
                <Crop region={region} src={url + path} alt={source} />
                <small>
                  {source} · {path}
                </small>
              </div>
              <div>
                <small>{t("chartLegend")}</small>
                {(["axis", "bar"] as const).map((group) => (
                  <div className="labelRow" key={group}>
                    <b>{t(group === "axis" ? "chartAxis" : "chartBar")}</b>
                    {labels
                      .filter((v) => v.kind === group)
                      .map(({ text, candidate }, i) => (
                        <span
                          key={i}
                          className={text === candidate ? "" : "different"}
                        >
                          {text === candidate && text
                            ? text
                            : (text || "—") + " → " + (candidate || "—")}
                        </span>
                      ))}
                  </div>
                ))}
                {proposal && at >= 0 ? (
                  <>
                    <div className="labelRow">
                      <pre>{proposal.original}</pre>→
                      <pre>{proposal.replacement}</pre>
                    </div>
                    <button
                      className="small"
                      disabled={saving}
                      onClick={() =>
                        change(
                          md.slice(0, at) +
                            proposal.replacement +
                            md.slice(at + proposal.original.length),
                        )
                      }
                    >
                      {t("chartApply")}
                    </button>
                  </>
                ) : (
                  <small>{t("chartManual")}</small>
                )}
              </div>
            </div>
          );
        })}
    </div>
  );
}

const full: Rect = [0, 0, 1, 1];
export function RegionReader({
  children,
  t,
  url,
  path,
  md,
  saving,
  change,
  request,
  edit,
}: Shared & {
  children: ReactNode;
  path: string;
  request: (url: string, method: string, body: string) => Promise<any>;
  edit: { current: HTMLTextAreaElement | null };
}) {
  const [open, show] = useState(false),
    [rect, box] = useState<Rect>(full);
  const [results, setResults] = useState<{
    readings: Reading[];
    numbersDiffer: boolean;
  }>();
  const [phase, setPhase] = useState(""),
    [value, setValue] = useState("");
  const seq = useRef(0),
    start = useRef<[number, number, number] | null>(null);
  function reset() {
    seq.current++;
    setResults(undefined);
    setPhase("");
    setValue("");
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return [
      clamp((e.clientX - b.x) / b.width),
      clamp((e.clientY - b.y) / b.height),
    ] as const;
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (start.current?.[2] !== e.pointerId) return;
    const [x, y] = point(e),
      [a, b] = start.current;
    box([Math.min(x, a), Math.min(y, b), Math.max(x, a), Math.max(y, b)]);
  }
  async function read() {
    reset();
    const token = seq.current;
    setPhase("正在处理…");
    try {
      const data = await request(
        url + "region-ocr",
        "POST",
        JSON.stringify({ path, rect }),
      );
      if (token !== seq.current) return;
      setResults(data);
      setValue(data.readings[0].text);
      setPhase("");
    } catch {
      if (token === seq.current) setPhase("ocrFailed");
    }
  }
  const [target, setTarget] = useState<{
    md: string;
    from: number;
    to: number;
  }>();
  function prepare() {
    const el = edit.current;
    if (!el || el.value !== md) return;
    setTarget({ md, from: el.selectionStart, to: el.selectionEnd });
  }
  function apply() {
    if (!target || target.md !== md || saving || !value.trim()) return;
    const { from, to } = target;
    change(md.slice(0, from) + value + md.slice(to));
    setTarget(undefined);
    requestAnimationFrame(() => {
      edit.current?.focus();
      edit.current?.setSelectionRange(from, from + value.length);
    });
  }
  const [l, t0, r, b] = rect;
  return (
    <div className="regionReader">
      <button
        className="small"
        aria-expanded={open}
        onClick={() => {
          reset();
          setTarget(undefined);
          show(!open);
        }}
      >
        <ScanText />
        {t(open ? "dismiss" : "regionRead")}
      </button>
      {!open ? (
        children
      ) : (
        <>
          <p>{t("regionHint")}</p>
          <div
            className="regionSurface"
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              reset();
              setTarget(undefined);
              start.current = [...point(e), e.pointerId];
              drag(e);
            }}
            onPointerMove={drag}
            onPointerUp={(e) => {
              drag(e);
              start.current = null;
            }}
            onPointerCancel={() => {
              start.current = null;
              box(full);
            }}
          >
            <img src={url + path} alt={path} draggable={false} />
            <span
              style={{
                left: 100 * l + "%",
                top: 100 * t0 + "%",
                width: 100 * (r - l) + "%",
                height: 100 * (b - t0) + "%",
              }}
            />
          </div>
          <div className="row">
            <button
              className="small"
              onClick={() => {
                reset();
                setTarget(undefined);
                box(full);
              }}
            >
              {t("pageFull")}
            </button>
            <button
              className="small"
              disabled={r <= l || b <= t0 || phase === "正在处理…"}
              onClick={() => {
                setTarget(undefined);
                read();
              }}
            >
              {t("regionRun")}
            </button>
            <small role="status">{phase && t(phase)}</small>
          </div>
          {results && (
            <>
              {results.numbersDiffer && (
                <p className="warn" role="alert">
                  {t("regionDiff")}
                </p>
              )}
              {results.readings.map(({ engine, text }, index) => (
                <button
                  key={engine}
                  className="reading"
                  aria-pressed={value === text}
                  onClick={() => {
                    setValue(text);
                    setTarget(undefined);
                  }}
                >
                  <b>{engine}</b>
                  <ComparedText
                    text={text}
                    other={results.readings[1 - index]?.text}
                    t={t}
                  />
                </button>
              ))}
              <textarea
                aria-label={t("regionRead")}
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setTarget(undefined);
                }}
              />
              <p>{t("regionTarget")}</p>
              <button
                className="small"
                disabled={saving || !value.trim()}
                onClick={prepare}
              >
                {t("regionPreview")}
              </button>
              {target && target.md === md && (
                <div className="regionConfirm">
                  <pre>
                    {md.slice(Math.max(0, target.from - 22), target.from)}
                    <del>{md.slice(target.from, target.to)}</del>
                    <ins>{value}</ins>
                    {md.slice(target.to, target.to + 22)}
                  </pre>
                  <button className="small" disabled={saving} onClick={apply}>
                    {t(
                      target.from === target.to
                        ? "regionInsert"
                        : "regionReplace",
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function PatchUndo({ undo, t }: { undo: () => void; t: Shared["t"] }) {
  return (
    <button className="small" onClick={undo}>
      <Undo2 />
      {t("proofUndo")}
    </button>
  );
}
