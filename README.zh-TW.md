<p align="center"><img src="public/logo.svg" width="80" alt="DocuMind"></p>
<h1 align="center">DocuMind</h1>
<p align="center"><strong>Any Document. Any Model. Structured Knowledge.</strong></p>
<p align="center">v0.2.0 Beta 1 · macOS · 7 種介面語言</p>

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**在 Mac 上將文件與圖片轉換為 Markdown。** 預設使用 Apple Vision，無須 API 金鑰。匯出前可對照原圖檢查文字，並核對試算表的計算結果。

![轉換工作台](assets/screenshots/workspace-zh-TW.png)

[引擎設定](assets/screenshots/engines.png) · [預覽](assets/screenshots/preview.png) · [品質報告](assets/screenshots/report.png)

## 第一次轉換

1. 已設定好環境的 Mac 可按兩下 [启动 DocuMind.command](启动%20DocuMind.command)，並保持終端機視窗開啟。首次從原始碼安裝請先看[安裝指南](docs/installation.md)，需要 Python 3.12、Node.js 22 和 macOS 命令列工具。
2. 開啟[工作台](http://127.0.0.1:8765/)，從右上角選擇「繁體中文」。拖入檔案，保留預設的 Apple Vision，點選**開始轉換**。
3. 點選**對照原文**，並排查看原始內容與 Markdown，在**品質報告**中檢查提醒與待核對的公式。
4. 選擇**下載完整 ZIP**，保留圖片與報告。單獨下載 MD 僅包含正文與圖片相對連結。

首次開啟預設為英語，還可切換簡體中文、繁體中文、日語、法語、義大利語與德語。瀏覽器會記住語言偏好。自動產生的標題會沿用轉換時的語言，文件正文不會自動翻譯。

## 哪些內容需要核對

| 輸入 | 輸出與限制 |
| --- | --- |
| PDF | 逐頁擷取文字，沒有文字層的頁面會轉為圖片進行辨識。請核對閱讀順序與複雜表格。 |
| DOCX、PPTX | 依解析順序插入圖片，浮動物件位置可能改變。 |
| XLSX | 依工作表產生表格，記錄公式與快取。僅獨立驗算同一工作表中兩個數值儲存格直接相除的公式。 |
| PNG、JPG、JPEG、WEBP | 保留原圖，可選擇文字辨識。請對照原圖核實人名、數字與手寫內容。 |

[範例表格](assets/screenshots/preview.png)中，215 株幼苗存活了 185 株。公式 `=E2/D2` 沒有快取值，程式依原表精度顯示為 86.0%。[報告](assets/screenshots/report.png)保留公式、輸入值與計算結果，原始檔案不變。

**處理上限** · 每批最多 20 個檔案，每個 30 MB，合計 100 MB。每份 PDF 最多 300 頁，每份檔案最多處理 100 張圖片，單一檔案逾時上限 6 分鐘。請先解除加密。

## 選擇辨識引擎

- **Apple Vision** 在本機執行，已通過範例測試。
- **本機模型** 可連線至已啟動的 Ollama 或 LM Studio 等相容服務，已使用模擬服務驗證流程。
- **雲端與自訂 API** 包括 OpenAI、Cloudflare、Claude、Gemini、DeepSeek、Grok 與相容服務。請求格式已通過模擬測試，尚未使用實際雲端金鑰驗證。請使用視覺模型執行**測試圖片辨識**，純文字模型無法辨識圖片。

使用外部服務前請閱讀[引擎設定](docs/providers.md)。外部辨識會向所選服務傳送圖片或掃描頁面，可能產生費用。API 金鑰僅供暫時使用。請只處理來源可信的檔案。

## 儲存與清理

ZIP 中的 `manifest.json` 對應各編號資料夾。成功轉換的資料夾包含 `document.md`、`report.json` 與圖片資源（如有）。請保留 `assets/` 的相對位置。在**任務紀錄**可刪除單一任務。按 Control+C 正常關閉服務會清除本次任務，請先下載。異常結束可能留下暫存檔案。

## 桌面測試版

Apple Silicon 使用者可按兩下 DocuMind.app，透過選單列開啟或結束。模型設定儲存於瀏覽器，不含金鑰。對照原文可查看 PDF 頁面、圖片或 Office 文字與儲存格。應用程式僅在本機簽署，尚未公證。授權條款待定。

[安裝](docs/installation.md) · [模型](docs/providers.md) · [常見問題](docs/faq.md) · [架構](docs/architecture.md) · [安全](SECURITY.md) · [開發](CONTRIBUTING.md) · [版本紀錄](CHANGELOG.md)
