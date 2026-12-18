/* Driftleaf — offline public-domain reading deck. */
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const scroller = $("#scroller");
  const stage = $("#stage");
  const DATA_CACHE = "driftleaf-data";

  // =====================================================================
  // Persisted state
  //   likes / dislikes : { id: timestamp }
  //   seen             : ids finished in the deck (liked, disliked or skipped), in order
  //   current          : id on top of the deck
  //   genres           : selected genre ids
  //   where            : { id: genre } for everything you've touched, so Library can find it
  //   pos              : { id: { i: paragraph index, pct, at } } reading positions
  //   offline          : { genre: version } genres fully saved for offline
  // =====================================================================
  const KEY = "driftleaf.v1";
  const OLD_KEY = "bloomscroll.v1"; // pre-rename installs
  const state = migrate(load());
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || localStorage.getItem(OLD_KEY)); } catch { return null; }
  }
  function save() {
    state.seen = [...seen];
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  }
  function migrate(s) {
    s = s || {};
    s.likes = s.likes || {};
    s.dislikes = s.dislikes || {};
    s.seen = s.seen || [];
    if ((s.v || 1) < 2) {
      s.seen = Object.entries({ ...s.likes, ...s.dislikes }).sort((a, b) => a[1] - b[1]).map(([id]) => +id);
      s.current = null;
    }
    if ((s.v || 1) < 3) {
      // v2 poem ids were bare numbers; now every id is prefixed by its source.
      const fix = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => ["p" + k, v]));
      const hadPoems = s.seen.length || Object.keys(s.likes).length;
      s.likes = fix(s.likes);
      s.dislikes = fix(s.dislikes);
      s.seen = s.seen.map((n) => "p" + n);
      s.current = s.current == null ? null : "p" + s.current;
      if (hadPoems) s.genres = ["poetry-short", "poetry-sonnets", "poetry-lyric", "poetry-narrative"];
    }
    s.v = 3;
    s.genres = s.genres || [];
    s.where = s.where || {};
    s.pos = s.pos || {};
    s.offline = s.offline || {};
    s.toSend = s.toSend || {};   // { id: timestamp } saved to share later (Library > To send)
    s.font = s.font || 18;
    if (s.paged == null) s.paged = true; // stories open as turnable pages
    return s;
  }
  const seen = new Set(state.seen);

  // =====================================================================
  // Data: genre menu, genre files, texts (all cached for offline)
  // =====================================================================
  let menu = null;                 // genres.json
  const genreInfo = new Map();     // id -> {label, kind, type, count, bytes, v}
  const loaded = new Map();        // genre id -> items[]
  const items = new Map();         // item id -> item (with .g = genre id)
  const hay = new Map();           // item id -> lowercase search text

  const hasCache = "caches" in window;

  async function cachedFetch(url) {
    if (hasCache) {
      const hit = await caches.match(url);
      if (hit) return hit;
      const res = await fetch(url);
      if (res.ok) {
        const c = await caches.open(DATA_CACHE);
        await c.put(url, res.clone());
      }
      return res;
    }
    return fetch(url);
  }

  async function loadMenu() {
    // Network first so new genres show up; cached copy when offline.
    const url = "data/genres.json";
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) throw 0;
      if (hasCache) (await caches.open(DATA_CACHE)).put(url, res.clone());
      menu = await res.json();
    } catch {
      const hit = hasCache && (await caches.match(url));
      if (!hit) throw new Error("offline and nothing cached");
      menu = await hit.json();
    }
    for (const g of menu.groups) for (const x of g.genres) genreInfo.set(x.id, x);
  }

  const loading = new Map();
  function loadGenre(gid) {
    if (!loading.has(gid)) {
      const p = fetchGenre(gid);
      loading.set(gid, p);
      p.catch(() => loading.delete(gid)); // allow a retry later
    }
    return loading.get(gid);
  }
  async function fetchGenre(gid) {
    const info = genreInfo.get(gid);
    if (!info) return;
    const res = await cachedFetch(`data/${gid}.json?v=${info.v}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const doc = await res.json();
    for (const it of doc.items) {
      it.g = gid;
      it.type = it.type || doc.type;          // topical.json mixes types
      if (it.tp) topicalTags.set(it.id, it.tp);
      if (gid === TOPICAL && items.has(it.id)) continue; // the full piece from its own genre wins
      items.set(it.id, it);
    }
    loaded.set(gid, doc.items);
    if (!info.assets) markOffline(gid); // genres with texts / photos are marked once those are saved
  }

  function markOffline(gid) {
    const info = genreInfo.get(gid);
    if (info && state.offline[gid] !== info.v) { state.offline[gid] = info.v; save(); }
  }

  function textURL(it) { return `data/texts/${it.id}.txt`; }
  // The extra file an item needs offline: a story's text or a species photo.
  function assetURL(it) { return it.type === "story" ? textURL(it) : it.img ? "data/" + it.img : null; }

  // Save every story text / photo of the selected genres in the background.
  let prefetching = false;
  async function prefetchTexts() {
    if (prefetching || !hasCache) return;
    // High-resolution art resumes on its own, whatever you're reading.
    for (const gid of Object.keys(state.hd || {})) if (state.hd[gid] && genreInfo.has(gid) && state.hdDone?.[gid] !== genreInfo.get(gid).v) saveHD(gid);
    prefetching = true;
    const status = $("#dl-status");
    try {
      const c = await caches.open(DATA_CACHE);
      for (const gid of state.genres) {
        const info = genreInfo.get(gid);
        if (!info || !info.assets || (state.offline[gid] === info.v && (gid !== TOPICAL || state.topicalSaved === mdOf(new Date())))) continue;
        const list = needed(gid, loaded.get(gid) || []).filter(assetURL);
        let done = 0;
        const queue = [...list];
        const worker = async () => {
          while (queue.length && state.genres.includes(gid)) {
            const it = queue.shift();
            const url = assetURL(it);
            if (!(await caches.match(url))) {
              try { const r = await fetch(url); if (r.ok) await c.put(url, r); } catch {}
            }
            done++;
            status.hidden = false;
            status.textContent = `Saving ${Math.round((100 * done) / list.length)}%`;
            status.title = `Saving ${info.label.toLowerCase()} for offline use`;
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        // Only mark offline if everything really made it into the cache.
        const missing = (await Promise.all(list.map((it) => caches.match(assetURL(it))))).filter((x) => !x).length;
        if (!missing) { markOffline(gid); if (gid === TOPICAL) { state.topicalSaved = mdOf(new Date()); save(); } }
        renderHome();
      }
    } finally {
      prefetching = false;
      status.hidden = true;
    }
  }

  function indexForSearch(it) {
    let body = it.type === "poem" ? it.l.join("\n") : it.type === "story" ? it.x : (it.d || it.s || "") + "\n" + it.x;
    if (it.type === "art") body += "\n" + [it.ad, it.md, it.dt].join("\n");
    hay.set(it.id, (it.t + "\n" + (it.a || "") + "\n" + body).toLowerCase());
  }

  // =====================================================================
  // Helpers
  // =====================================================================
  const ICON = {
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" style="width:18px;height:18px"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    chevron: '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M12 15V4M8 8l4-4 4 4"/><path d="M6 11H5v9h14v-9h-1"/></svg>',
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const inline = (s) => esc(s).replace(/_([^_\n]{1,200})_/g, "<em>$1</em>");
  const kindOf = (it) => it.k || genreInfo.get(it.g)?.kind || "";
  const fmtMB = (b) => (b >= 1e6 ? (b / 1e6).toFixed(b >= 1e7 ? 0 : 1) + " MB" : Math.max(1, Math.round(b / 1e3)) + " KB");
  const pages = (w) => Math.max(1, Math.round(w / 250));
  function readTime(w) {
    const m = Math.round(w / 230);
    if (m < 60) return `${Math.max(1, m)} min`;
    const h = m / 60;
    return `${h < 10 ? h.toFixed(1).replace(/\.0$/, "") : Math.round(h)} h`;
  }
  // by page id, so display titles can differ from article titles ("Orion" vs "Orion (constellation)")
  const wikiURL = (it) => "https://en.wikipedia.org/?curid=" + it.id.slice(1);

  function poemHTML(lines) {
    const stanzas = [[]];
    for (const l of lines) {
      if (l.trim() === "") { if (stanzas[stanzas.length - 1].length) stanzas.push([]); }
      else stanzas[stanzas.length - 1].push(l);
    }
    return stanzas.filter((s) => s.length)
      .map((s) => '<div class="stanza">' + s.map((l) => '<span class="ln">' + inline(l) + "</span>").join("") + "</div>")
      .join("");
  }

  // Paragraph text -> HTML. "## X" = section heading, "### X" = subsection, "# X" = chapter heading.
  function proseHTML(text, numbered) {
    return text.split("\n\n").map((p, i) => {
      const n = numbered ? ` data-i="${i}"` : "";
      if (p.startsWith("### ")) return `<h4${n}>${esc(p.slice(4))}</h4>`;
      if (p.startsWith("## ")) return `<h3${n}>${esc(p.slice(3))}</h3>`;
      if (p.startsWith("# ")) return `<h3${n}>${esc(p.slice(2))}</h3>`;
      return `<p${n}>${inline(p)}</p>`;
    }).join("");
  }

  const POEM_PREVIEW = 40;   // longer poems show a preview in the deck
  const nonBlank = (l) => l.filter((x) => x.trim()).length;
  const wikiLead = (it) => it.x.split(/\n\n## /)[0];
  const hasMore = (it) =>
    it.type === "story" || (it.type === "poem" && nonBlank(it.l) > POEM_PREVIEW) || (it.type === "wiki" && wikiLead(it) !== it.x);

  // =====================================================================
  // Cards
  // =====================================================================
  function metaLine(it) {
    if (it.type === "story") return `${pages(it.w)} pages · ${readTime(it.w)}`;
    if (it.type === "art") return esc(it.dt || "");
    if (it.type === "poem") { const n = nonBlank(it.l); return n > 20 ? `${n} lines` : ""; }
    return it.m ? esc(it.m) : "";
  }

  function bodyHTML(it, full) {
    if (it.type === "poem") {
      if (full || nonBlank(it.l) <= POEM_PREVIEW) return '<div class="poem">' + poemHTML(it.l) + "</div>";
      let n = 0, cut = 0;
      for (; cut < it.l.length && n < 24; cut++) if (it.l[cut].trim()) n++;
      return '<div class="preview clipped"><div class="poem">' + poemHTML(it.l.slice(0, cut)) + "</div></div>";
    }
    if (it.type === "story") {
      return '<div class="preview clipped prose">' + proseHTML(it.x) + "</div>";
    }
    if (it.type === "art") {
      return `<figure class="art-img" data-zoom style="aspect-ratio:${it.w}/${it.h}">` +
        `<img src="data/${it.img}" alt="${esc(it.alt || it.t)}" loading="lazy" decoding="async"><span class="zoom-hint">⤢ Zoom</span></figure>` +
        (it.md ? `<p class="art-md">${esc(it.md)}</p>` : "") +
        (it.x ? `<div class="prose">${proseHTML(it.x)}</div>` : "") +
        `<span class="source">Art Institute of Chicago · <a href="https://www.artic.edu/artworks/${it.id.slice(1)}" target="_blank" rel="noopener">See it at the museum</a>` +
        ` · image CC0${it.x ? ` · description <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>` : ""}</span>`;
    }
    if (it.type === "quote") {
      // "[When Vonnegut tells his wife ...] Oh, she says ..." -> context set apart
      const m = it.x.match(/^\[([^\]]{3,200})\]\s*/);
      const text = m ? it.x.slice(m[0].length) : it.x;
      const size = it.x.length > 650 ? " longer" : it.x.length > 260 ? " long" : "";
      return (m ? `<p class="quote-ctx">${esc(m[1])}</p>` : "") +
        `<blockquote class="quote${size}">${esc(text)}</blockquote>` +
        `<p class="quote-by">— <a class="author-link" href="#">${esc(it.a)}</a></p>` +
        (it.s ? `<p class="quote-src">${esc(it.s)}</p>` : "") +
        (it.u ? `<span class="source">Via <a href="https://en.wikiquote.org/wiki/${encodeURIComponent(it.u.replace(/ /g, "_"))}" ` +
          `target="_blank" rel="noopener">Wikiquote</a> · <a href="${LICENCE}" target="_blank" rel="noopener">CC BY-SA 4.0</a></span>` : "");
    }
    // wiki: CC BY-SA asks for the source, the licence, and a note that we changed it.
    // Pop culture: the plot sits after "## Plot". Full view keeps it folded unless you
    // came via "Read the plot" (revealPlot), so a search hit or See also link can't spoil it.
    const PLOT = "\n\n## Plot\n\n";
    let text = full ? it.x : wikiLead(it), plotHTML = "";
    if (full && it.x.includes(PLOT)) {
      const [before, plot] = it.x.split(PLOT);
      text = before;
      plotHTML = `<details class="spoiler"${revealPlot ? " open" : ""}><summary>` +
        `<span class="sp-show">Show the plot · contains spoilers</span><span class="sp-hide">Plot</span></summary>` +
        `<div class="prose">${proseHTML(plot)}</div></details>`;
    }
    // Books the app also has as a full public-domain text
    let book = "";
    if (it.bk) {
      book = items.has(it.bk)
        ? `<button class="read-book" data-id="${esc(it.bk)}">Read the full book ${ICON.arrow}</button>`
        : `<p class="book-note">The full book is free in Driftleaf: add <b>${esc(genreInfo.get(it.bkg)?.label || "it")}</b> under Stories to read it.</p>`;
    }
    return (it.svg ? `<figure class="chart">${it.svg}</figure>` : "") +
      (it.img ? `<figure class="photo"><img src="data/${it.img}" alt="${esc(it.t)}" loading="lazy" decoding="async">` +
        `<figcaption>Photo: <a href="${esc(it.iu || "#")}" target="_blank" rel="noopener">${esc(it.ia || "Wikimedia Commons")}</a>` +
        ` · ${esc(it.il || "")}</figcaption></figure>` : "") +
      '<div class="prose">' + proseHTML(text) + "</div>" + plotHTML + book +
      `<span class="source">Adapted from <a href="${wikiURL(it)}" target="_blank" rel="noopener">Wikipedia</a> · ` +
      `<a href="${LICENCE}" target="_blank" rel="noopener">CC BY-SA 4.0</a></span>`;
  }

  const LICENCE = "https://creativecommons.org/licenses/by-sa/4.0/";

  function readMoreLabel(it) {
    const p = state.pos[it.id];
    if (it.type === "story") return p ? `Continue · ${p.pct}%` : "Start reading";
    if (it.type === "poem") return `Read the whole poem`;
    if (it.x.includes("\n\n## Plot\n\n")) return "Read the plot · spoilers";
    return "Read the history";
  }

  // mode: "deck" (stamps, preview) or "reader" (full text + like/dislike toggles)
  function cardEl(it, mode) {
    const el = document.createElement("article");
    el.className = "card";
    el.dataset.id = it.id;
    const full = mode === "reader";
    const meta = metaLine(it);
    el.innerHTML =
      '<div class="card-body">' +
        topicalWhyHTML(it) +
        `<p class="kind"><span>${esc(kindOf(it))}</span>${meta ? `<span class="km">${meta}</span>` : ""}</p>` +
        (it.type === "quote" ? "" : "<h2>" + esc(it.t) + "</h2>") +
        (it.type === "wiki"
          ? (it.d ? `<p class="desc">${esc(it.d)}</p>` : "")
          : it.type === "quote" ? ""
          : `<p class="author"><a class="author-link" href="#">${esc(it.a)}</a></p>`) +
        bodyHTML(it, full) +
        (!full && hasMore(it) ? `<button class="keep-reading">${readMoreLabel(it)} ${ICON.arrow}</button>` : "") +
        seeAlsoHTML(it) +
      "</div>" +
      (mode === "deck"
        ? `<button class="card-share" aria-label="Share">${ICON.share}</button>` +
          '<div class="stamp like">LIKE</div><div class="stamp nope">NOPE</div>'
        : reactionButtonsHTML());

    const al = el.querySelector(".author-link");
    if (al) al.onclick = (e) => { e.preventDefault(); searchFor(it.a); };
    const kr = el.querySelector(".keep-reading");
    if (kr) kr.onclick = () => openReader(it, "more");
    const zm = el.querySelector("[data-zoom]");
    if (zm) zm.onclick = (e) => { e.stopPropagation(); openZoom(it); };
    const cs = el.querySelector(".card-share");
    if (cs) cs.onclick = (e) => { e.stopPropagation(); openShare(it); };
    const rb = el.querySelector(".read-book");
    if (rb) rb.onclick = () => { const b = items.get(rb.dataset.id); if (b) openReader(b, "link"); };
    wireSeeAlso(el);
    if (mode === "reader") wireReactions(el, it);
    return el;
  }

  // ---------------------------------------------------------------------
  // Rabbit holes: "See also" links (built by scripts/build_links.py). Only
  // links into genres that are downloaded are shown (items holds exactly
  // those), at most SEE_ALSO of them; each opens in the reader, and the
  // reader's Back walks the trail back one card at a time.
  // ---------------------------------------------------------------------
  const SEE_ALSO = 4;
  function seeAlsoHTML(it) {
    // best first, but at most 2 from one genre while others are waiting (Waterloo: places AND Wellington)
    const all = (it.r || []).map((id) => items.get(id))
      .filter((x, i, arr) => x && x.id !== it.id && x.t !== it.t && arr.findIndex((y) => y && y.t === x.t) === i);
    const per = {}, targets = [];
    for (const x of all) if (targets.length < SEE_ALSO && (per[x.g] = (per[x.g] || 0) + 1) <= 2) targets.push(x);
    for (const x of all) if (targets.length < SEE_ALSO && !targets.includes(x)) targets.push(x);
    if (!targets.length) return "";
    return '<nav class="see-also" aria-label="See also"><h4>See also</h4>' +
      targets.map((t) => `<button class="sa" data-id="${esc(t.id)}"><span class="sk">${esc(kindOf(t))}</span>` +
        `<span class="st">${esc(t.t)}</span>${ICON.chevron}</button>`).join("") + "</nav>";
  }
  function wireSeeAlso(root) {
    root.querySelectorAll(".see-also .sa").forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const t = items.get(b.dataset.id);
        if (t) openReader(t, "link");
      };
    });
  }

  function reactionButtonsHTML() {
    return '<div class="actions">' +
      '<button class="act share">' + ICON.share + "<span>Share</span></button>" +
      '<button class="act dislike">' + ICON.x + "<span>Dislike</span></button>" +
      '<button class="act like">' + ICON.heart + "<span>Like</span></button>" +
      "</div>";
  }
  function wireReactions(root, it) {
    const likeBtn = root.querySelector(".act.like");
    const disBtn = root.querySelector(".act.dislike");
    const sync = () => {
      likeBtn.classList.toggle("on", !!state.likes[it.id]);
      disBtn.classList.toggle("on", !!state.dislikes[it.id]);
      likeBtn.querySelector("span").textContent = state.likes[it.id] ? "Liked" : "Like";
      disBtn.querySelector("span").textContent = state.dislikes[it.id] ? "Disliked" : "Dislike";
    };
    sync();
    likeBtn.onclick = () => { setReaction(it, state.likes[it.id] ? null : "like"); sync(); };
    root.querySelector(".act.share").onclick = () => openShare(it);
    disBtn.onclick = () => { setReaction(it, state.dislikes[it.id] ? null : "dislike"); sync(); };
  }

  // Reacting outside the deck also counts as "seen", so it won't come up again.
  function setReaction(it, kind) {
    delete state.likes[it.id];
    delete state.dislikes[it.id];
    if (kind === "like") state.likes[it.id] = Date.now();
    if (kind === "dislike") state.dislikes[it.id] = Date.now();
    if (kind) seen.add(it.id);
    state.where[it.id] = it.g;
    save();
    updateProgress();
  }

  // =====================================================================
  // Recommendation
  //   1. pick a genre (genres you like more come up more, but all appear)
  //   2. within it, favour authors you've liked; 25% pure random
  // =====================================================================
  function scores() {
    const author = new Map(), genre = new Map();
    const bump = (id, v) => {
      const it = items.get(id);
      if (!it) return;
      if (it.a) author.set(it.a, (author.get(it.a) || 0) + v);
      genre.set(it.g, (genre.get(it.g) || 0) + v);
    };
    for (const id in state.likes) bump(id, 1);
    for (const id in state.dislikes) bump(id, -0.6);
    return { author, genre };
  }
  const clip = (v, m) => Math.max(-m, Math.min(m, v));
  function weighted(list, weightOf) {
    const w = list.map(weightOf);
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) if ((r -= w[i]) <= 0) return list[i];
    return list[list.length - 1];
  }

  function poolOf(gid) {
    return (loaded.get(gid) || []).filter((it) => !seen.has(it.id) && !state.dislikes[it.id]);
  }

  function pickNext() {
    const { author, genre } = scores();
    const pools = state.genres.map((g) => [g, g === TOPICAL ? topicalPool() : poolOf(g)]).filter(([, p]) => p.length);
    if (!pools.length) return null;
    // Today's topical pieces come up twice as often as any one genre.
    const [g, pool] = weighted(pools, ([g]) => (g === TOPICAL ? 2 : 1) * Math.exp(0.15 * clip(genre.get(g) || 0, 8)));
    // Within Topical: born-today and anniversaries first, then the hour, then the season.
    if (g === TOPICAL) return weighted(pool, ([it, w]) => w * w * Math.exp(0.5 * clip(author.get(it.a) || 0, 3)))[0];
    if (Math.random() < 0.25) return pool[(Math.random() * pool.length) | 0];
    const sample = Array.from({ length: 40 }, () => pool[(Math.random() * pool.length) | 0]);
    return weighted(sample, (it) => Math.exp(clip(author.get(it.a) || 0, 3)));
  }

  // =====================================================================
  // Topical readings: what fits today, this hour and this season.
  // data/topical.json tags each piece with WHEN it fits (scripts/build_topical.py);
  // the phone matches the tags against the date and clock, so it changes every
  // day and every hour while offline.
  // =====================================================================
  const TOPICAL = "topical";
  const topicalTags = new Map();   // item id -> tags
  const pad2 = (n) => String(n).padStart(2, "0");
  const mdOf = (d) => `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  // Seasons flip south of the equator; the time zone is a good enough guess at which side you're on.
  const southern = (() => {
    try {
      return /^(Australia|Antarctica|Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea|Efate|Port_Moresby|Tahiti|Rarotonga)|America\/(Argentina|Santiago|Sao_Paulo|Montevideo|Asuncion|La_Paz|Lima|Punta_Arenas)|Africa\/(Johannesburg|Maputo|Harare|Windhoek|Gaborone|Lusaka|Maseru|Mbabane|Blantyre|Lubumbashi)|Indian\/(Mauritius|Reunion|Antananarivo))/
        .test(Intl.DateTimeFormat().resolvedOptions().timeZone || "");
    } catch { return false; }
  })();
  function seasonOf(d) {
    const n = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"][d.getMonth()];
    return southern ? { winter: "summer", summer: "winter", spring: "autumn", autumn: "spring" }[n] : n;
  }
  function slotOf(d) {
    const h = d.getHours();
    return h >= 5 && h < 11 ? "morning" : h >= 11 && h < 13 ? "noon" : h >= 13 && h < 17 ? "afternoon" : h >= 17 && h < 21 ? "evening" : "night";
  }
  function easterOf(y) { // anonymous Gregorian algorithm
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return new Date(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
  }
  function holidaysOn(now) {
    const y = now.getFullYear(), day = new Date(y, now.getMonth(), now.getDate()), out = new Set();
    const D = (m, d) => new Date(y, m - 1, d);
    const within = (from, to) => day >= from && day <= to;
    if (within(D(12, 18), D(12, 26))) out.add("christmas");
    if (within(D(12, 29), D(12, 31)) || within(D(1, 1), D(1, 2))) out.add("newyear");
    if (within(D(2, 10), D(2, 14))) out.add("valentine");
    if (within(D(10, 24), D(10, 31))) out.add("halloween");
    const thanks = 22 + ((11 - D(11, 1).getDay()) % 7);  // 4th Thursday of November
    if (within(D(11, thanks - 4), D(11, thanks + 1))) out.add("thanksgiving");
    const e = easterOf(y);
    if (within(new Date(y, e.getMonth(), e.getDate() - 7), new Date(y, e.getMonth(), e.getDate() + 1))) out.add("easter");
    if (within(D(4, 28), D(5, 1))) out.add("mayday");
    if (within(D(6, 19), D(6, 24))) out.add("midsummer");
    return out;
  }
  const HOLIDAY = { christmas: "For Christmas", newyear: "For the new year", valentine: "For Valentine's Day", halloween: "For Halloween",
    thanksgiving: "For Thanksgiving", easter: "For Easter", mayday: "For May Day", midsummer: "For midsummer" };
  const SLOT = { morning: "For this morning", noon: "For midday", afternoon: "For this afternoon", evening: "For this evening", night: "For tonight" };
  const SEASON = { spring: "For spring", summer: "For summer", autumn: "For autumn", winter: "For winter" };
  const yearText = (y) => (y < 0 ? `${-y} BC` : String(y));

  // Why a piece fits right now, best reason first: [{ w: weight, text }]. withTime=false skips the hour.
  function topicalReasons(tp, now = new Date(), withTime = true) {
    const out = [], md = mdOf(now), Y = now.getFullYear();
    for (const [m, c, y, who] of tp.d || []) {
      if (m !== md) continue;
      const ago = Y - y, round = ago > 0 && ago % 50 === 0;
      const what = c === "b" ? (who ? `${who} was born on this day` : "Born on this day")
        : c === "d" ? (who ? `${who} died on this day` : "Died on this day")
        : c === "e" ? "On this day" : c === "r" ? "Released on this day" : "Published on this day";
      out.push({ w: round ? 9 : 6, text: `${what} in ${yearText(y)}${round ? `, ${ago} years ago` : ""}` });
    }
    for (const [y, c, who] of tp.y || []) {
      const ago = Y - y;
      if (ago <= 0 || ago % 50 || (tp.d || []).some(([m, cc, yy]) => m === md && cc === c && yy === y)) continue;
      const what = { p: "First published", c: "Made", e: "Happened", r: "Released" }[c];
      out.push({ w: 3, text: what ? `${what} ${ago} years ago, in ${yearText(y)}`
        : `${who} ${c === "b" ? "was born" : "died"} ${ago} years ago, in ${yearText(y)}` });
    }
    if (tp.h) { const hs = holidaysOn(now); for (const h of tp.h) if (hs.has(h)) out.push({ w: 5, text: HOLIDAY[h] }); }
    if (tp.n && tp.n + 96 === Y) out.push({ w: 3, text: `New to the public domain this year (first published ${tp.n})` });
    if (withTime && tp.t?.includes(slotOf(now))) out.push({ w: 2, text: SLOT[slotOf(now)] });
    if (tp.s?.includes(seasonOf(now))) out.push({ w: 1, text: SEASON[seasonOf(now)] });
    return out.sort((a, b) => b.w - a.w);
  }

  // Today's unread topical pieces: [[item, weight]]
  function topicalPool(now = new Date()) {
    const out = [];
    for (const t of loaded.get(TOPICAL) || []) {
      const it = items.get(t.id) || t;
      if (seen.has(it.id) || state.dislikes[it.id]) continue;
      const r = topicalReasons(t.tp, now);
      if (r.length) out.push([it, r[0].w]);
    }
    return out;
  }

  // Topical keeps only the coming week's pictures and texts saved, not all of them.
  function needed(gid, list) {
    if (gid !== TOPICAL) return list;
    const days = Array.from({ length: 8 }, (_, i) => new Date(Date.now() + i * 864e5));
    // Novels (over ~100 pages) download when opened instead, like a book you pick from search.
    return list.filter((t) => t.tp && !(t.type === "story" && t.w > 25000) &&
      (t.tp.t?.length || days.some((d) => topicalReasons(t.tp, d, false).length)));
  }

  function topicalWhyHTML(it) {
    const tp = topicalTags.get(it.id);
    const r = tp && topicalReasons(tp);
    return r?.length ? `<p class="why">${esc(r[0].text)}</p>` : "";
  }

  // The bar's line under "Topical readings": today's headline, once the file is loaded.
  function topicalSummary() {
    if (!loaded.has(TOPICAL)) return "";
    const pool = topicalPool();
    if (!pool.length) return "";
    let head = "";
    for (const t of loaded.get(TOPICAL)) {
      const r = topicalReasons(t.tp)[0];
      if (r && r.w >= 5 && (!head || r.w > head.w)) head = r;
    }
    return `Today: ${pool.length.toLocaleString()} ${pool.length === 1 ? "piece" : "pieces"}${head ? ` · ${head.text}` : ""}`;
  }

  // =====================================================================
  // Deck
  // =====================================================================
  let topEl = null;
  let busy = false;
  const undoStack = [];
  const ANIM = 380;

  // Like / Next / Dislike are greyed out when there's no card to act on.
  function syncDeckButtons() {
    for (const b of ["#btn-like", "#btn-dislike", "#btn-next"]) $(b).disabled = state.current == null;
  }
  function enter(el, fromClass) {
    syncDeckButtons();
    el.classList.add(fromClass);
    stage.appendChild(el);
    void el.offsetWidth; // commit the start position, then animate to rest
    el.classList.remove(fromClass);
    topEl = el;
  }
  function leave(el, toClass) {
    if (!el) return;
    el.classList.add(toClass);
    setTimeout(() => el.remove(), ANIM + 40);
  }

  function doneEl() {
    const el = document.createElement("div");
    el.className = "deck-done";
    if (!state.genres.length) {
      el.innerHTML = "<h2>Nothing selected yet.</h2><p>Choose some poems, stories or art<br>and they'll be dealt here.</p>" +
        '<button class="btn" data-a="genres">Choose what to read</button>';
      el.querySelector('[data-a="genres"]').onclick = () => show("home");
      return el;
    }
    el.innerHTML = "<h2>You've read everything here.</h2><p>Add more genres, or start these over.<br>Your likes and dislikes are kept.</p>" +
      '<button class="btn" data-a="genres">Choose genres</button><br><br><button class="back" data-a="reset">Start over</button>';
    el.querySelector('[data-a="genres"]').onclick = () => show("home");
    el.querySelector('[data-a="reset"]').onclick = () => {
      for (const g of state.genres) for (const it of loaded.get(g) || []) seen.delete(it.id);
      save();
      leave(topEl, "to-above");
      dealNext("from-below");
    };
    return el;
  }

  function dealNext(fromClass) {
    const it = pickNext();
    state.current = it ? it.id : null;
    save();
    enter(it ? cardEl(it, "deck") : doneEl(), fromClass);
    updateProgress();
  }

  function act(kind) {
    if (busy || state.current == null || current !== "feed") return;
    const it = items.get(state.current);
    if (!it) return;
    busy = true;
    undoStack.push({ id: it.id, kind });
    seen.add(it.id);
    state.where[it.id] = it.g;
    if (kind === "like") state.likes[it.id] = Date.now();
    if (kind === "dislike") state.dislikes[it.id] = Date.now();
    leave(topEl, kind === "like" ? "to-right" : kind === "dislike" ? "to-left" : "to-above");
    dealNext(kind === "next" ? "from-below" : "from-back");
    setTimeout(() => (busy = false), ANIM);
  }

  function undo() {
    if (busy || !undoStack.length || current !== "feed") return;
    busy = true;
    const { id, kind } = undoStack.pop();
    seen.delete(id);
    if (kind === "like") delete state.likes[id];
    if (kind === "dislike") delete state.dislikes[id];
    state.current = id;
    save();
    leave(topEl, "to-below");
    enter(cardEl(items.get(id), "deck"), "from-above");
    updateProgress();
    setTimeout(() => (busy = false), ANIM);
  }

  // Rebuild the deck after the genre selection changes.
  function resetDeck() {
    stage.innerHTML = "";
    topEl = null;
    undoStack.length = 0;
    const it = items.get(state.current);
    const ok = it && (state.genres.includes(it.g) || (state.genres.includes(TOPICAL) && topicalTags.has(it.id)))
      && !seen.has(it.id) && !state.dislikes[it.id];
    if (ok) { topEl = cardEl(it, "deck"); stage.appendChild(topEl); updateProgress(); syncDeckButtons(); }
    else dealNext("from-back");
  }

  function updateProgress() {
    let left = 0;
    for (const g of state.genres) left += g === TOPICAL ? topicalPool().length : poolOf(g).length;
    $("#progress").textContent = left.toLocaleString() + " left";
    $("#btn-undo").disabled = !undoStack.length;
  }

  $("#btn-like").onclick = () => act("like");
  $("#btn-dislike").onclick = () => act("dislike");
  $("#btn-next").onclick = () => act("next");
  $("#btn-undo").onclick = undo;

  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || current !== "feed") return;
    const k = e.key;
    if (k === "ArrowRight" || k === "l") act("like");
    else if (k === "ArrowLeft" || k === "h") act("dislike");
    else if (k === "ArrowDown" || k === " " || k === "j") act("next");
    else if (k === "u" || k === "z") undo();
    else if (k === "Enter" && topEl?.querySelector(".keep-reading")) topEl.querySelector(".keep-reading").click();
    else return;
    e.preventDefault();
  });

  // =====================================================================
  // Home: genre picker
  // =====================================================================
  const picked = new Set(state.genres);

  // Two levels: a short list of sections (Poetry, Stories, Life, ...) and, once
  // one is opened, its genres as tiles. Group labels "Life · Fauna" give the
  // section ("Life") and a sub-heading ("Fauna").
  let openSection = null;
  const sectionOf = (group) => group.label.split(" · ")[0];
  const subOf = (group) => group.label.split(" · ").slice(1).join(" · ");

  // One section at a time: picking a genre drops whatever was picked in other sections,
  // so the deck is all Poetry, or all Ideas, or all Art.
  function sectionOfGenre(gid) {
    for (const g of menu.groups) if (g.genres.some((x) => x.id === gid)) return sectionOf(g);
    return null;
  }
  function keepOnlySection(name) {
    for (const id of [...picked]) if (sectionOfGenre(id) !== name) picked.delete(id);
  }
  // The section the current picks belong to (null if none, or a mix left from before this rule).
  function pickedSection() {
    const names = new Set([...picked].map(sectionOfGenre));
    return names.size === 1 ? [...names][0] : null;
  }

  function sections() {
    const out = new Map();
    for (const s of menu.sections || []) out.set(s.name, { name: s.name, blurb: s.blurb, menu: s.menu || "read", groups: [] });
    for (const g of menu.groups) {
      const name = sectionOf(g);
      if (!out.has(name)) out.set(name, { name, blurb: "", menu: "read", groups: [] });
      out.get(name).groups.push(g);
    }
    return [...out.values()].filter((s) => s.groups.length);
  }

  function tileEl(x) {
    const t = document.createElement("button");
    t.className = "tile" + (picked.has(x.id) ? " on" : "");
    const saved = state.offline[x.id] === x.v;
    t.innerHTML = `<span class="check">${ICON.check}</span><div class="tl">${esc(x.label)}</div>` +
      `<div class="tb">${esc(x.blurb)}</div>` +
      `<div class="tm">${x.count.toLocaleString()} · ${fmtMB(x.bytes)}${saved ? ' · <span class="ok">saved</span>' : ""}</div>`;
    t.onclick = () => {
      if (picked.has(x.id)) picked.delete(x.id);
      else { keepOnlySection(sectionOfGenre(x.id)); picked.add(x.id); }
      renderHome();
    };
    return t;
  }

  function allToggle(genres) {
    const b = document.createElement("button");
    const allOn = genres.every((x) => picked.has(x.id));
    b.textContent = allOn ? "Clear" : "All";
    b.onclick = () => {
      if (!allOn) keepOnlySection(sectionOfGenre(genres[0].id));
      for (const x of genres) allOn ? picked.delete(x.id) : picked.add(x.id);
      renderHome();
    };
    return b;
  }

  // Topical readings is one genre, so its bar selects it directly (no second level).
  function topicalBarEl(sec) {
    const x = sec.groups[0].genres[0];
    const on = picked.has(x.id);
    const b = document.createElement("button");
    b.className = "topical-bar" + (on ? " on" : "");
    const saved = state.offline[x.id] === x.v ? ' · <span class="ok">saved</span>' : "";
    b.innerHTML = `<span class="check">${ICON.check}</span><div class="sx"><div class="sn">${esc(x.label)}</div>` +
      `<div class="sb">${esc(topicalSummary() || x.blurb)}</div>` +
      `<div class="sm">${topicalSummary() ? "Born today, anniversaries, the hour, the season" : "A new selection every day"}${saved}</div></div>`;
    b.onclick = () => {
      if (on) picked.delete(x.id);
      else { keepOnlySection(sectionOfGenre(x.id)); picked.add(x.id); }
      renderHome();
    };
    return b;
  }

  function journalCount() {
    try { const n = (JSON.parse(localStorage.getItem("driftleaf.journal")) || []).length; return n ? `${n} ${n === 1 ? "entry" : "entries"}` : "Nothing written yet"; }
    catch { return ""; }
  }

  function openHomeSection(name) {
    openSection = name;
    renderHome();
    scroller.scrollTop = 0;
  }

  function renderHome() {
    if (!menu) return;
    const root = $("#genre-groups");
    root.innerHTML = "";
    const secs = sections();
    const sec = secs.find((s) => s.name === openSection);
    $("#view-home").classList.toggle("in-section", !!sec);

    if (!sec) {
      // Level 1: sections
      openSection = null;
      const lists = { read: document.createElement("div"), view: document.createElement("div") };
      lists.read.className = lists.view.className = "sections";
      let topicalBar = null;
      for (const s of secs) {
        if (s.menu === "topical") { topicalBar = topicalBarEl(s); continue; }
        const list = lists[s.menu] || lists.read;
        const genres = s.groups.flatMap((g) => g.genres);
        const on = genres.filter((x) => picked.has(x.id)).length;
        const count = genres.reduce((a, x) => a + x.count, 0);
        const b = document.createElement("button");
        b.className = "section" + (on ? " on" : "");
        b.innerHTML =
          `<div class="sx"><div class="sn">${esc(s.name)}</div>` +
          `<div class="sb">${esc(s.blurb || genres.map((x) => x.label).join(", "))}</div>` +
          `<div class="sm">${genres.length} ${genres.length === 1 ? "genre" : "genres"} · ${count.toLocaleString()} pieces</div></div>` +
          (on ? `<span class="sc">${on} of ${genres.length}</span>` : "") +
          `<span class="chev">${ICON.chevron}</span>`;
        b.onclick = () => openHomeSection(s.name);
        list.appendChild(b);
      }
      // Listen, Journal and Story prompts live in rest.js; they open as their own screens and
      // Back returns here. They aren't genres, so they don't count toward the download.
      // The menu has three groups: Read (the genre sections above), Listen and Write.
      const group = (title, ...nodes) => {
        const h = document.createElement("h3");
        h.className = "menu-group";
        h.textContent = title;
        root.append(h, ...nodes.filter(Boolean));
      };
      group("Read", lists.read, topicalBar);
      if (lists.view.children.length) group("View", lists.view);
      const tiles = (entries) => {
        const grid = document.createElement("div");
        grid.className = "sections";
        for (const [id, name, blurb, meta] of entries) {
          const b = document.createElement("button");
          b.className = "section extra";
          b.innerHTML = `<div class="sx"><div class="sn">${esc(name)}</div><div class="sb">${esc(blurb)}</div>` +
            `<div class="sm">${esc(meta)}</div></div><span class="chev">${ICON.chevron}</span>`;
          b.onclick = () => { show("rest"); window.DriftleafRest.openPage(id); };
          grid.appendChild(b);
        }
        return grid;
      };
      if (window.DriftleafRest) {
        group("Listen", tiles([["listen", "Recordings", "Poems and short stories read aloud by people (LibriVox volunteers)", "Like, skip, or save for offline"]]));
        group("Write", tiles([
          ["journal", "Journal", "A prompt to write to, kept on this phone", journalCount()],
          ["story", "Story prompts", "A spark for a short story", "Write it in your journal"],
        ]));
      }
    } else {
      // Level 2: one section's genres
      const head = document.createElement("div");
      head.className = "section-head";
      head.innerHTML = `<button class="back">← All sections</button><h2>${esc(sec.name)}</h2>`;
      head.querySelector(".back").onclick = () => openHomeSection(null);
      if (sec.groups.length === 1) head.appendChild(allToggle(sec.groups[0].genres));
      root.appendChild(head);
      const other = [...picked].map(sectionOfGenre).find((n) => n && n !== sec.name);
      if (other) {
        const note = document.createElement("p");
        note.className = "switch-note";
        note.textContent = `${other} is selected. Picking here switches to ${sec.name}.`;
        root.appendChild(note);
      }
      for (const group of sec.groups) {
        const g = document.createElement("div");
        g.className = "group";
        const sub = subOf(group);
        if (sub || sec.groups.length > 1) {
          g.innerHTML = `<h3><span>${esc(sub || group.label)}</span></h3>`;
          g.querySelector("h3").appendChild(allToggle(group.genres));
        }
        const tiles = document.createElement("div");
        tiles.className = "tiles";
        for (const x of group.genres) tiles.appendChild(tileEl(x));
        g.appendChild(tiles);
        root.appendChild(g);
      }
      if (sec.menu === "view") root.appendChild(hdPanel(sec.groups.flatMap((g) => g.genres)));
    }
    let n = 0, bytes = 0;
    for (const id of picked) {
      const x = genreInfo.get(id);
      if (!x) continue;
      n += x.count;
      if (state.offline[id] !== x.v) bytes += x.bytes;
    }
    const psec = pickedSection();
    $("#home-summary").textContent = picked.size
      ? (psec ? `${psec === "Topical" ? "Topical readings" : psec} · ` : "") + `${n.toLocaleString()} pieces` + (bytes ? ` · ${fmtMB(bytes)} to download` : " · all saved offline")
      : "Nothing selected · your likes and history are still here";
    $("#btn-start").disabled = false;
    const same = picked.size === state.genres.length && state.genres.every((g) => picked.has(g));
    const verb = psec === "Art" ? "viewing" : "reading";
    $("#btn-start").textContent = !picked.size ? "Go to your library"
      : same ? `Continue ${verb}` : `Start ${verb}`;
  }

  $("#btn-start").onclick = async () => {
    const btn = $("#btn-start");
    if (!picked.size) {
      // Nothing chosen: clear the deck and open the library.
      if (state.genres.length) { state.genres = []; save(); resetDeck(); }
      show("library");
      return;
    }
    btn.disabled = true;
    btn.textContent = "Loading…";
    const chosen = [...picked].filter((g) => genreInfo.has(g));
    try {
      await Promise.all(chosen.map(loadGenre));
    } catch {
      btn.disabled = false;
      btn.textContent = "Couldn't download. Try again online";
      return;
    }
    const changed = chosen.join() !== state.genres.join();
    state.genres = chosen;
    save();
    for (const g of chosen) for (const it of loaded.get(g)) if (!hay.has(it.id)) indexForSearch(it);
    if (changed || !topEl) resetDeck();
    show("feed");
    renderHome();
    prefetchTexts();
  };

  // =====================================================================
  // Search
  // =====================================================================
  let searchTimer;
  function searchFor(q) {
    $("#search-input").value = q;
    show("search");
  }
  function runSearch() {
    const q = $("#search-input").value.trim().toLowerCase();
    const out = $("#search-results");
    const meta = $("#search-meta");
    out.innerHTML = "";
    if (q.length < 2) { meta.textContent = items.size.toLocaleString() + " pieces available offline"; return; }
    const terms = q.split(/\s+/);
    const hits = [];
    for (const [id, h] of hay) {
      if (!terms.every((t) => h.includes(t))) continue;
      const it = items.get(id);
      const head = (it.t + " " + (it.a || "")).toLowerCase();
      hits.push([terms.every((t) => head.includes(t)) ? 0 : 1, it]);
    }
    hits.sort((a, b) => a[0] - b[0] || (a[1].a || "").localeCompare(b[1].a || "") || a[1].t.localeCompare(b[1].t));
    meta.textContent = hits.length.toLocaleString() + (hits.length === 1 ? " result" : " results") +
      (hits.length > 150 ? " · showing 150" : "");
    const frag = document.createDocumentFragment();
    for (const [, it] of hits.slice(0, 150)) frag.appendChild(rowEl(it, it.type === "quote" ? "" : snippetFor(it, terms)));
    out.appendChild(frag);
  }
  function snippetFor(it, terms) {
    const lines = it.type === "poem" ? it.l : it.x.split("\n\n");
    const hit = terms && lines.find((l) => terms.some((t) => l.toLowerCase().includes(t)));
    return hit || firstLine(it);
  }
  $("#search-input").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 150);
  });

  // =====================================================================
  // Library
  // =====================================================================
  function firstLine(it) {
    if (it.type === "poem") return it.l.find((l) => l.trim()) || "";
    return it.x.split("\n\n").find((p) => !p.startsWith("#")) || "";
  }
  function rowEl(it, snippet) {
    const b = document.createElement("button");
    b.className = "row";
    const badge = state.likes[it.id] ? '<span class="badge like">' + ICON.heart + "</span>"
      : state.dislikes[it.id] ? '<span class="badge nope">' + ICON.x + "</span>" : "";
    const p = state.pos[it.id];
    const sub = it.type === "wiki" ? it.d : it.a;
    b.innerHTML = '<div class="rmain">' +
      `<div class="rk">${esc(kindOf(it))}</div>` +
      `<div class="rt">${esc(it.t)}</div>` +
      (sub ? `<div class="ra">${esc(sub)}</div>` : "") +
      (snippet ? `<div class="rs">${esc(snippet.replace(/^#+ /, "").trim())}</div>` : "") +
      (p && it.type === "story" ? `<div class="rp">${p.pct}% read</div>` : "") +
      "</div>" + badge;
    b.onclick = () => openReader(it);
    return b;
  }

  let seg = "liked";
  function renderLibrary() {
    document.querySelectorAll(".seg").forEach((b) => b.classList.toggle("active", b.dataset.seg === seg));
    const list = $("#library-list");
    const meta = $("#library-meta");
    list.innerHTML = "";
    let ids;
    if (seg === "history") ids = [...seen].reverse();
    else if (seg === "tosend") ids = Object.entries(state.toSend).sort((a, b) => a[1] - b[1]).map(([id]) => id);
    else if (seg === "reading") ids = Object.entries(state.pos).filter(([, p]) => p.pct < 98).sort((a, b) => b[1].at - a[1].at).map(([id]) => id);
    else ids = Object.entries(seg === "liked" ? state.likes : state.dislikes).sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const list2 = ids.map((id) => items.get(id)).filter(Boolean);

    const noun = { liked: "liked", disliked: "disliked", history: "read", reading: "in progress", tosend: "to send" }[seg];
    meta.textContent = list2.length ? list2.length.toLocaleString() + " " + noun : "";
    if (!list2.length) {
      list.innerHTML = '<p class="empty">' + {
        liked: "Tap the heart on anything you love<br>and it will live here.",
        disliked: "Nothing disliked yet.",
        history: "Everything you've read will show up here.",
        reading: "Stories you've started will show up here.",
        tosend: "Tap Share on anything, then <b>Save to send later</b>.<br>It waits here until you send it.",
      }[seg] + "</p>";
      return;
    }
    const frag = document.createDocumentFragment();
    if (seg === "tosend") frag.appendChild(sendBarEl(list2));
    for (const it of list2) frag.appendChild(rowEl(it, it.type === "quote" ? "" : firstLine(it)));
    list.appendChild(frag);
  }
  document.querySelectorAll(".seg").forEach((b) =>
    b.addEventListener("click", () => { seg = b.dataset.seg; renderLibrary(); scroller.scrollTop = 0; })
  );

  // =====================================================================
  // Sharing. A link opens this exact piece in Driftleaf (index.html#read=genre/id),
  // for anyone, with or without the app. Send it now through the phone's share
  // sheet, copy it, or save it to Library > To send and send them together later.
  // =====================================================================
  const shareGenre = (it) => (genreInfo.has(it.og) ? it.og : it.g);
  const shareURL = (it) =>
    new URL(`#read=${encodeURIComponent(shareGenre(it))}/${encodeURIComponent(it.id)}`, new URL(".", location.href)).href;
  function shareText(it) {
    if (it.type === "quote") {
      const q = it.x.replace(/^\[[^\]]*\]\s*/, "");
      return `“${q.length > 220 ? q.slice(0, 217).trimEnd() + "…" : q}” — ${it.a}`;
    }
    if (it.type === "wiki") return it.d ? `${it.t}: ${it.d}` : it.t;
    return it.a ? `${it.t}, by ${it.a}` : it.t;
  }

  let toastTimer;
  function toast(msg) {
    let t = $("#toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    const ta = document.createElement("textarea");  // older iOS
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    return ok;
  }
  // The phone's share sheet when there is one, otherwise the clipboard.
  async function sendOut(data, copyAs) {
    if (navigator.share) {
      try { await navigator.share(data); return "sent"; }
      catch (e) { if (e.name === "AbortError") return "cancelled"; }
    }
    return (await copyText(copyAs)) ? "copied" : "failed";
  }

  function openShare(it) {
    let sheet = $("#share-sheet");
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.id = "share-sheet";
      sheet.className = "sheet";
      sheet.innerHTML = '<div class="sheet-panel" role="dialog" aria-modal="true" aria-label="Share">' +
        '<p class="sheet-title"></p><p class="sheet-sub"></p>' +
        '<button data-s="send"></button><button data-s="copy">Copy link</button><button data-s="later"></button>' +
        '<button data-s="cancel" class="cancel">Cancel</button></div>';
      document.body.appendChild(sheet);
    }
    const close = () => { sheet.classList.remove("open"); setTimeout(() => { sheet.hidden = true; }, 200); };
    const url = shareURL(it), text = shareText(it);
    sheet.querySelector(".sheet-title").textContent = it.type === "quote" ? `Quote by ${it.a}` : it.t;
    sheet.querySelector(".sheet-sub").textContent = kindOf(it);
    const later = !!state.toSend[it.id];
    const b = (k) => sheet.querySelector(`[data-s="${k}"]`);
    b("send").textContent = navigator.share ? "Send…" : "Copy to send";
    b("later").textContent = later ? "Saved to send later ✓ · Remove" : "Save to send later";
    b("later").classList.toggle("on", later);
    b("send").onclick = async () => {
      close();
      const r = await sendOut({ title: it.t, text, url }, `${text}\n${url}`);
      if (r === "copied") toast("Copied. Paste it into a message");
      if (r === "failed") toast("Couldn't share from this browser");
    };
    b("copy").onclick = async () => { close(); toast((await copyText(url)) ? "Link copied" : "Couldn't copy the link"); };
    b("later").onclick = () => {
      if (later) delete state.toSend[it.id];
      else { state.toSend[it.id] = Date.now(); state.where[it.id] = it.g; }
      save();
      close();
      toast(later ? "Removed from To send" : "Saved · Library › To send");
      if (current === "library") renderLibrary();
    };
    b("cancel").onclick = close;
    sheet.onclick = (e) => { if (e.target === sheet) close(); };
    sheet.hidden = false;
    requestAnimationFrame(() => sheet.classList.add("open"));
  }

  // Library > To send: send everything in one message, or clear the list.
  function sendBarEl(list) {
    const bar = document.createElement("div");
    bar.className = "send-bar";
    bar.innerHTML = `<button class="btn" data-a="send">${ICON.share} Send all ${list.length}</button><button class="back" data-a="clear">Clear list</button>`;
    bar.querySelector('[data-a="send"]').onclick = async () => {
      const text = list.map((it) => `${shareText(it)}\n${shareURL(it)}`).join("\n\n");
      const r = await sendOut({ title: "From Driftleaf", text }, text);
      if (r === "sent" && confirm("Sent. Clear the To send list?")) { state.toSend = {}; save(); renderLibrary(); }
      if (r === "copied") toast("Copied all the links. Paste them into a message");
      if (r === "failed") toast("Couldn't share from this browser");
    };
    bar.querySelector('[data-a="clear"]').onclick = () => {
      if (!confirm(`Remove all ${list.length} from To send?`)) return;
      state.toSend = {}; save(); renderLibrary();
    };
    return bar;
  }

  // Opening a shared link: load that genre (if needed) and open the piece.
  async function openSharedLink() {
    const m = location.hash.match(/^#read=([^/]+)\/(.+)$/);
    if (!m) return;
    history.replaceState(null, "", location.pathname + location.search);
    const gid = decodeURIComponent(m[1]), id = decodeURIComponent(m[2]);
    if (!genreInfo.has(gid)) { toast("That link is from a newer or older Driftleaf"); return; }
    try { await loadGenre(gid); } catch { toast("Couldn't open the link. Try again online"); return; }
    const it = items.get(id);
    if (!it) { toast("Couldn't find that piece"); return; }
    if (!hay.has(it.id)) indexForSearch(it);
    await openReader(it);
    const note = document.createElement("p");
    note.className = "shared-note";
    note.textContent = "Shared with you from Driftleaf";
    $("#reader").prepend(note);
  }
  addEventListener("hashchange", () => { if (menu) openSharedLink(); });

  // =====================================================================
  // Reader
  // =====================================================================
  let returnTo = "feed";
  let readingId = null;

  function applyFont() { $("#reader").style.setProperty("--read-size", state.font + "px"); }
  function setFont(n) {
    const keep = readingId && state.pos[readingId]?.i;
    state.font = n;
    applyFont();
    save();
    if (readingId && state.paged) layoutPages(keep || 0);
  }
  $("#font-down").onclick = () => setFont(Math.max(14, state.font - 1));
  $("#font-up").onclick = () => setFont(Math.min(26, state.font + 1));

  // ---------------------------------------------------------------------
  // Paged mode: the book is laid out in CSS columns exactly one screen wide,
  // and turning a page moves the (overflow-hidden) book sideways by one
  // column. Positions are stored by paragraph, not page number, so a font
  // change, rotation or a different phone just re-finds the paragraph.
  // ---------------------------------------------------------------------
  const GAP = 40;
  const pager = { book: null, paras: [], page: 0, pages: 1, step: 1 };

  function layoutPages(keepI) {
    const r = $("#reader");
    const book = $("#reader .book");
    r.classList.toggle("paged", !!(book && state.paged));
    $("#page-mode").hidden = !book;
    $("#page-mode").textContent = state.paged ? "Scroll" : "Pages";
    $("#page-no").textContent = "";
    if (!book) return;
    pager.book = book;
    pager.paras = [...book.querySelectorAll("[data-i]")];
    if (!state.paged) {
      book.style.height = book.style.columnWidth = book.style.columnGap = "";
      book.scrollLeft = 0;
      return;
    }
    scroller.scrollTop = 0;
    const top = book.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const w = book.clientWidth;
    book.style.height = Math.floor(scroller.clientHeight - top - 20) + "px";
    book.style.columnWidth = w + "px";
    book.style.columnGap = GAP + "px";
    pager.step = w + GAP;
    pager.pages = Math.max(1, Math.round((book.scrollWidth + GAP) / pager.step));
    goPage(pageOfPara(keepI), false); // re-laying out must not move the saved spot
  }

  function pageOfPara(i) {
    const el = pager.book.querySelector(`[data-i="${i}"]`);
    if (!i || !el) return 0;
    const rect = el.getClientRects()[0];
    if (!rect) return 0;
    const left = rect.left - pager.book.getBoundingClientRect().left + pager.book.scrollLeft;
    return Math.floor((left + 2) / pager.step);
  }

  // First paragraph that is (at least partly) on the current page. Paragraphs
  // are in reading order, so binary-search for the first one ending past the
  // left edge of the visible column.
  function firstParaOnPage() {
    const els = pager.paras;
    const edge = pager.book.getBoundingClientRect().left + 1;
    let lo = 0, hi = els.length - 1, ans = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      const rs = els[m].getClientRects();
      const last = rs[rs.length - 1];
      if (last && last.right > edge) { ans = m; hi = m - 1; } else lo = m + 1;
    }
    return ans < 0 ? 0 : +els[ans].dataset.i;
  }

  function goPage(n, record = true) {
    const { book } = pager;
    pager.page = Math.max(0, Math.min(pager.pages - 1, n));
    book.scrollLeft = pager.page * pager.step;
    $("#page-no").textContent = `${pager.page + 1} / ${pager.pages}`;
    const pct = pager.pages > 1 ? Math.round((100 * pager.page) / (pager.pages - 1)) : 100;
    $("#read-progress div").style.width = pct + "%";
    if (!readingId || !record) return;
    const i = pager.page === 0 ? 0 : firstParaOnPage();
    state.pos[readingId] = { i, pct, at: Date.now() };
    save();
  }

  function turn(d) {
    if (!(current === "reader" && readingId && state.paged)) return;
    if (pager.page + d < 0 || pager.page + d >= pager.pages) return;
    goPage(pager.page + d);
    pager.book.classList.remove("turn-fwd", "turn-back");
    void pager.book.offsetWidth;
    pager.book.classList.add(d > 0 ? "turn-fwd" : "turn-back");
  }

  // Tap the left third to go back, anywhere else to go forward; or swipe.
  let swiped = false, touch = null;
  $("#reader").addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY };
  }, { passive: true });
  $("#reader").addEventListener("touchend", (e) => {
    if (!touch || !state.paged || !readingId) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      swiped = true;
      setTimeout(() => (swiped = false), 400);
      turn(dx < 0 ? 1 : -1);
    }
  }, { passive: true });
  $("#reader").addEventListener("click", (e) => {
    if (!state.paged || !readingId || swiped) return;
    if (e.target.closest("button, a")) return;
    if (String(getSelection() || "").length) return; // long-press text selection
    const box = scroller.getBoundingClientRect();
    turn(e.clientX - box.left < box.width / 3 ? -1 : 1);
  });
  document.addEventListener("keydown", (e) => {
    if (current !== "reader" || !readingId || !state.paged) return;
    if (["ArrowRight", " ", "PageDown"].includes(e.key)) turn(1);
    else if (["ArrowLeft", "PageUp"].includes(e.key)) turn(-1);
    else return;
    e.preventDefault();
  });

  $("#page-mode").onclick = () => {
    const keep = state.pos[readingId]?.i || 0;
    state.paged = !state.paged;
    save();
    layoutPages(keep);
    if (!state.paged) {
      const target = pager.book?.querySelector(`[data-i="${keep}"]`);
      scroller.scrollTop = keep && target ? target.offsetTop - 12 : 0;
      trackReading();
    }
  };

  let resizeTimer;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (current === "reader" && readingId && state.paged) layoutPages(state.pos[readingId]?.i || 0);
    }, 200);
  });

  let revealPlot = false;  // true only when the reader was opened with "Read the plot"
  const trail = [];        // cards you followed links from, newest last
  let readerItem = null;
  // how: "link" (followed a See also link), "back" (walking the trail back), or undefined (fresh open)
  async function openReader(it, how) {
    if (current !== "reader") returnTo = current;
    if (how === "link" && current === "reader" && readerItem) trail.push(readerItem);
    else if (!how || current !== "reader") trail.length = 0;
    readerItem = it;
    revealPlot = how === "more";
    const prev = trail[trail.length - 1];
    $("#reader-back").textContent = prev ? `← ${prev.t.length > 28 ? prev.t.slice(0, 27) + "…" : prev.t}` : "← Back";
    readingId = null;
    const r = $("#reader");
    r.innerHTML = "";
    applyFont();
    show("reader");
    scroller.scrollTop = 0;

    if (it.type !== "story") {
      r.appendChild(cardEl(it, "reader"));
      layoutPages(0); // clears paged mode / page number
      return;
    }

    r.innerHTML = '<p class="empty">Opening…</p>';
    let text;
    try {
      text = (await (await cachedFetch(textURL(it))).text()).replace(/\r\n?/g, "\n");
    } catch {
      r.innerHTML = '<p class="empty">This one hasn\'t been saved for offline yet.<br>Open the app online for a minute so it can finish downloading.</p>';
      return;
    }
    const el = document.createElement("article");
    el.className = "book";
    el.innerHTML =
      '<header class="book-head">' +
        `<p class="kind">${esc(kindOf(it))}</p>` +
        `<h2>${esc(it.t)}</h2>` +
        `<p class="author"><a class="author-link" href="#">${esc(it.a)}</a></p>` +
        `<p class="meta">${metaLine(it)}</p>` +
      "</header>" +
      `<div class="prose">${proseHTML(text, true)}</div>` +
      `<footer class="book-end"><p>The end.</p>${reactionButtonsHTML()}${seeAlsoHTML(it)}</footer>`;
    el.querySelector(".author-link").onclick = (e) => { e.preventDefault(); searchFor(it.a); };
    wireReactions(el, it);
    wireSeeAlso(el);
    r.innerHTML = "";
    r.appendChild(el);

    state.where[it.id] = it.g;
    const p = state.pos[it.id];
    readingId = it.id;
    $("#read-progress").hidden = false;
    layoutPages(p?.i || 0);
    if (state.paged) return;
    if (p && p.i > 0) {
      const target = el.querySelector(`[data-i="${p.i}"]`);
      if (target) scroller.scrollTop = target.offsetTop - 12;
    }
    trackReading();
  }

  // Remember the first visible paragraph so the story reopens where you left off.
  let trackTimer;
  function trackReading() {
    if (current !== "reader" || !readingId || state.paged) return;
    const el = $("#reader .book");
    if (!el) return;
    const max = scroller.scrollHeight - scroller.clientHeight;
    const pct = max > 0 ? Math.min(100, Math.round((100 * scroller.scrollTop) / max)) : 100;
    $("#read-progress div").style.width = pct + "%";

    const top = scroller.getBoundingClientRect().top + 4;
    const x = scroller.getBoundingClientRect().left + scroller.clientWidth / 2;
    let node = document.elementFromPoint(x, top + 20);
    while (node && node !== el && !node.dataset?.i) node = node.parentElement;
    const i = node && node.dataset?.i ? +node.dataset.i : 0;
    const prev = state.pos[readingId];
    if (!prev || prev.i !== i || prev.pct !== pct) {
      state.pos[readingId] = { i, pct, at: Date.now() };
      save();
    }
  }
  scroller.addEventListener("scroll", () => {
    if (current !== "reader" || !readingId || state.paged) return;
    clearTimeout(trackTimer);
    trackTimer = setTimeout(trackReading, 250);
  }, { passive: true });

  $("#reader-back").onclick = () => {
    if (trail.length) openReader(trail.pop(), "back");
    else { readerItem = null; show(returnTo); }
  };
  $("#btn-about").onclick = () => show("about");
  $("#btn-downloads").onclick = () => show("downloads");
  $("#btn-library").onclick = () => show("library");
  $("#downloads-back").onclick = () => show("home");
  $("#btn-pick-none").onclick = () => { picked.clear(); renderHome(); };
  $("#about-back").onclick = () => show("home");

  // =====================================================================
  // Art: high-resolution versions and the zoom viewer
  // =====================================================================
  // Card images ship with the genre. Sharp 1,600 px copies (~250 KB) are hosted with the app
  // (data/art-hd/) and saved only for genres where you tap "Save high resolution".
  state.hd ||= {};        // gid -> true (wanted)
  state.hdDone ||= {};    // gid -> version fully saved
  const HD_MB = 0.25;
  const hdURL = (it) => new URL(`data/${it.hd}`, location.href).href;   // absolute, to match cache keys
  const hdRunning = new Map();   // gid -> progress 0..1

  async function saveHD(gid) {
    if (!hasCache || hdRunning.has(gid)) return;
    hdRunning.set(gid, 0);
    renderHDPanel();
    try {
      await loadGenre(gid);
      const list = (loaded.get(gid) || []).filter((it) => it.hd), c = await caches.open(DATA_CACHE), queue = [...list];
      let done = 0;
      const worker = async () => {
        while (queue.length && state.hd[gid]) {
          const it = queue.shift();
          // The card picture too, so the genre works offline without being picked for reading.
          for (const url of [hdURL(it), new URL(`data/${it.img}`, location.href).href]) {
            if (!(await caches.match(url))) {
              try { const r = await fetch(url); if (r.ok) await c.put(url, r); } catch {}
            }
          }
          hdRunning.set(gid, ++done / list.length);
          renderHDPanel();
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      const missing = (await Promise.all(list.map((it) => caches.match(hdURL(it))))).filter((x) => !x).length;
      if (state.hd[gid] && !missing) { state.hdDone[gid] = genreInfo.get(gid)?.v; save(); }
    } finally {
      hdRunning.delete(gid);
      renderHDPanel();
    }
  }
  async function removeHD(gid) {
    state.hd[gid] = false; delete state.hdDone[gid]; save();
    const c = await caches.open(DATA_CACHE);
    await loadGenre(gid).catch(() => {});
    await Promise.all((loaded.get(gid) || []).filter((it) => it.hd).map((it) => c.delete(hdURL(it))));
    renderHDPanel();
  }
  let hdGenres = [];
  function hdPanel(genres) {
    hdGenres = genres;
    const box = document.createElement("div");
    box.className = "hd-box";
    box.id = "hd-box";
    setTimeout(renderHDPanel);
    return box;
  }
  function renderHDPanel() {
    const box = $("#hd-box");
    if (!box) return;
    box.innerHTML = `<h3>High resolution for zooming</h3>
      <p>Picking a genre saves card-sized pictures. Save the sharp versions too to zoom into brushstrokes with no signal.</p>` + hdGenres.map((x) => {
        const run = hdRunning.get(x.id), done = state.hdDone[x.id] === x.v;
        const mb = x.hdBytes ? x.hdBytes / 1e6 : x.count * HD_MB;
        const label = run !== undefined ? `Saving ${Math.round(run * 100)}%` : done ? "Saved ✓ · Remove" : state.hd[x.id] ? "Resume" : `Save · ${Math.round(mb)} MB`;
        return `<div class="hd-row"><span>${esc(x.label)}</span><button data-hd="${x.id}" class="${done ? "hd-saved" : ""}"${run !== undefined ? " disabled" : ""}>${label}</button></div>`;
      }).join("");
    box.querySelectorAll("[data-hd]").forEach((b) => {
      b.onclick = () => {
        const gid = b.dataset.hd;
        if (state.hdDone[gid] === genreInfo.get(gid)?.v) {
          if (confirm(`Remove the high-resolution ${genreInfo.get(gid).label} pictures? The card pictures stay.`)) removeHD(gid);
          return;
        }
        state.hd[gid] = true;
        save();
        renderHome();
        saveHD(gid);
      };
    });
  }

  // Full-screen viewer: pinch / drag / double-tap / wheel to zoom.
  async function openZoom(it) {
    let src = `data/${it.img}`, note = "";
    const hit = it.hd && hasCache && (await caches.match(hdURL(it)));
    if (hit) src = URL.createObjectURL(await hit.blob());
    else if (it.hd && navigator.onLine !== false) src = hdURL(it);
    else if (it.hd) note = "Card-size picture. Save high resolution for this genre (Art menu) to zoom in offline.";
    const z = document.createElement("div");
    z.id = "zoom";
    z.innerHTML = `<div class="z-stage"><img alt="${esc(it.alt || it.t)}"></div>
      <button class="z-close" aria-label="Close">✕</button>
      <div class="z-cap"><b>${esc(it.t)}</b> · ${esc(it.a)}${it.dt ? ", " + esc(it.dt) : ""}${note ? `<br><span>${esc(note)}</span>` : ""}</div>`;
    document.body.appendChild(z);
    const stage = z.querySelector(".z-stage"), img = z.querySelector("img");
    const close = () => { if (src.startsWith("blob:")) URL.revokeObjectURL(src); z.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    z.querySelector(".z-close").onclick = close;
    // geometry: the picture is fitted to the stage, then transformed
    let vw = 0, vh = 0, fw = 0, fh = 0, s = 1, tx = 0, ty = 0;
    const layout = () => {
      vw = stage.clientWidth; vh = stage.clientHeight;
      const k = Math.min(vw / it.w, vh / it.h);
      fw = it.w * k; fh = it.h * k;
      img.style.width = fw + "px"; img.style.height = fh + "px";
      clamp(); apply();
    };
    const clamp = () => {
      s = Math.min(8, Math.max(1, s));
      const w = fw * s, h = fh * s;
      tx = w <= vw ? (vw - w) / 2 : Math.min(0, Math.max(vw - w, tx));
      ty = h <= vh ? (vh - h) / 2 : Math.min(0, Math.max(vh - h, ty));
    };
    const apply = () => { img.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`; };
    const zoomAt = (px, py, ns) => {
      const r = stage.getBoundingClientRect(), x = px - r.left, y = py - r.top;
      ns = Math.min(8, Math.max(1, ns));
      tx = x - (x - tx) * (ns / s); ty = y - (y - ty) * (ns / s); s = ns;
      clamp(); apply();
    };
    img.onload = layout;
    img.src = src;
    addEventListener("resize", layout);
    setTimeout(layout);
    const pts = new Map();
    let pinch = null, lastTap = 0, moved = false;
    stage.onpointerdown = (e) => {
      stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = false;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s };
      }
    };
    stage.onpointermove = (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d);
      } else if (pts.size === 1) { tx += dx; ty += dy; clamp(); apply(); }
    };
    stage.onpointerup = stage.onpointercancel = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (e.type === "pointerup" && !moved && pts.size === 0) {
        const now = Date.now();
        if (now - lastTap < 320) { zoomAt(e.clientX, e.clientY, s > 1.5 ? 1 : 2.5); lastTap = 0; } else lastTap = now;
      }
    };
    stage.onwheel = (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, s * Math.exp(-e.deltaY / 300)); };
  }

  // =====================================================================
  // Downloads: list what's saved on this device; delete a genre
  // =====================================================================
  // Content may also sit in the cache from before the Bloomscroll -> Driftleaf rename.
  const DATA_CACHES = [DATA_CACHE, "bloomscroll-data"];
  const appBase = new URL(".", location.href).pathname;          // "/" locally, "/driftleaf/" on Pages
  const relPath = (p) => (p.startsWith(appBase) ? p.slice(appBase.length) : p.replace(/^\//, ""));

  async function cacheEntries() {
    const out = [];
    for (const name of DATA_CACHES) {
      if (!(await caches.has(name))) continue;
      const c = await caches.open(name);
      for (const req of await c.keys()) out.push({ c, req, path: relPath(new URL(req.url).pathname) });
    }
    return out;
  }

  // Items of a downloaded genre, from memory or from its cached file (any version).
  async function genreItems(gid, entries) {
    if (loaded.has(gid)) return loaded.get(gid);
    const e = entries.find((x) => x.path === `data/${gid}.json`);
    if (!e) return [];
    try {
      const doc = await (await e.c.match(e.req)).json();
      return doc.items.map((it) => ({ ...it, type: it.type || doc.type, g: gid }));
    } catch { return []; }
  }

  async function downloadedGenres(entries) {
    const paths = new Set(entries.map((e) => e.path));
    const out = [];
    for (const [gid, info] of genreInfo) {
      if (!paths.has(`data/${gid}.json`)) continue;
      let pct = 100;
      if (info.assets) {
        const urls = needed(gid, await genreItems(gid, entries)).map(assetURL).filter(Boolean);
        pct = urls.length ? Math.floor((100 * urls.filter((u) => paths.has(u)).length) / urls.length) : 100;
      }
      let hd = 0;
      if (info.type === "art") {
        const urls = new Set(entries.map((e) => e.req.url));
        hd = (await genreItems(gid, entries)).filter((it) => it.hd && urls.has(hdURL(it))).length;
      }
      out.push({ gid, info, pct, hd, bytes: Math.max(1, Math.round((info.bytes * pct) / 100)) + hd * HD_MB * 1e6 });
    }
    return out;
  }

  async function renderDownloads() {
    const list = $("#dl-list");
    if (!hasCache) {
      list.innerHTML = '<p class="empty">This browser can\'t save genres for offline use.</p>';
      return;
    }
    list.innerHTML = '<p class="empty">Checking…</p>';
    const entries = await cacheEntries();
    const rows = await downloadedGenres(entries);
    const total = rows.reduce((a, r) => a + r.bytes, 0);
    let usage = "";
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.usage) usage = ` (${fmtMB(est.usage)} including the app itself)`;
    } catch {}
    $("#dl-usage").textContent = rows.length
      ? `${rows.length} ${rows.length === 1 ? "genre" : "genres"} saved · about ${fmtMB(total)}${usage}`
      : "Nothing downloaded yet. Pick genres on the home screen to save them for offline reading.";
    list.innerHTML = "";
    const sectionName = new Map();
    for (const g of menu.groups) for (const x of g.genres) sectionName.set(x.id, sectionOf(g));
    for (const r of rows) {
      const saved = r.pct >= 100 && state.offline[r.gid] === r.info.v;
      const status = saved ? "Saved for offline" : r.info.assets ? `Partly saved · ${r.pct}%` : "Saved for offline";
      const hdNote = r.hd ? ` · high resolution ${r.hd}/${r.info.hdCount || r.info.count}` : "";
      const row = document.createElement("div");
      row.className = "dl-row";
      row.innerHTML =
        `<div class="dx"><div class="dk">${esc(sectionName.get(r.gid) || "")}</div>` +
        `<div class="dn">${esc(r.info.label)}</div>` +
        `<div class="dm">${fmtMB(r.bytes)} · ${status}${hdNote}${state.genres.includes(r.gid) ? ' · <span class="ok">reading</span>' : ""}</div></div>` +
        `<button class="dl-del">Delete</button>`;
      row.querySelector(".dl-del").onclick = async () => {
        const note = state.genres.includes(r.gid) ? " It will also be removed from your reading selection." : "";
        if (!confirm(`Delete ${r.info.label} (${fmtMB(r.bytes)}) from this device?${note}`)) return;
        row.classList.add("busy");
        row.querySelector(".dl-del").textContent = "Deleting…";
        await deleteGenre(r.gid, entries, rows.map((x) => x.gid));
        renderDownloads();
      };
      list.appendChild(row);
    }
  }

  async function deleteGenre(gid, entries, downloaded) {
    // Files still needed by another downloaded genre (shared photos / cards) stay.
    const keep = new Set();
    for (const other of downloaded) {
      if (other === gid) continue;
      for (const it of await genreItems(other, entries)) {
        const u = assetURL(it);
        if (u) keep.add(u);
      }
    }
    const its = await genreItems(gid, entries);
    const mine = new Set([`data/${gid}.json`, ...its.map(assetURL).filter(Boolean)]);
    const hdUrls = new Set(its.filter((it) => it.hd).map(hdURL));
    await Promise.all(entries.filter((e) => (mine.has(e.path) && !keep.has(e.path)) || hdUrls.has(e.req.url)).map((e) => e.c.delete(e.req)));
    state.hd[gid] = false; delete state.hdDone[gid];

    // Out of the selection, and don't let boot() quietly fetch it back for old favourites.
    delete state.offline[gid];
    state.genres = state.genres.filter((g) => g !== gid);
    picked.delete(gid);
    for (const [id, g] of Object.entries(state.where)) if (g === gid) delete state.where[id];
    save();

    for (const it of loaded.get(gid) || []) { items.delete(it.id); hay.delete(it.id); }
    if (gid === TOPICAL) topicalTags.clear();
    loaded.delete(gid);
    loading.delete(gid);
    for (const list of loaded.values()) for (const it of list) items.set(it.id, it);  // ids shared with other genres
    if (topEl && !items.has(topEl.dataset.id)) resetDeck();
    else updateProgress();
  }

  // =====================================================================
  // Navigation
  // =====================================================================
  let current = "home";
  const scrollPos = {};
  function show(view) {
    if (current !== "reader") scrollPos[current] = scroller.scrollTop;
    current = view;
    document.body.className = "on-" + view;
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
    $("#read-progress").hidden = view !== "reader" || !readingId;
    if (view !== "reader") readingId = null;
    if (view === "home") { picked.clear(); state.genres.forEach((g) => picked.add(g)); openSection = null; renderHome(); }
    if (view === "library") renderLibrary();
    if (view === "downloads") renderDownloads();
    if (view === "rest") window.DriftleafRest?.open();
    if (view === "play") window.DriftleafPlay?.open();
    if (view === "search") runSearch();
    if (view === "feed" && !state.genres.length && !stage.querySelector(".deck-done")) resetDeck();
    if (view === "feed" && state.current != null) {
      const id = state.current;
      if (seen.has(id) || state.dislikes[id]) { leave(topEl, "to-above"); dealNext("from-back"); }
      else if (topEl?.dataset.id === id) {
        // refresh "Continue · 34%" on the top card
        const kr = topEl.querySelector(".keep-reading");
        if (kr) kr.innerHTML = `${readMoreLabel(items.get(id))} ${ICON.arrow}`;
      }
    }
    if (view !== "reader") scroller.scrollTop = scrollPos[view] || 0;
  }
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      if (t.dataset.view === current) scroller.scrollTo({ top: 0, behavior: "smooth" });
      else show(t.dataset.view);
    })
  );
  $("#brand").onclick = () => show(REALMS ? "realms" : "home");
  $("#btn-genres").onclick = () => show("home");

  // =====================================================================
  // Boot
  // =====================================================================
  // ---------------------------------------------------------------------
  // Realms: Mind (everything above) / Body / Rest / Play. Rest lives in rest.js
  // and borrows Mind's downloaded poems and stories through window.Driftleaf.
  // ---------------------------------------------------------------------
  // Mind / Body / Rest / Play. Off for now: the app is Mind only. rest.js and play.js stay in
  // the repo but aren't loaded or cached. To bring them back: set this to true, add their
  // <script> tags to index.html and their files to SHELL in sw.js, and restore their About
  // credits (saved in extras/about-rest-play.html).
  const REALMS = false;
  let markReady;
  const ready = new Promise((r) => (markReady = r));
  window.Driftleaf = {
    show,
    genreLabel: (gid) => genreInfo.get(gid)?.label,
    async readables() {
      await ready;
      const byGenre = {};
      for (const it of items.values()) if (it.type === "poem" || it.type === "story") (byGenre[it.g] ||= []).push(it);
      const liked = Object.keys(state.likes).map((id) => items.get(id)).filter((it) => it && it.type === "poem");
      return { byGenre, liked };
    },
    // Listen (rest.js) shares likes / dislikes with Mind
    reaction: (id) => (state.likes[id] ? "like" : state.dislikes[id] ? "dislike" : null),
    react: (id, g, kind) => setReaction({ id, g }, kind),
    likedIds: () => Object.keys(state.likes),
    item: (id) => items.get(id) || null,
    async storyText(it) {
      const res = await cachedFetch(textURL(it));
      if (!res.ok) throw new Error("HTTP " + res.status);
      return (await res.text()).replace(/\r\n?/g, "\n");
    },
  };
  document.querySelectorAll("[data-realm]").forEach((b) => { b.onclick = () => show(b.dataset.realm); });
  $("#home-realms").onclick = () => show("realms");
  $("#home-realms").hidden = !REALMS;

  async function boot() {
    save(); // persist any migration
    show(REALMS ? "realms" : "home");
    try {
      await loadMenu();
    } catch {
      $("#genre-groups").innerHTML = '<p class="empty">Couldn\'t reach the library.<br>Open the app once while online.</p>';
      markReady();
      return;
    }
    renderHome();
    await openSharedLink();
    // Load everything you've chosen or touched before (in the background), so
    // Continue is instant and Library / search can find old favourites.
    const want = new Set([...state.genres, ...Object.values(state.where)]);
    await Promise.all([...want].filter((g) => genreInfo.has(g)).map((g) => loadGenre(g).catch(() => {})));
    for (const it of items.values()) if (!hay.has(it.id)) indexForSearch(it);
    renderHome();
    markReady();
  }
  boot();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
})();
