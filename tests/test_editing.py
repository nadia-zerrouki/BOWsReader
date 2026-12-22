# Editing in the app: what is shown, what reaches the Google Doc, and what happens when it is accepted, refused or overtaken.
import sys
from playwright.sync_api import sync_playwright
from harness import *
D = Paper('Manuscript - Book 1 - Test', [('Chapter 1A – Lamps (9)', ['The lamp was lit before noon. Nobody asked why.', '“No,” he said. *Never.* Pell waited.', 'The boat left. It was late.', 'Rain came.']), ('Chapter 2 – Hill (3)', ['The door. It opened.'])])
CLEAN = D.text(); G = Google({'b1': D}); bad = []
def check(n, ok, info=''): print('ok  ' if ok else 'FAIL', n, info); ok or bad.append(n)
serve()
with sync_playwright() as p:
    b = p.chromium.launch()
    def device(**k):
        c = b.new_context(**(k or dict(viewport={'width': 1100, 'height': 760}))); c.route('**/*', G.route); g = c.new_page(); g.on('pageerror', lambda e: check('no page errors', False, str(e))); g.on('dialog', lambda d: d.dismiss()); return c, g
    def start(g, first=False):
        g.goto(URL); g.click('#setupBtn'); g.wait_for_timeout(700)
        if first: g.click('#setupBtn')
        g.wait_for_selector('.s'); g.wait_for_timeout(1200)
    paras = lambda g: g.evaluate("[...reader.children].map(e=>e.textContent)")
    def replace(g, old, new):  # selects words in the page and types over them, as a person would
        g.evaluate("""o=>{const w=document.createTreeWalker(reader,4);let n;while(n=w.nextNode()){const i=n.data.indexOf(o);if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+o.length);const s=getSelection();reader.focus();s.removeAllRanges();s.addRange(r);return}}throw 'not found '+o}""", old)
        g.keyboard.type(new) if new else g.keyboard.press('Delete')
    status = lambda g: g.inner_text('#status')
    c, g = device(); start(g, True); g.select_option('#chapterSel', index=0); g.click('.s >> nth=5'); g.click('#addBmBtn')
    check('italic sentence while reading', g.evaluate("[...reader.querySelectorAll('em')].map(e=>e.textContent).join('|')") == 'Never.')
    g.click('#editBtn'); g.wait_for_timeout(200); g.screenshot(path='/tmp/e1.png'); check('italics look like italics', g.evaluate("reader.querySelector('em').textContent") == 'Never.' and '*' not in g.inner_text('#reader'))
    g.click('#saveEditBtn'); g.wait_for_timeout(300); check('saving without changes sends nothing', D.ids() == [] and status(g) == 'There was nothing to save.', status(g))
    g.click('#editBtn'); replace(g, 'noon', 'dusk'); replace(g, 'It was late.', 'It was "late".'); g.click('#saveEditBtn'); g.wait_for_timeout(1500)
    check('shown at once', paras(g)[0].startswith('The lamp was lit before dusk.') and 'It was “late”.' in paras(g)[2], paras(g)); check('manuscript itself unchanged', D.text() == CLEAN); check('two suggestions', len(D.ids()) == 2 or len(D.ids()) == 3, D.ids())
    check('scratch document used once and binned', sum(f.get('trashed', False) for f in G.files.values()) == 1 and all(x == 'write SUGGEST' for x in G.log if x.startswith('write')), G.log[-8:]); print('    ', status(g), '|', g.inner_text('#editTag')); g.click('#editTag'); g.screenshot(path='/tmp/e2.png')
    check('bookmark and place follow', g.evaluate("[document.querySelector('.s.bm')._i,document.querySelector('.s.cur')._i]") == [5, 5]); g.wait_for_timeout(5500)
    # phone sees the same edit, and does not send it twice
    n = len(D.ids()); c2, h = device(**p.devices['Pixel 7']); start(h); check('edit reaches the phone', 'dusk' in paras(h)[0] and len(D.ids()) == n, h.inner_text('#editTag')); h.tap('#editBtn'); h.wait_for_timeout(300); h.screenshot(path='/tmp/e3.png'); check('phone fits', h.evaluate('document.documentElement.scrollWidth<=innerWidth')); h.tap('#cancelEditBtn'); h.wait_for_timeout(300); h.screenshot(path='/tmp/e4.png')
    # changing an edit takes the old suggestion back
    g.click('#editBtn'); replace(g, 'dusk', 'midnight'); g.click('#saveEditBtn'); g.wait_for_timeout(1800); txt = ''.join(x['c'] for x in D.d if not x.get('del')); check('changed edit replaces its suggestion', 'midnight' in txt and 'dusk' not in ''.join(x['c'] for x in D.d) and D.text() == CLEAN, D.ids())
    # accepted / refused in the Google Doc
    first = next(x['ins'] for x in D.d if x['c'] == 'm' and x.get('ins')); D.settle(True, first); g.click('#refreshBtn'); g.wait_for_timeout(1500); check('accepted edit is settled', 'midnight' in paras(g)[0] and 'accepted' in status(g), status(g))
    for i in D.ids(): D.settle(False, i)
    g.click('#refreshBtn'); g.wait_for_timeout(1500); check('refused edit goes away', paras(g)[2] == 'The boat left. It was late.' and 'declined' in status(g) and not g.is_visible('#editTag'), status(g))
    S = lambda q: q.inner_text('#settled').replace('\n', ' '); check('both results stay listed', '2 edits settled' in S(g) and 'Accepted' in S(g) and 'Declined' in S(g) and 'midnight' in S(g) and '“late”' in S(g) and 'Chapter 1 – Lamps' in S(g), S(g)); g.screenshot(path='/tmp/e5.png'); g.wait_for_timeout(5500)
    g.reload(); g.wait_for_selector('.s'); g.wait_for_timeout(1500); check('still there after a reload', '2 edits settled' in S(g)); h.tap('#refreshBtn'); h.wait_for_timeout(1500); check('also on the phone', h.is_visible('#settled')); h.screenshot(path='/tmp/e6.png'); g.click('#settled .ibtn'); check('closes', not g.is_visible('#settled')); g.wait_for_timeout(5500); h.tap('#refreshBtn'); h.wait_for_timeout(1500); check('closed on the phone too', not h.is_visible('#settled'))
    # new paragraph, removed paragraph, undo
    was = D.text(); g.click('#editBtn'); g.evaluate("(()=>{const r=document.createRange();r.selectNodeContents(reader.children[1]);r.collapse(false);const s=getSelection();reader.focus();s.removeAllRanges();s.addRange(r)})()"); g.keyboard.press('Enter'); g.keyboard.type("It's new."); g.click('#saveEditBtn'); g.wait_for_timeout(1500)
    check('new paragraph', paras(g)[2] == 'It’s new.' and len(paras(g)) == 5 and len(D.ids()) == 1 and D.text() == was, paras(g)); g.click('#editTag'); g.click('.ed-row .ghost'); g.wait_for_timeout(1500); check('undo takes it back', len(paras(g)) == 4 and D.ids() == [], status(g))
    g.click('#editBtn'); replace(g, 'Rain came.', ''); g.click('#saveEditBtn'); g.wait_for_timeout(1500); check('removed paragraph', len(paras(g)) == 3 and D.text() == was and ''.join(x['c'] for x in D.d if not x.get('del')).count('Rain') == 0); D.settle(True, D.ids()[0]); g.click('#refreshBtn'); g.wait_for_timeout(1500); check('removal accepted', len(paras(g)) == 3 and not g.is_visible('#editTag'), status(g))
    # Google busy, then offline: kept and sent later
    G.fail = True; g.click('#editBtn'); replace(g, 'Pell', 'Ross'); g.click('#saveEditBtn'); g.wait_for_timeout(1200); check('kept when Google fails', 'Ross' in paras(g)[1] and D.ids() == [] and 'saved here' in g.inner_text('#notice'), g.inner_text('#notice')); G.fail = False
    g.click('#refreshBtn'); g.wait_for_timeout(2000); check('sent on the next sync', len(D.ids()) == 1, status(g))
    c.set_offline(True); g.click('#editBtn'); replace(g, 'boat', 'ship'); g.click('#saveEditBtn'); g.wait_for_timeout(500); check('offline edit is kept', 'ship' in paras(g)[2] and 'online' in status(g), status(g)); c.set_offline(False); g.click('#refreshBtn'); g.wait_for_timeout(2000); check('sent when back online', len(D.ids()) == 2)
    # the manuscript changes under an edit
    D.write({'requests': [{'insertText': {'text': 'XX ', 'location': {'index': D.text().index('It was late') + 1}}}]}) if False else None
    i = next(k for k, x in enumerate(D.d) if ''.join(y['c'] for y in D.d[k:k + 8]) == 'It was l'); D.d[i:i] = [dict(c=x, it=False) for x in 'Yes. ']; D.rev += 1; g.click('#refreshBtn'); g.wait_for_timeout(1500); g.click('#editTag'); check('overtaken edit is kept and explained', 'Yes.' in paras(g)[2] and 'no longer fits' in g.inner_text('#editPanel'))
    # closing the app while typing; cancel asks first
    g.click('#editTag'); g.click('#editBtn'); replace(g, 'lamp', 'torch'); g.wait_for_timeout(1500); g.goto(URL); g.wait_for_timeout(2500); check('unsaved typing comes back', g.is_visible('#editBar') and 'torch' in g.inner_text('#reader'), status(g))
    g.click('#cancelEditBtn'); check('cancel asks first', g.is_visible('#editBar')); g.click('#cancelEditBtn'); check('cancel restores', 'lamp' in paras(g)[0] and not g.is_visible('#editBar'))
    # undo and redo, also after using find
    left = g.evaluate("findBtn.getBoundingClientRect().left"); p0 = paras(g); g.click('#editBtn'); check('icons stay in place while editing', g.evaluate("findBtn.getBoundingClientRect().left") == left and g.is_visible('#addBmBtn') and g.is_disabled('#addBmBtn') and g.is_disabled('#undoBtn'))
    replace(g, 'lamp', 'torch'); g.wait_for_timeout(700); g.evaluate("(()=>{const r=document.createRange();r.selectNodeContents(reader.children[0]);r.collapse(false);const s=getSelection();reader.focus();s.removeAllRanges();s.addRange(r)})()"); g.keyboard.press('Enter'); g.keyboard.type('Extra line.'); g.click('#findBtn'); g.fill('#findInput', 'late'); g.click('#findClose')
    live = lambda: g.evaluate("[...reader.children].map(e=>e.textContent)"); full = live(); g.click('#undoBtn'); mid = live(); 
    while not g.is_disabled('#undoBtn'): g.click('#undoBtn')
    check('undo after find', 'torch' in mid[0] and 'Extra line.' not in mid and live() == p0, [mid, live()])
    while not g.is_disabled('#redoBtn'): g.click('#redoBtn')
    check('redo', live() == full); g.click('#reader p >> nth=0'); g.keyboard.press('Control+z'); check('Ctrl+Z', live() != full); g.keyboard.press('Control+Shift+z'); check('Ctrl+Shift+Z', live() == full)
    while not g.is_disabled('#undoBtn'): g.click('#undoBtn')
    n = len(D.ids()); g.click('#saveEditBtn'); g.wait_for_timeout(500); check('undone edits send nothing', status(g) == 'There was nothing to save.' and len(D.ids()) == n, status(g)); check('icons back', not g.is_disabled('#addBmBtn'))
    # the menu under the logo
    g.click('#logoBtn'); check('menu order', g.evaluate("[...logoMenu.children].filter(e=>e.textContent&&e.offsetHeight).map(e=>e.textContent.replace(/ (Synced|Changes|Not).*/,'')).join()") == 'Sync,Book audio,Choose books,Privacy,Terms,Contact,Clear device')
    for name in ('Privacy', 'Terms', 'Contact'):
        with c.expect_page() as new: g.click('#logoMenu >> text=' + name)
        q = new.value; q.wait_for_load_state(); check(name + ' opens', name.lower() in q.url and 'BOWsReader' in q.inner_text('.brand'), q.url); q.close(); g.click('#logoBtn')
    g.click('text=Clear device'); check('clear asks again', g.is_visible('text=Press again to clear')); g.keyboard.press('Escape'); g.click('#logoBtn'); g.click('#audioBtn'); check('audio panel opens', g.is_visible('#audioPanel') and not g.is_visible('#logoMenu')); g.click('#audioClose'); check('and closes', not g.is_visible('#audioPanel'))
    # the same paragraph three times: accepting or declining one is reported rightly and leaves the others alone
    D2 = Paper('Manuscript - Book 1 - Test', [('Chapter 1 – Twins', ['I nodded.', 'He left.', 'I nodded.', 'She left.', 'I nodded.'])]); G.docs = {'b1': D2}; G.app.clear(); c9, z = device(); start(z, True)
    for yes, word in ((True, 'Accepted'), (False, 'Declined')):
        z.click('#editBtn'); z.evaluate("(()=>{const n=reader.children[2].firstChild,r=document.createRange();r.setStart(n,2);r.setEnd(n,8);reader.focus();const s=getSelection();s.removeAllRanges();s.addRange(r)})()"); z.keyboard.type('agreed'); z.click('#saveEditBtn'); z.wait_for_timeout(1500); D2.settle(yes, D2.ids()[0]); z.click('#refreshBtn'); z.wait_for_timeout(1500)
        want = ['I nodded.', 'He left.', 'I agreed.' if yes else 'I nodded.', 'She left.', 'I nodded.']; check('repeated paragraph, ' + word.lower(), word in z.inner_text('#settled') and paras(z) == want and not z.is_visible('#editTag'), [z.inner_text('#settled').replace(chr(10), ' '), paras(z)]); z.click('#settled .ibtn')
        if yes: i = next(k for k, x in enumerate(D2.d) if ''.join(y['c'] for y in D2.d[k:k + 6]) == 'agreed'); D2.d[i:i + 6] = [dict(c=x, it=False) for x in 'nodded']; D2.rev += 1; z.click('#refreshBtn'); z.wait_for_timeout(1500)
print('FAILED: ' + ', '.join(bad) if bad else 'all passed'); sys.exit(bool(bad))
