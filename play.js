/* Driftleaf · Play — chess puzzles, sudoku, solitaire, picture logic, word search. All offline.
 *
 * Sudoku, picture-logic grids and word searches are generated here; chess puzzles come from the
 * Lichess puzzle database (CC0), picked by scripts/fetch_chess.py into data/chess-puzzles.json.
 * Every game saves its state, so you can leave and come back.
 */
(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const KEY = "driftleaf.play";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const st = Object.assign({
    chess: { rating: 1000, solved: {}, played: 0, won: 0, cur: null },
    sudoku: null, sudLevel: "medium", sudWins: 0,
    sol: null, solDraw: 1, solWins: 0,
    nono: null, nonoSize: 10, nonoWins: 0,
    ws: null, wsLevel: "easy", wsWins: 0,
  }, load(KEY, {}));
  const save = () => store(KEY, st);
  const rng = () => Math.random();
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const fmtClock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  const root = () => $("#view-play");
  let page = "home", timer = null;
  function go(p) {
    clearInterval(timer); timer = null;
    page = p;
    render();
    $("#scroller").scrollTop = 0;
  }
  function clock(get, set) {                         // a game clock that only runs while visible
    clearInterval(timer);
    timer = setInterval(() => {
      if (document.visibilityState !== "visible" || page === "home") return;
      set(get() + 1);
      const el = $("#g-clock");
      if (el) el.textContent = fmtClock(get());
    }, 1000);
  }
  function header(title, extra = "") {
    return `<button class="back" data-go="home">← Play</button>
      <div class="g-head"><h2 class="realm-title">${title}</h2><span id="g-clock" class="g-clock"></span>${extra}</div>`;
  }
  function wireBack(r) { r.querySelectorAll("[data-go]").forEach((b) => { b.onclick = () => (b.dataset.go === "realms" ? window.Driftleaf.show("realms") : go(b.dataset.go)); }); }

  // =====================================================================
  // Home
  // =====================================================================
  function homePage(r) {
    const c = st.chess;
    const tile = (id, name, blurb, note) =>
      `<button class="rest-tile" data-go="${id}"><span class="rt-name">${name}</span><span class="rt-blurb">${blurb}</span>${note ? `<span class="pt-note">${note}</span>` : ""}</button>`;
    r.innerHTML = `
      <button class="back" data-go="realms">← Driftleaf</button>
      <h2 class="realm-title">Play</h2>
      <p class="realm-sub">Puzzles and games that work with no signal.</p>
      <div class="rest-tiles">
        ${tile("chess", "Chess puzzles", "Find the winning move. Puzzles from Lichess, matched to your rating.",
          `Your rating ${Math.round(c.rating)}${c.played ? ` · ${c.won}/${c.played} solved` : ""}`)}
        ${tile("sudoku", "Sudoku", "A fresh puzzle every time, easy to expert.",
          st.sudoku && !st.sudoku.done ? `${cap(st.sudoku.level)} game in progress` : st.sudWins ? `${st.sudWins} solved` : "")}
        ${tile("solitaire", "Solitaire", "Classic patience. Tap a card to move it.",
          st.sol && !st.sol.won ? "Game in progress" : st.solWins ? `${st.solWins} won` : "")}
        ${tile("nono", "Picture logic", "Fill the grid from the number clues to reveal a picture.",
          st.nono && !st.nono.done ? `${st.nono.n}×${st.nono.n} in progress` : st.nonoWins ? `${st.nonoWins} solved` : "")}
        ${tile("words", "Word search", "Themed word grids: birds, trees, stars, poets and more.",
          st.ws && !st.ws.done ? "Game in progress" : st.wsWins ? `${st.wsWins} finished` : "")}
      </div>`;
  }
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  // =====================================================================
  // Sudoku
  // =====================================================================
  const boxOf = (i) => Math.floor(Math.floor(i / 9) / 3) * 3 + Math.floor((i % 9) / 3);
  const BITS = Array.from({ length: 1024 }, (_, m) => { let n = 0; while (m) { n += m & 1; m >>= 1; } return n; });
  function sudokuSolve(cells, limit, random) {
    const R = Array(9).fill(0), C = Array(9).fill(0), B = Array(9).fill(0), g = cells.slice();
    for (let i = 0; i < 81; i++) if (g[i]) { const b = 1 << g[i]; R[(i / 9) | 0] |= b; C[i % 9] |= b; B[boxOf(i)] |= b; }
    let count = 0, first = null;
    (function rec() {
      if (count >= limit) return;
      let best = -1, mask = 0, bn = 10;
      for (let i = 0; i < 81; i++) {
        if (g[i]) continue;
        const m = ~(R[(i / 9) | 0] | C[i % 9] | B[boxOf(i)]) & 0x3fe, n = BITS[m];
        if (n < bn) { best = i; mask = m; bn = n; if (n <= 1) break; }
      }
      if (best < 0) { count++; if (!first) first = g.slice(); return; }
      if (!bn) return;
      const ds = [];
      for (let d = 1; d <= 9; d++) if (mask & (1 << d)) ds.push(d);
      if (random) shuffle(ds);
      const r = (best / 9) | 0, c = best % 9, bx = boxOf(best);
      for (const d of ds) {
        const b = 1 << d;
        g[best] = d; R[r] |= b; C[c] |= b; B[bx] |= b;
        rec();
        g[best] = 0; R[r] &= ~b; C[c] &= ~b; B[bx] &= ~b;
        if (count >= limit) return;
      }
    })();
    return { count, first };
  }
  const SUD_TARGET = { easy: 38, medium: 31, hard: 27, expert: 23 };
  function sudokuCarve(target) {
    const sol = sudokuSolve(Array(81).fill(0), 1, true).first;
    const puz = sol.slice();
    let clues = 81;
    for (const i of shuffle([...Array(41).keys()])) {     // remove symmetric pairs (looks tidy)...
      if (clues <= target) break;
      const j = 80 - i, a = puz[i], b = puz[j];
      puz[i] = 0; puz[j] = 0;
      if (sudokuSolve(puz, 2).count !== 1) { puz[i] = a; puz[j] = b; continue; }
      clues -= i === j ? 1 : 2;
    }
    for (const i of shuffle([...Array(81).keys()])) {     // ...then single cells to reach the target
      if (clues <= target) break;
      if (!puz[i]) continue;
      const a = puz[i];
      puz[i] = 0;
      if (sudokuSolve(puz, 2).count !== 1) puz[i] = a; else clues--;
    }
    return { puz, sol, clues };
  }
  function sudokuNew(level) {
    // Harder levels: carve several and keep the one with the fewest givens.
    const tries = { easy: 1, medium: 2, hard: 6, expert: 14 }[level];
    let best = null;
    for (let k = 0; k < tries; k++) {
      const c = sudokuCarve(SUD_TARGET[level]);
      if (!best || c.clues < best.clues) best = c;
      if (best.clues <= SUD_TARGET[level]) break;
    }
    const { puz, sol } = best;
    return { level, puz, sol, vals: puz.slice(), notes: Array(81).fill(0), time: 0, mistakes: 0, hints: 0, done: false, sel: -1 };
  }

  let sudNotes = false, sudUndo = [];
  function sudokuPage(r) {
    if (!st.sudoku) { st.sudoku = sudokuNew(st.sudLevel); save(); }
    const s = st.sudoku;
    r.innerHTML = header("Sudoku") + `
      <div class="chips g-levels">${Object.keys(SUD_TARGET).map((l) => `<button class="chip${s.level === l ? " on" : ""}" data-l="${l}">${cap(l)}</button>`).join("")}</div>
      <div id="sud" class="sud"></div>
      <p id="sud-msg" class="g-msg"></p>
      <div class="sud-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<button data-d="${d}">${d}</button>`).join("")}</div>
      <div class="g-tools">
        <button id="sud-notes">Notes: off</button><button id="sud-erase">Erase</button>
        <button id="sud-undo">Undo</button><button id="sud-hint">Hint</button>
      </div>`;
    wireBack(r);
    r.querySelectorAll("[data-l]").forEach((b) => {
      b.onclick = () => {
        if (!s.done && s.vals.some((v, i) => v && !s.puz[i]) && !confirm(`Start a new ${b.dataset.l} game? This one will be lost.`)) return;
        st.sudLevel = b.dataset.l;
        $("#sud-msg").textContent = "Making a puzzle…";
        setTimeout(() => { st.sudoku = sudokuNew(st.sudLevel); sudUndo = []; save(); render(); }, 30);
      };
    });
    r.querySelectorAll(".sud-pad button").forEach((b) => { b.onclick = () => sudInput(Number(b.dataset.d)); });
    $("#sud-notes").onclick = () => { sudNotes = !sudNotes; $("#sud-notes").textContent = `Notes: ${sudNotes ? "on" : "off"}`; $("#sud-notes").classList.toggle("on", sudNotes); };
    $("#sud-erase").onclick = () => sudInput(0);
    $("#sud-undo").onclick = () => { const u = sudUndo.pop(); if (u) { Object.assign(s, JSON.parse(u)); save(); sudDraw(); } };
    $("#sud-hint").onclick = () => {
      if (s.done) return;
      const empty = [...Array(81).keys()].filter((i) => s.vals[i] !== s.sol[i]);
      const i = empty.includes(s.sel) ? s.sel : empty[Math.floor(rng() * empty.length)];
      if (i === undefined) return;
      sudUndo.push(JSON.stringify({ vals: s.vals, notes: s.notes }));
      s.vals[i] = s.sol[i]; s.sel = i; s.hints++;
      sudClearNotes(i, s.sol[i]); sudCheckWin(); save(); sudDraw();
    };
    document.onkeydown = (e) => {
      if (page !== "sudoku") return;
      if (/^[1-9]$/.test(e.key)) sudInput(Number(e.key));
      else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") sudInput(0);
    };
    clock(() => s.time, (v) => { if (!s.done) { s.time = v; if (v % 5 === 0) save(); } });
    sudDraw();
  }
  function sudClearNotes(i, d) {
    const s = st.sudoku, r = (i / 9) | 0, c = i % 9, b = boxOf(i);
    for (let j = 0; j < 81; j++) if (((j / 9) | 0) === r || j % 9 === c || boxOf(j) === b) s.notes[j] &= ~(1 << d);
  }
  function sudInput(d) {
    const s = st.sudoku, i = s.sel;
    if (s.done || i < 0 || s.puz[i]) return;
    sudUndo.push(JSON.stringify({ vals: s.vals, notes: s.notes }));
    if (d && sudNotes) { s.notes[i] ^= 1 << d; s.vals[i] = 0; }
    else {
      s.vals[i] = s.vals[i] === d ? 0 : d;
      s.notes[i] = 0;
      if (d && s.vals[i]) { if (d !== s.sol[i]) s.mistakes++; else sudClearNotes(i, d); }
    }
    sudCheckWin(); save(); sudDraw();
  }
  function sudCheckWin() {
    const s = st.sudoku;
    if (!s.done && s.vals.every((v, i) => v === s.sol[i])) { s.done = true; st.sudWins++; }
  }
  function sudDraw() {
    const s = st.sudoku, g = $("#sud");
    if (!g) return;
    const selV = s.sel >= 0 ? s.vals[s.sel] : 0;
    const peers = (i) => s.sel >= 0 && (((i / 9) | 0) === ((s.sel / 9) | 0) || i % 9 === s.sel % 9 || boxOf(i) === boxOf(s.sel));
    g.innerHTML = s.vals.map((v, i) => {
      const cls = ["sc", s.puz[i] ? "given" : "", i === s.sel ? "sel" : peers(i) ? "peer" : "", v && v === selV && i !== s.sel ? "same" : "",
        v && !s.puz[i] && v !== s.sol[i] ? "bad" : "", i % 9 === 2 || i % 9 === 5 ? "br" : "", ((i / 9) | 0) === 2 || ((i / 9) | 0) === 5 ? "bb" : ""].join(" ");
      const inner = v ? v : s.notes[i] ? `<span class="nt">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<i>${s.notes[i] & (1 << d) ? d : ""}</i>`).join("")}</span>` : "";
      return `<button class="${cls}" data-i="${i}">${inner}</button>`;
    }).join("");
    g.querySelectorAll(".sc").forEach((b) => { b.onclick = () => { s.sel = Number(b.dataset.i); sudDraw(); }; });
    const left = (d) => 9 - s.vals.filter((v, i) => v === d && v === s.sol[i]).length;
    document.querySelectorAll(".sud-pad button").forEach((b) => { b.classList.toggle("gone", !left(Number(b.dataset.d))); });
    $("#g-clock").textContent = fmtClock(s.time);
    $("#sud-msg").textContent = s.done ? `Solved in ${fmtClock(s.time)}${s.mistakes ? ` · ${s.mistakes} mistake${s.mistakes > 1 ? "s" : ""}` : " · no mistakes"}. Pick a level for another.`
      : s.mistakes ? `${s.mistakes} mistake${s.mistakes > 1 ? "s" : ""}` : "";
  }

  // =====================================================================
  // Solitaire (Klondike)
  // =====================================================================
  const SUITS = ["♠", "♥", "♦", "♣"];
  const RANKS = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const suitOf = (c) => Math.floor(c / 13), rankOf = (c) => (c % 13) + 1, red = (c) => suitOf(c) === 1 || suitOf(c) === 2;
  function solNew(draw) {
    const deck = shuffle([...Array(52).keys()]), tab = [];
    for (let i = 0; i < 7; i++) tab.push(deck.splice(0, i + 1).map((c, j) => ({ c, up: j === i })));
    return { stock: deck, waste: [], found: [[], [], [], []], tab, draw, moves: 0, time: 0, won: false };
  }
  let solUndo = [];
  const solSnap = () => { solUndo.push(JSON.stringify(st.sol)); if (solUndo.length > 300) solUndo.shift(); };
  const canFound = (c) => { const f = st.sol.found[suitOf(c)]; return rankOf(c) === f.length + 1; };
  const canTab = (c, pile) => {
    if (!pile.length) return rankOf(c) === 13;
    const top = pile[pile.length - 1];
    return top.up && red(top.c) !== red(c) && rankOf(top.c) === rankOf(c) + 1;
  };
  function solFlip() { for (const p of st.sol.tab) if (p.length && !p[p.length - 1].up) p[p.length - 1].up = true; }
  function solAfter() {
    const s = st.sol;
    solFlip();
    s.moves++;
    if (s.found.every((f) => f.length === 13)) { s.won = true; st.solWins++; }
    save(); solDraw();
  }
  // Best place for card(s): foundation first (single cards), then a tableau pile that takes it.
  function solTarget(c, single, fromPile) {
    if (single && canFound(c)) return { f: suitOf(c) };
    const piles = st.sol.tab.map((p, i) => i).filter((i) => i !== fromPile);
    const fits = piles.filter((i) => canTab(c, st.sol.tab[i]));
    const filled = fits.filter((i) => st.sol.tab[i].length);
    if (filled.length) return { t: filled[0] };
    if (fits.length) {                                 // a king into an empty column: only if it frees something
      const src = fromPile >= 0 ? st.sol.tab[fromPile] : null;
      const k = src ? src.findIndex((x) => x.c === c) : -1;
      if (!src || k > 0) return { t: fits[0] };
    }
    return null;
  }
  function solTapStock() {
    const s = st.sol;
    solSnap();
    if (s.stock.length) s.waste.push(...s.stock.splice(-Math.min(s.draw, s.stock.length)).reverse());
    else if (s.waste.length) { s.stock = s.waste.reverse(); s.waste = []; }
    else { solUndo.pop(); return; }
    s.moves++; save(); solDraw();
  }
  function solTapWaste(el) {
    const s = st.sol, c = s.waste[s.waste.length - 1];
    if (c === undefined) return;
    const t = solTarget(c, true, -1);
    if (!t) return shake(el);
    solSnap();
    s.waste.pop();
    if (t.f !== undefined) s.found[t.f].push(c); else s.tab[t.t].push({ c, up: true });
    solAfter();
  }
  function solTapTab(pi, k, el) {
    const s = st.sol, pile = s.tab[pi];
    if (!pile[k] || !pile[k].up) return;
    const single = k === pile.length - 1, t = solTarget(pile[k].c, single, pi);
    if (!t) return shake(el);
    solSnap();
    const moving = pile.splice(k);
    if (t.f !== undefined) s.found[t.f].push(moving[0].c); else s.tab[t.t].push(...moving);
    solAfter();
  }
  function solTapFound(fi, el) {
    const s = st.sol, f = s.found[fi], c = f[f.length - 1];
    if (c === undefined) return;
    const i = s.tab.findIndex((p) => p.length && canTab(c, p));
    if (i < 0) return shake(el);
    solSnap(); f.pop(); s.tab[i].push({ c, up: true }); solAfter();
  }
  const solCanFinish = () => { const s = st.sol; return !s.won && !s.stock.length && !s.waste.length && s.tab.every((p) => p.every((x) => x.up)); };
  function solFinish() {
    const s = st.sol;
    solSnap();
    let moved = true;
    while (moved) {
      moved = false;
      for (const p of s.tab) if (p.length && canFound(p[p.length - 1].c)) { s.found[suitOf(p[p.length - 1].c)].push(p.pop().c); moved = true; }
    }
    solAfter();
  }
  function shake(el) { if (!el) return; el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }
  function cardHTML(c, extra = "") {
    return `<div class="card-p ${red(c) ? "red" : ""} ${extra}"><span class="cr">${RANKS[rankOf(c)]}<i>${SUITS[suitOf(c)]}</i></span><span class="cs">${SUITS[suitOf(c)]}</span></div>`;
  }
  function solitairePage(r) {
    if (!st.sol) { st.sol = solNew(st.solDraw); save(); }
    r.innerHTML = header("Solitaire") + `
      <div class="chips g-levels"><button class="chip${st.solDraw === 1 ? " on" : ""}" data-draw="1">Draw 1</button>
        <button class="chip${st.solDraw === 3 ? " on" : ""}" data-draw="3">Draw 3</button>
        <button class="chip" id="sol-new">New deal</button></div>
      <div id="sol" class="sol"></div>
      <p id="sol-msg" class="g-msg"></p>
      <div class="g-tools"><button id="sol-undo">Undo</button><button id="sol-finish" hidden>Finish</button></div>`;
    wireBack(r);
    const fresh = (draw) => {
      if (!st.sol.won && st.sol.moves > 3 && !confirm("Start a new deal? This game will be lost.")) return;
      st.solDraw = draw; st.sol = solNew(draw); solUndo = []; save(); render();
    };
    r.querySelectorAll("[data-draw]").forEach((b) => { b.onclick = () => fresh(Number(b.dataset.draw)); });
    $("#sol-new").onclick = () => fresh(st.solDraw);
    $("#sol-undo").onclick = () => { const u = solUndo.pop(); if (u) { st.sol = JSON.parse(u); save(); solDraw(); } };
    $("#sol-finish").onclick = solFinish;
    clock(() => st.sol.time, (v) => { if (!st.sol.won) { st.sol.time = v; if (v % 5 === 0) save(); } });
    solDraw();
  }
  function solDraw() {
    const s = st.sol, el = $("#sol");
    if (!el) return;
    const wasteShow = s.waste.slice(-(s.draw === 3 ? 3 : 1));
    el.innerHTML = `
      <div class="sol-top">
        <div class="slot stock" id="sol-stock">${s.stock.length ? '<div class="card-p back"></div>' : '<span class="recycle">↻</span>'}</div>
        <div class="slot waste" id="sol-waste">${wasteShow.map((c, i) => cardHTML(c, `w${i}${i === wasteShow.length - 1 ? " top" : ""}`)).join("")}</div>
        <div class="slot gap"></div>
        ${s.found.map((f, i) => `<div class="slot found" data-f="${i}">${f.length ? cardHTML(f[f.length - 1]) : `<span class="fs">${SUITS[i]}</span>`}</div>`).join("")}
      </div>
      <div class="sol-tab">${s.tab.map((p, pi) => `<div class="pile" data-p="${pi}">${p.map((x, k) =>
        `<div class="pc" style="top:${p.slice(0, k).reduce((a, y) => a + (y.up ? 26 : 9), 0)}px" data-k="${k}">${x.up ? cardHTML(x.c) : '<div class="card-p back"></div>'}</div>`).join("")}</div>`).join("")}</div>`;
    $("#sol-stock").onclick = solTapStock;
    $("#sol-waste").onclick = (e) => solTapWaste(e.target.closest(".top"));
    el.querySelectorAll(".found").forEach((f) => { f.onclick = () => solTapFound(Number(f.dataset.f), f.firstElementChild); });
    el.querySelectorAll(".pile").forEach((p) => {
      const pi = Number(p.dataset.p);
      const h = s.tab[pi].reduce((a, y, k) => a + (k === s.tab[pi].length - 1 ? 0 : y.up ? 26 : 9), 0);
      p.style.height = `calc(${h}px + var(--card-h))`;
      p.querySelectorAll(".pc").forEach((c) => { c.onclick = (e) => { e.stopPropagation(); solTapTab(pi, Number(c.dataset.k), c.firstElementChild); }; });
    });
    $("#g-clock").textContent = fmtClock(s.time);
    $("#sol-finish").hidden = !solCanFinish();
    $("#sol-msg").textContent = s.won ? `You won in ${s.moves} moves, ${fmtClock(s.time)}. Tap New deal to play again.` : `${s.moves} moves · ${s.stock.length} in the stock`;
  }

  // =====================================================================
  // Chess puzzles
  // =====================================================================
  // Board: 64 squares, index = row * 8 + col, row 0 = rank 8. Pieces as FEN letters (upper = white).
  const sqName = (i) => "abcdefgh"[i & 7] + (8 - (i >> 3));
  const sqIdx = (n) => (8 - Number(n[1])) * 8 + (n.charCodeAt(0) - 97);
  const isW = (p) => p && p === p.toUpperCase();
  function fenParse(fen) {
    const [pos, side, castle, ep] = fen.split(" "), b = Array(64).fill(null);
    let i = 0;
    for (const ch of pos) { if (ch === "/") continue; if (/\d/.test(ch)) i += Number(ch); else b[i++] = ch; }
    return { b, w: side === "w", c: castle === "-" ? "" : castle, ep: ep === "-" ? -1 : sqIdx(ep) };
  }
  const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KG = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]], ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  function attacked(b, sq, byWhite) {
    const r = sq >> 3, c = sq & 7, at = (rr, cc) => (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 ? b[rr * 8 + cc] : undefined);
    const own = (p, t) => p && isW(p) === byWhite && p.toLowerCase() === t;
    const pr = byWhite ? r + 1 : r - 1;                      // pawns attack from behind (their side)
    if (own(at(pr, c - 1), "p") || own(at(pr, c + 1), "p")) return true;
    for (const [dr, dc] of KN) if (own(at(r + dr, c + dc), "n")) return true;
    for (const [dr, dc] of KG) if (own(at(r + dr, c + dc), "k")) return true;
    for (const [dirs, kinds] of [[DIAG, "bq"], [ORTH, "rq"]]) {
      for (const [dr, dc] of dirs) {
        for (let k = 1; k < 8; k++) {
          const p = at(r + dr * k, c + dc * k);
          if (p === undefined) break;
          if (p) { if (isW(p) === byWhite && kinds.includes(p.toLowerCase())) return true; break; }
        }
      }
    }
    return false;
  }
  const kingSq = (b, white) => b.indexOf(white ? "K" : "k");
  const inCheck = (pos, white) => attacked(pos.b, kingSq(pos.b, white), !white);
  function pseudo(pos) {
    const { b, w } = pos, out = [];
    const add = (f, t, promo) => out.push({ f, t, promo });
    for (let s = 0; s < 64; s++) {
      const p = b[s];
      if (!p || isW(p) !== w) continue;
      const r = s >> 3, c = s & 7, t = p.toLowerCase();
      if (t === "p") {
        const dir = w ? -1 : 1, start = w ? 6 : 1, last = w ? 0 : 7, r1 = r + dir;
        const push = (to) => (r1 === last ? ["q", "r", "b", "n"].forEach((pr) => add(s, to, pr)) : add(s, to));
        if (r1 >= 0 && r1 < 8 && !b[r1 * 8 + c]) {
          push(r1 * 8 + c);
          if (r === start && !b[(r + 2 * dir) * 8 + c]) add(s, (r + 2 * dir) * 8 + c);
        }
        for (const dc of [-1, 1]) {
          const cc = c + dc;
          if (cc < 0 || cc > 7 || r1 < 0 || r1 > 7) continue;
          const to = r1 * 8 + cc, q = b[to];
          if ((q && isW(q) !== w) || to === pos.ep) push(to);
        }
        continue;
      }
      const steps = t === "n" ? KN : t === "k" ? KG : t === "b" ? DIAG : t === "r" ? ORTH : DIAG.concat(ORTH);
      const slide = "bqr".includes(t);
      for (const [dr, dc] of steps) {
        for (let k = 1; k < 8; k++) {
          const rr = r + dr * k, cc = c + dc * k;
          if (rr < 0 || rr > 7 || cc < 0 || cc > 7) break;
          const q = b[rr * 8 + cc];
          if (q && isW(q) === w) break;
          add(s, rr * 8 + cc);
          if (q || !slide) break;
        }
      }
      if (t === "k") {                                       // castling
        const home = w ? 60 : 4, opp = !w;
        if (s === home && !attacked(b, s, opp)) {
          if (pos.c.includes(w ? "K" : "k") && !b[s + 1] && !b[s + 2] && b[s + 3] === (w ? "R" : "r") &&
              !attacked(b, s + 1, opp) && !attacked(b, s + 2, opp)) add(s, s + 2);
          if (pos.c.includes(w ? "Q" : "q") && !b[s - 1] && !b[s - 2] && !b[s - 3] && b[s - 4] === (w ? "R" : "r") &&
              !attacked(b, s - 1, opp) && !attacked(b, s - 2, opp)) add(s, s - 2);
        }
      }
    }
    return out;
  }
  function makeMove(pos, m) {
    const b = pos.b.slice(), p = b[m.f], t = p.toLowerCase(), w = pos.w;
    let c = pos.c, ep = -1;
    if (t === "p" && m.t === pos.ep) b[m.t + (w ? 8 : -8)] = null;           // en passant capture
    if (t === "p" && Math.abs(m.t - m.f) === 16) ep = (m.f + m.t) / 2;
    if (t === "k" && Math.abs(m.t - m.f) === 2) {                             // castling: move the rook
      if (m.t > m.f) { b[m.f + 1] = b[m.f + 3]; b[m.f + 3] = null; } else { b[m.f - 1] = b[m.f - 4]; b[m.f - 4] = null; }
    }
    b[m.t] = m.promo ? (w ? m.promo.toUpperCase() : m.promo) : p;
    b[m.f] = null;
    if (t === "k") c = c.replace(w ? /[KQ]/g : /[kq]/g, "");
    const lose = { 63: "K", 56: "Q", 7: "k", 0: "q" };
    for (const sq of [m.f, m.t]) if (lose[sq]) c = c.replace(lose[sq], "");
    return { b, w: !w, c, ep };
  }
  const legalMoves = (pos) => pseudo(pos).filter((m) => !inCheck(makeMove(pos, m), pos.w));
  const uci = (m) => sqName(m.f) + sqName(m.t) + (m.promo || "");
  const fromUci = (pos, u) => legalMoves(pos).find((m) => uci(m) === u) || null;
  function perft(pos, d) { if (!d) return 1; let n = 0; for (const m of legalMoves(pos)) n += perft(makeMove(pos, m), d - 1); return n; }

  let puzzles = null;
  async function loadPuzzles() {
    if (puzzles) return puzzles;
    const url = "data/chess-puzzles.json";
    let res = "caches" in window ? await caches.match(url) : null;
    if (!res) res = await fetch(url);
    puzzles = await res.json();
    return puzzles;
  }
  function pickPuzzle() {
    const c = st.chess, near = (w) => puzzles.filter((p) => !c.solved[p[0]] && Math.abs(p[3] - c.rating) <= w);
    let pool = near(125);
    if (pool.length < 5) pool = near(300);
    if (!pool.length) pool = puzzles.filter((p) => !c.solved[p[0]]);
    return pool[Math.floor(rng() * pool.length)] || puzzles[0];
  }
  const PIECE = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
  const THEME_LABEL = { mateIn1: "Mate in 1", mateIn2: "Mate in 2", mateIn3: "Mate in 3", mateIn4: "Mate in 4",
    fork: "Fork", pin: "Pin", skewer: "Skewer", sacrifice: "Sacrifice", discoveredAttack: "Discovered attack",
    doubleCheck: "Double check", hangingPiece: "Hanging piece", trappedPiece: "Trapped piece", deflection: "Deflection",
    attraction: "Attraction", interference: "Interference", clearance: "Clearance", xRayAttack: "X-ray",
    zugzwang: "Zugzwang", promotion: "Promotion", underPromotion: "Underpromotion", enPassant: "En passant",
    castling: "Castling", backRankMate: "Back-rank mate", smotheredMate: "Smothered mate", endgame: "Endgame",
    middlegame: "Middlegame", opening: "Opening", quietMove: "Quiet move", defensiveMove: "Defensive move",
    advancedPawn: "Advanced pawn", kingsideAttack: "Kingside attack", queensideAttack: "Queenside attack",
    capturingDefender: "Remove the defender", exposedKing: "Exposed king", intermezzo: "In-between move" };

  let cz = null;   // the puzzle being played: { p, pos, idx, me (white?), sel, last, failed, hints, done, flash }
  function chessStart(p) {
    st.chess.cur = p[0]; save();
    const moves = p[2].split(" ");
    cz = { p, moves, pos: fenParse(p[1]), idx: 0, me: null, sel: -1, last: null, failed: false, hint: 0, done: false, msg: "" };
    cz.me = !cz.pos.w;                                   // the opponent moves first; you play the other side
    chessDraw();
    setTimeout(() => chessAuto(), 600);
  }
  function chessAuto() {                                  // play the opponent's move
    if (!cz || cz.idx >= cz.moves.length) return;
    const m = fromUci(cz.pos, cz.moves[cz.idx]);
    if (!m) return;
    cz.pos = makeMove(cz.pos, m); cz.last = m; cz.idx++;
    if (cz.idx === 1) cz.msg = `${cz.me ? "White" : "Black"} to move: find the best move.`;
    chessDraw();
  }
  function chessFinish(ok) {
    cz.done = true;
    const c = st.chess, pr = cz.p[3];
    if (!c.solved[cz.p[0]]) {
      const exp = 1 / (1 + 10 ** ((pr - c.rating) / 400)), score = ok && !cz.failed ? 1 : 0;
      const before = c.rating;
      c.rating = Math.max(400, Math.min(3000, c.rating + 32 * (score - exp)));
      c.played++; if (score) c.won++;
      c.solved[cz.p[0]] = score ? 1 : -1;
      cz.delta = Math.round(c.rating) - Math.round(before);
    }
    c.cur = null; save();
  }
  function chessTry(m) {
    if (cz.done) return;
    const want = cz.moves[cz.idx], next = makeMove(cz.pos, m);
    const mate = !legalMoves(next).length && inCheck(next, next.w);
    if (uci(m) === want || (mate && cz.idx === cz.moves.length - 1)) {
      cz.pos = next; cz.last = m; cz.idx++; cz.sel = -1; cz.hint = 0;
      if (cz.idx >= cz.moves.length || mate) {
        chessFinish(true);
        cz.msg = cz.failed ? "Solved, after a slip. Next one?" : "Solved!";
        chessDraw(); return;
      }
      cz.msg = "Good move. Keep going…";
      chessDraw();
      setTimeout(chessAuto, 450);
      return;
    }
    // wrong: show it, then take it back
    cz.failed = true; cz.sel = -1;
    const keep = cz.pos;
    cz.pos = next; cz.flash = m; cz.msg = "Not the best move. Try again.";
    chessDraw();
    setTimeout(() => { if (cz && !cz.done) { cz.pos = keep; cz.flash = null; chessDraw(); } }, 900);
  }
  function chessTap(i) {
    if (!cz || cz.done || cz.idx === 0 || cz.pos.w !== cz.me || cz.flash) return;
    const p = cz.pos.b[i];
    if (cz.sel >= 0) {
      const opts = legalMoves(cz.pos).filter((m) => m.f === cz.sel && m.t === i);
      if (opts.length) {
        if (opts.length > 1) return chessPromo(opts);    // promotion: choose the piece
        return chessTry(opts[0]);
      }
    }
    cz.sel = p && isW(p) === cz.me ? (cz.sel === i ? -1 : i) : -1;
    chessDraw();
  }
  function chessPromo(opts) {
    const box = $("#cz-promo");
    box.innerHTML = opts.map((m) => `<button data-p="${m.promo}">${PIECE[m.promo]}︎</button>`).join("");
    box.hidden = false;
    box.querySelectorAll("button").forEach((b) => { b.onclick = () => { box.hidden = true; chessTry(opts.find((m) => m.promo === b.dataset.p)); }; });
  }
  async function chessPage(r) {
    r.innerHTML = header("Chess puzzles") + '<p class="empty">Loading puzzles…</p>';
    wireBack(r);
    try { await loadPuzzles(); } catch {
      r.innerHTML = header("Chess puzzles") + '<p class="empty">Couldn\'t load the puzzles. Open Play once while online.</p>';
      wireBack(r); return;
    }
    if (page !== "chess") return;
    r.innerHTML = header("Chess puzzles") + `
      <p id="cz-info" class="cz-info"></p>
      <div class="cz-wrap"><div id="cz-board" class="cz-board"></div><div id="cz-promo" class="cz-promo" hidden></div></div>
      <p id="cz-msg" class="g-msg"></p>
      <div class="g-tools"><button id="cz-hint">Hint</button><button id="cz-retry">Retry</button>
        <button id="cz-show">Show solution</button><button id="cz-next" class="primary">Next puzzle</button></div>
      <p class="rest-note">Puzzles from the Lichess puzzle database (lichess.org, CC0).</p>`;
    wireBack(r);
    $("#cz-hint").onclick = () => { if (!cz || cz.done || cz.pos.w !== cz.me) return; cz.hint = Math.min(2, cz.hint + 1); cz.failed = true; chessDraw(); };
    $("#cz-retry").onclick = () => { if (cz) { const f = cz.failed || cz.done; chessStart(cz.p); cz.failed = f; } };
    $("#cz-show").onclick = () => {
      if (!cz || cz.done) return;
      cz.failed = true;
      const step = () => {
        if (cz.idx >= cz.moves.length) { chessFinish(false); cz.msg = "That was the solution."; chessDraw(); return; }
        const m = fromUci(cz.pos, cz.moves[cz.idx]);
        cz.pos = makeMove(cz.pos, m); cz.last = m; cz.idx++; chessDraw();
        setTimeout(step, 700);
      };
      step();
    };
    $("#cz-next").onclick = () => { if (cz && !cz.done && cz.idx > 1) { cz.failed = true; chessFinish(false); } chessStart(pickPuzzle()); };
    const cur = st.chess.cur && puzzles.find((p) => p[0] === st.chess.cur);
    chessStart(cur || pickPuzzle());
  }
  function chessDraw() {
    const el = $("#cz-board");
    if (!el || !cz) return;
    const pos = cz.pos, legal = cz.sel >= 0 ? legalMoves(pos).filter((m) => m.f === cz.sel).map((m) => m.t) : [];
    const order = cz.me ? [...Array(64).keys()] : [...Array(64).keys()].reverse();
    const check = inCheck(pos, pos.w) ? kingSq(pos.b, pos.w) : -1;
    let hintF = -1, hintT = -1;
    if (cz.hint && cz.idx < cz.moves.length && pos.w === cz.me) {
      hintF = sqIdx(cz.moves[cz.idx].slice(0, 2));
      if (cz.hint > 1) hintT = sqIdx(cz.moves[cz.idx].slice(2, 4));
    }
    el.innerHTML = order.map((i) => {
      const p = pos.b[i], light = ((i >> 3) + (i & 7)) % 2 === 0;
      const cls = ["sq", light ? "l" : "d", i === cz.sel ? "sel" : "", cz.last && (i === cz.last.f || i === cz.last.t) ? "last" : "",
        cz.flash && (i === cz.flash.f || i === cz.flash.t) ? "wrong" : "", i === check ? "check" : "", i === hintF || i === hintT ? "hint" : ""].join(" ");
      const file = (cz.me ? (i >> 3) === 7 : (i >> 3) === 0) ? `<span class="cf">${"abcdefgh"[i & 7]}</span>` : "";
      const rank = (cz.me ? (i & 7) === 0 : (i & 7) === 7) ? `<span class="cr8">${8 - (i >> 3)}</span>` : "";
      return `<button class="${cls}" data-i="${i}">${p ? `<span class="pc ${isW(p) ? "w" : "b"}">${PIECE[p.toLowerCase()]}︎</span>` : ""}` +
        `${legal.includes(i) ? `<span class="${p ? "cap" : "dot"}"></span>` : ""}${file}${rank}</button>`;
    }).join("");
    el.querySelectorAll(".sq").forEach((b) => { b.onclick = () => chessTap(Number(b.dataset.i)); });
    const c = st.chess;
    $("#cz-info").innerHTML = `Your rating <b>${Math.round(c.rating)}</b> · Puzzle ${cz.done ? cz.p[3] : "≈" + Math.round(cz.p[3] / 100) * 100}` +
      ` · You play ${cz.me ? "White" : "Black"}`;
    const themes = cz.done && cz.p[4] ? cz.p[4].split(" ").map((t) => THEME_LABEL[t]).filter(Boolean).slice(0, 3).join(" · ") : "";
    $("#cz-msg").innerHTML = esc(cz.msg) + (cz.done && cz.delta !== undefined ? ` <b class="${cz.delta >= 0 ? "up" : "down"}">${cz.delta >= 0 ? "+" : ""}${cz.delta}</b>` : "") +
      (themes ? `<br><span class="cz-themes">${themes}</span>` : "");
  }

  // =====================================================================
  // Picture logic (nonograms)
  // =====================================================================
  const runs = (line) => { const o = []; let k = 0; for (const v of line) { if (v) k++; else if (k) { o.push(k); k = 0; } } if (k) o.push(k); return o.length ? o : [0]; };
  // All placements of the clue's blocks consistent with the known cells -> what each cell can be.
  function solveLine(clue, cells) {
    const n = cells.length, canF = Array(n).fill(false), canE = Array(n).fill(false);
    const blocks = clue[0] === 0 ? [] : clue;
    const line = Array(n).fill(0);
    let any = false;
    (function place(bi, start) {
      if (bi === blocks.length) {
        for (let i = start; i < n; i++) if (cells[i] === 1) return;
        for (let i = 0; i < n; i++) { if (line[i] && i < start || line[i]) canF[i] = true; else canE[i] = true; }
        for (let i = start; i < n; i++) canE[i] = true;
        any = true; return;
      }
      const len = blocks[bi], rest = blocks.slice(bi + 1).reduce((a, b) => a + b + 1, 0);
      for (let s = start; s + len + rest <= n; s++) {
        if (cells[s - 1] === 1 && s > start) break;               // a filled cell left uncovered before s
        let ok = true;
        for (let i = s; i < s + len; i++) if (cells[i] === 0) { ok = false; break; }
        if (ok && s + len < n && cells[s + len] === 1) ok = false;
        if (ok) { for (let i = s; i < s + len; i++) line[i] = 1; place(bi + 1, s + len + 1); for (let i = s; i < s + len; i++) line[i] = 0; }
        if (cells[s] === 1) break;                                // can't skip past a filled cell
      }
    })(0, 0);
    if (!any) return null;
    return cells.map((v, i) => (canF[i] && !canE[i] ? 1 : canE[i] && !canF[i] ? 0 : v));
  }
  function nonoSolvable(rowC, colC, n) {                          // pure line logic, no guessing
    const g = Array.from({ length: n }, () => Array(n).fill(-1));
    for (let changed = true; changed;) {
      changed = false;
      for (let r = 0; r < n; r++) {
        const res = solveLine(rowC[r], g[r]);
        if (!res) return false;
        for (let c = 0; c < n; c++) if (res[c] !== g[r][c]) { g[r][c] = res[c]; changed = true; }
      }
      for (let c = 0; c < n; c++) {
        const res = solveLine(colC[c], g.map((row) => row[c]));
        if (!res) return false;
        for (let r = 0; r < n; r++) if (res[r] !== g[r][c]) { g[r][c] = res[r]; changed = true; }
      }
    }
    return g.every((row) => row.every((v) => v !== -1));
  }
  function nonoNew(n) {
    for (let tries = 0; tries < 400; tries++) {
      let g = Array.from({ length: n }, () => Array.from({ length: n }, () => (rng() < 0.55 ? 1 : 0)));
      for (let pass = 0; pass < 2; pass++) {                      // smooth into blobs
        g = g.map((row, r) => row.map((v, c) => {
          let s = 0, k = 0;
          for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
            const rr = r + dr, cc = c + dc;
            if (rr >= 0 && rr < n && cc >= 0 && cc < n) { s += g[rr][cc]; k++; }
          }
          return s * 2 > k ? 1 : s * 2 === k ? v : 0;
        }));
      }
      if (n >= 10) g = g.map((row) => row.map((v, c) => (c < n / 2 ? v : row[n - 1 - c])));   // mirror: picture-like
      const fill = g.flat().reduce((a, b) => a + b, 0) / (n * n);
      if (fill < 0.3 || fill > 0.75) continue;
      const rowC = g.map(runs), colC = g[0].map((_, c) => runs(g.map((row) => row[c])));
      if (nonoSolvable(rowC, colC, n)) return { n, sol: g, rowC, colC, cells: Array.from({ length: n }, () => Array(n).fill(0)), time: 0, done: false };
    }
    return null;
  }
  let nonoMode = 1;   // 1 fill, 2 cross
  function nonoPage(r) {
    if (!st.nono) { st.nono = nonoNew(st.nonoSize); save(); }
    const s = st.nono;
    r.innerHTML = header("Picture logic") + `
      <div class="chips g-levels">${[5, 10, 15].map((n) => `<button class="chip${s.n === n ? " on" : ""}" data-n="${n}">${n}×${n}</button>`).join("")}</div>
      <div id="nono" class="nono" style="--n:${s.n}"></div>
      <p id="nono-msg" class="g-msg"></p>
      <div class="g-tools"><button id="nono-fill" class="on">■ Fill</button><button id="nono-cross">✕ Mark empty</button>
        <button id="nono-check">Check</button></div>
      <p class="rest-note">Each number is a run of filled squares in that row or column, in order, with gaps between runs. Every puzzle can be solved by logic alone.</p>`;
    wireBack(r);
    r.querySelectorAll("[data-n]").forEach((b) => {
      b.onclick = () => {
        if (!s.done && s.cells.flat().some(Boolean) && !confirm("Start a new puzzle? This one will be lost.")) return;
        st.nonoSize = Number(b.dataset.n);
        $("#nono-msg").textContent = "Drawing a puzzle…";
        setTimeout(() => { st.nono = nonoNew(st.nonoSize); save(); render(); }, 30);
      };
    });
    const mode = (m) => { nonoMode = m; $("#nono-fill").classList.toggle("on", m === 1); $("#nono-cross").classList.toggle("on", m === 2); };
    $("#nono-fill").onclick = () => mode(1);
    $("#nono-cross").onclick = () => mode(2);
    $("#nono-check").onclick = () => {
      const bad = s.cells.flat().filter((v, i) => v === 1 && !s.sol[Math.floor(i / s.n)][i % s.n]).length;
      $("#nono-msg").textContent = bad ? `${bad} square${bad > 1 ? "s are" : " is"} filled that shouldn't be.` : "No mistakes so far.";
    };
    mode(nonoMode);
    clock(() => s.time, (v) => { if (!s.done) { s.time = v; if (v % 5 === 0) save(); } });
    nonoDraw();
  }
  function nonoDraw() {
    const s = st.nono, el = $("#nono");
    if (!el) return;
    const n = s.n, maxR = Math.max(...s.rowC.map((c) => c.length)), maxC = Math.max(...s.colC.map((c) => c.length));
    // Size everything from the real width: clue columns on the left, clue stacks above.
    const W = Math.min(el.clientWidth || 340, 560) - 4;    // the game area itself, inside the page padding
    const cell = Math.floor(W / (n + maxR * 0.62)), fs = Math.max(9, Math.round(cell * 0.5));
    const rcW = Math.ceil(W - n * cell), colH = maxC * (fs + 3) + 6;
    el.style.setProperty("--cell", cell + "px");
    el.style.gridTemplateColumns = `${rcW}px ${n * cell}px`;
    el.style.gridTemplateRows = `${colH}px ${n * cell}px`;
    const rowOk = (r) => runs(s.cells[r].map((v) => v === 1)).join() === s.rowC[r].join();
    const colOk = (c) => runs(s.cells.map((row) => row[c] === 1)).join() === s.colC[c].join();
    let html = '<div class="nn-corner"></div><div class="nn-cols">' + s.colC.map((c, i) =>
      `<div class="nn-cc${colOk(i) ? " ok" : ""}">${c.map((x) => `<span>${x}</span>`).join("")}</div>`).join("") + "</div>";
    html += '<div class="nn-rows">' + s.rowC.map((c, i) => `<div class="nn-rc${rowOk(i) ? " ok" : ""}">${c.map((x) => `<span>${x}</span>`).join("")}</div>`).join("") + "</div>";
    html += '<div class="nn-grid">' + s.cells.map((row, r) => row.map((v, c) =>
      `<div class="nn-cell${v === 1 ? " f" : v === 2 ? " x" : ""}${(c + 1) % 5 === 0 && c < n - 1 ? " br" : ""}${(r + 1) % 5 === 0 && r < n - 1 ? " bb" : ""}" data-r="${r}" data-c="${c}"></div>`).join("")).join("") + "</div>";
    el.innerHTML = html;
    el.classList.toggle("done", s.done);
    $("#g-clock").textContent = fmtClock(s.time);
    if (s.done) $("#nono-msg").textContent = `Solved in ${fmtClock(s.time)}. Pick a size for another.`;
    // tap or drag to paint
    const grid = el.querySelector(".nn-grid");
    let paint = null;
    const cellAt = (e) => { const t = document.elementFromPoint(e.clientX, e.clientY); return t && t.classList.contains("nn-cell") ? t : null; };
    const apply = (t) => {
      const r = Number(t.dataset.r), c = Number(t.dataset.c);
      if (s.cells[r][c] === paint) return;
      s.cells[r][c] = paint;
      t.className = "nn-cell" + (paint === 1 ? " f" : paint === 2 ? " x" : "") + (t.classList.contains("br") ? " br" : "") + (t.classList.contains("bb") ? " bb" : "");
    };
    grid.onpointerdown = (e) => {
      if (s.done) return;
      const t = cellAt(e);
      if (!t) return;
      e.preventDefault();
      grid.setPointerCapture(e.pointerId);
      const cur = s.cells[Number(t.dataset.r)][Number(t.dataset.c)];
      paint = cur === nonoMode ? 0 : nonoMode;
      apply(t);
    };
    grid.onpointermove = (e) => { if (paint === null) return; const t = cellAt(e); if (t) apply(t); };
    grid.onpointerup = grid.onpointercancel = () => {
      if (paint === null) return;
      paint = null;
      if (s.cells.every((row, r) => row.every((v, c) => (v === 1) === !!s.sol[r][c]))) { s.done = true; st.nonoWins++; }
      save(); nonoDraw();
    };
  }

  // =====================================================================
  // Word search
  // =====================================================================
  const THEMES = {
    "Birds": "ROBIN WREN HERON FALCON OSPREY PUFFIN MAGPIE PLOVER CONDOR TOUCAN PELICAN SPARROW KESTREL SWALLOW LARK EGRET IBIS FINCH RAVEN OWL",
    "Trees": "OAK ASH ELM BIRCH MAPLE WILLOW CEDAR SPRUCE LARCH ALDER ROWAN HAZEL HOLLY POPLAR LINDEN BEECH CYPRESS JUNIPER SEQUOIA BAOBAB",
    "Night sky": "ORION LYRA CYGNUS DRACO PERSEUS ANDROMEDA SIRIUS VEGA RIGEL POLARIS NEBULA COMET GALAXY PLEIADES ANTARES ALTAIR DENEB MOON ECLIPSE METEOR",
    "Poets": "KEATS BLAKE BYRON SHELLEY FROST WHITMAN DICKINSON YEATS TENNYSON BROWNING MILTON DONNE WORDSWORTH POE ROSSETTI HARDY HOPKINS WILDE KIPLING CLARE",
    "Ocean": "TIDE CORAL KELP WHALE DOLPHIN OCTOPUS LAGOON REEF ANCHOR HARBOR CURRENT PLANKTON URCHIN SQUID TRENCH ATOLL BREAKER ESTUARY SHOAL SPRAY",
    "Weather": "RAIN SLEET SNOW HAIL FOG MIST THUNDER LIGHTNING DRIZZLE BREEZE GALE MONSOON CYCLONE FROST DEW RAINBOW CLOUD SQUALL HUMID SUNSHINE",
    "Music": "VIOLIN CELLO OBOE FLUTE HARP PIANO TRUMPET CLARINET BASSOON TUBA SONATA FUGUE CHORD MELODY RHYTHM TEMPO ARIA OPERA BALLAD CHORUS",
    "Myths": "ZEUS HERA ATHENA APOLLO ARTEMIS HERMES ODIN THOR LOKI FREYA ISIS OSIRIS ANUBIS RA HYDRA MEDUSA PEGASUS CENTAUR SPHINX TITAN",
    "Kitchen": "LADLE WHISK KETTLE SKILLET COLANDER GRATER SPATULA TEAPOT OVEN TOASTER BLENDER APRON PANTRY SPOON FORK KNIFE SAUCEPAN ROLLINGPIN TONGS SIEVE",
    "Garden": "ROSE TULIP DAISY LILY IRIS POPPY ORCHID LAVENDER PEONY DAHLIA FERN MOSS IVY CLOVER THISTLE BLUEBELL SNOWDROP VIOLET MARIGOLD SUNFLOWER",
  };
  const DIRS_EASY = [[0, 1], [1, 0], [1, 1]];
  const DIRS_ALL = [[0, 1], [1, 0], [1, 1], [-1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1]];
  function wsNew(level) {
    const n = level === "easy" ? 10 : 12, themeName = pickTheme(), words = shuffle(THEMES[themeName].split(" ").filter((w) => w.length <= n));
    const dirs = level === "easy" ? DIRS_EASY : DIRS_ALL, g = Array.from({ length: n }, () => Array(n).fill(""));
    const placed = [];
    for (const w of words) {
      if (placed.length >= (level === "easy" ? 8 : 11)) break;
      for (let t = 0; t < 120; t++) {
        const [dr, dc] = dirs[Math.floor(rng() * dirs.length)];
        const r0 = Math.floor(rng() * n), c0 = Math.floor(rng() * n), r1 = r0 + dr * (w.length - 1), c1 = c0 + dc * (w.length - 1);
        if (r1 < 0 || r1 >= n || c1 < 0 || c1 >= n) continue;
        let ok = true;
        for (let i = 0; i < w.length; i++) { const x = g[r0 + dr * i][c0 + dc * i]; if (x && x !== w[i]) { ok = false; break; } }
        if (!ok) continue;
        for (let i = 0; i < w.length; i++) g[r0 + dr * i][c0 + dc * i] = w[i];
        placed.push({ w, r0, c0, r1, c1, found: false });
        break;
      }
    }
    const A = "ABCDEFGHIJKLMNOPRSTUVWY";
    for (const row of g) for (let c = 0; c < n; c++) if (!row[c]) row[c] = A[Math.floor(rng() * A.length)];
    return { n, level, theme: themeName, grid: g, words: placed.sort((a, b) => a.w.localeCompare(b.w)), time: 0, done: false };
  }
  function pickTheme() { const k = Object.keys(THEMES); return k[Math.floor(rng() * k.length)]; }
  function wsPage(r) {
    if (!st.ws) { st.ws = wsNew(st.wsLevel); save(); }
    const s = st.ws;
    r.innerHTML = header("Word search") + `
      <div class="chips g-levels"><button class="chip${s.level === "easy" ? " on" : ""}" data-lv="easy">Easy</button>
        <button class="chip${s.level === "hard" ? " on" : ""}" data-lv="hard">Hard (any direction)</button></div>
      <p class="ws-theme">Theme: <b>${esc(s.theme)}</b></p>
      <div id="ws" class="ws" style="--n:${s.n}"></div>
      <div id="ws-words" class="ws-words"></div>
      <p id="ws-msg" class="g-msg"></p>
      <p class="rest-note">Drag across a word, or tap its first letter and then its last.</p>`;
    wireBack(r);
    r.querySelectorAll("[data-lv]").forEach((b) => {
      b.onclick = () => {
        if (!s.done && s.words.some((w) => w.found) && !confirm("Start a new grid? This one will be lost.")) return;
        st.wsLevel = b.dataset.lv; st.ws = wsNew(st.wsLevel); save(); render();
      };
    });
    clock(() => s.time, (v) => { if (!s.done) { s.time = v; if (v % 5 === 0) save(); } });
    wsDraw();
  }
  function wsCells(a, b) {                                   // cells on a straight line a..b, or null
    const dr = Math.sign(b.r - a.r), dc = Math.sign(b.c - a.c), len = Math.max(Math.abs(b.r - a.r), Math.abs(b.c - a.c));
    if (!(a.r === b.r || a.c === b.c || Math.abs(b.r - a.r) === Math.abs(b.c - a.c))) return null;
    return Array.from({ length: len + 1 }, (_, i) => ({ r: a.r + dr * i, c: a.c + dc * i }));
  }
  function wsDraw() {
    const s = st.ws, el = $("#ws");
    if (!el) return;
    const foundCells = new Set();
    s.words.forEach((w, k) => {
      if (!w.found) return;
      for (const p of wsCells({ r: w.r0, c: w.c0 }, { r: w.r1, c: w.c1 })) foundCells.add(p.r * s.n + p.c);
    });
    el.innerHTML = s.grid.map((row, r) => row.map((ch, c) => `<div class="ws-c${foundCells.has(r * s.n + c) ? " f" : ""}" data-r="${r}" data-c="${c}">${ch}</div>`).join("")).join("");
    $("#ws-words").innerHTML = s.words.map((w) => `<span class="${w.found ? "got" : ""}">${w.w}</span>`).join("");
    $("#g-clock").textContent = fmtClock(s.time);
    if (s.done) $("#ws-msg").textContent = `All ${s.words.length} found in ${fmtClock(s.time)}.`;
    let start = null, tapStart = null, cur = [];
    const at = (e) => { const t = document.elementFromPoint(e.clientX, e.clientY); return t && t.classList.contains("ws-c") ? { r: Number(t.dataset.r), c: Number(t.dataset.c) } : null; };
    const show = (cells) => {
      el.querySelectorAll(".ws-c.s").forEach((x) => x.classList.remove("s"));
      for (const p of cells || []) el.children[p.r * s.n + p.c]?.classList.add("s");
    };
    const finish = (a, b) => {
      const cells = wsCells(a, b);
      show(null);
      if (!cells || cells.length < 2) return false;
      const str = cells.map((p) => s.grid[p.r][p.c]).join(""), rev = [...str].reverse().join("");
      const w = s.words.find((x) => !x.found && (x.w === str || x.w === rev) &&
        ((x.r0 === a.r && x.c0 === a.c && x.r1 === b.r && x.c1 === b.c) || (x.r0 === b.r && x.c0 === b.c && x.r1 === a.r && x.c1 === a.c)));
      if (!w) return false;
      w.found = true;
      if (s.words.every((x) => x.found)) { s.done = true; st.wsWins++; }
      save(); wsDraw();
      return true;
    };
    el.onpointerdown = (e) => {
      if (s.done) return;
      const p = at(e);
      if (!p) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      start = p; cur = [p]; show(cur);
    };
    el.onpointermove = (e) => { if (!start) return; const p = at(e); if (p) { cur = wsCells(start, p) || cur; show(cur); } };
    el.onpointerup = (e) => {
      if (!start) return;
      const p = at(e) || cur[cur.length - 1], a = start;
      start = null;
      if (p.r === a.r && p.c === a.c) {                         // a tap: first letter, then last
        if (tapStart && !(tapStart.r === p.r && tapStart.c === p.c)) { const ts = tapStart; tapStart = null; if (!finish(ts, p)) show(null); }
        else { tapStart = p; show([p]); }
        return;
      }
      tapStart = null;
      finish(a, p);
    };
  }

  // =====================================================================
  function render() {
    const r = root();
    if (!r) return;
    document.onkeydown = null;
    const pages = { home: homePage, sudoku: sudokuPage, solitaire: solitairePage, chess: chessPage, nono: nonoPage, words: wsPage };
    (pages[page] || homePage)(r);
    wireBack(r);
  }

  window.DriftleafPlay = {
    open() { render(); },
    // test hooks
    _sudoku: { sudokuNew, sudokuSolve },
    _chess: { fenParse, legalMoves, makeMove, perft, uci },
    _nono: { nonoNew, nonoSolvable },
    _ws: { wsNew },
    _sol: { solNew },
    _st: st,
  };
})();
