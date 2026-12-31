import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { version } from "./package.json";

const stableTag = /^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const releases = "https://github.com/heartreeW/DocuMind/releases/tag/";

export function isNewerRelease(tag: string, installed: string) {
  if (typeof tag !== "string" || !stableTag.test(tag))
    throw Error("Invalid release");
  const [core, pre] = installed.split("+")[0].split("-");
  const current = core.split(".").map(Number);
  const next = tag.slice(1).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (next[i] !== current[i]) return next[i] > current[i];
  }
  return Boolean(pre);
}

const autoKey = "documind.update.enabled";
const checkedKey = "documind.update.checked";
const tagKey = "documind.update.latest";
const day = 24 * 60 * 60 * 1000;

function enabled() {
  try {
    return localStorage.getItem(autoKey) === "1";
  } catch {
    return false;
  }
}

// Reserve the day before sending the request. An offline launch should
// not lead to a new network request on every reload.
export function startupCheck(now = Date.now()) {
  if (!enabled()) return null;
  try {
    const last = Number(localStorage.getItem(checkedKey));
    if (last > 0 && now - last >= 0 && now - last < day) {
      const tag = localStorage.getItem(tagKey);
      return { check: false, tag: tag && stableTag.test(tag) ? tag : "" };
    }
    localStorage.setItem(checkedKey, String(now));
    return { check: true, tag: "" };
  } catch {
    return null;
  }
}

export function useUpdateNotice() {
  const [auto, setAuto] = useState(enabled);
  const [state, setState] = useState<"idle" | "checking" | "error" | "current">(
    "idle",
  );
  const [newTag, setTag] = useState("");

  function toggle(on: boolean) {
    try {
      localStorage.setItem(autoKey, on ? "1" : "0");
      setAuto(on);
      if (!on) localStorage.removeItem(tagKey);
    } catch {
      setState("error");
    }
  }

  async function check() {
    setState("checking");
    try {
      const response = await fetch("/api/updates/latest", {
        method: "POST",
        headers: { "X-DocuMind": "1" },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw Error();
      const { tag } = await response.json();
      const newer = isNewerRelease(tag, version);
      setTag(newer ? tag : "");
      setState(newer ? "idle" : "current");
      if (enabled()) {
        try {
          localStorage.setItem(tagKey, tag);
          localStorage.setItem(checkedKey, String(Date.now()));
        } catch {
          // The result is still usable in this tab.
        }
      }
    } catch {
      setState("error");
    }
  }

  useEffect(() => {
    if (!enabled()) return;
    const launch = () => {
      const pending = startupCheck();
      if (pending?.check) void check();
      else if (pending?.tag && isNewerRelease(pending.tag, version)) {
        setTag(pending.tag);
      }
    };
    if (navigator.locks) {
      void navigator.locks.request(autoKey, launch).catch(() => {});
    } else {
      launch();
    }
  }, []);

  return { auto, toggle, newTag, state, check };
}

export function UpdateCheck({
  t,
  updates,
}: {
  t: (key: string) => string;
  updates: ReturnType<typeof useUpdateNotice>;
}) {
  const { auto, toggle, newTag, state, check } = updates;
  return (
    <div style={{ display: "grid", gap: 6, justifyItems: "start", marginTop: 10 }}>
      <button
        className="small"
        type="button"
        onClick={check}
        disabled={state === "checking"}
      >
        <RefreshCw aria-hidden />
        {t(state === "checking" ? "checkingUpdates" : "checkUpdates")}
      </button>
      <label
        style={{ display: "flex", alignItems: "center", gap: 8, margin: 0, fontWeight: 500 }}
      >
        <input
          type="checkbox"
          style={{ margin: 0, padding: 0, width: 16, height: 16, flex: "none", accentColor: "var(--blue)" }}
          checked={auto}
          onChange={(e) => toggle(e.target.checked)}
        />
        {t("autoUpdates")}
      </label>
      <small>{t("checkUpdatesHint")}</small>
      <div role="status" aria-live="polite">
        {state === "error" && t("updateError")}
        {state === "current" && t("updateCurrent")}
        {newTag && (
          <a
            href={releases + newTag}
            target="_blank"
            rel="noopener noreferrer"
            style={{ whiteSpace: "normal", color: "var(--blue)" }}
          >
            {t("updateOpen")} {newTag} <ExternalLink aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}
