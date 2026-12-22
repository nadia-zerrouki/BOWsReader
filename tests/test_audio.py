# Makes real audio for a made-up book and checks playing, highlighting, updating, syncing and falling back.
# Needs: pip install playwright; the voice files in VOICE_MODEL and the npm packages in VOICE_CDN (see README).
import base64, json, os, sys
from playwright.sync_api import sync_playwright
from harness import *
ONE = ['The lamp was lit before noon. Nobody asked why.', '“No!” he said. “Not today.” Zorvane waited by the gate.', 'The boat left at 1,250 paces, and Mr. Pell went home.', 'Rain came. It stayed.']
TWO = ['Kellan.', 'I carried the bread up the hill, slowly.', 'The door was open.']
BOOK = [('Opening', ['A short beginning.']), ('Chapter 1A – Lamps & Gates (31)', ONE), ('Chapter 2 – The Hill (15)', TWO)]
G = Google({'d1': doc('Manuscript - Book 1 - Test', BOOK)}, os.environ['VOICE_CDN'], os.environ['VOICE_MODEL'])
VOICE = {'narrators': [{'name': 'Heart', 'sound': {'af_heart': 1}, 'speech': {'af_heart': 1}, 'speed': 1}, {'name': 'Mixed', 'sound': {'am_michael': .7, 'am_fenrir': .3}, 'speech': {'am_fenrir': 1}, 'speed': .97}],
         'openers': {'Kellan.': 1}, 'pick': {}, 'names': {'Zorvane': 'zɔːɹvˈeɪn'}}
LINK = '#voice=' + base64.urlsafe_b64encode(json.dumps(VOICE).encode()).decode().rstrip('=')
bad = []
def check(name, ok, info=''): print('ok  ' if ok else 'FAIL', name, info); ok or bad.append(name)
def until(g, what, timeout=30000):
    for i in range(timeout // 250):
        if i % 40 == 39: print('  ..', what[:50], g.evaluate("window.audioProgText ? audioProgText.textContent : ''"))
        try:
            if g.evaluate('!!(' + what + ')'): return
        except Exception as e:
            if 'navigat' not in str(e) and 'not defined' not in str(e) and 'null' not in str(e): raise
        g.wait_for_timeout(250)
    raise TimeoutError(what)
serve()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    def device(phone=False):
        c = b.new_context(viewport={'width': 360 if phone else 1100, 'height': 760}, has_touch=phone, is_mobile=phone); c.route('**/*', G.route); g = c.new_page()
        g.on('pageerror', lambda e: check('no page errors', False, str(e))); g.on('console', lambda m: m.type == 'error' and print('   console:', m.text[:160])); return c, g
    c, g = device(); g.goto(URL + LINK); g.click('#setupBtn'); until(g, "setupTitle.textContent.includes('Choose')"); g.click('#setupBtn'); g.wait_for_selector('.s')
    g.wait_for_selector('#offer .primary'); print('    ', g.inner_text('#offer')); g.click('#offer .primary')
    g.select_option('#chapterSel', index=1); g.click('#logoBtn'); g.click('#audioBtn'); check('three chapters to do', '3 chapters have no audio' in g.inner_text('#audioSum')); g.screenshot(path='/tmp/panel1.png')
    done = "!audioAll.hidden && /done|topped|Nothing/.test(audioProgText.textContent)"
    g.click('#audioAll'); until(g, done, timeout=600000); print('    ', g.inner_text('#audioProgText'), G.log); g.screenshot(path='/tmp/panel2.png')
    names = sorted(f['name'] for f in G.files.values()); check('file names', names == ['Audio - Book 1', 'Audio - Book 1 - Chapter 00 - Opening.mp3', 'Audio - Book 1 - Chapter 01 - Lamps and Gates.mp3', 'Audio - Book 1 - Chapter 02 - The Hill.mp3', 'Audio - Books Of The Wills'], names)
    ids = {f['name']: k for k, f in G.files.items()}; one = ids['Audio - Book 1 - Chapter 01 - Lamps and Gates.mp3']
    for k, f in G.files.items():
        if 'data' in f: open('/tmp/%s.mp3' % k, 'wb').write(f['data'])
    check('narrators', [G.app['audio.json']['ch'][k]['k'] for k in sorted(G.app['audio.json']['ch'])] is not None and g.evaluate("(()=>{chapterSel.selectedIndex=2;chapterSel.dispatchEvent(new Event('change'));return narrator.options[0].textContent})()") == 'Automatic (Mixed)')
    # playing: the highlight must match the sentence list inside the file at every moment
    g.select_option('#chapterSel', index=1)
    def follow(g, sec): return g.evaluate("""async sec=>{const seen=[];const end=Date.now()+sec*1000;while(Date.now()<end){const c=[...document.querySelectorAll('.s.cur')].map(e=>e.textContent.trim()).join(' ');if(seen.at(-1)!==c)seen.push(c);await new Promise(r=>setTimeout(r,40))}return seen}""", sec)
    g.click('#playBtn'); seen = follow(g, 14); print('    ', seen); check('highlight follows in order', seen[:3] == ['The lamp was lit before noon.', 'Nobody asked why.', '“No!” he said.'])
    g.click('.s >> nth=7'); check('tap a sentence while playing', follow(g, 1.2)[-1].startswith('The boat'), follow(g, .2)); g.click('#playBtn'); at = g.evaluate("document.querySelector('.s.cur')._i"); g.wait_for_timeout(500)
    check('pause holds', at == g.evaluate("document.querySelector('.s.cur')._i") and g.get_attribute('#playBtn', 'aria-label') == 'Play')
    g.evaluate("rate.value=4;rate.dispatchEvent(new Event('input'));rate.dispatchEvent(new Event('change'))"); g.select_option('#chapterSel', index=0); g.click('#playBtn'); until(g, "chapterSel.selectedIndex===1", timeout=20000); check('next chapter starts by itself', len(follow(g, 1.5)) >= 1 and g.get_attribute('#playBtn', 'aria-label') == 'Pause'); g.click('#playBtn')
    g.evaluate("rate.value=1;rate.dispatchEvent(new Event('input'));rate.dispatchEvent(new Event('change'))"); g.select_option('#chapterSel', index=1); g.wait_for_timeout(6000)
    # one sentence changes and the chapter is renamed: same file, one sentence spoken
    old = G.files[one]['data']; new = list(ONE); new[0] = 'The lamp was lit after dark. Nobody asked why.'; BOOK[1] = ('Chapter 1 – Lamps and Rain (31)', new); G.docs['d1'] = doc('Manuscript - Book 1 - Test', BOOK, 'r2'); G.log.clear()
    g.click('#refreshBtn'); until(g, "audioTag.textContent==='Audio out of date'"); g.wait_for_timeout(800); print('    ', g.inner_text('#audioSum'), g.inner_text('#audioOld')); g.screenshot(path='/tmp/panel3.png')
    g.click('.s >> nth=0'); g.click('#playBtn'); s2 = follow(g, 5); check('old audio still plays, unchanged sentences follow', 'Nobody asked why.' in s2, s2); g.click('#playBtn')
    g.evaluate("window.__w=[];const W=window.Worker") ; g.click('#audioAll'); until(g, "!audioAll.hidden && !audioTag.textContent", timeout=300000)
    check('same file replaced and renamed', G.files[one]['name'] == 'Audio - Book 1 - Chapter 01 - Lamps and Rain.mp3' and G.log.count('upload ' + one) == 1 and sum('data' in f for f in G.files.values()) == 3, [x for x in G.log if 'load' in x])
    tail = old[-20000:]; check('unchanged sentences kept exactly', G.files[one]['data'].endswith(tail) and G.files[one]['data'] != old)
    # phone: gets the audio, plays it, keeps it offline, then gets a newer version
    cp, h = device(True); h.goto(URL); h.click('#setupBtn'); h.wait_for_selector('.s'); h.select_option('#chapterSel', index=1); h.wait_for_timeout(1500); h.click('#logoBtn'); h.click('#audioBtn'); h.screenshot(path='/tmp/phone.png')
    check('phone cannot make audio', not h.is_visible('#audioAll') and h.evaluate("document.documentElement.scrollWidth") <= 360, h.inner_text('#audioSum'))
    h.click('#audioKeep'); until(h, "/All audio is on/.test(audioProgText.textContent)"); h.wait_for_timeout(500); cp.set_offline(True); h.reload(); h.wait_for_selector('.s'); h.click('#playBtn'); s3 = follow(h, 4); check('plays offline', len(s3) >= 2 and not h.inner_text('#status'), s3); h.click('#playBtn'); cp.set_offline(False)
    # changing the narrator by hand marks only that chapter
    g.select_option('#narrator', '1'); check('narrator change marks the chapter', g.inner_text('#audioTag') == 'Audio out of date' and '1 chapter is out of date' in g.inner_text('#audioSum')); g.select_option('#narrator', '')
    # stop part-way, then an expired sign-in part-way: nothing is lost
    BOOK.append(('Chapter 3 – Long', ['Stone number %d was heavy, and she lifted it anyway.' % i for i in range(12)])); G.docs['d1'] = doc('Manuscript - Book 1 - Test', BOOK, 'r3'); g.click('#refreshBtn'); until(g, "chapterSel.options.length===4"); g.wait_for_timeout(500)
    g.click('#audioAll'); until(g, "audioBar.value>0.2", timeout=200000); g.click('#audioStop'); until(g, done, timeout=60000); kept = g.evaluate("Store.get('audioPart').then(p=>Object.keys(p.have).length)"); print('    ', g.inner_text('#audioProgText'), kept); check('stopping keeps the work', kept >= 2)
    G.log.clear(); g.evaluate("sessionStorage.setItem('bows:expires',String(Date.now()+66000))"); g.goto(URL); g.wait_for_selector('.s'); g.wait_for_timeout(1500); g.click('#logoBtn'); g.click('#audioBtn'); G.life = 3600; g.click('#audioAll')
    until(g, "window.chapterSel&&chapterSel.options.length===4&&window.audioProgText&&/done/.test(audioProgText.textContent)", timeout=300000); check('sign-in renewed by itself, then finished', any('signin none' in x for x in G.log) and any('upload' in x for x in G.log), G.log)
    # damaged audio falls back to the device voice
    f3 = [k for k, f in G.files.items() if 'Long' in f['name']][0]; G.files[f3]['data'] = G.files[f3]['data'][:3000]; c4, k = device(); k.goto(URL); k.click('#setupBtn'); k.wait_for_selector('.s'); k.select_option('#chapterSel', index=3); k.wait_for_timeout(800); k.click('#playBtn'); k.wait_for_timeout(1200); check('damaged audio falls back', 'device voice' in k.inner_text('#status'), k.inner_text('#status'))
    k.click('#logoBtn'); k.click('#forgetBtn'); k.click('#forgetBtn'); k.wait_for_selector('#setupBtn'); check('removing takes audio too', k.evaluate("Store.get('audioHere').then(x=>x===undefined)"))
print('FAILED: ' + ', '.join(bad) if bad else 'all passed'); sys.exit(bool(bad))
