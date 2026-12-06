"""Match the app's poems and short stories to LibriVox recordings (public domain).

Usage:  python scripts/fetch_audio.py

LibriVox volunteers record public-domain texts and release the recordings into
the public domain; the MP3s live on the Internet Archive. This script only
builds an index — data/audio.json — and the app streams or saves the audio
one item at a time.

Sources searched:
  - every project by each poet / short-story author in the app (LibriVox API, by author)
  - the numbered compilations (Short Poetry Collection N, Short Story Collection N, …)
A recording matches an item when the titles agree and the author does too (for
compilations, whose chapters don't list an author, the author's surname must be
in the MP3's file name — LibriVox names files title_author_reader_64kb.mp3).

Output: {"<item id>": {"t": title, "a": author, "k": "poem"|"story", "g": genre,
                       "rec": [{"u": mp3 url, "s": seconds, "r": reader}, ...]}}  (up to 3 readers per poem)
"""
import json
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = ROOT / ".cache" / "librivox"
UA = {"User-Agent": "driftleaf-builder/1.0 (personal offline reader)"}
POEM_GENRES = ("poetry-short", "poetry-sonnets", "poetry-lyric", "poetry-narrative")
STORY_GENRES = ("stories-short",)
COMPILATIONS = ["Short Poetry Collection", "Short Story Collection", "Short Ghost and Horror Collection",
                "Short Mystery Story Collection", "Short Science Fiction Collection", "Christmas Short Works Collection",
                "Short Nonfiction Collection", "Weekly Poetry"]
MAX_READERS = 3


def api(**params):
    key = re.sub(r"[^A-Za-z0-9]+", "_", json.dumps(params, sort_keys=True))[:150]
    f = CACHE / f"{key}.json"
    if f.exists():
        return json.loads(f.read_text(encoding="utf-8"))
    url = "https://librivox.org/api/feed/audiobooks/?" + urllib.parse.urlencode({"format": "json", **params})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                data = json.load(r)
            break
        except urllib.error.HTTPError as e:
            if e.code == 404:           # LibriVox answers "no results" with a 404
                data = {"books": []}
                break
            time.sleep(10 * (attempt + 1))
        except Exception:
            time.sleep(10 * (attempt + 1))
    else:
        raise SystemExit("LibriVox API not responding; try again later")
    CACHE.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(data), encoding="utf-8")
    time.sleep(1.0)
    return data


def norm(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\s*-\s*read by .*$", "", s)
    s = re.sub(r"\((version|v\.)\s*\d+\)|\bversion \d+\b", "", s)
    s = re.sub(r"^(\d+|[ivxlc]+)[.)]?\s+", "", s)          # "12 - ", "IV. "
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    s = re.sub(r"^(the|a|an) ", "", s.strip())
    return re.sub(r"\s+", " ", s).strip()


def surname(name):
    parts = re.sub(r"[^A-Za-z ]", " ", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()).split()
    parts = [p for p in parts if p.lower() not in ("jr", "sr", "ii", "iii")]
    return parts[-1].lower() if parts else ""


def keys_for(title):
    """Normalised forms an item's title may appear under on LibriVox."""
    out = {norm(title)}
    for sep in (":", ";", " - ", "("):
        if sep in title:
            head = norm(title.split(sep)[0])
            # Only "Sonnet 18: Shall I compare..." style: elsewhere the part before a colon
            # is a whole work ("The Canterbury Tales: The Clerk's Tale") and would mis-match.
            if re.fullmatch(r"(holy )?sonnet [0-9a-z]+", head):
                out.add(head)
    return {k for k in out if k}


def load_items():
    poems, stories = [], []
    for g in POEM_GENRES:
        poems += [{**it, "g": g} for it in json.loads((DATA / f"{g}.json").read_text(encoding="utf-8"))["items"]]
    for g in STORY_GENRES:
        stories += [{**it, "g": g} for it in json.loads((DATA / f"{g}.json").read_text(encoding="utf-8"))["items"]]
    return poems, stories


def sections_of(book):
    for s in book.get("sections") or []:
        if s.get("listen_url") and str(s.get("playtime", "0")).isdigit():
            yield s


def main():
    poems, stories = load_items()
    print(f"{len(poems)} poems, {len(stories)} short stories")

    # Index items by normalised title -> [(author surname, kind, item)]
    by_title = {}
    for kind, items in (("poem", poems), ("story", stories)):
        for it in items:
            for k in keys_for(it["t"]):
                by_title.setdefault(k, []).append((surname(it["a"]), kind, it))

    # Gather projects
    projects = {}
    authors = sorted({it["a"] for it in poems + stories})
    for n, a in enumerate(authors, 1):
        sn = surname(a)
        if not sn:
            continue
        offset = 0
        while True:
            d = api(author=sn, extended=1, limit=50, offset=offset)
            books = d.get("books") or []
            for b in books:
                projects[b["id"]] = b
            if len(books) < 50:
                break
            offset += 50
        if n % 20 == 0:
            print(f"   authors {n}/{len(authors)} · {len(projects)} projects")
    for title in COMPILATIONS:
        offset = 0
        while True:
            d = api(title="^" + title, extended=1, limit=50, offset=offset)
            books = d.get("books") or []
            for b in books:
                projects[b["id"]] = b
            if len(books) < 50:
                break
            offset += 50
        print(f"   {title}: total projects now {len(projects)}")

    # Match sections to items: same title, and the author agrees — either one of the
    # project's authors, or (compilations list no per-chapter author) the surname in the file name.
    found = {}
    for b in projects.values():
        if (b.get("language") or "English") != "English":
            continue
        proj_authors = {surname(f"{a.get('first_name', '')} {a.get('last_name', '')}") for a in b.get("authors") or []}
        # Weekly poems: one poem, read by many — every section is that poem, so the project
        # title can stand in for the section title. Not for books whose chapters differ.
        secs_titles = {norm(x.get("title")) for x in b.get("sections") or []}
        proj_title = norm(b["title"]) if secs_titles <= {norm(b["title"]), ""} or all(
            "read by" in (x.get("title") or "").lower() for x in b.get("sections") or []) else ""
        # A short story recorded as its own project ("Rip Van Winkle", in 2 parts): every
        # section, in order, is one recording of the story.
        parts = sorted(sections_of(b), key=lambda x: int(x.get("section_number") or 0))
        for sn, kind, it in by_title.get(norm(b["title"]), ()):
            total = sum(int(x["playtime"]) for x in parts)
            if kind == "story" and sn in proj_authors and len(parts) > 1 and 60 < total <= 3 * 3600 \
                    and it["id"] not in found:
                readers = sorted({r.get("display_name", "") for x in parts for r in x.get("readers") or []} - {""})
                found[it["id"]] = [{"u": parts[0]["listen_url"].replace("http://", "https://").replace("//www.archive.org", "//archive.org"),
                                    "s": total, "r": ", ".join(readers[:3]) + (" and others" if len(readers) > 3 else "") or "LibriVox volunteers",
                                    "parts": [{"u": x["listen_url"].replace("http://", "https://").replace("//www.archive.org", "//archive.org"),
                                               "s": int(x["playtime"])} for x in parts]}]
        for s in sections_of(b):
            fname = s["listen_url"].rsplit("/", 1)[-1].lower()
            secs = int(s["playtime"])
            for t in {norm(s["title"]), proj_title} - {""}:
                for sn, kind, it in by_title.get(t, ()):
                    if not sn or (sn not in proj_authors and sn not in fname):
                        continue
                    if (kind == "poem" and secs > 3600) or (kind == "story" and secs > 3 * 3600) or secs < 20:
                        continue
                    readers = ", ".join(r.get("display_name", "") for r in s.get("readers") or []) or "LibriVox volunteer"
                    lst = found.setdefault(it["id"], [])
                    url = s["listen_url"].replace("http://", "https://").replace("//www.archive.org", "//archive.org")
                    if any(x["u"] == url or x["r"] == readers for x in lst):
                        continue
                    if len(lst) < (MAX_READERS if kind == "poem" else 1):
                        lst.append({"u": url, "s": secs, "r": readers})

    meta = {it["id"]: it for it in poems + stories}
    pids = {it["id"] for it in poems}
    n_poems = sum(1 for k in found if k in pids)
    n_stories = len(found) - n_poems
    hours = sum(x[0]["s"] for x in found.values()) / 3600
    doc = {i: {"t": meta[i]["t"], "a": meta[i]["a"], "k": "poem" if i in pids else "story", "g": meta[i]["g"], "rec": recs}
           for i, recs in found.items()}
    out = DATA / "audio.json"
    out.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"recordings for {n_poems}/{len(poems)} poems and {n_stories}/{len(stories)} short stories "
          f"({hours:.0f} h of audio, first reading each); {out.stat().st_size // 1024} KB index")


if __name__ == "__main__":
    main()
