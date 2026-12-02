"""Write data/genres.json: the genre picker's menu (counts, sizes, versions).

Usage:  python scripts/build_index.py      (run after any fetch_*.py script)
"""
import hashlib
import json
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"

GROUPS = [
    ("Poetry", [
        ("poetry-short", "Short poems", "Short poem", "16 lines or fewer"),
        ("poetry-sonnets", "Sonnets", "Sonnet", "Fourteen lines of feeling"),
        ("poetry-lyric", "Lyric poems", "Poem", "Medium-length poems"),
        ("poetry-narrative", "Narrative poems", "Narrative poem", "Long-form, story-telling verse"),
    ]),
    ("Stories", [
        ("stories-short", "Short stories", "Short story", "Under 50 pages"),
        ("stories-medium", "Novellas", "Novella", "50–100 pages"),
        ("stories-novel", "Novels", "Novel", "100+ pages, famous classics"),
    ]),
    ("Ideas", [
        ("quotes-famous", "Famous quotes", "Quote", "Bartlett's classics, Wilde, Shaw, Lincoln"),
        ("quotes-maxims", "Maxims & aphorisms", "Maxim", "Marcus Aurelius, Confucius, Laozi, Pascal…"),
        ("wiki-philosophy", "Philosophical ideas", "Philosophy", "Thought experiments, paradoxes, schools"),
    ]),
    ("Knowledge · from Wikipedia", [
        ("wiki-battles", "Battles", "Battle", "Famous battles and sieges"),
        ("wiki-wars", "Wars", "War", "Wars, civil wars, revolutions"),
        ("wiki-figures", "Historical figures", "Historical figure", "Notable people of the past"),
        ("wiki-politics", "Political concepts", "Political concept", "Ideologies, systems and ideas"),
        ("wiki-places", "Places", "Place", "Countries, states and cities, with their history"),
    ]),
]


def main():
    groups = []
    for label, genres in GROUPS:
        out = []
        for gid, name, kind, blurb in genres:
            f = DATA / f"{gid}.json"
            if not f.exists():
                print(f"  (skipping {gid}: no data yet)")
                continue
            raw = f.read_bytes()
            doc = json.loads(raw)
            size = len(raw)
            if doc["type"] == "story":
                size += sum((DATA / "texts" / f"{it['id']}.txt").stat().st_size for it in doc["items"])
            out.append({"id": gid, "label": name, "kind": kind, "blurb": blurb, "type": doc["type"],
                        "count": len(doc["items"]), "bytes": size,
                        "v": hashlib.sha1(raw).hexdigest()[:10]})
            print(f"{gid:18} {len(doc['items']):>5} items  {size / 1e6:6.1f} MB")
        if out:
            groups.append({"label": label, "genres": out})
    (DATA / "genres.json").write_text(json.dumps({"groups": groups}, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
