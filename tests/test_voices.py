# Choosing voices: trying one changes nothing, using one touches only that narrator, and old audio is still followed. A stand-in voice hums.
# TEST_FILES is a folder holding tone.mp3: 24 kHz mono, 64 kbps, no header (see README).
import base64, json, os, sys
from playwright.sync_api import sync_playwright
from harness import *
tone = base64.b64encode(open(os.environ['TEST_FILES'] + '/tone.mp3', 'rb').read()).decode()
STUB = '''const T=Uint8Array.from(atob("%s"),c=>c.charCodeAt(0));let stop=false,made=0;onmessage=async e=>{const m=e.data;if(m.type==="stop"){stop=true;return}stop=false;postMessage({type:"ready",device:"stub"});
for(let i=0;i<m.segs.length;i++){if(i%%20===0)await new Promise(r=>setTimeout(r,m.slow||5));if(stop){postMessage({type:"stopped"});return}const n=Math.max(12,Math.round(m.segs[i].text.length*0.5));postMessage({type:"seg",n:m.segs[i].n,mp3:T.slice(192*4,192*(4+n)),count:i+1})}postMessage({type:"done"})}''' % tone
A = ['The lamp was lit before noon and nobody in the harbour asked why it was so.', 'He waited. Zorvane waited too.', 'Rain came.'] + ['Stone number %d was heavy, and she lifted it with both hands anyway.' % i for i in range(20)]
G = Google({'d1': doc('Manuscript - Book 1 - Test', [('Chapter 1 – One', A), ('Chapter 2 – Two', ['Kellan.'] + A), ('Chapter 3 – Three', A), ('Chapter 4 – Four', ['Kellan.'] + A)])}); G.stub = STUB
one = lambda i: {i: 1}
V = {'narrators': [{'name': 'Heart (Mara)', 'sound': one('af_heart'), 'speech': one('af_heart'), 'speed': 1}, {'name': 'Michael and Fenrir (Kellan)', 'sound': {'am_michael': .7, 'am_fenrir': .3}, 'speech': one('am_fenrir'), 'speed': .97}], 'openers': {'Kellan.': 1}, 'pick': {}, 'names': {'Zorvane': 'z'}}
LINK = '#voice=' + base64.urlsafe_b64encode(json.dumps(V).encode()).decode().rstrip('=')
bad = []
def check(n, ok, info=''): print('ok  ' if ok else 'FAIL', n, info); ok or bad.append(n)
serve()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    def device(**k):
        c = b.new_context(**(k or dict(viewport={'width': 1100, 'height': 760}))); c.route('**/*', G.route); g = c.new_page(); g.on('pageerror', lambda e: check('no page errors', False, str(e))); return c, g
    c, g = device(); g.goto(URL + LINK); g.click('#setupBtn'); g.wait_for_timeout(700); g.click('#setupBtn'); g.wait_for_selector('.s'); g.click('text=Use them'); g.wait_for_timeout(300)
    vals = lambda: g.evaluate("[...voiceRows.querySelectorAll('select')].map(s=>s.selectedOptions[0].textContent)"); who = lambda: g.evaluate("[...voiceRows.querySelectorAll('b')].map(s=>s.textContent)")
    check('one list per narrator, with the voices in use', who() == ['Mara', 'Kellan'] and vals() == ['Heart', 'Michael and Fenrir'] and g.evaluate("voiceRows.querySelector('select').options.length") == 15, vals())
    def make():
        g.click('#audioAll')
        for _ in range(120):
            g.wait_for_timeout(250)
            if g.is_visible('#audioAll') and 'done' in g.inner_text('#audioProgText'): return
        raise TimeoutError(g.inner_text('#audioProgText'))
    make(); files = lambda: {k: f['data'] for k, f in G.files.items() if 'data' in f}; first = files(); check('four files', len(first) == 4 and 'up to date' in g.inner_text('#audioSum'), g.inner_text('#audioSum'))
    # trying a voice changes nothing
    G.log.clear(); g.select_option('#voiceRows .v-row:nth-child(2) select', 'am_echo'); check('asks first', 'Use Echo for Kellan?' in g.inner_text('#voiceAsk') and '2 of Kellan’s 2 chapters already have audio' in g.inner_text('#voiceAsk') and 'Mara’s chapters stay' in g.inner_text('#voiceAsk'), g.inner_text('#voiceAsk p')); check('audio cannot be updated by mistake meanwhile', g.is_disabled('#audioAll')); g.screenshot(path='/tmp/v1.png')
    g.click('#voiceRows .v-row:nth-child(2) .ghost'); g.wait_for_timeout(1500); check('hear it', 'Echo is reading' in g.inner_text('#audioProgText') and 'up to date' in g.inner_text('#audioSum') and g.is_visible('#voiceAsk'), g.inner_text('#audioProgText'))
    g.click('#voiceKeep'); check('keep puts it back', vals() == ['Heart', 'Michael and Fenrir'] and not g.is_visible('#voiceAsk') and files() == first)
    # using it touches only that narrator
    g.select_option('#voiceRows .v-row:nth-child(2) select', 'bm_daniel'); g.click('#voiceUse'); check('only that narrator is out of date', '2 chapters are out of date' in g.inner_text('#audioSum') and 'Two' in g.inner_text('#audioOld') and 'Four' in g.inner_text('#audioOld') and vals() == ['Heart', 'Daniel'], g.inner_text('#audioOld'))
    g.select_option('#chapterSel', index=1); g.wait_for_timeout(800); g.click('.s >> nth=2'); g.click('#playBtn'); g.wait_for_timeout(600); at = g.evaluate("[document.querySelector('.s.cur')._i,document.getElementById('status').textContent]"); g.wait_for_timeout(2500); then = g.evaluate("document.querySelector('.s.cur')._i"); check('old audio starts at the sentence and is followed', at[0] in (2, 3) and at[1] == '' and at[0] < then < at[0] + 12 and g.evaluate('chapterSel.selectedIndex') == 1, [at, then]); g.click('#playBtn')
    make(); now = files(); same = [k for k in first if now[k] == first[k]]; check('two files replaced, two untouched, none added', len(now) == 4 and len(same) == 2, [G.files[k]['name'] for k in same])
    g.select_option('#voiceRows .v-row:nth-child(2) select', 'mix_michael_fenrir'); g.click('#voiceUse'); g.wait_for_timeout(200); g.select_option('#narrator', '0'); check('a chapter can be given to the other narrator', g.evaluate("narrator.options[0].textContent") == 'Kellan (automatic)'); g.select_option('#narrator', ''); g.wait_for_timeout(6500)
    cp, h = device(**p.devices['Pixel 7']); h.goto(URL); h.click('#setupBtn'); h.wait_for_selector('.s'); h.wait_for_timeout(1200); h.tap('#logoBtn'); h.tap('#audioBtn'); h.wait_for_timeout(300); check('phone shows the voices without changing them', 'Michael and Fenrir' in h.inner_text('#voiceRows') and h.locator('#audioPanel select:visible').count() == 0 and h.locator('#audioPanel .ghost:visible').count() <= 1, h.inner_text('#audioPanel')); h.screenshot(path='/tmp/v2.png')
print('FAILED: ' + ', '.join(bad) if bad else 'all passed'); sys.exit(bool(bad))
