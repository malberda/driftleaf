"""Build the story genres from Project Gutenberg (public domain in the US).

Usage:  python scripts/fetch_stories.py

- Candidates: famous novels / novellas / short stories that Wikidata links to
  a Gutenberg ebook (ranked by fame), then the Gutenberg catalog's standalone
  short fiction to fill the short and medium shelves.
- Every text is downloaded from the pglaf.org mirror, stripped of the Gutenberg
  licence boilerplate and front matter, and bucketed by its real length
  (~250 words per page):
      short   < 50 pages   (< 12,500 words)
      medium  50-100 pages (12,500-25,000 words)
      novel   > 100 pages  (25,000-220,000 words)
Writes data/stories-*.json (metadata + opening excerpt) and data/texts/g<id>.txt.
Raw downloads are cached in .cache/ so re-runs are fast.
"""
import csv
import gzip
import io
import json
import random
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
TEXTS = DATA / "texts"
CACHE = ROOT / ".cache"
UA = {"User-Agent": "driftleaf-builder/1.0 (personal offline reader)"}
MIRROR = "https://gutenberg.pglaf.org"

TARGET = {"short": 120, "medium": 70, "novel": 60}
WPP = 250  # words per page


def http(url, accept=None):
    headers = dict(UA)
    if accept:
        headers["Accept"] = accept
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=90) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(5 * (attempt + 1))
        except Exception:
            time.sleep(5 * (attempt + 1))
    return None


# ---------------------------------------------------------------- catalog
def catalog():
    f = CACHE / "pg_catalog.csv.gz"
    if not f.exists():
        CACHE.mkdir(exist_ok=True)
        f.write_bytes(http(MIRROR + "/cache/epub/feeds/pg_catalog.csv.gz"))
    rows = csv.DictReader(io.TextIOWrapper(gzip.open(f), encoding="utf-8"))
    return {r["Text#"]: r for r in rows if r["Language"] == "en" and r["Type"] == "Text"}


COLLECTION = re.compile(r"\b(and other|stories|tales|sketches|collection|anthology|omnibus|works of|"
                        r"complete|selected|volume|magazine|periodical|journal|digest|charivari|index|letters)\b|"
                        r"\bvol\.?\s*\d|\bno\.\s*\d|\bnumber\s+\d", re.I)
NONFICTION = re.compile(r"poetry|poems|drama|plays|biograph|history|essays|sermons|cookbook", re.I)


def is_fiction(r):
    s = r["Subjects"] + ";" + r["Bookshelves"]
    if NONFICTION.search(r["Bookshelves"]) and "Novels" not in r["Bookshelves"]:
        return False
    return bool(re.search(r"fiction|short stories|novels|adventure|romance|humou?r|crime|mystery|"
                          r"science-fiction|fantasy", s, re.I))


def author_name(raw):
    first = raw.split(";")[0].strip()
    first = re.sub(r"\s*\[[^\]]*\]", "", first)            # [Translator] etc.
    first = re.sub(r"\s*\([^)]*\)", "", first)             # "Robert E. (Robert Ervin)"
    first = re.sub(r",?\s*\d{3,4}\??-\d{0,4}\??.*$", "", first)  # dates
    first = re.sub(r",?\s*(BCE?|ca\.).*$", "", first)
    parts = [p.strip() for p in first.split(",") if p.strip()]
    if len(parts) >= 2:
        return f"{parts[1]} {parts[0]}"
    return parts[0] if parts else "Anonymous"


def clean_title(t):
    t = t.replace("\r", "").split("\n")[0]
    t = re.split(r"\s*;\s*[Oo]r,?\s|:\s", t)[0]        # drop "; Or, The Modern Prometheus", ": A Novel"
    t = re.sub(r",?\s*\b(Complete|Illustrated)\b\.?$", "", t, flags=re.I)
    t = re.sub(r"[\s:;,]+$", "", t)
    return t.strip()


# ---------------------------------------------------------------- wikidata
def famous():
    """Gutenberg ids of notable fiction, most famous first, with their form."""
    q = """
    SELECT ?g ?form ?n WHERE {
      VALUES ?form { wd:Q8261 wd:Q149537 wd:Q49084 }
      { ?item wdt:P7937 ?form } UNION { ?item wdt:P31 ?form }
      ?item wdt:P2034 ?g; wikibase:sitelinks ?n.
    } ORDER BY DESC(?n)"""
    cached = CACHE / "famous.json"
    url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": q})
    raw = http(url, "application/sparql-results+json")
    if raw:
        CACHE.mkdir(exist_ok=True)
        cached.write_bytes(raw)
    elif cached.exists():
        print("wikidata unavailable, using cached list")
        raw = cached.read_bytes()
    else:
        raise SystemExit("Wikidata query failed and no cached list; try again later")
    res = json.loads(raw)
    forms = {"Q8261": "novel", "Q149537": "medium", "Q49084": "short"}
    out, seen = [], set()
    for b in res["results"]["bindings"]:
        g = b["g"]["value"].strip()
        if g.isdigit() and g not in seen:
            seen.add(g)
            out.append((g, forms[b["form"]["value"].rsplit("/", 1)[1]]))
    return out


# ---------------------------------------------------------------- text
def download(gid):
    f = CACHE / "gutenberg" / f"{gid}.txt"
    # Cache raw bytes: text mode on Windows would turn \r\n into \r\r\n, and
    # reading that back splits every wrapped line into its own paragraph.
    if f.exists():
        return f.read_bytes().decode("utf-8", errors="replace").replace("\r\n", "\n")
    raw = http(f"{MIRROR}/cache/epub/{gid}/pg{gid}.txt")
    time.sleep(0.4)
    if not raw:
        return None
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_bytes(raw)
    return raw.decode("utf-8", errors="replace").replace("\r\n", "\n")


HEADING = re.compile(r"^(chapter|book|part|section|letter|stave|canto|volume|epilogue|prologue|preface|"
                     r"introduction|conclusion)\b|^[IVXLC]+\.?$|^\d+\.?$", re.I)
JUNK = re.compile(r"^(produced by|e-?text prepared|transcriber|transcribed|this e-?(text|book)|"
                  r"updated editions|\[?illustration|\*\s*\*\s*\*|_?the end\.?_?$|end of (the )?project|"
                  r"credits?:|note:)", re.I)


def clean_text(text):
    text = text.replace("\r\n", "\n")
    m = re.search(r"^\*\*\* ?START OF.*?\*\*\*.*$", text, re.M | re.I)
    if m:
        text = text[m.end():]
    m = re.search(r"^\*\*\* ?END OF", text, re.M | re.I)
    if m:
        text = text[:m.start()]
    text = re.sub(r"\[Illustration[^\]]*\]", "", text, flags=re.S)
    text = re.sub(r"\[Footnote[^\]]*\]", "", text, flags=re.S)

    paras = []
    for block in re.split(r"\n\s*\n", text):
        lines = [l.strip() for l in block.split("\n") if l.strip()]
        if not lines:
            continue
        p = " ".join(lines)
        p = re.sub(r"\s{2,}", " ", p).strip()
        if not p or JUNK.search(p):
            continue
        is_head = len(p) < 70 and (HEADING.search(p) or (p.upper() == p and re.search(r"[A-Z]", p)))
        paras.append(("# " + p.strip(" ."), True) if is_head else (p, False))

    # Drop title page / table of contents: start at the first substantial
    # paragraph, keeping up to two headings right before it.
    start = next((i for i, (p, h) in enumerate(paras) if not h and len(p) >= 200), 0)
    keep = start
    while keep > 0 and start - keep < 2 and paras[keep - 1][1]:
        keep -= 1
    paras = paras[keep:]
    while paras and paras[-1][1]:
        paras.pop()
    return [p for p, _ in paras]


def excerpt(paras, words=170):
    out, n = [], 0
    for p in paras:
        if p.startswith("# "):
            continue
        w = p.split()
        if n + len(w) > words and out:
            break
        if n + len(w) > words * 1.6:  # one very long opening paragraph: cut at a sentence
            cut = " ".join(w[:words])
            m = re.search(r"^(.*[.!?][\"'’”]?)\s", cut + " ")
            out.append((m.group(1) if m else cut) + " …")
            break
        out.append(p)
        n += len(w)
    return "\n\n".join(out)


def bucket(words):
    if words < 12_500:
        return "short"
    if words <= 25_000:
        return "medium"
    if words <= 220_000:
        return "novel"
    return None


# ---------------------------------------------------------------- main
def main():
    cat = catalog()
    print(f"catalog: {len(cat)} English texts")

    fam = [(g, form) for g, form in famous() if g in cat]
    print(f"wikidata: {len(fam)} famous works with English Gutenberg texts")

    fam_ids = {g for g, _ in fam}
    rest = [g for g, r in cat.items() if g not in fam_ids and is_fiction(r)
            and not COLLECTION.search(r["Title"])
            and "Periodicals" not in r["Subjects"] + r["Bookshelves"]
            and not r["Authors"].startswith("Various")
            and re.search(r"short stories|science fiction|Short Stories|Science-Fiction|Crime|Humour|"
                          r"Adventure|Mystery|Ghost|Horror|Fantasy", r["Subjects"] + r["Bookshelves"])]
    random.Random(7).shuffle(rest)
    candidates = fam + [(g, None) for g in rest]
    print(f"{len(rest)} more catalog candidates")

    shelves = {k: [] for k in TARGET}
    seen_titles = set()
    for n, (gid, form) in enumerate(candidates, 1):
        if all(len(shelves[k]) >= TARGET[k] for k in TARGET):
            break
        r = cat[gid]
        title, author = clean_title(r["Title"]), author_name(r["Authors"])
        if (title.lower(), author) in seen_titles:
            continue
        # A famous short story / novella whose Gutenberg id is a whole collection
        if COLLECTION.search(title) and form != "novel":
            continue
        # Only download when the shelf it could land on still has room.
        if form == "novel" and len(shelves["novel"]) >= TARGET["novel"]:
            continue
        if form is None and len(shelves["short"]) >= TARGET["short"] and len(shelves["medium"]) >= TARGET["medium"]:
            break

        text = download(gid)
        if not text:
            continue
        paras = clean_text(text)
        words = sum(len(p.split()) for p in paras if not p.startswith("# "))
        if words < 1500:
            continue
        b = bucket(words)
        if b is None or len(shelves[b]) >= TARGET[b]:
            continue
        if form in ("short", "medium") and b == "novel":
            continue  # collection masquerading as a single story
        if form is None and b == "novel":
            continue  # unknown novels: keep the novel shelf to famous ones

        seen_titles.add((title.lower(), author))
        TEXTS.mkdir(parents=True, exist_ok=True)
        (TEXTS / f"g{gid}.txt").write_text("\n\n".join(paras), encoding="utf-8", newline="\n")
        shelves[b].append({"id": f"g{gid}", "t": title, "a": author, "w": words, "x": excerpt(paras)})
        print(f"[{n}] {b:6} {words:>7,}w  {title[:50]} — {author}  "
              f"({len(shelves['short'])}/{len(shelves['medium'])}/{len(shelves['novel'])})")

    for k, items in shelves.items():
        out = DATA / f"stories-{k}.json"
        out.write_text(json.dumps({"type": "story", "items": items}, ensure_ascii=False, separators=(",", ":")),
                       encoding="utf-8")
        print(f"stories-{k}: {len(items)} items")

    # Remove texts no longer referenced by any shelf
    used = {f"{it['id']}.txt" for items in shelves.values() for it in items}
    new = DATA / "topical-new.json"  # "New this year" stories (fetch_newpd.py) share the folder
    if new.exists():
        used |= {f"{it['id']}.txt" for it in json.loads(new.read_text(encoding="utf-8"))["items"]}
    for f in TEXTS.glob("*.txt"):
        if f.name not in used:
            f.unlink()


if __name__ == "__main__":
    main()
