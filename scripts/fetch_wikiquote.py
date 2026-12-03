"""Build the "Life philosophy" genre from Wikiquote.

Usage:  python scripts/fetch_wikiquote.py

For a hand-picked list of authors, read their English Wikiquote page and keep
the quotes from the sourced sections (skipping "Disputed", "Misattributed",
"Quotes about ...", etc.). Wikiquote editors bold the best-known line of a
passage; bolded quotes are preferred when an author has more than the cap.

Licensing: Wikiquote pages are CC BY-SA 4.0. Most of these authors are still
in copyright; the app shows short quotations with attribution and a link to
the Wikiquote page, as Wikiquote itself does.
"""
import hashlib
import json
import random
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wiki import http_json  # noqa: E402  (rate-limit-aware JSON fetch)

DATA = Path(__file__).resolve().parent.parent / "data"
API = "https://en.wikiquote.org/w/api.php"

AUTHORS = [
    # writers on how to live
    "Kurt Vonnegut", "Albert Camus", "James Baldwin", "Maya Angelou", "Mary Oliver", "Annie Dillard",
    "Anne Lamott", "Joan Didion", "Toni Morrison", "Ursula K. Le Guin", "Ray Bradbury", "John Steinbeck",
    "Ernest Hemingway", "F. Scott Fitzgerald", "George Orwell", "Aldous Huxley", "C. S. Lewis",
    "G. K. Chesterton", "E. B. White", "Wendell Berry", "Rebecca Solnit", "bell hooks", "Audre Lorde",
    "Zadie Smith", "David Foster Wallace", "George Saunders", "Charles Bukowski", "Jack Kerouac",
    "Tom Robbins", "Neil Gaiman", "Terry Pratchett", "Douglas Adams", "Haruki Murakami",
    "Virginia Woolf", "Sylvia Plath", "Emily Dickinson", "Walt Whitman", "Henry David Thoreau",
    "Ralph Waldo Emerson", "Mark Twain", "Leo Tolstoy", "Fyodor Dostoevsky", "Anton Chekhov",
    "Hermann Hesse", "Rainer Maria Rilke", "Franz Kafka", "Antoine de Saint-Exupéry", "Victor Hugo",
    "Marcel Proust", "Jorge Luis Borges", "Gabriel García Márquez", "Italo Calvino", "Milan Kundera",
    "Wisława Szymborska", "Pablo Neruda", "Kahlil Gibran", "Rabindranath Tagore", "Rumi",
    "Langston Hughes", "Zora Neale Hurston", "Flannery O'Connor", "Raymond Carver", "Harper Lee",
    "J. D. Salinger", "Willa Cather", "Louisa May Alcott", "George Eliot", "Jane Austen",
    "Mary Shelley", "Oscar Wilde", "P. G. Wodehouse", "Dorothy Parker", "Nora Ephron", "Fran Lebowitz",
    "David Sedaris", "Samuel Beckett", "Primo Levi", "Elie Wiesel", "Anne Frank", "Etty Hillesum",
    "Václav Havel", "Albert Schweitzer", "Helen Keller", "Leonard Cohen",
    # philosophers, thinkers, teachers
    "Seneca the Younger", "Epicurus", "Michel de Montaigne", "Søren Kierkegaard", "Friedrich Nietzsche",
    "Arthur Schopenhauer", "Baruch Spinoza", "Voltaire", "Bertrand Russell", "Simone de Beauvoir",
    "Jean-Paul Sartre", "Simone Weil", "Hannah Arendt", "Viktor Frankl", "Erich Fromm", "Carl Jung",
    "Joseph Campbell", "Alan Watts", "Jiddu Krishnamurti", "Thich Nhat Hanh", "Pema Chödrön",
    "Gautama Buddha", "Lao Tzu", "Zhuangzi", "Abraham Joshua Heschel", "Martin Buber", "Thomas Merton",
    "Dietrich Bonhoeffer", "Henri Nouwen", "Rollo May", "Abraham Maslow", "William James",
    "John Dewey", "Eric Hoffer", "Marshall McLuhan", "Buckminster Fuller", "Fred Rogers",
    "Brené Brown", "Studs Terkel", "Anthony Bourdain", "Werner Herzog",
    # scientists
    "Carl Sagan", "Richard Feynman", "Albert Einstein", "Oliver Sacks", "Stephen Jay Gould",
    "Marie Curie", "Isaac Asimov", "Arthur C. Clarke", "Jane Goodall", "Rachel Carson",
    "Neil deGrasse Tyson", "Richard Dawkins", "Lewis Thomas",
    # public life
    "Martin Luther King Jr.", "Eleanor Roosevelt", "Nelson Mandela", "Mahatma Gandhi", "Desmond Tutu",
    "Frederick Douglass", "W. E. B. Du Bois", "Abraham Lincoln", "Theodore Roosevelt",
    "Winston Churchill", "John F. Kennedy", "Dag Hammarskjöld", "Václav Havel", "Will Rogers",
    "Groucho Marx", "Charlie Chaplin", "Audrey Hepburn", "Muhammad Ali", "Bruce Lee",
]

PER_AUTHOR = 35
# Passages that must make the cut whatever the shuffle (matched by a phrase in the text)
PINNED = {"Kurt Vonnegut": ["buy one envelope", "If this isn't nice, what is", "fart around"]}
MIN_WORDS, MAX_WORDS = 7, 180
SKIP_SECTION = re.compile(r"disputed|misattributed|attributed|about |quotes about|see also|external|"
                          r"sources|bibliograph|further reading|unsourced|dialogue|cast\b|taglines|"
                          r"references|notes\b|works\b", re.I)
GENERIC_HEADING = re.compile(r"^(quotes|sourced|various( quotations)?|general|other|miscellaneous)$", re.I)
EN_WORDS = set("the and of to a in is that it you we i not be for are with as but have what he his "
               "this all one my was by on your if or they do so no can there when me our will".split())


# ---------------------------------------------------------------- wikitext
def strip_templates(s):
    # innermost-first so nested {{a|{{b}}}} goes too; keep {{w|Text}} -> Text
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r"\{\{\s*w\s*\|([^{}|]*)(?:\|([^{}]*))?\}\}", lambda m: m.group(2) or m.group(1), s)
        s = re.sub(r"\{\{[^{}]*\}\}", "", s)
    return s


def clean(s):
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    s = re.sub(r"<ref[^>/]*/>", "", s)
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    s = strip_templates(s)
    s = re.sub(r"\[\[(?:File|Image):[^\]]*\]\]", "", s, flags=re.I)
    s = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", s)        # [[a|b]] -> b
    s = re.sub(r"\[https?://\S+\s+([^\]]*)\]", r"\1", s)            # [url text] -> text
    s = re.sub(r"\[https?://\S+\]", "", s)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("'''", "").replace("''", "")
    s = s.replace("&nbsp;", " ").replace("&mdash;", "—").replace("&ndash;", "–")
    s = "\n".join(re.sub(r"[ \t]+", " ", l).strip() for l in s.split("\n"))
    return re.sub(r"\n{2,}", "\n", s).strip()


def english(s):
    w = re.findall(r"[a-zA-Z']+", s.lower())
    return bool(w) and sum(x in EN_WORDS for x in w) / len(w) >= 0.12


def short_source(s, limit=90):
    s = clean(s).replace("\n", " ")
    s = re.sub(r"^(as )?(quoted|cited) in\s+", "", s, flags=re.I)
    if len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0] + "…"
    return s


def quotes_on_page(title, text):
    """(quote, source, bolded) for each quote in the page's sourced sections."""
    out, heads, skip = [], {}, False
    lines = text.split("\n")
    i = 0
    while i < len(lines):
        line = lines[i]
        h = re.match(r"^(=+)\s*(.*?)\s*=+\s*$", line)
        if h:
            level, name = len(h.group(1)), clean(h.group(2))
            heads = {k: v for k, v in heads.items() if k < level}
            heads[level] = name
            if level == 2:
                skip = bool(SKIP_SECTION.search(name))
            elif SKIP_SECTION.search(name):
                skip = True
            elif level >= 3 and not SKIP_SECTION.search(heads.get(2, "")):
                skip = False
            i += 1
            continue
        if skip or not re.match(r"^\*[^*:]", line):
            i += 1
            continue
        raw = line[1:]
        subs = []
        i += 1
        while i < len(lines) and re.match(r"^\*[*:]", lines[i]):
            subs.append(lines[i].lstrip("*: "))
            i += 1
        bold = "'''" in raw
        q = clean(raw)
        if not english(q):
            # original-language quote: the English translation is usually the first sub-bullet
            tr = next((clean(s) for s in subs if english(clean(s))), None)
            if not tr:
                continue
            q = re.sub(r"^(English )?translation:\s*", "", tr, flags=re.I)
            subs = subs[1:]
        head = next((heads[k] for k in sorted(heads, reverse=True) if not GENERIC_HEADING.match(heads[k])), "")
        head = re.sub(r"\s*\(([^)]*)\)\s*$", r" (\1)", head)
        src = head if head and head != title else (short_source(subs[0]) if subs else "")
        out.append((q, src, bold))
    return out


LONG = 80   # passages longer than this are kept only when Wikiquote editors bolded part of them


def good(q, bold):
    n = len(q.split())
    if n < MIN_WORDS or n > MAX_WORDS or (n > LONG and not bold):
        return False
    if re.search(r"https?:|\{\{|\}\}|\[\[|^\W*$", q):
        return False
    # scripts and interview transcripts ("Jack: ...", "Interviewer: ...")
    if re.search(r"(^|\n)[A-Z][\w .'’-]{0,25}:\s", q) and ("\n" in q or q.lower().startswith("interviewer")):
        return False
    return True


# ---------------------------------------------------------------- main
def main():
    rnd = random.Random(5)
    items, seen = [], set()
    authors = list(dict.fromkeys(AUTHORS))
    for b in range(0, len(authors), 20):
        batch = authors[b:b + 20]
        res = http_json(API, {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                              "format": "json", "formatversion": 2, "redirects": 1, "titles": "|".join(batch)})
        alias = {}
        for k in ("normalized", "redirects"):
            for r in res["query"].get(k, []):
                alias[r["from"]] = r["to"]
        pages = {p["title"]: p for p in res["query"]["pages"] if "revisions" in p}
        for name in batch:
            t = name
            while t in alias:
                t = alias[t]
            p = pages.get(t)
            if not p:
                print(f"  ! no Wikiquote page for {name}")
                continue
            got = [(q, s, b) for q, s, b in quotes_on_page(t, p["revisions"][0]["slots"]["main"]["content"])
                   if good(q, b)]
            rnd.shuffle(got)
            pins = [x.lower() for x in PINNED.get(name, [])]
            # pinned first, then bolded (highlighted) quotes
            got.sort(key=lambda x: (not any(k in x[0].lower() for k in pins), not x[2]))
            kept = 0
            for q, src, _ in got:
                key = re.sub(r"\W+", " ", q.lower()).strip()
                if key in seen:
                    continue
                seen.add(key)
                words = q.replace("\n", " ").split()
                items.append({
                    "id": "l" + hashlib.sha1(f"{name}|{q}".encode()).hexdigest()[:10],
                    "t": " ".join(words[:9]) + ("…" if len(words) > 9 else ""),
                    "a": name, "s": src, "x": q, "u": t,
                })
                kept += 1
                if kept >= PER_AUTHOR:
                    break
            print(f"  {name}: {kept} (of {len(got)})")
        time.sleep(2.0)

    out = DATA / "quotes-life.json"
    out.write_text(json.dumps({"type": "quote", "items": items}, ensure_ascii=False, separators=(",", ":")),
                   encoding="utf-8")
    print(f"quotes-life: {len(items)} items, {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
