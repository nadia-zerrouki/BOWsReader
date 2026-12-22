// Chapter audio: which chapters have it, whether it matches the text, making it, storing it in Drive, and keeping it on the device.
window.ChapterAudio = (function () {
  "use strict";
  var S = window.Store, G = window.Google;
  var FRAME = 0.024, BYTES = 192;      // one MP3 frame at 24 kHz, 64 kbps
  var index = { v: 1, folders: {}, ch: {} };  // chapter -> its file in Drive
  var here = {};                       // chapter -> version kept on this device
  var open = {};                       // chapter -> {url, segs, stamp}, ready to play at once

  function hash(s) {
    var a = 0xdeadbeef, b = 0x41c6ce57, i, c;
    for (i = 0; i < s.length; i++) { c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  // ---------- narrators and names ----------
  var DEFAULT = { narrators: [{ name: "Heart", sound: { af_heart: 1 }, speech: { af_heart: 1 }, speed: 1 }], openers: {}, pick: {}, names: {} };
  function setup(notes) { return notes.voice && notes.voice.narrators ? notes.voice : DEFAULT; }
  // A chapter can be given a narrator by hand. Otherwise its first lines decide, if one of them is a narrator's opening line.
  function narratorOf(v, id, text) {
    if (typeof v.pick[id] === "number" && v.narrators[v.pick[id]]) return v.pick[id];
    var first = text.split(/\n+/).slice(0, 4).map(function (p) { return p.replace(/\*/g, "").trim(); });
    for (var i = 0; i < first.length; i++) if (v.narrators[v.openers[first[i]]]) return v.openers[first[i]];
    return 0;
  }
  // What each sentence should sound like. A sentence's mark changes when its words, voice, pause or a name in it changes.
  function keyOf(n) { return JSON.stringify([n.sound, n.speech, n.speed].concat(n.british ? [true] : [])); }
  function plan(v, id, text, sentences) {
    var n = v.narrators[narratorOf(v, id, text)], key = keyOf(n);
    var names = Object.keys(v.names).sort();
    // A sentence that runs on ("No!" he said.) is spoken in one breath with the one before it.
    var groups = [], of = [];
    sentences.forEach(function (s, i) {
      var g = groups[groups.length - 1], before = sentences[i - 1];
      if (g && before.p === s.p && (/^["“‘'(—–…\s]*[a-z]/.test(s.text) || /(^|\s)["“‘(]?(Mr|Mrs|Ms|Dr|St)\.$/.test(before.text))) { g.text += " " + s.text; g.b = i; }
      else groups.push({ text: s.text, a: i, b: i, p: s.p });
      of[i] = groups.length - 1;
    });
    var segs = groups.map(function (s, i) {
      var last = i === groups.length - 1 || groups[i + 1].p !== s.p, low = s.text.toLowerCase().replace(/’/g, "'");
      var used = names.filter(function (w) { return low.indexOf(w.toLowerCase()) >= 0; }).map(function (w) { return w + "=" + v.names[w]; }).join(";");
      return { text: s.text, a: s.a, b: s.b, pause: last ? 0.45 : 0.12, last: last, used: used, h: hash([s.text, last, key, used].join("|")) };
    });
    return { narrator: n, segs: segs, of: of, h: hash(segs.map(function (x) { return x.h; }).join(",")) };
  }

  // ---------- the file: ordinary MP3 with the sentence list in its tag ----------
  function tagText(id, s) {
    var b = new Uint8Array(11 + 2 + s.length * 2), i, n = b.length - 10;
    for (i = 0; i < 4; i++) b[i] = id.charCodeAt(i);
    b[4] = n >>> 24; b[5] = n >>> 16 & 255; b[6] = n >>> 8 & 255; b[7] = n & 255;
    b[10] = 1; b[11] = 255; b[12] = 254;
    for (i = 0; i < s.length; i++) { b[13 + i * 2] = s.charCodeAt(i) & 255; b[14 + i * 2] = s.charCodeAt(i) >> 8; }
    return b;
  }
  function join(list) { var n = 0, o = 0; list.forEach(function (b) { n += b.length; }); var out = new Uint8Array(n); list.forEach(function (b) { out.set(b, o); o += b.length; }); return out; }
  function pack(title, album, artist, segs) {
    var info = JSON.stringify({ v: 1, h: segs.map(function (s) { return s.h; }), f: segs.map(function (s) { return s.mp3.length / BYTES; }) });
    var tags = join([tagText("TIT2", title), tagText("TALB", album), tagText("TPE1", artist), tagText("TXXX", "BOWS\u0000\ufeff" + info)]), n = tags.length;
    var head = new Uint8Array([73, 68, 51, 3, 0, 0, n >>> 21 & 127, n >>> 14 & 127, n >>> 7 & 127, n & 127]);
    return join([head, tags].concat(segs.map(function (s) { return s.mp3; })));
  }
  function unpack(buf) {
    var b = new Uint8Array(buf); if (b[0] !== 73 || b[1] !== 68 || b[2] !== 51) throw new Error("This audio file was not made by the app.");
    var end = 10 + (b[6] << 21 | b[7] << 14 | b[8] << 7 | b[9]), at = 10, info = null;
    while (at + 10 < end) {
      var n = b[at + 4] << 24 | b[at + 5] << 16 | b[at + 6] << 8 | b[at + 7], id = String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]); if (n <= 0) break;
      if (id === "TXXX") { var t = new TextDecoder("utf-16le").decode(b.subarray(at + 13, at + 10 + n)); info = JSON.parse(t.slice(t.indexOf("{"))); }
      at += 10 + n;
    }
    if (!info) throw new Error("This audio file has no sentence list.");
    var t0 = 0, o = end;
    var segs = info.h.map(function (h, i) { var s = { h: h, t: t0, at: o, len: info.f[i] * BYTES }; t0 += info.f[i] * FRAME; o += s.len; return s; });
    if (o !== b.length) throw new Error("This audio file is incomplete.");
    return { segs: segs, seconds: t0, bytes: b };
  }

  // ---------- state ----------
  function restore() { return Promise.all([S.get("audioIndex"), S.get("audioHere")]).then(function (r) { if (r[0]) index = r[0]; here = r[1] || {}; }); }
  function pull() { return G.readApp("audio.json").then(function (o) { if (o && o.ch) { index = o; return S.set("audioIndex", index); } }); }
  function has(id) { return !!(index.ch[id] || here[id]); }
  function state(c, h) { var e = index.ch[c.id]; return !e ? "none" : e.h === h && e.n === fileName(c) ? "ok" : "old"; }
  function onDevice(id) { var e = index.ch[id]; return !!here[id] && (!e || here[id] === e.u); }

  // ---------- playing ----------
  // Brings a chapter's audio into memory, from this device if it is here, from Drive if not.
  var loading = {};
  function load(id) {
    var e = index.ch[id], stamp = e ? e.u : here[id];
    if (open[id] && open[id].stamp === stamp) return Promise.resolve(open[id]);
    if (loading[id]) return loading[id];
    var got = onDevice(id) ? S.get("audio:" + id) : Promise.resolve(null);
    loading[id] = got.then(function (buf) {
      if (buf) return buf;
      if (!navigator.onLine || !G.signedIn()) {
        if (here[id]) return S.get("audio:" + id);
        var x = new Error("not-here"); x.notHere = true; throw x;
      }
      return G.download(e.f).then(function (b) { unpack(b); return keep(id, b, e.u).then(function () { return b; }); });
    }).then(function (buf) {
      var u = unpack(buf); if (open[id]) URL.revokeObjectURL(open[id].url);
      return (open[id] = { url: URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" })), segs: u.segs, seconds: u.seconds, stamp: here[id] || stamp });
    }).finally(function () { delete loading[id]; });
    return loading[id];
  }
  function ready(id) { return open[id] || null; }
  function release(keepIds) { Object.keys(open).forEach(function (id) { if (keepIds.indexOf(id) < 0) { URL.revokeObjectURL(open[id].url); delete open[id]; } }); }
  function keep(id, buf, stamp) { return S.set("audio:" + id, buf).then(function () { here[id] = stamp; return S.set("audioHere", here); }); }
  // Pairs the sentences in the file with the sentences now on the page. Changed sentences have no pair.
  function pair(segs, planned) {
    var toPage = [], toFile = [], from = 0, own = {}, alt = {};
    planned.forEach(function (p) { own[p.h] = true; });
    // Audio made in another voice still belongs to the same sentences, so the highlight can follow it until it is replaced.
    if (segs.filter(function (s) { return own[s.h]; }).length < segs.length / 2) window.VOICES.forEach(function (vo) { var key = keyOf(vo); planned.forEach(function (p, i) { alt[hash([p.text, p.last, key, p.used].join("|"))] = alt[hash([p.text, p.last, key, p.used].join("|"))] || p.h; }); });
    segs.forEach(function (s, a) {
      var h = alt[s.h] || s.h;
      for (var i = from; i < Math.min(planned.length, from + 60); i++) if (planned[i].h === h) { toPage[a] = i; toFile[i] = a; from = i + 1; break; }
    });
    return { toPage: toPage, toFile: toFile };
  }

  // ---------- making ----------
  function plain(t) { return t.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").replace(/&/g, "and").replace(/[^A-Za-z0-9]+/g, " ").trim(); }
  function fileName(c) {
    var n = c.num === null ? "00" : String(c.num).padStart(2, "0"), name = c.num === null ? "Opening" : plain(c.title.replace(/^\s*chapter\s+\d+\s*[–—:-]?\s*/i, ""));
    return "Audio - Book " + c.book + " - Chapter " + n + (name ? " - " + name : "") + ".mp3";
  }
  function folder(key, name, parent) {
    var id = index.folders[key];
    return (id ? G.fileAlive(id) : Promise.resolve(false)).then(function (ok) {
      if (ok) return id;
      return G.createFolder(name, parent).then(function (f) { index.folders[key] = f; return f; });
    });
  }
  var worker = null, stopNow = null, haltNow = null;
  function speak(job, onEvent) {
    if (!worker) worker = new Worker("voice-worker.js", { type: "module" });
    return new Promise(function (ok, no) {
      var out = {};
      function fail(m) { worker.terminate(); worker = null; stopNow = null; no(new Error(m)); }
      haltNow = function () { haltNow = null; stopNow = null; ok(null); };
      stopNow = function () { worker.postMessage({ type: "stop" }); };
      worker.onerror = function (e) { fail(e.message || "The voice could not start."); };
      worker.onmessage = function (e) {
        var m = e.data;
        if (m.type === "seg") { out[m.n] = m.mp3; onEvent(m); }
        else if (m.type === "done") { stopNow = null; ok(out); }
        else if (m.type === "stopped") { stopNow = null; ok(null); }
        else if (m.type === "error") fail(m.message);
        else onEvent(m);
      };
      worker.postMessage(job);
    });
  }
  function oldFile(id) {
    if (!has(id)) return Promise.resolve(null);
    return (here[id] ? S.get("audio:" + id) : G.download(index.ch[id].f)).then(function (b) { return b ? unpack(b) : null; }).catch(function () { return null; });
  }
  // Makes or refreshes one chapter: only sentences that changed are spoken again, then the same Drive file is replaced.
  function make(c, p, names, onEvent, before) {
    return Promise.all([oldFile(c.id), S.get("audioPart")]).then(function (r) {
      // Work left unfinished earlier is picked up again.
      var old = r[0], part = r[1] && r[1].id === c.id ? r[1].have : {}, have = Object.assign({}, part), fresh = Object.assign({}, part); if (old) old.segs.forEach(function (s) { have[s.h] = old.bytes.slice(s.at, s.at + s.len); });
      var todo = [], asked = {};
      p.segs.forEach(function (s, i) { if (!have[s.h] && !asked[s.h]) { asked[s.h] = true; todo.push({ n: i, text: s.text, pause: s.pause }); } });
      onEvent({ type: "plan", total: todo.length, all: p.segs.length });
      return (todo.length ? speak({ type: "chapter", segs: todo, narrator: p.narrator, names: names }, function (m) {
        if (m.type === "seg") { fresh[p.segs[m.n].h] = m.mp3; if (m.count % 25 === 0) S.set("audioPart", { id: c.id, have: fresh }).catch(function () {}); }
        onEvent(m);
      }) : Promise.resolve({})).catch(function (e) { return S.set("audioPart", { id: c.id, have: fresh }).then(function () { throw e; }); }).then(function (made) {
        if (!made) return S.set("audioPart", { id: c.id, have: fresh }).then(function () { return null; });
        Object.keys(made).forEach(function (n) {
          var m = made[n]; if (!m.length || m.length % BYTES || m[0] !== 255) throw new Error("A piece of audio came out damaged.");
          have[p.segs[n].h] = m;
        });
        var buf = pack(c.title, c.label, "BOWsReader - " + p.narrator.name, p.segs.map(function (s) { return { h: s.h, mp3: have[s.h] }; })).buffer, info = unpack(buf), e = index.ch[c.id], name = fileName(c);
        onEvent({ type: "saving" });
        // Kept until it is safely in Drive, so a lost connection or an expired sign-in costs nothing.
        return S.set("audioPart", { id: c.id, have: have }).then(before).then(function () { return folder("root", "Audio - Books Of The Wills", null).then(function (root) { return folder("b" + c.book, "Audio - Book " + c.book, root); }); }).then(function (dir) {
          return (e ? G.fileAlive(e.f) : Promise.resolve(false)).then(function (ok) { return G.upload(ok ? e.f : null, name, dir, new Blob([buf], { type: "audio/mpeg" })); });
        }).then(function (f) {
          index.ch[c.id] = { f: f, h: p.h, n: name, b: c.book, k: c.num, u: Date.now().toString(36), s: buf.byteLength, d: Math.round(info.seconds) };
          return keep(c.id, buf, index.ch[c.id].u).catch(function () {}).then(function () { return Promise.all([S.set("audioIndex", index), G.writeApp("audio.json", index)]); });
        }).then(function () { return S.del("audioPart"); }).then(function () { return true; });
      });
    });
  }
  // One spoken line, to try a voice. Nothing is saved.
  function sample(voice, text, names, onEvent) { return speak({ type: "chapter", segs: [{ n: 0, text: text, pause: 0.3 }], narrator: voice, names: names }, onEvent).then(function (o) { return o && o[0] ? URL.createObjectURL(new Blob([o[0]], { type: "audio/mpeg" })) : null; }); }
  function stop() { if (stopNow) stopNow(); }
  function halt() { if (worker) { worker.terminate(); worker = null; } if (haltNow) haltNow(); }
  // A renamed chapter keeps its audio, matched by its number. Copies of chapters that no longer exist leave this device.
  function adopt(list) {
    var now = {}; list.forEach(function (c) { now[c.id] = c; });
    Object.keys(index.ch).forEach(function (id) {
      var e = index.ch[id]; if (now[id] || e.k === null) return;
      var to = list.filter(function (c) { return c.book === e.b && c.num === e.k && !index.ch[c.id]; })[0];
      if (to) { index.ch[to.id] = e; delete index.ch[id]; }
    });
    var gone = Object.keys(here).filter(function (id) { return !now[id]; });
    gone.forEach(function (id) { delete here[id]; S.del("audio:" + id); });
    return gone.length ? S.set("audioHere", here) : Promise.resolve();
  }

  return { sample: sample, restore: restore, pull: pull, has: has, state: state, onDevice: onDevice, load: load, ready: ready, release: release, pair: pair, plan: plan, setup: setup, narratorOf: narratorOf, make: make, stop: stop, halt: halt, adopt: adopt, stale: function () { return Object.keys(here).filter(function (id) { return index.ch[id] && here[id] !== index.ch[id].u; }); },
    entry: function (id) { return index.ch[id]; }, fileName: fileName, pack: pack, unpack: unpack };
})();
