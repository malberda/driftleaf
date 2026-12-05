/* Driftleaf · Rest — soundscapes, journal, read-aloud, story prompts. Everything works offline.
 *
 * Soundscapes: rain, ocean, wind, stream, fire and coloured noise are synthesised here (no
 * downloads). The chosen mix is rendered into one seamless WAV loop and played through a plain
 * <audio> element, which iOS keeps playing when the screen locks (Web Audio would be paused).
 * Whale recordings (public domain / CC0) are small files in data/sounds/, decoded and mixed in.
 */
(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const KEY = "driftleaf.rest";
  const JKEY = "driftleaf.journal";
  const DATA_CACHE = "driftleaf-data";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  const st = Object.assign({ mix: { rain: 70 }, rec: "", timer: 30, rate: 0.8, voice: "", under: false, read: "poetry-short", readTimer: 30,
    volume: 30, voiceVolume: 60 },
    load(KEY, {}));
  const saveSt = () => store(KEY, st);
  if (!st.volV) { st.volume = 30; st.voiceVolume = 60; st.volV = 1; saveSt(); }
  let journal = load(JKEY, []);
  const saveJournal = () => store(JKEY, journal);

  const root = () => $("#view-rest");
  const scroller = () => $("#scroller");
  let page = "home";
  function go(p, arg) {
    page = p;
    render(arg);
    scroller().scrollTop = 0;
  }

  // =====================================================================
  // Sound synthesis
  // =====================================================================
  const SR = 22050;          // plenty for noise-based sounds, half the memory of 44.1k
  const LOOP = 60;           // seconds per generated loop
  const XFADE = 2;           // seconds of crossfade that make each loop seamless

  function rng(seed) {      // mulberry32: same seed, same sound
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const white = (n, r) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = r() * 2 - 1; return o; };
  function pink(n, r) {      // Paul Kellet's filter
    const o = new Float32Array(n);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = r() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      o[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    }
    return o;
  }
  function brown(n, r) {
    const o = new Float32Array(n);
    let b = 0;
    for (let i = 0; i < n; i++) { b = (b + 0.02 * (r() * 2 - 1)) / 1.02; o[i] = b * 3.5; }
    return o;
  }
  function lowpass(x, fc) {  // one-pole; fc may be a number or a per-sample function
    const o = new Float32Array(x.length);
    let y = 0, a = Math.exp((-2 * Math.PI * (typeof fc === "number" ? fc : 1000)) / SR);
    for (let i = 0; i < x.length; i++) {
      if (typeof fc === "function" && (i & 31) === 0) a = Math.exp((-2 * Math.PI * fc(i)) / SR);
      y = (1 - a) * x[i] + a * y; o[i] = y;
    }
    return o;
  }
  function highpass(x, fc) { const l = lowpass(x, fc); for (let i = 0; i < x.length; i++) l[i] = x[i] - l[i]; return l; }
  function bandpass(x, f0, q) { // RBJ biquad; f0 may vary per sample (coefficients updated every 32)
    const o = new Float32Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0, b2, a1, a2;
    const coef = (f) => {
      const w = (2 * Math.PI * f) / SR, al = Math.sin(w) / (2 * q), a0 = 1 + al;
      b0 = al / a0; b2 = -al / a0; a1 = (-2 * Math.cos(w)) / a0; a2 = (1 - al) / a0;
    };
    coef(typeof f0 === "number" ? f0 : f0(0));
    for (let i = 0; i < x.length; i++) {
      if (typeof f0 === "function" && (i & 31) === 0) coef(f0(i));
      const y = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = y; o[i] = y;
    }
    return o;
  }
  // Slow smooth random curve in 0..1 (for gusts, intensity drifts)
  function drift(n, r, seconds) {
    const step = Math.max(1, Math.round(seconds * SR)), pts = [];
    for (let i = 0; i <= Math.ceil(n / step) + 1; i++) pts.push(r());
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.floor(i / step), t = (i % step) / step, s = t * t * (3 - 2 * t);
      o[i] = pts[k] * (1 - s) + pts[k + 1] * s;
    }
    return o;
  }
  function addBurst(o, at, len, amp, r, hp) { // decaying noise burst (droplet, crackle)
    let prev = 0;
    for (let j = 0; j < len && at + j < o.length; j++) {
      const w = r() * 2 - 1, v = hp ? w - prev : w; prev = w;
      o[at + j] += v * amp * Math.exp((-5 * j) / len);
    }
  }

  const GEN = {
    rain(n, r) {
      const base = lowpass(highpass(pink(n, r), 500), 7000), int = drift(n, r, 6);
      for (let i = 0; i < n; i++) base[i] *= 0.6 + 0.4 * int[i];
      const drops = Math.round((n / SR) * 70);
      for (let k = 0; k < drops; k++)
        addBurst(base, Math.floor(r() * n), Math.round(SR * (0.002 + r() * 0.008)), 0.15 + r() * 0.5, r, true);
      return base;
    },
    ocean(n, r) {
      const env = new Float32Array(n);
      for (let t = 0; t < n;) {                       // one wave every 8-12 s
        const len = Math.round(SR * (8 + r() * 4)), peak = 0.55 + r() * 0.45, rise = 0.4;
        for (let j = 0; j < len && t + j < n; j++) {
          const p = j / len;
          env[t + j] = Math.max(env[t + j], peak * (p < rise ? Math.sin((p / rise) * Math.PI / 2) ** 2 : Math.exp(-4 * (p - rise))));
        }
        t += Math.round(len * (0.75 + r() * 0.2));
      }
      const roar = lowpass(brown(n, r), (i) => 250 + 1100 * env[i]);
      const wash = lowpass(highpass(white(n, r), 1500), 6000);
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) o[i] = roar[i] * (0.3 + 0.7 * env[i]) + wash[i] * env[i] * env[i] * 0.35;
      return o;
    },
    wind(n, r) {
      const gust = drift(n, r, 3.5), slow = drift(n, r, 11);
      const band = bandpass(pink(n, r), (i) => 220 + 600 * gust[i] * slow[i], 1.3);
      const rumble = lowpass(brown(n, r), 140);
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) o[i] = band[i] * (0.25 + 0.75 * gust[i]) * 3 + rumble[i] * 0.3;
      return o;
    },
    stream(n, r) {
      const hi = bandpass(white(n, r), 2400, 0.9), mid = bandpass(white(n, r), 900, 1.2);
      const g1 = drift(n, r, 0.06), g2 = drift(n, r, 0.11), low = lowpass(brown(n, r), 300);
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) o[i] = hi[i] * g1[i] ** 2 * 1.6 + mid[i] * g2[i] ** 2 * 1.4 + low[i] * 0.25;
      return o;
    },
    fire(n, r) {
      const roar = lowpass(brown(n, r), 260), flick = drift(n, r, 0.7);
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) o[i] = roar[i] * (0.5 + 0.5 * flick[i]) * 0.5;
      const busy = drift(n, r, 4);
      for (let i = 0; i < n;) {
        i += Math.round(SR / (3 + 22 * busy[Math.min(i, n - 1)]) * (0.3 + r() * 1.4));
        const pops = 1 + Math.floor(r() * 5);
        for (let p = 0; p < pops; p++)
          addBurst(o, i + Math.floor(r() * SR * 0.03), Math.round(SR * (0.0005 + r() * 0.004)), 0.2 + r() * 0.9, r, true);
      }
      return o;
    },
    white: (n, r) => white(n, r),
    pink: (n, r) => pink(n, r),
    brown: (n, r) => brown(n, r),
  };

  const SOUNDS = [
    { id: "rain", label: "Rain" }, { id: "ocean", label: "Ocean waves" }, { id: "wind", label: "Wind" },
    { id: "stream", label: "Stream" }, { id: "fire", label: "Crackling fire" },
    { id: "brown", label: "Brown noise" }, { id: "pink", label: "Pink noise" }, { id: "white", label: "White noise" },
  ];
  const RECORDINGS = [
    { id: "whales", label: "Whales & dolphins", file: "data/sounds/whales-dolphins.m4a", kb: 1300,
      credit: "Wilfredo Rodríguez, Nueva Esparta, Venezuela · CC0" },
    { id: "humpback", label: "Humpback song", file: "data/sounds/humpback.m4a", kb: 270,
      credit: "Spyrogumas · CC0" },
  ];

  function normalise(x, rms = 0.12) {
    let s = 0;
    for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    const k = rms / Math.sqrt(s / x.length || 1);
    for (let i = 0; i < x.length; i++) x[i] *= k;
    return x;
  }
  // Generate len seconds + crossfade, then fold the tail onto the head: a seamless loop.
  function seamless(buf, n) {
    const f = buf.length - n, o = buf.slice(0, n);
    for (let i = 0; i < f; i++) {
      const t = i / f;
      o[i] = buf[i] * Math.sqrt(t) + buf[n + i] * Math.sqrt(1 - t);
    }
    return o;
  }
  const layers = new Map();
  function layer(id, seconds) {
    const k = id + "|" + seconds;
    if (!layers.has(k)) {
      const n = Math.round(seconds * SR), r = rng([...id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
      layers.set(k, normalise(seamless(GEN[id](n + XFADE * SR, r), n)));
    }
    return layers.get(k);
  }

  async function cachedFetch(url) {
    if ("caches" in window) {
      const hit = await caches.match(url);
      if (hit) return hit;
      const res = await fetch(url);
      if (res.ok) await (await caches.open(DATA_CACHE)).put(url, res.clone());
      return res;
    }
    return fetch(url);
  }
  const recordings = new Map();
  async function recording(rec) {
    if (recordings.has(rec.id)) return recordings.get(rec.id);
    const bytes = await (await cachedFetch(rec.file)).arrayBuffer();
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new AC(1, SR, SR);
    const audio = await new Promise((ok, no) => ctx.decodeAudioData(bytes, ok, no));
    const src = audio.getChannelData(0), ratio = audio.sampleRate / SR;
    const n = Math.floor(src.length / ratio) - XFADE * SR, buf = new Float32Array(n + XFADE * SR);
    for (let i = 0; i < buf.length; i++) {           // linear resample to SR
      const p = i * ratio, j = Math.floor(p), t = p - j;
      buf[i] = (src[j] || 0) * (1 - t) + (src[j + 1] || 0) * t;
    }
    const out = normalise(seamless(buf, n), 0.14);
    recordings.set(rec.id, out);
    return out;
  }

  function wav(samples) {                             // 16-bit mono PCM
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return new Blob([buf], { type: "audio/wav" });
  }

  // Mix the current selection into one loop. Generated layers are 60 s; with a recording the
  // loop is the recording's length and generated layers are made to divide it evenly.
  async function renderMix(fadeSeconds) {
    const active = SOUNDS.filter((s) => (st.mix[s.id] || 0) > 0);
    const rec = RECORDINGS.find((x) => x.id === st.rec);
    let recBuf = null, n = LOOP * SR, genSeconds = LOOP;
    if (rec) {
      recBuf = await recording(rec);
      n = recBuf.length;
      const secs = n / SR;
      genSeconds = secs <= 90 ? secs : secs / Math.round(secs / LOOP);
    }
    if (!active.length && !rec) return null;
    await new Promise((r) => setTimeout(r, 0));
    const len = fadeSeconds ? fadeSeconds * SR : n;
    const out = new Float32Array(len);
    for (const s of active) {
      const L = layer(s.id, genSeconds), g = (st.mix[s.id] / 100) ** 1.5;
      for (let i = 0; i < len; i++) out[i] += L[i % L.length] * g;
      await new Promise((r) => setTimeout(r, 0));
    }
    if (recBuf) {
      const g = ((st.mix[rec.id] ?? 80) / 100) ** 1.5;
      for (let i = 0; i < len; i++) out[i] += recBuf[i % recBuf.length] * g;
    }
    // Loudness = each sound's slider x the Volume slider. Every layer is pre-normalised to the
    // same level (0.12 RMS), so a fixed scale keeps the per-sound sliders meaningful (turning
    // rain down makes it quieter, not just quieter than the ocean). iOS ignores a web page's own
    // volume control, so the level is built into the audio itself. Volume 30 (the default) puts
    // one sound at 70% around -43 dBFS; 100 around -26 dBFS; 5 is barely there. Peaks
    // (raindrops, crackles) are rounded off with a soft limiter.
    const v = Math.max(0.02, (st.volume ?? 30) / 100);
    const k = (0.0006 + 0.07 * v * v) / 0.12 / 0.59;   // 0.59 = a 70% slider's gain (0.7^1.5)
    for (let i = 0; i < len; i++) out[i] = Math.tanh(out[i] * k * 1.1) / 1.1 * (fadeSeconds ? 1 - i / len : 1);
    return wav(out);
  }

  // ---------------------------------------------------------------------
  // Player: one <audio> element, a sleep timer, lock-screen controls
  // ---------------------------------------------------------------------
  const audio = new Audio();
  audio.loop = true;
  audio.setAttribute("playsinline", "");
  let audioURL = null, playing = false, deadline = 0, fading = false, rendering = 0;

  function mixName() {
    const names = SOUNDS.filter((s) => st.mix[s.id] > 0).map((s) => s.label);
    const rec = RECORDINGS.find((x) => x.id === st.rec);
    if (rec) names.unshift(rec.label);
    return names.join(" + ") || "Nothing selected";
  }
  async function loadMix(fadeSeconds) {
    const token = ++rendering;
    const blob = await renderMix(fadeSeconds);
    if (token !== rendering) return false;           // a newer change superseded this one
    if (!blob) return false;
    const pos = audio.currentTime || 0;
    if (audioURL) URL.revokeObjectURL(audioURL);
    audioURL = URL.createObjectURL(blob);
    audio.loop = !fadeSeconds;
    audio.src = audioURL;
    if (!fadeSeconds && pos) audio.addEventListener("loadedmetadata", () => {
      try { audio.currentTime = pos % (audio.duration || 1); } catch {}
    }, { once: true });
    return true;
  }
  let silentURL = null;
  async function play() {
    // iOS only allows play() inside the tap: start a short silent clip synchronously, then
    // swap in the real mix once it has been rendered (the element stays unlocked).
    if (!silentURL) silentURL = URL.createObjectURL(wav(new Float32Array(SR / 4)));
    audio.src = silentURL;
    audio.loop = true;
    audio.play().catch(() => {});
    playing = true;
    fading = false;
    deadline = st.timer ? Date.now() + st.timer * 60000 : 0;
    updatePlayer("Mixing…");
    const ok = await loadMix();
    if (!ok) { playing = false; updatePlayer(); return; }
    try { await audio.play(); } catch { playing = false; }
    mediaSession();
    updatePlayer();
  }
  function stop() {
    playing = false; fading = false; deadline = 0;
    audio.pause();
    updatePlayer();
  }
  async function remix() {
    if (!playing) return updatePlayer();
    updatePlayer("Mixing…");
    if (await loadMix()) { try { await audio.play(); } catch {} }
    mediaSession();
    updatePlayer();
  }
  function tick() {
    if (!playing || !deadline) return;
    const left = deadline - Date.now();
    if (left <= 60000 && !fading) {                  // last minute: switch to a fading-out render
      fading = true;
      loadMix(Math.max(5, Math.round(left / 1000))).then((ok) => ok && audio.play().catch(() => {}));
    }
    if (left <= 0) stop();
    updatePlayer();
  }
  audio.addEventListener("ended", () => { if (fading) stop(); });
  audio.addEventListener("timeupdate", tick);
  setInterval(tick, 1000);
  document.addEventListener("visibilitychange", tick);

  function mediaSession() {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: mixName(), artist: "Driftleaf · Rest",
      artwork: [{ src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }] });
    navigator.mediaSession.setActionHandler("play", () => play());
    navigator.mediaSession.setActionHandler("pause", () => stop());
    try { navigator.mediaSession.setActionHandler("stop", () => stop()); } catch {}
  }
  function fmtLeft(ms) {
    const m = Math.max(0, Math.ceil(ms / 60000));
    return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
  }
  function updatePlayer(msg) {
    const b = $("#snd-play"), s = $("#snd-status"), mini = $("#rest-now");
    const text = msg || (playing ? (fading ? "Fading out…" : `Playing: ${mixName()}`) + (deadline ? ` · stops in ${fmtLeft(deadline - Date.now())}` : "") : "");
    if (b) b.textContent = playing ? "Stop" : "Play";
    if (s) s.textContent = text;
    if (mini) { mini.hidden = !playing; mini.textContent = text; }
    const nb = $("#night-sound");
    if (nb) nb.textContent = playing ? "Sound on" : "Sound off";
  }

  // =====================================================================
  // Journal prompts and story prompts (written for Driftleaf)
  // =====================================================================
  const PROMPTS = {
    "Gratitude": [
      "What is one small thing from today you'd like to remember?",
      "Who made your life a little easier this week, and how?",
      "Describe a meal you were genuinely glad to eat.",
      "What is something your body did for you today?",
      "Name a place you're thankful exists. What does it give you?",
      "What's a skill you have now that you once didn't?",
      "Write about an object you own that you'd be sad to lose.",
      "What made you laugh recently?",
      "What is a comfort you often take for granted?",
      "Write a thank-you note you'll never send.",
      "What in your life is better than it was a year ago?",
      "Which song, book or film arrived at exactly the right time?",
    ],
    "Reflection": [
      "What has been taking up the most space in your head lately?",
      "What would you tell yourself from one year ago?",
      "What is something you changed your mind about?",
      "When did you last feel completely like yourself?",
      "What are you avoiding, and what would happen if you stopped?",
      "Describe a decision you're glad you made.",
      "What does a good ordinary day look like for you?",
      "Which of your habits would you like to keep forever?",
      "What are you carrying that you could put down?",
      "What did you learn from the last thing that went wrong?",
      "What do you want more of, and less of?",
      "When do you feel most patient? Least?",
      "What question do you wish someone would ask you?",
    ],
    "Memory": [
      "Describe the kitchen you grew up with.",
      "Write about the first place that felt like yours.",
      "What smell takes you straight back somewhere?",
      "Write about a teacher you still think about.",
      "Describe a summer you remember in detail.",
      "What's the best journey you've ever taken?",
      "Write about a time you were brave without meaning to be.",
      "Describe a friendship from childhood.",
      "What was a turning point that felt small at the time?",
      "Write about a time you got lost.",
      "Recall a conversation that changed how you saw something.",
      "Describe a photograph you wish existed.",
    ],
    "Travel": [
      "Where are you going, and what do you hope to find there?",
      "Describe what you can see from where you're sitting, in detail.",
      "Write about the strangest place you've ever slept.",
      "What do you always pack, and why?",
      "Describe a city using only sounds and smells.",
      "Who are the people around you right now? Invent one of their stories.",
      "What do you miss about home when you're away?",
      "Write about a stranger who was kind to you while travelling.",
      "If you could wake up anywhere tomorrow, where would it be?",
      "Describe the light outside the window.",
      "What's a place you've been that you'd like to return to, and what would you do?",
    ],
    "Feelings": [
      "How are you, honestly, right now? Write it without tidying it up.",
      "What's worrying you? Write it all down, then write what you can control.",
      "Describe your mood as weather.",
      "What would make tomorrow feel a little lighter?",
      "What do you need to hear today?",
      "When did you last feel at peace? What was around you?",
      "Write about something that's been frustrating you, then about what it says you care about.",
      "What are you looking forward to, however small?",
      "What's one kind thing you could do for yourself this week?",
      "Write down three things that are going okay.",
      "Who do you feel safe with? What do they do?",
    ],
    "Imagination": [
      "Describe your ideal house, room by room.",
      "If you had a year off with money taken care of, how would you spend it?",
      "Invent a holiday and describe how people celebrate it.",
      "Write a letter to yourself in ten years.",
      "If you could master one skill overnight, which, and what would you do first?",
      "Describe a perfect slow Sunday.",
      "What would you put in a small museum about your life?",
      "Write the opening line of a book you'd love to read.",
      "If your life had a soundtrack, what's playing right now?",
      "Design a garden. What grows there, and who visits?",
      "Imagine a conversation with someone from history. What do you ask?",
    ],
    "People": [
      "Who do you admire, and what exactly is it about them?",
      "Write about someone you've lost touch with.",
      "Who taught you something without knowing it?",
      "What's the kindest thing anyone has said to you?",
      "Describe someone you love doing something ordinary.",
      "Who could you reach out to this week?",
      "What do your friends rely on you for?",
      "Write about a family tradition, real or one you'd like to start.",
      "Who would you like to know better, and why?",
    ],
  };
  const STORY = {
    who: ["a retired lighthouse keeper", "a night-shift baker", "a cartographer who has never left town", "twins who swapped lives",
      "a beekeeper with a secret", "a translator of a dead language", "the last passenger on a night train", "a clockmaker's apprentice",
      "a ghost who is afraid of the dark", "a detective who can't read", "an astronaut back after ten years", "a librarian who collects lost notes",
      "a ferry captain on her final crossing", "a boy who can hear plants", "a famous chef who has lost his sense of taste", "a fox who wants to be a dog",
      "a cleaner in a museum after hours", "a postwoman on a remote island", "an old man who builds kites", "a forger who regrets one painting"],
    where: ["in a town where it has rained for a year", "on a ship that never docks", "in a hotel at the edge of a desert", "beneath a frozen lake",
      "in a city that rearranges itself each night", "on the last day of a long summer", "in a lighthouse during a storm", "in a forest with no birds",
      "on a train crossing the mountains", "in a bookshop that only opens at midnight", "on a moon colony's first winter", "in a village with no mirrors",
      "at a wedding where nobody knows the couple", "in a hospital at 3 a.m.", "on an island that appears once a decade", "in a house with one locked room"],
    what: ["a letter that arrives forty years late", "a key with no lock", "a recipe in an unknown hand", "a map with one street missing",
      "a photograph of someone who was never there", "a music box that plays a new tune each night", "a stolen violin", "a jar of seawater",
      "a compass that points to people", "a coat with someone else's memories in the pockets", "a seed that grows overnight", "an unfinished chess game"],
    turn: ["Nobody is lying, but nothing is true.", "Someone has been waiting for this moment their whole life.", "The ending is a beginning.",
      "It's told by the least important character.", "It all happens in a single hour.", "The villain is right.", "Something lost is found, but changed.",
      "It's told backwards.", "Kindness is the twist.", "Write it as a series of letters.", "The weather is a character.", "It ends with a door opening."],
  };
  const pickOf = (a) => a[Math.floor(Math.random() * a.length)];
  function randomPrompt(cat) {
    const cats = Object.keys(PROMPTS), c = cat && PROMPTS[cat] ? cat : pickOf(cats);
    return { cat: c, text: pickOf(PROMPTS[c]) };
  }
  function storyPrompt() {
    return `Write about ${pickOf(STORY.who)}, ${pickOf(STORY.where)}, and ${pickOf(STORY.what)}. ${pickOf(STORY.turn)}`;
  }

  // =====================================================================
  // Read to me: the phone's own voices, slowly, with a night screen
  // =====================================================================
  const READS = [
    { id: "poetry-short", label: "A short poem", kind: "poem" },
    { id: "poetry-sonnets", label: "A sonnet", kind: "poem" },
    { id: "poetry-lyric", label: "A longer poem", kind: "poem" },
    { id: "liked", label: "Poems I've liked", kind: "poem" },
    { id: "stories-short", label: "A short story", kind: "story" },
  ];
  let reading = null;    // { queue, i, item, until, wake, paused }
  const speech = window.speechSynthesis;
  function voices() {
    return (speech?.getVoices() || []).filter((v) => /^en(-|_|$)/i.test(v.lang));
  }
  function chosenVoice() {
    const vs = voices();
    return vs.find((v) => v.name === st.voice) || vs.find((v) => /enhanced|premium|natural/i.test(v.name)) ||
      vs.find((v) => v.localService) || vs[0] || null;
  }
  function segmentsFor(item, text) {
    const segs = [{ t: `${item.t}${item.a ? ", by " + item.a : ""}.`, pause: 1400, show: item.t }];
    if (item.type === "poem") {
      for (const line of item.l) {
        if (!line.trim()) { if (segs.length) segs[segs.length - 1].pause = 1300; continue; }
        segs.push({ t: line.trim(), pause: 450, show: line.trim() });
      }
    } else {
      for (const p of text.split("\n\n")) {
        if (p.startsWith("# ")) { segs.push({ t: p.slice(2), pause: 1500, show: p.slice(2) }); continue; }
        const sentences = p.match(/[^.!?]+[.!?]+["'’”)]*\s*|[^.!?]+$/g) || [p];
        let buf = "";
        for (const s of sentences) {
          if ((buf + s).length > 220 && buf) { segs.push({ t: buf.trim(), pause: 250, show: buf.trim() }); buf = ""; }
          buf += s;
        }
        if (buf.trim()) segs.push({ t: buf.trim(), pause: 900, show: buf.trim() });
      }
    }
    segs[segs.length - 1].pause = 2500;
    return segs;
  }
  function speakNext() {
    if (!reading || reading.paused) return;
    const seg = reading.queue[reading.i];
    if (!seg && reading.loading) { reading.timer = setTimeout(speakNext, 300); return; }
    if (!seg) return nextPiece();
    const u = new SpeechSynthesisUtterance(seg.t);
    u.rate = st.rate; u.pitch = 0.95; u.volume = (st.voiceVolume ?? 60) / 100;
    const v = chosenVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    const mine = reading;
    u.onend = u.onerror = () => {
      if (reading !== mine || mine.paused) return;
      mine.i++;
      mine.timer = setTimeout(speakNext, seg.pause);
    };
    const line = $("#night-line");
    if (line) line.textContent = seg.show;
    speech.speak(u);
  }
  async function nextPiece() {
    if (!reading) return;
    if (!reading.until || Date.now() >= reading.until) return stopReading();
    const it = pickReadable(st.read, reading.item?.id);
    if (!it) return stopReading();
    startPiece(it);
  }
  async function startPiece(it) {
    reading.item = it; reading.i = 0;
    $("#night-title").textContent = it.t;
    $("#night-by").textContent = it.a || "";
    reading.queue = [{ t: `${it.t}${it.a ? ", by " + it.a : ""}.`, pause: 1400, show: it.t }];
    if (it.type === "story") {
      const mine = reading;
      mine.loading = true;
      speakNext();                                  // speak the title now (inside the tap on iOS)
      try {
        const text = await window.Driftleaf.storyText(it);
        if (reading === mine) mine.queue = segmentsFor(it, text);
      } catch {
        if (reading === mine) mine.queue.push({ t: "This story hasn't been saved for offline yet.", pause: 1000, show: "Not saved yet" });
      }
      mine.loading = false;
      return;
    }
    reading.queue = segmentsFor(it, "");
    speakNext();
  }
  let readables = { byGenre: {}, liked: [] };   // refreshed when the Read page opens
  function pickReadable(source, notId) {
    const r = readables;
    let pool = source === "liked" ? r.liked : r.byGenre[source] || [];
    if (source === "poetry-lyric") pool = pool.filter((p) => p.l.filter((l) => l.trim()).length <= 60);
    pool = pool.filter((p) => p.id !== notId);
    return pool.length ? pickOf(pool) : null;
  }
  function startReading() {
    // Everything up to the first utterance runs synchronously: iOS only lets speech start in a tap.
    const it = pickReadable(st.read);
    if (!it || !speech) return;
    if (speech.speaking) speech.cancel();
    reading = { queue: [], i: 0, item: null, paused: false,
      until: st.readTimer ? Date.now() + st.readTimer * 60000 : 0 };
    showNight(true);
    if (st.under && !playing) play();
    startPiece(it);
    const r = reading;
    navigator.wakeLock?.request("screen").then((w) => { if (reading === r) r.wake = w; else w.release(); }).catch(() => {});
  }
  function stopReading() {
    if (!reading) return;
    clearTimeout(reading.timer);
    try { reading.wake?.release(); } catch {}
    reading = null;
    speech?.cancel();
    showNight(false);
  }
  function pauseReading() {
    if (!reading) return;
    reading.paused = !reading.paused;
    clearTimeout(reading.timer);
    if (reading.paused) speech.cancel(); else speakNext();
    $("#night-pause").textContent = reading.paused ? "Resume" : "Pause";
  }
  document.addEventListener("visibilitychange", async () => {
    if (reading && document.visibilityState === "visible") {
      try { reading.wake = await navigator.wakeLock?.request("screen"); } catch {}
    }
  });

  function showNight(on) {
    let el = $("#rest-night");
    if (!on) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement("div");
      el.id = "rest-night";
      el.innerHTML =
        '<div class="night-text"><p id="night-title" class="night-title"></p><p id="night-by" class="night-by"></p>' +
        '<p id="night-line" class="night-line"></p></div>' +
        '<div class="night-controls"><p id="night-left" class="night-left"></p>' +
        '<div class="night-buttons"><button id="night-pause">Pause</button><button id="night-next">Next</button>' +
        '<button id="night-sound"></button><button id="night-stop">Stop</button></div>' +
        '<p class="night-hint">Tap anywhere to dim or show controls</p></div>';
      document.body.appendChild(el);
      el.addEventListener("click", (e) => { if (!e.target.closest("button")) el.classList.toggle("dim"); });
      $("#night-pause").onclick = pauseReading;
      $("#night-next").onclick = () => { if (!reading) return; clearTimeout(reading.timer); speech.cancel();
        reading.paused = false; $("#night-pause").textContent = "Pause"; reading.i = reading.queue.length; nextPiece(); };
      $("#night-stop").onclick = () => { stopReading(); };
      $("#night-sound").onclick = () => (playing ? stop() : play());
    }
    updatePlayer();
  }
  setInterval(() => {
    const el = $("#night-left");
    if (!el || !reading) return;
    el.textContent = reading.until ? `Stops in ${fmtLeft(reading.until - Date.now())} (after the current piece)` : "Stops at the end of this piece";
  }, 1000);

  // =====================================================================
  // Pages
  // =====================================================================
  function render(arg) {
    const r = root();
    if (!r) return;
    const pages = { home: homePage, sounds: soundsPage, journal: journalPage, entry: entryPage, read: readPage, story: storyPage };
    (pages[page] || homePage)(r, arg);
    r.querySelectorAll("[data-go]").forEach((b) => {
      b.onclick = () => (b.dataset.go === "realms" ? window.Driftleaf.show("realms") : go(b.dataset.go));
    });
    updatePlayer();
  }

  function homePage(r) {
    const n = journal.length;
    r.innerHTML = `
      <button class="back" data-go="realms">← Driftleaf</button>
      <h2 class="realm-title">Rest</h2>
      <p class="realm-sub">Slow down, write something, drift off.</p>
      <p id="rest-now" class="rest-now" hidden></p>
      <div class="rest-tiles">
        <button class="rest-tile" data-go="sounds"><span class="rt-name">Soundscapes</span>
          <span class="rt-blurb">Rain, ocean, wind, fire, whale song. Mix them, set a sleep timer.</span></button>
        <button class="rest-tile" data-go="journal"><span class="rt-name">Journal</span>
          <span class="rt-blurb">A prompt to write to. Kept on this phone only${n ? ` · ${n} ${n === 1 ? "entry" : "entries"}` : ""}.</span></button>
        <button class="rest-tile" data-go="read"><span class="rt-name">Read to me</span>
          <span class="rt-blurb">Poems and short stories read slowly aloud, with a night screen.</span></button>
        <button class="rest-tile" data-go="story"><span class="rt-name">Story prompts</span>
          <span class="rt-blurb">A spark for a short story when you feel like writing one.</span></button>
      </div>`;
  }

  function soundsPage(r) {
    const row = (s, rec) => {
      const on = rec ? st.rec === s.id : (st.mix[s.id] || 0) > 0;
      const val = rec ? st.mix[s.id] ?? 80 : st.mix[s.id] || 0;
      return `<div class="snd${on ? " on" : ""}" data-id="${s.id}" data-rec="${rec ? 1 : ""}">
        <button class="snd-name">${esc(s.label)}${rec ? `<small>${s.kb >= 1000 ? (s.kb / 1000).toFixed(1) + " MB" : s.kb + " KB"} · <span class="snd-saved" data-file="${s.file}"></span></small>` : ""}</button>
        <input type="range" min="5" max="100" value="${on ? val : 60}" aria-label="${esc(s.label)} volume" ${on ? "" : "disabled"}>
      </div>`;
    };
    r.innerHTML = `
      <button class="back" data-go="home">← Rest</button>
      <h2 class="realm-title">Soundscapes</h2>
      <p class="realm-sub">Tap sounds to add them to the mix; slide to set each one's level.</p>
      <h3 class="rest-h">Made on your phone</h3>
      <div class="snd-list">${SOUNDS.map((s) => row(s, false)).join("")}</div>
      <h3 class="rest-h">Recordings <span>(pick one)</span></h3>
      <div class="snd-list">${RECORDINGS.map((s) => row(s, true)).join("")}</div>
      <h3 class="rest-h">Volume</h3>
      <label class="read-rate">Quieter <input id="snd-volume" type="range" min="2" max="100" value="${st.volume}" aria-label="Volume"> Louder</label>
      <h3 class="rest-h">Sleep timer</h3>
      <div class="chips">${[0, 15, 30, 45, 60, 90, 120].map((m) =>
        `<button class="chip${st.timer === m ? " on" : ""}" data-t="${m}">${m ? m + " min" : "Off"}</button>`).join("")}</div>
      <div class="snd-bar"><button id="snd-play" class="btn big">Play</button><p id="snd-status" class="snd-status"></p></div>
      <p class="rest-note">Keeps playing with the screen locked. Recordings download the first time you play them, then work offline. Whale recordings: ${RECORDINGS.map((x) => esc(x.credit)).join("; ")}.</p>`;

    r.querySelectorAll(".snd").forEach((el) => {
      const id = el.dataset.id, rec = !!el.dataset.rec, slider = el.querySelector("input");
      el.querySelector(".snd-name").onclick = () => {
        if (rec) st.rec = st.rec === id ? "" : id;
        else st.mix[id] = (st.mix[id] || 0) > 0 ? 0 : Number(slider.value) || 60;
        if (rec && st.rec) st.mix[id] = Number(slider.value) || 80;
        saveSt();
        render();
        remix();
      };
      slider.oninput = () => { st.mix[id] = Number(slider.value); saveSt(); };
      slider.onchange = () => remix();
    });
    r.querySelectorAll(".chip[data-t]").forEach((c) => {
      c.onclick = () => {
        st.timer = Number(c.dataset.t); saveSt();
        if (playing) { deadline = st.timer ? Date.now() + st.timer * 60000 : 0; fading = false; }
        r.querySelectorAll(".chip[data-t]").forEach((x) => x.classList.toggle("on", x === c));
        updatePlayer();
      };
    });
    $("#snd-play").onclick = () => (playing ? stop() : play());
    $("#snd-volume").oninput = (e) => { st.volume = Number(e.target.value); saveSt(); };
    $("#snd-volume").onchange = () => remix();
    if ("caches" in window) r.querySelectorAll(".snd-saved").forEach(async (s) => {
      s.textContent = (await caches.match(s.dataset.file)) ? "saved" : "downloads when played";
    });
  }

  function journalPage(r, arg) {
    const pr = arg?.prompt || st.prompt || randomPrompt();
    st.prompt = pr; saveSt();
    const fmt = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
    r.innerHTML = `
      <button class="back" data-go="home">← Rest</button>
      <h2 class="realm-title">Journal</h2>
      <div class="prompt-card">
        <p class="pc-cat">${esc(pr.cat)}</p>
        <p class="pc-text">${esc(pr.text)}</p>
        <div class="pc-actions">
          <button class="btn" id="j-write">Write</button>
          <button class="pc-link" id="j-another">Another prompt</button>
          <button class="pc-link" id="j-free">Free write</button>
        </div>
      </div>
      <div class="chips j-cats">${Object.keys(PROMPTS).map((c) => `<button class="chip${c === pr.cat ? " on" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <h3 class="rest-h">Your entries${journal.length ? ` <span>(${journal.length})</span>` : ""}</h3>
      <div class="j-list">${journal.length ? journal.slice().sort((a, b) => b.at - a.at).map((e) =>
        `<button class="j-row" data-id="${e.id}"><span class="j-date">${fmt(e.at)}</span>` +
        `<span class="j-prompt">${esc(e.prompt || "Free write")}</span>` +
        `<span class="j-first">${esc(e.text.slice(0, 110))}${e.text.length > 110 ? "…" : ""}</span></button>`).join("")
        : '<p class="empty">Nothing yet. Entries stay on this phone; nothing is uploaded.</p>'}</div>
      ${journal.length ? '<button class="pc-link j-export" id="j-export">Export all entries as a text file</button>' : ""}`;
    $("#j-write").onclick = () => go("entry", { prompt: pr.text });
    $("#j-free").onclick = () => go("entry", { prompt: "" });
    $("#j-another").onclick = () => { st.prompt = randomPrompt(pr.cat); render(); };
    r.querySelectorAll(".chip[data-cat]").forEach((c) => { c.onclick = () => { st.prompt = randomPrompt(c.dataset.cat); render(); }; });
    r.querySelectorAll(".j-row").forEach((b) => { b.onclick = () => go("entry", { id: b.dataset.id }); });
    const ex = $("#j-export");
    if (ex) ex.onclick = exportJournal;
  }

  function entryPage(r, arg = {}) {
    const existing = arg.id ? journal.find((e) => e.id === arg.id) : null;
    const draft = !existing && st.draft && st.draft.prompt === (arg.prompt ?? "") ? st.draft.text : "";
    const prompt = existing ? existing.prompt : arg.prompt || "";
    r.innerHTML = `
      <button class="back" id="e-back">← Journal</button>
      ${prompt ? `<p class="pc-text e-prompt">${esc(prompt)}</p>` : '<p class="pc-cat">Free write</p>'}
      <textarea id="e-text" class="e-text" placeholder="Start anywhere…">${esc(existing ? existing.text : draft)}</textarea>
      <div class="e-actions">
        <button class="btn" id="e-save">Save</button>
        ${existing ? '<button class="pc-link e-del" id="e-del">Delete entry</button>' : ""}
        <span class="e-hint" id="e-hint">${existing ? "Saved " + new Date(existing.at).toLocaleString() : draft ? "Draft restored" : ""}</span>
      </div>`;
    const ta = $("#e-text");
    const grow = () => { ta.style.height = "auto"; ta.style.height = Math.max(220, ta.scrollHeight) + "px"; };
    grow();
    ta.oninput = () => {
      grow();
      if (!existing) { st.draft = { prompt, text: ta.value }; saveSt(); }
    };
    if (!existing && !draft) setTimeout(() => ta.focus(), 50);
    $("#e-back").onclick = () => go("journal");
    $("#e-save").onclick = () => {
      const text = ta.value.trim();
      if (!text) return go("journal");
      if (existing) { existing.text = text; existing.edited = Date.now(); }
      else journal.push({ id: "j" + Date.now().toString(36), prompt, text, at: Date.now() });
      saveJournal();
      st.draft = null; saveSt();
      go("journal");
    };
    const del = $("#e-del");
    if (del) del.onclick = () => {
      if (!confirm("Delete this journal entry? This can't be undone.")) return;
      journal = journal.filter((e) => e !== existing);
      saveJournal();
      go("journal");
    };
  }

  async function exportJournal() {
    const lines = journal.slice().sort((a, b) => a.at - b.at).map((e) =>
      `${new Date(e.at).toLocaleString()}\n${e.prompt ? "Prompt: " + e.prompt + "\n" : ""}\n${e.text}\n`);
    const text = "Driftleaf journal\n\n" + lines.join("\n----------\n\n");
    const name = `driftleaf-journal-${new Date().toISOString().slice(0, 10)}.txt`;
    const file = new File([text], name, { type: "text/plain" });
    try {
      if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: "Driftleaf journal" });
    } catch (e) { if (e?.name === "AbortError") return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function readPage(r) {
    const rd = await window.Driftleaf.readables();
    readables = rd;
    const count = (id) => id === "liked" ? rd.liked.length : (rd.byGenre[id] || []).length;
    const vs = voices();
    r.innerHTML = `
      <button class="back" data-go="home">← Rest</button>
      <h2 class="realm-title">Read to me</h2>
      <p class="realm-sub">Your phone's own voice reads slowly; the screen goes dark and stays on.</p>
      <h3 class="rest-h">What to read</h3>
      <div class="read-list">${READS.map((o) => {
        const n = count(o.id);
        return `<button class="read-opt${st.read === o.id ? " on" : ""}" data-id="${o.id}" ${n ? "" : "disabled"}>
          <span>${esc(o.label)}</span><small>${n ? n.toLocaleString() + " available" :
            o.id === "liked" ? "Like some poems in Mind first" : "Download " + esc(window.Driftleaf.genreLabel(o.id) || "it") + " in Mind first"}</small></button>`;
      }).join("")}</div>
      <h3 class="rest-h">Keep reading for</h3>
      <div class="chips">${[0, 15, 30, 45, 60].map((m) =>
        `<button class="chip${st.readTimer === m ? " on" : ""}" data-rt="${m}">${m ? m + " min" : "Just one"}</button>`).join("")}</div>
      <h3 class="rest-h">Voice</h3>
      <select id="read-voice" class="read-voice">${vs.length ? vs.map((v) =>
        `<option value="${esc(v.name)}"${chosenVoice() === v ? " selected" : ""}>${esc(v.name)} (${esc(v.lang)})</option>`).join("")
        : "<option>Default voice</option>"}</select>
      <label class="read-rate">Pace <input id="read-rate" type="range" min="0.55" max="1" step="0.05" value="${st.rate}"></label>
      <label class="read-rate">Voice volume <input id="read-vol" type="range" min="10" max="100" step="5" value="${st.voiceVolume}"></label>
      <label class="read-under"><input id="read-under" type="checkbox"${st.under ? " checked" : ""}> Play my soundscape underneath (${esc(mixName())})</label>
      <div class="snd-bar"><button id="read-start" class="btn big"${count(st.read) ? "" : " disabled"}>Start reading</button></div>
      <p class="rest-note">Speech stops if the screen locks, so the reading screen keeps it on, nearly black. Soundscapes keep playing either way.</p>`;
    r.querySelectorAll(".read-opt").forEach((b) => { b.onclick = () => { st.read = b.dataset.id; saveSt(); readPage(r); }; });
    r.querySelectorAll(".chip[data-rt]").forEach((c) => { c.onclick = () => { st.readTimer = Number(c.dataset.rt); saveSt(); readPage(r); }; });
    $("#read-voice").onchange = (e) => { st.voice = e.target.value; saveSt(); };
    $("#read-rate").onchange = (e) => { st.rate = Number(e.target.value); saveSt(); };
    $("#read-vol").onchange = (e) => { st.voiceVolume = Number(e.target.value); saveSt(); };
    $("#read-under").onchange = (e) => { st.under = e.target.checked; saveSt(); };
    $("#read-start").onclick = startReading;
    r.querySelectorAll("[data-go]").forEach((b) => {
      b.onclick = () => (b.dataset.go === "realms" ? window.Driftleaf.show("realms") : go(b.dataset.go));
    });
  }
  if (speech) speech.onvoiceschanged = () => { if (page === "read" && $("#view-rest.active")) render(); };

  function storyPage(r) {
    const p = storyPrompt();
    r.innerHTML = `
      <button class="back" data-go="home">← Rest</button>
      <h2 class="realm-title">Story prompts</h2>
      <div class="prompt-card"><p class="pc-cat">Your prompt</p><p class="pc-text">${esc(p)}</p>
        <div class="pc-actions"><button class="btn" id="s-write">Write it in my journal</button>
        <button class="pc-link" id="s-another">Another</button></div></div>
      <p class="rest-note">Prompts are combined from hand-written pieces, so there are tens of thousands of them.</p>`;
    $("#s-another").onclick = () => render();
    $("#s-write").onclick = () => go("entry", { prompt: p });
  }

  window.DriftleafRest = {
    open() { if (!$("#rest-night")) render(); },
    home() { go("home"); },
    // test hook: render a mix without playing it
    async _render(mix, rec, fade) {
      const keep = [st.mix, st.rec];
      st.mix = mix; st.rec = rec || "";
      try { return await renderMix(fade); } finally { [st.mix, st.rec] = keep; }
    },
  };
})();
