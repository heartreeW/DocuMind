import { useLayoutEffect, useRef, useState } from "react";
import { ChevronRight, FileText, LoaderCircle, X } from "lucide-react";
import { openNoteBundle, readTextNote, type BundleItem } from "./portable";
import type { Note } from "./drafts";

export const acceptsNote = (f: File) =>
  /\.(md|markdown|txt|zip)$/i.test(f.name);

function reason(error: unknown, zip: boolean) {
  if (
    error instanceof Error &&
    [
      "bundleBackup",
      "bundleFailed",
      "bundleMissing",
      "bundleLimit",
      "bundleArchiveLimit",
      "textLimit",
    ].includes(error.message)
  )
    return error.message;
  return zip ? "badBundle" : "textLimit";
}

export function useNoteOpen(
  t: (key: string) => string,
  open: (note: Note) => void,
  fail: (key: string) => void,
) {
  const modal = useRef<HTMLDialogElement>(null);
  const session = useRef<AbortController | null>(null);
  const [items, list] = useState<BundleItem[]>([]);
  const [reading, busy] = useState(false);
  const [error, warn] = useState("");
  const active = reading || !!items.length;
  useLayoutEffect(() => {
    if (!active) return;
    const node = modal.current!;
    node.showModal();
    return () => {
      session.current?.abort();
      node.close();
    };
  }, [active]);

  function dismiss() {
    session.current?.abort();
    list([]);
    warn("");
    busy(false);
  }
  async function load(source: File | BundleItem) {
    session.current?.abort();
    const id = new AbortController();
    session.current = id;
    busy(true);
    warn("");
    fail("");
    try {
      let note: Note;
      if ("open" in source) note = await source.open(id.signal);
      else if (/\.zip$/i.test(source.name)) {
        const choices = await openNoteBundle(source, id.signal);
        if (id.signal.aborted) return;
        if (choices.length > 1) {
          list(choices);
          return;
        }
        note = await choices[0].open(id.signal);
      } else note = await readTextNote(source);
      if (id.signal.aborted) return;
      dismiss();
      open(note);
    } catch (e) {
      if (id.signal.aborted) return;
      if ("open" in source) warn(reason(e, true));
      else fail(reason(e, /\.zip$/i.test(source.name)));
    } finally {
      if (!id.signal.aborted) busy(false);
    }
  }
  function choose(files: FileList) {
    if (active || !files.length) return;
    if (files.length !== 1 || !acceptsNote(files[0])) return fail("oneText");
    void load(files[0]);
  }
  const label = t(items.length ? "bundleChoose" : "正在处理…");
  const dialog = active && (
    <dialog
      ref={modal}
      className="bundlePicker"
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="bundleHead">
        <h2>{label}</h2>
        {reading && <LoaderCircle className="animate-spin" aria-hidden />}
        <button aria-label={t("dismiss")} onClick={dismiss}>
          <X />
        </button>
      </div>
      {error && <div role="alert">{t(error)}</div>}
      {!!items.length && (
        <ol aria-busy={reading}>
          {items.map((item, i) => (
            <li key={i}>
              <button
                disabled={reading || !!item.unavailable}
                onClick={() => void load(item)}
              >
                <FileText aria-hidden />
                <span>
                  {i + 1}. <bdi>{item.name}</bdi>
                  {item.unavailable && <small>{t(item.unavailable)}</small>}
                </span>
                {!item.unavailable && <ChevronRight aria-hidden />}
              </button>
            </li>
          ))}
        </ol>
      )}
    </dialog>
  );
  return { choose, dialog, reading };
}
