"""Look up the dates Topical readings needs, from Wikidata. Run before build_topical.py.

Usage:  python scripts/topical_meta.py            (only looks up what's new)
        python scripts/topical_meta.py --refresh  (looks everything up again)

Writes scripts/topical_meta.json:
  people : name -> {"q": QID, "b": "YYYY-MM-DD"|"YYYY", "d": ...}   poets, authors, artists, quoted people
  wiki   : item id -> {"q": QID, "s": date, "p": date}               figures (s=born, p=died),
                                                                     battles/wars (s=start), pop (p=released)
  works  : item id -> {"q": QID, "p": date}                          poems and stories (first published)
Dates keep only the precision Wikidata has: "1830-12-10" (day) or "1830" (year).
Uses the Wikipedia / Wikiquote / Wikidata APIs (batches of 50), not the query service.
"""
import json
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = Path(__file__).resolve().parent / "topical_meta.json"
UA = {"User-Agent": "driftleaf-builder/1.0 (offline reader; topical dates)"}

# Names that don't resolve on their own (disambiguation pages, short names).
PEOPLE_FIX = {
    "Robinson": "Edwin Arlington Robinson",
    "Edward Thomas": "Edward Thomas (poet)",
    "John Clare": "John Clare",
    "Thomas Moore": "Thomas Moore",
    "William Barnes": "William Barnes",
    "John Gay": "John Gay",
    "Michael Drayton": "Michael Drayton",
    "Ben Jonson": "Ben Jonson",
}
# Words in a Wikidata description that mean "the right kind of person" when a name is ambiguous.
SUFFIXES = [" (poet)", " (writer)", " (author)", " (novelist)", " (painter)", " (artist)"]


def get(url, params, tries=6):
    url += "?" + urllib.parse.urlencode(params)
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            wait = int(e.headers.get("Retry-After") or 0) or 5 * (n + 1)
            print(f"    HTTP {e.code}, waiting {wait}s")
            time.sleep(wait)
        except (urllib.error.URLError, TimeoutError, socket.timeout) as e:
            print(f"    {e}, retrying")
            time.sleep(10 * (n + 1))
    raise RuntimeError("giving up on " + url)


def chunks(xs, n=50):
    xs = list(xs)
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def wiki_api(site, **params):
    p = {"action": "query", "format": "json", "formatversion": 2, **params}
    time.sleep(0.2)
    return get(f"https://{site}/w/api.php", p)


def qids_for_titles(site, titles):
    """title -> (QID or None, is_disambiguation), following redirects."""
    out = {}
    for batch in chunks(titles):
        r = wiki_api(site, prop="pageprops", ppprop="wikibase_item|disambiguation", redirects=1, titles="|".join(batch))
        q = r.get("query", {})
        alias = {}
        for k in ("normalized", "redirects"):
            for x in q.get(k, []):
                alias[x["to"]] = alias.get(x["from"], x["from"])
        back = {}
        for t in batch:
            back[t] = t
        # map final title -> original title(s)
        final_of = {}
        for t in batch:
            f = t
            for x in q.get("normalized", []):
                if x["from"] == f:
                    f = x["to"]
            for x in q.get("redirects", []):
                if x["from"] == f:
                    f = x["to"]
            final_of.setdefault(f, []).append(t)
        for page in q.get("pages", []):
            pp = page.get("pageprops", {})
            for t in final_of.get(page["title"], []):
                out[t] = (pp.get("wikibase_item"), "disambiguation" in pp)
    return out


def qids_for_pageids(pageids):
    out = {}
    for batch in chunks(pageids):
        r = wiki_api("en.wikipedia.org", prop="pageprops", ppprop="wikibase_item", pageids="|".join(batch))
        for page in r.get("query", {}).get("pages", []):
            q = page.get("pageprops", {}).get("wikibase_item")
            if q:
                out[str(page["pageid"])] = q
    return out


def entities(qids):
    out = {}
    for batch in chunks(sorted(set(qids))):
        time.sleep(0.2)
        r = get("https://www.wikidata.org/w/api.php",
                {"action": "wbgetentities", "ids": "|".join(batch), "props": "claims", "format": "json"})
        out.update(r.get("entities", {}))
    return out


def claim_values(ent, prop):
    cl = ent.get("claims", {}).get(prop, [])
    pref = [c for c in cl if c.get("rank") == "preferred"] or [c for c in cl if c.get("rank") != "deprecated"]
    return [c["mainsnak"].get("datavalue", {}).get("value") for c in pref if c["mainsnak"].get("datavalue")]


def date_of(ent, *props):
    """First date among props, as 'YYYY-MM-DD' (day precision) or 'YYYY'."""
    for prop in props:
        for v in claim_values(ent, prop):
            if not isinstance(v, dict) or "time" not in v:
                continue
            m = re.match(r"([+-])(\d+)-(\d\d)-(\d\d)", v["time"])
            if not m:
                continue
            year = int(m.group(2)) * (-1 if m.group(1) == "-" else 1)
            if v.get("precision", 0) >= 11 and m.group(3) != "00" and m.group(4) != "00":
                return f"{year}-{m.group(3)}-{m.group(4)}"
            if v.get("precision", 0) >= 9:
                return str(year)
    return None


def ids_of(ent, prop):
    return [v["id"] for v in claim_values(ent, prop) if isinstance(v, dict) and "id" in v]


def load_genres():
    out = {}
    for f in sorted(DATA.glob("*.json")):
        doc = json.loads(f.read_text(encoding="utf-8"))
        if isinstance(doc, dict) and "type" in doc and "items" in doc:
            out[f.stem] = doc
    return out


def write(meta):
    OUT.write_text(json.dumps(meta, ensure_ascii=False, indent=0, sort_keys=True), encoding="utf-8")


def main():
    refresh = "--refresh" in sys.argv
    meta = {"people": {}, "wiki": {}, "works": {}}
    if OUT.exists() and not refresh:
        meta = json.loads(OUT.read_text(encoding="utf-8"))
    genres = load_genres()

    # ---------------------------------------------------------------- wiki items
    wiki_ids = [it["id"] for g, d in genres.items() if g.startswith(("wiki-figures", "wiki-battles", "wiki-wars", "pop-"))
                for it in d["items"]]
    todo = [i for i in wiki_ids if i not in meta["wiki"]]
    print(f"wiki items: {len(todo)} to look up")
    if todo:
        qmap = qids_for_pageids([i[1:] for i in todo])
        ents = entities(qmap.values())
        for i in todo:
            q = qmap.get(i[1:])
            e = ents.get(q, {}) if q else {}
            # s: born / began, p: died / published. Battles use point in time when there's no start.
            if q and ids_of(e, "P31") and "Q5" in ids_of(e, "P31"):
                meta["wiki"][i] = {"q": q, "s": date_of(e, "P569"), "p": date_of(e, "P570")}
            else:
                meta["wiki"][i] = {"q": q, "s": date_of(e, "P580", "P585", "P571"), "p": date_of(e, "P577")}

    write(meta)

    # ---------------------------------------------------------------- people by name
    names = set()
    for g, d in genres.items():
        if d["type"] in ("poem", "story", "art"):
            names.update(it["a"] for it in d["items"] if it.get("a"))
    quote_pages = {it["u"] for g, d in genres.items() if d["type"] == "quote" for it in d["items"] if it.get("u")}
    todo = sorted(n for n in names if n not in meta["people"])
    todo_q = sorted(u for u in quote_pages if u not in meta["people"])
    print(f"people: {len(todo)} names, {len(todo_q)} quoted people to look up")

    found = {}
    if todo:
        first = qids_for_titles("en.wikipedia.org", [PEOPLE_FIX.get(n, n) for n in todo])
        for n in todo:
            q, dis = first.get(PEOPLE_FIX.get(n, n), (None, False))
            found[n] = None if dis else q
        # Ambiguous or missing: try "Name (poet)" etc.
        retry = [n for n in todo if not found[n]]
        if retry:
            alt = qids_for_titles("en.wikipedia.org", [n + s for n in retry for s in SUFFIXES])
            for n in retry:
                for s in SUFFIXES:
                    q, dis = alt.get(n + s, (None, False))
                    if q and not dis:
                        found[n] = q
                        break
    if todo_q:
        wq = qids_for_titles("en.wikiquote.org", todo_q)
        for u in todo_q:
            q, dis = wq.get(u, (None, False))
            found[u] = None if dis else q
    ents = entities(q for q in found.values() if q)
    for n, q in found.items():
        e = ents.get(q, {}) if q else {}
        human = "Q5" in ids_of(e, "P31")
        meta["people"][n] = {"q": q if human else None,
                             "b": date_of(e, "P569") if human else None,
                             "d": date_of(e, "P570") if human else None}
    missing = sorted(n for n in names | quote_pages if not meta["people"].get(n, {}).get("q"))
    if missing:
        print(f"  no Wikidata person for {len(missing)}: {', '.join(missing[:40])}{' …' if len(missing) > 40 else ''}")

    write(meta)

    # ---------------------------------------------------------------- poems: "Title" / "Title (poem)" by the same author
    poems = [(it, meta["people"].get(it["a"], {}).get("q")) for g, d in genres.items() if d["type"] == "poem" for it in d["items"]]
    todo = [(it, aq) for it, aq in poems if it["id"] not in meta["works"] and aq]
    print(f"poems: {len(todo)} to look up")
    if todo:
        def clean_title(t):
            return re.sub(r"\s+", " ", re.sub(r"[\[\]{}|#<>_]", "", t)).strip(" .")[:200]
        titles = sorted({clean_title(it["t"]) + s for it, _ in todo for s in ("", " (poem)") if clean_title(it["t"])})
        tq = qids_for_titles("en.wikipedia.org", titles)
        ents = entities(q for q, dis in tq.values() if q and not dis)
        for it, aq in todo:
            hit = None
            for s in (" (poem)", ""):
                q, dis = tq.get(clean_title(it["t"]) + s, (None, False))
                e = ents.get(q, {}) if q and not dis else {}
                if e and aq in ids_of(e, "P50"):
                    hit = (q, date_of(e, "P577", "P571"))
                    break
            meta["works"][it["id"]] = {"q": hit[0], "p": hit[1]} if hit else {"q": None, "p": None}

    write(meta)

    # ---------------------------------------------------------------- stories: by Gutenberg ebook id (P2034)
    stories = [it for g, d in genres.items() if d["type"] == "story" for it in d["items"]]
    todo = [it for it in stories if it["id"] not in meta["works"]]
    print(f"stories: {len(todo)} to look up")
    for n, it in enumerate(todo):
        gid = it["id"].lstrip("g")
        time.sleep(0.2)
        r = get("https://www.wikidata.org/w/api.php", {"action": "query", "list": "search", "format": "json",
                                                        "srsearch": f"haswbstatement:P2034={gid}", "srlimit": 3})
        qs = [h["title"] for h in r.get("query", {}).get("search", [])]
        p = None
        q = qs[0] if qs else None
        if qs:
            ents = entities(qs)
            for qq in qs:
                e = ents.get(qq, {})
                p = date_of(e, "P577", "P571")
                work = ids_of(e, "P629")  # an edition: use the work's first publication
                if work:
                    w = entities(work[:1]).get(work[0], {})
                    p = date_of(w, "P577", "P571") or p
                    q = work[0]
                if p:
                    break
        meta["works"][it["id"]] = {"q": q, "p": p}
        if n % 25 == 24:
            print(f"  {n + 1}/{len(todo)}")
            write(meta)

    write(meta)
    dated = lambda d, k: sum(1 for v in d.values() if v.get(k))
    print(f"people with birth dates: {dated(meta['people'], 'b')}/{len(meta['people'])}, "
          f"wiki items dated: {sum(1 for v in meta['wiki'].values() if v.get('s') or v.get('p'))}/{len(meta['wiki'])}, "
          f"works dated: {dated(meta['works'], 'p')}/{len(meta['works'])}")


if __name__ == "__main__":
    main()
