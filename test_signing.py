"""Inspect packaging commands offline, without invoking signing tools."""

import importlib.util
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "signing", Path(__file__).parent / "packaging-app" / "signing.py"
)
signing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signing)


@patch.object(signing, "run")
class SigningTests(unittest.TestCase):
    def setUp(self):
        # No simulated signing result should appear in actual build logs.
        quiet = patch("builtins.print")
        quiet.start()
        self.addCleanup(quiet.stop)

    def test_local_never_uses_a_release_certificate(self, run):
        for target in signing.TARGETS:
            signing.sign(target, {})
        self.assertEqual(run.call_count, 2)
        self.assertEqual(run.call_args_list[0].args[-2], "-")
        self.assertIn("--verify", run.call_args.args)

    def test_invalid_or_missing_identity_never_falls_back(self, run):
        for mode in ["release", "", "relase"]:
            for target in signing.TARGETS:
                with self.assertRaises(ValueError):
                    signing.sign(target, {"DOCUMIND_SIGNING": mode})
        run.assert_not_called()

    def test_mac_nested_runtime_before_app(self, run):
        env = {
            "DOCUMIND_SIGNING": "release",
            "DOCUMIND_MAC_IDENTITY": "Developer ID Application: Example (AAAAAAAAAA)",
            "DOCUMIND_MAC_KEYCHAIN": str(Path("mock.keychain-db").absolute()),
        }
        with patch.object(signing, "nested_code", return_value=[Path("runtime")]):
            signing.sign("mac-app", env)
        self.assertEqual(run.call_args_list[0].args[-1], Path("runtime"))
        self.assertIn("--timestamp", run.call_args_list[0].args)
        self.assertIn("runtime", run.call_args_list[0].args)
        self.assertTrue(run.call_args.args[-2].startswith("=anchor apple generic"))
        self.assertIn("AAAAAAAAAA", run.call_args.args[-2])
        self.assertEqual(run.call_args.args[-1], signing.TARGETS["mac-app"])
        run.reset_mock()
        signing.sign("mac-dmg", env)
        self.assertEqual(
            run.call_args_list[0].args[-1], Path("build/disk/DocuMind.app")
        )
        self.assertIn("--verify", run.call_args.args)

    def test_windows_checks_signature_and_aborts_on_failure(self, run):
        env = {
            "DOCUMIND_SIGNING": "release",
            "DOCUMIND_WINDOWS_THUMBPRINT": "a" * 40,
            "DOCUMIND_TIMESTAMP_URL": "https://example.invalid/timestamp",
        }
        for target in ("win-setup", "win-app"):
            run.reset_mock()
            signing.sign(target, env)
            self.assertEqual(run.call_args_list[0].args.count("SHA256"), 2)
            self.assertIn("/tw", run.call_args.args)
            self.assertEqual(run.call_args.args[-1], signing.TARGETS[target])
        run.side_effect = subprocess.CalledProcessError(1, "signing")
        with self.assertRaises(subprocess.CalledProcessError):
            signing.sign("win-setup", env)
