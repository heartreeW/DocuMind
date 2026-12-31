# Configure recognition

Open **Models** to configure and test a vision model. Save a named profile and star it to select it when entering **AI enhanced** from a local mode. Browser profiles retain endpoint, account ID and model ID. Re-enter a temporary key after switching profiles or submitting a job. In v0.6.0-dev.2 you can also select a saved key explicitly. Automatic, Source fidelity and Local only use the built-in engine.

## Choose a model / 选择模型

In the full workspace, open **Models** and select your provider. You can select a built-in example before entering a key. Examples are for reference and do not confirm account access. Enter the credentials, then click **Load models**. This requests the catalog without sending a document or image. You can search lists with more than ten entries. Selecting an entry fills the model ID. Refreshing keeps the current ID. If a refresh fails, the previous list stays visible with a warning.

DocuMind groups models by their declared image input capabilities. Text-only models and other models that explicitly exclude images are disabled in the list. Known examples are marked as references if metadata is missing. Unverified models can still be tested. Only a successful five-digit test gets a verified label, which clears when you change the key, provider, account or endpoint. Loading the list never sends test images. Run **Test image recognition** before converting. If the service does not offer a catalog or the key lacks listing permission, enter the model ID manually. A successful conversion may use local fallback. Check the quality report to confirm which engine ran.

在**完整工作台**打开**模型中心**，选择服务商。内置厂商可先选择参考模型，填写密钥后点**获取模型**，查看账号返回的列表。Cloudflare 还需填写 Account ID，本地模型可以不填密钥。获取列表时不会发送图片或文档。列表超过 10 项时可以搜索，选中后会自动填写模型 ID。刷新列表会保留当前 ID。刷新失败时，界面会提示你当前显示的是上次成功获取的列表。

列表按厂商声明的图片输入能力分组，仅文字和明确不支持图片的模型会置灰。标有「参考」的模型来自内置示例，不代表账号有权限。「待验证」表示服务商没有提供足够的信息。获取列表不会自动发送测试图片。点击**测试图片识别**并正确识别随机数字后，当前模型会标为「读图实测通过」。更换服务商、密钥、账号或地址后会清除实测标记。如果接口没有提供模型列表，或密钥缺少查询权限，仍可手动填写模型 ID。转换成功时也可能使用了本地识别，请在质量报告中核对实际引擎。

| Selection | Setup | Verification in this release |
| --- | --- | --- |
| Apple Vision | Default macOS helper | Real local sample conversion |
| OpenAI, Gemini, Grok, DeepSeek | API key and vision model ID | Mocked Chat Completions requests |
| Claude | Anthropic key and model ID | Mocked Messages request |
| Cloudflare Workers AI | Account ID, token and model ID | Mocked compatible request |
| Local model | Start a compatible server, then load its vision model | Local simulation |
| Custom API | Public HTTPS base URL, key and vision model ID | Mocked request and address checks |

## Local connection

For Ollama try `http://127.0.0.1:11434/v1`. For LM Studio try `http://127.0.0.1:1234/v1`. Use the actual port on your Mac. The local adapter accepts HTTP on localhost or 127.0.0.1, ports 1024–65535 except 8765. The key is optional. Check whether your server forwards requests elsewhere.

## Custom connection

Use an OpenAI-compatible base such as `https://example.org/v1`. Replace the example with the provider’s URL. DocuMind appends `/models` for listing. For recognition it adds `/chat/completions` and sends the image as an inline PNG. The endpoint must accept this input. Muse can be configured here if the particular service implements this protocol.

Use a public HTTPS host on port 443. Leave credentials, query strings and the route suffix out of the URL. The adapter rejects private destinations and does not follow redirects.

## Test before conversion

**Test image recognition** sends a generated image with five random digits. The answer must match the digits. External engines repeat this check when a file needs model recognition. A failed test can indicate an incorrect URL, credentials, a model without image input, or a response with extra text. A pass only confirms this example. Compare extracted numbers and tables with the originals.

模型测试会发送随机数字图片，正式识别前还会再次测试。请核对服务地址、模型 ID 和密钥。使用第三方接口可能计费，请勿发送敏感文件。

## System credentials / 系统凭据

In the development build you can choose **Save in system key store** and confirm the destination. The same provider, endpoint and account share a key across models. Saving again replaces the previous key. **Stop using saved key** detaches it for this session. **Delete saved key** removes it from the operating system. Local model endpoints use temporary keys only. If the operating system denies access, type a temporary key. A model list or a previous test does not guarantee future access.

开发版默认临时使用密钥。输入密钥后点「存入系统凭据库」，确认服务商、地址和账号。同一接口和账号下的模型共用一把密钥，再次保存会替换。切换后可点「使用本机已存密钥」。停用只断开当前选择，删除需单独确认。系统拒绝访问时可以手动填写。本地模型仅使用临时密钥。
