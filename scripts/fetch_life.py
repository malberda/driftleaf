"""Build the Life genres (fungi, flora, fauna) with one photo per species.

Usage:  python scripts/fetch_life.py [genre ...]

1. Which species: Wikipedia's editor-curated "Vital articles" lists
   (Level 5, Animals and Plants), whose sections map onto the genres below.
   Fungi use a Wikidata query instead (best-known species by sitelinks);
   the Wikidata query service rate-limits hard, so the rest avoid it.
2. Wikipedia: the article's lead + its main (freely licensed) image.
3. Wikimedia Commons: the image's author and licence, shown under the photo.
4. Each photo is downsized to 500 px and saved as WebP (~30 KB) in data/img/.

Requires Pillow (pip install pillow).
"""
import html
import io
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wiki import UA, api, http_json, paragraphs  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
IMG = DATA / "img"
CACHE = ROOT / ".cache" / "life"
WIDTH, QUALITY = 500, 62

# Wikidata taxa (verified ids)
FUNGI = ["Q764"]
FERNS, MOSSES, CACTI = "Q80005", "Q25347", "Q14560"
ANGIOSPERMS, CONIFERS = "Q25314", "Q132825"
GENRES = {
    "life-fungi":        dict(taxa=FUNGI, limit=150, min_links=8),
    # The rest come from the Vital articles lists ("pool" = which list section).
    # Order matters: earlier genres claim a species first.
    "life-plants-other": dict(pool="nonflowering", limit=150),
    "life-trees":        dict(pool="trees", limit=260, want="tree"),
    "life-flowers":      dict(pool="flowering", limit=300, want="nontree"),
    "life-mammals":      dict(pool="mammals", limit=300),
    "life-birds":        dict(pool="birds", limit=300),
    "life-herps":        dict(pool="herps", limit=250),
    "life-fish":         dict(pool="fish", limit=250),
    "life-insects":      dict(pool="insects", limit=250),
    "life-sea":          dict(pool="sea", limit=250),
    "life-prehistoric":  dict(pool="prehistoric", limit=250),
}
SUCCULENT = re.compile(r"cact|saguaro|opuntia|prickly pear|\baloe|agave|sedum|echeveria|crassula|peyote|"
                       r"succulent|lithops|haworthia|kalanchoe", re.I)
VITAL = "Wikipedia:Vital articles/Level/5/Biological and health sciences/"
PREHISTORIC = re.compile(r"prehistoric|dinosaur|pterosaur|fossil|stem-mammal|proto-mammal|therapsid|"
                         r"reptiliomorph|human evolution|australopith|^homo\b|archosaur", re.I)


def vital_pools():
    """{pool: [titles]} from the Vital articles lists, most important first."""
    pools = {}

    def add(pool, title, rank):
        pools.setdefault(pool, []).append((rank, len(pools.get(pool, [])), title))

    for page in ("Animals", "Plants"):
        f = CACHE / f"vital-{page}.json"
        if f.exists():
            doc = json.loads(f.read_text(encoding="utf-8"))
        else:
            doc = api({"prop": "revisions", "rvprop": "content", "rvslots": "main", "titles": VITAL + page})
            CACHE.mkdir(parents=True, exist_ok=True)
            f.write_text(json.dumps(doc), encoding="utf-8")
        text = doc["query"]["pages"][0]["revisions"][0]["slots"]["main"]["content"]
        heads = {}
        for line in text.split("\n"):
            h = re.match(r"^(=+)\s*(.*?)\s*=+\s*$", line)
            if h:
                lvl = len(h.group(1))
                heads = {k: v for k, v in heads.items() if k < lvl}
                heads[lvl] = h.group(2)
                continue
            m = re.match(r"^#+\s*(?:\{\{[^}]*\}\}\s*)*'*\[\[([^\]|#]+)", line)
            if not m or m.group(1).startswith(("Wikipedia:", "File:", "Category:")):
                continue
            title = m.group(1).strip()
            path = [heads[k] for k in sorted(heads) if k >= 2]   # pages also have a level-1 title heading
            if any(re.search(r"general|basics|by habitat|breeds|individual|obsolete", h, re.I) for h in path):
                continue
            rank = 0 if "Level 3" in line else 1 if "Level 4" in line else 2
            h2, h3, h4 = (path + ["", "", ""])[:3]
            if page == "Animals":
                if any(PREHISTORIC.search(h) for h in path):
                    add("prehistoric", title, rank)
                elif h3 == "Mammals":
                    add("mammals", title, rank)
                elif h3 == "Birds":
                    add("birds", title, rank)
                elif h3 in ("Reptiles", "Amphibians"):
                    add("herps", title, rank)
                elif h3 in ("Fishes", "Agnatha"):
                    add("fish", title, rank)
                elif h3 in ("Arachnids", "Insects and other hexapods", "Myriapoda"):
                    add("insects", title, rank)
                elif h3 in ("Crustaceans", "Chelicerata (except arachnids)") or h2 in (
                        "Mollusks", "Echinoderms", "Bilateria, others", "Cnidarians", "Porifera", "Other animals"):
                    add("sea", title, rank)
            else:
                if h2 != "Plants":
                    continue
                if h3 == "Flowering plants" and SUCCULENT.search(title):
                    add("nonflowering", title, rank)       # cacti & succulents join ferns & mosses
                elif h3 == "Flowering plants":
                    add("flowering", title, rank)
                    add("trees", title, rank)          # split by what the article says
                elif "Conifers" in h4:
                    add("trees", title, rank)
                else:                                   # mosses, lycophytes, ferns, cycads, ginkgo
                    add("nonflowering", title, rank)
    return {k: [t for _, _, t in sorted(v)] for k, v in pools.items()}


_POOLS = None


def pool(name):
    global _POOLS
    if _POOLS is None:
        _POOLS = vital_pools()
        print("   vital pools: " + ", ".join(f"{k} {len(v)}" for k, v in _POOLS.items()))
    return _POOLS.get(name, [])


def scientific_names(qids):
    """{QID: taxon name (P225)} via the regular Wikidata API (not the query service)."""
    out, qids = {}, [q for q in qids if q]
    for i in range(0, len(qids), 50):
        res = http_json("https://www.wikidata.org/w/api.php",
                        {"action": "wbgetentities", "ids": "|".join(qids[i:i + 50]), "props": "claims",
                         "format": "json"})
        for qid, ent in res.get("entities", {}).items():
            for c in ent.get("claims", {}).get("P225", [])[:1]:
                v = c.get("mainsnak", {}).get("datavalue", {}).get("value")
                if isinstance(v, str):
                    out[qid] = v
        time.sleep(1.0)
    return out
SKIP_TITLES = {"Human"}
TREE = re.compile(r"\b(tree|trees|conifer|palm)\b", re.I)
NOT_TREE = re.compile(r"\b(herb|herbs|herbaceous|vegetable|vine|vines|climber|climbing|epiphyt\w*|grass|grasses|"
                      r"orchids?|annual|perennial plant|cabbage|bromeliad)\b", re.I)


def reads_as_tree(description, lead):
    """Mentions trees, and isn't an orchid / vine / herb that merely grows on or near one."""
    first = re.split(r"(?<=[.!?])\s", lead, maxsplit=1)[0]
    if not TREE.search(description + " " + lead[:400]) or re.search(r"\bcact(us|i)\b", description + lead[:400], re.I):
        return False
    return not (NOT_TREE.search(description + " " + first) and not TREE.search(description + " " + first))


def species(cfg):
    """[(title, scientific name)] for the group's best-known species, most famous first.

    Wikidata first collects every species above the sitelink threshold, then
    keeps those under the group; if that pool is too big the query times out,
    so each taxon is queried alone and the threshold doubles on a timeout.
    """
    found = {}
    for taxon in cfg["taxa"]:
        links = cfg["min_links"]
        for _ in range(4):
            q = f"""
            SELECT ?title ?sci (MAX(?n) AS ?links) WHERE {{
              ?item wikibase:sitelinks ?n. hint:Prior hint:rangeSafe true. FILTER(?n >= {links})
              ?item wdt:P105 wd:Q7432.
              ?item wdt:P171+ wd:{taxon}.
              ?item wdt:P225 ?sci.
              ?a schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title.
            }} GROUP BY ?title ?sci ORDER BY DESC(?links) LIMIT {cfg['limit'] * 3}"""
            try:
                res = http_json("https://query.wikidata.org/sparql", {"query": q},
                                "application/sparql-results+json", tries=2)
                break
            except RuntimeError:
                links *= 2
                print(f"   Wikidata timed out for {taxon}; retrying with >= {links} sitelinks")
        else:
            raise SystemExit(f"Wikidata keeps timing out for {taxon}; try again later")
        for b in res["results"]["bindings"]:
            t, n = b["title"]["value"], int(b["links"]["value"])
            if t not in SKIP_TITLES and n > found.get(t, (0, ""))[0]:
                found[t] = (n, b["sci"]["value"])
        time.sleep(15)  # go easy on the query service between taxa
    ranked = sorted(found.items(), key=lambda kv: -kv[1][0])
    return [(t, sci) for t, (n, sci) in ranked]


_ARTICLES = {}   # title -> page dict (or None), shared between genres in one run


def articles(cands):
    """[(title, sci)] -> list of page dicts (rank order) with extract, description, thumbnail."""
    todo = [c for c in cands if c[0] not in _ARTICLES]
    for i in range(0, len(todo), 20):
        batch = todo[i:i + 20]
        res = api({"prop": "extracts|description|pageimages|pageprops", "exintro": 1, "explaintext": 1,
                   "exlimit": 20, "ppprop": "wikibase_item",
                   "piprop": "thumbnail|name", "pithumbsize": WIDTH, "pilicense": "free",
                   "titles": "|".join(t for t, _ in batch)})
        alias = {}
        for k in ("normalized", "redirects"):
            for r in res["query"].get(k, []):
                alias[r["from"]] = r["to"]
        pages = {p["title"]: p for p in res["query"].get("pages", []) if "missing" not in p}
        for t, sci in batch:
            tt = t
            while tt in alias:
                tt = alias[tt]
            p = pages.get(tt)
            if p and p.get("thumbnail") and p.get("pageimage"):
                p["sci"] = sci
                _ARTICLES[t] = p
            else:
                _ARTICLES[t] = None
        print(f"   articles {min(i + 20, len(todo))}/{len(todo)}")
        time.sleep(3.0)
    return [dict(_ARTICLES[t]) for t, _ in cands if _ARTICLES.get(t)]


def credits(files):
    """{file name: (author, licence, file page url)} from Commons metadata."""
    out = {}
    files = list(files)
    for i in range(0, len(files), 40):
        batch = files[i:i + 40]
        res = api({"prop": "imageinfo", "iiprop": "extmetadata|url",
                   "iiextmetadatafilter": "Artist|LicenseShortName|Credit",
                   "titles": "|".join("File:" + f for f in batch)})
        norm = {r["to"]: r["from"] for r in res["query"].get("normalized", [])}
        for p in res["query"].get("pages", []):
            ii = (p.get("imageinfo") or [{}])[0]
            md = ii.get("extmetadata", {})
            artist = re.sub(r"<[^>]+>", "", html.unescape(md.get("Artist", {}).get("value", "")
                                                          or md.get("Credit", {}).get("value", ""))).strip()
            artist = re.sub(r"\s+", " ", artist)
            if len(artist) > 60:
                artist = artist[:57].rsplit(" ", 1)[0] + "…"
            lic = md.get("LicenseShortName", {}).get("value", "")
            name = norm.get(p["title"], p["title"])[5:]
            out[name.replace(" ", "_")] = (artist or "Wikimedia Commons", lic or "see file page",
                                           ii.get("descriptionurl", ""))
        time.sleep(2.0)
    return out


def photo(pageid, url):
    out = IMG / f"{pageid}.webp"
    if out.exists():
        return out
    raw_f = CACHE / f"{pageid}.img"
    if raw_f.exists():
        raw = raw_f.read_bytes()
    else:
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                    raw = r.read()
                break
            except Exception as e:
                print(f"    image retry ({e})")
                time.sleep(10 * (attempt + 1))
        else:
            return None
        CACHE.mkdir(parents=True, exist_ok=True)
        raw_f.write_bytes(raw)
        time.sleep(0.5)
    im = Image.open(io.BytesIO(raw))
    im = im.convert("RGB")
    if im.width > WIDTH:
        im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
    if im.height > WIDTH * 1.25:           # very tall portraits: crop to 4:5 around the upper middle
        h = round(WIDTH * 1.25)
        top = max(0, round((im.height - h) * 0.35))
        im = im.crop((0, top, im.width, top + h))
    IMG.mkdir(parents=True, exist_ok=True)
    im.save(out, "WEBP", quality=QUALITY, method=6)
    return out


def build(genre, cfg, used):
    print(f"== {genre}")
    if cfg.get("pool"):
        cands = [(t, None) for t in pool(cfg["pool"]) if t not in used]
        print(f"   {len(cands)} candidates from the Vital articles list")
    else:
        cands = [c for c in species(cfg) if c[0] not in used]
        print(f"   {len(cands)} candidates from Wikidata")
    pages = articles(cands if cfg.get("want") else cands[: cfg["limit"] * 2])
    keep = []
    for p in pages:
        if p["pageid"] in used:
            continue
        lead = paragraphs(p.get("extract", ""))[:4]
        if sum(len(x.split()) for x in lead) < 40:
            continue
        text = (p.get("description", "") + " " + " ".join(lead)[:400])
        if cfg.get("want"):
            if (cfg["want"] == "tree") != reads_as_tree(p.get("description", ""), " ".join(lead)):
                continue
        p["lead"] = lead
        keep.append(p)
        if len(keep) >= cfg["limit"]:
            break
    if cfg.get("pool"):
        sci = scientific_names([(p.get("pageprops") or {}).get("wikibase_item") for p in keep])
        for p in keep:
            p["sci"] = sci.get((p.get("pageprops") or {}).get("wikibase_item"), "")
    cred = credits({p["pageimage"] for p in keep})
    items = []
    for n, p in enumerate(keep, 1):
        f = photo(p["pageid"], p["thumbnail"]["source"])
        if not f:
            continue
        who, lic, page = cred.get(p["pageimage"].replace(" ", "_"), ("Wikimedia Commons", "see file page", ""))
        used.add(p["pageid"])
        used.add(p["title"])
        items.append({
            "id": f"w{p['pageid']}", "t": p["title"], "d": p.get("description", ""),
            "x": "\n\n".join(p["lead"]), "m": p["sci"],
            "img": f"img/{p['pageid']}.webp", "ia": who, "il": lic, "iu": page,
        })
        if n % 25 == 0:
            print(f"   photos {n}/{len(keep)}")
    out = DATA / f"{genre}.json"
    out.write_text(json.dumps({"type": "wiki", "items": items}, ensure_ascii=False, separators=(",", ":")),
                   encoding="utf-8")
    size = sum((DATA / it["img"]).stat().st_size for it in items)
    print(f"   wrote {len(items)} items, {out.stat().st_size // 1024} KB text + {size / 1e6:.1f} MB photos")


def main():
    wanted = sys.argv[1:] or list(GENRES)
    used = set()
    # earlier genres claim species first (cacti before flowers, trees before flowers)
    for g in GENRES:
        if g in wanted:
            build(g, GENRES[g], used)
        else:
            f = DATA / f"{g}.json"
            if f.exists():
                for it in json.loads(f.read_text(encoding="utf-8"))["items"]:
                    used.add(int(it["id"][1:]))
                    used.add(it["t"])


if __name__ == "__main__":
    main()
