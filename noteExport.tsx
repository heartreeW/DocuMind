import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { Parents } from "mdast";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import {
  downloadBlob,
  imagePath,
  maxImages,
  maxPayload,
  safeTitle,
  type Pictures,
} from "./portable";
import { wordFile } from "./wordFile";

// GFM normally truncates rows to the width of the alignment row. Keep
// surplus values in unnamed columns before converting the tree to HTML.
function exportTables() {
  return (tree: Parents) => {
    let extraCells = 0;
    function visit(parent: Parents, inside = false) {
      const inCell = inside || parent.type === "tableCell";
      if (parent.type === "table" && parent.align) {
        const width = parent.children.reduce(
          (max, row) => Math.max(max, row.children.length),
          parent.align.length,
        );
        // One ragged row must not expand a long document without bound.
        extraCells += (width - parent.align.length) * parent.children.length;
        if (extraCells > 100_000) throw Error("size");
        while (parent.align.length < width) parent.align.push(null);
      }
      for (const [i, child] of parent.children.entries()) {
        if ("children" in child) {
          visit(child, inCell);
        } else if (
          inCell &&
          child.type === "html" &&
          /^<br\s*\/?>$/i.test(child.value)
        ) {
          // Only a bare break, never arbitrary HTML or literal code.
          parent.children[i] = { type: "break" };
        }
      }
    }
    visit(tree);
  };
}

// Render a fresh document rather than serializing the live editor. Only the
// user's Markdown belongs in exports, never OCR buttons, history or draft UI.
function render(md: string) {
  const mount = document.createElement("div");
  // If rendering fails, report it to the export menu. Downloading an empty
  // document in that case would make a failed conversion look successful.
  let failure: unknown;
  const root = createRoot(mount, {
    onUncaughtError(error) {
      failure = error;
    },
  });
  try {
    flushSync(() =>
      root.render(
        <Markdown
          remarkPlugins={[gfm, exportTables]}
          components={{
            img: ({ src, alt }) => {
              const path = src?.replace(/^\.\//, "");
              // Do not load remote images, even temporarily, while exporting.
              return path && imagePath.test(path) ? (
                <span data-picture={path}>{alt}</span>
              ) : (
                <span>{alt}</span>
              );
            },
            a: ({ href, children }) =>
              href && /^(https?:\/\/|mailto:|#)/i.test(href) ? (
                <a href={href} rel="noreferrer">
                  {children}
                </a>
              ) : (
                <span>{children}</span>
              ),
            input: ({ checked }) => <span>{checked ? "☑" : "☐"}</span>,
          }}
        >
          {md}
        </Markdown>,
      ),
    );
    if (failure) throw failure;
    const page = mount.cloneNode(true) as HTMLDivElement;
    // The Markdown renderer adds a formatting newline after each hard
    // break. Word and text exports would otherwise emit two breaks.
    for (const br of page.querySelectorAll("br")) {
      const next = br.nextSibling;
      if (next instanceof Text && next.data.startsWith("\n"))
        next.deleteData(0, 1);
    }
    // React Markdown emits raw HTML as escaped top-level text. Preserve it
    // when exporting by blocks, without ever interpreting it as markup.
    for (const node of Array.from(page.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim())
        continue;
      const p = document.createElement("p");
      p.textContent = node.textContent;
      node.replaceWith(p);
    }
    return page;
  } finally {
    root.unmount();
  }
}

function plain(node: Node): string {
  if (!(node instanceof HTMLElement)) return node.textContent || "";
  if (node.dataset.picture) return node.textContent || node.dataset.picture;
  const content = () => Array.from(node.childNodes, plain).join("");
  switch (node.tagName) {
    case "BR":
      return "\n";
    case "HR":
      return "────";
    case "A": {
      const label = content(),
        href = node.getAttribute("href");
      return href && href !== label && !href.startsWith("#")
        ? label + " (" + href + ")"
        : label;
    }
    case "TABLE":
      // React removes formatting whitespace between rows. Preserve each
      // cell, including leading/trailing holes, as a tab-separated field.
      return Array.from((node as HTMLTableElement).rows, (row) =>
        Array.from(row.cells, (cell) => {
          const value = plain(cell);
          return /["\t\n\r]/.test(value)
            ? '"' + value.replaceAll('"', '""') + '"'
            : value;
        }).join("\t"),
      ).join("\n");
    case "BLOCKQUOTE":
      return content().replace(/^\n|\n$/g, "");
    case "UL":
    case "OL":
      return Array.from(node.children, (li, i) => {
        const marker =
          node instanceof HTMLOListElement
            ? node.start + i + ". "
            : li.classList.contains("task-list-item")
              ? ""
              : "• ";
        const body = plain(li).replace(/^\n|\n$/g, "");
        return marker + body.replace(/\n/g, "\n  ");
      }).join("\n");
    case "DIV":
      return Array.from(node.children, plain).join("\n\n");
    default:
      return content();
  }
}

// Keep related hard-broken lines together on paper without rewriting OCR
// text, inferring data pairs or changing the editable Markdown.
function preparePrint(page: HTMLElement) {
  const number = /^[+−-]?\d[\d., \u00a0]*[%‰]?$/u;
  for (const p of page.querySelectorAll("p")) {
    if (p.querySelector("img") || !p.querySelector("br")) continue;
    const lines = [""];
    for (const node of p.childNodes) {
      if (node.nodeName === "BR") lines.push("");
      else lines[lines.length - 1] += node.textContent;
      if (lines.length > 20 || lines.at(-1)!.length > 180) break;
    }
    if (lines.length > 20 || lines.some((line) => line.length > 180)) continue;
    const values = lines.map((line) => line.trim());
    const series = values.some(
      (line, i) => i > 0 && number.test(line) && number.test(values[i - 1]),
    );
    if (series || values.some((line) => /^[↑↓←→↕⇓⇩⬇]$/u.test(line)))
      p.classList.add("keepLines");
    if (series && number.test(values.at(-1)!)) p.classList.add("endsInValues");
  }
  for (const table of page.querySelectorAll("table")) {
    const header = table.tHead?.rows[0];
    if (!header) continue;
    const width = header.cells.length;
    if (width > 12) {
      // A wide grid can silently lose its rightmost columns at the paper
      // edge. Print each record in source order, with a compact label on
      // each field. Keep the full original headings, even rich/empty ones.
      table.classList.add("wideRecords");
      const names = Array.from(header.cells, (cell) => {
        const name = cell.textContent.trim();
        return name.length <= 48 ? name : "";
      });
      for (const row of table.rows) {
        let i = 0;
        for (const cell of row.cells) {
          cell.dataset.field =
            row === header || !names[i]
              ? String(i + 1)
              : i + 1 + " · " + names[i];
          i++;
        }
      }
    } else if (width > 7) table.classList.add("denseColumns");
  }
}

const printStyles = `
.documentPage {font: 16px/1.65 system-ui,sans-serif;color:#212631;overflow-wrap:anywhere;max-width:50em;margin:auto;padding:1.5em}
.documentPage :is(h1,h2,h3,h4,h5,h6) {break-after:avoid;line-height:1.28;font-weight:700;margin:1.25em 0 .5em}
.documentPage h1 {font-size:2em}
.documentPage > :first-child {margin-top:0}
.documentPage ul > .task-list-item {list-style:none}
.documentPage strong {font-weight:bold}
.documentPage h2 {font-size:1.5em}
.documentPage h3 {font-size:1.2em}
.documentPage p {margin:.8em 0;color:inherit}
.documentPage img {max-width:100%;max-height:80vh;object-fit:contain;break-inside:avoid}
.documentPage table {width:100%;border-collapse:collapse}
.documentPage tr {break-inside:avoid}
.documentPage th,.documentPage td {border:1px solid #adb6ca;padding:.35em .55em}
.documentPage th {background:#eff3f8}
.documentPage pre {white-space:pre-wrap;background:#f5f6fa;padding:.9em}
.documentPage blockquote {margin-left:0;padding-left:1em;border-left:3px solid #adb6ca}
.documentPage a {color:#3354ab;display:inline}
.documentPage ul {list-style:disc;padding-left:1.6em}
.documentPage ol {list-style:decimal;padding-left:1.6em}
@media screen {
  .documentPage .wideRecords {display:block;overflow-x:auto}
  .documentPage .wideRecords :is(th,td) {min-width:7em}
}
@media print {
  .documentPage {font-size:11pt;padding:0;max-width:none;orphans:3;widows:3}
  .documentPage .keepLines {break-inside:avoid}
  .documentPage .endsInValues + .keepLines {break-before:avoid}
  .documentPage table:not(.wideRecords) thead {display:table-header-group;break-inside:avoid;break-after:avoid}
  .documentPage .denseColumns {font-size:9pt}
  .documentPage .denseColumns :is(td,th) {padding:.25em}
  .documentPage .wideRecords, .documentPage .wideRecords :is(thead,tbody) {display:block}
  .documentPage .wideRecords tr {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:.65em 0;border-top:2px solid #536782}
  .documentPage .wideRecords :is(th,td) {display:block;min-width:0;padding:.15em .4em;font-size:10pt;line-height:1.32;text-align:left!important}
  .documentPage .wideRecords :is(th,td)::before {content:attr(data-field);display:block;font-size:8pt;line-height:1.25;color:#46556e;font-weight:600}
}`;

function inlineData(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const file = new FileReader();
    file.onerror = () => reject(file.error);
    file.onload = () => resolve(String(file.result));
    file.readAsDataURL(blob);
  });
}

async function materialize(page: HTMLElement, local?: Pictures, url?: string) {
  const pictures: Pictures = {};
  let total = 0,
    count = 0;
  for (const slot of page.querySelectorAll<HTMLElement>("[data-picture]")) {
    const path = slot.dataset.picture!;
    if (!pictures[path]) {
      let blob = local?.[path];
      if (!blob && url && /^assets\/(?:page-)?\d+\.\w+$/.test(path)) {
        const address = new URL(url + path, location.href);
        if (address.origin !== location.origin) throw Error("origin");
        const res = await fetch(address, { redirect: "error" });
        if (!res.ok) throw Error("asset");
        blob = await res.blob();
      }
      if (!blob) {
        if (!slot.textContent) slot.textContent = path;
        continue;
      }
      if (!/^image\/(?:png|jpe?g|webp|gif|bmp|tiff)$/.test(blob.type))
        throw Error("image");
      pictures[path] = blob;
      count++;
    }
    total += pictures[path].size;
    if (total > maxPayload || count > maxImages) throw Error("size");
    const img = document.createElement("img");
    img.alt = slot.textContent || "";
    img.dataset.picture = path;
    slot.replaceWith(img);
  }
  return pictures;
}

async function print(page: HTMLElement, title: string, pictures: Pictures) {
  const urls = Object.fromEntries(
    Object.entries(pictures).map(([path, file]) => [
      path,
      URL.createObjectURL(file),
    ]),
  );
  const style = document.createElement("style");
  // Inject isolation only in the running app. The downloaded HTML remains
  // self-contained and never hides neighbouring content if reused.
  style.textContent =
    printStyles +
    `
  @media print {
    body > :not(.documentPage){display:none!important}
    :root,body{background:white;margin:0;padding:0}
    .documentPage h2 {display:block}
    .documentPage a {white-space:normal}
  }`;
  const old = document.title;
  try {
    await Promise.all(
      Array.from(page.querySelectorAll("img"), (img) => {
        img.src = urls[img.dataset.picture!];
        return img.decode();
      }),
    );
    document.title = title;
    document.head.append(style);
    document.body.append(page);
    window.print();
  } finally {
    page.remove();
    style.remove();
    document.title = old;
    Object.values(urls).forEach((src) => URL.revokeObjectURL(src));
  }
}

export async function exportDocument(
  format: string,
  name: string,
  md: string,
  local?: Pictures,
  url?: string,
  language?: string,
) {
  const title = safeTitle(name);
  const page = render(md);
  page.className = "documentPage";
  if (format === "txt")
    return downloadBlob(
      title + ".txt",
      new Blob([plain(page) + "\n"], { type: "text/plain;charset=utf-8" }),
    );
  const pictures = await materialize(page, local, url);
  if (format === "pdf" || format === "html") preparePrint(page);
  if (format === "pdf") return print(page, title, pictures);
  if (format === "docx")
    return downloadBlob(title + ".docx", await wordFile(page, pictures));
  if (format !== "html") throw Error("format");
  const doc = document.implementation.createHTMLDocument(title);
  doc.documentElement.lang = language || "en";
  doc.head.insertAdjacentHTML(
    "afterbegin",
    `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`,
  );
  const css = doc.createElement("style");
  css.textContent = printStyles;
  doc.head.append(css);
  doc.body.append(page);
  const encoded: Record<string, string> = {};
  for (const img of page.querySelectorAll("img")) {
    const path = img.dataset.picture!;
    img.src = encoded[path] ??= await inlineData(pictures[path]);
    delete img.dataset.picture;
  }
  downloadBlob(
    title + ".html",
    new Blob(["<!doctype html>\n", doc.documentElement.outerHTML], {
      type: "text/html;charset=utf-8",
    }),
  );
}
