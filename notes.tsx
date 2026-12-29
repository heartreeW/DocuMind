import { DraftShelf } from "./drafts";
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Plus, FolderOpen } from "lucide-react";
import { Writer, readTextNote, type Note } from "./quick";
import { locales, names, translate } from "./i18n";
import "./style.css";

const empty = { name: "", text: "" };
function Notes() {
  const [lang, language] = useState(() => {
    try {
      const saved = locales.indexOf(
        localStorage.getItem("documind.notes.lang") || "en",
      );
      return saved < 0 ? 1 : saved;
    } catch {
      return 1;
    }
  });
  const [doc, load] = useState<{ note: Note; id: number }>({
    note: empty,
    id: 0,
  });
  const [error, fail] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const t = translate(lang);
  useEffect(() => {
    document.documentElement.lang = locales[lang];
    try {
      localStorage.setItem("documind.notes.lang", locales[lang]);
    } catch {
      /* Standalone notes can still be downloaded. */
    }
    document.title = "DocuMind · " + t("writeNow");
  }, [lang]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  function swap(note: Note) {
    if (dirty.current && !confirm(t("discard"))) return;
    dirty.current = false;
    fail("");
    load((prev) => ({ note, id: prev.id + 1 }));
  }
  async function open(files: FileList) {
    if (files.length !== 1 || !/\.(md|txt|markdown|zip)$/i.test(files[0].name))
      return fail("oneText");
    const file = files[0];
    try {
      swap(await readTextNote(file));
    } catch {
      fail(/\.zip$/i.test(file.name) ? "badBundle" : "textLimit");
    }
  }
  return (
    <div
      className="offlinePad"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        open(e.dataTransfer.files);
      }}
    >
      <header>
        <div className="wrap row">
          <div className="brand">
            <img src="@@LOGO@@" width="37" height="37" alt="" />
            DocuMind
          </div>
          <select
            aria-label="Language"
            className="language"
            value={lang}
            onChange={(e) => language(Number(e.target.value))}
          >
            {[1, 0, 6, 2, 3, 4, 5].map((i) => (
              <option key={i} value={i}>
                {names[i]}
              </option>
            ))}
          </select>
        </div>
      </header>
      <main className="wrap">
        <div className="row intro">
          <div>
            <h1>{t("writeNow")}</h1>
            <p>{t("writerHint")}</p>
          </div>
          <input
            type="file"
            hidden
            ref={picker}
            accept=".md,.markdown,.txt,.zip"
            onChange={(e) => {
              if (e.target.files?.length) open(e.target.files);
              e.target.value = "";
            }}
          />
          <button className="small" onClick={() => swap(empty)}>
            <Plus />
            {t("newNote")}
          </button>
          <button className="small" onClick={() => picker.current?.click()}>
            <FolderOpen />
            {t("openText")}
          </button>
        </div>
        <DraftShelf t={t} open={swap} />
        {error && (
          <div role="alert" onClick={() => fail("")}>
            {t(error)}
          </div>
        )}
        <Writer
          openCopy={swap}
          key={doc.id}
          note={doc.note}
          setDirty={(v) => {
            dirty.current = v;
          }}
          t={t}
        />
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Notes />);
