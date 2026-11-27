# Bloomscroll

An offline-first feed of public-domain poetry. Installable on iPhone as a home-screen web app (PWA), hosted free on GitHub Pages.

## Features (v1)
- Endless feed of ~2,000 public-domain poems (from PoetryDB)
- Like / "Less" (dislike, with undo). Poets you like show up more often.
- Search by title, poet, or any line; tap a poet's name to see all their poems
- Liked list
- Works fully offline after the first launch

## Run locally
    python -m http.server 8000
then open http://localhost:8000

## Deploy to GitHub Pages
    git init && git add . && git commit -m "Bloomscroll v1"
    git branch -M main
    git remote add origin https://github.com/<you>/bloomscroll.git
    git push -u origin main
On GitHub, go to **Settings → Pages → Source: Deploy from a branch → main / (root)**.
After a minute or so the site is live at `https://<you>.github.io/bloomscroll/`.

## Install on iPhone
1. Open the Pages URL in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Launch it from the home screen once while online. That download caches all the poems, and after it the app works in airplane mode.

## Updating
Whenever you change any file, bump `VERSION` in `sw.js` (e.g. `bloomscroll-v2`) so phones pick up the new version. Close and reopen the app twice.

## Data
- `scripts/fetch_poems.py`: re-downloads poems from PoetryDB (`python scripts/fetch_poems.py 60` keeps poems of 60 lines or fewer)
- `scripts/make_icons.py`: regenerates the icons
