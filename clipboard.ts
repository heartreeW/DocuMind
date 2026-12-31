// Read a clipboard fragment in an inert template. Never attach it to the page,
// fetch linked resources, or copy arbitrary attributes into the Markdown.
function fragment(html: string) {
  if (!html || html.length > 1_000_000) return;
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

type Layout = { segments: string[]; images: string[]; marker: string };

function markdown(
  root: DocumentFragment,
  fallback: boolean,
  layout?: Layout,
): string | undefined {
  if (
    !fallback &&
    (root.querySelector("table") ||
      !root.querySelector(
        "h1,h2,h3,h4,h5,h6,strong,b,i,em,blockquote,ul,ol,a[href],pre,code",
      ))
  )
    return;
  const allowLinks = !layout && !root.querySelector("img");
  const escape = (s: string) => s.replace(/[\\`*_[\]<>]/g, "\\$&");
  const block = (s: string) => "\n\n" + s.trim() + "\n\n";
  function render(n: Node): string {
    if (n.nodeType === Node.TEXT_NODE) {
      if (layout) layout.segments[layout.images.length] += n.textContent || "";
      return escape((n.textContent || "").replace(/\s+/g, " "));
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return "";
    const el = n as HTMLElement;
    const tag = el.localName;
    if (
      el.hasAttribute("hidden") ||
      el.getAttribute("aria-hidden") === "true" ||
      el.style?.display === "none" ||
      el.style?.visibility === "hidden" ||
      [
        "style",
        "script",
        "noscript",
        "svg",
        "iframe",
        "object",
        "template",
        "head",
        "form",
        "button",
        "input",
        "canvas",
        "audio",
        "video",
      ].includes(tag)
    )
      return "";
    if (tag === "tr") {
      return (
        Array.from(el.children, (cell) => render(cell).trim()).join("\t") + "\n"
      );
    }
    if (tag === "br") return "  \n";
    if (tag === "img") {
      if (!layout) return escape(el.getAttribute("alt") || "");
      layout.images.push(el.getAttribute("src") || "");
      layout.segments.push("");
      return layout.marker;
    }
    if (tag === "hr") return block("---");
    if (tag === "pre" || tag === "code") {
      const s = el.textContent || "";
      if (layout) layout.segments[layout.images.length] += s;
      const fence = "`".repeat(
        Math.max(
          tag === "code" ? 1 : 3,
          ...Array.from(s.matchAll(/`+/g), (m) => m[0].length + 1),
        ),
      );
      return tag === "pre"
        ? block(fence + "\n" + s + "\n" + fence)
        : fence + s + fence;
    }
    if (tag === "ul" || tag === "ol") {
      const start = Number(el.getAttribute("start") ?? 1);
      return block(
        Array.from(el.children)
          .filter((li) => li.localName === "li")
          .map((li, i) => {
            const marker =
              tag === "ol"
                ? (Number.isSafeInteger(start) ? start + i : i + 1) + ". "
                : "- ";
            const check = li.querySelector<HTMLInputElement>(
              ":scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]",
            );
            const task =
              check && !check.hidden ? (check.checked ? "[x] " : "[ ] ") : "";
            return (
              marker +
              task +
              render(li)
                .trim()
                .replace(/\n{2,}/g, "\n")
                .replaceAll("\n", "\n" + " ".repeat(marker.length))
            );
          })
          .join("\n"),
      );
    }
    const s = Array.from(el.childNodes, render).join("");
    const v = s.trim();
    if (!v) return s;
    if (/^h[1-6]$/.test(tag))
      return block("#".repeat(Number(tag[1])) + " " + v);
    if (tag === "blockquote") return block("> " + v.replaceAll("\n", "\n> "));
    if (["strong", "b", "i", "em", "s", "del"].includes(tag)) {
      const mark =
        tag === "strong" || tag === "b"
          ? "**"
          : tag === "del" || tag === "s"
            ? "~~"
            : "*";
      return s.replace(v, () => mark + v + mark);
    }
    if (tag === "a" && allowLinks) {
      try {
        const dest = new URL(el.getAttribute("href") || "");
        if (
          ["http:", "https:", "mailto:"].includes(dest.protocol) &&
          !dest.username &&
          !dest.password
        )
          return "[" + v + "](<" + dest.href + ">)";
      } catch {
        /* Keep only the visible text for relative or invalid links. */
      }
    }
    if (["p", "section", "article", "div", "main"].includes(tag))
      return block(v);
    return s;
  }
  try {
    return (
      Array.from(root.childNodes, render)
        .join("")
        .trim()
        .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n") || undefined
    );
  } catch {
    return;
  }
}

export function clipboardMarkdown(html: string, fallback = false) {
  const root = fragment(html);
  return root && markdown(root, fallback);
}

// Decode only small, explicitly typed raster data, inside the existing HTML
// fragment size limit. Never resolve src against the app URL or fetch it.
function embedded(src: string) {
  const data =
    /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(src);
  if (!data) return;
  const type = data[1].toLowerCase();
  let raw: string;
  try {
    raw = atob(data[2]);
  } catch {
    return;
  }
  if (
    type === "png"
      ? !raw.startsWith("\x89PNG\r\n\x1a\n\0\0\0\rIHDR") ||
        !raw.endsWith("IEND\xaeB\x60\x82")
      : type === "jpeg"
        ? !raw.startsWith("\xff\xd8\xff") || !raw.endsWith("\xff\xd9")
        : !raw.startsWith("RIFF") || !/^WEBPVP8[ XL]/.test(raw.slice(8, 16))
  )
    return;
  return new File(
    [Uint8Array.from(raw, (c) => c.charCodeAt(0))],
    "paste." + type,
    { type: "image/" + type },
  );
}

function matchFiles(images: string[], files: File[]) {
  const byName = new Map(files.map((file) => [file.name, file]));
  if (byName.size !== files.length) return;
  const ordered: File[] = [];
  for (const src of images) {
    if (/^data:/i.test(src)) {
      const file = embedded(src);
      if (!file) return;
      ordered.push(file);
      continue;
    }
    // Only match exact, unique basenames. A web image can share a local
    // filename, and browser order alone is not evidence of correspondence.
    if (!/^(?:file:\/\/\/|cid:|(?:\.\/)?[^\\/:?#]+$)/i.test(src)) return;
    let name: string;
    try {
      name = decodeURIComponent(src.replace(/^cid:/i, "").split("/").at(-1)!);
    } catch {
      return;
    }
    const file = byName.get(name);
    if (!file) return;
    byName.delete(name);
    ordered.push(file);
  }
  // A clipboard may duplicate an embedded image as an anonymous attachment.
  // Avoid dropping, reordering or adding duplicates when we cannot tell.
  if (!byName.size) return ordered;
}

// Match every non-whitespace character, in sequence. HTML supplies only
// offsets: all original spacing, numbers, punctuation and casing come from
// text/plain. A mismatch (e.g. a generated list marker) invalidates the map.
function align(plain: string, segments: string[]) {
  const parts: string[] = [];
  let start = 0,
    at = 0;
  for (const segment of segments) {
    for (let i = 0; i < segment.length; i++) {
      if (/\s/.test(segment[i])) continue;
      while (at < plain.length && /\s/.test(plain[at])) at++;
      if (plain[at] !== segment[i]) return;
      at++;
    }
    if (
      at &&
      (plain[at] === "\n" ||
        (/\s$/.test(segment) && /\s/.test(plain[at] || "")))
    )
      at++;
    parts.push(plain.slice(start, at));
    start = at;
  }
  if (plain.slice(at).trim()) return;
  parts[parts.length - 1] += plain.slice(at);
  return parts;
}

// Never parse numeric cells as numbers. Avoid guessing where a quoted
// multiline field, a merged header or a missing cell should end.
export const gridLimit = 20000;
export function gridRows(text: string, webColumn = false) {
  if (
    (!webColumn && !text.includes("\t")) ||
    text.length > 1000000 ||
    text.includes("\0")
  )
    return null;
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "")
    .split("\n", gridLimit + 1);
  if (lines.length > gridLimit) return null;
  const rows: string[][] = [];
  for (const line of lines) {
    const cells = line.split("\t", gridLimit + 1);
    if (
      cells.length * lines.length > gridLimit ||
      (rows.length && cells.length !== rows[0].length)
    )
      return null;
    rows.push(cells);
  }
  const width = rows[0].length;
  if (
    (!webColumn && width < 2) ||
    rows.some((row) =>
      row.some((v) => v.startsWith('"') && !/^"(?:[^"]|"")*"$/.test(v)),
    )
  )
    return null;
  return rows;
}

export function cellLiteral(value: string) {
  return value.replace(/([\\`*_\[\]<>~&|])/g, "\\$1");
}

export function gridMarkdown(rows: string[][] | null) {
  if (!rows || rows.length < 2 || rows[0].length < 2) return null;
  const lines = rows.map(
    (row) => "| " + row.map(cellLiteral).join(" | ") + " |",
  );
  lines.splice(1, 0, "|" + " --- |".repeat(rows[0].length));
  return lines.join("\n");
}

// A browser may supply a web table with no text/plain, or plain text that
// differs from what the spreadsheet displays. Only use HTML to recover a
// complete rectangular selection. Plain text is authoritative when present.
function webGrid(root: DocumentFragment, plain: string) {
  // Excel includes style definitions around the actual selection.
  root
    .querySelectorAll("style,script,noscript")
    .forEach((node) => node.remove());
  const tables = root.querySelectorAll("table");
  const table = tables[0];
  if (
    tables.length !== 1 ||
    !(table instanceof HTMLTableElement) ||
    Array.from(root.querySelectorAll<HTMLElement>("[style]")).some(
      (el) => el.style.display === "none" || el.style.visibility === "hidden",
    ) ||
    !table.rows.length ||
    root.textContent?.trim() !== table.textContent?.trim() ||
    table.querySelector(
      "br,img,svg,pre,input,script,style,button,select,textarea,caption,[hidden],[aria-hidden=true]",
    )
  )
    return null;
  const rows: string[][] = [];
  for (const row of table.rows) {
    const values: string[] = [];
    for (const cell of row.cells) {
      const text = cell.textContent || "";
      if (
        cell.colSpan !== 1 ||
        cell.rowSpan !== 1 ||
        /[\t\r\n]/.test(text) ||
        cell.querySelector("p,div,li")
      )
        return null;
      values.push(text);
    }
    rows.push(values);
  }
  const source = plain || rows.map((row) => row.join("\t")).join("\n");
  const grid = gridRows(source, true);
  if (
    !grid ||
    grid.length !== rows.length ||
    !rows.every(
      (row, i) =>
        row.length === grid[i].length &&
        row.every(
          (value, j) =>
            value.replaceAll("\u00a0", " ") ===
            grid[i][j].replaceAll("\u00a0", " "),
        ),
    )
  )
    return null;
  return { grid, text: source };
}

type Clip = {
  grid?: string[][] | null;
  files: File[];
  text: string;
  formatted?: string;
  parts?: string[];
  styledParts?: string[];
};

export function readClip(data: DataTransfer): Clip {
  const files = Array.from(data.files);
  const plain = data.getData("text/plain").replace(/\r\n?/g, "\n");
  const root = fragment(data.getData("text/html"));
  if (root?.querySelector("table")) {
    const sheet = webGrid(root, plain);
    if (!sheet)
      return { files, text: plain || markdown(root, true) || "", grid: null };
    return {
      files,
      ...sheet,
      formatted: gridMarkdown(sheet.grid) ?? undefined,
    };
  }
  if (plain.includes("\t") && !root?.querySelector("img")) {
    const grid = gridRows(plain);
    return {
      files,
      text: plain,
      grid,
      formatted: gridMarkdown(grid) ?? undefined,
    };
  }
  if (!root) return { files, text: plain };
  if (
    root.querySelector("img") &&
    !root.querySelector("table, picture, img[srcset]")
  ) {
    const layout: Layout = {
      images: [],
      segments: [""],
      marker: crypto.randomUUID(),
    };
    const styledParts = markdown(root, true, layout)?.split(layout.marker);
    if (
      styledParts &&
      layout.images.length &&
      styledParts.length === layout.images.length + 1
    ) {
      const ordered = matchFiles(layout.images, files);
      if (ordered) {
        const parts = plain ? align(plain, layout.segments) : styledParts;
        if (parts)
          return {
            files: ordered,
            text: plain || parts.join(""),
            parts,
            styledParts,
          };
        // The text differed, so keep its exact bytes and append verified data
        // images after it. Attached files retain their original paste order.
        if (!files.length) return { files: ordered, text: plain };
      }
    }
  }
  const formatted = markdown(root, !plain);
  return {
    files,
    text: plain || formatted || "",
    formatted: plain ? formatted : undefined,
  };
}

export function placeImages(clip: Clip, links: string[]) {
  if (!clip.parts || clip.parts.length !== links.length + 1) return;
  const combine = (parts: string[]) =>
    parts.map((part, i) => part + (links[i] || "")).join("");
  return {
    text: combine(clip.parts),
    formatted: clip.styledParts && combine(clip.styledParts),
  };
}
