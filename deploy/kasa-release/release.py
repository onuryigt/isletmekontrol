"""Pinned, host-side release controller for kasa.justgida.com only (Python 3.9+)."""
import datetime as dt
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess as sp
import sys
import tempfile
import time
from urllib.parse import urlsplit

ROOT = Path('/opt/kasa-canli/deploy')
REPO = Path('/opt/isletmekontrol')
STATE = Path('/var/lib/kasa-release')
DOMAIN = 'kasa.justgida.com'
CRM = 'crm.justgida.com'
TEST = 'test.theroofoffice.com'
BASE = 'df9c700fad6b88011d925b8d04400062e359fdef'
FIRST = '8b24934a428d88231c641c7d4c2d15e796804654'
REFS = ['refs/heads/' + x for x in ('test/pos', 'release/pos-ci', 'release/kasa-approved')]
DC = ['docker', 'compose', '--project-name', 'kasa', '--env-file', str(ROOT / '.env'),
      '-f', str(ROOT / 'docker-compose.yml'), '-f', str(ROOT / 'kasa.yml')]
ENV = {'PATH': '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', 'HOME': '/root',
       'GIT_TERMINAL_PROMPT': '0', 'LC_ALL': 'C.UTF-8'}
SERVICES = ('api', 'web', 'migrate', 'backup')
# Reviewed deployment files by Git content id, so the approval does not depend on how a
# pull request is merged. Any other content, or a mix of the two sets, is refused.
OLD_CONTRACT = {
    'deploy/docker-compose.yml': '3b3e451634bcb0981319905b8894276000251ec1',
    'deploy/Caddyfile': 'da1af5ffcc977552298f2eafc71a81e17db068f0',
    'deploy/backup': '42f83f44d7f708f279d61d8f85e85741ef04bd3c',
    'deploy/api.Dockerfile': 'b07d8f10b3204e9d67f9a9d0549775dbfcfa78e8',
    'deploy/web.Dockerfile': '687161e3ba8ac738ab267ee9a5804e33c98176d2',
    'scripts/backup.sh': 'eb9d2a99dc71ab4793412723eb0a449edbcd9706',
    'scripts/restore-test.sh': '13835bdc9beb4d268f1e4b7f4b089ebeea3135bc',
}
# PR 156 + 212 (4dea534f): extra host names, trusted proxy, release for migrate.
NEW_CONTRACT = {**OLD_CONTRACT,
                'deploy/docker-compose.yml': '83e6cdbcfebfcd70b40b152c8ac3fb6b3e7b5487',
                'deploy/Caddyfile': '097069a6ef170a4530126b74b77cb5f7ac0ee7c5'}
# Hosts that show this application. The other roofpos.com names never reach it.
ROOF = ('roofpos.com',) + tuple(x + '.roofpos.com' for x in ('hq', 'team', 'app', 'pos', 'menu'))
ROOF_NAMES = {'http://' + x for x in ROOF + ('api.roofpos.com', 'status.roofpos.com')}


class Stop(Exception):
    pass


def guard(ok, message):
    if not ok:
        raise Stop(message)


def run(*args, tag=None, stdin=None, timeout=90, label=None):
    env = dict(ENV)
    if tag:
        env['IMAGE_TAG'] = tag
    try:
        result = sp.run(args, stdout=sp.PIPE, stderr=sp.PIPE, input=stdin or b'',
                        env=env, timeout=timeout, check=True)
    except (sp.SubprocessError, OSError) as ex:
        # Never print arguments, configuration, database messages or credentials.
        raise Stop((label or str(args[0])) + ' başarısız: ' + type(ex).__name__) from None
    return result.stdout.decode().strip()


def git(*args):
    return run('git', '-C', REPO, *args, label='Git ' + args[0])


def refs():
    return {ref: sha for sha, ref in (line.split() for line in
            git('ls-remote', 'origin', *REFS).splitlines())}


def approved(table, preview=False):
    sha = table.get(REFS[0]) if preview else table.get(REFS[2])
    guard(sha and re.fullmatch('[0-9a-f]{40}', sha) and
          sha == table.get(REFS[0]) == table.get(REFS[1]), 'Onay, test ve CI eşleşmiyor')
    return sha


def record(message):
    line = dt.datetime.now(dt.timezone.utc).isoformat() + ' ' + message
    print(line, flush=True)
    if STATE.is_dir():
        with (STATE / 'history.log').open('a') as f:
            f.write(line + '\n')


def save(path, data):
    if isinstance(data, str):
        data = data.encode()
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
        if path.exists():
            st = path.stat()
            os.fchown(tmp.fileno(), st.st_uid, st.st_gid)
            os.fchmod(tmp.fileno(), stat.S_IMODE(st.st_mode))
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def config(tag=None):
    return json.loads(run(*DC, 'config', '--format', 'json', tag=tag, label='Kasa Compose'))


def inspect(name):
    return json.loads(run('docker', 'inspect', name, label=name))[0]


def image(name):
    return run('docker', 'image', 'inspect', '-f', '{{.Id}}', name, label=name)


def contract(sha):
    found = {path: git('rev-parse', sha + ':' + path) for path in OLD_CONTRACT}
    guard(found in (OLD_CONTRACT, NEW_CONTRACT), 'Kurulum sözleşmesi değişmiş')
    return found


def gateway(info):
    nets = list(info['NetworkSettings']['Networks'].values())
    guard(len(nets) == 1 and nets[0].get('Gateway'), 'Web ağı beklenenden farklı')
    return nets[0]['Gateway']


def valid_config(cfg, tag):
    guard(cfg['name'] == 'kasa', 'Proje adı yanlış')
    s = cfg['services']
    for name in SERVICES:
        guard(s[name]['image'] == f'kasa-{name}:{tag}', 'İmaj etiketi farklı: ' + name)
    for name in ('api', 'web'):
        guard(s[name]['environment'].get('APP_RELEASE') == tag, 'APP_RELEASE farklı: ' + name)
    web = s['web']['environment']
    api = s['api']['environment']
    guard(web.get('APP_ENVIRONMENT') == 'production' and web['SITE_ADDRESS'] == DOMAIN
          and web.get('STAFF_SITE_ADDRESS') == CRM and api['APP_URL'] == 'https://' + DOMAIN,
          'Canlı alan adı veya ortam farklı')
    guard(s['migrate']['environment'].get('APP_RELEASE', tag) == tag, 'APP_RELEASE farklı: migrate')
    names = web.get('EXTRA_SITE_ADDRESSES', '').split()
    guard(set(names) <= ROOF_NAMES and len(set(names)) == len(names), 'Beklenmeyen ek adres')
    proxy = web.get('TRUSTED_PROXY_ADDRESSES', '')
    # Exactly one private address. A range would let other machines choose the client IP.
    guard(not proxy or re.fullmatch(r'[0-9.]+/32', proxy) and
          ipaddress.ip_address(proxy[:-3]).is_private, 'Güvenilen vekil adresi farklı')
    ports = s['web']['ports']
    guard(len(ports) == 1 and ports[0].get('host_ip') == '127.0.0.1'
          and str(ports[0]['published']) == '8110' and str(ports[0]['target']) == '80',
          'Canlı web portu farklı')
    guard(not any(s[n].get('ports') for n in ('api', 'postgres', 'backup', 'migrate')),
          'Beklenmeyen açık port')
    db = s['migrate']['environment']
    for key, value in [('APP_DATABASE_URL', api['APP_DATABASE_URL']),
                       ('DATABASE_URL', s['backup']['environment']['BACKUP_DATABASE_URL'])]:
        guard(db[key] == value and urlsplit(value).hostname == 'postgres'
              and urlsplit(value).path == '/' + s['postgres']['environment']['POSTGRES_DB'],
              'Veritabanı eşleşmiyor: ' + key)
    for key in ('LOYALTY_BIRTHDAY_INTERVAL_MINUTES', 'BILLING_JOBS_INTERVAL_MINUTES'):
        guard(api.get(key, '0') in ('0', ''), 'İleti veya ödeme zamanlayıcısını inceleyin: ' + key)


def check_live(cfg, old):
    valid_config(cfg, old)
    for name in ('postgres', 'backup', 'web', 'api'):
        info = inspect('kasa-' + name + '-1')
        labels = info['Config']['Labels']
        guard(labels.get('com.docker.compose.project') == 'kasa' and
              labels.get('com.docker.compose.service') == name and
              labels.get('com.docker.compose.project.config_files') ==
              f'{ROOT}/docker-compose.yml,{ROOT}/kasa.yml', 'Canlı proje farklı: ' + name)
        guard(info['State']['Running'] and info['State'].get('Health', {}).get('Status', 'healthy')
              == 'healthy', 'Servis sağlıklı değil: ' + name)
        env = dict(v.split('=', 1) for v in info['Config']['Env'] if '=' in v)
        expected = cfg['services'][name]['environment']
        guard(all(env.get(k) == v for k, v in expected.items()), 'Çalışan ayarlar farklı: ' + name)
        if name in ('api', 'web'):
            guard(info['Image'] == image('kasa-' + name + ':' + old), 'Eski imaj uyuşmuyor: ' + name)
        if name == 'web':
            guard(any(m['Source'] == str(ROOT / 'Caddyfile') and m['Destination'] == '/etc/caddy/Caddyfile'
                      and not m['RW'] for m in info['Mounts']), 'Caddy bağlantısı farklı')
            proxy = expected.get('TRUSTED_PROXY_ADDRESSES')
            guard(not proxy or proxy == gateway(info) + '/32', 'Güvenilen vekil Docker ağıyla eşleşmiyor')
        if name == 'postgres':
            guard(volumes(info).isdisjoint(volumes(inspect('isletme-postgres-1'))),
                  'Test ile canlı aynı veritabanı diskini kullanıyor')


def volumes(info):
    disks = {m['Source'] for m in info['Mounts'] if m['Destination'] == '/var/lib/postgresql/data'}
    guard(len(disks) == 1, 'PostgreSQL diski doğrulanamadı')
    return disks


def health(host, tag, environment):
    def read(path):
        return run('curl', '-fsS', '--max-time', '8', '-H', 'Cache-Control: no-cache',
                   'https://' + host + path, timeout=12, label='Sağlık ' + host)
    config_js = read('/runtime-config.js?t=' + str(time.time_ns()))
    guard(f'__APP_RELEASE__="{tag}"' in config_js and f'__APP_ENV__="{environment}"' in config_js,
          'Sürüm uyuşmuyor: ' + host)
    ready = json.loads(read('/api/health/ready'))
    guard(ready.get('status') == ready.get('database') == 'ok', 'API hazır değil: ' + host)


def tag_env(raw, tag):
    line = b'IMAGE_TAG=' + tag.encode()
    key = rb'(?m)^[ \t]*(?:export[ \t]+)?IMAGE_TAG[ \t]*=.*$'
    matches = re.findall(key, raw)
    guard(len(matches) <= 1, 'Birden fazla IMAGE_TAG')
    return re.sub(key, line, raw) if matches else raw.rstrip(b'\n') + b'\n' + line + b'\n'


def web_config(raw):
    # Retain the production HTTP listener, CRM, custom headers and runtime configuration.
    if b'@scan path' in raw and b'handle /.well-known/oauth-*' in raw:
        return raw
    policy = rb'(?m)^[ \t]*Permissions-Policy[ \t]+"camera=\(\), microphone=\(\), geolocation=\(self\)"[ \t]*$'
    route = rb'(?m)^[ \t]*handle_path /api/\* \{'
    guard(len(re.findall(policy, raw)) == len(re.findall(route, raw)) == 1
          and b'@scan ' not in raw and b'/.well-known/oauth-' not in raw,
          'Caddy özel kuralları incelenmeli')
    rules = b"""    @scan path /panel /panel/* /m /m/* /satis /satis/* /uye /uye/*
    @noScan not path /panel /panel/* /m /m/* /satis /satis/* /uye /uye/*
    header @scan Permissions-Policy "camera=(self), microphone=(), geolocation=(self)"
    header @noScan Permissions-Policy "camera=(), microphone=(), geolocation=(self)"
    handle /.well-known/oauth-* {
        reverse_proxy api:3000 {
            header_up X-Request-Id {http.request.uuid}
        }
    }
"""
    return re.sub(route, lambda m: rules + m.group(), re.sub(policy, b'', raw))


def site_names(text):
    """Address tokens of the only site block. Snippets and the options block do not count."""
    depth, found = 0, []
    for line in text.splitlines():
        line = line.split('#')[0].strip()
        if line.endswith('{'):
            if depth == 0 and line != '{' and not line.startswith('('):
                found.append(line[:-1].replace(',', ' ').split())
            depth += 1
        elif line == '}':
            depth -= 1
    guard(depth == 0 and len(found) == 1, 'Caddy site bloğu beklenenden farklı')
    return found[0]


def any_host(names):
    return bool({':80', 'http://', 'http://:80'} & set(names))


def server_ready(raw, cfg):
    """The new contract needs the one-time server file change (sunucu_dosyalari.py)."""
    lines = [line.strip() for line in raw.decode().splitlines()]
    s = cfg['services']
    names = site_names(raw.decode())
    guard(lines.count('trusted_proxies static {$TRUSTED_PROXY_ADDRESSES}') == 1
          and lines.count('trusted_proxies_strict') == 1
          and lines.count('header_up X-Forwarded-For {client_ip}') == lines.count('reverse_proxy api:3000 {') == 2
          and (any_host(names) or '{$EXTRA_SITE_ADDRESSES}' in names)
          and {'EXTRA_SITE_ADDRESSES', 'TRUSTED_PROXY_ADDRESSES'} <= set(s['web']['environment'])
          and 'APP_RELEASE' in s['migrate']['environment'],
          'Sunucu dosyaları yeni sözleşmeye hazır değil. Önce sunucu_dosyalari.py')


def sources(tag, old):
    result = {}
    for service in SERVICES:
        src = f'isletme-{service}:{tag}' if service != 'backup' else f'kasa-backup:{old}'
        result[service] = image(src)
        if service in ('api', 'web'):
            current = inspect(f'isletme-{service}-1')
            guard(current['Image'] == result[service] and current['State']['Running'],
                  'Testte etkin imaj farklı: ' + service)
    return result


def preflight(sha):
    tag = sha[:12]
    old = inspect('kasa-api-1')['Config']['Image'].removeprefix('kasa-api:')
    guard(re.fullmatch('[0-9a-f]{12}', old), 'Canlı etiket geçersiz')
    for file in ('.env', 'api.env', 'docker-compose.yml', 'kasa.yml', 'Caddyfile'):
        path = ROOT / file
        guard(path.is_file() and not path.is_symlink(), 'Beklenmeyen dosya: ' + file)
    guard(shutil.disk_usage(ROOT).free >= 5 * 1024**3, 'Yetersiz disk alanı')
    guard(git('rev-parse', sha + '^{commit}') == sha, 'Test kaynağı sunucuda yok')
    git('merge-base', '--is-ancestor', old, sha)
    git('merge-base', '--is-ancestor', FIRST, sha)
    # Keep host Compose independent. New host/deployment contracts need their own review.
    files = contract(sha)
    before = config(old)
    check_live(before, old)
    after = config(tag)
    valid_config(after, tag)
    for name in SERVICES:
        after['services'][name]['image'] = before['services'][name]['image']
    for name in ('web', 'api', 'migrate'):
        if 'APP_RELEASE' in after['services'][name]['environment']:
            after['services'][name]['environment']['APP_RELEASE'] = old
    guard(before == after, 'Sürüm dışında yapılandırma değişikliği var')
    health(TEST, tag, 'test')
    for host in (DOMAIN, CRM):
        health(host, old, 'production')
    ids = sources(tag, old)
    caddy = web_config((ROOT / 'Caddyfile').read_bytes())
    if files == NEW_CONTRACT:
        server_ready(caddy, before)
    run('docker', 'exec', '-i', 'kasa-web-1', 'caddy', 'validate', '--config', '-', '--adapter',
        'caddyfile', stdin=caddy, label='Caddy doğrulama')
    return old, before, ids, caddy


def backup():
    # yedek simdi can return zero even if archiving uploads failed. Check both artifacts.
    out = run('docker', 'exec', 'kasa-backup-1', 'yedek', 'simdi', timeout=1800, label='Yedek')
    db = re.search(r'Yedek alındı: (/backups/isletme_[0-9TZ]+\.dump(?:\.gpg)?) ', out)
    guard(db, 'Yeni yedek adı doğrulanamadı')
    photo = re.search(r'Fotoğraf arşivi: /backups/(fotograf_[0-9-]+\.tar\.gz(?:\.gpg)?) ', out)
    guard(photo and 'ALINAMADI' not in out, 'Dosya arşivi doğrulanamadı')
    run('docker', 'exec', '-w', '/backups', 'kasa-backup-1', 'sha256sum', '-c',
        photo[1] + '.sha256', label='Dosya arşivi özeti')
    run('docker', 'exec', 'kasa-backup-1', 'test', '-s', db[1] + '.sha256', label='Yedek özeti')
    run('docker', 'exec', 'kasa-backup-1', 'yedek', 'dene', db[1], timeout=1800,
        label='Geçici veritabanında geri yükleme')
    return Path(db[1]).name


def activate(tag):
    run(*DC, 'up', '-d', '--no-deps', '--no-build', '--pull', 'never', 'api', 'web',
        tag=tag, timeout=240, label='Kasa açılışı')
    consecutive = 0
    for _ in range(30):
        try:
            for host in (DOMAIN, CRM):
                health(host, tag, 'production')
            consecutive += 1
            if consecutive == 3:
                check_live(config(tag), tag)
                return
        except (Stop, ValueError):
            consecutive = 0
        time.sleep(4)
    raise Stop('Sağlık kontrolü başarısız: ' + tag)


def promote(sha):
    tag = sha[:12]
    old, before, ids, caddy = preflight(sha)
    if sha == FIRST:
        guard(old == BASE[:12], 'İlk geçişin başlangıç sürümü farklı')
    if sha != FIRST:
        # A code-only approval does not authorize a new schema change.
        guard(not git('diff', '--name-only', old, sha, '--', 'apps/api/prisma/migrations')
              or git('ls-remote', 'origin', 'refs/tags/kasa-db-' + tag).split()[:1] == [sha],
              'Veritabanı değişikliği için ayrıca sürüm onayı gerekli')
    guard(old != tag, 'Sürüm zaten etkin')
    guard(not (STATE / 'pending').exists(), 'Yarım kalan işlem var')
    for name, source in ids.items():
        run('docker', 'tag', source, f'kasa-{name}:{tag}', label='İmaj hazırlığı')
    snapshot = Path(tempfile.mkdtemp(dir=STATE, prefix='before-' + tag + '-'))
    for file in ('.env', 'Caddyfile', 'docker-compose.yml', 'kasa.yml', 'api.env'):
        save(snapshot / file, (ROOT / file).read_bytes())
    save(snapshot / 'previous', old)
    record('BACKUP_START ' + tag)
    db = backup()
    save(snapshot / 'database', db)
    record('BACKUP_OK ' + db)
    guard(approved(refs()) == sha and config(old) == before and sources(tag, old) == ids,
          'Yedek sırasında sürüm veya ayarlar değişti')
    check_live(before, old)
    for path in snapshot.iterdir():
        if path.name not in ('previous', 'database'):
            guard(path.read_bytes() == (ROOT / path.name).read_bytes(), 'Ayar değişti')
    for name, source in ids.items():
        guard(image(f'kasa-{name}:{tag}') == source, 'İmaj değişti: ' + name)
    pending = STATE / 'pending'
    save(pending, snapshot.name)
    record('MIGRATE_START ' + tag)
    run(*DC, 'run', '--no-deps', '--rm', '-T', '--pull', 'never', 'migrate',
        tag=tag, timeout=1800, label='Veritabanı geçişi')
    record('MIGRATE_OK ' + tag)
    try:
        guard(approved(refs()) == sha, 'Yayın onayı değişti')
        save(ROOT / 'Caddyfile', caddy)
        save(ROOT / '.env', tag_env((snapshot / '.env').read_bytes(), tag))
        guard(config() == config(tag), 'Kalıcı sürüm etiketi uyuşmuyor')
        activate(tag)
    except BaseException:
        record('APP_ROLLBACK_START ' + old)
        restore_app(snapshot)
        pending.unlink()
        raise
    save(STATE / 'previous', snapshot.name)
    save(STATE / 'current', sha)
    pending.unlink()
    record('KASA_YAYINDA ' + tag)
    roofpos_report(tag)


def active_roofpos():
    path = STATE / 'roofpos'
    return path.read_text().split() if path.exists() else []


def roofpos_report(tag):
    # Kasa and CRM alone decide a release. A Roof POS DNS or certificate fault must not
    # take the working till back, so it is only recorded.
    for host in active_roofpos():
        for attempt in range(3):
            try:
                health(host, tag, 'production')
                break
            except Exception:
                time.sleep(4)
        else:
            record('ROOFPOS_UYARI ' + host + ' ' + tag)


def set_roofpos(hosts):
    guard(not (STATE / 'pending').exists(), 'Yarım kalan işlem var')
    if hosts == ['kapat']:
        (STATE / 'roofpos').unlink(missing_ok=True)
        return
    guard(hosts and set(hosts) <= set(ROOF), 'Bilinmeyen Roof POS adresi')
    tag = (STATE / 'current').read_text()[:12]
    for host in hosts:
        health(host, tag, 'production')
    save(STATE / 'roofpos', ' '.join(hosts))
    record('ROOFPOS_IZLENIYOR ' + ' '.join(hosts))


def restore_app(snapshot):
    old = (snapshot / 'previous').read_text()
    guard(re.fullmatch('[0-9a-f]{12}', old), 'Önceki etiket farklı')
    for name in ('api', 'web'):
        image(f'kasa-{name}:{old}')
    for file in ('.env', 'Caddyfile'):
        save(ROOT / file, (snapshot / file).read_bytes())
    activate(old)
    record('APP_ROLLBACK_OK ' + old + ' DB_UNCHANGED')


def poll():
    if (STATE / 'paused').exists():
        return
    guard(not (STATE / 'pending').exists(), 'Yarım kalan yayın var. Operatör kontrolü gerekli')
    table = refs()
    sha = table.get(REFS[2])
    if not sha:
        return
    for key in ('current', 'failed'):
        if (STATE / key).exists() and (STATE / key).read_text() == sha:
            return
    if table.get(REFS[0]) != sha or table.get(REFS[1]) != sha:
        return
    approved(table)
    try:
        promote(sha)
    except BaseException:
        save(STATE / 'failed', sha)
        raise


def main(mode, *rest):
    guard(not rest or mode == 'roofpos', 'Geçersiz işlem')
    guard(os.geteuid() == 0, 'root gerekli')
    os.umask(0o077)
    if mode == 'check':
        sha = approved(refs(), preview=True)
        old, _, _, _ = preflight(sha)
        print('KASA_KONTROL_OK', old, sha[:12], 'Yayın yapılmadı')
        return
    guard(STATE.is_dir() and not STATE.is_symlink(), 'Önce kurulum gerekli')
    with (STATE / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if mode == 'poll':
            poll()
        elif mode == 'status':
            for name in ('current', 'previous', 'failed', 'pending', 'paused', 'roofpos'):
                p = STATE / name
                print(name, p.read_text() if p.exists() else '-')
        elif mode == 'roofpos':
            set_roofpos(list(rest))
        elif mode == 'pause':
            save(STATE / 'paused', 'manual')
        elif mode == 'resume':
            (STATE / 'paused').unlink(missing_ok=True)
        elif mode == 'retry':
            guard(not (STATE / 'pending').exists(), 'Yarım kalan işlem var')
            guard((STATE / 'failed').read_text() == approved(refs()), 'Başarısız kayıt uyuşmuyor')
            (STATE / 'failed').unlink()
            poll()
        elif mode == 'rollback':
            guard(not (STATE / 'pending').exists(), 'Yarım kalan yayın var')
            snapshot = STATE / (STATE / 'previous').read_text()
            current = (STATE / 'current').read_text()
            guard(snapshot.parent == STATE and snapshot.name.startswith('before-' + current[:12] + '-'),
                  'Geri dönüş kaydı eşleşmedi')
            health(DOMAIN, current[:12], 'production')
            save(STATE / 'paused', 'rollback')
            save(STATE / 'pending', snapshot.name)
            restore_app(snapshot)
            save(STATE / 'failed', current)
            save(STATE / 'current', git('rev-parse', (snapshot / 'previous').read_text() + '^{commit}'))
            (STATE / 'pending').unlink()
        else:
            raise Stop('Geçersiz işlem')


if __name__ == '__main__':
    try:
        main(*sys.argv[1:])
    except Exception as e:
        record('KASA_ERROR ' + (str(e) if isinstance(e, Stop) else type(e).__name__))
        sys.exit(1)
