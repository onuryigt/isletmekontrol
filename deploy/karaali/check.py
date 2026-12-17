"""Read-only checks for the existing Hostinger test installation. Never print Compose secrets."""
import json
import os
import subprocess
from pathlib import Path

ROOT = Path('/opt/isletmekontrol')
TEST = Path('/opt/isletmekontrol-test')
DOMAIN = 'test.theroofoffice.com'
BASE = ROOT / 'deploy/docker-compose.yml'
EXTRA = TEST / 'docker-compose.test.yml'
CI = 'refs/heads/release/karaali-ci'
BRANCH = 'refs/heads/test/karaali-updates'


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def output(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs).strip()


def git(*args):
    return output('git', '-C', ROOT, *args, env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'})


def candidate():
    refs = {ref: sha for sha, ref in (row.split() for row in git('ls-remote', 'origin', BRANCH, CI).splitlines())}
    require(BRANCH in refs, 'Test dalı okunamadı')
    return refs[BRANCH] if refs[BRANCH] == refs.get(CI) else None


def compose(tag):
    return ['docker', 'compose', '--project-name', 'isletme', '--env-file', str(ROOT / 'deploy/.env'),
            '-f', str(BASE), '-f', str(EXTRA)], {**os.environ, 'IMAGE_TAG': tag}


def validate(config, tag):
    services = config['services']
    web = services['web']
    require(config['name'] == 'isletme', 'Proje farklı')
    require(web['environment'].get('APP_ENVIRONMENT') == 'test', 'Ortam test değil')
    require(services['api']['environment']['APP_URL'] == 'https://' + DOMAIN, 'API adresi farklı')
    ports = web['ports']
    require(len(ports) == 1 and ports[0].get('host_ip') == '127.0.0.1'
            and str(ports[0]['published']) == '8100' and int(ports[0]['target']) == 80, 'Port farklı')
    for name in ('web', 'api', 'migrate'):
        require(services[name]['image'] == f'isletme-{name}:{tag}', 'Sürüm etiketi farklı: ' + name)
        if name != 'web':
            require(not services[name].get('ports'), 'Dışarı açılan servis: ' + name)


def config_for(tag):
    cmd, env = compose(tag)
    return json.loads(output(*cmd, 'config', '--format', 'json', env=env))


def inspect_service(name):
    info = json.loads(output('docker', 'inspect', 'isletme-' + name + '-1'))[0]
    labels = info['Config']['Labels']
    require(labels['com.docker.compose.project.config_files'] == f'{BASE},{EXTRA}', 'Compose dosyaları farklı')
    require(labels['com.docker.compose.service'] == name and info['State']['Running'], 'Servis kapalı: ' + name)
    return info


def report():
    tag = 'check123'
    data = config_for(tag)
    for name in ('web', 'api', 'migrate', 'backup'):
        s = data['services'][name]
        build = s.get('build', {})
        print(name, 'etiket', s['image'].endswith(':' + tag), 'dockerfile',
              build.get('dockerfile'), 'hedef', build.get('target'), 'dizin', build.get('context'))
        print('volumes', [v.get('target') for v in s.get('volumes', [])])
        if name != 'migrate':
            live = inspect_service(name)
            env = dict(x.split('=', 1) for x in live['Config']['Env'] if '=' in x)
            changes = sorted(k for k, v in s.get('environment', {}).items() if env.get(k) != v)
            print('farklı ayar adları', changes)
    for script in ['turet-dockerfile.sh', 'turet-caddyfile.sh']:
        text = (TEST / script).read_text()
        print(script, 'uses', [k for k in ['api.Dockerfile', 'Caddyfile', 'demo', 'seed', 'COPY', 'sed'] if k in text])
    for name in ['api.Dockerfile', 'Caddyfile']:
        text = (TEST / name).read_text()
        print(name, 'uyarlama', [k for k in ['demo', 'seed', 'COPY', 'dist/main', 'APP_RELEASE'] if k in text])
        if name == 'api.Dockerfile':
            print('COPY kaynakları', [line.split()[1] for line in text.splitlines() if line.startswith('COPY ')])
    validate(data, tag)
    print('TEST_OK')


if __name__ == '__main__':
    report()
