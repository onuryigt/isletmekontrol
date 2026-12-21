"""One approved test-only transition. Run check first, then explicitly apply."""
import copy
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile

OLD = 'df9c700fad6b88011d925b8d04400062e359fdef'
NEW = '8b24934a428d88231c641c7d4c2d15e796804654'
TAG = NEW[:12]
STATE = Path('/opt/isletmekontrol-test/pos-ci')
HASHES = {'check.py': '34463e6000c46c90766baca99528bd536e5d11c818d6aff5e355ef376114b0c6',
          'update.py': '8155748a5189dcc9b04648c311042940a0b0a8777e19f9b8d7ceec149c14120e'}
TIMERS = {
    'TRAINING_REMINDER_INTERVAL_MINUTES': '15', 'LOYALTY_BIRTHDAY_INTERVAL_MINUTES': '0',
    'PRODUCT_LAUNCH_CHECK_INTERVAL_MINUTES': '10', 'SCHEDULED_NOTICES_INTERVAL_MINUTES': '1',
    'FINANCE_JOBS_INTERVAL_MINUTES': '15', 'BREAK_MONITOR_INTERVAL_MINUTES': '5',
    'LOT_EXPIRY_SYNC_INTERVAL_MINUTES': '30', 'POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES': '1',
    'BRANCH_DOCUMENT_CHECK_INTERVAL_MINUTES': '60', 'ACCOUNTING_TRANSFER_INTERVAL_MINUTES': '60',
    'PRINT_QUEUE_TICK_MS': '2000', 'BILLING_JOBS_INTERVAL_MINUTES': '0',
}


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def compare(before, after):
    expected = copy.deepcopy(before)
    env = expected['services']['api']['environment']
    for key, value in TIMERS.items():
        require(key not in env or env[key] == value, 'Özel zamanlayıcı ayarı: ' + key)
        env[key] = value
    require(expected == after, 'Beklenen zamanlayıcılar dışında Compose farkı var')


def replace(path, data):
    st = path.stat()
    require(not path.is_symlink() and stat.S_ISREG(st.st_mode), 'Normal dosya bekleniyor')
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
        os.fchown(tmp.fileno(), st.st_uid, st.st_gid)
        os.fchmod(tmp.fileno(), stat.S_IMODE(st.st_mode))
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


def merge_caddy(local, old, new):
    # Keep the local HTTP listener, release tag and custom routes. Never accept a conflict.
    with tempfile.TemporaryDirectory() as work:
        files = [Path(work) / name for name in ('local', 'old', 'new')]
        for path, data in zip(files, (local, old, new)):
            path.write_bytes(data)
        result = subprocess.run(['git', 'merge-file', '-p', *files], stdout=subprocess.PIPE)
        require(result.returncode == 0, 'Test Caddyfile çakışması')
        return result.stdout


def plan(u):
    require(u.candidate() == NEW, 'Test ve CI dalları onaylı sürümde değil')
    require((STATE / 'failed').read_text().strip() == NEW, 'Beklenen hata kaydı yok')
    require(not (STATE / 'pending').exists(), 'Yarım kalan işlem var')
    require((STATE / 'current').read_text().strip() == OLD, 'Mevcut sürüm farklı')
    require(u.preflight(TAG) == OLD[:12] and u.healthy(OLD[:12]), 'Önceki sürüm sağlıklı değil')
    u.git('merge-base', '--is-ancestor', OLD, NEW)
    changes = {}
    for name in u.FILES:
        path = u.ROOT / name
        require(not path.is_symlink() and path.is_file(), 'Dosya türü farklı: ' + name)
        old = path.read_bytes()
        require(u.git('hash-object', path) == u.git('rev-parse', OLD + ':' + name),
                'Yerel dosya beklenen sürümden farklı: ' + name)
        new = subprocess.check_output(['git', '-C', u.ROOT, 'show', NEW + ':' + name])
        if old != new:
            changes[path] = (old, new)
    mount = [m for m in u.inspect_service('web')['Mounts'] if m['Destination'] == '/etc/caddy/Caddyfile']
    local = u.TEST / 'Caddyfile'
    require(len(mount) == 1 and mount[0]['Source'] == str(local) and not local.is_symlink(),
            'Test Caddyfile bağlantısı farklı')
    original = local.read_bytes()
    merged = merge_caddy(original, *changes[u.ROOT / 'deploy/Caddyfile'])
    require(b'@scan path' in merged and b'/.well-known/oauth-' in merged, 'Caddy kuralları eksik')
    subprocess.run(['docker', 'exec', '-i', 'isletme-web-1', 'caddy', 'validate',
                    '--config', '-', '--adapter', 'caddyfile'], input=merged, check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    changes[local] = (original, merged)
    require(shutil.disk_usage(u.TEST).free > 4 * 1024**3, 'Disk alanı yetersiz')
    return changes


def deploy(u, changes, before, backup):
    changed = []
    pending = STATE / 'pending'
    switched = False
    for path, (original, _) in changes.items():
        (backup / ('test-' + path.name if path.parent == u.TEST else path.name)).write_bytes(original)
    try:
        for path, (original, new) in changes.items():
            require(path.read_bytes() == original, 'Dosya değişti: ' + path.name)
            replace(path, new)
            changed.append(path)
        # Render the actual two Compose files. Only the reviewed timer defaults may differ.
        after = u.config_for(TAG)
        u.validate(after, TAG)
        compare(before, after)
        u.build(NEW, TAG)
        require(u.candidate() == NEW and u.config_for(TAG) == after and u.healthy(OLD[:12]),
                'Derleme sırasında sunucu veya kaynak değişti')
        require(all(p.read_bytes() == v[1] for p, v in changes.items()), 'Dosyalar değişti')
        u.dc(OLD[:12], 'exec', '-T', 'backup', 'yedek', 'simdi')
        require(u.candidate() == NEW and u.config_for(TAG) == after, 'Yedek sırasında değişiklik oldu')
        u.write(pending, OLD[:12])
        u.dc(TAG, 'run', '--rm', '--no-deps', 'migrate')
        switched = True
        u.activate(TAG)
        require(u.preflight(TAG) == TAG and u.healthy(TAG), 'Yeni sürüm doğrulanamadı')
        u.write(STATE / 'previous', OLD[:12])
        u.write(STATE / 'current', NEW)
    except BaseException:
        for path in reversed(changed):
            replace(path, changes[path][0])
        if switched:
            u.activate(OLD[:12])
        if pending.exists() and u.healthy(OLD[:12]):
            pending.unlink()
        raise
    pending.unlink()
    (STATE / 'failed').rename(backup / 'failed')
    print('TEST_YAYINDA', TAG)


def main(mode):
    require(mode in ('check', 'apply') and os.geteuid() == 0, 'root ve check veya apply gerekli')
    os.umask(0o077)
    for name, digest in HASHES.items():
        require(hashlib.sha256((STATE / name).read_bytes()).hexdigest() == digest, 'Güncelleyici farklı')
    sys.path.insert(0, str(STATE))
    import update as u
    with (STATE / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        changes = plan(u)
        before = u.config_for(TAG)
        base = u.ROOT / 'deploy/docker-compose.yml'
        cmd, env = u.compose(TAG)
        with tempfile.NamedTemporaryFile(dir=base.parent, suffix='.yml') as tmp:
            tmp.write(changes[base][1])
            tmp.flush()
            cmd[cmd.index(str(base))] = tmp.name
            preview = json.loads(u.output(*cmd, 'config', '--format', 'json', env=env))
            u.validate(preview, TAG)
            compare(before, preview)
        if mode == 'check':
            print('TEST_ON_KONTROL_OK', OLD[:12], TAG, 'Yayın yapılmadı')
            return
        backup = Path(tempfile.mkdtemp(prefix='transition-' + TAG + '-', dir=STATE))
        print('Dosya yedeği', backup, flush=True)
        deploy(u, changes, before, backup)


if __name__ == '__main__':
    main(sys.argv[1])
