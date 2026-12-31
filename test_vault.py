"""Credential behavior with in-memory fakes only. Never open a real vault."""

import ctypes as ct
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

import server
import vault


class CredentialTests(unittest.TestCase):
    def setUp(self):
        self.entries = {}
        self.enterContext(
            patch.object(vault, "sys", SimpleNamespace(platform="darwin"))
        )
        self.backend = self.enterContext(patch("vault._mac", side_effect=self.store))
        self.enterContext(patch("vault._windows", side_effect=AssertionError))
        self.dns = self.enterContext(
            patch(
                "provider.socket.getaddrinfo",
                return_value=[(0, 0, 0, 0, ("93.184.216.34", 443))],
            )
        )
        self.cfg = {"provider": "openai", "key": "fake-provider-token"}

    def store(self, action, target, data):
        if action == "save":
            self.entries[target] = data.decode()
        elif action == "read":
            return self.entries.get(target)
        elif action == "exists":
            return target in self.entries
        elif action == "delete":
            self.entries.pop(target, None)
        else:
            raise AssertionError()

    def test_explicit_opt_in_only(self):
        self.assertEqual(vault.resolve(self.cfg), self.cfg)
        self.assertEqual(
            vault.resolve({"provider": "openai", "useSaved": False}),
            {"provider": "openai"},
        )
        for flag in (1, "true", None, True):
            with self.subTest(flag=flag), self.assertRaises(vault.VaultError):
                vault.resolve(dict(self.cfg, useSaved=flag))
        self.backend.assert_not_called()

    def api(self):
        return self.enterContext(
            TestClient(
                server.app,
                base_url=f"http://127.0.0.1:{server.PORT}",
                headers={"X-DocuMind": "1"},
            )
        )

    def test_api_never_returns_plaintext(self):
        client = self.api()
        for action, exists in (
            ("save", True),
            ("select", True),
            ("forget", False),
            ("select", False),
        ):
            result = client.post(f"/api/credentials/{action}", json=self.cfg)
            self.assertEqual(result.json(), {"saved": exists})
        self.assertEqual(
            client.post("/api/credentials/read", json=self.cfg).status_code, 400
        )
        self.backend.side_effect = OSError(self.cfg["key"])
        response = client.post("/api/credentials/save", json=self.cfg)
        self.assertEqual(response.status_code, 400)
        self.assertNotIn(self.cfg["key"], response.text)

    def test_api_only_unlocks_with_explicit_flag(self):
        client = self.api()
        vault.save(self.cfg)
        with patch("server.list_models", return_value={"models": ["one"]}) as models:
            cfg = {"provider": "openai", "useSaved": True}
            response = client.post("/api/models", json=cfg)
            models.assert_called_once_with(self.cfg)
            self.assertEqual(response.json(), {"models": ["one"]})
            response = client.post("/api/models", json=dict(cfg, provider="claude"))
            self.assertEqual(response.status_code, 400)
            self.assertEqual(models.call_count, 1)
            client.post("/api/models", json={"provider": "openai"})
            self.assertNotIn("key", models.call_args.args[0])

    def test_create_replace_and_remove(self):
        cfg = {"provider": "openai", "useSaved": True}
        self.assertFalse(vault.saved(cfg))
        self.assertIsNone(vault.save(self.cfg))
        self.assertIs(vault.saved(cfg), True)
        self.assertEqual(self.backend.call_args.args[0], "exists")
        self.assertEqual(vault.resolve(cfg), self.cfg)
        self.assertNotIn("key", cfg)
        self.assertEqual(
            vault.resolve(dict(cfg, model="other"))["key"], self.cfg["key"]
        )
        vault.save(dict(self.cfg, key="fake-replacement"))
        self.assertEqual(vault.resolve(cfg)["key"], "fake-replacement")
        self.assertIsNone(vault.forget(cfg))
        self.assertFalse(vault.saved(cfg))
        with self.assertRaises(vault.VaultError):
            vault.resolve(cfg)
        self.dns.assert_not_called()

    def test_endpoint_bound(self):
        cfg = dict(
            self.cfg,
            provider="custom",
            base="https://EXAMPLE.org:443/v1/",
            account="private",
        )
        vault.save(cfg)
        normalized = dict(cfg, base="https://example.org/v1")
        self.assertTrue(vault.saved(normalized))
        self.assertEqual(self.dns.call_count, 1)
        self.assertEqual(
            vault.resolve(dict(normalized, useSaved=True, key=""))["key"], cfg["key"]
        )
        self.assertEqual(self.dns.call_count, 2)
        for different in (
            dict(cfg, base="https://example.org/V1"),
            dict(cfg, base="https://example.net/v1"),
            dict(cfg, provider="openai"),
            dict(cfg, account="another"),
        ):
            self.assertFalse(vault.saved(different))
            with self.assertRaises(vault.VaultError):
                vault.resolve(dict(different, key="", useSaved=True))
        target = next(iter(self.entries))
        for secret in ("private", "example.org", cfg["key"]):
            self.assertNotIn(secret, target)

    def test_cloudflare_rejects_wrong_account(self):
        cfg = dict(self.cfg, provider="cloudflare", account="a" * 32)
        vault.save(cfg)
        self.assertTrue(vault.saved(cfg))
        self.assertFalse(vault.saved(dict(cfg, account="b" * 32)))
        with self.assertRaises(vault.VaultError):
            vault.save(dict(cfg, account=""))

    def test_bad_targets_and_values_never_reach_vault(self):
        for url in (
            "http://example.org",
            "https://example.org:1234",
            "https://foo:bar@example.org",
            "https://example.org/../v1",
            "https://example.org/v1?token=foo",
        ):
            with self.assertRaises(vault.VaultError):
                vault.save(dict(self.cfg, provider="custom", base=url))
        self.dns.return_value = [(0, 0, 0, 0, ("127.0.0.1", 443))]
        with self.assertRaises(vault.VaultError):
            vault.save(dict(self.cfg, provider="custom", base="https://example.org"))
        for provider in ("loopback", "local", "unknown"):
            with self.assertRaises(vault.VaultError):
                vault.save(dict(self.cfg, provider=provider))
        for key in ("", "a" * 2561, "test\ntoken", "x\0x", ["oops"]):
            with self.assertRaises(vault.VaultError):
                vault.save(dict(self.cfg, key=key))
        self.backend.assert_not_called()

    def test_native_failure_never_serializes_secrets(self):
        self.backend.side_effect = OSError(self.cfg["key"])
        with self.assertRaises(vault.VaultError) as caught:
            vault.save(self.cfg)
        self.assertNotIn(self.cfg["key"], str(caught.exception))
        with patch.object(vault.sys, "platform", "other"):
            self.assertFalse(vault.available())
            with self.assertRaises(vault.VaultError):
                vault.save(self.cfg)
        self.assertEqual(self.entries, {})


class AdapterTests(unittest.TestCase):
    def test_macos_only_queries_attributes_for_status(self):
        cf, sec = MagicMock(), MagicMock()
        cf.CFDictionaryCreateMutable.return_value = 10
        cf.CFStringCreateWithCString.return_value = 11
        cf.CFDataCreate.return_value = 12

        def copy(query, output):
            output._obj.value = 13
            return 0

        sec.SecItemCopyMatching.side_effect = copy
        sec.SecItemUpdate.return_value = -25300
        sec.SecItemAdd.return_value = 0
        sec.SecItemDelete.return_value = -25300
        with (
            patch("vault.ct.CDLL", side_effect=[cf, sec] * 3),
            patch("vault._constant", side_effect=lambda lib, name: name),
            patch("vault._callbacks", return_value=1),
        ):
            self.assertIs(vault._mac("exists", "test", None), True)
            cf.CFDictionarySetValue.assert_any_call(
                10, "kSecReturnAttributes", "kCFBooleanTrue"
            )
            cf.CFDataGetBytePtr.assert_not_called()
            vault._mac("save", "test", b"fake-token")
            sec.SecItemAdd.assert_called_once()
            vault._mac("delete", "test", None)
            sec.SecItemDelete.assert_called_once()

    def test_windows_local_generic_and_failure(self):
        api = MagicMock()

        def write(entry, flags):
            record = entry._obj
            self.assertEqual((record.Type, record.Persist), (1, 2))
            self.assertEqual(record.TargetName, "test")
            self.assertEqual(
                ct.string_at(record.CredentialBlob, record.CredentialBlobSize),
                b"fake-token",
            )
            return True

        api.CredWriteW.side_effect = write
        api.CredReadW.return_value = False
        with (
            patch("vault.ct.WinDLL", create=True, return_value=api),
            patch("vault.ct.get_last_error", create=True, side_effect=[1168, 5]),
        ):
            vault._windows("save", "test", b"fake-token")
            api.CredWriteW.assert_called_once()
            self.assertIs(vault._windows("exists", "test", None), False)
            with self.assertRaises(vault.VaultError):
                vault._windows("read", "test", None)
