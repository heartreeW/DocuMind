import { InlinePicture, type Pictures, type Translate } from "./pictures";
import { createContext, useContext, useDeferredValue } from "react";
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
const ImageNode: NonNullable<Components["img"]> = ({ src, alt, node }) => {
  const { pictures, t, text, url, change, deferred } = useContext(ImageContext);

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
export default function Preview({
  text,
  url,
  change,
  pictures,
  t,
}: {
  pictures?: Pictures;
  t?: Translate;
  text: string;
  url?: string;
  change?: (value: string) => void;
}) {
  const deferred = useDeferredValue(text);
  return (
    <ImageContext.Provider value={{ pictures, t, text, url, change, deferred }}>
      <article>
        <Markdown
          remarkPlugins={[gfm]}
          components={{
            li: ({ node, children, ...props }) => {
              const at = node?.position?.start.offset;
              const line = at == null ? "" : text.slice(at, at + 200);
              const prefix = /^(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\](?=\s|$)/.exec(
                line,
              );
              let task: Task | null = null;
              if (
                change &&
                text === deferred &&
                prefix &&
                at !== undefined &&
                props.className?.includes("task-list-item")
              ) {
                const position = at + prefix[0].length - 2;
                task = {
                  label: line.slice(prefix[0].length).split("\n")[0].trim(),
                  toggle: () =>
                    change(
                      text.slice(0, position) +
                        (prefix[1] === " " ? "x" : " ") +
                        text.slice(position + 1),
                    ),
                };
              }
              return (
                <li {...props}>
                  <TaskContext.Provider value={task}>
                    {children}
                  </TaskContext.Provider>
                </li>
              );
            },
            input: ({ checked }) => <TaskBox checked={checked} />,
            a: ({ children }) => <span>{children}</span>,
            img: ImageNode,
          }}
        >
          {deferred}
        </Markdown>
      </article>
    </ImageContext.Provider>
  );
}
