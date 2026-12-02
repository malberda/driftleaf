"""Build the quote genres from public-domain books on Project Gutenberg.

Usage:  python scripts/fetch_quotes.py

  quotes-famous  Bartlett's Familiar Quotations (1891) plus Wilde, Shaw and Lincoln.
  quotes-maxims  Books of sayings: Marcus Aurelius, Epictetus, Confucius, Laozi,
                 La Rochefoucauld, Pascal, Goethe, Chamfort, Nietzsche.

Each book is split into single sayings, kept if short enough to read on one
card. Item ids are a hash of the text, so likes survive re-runs.
"""
import hashlib
import json
import random
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_stories import DATA, download  # noqa: E402  (same Gutenberg mirror + cache)

# gid, author, work, mode, options
#   mode "numbered": a saying runs from one number marker to the next
#        (a bare "123" / "LXVI" line, or a "123." / "88.--" prefix)
#   mode "para":     every paragraph is a candidate saying
MAXIMS = [
    (15877, "Marcus Aurelius", "Meditations", "numbered", dict(start=r"^THE FIRST BOOK|^BOOK I\b", max=80)),
    (871, "Epictetus", "The Golden Sayings", "numbered", dict(start=r"^I\s*$", max=80)),
    (46389, "Confucius", "The Analects", "para", dict(start=r"^BOOK I\b|^The Master said", max=70)),
    (216, "Laozi", "Tao Te Ching", "para", dict(start=r"^1\. 1\.", max=110, verse=True)),
    (9105, "François de La Rochefoucauld", "Maxims", "numbered", dict(start=r"^1\.--", max=70)),
    (18269, "Blaise Pascal", "Pensées", "numbered", dict(start=r"^1\s*$", max=80)),
    (33670, "Johann Wolfgang von Goethe", "Maxims and Reflections", "numbered", dict(start=r"^1\s*$", max=70)),
    (69632, "Nicolas Chamfort", "Maxims", "para", dict(start=r"^[A-Z]{2,} ", max=70)),
    (4363, "Friedrich Nietzsche", "Beyond Good and Evil", "numbered", dict(start=r"^1\. ", max=80)),
    (38145, "Friedrich Nietzsche", "Human, All Too Human", "numbered", dict(start=r"^1\. ", max=80)),
]
FAMOUS_BOOKS = [
    (33979, "Oscar Wilde", "Aphorisms", "para", dict(start=r"^[A-Z]", max=60)),
    (26107, "George Bernard Shaw", "Maxims for Revolutionists", "para", dict(start=r"^THE GOLDEN RULE", max=60)),
    (39204, "Abraham Lincoln", "Speeches and letters", "para", dict(start=r"^_FIRST_", max=60)),
]
BARTLETT = 27889
PER_AUTHOR = 40       # Bartlett's: cap per author so Shakespeare doesn't swamp the deck
MIN_AUTHOR = 15       # ...and skip authors Bartlett quotes only a handful of times (a rough fame signal)
MIN_WORDS = 6
SKIP_AUTHORS = {"Geoffrey Chaucer"}  # Middle English doesn't read well on a card
BOOK_CAP = 90         # famous: max sayings taken from each single-author book


def body(text):
    m = re.search(r"^\*\*\* ?START OF.*$", text, re.M)
    if m:
        text = text[m.end():]
    m = re.search(r"^\*\*\* ?END OF", text, re.M)
    if m:
        text = text[:m.start()]
    return text


def tidy(s, verse=False):
    s = re.sub(r"\[\d+[a-z]?(?:-\d+)?\]", "", s)          # footnote markers
    s = re.sub(r"_([^_]+)_", r"\1", s)                    # _italics_
    lines = [re.sub(r"\s+", " ", l).strip() for l in s.split("\n") if l.strip()]
    if verse:
        # Verse lines start with a capital; a lowercase start is wrapped prose.
        merged = []
        for l in lines:
            if merged and (l[0].islower() or l[0] in ",;:—-"):
                merged[-1] += " " + l
            else:
                merged.append(l)
        s = "\n".join(merged)
    else:
        s = " ".join(lines)
    # Small-capitals opening ("SOCIETY is composed...", "’TIS easier...")
    s = re.sub(r"^([“\"]?[’']?[A-Z]{2,}(?: [A-Z]{2,})*)(?=[\s,;:.])",
               lambda m: m.group(1) if m.group(1).lstrip("“\"’'") == "I"
               else re.sub(r"(?<=[A-Z])[A-Z]+", lambda w: w.group(0).lower(), m.group(1)), s.strip())
    return s.replace("--", "—").strip()


def good(s, max_words):
    w = len(s.split())
    if w < MIN_WORDS or w > max_words:
        return False
    if re.search(r"\[|\]|https?:|Gutenberg|footnote|translat|^note\b|^see\b|chapter|page \d", s, re.I):
        return False
    if s.upper() == s:                                   # headings
        return False
    return bool(re.search(r"[.!?;\"'’”)]$", s))


NUM = re.compile(r"^(?:[IVXLC]+|\d+)\.?\s*$")                   # bare "LXVI" / "123" line
PREFIX = re.compile(r"^(?:\d+\.\s*(?:\d+\.\s*)?(?:--|—)?|[IVXLC]+\.\s+)")  # "123. " / "88.--" / "1. 1."


def sayings(gid, mode, opt):
    text = body(download(str(gid)))
    m = re.search(opt["start"], text, re.M)
    if m:
        text = text[m.start():]
    blocks = [b.strip("\n") for b in re.split(r"\n\s*\n", text)]
    out = []
    if mode == "para":
        for b in blocks:
            b = PREFIX.sub("", b.strip())
            out.append(b)
    else:
        cur = None
        for b in blocks:
            s = b.strip()
            if not s or re.fullmatch(r"[*\s]+", s):
                continue
            if NUM.match(s):
                if cur is not None:
                    out.append(cur)
                cur = ""
                continue
            if PREFIX.match(s):
                if cur is not None:
                    out.append(cur)
                cur = PREFIX.sub("", s)
                continue
            if cur is not None:
                cur += "\n\n" + s
        if cur:
            out.append(cur)
    res = []
    for s in out:
        if "\n\n" in s.strip():      # multi-paragraph entries are essays, not sayings
            continue
        s = tidy(s, opt.get("verse"))
        if good(s, opt["max"]):
            res.append(s)
    return res


def bartlett():
    """(quote, author, source) triples from Bartlett's Familiar Quotations."""
    text = body(download(str(BARTLETT)))
    start = text.index("\nFAMILIAR QUOTATIONS.\n")
    end = text.index("\nTHE BIBLE.\n")
    text = text[start:end]
    head = re.compile(r"^([A-Z][A-Z .,'&\-]+?)\.(?:\s+(?:Circa\s+)?[\d?]{3,4}.*)?$")
    author, quote, in_notes = None, None, False
    skip_sections = ("MISCELLANEOUS", "OF UNKNOWN AUTHORSHIP", "MISCELLANEOUS TRANSLATIONS",
                     "TRANSLATIONS", "ANONYMOUS", "FAMILIAR QUOTATIONS")
    out = []
    for b in re.split(r"\n\s*\n", text):
        if not b.strip():
            continue
        b = re.sub(r"\[\d+-\d+\]", "", b)          # "WILLIAM WORDSWORTH.[465-1] 1770-1850."
        first = b.split("\n")[0]
        if first.startswith("FOOTNOTES"):
            in_notes, quote = True, None
            continue
        h = head.match(first.strip()) if not first.startswith(" ") and len(first) < 70 else None
        if h and first.strip() == b.strip():
            name = h.group(1).strip()
            in_notes, quote = False, None
            author = None if name in skip_sections else name
            continue
        if in_notes:
            continue
        if b.startswith(" "):                       # indented: the quotation itself
            quote = b
            continue
        if quote is None:
            continue
        # Only quotes under a proper author heading ("_Hamlet. Act i. Sc. 2._").
        # The inline "NAME (dates): _work_" form is used for one-off authors and
        # for cross-references, where attribution is easy to get wrong.
        if b.startswith("_") and author:
            out.append((quote, author, b))
        quote = None
    return out


ALIASES = {
    "Marcus Aurelius Antoninus": "Marcus Aurelius", "Michael de Montaigne": "Michel de Montaigne",
    "Francis Rabelais": "François Rabelais", "Henry W. Longfellow": "Henry Wadsworth Longfellow",
    "Thomas B. Macaulay": "Thomas Babington Macaulay",
    "Francis, Duc de la Rochefoucauld": "François de La Rochefoucauld", "Alfred Tennyson": "Alfred, Lord Tennyson",
}


def title_case(name):
    small = {"of", "de", "la", "von", "van", "du", "the", "and"}
    words = name.lower().split()
    name = " ".join(w if (w in small and i) else w[:1].upper() + w[1:] for i, w in enumerate(words))
    name = re.sub(r"\b(Mc|O')([a-z])", lambda m: m.group(1) + m.group(2).upper(), name)
    return ALIASES.get(name, name)


def clean_source(src):
    src = tidy(src)
    src = re.split(r"\s*(?:\(|\.\s*(?:Act|Book|Part|Line|Chap|Canto|Sc|Stanza|Vol)\b)", src, flags=re.I)[0]
    return src.strip(" .,;:")[:80]


def item(text, author, source):
    hid = hashlib.sha1(f"{author}|{text}".encode()).hexdigest()[:10]
    words = text.replace("\n", " ").split()
    short = " ".join(words[:9]) + ("…" if len(words) > 9 else "")
    return {"id": "q" + hid, "t": short, "a": author, "s": source, "x": text}


def main():
    rnd = random.Random(11)

    maxims, seen = [], set()
    for gid, author, work, mode, opt in MAXIMS:
        got = sayings(gid, mode, opt)
        print(f"  {author} — {work}: {len(got)}")
        for s in got:
            if s not in seen:
                seen.add(s)
                maxims.append(item(s, author, work))

    famous = []
    by_author = defaultdict(list)
    for q, who, src in bartlett():
        q = tidy(q, verse=True)
        if not good(q.replace("\n", " "), 45):
            continue
        by_author[title_case(who)].append((q, clean_source(src)))
    for who, qs in by_author.items():
        if len(qs) < MIN_AUTHOR or who in SKIP_AUTHORS:
            continue
        rnd.shuffle(qs)
        for q, src in qs[:PER_AUTHOR]:
            if q not in seen:
                seen.add(q)
                famous.append(item(q, who, src))
    print(f"  Bartlett's: {len(famous)} quotes from {sum(len(q) >= MIN_AUTHOR for q in by_author.values())} authors")
    for gid, author, work, mode, opt in FAMOUS_BOOKS:
        got = sayings(gid, mode, opt)
        rnd.shuffle(got)
        got = got[:BOOK_CAP]   # one-author books would otherwise drown out Bartlett's
        print(f"  {author} — {work}: {len(got)}")
        for s in got:
            if s not in seen:
                seen.add(s)
                famous.append(item(s, author, work))

    for name, items in (("quotes-famous", famous), ("quotes-maxims", maxims)):
        out = DATA / f"{name}.json"
        out.write_text(json.dumps({"type": "quote", "items": items}, ensure_ascii=False, separators=(",", ":")),
                       encoding="utf-8")
        print(f"{name}: {len(items)} items, {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
