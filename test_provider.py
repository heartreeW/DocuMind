import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from provider import BASES, endpoint, recognize


class ProviderTests(unittest.TestCase):
    def test_addresses(self):
        for url in [
            "https://127.0.0.1/v1",
            "http://example.org",
            "https://10.0.0.1",
            "https://169.254.169.254",
            "https://user@example.org",
        ]:
            with self.assertRaises(ValueError):
                endpoint({"provider": "custom", "base": url})
        with self.assertRaises(ValueError):
            endpoint({"provider": "loopback", "base": "http://localhost:8765"})
        self.assertEqual(
            endpoint({"provider": "loopback", "base": "http://localhost:11434"})[0],
            "http://127.0.0.1:11434/v1",
        )

    @patch(
        "provider.socket.getaddrinfo",
        return_value=[(0, 0, 0, "", ("93.184.216.34", 443))],
    )
    @patch("httpx.Client.send")
    def test_adapters(self, send, dns):
        for p in [*BASES, "loopback", "cloudflare", "custom"]:
            with self.subTest(p=p):
                cfg = {
                    "provider": p,
                    "model": "test-model",
                    "key": "example",
                    "account": "a" * 32,
                    "base": "http://localhost:1234/v1"
                    if p == "loopback"
                    else "https://example.org/v1",
                }
                reply = (
                    {"content": [{"type": "text", "text": "OK"}]}
                    if p == "claude"
                    else {"choices": [{"message": {"content": "OK"}}]}
                )
                send.return_value = httpx.Response(
                    200,
                    json=reply,
                    request=httpx.Request("POST", "https://example.org"),
                )
                self.assertEqual(recognize(cfg, Path(__file__)), "OK")
                req = send.call_args.args[0]
                self.assertIn(b"test-model", req.content)
                self.assertTrue(
                    req.url.path.endswith(
                        "/messages" if p == "claude" else "/chat/completions"
                    )
                )
                if p == "custom":
                    self.assertEqual(req.headers["host"], "example.org")
                    self.assertEqual(req.extensions["sni_hostname"], "example.org")
                    self.assertEqual(req.url.host, "93.184.216.34")
