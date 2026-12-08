"""Build the Art genres (View) from the Art Institute of Chicago's open access collection.

Usage:  python scripts/fetch_art.py            (needs Pillow)

- Public-domain paintings, drawings and watercolours with an image.
- Each artwork goes in one genre by its subject tags (first match in GENRES order).
- Best known first: the museum's own highlights (is_boosted / boost_rank), then works
  with a written description, then those people look at most.
- Card images (600 px WebP, ~50 KB) are saved in data/art/, and zoomable high-resolution
  copies (1,600 px WebP, ~250 KB) in data/art-hd/. The app downloads the high-resolution
  set for a genre only when you tap "Save high resolution". (They're hosted here rather
  than fetched from the museum by the app: its image server doesn't serve browser
  requests, and the images are CC0.)

Licences: images and data CC0; the `description` text is CC BY 4.0 (credited on every card).
"""
import html
import io
import json
import re
import time
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
ART = DATA / "art"
CACHE = ROOT / ".cache" / "art"
API = "https://api.artic.edu/api/v1/artworks/search"
IIIF = "https://www.artic.edu/iiif/2/{}/full/843,/0/default.jpg"
UA = {"User-Agent": "driftleaf-builder/1.0 (personal offline reader)", "Content-Type": "application/json"}
PER_GENRE = 160
CARD_W, QUALITY = 600, 72
HD = DATA / "art-hd"
HD_W, HD_QUALITY = 1600, 70
IIIF_HD = "https://www.artic.edu/iiif/2/{}/full/1686,/0/default.jpg"   # the museum's "large" size

# genre id, label kind, subject terms (lower-case, matched against subject + term titles)
# Order matters: a work goes to the first genre whose terms match. Specific subjects first, so a
# park scene with a dog isn't "Animals" and a still life with game birds isn't either.
GENRES = [
    ("art-religion", ["religion", "religious", "christian subjects", "christianity", "jesus", "saints", "virgin mary",
                      "biblical", "mythology", "mythological figures", "gods (deities)", "goddesses", "buddha", "angels",
                      "madonna", "religious scenes", "religious figures"]),
    ("art-portraits", ["portraits", "portrait", "portraits: male subject", "portraits: female subject", "self-portraits",
                       "busts"]),
    ("art-stilllife", ["still life", "still lifes", "fruit", "vase", "vases", "flowers", "floral motifs", "plants"]),
    ("art-landscapes", ["seascapes", "seascape", "boats", "ships", "waves", "harbors", "beaches", "ocean", "sea",
                        "landscapes", "landscape", "trees", "clouds", "sky", "nature", "mountains", "rivers", "water",
                        "weather/seasons", "foliage", "gardens", "wilderness", "snow", "winter", "haystacks",
                        "seasons", "rural life", "farm", "summer", "autumn", "spring"]),
    ("art-animals", ["animals", "dogs", "cats", "horse", "horses", "birds", "cattle", "lions"]),
    ("art-everyday", ["cityscapes", "cityscape", "urban life", "streets", "bridges", "paris", "venice", "london",
                    "train stations", "railroads",
                      "interior", "interiors", "children", "leisure", "entertainment", "dance", "domestic scenes", "work", "labor", "families",
                      "mothers", "dancers", "music", "people", "figures", "women", "men", "woman", "man", "fashion"]),
]
FIELDS = ["id", "title", "artist_title", "artist_display", "date_display", "medium_display", "place_of_origin",
          "image_id", "thumbnail", "description", "short_description", "subject_titles", "term_titles",
          "artwork_type_title", "is_boosted", "boost_rank", "has_not_been_viewed_much"]


def search(body):
    for attempt in range(5):
        try:
            req = urllib.request.Request(API, data=json.dumps(body).encode(), headers=UA)
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)
        except Exception as e:
            print(f"   retry ({e})")
            time.sleep(10 * (attempt + 1))
    raise SystemExit("AIC API not responding")


# The search API stops at 1,000 results per query, so ask period by period.
PERIODS = [(-5000, 1400), (1400, 1500), (1500, 1600), (1600, 1650), (1650, 1700), (1700, 1750), (1750, 1800),
           (1800, 1820), (1820, 1840), (1840, 1850), (1850, 1860), (1860, 1865), (1865, 1870), (1870, 1875),
           (1875, 1880), (1880, 1885), (1885, 1890), (1890, 1895), (1895, 1900), (1900, 1905), (1905, 1910),
           (1910, 1920), (1920, 2100)]


def all_artworks():
    f = CACHE / "artworks.json"
    if f.exists():
        return json.loads(f.read_text(encoding="utf-8"))
    out, seen = [], set()
    for types in (["Painting"], ["Drawing and Watercolor"]):
        for lo, hi in PERIODS:
            page = 1
            while True:
                body = {"query": {"bool": {"must": [
                    {"term": {"is_public_domain": True}}, {"exists": {"field": "image_id"}},
                    {"terms": {"artwork_type_title.keyword": types}},
                    {"range": {"date_start": {"gte": lo, "lt": hi}}}]}},
                    "fields": FIELDS, "limit": 100, "page": page}
                d = search(body)
                for a in d["data"]:
                    if a["id"] not in seen:
                        seen.add(a["id"]); out.append(a)
                total = d["pagination"]["total"]
                if page >= d["pagination"]["total_pages"] or page >= 10:
                    if total > 1000:
                        print(f"   note: {types[0]} {lo}-{hi} has {total}; only the first 1,000 fetched")
                    break
                page += 1
                time.sleep(1.1)
            print(f"   {types[0]} {lo}-{hi}: {total} · {len(out)} so far")
            time.sleep(1.1)
    CACHE.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(out), encoding="utf-8")
    return out


def text(s):
    s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
    return re.sub(r"\s+", " ", s).strip()


def card_image(a):
    out = ART / f"{a['id']}.webp"
    if out.exists():
        return True
    raw_f = CACHE / "img" / f"{a['id']}.jpg"
    if raw_f.exists():
        raw = raw_f.read_bytes()
    else:
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(IIIF.format(a["image_id"]), headers=UA), timeout=60) as r:
                    raw = r.read()
                break
            except Exception as e:
                print(f"   image retry {a['id']} ({e})")
                time.sleep(8 * (attempt + 1))
        else:
            return False
        raw_f.parent.mkdir(parents=True, exist_ok=True)
        raw_f.write_bytes(raw)
        time.sleep(0.4)
    im = Image.open(io.BytesIO(raw)).convert("RGB")
    if im.width > CARD_W:
        im = im.resize((CARD_W, round(im.height * CARD_W / im.width)), Image.LANCZOS)
    ART.mkdir(parents=True, exist_ok=True)
    im.save(out, "WEBP", quality=QUALITY, method=6)
    return True


def hd_image(a):
    """1,600 px copy for zooming; None when the museum only offers card size for this work."""
    out = HD / f"{a['id']}.webp"
    if not out.exists():
        raw = None
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(IIIF_HD.format(a["image_id"]), headers=UA), timeout=90) as r:
                    raw = r.read()
                break
            except Exception as e:
                print(f"   hd retry {a['id']} ({e})")
                time.sleep(8 * (attempt + 1))
        if not raw:
            return None
        time.sleep(0.3)
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        if im.width < 1000:                       # museum redirected to its small size: no gain
            return None
        if im.width > HD_W:
            im = im.resize((HD_W, round(im.height * HD_W / im.width)), Image.LANCZOS)
        HD.mkdir(parents=True, exist_ok=True)
        im.save(out, "WEBP", quality=HD_QUALITY, method=6)
    return out


def main():
    works = all_artworks()
    print(f"{len(works)} public-domain paintings / drawings with images")
    # best known first
    works.sort(key=lambda a: (not a.get("is_boosted"), a.get("boost_rank") or 10**6,
                              not (a.get("description") or a.get("short_description")),
                              bool(a.get("has_not_been_viewed_much"))))
    taken, genres = set(), {g: [] for g, _ in GENRES}
    for a in works:
        subjects = [t.lower() for t in a.get("subject_titles") or []]
        tags = set(subjects) | {t.lower() for t in a.get("term_titles") or []}
        th = a.get("thumbnail") or {}
        if not th.get("width") or not th.get("height") or a["id"] in taken:
            continue
        # The museum's term list puts the main subject first ("leisure" for La Grande Jatte,
        # "urban life" for Paris Street): classify by that, then fall back to all the tags.
        primary = [t.lower() for t in a.get("term_titles") or [] if t.lower() in subjects]
        # Religious subjects and portraits are tagged reliably: decide those on all tags first.
        g = next((g for g, terms in GENRES[:2] if tags & set(terms)), None) or             next((g for t in primary for g, terms in GENRES[2:] if t in terms), None) or             next((g for g, terms in GENRES[2:] if tags & set(terms)), None)
        if g and len(genres[g]) < (200 if g in ("art-landscapes", "art-everyday") else PER_GENRE):
            genres[g].append(a)
            taken.add(a["id"])

    for g, picked in genres.items():
        items = []
        for n, a in enumerate(picked, 1):
            if not card_image(a):
                continue
            desc = text(a.get("description")) or text(a.get("short_description"))
            place = a.get("place_of_origin") or ""
            items.append({
                "id": f"a{a['id']}", "t": text(a["title"]) or "Untitled", "a": a.get("artist_title") or "Unknown artist",
                "ad": text(a.get("artist_display")), "dt": a.get("date_display") or "",
                "md": text(a.get("medium_display")) + (f" · {place}" if place else ""),
                "x": desc, "img": f"art/{a['id']}.webp", "iid": a["image_id"],
                "w": a["thumbnail"]["width"], "h": a["thumbnail"]["height"],
                **({"hd": f"art-hd/{a['id']}.webp", "hb": hd.stat().st_size} if (hd := hd_image(a)) else {}),
                "alt": text((a.get("thumbnail") or {}).get("alt_text")),
            })
            if n % 40 == 0:
                print(f"   {g}: images {n}/{len(picked)}")
        out = DATA / f"{g}.json"
        out.write_text(json.dumps({"type": "art", "items": items}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        size = sum((DATA / it["img"]).stat().st_size for it in items)
        hd_size = sum(i.get("hb", 0) for i in items)
        print(f"{g}: {len(items)} works ({sum(bool(i['x']) for i in items)} with a description), "
              f"{out.stat().st_size // 1024} KB text + {size / 1e6:.1f} MB card images; "
              f"{sum('hd' in i for i in items)} high-res, {hd_size / 1e6:.0f} MB")


def cleanup():
    used = set()
    for f in DATA.glob("art-*.json"):
        used |= {Path(it["img"]).name for it in json.loads(f.read_text(encoding="utf-8"))["items"]}
    hd_used = set()
    for f in DATA.glob("art-*.json"):
        hd_used |= {Path(it["hd"]).name for it in json.loads(f.read_text(encoding="utf-8"))["items"] if it.get("hd")}
    for f in ART.glob("*.webp"):
        if f.name not in used:
            f.unlink()
    for f in HD.glob("*.webp"):
        if f.name not in hd_used:
            f.unlink()


if __name__ == "__main__":
    main()
    cleanup()
