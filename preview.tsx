import { InlinePicture, type Pictures, type Translate } from "./pictures";
import {
  AddBlock,
  Editing,
  markEditable,
  PictureMoves,
  VisualSpan,
  VisualTable,
  focusAfterRender,
} from "./visual";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from "react";
import Markdown, { type Components } from "react-markdown";
import gfm from "remark-gfm";

// GFM adds a checkbox with no source position. Use the enclosing list
// item's exact range so duplicate task names and nested tasks remain distinct.
type Task = { label: string; toggle: () => void };
const TaskContext = createContext<Task | null>(null);
function TaskBox({ checked }: { checked?: boolean }) {
  const task = useContext(TaskContext);
  return (
    <input
      type="checkbox"
      checked={!!checked}
      aria-label={task?.label}
      disabled={!task}
      onChange={task?.toggle}
    />
  );
}

type Source = {
  pictures?: Pictures;
  t?: Translate;
  text: string;
  url?: string;
  change?: (value: string) => void;
  deferred: string;
};
const ImageContext = createContext<Source>({ text: "", deferred: "" });
// Read-only history previews use local blobs only and never offer OCR.
function ReadOnlyPicture({ blob, alt }: { blob: Blob; alt: string }) {
  const [url, show] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    show(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? <img loading="lazy" src={url} alt={alt} /> : null;
}

const ImageNode: NonNullable<Components["img"]> = ({ src: raw, alt, node }) => {
  const src = raw?.replace(/^\.\//, "");
  const { pictures, t, text, url, change, deferred } = useContext(ImageContext);

  if (!change && src && pictures && Object.hasOwn(pictures, src))
    return <ReadOnlyPicture blob={pictures[src]} alt={alt || ""} />;
  const position = node?.position?.end.offset;
  if (
    src &&
    pictures &&
    Object.hasOwn(pictures, src) &&
    t &&
    change &&
    position !== undefined
  ) {
    return (
      <>
        <InlinePicture
          key={src}
          blob={pictures[src]}
          alt={alt || ""}
          t={t}
          insert={(ocr) => {
            if (text === deferred)
              change(
                text.slice(0, position) +
                  "\n\n" +
                  ocr.trimEnd() +
                  (text.slice(position).startsWith("\n\n") ? "" : "\n\n") +
                  text.slice(position),
              );
          }}
        />
        <PictureTools
          start={node?.position?.start.offset}
          end={position}
          alt={alt || ""}
        >
          {node?.data?.pictureMoves && (
            <PictureMoves
              moves={node.data.pictureMoves}
              current={text === deferred}
            />
          )}
        </PictureTools>
      </>
    );
  }
  return url &&
    typeof src === "string" &&
    /^assets\/(?:page-)?\d+\.\w+$/.test(src) ? (
    <a href={url + src} target="_blank" rel="noreferrer">
      <img loading="lazy" alt={alt || ""} src={url + src} />
    </a>
  ) : (
    <span>{alt}</span>
  );
};
const components: Components = {
  li: ({ node, children, ...props }) => {
    const { text, deferred, change } = useContext(ImageContext);
    const editing = useContext(Editing);
    const at = node?.position?.start.offset;
    const line = at == null ? "" : deferred.slice(at, at + 200);
    const prefix = /^(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\](?=\s|$)/.exec(line);
    let task: Task | null = null;
    if (
      change &&
      (editing || text === deferred) &&
      prefix &&
      at !== undefined &&
      props.className?.includes("task-list-item")
    ) {
      const position = at + prefix[0].length - 2;
      task = {
        label: line.slice(prefix[0].length).split("\n")[0].trim(),
        toggle: () =>
          text === deferred &&
          change(
            text.slice(0, position) +
              (prefix[1] === " " ? "x" : " ") +
              text.slice(position + 1),
          ),
      };
    }
    return (
      <li {...props}>
        <TaskContext.Provider value={task}>{children}</TaskContext.Provider>
      </li>
    );
  },
  input: ({ checked }) => <TaskBox checked={checked} />,
  a: ({ children }) => <span>{children}</span>,

  img: ImageNode,
  span: VisualSpan,
  table: VisualTable,
};

export default function Preview({
  text,
  url,
  change,
  pictures,
  t,
  visual = false,
  pictureTail,
}: {
  pictures?: Pictures;
  t?: Translate;
  text: string;
  url?: string;
  change?: (value: string, group?: object) => void;
  visual?: boolean;
  pictureTail?: number | null;
}) {
  const delayed = useDeferredValue(text);
  const [snapshot, freeze] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const editing = !!(visual && t && change);
  const deferred = editing ? (snapshot ?? text) : delayed;
  useLayoutEffect(() => {
    if (!editing || pictureTail == null) return;
    const block = root.current?.querySelector<HTMLElement>(
      `[data-picture-tail="${pictureTail}"]`,
    );
    if (!block) return;
    const marker = block.closest(".noteTable") || block;
    marker.setAttribute("data-picture-anchor", "");
    return () => marker.removeAttribute("data-picture-anchor");
  }, [editing, pictureTail, deferred]);
  const rendered = useMemo(
    () => (
      <Markdown
        remarkPlugins={[gfm]}
        rehypePlugins={editing ? [[markEditable, deferred]] : []}
        components={components}
      >
        {deferred}
      </Markdown>
    ),
    [deferred, editing],
  );
  const session =
    visual && t && change
      ? {
          source: deferred,
          t,
          change,
          focus: (active: boolean) => freeze(active ? text : null),
          append: () =>
            focusAfterRender(() =>
              root.current?.querySelector<HTMLElement>(".newBlock")?.focus(),
            ),
        }
      : null;
  return (
    <Editing.Provider value={session}>
      <ImageContext.Provider
        value={{ pictures, t, text, url, change, deferred }}
      >
        <article ref={root}>
          {rendered}
          {session && <AddBlock />}
        </article>
      </ImageContext.Provider>
    </Editing.Provider>
  );
}

// Restrict alt edits to inline links. Reference images may be shared across
// the document and changing their label would also change the destination.
function PictureTools({
  start,
  end,
  alt,
  children,
}: {
  start?: number;
  end: number;
  alt: string;
  children: React.ReactNode;
}) {
  const session = useContext(Editing);
  if (!session || start === undefined) return null;
  const { source, change, t } = session;
  const image = source.slice(start, end);
  const match = /^!\[(?:\\.|[^\[\]\\])*\]\(/.exec(image);
  if (!match) return null;
  return (
    <span className="pictureTools">
      {children}
      <button
        type="button"
        onClick={() => {
          const next = prompt(t("pictureAlt"), alt);
          if (next === null || next === alt) return;
          const label = next
            .replace(/[\r\n]+/g, " ")
            .replace(/([\\\x60*_[\]<>~&|])/g, "\\$1");
          change(
            source.slice(0, start + 2) +
              label +
              source.slice(start + match[0].length - 2),
          );
        }}
      >
        {t("pictureAlt")}
      </button>
      <button
        type="button"
        onClick={() => {
          if (confirm(t("confirmRemove")))
            change(source.slice(0, start) + source.slice(end));
        }}
      >
        {t("deletePicture")}
      </button>
    </span>
  );
}
