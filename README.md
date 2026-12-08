# Driftleaf

An offline-first reading deck: poems, stories, quotes and bite-size history, one at a time. Installable on iPhone as a home-screen web app (PWA), hosted free on GitHub Pages.

## Features
- **Menu in four groups: Read** (the genre sections), **View** (Art: paintings and drawings by genre, with a pinch-to-zoom viewer and optional high-resolution downloads), **Listen** (LibriVox recordings) and **Write** (Journal, Story prompts); the last two come from `rest.js`. The rest of Rest (soundscapes, computer voice) and all of Play (`play.js`) are built but switched off and not shipped; see the `REALMS` comment in `app.js`.
- **Play** (`play.js`): chess puzzles (3,600 from the Lichess puzzle database, CC0, picked by `scripts/fetch_chess.py`; legal-move engine checked against standard perft counts; rating that adapts), sudoku (generated, unique solution, easy–expert), Klondike solitaire (tap to move, undo, auto-finish), picture logic / nonograms (generated, always solvable by logic), themed word search. Every game saves its progress.
- **Rest** (`rest.js`): soundscapes generated on the phone (rain, ocean, wind, stream, fire, brown/pink/white noise) plus two CC0 whale recordings, mixed into one seamless loop that keeps playing with the screen locked, with a sleep timer that fades out; a journal with ~80 prompts (entries stay on the device, export to a text file); *Listen* — 630+ poems and 65 short stories read by LibriVox volunteers (public domain), as a like / next / dislike deck that streams or plays saved recordings offline (`scripts/fetch_audio.py` builds `data/audio.json`); *Computer voice* — poems and short stories from Mind read slowly by the phone's own voice on a dim night screen; story-prompt generator.

### Mind
- **Genre picker** on launch. Only the genres you pick are downloaded, and each one is saved for offline use.
  - Poetry: short poems, sonnets, lyric poems, narrative poems (PoetryDB)
  - Stories: short stories (<50 pages), novellas (50–100), novels (100+) (Project Gutenberg)
  - Ideas: life philosophy (modern writers and thinkers, from Wikiquote), famous quotes (Bartlett's *Familiar Quotations*, Wilde, Shaw, Lincoln), maxims & aphorisms (Marcus Aurelius, Epictetus, Confucius, Laozi, La Rochefoucauld, Pascal, Goethe, Chamfort, Nietzsche), philosophical ideas (Wikipedia)
  - Life: fungi · trees, flowering plants, ferns/mosses/cacti · mammals, birds, reptiles & amphibians, fish, insects & spiders, sea life — Wikipedia leads with a Wikimedia Commons photo each
  - Pop culture: films, books, comics (incl. big crossover events), video games — spoiler-free intro on the card, the Wikipedia plot behind a "contains spoilers" fold; books the app has in full get a "Read the full book" button
  - Night sky: constellations, bright stars, deep-sky objects, each with a star chart drawn from real star positions
  - Knowledge: battles, wars, historical figures, political concepts, places (Wikipedia)
- **Deck**: ✕ Dislike (flies left) · Next (slides up) · ♥ Like (flies right), with undo in the top bar.
  Anything you've acted on never comes back; the top bar shows how many are left.
- Long pieces show a preview with **Keep reading**. Stories open in a paginated book reader: tap the right side or swipe to turn the page, tap the left third to go back, or switch to continuous scrolling. It remembers your place by paragraph, so changing the text size or rotating the phone keeps you on the same passage.
- Genres and authors you like show up more often.
- **See also** (rabbit holes): up to 4 links per card to related cards — Battle of Waterloo → Napoleon, Wellington; Lincoln's quotes → his card. Only links into downloaded genres are shown; they open in the reader, and Back retraces the trail.
- **Search** across all downloaded genres. Tap an author's name to see all their work.
- **Library**: Liked · Reading (in-progress stories) · Disliked · History.
- **Downloads** screen (link at the bottom of the genre picker): every genre saved on the device with its size and status, and a Delete button that frees its files and removes it from your selection (likes and reading progress are kept).
- **About & credits** screen (link at the bottom of the genre picker).
- Keyboard on desktop: ← dislike, → like, ↓/space next, Enter keep reading, u undo.

## Run locally
    python -m http.server 8000
then open http://localhost:8000

## Deploy to GitHub Pages
    git init && git add . && git commit -m "Driftleaf"
    git branch -M main
    git remote add origin https://github.com/<you>/driftleaf.git
    git push -u origin main
On GitHub, go to **Settings → Pages → Source: Deploy from a branch → main / (root)**.
The site goes live at `https://<you>.github.io/driftleaf/`.

## Install on iPhone
1. Open the Pages URL in **Safari** → **Share → Add to Home Screen**.
2. Launch it, pick your genres and tap **Start reading** while online. Novels and stories finish saving in the background (watch the "Saving… %" in the top bar), so leave it open for a minute before you fly.

## Updating
- **App code** (html/css/js): bump `VERSION` in `sw.js`, then close and reopen the app twice.
- **Content**: re-run a fetch script, then `python scripts/build_links.py` and `python scripts/build_index.py`. Phones notice the new version of a genre automatically and download it again.

## Content pipeline
| Script | Source | Output |
|---|---|---|
| `scripts/fetch_poems.py` | PoetryDB | `data/poetry-*.json` (poem ids stay stable across runs) |
| `scripts/fetch_stories.py` | Gutenberg catalog + Wikidata (fame ranking), texts from the gutenberg.pglaf.org mirror | `data/stories-*.json`, `data/texts/*.txt` |
| `scripts/fetch_quotes.py` | Gutenberg books of sayings + Bartlett's *Familiar Quotations*, split into single quotes | `data/quotes-*.json` |
| `scripts/fetch_wikiquote.py` | Wikiquote pages for ~150 hand-picked authors (sourced sections only; bolded highlights preferred) | `data/quotes-life.json` |
| `scripts/fetch_life.py [genre…]` | Wikidata (best-known species per group) + Wikipedia leads + Commons photos & credits; photos saved as 500 px WebP (needs Pillow) | `data/life-*.json`, `data/img/*.webp` |
| `scripts/fetch_pop.py [genre…]` | Vital articles lists (films, fiction, comics, video games) + hand-picked comic events and story games; Wikipedia intro + Plot/Synopsis section | `data/pop-*.json` |
| `scripts/fetch_art.py` | Art Institute of Chicago open access API (public-domain paintings & drawings, by subject; highlights first) | `data/art-*.json`, `data/art/*.webp` (600 px card images), `data/art-hd/*.webp` (1,600 px zoom copies, saved per genre on request) |
| `scripts/fetch_sky.py` | d3-celestial star data (Hipparcos) + Wikipedia leads; draws each chart as inline SVG | `data/sky-*.json` |
| `scripts/fetch_wiki.py [genre…]` | Wikidata (pick the most notable items) + Wikipedia (lead section; History section for places) | `data/wiki-*.json` |
| `scripts/build_links.py` | the files above (offline: finds which cards each summary mentions, and each author's card) | adds `r` (See also ids) to items in `data/*.json` |
| `scripts/build_index.py` | the files above | `data/genres.json` (genre picker menu) |
| `scripts/make_icons.py` | | `icons/*.png` |

To add a genre: write its `data/<id>.json` (`{"type": "poem"|"story"|"wiki"|"quote", "items": [...]}`), add it to `GROUPS` in `build_index.py`, and run that script.

## Licences
- **Poems, stories, quotes**: public domain in the US.
- **`data/wiki-*.json`**: adapted from Wikipedia (shortened to each article's introduction) and therefore licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), as the licence's share-alike term requires. Every card credits and links its source article and the licence; the in-app About & credits screen lists the changes made.
- **`data/quotes-life.json`**: compiled from Wikiquote (CC BY-SA 4.0); the quotations themselves are often still in copyright and are reproduced as short, attributed excerpts.
- **Species photos** (`data/img/`): from Wikimedia Commons, each under its own free licence; author, licence and a link to the file are stored with the item and shown under the photo.
- **Star charts**: drawn from [d3-celestial](https://github.com/ofrohn/d3-celestial) data, © 2015 Olaf Frohn, BSD 3-clause (licence notice reproduced in the app's About screen).
- **Wikidata** (used only to rank items): CC0.
