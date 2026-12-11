"""Build data/topical.json: the pieces Topical readings can deal, each tagged with WHEN it fits.

Usage:  python scripts/build_topical.py      (after topical_meta.py; fetch_newpd.py optional)
        then python scripts/build_index.py

The phone decides what's topical today from the tags, so the list changes every day
and every hour without being online. A tag never says "today": it says
  d  [["12-10", "b", 1830, "Emily Dickinson"], ...]  on this day: b born, d died,
                                                     e began (battle, war), p published, r released
  y  [[1876, "p", ""], ...]                          milestone years: p published, c painted,
                                                     e began, r released, b born, d died
  h  ["christmas"]                                   holidays (dates worked out on the phone)
  t  ["morning"]                                     time of day: morning noon afternoon evening night
  s  ["winter"]                                      season (flipped for the southern hemisphere)
  n  1930                                            entered the US public domain this year (YEAR = n + 96)
Milestones are kept only for this year and next (YEARS), so re-run this every January
(the GitHub Action does). Everything else is good for any year.
"""
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_index  # noqa: E402  (genre labels)

DATA = Path(__file__).resolve().parent.parent / "data"
META = Path(__file__).resolve().parent / "topical_meta.json"
THIS_YEAR = datetime.date.today().year
YEARS = (THIS_YEAR, THIS_YEAR + 1)

# Daily picks per person, so a birthday doesn't bring all 446 Dickinson poems at once.
PER_PERSON = {"poem": 6, "quote": 3, "art": 2, "story": 2}

WORD = lambda *w: re.compile(r"\b(" + "|".join(w) + r")\b", re.I)
TIMES = {
    "morning": WORD("morning", "mornings", "dawn", "dawning", "daybreak", "sunrise", "sun-rise", "aurora", "matins", "lark"),
    "noon": WORD("noon", "noonday", "noontide", "noon-day", "midday", "mid-day"),
    "afternoon": WORD("afternoon", "afternoons"),
    "evening": WORD("evening", "evenings", "eventide", "sunset", "sun-set", "dusk", "twilight", "vespers", "gloaming", "nightfall"),
    "night": WORD("night", "nights", "midnight", "nocturne", "moonlight", "moonlit", "starlight", "starlit"),
}
SEASONS = {
    "spring": WORD("spring", "springtime", "spring-time", "april", "vernal", "blossom", "blossoms", "cuckoo", "daffodils?", "primroses?"),
    "summer": WORD("summer", "summers", "summer's", "summertime", "june", "july", "haymaking", "hay-making"),
    "autumn": WORD("autumn", "autumnal", "autumn's", "october", "november", "harvest", "harvest-home", "falling leaves"),
    "winter": WORD("winter", "winters", "winter's", "wintry", "snow", "snows", "snowflakes?", "frost", "frosty", "december", "january",
                   "february", "sleet", "icicles?"),
}
HOLIDAYS = {
    "christmas": WORD("christmas", "christmas-tide", "yule", "yuletide", "nativity", "noel"),
    "newyear": WORD("new year", "new-year", "new year's", "old year", "auld lang syne"),
    "valentine": WORD("valentine", "valentines", "valentine's"),
    "halloween": WORD("hallowe'en", "halloween", "hallowe’en", "all hallows"),
    "thanksgiving": WORD("thanksgiving"),
    "easter": WORD("easter", "easter-day", "eastertide"),
    "mayday": WORD("may-day", "may day", "may morning", "maypole", "may-pole"),
    "midsummer": WORD("midsummer", "midsummer's", "mid-summer", "solstice"),
}


def tags_from(title, lines, pats, title_only=False):
    """Categories this piece is about: named in the title, or clearly dominant in the text."""
    out = [k for k, p in pats.items() if p.search(title)]
    if out or title_only or not lines:
        return out
    n = {k: sum(1 for l in lines if p.search(l)) for k, p in pats.items()}
    total = max(1, sum(1 for l in lines if l.strip()))
    best = max(n, key=n.get)
    others = max([v for k, v in n.items() if k != best] or [0])
    # At least 3 lines (1 in 12) about it, and twice as often as anything else
    if n[best] >= 3 and n[best] * 12 >= total and n[best] >= 2 * others:
        return [best]
    return []


def parse(date):
    """'1830-12-10' -> (1830, '12-10');  '1830' -> (1830, None)."""
    if not date:
        return None, None
    m = re.match(r"(-?\d+)(?:-(\d\d)-(\d\d))?$", date)
    if not m:
        return None, None
    return int(m.group(1)), (f"{m.group(2)}-{m.group(3)}" if m.group(2) else None)


def art_year(dt):
    m = re.search(r"\b(1\d{3}|[5-9]\d{2})\b", dt or "")
    return int(m.group(1)) if m else None


def milestone(year):
    return year is not None and any(y - year > 0 and (y - year) % 50 == 0 for y in YEARS)


def stable(s):
    return int(hashlib.md5(s.encode()).hexdigest()[:8], 16)


def lead(x):
    return x.split("\n\n## ")[0]


def main():
    meta = json.loads(META.read_text(encoding="utf-8"))
    kinds = {gid: kind for _, gs in build_index.GROUPS for gid, _, kind, _ in gs}
    out, by_id = [], {}

    def add(it, gid, typ, tp):
        tp = {k: v for k, v in tp.items() if v}
        if not tp:
            return
        rec = dict(it)
        if typ == "wiki":
            rec["x"] = lead(rec["x"])   # the card's lead; the full article comes with its own genre
        rec.pop("r", None)                # See also links: kept in the genre files
        rec.update({"type": typ, "og": gid, "k": it.get("k") or kinds.get(gid, ""), "tp": tp})
        if rec["id"] in by_id:            # same piece in two places: merge the reasons
            old = by_id[rec["id"]]["tp"]
            for k, v in tp.items():
                old[k] = old.get(k) or v if not isinstance(v, list) else old.get(k, []) + [x for x in v if x not in old.get(k, [])]
            return
        by_id[rec["id"]] = rec
        out.append(rec)

    def person_tags(name, who=None):
        p = meta["people"].get(name) or {}
        d, y = [], []
        for code in ("b", "d"):
            yr, md = parse(p.get(code))
            if md:
                d.append([md, code, yr, who or name])
            if milestone(yr):
                y.append([yr, code, who or name])
        return d, y

    genres = {}
    for f in sorted(DATA.glob("*.json")):
        doc = json.loads(f.read_text(encoding="utf-8"))
        if isinstance(doc, dict) and doc.get("type") in ("poem", "story", "art", "quote", "wiki") and "items" in doc \
                and f.stem not in ("topical", "topical-new"):
            genres[f.stem] = doc

    # ------------------------------------------------ poems, stories, art, quotes: by their author's dates
    groups = {}  # (type, person) -> [(item, gid, tp)]
    for gid, doc in genres.items():
        typ = doc["type"]
        if typ == "wiki":
            continue
        for it in doc["items"]:
            tp = {}
            if typ == "poem":
                tp["t"] = tags_from(it["t"], it["l"], TIMES)
                tp["s"] = tags_from(it["t"], it["l"], SEASONS)
                tp["h"] = tags_from(it["t"], it["l"][:12], HOLIDAYS, title_only=False)
            if typ == "art":
                tp["t"] = tags_from(it["t"], None, TIMES, title_only=True)
                tp["s"] = tags_from(it["t"], None, SEASONS, title_only=True)
                tp["h"] = tags_from(it["t"], None, HOLIDAYS, title_only=True)
                yr = art_year(it.get("dt"))
                if milestone(yr):
                    tp["y"] = [[yr, "c", ""]]
            if typ in ("poem", "story"):
                yr, md = parse((meta["works"].get(it["id"]) or {}).get("p"))
                if milestone(yr):
                    tp["y"] = [[yr, "p", ""]]
                if md and typ == "story":
                    tp["d"] = [[md, "p", yr, ""]]
            person = it.get("u") if typ == "quote" else it.get("a")
            groups.setdefault((typ, person), []).append((it, gid, tp))

    for (typ, person), entries in groups.items():
        d, y = person_tags(person, None) if person else ([], [])
        if typ == "quote":
            d = [[md, c, yr, entries[0][0].get("a") or who] for md, c, yr, who in d]
            y = [[yr, c, entries[0][0].get("a") or who] for yr, c, who in y]
        # On their day: a few of their best-suited pieces (short ones first, then a stable shuffle)
        def rank(e):
            it = e[0]
            size = len(it["l"]) if typ == "poem" else len(it.get("x", "")) if typ == "quote" else it.get("w", 0)
            fit = 0 if (typ != "quote" or 40 <= len(it["x"]) <= 320) and (typ != "poem" or len(it["l"]) <= 40) else 1
            return (fit, stable(it["id"]) % 1000 if typ != "story" else size)
        chosen = {id(e[0]) for e in sorted(entries, key=rank)[:PER_PERSON[typ]]} if (d or y) else set()
        for it, gid, tp in entries:
            if id(it) in chosen:
                tp = {**tp, "d": (tp.get("d") or []) + d, "y": (tp.get("y") or []) + y}
            add(it, gid, typ, tp)

    # ------------------------------------------------ Wikipedia cards: people, battles and wars, pop culture
    for gid, doc in genres.items():
        if doc["type"] != "wiki" or not gid.startswith(("wiki-figures", "wiki-battles", "wiki-wars", "pop-")):
            continue
        for it in doc["items"]:
            m = meta["wiki"].get(it["id"]) or {}
            d, y = [], []
            if gid == "wiki-figures":
                for code, key in (("b", "s"), ("d", "p")):
                    yr, md = parse(m.get(key))
                    if md:
                        d.append([md, code, yr, it["t"]])
                    if milestone(yr):
                        y.append([yr, code, it["t"]])
            else:
                # books are published; films, comics and games are released
                code, key = (("p" if gid == "pop-books" else "r"), "p") if gid.startswith("pop-") else ("e", "s")
                yr, md = parse(m.get(key))
                if md:
                    d.append([md, code, yr, ""])
                if milestone(yr):
                    y.append([yr, code, ""])
            add(it, gid, "wiki", {"d": d, "y": y})

    # ------------------------------------------------ new to the public domain
    new = DATA / "topical-new.json"
    if new.exists():
        doc = json.loads(new.read_text(encoding="utf-8"))
        for it in doc["items"]:
            add({k: v for k, v in it.items() if k != "py"}, "topical-new", "story", {"n": it["py"]})

    (DATA / "topical.json").write_text(json.dumps({"type": "mixed", "items": out}, ensure_ascii=False, separators=(",", ":")),
                                      encoding="utf-8")
    count = lambda k: sum(1 for r in out if r["tp"].get(k))
    days = {}
    for r in out:
        for md, *_ in r["tp"].get("d", []):
            days[md] = days.get(md, 0) + 1
    print(f"topical: {len(out)} pieces, {(DATA / 'topical.json').stat().st_size / 1e6:.1f} MB")
    print(f"  on this day: {count('d')} (every day has {min(days.values()) if days else 0}–{max(days.values()) if days else 0}, "
          f"{366 - len(days)} days with none)")
    print(f"  milestones {YEARS}: {count('y')}   holidays: {count('h')}   time of day: {count('t')}   "
          f"season: {count('s')}   new: {count('n')}")
    for k in ("t", "s", "h"):
        tally = {}
        for r in out:
            for v in r["tp"].get(k, []):
                tally[v] = tally.get(v, 0) + 1
        print(f"  {k}: {tally}")


if __name__ == "__main__":
    main()
