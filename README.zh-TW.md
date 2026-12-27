<p align="center"><img src="public/logo.svg" width="80" alt="DocuMind"></p>
<h1 align="center">DocuMind</h1>
<p align="center"><strong>Any Document. Any Model. Structured Knowledge.</strong></p>
<p align="center">v0.4.0-dev.1 · Windows x64 / macOS arm64 · 7 種介面語言</p>

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**在本機將文件與圖片轉為 Markdown。** macOS 使用 Apple Vision，Windows 使用 RapidOCR，皆不需金鑰。

## 安裝 v0.4.0-dev.1

[下載預發佈版](https://github.com/heartreeW/DocuMind/releases/tag/v0.4.0-dev.1)。Windows x64 使用者執行 Setup，Apple Silicon 使用者開啟 DMG 後將 DocuMind 拖入 Applications。下方截圖來自 v0.2.0 Beta 2。

1. 拖入檔案後，**自動模式**會在本機分析文件，視需要使用 OCR。**原文保真**保留內嵌圖片，只辨識掃描頁及獨立圖片。**純本機**辨識所有擷取的圖片。
2. 需要模型解讀圖表時，在**模型中心**設定模型，選擇 **AI 增強**。星號可設為首選，儲存設定時不會儲存金鑰。
3. 在**品質報告**點選公式儲存格或可疑文字，跳到對應位置核對原文。檢查可能誤報或漏報，請核對專有名詞、單位與數值。
4. 編輯 Markdown 後，在編輯區按 Ctrl+S 或 ⌘S 儲存。結束前請下載更新後的 ZIP。報告保留首次轉換的辨識記錄，編輯後不重新計算。

![轉換工作台](assets/screenshots/workspace-zh-TW.png)

[引擎設定](assets/screenshots/engines.png) · [預覽](assets/screenshots/preview.png) · [品質報告](assets/screenshots/report.png)

## 第一次轉換 · v0.2.0 Beta 2

1. [下載安裝檔](https://github.com/heartreeW/DocuMind/releases)。Windows 執行 Setup，Mac 開啟 DMG 後將應用程式拖入 Applications。
2. 開啟[工作台](http://127.0.0.1:8765/)，從右上角選擇「繁體中文」。拖入檔案，保留預設的 Apple Vision / RapidOCR，點選**開始轉換**。
3. 點選**對照原文**，並排查看原始內容與 Markdown，在**品質報告**中檢查提醒與待核對的公式。
4. 選擇**下載完整 ZIP**，保留圖片與報告。單獨下載 MD 僅包含正文與圖片相對連結。

首次開啟預設為英語，還可切換簡體中文、繁體中文、日語、法語、義大利語與德語。瀏覽器會記住語言偏好。v0.3 安裝版的輔助標籤會沿用轉換時的介面語言。正文保留原文。

### dev.2 原始碼版的 PDF 核對

保留文件結構時，程式可合併相鄰頁面交界處欄線對齊、重複表頭或數字欄位模式一致的有框表格，包含前一頁僅留下表頭的情況。在**品質報告**點選記錄，即可放大對應原表並定位到 Markdown 資料列。若要分開，請在轉換前關閉**合併相符的 PDF 跨頁表格**。

原文保真模式會檢查只有頁首或頁尾帶文字層、內文是大幅掃描圖的頁面。間隔清楚的雙欄內文可按先左後右排列。複雜版面、合併儲存格、數字與字母混淆處請核對原文。掃描圖片內的表格不適用上述原生表格合併規則。

## v0.4 開發版的輸出設定

新任務預設依原文產生輔助標籤。可在**輸出設定**中改為跟隨介面或指定語言。短文、混合語言或未支援的語言可能需要手動選擇，無法判斷時使用英文。切換介面語言不會改寫已儲存的 Markdown。

預設保留圖片與文件結構。程式嘗試依箭頭還原簡單的橫向流程圖，複雜圖表請核對原圖。關閉圖片匯出時，Markdown 不含自動產生的圖片連結，ZIP 不含圖片，清除任務前仍可在應用程式中查看原圖。OCR 標題、AI 解讀和複核提示均可選。JSON 報告仍可能包含辨識文字與模型輸出。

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

- **Windows x64** · RapidOCR   /   **macOS arm64** · Apple Vision
- **本機模型** 可連線至已啟動的 Ollama 或 LM Studio 等相容服務，已使用模擬服務驗證流程。
- **雲端與自訂 API** 包括 OpenAI、Cloudflare、Claude、Gemini、DeepSeek、Grok 與相容服務。請求格式已通過模擬測試，尚未使用實際雲端金鑰驗證。請使用視覺模型執行**測試圖片辨識**，純文字模型無法辨識圖片。

使用外部服務前請閱讀[引擎設定](docs/providers.md)。外部辨識會向所選服務傳送圖片或掃描頁面，可能產生費用。API 金鑰僅供暫時使用。請只處理來源可信的檔案。

## 儲存與清理

ZIP 中的 `manifest.json` 對應各編號資料夾。成功轉換的資料夾包含 `document.md`、`report.json` 與圖片資源（如有）。請保留 `assets/` 的相對位置。在**任務紀錄**可刪除單一任務。按 Control+C 正常關閉服務會清除本次任務，請先下載。異常結束可能留下暫存檔案。

## 桌面測試版

Windows 請保留主控台，按 Ctrl+C 結束。Mac 使用選單列結束。Windows 安裝檔未簽署，Mac 應用程式僅在本機簽署、未公證。

[安裝](docs/installation.md) · [模型](docs/providers.md) · [常見問題](docs/faq.md) · [架構](docs/architecture.md) · [安全](SECURITY.md) · [開發](CONTRIBUTING.md) · [版本紀錄](CHANGELOG.md)
