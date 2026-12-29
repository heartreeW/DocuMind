import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Root, Element } from "hast";
import type { Components } from "react-markdown";
import {
  Heading2,
  List,
  ListChecks,
  Pilcrow,
  Quote,
  Table2,
  Plus,
} from "lucide-react";
import type { Translate } from "./pictures";

// Do not move the caret back if the user already entered another field.
export function focusAfterRender(focus: () => void) {
  const origin = document.activeElement;
  requestAnimationFrame(() => {
    if (
      document.activeElement === origin ||
      document.activeElement === document.body
    )
      focus();
  });
}

type Session = {
  source: string;
  t: Translate;
  focus: (editing: boolean) => void;
  change: (value: string, group?: object) => void;
  append: () => void;
};
export const Editing = createContext<Session | null>(null);

// Only wrap literal text with a trustworthy source range. Generated elements,
// code, URLs and formatting delimiters must never be serialized from the DOM.
export function markEditable(source: string) {
  return (tree: Root) => {
    function visit(parent: Root | Element, cell = false) {
      if (parent.type === "element") {
        const name = parent.tagName;
        if (
          ["code", "pre", "kbd", "script", "style", "sup", "section"].includes(
            name,
          )
        )
          return;
        if (name === "a") {
          const from = parent.position?.start.offset;
          if (from == null || source[from] !== "[") return;
        }
        if (name === "td" || name === "th") {
          cell = true;
          if (!parent.children.length && parent.position) {
            const { start, end } = parent.position;
            const raw = source.slice(start.offset, end.offset);
            if (
              start.offset != null &&
              /^\|?[ \t]*\|?$/.test(raw) &&
              raw.length
            ) {
              const at =
                start.offset +
                Number(raw.startsWith("|")) +
                Number(/^\|? /.test(raw));
              const padding = raw.replaceAll("|", "").length;
              parent.children = [
                field(at, at + Math.max(0, padding - 2), "", true),
              ];
              return;
            }
          }
        }
      }
      parent.children.forEach((node, i) => {
        if (node.type === "element") return visit(node, cell);
        if (node.type !== "text" || !node.value.trim()) return;
        const start = node.position?.start.offset,
          end = node.position?.end.offset;
        if (start == null || end == null) return;
        const raw = source.slice(start, end);
        if (
          raw !== node.value &&
          raw.replace(/\\([!-/:-@\[-`{-~])/g, "$1") !== node.value
        )
          return;
        parent.children[i] = field(start, end, node.value, cell);
      });
    }
    visit(tree);
  };
}

function field(
  start: number,
  end: number,
  value: string,
  cell: boolean,
): Element {
  return {
    type: "element",
    tagName: "span",
    properties: { dataFrom: start, dataTo: end, dataCell: Number(cell) },
    children: [{ type: "text", value }],
  };
}

function literal(value: string, cell: boolean) {
  const safe = value.replace(/([\\`*_\[\]<>~&|])/g, "\\$1");
  if (cell) return safe.replace(/[\r\n]+/g, " ");
  return safe
    .replace(/^( {0,3})([#>+\-=])/gm, "$1\\$2")
    .replace(/^( {0,3}\d{1,9})([.)])(?=\s)/gm, "$1\\$2");
}

export const VisualSpan: NonNullable<Components["span"]> = ({
  node,
  children,
}) => {
  const props = node?.properties;
  const child = node?.children[0];
  if (
    typeof props?.dataFrom !== "number" ||
    typeof props.dataTo !== "number" ||
    child?.type !== "text"
  )
    return <span>{children}</span>;
  return (
    <Field
      from={props.dataFrom}
      to={props.dataTo}
      value={child.value}
      cell={!!props.dataCell}
    />
  );
};

function Field({
  from,
  to,
  value,
  cell = false,
  mark,
  done,
}: {
  from: number;
  to: number;
  value: string;
  cell?: boolean;
  mark?: string;
  done?: () => void;
}) {
  const session = useContext(Editing)!;
  const ref = useRef<HTMLSpanElement>(null);
  const group = useRef({});
  const { source, t, change } = session;
  const adding = mark !== undefined;
  const label = t(adding ? "writeHere" : cell ? "editCell" : "editText");
  // Let the browser own the caret and IME composition until this field blurs.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.textContent !== value)
      el.textContent = value;
  });
  function update(el: HTMLSpanElement) {
    const next = el.innerText.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    if (next === value) return change(source, group.current);
    const prefix = adding && next ? spacing(source) + mark : "";
    const text = literal(next, cell);
    change(
      source.slice(0, from) + prefix + text + source.slice(to),
      group.current,
    );
  }
  return (
    <span
      ref={ref}
      className={adding ? "visualText newBlock" : "visualText"}
      role="textbox"
      aria-label={label}
      data-placeholder={adding ? label : undefined}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      onFocus={() => {
        group.current = {};
        session.focus(true);
      }}
      onInput={(e) => update(e.currentTarget)}
      onBlur={(e) => {
        e.currentTarget.textContent = value;
        session.focus(false);
        done?.();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          change(source, group.current);
          e.currentTarget.blur();
        } else if (e.key === "Enter" && (!e.shiftKey || cell)) {
          e.preventDefault();
          e.currentTarget.blur();
          if (adding) session.append();
        }
      }}
      onDrop={(e) => e.preventDefault()}
    />
  );
}

export function AddBlock() {
  const { t, source, append, change } = useContext(Editing)!;
  const [mark, setMark] = useState("");
  const choices = [
    ["", "visualParagraph", Pilcrow],
    ["## ", "headingMd", Heading2],
    ["- ", "listMd", List],
    ["- [ ] ", "checkMd", ListChecks],
    ["> ", "quoteMd", Quote],
  ] as const;
  return (
    <div className="appendArea">
      <div className="appendTools">
        <span>{t("appendBlock")}</span>
        {choices.map(([prefix, key, Icon]) => (
          <button
            key={key}
            type="button"
            aria-label={t("appendBlock") + " " + t(key)}
            title={t(key)}
            aria-pressed={mark === prefix}
            onClick={() => {
              setMark(prefix);
              append();
            }}
          >
            <Icon />
          </button>
        ))}
        <button
          type="button"
          aria-label={t("addNoteTable")}
          title={t("addNoteTable")}
          onClick={(e) => {
            const root = e.currentTarget.closest("article");
            const start = source + spacing(source);
            change(
              start + "|   |   |   |\n| --- | --- | --- |\n|   |   |   |\n",
            );
            focusAfterRender(() => {
              const tables = root?.querySelectorAll("table");
              tables?.[tables.length - 1]
                ?.querySelector<HTMLElement>("th .visualText")
                ?.focus();
            });
          }}
        >
          <Table2 />
        </button>
      </div>
      <div className={mark === "## " ? "newHeading" : ""}>
        {mark && mark !== "## " && (
          <span aria-hidden="true">
            {mark === "> " ? "❯ " : mark === "- " ? "• " : "☐ "}
          </span>
        )}
        <Field
          from={source.length}
          to={source.length}
          value=""
          mark={mark}
          done={() => setMark("")}
        />
      </div>
    </div>
  );
}

function spacing(source: string) {
  if (!source || source.endsWith("\n\n")) return "";
  return source.endsWith("\n") ? "\n" : "\n\n";
}

// Only expand rectangular top-level GFM tables with explicit outer pipes.
// Preserve every existing cell, including escaped pipes and column alignment.
export const VisualTable: NonNullable<Components["table"]> = ({
  node,
  children,
  ...props
}) => {
  const session = useContext(Editing);
  const ref = useRef<HTMLTableElement>(null);
  const table = (
    <table ref={ref} {...props}>
      {children}
    </table>
  );
  if (!session) return table;
  const { source, change, t } = session;
  const start = node?.position?.start,
    end = node?.position?.end.offset;
  const lines = source.slice(start?.offset, end).split("\n");
  const count = (line: string) =>
    line.replace(/\\./g, "").split("|").length - 2;
  const columns = count(lines[0]);
  const safe =
    start?.column === 1 &&
    start.offset != null &&
    end != null &&
    columns > 0 &&
    lines.every(
      (line) =>
        /^\|.*\|[ \t]*$/.test(line) &&
        count(line) === columns &&
        /\|[ \t]*$/.test(line.replace(/\\./g, "")),
    );
  function expand(row: boolean) {
    if (!safe || !start) return;
    const updated = row
      ? [...lines, "|" + "   |".repeat(columns)]
      : lines.map((line, i) => line + (i === 1 ? " --- |" : "   |"));
    change(
      source.slice(0, start.offset) + updated.join("\n") + source.slice(end),
    );
    focusAfterRender(() => {
      ref.current
        ?.querySelector<HTMLElement>(
          row
            ? "tbody tr:last-child td:first-child .visualText"
            : "thead th:last-child .visualText",
        )
        ?.focus();
    });
  }
  return (
    <div className="noteTable">
      <div>{table}</div>
      {safe && (
        <div className="expandTable">
          <button onClick={() => expand(true)}>
            <Plus />
            {t("addNoteRow")}
          </button>
          <button onClick={() => expand(false)}>
            <Plus />
            {t("addNoteCol")}
          </button>
        </div>
      )}
    </div>
  );
};
