import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Occurrence } from "./proofread";

const filters = ["all", "待核对", "proofNumbers", "proofReviewed"] as const;
type Filter = (typeof filters)[number];
const size = 20;

export function numberCheck(item: Occurrence) {
  return (
    ["ambiguousCode", "ambiguousNumber", "letterOrOne"].includes(item.reason) ||
    /\p{Nd}/u.test(item.text) ||
    /\p{Nd}/u.test(item.suggestion || "")
  );
}

function snippet(item: Occurrence, text: string) {
  const left = text
    .slice(Math.max(0, item.at - 32), item.at)
    .split("\n")
    .pop()!;
  const end = item.at + item.text.length;
  const right = text.slice(end, end + 32).split("\n")[0];
  return {
    left: left.replace(/^[\uDC00-\uDFFF]/, ""),
    right: right.replace(/[\uD800-\uDBFF]$/, ""),
  };
}

export function matchingChecks(
  items: Occurrence[],
  values: Map<number, string>,
  text: string,
  filter: Filter,
  query: string,
) {
  const key = query.trim().toLowerCase();
  const result: number[] = [];
  items.forEach((item, i) => {
    const reviewed = values.has(item.at);
    if (filter === "proofReviewed" && !reviewed) return;
    if (filter === "待核对" && reviewed) return;
    if (filter === "proofNumbers" && (reviewed || !numberCheck(item))) return;
    if (key) {
      const { left, right } = snippet(item, text);
      if (
        ![
          item.source,
          item.path,
          left + item.text + right,
          values.get(item.at),
        ].some((s) => s?.toLowerCase().includes(key))
      )
        return;
    }
    result.push(i);
  });
  return result;
}

export default function ProofIndex({
  t,
  text,
  items,
  values,
  active,
  close,
  select,
}: {
  t: (key: string) => string;
  text: string;
  items: Occurrence[];
  values: Map<number, string>;
  active: number;
  close: () => void;
  select: (index: number) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [query, search] = useState("");
  const [filter, choose] = useState<Filter>("all");
  const [page, move] = useState(Math.floor(active / size));
  const matches = useMemo(
    () => matchingChecks(items, values, text, filter, query),
    [items, values, text, filter, query],
  );
  const pages = Math.ceil(matches.length / size);
  const start = size * page;

  useLayoutEffect(() => {
    const node = modal.current!;
    node.showModal();
    node.querySelector("input")?.focus();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    const current = list.current?.querySelector("[aria-current]");
    if (current && !query) current.scrollIntoView({ block: "nearest" });
    else if (list.current) list.current.scrollTop = 0;
  }, [query, filter, page]);

  return (
    <dialog
      className="proofIndex"
      aria-label={t("proofIndex")}
      ref={modal}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="proofIndexHead">
        <h2>{t("proofIndex")}</h2>
        <button aria-label={t("dismiss")} onClick={close}>
          <X />
        </button>
      </div>
      <input
        type="search"
        value={query}
        aria-label={t("proofSearch")}
        placeholder={t("proofSearch")}
        onChange={(e) => {
          search(e.target.value);
          move(0);
        }}
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            !e.nativeEvent.isComposing &&
            matches.length
          ) {
            e.preventDefault();
            select(matches[start]);
          }
        }}
      />
      <div className="proofTabs">
        {filters.map((key) => (
          <button
            key={key}
            aria-pressed={filter === key}
            onClick={() => {
              choose(key);
              move(0);
            }}
          >
            {t(key)}
          </button>
        ))}
      </div>
      <ol ref={list}>
        {matches.slice(start, start + size).map((i) => {
          const item = items[i];
          const current = values.get(item.at);
          const { left, right } = snippet(item, text);
          return (
            <li key={item.at}>
              <button
                aria-current={active === i || undefined}
                onClick={() => select(i)}
              >
                <small>
                  <bdi>
                    #{i + 1} · {item.source || item.path}
                  </bdi>
                  {item.alt && <span>{t("proofAlt")}</span>}
                  <span>
                    {t(
                      current === undefined
                        ? "待核对"
                        : current === item.text
                          ? "proofKept"
                          : current === ""
                            ? "proofRemoved"
                            : "proofChanged",
                    )}
                  </span>
                </small>
                <span dir="auto">
                  {left}
                  <mark>{item.text}</mark>
                  {right}
                </span>
                {current && current !== item.text && <bdi>→ {current}</bdi>}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="proofPagination">
        <span role="status">
          {matches.length
            ? t("proofMatches").replace("{n}", String(matches.length))
            : t("proofNoMatch")}
        </span>
        {pages > 1 && (
          <>
            <button
              disabled={page === 0}
              onClick={() => move(page - 1)}
              aria-label={t("pagePrev")}
            >
              <ChevronLeft />
            </button>
            {page + 1} / {pages}
            <button
              disabled={page + 1 >= pages}
              onClick={() => move(page + 1)}
              aria-label={t("pageNext")}
            >
              <ChevronRight />
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
