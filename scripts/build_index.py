"""Write data/genres.json: the genre picker's menu (counts, sizes, versions).

Usage:  python scripts/build_index.py      (run after any fetch_*.py script)
"""
import hashlib
import json
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"

# Top-level sections of the genre picker. A group label "Life · Fauna" belongs to
# section "Life" with sub-heading "Fauna".
SECTIONS = {
    "Topical": "Born today, anniversaries, the hour and the season",
    "Poetry": "Short poems, sonnets, lyric and narrative verse",
    "Stories": "Short stories, novellas and classic novels",
    "Ideas": "Quotes, maxims and philosophy",
    "Night sky": "Constellations, stars and galaxies, with star charts",
    "Life": "Fungi, plants and animals, with photos",
    "Pop culture": "Films, books, comics and video games, spoilers folded away",
    "Art": "Paintings and drawings, by genre. Tap any picture to zoom",
    "Knowledge": "Battles, wars, people, politics and places",
}

# Which menu group a section sits in (default "read").
MENU = {"Art": "view", "Topical": "topical"}  # "topical": the full-width bar at the top of Read

GROUPS = [
    ("Topical", [
        ("topical", "Topical readings", "Topical", "Born today, anniversaries, the hour and the season"),
    ]),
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
        ("quotes-life", "Life philosophy", "Quote", "Vonnegut, Camus, Mary Oliver, Sagan, Baldwin…"),
        ("quotes-famous", "Famous quotes", "Quote", "Bartlett's classics, Wilde, Shaw, Lincoln"),
        ("quotes-maxims", "Maxims & aphorisms", "Maxim", "Marcus Aurelius, Confucius, Laozi, Pascal…"),
        ("wiki-philosophy", "Philosophical ideas", "Philosophy", "Thought experiments, paradoxes, schools"),
    ]),
    ("Night sky", [
        ("sky-constellations", "Constellations", "Constellation", "All 88, each with its star chart"),
        ("sky-stars", "Bright stars", "Star", "The brightest named stars, and where to find them"),
        ("sky-deep", "Deep sky", "Deep-sky object", "Nebulae, star clusters and galaxies (Messier list)"),
    ]),
    ("Life · Fungi", [
        ("life-fungi", "Fungi", "Fungus", "Mushrooms, moulds, yeasts and lichens"),
    ]),
    ("Life · Flora", [
        ("life-trees", "Trees", "Tree", "Oaks, palms, conifers and more"),
        ("life-flowers", "Flowering plants", "Plant", "Flowers, herbs and the crops we eat"),
        ("life-plants-other", "Ferns, mosses & cacti", "Plant", "Mosses, ferns, cycads, ginkgo, cacti"),
    ]),
    ("Life · Fauna", [
        ("life-mammals", "Mammals", "Mammal", "From shrews to blue whales"),
        ("life-birds", "Birds", "Bird", "Songbirds, raptors, seabirds"),
        ("life-herps", "Reptiles & amphibians", "Reptile or amphibian", "Snakes, lizards, turtles, frogs"),
        ("life-fish", "Fish", "Fish", "Bony fish, sharks and rays"),
        ("life-insects", "Insects & spiders", "Insect or arachnid", "Beetles, butterflies, bees, spiders"),
        ("life-sea", "Sea life & molluscs", "Invertebrate", "Octopus, jellyfish, corals, crabs, snails"),
        ("life-prehistoric", "Prehistoric life", "Prehistoric life", "Dinosaurs, pterosaurs, mammoths, early humans"),
    ]),
    ("Pop culture", [
        ("pop-films", "Films", "Film", "Classics and blockbusters, by genre"),
        ("pop-books", "Books", "Book", "Famous novels, plays and stories, with plots"),
        ("pop-comics", "Comics", "Comic", "Landmark series and big crossover events"),
        ("pop-games", "Video games", "Video game", "Famous games and story-driven classics"),
    ]),
    ("Art", [
        ("art-portraits", "Portraits", "Portrait", "Faces from five centuries"),
        ("art-landscapes", "Landscapes & seascapes", "Landscape", "Fields, forests, skies, coasts and the sea"),
        ("art-religion", "Religion & myth", "Religious & mythological art", "Saints, gods and stories"),
        ("art-everyday", "Everyday life & cities", "Everyday life", "Rooms, streets, work and leisure"),
        ("art-stilllife", "Still life & flowers", "Still life", "Fruit, flowers and quiet objects"),
        ("art-animals", "Animals", "Animal", "Horses, dogs, birds and beasts"),
    ]),
    ("Knowledge", [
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
            typ = lambda it: it.get("type") or doc["type"]  # topical.json mixes types per item
            assets = any(typ(it) == "story" or "img" in it for it in doc["items"])
            if doc["type"] == "mixed":
                # Topical saves only the coming week's texts and pictures (plus this year's new
                # stories), so count those rather than every one it could ever need.
                size += sum((DATA / "texts" / f"{it['id']}.txt").stat().st_size
                            for it in doc["items"] if typ(it) == "story" and it.get("tp", {}).get("n") and it["w"] <= 25000)
                size += 2_000_000  # about a week of pictures and short-story texts
            else:
                if doc["type"] == "story":
                    size += sum((DATA / "texts" / f"{it['id']}.txt").stat().st_size for it in doc["items"])
                size += sum((DATA / it["img"]).stat().st_size for it in doc["items"] if "img" in it)
            hd = [it.get("hb", 0) for it in doc["items"] if it.get("hd")]
            out.append({"id": gid, "label": name, "kind": kind, "blurb": blurb, "type": doc["type"],
                        "assets": assets, **({"hdBytes": sum(hd), "hdCount": len(hd)} if hd else {}),
                        "count": len(doc["items"]), "bytes": size,
                        "v": hashlib.sha1(raw).hexdigest()[:10]})
            print(f"{gid:18} {len(doc['items']):>5} items  {size / 1e6:6.1f} MB")
        if out:
            groups.append({"label": label, "genres": out})
    sections = [{"name": k, "blurb": v, "menu": MENU.get(k, "read")} for k, v in SECTIONS.items()
                if any(g["label"].split(" · ")[0] == k for g in groups)]
    (DATA / "genres.json").write_text(json.dumps({"sections": sections, "groups": groups}, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
