import React, { useState as state, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { useUpdateNotice, UpdateCheck } from "./UpdateCheck";
import Review from "./review";
import { pageNumbers } from "./page_range";
import { acceptsNote, useNoteOpen } from "./bundlePicker";
import { accept, QuickStart, Writer, type Note } from "./quick";
import {
  LayoutGrid,
  History,
  CircleHelp,
  ShieldCheck,
  Plus,
  SlidersHorizontal,
  FolderOpen,
  Trash2,
  Image,
  ScanText,
  ChartColumn,
  ArrowRight,
  FileText,
  Download,
  X,
  Copy,
  Check,
  List,
  ChevronDown,
  LoaderCircle,
  Cloud,
  Archive,
  Monitor,
  Inbox,
} from "lucide-react";
import "./style.css";
const api = "/api/jobs/",
  headers = { "X-DocuMind": "1" };
import { version } from "./package.json";
import { locales, names, translate } from "./i18n";
const formats = ["PDF", "DOCX", "PPTX", "XLSX", "图片"];
const models = {
  local: "Apple Vision",
  claude: "",
  gemini: "",
  deepseek: "",
  grok: "",
  custom: "",
  loopback: "",
  cloudflare: "@cf/meta/llama-3.2-11b-vision-instruct",
  openai: "gpt-4o-mini",
};
// Offline examples only. The provider's response replaces them, without
// changing the selected ID or sending a request on selection.
const modelExamples: Partial<Record<keyof typeof models, string[]>> = {
  claude: ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-6"],
  openai: [models.openai, "gpt-4.1-mini", "gpt-4.1"],
  gemini: ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
  deepseek: ["deepseek-flash"],
  grok: ["grok-4.7"],
  cloudflare: [models.cloudflare],
};
type Item = {
  name: string;
  status: string;
  ok?: boolean;
  warnings?: number;
  failedPages?: number[];
  cachedPages?: number;
  folder: string;
};
type Job = {
  canPause?: boolean;
  paused?: boolean;
  pausing?: boolean;
  canResume?: boolean;
  saved?: boolean;
  recovered?: boolean;
  items: Item[];
  done: boolean;
  id: string;
  error?: string;
};
async function request(
  url: string,
  method = "GET",
  body?: BodyInit,
  signal?: AbortSignal,
) {
  const r = await fetch(url, { method, headers, body, signal });
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => null))?.detail || "操作失败，请检查本地服务",
    );
  return r.json();
}
type ImageSupport = "image" | "text" | "noImage";
const capabilityLabels = {
  passed: "visionPassed",
  image: "visionInput",
  reference: "visionReference",
  unknown: "visionUnknown",
  text: "textOnly",
  noImage: "noImageInput",
};
function useModelPicker({
  passed,
  connection: { provider, key, base, account, useSaved },
  model,
  choose,
  t,
  busy,
}: {
  passed: ReadonlySet<string>;
  connection: {
    provider: keyof typeof models;
    key: string;
    useSaved?: boolean;
    base: string;
    account: string;
  };
  model: string;
  choose: (id: string) => void;
  t: (k: string) => string;
  busy: boolean;
}) {
  const [ids, setIds] = state<string[]>([]);
  const [support, setSupport] = state(() => new Map<string, ImageSupport>());
  const [filter, setFilter] = state("");
  const [status, setStatus] = state("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setIds([]);
    setSupport(new Map());
    setFilter("");
    setStatus("");
    return () => active.current?.abort();
  }, [provider, key, base, account, useSaved]);

  useEffect(() => {
    setStatus((value) =>
      ["chooseVisionModel", "model_missing"].includes(value) ? "" : value,
    );
  }, [model]);

  const missing =
    (provider === "custom" || provider === "loopback") && !base.trim()
      ? ["modelBase", "enterBase"]
      : provider === "cloudflare" && !/^[a-f0-9]{32}$/i.test(account)
        ? ["modelAccount", "account_invalid"]
        : provider !== "loopback" && !key.trim() && !useSaved
          ? [
              "modelKey",
              provider === "custom" ? "key_missing" : "enterModelKey",
            ]
          : null;
  async function load() {
    if (missing) {
      setStatus(missing[1]);
      document.getElementById(missing[0])?.focus();
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setStatus("loadingModels");
    try {
      const data = await request(
        "/api/models",
        "POST",
        JSON.stringify({ provider, key, base, account, useSaved }),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (data.error || !Array.isArray(data.models)) {
        setStatus(data.error || "listFailed");
        return;
      }
      setFilter("");
      setIds(data.models);
      setSupport(
        new Map(Object.entries<ImageSupport>(data.imageSupport || {})),
      );
      setStatus(
        data.partial
          ? "partialModels"
          : data.models.length
            ? ""
            : "emptyModels",
      );
    } catch {
      if (!controller.signal.aborted) setStatus("listFailed");
    }
  }
  const loading = status === "loadingModels";
  const presets = modelExamples[provider] || [];
  const examples = !ids.length && presets.length > 0;
  function ability(id: string): keyof typeof capabilityLabels {
    if (passed.has(id)) return "passed";
    return support.get(id) ?? (presets.includes(id) ? "reference" : "unknown");
  }
  const current = ability(model.trim());
  const incompatible = current === "text" || current === "noImage";
  const matches = (examples ? presets : ids).filter((id) =>
    id.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const groups = (
    Object.keys(capabilityLabels) as (keyof typeof capabilityLabels)[]
  ).map((kind) => ({
    kind,
    options: matches.filter((id) => ability(id) === kind),
  }));
  const noneCompatible =
    ids.length > 0 &&
    ids.every((id) => ["noImage", "text"].includes(ability(id)));
  const guidance =
    status ||
    missing?.[1] ||
    (examples ? "exampleHint" : noneCompatible ? "noVisionChoices" : "");
  const picker = (
    <>
      {ids.length > 10 && (
        <input
          type="search"
          placeholder={t("searchModels")}
          aria-label={t("searchModels")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="modelChoices">
        {(examples || ids.length > 0) && (
          <div className="select">
            <select
              aria-label={t("chooseModel")}
              aria-describedby="modelHelp"
              disabled={loading || !matches.length}
              value={matches.includes(model) ? model : ""}
              onChange={(e) => {
                choose(e.target.value);
                setFilter("");
              }}
            >
              <option disabled value="">
                {t(
                  ids.length && !matches.length
                    ? "noMatchingModels"
                    : "chooseModel",
                )}
                {matches.length > 0 && " (" + matches.length + ")"}
              </option>
              {groups.map(
                ({ kind, options }) =>
                  options.length > 0 && (
                    <optgroup
                      key={kind}
                      label={t(capabilityLabels[kind])}
                      disabled={kind === "text" || kind === "noImage"}
                    >
                      {options.map((id) => (
                        <option key={id} value={id}>
                          {id}
                        </option>
                      ))}
                    </optgroup>
                  ),
              )}
            </select>
            <ChevronDown />
          </div>
        )}
        <button
          className="small"
          aria-describedby="modelHelp"
          disabled={busy || loading}
          onClick={load}
        >
          {t(
            loading
              ? "loadingModels"
              : ids.length
                ? "refreshModels"
                : "loadModels",
          )}
        </button>
      </div>
      <small
        id="modelHelp"
        role="status"
        className={status && !loading ? "modelStatus" : ""}
      >
        {guidance && t(guidance)}
        {status &&
          !loading &&
          ids.length > 0 &&
          !["partialModels", "model_missing", "chooseVisionModel"].includes(
            status,
          ) &&
          " " + t("previousModels")}
      </small>
      <input
        id="modelId"
        aria-label={t("模型名称")}
        placeholder={t("manualModel")}
        value={model}
        spellCheck={false}
        onChange={(e) => choose(e.target.value)}
      />
      <small className="modelCapability" data-kind={current} role="status">
        {model.trim() && <strong>{t(capabilityLabels[current])}</strong>}
        {incompatible
          ? t("chooseVisionModel")
          : current === "unknown" && model.trim() && provider === "loopback"
            ? t("视觉要求")
            : !model.trim()
              ? t("视觉要求")
              : null}
      </small>
    </>
  );
  // Use the same provider metadata for typed IDs, saved profiles and the menu.
  function validateSelection() {
    if (provider === "local") return true;
    if (missing || !model.trim() || incompatible) {
      const [field, message] = missing || [
        "modelId",
        incompatible ? "chooseVisionModel" : "model_missing",
      ];
      setStatus(message);
      document.getElementById(field)?.focus();
      return false;
    }
    return true;
  }
  return { picker, incompatible, loading, validateSelection };
}
type Inventory = Record<string, number | string | boolean>;
function FileInfo({
  range,
  onRange,
  file,
  t,
  mode,
}: {
  range: string;
  onRange: (input: string, pages?: number) => void;
  file: File;
  t: (key: string) => string;
  mode: string;
}) {
  const [info, set] = state<Inventory>();
  useEffect(() => {
    let live = true;
    set(undefined);
    const form = new FormData();
    form.append("file", file);
    request("/api/inspect", "POST", form)
      .then((r) => {
        if (live) set(r);
      })
      .catch(() => {
        if (live) set({ failed: true });
      });
    return () => {
      live = false;
    };
  }, [file]);
  const total = Number(info?.pages) || undefined;
  const selection = pageNumbers(range, total);
  useEffect(() => {
    if (total) onRange(range, total);
  }, [total, file]);
  return (
    <div className="inventory">
      {!info ? (
        t("inspecting")
      ) : info.failed ? (
        <span className="warn">{t("inspectFail")}</span>
      ) : (
        <>
          {[
            "pages",
            "slides",
            "sheets",
            "characters",
            "paragraphs",
            "tables",
            "formulas",
            "images",
            "scans",
            "pdfMixed",
            "possibleJoins",
            "vectors",
            "pixels",
          ]
            .filter((k) => info[k])
            .map((k) => (
              <span key={k}>
                {t(k)} {info[k]}
              </span>
            ))}
          {!!info.documentType && (
            <div className="docRoute">
              <b>{t(String(info.documentType))}</b> · {t(String(info.evidence))}
              {mode === "auto" && <div>{t(String(info.recommendation))}</div>}
            </div>
          )}
          {info.partialTables && (
            <span className="warn">{t("gridFallback")}</span>
          )}
          {mode === "auto" && (
            <strong>{info.ocr ? t("autoOCR") : t("autoNative")}</strong>
          )}
          {mode === "ai" && info.canAnalyze && (
            <strong>
              {t("potential")} {info.visualPages || info.images}
            </strong>
          )}
        </>
      )}
      {/\.pdf$/i.test(file.name) && (
        <label className="pageRange">
          {t("pdfRange")}
          <input
            type="text"
            maxLength={1200}
            placeholder="1-3, 5, 8"
            value={range}
            aria-invalid={!selection}
            onChange={(e) => onRange(e.target.value, total)}
          />
          <span role="status" className={selection ? "" : "warn"}>
            {!selection
              ? t("pageRangeError")
              : selection.length
                ? t("pages") +
                  " " +
                  selection.length +
                  " · " +
                  selection.join(", ")
                : t("all")}
          </span>
        </label>
      )}
    </div>
  );
}

// A blocked or full browser store must not prevent conversion and downloads.
function preference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
function App() {
  const updates = useUpdateNotice();
  const [lang, setLang] = state(() => {
    const n = locales.indexOf(preference("documind.lang") || "en");
    return n < 0 ? 1 : n;
  });
  const [preferred, setPreferred] = state(() => {
    const saved = preference("documind.workspace");
    if (saved === "quick" || saved === "full") return saved;
    // The earlier app writes its language on first launch, even for English.
    const returning = ["lang", "profiles", "favorite"].some(
      (k) => preference("documind." + k) !== null,
    );
    return returning ? "full" : "quick";
  });
  useEffect(() => {
    remember("documind.workspace", preferred);
  }, [preferred]);
  const [quick, setQuick] = state(
    () =>
      new URLSearchParams(location.search).get("quick") === "1" ||
      preferred === "quick",
  );
  const [note, setNote] = state<Note | null>(null);
  function switchWorkspace() {
    const url = new URL(location.href);
    url.searchParams.delete("quick");
    setPreferred(quick ? "full" : "quick");
    window.history.replaceState(null, "", url);
    U("");
    setQuick(!quick);
  }
  const [engine, setEngine] = state("Apple Vision");
  const t = (k: string) =>
    translate(lang)(k)
      .replaceAll("Apple Vision", engine)
      .replaceAll("Mac", engine === "RapidOCR" ? "PC" : "Mac");
  useEffect(() => {
    document.documentElement.lang = locales[lang];
    document.title = "DocuMind · " + translate(lang)("文档转 Markdown");
    remember("documind.lang", locales[lang]);
  }, [lang]);
  type Profile = {
    name: string;
    provider: keyof typeof models;
    model: string;
    base: string;
    account: string;
  };
  const [profiles, setProfiles] = state<Profile[]>(() => {
    try {
      const list = JSON.parse(preference("documind.profiles") || "[]");
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  });
  const [name, setName] = state("");
  function persist(list: Profile[]) {
    if (!remember("documind.profiles", JSON.stringify(list)))
      return U("storageUnavailable");
    setProfiles(list);
  }

  const [mode, setMode] = state("auto"),
    [dirty, setDirty] = state(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [favorite, star] = state(preference("documind.favorite") || "");
  function chooseDefault(n: string) {
    if (!remember("documind.favorite", n)) return U("storageUnavailable");
    star(n);
  }
  function selectProfile(p: Profile) {
    setVaultScope("");
    setVaultStatus("");
    P(p.provider);
    M(p.model);
    A(p.account);
    setBase(p.base);
    setName(p.name);
    K("");
    V("");
  }
  const previous = useRef<Profile | null>(null);
  function manage() {
    previous.current = { name, provider, model, account, base };
    dialog.current?.showModal();
  }
  function closeCenter(apply: boolean) {
    if (apply) {
      if (local) {
        setVision(false);
        if (mode === "ai") setMode("offline");
      } else if (mode !== "ai") setMode("custom");
    } else if (previous.current) selectProfile(previous.current);
    previous.current = null;
    dialog.current?.close();
  }
  function preset(next: string) {
    setMode(next);
    if (next === "custom") return;
    setNative(true);
    E(true);
    B(true);
    setVision(next === "ai");
    if (next === "ai") {
      const pref = profiles.find((p) => p.name === favorite);
      if (local && pref) selectProfile(pref);
      else if (local) manage();
    } else {
      P("local");
      K("");
      A("");
      setBase("");
      M(models.local);
      setName("");
      V("");
    }
  }
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  function leave() {
    if (dirty && !confirm(t("discard"))) return false;
    setDirty(false);
    return true;
  }
  const [base, setBase] = state("");
  const [persistFile, persistPDF] = state<File>();
  const [waitingRecoveries, setWaiting] = state(0);
  const [ranges, setRanges] = state<
    Map<File, { input: string; total?: number }>
  >(new Map());
  const [files, F] = state<File[]>([]),
    [drag, D] = state(false),
    [online, O] = state(false),
    [help, H] = state(false),
    [history, L] = state<Job[] | null>(null);
  useEffect(() => {
    setRanges(
      (old) => new Map([...old].filter(([file]) => files.includes(file))),
    );
  }, [files]);
  const [labelLanguage, setLabelLanguage] = state("auto");
  const [output, setOutput] = state({
    includeImages: true,
    structure: true,
    joinTables: true,
    ocrLabel: false,
    includeAnalysis: false,
    qualityNotes: false,
  });
  const [provider, P] = state<keyof typeof models>("local"),
    [model, M] = state(models.local),
    [key, K] = state(""),
    [vaultAvailable, setVaultAvailable] = state(false),
    [vaultScope, setVaultScope] = state(""),
    [vaultStatus, setVaultStatus] = state(""),
    [account, A] = state(""),
    [native, setNative] = state(true),
    [vision, setVision] = state(false),
    [ocr, B] = state(true),
    [extract, E] = state(true),
    [test, V] = state("");
  const [job, J] = state<Job | null>(null),
    [reconnecting, setReconnecting] = state(false),
    [idx, I] = state(0),
    [busy, S] = state(false),
    [err, U] = state("");
  const input = useRef<HTMLInputElement>(null);
  const restartFile =
    files.length === 1 &&
    provider === "local" &&
    !vision &&
    /\.pdf$/i.test(files[0].name)
      ? files[0]
      : undefined;
  useEffect(() => {
    persistPDF(undefined);
  }, [restartFile]);
  useEffect(() => {
    let live = true;
    if (online && !job && !history && !note) {
      request("/api/history")
        .then((list: Job[]) => {
          if (live && Array.isArray(list))
            setWaiting(list.filter((h) => h.recovered && h.canResume).length);
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [online, job?.id, !!history, !!note]);
  const local = provider === "local",
    loop = provider === "loopback",
    custom = provider === "custom",
    scope = JSON.stringify([provider, base, account]),
    useSaved = !!(
      vaultAvailable &&
      !key &&
      !local &&
      !loop &&
      vaultScope === scope
    ),
    cfg = {
      ...(useSaved ? { useSaved: true } : {}),
      mode,
      lang,
      labelLanguage,
      ...output,
      includeAnalysis: vision && output.includeAnalysis,
      base,
      provider,
      model: local ? engine : model,
      key,
      account,
      ocr,
      native,
      vision,
      extract,
    };
  useEffect(() => {
    function ping() {
      request("/api/health")
        .then((data) => {
          O(true);
          setVaultAvailable(!!data.vault);
          setEngine(data.engine || "Apple Vision");
        })
        .catch(() => O(false));
    }
    ping();
    let t = setInterval(ping, 10000);
    return () => clearInterval(t);
  }, []);
  const [passedModels, setPassedModels] = state<Set<string>>(new Set());
  useEffect(() => {
    setPassedModels(new Set());
  }, [provider, key, account, base, useSaved]);
  const {
    picker,
    incompatible,
    loading: loadingModels,
    validateSelection,
  } = useModelPicker({
    passed: passedModels,
    connection: cfg,
    model,
    choose: M,
    t,
    busy,
  });
  const testVersion = useRef(0);
  useEffect(() => {
    testVersion.current++;
    V("");
  }, [provider, key, account, model, base, useSaved]);
  useEffect(() => {
    setReconnecting(false);
    if (!job || job.done || history) return;
    const id = job.id;
    const es = new EventSource(api + id);
    let stopped = false;
    let timer: number;
    let pending: AbortController | undefined;
    let delay = 1000;
    function update(d: Job) {
      if (stopped) return;
      setReconnecting(false);
      J({ ...d, id });
      if (d.done) {
        stopped = true;
        es.close();
        I(
          Math.max(
            0,
            d.items.findIndex((it: Item) => it.ok),
          ),
        );
        U(d.error || "");
      }
    }
    // A dropped stream does not mean the conversion stopped. Only read
    // the existing job, never submit files or model credentials again.
    async function recover() {
      if (stopped) return;
      pending = new AbortController();
      const timeout = window.setTimeout(() => pending?.abort(), 8000);
      try {
        const response = await fetch(api + id + "/status", {
          headers,
          signal: pending.signal,
        });
        if (stopped) return;
        if (response.status === 404) {
          stopped = true;
          J(null);
          U("jobMissing");
          return;
        }
        if (!response.ok) throw Error();
        const current: Job = await response.json();
        update(current);
        delay = 1500;
      } catch {
        if (stopped) return;
        setReconnecting(true);
        delay = Math.min(delay * 2, 10000);
      } finally {
        window.clearTimeout(timeout);
      }
      if (!stopped) timer = window.setTimeout(recover, delay);
    }
    es.onmessage = (e) => update(JSON.parse(e.data));
    es.onerror = () => {
      if (stopped) return;
      es.close();
      setReconnecting(true);
      timer = window.setTimeout(recover, delay);
    };
    return () => {
      stopped = true;
      es.close();
      window.clearTimeout(timer);
      pending?.abort();
    };
  }, [job?.id, job?.done, !!history]);
  function validate(all: File[]) {
    if (all.length > 20 || all.reduce((a, f) => a + f.size, 0) > 100 * 1048576)
      throw Error("每次最多 20 个文件，总计 100 MB");
    const invalid = all.find(
      (f) =>
        !f.size ||
        f.size > 30 * 1048576 ||
        !/[.](pdf|pptx|docx|xlsx|png|webp|jpe?g)$/i.test(f.name),
    );
    if (invalid) throw Error(invalid.name + " · " + t("格式或大小不符合要求"));
  }
  function openLocal(n: Note) {
    U("");
    setDirty(!n.draft && !!n.text && !n.name);
    setNote(n);
  }
  const opening = useNoteOpen(t, openLocal, U);
  function add(list: FileList) {
    if (Array.from(list).some(acceptsNote)) return opening.choose(list);
    const all = [...files, ...Array.from(list)];
    try {
      validate(all);
    } catch (e: any) {
      U(e.message);
      return;
    }
    F(all);
    U("");
  }
  async function act(fn: () => Promise<void>) {
    S(true);
    U("");
    try {
      await fn();
    } catch (e: any) {
      U(e.message);
    } finally {
      S(false);
    }
  }
  const vaultRevision = useRef(0);
  useEffect(() => {
    vaultRevision.current++;
    setVaultScope("");
    setVaultStatus("");
  }, [scope]);
  async function credential(action: "select" | "save" | "forget") {
    if (
      action !== "select" &&
      !window.confirm(
        t(action === "save" ? "vaultConfirm" : "vaultRemoveConfirm") +
          "\n" +
          (custom ? base : provider) +
          (account ? " · " + account : ""),
      )
    )
      return;
    const revision = vaultRevision.current;
    setVaultStatus("");
    try {
      const response = await request(
        "/api/credentials/" + action,
        "POST",
        JSON.stringify({
          provider,
          base,
          account,
          ...(action === "save" ? { key: key.trim() } : {}),
        }),
      );
      if (revision !== vaultRevision.current) return;
      K("");
      setVaultScope(response.saved ? scope : "");
      setVaultStatus(
        response.saved
          ? "vaultSelected"
          : action === "forget"
            ? "vaultRemoved"
            : "vaultNone",
      );
    } catch {
      if (revision === vaultRevision.current) setVaultStatus("vaultError");
    }
  }
  async function testEngine() {
    if (!validateSelection()) return;
    const version = testVersion.current;
    if (passedModels.has(model.trim())) {
      const next = new Set(passedModels);
      next.delete(model.trim());
      setPassedModels(next);
    }
    V("testingModel");
    const result = await request(
      "/api/test",
      "POST",
      JSON.stringify(cfg),
    ).catch((e) => ({
      ok: false,
      error:
        e.message === "vaultError" ? e.message : "操作失败，请检查本地服务",
    }));
    if (version !== testVersion.current) return;
    if (!local && result.ok) {
      setPassedModels((previous) => new Set(previous).add(model.trim()));
    }
    V(result.ok ? "图片测试通过" : result.error || "测试失败");
  }
  async function start() {
    if (!files.length) return input.current?.click();
    if (mode === "custom" && !native && !ocr && !vision && !extract)
      return U("emptyMode");
    if (!local && (ocr || vision) && incompatible) {
      manage();
      return;
    }
    if (vision && local) {
      manage();
      return;
    }
    if (
      (vision || (ocr && !files.every((f) => /\.pdf$/i.test(f.name)))) &&
      !local &&
      (!model.trim() ||
        (!loop && !key.trim() && !useSaved) ||
        ((loop || custom) && !base.trim()) ||
        (provider === "cloudflare" && !account.trim()))
    )
      return U("请填写云端识别配置，或选择本地识别");
    const pageRanges = files.map((f) => {
      const entry = ranges.get(f);
      return entry?.input.trim()
        ? pageNumbers(entry.input, entry.total)
        : undefined;
    });
    if (pageRanges.includes(null)) return U("pageRangeError");
    const options =
      ocr || vision
        ? cfg
        : {
            ...cfg,
            useSaved: undefined,
            key: "",
            account: "",
            provider: "local",
            model: "",
          };
    await submit(files, {
      ...options,
      ...(pageRanges.some(Boolean) ? { pageRanges } : {}),
      ...(restartFile && restartFile === persistFile
        ? { saveProgress: true }
        : {}),
    });
    F([]);
  }
  async function submit(files: File[], config: object) {
    validate(files);
    const body = new FormData();
    files.forEach((f) => body.append("files", f));
    body.append("config", JSON.stringify(config));
    const { id } = await request("/api/jobs", "POST", body);
    K("");
    J({
      id,
      done: false,
      items: files.map((f, i) => ({
        name: f.name,
        status: "等待中",
        folder: String(i + 1),
      })),
    });
    I(0);
  }
  function reset() {
    if (!leave()) return;
    J(null);
    setNote(null);
    L(null);
    U("");
    K("");
  }
  async function remove(id: string) {
    if (!confirm(t("删除任务及其所有本地文件？进行中的转换也会停止。"))) return;
    await request(api + id, "DELETE");
    if (job?.id === id) {
      J(null);
      setDirty(false);
    }
    if (history) L(await request("/api/history"));
  }
  function openHistory() {
    act(async () => {
      const jobs = await request("/api/history");
      if (leave()) {
        setNote(null);
        L(jobs);
      }
    });
  }
  const selected = job?.items[idx];
  return (
    <>
      {opening.dialog}
      <header>
        <div className="wrap flex items-center">
          <div className="brand">
            <img src="/logo.svg" width="37" height="37" alt="" />
            DocuMind
          </div>
          <nav>
            <button
              disabled={busy}
              className={!history ? "active" : ""}
              onClick={reset}
            >
              <LayoutGrid />
              {t("转换工作台")}
            </button>
            <button
              disabled={busy}
              className={history ? "active" : ""}
              onClick={openHistory}
            >
              <History />
              {t("任务记录")}
            </button>
            {!quick && (
              <button disabled={busy} onClick={manage}>
                <SlidersHorizontal />
                {t("center")}
              </button>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-5">
            <select
              className="language"
              aria-label="Language"
              value={lang}
              onChange={(e) => setLang(Number(e.target.value))}
            >
              {[1, 0, 6, 2, 3, 4, 5].map((i) => (
                <option key={i} value={i}>
                  {names[i]}
                </option>
              ))}
            </select>
            <span className={"online " + (!online ? "off" : "")}>
              <i />
              {online ? t("本地服务在线") : t("服务未连接")}
            </span>
            <button onClick={() => H(true)} aria-label={t("使用帮助")}>
              <CircleHelp />{" "}
              <span className="max-sm:hidden">{t("使用帮助")}</span>
              {updates.newTag && <small>{updates.newTag}</small>}
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        <div className="row intro">
          <div>
            <h1>
              {history
                ? t("任务记录")
                : job
                  ? job.done
                    ? job.paused
                      ? t(job.recovered ? "recoverReady" : "pdfPaused")
                      : t("转换结果")
                    : t("正在转换")
                  : note
                    ? t("writeNow")
                    : quick
                      ? t("quickTitle")
                      : t("文档转 Markdown")}
            </h1>
            <p>
              {history
                ? t(
                    history.some((h) => h.saved)
                      ? "recoverHistory"
                      : "仅保留本次服务运行期间的任务，退出服务后自动清理。",
                  )
                : job
                  ? job.paused
                    ? job.items[0].name
                    : job.items.filter((i) => i.ok !== undefined).length +
                      " / " +
                      job.items.length +
                      " " +
                      t("个文件已处理")
                  : note
                    ? t("pasteText")
                    : quick
                      ? t("quickHint")
                      : t(
                          "将办公文档和图片转换为结构化 Markdown，保留文字、表格和图片。",
                        )}
            </p>
          </div>
          {job && !history ? (
            <div className="flex flex-wrap gap-3">
              {job.canPause && (
                <button
                  className="small"
                  disabled={busy || job.pausing}
                  onClick={() =>
                    act(async () => {
                      await request(api + job.id + "/pause", "POST", "{}");
                    })
                  }
                >
                  {t(job.pausing ? "pdfPausing" : "pdfPause")}
                </button>
              )}
              {job.done && job.canResume && (
                <button
                  className="primary"
                  disabled={busy || dirty}
                  onClick={() =>
                    act(async () => {
                      const next = await request(
                        api + job.id + "/resume",
                        "POST",
                        "{}",
                      );
                      J(next);
                      I(0);
                    })
                  }
                >
                  {t(job.paused ? "pdfResume" : "retryOCR")}
                </button>
              )}
              <button
                className="small"
                onClick={() => act(() => remove(job.id))}
              >
                <Trash2 />
                {job.done ? t("删除任务") : t("取消任务")}
              </button>
              {job.done && !job.paused && !dirty && !job.error && (
                <a className="primary" href={api + job.id + "/DocuMind.zip"}>
                  <Archive />
                  {t("下载完整 ZIP")}
                </a>
              )}
            </div>
          ) : history ? (
            <button className="primary" onClick={reset}>
              <Plus />
              {t("新建转换")}
            </button>
          ) : note ? (
            <button className="small" onClick={reset}>
              <Plus />
              {t("新建转换")}
            </button>
          ) : !files.length ? (
            <button
              className="small switchMode"
              disabled={busy}
              onClick={switchWorkspace}
            >
              {quick ? <SlidersHorizontal /> : <LayoutGrid />}
              {t(quick ? "fullMode" : "quickMode")}
            </button>
          ) : null}
        </div>
        {!!waitingRecoveries && !job && !history && !note && (
          <button
            className="small recoverOffer"
            onClick={openHistory}
            disabled={busy}
          >
            <History />
            {t("recoverOffer").replace("{n}", String(waitingRecoveries))}
          </button>
        )}
        {reconnecting && job && !history && (
          <p className="notice" role="status">
            {t("jobReconnecting")}
          </p>
        )}
        {err && (
          <div role="alert">
            {t(err)}
            {err === "任务过多，请先清理或重启服务" && (
              <button disabled={busy} className="small" onClick={openHistory}>
                <History />
                {t("任务记录")}
              </button>
            )}
            <button onClick={() => U("")}>
              <X />
            </button>
          </div>
        )}
        {history ? (
          <section className="card">
            {history.length === 0
              ? t("暂无任务")
              : history.map((h) => (
                  <div className="file" key={h.id}>
                    <FileText />
                    <button
                      className="min-w-0"
                      onClick={() => {
                        J(h);
                        I(
                          Math.max(
                            0,
                            h.items.findIndex((f) => f.ok),
                          ),
                        );
                        L(null);
                        U(h.error || "");
                      }}
                    >
                      <span className="truncate">{h.items[0].name}</span> ·{" "}
                      {h.items.length} {t("个文件")}
                    </button>
                    <span className="ml-auto">
                      {h.recovered
                        ? t(h.items[0].status)
                        : h.paused
                          ? t("pdfPaused")
                          : h.done
                            ? t("已结束")
                            : t("处理中")}
                    </span>
                    {h.done && !h.error && h.items.some((i) => i.ok) && (
                      <a
                        aria-label={t("下载完整 ZIP") + " " + h.items[0].name}
                        title={t("下载完整 ZIP")}
                        href={api + h.id + "/DocuMind.zip"}
                      >
                        <Archive />
                      </a>
                    )}
                    <button
                      aria-label={
                        t(h.done ? "删除任务" : "取消任务") +
                        " " +
                        h.items[0].name
                      }
                      onClick={() => act(() => remove(h.id))}
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
          </section>
        ) : job ? (
          <div className={job.done ? "result" : ""}>
            <section className="card">
              <h2>
                <List />
                {t("文件列表")}
              </h2>
              {job.items.map((it, i) => (
                <button
                  className={
                    "file w-full text-left " +
                    (i === idx && job.done ? "chosen" : "")
                  }
                  key={i}
                  onClick={() => {
                    if (i !== idx && leave()) I(i);
                  }}
                >
                  <FileText />
                  <span className="min-w-0">
                    <span className="block truncate">{it.name}</span>
                    <small>
                      {t(it.status)}
                      {!!it.cachedPages &&
                        " · " +
                          t("recoverCount").replace(
                            "{n}",
                            String(it.cachedPages),
                          )}
                      {!!it.failedPages?.length &&
                        " · " +
                          t("ocrFailedPages") +
                          " " +
                          it.failedPages.join(", ")}
                      {it.warnings
                        ? " · " + it.warnings + " " + t("条提醒")
                        : ""}
                    </small>
                  </span>
                  {it.ok ? (
                    <Check className="ml-auto" />
                  ) : it.ok === undefined ? (
                    <LoaderCircle className="animate-spin ml-auto" />
                  ) : null}
                </button>
              ))}
              {(job.canPause || job.canResume) && (
                <p className="docRoute">
                  {t(job.saved ? "recoverNotice" : "checkpointHint")}
                </p>
              )}
              <button className="small mt-5" onClick={reset}>
                <Plus />
                {t("新建转换")}
              </button>
            </section>
            {job.done && selected?.ok && (
              <Review
                onNote={(n) => {
                  U("");
                  J(null);
                  setNote(n);
                }}
                t={t}
                request={request}
                setDirty={setDirty}
                key={job.id + idx}
                name={selected.name}
                url={api + job.id + "/" + selected.folder + "/"}
              />
            )}
          </div>
        ) : note ? (
          <Writer
            key={note.draft?.key}
            note={note}
            t={t}
            setDirty={setDirty}
            openCopy={(copy) => {
              if (leave()) setNote(copy);
            }}
          />
        ) : quick ? (
          <QuickStart
            t={t}
            busy={busy || opening.reading}
            open={openLocal}
            chooseNote={opening.choose}
            fail={U}
            convert={(batch) =>
              act(() =>
                submit(batch, {
                  mode: "auto",
                  provider: "local",
                  lang,
                  labelLanguage: "auto",
                  structure: true,
                  joinTables: true,
                  includeImages: true,
                }),
              )
            }
          />
        ) : (
          <div className="workspace">
            <div className="min-w-0 flex flex-col gap-5">
              <section className="card">
                <h2>
                  <FolderOpen />
                  {t("上传文件")}
                </h2>
                <input
                  hidden
                  ref={input}
                  type="file"
                  multiple
                  accept={accept}
                  onChange={(e) => {
                    if (e.target.files) add(e.target.files);
                    e.target.value = "";
                  }}
                />
                <div
                  className={"drop " + (drag ? "drag" : "")}
                  onDragOver={(e) => {
                    e.preventDefault();
                    D(true);
                  }}
                  onDragLeave={() => D(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    D(false);
                    add(e.dataTransfer.files);
                  }}
                  onClick={() => input.current?.click()}
                >
                  <img src="/folder.svg" alt="" />
                  <strong>{t("拖拽文件到此处")}</strong>
                  <p>{t("支持批量上传，单个文件最大 30 MB")}</p>
                  <button className="primary">
                    <Plus />
                    {t("选择文件")}
                  </button>
                </div>
                <div className="formats">
                  {formats.map((f, i) => (
                    <span key={f}>
                      {i === 4 ? <Image /> : <FileText />}
                      {t(f)}
                    </span>
                  ))}
                  <span><FileText />MD · TXT · ZIP</span>
                </div>
              </section>
              <section className="card grow">
                <div className="row">
                  <h2>
                    <List />
                    {t("文件队列")}
                    <em>{files.length}</em>
                  </h2>
                  {!!files.length && (
                    <button onClick={() => F([])}>
                      <Trash2 />
                      {t("清空")}
                    </button>
                  )}
                </div>
                {!files.length ? (
                  <div className="empty">
                    <Inbox />
                    {t("暂无文件，添加后将在这里显示")}
                  </div>
                ) : (
                  files.map((f, i) => (
                    <div
                      key={f.name + f.lastModified + i}
                      className="queueFile"
                    >
                      <div className="file">
                        <FileText />
                        <span className="truncate">{f.name}</span>
                        <small className="ml-auto">
                          {(f.size / 1024).toFixed(1)} KB · {t("待转换")}
                        </small>
                        <button
                          aria-label={t("移除")}
                          onClick={() => F(files.filter((_, n) => n !== i))}
                        >
                          <X />
                        </button>
                      </div>
                      <FileInfo
                        t={t}
                        file={f}
                        mode={mode}
                        range={ranges.get(f)?.input || ""}
                        onRange={(input, total) => {
                          setRanges((old) =>
                            new Map(old).set(f, { input, total }),
                          );
                          U("");
                        }}
                      />
                    </div>
                  ))
                )}
              </section>
            </div>
            <section className="card settings">
              <h2>
                <SlidersHorizontal />
                {t("转换设置")}
              </h2>
              <label>{t("mode")}</label>
              <div className="presetGrid">
                {["auto", "faithful", "ai", "offline"].map((k) => (
                  <button
                    key={k}
                    aria-pressed={k === mode}
                    onClick={() => preset(k)}
                  >
                    {t(k)}
                  </button>
                ))}
              </div>
              <p className="modeHint">{t(mode + "Hint")}</p>
              <button className="engineLine" onClick={manage}>
                <Monitor />
                <span>
                  {t("识别引擎")}
                  <strong>
                    {local ? engine : provider + " · " + (model || "—")}
                  </strong>
                </span>
                <ChevronDown />
              </button>
              <details
                className="advanced"
                open={mode === "custom" || undefined}
              >
                <summary>{t("advanced")}</summary>
                <label>{t("处理选项")}</label>
                {[
                  [FileText, t("原生提取"), t("原生说明"), native, setNative],
                  [
                    ScanText,
                    t("文字识别 (OCR)"),
                    t("识别图片和扫描件中的文字"),
                    ocr,
                    B,
                  ],
                  [
                    ChartColumn,
                    t("视觉理解"),
                    t("视觉说明"),
                    vision,
                    setVision,
                  ],
                  [
                    Image,
                    t("提取内嵌图片"),
                    t("保存文档中的图片到资源目录"),
                    extract,
                    E,
                  ],
                ].map(([Icon, title, desc, value, toggle]: any) => (
                  <button
                    className="option"
                    key={title}
                    role="switch"
                    aria-checked={value}
                    onClick={() => {
                      setMode("custom");
                      toggle(!value);
                      if (
                        value &&
                        ((toggle === B && !vision) ||
                          (toggle === setVision && !ocr))
                      )
                        K("");
                    }}
                  >
                    <Icon />
                    <span>
                      {title}
                      <small>{desc}</small>
                    </span>
                    <b />
                  </button>
                ))}
              </details>
              <details className="outputSettings">
                <summary>
                  {t("outputSettings")}
                  <small>
                    {labelLanguage === "auto"
                      ? t("labelAuto")
                      : labelLanguage === "interface"
                        ? t("labelUI")
                        : names[locales.indexOf(labelLanguage)]}
                  </small>
                </summary>
                <label htmlFor="labelLanguage">{t("labelLanguage")}</label>
                <div className="select flex items-center">
                  <select
                    id="labelLanguage"
                    value={labelLanguage}
                    onChange={(e) => setLabelLanguage(e.target.value)}
                  >
                    <option value="auto">{t("labelAuto")}</option>
                    <option value="interface">{t("labelUI")}</option>
                    {[1, 0, 6, 2, 3, 4, 5].map((i) => (
                      <option key={i} value={locales[i]}>
                        {names[i]}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </div>
                <small>{t("labelHelp")}</small>
                {(Object.keys(output) as Array<keyof typeof output>).map(
                  (k) => {
                    const disabled =
                      (k === "joinTables" && (!output.structure || !native)) ||
                      (k === "includeAnalysis" && !vision) ||
                      (k === "ocrLabel" && !ocr);
                    return (
                      <label className="outputItem" key={k}>
                        <input
                          type="checkbox"
                          name={k}
                          disabled={disabled}
                          checked={output[k] && !disabled}
                          onChange={() =>
                            setOutput((prev) => ({ ...prev, [k]: !prev[k] }))
                          }
                        />
                        {t(k)}
                      </label>
                    );
                  },
                )}
                <small>{t("outputHint")}</small>
              </details>
              {vision && (
                <div className="visionNote">
                  {local
                    ? t("选择视觉模型")
                    : t("整页提示").replace(
                        "{host}",
                        custom || loop ? base || "API" : provider,
                      )}
                </div>
              )}
              <div
                className={
                  "notice " + (!local && !loop && (ocr || vision) ? "warn" : "")
                }
              >
                <ShieldCheck />
                <div>
                  {local || !(ocr || vision)
                    ? t("本地处理，保护隐私")
                    : loop
                      ? t("本地模型")
                      : t("将使用云端识别")}
                  <small>
                    {local || !(ocr || vision)
                      ? t("文件仅在本机处理，不会上传至云端。")
                      : t(loop ? "本机服务提示" : "云端提示").replace(
                          "{host}",
                          custom || loop ? base || "API" : provider,
                        )}
                  </small>
                </div>
              </div>
              {restartFile && (
                <label className="resumeOption">
                  <input
                    type="checkbox"
                    checked={restartFile === persistFile}
                    disabled={busy}
                    onChange={(e) =>
                      persistPDF(e.target.checked ? restartFile : undefined)
                    }
                  />
                  <span>
                    {t("recoverChoice")}
                    <small>{t("recoverNotice")}</small>
                  </span>
                </label>
              )}
              <button
                className="primary w-full start"
                disabled={busy || !online}
                onClick={() => act(start)}
              >
                {busy
                  ? t("正在处理…")
                  : t(vision && local ? "center" : "开始转换")}{" "}
                <ArrowRight />
              </button>
            </section>
          </div>
        )}
      </main>
      <dialog
        className="modelDialog"
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          closeCenter(false);
        }}
      >
        <div className="settings">
          <div className="row">
            <h2>
              <SlidersHorizontal />
              {t("center")}
            </h2>
            <button onClick={() => closeCenter(false)}>
              <X />
            </button>
          </div>
          <small>{t("defaultAI")}</small>
          {profiles.length > 0 && (
            <div className="profiles">
              <strong>{t("模型配置")}</strong>
              {profiles.map((p) => (
                <div className="row" key={p.name}>
                  <button
                    className="truncate"
                    onClick={() => {
                      selectProfile(p);
                    }}
                  >
                    {p.name} · {p.provider}
                  </button>
                  <button
                    title={t("defaultAI")}
                    aria-label={t("defaultAI")}
                    className={favorite === p.name ? "active" : ""}
                    onClick={() =>
                      chooseDefault(favorite === p.name ? "" : p.name)
                    }
                  >
                    {favorite === p.name ? "★" : "☆"}
                  </button>
                  <button
                    aria-label={t("移除")}
                    onClick={() => {
                      if (favorite === p.name) chooseDefault("");
                      persist(profiles.filter((x) => x.name !== p.name));
                      if (name === p.name) {
                        setName("");
                        K("");
                      }
                    }}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
            </div>
          )}
          <label htmlFor="provider">{t("识别引擎")}</label>
          <div className="select">
            {local ? <Monitor /> : <Cloud />}
            <select
              id="provider"
              value={provider}
              onChange={(e) => {
                let p = e.target.value as typeof provider;
                setName("");

                P(p);
                M(models[p]);
                setBase(p === "loopback" ? "http://127.0.0.1:11434/v1" : "");
                K("");
                A("");
              }}
            >
              <option value="local">{t("本地识别 (Apple Vision)")}</option>
              <option value="cloudflare">Cloudflare Workers AI</option>
              <option value="openai">OpenAI</option>
              <option value="claude">Claude (Anthropic)</option>
              <option value="gemini">Gemini (Google)</option>
              <option value="deepseek">DeepSeek</option>
              <option value="grok">Grok (xAI)</option>
              <option value="loopback">
                {t("本地模型")} · Ollama / LM Studio
              </option>
              <option value="custom">
                {t("自定义接口")} · OpenAI compatible
              </option>
            </select>
            <ChevronDown />
          </div>
          {!local && (
            <>
              {(custom || loop) && (
                <>
                  <input
                    id="modelBase"
                    aria-label="Base URL"
                    placeholder="https://example.com/v1"
                    value={base}
                    onChange={(e) => {
                      setBase(e.target.value);
                      K("");
                    }}
                  />
                  <small>
                    {t("兼容提示")}{" "}
                    {loop ? "Ollama :11434 · LM Studio :1234" : "HTTPS · 443"}
                  </small>
                </>
              )}
              {provider === "cloudflare" && (
                <input
                  id="modelAccount"
                  placeholder="Account ID"
                  value={account}
                  onChange={(e) => {
                    A(e.target.value);
                    K("");
                  }}
                />
              )}
              <input
                id="modelKey"
                type="password"
                autoComplete="off"
                placeholder={t(
                  useSaved
                    ? "vaultSelected"
                    : loop
                      ? "密钥可选"
                      : "API Key · 仅本次使用",
                )}
                value={key}
                disabled={busy}
                onChange={(e) => {
                  K(e.target.value);
                  setVaultStatus("");
                  setVaultScope("");
                }}
              />
              {!loop && vaultAvailable && (
                <div className="credential">
                  {key.trim() ? (
                    <button
                      className="small"
                      disabled={busy}
                      onClick={() => act(() => credential("save"))}
                    >
                      {t("vaultSave")}
                    </button>
                  ) : useSaved ? (
                    <>
                      <button
                        className="small"
                        disabled={busy}
                        onClick={() => {
                          setVaultScope("");
                          setVaultStatus("");
                        }}
                      >
                        {t("vaultStop")}
                      </button>
                      <button
                        className="small"
                        disabled={busy}
                        onClick={() => act(() => credential("forget"))}
                      >
                        {t("vaultRemove")}
                      </button>
                    </>
                  ) : (
                    <button
                      className="small"
                      disabled={busy}
                      onClick={() => act(() => credential("select"))}
                    >
                      {t("vaultSelect")}
                    </button>
                  )}
                  <small role="status">{t(vaultStatus)}</small>
                </div>
              )}
              {picker}
              {!loop && <small className="modelCost">{t("modelCost")}</small>}
              <button
                className="small mt-2"
                disabled={busy || loadingModels || incompatible}
                onClick={() => act(testEngine)}
              >
                {t("测试图片识别")}
              </button>
              <small role="status">{t(test)}</small>
            </>
          )}
          <hr />
          {!local && (
            <details className="saveProfile">
              <summary>{t("保存配置")}</summary>
              <input
                value={name}
                maxLength={48}
                placeholder={t("配置名称")}
                onChange={(e) => setName(e.target.value)}
              />
              <small>{t("不保存密钥，同名覆盖")}</small>
              <button
                className="small mt-2"
                disabled={
                  !name.trim() ||
                  incompatible ||
                  !model.trim() ||
                  ((loop || custom) && (!base || /[?#@]/.test(base)))
                }
                onClick={() => {
                  persist([
                    {
                      name: name.trim(),
                      provider,
                      model: model.trim(),
                      base,
                      account,
                    },
                    ...profiles.filter((x) => x.name !== name.trim()),
                  ]);
                }}
              >
                {t("保存配置")}
              </button>
            </details>
          )}
          <details>
            <summary>{t("引擎检测与导出说明")}</summary>
            <p>{t("导出说明")}</p>
            {local && (
              <button
                className="small"
                disabled={busy}
                onClick={() => act(testEngine)}
              >
                {t("检测引擎")}
              </button>
            )}
            {local && t(test)}
          </details>

          <button
            className="primary"
            disabled={busy || (!local && (loadingModels || incompatible))}
            onClick={() => {
              if (validateSelection()) closeCenter(true);
            }}
          >
            {t("use")}
          </button>
        </div>
      </dialog>
      {help && (
        <div className="overlay" onClick={() => H(false)}>
          <section className="card" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2>{t("使用帮助")}</h2>
              <button onClick={() => H(false)}>
                <X />
              </button>
            </div>
            <small>DocuMind · v{version}</small>
            <UpdateCheck t={t} updates={updates} />
            {quick && (
              <p>
                {t("quickHint")} {t("quickLimit")}
              </p>
            )}
            <p>{t("帮助一")}</p>
            <p>{t("帮助二")}</p>
            <p>{t("帮助三")}</p>
          </section>
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
