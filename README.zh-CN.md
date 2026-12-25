<p align="center"><img src="public/logo.svg" width="80" alt="DocuMind"></p>
<h1 align="center">DocuMind</h1>
<p align="center"><strong>Any Document. Any Model. Structured Knowledge.</strong></p>
<p align="center">v0.2.0 Beta 1 · macOS · 7 种界面语言</p>

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**在 Mac 上将文档和图片转换为 Markdown。** 默认使用 Apple Vision，无需 API Key。导出前可对照原图检查文字，并核对表格计算结果。

![转换工作台](assets/screenshots/workspace-zh-CN.png)

[引擎设置](assets/screenshots/engines.png) · [预览](assets/screenshots/preview.png) · [质量报告](assets/screenshots/report.png)

## 第一次转换

1. 已配置好环境的 Mac 可双击 [启动 DocuMind.command](启动%20DocuMind.command)，保持终端窗口开启。首次从源码安装请先看[安装指南](docs/installation.md)，需要 Python 3.12、Node.js 22 和 macOS 命令行工具。
2. 打开[工作台](http://127.0.0.1:8765/)，从右上角选择「简体中文」。拖入文件，保留默认的 Apple Vision，点击**开始转换**。
3. 点击**对照原文**，并排查看原始内容和 Markdown，在**质量报告**中检查提醒和待复核公式。
4. 选择**下载完整 ZIP**，保留图片和报告。单独下载 MD 只包含正文和图片相对链接。

首次打开默认为英语，还可切换简体中文、繁體中文、日语、法语、意大利语和德语。浏览器记住语言偏好。自动生成的标题跟随转换时的语言，文档正文不自动翻译。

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

- **Apple Vision** 在本机运行，已通过样本测试。
- **本地模型** 可连接已启动的 Ollama 或 LM Studio 等兼容服务，已用模拟服务验证调用流程。
- **云端与自定义接口** 包括 OpenAI、Cloudflare、Claude、Gemini、DeepSeek、Grok 和兼容接口。请求格式经过模拟测试，尚未使用真实云端密钥验证。请用视觉模型执行**测试图片识别**，纯文本模型无法识别图片。

使用外部服务前请阅读[引擎配置](docs/providers.md)。外部识别会向所选服务发送图片或扫描页，可能计费。API Key 仅临时使用。请只处理来源可信的文件。

## 保存和清理

ZIP 中的 `manifest.json` 对应各编号目录。成功转换的目录包含 `document.md`、`report.json` 和图片资源（如有）。请保持 `assets/` 的相对位置。在**任务记录**可删除单项任务。按 Control+C 正常退出服务会清理本次任务，请先下载。异常退出可能留下临时文件。

## 桌面测试版

Apple Silicon 用户可双击 DocuMind.app，通过菜单栏打开或退出。模型配置保存在浏览器中，不含密钥。对照原文展示 PDF 页面、图片或 Office 文字与单元格。应用仅本地签名，尚未公证。分发许可证待定。

[安装](docs/installation.md) · [模型](docs/providers.md) · [常见问题](docs/faq.md) · [架构](docs/architecture.md) · [安全](SECURITY.md) · [开发](CONTRIBUTING.md) · [版本记录](CHANGELOG.md)
