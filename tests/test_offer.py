# The offer to add narrators must stay until it is answered, whatever else the app does.
import base64, json, sys
from playwright.sync_api import sync_playwright
from harness import *
G = Google({'d1': doc('Manuscript - Book 1 - Test', [('Chapter 1 – Hill', ['The door. It opened.'])])})
V = {'narrators': [{'name': n, 'sound': {'a': 1}, 'speech': {'a': 1}, 'speed': 1} for n in ('Heart', 'Mixed')], 'openers': {}, 'pick': {'1:hill': 1}, 'names': {'Zorvane': 'z'}}
LINK = '#voice=' + base64.urlsafe_b64encode(json.dumps(V).encode()).decode().rstrip('=')
bad = []
def check(n, ok, info=''): print('ok  ' if ok else 'FAIL', n, info); ok or bad.append(n)
serve()
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport={'width': 1100, 'height': 700}); c.route('**/*', G.route); g = c.new_page()
    seen = lambda g: g.locator('button:visible', has_text='Use them').count() == 1
    g.goto(URL); g.click('#setupBtn'); g.wait_for_timeout(700); g.click('#setupBtn'); g.wait_for_selector('.s'); g.wait_for_timeout(700)
    g.close(); g = c.new_page(); g.goto(URL + LINK); g.wait_for_selector('.s'); g.wait_for_timeout(1500); check('offer shows', seen(g))
    g.click('#refreshBtn'); g.wait_for_timeout(1000); check('stays after a sync', seen(g))
    g.reload(); g.wait_for_timeout(1500); check('stays after a reload', seen(g))
    g.close(); g = c.new_page(); g.goto(URL); g.wait_for_selector('.s'); g.wait_for_timeout(1500); check('stays after closing the tab', seen(g))
    if seen(g):
        g.click('text=Use them'); g.click('#audioBtn'); opts = lambda g: g.evaluate("[...narrator.options].map(o=>o.textContent)")
        check('narrators listed', opts(g) == ['Automatic (Mixed)', 'Heart', 'Mixed'], opts(g)); check('offer gone once answered', not seen(g)); g.wait_for_timeout(6000)
        g.reload(); g.wait_for_selector('.s'); g.wait_for_timeout(1500); check('narrators kept after reload', len(opts(g)) == 3 and not seen(g), opts(g))
        c2 = b.new_context(viewport={'width': 360, 'height': 740}); c2.route('**/*', G.route); h = c2.new_page(); h.goto(URL); h.click('#setupBtn'); h.wait_for_selector('.s'); h.wait_for_timeout(900); check('narrators reach the phone', len(opts(h)) == 3, opts(h))
print('FAILED: ' + ', '.join(bad) if bad else 'all passed'); sys.exit(bool(bad))
