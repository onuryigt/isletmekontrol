"""One-time change of the server's own compose, Caddyfile and .env for PR 156 + 212.

    python3 -IB sunucu_dosyalari.py test|kasa [check|apply|undo] [--vekil-bos] [--ana-adres]

check is the default and changes nothing. It sends a few ordinary GET requests to the site
and reads the web container's own access log. nginx, DNS and Git refs are never touched.
--ana-adres (kasa, later step) also lets the application answer for roofpos.com."""
import copy
import difflib
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import signal
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves this directory out.
import release as r  # noqa: E402

TEST_DIR = Path('/opt/isletmekontrol-test')
RECORD = 'sunucu-dosyalari'
FAKE_IP = '203.0.113.7'  # Documentation address: never a real visitor.
NAMES = ['http://' + x + '.roofpos.com' for x in ('hq', 'team', 'app', 'pos', 'menu', 'api', 'status')]
guard = r.guard


def say(*text):
    try:
        print(*text, flush=True)
    except OSError:
        pass  # A closed SSH window must not stop the undo.


class Target:
    def __init__(self, name):
        guard(name in ('test', 'kasa'), 'Hedef test veya kasa olmalı')
        self.name, live = name, name == 'kasa'
        self.project = 'kasa' if live else 'isletme'
        self.dir = r.ROOT if live else r.REPO / 'deploy'
        self.base = self.dir / 'docker-compose.yml'
        self.extra = r.ROOT / 'kasa.yml' if live else TEST_DIR / 'docker-compose.test.yml'
        self.env = self.dir / '.env'
        self.caddy = r.ROOT / 'Caddyfile' if live else TEST_DIR / 'Caddyfile'
        self.state = r.STATE if live else TEST_DIR / 'pos-ci'
        self.hosts = [r.DOMAIN, r.CRM] if live else [r.TEST]
        self.kind = 'production' if live else 'test'
        # The test updater compares these checkout files with the release, byte for byte.
        self.tracked = [] if live else [p for p in r.OLD_CONTRACT if p in (
            'deploy/docker-compose.yml', 'deploy/Caddyfile', 'deploy/api.Dockerfile', 'deploy/web.Dockerfile')]

    def compose(self, *args, tag, swap=None, **kw):
        path = lambda p: str((swap or {}).get(p, p))  # noqa: E731
        project = ['--project-directory', str(self.dir)] if swap else []
        return r.run('docker', 'compose', '--project-name', self.project, *project, '--env-file', path(self.env),
                     '-f', path(self.base), '-f', path(self.extra), *args, tag=tag, **kw)

    def config(self, tag, swap=None):
        return json.loads(self.compose('config', '--format', 'json', tag=tag, swap=swap, label='Compose'))


# --- Text edits: each keeps every other line, may be repeated, and refuses an unknown shape.

def compose_edit(raw):
    lines = raw.decode().split('\n')
    for service, keys in (('web', [('EXTRA_SITE_ADDRESSES', '${EXTRA_SITE_ADDRESSES:-}'),
                                   ('TRUSTED_PROXY_ADDRESSES', '${TRUSTED_PROXY_ADDRESSES:-}')]),
                          ('migrate', [('APP_RELEASE', '${IMAGE_TAG:-latest}')])):
        heads = [i for i, x in enumerate(lines) if re.fullmatch('  ' + service + r':\s*', x)]
        guard(len(heads) == 1, 'Compose servisi bulunamadı: ' + service)
        end = next((i for i in range(heads[0] + 1, len(lines)) if re.match(r' {0,2}[^\s#]', lines[i])), len(lines))
        env = [i for i in range(heads[0], end) if re.fullmatch(r'    environment:\s*', lines[i])]
        guard(len(env) == 1, 'Compose ortam bloğu farklı: ' + service)
        stop = next((i for i in range(env[0] + 1, end) if re.match(r' {0,4}[^\s#]', lines[i])), end)
        block = lines[env[0] + 1:stop]
        guard(all(re.match(r'      [A-Za-z_][A-Za-z0-9_]*:', x) or not x.strip() or x.lstrip().startswith('#')
                  for x in block), 'Compose ortam biçimi farklı: ' + service)
        after = [i for i, x in enumerate(block) if x.startswith('      STAFF_SITE_ADDRESS:')]
        at = env[0] + 1 + (after[0] + 1 if after else 0)
        new = []
        for key, value in keys:
            have = [x for x in block if x.startswith(f'      {key}:')]
            guard(not have or have == [f'      {key}: {value}'], 'Compose ayarı farklı: ' + key)
            if not have:
                new.append(f'      {key}: {value}')
        lines[at:at] = new
    return '\n'.join(lines).encode()


def closing(lines, start):
    depth = 0
    for i in range(start, len(lines)):
        text = lines[i].split('#')[0].strip()
        depth += text.endswith('{') - (text == '}')
        if depth == 0:
            return i
    raise r.Stop('Caddy bloğu kapanmıyor')


def caddy_edit(raw):
    text = raw.decode()
    names = r.site_names(text)
    lines = text.split('\n')
    # 1. Trusted proxy, in the options block.
    ours = '\t\ttrusted_proxies static {$TRUSTED_PROXY_ADDRESSES}'
    servers = ['\tservers {', ours, '\t\ttrusted_proxies_strict', '\t}']
    if ours.strip() not in (x.strip() for x in lines):
        code = [x.split('#')[0].strip() for x in lines]
        guard(not any(x.startswith(('servers', 'trusted_proxies')) for x in code),
              'Caddy servers ayarı elle incelenmeli')
        first = next(i for i, x in enumerate(code) if x)
        if code[first] == '{':
            end = closing(lines, first)
            lines[end:end] = servers
        else:
            lines[first:first] = ['{', *servers, '}', '']
    # 2. Extra names. A listener that already takes every name needs none.
    if not r.any_host(names) and '{$EXTRA_SITE_ADDRESSES}' not in names:
        guard(any('{$SITE_ADDRESS}' in x or r.DOMAIN in x for x in names), 'Caddy adres satırı farklı')
        at = [i for i, x in enumerate(lines) if x == x.lstrip() and x.rstrip().endswith('{')
              and x[:-1].replace(',', ' ').split() == names]
        guard(len(at) == 1 and ',' not in lines[at[0]], 'Caddy adres satırı farklı')
        lines[at[0]] = lines[at[0]].rstrip()[:-1].rstrip() + ' {$EXTRA_SITE_ADDRESSES} {'
    # 3. The API counts one proxy, so it must receive the real address, not a chain.
    proxies = [i for i, x in enumerate(lines) if x.split('#')[0].strip().startswith('reverse_proxy')]
    guard(len(proxies) == 2 and all(lines[i].strip() == 'reverse_proxy api:3000 {' for i in proxies),
          'Caddy API yolları farklı')
    for i in reversed(proxies):
        block = [x.strip() for x in lines[i:closing(lines, i)]]
        forwarded = [x for x in block if re.match(r'(?i)header_up\s+\S*x-forwarded-for\b', x)]
        guard(forwarded in ([], ['header_up X-Forwarded-For {client_ip}'])
              and block.count('header_up X-Request-Id {http.request.uuid}') == 1, 'Caddy API başlıkları farklı')
        if not forwarded:
            at = i + block.index('header_up X-Request-Id {http.request.uuid}')
            lines.insert(at + 1, re.match(r'\s*', lines[at])[0] + 'header_up X-Forwarded-For {client_ip}')
    # 4. Site map in the name of the requested host, without the sign-up page.
    links = [i for i, x in enumerate(lines) if x.startswith(('Sitemap: https://', '<url><loc>https://'))]
    old = [i for i in links if '//{$SITE_ADDRESS}/' in lines[i]]
    guard(old in ([], links) and len(links) == (6 if old else 5), 'Caddy site haritası farklı')
    for i in reversed(old):
        lines[i] = lines[i].replace('//{$SITE_ADDRESS}/', '//{host}/')
        if '/kayit<' in lines[i]:
            del lines[i]
    # 5. Correct type for the home screen shortcut files.
    if not any(x.strip().startswith('@manifest') for x in lines):
        fresh = [i for i, x in enumerate(lines) if x.strip() == '@fresh path / /index.html /sw.js /manifest.webmanifest']
        asset = [i for i, x in enumerate(lines) if x.strip().startswith('header @assets Cache-Control ')]
        guard(len(fresh) == len(asset) == 1, 'Caddy önbellek kuralları farklı')
        lines[fresh[0]] = lines[fresh[0]].replace(' /manifest.webmanifest', '')
        pad = re.match(r'\s*', lines[asset[0]])[0]
        lines[asset[0] + 1:asset[0] + 1] = [pad + x for x in (
            '@manifest {', '\tpath *.webmanifest', '\tfile', '}',
            'header @manifest Content-Type "application/manifest+json"', 'header @manifest Cache-Control "no-cache"')]
    result = '\n'.join(lines).encode()
    # The Permissions-Policy and OAuth rules come from release.web_config; both must be there already.
    guard(r.web_config(result) == result, 'Caddy kamera ve OAuth kuralları eksik')
    return result


def env_edit(raw, key, value):
    pattern = rb'(?m)^[ \t]*(?:export[ \t]+)?' + key.encode() + rb'[ \t]*=.*$'
    found = re.findall(pattern, raw)
    line = f'{key}="{value}"'.encode()
    guard(len(found) <= 1, 'Birden fazla ' + key)
    if found:
        return re.sub(pattern, lambda _: line, raw)
    return raw + (b'' if raw.endswith(b'\n') or not raw else b'\n') + line + b'\n'


# --- Measurements

def running(t):
    info = r.inspect(f'{t.project}-web-1')
    tag = info['Config']['Image'].removeprefix(f'{t.project}-web:')
    guard(re.fullmatch('[0-9a-f]{12}', tag), 'Çalışan etiket geçersiz')
    return info, tag


def check_running(t, cfg, tag):
    if t.name == 'kasa':
        r.check_live(cfg, tag)
    for name in ('web', 'api'):
        info = r.inspect(f'{t.project}-{name}-1')
        env = dict(v.split('=', 1) for v in info['Config']['Env'] if '=' in v)
        service = cfg['services'][name]
        guard(info['Config']['Labels'].get('com.docker.compose.project.config_files') == f'{t.base},{t.extra}'
              and info['State']['Running'] and info['Config']['Image'] == f'{t.project}-{name}:{tag}'
              and service['image'] == f'{t.project}-{name}:{tag}', 'Çalışan servis farklı: ' + name)
        guard(all(env.get(k) == v for k, v in service['environment'].items()), 'Çalışan ayarlar farklı: ' + name)
    web = r.inspect(f'{t.project}-web-1')
    guard(any(m['Source'] == str(t.caddy) and m['Destination'] == '/etc/caddy/Caddyfile' and not m['RW']
              for m in web['Mounts']), 'Caddy bağlantısı farklı')
    port = cfg['services']['web']['ports']
    guard(cfg['services']['web']['environment'].get('APP_ENVIRONMENT') == t.kind and len(port) == 1
          and port[0].get('host_ip') == '127.0.0.1'
          and str(port[0]['published']) == ('8110' if t.name == 'kasa' else '8100'), 'Ortam veya port farklı')


def probe(t):
    """What the application's Caddy really sees for a request that came through nginx.

    A made-up X-Forwarded-For is sent. nginx must add the true sender after it; otherwise a
    visitor could choose the address that the API records and limits."""
    marks = {host: secrets.token_hex(8) for host in t.hosts}
    for host, mark in marks.items():
        r.run('curl', '-fsS', '--max-time', '8', '-H', 'X-Forwarded-For: ' + FAKE_IP,
              f'https://{host}/robots.txt?olcum={mark}', timeout=12, label='Ölçüm ' + host)
    seen = {}
    for _ in range(6):
        for line in r.run('docker', 'logs', '--since', '2m', f'{t.project}-web-1', label='Web günlüğü').splitlines():
            for host, mark in marks.items():
                if mark in line:
                    seen[host] = json.loads(line)['request']
        if len(seen) == len(marks):
            break
        time.sleep(1)
    guard(len(seen) == len(marks), 'Ölçüm isteği web günlüğünde bulunamadı')
    own = r.run('hostname', '-I', label='Sunucu adresleri').split() + ['127.0.0.1', '127.0.1.1', '::1']
    result = []
    for host, q in seen.items():
        guard(q['host'] == host, 'nginx asıl adresi iletmiyor: ' + host)
        chain = ','.join(q['headers'].get('X-Forwarded-For', [])).split(',')
        last = chain[-1].strip()
        result.append((host, q['remote_ip'], q.get('client_ip'), last, last in own))
    return result


def measure(t, info, allow_empty):
    seen = probe(t)
    for host, remote, _, last, ok in seen:
        say(f'ölçüm {host}: Caddy nginx’i {remote} olarak görüyor, nginx gerçek göndereni ekliyor: '
            + ('evet' if ok else 'HAYIR'))
    remotes = {x[1] for x in seen}
    if all(x[4] for x in seen):
        guard(remotes == {r.gateway(info)}, 'Ölçülen vekil adresi Docker ağ geçidi değil')
        address = remotes.pop()
        guard(ipaddress.ip_address(address).version == 4 and ipaddress.ip_address(address).is_private,
              'Ölçülen vekil adresi özel ağda değil')
        return address + '/32'
    guard(allow_empty, 'nginx X-Forwarded-For başlığına göndereni eklemiyor. nginx’te '
          'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for gerekir. '
          'Ayarı boş bırakıp sürmek için --vekil-bos')
    return ''


# --- Plan, switch and undo

def blob(data):
    return hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()


def safe_read(path):
    guard(path.is_file() and not path.is_symlink(), 'Beklenmeyen dosya: ' + str(path))
    return path.read_bytes()


def preview(t, files, tag):
    """Render the proposed files next to the running settings. Copies live in a private directory."""
    with tempfile.TemporaryDirectory() as tmp:
        swap = {}
        for i, path in enumerate((t.base, t.extra, t.env)):
            swap[path] = Path(tmp) / f'{i}-{path.name}'
            swap[path].write_bytes(files.get(path, path.read_bytes()))
        return t.config(tag, swap)


def plan(t, allow_empty, main_name=False):
    guard(not main_name or t.name == 'kasa', '--ana-adres yalnız kasa için')
    # Read once: an edit made by someone else from here on is seen before anything is written.
    first = {p: safe_read(p) for p in {t.base, t.extra, t.env, t.caddy, *(r.REPO / x for x in t.tracked)}}
    guard(t.state.is_dir() and not t.state.is_symlink(), 'Yayın aracı kurulu değil: ' + str(t.state))
    guard(not (t.state / 'pending').exists(), 'Yarım kalan işlem var. Bu betiğinse undo çalıştırın')
    info, tag = running(t)
    before = t.config(tag)
    check_running(t, before, tag)
    for host in t.hosts:
        r.health(host, tag, t.kind)
    files = {}
    if t.tracked:
        ids = {p: blob(first[r.REPO / p]) for p in t.tracked}
        match = [c for c in (r.OLD_CONTRACT, r.NEW_CONTRACT) if all(c[p] == v for p, v in ids.items())]
        guard(match, 'Test kurulum dosyaları bilinen sürümle eşleşmiyor')
        for p in t.tracked:
            if ids[p] != r.NEW_CONTRACT[p]:
                # run() trims the output, so read the file through its verified content id.
                data = r.sp.run(['git', '-C', str(r.REPO), 'cat-file', 'blob', r.NEW_CONTRACT[p]],
                                env=r.ENV, stdout=r.sp.PIPE, stderr=r.sp.DEVNULL).stdout
                guard(blob(data) == r.NEW_CONTRACT[p], 'İncelenmiş dosya sunucuda yok. Önce git fetch: ' + p)
                files[r.REPO / p] = data
    else:
        files[t.base] = compose_edit(first[t.base])
    files[t.caddy] = caddy_edit(first[t.caddy])
    env = first[t.env]
    current = before['services']['web']['environment']
    trusted = measure(t, info, allow_empty)
    if current.get('TRUSTED_PROXY_ADDRESSES', '') != trusted:
        env = env_edit(env, 'TRUSTED_PROXY_ADDRESSES', trusted)
    names = current.get('EXTRA_SITE_ADDRESSES', '').split()
    if t.name == 'kasa' and not r.any_host(r.site_names(files[t.caddy].decode())):
        wanted = names + [x for x in NAMES + ['http://roofpos.com'] * main_name if x not in names]
        if wanted != names:
            names = wanted
            env = env_edit(env, 'EXTRA_SITE_ADDRESSES', ' '.join(names))
    files[t.env] = env
    guard(preview(t, {}, tag) == before, 'Compose önizlemesi çalışan ayarla aynı değil')
    after = preview(t, files, tag)
    expected = copy.deepcopy(before)
    expected['services']['web']['environment'].update(
        EXTRA_SITE_ADDRESSES=' '.join(names), TRUSTED_PROXY_ADDRESSES=trusted)
    expected['services']['migrate']['environment']['APP_RELEASE'] = tag
    guard(after == expected, 'Compose’da beklenen üç ayar dışında fark var')
    if t.name == 'kasa':
        r.valid_config(after, tag)
    r.server_ready(files[t.caddy], after)
    r.run('docker', 'exec', '-i', '-e', 'EXTRA_SITE_ADDRESSES=' + ' '.join(names),
          '-e', 'TRUSTED_PROXY_ADDRESSES=' + trusted, f'{t.project}-web-1', 'caddy', 'validate', '--config', '-',
          '--adapter', 'caddyfile', stdin=files[t.caddy], label='Caddy doğrulama')
    for path, raw in first.items():
        guard(safe_read(path) == raw, 'Dosya bu sırada değişti: ' + str(path))
    changes = {p: (first[p], new) for p, new in files.items() if first[p] != new}
    return tag, changes, after, trusted


def show(t, changes):
    for path, (old, new) in changes.items():
        say('değişecek:', path)
        rows = difflib.unified_diff(old.decode().splitlines(), new.decode().splitlines(), n=0, lineterm='')
        for row in list(rows)[2:]:
            # .env holds secrets: only the two settings of this change may be printed.
            if not row.startswith('@@') and (path != t.env or re.match(r'\+(EXTRA_SITE|TRUSTED_PROXY)_ADDRESSES=', row)):
                say('   ', row)


def restart(t, tag):
    t.compose('up', '-d', '--no-deps', '--no-build', '--pull', 'never', '--force-recreate', 'web',
              tag=tag, timeout=240, label='Web yenileme')
    good = 0
    for _ in range(15):
        try:
            for host in t.hosts:
                r.health(host, tag, t.kind)
            good += 1
            if good == 3:
                check_running(t, t.config(tag), tag)
                return
        except (r.Stop, ValueError):
            good = 0
        time.sleep(2)
    raise r.Stop('Sağlık kontrolü başarısız')


def write(changes, side):
    for path, pair in changes.items():
        r.save(path, pair[side])


def switch(t, changes, tag, folder, verify=lambda: None):
    """Write, recreate web, verify. Any failure puts the previous files and container back."""
    pending = t.state / 'pending'
    for path, pair in changes.items():
        guard(safe_read(path) == pair[0], 'Dosya bu sırada değişti: ' + str(path))
    r.save(pending, folder)
    try:
        write(changes, 1)
        restart(t, tag)
        verify()
    except BaseException as ex:
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
            signal.signal(number, signal.SIG_IGN)
        say('GERİ ALINIYOR:', ex if isinstance(ex, r.Stop) else type(ex).__name__)
        write(changes, 0)
        try:
            restart(t, tag)
        except Exception as again:
            raise r.Stop(f'Önceki dosyalar yerinde ama web hazır değil ({again}). Nedeni giderip '
                         f'çalıştırın: sunucu_dosyalari.py {t.name} undo') from None
        pending.unlink()
        say('GERİ ALINDI. Önceki dosyalar ve web yerinde')
        raise
    pending.unlink()


def untag(raw):
    return re.sub(rb'(?m)^[ \t]*(?:export[ \t]+)?IMAGE_TAG[ \t]*=.*\n?', b'', raw).rstrip(b'\n')


def load(t, folder):
    guard(re.fullmatch(r'sunucu-[0-9a-f]{12}-\w+', folder), 'Kayıt bu betiğin değil')
    base = t.state / folder
    return {Path(p): ((base / f'{i}.once').read_bytes(), (base / f'{i}.sonra').read_bytes())
            for i, p in enumerate(json.loads((base / 'dosyalar.json').read_text()))}


def store(t, tag, changes):
    """Keep the oldest originals when an earlier run is repeated, so undo returns to the start."""
    kept = dict(changes)
    record = t.state / RECORD
    if record.exists():
        for path, (old, new) in load(t, record.read_text()).items():
            now = changes.get(path, (safe_read(path),) * 2)
            if untag(now[0]) == untag(new):
                kept[path] = (old, now[1])
    folder = Path(tempfile.mkdtemp(dir=t.state, prefix=f'sunucu-{tag}-'))
    for i, pair in enumerate(kept.values()):
        r.save(folder / f'{i}.once', pair[0])
        r.save(folder / f'{i}.sonra', pair[1])
    r.save(folder / 'dosyalar.json', json.dumps([str(p) for p in kept]))
    return folder


def apply(t, allow_empty, main_name):
    tag, changes, after, trusted = plan(t, allow_empty, main_name)
    if not changes:
        say('ZATEN UYGULANMIŞ', t.name, tag)
        return
    show(t, changes)
    folder = store(t, tag, changes)
    say('yedek:', folder)

    def verify():
        guard(t.config(tag) == after, 'Yazılan ayarlar önizlemeyle aynı değil')
        for host, remote, client, last, _ in probe(t):
            guard(client == (last if trusted else remote), 'Gerçek ziyaretçi adresi okunamadı: ' + host)
        # Before pending goes away, so that a stop at any moment leaves a way back.
        r.save(t.state / RECORD, folder.name)

    switch(t, changes, tag, folder.name, verify)
    failed = t.state / 'failed'
    if t.tracked and failed.exists() and any(r.REPO / p in changes for p in t.tracked):
        # The updater tried this release against the old files. Let it try once more.
        if r.contract(failed.read_text().strip()) == r.NEW_CONTRACT:
            os.replace(failed, folder / 'failed')
            say('Test güncelleyicisinin eski dosyalar yüzünden koyduğu engel kaldırıldı')
    say('UYGULANDI', t.name, tag)


def undo(t):
    pending, record = t.state / 'pending', t.state / RECORD
    interrupted = pending.exists()
    guard(interrupted or record.exists(), 'Geri alınacak değişiklik yok')
    guard(not (t.name == 'kasa' and (t.state / 'roofpos').exists()),
          'Roof POS adresleri izleniyor. Önce release.py roofpos kapat')
    folder = (pending if interrupted else record).read_text()
    _, tag = running(t)
    changes = {}
    for path, (old, new) in load(t, folder).items():
        now = safe_read(path)
        guard(untag(now) in (untag(old), untag(new)), 'Dosya sonradan değişmiş, elle inceleyin: ' + str(path))
        current = re.search(rb'(?m)^[ \t]*(?:export[ \t]+)?IMAGE_TAG[ \t]*=(.*)$', now) if path == t.env else None
        if current:  # A later release may have moved the tag. Keep the running one.
            old = r.tag_env(old, current[1].decode())
        if now != old:
            changes[path] = (now, old)
    show(t, {p: v for p, v in changes.items() if p != t.env})
    if interrupted:
        # No fallback: the state before this undo was already half done. pending stays on failure.
        write(changes, 1)
        restart(t, tag)
        pending.unlink()
    elif changes:
        switch(t, changes, tag, folder)
    record.unlink(missing_ok=True)
    say('GERİ ALINDI', t.name, tag)


def main(args):
    allow_empty, main_name = '--vekil-bos' in args, '--ana-adres' in args
    args = [x for x in args if x not in ('--vekil-bos', '--ana-adres')] + ['check']
    guard(len(args) in (2, 3) and args[1] in ('check', 'apply', 'undo'), 'Kullanım: test|kasa [check|apply|undo]')
    guard(os.geteuid() == 0, 'root gerekli')
    os.umask(0o077)
    t = Target(args[0])
    if args[1] == 'check':
        tag, changes, _, trusted = plan(t, allow_empty, main_name)
        show(t, changes)
        say('KONTROL_OK', t.name, tag, 'vekil', trusted or 'boş',
            f'{len(changes)} dosya değişecek' if changes else 'zaten uygulanmış', '- hiçbir şey değiştirilmedi')
        return

    def stop(number, _):
        raise r.Stop('Durduruldu: ' + signal.Signals(number).name)

    for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(number, stop)
    with (t.state / 'lock').open('a') as lock:  # The same lock as the release timer.
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        apply(t, allow_empty, main_name) if args[1] == 'apply' else undo(t)


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except Exception as e:
        say('HATA:', e if isinstance(e, r.Stop) else type(e).__name__)
        sys.exit(1)
