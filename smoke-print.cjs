// Exercise the actual print tree without opening a printer dialog.
// Run after npm ci with Chrome and a Python interpreter with PyMuPDF.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { chromium } = require("playwright-core");
const { buildSync } = require("esbuild");
const { readFileSync, writeFileSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

function table(columns, rows) {
  const row = (fn) =>
    "|" + Array.from({ length: columns }, (_, i) => fn(i)).join("|") + "|";
  return [
    row((i) => "Field" + i),
    row(() => "---"),
    ...Array.from({ length: rows }, (_, n) =>
      row((i) => "V" + (1000 + columns * n + i)),
    ),
  ].join("\n");
}
function matrix() {
  const fields = Array.from({ length: 23 }, (_, i) => i);
  const rows = [
    fields.map((i) => (i ? "C" + i : "Place")),
    fields.map(() => "---"),
    ...Array.from({ length: 71 }, (_, r) =>
      fields.map((i) =>
        i === 0 ? "Zone" + r : i === 8 ? "" : String(10000 + r * 100 + i),
      ),
    ),
  ];
  return rows.map((row) => "|" + row.join("|") + "|").join("\n");
}
const lineBlock = (n) =>
  Array.from({ length: n }, (_, i) => "Line " + (i + 1)).join("  \n");
const cases = {
  wide: table(48, 4),
  matrix: matrix(),
  long: table(5, 117),
  chart:
    lineBlock(32) +
    "\n\nQuarterly totals  \n**100**  \n75  \n50  \n25\n\n45  \n36  \n19  \nNorth  \nSouth  \nWest",
  flow: lineBlock(37) + "\n\nCollect  \n↓  \nOrganize  \n↓  \nExport",
};
const check = String.raw`
import sys,re,pymupdf as pdf
name=sys.argv[1]
doc=pdf.open(sys.argv[2])
texts=[p.get_text() for p in doc]
assert not any("EditorOnly" in s for s in texts)
for p in doc:
    for x,y,r,b,*_ in p.get_text("words"):
        assert x>=10 and r<=p.rect.width-10 and y>=10 and b<=p.rect.height-10, (name, p.number,x,y,r,b)
if name=="matrix":
    values=re.findall(r"Zone\d+|\b\d{5}\b","\n".join(texts))
    expected=[]
    for start,end in [(1,8),(8,15),(15,23)]:
        for row in range(71):
            expected.append("Zone"+str(row))
            expected.extend(str(10000+row*100+i) for i in range(start,end) if i!=8)
    assert values==expected,(len(values),len(expected),values[:14],values[-14:])
    assert all("Place" in text and "Zone" in text for text in texts)
    assert len(doc)<10
elif name in ("wide","long"):
    n=192 if name=="wide" else 585
    matches=re.findall(r"V\d{4}", "\n".join(texts))
    assert matches==["V"+str(1000+i) for i in range(n)], (name,len(matches),matches[:12],matches[-12:])
    if name=="long":
        assert len(doc)>2
        assert all("Field0" in t and "Field4" in t and "V" in t for t in texts)
        assert all(len(re.findall(r"V\d{4}",t))%5==0 for t in texts)
    else:
        assert all(len(re.findall(r"V\d{4}",t))%48==0 for t in texts)
        assert all("Field"+str(i) in "\n".join(texts) for i in range(48))
else:
    markers=("Quarterly totals","100","75","45","36","North","South","West") if name=="chart" else ("Collect","Organize","Export")
    assert any(all(m in text for m in markers) for text in texts), (name,[s[-80:] for s in texts])
    assert "\n".join(texts).count("Line ")==(32 if name=="chart" else 37)
print(name,len(doc),"pages verified")
`;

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
  const b = await chromium.launch({ channel: "chrome" });
  const temp = mkdtempSync(path.join(tmpdir(), "documind-print-"));
  let failures = 0;
  try {
    for (const [name, md] of Object.entries(cases)) {
      const page = await b.newPage();
      await page.setContent("<title>Editor</title><div>EditorOnly</div>");
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.evaluate(async (md) => {
        window.print = () => {
          window.snapshot = {
            root: document.querySelector("body > .documentPage"),
            style: document.head.querySelector("style:last-of-type"),
          };
        };
        await dm.exportDocument("pdf", "test", md);
      }, md);
      assert.equal(await page.title(), "Editor");
      assert.equal(await page.locator(".documentPage,style").count(), 0);
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.evaluate((md) => dm.exportDocument("html", "test", md), md),
      ]);
      const html = readFileSync(await download.path(), "utf8");
      await page.evaluate(
        ({ html, name }) => {
          const { root, style } = snapshot;
          const page = new DOMParser()
            .parseFromString(html, "text/html")
            .querySelector(".documentPage");
          if (name === "matrix") {
            const groups = [...root.querySelectorAll("table.columnGroup")];
            const original = page.querySelector("table");
            if (
              groups.length !== 3 ||
              page.querySelectorAll("table").length !== 1 ||
              original.rows.length !== 72
            )
              throw Error("Missing table");
            for (let i = 0; i < original.rows.length; i++) {
              const row = [...original.rows[i].cells];
              let column = 1;
              for (const part of groups) {
                const cells = [...part.rows[i].cells];
                if (cells[0].textContent !== row[0].textContent)
                  throw Error("Row label changed");
                for (const cell of cells.slice(1)) {
                  if (
                    cell.textContent !== row[column].textContent ||
                    (!i && cell.dataset.column !== String(column + 1))
                  )
                    throw Error("Column shifted");
                  column++;
                }
              }
              if (column !== 23) throw Error("Column count");
            }
          } else if (root.innerHTML !== page.innerHTML)
            throw Error("HTML and print content differ");
          document.head.append(style);
          document.body.append(root);
        },
        { html, name },
      );
      for (const format of ["A4", "Letter"]) {
        const pdf = await page.pdf({
          format,
          printBackground: true,
          margin: { top: "14mm", right: "14mm", bottom: "14mm", left: "14mm" },
        });
        // A synchronous pipe can stall waiting for EOF on macOS.
        const file = path.join(
          process.env.DM_PRINT_OUT || temp,
          name + "-" + format + ".pdf",
        );
        writeFileSync(file, pdf);
        const test = spawnSync(
          process.env.DOCUMIND_PYTHON || "python3",
          ["-c", check, name, file],
          { timeout: 30000, stdio: ["ignore", "pipe", "pipe"] },
        );
        if (test.status !== 0) {
          console.error(name, format, test.error || String(test.stderr));
          failures++;
        } else console.log(format, String(test.stdout).trim());
      }
      await page.close();
    }
    const page = await b.newPage();
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const source = matrix().split("\n").slice(0, 11).join("\n");
    for (const input of [
      source.replace("Zone1", "ZONE0"),
      source.replace("Zone1", ""),
      source.replace("Zone1", "USD 105"),
      source.replace("10001", "[Link](https://example.invalid)"),
      source.replace("10001", "![original](assets/1.png)"),
      source.replace("10001", "two<br>lines"),
      source.replace("10001", "a long paragraph"),
      source.replace("|C2|", "||"),
    ]) {
      const result = await page.evaluate(async (md) => {
        let classes;
        window.print = () => {
          classes = document.querySelector(".documentPage table").className;
        };
        await dm.exportDocument("pdf", "test", md);
        return classes;
      }, input);
      assert.equal(result, "wideRecords");
    }
    await page.close();
    assert.equal(failures, 0);
  } finally {
    rmSync(temp, { recursive: true, force: true });
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
