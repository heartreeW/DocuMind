// NODE_PATH must contain playwright-core. No server or writable dist needed.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require("playwright-core");
const { buildSync } = require("esbuild");
const { unzipSync } = require("fflate");

const md = [
  "| Area | Code | Note | Icon |",
  "| :--- | ---: | :---: | --- |",
  "|  | A\\|B | first<br>next | ![印章](assets/1.png) |",
  '| 001 | `A\\|B` | **"yes"<BR />no** |  |',
  "| 002 | C:\\\\Temp | `<br>` | ![](./assets/1.png) |",
  "| 003 | 12.3400 | <br title='not a break'> | ![](assets/2.png) |",
  "|   |  |  |  |",
  "| x | y | z | w | 998.73 |",
  "",
  "3. first  ",
  "   second",
  "   - [ ] hello",
  "   - [x] *world*",
  "4. next",
  "",
  "   | A | B | C |",
  "   |---|---|---|",
  "   |  | 001 | |",
  "",
  "> <aside>Important</aside>",
  ">",
  "> A  ",
  "> B",
  "",
  "![online](https://example.invalid/tracker)",
].join("\n");

const expected = [
  [
    ["Area", "Code", "Note", "Icon", ""],
    ["", "A|B", "first\nnext", "印章", ""],
    ["001", "A|B", '"yes"\nno', "", ""],
    ["002", "C:\\Temp", "<br>", "", ""],
    ["003", "12.3400", "<br title='not a break'>", "assets/2.png", ""],
    ["", "", "", "", ""],
    ["x", "y", "z", "w", "998.73"],
  ],
  [
    ["A", "B", "C"],
    ["", "001", ""],
  ],
];

// Read cell contents in order, treating real breaks and image descriptions
// like a reader would. Formatting whitespace from serialized XML is ignored.
function inspect({ source, word }) {
  const doc = new DOMParser().parseFromString(
    source,
    word ? "application/xml" : "text/html",
  );
  if (doc.querySelector("parsererror")) throw Error("Invalid document XML");
  function read(node) {
    if (node.nodeType === Node.TEXT_NODE)
      return !word || node.parentNode.localName === "t" ? node.data : "";
    if (node.localName === "br") return "\n";
    if (node.localName === "img") return node.alt;
    if (node.localName === "docPr") return node.getAttribute("descr");
    return Array.from(node.childNodes, read).join("");
  }
  function all(el, tag, wtag) {
    return Array.from(el.getElementsByTagName(word ? "w:" + wtag : tag));
  }
  const tables = all(doc, "table", "tbl").map((table) =>
    all(table, "tr", "tr").map((row) =>
      Array.from(word ? row.getElementsByTagName("w:tc") : row.cells, read),
    ),
  );
  const text = read(doc);
  return {
    tables,
    captions: all(doc, "p", "p").map(read),
    pictures: all(doc, "img", "drawing").length,
    breaks: all(doc, "br", "br").length,
    tasks: text.includes("☑ world") && text.includes("☐ hello"),
    unsafe: !!doc.querySelector("aside,script,br[title]"),
  };
}

(async () => {
  const bundle = buildSync({
    entryPoints: ["noteExport.tsx"],
    jsx: "automatic",
    write: false,
    bundle: true,
    format: "iife",
    globalName: "dm",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const external = [];
    await page.route(/^https?:/, (route) => {
      external.push(route.request().url());
      return route.abort();
    });
    page.setDefaultTimeout(8000);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const png = await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 20;
      canvas.height = 10;
      canvas.getContext("2d").fillRect(1, 1, 8, 5);
      window.picture = await new Promise((resolve) => canvas.toBlob(resolve));
      return canvas.toDataURL();
    });
    async function save(format) {
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.evaluate(
          ([format, md]) =>
            dm.exportDocument(format, "sample", md, { "assets/1.png": picture }),
          [format, md],
        ),
      ]);
      assert.equal(file.suggestedFilename(), "sample." + format);
      return readFileSync(await file.path());
    }
    const txt = (await save("txt")).toString();
    const html = (await save("html")).toString();
    const parts = unzipSync(await save("docx"));
    const xml = Buffer.from(parts["word/document.xml"]).toString();
    const results = [
      await page.evaluate(inspect, { source: html, word: false }),
      await page.evaluate(inspect, { source: xml, word: true }),
    ];
    const expectedText = [
      "Area\tCode\tNote\tIcon\t",
      '\tA|B\t"first\nnext"\t印章\t',
      '001\tA|B\t"""yes""\nno"\t\t',
      "002\tC:\\Temp\t<br>\tassets/1.png\t",
      "003\t12.3400\t<br title='not a break'>\tassets/2.png\t",
      "\t\t\t\t",
      "x\ty\tz\tw\t998.73",
      "",
      "3. first",
      "  second",
      "  ☐ hello",
      "  ☑ world",
      "4. next",
      "  A\tB\tC",
      "  \t001\t",
      "",
      "<aside>Important</aside>",
      "A",
      "B",
      "",
      "online",
      "",
    ].join("\n");
    assert.equal(txt, expectedText);
    for (const [i, result] of results.entries()) {
      assert.deepEqual(result.tables, expected, i ? "Word" : "HTML");
      assert.equal(result.pictures, 2);
      assert.equal(result.breaks, 4);
      assert(result.tasks && !result.unsafe);
      assert(result.captions.includes("A\nB"));
      assert(result.captions.includes(i ? "3. first\nsecond" : "first\nsecond"));
    }
    assert(xml.includes("&lt;aside&gt;Important&lt;/aside&gt;"));
    assert(html.includes("&lt;aside&gt;Important&lt;/aside&gt;"));
    assert(html.includes('<ol start="3">'));
    assert(html.includes("text-align: right"));
    assert(xml.includes('<w:jc w:val="right"/>'));
    assert.equal(html.split(png).length, 3);
    assert.deepEqual(
      Buffer.from(parts["word/media/1.png"]),
      Buffer.from(png.split(",")[1], "base64"),
    );
    assert.equal(xml.split('r:embed="rId1"').length, 3);
    // A single extremely wide row must fail explicitly, not yield a
    // successful but empty download or a partially truncated table.
    await assert.rejects(
      page.evaluate(() => {
        const manyRows = "|A|B|\n|---|---|\n" + "|1|2|\n".repeat(400);
        return dm.exportDocument("txt", "wide", manyRows + "|x".repeat(300) + "|");
      }),
      /size/,
    );
    assert.deepEqual(external, []);
    console.log(
      "TXT, HTML and Word table downloads preserved fields, images, lists and line breaks.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
