"""Build the Pop culture genres: films, books, comics, video games.

Usage:  python scripts/fetch_pop.py [genre ...]

Which titles: Wikipedia's editor-curated "Vital articles" lists (Level 5 —
specific films, works of fiction, comics, video games), plus hand-picked
comic-book events and story-driven games the lists don't cover.

Each card is the article's spoiler-free introduction, then (stored after a
"## Plot" heading) the article's Plot / Synopsis / Story section, which the
app keeps behind a "contains spoilers" step. Books that the app also has as a
full public-domain text (Stories genres) get "bk": the story's id.

Text: Wikipedia, CC BY-SA 4.0 (credited and linked on every card, as elsewhere).
"""
import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wiki import api, paragraphs  # noqa: E402
from fetch_wikiquote import clean, strip_templates  # noqa: E402  (wikitext -> plain text)

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = ROOT / ".cache" / "pop"
VITAL = "Wikipedia:Vital articles/Level/5/"
PLOT_WORDS = 1500        # longer plot sections are cut at a paragraph

COMIC_EVENTS = [
    # Marvel
    "Kree–Skrull War", "The Dark Phoenix Saga", "Days of Future Past", "Secret Wars",
    "Kraven's Last Hunt", "Acts of Vengeance", "The Infinity Gauntlet", "The Infinity War",
    "Infinity Crusade", "X-Cutioner's Song", "Maximum Carnage", "Age of Apocalypse", "Onslaught (Marvel Comics)",
    "Clone Saga", "Avengers Disassembled", "House of M", "Planet Hulk", "Civil War (comics)",
    "Annihilation (comics)", "World War Hulk", "Messiah Complex", "Secret Invasion", "Dark Reign (comics)",
    "Siege (comics)", "Fear Itself (comics)", "Avengers vs. X-Men", "Age of Ultron (comics)",
    "Infinity (comic book)", "Original Sin (comics)", "Spider-Verse", "Secret Wars (2015 comic book)",
    "Civil War II", "War of the Realms", 
    # DC
    "Crisis on Infinite Earths", "Legends (comics)", "Millennium (comics)", "Invasion! (comics)",
    "The Death of Superman", "Batman: No Man's Land",
    "Identity Crisis (DC Comics)", "Infinite Crisis", "52 (comics)", "Sinestro Corps War", "Final Crisis",
    "Blackest Night", "Brightest Day", "Flashpoint (comics)", "Convergence (comics)",
    "Dark Nights: Metal", "Doomsday Clock (comics)", "Heroes in Crisis", "Dark Crisis on Infinite Earths",
    "A Death in the Family (comics)", "Batman: The Killing Joke", "The Dark Knight Returns",
    "Batman: Year One", "Batman: The Long Halloween", "Batman: Hush", "Kingdom Come (comics)",
    "All-Star Superman", "Superman: Red Son", "The New Frontier",
    # other landmark series and graphic novels
    "Saga (comic book)", "The Walking Dead (comic book)", "Hellboy", "Sin City", "Preacher (comics)",
    "Y: The Last Man", "Fables (comics)", "Transmetropolitan", "Bone (comics)", "Akira (manga)",
    "Blacksad", "Fun Home", "Jimmy Corrigan, the Smartest Kid on Earth", "From Hell",
    "The League of Extraordinary Gentlemen", "Swamp Thing", "Scott Pilgrim", "Invincible (comics)",
]
STORY_GAMES = [
    "The Last of Us (video game)", "The Last of Us Part II", "Red Dead Redemption", "Red Dead Redemption 2",
    "BioShock", "BioShock Infinite", "Half-Life (video game)", "Half-Life 2", "Portal (video game)",
    "Portal 2", "Mass Effect", "Mass Effect 2", "The Witcher 3: Wild Hunt", "Final Fantasy VI",
    "Final Fantasy VII", "Final Fantasy X", "Chrono Trigger", "The Legend of Zelda: Ocarina of Time",
    "The Legend of Zelda: Breath of the Wild", "Metal Gear Solid", "Metal Gear Solid 3: Snake Eater",
    "Dark Souls", "Elden Ring", "Bloodborne", "Hollow Knight", "Undertale", "Disco Elysium",
    "God of War (2018 video game)", "Ghost of Tsushima", "Hades (video game)", "Celeste (video game)",
    "Journey (2012 video game)", "Firewatch", "What Remains of Edith Finch", "Silent Hill 2",
    "Resident Evil 4", "Persona 5", "Kingdom Hearts (video game)", "Halo: Combat Evolved",
    "The Elder Scrolls V: Skyrim", "Fallout: New Vegas", "Fallout 3", "Spec Ops: The Line",
    "Death Stranding", "Outer Wilds", "Inside (video game)", "Shadow of the Colossus", "Ico",
    "Uncharted 2: Among Thieves", "Horizon Zero Dawn", "Cyberpunk 2077", "Baldur's Gate 3",
    "Star Wars: Knights of the Old Republic", "Planescape: Torment", "Deus Ex (video game)",
    "Max Payne", "Life Is Strange", "The Walking Dead (video game)", "Detroit: Become Human",
    "Nier: Automata", "Super Metroid", "Metroid Prime", "Control (video game)", "Alan Wake",
    "Sekiro: Shadows Die Twice", "Ori and the Blind Forest", "Mother 3", "EarthBound",
]

GENRES = {
    "pop-films":  dict(section=("Narrative arts", lambda h: h.get(3, "").startswith("Specific films")), extra=[]),
    "pop-books":  dict(section=("Narrative arts", lambda h: h.get(3, "").startswith("Specific works of fiction")
                                and "comics" not in h.get(4, "").lower()), extra=[]),
    "pop-comics": dict(section=("Narrative arts", lambda h: "specific comics" in h.get(4, "").lower()),
                       extra=COMIC_EVENTS),
    "pop-games":  dict(section=("Sports, games and recreation", lambda h: "specific video games" in h.get(4, "").lower()),
                       extra=STORY_GAMES),
}
PAGES = {"Narrative arts": "Society and social sciences/Narrative arts",
         "Sports, games and recreation": "Everyday life/Sports, games and recreation"}
PLOT_HEAD = re.compile(r"^(plot|plot summary|plot synopsis|synopsis|summary|story|storyline|plot overview|"
                       r"narrative|premise)$", re.I)


def vital_text(page):
    f = CACHE / f"vital-{re.sub(r'[^A-Za-z]+', '_', page)}.json"
    if f.exists():
        doc = json.loads(f.read_text(encoding="utf-8"))
    else:
        doc = api({"prop": "revisions", "rvprop": "content", "rvslots": "main", "titles": VITAL + PAGES[page]})
        CACHE.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(doc), encoding="utf-8")
    return doc["query"]["pages"][0]["revisions"][0]["slots"]["main"]["content"]


def vital_titles(page, want):
    heads, out = {}, []
    for line in vital_text(page).split("\n"):
        h = re.match(r"^(=+)\s*(.*?)\s*=+\s*$", line)
        if h:
            lvl = len(h.group(1))
            heads = {k: v for k, v in heads.items() if k < lvl}
            heads[lvl] = h.group(2)
            continue
        m = re.match(r"^#+\s*(?:\{\{[^}]*\}\}\s*)*'*\[\[([^\]|#]+)", line)
        if m and want(heads) and not m.group(1).startswith(("Wikipedia:", "File:")):
            out.append(m.group(1).strip())
    return out


def plot_section(wikitext):
    """The Plot / Synopsis / Story section as our paragraph format ('### sub' headings), or ''."""
    lines = wikitext.split("\n")
    start = level = None
    for i, line in enumerate(lines):
        h = re.match(r"^(={2,3})\s*(.*?)\s*\1\s*$", line)
        if h and PLOT_HEAD.match(clean(h.group(2)).strip()):
            start, level = i + 1, len(h.group(1))
            break
    if start is None:
        return ""
    # Take the whole section first and strip markup that spans paragraphs (quote boxes,
    # family-tree charts, multi-line citations, captioned images) before splitting it.
    end = next((i for i in range(start, len(lines))
                if (m := re.match(r"^(=+)[^=].*?=+\s*$", lines[i])) and len(m.group(1)) <= level), len(lines))
    raw = "\n".join(lines[start:end])
    raw = re.sub(r"<!--.*?-->", "", raw, flags=re.S)
    raw = re.sub(r"<ref[^>/]*/>|<ref[^>]*>.*?</ref>", "", raw, flags=re.S)
    raw = strip_templates(raw)
    raw = re.sub(r"\[\[(?:File|Image):(?:[^\[\]]|\[\[[^\]]*\]\])*\]\]", "", raw, flags=re.I)
    raw = re.sub(r"<gallery.*?</gallery>|<blockquote.*?</blockquote>", "", raw, flags=re.S | re.I)
    lines = [""] * start + raw.split("\n")
    out, words = [], 0
    block = []

    def flush():
        nonlocal words
        text = " ".join(block).strip()
        block.clear()
        if not text:
            return True
        text = clean(text).replace("\n", " ").strip()
        if len(text.split()) < 4:
            return True
        if words > PLOT_WORDS:
            return False
        out.append(text)
        words += len(text.split())
        return True

    for line in lines[start:]:
        h = re.match(r"^(=+)\s*(.*?)\s*=+\s*$", line)
        if h:
            if len(h.group(1)) <= level:
                break
            flush()
            out.append("### " + clean(h.group(2)))
            continue
        s = line.strip()
        if not s:
            if not flush():
                break
            continue
        if s.startswith(("{|", "|", "!", "[[File:", "[[Image:", "{{main", "{{Main", "{{see", "{{See",
                         "{{further", "{{Further", "{{Plot", "{{plot", "__")):
            continue
        if s.startswith(("*", "#")):              # list items become their own paragraphs
            if not flush():
                break
            block.append(s.lstrip("*#: "))
            if not flush():
                break
            continue
        block.append(s)
    flush()
    while out and out[-1].startswith("### "):
        out.pop()
    out = [p for i, p in enumerate(out) if not (p.startswith("### ") and i + 1 < len(out) and out[i + 1].startswith("### "))]
    return "\n\n".join(out) if sum(len(p.split()) for p in out if not p.startswith("###")) >= 80 else ""


def fetch(titles):
    """title -> {page, lead, plot}"""
    out = {}
    for i in range(0, len(titles), 20):
        batch = titles[i:i + 20]
        res = api({"prop": "extracts|description|revisions|pageprops", "exintro": 1, "explaintext": 1,
                   "exlimit": 20, "rvprop": "content", "rvslots": "main", "ppprop": "disambiguation",
                   "titles": "|".join(batch)})
        alias = {}
        for k in ("normalized", "redirects"):
            for r in res["query"].get(k, []):
                alias[r["from"]] = r["to"]
        pages = {p["title"]: p for p in res["query"].get("pages", []) if "missing" not in p}
        for t in batch:
            tt = t
            while tt in alias:
                tt = alias[tt]
            p = pages.get(tt)
            if not p or "disambiguation" in (p.get("pageprops") or {}):
                print(f"   ! no article: {t}")
                continue
            wt = (p.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("content", "")
            out[t] = {"page": p, "lead": paragraphs(p.get("extract", ""))[:5], "plot": plot_section(wt)}
        print(f"   {min(i + 20, len(titles))}/{len(titles)}")
        time.sleep(3.0)
    return out


def display_title(t):
    # "Goldfinger (film)" -> "Goldfinger"; keep years that tell remakes apart ("Secret Wars (2015 ...)" -> "Secret Wars (2015)")
    m = re.match(r"^(.*?)\s*\((\d{4})?[^)]*\)$", t)
    if not m:
        return t
    return f"{m.group(1)} ({m.group(2)})" if m.group(2) else m.group(1)


def stories_index():
    idx = {}
    for g in ("stories-short", "stories-medium", "stories-novel"):
        f = DATA / f"{g}.json"
        if f.exists():
            for it in json.loads(f.read_text(encoding="utf-8"))["items"]:
                idx[re.sub(r"\W+", " ", it["t"].lower()).strip()] = (it["id"], g)
    return idx


def build(genre, cfg):
    print(f"== {genre}")
    page, want = cfg["section"]
    titles = list(dict.fromkeys(vital_titles(page, want) + cfg["extra"]))
    print(f"   {len(titles)} titles")
    got = fetch(titles)
    books = stories_index() if genre == "pop-books" else {}
    items, seen, with_plot = [], set(), 0
    for t in titles:
        g = got.get(t)
        if not g or g["page"]["pageid"] in seen or sum(len(p.split()) for p in g["lead"]) < 30:
            continue
        seen.add(g["page"]["pageid"])
        x = "\n\n".join(g["lead"])
        if g["plot"]:
            x += "\n\n## Plot\n\n" + g["plot"]
            with_plot += 1
        it = {"id": f"w{g['page']['pageid']}", "t": display_title(g["page"]["title"]),
              "d": g["page"].get("description", ""), "x": x}
        key = re.sub(r"\W+", " ", display_title(g["page"]["title"]).lower()).strip()
        if key in books:
            it["bk"], it["bkg"] = books[key]
        items.append(it)
    out = DATA / f"{genre}.json"
    out.write_text(json.dumps({"type": "wiki", "items": items}, ensure_ascii=False, separators=(",", ":")),
                   encoding="utf-8")
    print(f"   wrote {len(items)} items ({with_plot} with a plot section"
          + (f", {sum('bk' in i for i in items)} readable in full" if books else "")
          + f"), {out.stat().st_size // 1024} KB")


def main():
    for g in sys.argv[1:] or list(GENRES):
        build(g, GENRES[g])


if __name__ == "__main__":
    main()
