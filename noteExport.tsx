import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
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

// Render a fresh document rather than serializing the live editor. Only the
// user's Markdown belongs in exports, never OCR buttons, history or draft UI.
function render(md: string) {
  const mount = document.createElement("div");
  const root = createRoot(mount);
  try {
    flushSync(() =>
      root.render(
        <Markdown
          remarkPlugins={[gfm]}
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
    // React Markdown emits raw HTML as escaped top-level text. Preserve it
    // when exporting by blocks, without ever interpreting it as markup.
    const page = mount.cloneNode(true) as HTMLDivElement;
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
    case "TR":
      return Array.from(node.children, plain).join("\t");
    case "UL":
    case "OL":
      return Array.from(node.children, (li, i) => {
        const marker =
          node instanceof HTMLOListElement
            ? node.start + i + ". "
            : li.classList.contains("task-list-item")
              ? ""
              : "• ";
        return marker + plain(li).trim().replace(/\n/g, "\n  ");
      }).join("\n");
    case "DIV":
      return Array.from(node.children, plain).join("\n\n");
    default:
      return content();
  }
}

const printStyles = `
.documentPage {font: 16px/1.65 system-ui,sans-serif;color:#212631;overflow-wrap:anywhere;max-width:50em;margin:auto;padding:1.5em}
.documentPage :is(h1,h2,h3,h4,h5,h6) {break-after:avoid;line-height:1.28;font-weight:700;margin:1.25em 0 .5em}
.documentPage h1 {font-size:2em}
.documentPage > :first-child {margin-top:0}
.documentPage .task-list-item {list-style:none}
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
@media print {
  .documentPage {font-size:11pt;padding:0;max-width:none}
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
      if (!blob) continue;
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
    body{background:white;margin:0;padding:0}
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
