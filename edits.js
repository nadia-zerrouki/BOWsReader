// Edits made in the app: shown at once, sent to the Google Doc as suggestions, and dropped once they are accepted or refused there.
// An edit is a run of whole paragraphs: {i: where, o: the manuscript's paragraphs, n: the new ones, at: when, by: device, sg: suggestion ids once sent}.
window.Edits = (function () {
  "use strict";
  var G = window.Google;
  function paras(t) { return (t || "").split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  // ---------- comparing two lists ----------
  // Returns the stretches that differ, as [startA, endA, startB, endB].
  function changes(a, b) {
    var s = 0, ea = a.length, eb = b.length, out = [];
    while (s < ea && s < eb && a[s] === b[s]) s++;
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
    var n = ea - s, m = eb - s, i, j, w = m + 1; if (!n && !m) return out;
    if (n * m > 6e6) return [[s, ea, s, eb]];
    var t = new Uint16Array((n + 1) * w);
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) t[i * w + j] = a[s + i] === b[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    i = j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[s + i] === b[s + j]) { i++; j++; continue; }
      var i0 = i, j0 = j;
      while ((i < n || j < m) && !(i < n && j < m && a[s + i] === b[s + j])) { if (j >= m || (i < n && t[(i + 1) * w + j] >= t[i * w + j + 1])) i++; else j++; }
      out.push([s + i0, s + i, s + j0, s + j]);
    }
    return out;
  }

  // ---------- edits against the manuscript ----------
  // The edits that turn the manuscript's text into the new text. Edits already sent and still the same keep their suggestions.
  function make(base, next, old) {
    var out = [], hit = [];
    changes(base, next).forEach(function (c) {
      // An added paragraph is tied to a neighbour, so its place can be found again.
      if (c[0] === c[1]) { if (c[0] > 0) { c[0]--; c[2]--; } else if (base.length) { c[1]++; c[3]++; } }
      var p = out[out.length - 1];
      if (p && c[0] < p[1]) { p[1] = Math.max(p[1], c[1]); p[3] = Math.max(p[3], c[3]); } else out.push(c);
    });
    // Neighbouring paragraphs that were each reworded are separate edits, so each can be accepted by itself.
    out = out.reduce(function (l, c) {
      if (c[1] - c[0] !== c[3] - c[2] || c[1] - c[0] < 2) return l.concat([c]);
      for (var k = 0; k < c[1] - c[0]; k++) if (base[c[0] + k] !== next[c[2] + k]) l.push([c[0] + k, c[0] + k + 1, c[2] + k, c[2] + k + 1]);
      return l;
    }, []);
    var list = out.map(function (c) {
      var e = { i: c[0], o: base.slice(c[0], c[1]), n: next.slice(c[2], c[3]), at: Date.now() };
      (old || []).forEach(function (x, k) { if (!hit[k] && same(x.o, e.o) && same(x.n, e.n)) { hit[k] = true; e.at = x.at; e.by = x.by; if (x.sg) { e.sg = x.sg; e.rv = x.rv; } } });
      return e;
    });
    // Suggestions of edits that were changed or undone have to be taken back. Edits the manuscript has overtaken stay listed.
    var back = [];
    (old || []).forEach(function (x, k) { if (hit[k]) return; if (find(base, x.o, x.i) < 0) list.push(x); else if (x.sg) back = back.concat(x.sg); });
    return { list: list, back: back };
  }
  function find(all, part, near) {
    var best = -1; if (!part.length) return -1;
    for (var i = 0; i + part.length <= all.length; i++) {
      for (var k = 0; k < part.length && all[i + k] === part[k]; k++);
      if (k === part.length && (best < 0 || Math.abs(i - near) < Math.abs(best - near))) best = i;
    }
    return best;
  }
  // The text with the edits in it, and how each edit stands: "on", "done" (now in the manuscript) or "lost" (that passage has changed).
  function apply(base, list) {
    var spots = [], state = (list || []).map(function (e) {
      var o = find(base, e.o, e.i), n = find(base, e.n, e.i);
      // Where the same paragraph occurs more than once, the one nearest the edit’s own place counts.
      if (n >= 0 && Math.abs(n - e.i) < 30 && (o < 0 || Math.abs(n - e.i) < Math.abs(o - e.i) || (e.n.length > e.o.length && o >= n && o < n + e.n.length))) return "done";
      if (o < 0) return e.n.length ? "lost" : "done";
      if (spots.some(function (s) { return o < s[1] && o + e.o.length > s[0]; })) return "lost";
      spots.push([o, o + e.o.length, e]); return "on";
    });
    var out = base.slice(), marks = [];
    spots.sort(function (a, b) { return b[0] - a[0]; }).forEach(function (s) { Array.prototype.splice.apply(out, [s[0], s[1] - s[0]].concat(s[2].n)); });
    spots.reverse(); var shift = 0;
    spots.forEach(function (s) { s[2].n.forEach(function (p, k) { if (s[2].o.indexOf(p) < 0) marks.push(s[0] + shift + k); }); if (!s[2].n.length) marks.push(Math.max(0, s[0] + shift - 1)); shift += s[2].n.length - s[2].o.length; });
    return { paras: out, state: state, marks: marks, at: spots.map(function (s) { return [s[2], s[0]]; }) };
  }

  // ---------- writing into the Google Doc ----------
  // The manuscript as single characters with their positions, leaving out other people's pending additions.
  function chars(doc) {
    var out = [], ids = {}, note = function (l) { (l || []).forEach(function (x) { ids[x] = true; }); };
    (doc.tabs || []).forEach(function (t) {
      var tab = (t.tabProperties || {}).tabId, cur = [];
      ((((t.documentTab || {}).body || {}).content) || []).forEach(function (c) {
        if (!c.paragraph) return;
        (c.paragraph.elements || []).forEach(function (e) {
          var r = e.textRun; if (!r || !r.content) return;
          note(r.suggestedInsertionIds); note(r.suggestedDeletionIds); note(Object.keys(r.suggestedTextStyleChanges || {}));
          if (r.suggestedInsertionIds && r.suggestedInsertionIds.length) return;
          for (var k = 0; k < r.content.length; k++) {
            var ch = r.content[k], x = { c: ch === "\u000b" ? " " : ch, at: e.startIndex + k, it: !!(r.textStyle || {}).italic };
            if (ch === "\n") { out.push({ x: cur, end: x.at, tab: tab, head: (c.paragraph.paragraphStyle || {}).namedStyleType === "HEADING_1" }); cur = []; } else cur.push(x);
          }
        });
      });
    });
    out.forEach(function (p) { while (p.x.length && !p.x[0].c.trim()) p.x.shift(); while (p.x.length && !p.x[p.x.length - 1].c.trim()) p.x.pop(); });
    return { paras: out.filter(function (p) { return p.x.length; }), ids: ids };
  }
  function bare(s) { return s.replace(/\*/g, ""); }
  function textOf(p) { return p.x.map(function (x) { return x.c; }).join(""); }
  // New text as characters: *stars* mean italics.
  function styled(list) {
    var out = [], it = false;
    list.forEach(function (p, k) { if (k) out.push({ c: "\n", it: false }); it = false; for (var i = 0; i < p.length; i++) { if (p[i] === "*") it = !it; else out.push({ c: p[i], it: it }); } });
    return out;
  }
  function words(cs) {
    var out = [];
    cs.forEach(function (x, i) {
      var kind = x.c === "\n" ? "n" : /\s/.test(x.c) ? "s" : /[\p{L}\p{N}\p{M}'’\ud800-\udfff]/u.test(x.c) ? "w" : "p", l = out[out.length - 1];
      if (l && kind === "w" && l.kind === "w") { l.b = i + 1; l.key += x.c + (x.it ? 1 : 0); }
      else out.push({ kind: kind, a: i, b: i + 1, key: kind + x.c + (kind === "n" || kind === "s" ? "" : x.it ? 1 : 0) });
    });
    return out;
  }
  // Finds the passage inside its chapter and turns the edit into the smallest set of insertions and deletions, last one first.
  function requests(all, title, e) {
    var from = -1, to = all.length, k;
    for (k = 0; k < all.length; k++) if (all[k].head) { if (from >= 0) { to = k; break; } if (window.Store.sameChapter(textOf(all[k]), title)) from = k + 1; }
    if (from < 0) return null;
    var part = all.slice(from, to), at = find(part.map(textOf), e.o.map(bare), e.i); if (at < 0) return null;
    var ps = part.slice(at, at + e.o.length), tab = ps[0].tab, old = [];
    ps.forEach(function (p, i) { if (i) old.push({ c: "\n", at: ps[i - 1].end, it: false }); old = old.concat(p.x); });
    var neu = styled(e.n), A = words(old), B = words(neu), diff = changes(A.map(function (w) { return w.key; }), B.map(function (w) { return w.key; }));
    // Changes with only a space between them read better as one.
    diff = diff.reduce(function (l, c) {
      var p = l[l.length - 1]; if (p && A.slice(p[1], c[0]).every(function (w) { return w.kind === "s"; })) { p[1] = c[1]; p[3] = c[3]; } else l.push(c); return l;
    }, []);
    var req = [];
    if (!e.n.length) {
      // A removed paragraph goes together with its line break.
      var a0 = old[0].at, before = part[at - 1] || all[from - 1]; diff = [];
      if (part[at + e.o.length] || !before) req.push({ deleteContentRange: { range: { startIndex: a0, endIndex: ps[ps.length - 1].end + 1, tabId: tab } } });
      else req.push({ deleteContentRange: { range: { startIndex: before.end, endIndex: ps[ps.length - 1].end, tabId: tab } } });
      return { at: a0, tab: tab, req: req };
    }
    diff.reverse().forEach(function (c) {
      var a = c[0] < A.length ? A[c[0]].a : old.length, b = c[1] > c[0] ? A[c[1] - 1].b : a, add = c[3] > c[2] ? neu.slice(B[c[2]].a, B[c[3] - 1].b) : [];
      var put = b > a ? old[b - 1].at + 1 : a > 0 ? old[a - 1].at + 1 : old[0].at;
      if (add.length) {
        req.push({ insertText: { text: add.map(function (x) { return x.c; }).join(""), location: { index: put, tabId: tab } } });
        var near = [old[a - 1], old[a], old[b - 1], old[b]].some(function (x) { return x && x.it; });
        if (near || add.some(function (x) { return x.it; })) for (var i = 0; i < add.length;) {
          var j = i; while (j < add.length && add[j].it === add[i].it) j++;
          req.push({ updateTextStyle: { range: { startIndex: put + i, endIndex: put + j, tabId: tab }, textStyle: { italic: add[i].it }, fields: "italic" } }); i = j;
        }
      }
      // Skips over pending additions of others that sit inside the passage.
      for (var y = b; y > a;) { var z = y - 1; while (z > a && old[z - 1].at === old[z].at - 1) z--; req.push({ deleteContentRange: { range: { startIndex: old[z].at, endIndex: old[y - 1].at + 1, tabId: tab } } }); y = z; }
    });
    return { at: old[0].at, tab: tab, req: req };
  }

  // Proves once, on a scratch document, that Google records suggestions for this app. Otherwise an edit could change a manuscript directly.
  function prove() {
    try { if (localStorage.getItem("bows:suggests") === "1") return Promise.resolve(); } catch (e) {}
    return G.createDoc("Temporary - BOWsReader - Suggestion check").then(function (id) {
      return G.docWrite(id, { requests: [{ insertText: { text: "test", location: { index: 1 } } }], writeControl: { writeMode: "SUGGEST" } }).then(function () { return G.docText(id); }).then(function (d) {
        var clean = JSON.stringify(d).indexOf("test") < 0;
        return G.docInline(id).then(function (x) { return clean && Object.keys(chars(x).ids).length > 0; });
      }).then(function (ok) { return G.bin(id).catch(function () {}).then(function () { return ok; }); }, function (e) { return G.bin(id).catch(function () {}).then(function () { throw e; }); });
    }).then(function (ok) {
      if (!ok) throw new Error("Google did not record a suggestion, so nothing was sent to the manuscript.");
      try { localStorage.setItem("bows:suggests", "1"); } catch (e) {}
    });
  }
  // jobs: [{title, e}] for one document. Takes back withdrawn suggestions, then sends the waiting edits. Marks each edit as it goes.
  function send(docId, jobs, back) {
    var left = [];
    return prove().then(function () { return G.docInline(docId); }).then(function (doc) {
      var c = chars(doc), old = back.filter(function (id) { return c.ids[id]; });
      if (!old.length) return [doc, c];
      return G.docWrite(docId, { requests: old.map(function (id) { return { rejectSuggestion: { suggestionId: id } }; }), writeControl: { requiredRevisionId: doc.revisionId } }).then(function () { return G.docInline(docId); }).then(function (d) { return [d, chars(d)]; });
    }).then(function (r) {
      var rev = r[0].revisionId, todo = [];
      jobs.forEach(function (j) { var q = requests(r[1].paras, j.title, j.e); if (q && q.req.length) todo.push({ j: j, q: q }); else left.push(j); });
      // Last passage first, so earlier positions stay true.
      todo.sort(function (a, b) { return b.q.at - a.q.at; });
      var seen = r[1].ids;
      return todo.reduce(function (p, t) {
        return p.then(function () { return G.docWrite(docId, { requests: t.q.req, writeControl: { writeMode: "SUGGEST", requiredRevisionId: rev } }); }).then(function (a) {
          rev = (a.writeControl || {}).requiredRevisionId;
          // Marked as sent straight away, so nothing is ever sent twice.
          t.j.e.sg = []; return G.docInline(docId).then(function (d) { var now = chars(d).ids; rev = d.revisionId; t.j.e.sg = Object.keys(now).filter(function (id) { return !seen[id]; }); t.j.e.rv = rev; seen = now; });
        });
      }, Promise.resolve());
    }).then(function () { return left; });
  }
  // Which suggestions are still open in a document.
  function open(docId) { return G.docInline(docId).then(function (d) { return { ids: chars(d).ids, rev: d.revisionId }; }); }

  return { paras: paras, make: make, apply: apply, send: send, open: open, requests: requests, chars: chars, changes: changes };
})();
