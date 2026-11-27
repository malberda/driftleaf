/* Bloomscroll — offline public-domain reading deck (poetry). */
(() => {
  "use strict";

  // ---------- persisted state ----------
  // likes/dislikes: { id: timestamp }   seen: ids in the order you finished them
  // current: id of the card on top of the deck
  const KEY = "bloomscroll.v1";
  const state = migrate(load());
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
  }
  function save() {
    state.seen = [...seen];
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  }
  function migrate(s) {
    s = s || {};
    s.likes = s.likes || {};
    s.dislikes = s.dislikes || {};
    if (s.v !== 2) {
      // v1 marked everything that merely scrolled past as seen; only keep
      // poems you actually reacted to.
      s.seen = Object.entries({ ...s.likes, ...s.dislikes }).sort((a, b) => a[1] - b[1]).map(([id]) => +id);
      s.current = null;
      s.v = 2;
    }
    return s;
  }
  const seen = new Set(state.seen);

  let poems = [];
  let hay = [];
  let byId = new Map();

  const $ = (s) => document.querySelector(s);
  const stage = $("#stage");
  const scroller = $("#scroller");

  // ---------- recommendation ----------
  // Poets get a score from your likes/dislikes; liked poets are drawn more
  // often. 25% of picks are pure random so the deck keeps exploring.
  function authorScores() {
    const s = new Map();
    const bump = (id, v) => { const p = byId.get(+id); if (p) s.set(p.a, (s.get(p.a) || 0) + v); };
    for (const id in state.likes) bump(id, 1);
    for (const id in state.dislikes) bump(id, -0.7);
    return s;
  }

  function pickNext() {
    const pool = poems.filter((p) => !seen.has(p.id) && !state.dislikes[p.id]);
    if (!pool.length) return null;
    if (Math.random() < 0.25) return pool[(Math.random() * pool.length) | 0];
    const scores = authorScores();
    const sample = Array.from({ length: 40 }, () => pool[(Math.random() * pool.length) | 0]);
    const w = sample.map((p) => Math.exp(Math.max(-3, Math.min(3, scores.get(p.a) || 0))));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < sample.length; i++) if ((r -= w[i]) <= 0) return sample[i];
    return sample[sample.length - 1];
  }

  // ---------- rendering helpers ----------
  const ICON = {
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function poemHTML(lines) {
    const stanzas = [[]];
    for (const l of lines) {
      if (l.trim() === "") { if (stanzas[stanzas.length - 1].length) stanzas.push([]); }
      else stanzas[stanzas.length - 1].push(l);
    }
    return stanzas.filter((s) => s.length)
      .map((s) => '<div class="stanza">' + s.map((l) => '<span class="ln">' + esc(l) + "</span>").join("") + "</div>")
      .join("");
  }

  // mode: "deck" (no inline buttons, has stamps) or "reader" (like/dislike toggles)
  function cardEl(p, mode) {
    const el = document.createElement("article");
    el.className = "card";
    el.dataset.id = p.id;
    el.innerHTML =
      '<div class="card-body">' +
        '<p class="kind">Poem</p>' +
        "<h2>" + esc(p.t) + "</h2>" +
        '<p class="author"><a class="author-link" href="#">' + esc(p.a) + "</a></p>" +
        '<div class="poem">' + poemHTML(p.l) + "</div>" +
      "</div>" +
      (mode === "deck"
        ? '<div class="stamp like">LIKE</div><div class="stamp nope">NOPE</div>'
        : '<div class="actions">' +
            '<button class="act dislike">' + ICON.x + "<span>Dislike</span></button>" +
            '<button class="act like">' + ICON.heart + "<span>Like</span></button>" +
          "</div>");

    el.querySelector(".author-link").onclick = (e) => {
      e.preventDefault();
      $("#search-input").value = p.a;
      show("search");
      runSearch();
    };

    if (mode === "reader") {
      const likeBtn = el.querySelector(".act.like");
      const disBtn = el.querySelector(".act.dislike");
      const sync = () => {
        likeBtn.classList.toggle("on", !!state.likes[p.id]);
        disBtn.classList.toggle("on", !!state.dislikes[p.id]);
        likeBtn.querySelector("span").textContent = state.likes[p.id] ? "Liked" : "Like";
        disBtn.querySelector("span").textContent = state.dislikes[p.id] ? "Disliked" : "Dislike";
      };
      sync();
      likeBtn.onclick = () => { setReaction(p.id, state.likes[p.id] ? null : "like"); sync(); };
      disBtn.onclick = () => { setReaction(p.id, state.dislikes[p.id] ? null : "dislike"); sync(); };
    }
    return el;
  }

  // Reacting from the reader also counts as "seen", so it won't come up in the deck.
  function setReaction(id, kind) {
    delete state.likes[id];
    delete state.dislikes[id];
    if (kind === "like") state.likes[id] = Date.now();
    if (kind === "dislike") state.dislikes[id] = Date.now();
    if (kind && !seen.has(id)) seen.add(id);
    save();
    updateProgress();
  }

  // ---------- deck ----------
  let topEl = null;        // element currently on top of the stage
  let busy = false;        // locks input while a card is animating
  const undoStack = [];    // this session's actions: { id, kind }
  const ANIM = 380;

  function enter(el, fromClass) {
    el.classList.add(fromClass);
    stage.appendChild(el);
    void el.offsetWidth; // commit start position before animating
    requestAnimationFrame(() => el.classList.remove(fromClass));
    topEl = el;
  }
  function leave(el, toClass) {
    if (!el) return;
    el.classList.add(toClass);
    setTimeout(() => el.remove(), ANIM + 40);
  }

  function doneEl() {
    const el = document.createElement("div");
    el.className = "done";
    el.innerHTML = "<h2>You've read every poem.</h2><p>" + seen.size.toLocaleString() +
      ' poems read. Your likes and dislikes are kept.</p><button class="btn">Start over</button>';
    el.querySelector("button").onclick = () => {
      seen.clear();
      save();
      leave(topEl, "to-above");
      dealNext("from-below");
    };
    return el;
  }

  function dealNext(fromClass) {
    const p = pickNext();
    state.current = p ? p.id : null;
    save();
    enter(p ? cardEl(p, "deck") : doneEl(), fromClass);
    updateProgress();
  }

  function act(kind) {
    if (busy || state.current == null || current !== "feed") return;
    busy = true;
    const id = state.current;
    undoStack.push({ id, kind });
    seen.add(id);
    if (kind === "like") state.likes[id] = Date.now();
    if (kind === "dislike") state.dislikes[id] = Date.now();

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
    enter(cardEl(byId.get(id), "deck"), "from-above");
    updateProgress();
    setTimeout(() => (busy = false), ANIM);
  }

  function startDeck() {
    const p = byId.get(state.current);
    if (p && !seen.has(p.id) && !state.dislikes[p.id]) {
      topEl = cardEl(p, "deck");
      stage.appendChild(topEl);
      updateProgress();
    } else {
      dealNext("from-back");
    }
  }

  function updateProgress() {
    const left = poems.length - seen.size;
    $("#progress").textContent = poems.length ? left.toLocaleString() + " left" : "";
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
    else if (k === "ArrowDown" || k === " " || k === "j" || k === "Enter") act("next");
    else if (k === "u" || k === "z") undo();
    else return;
    e.preventDefault();
  });

  // ---------- rows (search / library) ----------
  function rowEl(p, snippet) {
    const b = document.createElement("button");
    b.className = "row";
    const badge = state.likes[p.id] ? '<span class="badge like">' + ICON.heart + "</span>"
      : state.dislikes[p.id] ? '<span class="badge nope">' + ICON.x + "</span>" : "";
    b.innerHTML = '<div class="rmain"><div class="rt">' + esc(p.t) + '</div><div class="ra">' + esc(p.a) + "</div>" +
      (snippet ? '<div class="rs">' + esc(snippet.trim()) + "</div>" : "") + "</div>" + badge;
    b.onclick = () => openReader(p);
    return b;
  }
  const firstLine = (p) => p.l.find((l) => l.trim()) || "";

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
      hits.push([terms.every((t) => head.includes(t)) ? 0 : 1, p]);
    }
    hits.sort((a, b) => a[0] - b[0] || a[1].a.localeCompare(b[1].a) || a[1].t.localeCompare(b[1].t));
    meta.textContent = hits.length.toLocaleString() + (hits.length === 1 ? " result" : " results") +
      (hits.length > 150 ? " · showing 150" : "");
    const frag = document.createDocumentFragment();
    for (const [, p] of hits.slice(0, 150)) {
      const line = p.l.find((l) => terms.some((t) => l.toLowerCase().includes(t))) || firstLine(p);
      frag.appendChild(rowEl(p, line));
    }
    out.appendChild(frag);
  }
  $("#search-input").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 150);
  });

  // ---------- library ----------
  let seg = "liked";
  function renderLibrary() {
    document.querySelectorAll(".seg").forEach((b) => b.classList.toggle("active", b.dataset.seg === seg));
    const list = $("#library-list");
    const meta = $("#library-meta");
    list.innerHTML = "";

    let items;
    if (seg === "history") {
      items = [...seen].reverse().map((id) => byId.get(id)).filter(Boolean);
    } else {
      const src = seg === "liked" ? state.likes : state.dislikes;
      items = Object.entries(src).sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(+id)).filter(Boolean);
    }

    const noun = { liked: "liked", disliked: "disliked", history: "read" }[seg];
    meta.textContent = items.length ? items.length.toLocaleString() + " " + noun : "";
    if (!items.length) {
      list.innerHTML = '<p class="empty">' + {
        liked: "Tap the heart on anything you love<br>and it will live here.",
        disliked: "Nothing disliked yet.",
        history: "Poems you've read will show up here.",
      }[seg] + "</p>";
      return;
    }
    const frag = document.createDocumentFragment();
    for (const p of items) frag.appendChild(rowEl(p, firstLine(p)));
    list.appendChild(frag);
  }
  document.querySelectorAll(".seg").forEach((b) =>
    b.addEventListener("click", () => { seg = b.dataset.seg; renderLibrary(); scroller.scrollTop = 0; })
  );

  // ---------- reader ----------
  let returnTo = "feed";
  function openReader(p) {
    returnTo = current;
    const r = $("#reader");
    r.innerHTML = "";
    r.appendChild(cardEl(p, "reader"));
    show("reader");
    scroller.scrollTop = 0;
  }
  $("#reader-back").onclick = () => show(returnTo);

  // ---------- navigation ----------
  let current = "feed";
  const scrollPos = {};
  function show(view) {
    scrollPos[current] = scroller.scrollTop;
    current = view;
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
    if (view === "library") renderLibrary();
    if (view === "search") runSearch(); // refresh badges
    if (view === "feed" && poems.length) {
      // If the top card was liked/disliked from elsewhere, move on quietly.
      const id = state.current;
      if (id != null && (seen.has(id) || state.dislikes[id])) { leave(topEl, "to-above"); dealNext("from-back"); }
    }
    if (view !== "reader") scroller.scrollTop = scrollPos[view] || 0;
  }
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      if (t.dataset.view === current) scroller.scrollTo({ top: 0, behavior: "smooth" });
      else show(t.dataset.view);
    })
  );

  // ---------- boot ----------
  fetch("data/poems.json")
    .then((r) => r.json())
    .then((data) => {
      poems = data;
      byId = new Map(poems.map((p) => [p.id, p]));
      hay = poems.map((p) => (p.t + "\n" + p.a + "\n" + p.l.join("\n")).toLowerCase());
      startDeck();
    })
    .catch(() => {
      stage.innerHTML = '<p class="empty">Couldn\'t load poems. Open the app once while online.</p>';
    });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
