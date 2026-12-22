# BOWsReader

A reading and listening app. It shows manuscripts kept in Google Docs, reads them aloud with the device's own voices, and works offline.

No book text is stored in this repository.

## Files

- `index.html`, `style.css`: the page and its look
- `app.js`: reading, listening, find, bookmarks, stars, syncing
- `store.js`: offline storage, turning a Google Doc into chapters, merging notes between devices
- `google.js`: Google sign-in, file chooser, reading the Docs, the shared notes file
- `config.js`: the three values from the Google Cloud project
- `sw.js`, `manifest.webmanifest`, icons: make it installable and available offline

## How it works

- There is no server and no build step. The files are served as they are by GitHub Pages.
- Google permissions are limited to the files picked in the app (`drive.file`) and the app's own notes (`drive.appdata`).
- Each Heading 1 in a manuscript starts a chapter. The book number comes from the document's name ("Book 1", "Book 2").
- Bookmarks, stars and the reading place are kept in the signed-in Google account. The newest change wins.
- The app only reads the manuscripts. It never changes them.

## Chapter audio
`voice-worker.js` makes speech in the browser with Kokoro; `audio.js` stores one MP3 per chapter in Drive and keeps track of what is out of date. Narrators and pronunciations live in the private notes file, not here.

## Tests
`tests/test_audio.py` runs the app against a pretend Google and a made-up book. Set `VOICE_CDN` to a `node_modules` folder holding kokoro-js, phonemizer, @breezystack/lamejs and @huggingface/transformers 3.5.1, and `VOICE_MODEL` to a folder with the Kokoro ONNX files.

`topbar.css` is the top bar, menu and player, the same file as in ArtimistalUniversalReader: change both together. `edits.js` turns edits made in the app into Google Docs suggestions. `tests/test_edits.js` checks it with random edits (`node`), `tests/test_editing.py` checks the whole flow, `tests/test_offer.py` the narrator offer.
