# Driftleaf

An offline-first reading deck: poems, stories, quotes and bite-size history, one at a time. Installable on iPhone as a home-screen web app (PWA), hosted free on GitHub Pages.

## Features
- **Genre picker** on launch. Only the genres you pick are downloaded, and each one is saved for offline use.
  - Poetry: short poems, sonnets, lyric poems, narrative poems (PoetryDB)
  - Stories: short stories (<50 pages), novellas (50–100), novels (100+) (Project Gutenberg)
  - Ideas: famous quotes (Bartlett's *Familiar Quotations*, Wilde, Shaw, Lincoln), maxims & aphorisms (Marcus Aurelius, Epictetus, Confucius, Laozi, La Rochefoucauld, Pascal, Goethe, Chamfort, Nietzsche), philosophical ideas (Wikipedia)
  - Knowledge: battles, wars, historical figures, political concepts, places (Wikipedia)
- **Deck**: ✕ Dislike (flies left) · Next (slides up) · ♥ Like (flies right), with undo in the top bar.
  Anything you've acted on never comes back; the top bar shows how many are left.
- Long pieces show a preview with **Keep reading**. Stories open in a paginated book reader: tap the right side or swipe to turn the page, tap the left third to go back, or switch to continuous scrolling. It remembers your place by paragraph, so changing the text size or rotating the phone keeps you on the same passage.
- Genres and authors you like show up more often.
- **Search** across all downloaded genres. Tap an author's name to see all their work.
- **Library**: Liked · Reading (in-progress stories) · Disliked · History.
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
- **Content**: re-run a fetch script, then `python scripts/build_index.py`. Phones notice the new version of a genre automatically and download it again.

## Content pipeline
| Script | Source | Output |
|---|---|---|
| `scripts/fetch_poems.py` | PoetryDB | `data/poetry-*.json` (poem ids stay stable across runs) |
| `scripts/fetch_stories.py` | Gutenberg catalog + Wikidata (fame ranking), texts from the gutenberg.pglaf.org mirror | `data/stories-*.json`, `data/texts/*.txt` |
| `scripts/fetch_quotes.py` | Gutenberg books of sayings + Bartlett's *Familiar Quotations*, split into single quotes | `data/quotes-*.json` |
| `scripts/fetch_wiki.py [genre…]` | Wikidata (pick the most notable items) + Wikipedia (lead section; History section for places) | `data/wiki-*.json` |
| `scripts/build_index.py` | the files above | `data/genres.json` (genre picker menu) |
| `scripts/make_icons.py` | | `icons/*.png` |

To add a genre: write its `data/<id>.json` (`{"type": "poem"|"story"|"wiki"|"quote", "items": [...]}`), add it to `GROUPS` in `build_index.py`, and run that script.

## Licences
- **Poems, stories, quotes**: public domain in the US.
- **`data/wiki-*.json`**: adapted from Wikipedia (shortened to each article's introduction) and therefore licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), as the licence's share-alike term requires. Every card credits and links its source article and the licence; the in-app About & credits screen lists the changes made.
- **Wikidata** (used only to rank items): CC0.
