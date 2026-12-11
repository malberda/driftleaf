"""Find stories that entered the US public domain this year, for Topical readings' "New this year".

Usage:  python scripts/fetch_newpd.py [YEAR]      (default: the current year)

On 1 January of YEAR, US works first published in YEAR-96 become public domain (95 years
of copyright, counted to the end of the year: 1930 works were freed on 1 January 2026), and
Project Gutenberg spends the year adding them. This takes the books Gutenberg has
added since 1 January, keeps English fiction whose ebook header says
"Original publication: ..., YEAR-96" (and whose author was alive then, so it isn't
a reprint of an older book), and saves them like the story genres:
data/topical-new.json (metadata + opening) and data/texts/g<id>.txt.
Run again during the year to pick up more (the GitHub Action does this monthly).
"""
import datetime
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_stories as fs  # noqa: E402  (shares its Gutenberg download / clean-up code)

OUT = fs.DATA / "topical-new.json"
MAX_ITEMS = 40
KIND = {"short": "Short story", "medium": "Novella", "novel": "Novel"}


def fresh_catalog():
    """The Gutenberg catalog, re-downloaded when over a week old (new books arrive daily)."""
    # Its own copy: fetch_stories.py's catalog stays as it was, so re-running that picks the same stories.
    f = fs.CACHE / "pg_catalog_live.csv.gz"
    if not f.exists() or time.time() - f.stat().st_mtime > 7 * 86400:
        raw = fs.http(fs.MIRROR + "/cache/epub/feeds/pg_catalog.csv.gz")
        if raw:
            fs.CACHE.mkdir(exist_ok=True)
            f.write_bytes(raw)
    rows = fs.csv.DictReader(fs.io.TextIOWrapper(fs.gzip.open(f), encoding="utf-8"))
    return {r["Text#"]: r for r in rows if r["Language"] == "en" and r["Type"] == "Text"}


def published_year(gid):
    """Year from the ebook header's "Original publication: ..." line (first 4 KB only)."""
    f = fs.CACHE / "pghead" / f"{gid}.txt"
    if not f.exists():
        req = urllib.request.Request(f"https://www.gutenberg.org/cache/epub/{gid}/pg{gid}.txt",
                                     headers={**fs.UA, "Range": "bytes=0-4095"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                head = r.read()
        except Exception:
            return None
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(head)
        time.sleep(0.3)
    head = f.read_bytes().decode("utf-8", "replace")
    m = re.search(r"Original publication:[^\n]*?(\d{4})\s*$", head, re.M)
    return int(m.group(1)) if m else None


def main():
    year = int(sys.argv[1]) if len(sys.argv) > 1 else datetime.date.today().year
    pd_year = year - 96
    cat = fresh_catalog()
    issued = [(g, r) for g, r in cat.items() if r["Issued"] >= f"{year}-01-01" and fs.is_fiction(r)
              and "Periodicals" not in r["Subjects"] + r["Bookshelves"]
              and not r["Authors"].startswith("Various")]
    issued.sort(key=lambda gr: gr[1]["Issued"])
    print(f"{year}: {len(issued)} English fiction ebooks added since 1 January; looking for {pd_year} publications")

    prev = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    items = [it for it in prev.get("items", [])] if prev.get("year") == year else []
    have = {it["id"] for it in items}
    for gid, r in issued:
        if len(items) >= MAX_ITEMS:
            break
        if f"g{gid}" in have or published_year(gid) != pd_year:
            continue
        died = re.search(r"\d{3,4}\??-(\d{3,4})", r["Authors"].split(";")[0])
        if died and int(died.group(1)) < pd_year:
            continue  # a new edition of an older book
        text = fs.download(gid)
        if not text:
            continue
        paras = fs.clean_text(text)
        words = sum(len(p.split()) for p in paras if not p.startswith("# "))
        b = fs.bucket(words)
        if words < 1500 or b is None:
            continue
        fs.TEXTS.mkdir(parents=True, exist_ok=True)
        (fs.TEXTS / f"g{gid}.txt").write_text("\n\n".join(paras), encoding="utf-8", newline="\n")
        items.append({"id": f"g{gid}", "t": fs.clean_title(r["Title"]), "a": fs.author_name(r["Authors"]),
                      "w": words, "x": fs.excerpt(paras), "k": KIND[b], "py": pd_year})
        print(f"  {b:6} {words:>7,}w  {items[-1]['t'][:50]} — {items[-1]['a']}  (added {r['Issued']})")

    OUT.write_text(json.dumps({"type": "story", "year": year, "items": items}, ensure_ascii=False,
                              separators=(",", ":")), encoding="utf-8")
    # Texts from an earlier year's list are no longer needed.
    if prev.get("year") not in (None, year):
        keep = {f"{it['id']}.txt" for f in fs.DATA.glob("stories-*.json")
                for it in json.loads(f.read_text(encoding="utf-8"))["items"]} | {f"{it['id']}.txt" for it in items}
        for it in prev.get("items", []):
            f = fs.TEXTS / f"{it['id']}.txt"
            if f.name not in keep and f.exists():
                f.unlink()
    print(f"topical-new: {len(items)} works first published in {pd_year}")


if __name__ == "__main__":
    main()
