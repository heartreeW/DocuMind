# Configure recognition

Open **Models** to configure and test a vision model. Save a named profile and star it to select it when entering **AI enhanced** from a local mode. Browser profiles retain endpoint, account ID and model ID. Re-enter the key after switching profiles or submitting a job. Automatic, Source fidelity and Local only use the built-in engine.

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

Use an OpenAI-compatible base such as `https://example.org/v1`. Replace the example with the provider’s URL. DocuMind adds `/chat/completions` and sends the image as an inline PNG. The endpoint must accept this input. Muse can be configured here if the particular service implements this protocol.

Use a public HTTPS host on port 443. Leave credentials, query strings and the route suffix out of the URL. The adapter rejects private destinations and does not follow redirects.

## Test before conversion

**Test image recognition** sends a generated image with five random digits. The answer must match the digits. External engines repeat this check when a file needs model recognition. A failed test can indicate an incorrect URL, credentials, a model without image input, or a response with extra text. A pass only confirms this example. Compare extracted numbers and tables with the originals.

模型测试会发送随机数字图片，正式识别前还会再次测试。请核对服务地址、模型 ID 和密钥。使用第三方接口可能计费，请勿发送敏感文件。
