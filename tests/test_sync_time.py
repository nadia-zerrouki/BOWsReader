# The time of the last sync in the menu, and the warning while something has not reached Google.
import sys
from playwright.sync_api import sync_playwright
from harness import *
D = Paper('Manuscript - Book 1 - Test', [('Chapter 1 – Lamps (9)', ['The lamp was lit before noon. Nobody asked why.', 'Rain came. It stayed.'])])
G = Google({'b1': D}); bad = []
def check(n, ok, info=''): print('ok  ' if ok else 'FAIL', n, info); ok or bad.append(n)
serve()
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport={'width': 360, 'height': 740}); c.route('**/*', G.route); g = c.new_page(); g.on('pageerror', lambda e: check('no page errors', False, str(e)))
    lab = lambda: g.evaluate("syncTime.textContent"); wait = lambda x, ms=20000: g.wait_for_function(x, timeout=ms); SYNCED = "/^Synced \\d+:\\d\\d [ap]m$/.test(syncTime.textContent)"
    g.goto(URL); g.wait_for_timeout(300); g.evaluate("logoBtn.click()"); check('before the first sync', lab() == 'Not synced yet', lab()); g.evaluate("logoBtn.click()")
    g.click('#setupBtn'); g.wait_for_timeout(700); g.click('#setupBtn'); g.wait_for_selector('.s'); g.wait_for_timeout(1500); wait(SYNCED); check('time after a sync', True, lab())
    g.click('#logoBtn'); g.screenshot(path='/tmp/b_menu_new.png'); check('menu fits a phone', g.evaluate("logoMenu.getBoundingClientRect().right<=innerWidth&&document.documentElement.scrollWidth<=360")); g.click('#logoBtn')
    c.set_offline(True); g.click('#starBtn'); check('a change made offline is waiting', lab() == 'Changes waiting', lab()); g.wait_for_timeout(6000); check('and stays waiting', lab() == 'Changes waiting', lab())
    c.set_offline(False); g.click('#refreshBtn'); wait(SYNCED); check('sent at the next sync', True, lab())
    g.click('#starBtn'); check('waiting again', lab() == 'Changes waiting'); wait(SYNCED, 15000); check('sent by itself', True, lab())
    G.fail = True; g.click('#editBtn'); g.wait_for_timeout(200); g.evaluate("""()=>{const n=document.createTreeWalker(reader,4).nextNode(),r=document.createRange();r.setStart(n,0);r.setEnd(n,3);const s=getSelection();reader.focus();s.removeAllRanges();s.addRange(r)}"""); g.keyboard.type('One'); g.click('#saveEditBtn'); g.wait_for_timeout(7500); check('an edit the Google Doc has not received is waiting', lab() == 'Changes waiting', lab())
    G.fail = False; g.click('#refreshBtn'); wait(SYNCED); check('edit sent', len(D.ids()) > 0, lab())
    # a change made while a sync is under way is not forgotten
    g.evaluate("""()=>{const f=window.fetch;window.fetch=(u,o)=>String(u).includes('/upload/')||String(u).includes('uploadType')?new Promise(r=>setTimeout(r,1500)).then(()=>f(u,o)):f(u,o)}"""); g.click('#starBtn'); g.evaluate("refreshBtn.click()"); g.wait_for_timeout(700); g.click('#addBmBtn'); g.wait_for_timeout(500); wait(SYNCED, 25000)
    note = json.loads(G.app['notes.json'] if isinstance(G.app['notes.json'], (str, bytes)) else json.dumps(G.app['notes.json'])); check('late change reached Google', any(x.get('bm') for x in note['ch'].values()))
    g.evaluate("localStorage.setItem('bows:synced',String(new Date(2026,11,20,9,5).getTime()))"); g.evaluate("logoBtn.click()"); check('an older sync shows its date', lab() == 'Synced 20 Dec, 9:05 am', lab())
print('FAILED: ' + ', '.join(bad) if bad else 'all passed'); sys.exit(bool(bad))
