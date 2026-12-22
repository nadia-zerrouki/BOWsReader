// BOWsReader: reading, listening, find, bookmarks and syncing.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var S = window.Store, G = window.Google, A = window.ChapterAudio, E = window.Edits;

  // ---------- state ----------
  var books = [];          // [{docId, rev, book, label, chapters:[{id,title,num,text}]}]
  var notes = S.blank();   // bookmarks, stars, reading place: shared between devices
  var lib = { order: [], current: "", settings: { rate: 1 } };
  var chapters = {};       // id -> {title, text, label, idx, bookmarks:[{i,s,label}], approved}
  var sentences = [];      // {text, el, p}
  var paraStart = [];
  var idx = 0, curRange = null;
  var playing = false, paused = false, editing = false;
  var webVoices = [], synth = window.speechSynthesis || null, webMiss = 0;
  var touched = false;     // true once the person has moved around since opening the app

  function lsGet(k, d) { try { var v = localStorage.getItem("bows:" + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem("bows:" + k, JSON.stringify(v)); } catch (e) {} }
  function cur() { return chapters[lib.current]; }
  function note(id) { return notes.ch[id] || (notes.ch[id] = {}); }

  // ---------- saving ----------
  var saveTimer = null, pushTimer = null, dirty = false;
  function saveNotes() {
    dirty = true; lsSet("unsent", true); renderSync();
    clearTimeout(saveTimer); saveTimer = setTimeout(flushNotes, 400);
    clearTimeout(pushTimer); pushTimer = setTimeout(pushNotes, 5000);
  }
  function flushNotes() { clearTimeout(saveTimer); return S.set("notes", notes).catch(function () { showNotice("This device could not save your place. Its storage may be full."); }); }
  // Beside "Sync" in the menu: when this device last synced, or that something here has not reached Google yet.
  function unsentEdits() {
    return Object.keys(notes.ch).some(function (id) {
      var n = notes.ch[id], c = chapters[id];
      return (n.back || []).length || (n.ed || []).some(function (e, k) { return !e.sg && c && c.over && c.over.state[k] === "on"; });
    });
  }
  function renderSync() {
    var at = lsGet("synced", 0), d = new Date(at), today = d.toDateString() === new Date().toDateString();
    $("syncTime").textContent = !at ? "Not synced yet" : lsGet("unsent", false) || unsentEdits() ? "Changes waiting"
      : "Synced " + (today ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short" }) + ", ") + d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" });
  }
  function synced() { lsSet("synced", Date.now()); lsSet("unsent", dirty); renderSync(); }
  function saveChapter(id) {
    var c = chapters[id], n = note(id), s = sentences[c.idx];
    n.at = { i: c.idx, s: s ? s.text : "" }; n.atAt = Date.now(); saveNotes();
  }
  function saveBookmarks(id) { var n = note(id); n.bm = chapters[id].bookmarks; n.bmAt = Date.now(); saveNotes(); }

  // ---------- text ----------
  function splitSentences(p) {
    var re = /[^.!?…]+(?:[.!?…]+["”’)\]]*|$)\s*/g;
    var out = (p.match(re) || [p]).filter(function (s) { return s.trim(); });
    return out.length ? out : [p];
  }

  function sentencesOfText(text) {
    var out = [];
    (text || "").split(/\n+/).forEach(function (p) { p = p.trim(); if (p) splitSentences(p).forEach(function (s) { out.push(s.replace(/\*/g, "").trim()); }); });
    return out;
  }
  // The same sentences the page shows, with their paragraph numbers.
  function linesOf(text) {
    var out = []; text.split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (p, pi) { splitSentences(p).forEach(function (s) { out.push({ text: s.replace(/\*/g, "").trim(), p: pi }); }); });
    return out;
  }
  // Finds a remembered sentence again after the text has changed: same place, then same words, then same beginning.
  function locate(arr, i, s, fallback) {
    if (!s) return i < arr.length ? i : fallback;
    if (arr[i] === s) return i;
    var best = -1;
    arr.forEach(function (x, k) { if (x === s && (best < 0 || Math.abs(k - i) < Math.abs(best - i))) best = k; });
    if (best >= 0) return best;
    var h = s.slice(0, 30);
    arr.forEach(function (x, k) { if (h.length > 9 && x.indexOf(h) === 0 && (best < 0 || Math.abs(k - i) < Math.abs(best - i))) best = k; });
    return best >= 0 ? best : fallback;
  }

  // Rebuilds the chapter list from the saved books and the shared notes.
  function assemble() {
    books.sort(function (a, b) { return a.book - b.book; });
    var next = {}; lib.order = [];
    books.forEach(function (b) {
      b.chapters.forEach(function (c) {
        var n = notes.ch[c.id] || {}, arr = null, text = c.text, over = null;
        if (n.ed && n.ed.length) { over = E.apply(E.paras(c.text), n.ed); text = over.paras.join("\n"); over.at.forEach(function (x) { x[0].i = x[1]; }); }
        function list() { return arr || (arr = sentencesOfText(text)); }
        var at = n.at ? locate(list(), n.at.i, n.at.s, Math.max(0, Math.min(n.at.i, list().length - 1))) : 0;
        // A bookmark whose sentence is gone stays on the list, marked, instead of vanishing.
        var bm = (n.bm || []).map(function (k) {
          var i = locate(list(), k.i, k.s, -1);
          return { i: i < 0 ? Math.min(k.i, Math.max(list().length - 1, 0)) : i, s: k.s, label: k.label, lost: i < 0 };
        });
        next[c.id] = { id: c.id, book: b.book, num: c.num, title: c.title, text: text, base: c.text, docId: b.docId, over: over, label: b.label, idx: at, bookmarks: bm, approved: !!n.star };
        lib.order.push(c.id);
      });
    });
    chapters = next;
    if (!chapters[lib.current]) lib.current = chapters[notes.current] ? notes.current : lib.order[0] || "";
    lib.settings.rate = notes.rate || 1;
  }

  // ---------- rendering ----------
  function renderChapterList() {
    var sel = $("chapterSel"), group = null, last = null; sel.innerHTML = "";
    lib.order.forEach(function (id) {
      var c = chapters[id];
      if (c.label !== last) {
        if (group) sel.appendChild(document.createElement("hr"));
        group = document.createElement("optgroup"); group.label = c.label; sel.appendChild(group); last = c.label;
      }
      var o = document.createElement("option"); o.value = id; o.textContent = (c.approved ? "★ " : "") + c.title;
      if (id === lib.current) o.selected = true; group.appendChild(o);
    });
  }
  function paintStar() {
    var c = cur(), h2 = $("chapterTitle"); h2.textContent = c.title;
    if (c.approved) { var st = document.createElement("span"); st.className = "star"; st.textContent = "★ "; st.title = "Approved"; h2.insertBefore(st, h2.firstChild); }
    var sb = $("starBtn"), t = c.approved ? "Approved. Tap to remove the star" : "Mark as approved";
    sb.classList.toggle("on", c.approved); sb.title = t; sb.setAttribute("aria-label", t);
  }
  function build() {
    var c = cur(), reader = $("reader"); reader.innerHTML = ""; paintStar();
    sentences = []; paraStart = []; curRange = null; linked = null;
    c.text.split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (p, pi) {
      var el = document.createElement("p"), it = false, pairs = (p.match(/\*/g) || []).length % 2 === 0; paraStart.push(sentences.length);
      splitSentences(p).forEach(function (s) {
        var span = document.createElement("span"); span.className = "s";
        // Italics can run over several sentences, so they are carried from one to the next.
        s.split("*").forEach(function (part, k) {
          if (k && pairs) it = !it;
          if (!part) return;
          if (it) { var em = document.createElement("em"); em.textContent = part; span.appendChild(em); } else span.appendChild(document.createTextNode(part));
        });
        var i = sentences.length; span._i = i;
        span.addEventListener("click", function () {
          var sel = window.getSelection && window.getSelection();
          if (sel && sel.toString().trim()) return;
          touched = true; jump(i, playing);
        });
        sentences.push({ text: s.replace(/\*/g, "").trim(), el: span, p: pi }); el.appendChild(span);
      });
      reader.appendChild(el);
    });
    idx = Math.max(0, Math.min(c.idx || 0, sentences.length - 1));
    if (c.over) c.over.marks.forEach(function (k) { if (reader.children[k]) reader.children[k].classList.add("ed"); });
    paintBookmarks(); renderBmPanel(); mark(idx, false, true); refreshFind(); renderEdits(); renderSettled(); renderAudio(); readyAudio();
  }
  function paintBookmarks() {
    var on = {}; cur().bookmarks.forEach(function (b) { if (!b.lost) on[b.i] = true; });
    sentences.forEach(function (x, i) { x.el.classList.toggle("bm", !!on[i]); });
  }
  // One list for every chapter, in story order.
  function renderBmPanel() {
    var panel = $("bmPanel"), total = 0; panel.innerHTML = "";
    lib.order.forEach(function (cid) {
      var ch = chapters[cid], list = ch.bookmarks.slice().sort(function (a, b) { return a.i - b.i; });
      if (!list.length) return;
      total += list.length;
      var h = document.createElement("div"); h.className = "bm-head"; h.textContent = ch.title; panel.appendChild(h);
      list.forEach(function (b) {
        var row = document.createElement("div"); row.className = "bm-row";
        var go = document.createElement("button"); go.className = "go"; go.textContent = b.label + (b.lost ? " (this line has changed)" : "");
        go.addEventListener("click", function () {
          touched = true;
          if (cid !== lib.current) { ch.idx = b.i; switchTo(cid); }
          jump(b.i, false);
        });
        var x = document.createElement("button"); x.className = "x"; x.textContent = "×"; x.title = "Remove bookmark"; x.setAttribute("aria-label", "Remove bookmark");
        x.addEventListener("click", function () {
          ch.bookmarks = ch.bookmarks.filter(function (y) { return y.i !== b.i || y.s !== b.s; });
          saveBookmarks(cid); if (cid === lib.current) paintBookmarks(); renderBmPanel();
        });
        row.appendChild(go); row.appendChild(x); panel.appendChild(row);
      });
    });
    if (!total) { var e = document.createElement("div"); e.className = "empty"; e.textContent = "No bookmarks yet. Click a sentence, then press the bookmark button with the +."; panel.appendChild(e); }
    var on = panel.classList.contains("on"), t = (on ? "Hide bookmarks" : "Bookmarks") + (total ? " (" + total + ")" : "");
    $("showBmBtn").title = t; $("showBmBtn").setAttribute("aria-label", t); $("showBmBtn").classList.toggle("on", on);
  }

  function paraOf(i) { return sentences[i] ? sentences[i].p : 0; }

  function mark(i, scroll, quiet) { markRange(i, i, scroll, quiet); }
  function markRange(a, b, scroll, quiet) {
    if (curRange) for (var k = curRange[0]; k <= curRange[1]; k++) if (sentences[k]) sentences[k].el.classList.remove("cur");
    if (!sentences[a]) return;
    for (var j = a; j <= b; j++) if (sentences[j]) sentences[j].el.classList.add("cur");
    curRange = [a, b];
    idx = a;
    if (scroll && !(findOpen && hits.length && playing && !paused)) {
      var el = sentences[a].el, r = el.getBoundingClientRect(), barH = document.querySelector(".bar").offsetHeight;
      var topH = document.querySelector(".topbar").offsetHeight;
      if (r.top < topH + 10 || r.bottom > window.innerHeight - barH - 20) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    var c = cur();
    if (c.idx !== a) { c.idx = a; if (!quiet) saveChapter(lib.current); }
    $("progress").textContent = "¶ " + (paraOf(a) + 1) + "/" + paraStart.length + " · S " + (a + 1) + "/" + sentences.length;
    $("progress").title = "Paragraph " + (paraOf(a) + 1) + " of " + paraStart.length + ", sentence " + (a + 1) + " of " + sentences.length;
  }

  function setIcon() {
    $("playIcon").innerHTML = playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
    $("playBtn").setAttribute("aria-label", playing ? "Pause" : "Play");
    $("stopBtn").classList.toggle("on", playing);
    syncMedia();
  }

  // ---------- headphone and lock-screen controls ----------
  // Phones send headphone buttons to whatever page is playing sound, so a silent loop plays here while reading.
  var silent = null, silentTriedData = false;
  function silentBytes() {
    var sr = 8000, n = sr * 10, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
    function s(o, str) { for (var i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); }
    s(0, "RIFF"); v.setUint32(4, 36 + n, true); s(8, "WAVE"); s(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    s(36, "data"); v.setUint32(40, n, true);
    for (var i = 0; i < n; i++) v.setUint8(44 + i, 128);
    return buf;
  }
  function silentDataUrl() {
    var b = new Uint8Array(silentBytes()), str = "";
    for (var i = 0; i < b.length; i += 4096) str += String.fromCharCode.apply(null, b.subarray(i, i + 4096));
    return "data:audio/wav;base64," + btoa(str);
  }
  function getSilent() {
    if (silent) return silent;
    try {
      silent = new Audio();
      silent.loop = true; silent.preload = "auto"; silent.setAttribute("playsinline", "");
      try { silent.src = URL.createObjectURL(new Blob([silentBytes()], { type: "audio/wav" })); }
      catch (e) { silent.src = silentDataUrl(); silentTriedData = true; }
      silent.addEventListener("error", function () {
        if (silentTriedData) return; silentTriedData = true;
        silent.src = silentDataUrl(); if (playing && !paused) silent.play().catch(function () {});
      });
    } catch (e) { silent = null; }
    return silent;
  }
  function syncMedia() {
    var on = playing && !paused;
    var a = on && mode !== "file" ? getSilent() : silent;
    if (a) {
      if (on && mode !== "file" && a.paused) a.play().catch(function () {});
      else if ((!on || mode === "file") && !a.paused) a.pause();
    }
    var ms = navigator.mediaSession; if (!ms) return;
    try {
      ms.playbackState = on ? "playing" : (playing || paused ? "paused" : "none");
      if (window.MediaMetadata && lib && cur()) {
        var t = cur().title || "Untitled";
        if (!ms.metadata || ms.metadata.title !== t) ms.metadata = new MediaMetadata({ title: t, artist: "BOWsReader" });
      }
    } catch (e) {}
  }
  function mediaHandlers() {
    var ms = navigator.mediaSession; if (!ms) return;
    var h = {
      play: function () { if (!(playing && !paused)) play(); },
      pause: function () { if (playing && !paused) pause(); },
      stop: function () { stop(); },
      nexttrack: function () { stepPara(1); },
      previoustrack: function () { stepPara(-1); }
    };
    Object.keys(h).forEach(function (k) { try { ms.setActionHandler(k, h[k]); } catch (e) {} });
  }

  function setStatus(t) { $("status").textContent = t || ""; }
  function showNotice(t) { var n = $("notice"); n.textContent = t; n.classList.toggle("on", !!t); }

  // ---------- voices ----------
  // The voice is remembered per device, because every device has different ones.
  function findWeb(n) { return webVoices.filter(function (v) { return v.name === n; })[0] || null; }
  function webVoice() { return findWeb(lsGet("voice", "")) || bestWeb(); }
  function renderVoices() {
    var sel = $("voiceSel"); sel.innerHTML = "";
    var own = document.createElement("option"); own.value = ""; own.textContent = "Chapter audio"; sel.appendChild(own);
    var group = document.createElement("optgroup"); group.label = "Voices on this device"; if (webVoices.length) sel.appendChild(group);
    webVoices.forEach(function (v) { var o = document.createElement("option"); o.value = v.name; o.textContent = v.name; group.appendChild(o); });
    if (!webVoices.length) { var o = document.createElement("option"); o.textContent = synth ? "Loading voices…" : "No voices on this device"; sel.appendChild(o); }
    var v = webVoice(); sel.value = lsGet("useDevice", false) && v ? v.name : ""; nameVoice();
  }
  // Best device voice: Australian, then British, then American English; voices stored on the device first.
  function bestWeb() {
    if (!webVoices.length) return null;
    var pref = ["en-au", "en-gb", "en-us"];
    for (var p = 0; p < pref.length; p++) {
      var m = webVoices.filter(function (v) { return (v.lang || "").replace("_", "-").toLowerCase() === pref[p]; });
      if (m.length) return m.filter(function (v) { return v.localService; })[0] || m[0];
    }
    return webVoices[0];
  }
  function loadWebVoices() {
    if (!synth) return;
    var all = []; try { all = synth.getVoices() || []; } catch (e) {}
    if (!all.length) return;
    var en = all.filter(function (v) { return /^en/i.test(v.lang || ""); });
    webVoices = (en.length ? en : all).slice().sort(function (a, b) { return (a.lang + " " + a.name).localeCompare(b.lang + " " + b.name); });
    renderVoices();
  }

  function rangeFor(from) { return [from, sentences.length - 1]; }
  // ---------- playback: browser voices ----------
  var token = 0;
  // Device voice, one sentence at a time. A watchdog moves on if the phone never reports the end of a sentence, so the reading cannot hang.
  function webSpeak(i) {
    if (!synth) { playing = false; setIcon(); setStatus("This browser has no built-in voices."); return; }
    var rg = rangeFor(i); i = rg[0];
    mark(i, true);
    token++; var my = token, started = false, ended = false, t0 = Date.now();
    synth.cancel();
    var text = sentences[i].text;
    var u = new SpeechSynthesisUtterance(text);
    u.rate = lib.settings.rate;
    var v = webVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "en-AU";
    var maxMs = 4000 + text.length * 120 / (lib.settings.rate || 1);
    var watch = setInterval(function () {
      if (my !== token || ended) { clearInterval(watch); return; }
      if (synth.speaking) started = true;
      var el = Date.now() - t0;
      if (el > maxMs && !synth.speaking) next();
      else if (el > maxMs * 3) { synth.cancel(); next(); }
    }, 1000);
    function next() {
      if (ended) return; ended = true; clearInterval(watch);
      if (my !== token || !playing || paused) return;
      webMiss = started ? 0 : webMiss + 1;
      if (webMiss >= 3) { webMiss = 0; playing = false; setIcon(); setStatus("The device voice is not speaking. Press play to try again, or pick another voice."); return; }
      if (idx < sentences.length - 1) webSpeak(idx + 1);
      else { playing = false; setIcon(); autoNext(); }
    }
    u.onstart = function () { started = true; };
    u.onend = next;
    u.onerror = function (e) {
      if (my !== token) return;
      if (e && (e.error === "interrupted" || e.error === "canceled")) return;
      ended = true; clearInterval(watch); playing = false; paused = false; setIcon();
      setStatus("The device voice stopped" + (e && e.error ? " (" + e.error + ")" : "") + ". Press play to continue from the highlight.");
    };
    setTimeout(function () { if (my === token && playing && !paused) synth.speak(u); }, 60);
  }

  // ---------- playback: chapter audio ----------
  // mode is "file" while a chapter's own audio plays, "web" while the device voice does.
  var mode = "web", player = new Audio(), playerSrc = "", linked = null, heldAt = -1, failed = {};
  player.preload = "auto"; player.setAttribute("playsinline", "");
  try { player.preservesPitch = true; player.webkitPreservesPitch = true; } catch (e) {}
  function planOf(id) {
    var c = chapters[id], v = A.setup(notes), key = notes.voiceAt || 0;
    if (!c.plan || c.planKey !== key) { c.plan = A.plan(v, id, c.text, linesOf(c.text)); c.planKey = key; }
    return c.plan;
  }
  function useFile() { return A.has(lib.current) && !failed[lib.current] && !lsGet("useDevice", false); }
  function link(file) {
    if (!linked || linked.file !== file) { var p = planOf(lib.current); linked = { file: file, plan: p, map: A.pair(file.segs, p.segs) }; }
    return linked;
  }
  // Which piece of the audio to start from for a sentence. A sentence newer than the audio starts just after the one before it.
  function pieceFor(i) {
    var g = linked.plan.of[i];
    for (var k = g; k >= 0; k--) if (linked.map.toFile[k] !== undefined) return Math.min(linked.map.toFile[k] + (k < g ? 1 : 0), linked.file.segs.length - 1);
    return 0;
  }
  function setRate() { player.defaultPlaybackRate = player.playbackRate = lib.settings.rate; }
  function fileSpeak(i) {
    var id = lib.current, my = ++token, file = A.ready(id);
    mark(i, true); mode = "file"; heldAt = -1;
    if (!file) {
      // Something has to start inside the tap itself, or a phone refuses the sound that comes after it.
      player.loop = true; playerSrc = "wait"; player.src = silentDataUrl(); player.play().catch(function () {});
      setIcon(); setStatus("Getting this chapter's audio…");
      A.load(id).then(function () { if (my === token && playing) { setStatus(""); fileSpeak(idx); } }, function (e) { if (my === token && playing) fallBack(e && e.notHere ? "This chapter's audio is not on this device yet, so the device voice is reading." : "The chapter audio could not be opened, so the device voice is reading." + detail(e), !(e && e.notHere)); });
      return;
    }
    link(file); player.loop = false;
    if (playerSrc !== file.url) { playerSrc = file.url; player.src = file.url; }
    var t = file.segs[pieceFor(i)].t + 0.01;
    if (player.readyState > 0) player.currentTime = t;
    else player.addEventListener("loadedmetadata", function () { if (my === token) player.currentTime = t; }, { once: true });
    setRate(); setIcon();
    player.play().catch(function (e) { if (my !== token || !playing || (e && e.name === "AbortError")) return; if (e && e.name === "NotAllowedError") { playing = false; setIcon(); setStatus("Press play to continue."); } else fallBack("The chapter audio would not play, so the device voice is reading.", true); });
    var after = neighbour(1); if (after && A.has(after) && !failed[after]) A.load(after).catch(function () {});
    A.release([id, after]);
  }
  function fallBack(why, lasting) { if (lasting) failed[lib.current] = true; player.pause(); webMiss = 0; setIcon(); webSpeak(idx); setStatus(why); }
  // Moves the highlight along with the sound.
  function follow() {
    if (mode !== "file" || !playing || !linked || playerSrc !== linked.file.url || player.seeking || !player.readyState) return;
    var segs = linked.file.segs, t = player.currentTime + 0.02, lo = 0, hi = segs.length - 1;
    while (lo < hi) { var m = (lo + hi + 1) >> 1; if (segs[m].t <= t) lo = m; else hi = m - 1; }
    var g = linked.map.toPage[lo]; if (g === undefined) return;
    var s = linked.plan.segs[g]; if (curRange && curRange[0] === s.a && curRange[1] === s.b) return;
    if (sentences[s.a]) markRange(s.a, s.b, !document.hidden);
  }
  player.addEventListener("timeupdate", follow);
  setInterval(function () { if (playing && mode === "file" && !document.hidden) follow(); }, 80);
  player.addEventListener("ended", function () { if (mode === "file" && playing && playerSrc !== "wait") { playing = false; autoNext(); } });
  player.addEventListener("error", function () { if (mode === "file" && playing && playerSrc !== "wait") { token++; fallBack("The chapter audio stopped, so the device voice is reading.", true); } });
  // A phone call or another app can pause the sound; the buttons then show the truth.
  player.addEventListener("pause", function () { if (mode === "file" && playing && player.paused && !player.ended && playerSrc !== "wait") { playing = false; heldAt = idx; setIcon(); } });
  // Gets the audio of the chapter on the page into place, so play starts at once.
  function readyAudio() {
    var id = lib.current; if (!useFile() || playing || A.ready(id)) return;
    if (A.onDevice(id) || (G.signedIn() && navigator.onLine)) A.load(id).then(renderAudio, function () {});
  }

  // ---------- transport ----------
  function startAt(i) { if (useFile()) fileSpeak(i); else { mode = "web"; webSpeak(i); } }
  function stopAll() { token++; if (synth) synth.cancel(); if (!player.paused) player.pause(); }
  function play() {
    if (!synth && !useFile()) { setStatus("This browser has no built-in voices."); return; }
    touched = true; setStatus("");
    var f = A.ready(lib.current);
    if (heldAt === idx && useFile() && f && playerSrc === f.url) { stopAll(); mode = "file"; playing = true; heldAt = -1; setRate(); setIcon(); player.play().catch(function () { fileSpeak(idx); }); return; }
    stopAll(); webMiss = 0; playing = true; setIcon(); startAt(idx);
    if (!A.has(lib.current) && !lsGet("useDevice", false)) setStatus(notMade());
  }
  function pause() { var h = mode === "file" ? idx : -1; playing = false; stopAll(); setIcon(); applyWaiting(); heldAt = h; }
  function stop() { pause(); }
  function toggle() { if (playing) { pause(); setStatus("Paused. Press play to carry on from the highlight."); } else play(); }
  function jump(i, start) {
    i = Math.max(0, Math.min(i, sentences.length - 1));
    if (playing || start) { stopAll(); playing = true; setIcon(); startAt(i); } else { heldAt = -1; mark(i, true); }
  }
  function stepPara(n) {
    touched = true;
    var p = paraOf(idx);
    jump(n < 0 ? (idx > paraStart[p] ? paraStart[p] : paraStart[Math.max(p - 1, 0)]) : paraStart[Math.min(p + 1, paraStart.length - 1)], false);
  }

  // ---------- chapters ----------
  function switchTo(id) {
    playing = false; stopAll(); setIcon(); applyWaiting(); heldAt = -1;
    if (!chapters[id]) return;
    lib.current = id; notes.current = id; notes.currentAt = Date.now(); saveNotes();
    renderChapterList(); build(); window.scrollTo({ top: 0 });
  }
  function neighbour(n) { return lib.order[lib.order.indexOf(lib.current) + n] || null; }
  function stepChapter(n) {
    touched = true;
    var id = neighbour(n), was = playing;
    if (!id) { setStatus(n < 0 ? "This is the first chapter." : "This is the last chapter."); return; }
    chapters[id].idx = 0; switchTo(id); if (was) play();
  }
  function autoNext() {
    var id = neighbour(1);
    if (!id) { setStatus("End of the last chapter."); return; }
    chapters[id].idx = 0; switchTo(id); play(); setStatus("Now reading: " + chapters[id].title);
  }

  // Selecting text with the mouse or a finger highlights the sentence it starts in (when not reading).
  var selTimer = null;
  function selectFromSelection() {
    if (editing || (playing && !paused)) return;
    var s = window.getSelection && window.getSelection();
    if (!s || !s.anchorNode || !s.toString().trim()) return;
    var n = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentNode;
    var span = n && n.closest ? n.closest(".s") : null;
    if (!span || typeof span._i !== "number" || span._i === idx) return;
    touched = true; jump(span._i, false);
  }
  document.addEventListener("selectionchange", function () { clearTimeout(selTimer); selTimer = setTimeout(selectFromSelection, 400); });

  // ---------- find in this chapter ----------
  // Matches are painted with the CSS Highlight API, so the text itself is never changed (safe while editing).
  var findOpen = false, hits = [], hitAt = 0;
  // Straight and curly quotes match each other; every swap keeps the length, so positions stay true.
  function plain(s) {
    return s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u00a0/g, " ")
      .replace(/[A-Z\u00c0-\u00de]/g, function (ch) { return ch.toLowerCase(); });
  }
  function collectHits(q) {
    var out = [];
    if (!q) return out;
    var blocks = $("reader").children.length ? Array.prototype.slice.call($("reader").children) : [$("reader")];
    blocks.forEach(function (block) {
      var nodes = [], starts = [], text = "", n, w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      while ((n = w.nextNode())) { nodes.push(n); starts.push(text.length); text += n.data; }
      text = plain(text);
      function at(pos, isEnd) {
        var k = nodes.length - 1;
        while (k > 0 && (isEnd ? starts[k] >= pos : starts[k] > pos)) k--;
        return [nodes[k], pos - starts[k]];
      }
      for (var i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
        var r = document.createRange(), a = at(i, false), b = at(i + q.length, true);
        r.setStart(a[0], a[1]); r.setEnd(b[0], b[1]); out.push(r);
      }
    });
    return out;
  }
  function paintFind() {
    var n = hits.length, asked = findOpen && $("findInput").value.trim();
    $("findCount").textContent = !asked ? "" : n ? (hitAt + 1) + " of " + n : "No matches";
    $("findPrev").disabled = $("findNext").disabled = !n;
    if (!window.CSS || !CSS.highlights || typeof Highlight === "undefined") return;
    CSS.highlights.delete("find-all"); CSS.highlights.delete("find-now");
    if (!n) return;
    var all = new Highlight(), now = new Highlight(hits[hitAt]);
    hits.forEach(function (r, i) { if (i !== hitAt) all.add(r); });
    now.priority = 1;
    CSS.highlights.set("find-all", all); CSS.highlights.set("find-now", now);
  }
  function showHit() {
    paintFind();
    if (!hits.length) return;
    var r = hits[hitAt].getBoundingClientRect(), top = document.querySelector(".topbar").offsetHeight;
    var bottom = (window.visualViewport ? window.visualViewport.height : window.innerHeight) - document.querySelector(".bar").offsetHeight;
    if (r.top < top + 10 || r.bottom > bottom - 20) window.scrollBy(0, r.top - (top + (bottom - top) / 3));
  }
  // Recount after the chapter's text is redrawn or edited, without moving the page.
  function refreshFind() {
    if (!findOpen) return;
    hits = collectHits(plain($("findInput").value.trim()));
    hitAt = Math.min(hitAt, Math.max(hits.length - 1, 0));
    paintFind();
  }
  function stepFind(n) {
    if (!hits.length) return;
    hitAt = (hitAt + n + hits.length) % hits.length;
    showHit();
  }
  function openFind() {
    findOpen = true;
    if ($("bmPanel").classList.contains("on")) { $("bmPanel").classList.remove("on"); renderBmPanel(); }
    $("audioPanel").classList.remove("on"); $("audioBtn").classList.remove("on");
    $("findBar").classList.add("on"); $("findBtn").classList.add("on"); $("findBtn").setAttribute("aria-expanded", "true");
    $("findInput").focus(); $("findInput").select();
    refreshFind();
  }
  function closeFind() {
    if (!findOpen) return;
    var r = hits[hitAt];
    findOpen = false; hits = []; hitAt = 0; paintFind();
    $("findBar").classList.remove("on"); $("findBtn").classList.remove("on"); $("findBtn").setAttribute("aria-expanded", "false");
    // While editing, leave the match selected so it can be typed over straight away.
    if (editing && r) {
      $("reader").focus({ preventScroll: true });
      var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    } else $("findInput").blur();
  }
  $("findBtn").addEventListener("click", function () { findOpen ? closeFind() : openFind(); });
  $("findClose").addEventListener("click", closeFind);
  $("findNext").addEventListener("click", function () { stepFind(1); });
  $("findPrev").addEventListener("click", function () { stepFind(-1); });
  $("findInput").addEventListener("input", function () { hitAt = 0; refreshFind(); showHit(); });
  $("findBar").addEventListener("keydown", function (e) {
    if (e.key === "Escape") { e.preventDefault(); closeFind(); }
    else if (e.key === "Enter" && e.target === $("findInput")) { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
  });
  $("reader").addEventListener("input", refreshFind);

  // ---------- syncing with Google ----------
  var busy = false, waiting = false;
  // New text never replaces a chapter while it is being read aloud; it is shown as soon as the reading stops.
  function applyWaiting() { if (waiting && !playing && !editing) { waiting = false; show(); } }
  function show() {
    if (playing || editing) { waiting = true; return; }
    var y = window.scrollY, was = lib.current;
    assemble();
    if (!lib.order.length) { setup(); return; }
    document.body.classList.remove("setup"); $("setup").hidden = true; $("book").hidden = false;
    renderChapterList(); build(); applyRate(); if (was === lib.current) window.scrollTo({ top: y });
  }
  // What Google actually answered, so a problem can be reported and fixed.
  function detail(e) { return e && (e.status || e.message) ? " (Details: " + [e.status, e.message].filter(Boolean).join(", ").slice(0, 200) + ")" : ""; }
  function explain(e) {
    if (e && e.status === 401) return "Your Google sign-in has run out. Press the sync button to sign in again.";
    if (e && (e.status === 403 || e.status === 404)) return "Google did not let the app open a manuscript. Press the logo, then “Choose books”, to pick both again.";
    if (!navigator.onLine) return "You are offline. Reading from the copy on this device.";
    return "Google could not be reached. Any books already on this device can still be read.";
  }
  function pullNotes() {
    return G.readNotes().then(function (remote) {
      var before = notes.currentAt, merged = S.merge(notes, remote || S.blank());
      var changed = JSON.stringify(merged) !== JSON.stringify(notes);
      dirty = !remote || JSON.stringify(S.merge(remote, S.blank())) !== JSON.stringify(S.merge(remote, merged));
      notes = merged;
      // Open where the other device left off, unless reading has already begun here.
      if (!touched && !playing && merged.currentAt > before) lib.current = merged.current;
      return changed;
    });
  }
  function pushNotes() {
    if (!dirty || !G.signedIn() || !navigator.onLine) return;
    if (busy) { clearTimeout(pushTimer); pushTimer = setTimeout(pushNotes, 3000); return; }
    busy = true;
    pullNotes().then(function (changed) {
      var sent = JSON.stringify(notes);
      return (dirty ? G.writeNotes(JSON.parse(sent)) : Promise.resolve()).then(function () { dirty = JSON.stringify(notes) !== sent; synced(); flushNotes(); if (changed) show(); });
    }).catch(function () { dirty = true; }).then(function () { busy = false; });
  }
  // Checks both manuscripts and downloads only the ones that changed.
  function pullBooks() {
    var old = books.reduce(function (a, b) { return a.concat(b.chapters); }, []), news = [];
    return Promise.all(notes.docs.map(function (d) {
      var have = books.filter(function (b) { return b.docId === d.id; })[0];
      return G.docInfo(d.id).then(function (i) {
        if (have && have.rev === i.revisionId) return have;
        return G.docText(d.id).then(function (doc) {
          var b = S.parseDoc(doc); b.docId = d.id; b.rev = doc.revisionId;
          if (!b.chapters.length) { if (have) return have; var e = new Error("empty"); e.empty = doc.title; throw e; }
          var was = {}; (have ? have.chapters : []).forEach(function (c) { was[c.id] = c.text; });
          b.chapters.forEach(function (c) { if (have && was[c.id] !== c.text) news.push(c.title); });
          return b;
        });
      });
    })).then(function (all) {
      var changed = JSON.stringify(all.map(function (b) { return b.docId + b.rev; })) !== JSON.stringify(books.map(function (b) { return b.docId + b.rev; }));
      if (!changed) return { changed: false, news: news };
      return S.set("books", all).then(function () {
        S.carryRenames(notes, old, all.reduce(function (a, b) { return a.concat(b.chapters); }, []));
        books = all; return { changed: true, news: news };
      });
    });
  }
  function sync() {
    if (busy || editing) return Promise.resolve();
    if (!navigator.onLine) { showNotice(explain()); return Promise.resolve(); }
    if (!G.signedIn()) { G.signIn(false); return Promise.resolve(); }
    busy = true; setStatus("Checking the manuscripts…");
    if (!lib.order.length && notes.docs.length) working();
    // Trouble with the notes file never stops the books from opening.
    var notesProblem = null;
    return G.rememberAccount().then(pullNotes).catch(function (e) { if (e && e.status === 401) throw e; notesProblem = e; dirty = true; return false; }).then(function (noteNews) {
      if (!notes.docs.length) { busy = false; setStatus(""); setup(); return; }
      return pullBooks().then(function (r) {
        flushNotes(); if (r.changed || !lib.order.length) { show(); noteNews = false; r.changed = false; }
        var sent = JSON.stringify(notes);
        return (dirty ? G.writeNotes(JSON.parse(sent)) : Promise.resolve()).then(function () { dirty = JSON.stringify(notes) !== sent; notesProblem = null; synced(); if (dirty) { clearTimeout(pushTimer); pushTimer = setTimeout(pushNotes, 3000); } }, function (e) { notesProblem = e; }).then(function () {
          showNotice(notesProblem ? "Your bookmarks and place are saved on this device, but not shared with your other devices yet." + detail(notesProblem) : "");
          if (r.changed || noteNews || !lib.order.length) show();
          setStatus(r.news.length ? "Updated: " + (r.news.length > 3 ? r.news.length + " chapters" : r.news.join(", ")) + "." : "Up to date.");
          setTimeout(function () { if ($("status").textContent === "Up to date.") setStatus(""); }, 4000);
          pullAudio(); settle().then(sendEdits);
        });
      });
    }).catch(function (e) {
      setStatus("");
      if (e && e.empty) showNotice("“" + e.empty + "” has no chapter titles in the Heading 1 style, so it cannot be split into chapters. Choose the manuscripts again.");
      else if (lib.order.length) showNotice(explain(e) + (navigator.onLine ? detail(e) : "")); else setup(explain(e) + detail(e));
    }).then(function () { busy = false; });
  }
  // Fetches the list of audio files, then newer versions of any this device already keeps.
  function pullAudio() {
    return A.pull().catch(function () {}).then(function () { return A.adopt(lib.order.map(function (id) { return chapters[id]; })); }).then(function () {
      renderAudio(); readyAudio(); return A.stale().reduce(function (p, id) { return p.then(function () { return id === lib.current && playing ? null : A.load(id); }); }, Promise.resolve());
    }).then(renderAudio, renderAudio);
  }

  // ---------- making audio, on a computer ----------
  var making = null, phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || !!(window.matchMedia && matchMedia("(hover: none) and (pointer: coarse)").matches), saving = null, lockOn = null;
  function flag(k, v) { try { if (v === undefined) return sessionStorage.getItem("bows:" + k); v === null ? sessionStorage.removeItem("bows:" + k) : sessionStorage.setItem("bows:" + k, v); } catch (e) { return null; } }
  function states() {
    var o = { old: [], none: [], ok: [], bytes: 0, missing: [] };
    lib.order.forEach(function (id) {
      o[A.state(chapters[id], planOf(id).h)].push(id);
      var e = A.entry(id); if (e && !A.onDevice(id)) { o.missing.push(id); o.bytes += e.s; }
    });
    return o;
  }
  function mb(n) { return n > 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1e6)) + " MB"; }
  function count(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  function span(min) { return min < 1.5 ? "about a minute" : min < 90 ? "about " + Math.round(min) + " minutes" : "about " + Math.round(min / 60) + " hours"; }
  // The first voice in the bottom list is this chapter's narrator, and says so when its audio does not exist yet.
  function nameVoice() {
    var o = $("voiceSel").options[0]; if (!o || !lib.order.length || !cur()) return;
    var t = planOf(lib.current).narrator.name + (A.has(lib.current) ? "" : " – no audio yet"); if (o.textContent !== t) o.textContent = t;
  }
  function notMade() { return "There is no natural audio for this chapter yet, so the device voice is reading. " + (phone ? "Make the audio on your laptop: press the logo there, then Book audio." : "To make it, press the logo, then Book audio."); }
  // ---------- choosing voices ----------
  // Picking a voice only tries it. It is used once the question is answered.
  var trying = null, tester = new Audio();   // trying: {i: which narrator, id: which voice}
  function whoIs(n) { var m = /\(([^()]*)\)\s*$/.exec(n.name); return m ? m[1] : "Voice"; }
  function voiceOf(n) { return n.name.replace(/\s*\([^()]*\)\s*$/, ""); }
  function voiceId(n) { var x = window.VOICES.filter(function (v) { return JSON.stringify([v.sound, v.speech, v.speed]) === JSON.stringify([n.sound, n.speech, n.speed]); })[0]; return x ? x.id : ""; }
  function renderVoiceRows() {
    var v = A.setup(notes), box = $("voiceRows"); box.textContent = "";
    v.narrators.forEach(function (n, i) {
      var row = document.createElement("div"), b = document.createElement("b"); row.className = "v-row"; b.textContent = whoIs(n); row.appendChild(b);
      if (phone) { var t = document.createElement("span"); t.textContent = voiceOf(n); row.appendChild(t); box.appendChild(row); return; }
      var sel = document.createElement("select"), hear = document.createElement("button"), groups = {}, id = voiceId(n); sel.setAttribute("aria-label", "Voice for " + whoIs(n));
      if (!id) { var o = document.createElement("option"); o.value = ""; o.textContent = voiceOf(n); sel.appendChild(o); }
      window.VOICES.forEach(function (x) { var g = groups[x.about], o = document.createElement("option"); if (!g) { g = groups[x.about] = document.createElement("optgroup"); g.label = x.about.replace("man", "men"); sel.appendChild(g); } o.value = x.id; o.textContent = x.name; g.appendChild(o); });
      sel.value = trying && trying.i === i ? trying.id : id; sel.disabled = !!making;
      sel.addEventListener("change", function () { trying = sel.value === id ? null : { i: i, id: sel.value }; renderAudio(); });
      hear.className = "ghost"; hear.textContent = "Hear it"; hear.disabled = !!making; hear.setAttribute("aria-label", "Hear the voice for " + whoIs(n)); hear.addEventListener("click", function () { hearVoice(window.VOICES.filter(function (x) { return x.id === sel.value; })[0] || n, i); });
      row.appendChild(sel); row.appendChild(hear); box.appendChild(row);
    });
    var x = trying && window.VOICES.filter(function (y) { return y.id === trying.id; })[0], ask = $("voiceAsk"); ask.hidden = !x || phone; if (!x) return;
    var n = v.narrators[trying.i], mine = lib.order.filter(function (id) { return A.narratorOf(v, id, chapters[id].text) === trying.i; }), made = mine.filter(function (id) { return A.has(id); }).length, others = v.narrators.filter(function (y, i) { return i !== trying.i; }).map(whoIs), p = ask.querySelector("p"), b = document.createElement("b");
    b.textContent = "Use " + x.name + " for " + whoIs(n) + "?"; p.textContent = ""; p.appendChild(b);
    p.appendChild(document.createTextNode(" " + (made ? made + " of " + whoIs(n) + "’s " + mine.length + " chapters already " + (made === 1 ? "has" : "have") + " audio. That audio will be out of date until you press Update audio." : "None of " + whoIs(n) + "’s chapters has audio yet, so nothing has to be made again.") + (others.length ? " " + others.join(" and ") + "’s chapters stay as they are." : "")));
    $("voiceUse").textContent = "Use " + x.name; $("voiceKeep").textContent = "Keep " + voiceOf(n);
  }
  async function hearVoice(voice, i) {
    if (making) return; if (playing) pause(); var v = A.setup(notes), name = voiceOf(voice); making = { stop: false, all: false, only: "" }; renderAudio(); progress("Getting " + name + " ready…");
    // A line from one of this narrator's own chapters, the open one if it is theirs.
    var id = A.narratorOf(v, lib.current, cur().text) === i ? lib.current : lib.order.filter(function (x) { return A.narratorOf(v, x, chapters[x].text) === i; })[0];
    var line = id && sentencesOfText(chapters[id].text).filter(function (s) { return s.length > 60 && s.length < 220; })[0];
    try {
      var url = await A.sample(voice, line || "The morning light came slowly over the hill, and nobody spoke.", v.names, function (m) { if (m.type === "loading") progress("Downloading the voice, once only: " + mb(m.done) + " of " + mb(m.total), m.done / m.total); else if (m.type === "ready") { lsSet("voiceHere", true); progress(name + " is preparing a line from your book…"); } });
      if (url) { tester.src = url; await tester.play(); progress(name + " is reading a line from your book."); } else progress("");
    } catch (e) { progress("The sample could not be made: " + e.message); }
    making = null; renderAudio();
  }
  function useVoice() {
    if (making || !trying) return; var v = JSON.parse(JSON.stringify(A.setup(notes))), n = v.narrators[trying.i], x = window.VOICES.filter(function (y) { return y.id === trying.id; })[0], who = whoIs(n), was = playing; if (playing) pause();
    v.narrators[trying.i] = { name: x.name + (who === "Voice" ? "" : " (" + who + ")"), sound: x.sound, speech: x.speech, speed: x.speed }; if (x.british) v.narrators[trying.i].british = true;
    notes.voice = v; notes.voiceAt = Date.now(); trying = null; linked = null; heldAt = -1; saveNotes(); renderAudio(); setStatus((who === "Voice" ? "The voice is" : who + "’s voice is") + " now " + x.name + "."); if (was) play();
  }
  function renderAudio() {
    if (!lib.order.length) return;
    nameVoice(); renderVoiceRows();
    var o = states(), st = A.state(cur(), planOf(lib.current).h), v = A.setup(notes);
    $("audioTag").textContent = st === "old" ? "Audio out of date" : ""; ["audioBtn", "logoBtn"].forEach(function (k) { $(k).classList.toggle("due", o.old.length > 0); }); $("logoBtn").title = o.old.length ? "Menu. Some audio is out of date" : "Menu";
    $("audioSum").textContent = o.old.length + o.none.length === 0 ? "Every chapter has audio, and all of it is up to date."
      : [o.old.length ? count(o.old.length, "chapter") + (o.old.length === 1 ? " is" : " are") + " out of date" : "", o.none.length ? count(o.none.length, "chapter") + (o.none.length === 1 ? " has" : " have") + " no audio yet" : ""].filter(Boolean).join(", ") + ".";
    var list = $("audioOld"); list.textContent = o.old.length ? "Out of date: " + o.old.slice(0, 8).map(function (id) { return chapters[id].title; }).join("; ") + (o.old.length > 8 ? "; and " + (o.old.length - 8) + " more" : "") + "." : "";
    $("audioMake").hidden = phone; $("audioPhone").hidden = !phone; $("narratorRow").hidden = phone;
    $("audioAll").hidden = $("audioOne").hidden = !!making; $("audioStop").hidden = !making;
    $("audioAll").disabled = !!trying || !(o.old.length + o.none.length); $("audioOne").disabled = !!trying || st === "ok";
    $("audioProg").hidden = !making && !$("audioProgText").textContent;
    $("audioFirst").hidden = lsGet("voiceHere", false) || !!making;
    $("audioKeep").hidden = !o.missing.length || !!saving; $("audioKeep").textContent = "Keep all audio on this device (" + mb(o.bytes) + ")";
    var sel = $("narrator"), pick = v.pick[lib.current]; sel.textContent = "";
    function add(val, t) { var x = document.createElement("option"); x.value = val; x.textContent = t; sel.appendChild(x); }
    add("", whoIs(v.narrators[A.narratorOf(Object.assign({}, v, { pick: {} }), lib.current, cur().text)]) + " (automatic)"); v.narrators.forEach(function (n, i) { add(i, whoIs(n)); }); sel.value = pick === undefined ? "" : String(pick);
  }
  function progress(t, part) { $("audioProgText").textContent = t; $("audioBar").value = part || 0; $("audioProg").hidden = !t; }
  function wake(on) {
    if (on && !lockOn && navigator.wakeLock) navigator.wakeLock.request("screen").then(function (l) { lockOn = l; l.addEventListener("release", function () { lockOn = null; }); }, function () {});
    else if (!on && lockOn) lockOn.release();
  }
  // The Google sign-in lasts an hour. Renewing it reloads the page, so that waits until nothing is being read aloud.
  function renew() {
    return new Promise(function () {
      (function look() {
        if (!making) return;
        if (editing) { setTimeout(look, 2000); return; }
        if (playing) { progress("Pause the reading for a moment so the app can renew its Google sign-in.", 0); setTimeout(look, 2000); return; }
        if (!navigator.onLine) { progress("Waiting for the internet to come back.", 0); setTimeout(look, 5000); return; }
        flag("making", making.all ? "all" : making.only); flushNotes().then(function () { G.signIn(true); });
      })();
    });
  }
  async function makeAudio(only) {
    if (making) return;
    if (!navigator.onLine) { progress("Making audio needs the internet, because the files are saved in Drive."); return; }
    if (!G.signedIn()) { flag("making", only || "all"); G.signIn(false); return; }
    making = { all: !only, only: only, stop: false }; var job = making, t0 = 0, spokenChars = 0, doneCount = 0;
    renderAudio(); wake(true); progress("Starting…");
    try {
      await A.pull(); await A.adopt(lib.order.map(function (id) { return chapters[id]; }));
      for (;;) {
        var o = states(), from = Math.max(0, o.none.map(function (id) { return lib.order.indexOf(id) >= lib.order.indexOf(lib.current); }).indexOf(true));
        var queue = only ? [only] : o.old.concat(o.none.slice(from), o.none.slice(0, from));
        if (only && A.state(chapters[only], planOf(only).h) === "ok") queue = [];
        if (!queue.length || job.stop) break;
        if (G.minutesLeft() < 5) await renew();
        var id = queue[0], c = chapters[id], p = planOf(id), len = 0, said = 0;
        var left = queue.slice(1).reduce(function (a, x) { return a + (A.state(chapters[x], planOf(x).h) === "none" ? chapters[x].text.length : 500); }, 0);
        var head = c.title + (queue.length > 1 ? " (" + (queue.length - 1) + " more after this)" : "");
        var ok = await A.make(c, p, A.setup(notes).names, function (m) {
          if (m.type === "loading") progress("Downloading the voice, once only: " + mb(m.done) + " of " + mb(m.total), m.done / m.total);
          else if (m.type === "ready") { lsSet("voiceHere", true); lsSet("engine", m.device); t0 = t0 || Date.now(); progress("Making " + head, 0); }
          else if (m.type === "plan") len = m.total;
          else if (m.type === "seg") {
            spokenChars += p.segs[m.n].text.length; said += p.segs[m.n].text.length; job.pace = (Date.now() - t0) / spokenChars;
            var rest = Math.max(0, c.text.length * len / p.segs.length - said) + left;
            progress("Making " + head + ". " + (spokenChars > 600 ? span(rest * job.pace / 60000).replace(/^a/, "A") + " to go." : ""), m.count / len);
          } else if (m.type === "saving") progress("Saving " + c.title + " in Drive", 1);
        }, function () { return G.minutesLeft() < 1 ? renew() : null; });
        if (!ok) break;
        doneCount++; if (id === lib.current && !playing) { linked = null; heldAt = -1; } delete failed[id]; renderAudio();
        if (only) break;
      }
      progress(job.stop ? "Stopped. What was made so far is kept." : doneCount ? count(doneCount, "chapter") + " done. The audio is in Drive, in “Audio - Books Of The Wills”." : "Nothing needed changing.", 1);
    } catch (e) { progress("The audio stopped: " + String((e && e.message) || e).slice(0, 200) + " What was made so far is kept. Press the button to carry on."); }
    making = null; wake(false); renderAudio(); readyAudio();
  }
  async function keepAll() {
    if (saving) return; if (!navigator.onLine || !G.signedIn()) { sync(); return; }
    var list = states().missing, k = 0; saving = true; renderAudio();
    try { for (; k < list.length; k++) { progress("Downloading audio: " + (k + 1) + " of " + list.length, k / list.length); await A.load(list[k]); A.release([lib.current, neighbour(1)]); } progress("All audio is on this device.", 1); }
    catch (e) { progress("The download stopped after " + count(k, "chapter") + ". Press the button to carry on." + detail(e)); }
    saving = null; renderAudio();
  }
  // Narrators and name pronunciations arrive by a private link, because they do not belong in public code.
  function readVoice() {
    var m = /^#voice=([\w-]+)$/.exec(location.hash);
    if (m) { lsSet("offer", m[1]); history.replaceState(null, "", location.pathname); }
    var raw = lsGet("offer", ""); if (!raw) return null;
    try { var o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), function (x) { return x.charCodeAt(0); }))); return Array.isArray(o.narrators) && o.names && o.openers ? o : null; } catch (e) { return null; }
  }
  function offerVoice() {
    var o = readVoice(); if (!o || !lib.order.length) return false;
    var mine = A.setup(notes), key = function (x) { return JSON.stringify([x.narrators, x.openers, Object.keys(x.names).sort().map(function (k) { return [k, x.names[k]]; })]); };
    function explainNext() { $("audioPanel").classList.add("on"); $("audioBtn").classList.add("on"); $("audioBtn").setAttribute("aria-expanded", "true"); renderAudio(); }
    if (notes.voice && key(mine) === key(o)) { lsSet("offer", ""); closeOffer(); setStatus("Your narrators are already saved."); explainNext(); return false; }
    var n = $("offer"), yes = document.createElement("button"), no = document.createElement("button"); n.textContent = ""; n.classList.add("on");
    n.appendChild(document.createTextNode("Use the narrators " + o.narrators.map(function (x) { return x.name; }).join(" and ") + ", with " + count(Object.keys(o.names).length, "name pronunciation") + "? "));
    yes.className = "primary"; yes.textContent = "Use them"; no.className = "ghost"; no.textContent = "Not now"; n.appendChild(yes); n.appendChild(document.createTextNode(" ")); n.appendChild(no);
    no.addEventListener("click", function () { lsSet("offer", ""); closeOffer(); offerBring(); });
    yes.addEventListener("click", function () {
      o.pick = Object.assign({}, o.pick, notes.voice && notes.voice.pick); notes.voice = o; notes.voiceAt = Date.now(); saveNotes(); lsSet("offer", ""); closeOffer(); setStatus("Your narrators are saved."); explainNext(); offerBring();
    });
    return true;
  }
  // Questions have a box of their own, so an ordinary message can never replace one.
  function closeOffer() { var n = $("offer"); n.textContent = ""; n.classList.remove("on"); }
  function offers() { offerDraft(); if (!offerVoice()) offerBring(); }

  // ---------- editing ----------
  var beforeEdit = null, draftTimer = null, sending = false, me = lsGet("device", ""); if (!me) { me = Math.random().toString(36).slice(2, 10); lsSet("device", me); }
  // Paragraphs are shown as they will read, with real italics, and turned back into text when saving.
  function paraEl(p) {
    var el = document.createElement("p");
    p.split(/(\*[^*]+\*)/).forEach(function (part) {
      if (!part) return;
      if (/^\*[^*]+\*$/.test(part)) { var em = document.createElement("em"); em.textContent = part.slice(1, -1); el.appendChild(em); } else el.appendChild(document.createTextNode(part));
    });
    el._raw = p; el._was = el.innerHTML; return el;
  }
  function enterEdit(draft) {
    if (editing || !cur()) return;
    beforeEdit = { id: lib.current, base: draft ? draft.base : cur().base, text: cur().text, playing: playing, list: linesOf(cur().text), idx: idx };
    if (playing) pause(); editing = true; closeFind();
    ["bmPanel", "audioPanel", "editPanel"].forEach(function (x) { $(x).classList.remove("on"); }); $("audioBtn").classList.remove("on"); renderBmPanel();
    var r = $("reader"), at = paraOf(idx), y = r.children[at] ? r.children[at].getBoundingClientRect().top : 0; r.textContent = "";
    (draft ? draft.paras : E.paras(cur().text)).forEach(function (p) { r.appendChild(paraEl(p)); });
    if (!r.children.length) r.appendChild(paraEl(""));
    r.contentEditable = "true"; r.spellcheck = true;
    try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch (e) {}
    document.body.classList.add("editing"); $("editBar").classList.add("on"); $("chapterSel").disabled = $("starBtn").disabled = $("logoBtn").disabled = true; setStatus("");
    if (r.children[at]) { r.children[at].classList.add("here"); window.scrollBy(0, r.children[at].getBoundingClientRect().top - y); }
    steps = []; stepAt = -1; noteStep(); paintSteps(); lockIcons(true); syncMedia();
  }
  // Undo and redo are the app's own, because the browser's forget everything once Find is used.
  // Each step remembers every paragraph as it stood; a pause in typing starts a new step.
  var steps = [], stepAt = -1, stepTimer = null;
  function shot() { return Array.prototype.map.call($("reader").childNodes, function (n) { return n.nodeType === 1 ? { tag: n.tagName, html: n.innerHTML, raw: n._raw, was: n._was, here: n.className } : { text: n.data }; }); }
  function alike(a, b) { return a.length === b.length && a.every(function (x, i) { return x.html === b[i].html && x.text === b[i].text && x.tag === b[i].tag; }); }
  function paintSteps() { $("undoBtn").disabled = stepAt < 1; $("redoBtn").disabled = stepAt >= steps.length - 1; }
  function noteStep() {
    clearTimeout(stepTimer); if (!editing) return; var s = shot(); if (stepAt >= 0 && alike(s, steps[stepAt])) return;
    steps = steps.slice(0, stepAt + 1); steps.push(s); if (steps.length > 200) steps.shift(); stepAt = steps.length - 1; paintSteps();
  }
  function goStep(n) {
    if (!editing) return; noteStep(); var to = steps[stepAt + n]; if (!to) return; var from = steps[stepAt], r = $("reader"), k = 0; stepAt += n;
    while (k < to.length && k < from.length && to[k].html === from[k].html && to[k].text === from[k].text) k++;
    r.textContent = ""; to.forEach(function (x) { var el; if (x.tag) { el = document.createElement(x.tag); el.innerHTML = x.html; el.className = x.here; if (x.raw !== undefined) { el._raw = x.raw; el._was = x.was; } } else el = document.createTextNode(x.text); r.appendChild(el); });
    paintSteps(); refreshFind(); keepDraft(); var spot = r.children[Math.min(k, r.children.length - 1)]; if (spot) { var b = spot.getBoundingClientRect(); if (b.top < document.querySelector(".topbar").offsetHeight || b.bottom > window.innerHeight) spot.scrollIntoView({ block: "center" }); }
    setStatus(n < 0 ? "Undone." : "Redone.");
  }
  function lockIcons(on) { ["refreshBtn", "editBtn", "showBmBtn", "addBmBtn"].forEach(function (k) { $(k).disabled = on; }); }
  function curly(s) {
    var out = ""; for (var i = 0; i < s.length; i++) {
      if (s[i] !== '"' && s[i] !== "'") { out += s[i]; continue; }
      var before = out.replace(/\*/g, "").slice(-1), open = !before || /[\s(\[—–“‘]/.test(before); out += s[i] === '"' ? (open ? "“" : "”") : (open ? "‘" : "’");
    }
    return out;
  }
  function editedParas() {
    var out = [], book = /[“”’]/.test(beforeEdit.base), line = "";
    function walk(n, it) {
      if (n.nodeType === 3) { if (n.data) line += it && n.data.trim() ? n.data.replace(/^(\s*)([\s\S]*?)(\s*)$/, "$1*$2*$3") : n.data; return; }
      if (n.nodeType !== 1) return;
      if (n.tagName === "BR") { line += "\n"; return; }
      var block = /^(P|DIV|LI|UL|OL|H\d)$/.test(n.tagName), fs = n.style.fontStyle; if (block) line += "\n";
      for (var c = n.firstChild; c; c = c.nextSibling) walk(c, fs === "italic" || (fs !== "normal" && (it || /^(EM|I)$/.test(n.tagName))));
      if (block) line += "\n";
    }
    Array.prototype.forEach.call($("reader").childNodes, function (el) {
      // Untouched paragraphs are kept letter for letter.
      if (el._raw !== undefined && el.innerHTML === el._was) { if (el._raw) out.push(el._raw); return; }
      line = ""; walk(el, false); var raw = el._raw || "";
      line = line.replace(/\*\*/g, ""); if (raw.indexOf("\u00a0") < 0) line = line.replace(/\u00a0/g, " ");
      if (book && !/["']/.test(raw)) line = curly(line);
      out = out.concat(E.paras(line));
    });
    return out;
  }
  // Where a sentence went: found by its words, or by the nearest unchanged sentence before it.
  function moved(was, now, i) {
    for (var k = i; k >= 0; k--) { var j = was[k] ? locate(now, k, was[k], -1) : -1; if (j >= 0 && now[j] === was[k]) return Math.min(j + i - k, now.length - 1); }
    return Math.max(0, Math.min(i, now.length - 1));
  }
  function finishEdit(save) {
    if (!editing) return;
    var b = beforeEdit, id = b.id, r = $("reader"), list = save ? editedParas() : null;
    if (save && !list.length) { setStatus("A chapter cannot be saved empty. Cancel to get the text back."); return; }
    r.contentEditable = "false"; editing = false; clearTimeout(draftTimer); clearTimeout(stepTimer); lockIcons(false); S.del("draft").catch(function () {});
    document.body.classList.remove("editing"); $("editBar").classList.remove("on"); $("chapterSel").disabled = $("starBtn").disabled = $("logoBtn").disabled = false; setSure(false);
    var changed = save && list.join("\n") !== E.paras(b.text).join("\n"), n = note(id);
    if (changed) {
      var m = E.make(E.paras(b.base), list, n.ed); m.list.forEach(function (e) { if (!e.by) e.by = me; });
      var was = b.list.map(function (x) { return x.text; }), now = sentencesOfText(list.join("\n"));
      n.ed = m.list; n.edAt = Date.now(); n.back = (n.back || []).concat(m.back); n.edAt2 = n.edAt;
      var at = moved(was, now, b.idx); n.at = { i: at, s: now[at] || "" }; n.atAt = Date.now();
      if (n.bm) { n.bm = n.bm.map(function (k) { var i = locate(was, k.i, k.s, -1); if (i < 0) return k; i = moved(was, now, i); return { i: i, s: now[i], label: k.label }; }); n.bmAt = Date.now(); }
      saveNotes(); flushNotes();
    }
    waiting = false; show(); mark(idx, true, true);
    setStatus(!save ? "Nothing was changed." : changed ? "Saved." : "There was nothing to save.");
    if (b.playing) play();
    if (changed) sendEdits();
  }
  function eachEdit(fn) { Object.keys(notes.ch).forEach(function (id) { (notes.ch[id].ed || []).forEach(function (e) { fn(id, e); }); }); }
  // Sends waiting edits to the Google Docs as suggestions. An edit made on another device is left to that device at first, so it is never sent twice.
  function sendEdits() {
    if (sending || editing) return Promise.resolve();
    var byDoc = {}, any = false;
    lib.order.forEach(function (id) {
      var c = chapters[id], n = notes.ch[id] || {}, d = byDoc[c.docId] || (byDoc[c.docId] = { jobs: [], back: [], ids: [] });
      (n.ed || []).forEach(function (e, k) { if (!e.sg && c.over && c.over.state[k] === "on" && (e.by === me || Date.now() - e.at > 600000)) { d.jobs.push({ id: id, title: c.title, e: JSON.parse(JSON.stringify(e)) }); any = true; } });
      if ((n.back || []).length) { d.back = d.back.concat(n.back); d.ids.push(id); any = true; }
    });
    if (!any) return Promise.resolve();
    if (!navigator.onLine || !G.signedIn()) { setStatus("Saved on this device. Press the sync button when you are online to send your edits to the Google Doc."); return Promise.resolve(); }
    sending = true; setStatus("Sending your edits to the Google Doc…"); var bad = null, stuck = 0, sent = 0;
    return Object.keys(byDoc).reduce(function (p, docId) {
      var d = byDoc[docId]; if (!d.jobs.length && !d.back.length) return p;
      return p.then(function () { return E.send(docId, d.jobs, d.back); }).then(function (left) {
        stuck += left.length; d.ids.forEach(function (id) { var n = note(id); n.back = (n.back || []).filter(function (x) { return d.back.indexOf(x) < 0; }); n.edAt2 = Date.now(); });
      }).catch(function (e) { bad = e; }).then(function () {
        d.jobs.forEach(function (j) {
          if (!j.e.sg) return; sent++; var n = note(j.id);
          var x = (n.ed || []).filter(function (y) { return y.at === j.e.at && JSON.stringify([y.o, y.n]) === JSON.stringify([j.e.o, j.e.n]); })[0];
          // Changed again while it was being sent: the suggestion just made is taken back next time.
          if (x) { x.sg = j.e.sg; x.rv = j.e.rv; n.edAt = Date.now(); } else { n.back = (n.back || []).concat(j.e.sg); n.edAt2 = Date.now(); }
        });
      });
    }, Promise.resolve()).then(function () {
      sending = false; saveNotes(); pushNotes(); renderEdits();
      if (bad) { setStatus(""); showNotice("Your edits are saved here, but have not all reached the Google Doc. Press the sync button to try again." + detail(bad)); }
      else setStatus(stuck ? "Some edits could not be placed in the Google Doc. They are listed under your edits." : sent ? "Sent to the Google Doc as " + (sent === 1 ? "a suggestion." : "suggestions.") : "Taken back from the Google Doc.");
    });
  }
  // Clears edits that were accepted or refused in the Google Doc.
  function settle() {
    var news = [], docs = {}, told = { yes: 0, no: 0, other: 0 }, change = false;
    lib.order.forEach(function (id) {
      var c = chapters[id], n = notes.ch[id] || {}; if (!c.over) return;
      n.ed.forEach(function (e, k) { var b = books.filter(function (x) { return x.docId === c.docId; })[0]; (docs[c.docId] || (docs[c.docId] = { rev: b.rev, list: [], ask: false })).list.push({ id: id, e: e, st: c.over.state[k] }); if (e.sg && e.sg.length && e.rv !== b.rev) docs[c.docId].ask = true; });
    });
    return Object.keys(docs).reduce(function (p, docId) {
      var d = docs[docId];
      return p.then(function () { return d.ask ? E.open(docId) : null; }).then(function (o) {
        d.list.forEach(function (x) {
          var gone = o && x.e.sg && x.e.sg.length && !x.e.sg.some(function (s) { return o.ids[s]; });
          var open = x.e.sg && x.e.sg.length && !gone;   // a suggestion that is still open is not settled, whatever the text looks like
          if (open || (x.st !== "done" && !gone)) { if (o && x.e.sg) x.e.rv = o.rev; return; }
          var n = note(x.id); n.ed = n.ed.filter(function (y) { return y !== x.e; }); n.edAt = Date.now(); change = true;
          told[x.st === "done" ? "yes" : x.st === "on" ? "no" : "other"]++;
          news.push({ k: x.st === "done" ? "yes" : x.st === "on" ? "no" : "other", t: chapters[x.id].title, s: said(x.e) });
        });
      });
    }, Promise.resolve()).catch(function () {}).then(function () {
      if (!change) return; notes.settled = news.concat(notes.settled || []).slice(0, 50); notes.settledAt = Date.now(); saveNotes(); show(); renderSettled();
      setStatus([told.yes ? count(told.yes, "edit") + " accepted" : "", told.no ? count(told.no, "edit") + " declined" : "", told.other ? count(told.other, "edit") + " settled with different wording" : ""].filter(Boolean).join(", ") + " in the Google Doc.");
    });
  }
  // The changed words of an edit, with a little of what surrounds them.
  function said(e) {
    var a = e.o.join(" ").replace(/\*/g, "").split(/\s+/), b = e.n.join(" ").replace(/\*/g, "").split(/\s+/).filter(Boolean), i = 0, j = 0;
    if (!b.length) return { del: a.slice(0, 25).join(" ") + (a.length > 25 ? "…" : "") };
    while (i < b.length && i < a.length && a[i] === b[i]) i++;
    while (j < b.length - i && j < a.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    var from = Math.max(0, i - 5), to = Math.min(b.length, b.length - j + 5), end = Math.min(to, from + 40);
    return { new: (from ? "…" : "") + b.slice(from, end).join(" ") + (end < b.length ? "…" : "") };
  }
  // What became of each edit stays on screen, on every device, until it is closed.
  function renderSettled() {
    var box = $("settled"), list = notes.settled || []; box.hidden = !list.length; box.textContent = ""; if (!list.length) return;
    var head = document.createElement("div"), b = document.createElement("b"), x = document.createElement("button"); head.className = "phead"; b.textContent = count(list.length, "edit") + " settled in the Google Doc";
    x.className = "ibtn"; x.title = "Close"; x.setAttribute("aria-label", "Close this message"); x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    x.addEventListener("click", function () { notes.settled = []; notes.settledAt = Date.now(); saveNotes(); renderSettled(); }); head.appendChild(b); head.appendChild(x); box.appendChild(head);
    list.forEach(function (n) {
      var row = document.createElement("div"), k = document.createElement("span"), t = document.createElement("div"), w = document.createElement(n.s.del ? "s" : "span"); row.className = "set-row"; k.className = "set-" + n.k;
      k.textContent = n.k === "yes" ? "Accepted" : n.k === "no" ? "Declined" : "Changed there"; t.className = "hint"; t.textContent = n.t; w.className = "ed-text"; w.textContent = n.s.del || n.s.new; t.insertBefore(k, t.firstChild); row.appendChild(t); row.appendChild(w); box.appendChild(row);
    });
  }
  function renderEdits() {
    var panel = $("editPanel"), here = 0, total = 0; panel.textContent = "";
    lib.order.forEach(function (id) {
      var c = chapters[id], ed = (notes.ch[id] || {}).ed || []; if (!ed.length) return;
      total += ed.length; if (id === lib.current) here = ed.length;
      var h = document.createElement("div"); h.className = "bm-head"; h.textContent = c.title; panel.appendChild(h);
      ed.forEach(function (e, k) {
        var row = document.createElement("div"), t = document.createElement("div"), s = document.createElement("div"), u = document.createElement("button"), st = c.over ? c.over.state[k] : "on";
        row.className = "ed-row"; t.className = "ed-text"; s.className = "hint";
        if (e.n.length) t.textContent = e.n.filter(function (p) { return e.o.indexOf(p) < 0; }).join(" ").replace(/\*/g, "") || e.n.join(" "); else { var del = document.createElement("s"); del.textContent = e.o.join(" ").replace(/\*/g, ""); t.appendChild(del); }
        s.textContent = st === "lost" ? "This passage has changed in the manuscript, so your edit no longer fits. Your wording is kept here." : e.sg ? "In the Google Doc, waiting for approval." : "Saved here, not sent yet.";
        u.className = "ghost"; u.textContent = "Undo"; u.setAttribute("aria-label", "Undo this edit");
        u.addEventListener("click", function () {
          var n = note(id); n.ed = n.ed.filter(function (y) { return y.at !== e.at || JSON.stringify(y.n) !== JSON.stringify(e.n); }); n.edAt = Date.now(); if (e.sg && e.sg.length) { n.back = (n.back || []).concat(e.sg); n.edAt2 = Date.now(); }
          saveNotes(); if (playing) pause(); show(); setStatus("Edit undone."); sendEdits();
        });
        row.appendChild(t); row.appendChild(s); row.appendChild(u); panel.appendChild(row);
      });
    });
    var tag = $("editTag"); tag.hidden = !total; tag.textContent = here ? count(here, "edit") + " in this chapter waiting for approval" : count(total, "edit") + " in other chapters waiting for approval"; if (!total) panel.classList.remove("on");
  }
  var cancelSure = false;
  function setSure(v) { cancelSure = v; $("cancelEditBtn").textContent = v ? "Press again to discard" : "Cancel"; }
  $("editBtn").addEventListener("click", function () { enterEdit(); });
  $("saveEditBtn").addEventListener("click", function () { finishEdit(true); });
  $("cancelEditBtn").addEventListener("click", function () {
    if (!cancelSure && editedParas().join("\n") !== E.paras(beforeEdit.text).join("\n")) { setSure(true); setTimeout(function () { setSure(false); }, 4000); return; }
    finishEdit(false);
  });
  $("editTag").addEventListener("click", function () { ["bmPanel", "audioPanel"].forEach(function (x) { $(x).classList.remove("on"); }); $("editPanel").classList.toggle("on"); });
  // What is being typed is kept on this device every second, in case the phone closes the app.
  function keepDraft() { if (editing) S.set("draft", { id: beforeEdit.id, base: beforeEdit.base, paras: editedParas() }).catch(function () {}); }
  $("reader").addEventListener("input", function () { if (editing) { clearTimeout(draftTimer); draftTimer = setTimeout(keepDraft, 1000); clearTimeout(stepTimer); stepTimer = setTimeout(noteStep, 500); } });
  $("undoBtn").addEventListener("click", function () { goStep(-1); }); $("redoBtn").addEventListener("click", function () { goStep(1); });
  $("reader").addEventListener("beforeinput", function (e) { if (editing && /^history/.test(e.inputType)) { e.preventDefault(); goStep(e.inputType === "historyUndo" ? -1 : 1); } });
  $("reader").addEventListener("paste", function (e) { if (!editing) return; e.preventDefault(); try { document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain")); } catch (x) {} });
  function offerDraft() {
    return S.get("draft").then(function (d) { if (!d || !chapters[d.id] || editing) return; if (lib.current !== d.id) switchTo(d.id); touched = true; enterEdit(d); setStatus("The edit you had not saved is back. Save it or cancel it."); }, function () {});
  }

  function useFiles(ids) { notes.docs = ids.map(function (id) { return { id: id }; }); notes.docsAt = Date.now(); dirty = true; lsSet("unsent", true); flushNotes(); }
  // The embedded chooser, kept as a second way in.
  function chooseHere() {
    if (!G.signedIn()) { try { sessionStorage.setItem("bows:pick", "1"); } catch (e) {} G.signIn(false); return; }
    G.pick().then(function (files) {
      if (!files.length) return;
      var docs = files.filter(function (f) { return f.type !== "application/json"; }), extra = files.filter(function (f) { return f.type === "application/json"; });
      if (docs.length) { useFiles(docs.map(function (d) { return d.id; })); }
      // A notes file from the earlier reader can be picked too; it brings its stars and bookmarks.
      return Promise.all(extra.map(function (f) { return G.fileJson(f.id).then(function (o) { if (o && o.v === 1 && o.ch) { notes = S.merge(notes, o); dirty = true; } }); })).then(sync);
    }).catch(function () { showNotice("The Google file chooser could not open. Check your connection and try again."); });
  }

  // ---------- bringing notes over from the earlier reader ----------
  // A link ending in #bring=STARS~BOOKMARKS lists them by position only: "1-13" is Book 1 Chapter 13 (0 is the
  // opening), "1-13-63" is a sentence in it. Nothing is added until the button is pressed.
  function readBring() {
    var m = /^#bring=([\d_~-]+)$/.exec(location.hash), raw = m && m[1];
    try {
      if (m) { sessionStorage.setItem("bows:bring", raw); history.replaceState(null, "", location.pathname); }
      raw = raw || sessionStorage.getItem("bows:bring");
    } catch (e) {}
    if (!raw) return null;
    var p = raw.split("~"), list = function (s) { return (s || "").split("_").filter(Boolean).map(function (x) { return x.split("-"); }); };
    return { stars: list(p[0]).map(function (x) { return x[0] + ":" + x[1]; }), bm: list(p[1]).map(function (x) { return { c: x[0] + ":" + x[1], i: +x[2] }; }) };
  }
  function offerBring() {
    var o = readBring(); if (!o || !lib.order.length) return;
    var byNum = {};
    books.forEach(function (b) { b.chapters.forEach(function (c) { byNum[b.book + ":" + (c.num === null ? "0" : c.num)] = c.id; }); });
    var stars = o.stars.map(function (k) { return byNum[k]; }).filter(function (id) { return id && !chapters[id].approved; });
    var marks = o.bm.map(function (b) {
      var id = byNum[b.c], s = id && sentencesOfText(chapters[id].text)[b.i];
      if (!s || chapters[id].bookmarks.some(function (x) { return x.s === s; })) return null;
      return { id: id, i: b.i, s: s, label: s.split(/\s+/).slice(0, 9).join(" ") + (s.split(/\s+/).length > 9 ? "…" : "") };
    }).filter(Boolean);
    var n = $("offer"); n.textContent = ""; n.classList.add("on");
    function done(t) { try { sessionStorage.removeItem("bows:bring"); } catch (e) {} closeOffer(); setStatus(t); }
    if (!stars.length && !marks.length) { done("Your stars and bookmarks are already here."); return; }
    n.appendChild(document.createTextNode("Bring over " + stars.length + " stars and " + marks.length + " bookmarks from the earlier reader? "));
    var yes = document.createElement("button"); yes.className = "primary"; yes.textContent = "Bring them over"; n.appendChild(yes);
    n.appendChild(document.createTextNode(" "));
    var no = document.createElement("button"); no.className = "ghost"; no.textContent = "Not now"; n.appendChild(no);
    no.addEventListener("click", function () { done(""); });
    yes.addEventListener("click", function () {
      var now = Date.now();
      stars.forEach(function (id) { var x = note(id); x.star = true; x.starAt = now; chapters[id].approved = true; });
      marks.forEach(function (b) { var id = b.id, x = note(id); chapters[id].bookmarks.push({ i: b.i, s: b.s, label: b.label }); x.bm = chapters[id].bookmarks; x.bmAt = now; });
      saveNotes(); if (playing) { renderChapterList(); paintStar(); renderBmPanel(); } else show();
      done("Added " + stars.length + " stars and " + marks.length + " bookmarks.");
    });
  }

  // ---------- first visit ----------
  // The front page explains the app. It is for people who have not signed in; everyone else goes straight on.
  function front(on) { $("frontTop").hidden = $("frontFacts").hidden = !on; }
  function working() {
    front(false);
    document.body.classList.add("setup"); $("book").hidden = true; $("setup").hidden = false;
    $("setupTitle").textContent = "Loading your books"; $("setupText").textContent = "The first time takes a few seconds."; $("setupBtn").hidden = $("otherBtn").hidden = true;
  }
  function setup(problem) {
    document.body.classList.add("setup"); $("book").hidden = true; $("setup").hidden = false;
    var t = $("setupTitle"), p = $("setupText"), b = $("setupBtn"); b.hidden = false;
    var visitor = !G.ready() || !G.signedIn(); front(visitor);
    $("otherBtn").hidden = visitor;
    if (!G.ready()) { t.textContent = "Almost ready"; p.textContent = "The Google connection has not been set up yet."; b.hidden = true; }
    else if (!G.signedIn()) { t.textContent = problem ? "Please try again" : ""; p.textContent = problem || "To start, sign in with the Google account that holds your documents."; b.textContent = "Sign in with Google"; b.onclick = function () { G.signIn(false); }; }
    else if (problem) { t.textContent = "Something went wrong"; p.textContent = problem; b.textContent = "Choose manuscripts"; b.onclick = G.choosePage; }
    else { t.textContent = "Choose your manuscripts"; p.textContent = "Pick both books on the Google page that opens. The app can open only the files you pick there."; b.textContent = "Choose manuscripts"; b.onclick = G.choosePage; }
  }

  // ---------- wiring ----------
  // The menu under the logo. It closes after a choice, except while "Clear device" waits for its second press.
  function menu(on) { if (on) renderSync(); $("logoMenu").classList.toggle("hidden", !on); $("logoBtn").setAttribute("aria-expanded", String(on)); }
  $("logoBtn").addEventListener("click", function (e) { e.stopPropagation(); menu($("logoMenu").classList.contains("hidden")); });
  $("logoMenu").addEventListener("click", function (e) { if (e.target !== $("forgetBtn") || !sure) menu(false); });
  document.addEventListener("click", function (e) { if (!e.target.closest(".menu")) menu(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") menu(false); });
  $("syncBtn").addEventListener("click", function () { sync(); });
  $("audioClose").addEventListener("click", function () { $("audioBtn").click(); });
  var offer = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); offer = e; $("installBtn").classList.remove("hidden"); });
  window.addEventListener("appinstalled", function () { $("installBtn").classList.add("hidden"); });
  $("installBtn").addEventListener("click", function () { if (offer) offer.prompt(); });
  $("chapterSel").addEventListener("change", function () { touched = true; switchTo(this.value); });
  $("refreshBtn").addEventListener("click", sync);
  $("pickBtn").addEventListener("click", function () { if (navigator.onLine) G.choosePage(); else showNotice(explain()); });
  $("otherBtn").addEventListener("click", chooseHere);
  var sure = false;
  $("forgetBtn").addEventListener("click", function () {
    var b = this;
    if (!sure) { sure = true; b.textContent = "Press again to clear"; setTimeout(function () { sure = false; b.textContent = "Clear device"; }, 4000); return; }
    stop(); A.halt(); clearTimeout(saveTimer); clearTimeout(pushTimer); lsSet("voiceHere", false); lsSet("synced", 0); lsSet("unsent", false);
    if (window.caches) caches.delete("transformers-cache");
    S.clear().then(function () { G.forget(); location.reload(); });
  });
  $("starBtn").addEventListener("click", function () {
    var c = cur(), n = note(lib.current); c.approved = !c.approved; n.star = c.approved; n.starAt = Date.now(); saveNotes();
    paintStar(); renderChapterList(); setStatus(c.approved ? "Marked as approved." : "Star removed.");
  });
  $("playBtn").addEventListener("click", toggle);
  $("stopBtn").addEventListener("click", stop);
  $("sentBack").addEventListener("click", function () { stepPara(-1); });
  $("sentFwd").addEventListener("click", function () { stepPara(1); });
  $("paraBack").addEventListener("click", function () { stepChapter(-1); });
  $("paraFwd").addEventListener("click", function () { stepChapter(1); });
  $("addBmBtn").addEventListener("click", function () {
    var c = cur(), s = sentences[idx]; if (!s || c.bookmarks.some(function (b) { return b.i === idx && !b.lost; })) return;
    var words = s.text.split(/\s+/);
    c.bookmarks.push({ i: idx, s: s.text, label: "¶" + (paraOf(idx) + 1) + "  " + words.slice(0, 9).join(" ") + (words.length > 9 ? "…" : "") });
    saveBookmarks(lib.current); paintBookmarks(); renderBmPanel(); setStatus("Bookmark added.");
  });
  $("showBmBtn").addEventListener("click", function () { closeFind(); $("audioPanel").classList.remove("on"); $("audioBtn").classList.remove("on"); renderAudio(); $("bmPanel").classList.toggle("on"); renderBmPanel(); });
  function applyRate() { var v = Math.max(1, Math.min(4, lib.settings.rate || 1)); lib.settings.rate = v; $("rate").value = v; $("rateLabel").textContent = v.toFixed(2) + "×"; }
  $("rate").addEventListener("input", function () { lib.settings.rate = +this.value; $("rateLabel").textContent = (+this.value).toFixed(2) + "×"; if (mode === "file") setRate(); });
  $("rate").addEventListener("change", function () { notes.rate = lib.settings.rate; notes.rateAt = Date.now(); saveNotes(); if (playing) { if (mode === "file") setRate(); else webSpeak(idx); } });
  $("voiceSel").addEventListener("change", function () { lsSet("useDevice", !!this.value); if (this.value) lsSet("voice", this.value); else failed = {}; if (playing) { stopAll(); startAt(idx); } else { heldAt = -1; readyAudio(); } });
  document.addEventListener("keydown", function (e) {
    if (editing && (e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && e.target !== $("findInput")) { e.preventDefault(); goStep(e.shiftKey || /y/i.test(e.key) ? 1 : -1); return; }
    if (editing) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); finishEdit(true); } return; }
    if (!cur() || document.body.classList.contains("setup") || (e.target && /input|select|textarea|button/i.test(e.target.tagName) && !(e.target.tagName === "BUTTON" && /^Arrow/.test(e.key)))) return;
    if (e.code === "Space") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); e.shiftKey ? stepChapter(-1) : stepPara(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); e.shiftKey ? stepChapter(1) : stepPara(1); }
  });
  $("audioBtn").addEventListener("click", function () { closeFind(); $("bmPanel").classList.remove("on"); renderBmPanel(); var on = $("audioPanel").classList.toggle("on"); this.classList.toggle("on", on); this.setAttribute("aria-expanded", String(on)); renderAudio(); });
  $("audioAll").addEventListener("click", function () { makeAudio(""); });
  $("audioOne").addEventListener("click", function () { makeAudio(lib.current); });
  $("audioStop").addEventListener("click", function () { if (!making) return; making.stop = true; progress("Stopping…"); if (lsGet("voiceHere", false)) A.stop(); else A.halt(); });
  $("audioKeep").addEventListener("click", keepAll);
  $("voiceUse").addEventListener("click", useVoice); $("voiceKeep").addEventListener("click", function () { trying = null; renderAudio(); });
  $("narrator").addEventListener("change", function () {
    var v = JSON.parse(JSON.stringify(A.setup(notes))); if (this.value === "") delete v.pick[lib.current]; else v.pick[lib.current] = +this.value;
    notes.voice = v; notes.voiceAt = Date.now(); saveNotes(); linked = null; renderAudio();
  });
  window.addEventListener("hashchange", function () { if (/^#voice=/.test(location.hash)) offerVoice(); if (/^#bring=/.test(location.hash)) offerBring(); });
  // Leaving the app saves the place at once; coming back checks for new text.
  var lastCheck = Date.now();
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { keepDraft(); flushNotes(); pushNotes(); }
    else if (G.signedIn() && navigator.onLine && !playing && !editing && Date.now() - lastCheck > 60000) { lastCheck = Date.now(); sync(); }
  });

  // ---------- start ----------
  mediaHandlers(); loadWebVoices(); renderVoices();
  if (synth) { try { synth.onvoiceschanged = loadWebVoices; } catch (e) {} }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  readBring(); readVoice();
  var answer = G.takeAnswer();
  Promise.all([S.get("books"), S.get("notes"), A.restore()]).then(function (r) {
    books = r[0] || []; notes = S.merge(S.blank(), r[1]); lib.current = notes.current;
    if (G.signedIn() || answer === "picked") { var ids = answer === "picked" || answer === "ok" ? G.takePicked() : []; if (ids.length) useFiles(ids); }
    if (books.length) show(); else setup(answer === "failed" ? "The Google sign-in did not finish. Please allow both permissions and try again." : answer === "not-picked" ? "No files were chosen. Try again, or use the other file window." : "");
  }, function () { setup("This browser is blocking storage, so the books cannot be kept on this device."); }).then(function () {
    var wantPick = false; try { wantPick = sessionStorage.getItem("bows:pick") === "1"; sessionStorage.removeItem("bows:pick"); } catch (e) {}
    if (G.signedIn()) { if (wantPick) chooseHere(); else if (answer !== "not-picked") { sync().then(function () { offers(); var m = flag("making"); flag("making", null); if (m && lib.order.length) { $("audioPanel").classList.add("on"); $("audioBtn").classList.add("on"); makeAudio(m === "all" ? "" : m); } }); return; } }
    else if (G.canTrySilent()) { G.signIn(true); return; }
    else if (books.length && navigator.onLine && G.ready()) setStatus("Press the sync button to check for new text.");
    if (flag("making") && !G.canTrySilent()) { flag("making", null); showNotice("The audio paused because Google needs you to sign in again. Press Update audio to carry on."); }
    offers();
  });
})();
