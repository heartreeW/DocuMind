import {
  createContext,
  type ClipboardEvent,
  type KeyboardEvent,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { Root, Element } from "hast";
import type { Components } from "react-markdown";
import {
  Heading2,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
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

type BlockRange = { start: number; end: number };
type Direction = "up" | "down";
type MoveTargets = BlockRange & Partial<Record<Direction, BlockRange>>;
declare module "hast" {
  interface ElementData {
    pictureMoves?: MoveTargets;
  }
}

// An inline image must stay in its paragraph, list, quote or table. Only swap
// whole, blank-line-separated blocks, retaining the original source slices.
function markPictureMoves(tree: Root, source: string) {
  const blocks = tree.children.filter(
    (n): n is Element => n.type === "element",
  );
  const boundary = /[ \t]*(?=$|\r?\n[ \t]*(?:\r?\n|$))/y;
  function range(block?: Element) {
    const pos = block?.position;
    const start = pos?.start.offset;
    const end = pos?.end.offset;
    if (
      !block ||
      !/^(p|h[1-6]|ul|ol|blockquote|table)$/.test(block.tagName) ||
      start == null ||
      end == null ||
      pos?.start.column !== 1 ||
      (start &&
        source.slice(source.lastIndexOf("\n", start - 2) + 1, start).trim())
    )
      return;
    boundary.lastIndex = end;
    if (boundary.test(source)) return { start, end: boundary.lastIndex };
  }
  blocks.forEach((block, i) => {
    const [image] = block.children;
    if (
      block.tagName !== "p" ||
      block.children.length !== 1 ||
      image?.type !== "element" ||
      image.tagName !== "img"
    )
      return;
    const here = range(block);
    if (!here) return;
    const prev = blocks[i - 1],
      next = blocks[i + 1];
    // Moving the divider out from between two lists can join their items.
    if (prev?.tagName === next?.tagName && ["ol", "ul"].includes(prev?.tagName))
      return;
    const up = range(prev),
      down = range(next);
    // Rendered nodes can conceal intervening link definitions or comments.
    const moves: MoveTargets = { ...here };
    if (up && !source.slice(up.end, here.start).trim()) moves.up = up;
    if (down && !source.slice(here.end, down.start).trim()) moves.down = down;
    if (moves.up || moves.down)
      image.data = { ...image.data, pictureMoves: moves };
  });
}

export function PictureMoves({
  moves,
  current,
}: {
  moves: MoveTargets;
  current: boolean;
}) {
  const { source, change, t } = useContext(Editing)!;
  function move(button: HTMLButtonElement, direction: Direction) {
    const other = moves[direction];
    if (!other || !current) return;
    const article = button.closest("article");
    if (article?.querySelector(".inlinePic[aria-busy=true], .ocrResult"))
      return;
    const up = direction === "up";
    const [a, b] = up ? [other, moves] : [moves, other];
    const target = up ? a.start : b.end - (a.end - a.start);
    // A second keypress must follow this occurrence even when React reuses
    // its old toolbar for a different picture before the next frame.
    flushSync(() => {
      change(
        source.slice(0, a.start) +
          source.slice(b.start, b.end) +
          source.slice(a.end, b.start) +
          source.slice(a.start, a.end) +
          source.slice(b.end),
      );
    });
    const selector = `button[data-picture-start="${target}"]:enabled`;
    const preferred = article?.querySelector<HTMLButtonElement>(
      selector + `[data-direction="${direction}"]`,
    );
    (preferred || article?.querySelector<HTMLButtonElement>(selector))?.focus();
  }
  return (["up", "down"] as const).map((direction) => {
    const up = direction === "up";
    const Icon = up ? ArrowUp : ArrowDown;
    const label = t(up ? "movePictureUp" : "movePictureDown");
    return (
      <button
        key={direction}
        type="button"
        data-picture-start={moves.start}
        data-direction={direction}
        disabled={!moves[direction]}
        aria-keyshortcuts={up ? "Alt+Shift+ArrowUp" : "Alt+Shift+ArrowDown"}
        title={label + (up ? " (Alt+Shift+↑)" : " (Alt+Shift+↓)")}
        onClick={(e) => move(e.currentTarget, direction)}
        onKeyDown={(e) => {
          if (
            !e.altKey ||
            !e.shiftKey ||
            e.ctrlKey ||
            e.metaKey ||
            e.nativeEvent.isComposing ||
            !["ArrowUp", "ArrowDown"].includes(e.key)
          )
            return;
          e.preventDefault();
          if (!e.repeat)
            move(e.currentTarget, e.key === "ArrowUp" ? "up" : "down");
        }}
      >
        <Icon />
        {label}
      </button>
    );
  });
}

// Only wrap literal text with a trustworthy source range. Generated elements,
// code, URLs and formatting delimiters must never be serialized from the DOM.
export function markEditable(source: string) {
  return (tree: Root) => {
    markPictureMoves(tree, source);
    // Only top-level blocks provide image insertion boundaries. A cell,
    // nested list item or formatted span is never a safe place to split.
    // Count from the end so typing in the focused field can change its size.
    const boundary = /[ \t]*(?=\r?\n|$)/y;
    for (const block of tree.children) {
      if (
        block.type !== "element" ||
        !/^(p|h[1-6]|ul|ol|blockquote|table)$/.test(block.tagName)
      )
        continue;
      const end = block.position?.end.offset;
      if (end == null) continue;
      boundary.lastIndex = end;
      if (boundary.test(source))
        block.properties.dataPictureTail = source.length - boundary.lastIndex;
    }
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
          if (cell) return;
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

type Axis = "row" | "col";
type Action = "append" | "before" | "after" | "previous" | "next" | "remove";
function lineWithCells(values: string[], line = "") {
  return "|" + values.join("|") + "|" + line.slice(line.lastIndexOf("|") + 1);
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
  const [hint, setHint] = useState("");
  // Keep native Tab and Shift+Tab, including their normal exit from the
  // table. A formatted cell can contain several separate editing hosts;
  // only one belongs in the tab sequence. Image controls keep their own stops.
  const readOnly = session?.t("gridReadOnly");
  useLayoutEffect(() => {
    if (!ref.current || !readOnly) return;
    for (const row of ref.current.rows) {
      for (const cell of row.cells) {
        const fields = cell.querySelectorAll<HTMLElement>(".visualText");
        if (
          !fields.length &&
          !cell.querySelector("button,input,textarea,a,img")
        ) {
          cell.tabIndex = 0;
          cell.setAttribute("data-grid-readonly", "");
          cell.setAttribute("aria-description", readOnly);
        } else if (cell.hasAttribute("data-grid-readonly")) {
          cell.removeAttribute("tabindex");
          cell.removeAttribute("data-grid-readonly");
          cell.removeAttribute("aria-description");
        }
        fields.forEach((field, i) => {
          if (i) field.tabIndex = -1;
          else if (field.hasAttribute("tabindex"))
            field.removeAttribute("tabindex");
        });
      }
    }
  }, [session?.source, readOnly]);
  useLayoutEffect(() => {
    const cell =
      selection && ref.current?.rows[selection.row]?.cells[selection.col];
    if (!cell) return setHint("");
    cell.setAttribute("data-current-cell", "");
    const fields = cell.querySelectorAll<HTMLElement>(".visualText");
    if (fields.length > 1) {
      const active = cell.querySelector(".visualText:focus") || fields[0];
      fields.forEach((field) => {
        field.tabIndex = field === active ? 0 : -1;
      });
    }
    setHint(
      cell.hasAttribute("data-grid-readonly")
        ? "gridReadOnly"
        : fields.length > 1
          ? "gridParts"
          : "",
    );
    return () => cell.removeAttribute("data-current-cell");
  }, [selection, session?.source, readOnly]);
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
      onKeyDownCapture={session ? shortcut : undefined}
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
    const updated = next.map((row, i) => lineWithCells(row, lines[i]));
    warn(false);
    target.blur();
    change(
      source.slice(0, start.offset) + updated.join("\n") + source.slice(end),
    );
    focusAfterRender(() => focusCell(top, left));
  }
  function focusCell(row: number, col: number) {
    const cell = ref.current?.rows[row]?.cells[col];
    if (!cell) return;
    const text = cell.querySelector<HTMLElement>(".visualText");
    if (text) text.focus();
    else {
      // A code-only cell is readable but not directly editable. Keep it
      // selected so the next row/column action still has a clear target.
      if (!cell.hasAttribute("data-grid-readonly")) cell.tabIndex = -1;
      cell.focus();
    }
  }

  // Visible row 0 is the header. Source row 1 is the alignment rule and
  // travels with columns only. Work on copies so cancel and undo stay exact.
  function edit(axis: Axis, action: Action) {
    if (!safe || !start || !allowed(axis, action)) return;
    const row = axis === "row";
    const from = current?.[axis] ?? 0;
    const count = row ? lines.length - 1 : columns;
    const to =
      action === "append"
        ? count
        : action === "after" || action === "next"
          ? from + 1
          : action === "previous"
            ? from - 1
            : from;
    const remove = action === "remove";
    const move = action === "previous" || action === "next";
    if (remove) {
      const values = row
        ? grid[from + 1]
        : grid.flatMap((r, i) => (i === 1 ? [] : [r[from]]));
      const filled = values.filter((v) => v.trim()).length;
      if (
        filled &&
        !confirm(
          t(row ? "gridDeleteRow" : "gridDeleteCol")
            .replace("{n}", String(from + 1))
            .replace("{count}", String(filled)),
        )
      )
        return;
    }
    function modify(input: string[], offset: number, blank: string) {
      const result = input.slice();
      const a = from + offset,
        b = to + offset;
      if (remove) result.splice(a, 1);
      else if (move) [result[a], result[b]] = [result[b], result[a]];
      else result.splice(b, 0, blank);
      return result;
    }
    const updated = row
      ? modify(lines, 1, "|" + "   |".repeat(columns))
      : grid.map((cells, i) =>
          lineWithCells(modify(cells, 0, i === 1 ? " --- " : "   "), lines[i]),
        );
    const target = remove ? Math.min(from, count - 2) : to;
    const other =
      action === "append" ? 0 : ((row ? current?.col : current?.row) ?? 0);
    const position = row
      ? { row: target, col: other }
      : { row: other, col: target };
    warn(false);
    select(position);
    change(
      source.slice(0, start.offset) + updated.join("\n") + source.slice(end),
    );
    focusAfterRender(() => focusCell(position.row, position.col));
  }

  function allowed(axis: Axis, action: Action) {
    if (action === "append") return true;
    if (!current) return false;
    const index = current[axis];
    const row = axis === "row";
    const size = row ? lines.length - 1 : columns;
    if (action === "after") return true;
    if (row && index === 0) return false;
    if (action === "previous") return index > (row ? 1 : 0);
    if (action === "next") return index < size - 1;
    if (action === "remove") return size > 1;
    return true;
  }

  function shortcut(e: KeyboardEvent<HTMLTableElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const target = e.target;
    if (
      e.key === "Enter" &&
      target instanceof HTMLElement &&
      (target.classList.contains("visualText") ||
        target.hasAttribute("data-grid-readonly"))
    ) {
      const box = target.closest<HTMLTableCellElement>("td,th");
      const row = box?.parentElement;
      if (!box || !(row instanceof HTMLTableRowElement)) return;
      e.preventDefault();
      e.stopPropagation();
      const col = box.cellIndex;
      const currentRow = row.rowIndex;
      const next = currentRow + (e.shiftKey ? -1 : 1);
      target.blur();
      focusAfterRender(() => {
        const destination = ref.current?.rows[next]?.cells[col];
        focusCell(destination ? next : currentRow, col);
      });
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === "F2" && !e.altKey && target instanceof HTMLElement) {
      const fields = Array.from(
        target.closest("td,th")?.querySelectorAll<HTMLElement>(".visualText") ||
          [],
      );
      const index = fields.indexOf(target);
      if (index < 0 || fields.length < 2) return;
      e.preventDefault();
      fields[
        (index + (e.shiftKey ? -1 : 1) + fields.length) % fields.length
      ].focus();
      return;
    }
    if (
      !safe ||
      !current ||
      !e.altKey ||
      !e.shiftKey ||
      !/^Arrow(Up|Down|Left|Right)$/.test(e.key)
    )
      return;
    const cell = ref.current?.rows[current.row]?.cells[current.col];
    const field = e.target;
    if (
      !(field instanceof HTMLElement) ||
      !cell?.contains(field) ||
      (field !== cell && !field.classList.contains("visualText"))
    )
      return;
    const toolbar = ref.current?.closest(".noteTable");
    const key = e.key;
    const button = () =>
      toolbar?.querySelector<HTMLButtonElement>(`button[data-move="${key}"]`);
    e.preventDefault();
    if (e.repeat || button()?.disabled !== false) return;
    // Blur first to release the frozen Markdown snapshot. If typing changed
    // the field, dispatch against the newly rendered controls, not stale text.
    const dirty = field.hasAttribute("data-cell-edit");
    field.blur();
    if (dirty) focusAfterRender(() => button()?.click());
    else button()?.click();
  }

  function controls(axis: Axis) {
    if (!current) return null;
    const row = axis === "row";
    const label = t(row ? "gridRowLabel" : "gridColLabel").replace(
      "{n}",
      String(current[axis] + 1),
    );
    const commands = [
      ["before", row ? "aboveRow" : "leftCol", row ? ArrowUp : ArrowLeft, ""],
      [
        "after",
        row ? "belowRow" : "rightCol",
        row ? ArrowDown : ArrowRight,
        "",
      ],
      [
        "previous",
        row ? "moveRowUp" : "moveColLeft",
        row ? ArrowUp : ArrowLeft,
        row ? "ArrowUp" : "ArrowLeft",
      ],
      [
        "next",
        row ? "moveRowDown" : "moveColRight",
        row ? ArrowDown : ArrowRight,
        row ? "ArrowDown" : "ArrowRight",
      ],
      ["remove", row ? "removeRow" : "removeCol", Trash2, ""],
    ] as const;
    return (
      <div className="tableAxis" role="group" aria-label={label}>
        <span>
          {row ? <Rows3 /> : <Columns3 />}
          {label}
        </span>
        <small aria-hidden="true">{t("gridInsert")}</small>
        <small aria-hidden="true">{t("gridMove")}</small>
        {commands.map(([action, name, Icon, key]) => (
          <button
            key={action}
            type="button"
            aria-label={t(name)}
            title={t(name)}
            aria-keyshortcuts={key ? "Alt+Shift+" + key : undefined}
            data-move={key || undefined}
            className={action === "remove" ? "removeAxis" : undefined}
            disabled={!allowed(axis, action)}
            onClick={() => edit(axis, action)}
          >
            {action !== "remove" && (
              <span>{t(key ? "gridMove" : "gridInsert")}</span>
            )}
            <Icon />
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="noteTable">
      <div>{table}</div>
      {hint && (
        <small className="gridGuide gridHint" role="status">
          {t(hint)}
        </small>
      )}
      {blocked ? (
        <small className="gridGuide warn" role="alert">
          {t("gridBlocked")}
        </small>
      ) : (
        safe &&
        current && (
          <small className="gridGuide">
            {t("gridHelp")} <span>{t("gridMoveHelp")}</span>
          </small>
        )
      )}
      {safe && (
        <div className="expandTable">
          <button type="button" onClick={() => edit("row", "append")}>
            <Plus />
            {t("addNoteRow")}
          </button>
          <button type="button" onClick={() => edit("col", "append")}>
            <Plus />
            {t("addNoteCol")}
          </button>
          {current && (
            <div className="gridCommands">
              {controls("row")}
              {controls("col")}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
