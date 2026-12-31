"""No GitHub connection or certificate is required to test update checks."""

import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from server import PORT, app
from update_check import LATEST


class UpdateTests(unittest.TestCase):
    def query(self, response):
        client = httpx.AsyncClient
        seen = []

        def send(request):
            seen.append(request)
            return response

        def offline(**kwargs):
            self.assertFalse(kwargs["trust_env"])
            self.assertFalse(kwargs["follow_redirects"])
            return client(transport=httpx.MockTransport(send), **kwargs)

        with (
            patch("update_check.httpx.AsyncClient", side_effect=offline),
            TestClient(app, base_url=f"http://127.0.0.1:{PORT}") as local,
        ):
            path = "/api/updates/latest"
            self.assertIn(local.get(path).status_code, (404, 405))
            self.assertEqual(local.post(path).status_code, 403)
            self.assertEqual(seen, [])
            result = local.post(
                path + "?url=https://invalid.invalid",
                headers={"X-DocuMind": "1", "Authorization": "Bearer local"},
                json={"private": "never sent"},
            )
        self.assertEqual(len(seen), 1)
        self.assertEqual(str(seen[0].url), LATEST)
        self.assertEqual(seen[0].method, "GET")
        self.assertNotIn("authorization", seen[0].headers)
        self.assertNotIn("cookie", seen[0].headers)
        self.assertFalse(seen[0].content)
        return result

    def test_only_returns_stable_tag(self):
        result = self.query(
            httpx.Response(
                200,
                json={
                    "draft": False,
                    "prerelease": False,
                    "tag_name": "v1.20.2",
                    "html_url": "https://invalid.invalid",
                    "body": "ignored",
                },
            )
        )
        self.assertEqual(result.json(), {"tag": "v1.20.2"})

    def test_untrusted_or_invalid_responses(self):
        stable = {"draft": False, "prerelease": False, "tag_name": "v0.6.1"}
        for change in [
            {"draft": True},
            {"prerelease": True},
            {"tag_name": "v1.2.3-rc.1"},
            {"tag_name": "v1.2.3/../../other"},
            {"tag_name": 4},
        ]:
            self.assertEqual(
                self.query(httpx.Response(200, json=stable | change)).status_code, 502
            )
        for result in (
            httpx.Response(302, headers={"location": "https://invalid.invalid"}),
            httpx.Response(403),
            httpx.Response(200, content=b"not json"),
            httpx.Response(200, json=stable | {"body": "x" * 524288}),
        ):
            self.assertEqual(self.query(result).json(), {"detail": "updateError"})
