/* Bloomscroll — offline public-domain reading feed (poetry v1). */
(() => {
  "use strict";

  // ---------- persisted state ----------
  const KEY = "bloomscroll.v1";
  const state = load() || { likes: {}, dislikes: {}, seen: [] };
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  }
  const seen = new Set(state.seen);

  let poems = [];          // [{id,t,a,l}]
  let hay = [];            // lowercased search text per poem
  let byId = new Map();

  const $ = (s) => document.querySelector(s);
  const feedEl = $("#feed");

  // ---------- recommendation ----------
  // Each author gets a score from your likes/dislikes; poems by authors you
  // like are drawn more often, disliked authors less. 25% of picks are pure
  // random so the feed keeps exploring.
  function authorScores() {
    const s = new Map();
    for (const id in state.likes) bump(id, 1);
    for (const id in state.dislikes) bump(id, -0.7);
    function bump(id, v) {
      const p = byId.get(+id);
      if (p) s.set(p.a, (s.get(p.a) || 0) + v);
    }
    return s;
  }

  function nextPoem() {
    const pool = poems.filter((p) => !seen.has(p.id) && !state.dislikes[p.id]);
    if (!pool.length) return null;
    if (Math.random() < 0.25) return pool[(Math.random() * pool.length) | 0];

    const scores = authorScores();
    const sample = [];
    for (let i = 0; i < 40; i++) sample.push(pool[(Math.random() * pool.length) | 0]);
    const w = sample.map((p) => Math.exp(Math.max(-3, Math.min(3, scores.get(p.a) || 0))));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < sample.length; i++) if ((r -= w[i]) <= 0) return sample[i];
    return sample[sample.length - 1];
  }

  function markSeen(id) {
    seen.add(id);
    state.seen = [...seen];
    save();
  }

  // ---------- rendering ----------
  const ICON = {
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M7 4v10M7 14l-3-.5V5h3M7 14l4 6.5c1.2 0 2-1 1.8-2.2L12 14h6.2c1.2 0 2-1.1 1.8-2.2l-1.3-6.3A2 2 0 0 0 16.7 4H7"/></svg>',
  };

  function esc(s) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  function poemHTML(lines) {
    const stanzas = [[]];
    for (const l of lines) {
      if (l.trim() === "") { if (stanzas[stanzas.length - 1].length) stanzas.push([]); }
      else stanzas[stanzas.length - 1].push(l);
    }
    return stanzas
      .filter((s) => s.length)
      .map((s) => '<div class="stanza">' + s.map((l) => '<span class="ln">' + esc(l) + "</span>").join("") + "</div>")
      .join("");
  }

  function cardEl(p, { inFeed }) {
    const el = document.createElement("article");
    el.className = "card";
    el.dataset.id = p.id;
    el.innerHTML =
      '<p class="kind">Poem</p>' +
      "<h2>" + esc(p.t) + "</h2>" +
      '<p class="author"><a class="author-link" href="#">' + esc(p.a) + "</a></p>" +
      '<div class="poem">' + poemHTML(p.l) + "</div>" +
      '<div class="actions">' +
      (inFeed ? '<button class="act dislike" aria-label="Show less like this">' + ICON.down + "<span>Less</span></button>" : "") +
      '<button class="act like" aria-label="Like">' + ICON.heart + "<span>Like</span></button>" +
      "</div>";

    const likeBtn = el.querySelector(".like");
    const sync = () => likeBtn.classList.toggle("on", !!state.likes[p.id]);
    sync();
    likeBtn.onclick = () => {
      if (state.likes[p.id]) delete state.likes[p.id];
      else { state.likes[p.id] = Date.now(); delete state.dislikes[p.id]; }
      save(); sync();
    };

    const dis = el.querySelector(".dislike");
    if (dis) dis.onclick = () => {
      state.dislikes[p.id] = Date.now();
      delete state.likes[p.id];
      save();
      el.classList.add("leaving");
      setTimeout(() => (el.style.display = "none"), 250);
      toast("Fewer like this", "Undo", () => {
        delete state.dislikes[p.id]; save();
        el.style.display = ""; el.classList.remove("leaving");
      });
    };

    el.querySelector(".author-link").onclick = (e) => {
      e.preventDefault();
      $("#search-input").value = p.a;
      show("search");
      runSearch();
    };
    return el;
  }

  // ---------- feed ----------
  function appendToFeed(n) {
    for (let i = 0; i < n; i++) {
      let p = nextPoem();
      if (!p) {
        // Read everything: start over (keeping dislikes out).
        if (seen.size === 0) { $("#feed-end").hidden = false; return; }
        seen.clear(); state.seen = []; save();
        p = nextPoem();
        if (!p) { $("#feed-end").hidden = false; return; }
      }
      markSeen(p.id);
      feedEl.appendChild(cardEl(p, { inFeed: true }));
    }
  }

  function startFeed() {
    appendToFeed(4);
    new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting && current === "feed") appendToFeed(4); },
      { rootMargin: "1500px 0px" }
    ).observe($("#feed-sentinel"));
  }

  // ---------- search ----------
  let searchTimer;
  function runSearch() {
    const q = $("#search-input").value.trim().toLowerCase();
    const out = $("#search-results");
    const meta = $("#search-meta");
    out.innerHTML = "";
    if (q.length < 2) { meta.textContent = poems.length.toLocaleString() + " poems available offline"; return; }

    const terms = q.split(/\s+/);
    const hits = [];
    for (let i = 0; i < poems.length; i++) {
      if (!terms.every((t) => hay[i].includes(t))) continue;
      const p = poems[i];
      const head = (p.t + " " + p.a).toLowerCase();
      const rank = terms.every((t) => head.includes(t)) ? 0 : 1;
      hits.push([rank, p]);
    }
    hits.sort((a, b) => a[0] - b[0] || a[1].a.localeCompare(b[1].a) || a[1].t.localeCompare(b[1].t));
    meta.textContent = hits.length.toLocaleString() + (hits.length === 1 ? " result" : " results") + (hits.length > 150 ? " · showing 150" : "");
    const frag = document.createDocumentFragment();
    for (const [, p] of hits.slice(0, 150)) {
      const line = p.l.find((l) => terms.some((t) => l.toLowerCase().includes(t))) || p.l.find((l) => l.trim()) || "";
      frag.appendChild(rowEl(p, line));
    }
    out.appendChild(frag);
  }

  function rowEl(p, snippet) {
    const b = document.createElement("button");
    b.className = "row";
    b.innerHTML = '<div class="rt">' + esc(p.t) + '</div><div class="ra">' + esc(p.a) + "</div>" +
      (snippet ? '<div class="rs">' + esc(snippet.trim()) + "</div>" : "");
    b.onclick = () => openReader(p);
    return b;
  }

  // ---------- liked ----------
  function renderLiked() {
    const ids = Object.entries(state.likes).sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(+id)).filter(Boolean);
    const list = $("#liked-list");
    list.innerHTML = "";
    $("#liked-meta").textContent = ids.length ? ids.length + " liked" : "";
    if (!ids.length) {
      list.innerHTML = '<p class="empty">Tap the heart on anything you love<br>and it will live here.</p>';
      return;
    }
    for (const p of ids) list.appendChild(rowEl(p, p.l.find((l) => l.trim())));
  }

  // ---------- reader ----------
  let returnTo = "feed";
  const scrollPos = {};
  function openReader(p) {
    returnTo = current;
    const r = $("#reader");
    r.innerHTML = "";
    r.appendChild(cardEl(p, { inFeed: false }));
    show("reader");
    window.scrollTo(0, 0);
  }
  $("#reader-back").onclick = () => show(returnTo);

  // ---------- navigation ----------
  let current = "feed";
  function show(view) {
    scrollPos[current] = window.scrollY;
    current = view;
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
    if (view === "liked") renderLiked();
    if (view === "search" && !$("#search-input").value) runSearch();
    if (view !== "reader") window.scrollTo(0, scrollPos[view] || 0);
  }
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      if (t.dataset.view === current) window.scrollTo({ top: 0, behavior: "smooth" });
      else show(t.dataset.view);
    })
  );
  $("#search-input").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 150);
  });

  // ---------- toast ----------
  let toastTimer;
  function toast(msg, actionLabel, action) {
    const t = $("#toast");
    t.innerHTML = "<span>" + esc(msg) + "</span>";
    if (actionLabel) {
      const b = document.createElement("button");
      b.textContent = actionLabel;
      b.onclick = () => { action(); t.classList.remove("show"); };
      t.appendChild(b);
    }
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 3500);
  }

  // ---------- boot ----------
  fetch("data/poems.json")
    .then((r) => r.json())
    .then((data) => {
      poems = data;
      byId = new Map(poems.map((p) => [p.id, p]));
      hay = poems.map((p) => (p.t + "\n" + p.a + "\n" + p.l.join("\n")).toLowerCase());
      startFeed();
    })
    .catch(() => {
      feedEl.innerHTML = '<p class="empty">Couldn\'t load poems. Open the app once while online.</p>';
    });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
