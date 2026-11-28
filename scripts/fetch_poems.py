"""Download public-domain poems from PoetryDB and split them into poetry genres.

Usage:  python scripts/fetch_poems.py

Writes data/poetry-short.json, poetry-sonnets.json, poetry-lyric.json and
poetry-narrative.json. Poem ids are kept stable between runs (likes survive a
re-fetch) by reusing ids from the previous output files.
"""
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://poetrydb.org"
MAX_LINES = 1500
DATA = Path(__file__).resolve().parent.parent / "data"

GENRES = {
    "poetry-short": "short",
    "poetry-sonnets": "sonnet",
    "poetry-lyric": "lyric",
    "poetry-narrative": "narrative",
}


def get(path):
    req = urllib.request.Request(API + path, headers={"User-Agent": "bloomscroll-builder/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def classify(title, lines):
    n = sum(1 for l in lines if l.strip())
    if re.search(r"\bsonnet\b", title, re.I) or n == 14:
        return "sonnet"
    if n <= 16:
        return "short"
    if n <= 80:
        return "lyric"
    return "narrative"


def existing_ids():
    """(author, title) -> numeric id, from previous runs."""
    ids = {}
    old = DATA / "poems.json"  # v1 single-file format
    if old.exists():
        for p in json.loads(old.read_text(encoding="utf-8")):
            ids[(p["a"], p["t"])] = int(p["id"])
    for g in GENRES:
        f = DATA / f"{g}.json"
        if f.exists():
            for p in json.loads(f.read_text(encoding="utf-8"))["items"]:
                ids[(p["a"], p["t"])] = int(p["id"][1:])
    return ids


def main():
    ids = existing_ids()
    next_id = max(ids.values(), default=-1) + 1
    buckets = {k: [] for k in GENRES.values()}
    seen = set()

    authors = get("/author")["authors"]
    for i, author in enumerate(authors, 1):
        try:
            res = get("/author/" + urllib.parse.quote(author) + "/title,author,lines,linecount")
        except Exception as e:
            print(f"  ! {author}: {e}")
            continue
        if not isinstance(res, list):
            continue
        for p in res:
            lines = [l.rstrip() for l in p.get("lines", [])]
            while lines and not lines[-1]:
                lines.pop()
            a, t = p["author"].strip(), p["title"].strip()
            if not lines or len(lines) > MAX_LINES or (a, t) in seen:
                continue
            seen.add((a, t))
            if (a, t) not in ids:
                ids[(a, t)] = next_id
                next_id += 1
            buckets[classify(t, lines)].append({"id": f"p{ids[(a, t)]}", "t": t, "a": a, "l": lines})
        print(f"[{i}/{len(authors)}] {author}")
        time.sleep(0.1)

    for genre, kind in GENRES.items():
        items = sorted(buckets[kind], key=lambda p: int(p["id"][1:]))
        out = DATA / f"{genre}.json"
        out.write_text(json.dumps({"type": "poem", "items": items}, ensure_ascii=False, separators=(",", ":")),
                       encoding="utf-8")
        print(f"{genre}: {len(items)} poems, {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
