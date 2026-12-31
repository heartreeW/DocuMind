"""Native credential round trip on disposable GitHub-hosted runners only.

Never select a pre-existing profile. No endpoint requests or real provider
credentials are used. Local tests use in-memory fakes in test_vault.py.
"""

import os
import uuid

import vault


def run():
    if (
        os.getenv("GITHUB_ACTIONS") != "true"
        or os.getenv("RUNNER_ENVIRONMENT") != "github-hosted"
    ):
        raise RuntimeError("Disposable hosted runner required")
    profile = {"provider": "cloudflare", "account": uuid.uuid4().hex}
    assert not vault.saved(profile)
    try:
        for _ in range(2):
            fake = "synthetic-" + uuid.uuid4().hex
            vault.save(dict(profile, key=fake))
            assert vault.saved(profile)
            assert vault.resolve(dict(profile, useSaved=True))["key"] == fake
            assert not vault.saved(dict(profile, account=uuid.uuid4().hex))
    finally:
        vault.forget(profile)
    assert not vault.saved(profile)
    print(
        "Native credential create, read, replace, account isolation and deletion passed with a synthetic value."
    )


if __name__ == "__main__":
    run()
