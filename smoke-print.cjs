// Exercise the actual print tree without opening a printer dialog.
// Run after npm ci with Chrome and a Python interpreter with PyMuPDF.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { chromium } = require("playwright-core");
const { buildSync } = require("esbuild");
const { readFileSync, writeFileSync } = require("node:fs");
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
const lineBlock = (n) =>
  Array.from({ length: n }, (_, i) => "Line " + (i + 1)).join("  \n");
const cases = {
  wide: table(48, 4),
  long: table(5, 117),
  chart:
    lineBlock(32) +
    "\n\nQuarterly totals  \n**100**  \n75  \n50  \n25\n\n45  \n36  \n19  \nNorth  \nSouth  \nWest",
  flow: lineBlock(37) + "\n\nCollect  \n↓  \nOrganize  \n↓  \nExport",
};
const check = String.raw`
import sys,re,pymupdf as pdf
name=sys.argv[1]
doc=pdf.open(stream=sys.stdin.buffer.read(),filetype="pdf")
texts=[p.get_text() for p in doc]
assert not any("EditorOnly" in s for s in texts)
for p in doc:
    for x,y,r,b,*_ in p.get_text("words"):
        assert x>=10 and r<=p.rect.width-10 and y>=10 and b<=p.rect.height-10, (name, p.number,x,y,r,b)
if name in ("wide","long"):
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
      await page.evaluate((html) => {
        const { root, style } = snapshot;
        const page = new DOMParser()
          .parseFromString(html, "text/html")
          .querySelector(".documentPage");
        if (root.innerHTML !== page.innerHTML)
          throw Error("HTML and print content differ");
        document.head.append(style);
        document.body.append(root);
      }, html);
      for (const format of ["A4", "Letter"]) {
        const pdf = await page.pdf({
          format,
          printBackground: true,
          margin: { top: "14mm", right: "14mm", bottom: "14mm", left: "14mm" },
        });
        if (process.env.DM_PRINT_OUT)
          writeFileSync(
            path.join(process.env.DM_PRINT_OUT, name + "-" + format + ".pdf"),
            pdf,
          );
        const test = spawnSync(
          process.env.DOCUMIND_PYTHON || "python3",
          ["-c", check, name],
          { input: pdf },
        );
        if (test.status !== 0) {
          console.error(name, format, test.error || String(test.stderr));
          failures++;
        } else console.log(format, String(test.stdout).trim());
      }
      await page.close();
    }
    assert.equal(failures, 0);
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
