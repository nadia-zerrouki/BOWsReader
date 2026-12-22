# BOWsReader

A reading, listening and editing app for documents kept in Google Docs. It shows each document as chapters, reads them aloud and works offline. It is a static site: no server, no build step, no AI service.

No book text, character names, document IDs or audio are stored in this repository. Keep it that way.

## Files

- `index.html`, `style.css`: the page and its look
- `topbar.css`, `voices.js`, `voice-worker.js`: the top bar, menu and player; the list of voices; the voice engine. **These three are the same files as in ArtimistalUniversalReader. Change both together**
- `app.js`: reading, listening, find, bookmarks, stars, editing, syncing
- `edits.js`: turns edits into Google Docs suggestions
- `audio.js`: chapter audio: what is out of date, making it, keeping it in Drive and on the device
- `store.js`: storage on the device, turning a Google Doc into chapters, merging notes between devices
- `google.js`: Google sign-in, file chooser, Docs and Drive
- `config.js`: Google client ID, API key and project number. Public by design; the key only works from this site
- `sw.js`, `manifest.webmanifest`, icons: make it installable and available offline
- `privacy.html`, `terms.html`, `contact.html`, `pages.css`: the public pages. `pages.css` is the same file as in ArtimistalUniversalReader

## How it works

- Google permissions are limited to files picked in the app or made by it (`drive.file`) and its own notes (`drive.appdata`).
- Each Heading 1 in a document starts a chapter. The book number comes from the document's name ("Book 1", "Book 2").
- Notes, edits, voices and the list of audio live in hidden files in the user's own Google account: `notes.json` and `audio.json`.
- Audio is one MP3 per chapter. Its sentence list is stored inside the file, so highlighting stays exact.
- This site shares its web address with other apps, so all storage names start with `bows`.

## Tests

Made-up text and a pretend Google (`tests/harness.py`). They need `pip install playwright`.

- `node tests/test_edits.js`: thousands of random edits become suggestions and back
- `tests/test_editing.py`: the whole editing flow, undo and redo, the menu
- `tests/test_offer.py`: the one-time setup link
- `tests/test_sync_time.py`: the time of the last sync, and the warning while something has not reached Google
- `tests/test_voices.py`: choosing voices. `TEST_FILES` is a folder holding `tone.mp3` (24 kHz mono, 64 kbps, no header)
- `tests/test_audio.py`: slow, with the real voice. `VOICE_CDN` is a `node_modules` folder with kokoro-js, phonemizer, @breezystack/lamejs and @huggingface/transformers 3.5.1; `VOICE_MODEL` holds the Kokoro ONNX files

## Releasing

Before the first release on any web address, and whenever sign-in, public pages or the address change, go through "Guide - App Building - Trust and Release Checklist" in Drive. Reason: on 23 December 2026 Google marked BOWsReader as deceptive one day after it went live.

1. Run `RELEASE=1 python3 tests/test_pages.py`. It fails while the contact address or date is missing from the public pages.
2. Run the tests that touch the change.
3. Raise the number in `sw.js`, and add any new file to its list.
4. If a shared file changed, copy it to the other reader and release that one too.
5. Check that no book text or names are in the change, then push to `main`. It is live in a few minutes.
6. Update the documents and the code copy in Drive, then the safety copy.
