# A pretend Google (sign-in, Docs, Drive) and a made-up book, so the app can be tested without any real account or text.
import functools, json, re, threading, http.server, os, pathlib
ROOT = str(pathlib.Path(__file__).resolve().parent.parent)
URL = 'http://127.0.0.1:8123/'
CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*'}
MIME = {'js': 'text/javascript', 'mjs': 'text/javascript', 'wasm': 'application/wasm', 'json': 'application/json'}

class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(s, *a): pass
class Files(http.server.SimpleHTTPRequestHandler):
    def log_message(s, *a): pass
    def end_headers(s): s.send_header('access-control-allow-origin', '*'); super().end_headers()
def serve_files(folder, port=8124):
    threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Files, directory=folder)).serve_forever, daemon=True).start()
def serve(): threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', 8123), Quiet).serve_forever, daemon=True).start()

def doc(title, chapters, rev='r1'):
    para = lambda t, s='NORMAL_TEXT': {'paragraph': {'paragraphStyle': {'namedStyleType': s}, 'elements': [{'textRun': {'content': t + '\n'}}]}}
    body = []
    for name, paras in chapters: body += [para(name, 'HEADING_1')] + [para(p) for p in paras]
    return {'title': title, 'revisionId': rev, 'tabs': [{'documentTab': {'body': {'content': body}}}]}

class Google:
    def __init__(s, docs, cdn=None, model=None):
        if model: serve_files(model)
        s.docs, s.cdn, s.model, s.app, s.files, s.log, s.life, s.n, s.fail, s.stub = docs, cdn, model, {}, {}, [], 3600, 0, False, None
    def route(s, r):
        u, m = r.request.url, r.request.method
        if u.startswith(URL):
            if 'config.js' in u: return r.fulfill(body='window.BOWS_CONFIG={clientId:"c",apiKey:"k",projectNumber:"1"}', content_type='text/javascript')
            if s.stub and 'voice-worker.js' in u: return r.fulfill(body=s.stub, content_type='text/javascript')
            return r.continue_()
        if u.startswith('http://127.0.0.1:8124/'): return r.continue_()
        if m == 'OPTIONS': return r.fulfill(status=204, headers=CORS)
        j = lambda o, code=200, h={}: r.fulfill(status=code, json=o, headers={**CORS, **h})
        def disk(path):
            if not os.path.exists(path): s.log.append('missing ' + u); return r.fulfill(status=404, headers=CORS)
            r.fulfill(path=path, headers={**CORS, 'content-type': MIME.get(path.rsplit('.', 1)[-1], 'application/octet-stream')})
        if 'cdn.jsdelivr.net/npm/' in u and s.cdn: return disk(s.cdn + '/' + re.sub(r'(?<=\w)@[\d.a-z-]+', '', u.split('/npm/')[1].split('?')[0]))
        if 'huggingface.co' in u and s.model: s.log.append('model'); return r.fulfill(status=302, headers={**CORS, 'location': 'http://127.0.0.1:8124/' + u.split('/resolve/main/')[1].split('?')[0]})
        if 'accounts.google.com' in u:
            q = dict(re.findall(r'[?&]([^=&]+)=([^&]*)', u)); s.log.append('signin ' + q.get('prompt', ''))
            tail = '&access_token=T&expires_in=%d&scope=%s' % (s.life, q['scope']) + ('&picked_file_ids=' + ','.join(k for k in s.docs if k not in s.files) if 'trigger_onepick' in q else '')
            return r.fulfill(status=302, headers={'location': URL + '#state=' + q['state'] + tail})
        if 'docs.googleapis' in u:
            d = s.docs[re.search(r'documents/(\w+)', u)[1]]
            if isinstance(d, Paper):
                if ':batchUpdate' in u:
                    if s.fail: return j({'error': {'message': 'busy'}}, 503)
                    b = json.loads(r.request.post_data); s.log.append('write ' + b.get('writeControl', {}).get('writeMode', 'edit')); a = d.write(b); return j(a) if a else j({'error': {'message': 'revision'}}, 400)
                return j(d.view('PREVIEW_WITHOUT' in u))
            return j(d if 'tabs' in u.split('fields=')[1] else {'title': d['title'], 'revisionId': d['revisionId']})
        if 'about?' in u: return j({'user': {'emailAddress': 'x@y'}})
        if 'spaces=appData' in u:
            name = re.search(r'name%3D(?:%27|\')([\w.]+)', u)[1]; return j({'files': [{'id': name}] if name in s.app else []})
        if '/put/' in u:
            f = u.split('/put/')[1]; s.files[f]['data'] = r.request.post_data_buffer; s.log.append('upload ' + f); return j({'id': f})
        if '/upload/' in u and 'resumable' in u:
            meta = json.loads(r.request.post_data); f = re.search(r'/files/([\w.]+)', u)
            if f: f = f[1]; s.files[f].update(meta)
            else: s.n += 1; f = 'f%d' % s.n; s.files[f] = meta
            return j({}, 200, {'Location': 'https://www.googleapis.com/put/' + f})
        if '/upload/' in u: s.app[re.search(r'/files/([\w.]+)', u)[1]] = json.loads(r.request.post_data); return j({})
        f = re.search(r'/drive/v3/files/([\w.]+)', u)
        if f and 'alt=media' in u:
            if f[1] in s.app: return j(s.app[f[1]])
            s.log.append('download ' + f[1]); return r.fulfill(body=s.files[f[1]]['data'], headers={**CORS, 'content-type': 'audio/mpeg'})
        if f and m == 'PATCH': s.files[f[1]].update(json.loads(r.request.post_data)); s.log.append('bin'); return j({'id': f[1]})
        if f: return j({'id': f[1], 'trashed': s.files[f[1]].get('trashed', False)}) if f[1] in s.files else j({'error': {'message': 'gone'}}, 404)
        if m == 'POST':
            meta = json.loads(r.request.post_data)
            if 'appDataFolder' in meta.get('parents', []): return j({'id': meta['name']})
            s.n += 1; s.files['d%d' % s.n] = meta
            if 'document' in meta.get('mimeType', ''): s.docs['d%d' % s.n] = Paper(meta['name'], []); s.docs['d%d' % s.n].d = [dict(c='\n', it=False, st='NORMAL_TEXT')]
            return j({'id': 'd%d' % s.n})
        r.abort()

class Paper:
    """A pretend Google Doc that understands suggestions."""
    def __init__(s, title, chapters):
        s.title, s.d, s.rev, s.n = title, [], 1, 0
        for name, paras in chapters:
            for st, t in [('HEADING_1', name)] + [('NORMAL_TEXT', p) for p in paras]:
                it = False
                for c in t:
                    if c == '*': it = not it
                    else: s.d.append(dict(c=c, it=it))
                s.d.append(dict(c='\n', it=False, st=st))
    def view(s, clean):
        out, el = [], []
        for i, x in enumerate(s.d):
            if clean and x.get('ins'): continue
            r = {'content': x['c'], 'textStyle': {'italic': x['it']}}
            if not clean:
                if x.get('ins'): r['suggestedInsertionIds'] = [x['ins']]
                if x.get('del'): r['suggestedDeletionIds'] = [x['del']]
            el.append({'startIndex': i + 1, 'textRun': r})
            if x['c'] == '\n': out.append({'paragraph': {'paragraphStyle': {'namedStyleType': x['st']}, 'elements': el}}); el = []
        return {'title': s.title, 'revisionId': 'r%d' % s.rev, 'tabs': [{'tabProperties': {'tabId': 't'}, 'documentTab': {'body': {'content': out}}}]}
    def __getitem__(s, k): return s.view(True)[k]
    def write(s, body):
        w = body.get('writeControl', {})
        if w.get('requiredRevisionId', 'r%d' % s.rev) != 'r%d' % s.rev: return None
        s.n += 1; sid = 'suggest.%d' % s.n; sug = w.get('writeMode') == 'SUGGEST'
        for r in body['requests']:
            if 'insertText' in r:
                i = r['insertText']['location']['index'] - 1; st = next((x['st'] for x in s.d[i:] if x['c'] == '\n'), 'NORMAL_TEXT')
                s.d[i:i] = [dict(c=c, it=i > 0 and s.d[i - 1]['it'], **({'ins': sid} if sug else {}), **({'st': st} if c == '\n' else {})) for c in r['insertText']['text']]
            elif 'updateTextStyle' in r:
                g = r['updateTextStyle']['range']
                for x in s.d[g['startIndex'] - 1:g['endIndex'] - 1]: x['it'] = r['updateTextStyle']['textStyle']['italic']
            elif 'deleteContentRange' in r:
                g = r['deleteContentRange']['range']; assert sug
                for x in s.d[g['startIndex'] - 1:g['endIndex'] - 1]: x['del'] = sid
            elif 'rejectSuggestion' in r: s.settle(False, r['rejectSuggestion']['suggestionId'])
        s.rev += 1; return {'writeControl': {'requiredRevisionId': 'r%d' % s.rev}}
    def ids(s): return sorted({x[k] for x in s.d for k in ('ins', 'del') if x.get(k)})
    def settle(s, yes, sid):
        s.d = [x for x in s.d if x.get('del' if yes else 'ins') != sid]
        for x in s.d:
            for k in ('ins', 'del'):
                if x.get(k) == sid: x.pop(k)
        s.rev += 1
    def text(s): return ''.join(x['c'] for x in s.d if not x.get('ins'))
