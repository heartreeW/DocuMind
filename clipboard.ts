// Read a clipboard fragment in an inert template. Never attach it to the page,
// fetch linked resources, or copy arbitrary attributes into the Markdown.
export function clipboardMarkdown(
  html: string,
  fallback = false,
): string | undefined {
  if (!html || html.length > 1_000_000) return;
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  if (
    !fallback &&
    (root.querySelector("table") ||
      !root.querySelector(
        "h1,h2,h3,h4,h5,h6,strong,b,i,em,blockquote,ul,ol,a[href],pre,code",
      ))
  )
    return;
  const escape = (s: string) => s.replace(/[\\`*_[\]<>]/g, "\\$&");
  const block = (s: string) => "\n\n" + s.trim() + "\n\n";
  function render(n: Node): string {
    if (n.nodeType === Node.TEXT_NODE)
      return escape((n.textContent || "").replace(/\s+/g, " "));
    if (n.nodeType !== Node.ELEMENT_NODE) return "";
    const el = n as HTMLElement;
    const tag = el.localName;
    if (
      el.hasAttribute("hidden") ||
      el.getAttribute("aria-hidden") === "true" ||
      [
        "style",
        "script",
        "noscript",
        "svg",
        "iframe",
        "object",
        "template",
        "head",
        "form",
        "button",
        "input",
        "canvas",
        "audio",
        "video",
      ].includes(tag)
    )
      return "";
    if (tag === "tr") {
      return (
        Array.from(el.children, (cell) =>
          render(cell).trim().replace(/\n/g, " "),
        ).join("\t") + "\n"
      );
    }
    if (tag === "br") return "  \n";
    if (tag === "img") return escape(el.getAttribute("alt") || "");
    if (tag === "hr") return block("---");
    if (tag === "pre" || tag === "code") {
      const s = el.textContent || "";
      const fence = "`".repeat(
        Math.max(
          tag === "code" ? 1 : 3,
          ...Array.from(s.matchAll(/`+/g), (m) => m[0].length + 1),
        ),
      );
      return tag === "pre"
        ? block(fence + "\n" + s + "\n" + fence)
        : fence + s + fence;
    }
    if (tag === "ul" || tag === "ol") {
      const start = Number(el.getAttribute("start") ?? 1);
      return block(
        Array.from(el.children)
          .filter((li) => li.localName === "li")
          .map((li, i) => {
            const marker =
              tag === "ol"
                ? (Number.isSafeInteger(start) ? start + i : i + 1) + ". "
                : "- ";
            const check = li.querySelector<HTMLInputElement>(
              ":scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]",
            );
            const task =
              check && !check.hidden ? (check.checked ? "[x] " : "[ ] ") : "";
            return (
              marker +
              task +
              render(li)
                .trim()
                .replace(/\n{2,}/g, "\n")
                .replaceAll("\n", "\n" + " ".repeat(marker.length))
            );
          })
          .join("\n"),
      );
    }
    const s = Array.from(el.childNodes, render).join("");
    const v = s.trim();
    if (!v) return s;
    if (/^h[1-6]$/.test(tag))
      return block("#".repeat(Number(tag[1])) + " " + v);
    if (tag === "blockquote") return block("> " + v.replaceAll("\n", "\n> "));
    if (["strong", "b", "i", "em", "s", "del"].includes(tag)) {
      const mark =
        tag === "strong" || tag === "b"
          ? "**"
          : tag === "del" || tag === "s"
            ? "~~"
            : "*";
      return s.replace(v, () => mark + v + mark);
    }
    if (tag === "a") {
      try {
        const dest = new URL(el.getAttribute("href") || "");
        if (
          ["http:", "https:", "mailto:"].includes(dest.protocol) &&
          !dest.username &&
          !dest.password
        )
          return "[" + v + "](<" + dest.href + ">)";
      } catch {
        /* Keep only the visible text for relative or invalid links. */
      }
    }
    if (["p", "section", "article", "div", "main"].includes(tag))
      return block(v);
    return s;
  }
  try {
    return (
      Array.from(root.childNodes, render)
        .join("")
        .trim()
        .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n") || undefined
    );
  } catch {
    return;
  }
}

// Some applications provide HTML alone. In that case, use the same inert
// parser for ordinary paragraphs and tab-separated table cells too.
export function readClip(data: DataTransfer) {
  const plain = data.getData("text/plain").replace(/\r\n?/g, "\n");
  const html = data.getData("text/html");
  const formatted = clipboardMarkdown(html, !plain);
  return {
    text: plain || formatted || "",
    formatted: plain ? formatted : undefined,
  };
}
