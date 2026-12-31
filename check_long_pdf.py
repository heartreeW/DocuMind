"""Exercise long text and scanned PDFs against a local DocuMind server."""

import io
import json
import os
import time
import zipfile

import httpx
import pymupdf as pdf


def make_pdf(count, scan):
    doc = pdf.open()
    for i in range(1, count + 1):
        title = f"Invoice {i:04d}"
        page = doc.new_page(width=320, height=90)
        if scan:
            with pdf.open() as tmp:
                source = tmp.new_page(width=320, height=90)
                source.insert_text((30, 60), title, fontsize=36)
                page.insert_image(
                    page.rect,
                    stream=source.get_pixmap(matrix=pdf.Matrix(2, 2)).tobytes("png"),
                )
        else:
            page.insert_text((30, 60), title, fontsize=36)
    data = doc.tobytes(deflate=True)
    doc.close()
    return data


if __name__ == "__main__":
    port = int(os.environ.get("DOCUMIND_PORT", "8765"))
    with httpx.Client(
        base_url=f"http://127.0.0.1:{port}/api/",
        headers={"X-DocuMind": "1"},
        trust_env=False,
        timeout=370,
    ) as c:
        for n, scan in [(300, False), (101, True)]:
            data = make_pdf(n, scan)
            print("uploaded bytes", len(data), flush=True)
            start = time.monotonic()
            j = (
                c.post(
                    "jobs",
                    files={"files": ("long.pdf", data)},
                    data={
                        "config": json.dumps(
                            {"mode": "auto", "lang": 1, "labelLanguage": "en"}
                        )
                    },
                )
                .raise_for_status()
                .json()["id"]
            )
            path = "jobs/" + j
            try:
                c.get(path).raise_for_status()
                report = c.get(path + "/1/report.json").raise_for_status().json()
                print(
                    "PDF",
                    n,
                    "scans" if scan else "native",
                    report["status"],
                    round(time.monotonic() - start, 1),
                    "s",
                    flush=True,
                )
                assert report["pages"] == n and len(report["pageAnchors"]) == n
                body = c.get(path + "/1/document.md").text
                lines = body.splitlines()
                for p, a in enumerate(report["pageAnchors"], 1):
                    assert a["page"] == p and a["text"] == lines[
                        a["line"] - 1
                    ] == "## Page " + str(p)
                anchors = report["pageAnchors"]
                matches = 0
                for i, a in enumerate(anchors):
                    end = anchors[i + 1]["line"] - 1 if i + 1 < n else len(lines)
                    matches += f"Invoice {i + 1:04d}" in "\n".join(
                        lines[a["line"] : end]
                    )
                print(
                    "Matched invoice labels on the correct page",
                    matches,
                    "/",
                    n,
                    flush=True,
                )
                assert matches >= (n * 0.9 if scan else n)
                if scan:
                    assert len(report["images"]) == n
                with zipfile.ZipFile(
                    io.BytesIO(c.get(path + "/DocuMind.zip").content)
                ) as z:
                    assert not z.testzip()
                    if scan:
                        assert "1/assets/101.png" in z.namelist()
            finally:
                c.delete(path)
