// Package just the editor for opening directly from disk, without a server.
import { build } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
const result = await build({
  build: {
    write: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: "notes.tsx",
      output: { format: "iife", inlineDynamicImports: true },
    },
  },
});
const js = result.output.find((f) => f.type === "chunk").code;
const css = result.output.find((f) => f.fileName.endsWith(".css")).source;
const logo = await readFile("public/logo.svg", "base64");
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>DocuMind Notes</title><style>${css}</style></head><body>
<div id="root"></div><script>${js.replace("@@LOGO@@", "data:image/svg+xml;base64," + logo).replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
await mkdir("release", { recursive: true });
await writeFile("release/DocuMind-Notes.html", page);
