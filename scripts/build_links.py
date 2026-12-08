"""Add "See also" links between cards (the rabbit-hole system).

Usage:  python scripts/build_links.py      (then python scripts/build_index.py)

Works offline on the data already in data/*.json:

  - Wikipedia-based cards (history, places, philosophy, night sky, life): a
    card links to the other cards its summary mentions by title ("...defeated
    Napoleon at Waterloo..."). Earlier mentions rank higher; a link into a
    different genre gets a small boost so trails wander. Cards that mention
    this one fill any remaining slots.
  - Poems, stories and quotes: link to their author's card, when the app has
    one (Abraham Lincoln's quotes -> the Abraham Lincoln card).

Each item gets "r": up to MAX_STORED target ids, best first. The app shows the
first few whose genre is downloaded, so links never lead somewhere offline.
"""
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
MAX_STORED = 8
MIN_LEN = 4
COMMON_SHARE = 0.015      # single-word titles found in more summaries than this are too generic to link
CASELESS_GENRES = ("life-", "wiki-philosophy", "wiki-politics")   # titles that appear lower-case in prose


def load():
    files = {}
    for f in sorted(DATA.glob("*.json")):
        if f.name == "genres.json":
            continue
        doc = json.loads(f.read_text(encoding="utf-8"))
        if isinstance(doc, dict) and "type" in doc and "items" in doc:   # genre files only (not audio.json etc.)
            files[f.stem] = doc
    return files


def names_for(item, genre):
    """Surface forms a mention of this card could take."""
    t = item["t"]
    base = re.sub(r"\s*\([^)]*\)\s*$", "", t).strip()          # "Pollux (star)" -> "Pollux"
    out = {base}
    if "," in base and genre == "wiki-figures":                 # "Arthur Wellesley, 1st Duke of Wellington"
        tail = re.sub(r"^\s*\d+(st|nd|rd|th)\s+", "", base.split(",", 1)[1]).strip()
        if len(tail.split()) >= 2:
            out.add(tail)
    return {n for n in out if len(n) >= MIN_LEN}


def text_of(item):
    # Pop culture cards: only the spoiler-free introduction, never the plot.
    return item.get("x", "").split("\n\n## Plot\n\n")[0].replace("\n", " ")


def main():
    files = load()
    genre_of, title_of = {}, {}
    targets = []                                            # (surface name, id, genre, caseless)
    for g, doc in files.items():
        if doc["type"] not in ("wiki", "story"):
            continue
        for it in doc["items"]:
            genre_of[it["id"]] = g
            title_of[it["id"]] = it["t"]
            if doc["type"] == "story" and len(it["t"].split()) < 2:
                continue                                    # one-word book titles ("Emma") are too ambiguous
            for n in names_for(it, g):
                # Lower-case matching only where prose writes the name in lower case: species
                # ("the red fox"), and multi-word concepts ("free will"). A one-word philosophy or
                # politics title ("Emergence", "Absolute") must appear capitalised.
                caseless = g.startswith("life-") or (g.startswith(CASELESS_GENRES) and " " in n)
                # One-word concepts Wikipedia itself has to disambiguate ("Universal (metaphysics)")
                # mostly turn up meaning something else ("Universal Pictures").
                if g.startswith(("wiki-philosophy", "wiki-politics")) and " " not in n and "(" in it["t"]:
                    continue
                targets.append((n, it["id"], g, caseless))

    wiki_items = [(g, it) for g, doc in files.items() if doc["type"] == "wiki" for it in doc["items"]]
    # Cards titled by their scientific name ("Panthera"): always capitalised, so a capital
    # mid-sentence doesn't mean "a person or place" for them.
    scientific = {it["id"] for _, it in wiki_items if it.get("m") and it["m"] == it["t"]}
    texts = {it["id"]: text_of(it) for _, it in wiki_items}

    # Drop generic one-word names ("War", "Logic", "Plant") that appear in too many summaries.
    # Count, in one pass, how many summaries contain each word (exact case and lower-cased).
    docs_with, docs_with_lower = Counter(), Counter()
    for t in texts.values():
        words = set(re.findall(r"\w+", t))
        docs_with.update(words)
        docs_with_lower.update({w.lower() for w in words})
    limit = COMMON_SHARE * len(texts)
    usable = []
    for n, tid, g, caseless in targets:
        # Generic = the name is also an everyday lower-case word ("reason", "will", "plant").
        # Proper nouns mentioned everywhere ("Napoleon", "Rome") are real mentions and stay.
        if " " not in n and (docs_with_lower[n.lower()] if caseless else docs_with[n.lower()]) > limit:
            continue
        usable.append((n, tid, g, caseless))
    print(f"{len(usable)} link targets ({len(targets) - len(usable)} too generic)")

    # One big alternation per case mode, longest names first so "Battle of Waterloo" beats "Waterloo".
    by_name = defaultdict(set)
    for n, tid, g, caseless in usable:
        by_name[(n.lower() if caseless else n, caseless)].add(tid)
    pats = {}
    for caseless in (False, True):
        names = sorted({k[0] for k in by_name if k[1] == caseless}, key=len, reverse=True)
        pats[caseless] = re.compile(r"\b(" + "|".join(re.escape(n) for n in names) + r")\b",
                                    re.I if caseless else 0)

    # Forward links from each Wikipedia-based card's summary
    forward = {}
    backward = defaultdict(list)
    for g, it in wiki_items:
        text = texts[it["id"]]
        found = {}
        exact_spans = [m.span() for m in pats[False].finditer(text)]
        for caseless, pat in pats.items():
            for m in pat.finditer(text):
                word = m.group(1)
                # part of a hyphenated name ("Spider" in "Spider-Man", "Carrie-Anne")
                if text[m.end():m.end() + 1] == "-" or text[m.start() - 1:m.start()] == "-":
                    continue
                if caseless:
                    # inside a longer exact name ("Canis" in "Canis Major")
                    if any(a <= m.start() and m.end() <= b and (a, b) != m.span() for a, b in exact_spans):
                        continue
                    # one-word species name capitalised mid-sentence is a person or place ("R. M. Hare")
                    before = text[:m.start()].rstrip()
                    # (an opening bracket is not a sentence start: "Trinity (Moss)")
                    sentence_start = not before or (before[-1] in ".!?:\"“" and not re.search(r"\b[A-Z]\.$", before))
                    proper_noun = " " not in word and word[0].isupper() and not sentence_start
                else:
                    proper_noun = False
                key = (word.lower() if caseless else word, caseless)
                for tid in by_name.get(key, ()):
                    if proper_noun and tid not in scientific:
                        continue
                    if tid != it["id"] and tid not in found:
                        found[tid] = m.start()
        # Cross-genre links get a boost so trails wander, except into places: summaries name
        # countries constantly ("native to India"), and those links are rarely the interesting ones.
        def score(tid):
            boost = 400 if genre_of[tid] != g and genre_of[tid] != "wiki-places" else 0
            return found[tid] - boost
        scored = sorted(found, key=score)
        forward[it["id"]] = scored
        for rank, tid in enumerate(scored):
            backward[tid].append((rank, it["id"]))

    # Authors -> their card
    author_card = {}
    for g, doc in files.items():
        if doc["type"] == "wiki":
            for it in doc["items"]:
                author_card.setdefault(re.sub(r"\s*\([^)]*\)$", "", it["t"]), it["id"])

    stats = Counter()
    for g, doc in files.items():
        for it in doc["items"]:
            if doc["type"] == "wiki":
                r = forward.get(it["id"], [])[:MAX_STORED]
                for _, src in sorted(backward.get(it["id"], [])):
                    if len(r) >= MAX_STORED:
                        break
                    if src not in r and src != it["id"]:
                        r.append(src)
            else:
                card = author_card.get(it.get("a", ""))
                r = [card] if card else []
            if r:
                it["r"] = r
                stats[doc["type"]] += 1
            else:
                it.pop("r", None)
        (DATA / f"{g}.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")),
                                        encoding="utf-8")
    print("items with links:", dict(stats))


if __name__ == "__main__":
    main()
