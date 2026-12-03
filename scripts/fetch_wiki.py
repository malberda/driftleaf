"""Build the Wikipedia-based genres (battles, wars, figures, politics, places).

Usage:  python scripts/fetch_wiki.py [genre ...]

1. Ask Wikidata for the most notable items of each kind, ranked by how many
   language editions of Wikipedia cover them (a good "fame" signal).
2. Pull the English Wikipedia lead section (plus the History section for
   places) as plain text.

Wikipedia text is CC BY-SA 4.0, not public domain: the app shows a source
link on every card, which is what the licence asks for.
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

DATA = Path(__file__).resolve().parent.parent / "data"
UA = {"User-Agent": "driftleaf-builder/1.0 (personal offline reader)"}

# genre id -> (list of Wikidata classes, how many to keep, extra SPARQL filter, extra titles)
POLITICS_EXTRA = [
    "Separation of powers", "Social contract", "Rule of law", "Sovereignty", "Federalism",
    "Checks and balances", "Universal suffrage", "Civil disobedience", "Human rights",
    "Natural rights and legal rights", "Gerrymandering", "Filibuster", "Veto", "Referendum",
    "Proportional representation", "First-past-the-post voting", "Separation of church and state",
    "Habeas corpus", "Due process", "Propaganda", "Coup d'état", "Revolution", "Hegemony",
    "Balance of power (international relations)", "Realism (international relations)",
    "Soft power", "Deterrence theory", "Domino theory", "Tragedy of the commons", "Rent-seeking",
    "Lobbying", "Political party", "Two-party system", "Coalition government", "Vote of no confidence",
    "Impeachment", "Judicial review", "Constitution", "Bill of rights", "Freedom of speech",
    "Freedom of the press", "Censorship", "Political corruption", "Patronage", "Populism",
    "Demagogue", "Cult of personality", "Martial law", "State of emergency", "Secession",
    "Self-determination", "Imperialism", "Colonialism", "Decolonization", "Non-Aligned Movement",
    "Welfare state", "Social democracy", "Mixed economy", "Laissez-faire", "Planned economy",
    "Overton window", "Median voter theorem", "Arrow's impossibility theorem", "Iron law of oligarchy",
    "Machiavellianism", "Divine right of kings", "Mandate of Heaven", "Magna Carta",
    "Westphalian sovereignty", "Nation state", "Civil society", "Public sphere", "Ideology",
    "Political spectrum", "Left-wing politics", "Right-wing politics", "Centrism",
]

PHILOSOPHY_EXTRA = [
    "Allegory of the cave", "Ship of Theseus", "Trolley problem", "Zeno's paradoxes", "Liar paradox",
    "Sorites paradox", "Occam's razor", "Categorical imperative", "Veil of ignorance", "Brain in a vat",
    "Cogito, ergo sum", "Evil demon", "Chinese room", "Mary's room", "Philosophical zombie",
    "Experience machine", "Problem of evil", "Pascal's wager", "Buridan's ass", "Euthyphro dilemma",
    "Is–ought problem", "Problem of induction", "Gettier problem", "Problem of other minds",
    "Mind–body problem", "Hard problem of consciousness", "Free will", "Determinism", "Solipsism",
    "Tabula rasa", "Social contract", "State of nature", "Leviathan (Hobbes book)", "Golden mean (philosophy)",
    "Eudaimonia", "Stoicism", "Epicureanism", "Cynicism (philosophy)", "Skepticism", "Existentialism",
    "Absurdism", "Nihilism", "Utilitarianism", "Deontology", "Virtue ethics", "Hedonism", "Pragmatism",
    "Empiricism", "Rationalism", "Idealism", "Materialism", "Dualism (philosophy of mind)", "Platonic realism",
    "Theory of forms", "Dialectic", "Socratic method", "Socratic paradox", "Ad hominem", "Straw man",
    "Slippery slope", "Begging the question", "Hanlon's razor", "Hume's fork", "Newcomb's paradox",
    "Prisoner's dilemma", "Tragedy of the commons", "Original position", "Will to power", "Übermensch",
    "Eternal return", "Master–slave morality", "Bad faith (existentialism)", "Being and Nothingness",
    "Dasein", "Phenomenology (philosophy)", "Ontological argument", "Cosmological argument",
    "Teleological argument", "Five Ways (Aquinas)", "Memento mori", "Amor fati", "Ataraxia", "Apatheia",
    "Wu wei", "Yin and yang", "Tao", "Dharma", "Karma", "Nirvana", "Anattā", "Four Noble Truths",
    "Ren (Confucianism)", "Golden Rule", "Sophism", "Theseus's paradox", "Paradox of tolerance",
    "Paradox of the heap", "Twin Earth thought experiment", "Swampman", "Simulation hypothesis",
    "Roko's basilisk", "Infinite monkey theorem", "Russell's teapot", "Burden of proof (philosophy)",
    "Falsifiability", "Paradigm shift", "Philosophy of science", "Epistemology", "Metaphysics", "Ethics",
    "Aesthetics", "Logic", "Existence precedes essence", "The Myth of Sisyphus", "Panopticon",
    "Banality of evil", "Hegelian dialectic", "Historical materialism", "Alienation (Marxism)",
    "Ship of Neurath", "Ockham's razor", "Moral relativism", "Moral luck", "Personal identity",
    "Problem of universals", "Grandfather paradox", "Fermi paradox", "Omnipotence paradox",
]

GENRES = {
    "wiki-battles": dict(classes=["Q178561", "Q188055"], limit=400),
    "wiki-wars": dict(classes=["Q198", "Q8465", "Q103495", "Q1006311"], limit=300),
    "wiki-figures": dict(classes=["Q5"], limit=800, min_links=60,
                         filter="?item wdt:P570 ?d. FILTER(YEAR(?d) < 1960)"),
    "wiki-politics": dict(classes=["Q12909644", "Q1307214"], limit=220, extra=POLITICS_EXTRA),
    # philosophical concept / theory / problem / movement, thought experiment, paradox
    "wiki-philosophy": dict(classes=["Q33104279", "Q5389993", "Q28109781", "Q2915955", "Q147027", "Q483372"],
                            limit=200, extra=PHILOSOPHY_EXTRA, exclude={
                                "Naturism", "Falun Gong", "Constructivism (art)", "Dyson sphere", "Gray goo",
                                "Veblen good", "Enthusiasm", "World", "Randomness", "Preference", "Elegance",
                                "Faint young Sun paradox", "Missing square puzzle", "Cyberfeminism",
                                "Black hole information paradox", "Twin paradox", "Coastline paradox",
                                "Buttered cat paradox", "Psyche (psychology)", "Empathy", "Ignorance",
                                "Fundamentalism", "Intergenerational equity", "Critical race theory"}),
    "wiki-places": dict(classes=["Q6256", "Q3624078", "Q35657", "Q1549591", "Q3024240"], limit=700,
                        history=True),
}


def http_json(url, params=None, accept=None, tries=7):
    """GET JSON. `tries` counts real failures (server errors, timeouts).

    Rate limiting (429) and a lost internet connection don't use up tries:
    the first waits as long as the server asks, the second re-checks every
    minute for up to 30 minutes.
    """
    if params:
        url += "?" + urllib.parse.urlencode(params)
    headers = dict(UA)
    if accept:
        headers["Accept"] = accept
    failures = outage = limited = 0
    while failures < tries:
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=90) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429 and limited < 6:
                limited += 1
                wait = int(e.headers.get("Retry-After") or 0) or 30 * limited
                print(f"    HTTP 429 (rate limited), waiting {wait}s")
                time.sleep(wait)
                continue
            failures += 1
            wait = int(e.headers.get("Retry-After") or 0) or 5 * failures
            print(f"    HTTP {e.code}, waiting {wait}s")
            time.sleep(wait)
        except urllib.error.URLError as e:
            timed_out = isinstance(e.reason, (TimeoutError, socket.timeout))
            if not timed_out and outage < 30:
                outage += 1
                print(f"    no connection ({e.reason}); checking again in 60s")
                time.sleep(60)
                continue
            failures += 1
            print(f"    timed out, retry {failures}/{tries}")
            time.sleep(5 * failures)
        except (TimeoutError, socket.timeout):
            failures += 1
            print(f"    timed out, retry {failures}/{tries}")
            time.sleep(5 * failures)
        except Exception as e:
            failures += 1
            print(f"    retry ({e})")
            time.sleep(5 * failures)
    raise RuntimeError("giving up on " + url)


def wikidata_titles(cfg):
    values = " ".join("wd:" + c for c in cfg["classes"])
    min_links = cfg.get("min_links")
    q = f"""
    SELECT DISTINCT ?title ?n WHERE {{
      {"?item wikibase:sitelinks ?n. hint:Prior hint:rangeSafe true. FILTER(?n >= %d)" % min_links if min_links else ""}
      VALUES ?cls {{ {values} }}
      ?item wdt:P31 ?cls.
      {"" if min_links else "?item wikibase:sitelinks ?n."}
      {cfg.get("filter", "")}
      ?a schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title.
    }} ORDER BY DESC(?n) LIMIT {cfg["limit"] * 2}"""
    res = http_json("https://query.wikidata.org/sparql", {"query": q}, "application/sparql-results+json")
    titles = []
    for b in res["results"]["bindings"]:
        t = b["title"]["value"]
        if t not in titles:
            titles.append(t)
    return titles[: cfg["limit"]]


def api(params):
    params = {"action": "query", "format": "json", "formatversion": 2, "redirects": 1, **params}
    return http_json("https://en.wikipedia.org/w/api.php", params)


def clean(text):
    # TextExtracts leaves husks where pronunciations / templates were removed.
    text = re.sub(r"\(\s*(?:[;,]\s*)+", "(", text)
    text = re.sub(r"\(\s*(?:listen|pronunciation)?\s*\)", "", text)
    text = re.sub(r"[ \t]+([,.;:])", r"\1", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    return text.strip()


def paragraphs(text):
    return [clean(p) for p in re.split(r"\n+", text) if clean(p)]


def build(genre, cfg):
    print(f"== {genre}")
    titles = wikidata_titles(cfg)
    titles += [t for t in cfg.get("extra", []) if t not in titles]
    titles = [t for t in titles if t not in cfg.get("exclude", ())]
    print(f"   {len(titles)} titles from Wikidata")

    items, seen = [], set()
    for i in range(0, len(titles), 20):
        batch = titles[i:i + 20]
        res = api({"prop": "extracts|description", "exintro": 1, "explaintext": 1,
                   "exlimit": 20, "titles": "|".join(batch)})
        pages = {p["title"]: p for p in res["query"].get("pages", []) if "missing" not in p}
        # map requested titles through normalisation/redirects to keep rank order
        alias = {}
        for k in ("normalized", "redirects"):
            for r in res["query"].get(k, []):
                alias[r["from"]] = r["to"]
        for t in batch:
            while t in alias:
                t = alias[t]
            p = pages.get(t)
            if not p or p["pageid"] in seen:
                continue
            paras = paragraphs(p.get("extract", ""))[:6]
            if not paras or sum(len(x.split()) for x in paras) < 40:
                continue
            seen.add(p["pageid"])
            items.append({"id": f"w{p['pageid']}", "t": p["title"], "d": p.get("description", ""),
                          "x": "\n\n".join(paras)})
        print(f"   {min(i + 20, len(titles))}/{len(titles)}")
        time.sleep(2.0)

    if cfg.get("history"):
        # Most notable places have a dedicated "History of X" article; its lead
        # is a ready-made history summary, and leads can be fetched 20 at a time
        # (full sections can't, which made the old per-page approach too slow
        # for Wikipedia's rate limits).
        found = 0
        for i in range(0, len(items), 20):
            batch = items[i:i + 20]
            asked = {f"History of {it['t']}": it for it in batch}
            res = api({"prop": "extracts", "exintro": 1, "explaintext": 1, "exlimit": 20,
                       "titles": "|".join(asked)})
            pages = {p["title"]: p for p in res["query"].get("pages", []) if "missing" not in p}
            alias = {}
            for k in ("normalized", "redirects"):
                for r in res["query"].get(k, []):
                    alias[r["from"]] = r["to"]
            for t, it in asked.items():
                while t in alias:
                    t = alias[t]
                # A redirect back to the place article itself is no use.
                p = pages.get(t)
                if not p or f"w{p['pageid']}" == it["id"]:
                    continue
                paras = paragraphs(p.get("extract", ""))[:8]
                if sum(len(x.split()) for x in paras) >= 60:
                    it["x"] += "\n\n## History\n\n" + "\n\n".join(paras)
                    found += 1
            print(f"   history {min(i + 20, len(items))}/{len(items)}")
            time.sleep(2.0)
        print(f"   {found} places got a history section")

    out = DATA / f"{genre}.json"
    out.write_text(json.dumps({"type": "wiki", "items": items}, ensure_ascii=False, separators=(",", ":")),
                   encoding="utf-8")
    print(f"   wrote {len(items)} items, {out.stat().st_size // 1024} KB")


def main():
    wanted = sys.argv[1:] or list(GENRES)
    for g in wanted:
        build(g, GENRES[g])


if __name__ == "__main__":
    main()
