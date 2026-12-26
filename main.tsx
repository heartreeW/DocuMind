import React, { useState as state, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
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
import words from "./languages.json";
const locales = ["zh-CN", "en", "ja", "fr", "it", "de", "zh-TW"];
const names = [
  "简体中文",
  "English",
  "日本語",
  "Français",
  "Italiano",
  "Deutsch",
  "繁體中文",
];
function translate(lang: number) {
  return (k: string) => (words as Record<string, string[]>)[k]?.[lang] ?? k;
}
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
type Item = {
  name: string;
  status: string;
  ok?: boolean;
  warnings?: number;
  folder: string;
};
type Job = { items: Item[]; done: boolean; id: string };
async function request(url: string, method = "GET", body?: BodyInit) {
  const r = await fetch(url, { method, headers, body });
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => null))?.detail || "操作失败，请检查本地服务",
    );
  return r.json();
}
function Results({
  url,
  item,
  lang,
}: {
  lang: number;
  url: string;
  item: Item;
}) {
  const t = translate(lang);
  const [original, setOriginal] = state("");
  const [tab, T] = state(0),
    [md, M] = state(""),
    [report, R] = state<any>(),
    [copied, C] = state(false);
  useEffect(() => {
    fetch(url + "preview/text.txt")
      .then((r) => (r.ok ? r.text() : ""))
      .then(setOriginal);
    fetch(url + "document.md")
      .then((r) => r.text())
      .then(M);
    request(url + "report.json").then(R);
  }, [url]);
  return (
    <section className="card min-w-0">
      <div className="row">
        <h2 className="truncate">{item.name}</h2>
        <a
          className="small"
          href={url + "document.md"}
          download={item.name + ".md"}
        >
          <Download />
          {t("下载 MD")}
        </a>
      </div>
      <div className="tabs">
        {[
          t("预览"),
          t("源码"),
          t("图片") + " " + (report?.images.length ?? ""),
          t("质量报告"),
          t("对照原文"),
          ...(report?.analysis?.length ? [t("视觉理解")] : []),
        ].map((t, i) => (
          <button
            key={i}
            className={tab === i ? "active" : ""}
            onClick={() => T(i)}
          >
            {t}
          </button>
        ))}
      </div>
      <div className={tab === 4 ? "compare" : ""}>
        {tab === 4 && report && (
          <aside className="read">
            <h3>{t("原始内容")}</h3>
            {report.pages ? (
              Array.from({ length: report.pages }, (_, i) => (
                <a
                  key={i}
                  href={url + "preview/" + (i + 1) + ".jpg"}
                  target="_blank"
                  rel="noreferrer"
                >
                  <img
                    loading="lazy"
                    src={url + "preview/" + (i + 1) + ".jpg"}
                  />
                </a>
              ))
            ) : original ? (
              <pre>{original}</pre>
            ) : (
              report.images.map((im: any) => (
                <img key={im.path} src={url + im.path} />
              ))
            )}
          </aside>
        )}
        <div className="read">
          {tab === 4 && <h3>Markdown</h3>}
          {tab === 0 || tab === 4 ? (
            <article>
              <Markdown
                remarkPlugins={[gfm]}
                components={{
                  a: ({ children }) => <span>{children}</span>,
                  img: ({ src }) =>
                    typeof src === "string" &&
                    /^assets\/(?:page-)?\d+\.\w+$/.test(src) ? (
                      <img src={url + src} />
                    ) : null,
                }}
              >
                {md}
              </Markdown>
            </article>
          ) : tab === 1 ? (
            <>
              <button
                className="small"
                onClick={async () => {
                  await navigator.clipboard.writeText(md);
                  C(true);
                  setTimeout(() => C(false), 1600);
                }}
              >
                {copied ? <Check /> : <Copy />}
                {t("复制")}
              </button>
              <pre>{md}</pre>
            </>
          ) : tab === 5 ? (
            report.analysis.map((a: any) => (
              <section key={a.path}>
                <h3>
                  {a.source} · {t("待核对")}
                </h3>
                <img src={url + a.path} />
                {a.text ? (
                  <article>
                    <Markdown
                      remarkPlugins={[gfm]}
                      components={{
                        img: () => null,
                        a: ({ children }) => <span>{children}</span>,
                      }}
                    >
                      {a.text}
                    </Markdown>
                  </article>
                ) : (
                  t(
                    a.status === "no_visual"
                      ? "无图表"
                      : a.status === "language_mismatch"
                        ? "语言不符"
                        : "解读失败",
                  )
                )}
              </section>
            ))
          ) : tab === 2 ? (
            <>
              {report?.images.length
                ? report.images.map((im: any) => (
                    <a key={im.path} href={url + im.path} download>
                      <img src={url + im.path} />
                      {im.source} · {t("下载原图")}
                    </a>
                  ))
                : t("暂无图片")}
            </>
          ) : (
            report && (
              <>
                <a
                  className="small"
                  href={url + "report.json"}
                  download={item.name + ".json"}
                >
                  <Download />
                  {t("下载 JSON")}
                </a>
                <p>
                  {t("图片")} {report.images.length} · {t("公式")}{" "}
                  {report.formulas.length} · {t("已恢复")}{" "}
                  {
                    report.formulas.filter((f: any) => f.status === "recovered")
                      .length
                  }
                </p>
                {report.images.some(
                  (im: any) => im.status === "needs_review",
                ) && <p>{t("图片识别内容需对照原图复核。")}</p>}
                {report.warnings.map((w: string, i: number) => (
                  <p key={i}>{w}</p>
                ))}
                <pre>{JSON.stringify(report, null, 2)}</pre>
              </>
            )
          )}
        </div>
      </div>
    </section>
  );
}
function App() {
  const [lang, setLang] = state(() => {
    const n = locales.indexOf(localStorage.getItem("documind.lang") || "en");
    return n < 0 ? 1 : n;
  });
  const [engine, setEngine] = state("Apple Vision");
  const t = (k: string) =>
    translate(lang)(k)
      .replaceAll("Apple Vision", engine)
      .replaceAll("Mac", engine === "RapidOCR" ? "PC" : "Mac");
  useEffect(() => {
    document.documentElement.lang = locales[lang];
    document.title = "DocuMind · " + translate(lang)("文档转 Markdown");
    localStorage.setItem("documind.lang", locales[lang]);
  }, [lang]);
  type Profile = {
    name: string;
    provider: keyof typeof models;
    model: string;
    base: string;
    account: string;
  };
  const [profiles, setProfiles] = state<Profile[]>(() =>
    JSON.parse(localStorage.getItem("documind.profiles") || "[]"),
  );
  const [name, setName] = state("");
  function persist(list: Profile[]) {
    localStorage.setItem("documind.profiles", JSON.stringify(list));
    setProfiles(list);
  }
  const [base, setBase] = state("");
  const [files, F] = state<File[]>([]),
    [drag, D] = state(false),
    [online, O] = state(false),
    [help, H] = state(false),
    [history, L] = state<Job[] | null>(null);
  const [provider, P] = state<keyof typeof models>("local"),
    [model, M] = state(models.local),
    [key, K] = state(""),
    [account, A] = state(""),
    [native, setNative] = state(true),
    [vision, setVision] = state(false),
    [ocr, B] = state(true),
    [extract, E] = state(true),
    [test, V] = state("");
  const [job, J] = state<Job | null>(null),
    [idx, I] = state(0),
    [busy, S] = state(false),
    [err, U] = state("");
  const input = useRef<HTMLInputElement>(null);
  const local = provider === "local",
    loop = provider === "loopback",
    custom = provider === "custom",
    cfg = {
      lang,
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
          setEngine(data.engine || "Apple Vision");
        })
        .catch(() => O(false));
    }
    ping();
    let t = setInterval(ping, 10000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    V("");
  }, [provider, key, account, model, base]);
  useEffect(() => {
    if (!job || job.done) return;
    const es = new EventSource(api + job.id);
    es.onmessage = (e) => {
      const d = JSON.parse(e.data);
      J({ ...d, id: job.id });
      if (d.done) {
        es.close();
        I(
          Math.max(
            0,
            d.items.findIndex((it: Item) => it.ok),
          ),
        );
        U(d.error || "");
      }
    };
    es.onerror = () => {
      U("进度连接中断，请从任务记录重新打开");
      es.close();
    };
    return () => es.close();
  }, [job?.id, job?.done]);
  function add(list: FileList) {
    const all = [...files, ...Array.from(list)];
    if (all.length > 20 || all.reduce((a, f) => a + f.size, 0) > 100 * 1048576)
      return U("每次最多 20 个文件，总计 100 MB");
    const invalid = all.find(
      (f) =>
        !f.size ||
        f.size > 30 * 1048576 ||
        !/[.](pdf|pptx|docx|xlsx|png|webp|jpe?g)$/i.test(f.name),
    );
    if (invalid) return U(invalid.name + " · " + t("格式或大小不符合要求"));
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
  async function testEngine() {
    const result = await request("/api/test", "POST", JSON.stringify(cfg));
    V(result.ok ? "图片测试通过" : result.error || "测试失败");
  }
  async function start() {
    if (!files.length) return input.current?.click();
    if (vision && local) return U("选择视觉模型");
    if (
      (vision || (ocr && !files.every((f) => /\.pdf$/i.test(f.name)))) &&
      !local &&
      (!model.trim() ||
        (!loop && !key.trim()) ||
        ((loop || custom) && !base.trim()) ||
        (provider === "cloudflare" && !account.trim()))
    )
      return U("请填写云端识别配置，或选择本地识别");
    const body = new FormData();
    files.forEach((f) => body.append("files", f));
    body.append(
      "config",
      JSON.stringify(
        ocr || vision
          ? cfg
          : { ...cfg, key: "", account: "", provider: "local", model: "" },
      ),
    );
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
    F([]);
  }
  function reset() {
    J(null);
    L(null);
    U("");
    K("");
  }
  async function remove(id: string) {
    if (!confirm(t("删除任务及其所有本地文件？进行中的转换也会停止。"))) return;
    await request(api + id, "DELETE");
    if (job?.id === id) J(null);
    if (history) L(await request("/api/history"));
  }
  const selected = job?.items[idx];
  return (
    <>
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
              onClick={() => act(async () => L(await request("/api/history")))}
            >
              <History />
              {t("任务记录")}
            </button>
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
                    ? t("转换结果")
                    : t("正在转换")
                  : t("文档转 Markdown")}
            </h1>
            <p>
              {history
                ? t("仅保留本次服务运行期间的任务，退出服务后自动清理。")
                : job
                  ? job.items.filter((i) => i.ok !== undefined).length +
                    " / " +
                    job.items.length +
                    " " +
                    t("个文件已处理")
                  : t(
                      "将办公文档和图片转换为结构化 Markdown，保留文字、表格和图片。",
                    )}
            </p>
          </div>
          {job && !history ? (
            <div className="flex gap-3">
              <button
                className="small"
                onClick={() => act(() => remove(job.id))}
              >
                <Trash2 />
                {job.done ? t("删除任务") : t("取消任务")}
              </button>
              {job.done && (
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
          ) : null}
        </div>
        {err && (
          <div role="alert">
            {t(err)}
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
                        U("");
                      }}
                    >
                      <span className="truncate">{h.items[0].name}</span> ·{" "}
                      {h.items.length} {t("个文件")}
                    </button>
                    <span className="ml-auto">
                      {h.done ? t("已结束") : t("处理中")}
                    </span>
                    <button onClick={() => act(() => remove(h.id))}>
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
                  onClick={() => I(i)}
                >
                  <FileText />
                  <span className="min-w-0">
                    <span className="block truncate">{it.name}</span>
                    <small>
                      {t(it.status)}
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
              <button className="small mt-5" onClick={reset}>
                <Plus />
                {t("新建转换")}
              </button>
            </section>
            {job.done && selected?.ok && (
              <Results
                lang={lang}
                key={job.id + idx}
                item={selected}
                url={api + job.id + "/" + selected.folder + "/"}
              />
            )}
          </div>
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
                  accept=".pdf,.docx,.xlsx,.pptx,.jpeg,.png,.jpg,.webp"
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
                    <div key={i} className="file">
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
                  ))
                )}
              </section>
            </div>
            <section className="card settings">
              <h2>
                <SlidersHorizontal />
                {t("转换设置")}
              </h2>
              {profiles.length > 0 && (
                <div className="profiles">
                  <strong>{t("模型配置")}</strong>
                  {profiles.map((p) => (
                    <div className="row" key={p.name}>
                      <button
                        className="truncate"
                        onClick={() => {
                          P(p.provider);
                          M(p.model);
                          A(p.account);
                          setBase(p.base);
                          setName(p.name);
                          K("");
                          V("");
                        }}
                      >
                        {p.name} · {p.provider}
                      </button>
                      <button
                        aria-label={t("移除")}
                        onClick={() => {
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
              <label>{t("识别引擎")}</label>
              <div className="select">
                {local ? <Monitor /> : <Cloud />}
                <select
                  value={provider}
                  onChange={(e) => {
                    let p = e.target.value as typeof provider;
                    setName("");
                    if (p === "local") setVision(false);
                    P(p);
                    M(models[p]);
                    setBase(
                      p === "loopback" ? "http://127.0.0.1:11434/v1" : "",
                    );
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
                        {loop
                          ? "Ollama :11434 · LM Studio :1234"
                          : "HTTPS · 443"}
                      </small>
                    </>
                  )}
                  <input
                    placeholder={t("模型名称")}
                    value={model}
                    onChange={(e) => M(e.target.value)}
                  />
                  {!custom && !loop && <small>{t("视觉要求")}</small>}
                  {provider === "cloudflare" && (
                    <input
                      placeholder="Account ID"
                      value={account}
                      onChange={(e) => A(e.target.value)}
                    />
                  )}
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder={t(loop ? "密钥可选" : "API Key · 仅本次使用")}
                    value={key}
                    onChange={(e) => K(e.target.value)}
                  />
                  <button
                    className="small mt-2"
                    disabled={busy}
                    onClick={() => act(testEngine)}
                  >
                    {t("测试图片识别")}
                  </button>
                  {t(test)}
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
                [ChartColumn, t("视觉理解"), t("视觉说明"), vision, setVision],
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
              <button
                className="primary w-full start"
                disabled={busy || !online || (vision && local)}
                onClick={() => act(start)}
              >
                {busy ? t("正在处理…") : t("开始转换")} <ArrowRight />
              </button>
            </section>
          </div>
        )}
      </main>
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
