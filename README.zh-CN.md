<p align="center"><img src="public/logo.svg" width="80" alt="DocuMind"></p>
<h1 align="center">DocuMind</h1>
<p align="center"><strong>Any Document. Any Model. Structured Knowledge.</strong></p>
<p align="center">v0.4.0-dev.1 · Windows x64 / macOS arm64 · 7 种界面语言</p>

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**在本机将文档和图片转为 Markdown。** macOS 使用 Apple Vision，Windows 使用 RapidOCR，均无需密钥。

## 安装 v0.4.0-dev.1

[下载预发布版](https://github.com/heartreeW/DocuMind/releases/tag/v0.4.0-dev.1)。Windows x64 用户运行 Setup，Apple Silicon 用户打开 DMG 后将 DocuMind 拖入 Applications。下方截图来自 v0.2.0 Beta 2。

1. 拖入文件后，**自动模式**在本机分析文档，按需使用 OCR。**原文保真**保留内嵌图片，只识别扫描页和独立图片。**纯本地**识别所有提取的图片。
2. 需要模型解读图表时，在**模型中心**配置模型，选择 **AI 增强**。星标可设为首选，保存配置时不保存密钥。
3. 在**质量报告**点击公式单元格或可疑文字，跳到相应位置对照原文。检查可能误报或漏报，请核对专名、单位和数值。
4. 编辑 Markdown 后，在编辑区按 Ctrl+S 或 ⌘S 保存。退出前下载更新后的 ZIP。报告保留首次转换的识别记录，编辑后不重新计算。

![转换工作台](assets/screenshots/workspace-zh-CN.png)

[引擎设置](assets/screenshots/engines.png) · [预览](assets/screenshots/preview.png) · [质量报告](assets/screenshots/report.png)

## 第一次转换 · v0.2.0 Beta 2

1. [下载安装包](https://github.com/heartreeW/DocuMind/releases)。Windows 运行 Setup，Mac 打开 DMG 后将应用拖入 Applications。
2. 打开[工作台](http://127.0.0.1:8765/)，从右上角选择「简体中文」。拖入文件，保留默认的 Apple Vision / RapidOCR，点击**开始转换**。
3. 点击**对照原文**，并排查看原始内容和 Markdown，在**质量报告**中检查提醒和待复核公式。
4. 选择**下载完整 ZIP**，保留图片和报告。单独下载 MD 只包含正文和图片相对链接。

首次打开默认为英语，还可切换简体中文、繁體中文、日语、法语、意大利语和德语。浏览器记住语言偏好。v0.3 安装版的辅助标签跟随转换时的界面语言。正文保留原文。

### dev.2 源码版的 PDF 校对

保留文档结构时，程序可合并相邻页边界处列线对齐、重复表头或数字列模式一致的有框表格，包括上一页只留下表头的情况。在**质量报告**中点选记录，即可放大对应原表并定位到 Markdown 数据行。需要分开时，在转换前关闭**合并匹配的 PDF 跨页表格**。

原文保真模式会检查只有页眉或页脚带文字层、正文为大幅扫描图的页面。间隔清晰的双栏正文可按先左后右排列。复杂版面、合并单元格、数字和字母混淆处请对照原文。扫描图片里的表格不适用上述原生表格合并规则。

## v0.4 开发版的输出设置

新任务默认根据原文生成辅助标签。可在**输出设置**中改为跟随界面或指定语言。短文本、混合语言和不支持的语言可能需要手动选择，无法判断时使用英语。切换界面语言不会改写已有 Markdown。

默认保留图片和文档结构。程序尝试按箭头还原简单的横向流程图，复杂图表请对照原图。关闭图片导出时，Markdown 不含自动生成的图片链接，ZIP 不含图片，任务清理前仍可在应用内查看原图。OCR 标题、AI 解读和复核提示均可选。JSON 报告仍可能包含识别文字和模型输出。

## 哪些内容需要核对

| 输入 | 输出与限制 |
| --- | --- |
| PDF | 按页提取文字，无文本层的页面会渲染为图片进行识别。请核对阅读顺序和复杂表格。 |
| DOCX、PPTX | 按解析顺序插入图片，浮动对象位置可能变化。 |
| XLSX | 按工作表生成表格，记录公式与缓存。仅独立复算同一工作表中两个数值单元格直接相除的公式。 |
| PNG、JPG、JPEG、WEBP | 保留原图，可选文字识别。请对照原图核实人名、数字和手写内容。 |

[示例表格](assets/screenshots/preview.png)里，215 株幼苗存活了 185 株。公式 `=E2/D2` 没有缓存值，程序按原表精度显示为 86.0%。[报告](assets/screenshots/report.png)保留了公式、输入值和计算结果，原文件不变。

**处理上限** · 每批最多 20 个文件，每个 30 MB，合计 100 MB。每份 PDF 最多 300 页，每份文件最多处理 100 张图片，单文件超时 6 分钟。请先解除加密。

## 选择识别引擎

- **Windows x64** · RapidOCR   /   **macOS arm64** · Apple Vision
- **本地模型** 可连接已启动的 Ollama 或 LM Studio 等兼容服务，已用模拟服务验证调用流程。
- **云端与自定义接口** 包括 OpenAI、Cloudflare、Claude、Gemini、DeepSeek、Grok 和兼容接口。请求格式经过模拟测试，尚未使用真实云端密钥验证。请用视觉模型执行**测试图片识别**，纯文本模型无法识别图片。

使用外部服务前请阅读[引擎配置](docs/providers.md)。外部识别会向所选服务发送图片或扫描页，可能计费。API Key 仅临时使用。请只处理来源可信的文件。

## 保存和清理

ZIP 中的 `manifest.json` 对应各编号目录。成功转换的目录包含 `document.md`、`report.json` 和图片资源（如有）。请保持 `assets/` 的相对位置。在**任务记录**可删除单项任务。按 Control+C 正常退出服务会清理本次任务，请先下载。异常退出可能留下临时文件。

## 桌面测试版

Windows 请保留控制台，按 Ctrl+C 退出。Mac 使用菜单栏退出。Windows 安装包未签名，Mac 应用仅本地签名、未公证。

[安装](docs/installation.md) · [模型](docs/providers.md) · [常见问题](docs/faq.md) · [架构](docs/architecture.md) · [安全](SECURITY.md) · [开发](CONTRIBUTING.md) · [版本记录](CHANGELOG.md)
