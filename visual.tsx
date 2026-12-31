import {
  createContext,
  type ClipboardEvent,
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
  ListOrdered,
  Trash2,
  Rows3,
  Columns3,
  Pilcrow,
  Quote,
  Table2,
  Plus,
} from "lucide-react";
import type { Translate } from "./pictures";
import { cellLiteral, readClip, gridLimit } from "./clipboard";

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
  const safe = cellLiteral(value);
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
  continuing = false,
}: {
  from: number;
  to: number;
  value: string;
  cell?: boolean;
  mark?: string;
  done?: (next: boolean) => void;
  continuing?: boolean;
}) {
  const session = useContext(Editing)!;
  const ref = useRef<HTMLSpanElement>(null);
  const group = useRef({});
  const { source, t, change } = session;
  const adding = mark !== undefined;
  const proceed = useRef(false);
  const label = t(adding ? "writeHere" : cell ? "editCell" : "editText");
  // Let the browser own the caret and IME composition until this field blurs.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && cell) {
      const box = el.closest<HTMLTableCellElement>("td,th");
      if (box && box.parentElement instanceof HTMLTableRowElement) {
        const where = t("gridCell")
          .replace("{r}", String(box.parentElement.rowIndex + 1))
          .replace("{c}", String(box.cellIndex + 1));
        const name = label + " · " + where;
        if (el.getAttribute("aria-label") !== name)
          el.setAttribute("aria-label", name);
      }
    }
    if (el && document.activeElement !== el && el.textContent !== value)
      el.textContent = value;
  });
  function update(el: HTMLSpanElement) {
    const next = el.innerText.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    if (cell) el.toggleAttribute("data-cell-edit", next !== value);
    if (next === value) return change(source, group.current);
    const prefix =
      adding && next ? (continuing ? "\n" : spacing(source)) + mark : "";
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
      data-new-paragraph={mark === "" ? "" : undefined}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      onFocus={() => {
        group.current = {};
        session.focus(true);
      }}
      onInput={(e) => update(e.currentTarget)}
      onBlur={(e) => {
        e.currentTarget.removeAttribute("data-cell-edit");
        e.currentTarget.textContent = value;
        session.focus(false);
        done?.(proceed.current);
        proceed.current = false;
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          change(source, group.current);
          e.currentTarget.blur();
        } else if (e.key === "Enter" && (!e.shiftKey || cell)) {
          e.preventDefault();
          if (cell) {
            const box = e.currentTarget.closest<HTMLTableCellElement>("td,th");
            const row = box?.parentElement;
            const table = box?.closest("table");
            if (box && row instanceof HTMLTableRowElement && table) {
              const col = box.cellIndex,
                current = row.rowIndex;
              const next = current + (e.shiftKey ? -1 : 1);
              e.currentTarget.blur();
              focusAfterRender(() => {
                const get = (index: number) =>
                  table.rows[index]?.cells[col]?.querySelector<HTMLElement>(
                    ".visualText",
                  );
                (get(next) || get(current))?.focus();
              });
            }
            return;
          }
          proceed.current = adding && !!e.currentTarget.innerText.trim();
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
  const [continuing, resume] = useState(false);
  const numbered = /^\d+\. $/.test(mark);
  const choices = [
    ["", "visualParagraph", Pilcrow],
    ["## ", "headingMd", Heading2],
    ["- ", "listMd", List],
    ["1. ", "orderedMd", ListOrdered],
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
            aria-pressed={numbered ? prefix === "1. " : mark === prefix}
            onClick={() => {
              resume(false);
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
            {numbered
              ? mark
              : mark === "> "
                ? "❯ "
                : mark === "- "
                  ? "• "
                  : "☐ "}
          </span>
        )}
        <Field
          from={source.length}
          to={source.length}
          value=""
          mark={mark}
          continuing={continuing}
          done={(next) => {
            const more = next && (numbered || mark.startsWith("- "));
            resume(more);
            setMark(more ? (numbered ? parseInt(mark) + 1 + ". " : mark) : "");
          }}
        />
      </div>
    </div>
  );
}

function spacing(source: string) {
  if (!source || source.endsWith("\n\n")) return "";
  return source.endsWith("\n") ? "\n" : "\n\n";
}

// Retain verbatim GFM cells (including escaped pipes, whitespace and alignment).
// Structural edits only apply to rectangular top-level tables with outer pipes.
function cells(line: string) {
  const cuts = Array.from(line.matchAll(/\\.|\|/g))
    .filter((m) => m[0] === "|")
    .map((m) => m.index!);
  if (cuts[0] !== 0 || cuts.length < 2 || line.slice(cuts.at(-1)! + 1).trim())
    return [];
  return cuts.slice(1).map((end, i) => line.slice(cuts[i] + 1, end));
}

export const VisualTable: NonNullable<Components["table"]> = ({
  node,
  children,
  ...props
}) => {
  const session = useContext(Editing);
  const ref = useRef<HTMLTableElement>(null);
  const [blocked, warn] = useState(false);
  const [selection, select] = useState<{ row: number; col: number }>();
  function identify(target: EventTarget) {
    if (!session || !(target instanceof HTMLElement)) return;
    const cell = target.closest("td, th") as HTMLTableCellElement | null;
    if (cell && cell.parentElement instanceof HTMLTableRowElement)
      select({ row: cell.parentElement.rowIndex, col: cell.cellIndex });
  }
  const table = (
    <table
      ref={ref}
      {...props}
      onPasteCapture={session ? pasteCells : undefined}
      onFocusCapture={(e) => {
        warn(false);
        identify(e.target);
      }}
      onClick={(e) => identify(e.target)}
    >
      {children}
    </table>
  );
  if (!session) return table;
  const { source, change, t } = session;
  const start = node?.position?.start,
    end = node?.position?.end.offset;
  const lines = source.slice(start?.offset, end).split("\n");
  const grid = lines.map(cells);
  const columns = grid[0].length;
  const safe =
    start?.column === 1 &&
    start.offset != null &&
    end != null &&
    columns > 0 &&
    grid.length >= 2 &&
    grid.every((row) => row.length === columns);
  const current =
    selection && selection.row < lines.length - 1 && selection.col < columns
      ? selection
      : undefined;
  function pasteCells(e: ClipboardEvent<HTMLTableElement>) {
    const target = e.target;
    if (
      !(target instanceof HTMLElement) ||
      !target.classList.contains("visualText")
    )
      return;
    const cell = target.closest<HTMLTableCellElement>("td,th");
    const tr = cell?.parentElement;
    if (!cell || !(tr instanceof HTMLTableRowElement)) return;
    const clip = readClip(e.clipboardData);
    if (
      clip.grid === undefined &&
      (clip.files.length || !/[\n\t]/.test(clip.text))
    )
      return;
    // A multi-cell paste must not fall through to the individual editor:
    // a contenteditable field would silently flatten all line breaks.
    e.preventDefault();
    e.stopPropagation();
    const rows = clip.grid;
    if (!safe || !start || !rows || target.hasAttribute("data-cell-edit"))
      return warn(true);
    const top = tr.rowIndex,
      left = cell.cellIndex;
    const width = Math.max(columns, left + rows[0].length);
    const height = Math.max(grid.length, top + rows.length + 1);
    if (height * width > gridLimit) return warn(true);
    const next = Array.from({ length: height }, (_, i) => {
      const row = grid[i]?.slice() || [];
      while (row.length < width) row.push(i === 1 ? " --- " : "   ");
      return row;
    });
    let overwritten = 0;
    rows.forEach((row, y) => {
      // The Markdown alignment row is not a visible spreadsheet row.
      const out = next[top + y === 0 ? 0 : top + y + 1];
      row.forEach((value, x) => {
        const old = out[left + x].trim();
        const text = cellLiteral(value);
        if (old === text) return;
        if (old) overwritten++;
        out[left + x] = text ? " " + text + " " : "   ";
      });
    });
    if (
      overwritten &&
      !confirm(
        t("gridReplace")
          .replace("{rows}", String(rows.length))
          .replace("{cols}", String(rows[0].length))
          .replace("{n}", String(overwritten)),
      )
    )
      return;
    const updated = next.map((row, i) => {
      const old = lines[i] || "";
      return "|" + row.join("|") + "|" + old.slice(old.lastIndexOf("|") + 1);
    });
    warn(false);
    target.blur();
    change(
      source.slice(0, start.offset) + updated.join("\n") + source.slice(end),
    );
    focusAfterRender(() =>
      ref.current?.rows[top]?.cells[left]
        ?.querySelector<HTMLElement>(".visualText")
        ?.focus(),
    );
  }
  function update(row: boolean, index: number, remove = false) {
    if (
      !safe ||
      !start ||
      index < 0 ||
      (remove && (row ? !index : columns < 2))
    )
      return;
    // Row zero is the header, the following source line is the alignment rule.
    const at = row ? index + 1 : index;
    if (remove) {
      const values = row
        ? grid[at]
        : grid.flatMap((r, i) => (i === 1 ? [] : [r[at]]));
      if (values.some((v) => v.trim()) && !confirm(t("confirmRemove"))) return;
    }
    const updated = lines.slice();
    if (row) {
      if (remove) updated.splice(at, 1);
      else updated.splice(at, 0, "|" + "   |".repeat(columns));
    } else {
      grid.forEach((r, i) => {
        if (remove) r.splice(at, 1);
        else r.splice(at, 0, i === 1 ? " --- " : "   ");
        updated[i] =
          "|" +
          r.join("|") +
          "|" +
          lines[i].slice(lines[i].lastIndexOf("|") + 1);
      });
    }
    select(undefined);
    change(
      source.slice(0, start.offset) + updated.join("\n") + source.slice(end),
    );
    if (!remove)
      focusAfterRender(() => {
        const target =
          ref.current?.rows[row ? index : 0]?.cells[row ? 0 : index];
        target?.querySelector<HTMLElement>(".visualText")?.focus();
      });
  }
  return (
    <div className="noteTable">
      <div>{table}</div>
      {blocked ? (
        <small className="gridGuide warn" role="alert">
          {t("gridBlocked")}
        </small>
      ) : (
        safe && current && <small className="gridGuide">{t("gridHelp")}</small>
      )}
      {safe && (
        <div className="expandTable">
          <button type="button" onClick={() => update(true, lines.length - 1)}>
            <Plus />
            {t("addNoteRow")}
          </button>
          <button type="button" onClick={() => update(false, columns)}>
            <Plus />
            {t("addNoteCol")}
          </button>
          {current && (
            <>
              <button
                type="button"
                onClick={() => update(true, current.row + 1)}
              >
                <Rows3 />
                {t("belowRow")}
              </button>
              <button
                type="button"
                onClick={() => update(false, current.col + 1)}
              >
                <Columns3 />
                {t("rightCol")}
              </button>
              <button
                type="button"
                disabled={!current.row}
                onClick={() => update(true, current.row, true)}
              >
                <Trash2 />
                {t("removeRow")}
              </button>
              <button
                type="button"
                disabled={columns < 2}
                onClick={() => update(false, current.col, true)}
              >
                <Trash2 />
                {t("removeCol")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
