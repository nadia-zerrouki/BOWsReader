// Random edits on made-up text: the suggestions, once accepted, must give exactly the edited text; refused, exactly the old one.
const fs = require("fs"), path = require("path"); global.window = { Google: {} }; global.indexedDB = {}; global.localStorage = { getItem() {}, setItem() {} };
for (const f of ["store.js", "edits.js"]) eval(fs.readFileSync(path.join(__dirname, "..", f), "utf8"));
const E = window.Edits, S = window.Store; let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const W = "lamp boat *rain* gate “No!” hill Pell’s, slow. bread 1,250 *deep blue* door; *Oh.* why? the and".split(" ");
const W2 = ["*deep blue*"].concat(W.filter((w) => (w.match(/\*/g) || []).length !== 1));
const line = () => Array.from({ length: 3 + rnd(12) }, () => W2[rnd(W2.length)]).join(" ");
// document as characters {c, it, ins, del}
function build(chs) { const d = []; for (const [t, ps] of chs) { for (const p of [["H", t], ...ps.map((x) => ["N", x])]) { let it = false; for (const c of p[1]) if (c === "*") it = !it; else d.push({ c, it }); d.push({ c: "\n", it: false, st: p[0] }); } } return d; }
function json(d) { const content = []; let el = [], start = 1; d.forEach((x, i) => { el.push({ startIndex: i + 1, textRun: { content: x.c, textStyle: { italic: x.it }, ...(x.ins ? { suggestedInsertionIds: [x.ins] } : {}), ...(x.del ? { suggestedDeletionIds: [x.del] } : {}) } }); if (x.c === "\n") { content.push({ paragraph: { paragraphStyle: { namedStyleType: x.st === "H" ? "HEADING_1" : "NORMAL_TEXT" }, elements: el } }); el = []; } }); return { title: "Manuscript - Book 1 - T", tabs: [{ tabProperties: { tabId: "t" }, documentTab: { body: { content } } }] }; }
function run(d, req, id) { for (const r of req) { if (r.insertText) { const i = r.insertText.location.index - 1, st = d.slice(i).find((x) => x.c === "\n").st; d.splice(i, 0, ...[...Array(r.insertText.text.length)].map((_, k) => ({ c: r.insertText.text[k], it: i > 0 ? d[i - 1].it : false, ins: id, st }))); }
  else if (r.updateTextStyle) { const g = r.updateTextStyle.range; for (let i = g.startIndex - 1; i < g.endIndex - 1; i++) { if (!d[i].ins) throw Error("styled old text"); d[i].it = r.updateTextStyle.textStyle.italic; } }
  else { const g = r.deleteContentRange.range; for (let i = g.startIndex - 1; i < g.endIndex - 1; i++) { if (d[i].ins) throw Error("deleted someone's addition"); d[i].del = id; } } } }
const accept = (d) => d.filter((x) => !x.del || x.ins === "other").map((x) => ({ ...x, ins: 0, del: 0 })), refuse = (d) => d.filter((x) => !x.ins).map((x) => ({ ...x, del: 0 }));
const flat = (ps) => { const d = build([["x", ps]]); return d.slice(2).map((x) => x.c + (x.c.trim() && x.it ? "_" : "")).join(""); };
let bad = 0, size = 0, ids = 0; const N = 4000;
for (let n = 0; n < N; n++) {
  const a = Array.from({ length: 4 + rnd(8) }, line); if (n % 3 === 0) for (let k = 0; k < 3; k++) a[rnd(a.length)] = a[rnd(a.length)];   // repeated paragraphs
  const other = [line(), line()], b = a.slice();
  for (let k = 0; k < 1 + rnd(4); k++) { const i = rnd(b.length), w = (b[i] || "x").split(" "), how = rnd(6);
    if (how === 0 && b.length > 2) b.splice(i, 1); else if (how === 1) b.splice(i + rnd(2), 0, line()); else if (how === 2) b[i] = bareJoin(w, i); else { w.splice(rnd(w.length), rnd(2), W2[rnd(W2.length)]); b[i] = fix(w.join(" ")); } }
  function bareJoin(w) { return fix(w.reverse().join(" ")); } function fix(s) { return (s.match(/\*/g) || []).length % 2 ? s.replace(/\*/g, "") : s.replace(/\*\*/g, "").trim() || "x"; }
  const nx = E.paras(b.join("\n")), base = E.paras(a.join("\n")), m = E.make(base, nx, []), ap = E.apply(base, m.list);
  if (JSON.stringify(ap.paras) !== JSON.stringify(nx) || ap.state.some((s) => s !== "on")) { bad++; if (bad < 4) console.log("overlay", ap.state, base, nx, m.list); continue; }
  const d = build([["Chapter 1A – One (12)", other], ["Chapter 2 – Two (99)", a], ["Chapter 3 – Three", other]]), was = JSON.stringify(refuse(d));
  if (rnd(2)) { const at = 60 + rnd(60); d.splice(at, 0, { c: "Z", it: false, ins: "other" }); }
  const all = E.chars(json(d)), qs = m.list.map((e) => E.requests(all.paras, "Chapter 2 – Two", e)); if (qs.includes(null)) { bad++; console.log("not found"); continue; }
  try { qs.sort((x, y) => y.at - x.at).forEach((q, k) => { run(d, q.req, "s" + k); size += JSON.stringify(q.req).length; ids++; }); } catch (e) { bad++; if (bad < 5) console.log(e.message, base, nx); continue; }
  if (JSON.stringify(refuse(d)) !== was) { bad++; console.log("refuse differs"); }
  const got = S.parseDoc(json(accept(d.filter((x) => x.ins !== "other")))).chapters; const t = E.paras(got[1].text);
  if (got.length !== 3 || flat(t) !== flat(nx)) { bad++; if (bad < 5) console.log("accepted differs\n", flat(t), "\n", flat(nx)); }
  else if (n % 3 && E.apply(t, m.list).state.some((s) => s !== "done") && JSON.stringify(t) === JSON.stringify(nx)) { bad++; if (bad < 5) console.log("not seen as done", E.apply(t, m.list).state, m.list, t); }
}
console.log(bad ? "FAILED " + bad + " of " + N : "all " + N + " passed"); process.exit(bad ? 1 : 0);
