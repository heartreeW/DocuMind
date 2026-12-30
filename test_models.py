import unittest
from unittest.mock import patch

import httpx

from provider import list_models


class ModelLists(unittest.TestCase):
    def setUp(self):
        self.requests = []
        self.replies = []
        self.cfg = {
            "key": "demo-token",
            "account": "a" * 32,
            "base": "https://models.example/v1",
        }
        self.enterContext(
            patch("httpx.HTTPTransport.handle_request", side_effect=self.reply)
        )

    def reply(self, request):
        self.requests.append(request)
        self.assertEqual(request.method, "GET")
        self.assertFalse(request.content)
        self.assertNotIn("demo-token", str(request.url))
        result = self.replies.pop(0)
        if isinstance(result, Exception):
            raise result
        if isinstance(result, httpx.Response):
            return result
        return httpx.Response(200, json=result)

    def fetch(self, provider, **params):
        return list_models({**self.cfg, "provider": provider, **params})

    def test_bearer_and_local(self):
        for provider, url in [
            ("openai", "https://api.openai.com/v1/models"),
            ("deepseek", "https://api.deepseek.com/models"),
            ("grok", "https://api.grok.com/v1/language-models"),
        ]:
            with self.subTest(provider=provider):
                self.replies.append(
                    {
                        "data": [
                            {"id": "beta"},
                            {"id": "a"},
                            {"id": "a"},
                            None,
                            {"id": "bad\nvalue"},
                            {"id": 12},
                            {"id": "demo-token"},
                        ]
                    }
                )
                self.assertEqual(self.fetch(provider), {"models": ["a", "beta"]})
                self.assertEqual(str(self.requests[-1].url), url)
                self.assertEqual(
                    self.requests[-1].headers["Authorization"], "Bearer demo-token"
                )
        self.replies.append({"data": [{"id": "local:v2"}]})
        self.assertEqual(
            self.fetch("loopback", key="", base="http://localhost:11434"),
            {"models": ["local:v2"]},
        )
        self.assertEqual(str(self.requests[-1].url), "http://127.0.0.1:11434/v1/models")
        self.assertNotIn("Authorization", self.requests[-1].headers)

    @patch(
        "provider.socket.getaddrinfo",
        return_value=[(0, 0, 0, "", ("93.184.216.34", 443))],
    )
    def test_custom_pinning(self, dns):
        self.replies.append({"data": []})
        self.assertEqual(self.fetch("custom"), {"models": []})
        req = self.requests[0]
        self.assertEqual(str(req.url), "https://93.184.216.34/v1/models")
        self.assertEqual(req.headers["Host"], "models.example")
        self.assertEqual(req.extensions["sni_hostname"], "models.example")
        self.assertEqual(req.headers["Authorization"], "Bearer demo-token")

    def test_pagination_and_headers(self):
        for kind, param in [("claude", "after_id"), ("openai", "after")]:
            self.replies.extend(
                [
                    {"data": [{"id": "one"}], "has_more": True, "last_id": "one"},
                    {"data": [{"id": "two"}]},
                ]
            )
            self.assertEqual(self.fetch(kind), {"models": ["one", "two"]})
            req = self.requests[-1]
            self.assertEqual(req.url.params[param], "one")
            if kind == "claude":
                self.assertEqual(req.url.host, "api.anthropic.com")
                self.assertEqual(req.headers["x-api-key"], "demo-token")
                self.assertEqual(req.headers["anthropic-version"], "2023-06-01")
                self.assertNotIn("Authorization", req.headers)
        self.replies.extend(
            [
                {
                    "models": [
                        {
                            "name": "models/skip",
                            "supportedGenerationMethods": ["embedContent"],
                        }
                    ],
                    "nextPageToken": "next",
                },
                {
                    "models": [
                        {
                            "name": "models/g",
                            "supportedGenerationMethods": ["generateContent"],
                        }
                    ]
                },
            ]
        )
        self.assertEqual(self.fetch("gemini"), {"models": ["g"]})
        req = self.requests[-1]
        self.assertEqual(
            str(req.url),
            "https://generativelanguage.googleapis.com/v1beta/models?pageToken=next",
        )
        self.assertEqual(req.headers["x-goog-api-key"], "demo-token")
        self.assertNotIn("Authorization", req.headers)
        self.replies.extend(
            [
                {
                    "result": [{"id": "uuid", "name": "@cf/m"}],
                    "result_info": {"total_pages": 2},
                },
                {"result": [{"name": "@cf/n"}]},
            ]
        )
        self.assertEqual(self.fetch("cloudflare"), {"models": ["@cf/m", "@cf/n"]})
        self.assertEqual(
            str(self.requests[-1].url),
            "https://api.cloudflare.com/client/v4/accounts/"
            + "a" * 32
            + "/ai/models/search?page=2",
        )

    def test_unsupported_and_invalid(self):
        for cfg in [
            None,
            [],
            {"key": 123},
            {"provider": "openai"},
            {"provider": "loopback", "base": "http://localhost:8765"},
            {"provider": "custom", "base": "http://bad.example", "key": "k"},
            {"provider": "cloudflare", "key": "k", "account": "bad"},
        ]:
            self.assertTrue(list_models(cfg)["error"])
        self.assertFalse(self.requests)
        for status, reason in [
            (401, "auth_failed"),
            (403, "access_denied"),
            (429, "rate_limit"),
            (404, "listFailed"),
            (302, "listFailed"),
        ]:
            self.replies.append(
                httpx.Response(
                    status,
                    text="demo-token",
                    headers={"Location": "https://example.org"},
                )
            )
            self.assertEqual(self.fetch("openai"), {"models": [], "error": reason})
        for reply in [
            {"data": "bad"},
            httpx.Response(200, content=b"x" * 2100000),
            httpx.Response(200, text="demo-token"),
            httpx.ReadTimeout("timeout"),
        ]:
            self.replies.append(reply)
            self.assertTrue(self.fetch("openai")["error"])

    def test_declared_image_inputs(self):
        self.replies.append(
            {
                "data": [
                    {"id": "v", "capabilities": {"image_input": {"supported": True}}},
                    {"id": "n", "capabilities": {"image_input": {"supported": False}}},
                    {"id": "unknown-vision", "capabilities": None},
                    {"id": "unknown", "output_modalities": ["image"]},
                    {"id": "weird", "input_modalities": ["text", None]},
                    {"id": "text", "architecture": {"input_modalities": ["text"]}},
                    {"id": "audio", "input_modalities": ["audio", "text"]},
                    {"id": "local", "capabilities": {"vision": True}},
                ]
            }
        )
        result = self.fetch("claude")
        self.assertEqual(len(result["models"]), 8)
        self.assertEqual(
            result["imageSupport"],
            {
                "v": "image",
                "n": "noImage",
                "text": "text",
                "audio": "noImage",
                "local": "image",
            },
        )
        for provider, field in [("grok", "models"), ("deepseek", "data")]:
            self.replies.append(
                {
                    field: [
                        {"id": "v", "input_modalities": ["TEXT", "IMAGE"]},
                        {"id": "t", "input_modalities": ["text"]},
                    ]
                }
            )
            self.assertEqual(
                self.fetch(provider)["imageSupport"], {"v": "image", "t": "text"}
            )

    def test_metadata_survives_pagination(self):
        self.replies.extend(
            [
                {
                    "data": [{"id": "one", "input_modalities": ["text"]}],
                    "has_more": True,
                    "last_id": "one",
                },
                {"data": [{"id": "two", "input_modalities": ["text", "image"]}]},
            ]
        )
        self.assertEqual(
            self.fetch("openai")["imageSupport"], {"one": "text", "two": "image"}
        )

    def test_partial_and_limit(self):
        self.replies.extend(
            [
                {"data": [{"id": "a"}], "has_more": True, "last_id": "a"},
                httpx.ReadTimeout("failed"),
            ]
        )
        self.assertEqual(self.fetch("openai"), {"models": ["a"], "partial": True})
        self.replies.extend(
            [
                {"models": [{"name": "models/g"}], "nextPageToken": str(i)}
                for i in range(5)
            ]
        )
        self.assertEqual(self.fetch("gemini"), {"models": ["g"], "partial": True})
        self.assertEqual(len(self.requests), 7)
