"""Hostinger test only. Run from a pinned installation, never from a fetched checkout."""
import fcntl
import json
import os
import re
import shutil
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path
from check import (BRANCH, DOMAIN, ROOT, TEST, candidate, compose, config_for, git,
                   inspect_service, output, require, validate)

STATE = TEST / 'karaali-ci'
SERVICES = ('api', 'web', 'backup')
FILES = ('deploy/docker-compose.yml', 'deploy/Caddyfile', 'deploy/api.Dockerfile', 'deploy/web.Dockerfile')


def write(path, value):
    tmp = path.with_suffix('.new')
    tmp.write_text(value)
    tmp.replace(path)


def dc(tag, *args):
    command, env = compose(tag)
    sp.run(command + list(args), env=env, check=True)


def preflight(tag):
    data = config_for(tag)
    validate(data, tag)
    current = set()
    for name in SERVICES:
        live = inspect_service(name)
        svc = data['services'][name]
        require(svc['image'] == f'isletme-{name}:{tag}', 'Etiket farklı')
        env = dict(s.split('=', 1) for s in live['Config']['Env'] if '=' in s)
        require(all(k == 'APP_RELEASE' or env.get(k) == v for k, v in svc['environment'].items()),
                'Çalışan ayarlar farklı: ' + name)
        if name != 'backup':
            old = env.get('APP_RELEASE', '')
            require(re.fullmatch('latest|[0-9a-f]{12}', old), 'Bilinmeyen önceki sürüm')
            current.add(old)
            image = output('docker', 'image', 'inspect', '-f', '{{.Id}}', f'isletme-{name}:{old}')
            require(live['Image'] == image, 'Önceki imaj farklı: ' + name)
    require(len(current) == 1, 'API ve web sürümü farklı')
    inspect_service('postgres')
    return current.pop()


def healthy(tag):
    for origin in ['http://127.0.0.1:8100', 'https://' + DOMAIN]:
        def read(path):
            return output('curl', '-fsS', '--max-time', '8', '-H', 'Host: ' + DOMAIN,
                          '-H', 'Cache-Control: no-cache', origin + path)
        if json.loads(read('/api/health/ready')).get('database') != 'ok':
            return False
        config = read('/runtime-config.js')
        if f'__APP_RELEASE__="{tag}"' not in config or '__APP_ENV__="test"' not in config:
            return False
    return True


def activate(tag):
    dc(tag, 'up', '-d', '--no-build', '--no-deps', 'api', 'web')
    for _ in range(40):
        try:
            if healthy(tag):
                return
        except (sp.CalledProcessError, ValueError):
            pass
        time.sleep(3)
    raise RuntimeError('Sürüm veya sağlık doğrulanamadı')


def build(sha, tag):
    require(shutil.disk_usage(TEST).free > 4 * 1024**3, 'Derleme için boş alan yetersiz')
    with tempfile.TemporaryDirectory(dir=STATE) as tmp:
        src = Path(tmp) / 'source'
        src.mkdir()
        archive = Path(tmp) / 'src.tar'
        git('archive', '-o', archive, sha)
        sp.run(['tar', '-xf', archive, '-C', src], check=True)
        for filename in FILES:
            require((ROOT / filename).read_bytes() == (src / filename).read_bytes(),
                    'Dağıtım dosyası değişti. Elle inceleyin: ' + filename)
        for name, target in [('migrate', 'migrate'), ('api', 'runtime'), ('web', None)]:
            dockerfile = 'deploy/api.Dockerfile' if target else 'deploy/web.Dockerfile'
            cmd = ['docker', 'build', '-t', f'isletme-{name}:{tag}', '-f', dockerfile]
            if target:
                cmd.extend(['--target', target])
            sp.run(cmd + ['.'], cwd=src, check=True)


def release(sha, old):
    tag = sha[:12]
    require(healthy(old), 'Mevcut sürüm sağlıklı değil')
    build(sha, tag)
    require(candidate() == sha and preflight(tag) == old, 'Kaynak veya sunucu değişti')
    dc(old, 'exec', '-T', 'backup', 'yedek', 'simdi')
    require(candidate() == sha, 'Daha yeni sürüm mevcut')
    write(STATE / 'pending', old)
    try:
        dc(tag, 'run', '--rm', '--no-deps', 'migrate')
        activate(tag)
    except Exception:
        print('Yayın başarısız. Önceki uygulama imajlarına dönülüyor.', flush=True)
        activate(old)
        (STATE / 'pending').unlink()
        raise
    write(STATE / 'previous', old)
    write(STATE / 'current', sha)
    (STATE / 'pending').unlink()
    print('TEST_YAYINDA', sha, flush=True)


def main(mode):
    os.umask(0o077)
    with (STATE / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(mode in ('check', 'poll'), 'check veya poll bekleniyor')
        require(not (STATE / 'pending').exists(), 'Yarım kalan işlem var. Önce pending kaydını inceleyin.')
        sha = candidate()
        if mode == 'check':
            old = preflight('check123')
            require(healthy(old), 'Kontrol başarısız')
            git('merge-base', '--is-ancestor', 'HEAD', 'FETCH_HEAD')
            for filename in FILES:
                require(git('hash-object', ROOT / filename) == git('rev-parse', 'FETCH_HEAD:' + filename),
                        'Sunucudaki dosya farklı: ' + filename)
            print('SUNUCU_OK', old, sha or 'CI bekleniyor')
            return
        if not sha:
            print('CI bekleniyor')
            return
        require(re.fullmatch('[a-f0-9]{40}', sha), 'Commit geçersiz')
        failed = STATE / 'failed'
        require(not failed.exists() or failed.read_text() != sha, 'Başarısız sürüm tekrar denenmedi')
        git('fetch', '--quiet', 'origin', BRANCH)
        require(git('rev-parse', 'FETCH_HEAD') == sha, 'Dal değişti')
        old = preflight(sha[:12])
        if old == sha[:12]:
            require(healthy(old), 'Çalışan sürüm kontrol edilemedi')
            return
        base = (STATE / 'current').read_text() if (STATE / 'current').exists() else git('rev-parse', 'HEAD')
        git('merge-base', '--is-ancestor', base, sha)
        try:
            release(sha, old)
        except Exception:
            write(failed, sha)
            raise


if __name__ == '__main__':
    main(sys.argv[1])
