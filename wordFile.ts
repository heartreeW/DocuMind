import { strToU8, zipSync } from "fflate";
import { maxPayload, type Pictures } from "./portable";

const prefix = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const rel =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const drawing = "http://schemas.openxmlformats.org/drawingml/2006";
const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const relationships = (body: string) =>
  prefix +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  body +
  "</Relationships>";
const xml = (s: string) =>
  s
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

async function raster(blob: Blob) {
  const img = new Image();
  img.src = URL.createObjectURL(blob);
  try {
    await img.decode();
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h || w * h > 40_000_000) throw Error("image size");
    if (!["image/png", "image/jpeg"].includes(blob.type)) {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")!.drawImage(img, 0, 0);
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(Error("image"))),
          "image/png",
        ),
      );
    }
    return { w, h, blob };
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

function run(value: string, style = "") {
  if (!value) return "";
  const text = xml(value)
    .replace(/\n/g, '</w:t><w:br/><w:t xml:space="preserve">')
    .replace(/\t/g, '</w:t><w:tab/><w:t xml:space="preserve">');
  return `<w:r><w:rPr>${style}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
}

export async function wordFile(page: HTMLElement, pictures: Pictures) {
  const files: Record<string, Uint8Array> = {};
  const media: Record<string, { id: number; w: number; h: number }> = {};
  let refs = `<Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/>`,
    bytes = 0,
    id = 0,
    nextDrawing = 0;
  for (const [path, source] of Object.entries(pictures)) {
    const { w, h, blob } = await raster(source);
    bytes += blob.size;
    if (bytes > maxPayload) throw Error("size");
    media[path] = { id: ++id, w, h };
    const file = "media/" + id + (blob.type === "image/png" ? ".png" : ".jpg");
    files["word/" + file] = new Uint8Array(await blob.arrayBuffer());
    refs += `<Relationship Id="rId${id}" Type="${rel}/image" Target="${file}"/>`;
  }
  function picture(img: HTMLImageElement) {
    const { id, w, h } = media[img.dataset.picture!];
    const count = img.closest("tr")?.cells.length || 1;
    const scale = 9525 * Math.min(1, 560 / count / w, 820 / h);
    const size = `cx="${Math.max(1, Math.round(w * scale))}" cy="${Math.max(1, Math.round(h * scale))}"`;
    return `<w:r><w:drawing><wp:inline><wp:extent ${size}/><wp:docPr id="${++nextDrawing}" name="Image ${nextDrawing}" descr="${xml(img.alt)}"/>
    <a:graphic><a:graphicData uri="${drawing}/picture"><pic:pic>
    <pic:nvPicPr><pic:cNvPr id="0" name="Image ${nextDrawing}"/><pic:cNvPicPr/></pic:nvPicPr>
    <pic:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
    <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
    </pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
  function inline(node: Node, style = ""): string {
    if (!(node instanceof HTMLElement))
      return run(node.textContent || "", style);
    if (node instanceof HTMLImageElement) return picture(node);
    if (node.tagName === "BR") return "<w:r><w:br/></w:r>";
    if (node.tagName === "STRONG" && !style.includes("<w:b/>"))
      style += "<w:b/>";
    if (node.tagName === "EM") style += "<w:i/>";
    if (node.tagName === "DEL") style += "<w:strike/>";
    const body = Array.from(node.childNodes, (n) => inline(n, style)).join("");
    const href = node.getAttribute("href");
    return href && !href.startsWith("#") && href !== node.textContent
      ? body + run(" (" + href + ")")
      : body;
  }
  function table(el: HTMLTableElement) {
    const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((edge) => `<w:${edge} w:val="single" w:sz="5" w:color="B9C6D8"/>`)
      .join("");
    const columns = el.rows[0].cells.length;
    const margins = ["top", "left", "bottom", "right"]
      .map((edge) => `<w:${edge} w:w="90" w:type="dxa"/>`)
      .join("");
    const grid = '<w:gridCol w:w="' + Math.floor(9000 / columns) + '"/>';
    const rows = Array.from(el.rows, (row, i) => {
      const cells = Array.from(row.cells, (cell) => {
        const align = cell.style.textAlign;
        const jc = ["left", "center", "right"].includes(align)
          ? `<w:jc w:val="${align}"/>`
          : "";
        return (
          "<w:tc><w:tcPr>" +
          (i ? "" : '<w:shd w:fill="EDF2FA"/>') +
          "</w:tcPr><w:p><w:pPr>" +
          jc +
          "</w:pPr>" +
          inline(cell, i ? "" : "<w:b/>") +
          "</w:p></w:tc>"
        );
      }).join("");
      return (
        "<w:tr>" +
        (i ? "" : "<w:trPr><w:tblHeader/></w:trPr>") +
        cells +
        "</w:tr>"
      );
    }).join("");
    return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar>${margins}</w:tblCellMar></w:tblPr><w:tblGrid>${grid.repeat(columns)}</w:tblGrid>${rows}</w:tbl><w:p/>`;
  }
  function block(el: Element, depth = 0): string {
    if (el instanceof HTMLTableElement) return table(el);
    if (["DIV", "SECTION", "BLOCKQUOTE"].includes(el.tagName)) {
      const indent = depth + Number(el.tagName === "BLOCKQUOTE");
      return Array.from(el.childNodes, (n) => {
        if (n instanceof Element) return block(n, indent);
        // Escaped HTML in a quote can be a direct text child. Keep it as
        // literal text while ignoring the renderer's whitespace separators.
        if (!(n instanceof Text) || !n.data.trim()) return "";
        const p = document.createElement("p");
        p.textContent = n.data.replace(/^\n|\n$/g, "");
        return block(p, indent);
      }).join("");
    }
    if (["UL", "OL"].includes(el.tagName))
      return Array.from(el.children, (li, i) => {
        const marker =
          el instanceof HTMLOListElement
            ? el.start + i + ". "
            : li.classList.contains("task-list-item")
              ? ""
              : "• ";
        let content = run(marker),
          result = "";
        const flush = () => {
          if (content)
            result += `<w:p><w:pPr><w:spacing w:after="70"/><w:ind w:left="${(depth + 1) * 420}" w:hanging="300"/></w:pPr>${content}</w:p>`;
          content = "";
        };
        for (const n of li.childNodes) {
          if (
            n instanceof HTMLElement &&
            ["OL", "UL", "TABLE", "BLOCKQUOTE"].includes(n.tagName)
          ) {
            flush();
            result += block(n, depth + 1);
          } else if (n.nodeType === Node.TEXT_NODE) {
            // Keep spaces between formatted words. Strip only the synthetic
            // line endings surrounding nested lists in the rendered tree.
            content += run((n.textContent || "").replace(/^\n|\n$/g, ""));
          } else {
            content += inline(n);
            if (n instanceof HTMLParagraphElement) flush();
          }
        }
        flush();
        return result;
      }).join("");
    const level = /^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0;

    const indent = depth ? `<w:ind w:left="${depth * 420}"/>` : "";
    const head = level ? `<w:pStyle w:val="Heading${level}"/>` : "";
    return `<w:p><w:pPr>${head}<w:spacing w:after="140"/>${indent}</w:pPr>${el.tagName === "HR" ? run("────") : inline(el)}</w:p>`;
  }
  const headings = Array.from(
    { length: 6 },
    (_, i) => `<w:style w:type="paragraph" w:styleId="Heading${i + 1}">
    <w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="180"/><w:outlineLvl w:val="${i}"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="${40 - i * 4}"/></w:rPr></w:style>`,
  ).join("");
  files["word/styles.xml"] = strToU8(
    prefix +
      `<w:styles xmlns:w="${word}">
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="22"/></w:rPr></w:style>
    ${headings}</w:styles>`,
  );
  files["[Content_Types].xml"] = strToU8(
    prefix +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Default Extension="png" ContentType="image/png"/>
    <Default Extension="jpg" ContentType="image/jpeg"/>
    <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`,
  );
  files["_rels/.rels"] = strToU8(
    relationships(
      `<Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/>`,
    ),
  );
  files["word/_rels/document.xml.rels"] = strToU8(relationships(refs));
  files["word/document.xml"] = strToU8(
    prefix +
      `<w:document xmlns:w="${word}" xmlns:r="${rel}" xmlns:wp="${drawing}/wordprocessingDrawing" xmlns:a="${drawing}/main" xmlns:pic="${drawing}/picture"><w:body>${block(page)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  const file = zipSync(files, { level: 1 });
  return new Blob([file.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}
