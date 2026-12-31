import {
  useState,
  useRef,
  useId,
  useLayoutEffect,
  type Dispatch,
  type SetStateAction,
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent,
} from "react";
import { ScanText, Undo2, Minus, Plus, Hand } from "lucide-react";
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
  const type =
    diff === " "
      ? "readSpace"
      : /^[0-9]$/.test(diff)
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
        <small className="glyphName">{t(type).replace("{c}", diff)}</small>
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
const scales = [1, 1.5, 2, 3, 4, 6, 8];
const clamp = (n: number, max = 1) => Math.min(max, Math.max(0, n));
type Drag = { pointer: number; bounds: DOMRect; x: number; y: number };

// Measure once per drag. Clearing the previous OCR output can shrink the
// scrollable pane by hundreds of pixels, so only commit on pointer release.
function SelectionSurface({
  src,
  path,
  rect,
  select,
  t,
}: {
  src: string;
  path: string;
  rect: Rect;
  select: (rect: Rect) => void;
  t: Shared["t"];
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const start = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<Rect>();
  const [level, setLevel] = useState(0);
  const [pan, setPan] = useState(false);
  const [l, top, r, b] = draft ?? rect;
  const keys = useId();
  const scale = scales[level];

  useLayoutEffect(() => {
    const frame = viewport.current!;
    const area = surface.current!;
    // Preserve the position of the selection when zooming. The image's
    // dimensions, not the visible viewport, define the OCR coordinates.
    frame.scrollLeft = ((l + r) / 2) * area.clientWidth - frame.clientWidth / 2;
    frame.scrollTop =
      ((top + b) / 2) * area.clientHeight - frame.clientHeight / 2;
  }, [level]);

  function zoom(n: number) {
    if (start.current) return;
    setLevel(clamp(n, scales.length - 1));
    if (n <= 0) setPan(false);
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    const origin = start.current;
    if (!origin || origin.pointer !== e.pointerId) return;
    const { x, y, bounds } = origin;
    const dx = e.clientX - x,
      dy = e.clientY - y;
    const frame = viewport.current!;
    if (pan) {
      frame.scrollLeft = frame.getBoundingClientRect().left - bounds.left - dx;
      frame.scrollTop = frame.getBoundingClientRect().top - bounds.top - dy;
      return;
    }
    const left = x - bounds.left,
      top = y - bounds.top;
    const next: Rect = [
      clamp((left + Math.min(0, dx)) / bounds.width),
      clamp((top + Math.min(0, dy)) / bounds.height),
      clamp((left + Math.max(0, dx)) / bounds.width),
      clamp((top + Math.max(0, dy)) / bounds.height),
    ];
    setDraft(next);
    return next;
  }
  function cancel(pointer: number) {
    if (start.current?.pointer !== pointer) return;
    start.current = null;
    setDraft(undefined);
  }
  function keyboard(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || start.current) return;
    if (["+", "=", "-", "0"].includes(e.key)) {
      e.preventDefault();
      zoom(e.key === "0" ? 0 : level + (e.key === "-" ? -1 : 1));
      return;
    }
    const x = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
    const y = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
    if (!x && !y) return;
    e.preventDefault();
    const frame = viewport.current!;
    if (pan) {
      frame.scrollBy(x * 40, y * 40);
      return;
    }
    const { clientWidth: w, clientHeight: h } = surface.current!;
    if (!w || !h) return;
    let next: Rect;
    if (rect === full) {
      // Start with the middle third of the visible area.
      const cx = frame.scrollLeft / w,
        cy = frame.scrollTop / h;
      const dw = frame.clientWidth / (3 * w),
        dh = frame.clientHeight / (3 * h);
      next = [cx + dw, cy + dh, cx + 2 * dw, cy + 2 * dh];
    } else if (e.shiftKey) {
      next = [
        l,
        top,
        Math.min(1, Math.max(l + 4 / w, r + (x * 4) / w)),
        Math.min(1, Math.max(top + 4 / h, b + (y * 4) / h)),
      ];
    } else {
      const dx = Math.min(1 - r, Math.max(-l, (x * 4) / w));
      const dy = Math.min(1 - b, Math.max(-top, (y * 4) / h));
      next = [l + dx, top + dy, r + dx, b + dy];
    }
    select(next);
    const edgeX = (e.shiftKey || x > 0 ? next[2] : next[0]) * w;
    const edgeY = (e.shiftKey || y > 0 ? next[3] : next[1]) * h;
    if (x)
      frame.scrollLeft = Math.min(
        edgeX,
        Math.max(frame.scrollLeft, edgeX - frame.clientWidth),
      );
    if (y)
      frame.scrollTop = Math.min(
        edgeY,
        Math.max(frame.scrollTop, edgeY - frame.clientHeight),
      );
  }
  return (
    <>
      <div className="regionZoom">
        <button
          disabled={!level}
          aria-label={t("regionSmaller")}
          title={t("regionSmaller")}
          onClick={() => zoom(level - 1)}
        >
          <Minus />
        </button>
        <button
          className="regionFit"
          aria-label={t("regionFit")}
          title={t("regionFit")}
          onClick={() => zoom(0)}
        >
          {scale * 100}%
        </button>
        <button
          disabled={level === scales.length - 1}
          aria-label={t("regionLarger")}
          title={t("regionLarger")}
          onClick={() => zoom(level + 1)}
        >
          <Plus />
        </button>
        <button
          className="regionHand"
          disabled={!level}
          aria-pressed={pan}
          aria-label={t("regionPan")}
          title={t("regionPan")}
          onClick={() => setPan(!pan)}
        >
          <Hand />
        </button>
        <button
          aria-pressed={!pan}
          aria-label={t("regionSelect")}
          title={t("regionSelect")}
          onClick={() => setPan(false)}
        >
          <ScanText />
        </button>
      </div>
      <div
        className={"regionViewport" + (level ? " magnified" : "")}
        ref={viewport}
        role="group"
        aria-label={t(pan ? "regionPan" : "regionSelect")}
        aria-describedby={pan ? undefined : keys}
        tabIndex={0}
        onKeyDown={keyboard}
      >
        <div
          className={"regionSurface" + (pan ? " panning" : "")}
          ref={surface}
          style={{ width: scale * 100 + "%" }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || start.current) return;
            const bounds = e.currentTarget.getBoundingClientRect();
            if (!bounds.width || !bounds.height) return;
            e.preventDefault();
            viewport.current?.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = {
              pointer: e.pointerId,
              bounds,
              x: e.clientX,
              y: e.clientY,
            };
            drag(e);
          }}
          onPointerMove={drag}
          onPointerUp={(e) => {
            const next = drag(e);
            cancel(e.pointerId);
            if (next && next[2] > next[0] && next[3] > next[1]) select(next);
          }}
          onLostPointerCapture={(e) => cancel(e.pointerId)}
          onPointerCancel={(e) => cancel(e.pointerId)}
        >
          <img src={src} alt={path} draggable={false} />
          <span
            style={{
              left: 100 * l + "%",
              top: 100 * top + "%",
              width: 100 * (r - l) + "%",
              height: 100 * (b - top) + "%",
            }}
          />
        </div>
      </div>
      {!pan && (
        <small className="regionKeys" id={keys}>
          {t("regionKeys")}
        </small>
      )}
    </>
  );
}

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
  setOpenReaders,
}: Shared & {
  setOpenReaders: Dispatch<SetStateAction<number>>;
  children: ReactNode;
  path: string;
  request: (url: string, method: string, body: string) => Promise<any>;
  edit: { current: HTMLTextAreaElement | null };
}) {
  const [open, show] = useState(false),
    [rect, box] = useState<Rect>(full);
  const [view, setView] = useState(0);
  const [results, setResults] = useState<{
    readings: Reading[];
    numbersDiffer: boolean;
  }>();
  const [phase, setPhase] = useState(""),
    [value, setValue] = useState("");
  const seq = useRef(0);
  useLayoutEffect(() => {
    if (!open) return;
    setOpenReaders((n) => n + 1);
    return () => {
      seq.current++;
      setOpenReaders((n) => n - 1);
    };
  }, [open, setOpenReaders]);
  function reset() {
    seq.current++;
    setResults(undefined);
    setPhase("");
    setValue("");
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
      edit.current?.focus({ preventScroll: true });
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
          <SelectionSurface
            key={view}
            src={url + path}
            path={path}
            t={t}
            rect={rect}
            select={(next) => {
              reset();
              setTarget(undefined);
              box(next);
            }}
          />
          <div className="row">
            <button
              className="small"
              onClick={() => {
                reset();
                setTarget(undefined);
                box(full);
                setView((v) => v + 1);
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
