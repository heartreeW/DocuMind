"""Manual stable release lookup. Do not forward any request headers or user data."""

import asyncio
import json
import re

import httpx
from fastapi import APIRouter, HTTPException

router = APIRouter()
LATEST = "https://api.github.com/repos/heartreeW/DocuMind/releases/latest"
STABLE = re.compile(r"v(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}", re.ASCII)


async def stable_tag():
    async with (
        httpx.AsyncClient(
            trust_env=False,
            follow_redirects=False,
            timeout=5,
            headers={
                "User-Agent": "DocuMind",
                "Accept": "application/vnd.github+json",
                "Accept-Encoding": "identity",
            },
        ) as client,
        client.stream("GET", LATEST) as response,
    ):
        response.raise_for_status()
        body = bytearray()
        async for chunk in response.aiter_bytes():
            body.extend(chunk)
            if len(body) > 512 * 1024:
                raise ValueError()
    release = json.loads(body)
    if (
        not isinstance(release, dict)
        or release.get("draft") is not False
        or release.get("prerelease") is not False
        or not isinstance(release.get("tag_name"), str)
        or not STABLE.fullmatch(release["tag_name"])
    ):
        raise ValueError()
    return release["tag_name"]


@router.post("/api/updates/latest")
async def latest_release():
    try:
        return {"tag": await asyncio.wait_for(stable_tag(), timeout=8)}
    except (TimeoutError, httpx.HTTPError, ValueError, RecursionError) as err:
        raise HTTPException(status_code=502, detail="updateError") from err
