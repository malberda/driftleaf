"""Download public domain poems from PoetryDB and write data/poems.json.

Usage:  python scripts/fetch_poems.py [max_lines]

Only poems with at most `max_lines` lines (default 60) are kept, so the feed
stays snackable. Every author on PoetryDB is long out of copyright.
"""
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://poetrydb.org"
MAX_LINES = int(sys.argv[1]) if len(sys.argv) > 1 else 60
OUT = Path(__file__).resolve().parent.parent / "data" / "poems.json"


def get(path):
    req = urllib.request.Request(API + path, headers={"User-Agent": "bloomscroll-builder/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def main():
    authors = get("/author")["authors"]
    poems, seen = [], set()
    for i, author in enumerate(authors, 1):
        try:
            res = get("/author/" + urllib.parse.quote(author) + "/title,author,lines,linecount")
        except Exception as e:
            print(f"  ! {author}: {e}")
            continue
        if not isinstance(res, list):
            continue
        kept = 0
        for p in res:
            lines = [l.rstrip() for l in p.get("lines", [])]
            while lines and not lines[-1]:
                lines.pop()
            n = int(p.get("linecount") or len(lines))
            key = (p["author"], p["title"])
            if not lines or n > MAX_LINES or key in seen:
                continue
            seen.add(key)
            poems.append({"t": p["title"].strip(), "a": p["author"].strip(), "l": lines})
            kept += 1
        print(f"[{i}/{len(authors)}] {author}: {kept}")
        time.sleep(0.1)

    for idx, p in enumerate(poems):
        p["id"] = idx
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(poems, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"\nWrote {len(poems)} poems to {OUT} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
