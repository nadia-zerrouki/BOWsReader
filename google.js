// Everything that talks to Google: sign-in, the file chooser, the manuscripts and the shared notes file.
// Permissions asked for: only the files the reader picks (drive.file) and this app's own notes (drive.appdata).
window.Google = (function () {
  "use strict";
  var CFG = window.BOWS_CONFIG || {}, SCOPES = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata";
  var token = null, expires = 0;
  function ready() { return !!(CFG.clientId && CFG.apiKey && CFG.projectNumber); }
  function here() { return location.origin + location.pathname.replace(/index\.html$/, ""); }
  function sGet(k) { try { return sessionStorage.getItem("bows:" + k); } catch (e) { return null; } }
  function sSet(k, v) { try { v === null ? sessionStorage.removeItem("bows:" + k) : sessionStorage.setItem("bows:" + k, v); } catch (e) {} }
  function lGet(k) { try { return localStorage.getItem("bows:" + k); } catch (e) { return null; } }
  function lSet(k, v) { try { v === null ? localStorage.removeItem("bows:" + k) : localStorage.setItem("bows:" + k, v); } catch (e) {} }

  // ---------- sign-in ----------
  // A full-page trip to Google and back; pop-ups are unreliable in apps installed on a phone.
  function signIn(silent) {
    var bytes = new Uint8Array(16); crypto.getRandomValues(bytes);
    var state = Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    sSet("state", state); sSet("silent", silent ? "1" : null);
    var q = new URLSearchParams({ client_id: CFG.clientId, redirect_uri: here(), response_type: "token", scope: SCOPES, state: state, include_granted_scopes: "true" });
    if (silent) q.set("prompt", "none");
    if (lGet("hint")) q.set("login_hint", lGet("hint"));
    location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + q);
  }
  // Google's own full-page file chooser. It works however many Google accounts the browser is signed in to.
  // It can only ask for file access, so a normal sign-in follows it.
  function choosePage() {
    var bytes = new Uint8Array(16); crypto.getRandomValues(bytes);
    var state = "pick" + Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    sSet("state", state); sSet("silent", null);
    var q = new URLSearchParams({ client_id: CFG.clientId, redirect_uri: here(), response_type: "token", scope: "https://www.googleapis.com/auth/drive.file", state: state,
      prompt: "consent", trigger_onepick: "true", allow_multiple: "true", mimetypes: "application/vnd.google-apps.document" });
    if (lGet("hint")) q.set("login_hint", lGet("hint"));
    location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + q);
  }
  // The files chosen on that page, once.
  function takePicked() { var p = sGet("picked"); sSet("picked", null); return p ? p.split(",").filter(Boolean) : []; }
  // Reads Google's answer from the address, then removes it. Returns "ok", "failed", "silent-failed", "picked", "not-picked" or "".
  function takeAnswer() {
    var h = new URLSearchParams(location.hash.slice(1) + "&" + location.search.slice(1));
    if (!h.get("state")) {
      if (+sGet("expires") > Date.now()) { token = sGet("token"); expires = +sGet("expires"); }
      return "";
    }
    history.replaceState(null, "", here());
    var good = h.get("state") === sGet("state"), silent = sGet("silent") === "1";
    sSet("state", null); sSet("silent", null);
    if (!good) return "failed";
    if (/^pick/.test(h.get("state"))) {
      var ids = h.get("picked_file_ids");
      if (+sGet("expires") > Date.now()) { token = sGet("token"); expires = +sGet("expires"); }
      if (!ids) return "not-picked";
      sSet("picked", ids); return "picked";
    }
    if (!h.get("access_token")) { if (silent) sSet("noSilent", "1"); return silent ? "silent-failed" : "failed"; }
    if ((h.get("scope") || "").indexOf("drive.file") < 0 || h.get("scope").indexOf("drive.appdata") < 0) return "failed";
    token = h.get("access_token"); expires = Date.now() + (+h.get("expires_in") - 60) * 1000;
    sSet("token", token); sSet("expires", String(expires)); sSet("noSilent", null); lSet("known", "1");
    return "ok";
  }
  function signedIn() { return !!token && Date.now() < expires; }
  function dropToken() { token = null; expires = 0; sSet("token", null); sSet("expires", null); }
  function canTrySilent() { return ready() && navigator.onLine && lGet("known") === "1" && !sGet("noSilent"); }
  function forget() { dropToken(); lSet("known", null); lSet("hint", null); appIds = {}; }

  function call(url, opt) {
    opt = opt || {}; opt.headers = Object.assign({ Authorization: "Bearer " + token }, opt.headers || {});
    return fetch(url, opt).then(function (r) {
      if (r.ok) return r;
      if (r.status === 401) dropToken();
      return r.json().catch(function () { return {}; }).then(function (b) {
        var e = new Error((b.error && b.error.message) || "no details given"); e.status = r.status; throw e;
      });
    });
  }
  function json(url, opt) { return call(url, opt).then(function (r) { return r.json(); }); }

  // Remembers, on this device only, which account signed in, so the next sign-in can be automatic.
  function rememberAccount() {
    if (lGet("hint")) return Promise.resolve();
    return json("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)").then(function (a) { if (a.user && a.user.emailAddress) lSet("hint", a.user.emailAddress); }, function () {});
  }

  // ---------- manuscripts ----------
  var DOCS = "https://docs.googleapis.com/v1/documents/", MODE = "?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS&fields=";
  var FIELDS = "title,revisionId,tabs(documentTab(body(content(paragraph(paragraphStyle(namedStyleType),elements(textRun(content,textStyle(italic))))))))";
  function docInfo(id) { return json(DOCS + encodeURIComponent(id) + MODE + "title,revisionId"); }
  function docText(id) { return json(DOCS + encodeURIComponent(id) + MODE + encodeURIComponent(FIELDS)); }

  // The same document with everyone's pending suggestions in place, which gives the true positions for writing.
  function docInline(id) { return json(DOCS + encodeURIComponent(id) + "?includeTabsContent=true&suggestionsViewMode=SUGGESTIONS_INLINE&fields=" + encodeURIComponent("revisionId,tabs(tabProperties(tabId),documentTab(body(content(paragraph(paragraphStyle(namedStyleType),elements(startIndex,textRun(content,textStyle(italic),suggestedInsertionIds,suggestedDeletionIds,suggestedTextStyleChanges)))))))")); }
  function docWrite(id, body) { return json(DOCS + encodeURIComponent(id) + ":batchUpdate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  function createDoc(name) { return json(FILES + "?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name, mimeType: "application/vnd.google-apps.document" }) }).then(function (f) { return f.id; }); }
  function bin(id) { return json(FILES + "/" + encodeURIComponent(id) + "?fields=id", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) }); }

  function loadPicker() {
    return new Promise(function (ok, no) {
      function go() { window.gapi.load("picker", { callback: ok, onerror: no }); }
      if (window.gapi) return go();
      var s = document.createElement("script"); s.src = "https://apis.google.com/js/api.js"; s.onload = go;
      s.onerror = function () { no(new Error("The Google file chooser could not load.")); };
      document.head.appendChild(s);
    });
  }
  // Shows Google's own file chooser. Resolves with the files picked, or an empty list if it is closed.
  function pick() {
    return loadPicker().then(function () {
      return new Promise(function (ok) {
        var P = window.google.picker;
        var view = new P.DocsView(P.ViewId.DOCS).setMimeTypes("application/vnd.google-apps.document,application/json").setMode(P.DocsViewMode.LIST).setQuery("Manuscript");
        new P.PickerBuilder().addView(view).enableFeature(P.Feature.MULTISELECT_ENABLED).setTitle("Choose both manuscripts")
          .setOAuthToken(token).setDeveloperKey(CFG.apiKey).setAppId(CFG.projectNumber).setOrigin(location.origin)
          .setCallback(function (d) {
            if (d.action === P.Action.PICKED) ok(d.docs.map(function (x) { return { id: x.id, name: x.name, type: x.mimeType }; }));
            else if (d.action === P.Action.CANCEL) ok([]);
          }).build().setVisible(true);
      });
    });
  }
  function fileJson(id) { return json("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media"); }

  // ---------- shared notes, in a private area of the signed-in account ----------
  var FILES = "https://www.googleapis.com/drive/v3/files", UP = "https://www.googleapis.com/upload/drive/v3/files";
  // Private files of this app, invisible in Drive: notes.json and audio.json.
  var appIds = {};
  function readApp(name) {
    return json(FILES + "?spaces=appDataFolder&orderBy=createdTime&fields=files(id)&q=" + encodeURIComponent("name='" + name + "'")).then(function (r) {
      if (!r.files || !r.files.length) { delete appIds[name]; return null; }
      appIds[name] = r.files[0].id;
      return fileJson(appIds[name]);
    });
  }
  function writeApp(name, o) {
    var body = JSON.stringify(o), type = { "Content-Type": "application/json" };
    var made = appIds[name] ? Promise.resolve() : json(FILES + "?fields=id", { method: "POST", headers: type, body: JSON.stringify({ name: name, parents: ["appDataFolder"] }) }).then(function (f) { appIds[name] = f.id; });
    return made.then(function () { return call(UP + "/" + appIds[name] + "?uploadType=media", { method: "PATCH", headers: type, body: body }); });
  }
  function readNotes() { return readApp("notes.json"); }
  function writeNotes(o) { return writeApp("notes.json", o); }

  // ---------- audio files, in a normal Drive folder made by this app ----------
  function fileAlive(id) { return json(FILES + "/" + encodeURIComponent(id) + "?fields=id,trashed").then(function (f) { return !f.trashed; }, function (e) { if (e.status === 404) return false; throw e; }); }
  function createFolder(name, parent) {
    var o = { name: name, mimeType: "application/vnd.google-apps.folder" }; if (parent) o.parents = [parent];
    return json(FILES + "?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o) }).then(function (f) { return f.id; });
  }
  // Creates a file, or replaces what is inside an existing one and its name. The file stays wherever it was moved to.
  function upload(id, name, folder, blob) {
    var meta = { name: name }; if (!id) meta.parents = [folder];
    return call(UP + (id ? "/" + encodeURIComponent(id) : "") + "?uploadType=resumable&fields=id", { method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json", "X-Upload-Content-Type": blob.type }, body: JSON.stringify(meta) }).then(function (r) {
      var to = r.headers.get("Location"); if (!to) throw new Error("Drive did not accept the audio file.");
      return json(to, { method: "PUT", headers: { "Content-Type": blob.type }, body: blob });
    }).then(function (f) { return f.id; });
  }
  function download(id) { return call(FILES + "/" + encodeURIComponent(id) + "?alt=media").then(function (r) { return r.arrayBuffer(); }); }
  function minutesLeft() { return token ? (expires - Date.now()) / 60000 : 0; }
  return { ready: ready, signIn: signIn, choosePage: choosePage, takePicked: takePicked, takeAnswer: takeAnswer, signedIn: signedIn, canTrySilent: canTrySilent, forget: forget, rememberAccount: rememberAccount,
    docInfo: docInfo, docText: docText, docInline: docInline, docWrite: docWrite, createDoc: createDoc, bin: bin, pick: pick, fileJson: fileJson, readNotes: readNotes, writeNotes: writeNotes, readApp: readApp, writeApp: writeApp,
    fileAlive: fileAlive, createFolder: createFolder, upload: upload, download: download, minutesLeft: minutesLeft };
})();
