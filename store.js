// Offline storage on this device, reading the manuscripts, and merging bookmarks between devices.
window.Store = (function () {
  "use strict";
  // ---------- device storage ----------
  var dbp = null;
  function db() {
    return dbp || (dbp = new Promise(function (ok, no) {
      var r = indexedDB.open("bowsreader", 1);
      r.onupgradeneeded = function () { r.result.createObjectStore("kv"); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { dbp = null; no(r.error); };
    }));
  }
  function run(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (ok, no) {
        var t = d.transaction("kv", mode), q = fn(t.objectStore("kv"));
        t.oncomplete = function () { ok(q && q.result); };
        t.onerror = t.onabort = function () { no(t.error); };
      });
    });
  }
  function get(k) { return run("readonly", function (s) { return s.get(k); }); }
  function set(k, v) { return run("readwrite", function (s) { return s.put(v, k); }); }
  function del(k) { return run("readwrite", function (s) { return s.delete(k); }); }
  function clear() { return run("readwrite", function (s) { return s.clear(); }); }

  // ---------- manuscripts ----------
  function numberOf(title) { var m = /^\s*chapter\s+(\d+)/i.exec(title); return m ? +m[1] : null; }
  // "Chapter 3A – Name (3,427)" is shown as "Chapter 3 – Name": the letter and the word count are tracking marks.
  function cleanTitle(t) {
    return t.replace(/\s*\(\d[\d,.]*\)\s*$/, "").replace(/^(\s*chapter\s+\d+)[A-Z]\b/i, "$1").trim();
  }
  // Chapters are known by their name, not their number, so renumbering keeps bookmarks in place.
  function slug(t) {
    var name = t.replace(/^\s*chapter\s+\d+\s*[–—:-]?\s*/i, "") || t;
    return name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }
  function sameChapter(heading, title) { return cleanTitle(heading) === title || (/^opening$/i.test(heading.trim()) && /^Opening Book \d+$/.test(title)); }
  // Turns a Google Doc into chapters. Each Heading 1 starts a chapter; what comes before the first one is front matter.
  function parseDoc(doc) {
    var name = (doc.title || "Untitled").replace(/^Manuscript\s*-\s*/i, "");
    var m = /book\s*(\d+)/i.exec(name), book = m ? +m[1] : 99, seen = {}, out = [], cur = null;
    (doc.tabs || []).forEach(function (tab) {
      ((((tab.documentTab || {}).body || {}).content) || []).forEach(function (c) {
        if (!c.paragraph) return;
        var s = "";
        (c.paragraph.elements || []).forEach(function (e) {
          var r = e.textRun; if (!r || !r.content) return;
          var x = r.content;
          if (r.textStyle && r.textStyle.italic && x.trim()) x = x.replace(/^(\s*)([\s\S]*?)(\s*)$/, "$1*$2*$3");
          s += x;
        });
        s = s.replace(/\*\*/g, "").replace(/\u000b/g, " ").trim();
        if (!s) return;
        if ((c.paragraph.paragraphStyle || {}).namedStyleType === "HEADING_1") {
          var t = cleanTitle(s.replace(/\*/g, ""));
          if (/^opening$/i.test(t)) t = "Opening Book " + book;
          var id = book + ":" + slug(t), n = 2;
          while (seen[id]) id = book + ":" + slug(t) + "-" + n++;
          seen[id] = true;
          cur = { id: id, title: t, num: numberOf(t), paras: [] }; out.push(cur);
        } else if (cur) cur.paras.push(s);
      });
    });
    return {
      book: book, label: name.replace(/^(Book\s*\d+)\s*-\s*/i, "$1 – "),
      chapters: out.map(function (c) { return { id: c.id, title: c.title, num: c.num, text: c.paras.join("\n") }; })
    };
  }

  // ---------- shared notes: bookmarks, stars, reading place ----------
  function blank() { return { v: 1, docs: [], docsAt: 0, current: "", currentAt: 0, rate: 1, rateAt: 0, ch: {} }; }
  function newer(a, b, at) { return (b[at] || 0) > (a[at] || 0); }
  // The most recent change wins, separately for each chapter's place, bookmarks and star.
  function merge(a, b) {
    var o = JSON.parse(JSON.stringify(a || blank())); b = b || blank();
    [["docs", "docsAt"], ["current", "currentAt"], ["rate", "rateAt"], ["voice", "voiceAt"], ["settled", "settledAt"]].forEach(function (p) {
      if (newer(o, b, p[1])) { o[p[0]] = b[p[0]]; o[p[1]] = b[p[1]]; }
    });
    Object.keys(b.ch || {}).forEach(function (id) {
      var x = o.ch[id] || (o.ch[id] = {}), y = b.ch[id];
      [["at", "atAt"], ["bm", "bmAt"], ["star", "starAt"], ["ed", "edAt"], ["back", "edAt2"]].forEach(function (p) {
        if (newer(x, y, p[1])) { x[p[0]] = y[p[0]]; x[p[1]] = y[p[1]]; }
      });
    });
    return JSON.parse(JSON.stringify(o));
  }
  // A renamed chapter keeps its notes when the old name is gone and the number is the same.
  function carryRenames(notes, oldCh, newCh) {
    var have = {}; newCh.forEach(function (c) { have[c.id] = true; });
    var had = {}; oldCh.forEach(function (c) { had[c.id] = true; });
    oldCh.forEach(function (c) {
      var pick = notes.voice && notes.voice.pick || {};
      if (have[c.id] || c.num === null) return;
      var to = newCh.filter(function (n) { return n.num === c.num && !had[n.id] && n.id.split(":")[0] === c.id.split(":")[0]; })[0];
      if (to && notes.current === c.id) { notes.current = to.id; notes.currentAt = Date.now(); }
      if (to && c.id in pick && !(to.id in pick)) { pick[to.id] = pick[c.id]; delete pick[c.id]; notes.voiceAt = Date.now(); }
      if (to && notes.ch[c.id] && !notes.ch[to.id]) { notes.ch[to.id] = notes.ch[c.id]; delete notes.ch[c.id]; }
    });
  }
  return { sameChapter: sameChapter, get: get, set: set, del: del, clear: clear, parseDoc: parseDoc, blank: blank, merge: merge, carryRenames: carryRenames };
})();
