"""End-to-end runs of release.py, install.sh and sunucu_dosyalari.py on a disposable root.

Real: Git (local origin), Compose rendering, Caddy validation if CADDY names a binary.
Fake: the Docker daemon, curl, systemctl, hostname (sahte/). Needs the history up to PR 212."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import tempfile
import unittest

import release as r
import sunucu_dosyalari as d

HERE = Path(__file__).resolve().parent
LIVE = '1c2601e0b64f887f799e4eab9cd9f0b165f1a2fe'
PR156 = 'de9c4284fff82e5c662d4392c89f0f18d370b30b'
PR212 = '4dea534fa6eaea56a4f4cc54c3997caf53a13508'
TOOL1 = '039f2a9a'
CADDY = os.environ.get('CADDY') or shutil.which('caddy')
KASA_YML = """name: kasa
services:
  migrate: {image: "kasa-migrate:${IMAGE_TAG:-latest}"}
  api: {image: "kasa-api:${IMAGE_TAG:-latest}"}
  backup: {image: "kasa-backup:${IMAGE_TAG:-latest}"}
  web:
    image: kasa-web:${IMAGE_TAG:-latest}
    ports: !override ["127.0.0.1:8110:80"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile:ro"]
"""
TEST_YML = """services:
  web:
    ports: !override ["127.0.0.1:8100:80"]
    volumes: ["../../isletmekontrol-test/Caddyfile:/etc/caddy/Caddyfile:ro"]
"""


def show(ref, path):
    return sp.check_output(['git', '-C', HERE, 'show', f'{ref}:{path}'])


def have(sha):
    return sp.run(['git', '-C', HERE, 'cat-file', '-e', sha], stderr=sp.DEVNULL).returncode == 0


def local_caddy(ref, address=b':80'):
    return show(ref, 'deploy/Caddyfile').replace(b'{$SITE_ADDRESS} {$STAFF_SITE_ADDRESS} {', address + b' {')


def adapted(raw):
    out = sp.run([CADDY, 'adapt', '--config', '-', '--adapter', 'caddyfile'], input=raw, stdout=sp.PIPE,
                 stderr=sp.DEVNULL, check=True, env={**os.environ, 'ACME_EMAIL': 'a@b.example', 'SITE_ADDRESS': 'http://a.example',
                 'STAFF_SITE_ADDRESS': 'http://b.example', 'EXTRA_SITE_ADDRESSES': 'http://c.example http://d.example',
                 'TRUSTED_PROXY_ADDRESSES': '172.18.0.1/32'}).stdout
    return json.loads(out)


@unittest.skipUnless(have(PR212) and have(PR156), 'PR 156 ve 212 kayıtları bu kopyada yok')
class Edits(unittest.TestCase):
    def test_contract_is_the_reviewed_one(self):
        for ref, table in [(r.FIRST, r.OLD_CONTRACT), (LIVE, r.OLD_CONTRACT), (PR212, r.NEW_CONTRACT)]:
            self.assertEqual({p: sp.check_output(['git', '-C', HERE, 'rev-parse', f'{ref}:{p}'], text=True).strip()
                              for p in table}, table)

    def test_compose_adds_three_lines(self):
        for ref in (r.BASE, LIVE):
            old = show(ref, 'deploy/docker-compose.yml')
            new = d.compose_edit(old)
            added = [x for x in new.decode().splitlines() if x not in old.decode().splitlines()]
            self.assertEqual(len(new.splitlines()) - len(old.splitlines()), 3)
            self.assertEqual([x.split(':')[0].strip() for x in added],
                             ['EXTRA_SITE_ADDRESSES', 'TRUSTED_PROXY_ADDRESSES'])
            self.assertEqual(d.compose_edit(new), new)
        with self.assertRaises(r.Stop):
            d.compose_edit(old.replace(b'      SITE_ADDRESS: ', b'      - SITE_ADDRESS='))

    @unittest.skipUnless(CADDY, 'caddy yok')
    def test_caddy_equals_reviewed_file(self):
        """Editing the present file gives the same running configuration as the reviewed file."""
        self.assertEqual(adapted(d.caddy_edit(show(LIVE, 'deploy/Caddyfile'))),
                         adapted(show(PR212, 'deploy/Caddyfile')))

    def test_caddy_keeps_local_rules(self):
        base = r.web_config(local_caddy(r.BASE)).replace(b'\tencode zstd gzip', b'\tencode zstd gzip\n\theader X-Yerel "1"')
        new = d.caddy_edit(base)
        self.assertIn(b'\n:80 {', new)
        self.assertIn(b'X-Yerel "1"', new)
        self.assertEqual(d.caddy_edit(new), new)
        named = r.web_config(local_caddy(r.BASE, b'http://{$SITE_ADDRESS} http://{$STAFF_SITE_ADDRESS}'))
        self.assertIn(b'http://{$STAFF_SITE_ADDRESS} {$EXTRA_SITE_ADDRESSES} {', d.caddy_edit(named))
        bare = base.replace(b'{\n\temail {$ACME_EMAIL}\n}\n', b'')
        self.assertEqual(d.caddy_edit(bare).count(b'trusted_proxies_strict'), 1)
        for old, bad in [(b'\temail {$ACME_EMAIL}', b'\tservers {\n\t\ttimeouts {\n\t\t}\n\t}'),
                         (b'reverse_proxy api:3000 {', b'reverse_proxy other:3000 {'),
                         (b'header_up X-Request-Id {http.request.uuid}', b'header_up X-Forwarded-For {remote_host}'),
                         (b'@fresh path', b'@fresh path /x'), (b'Sitemap: https://{$SITE_ADDRESS}', b'Sitemap: https://x')]:
            with self.assertRaises(r.Stop):
                d.caddy_edit(base.replace(old, bad))


class World:
    """A fake server: live and test projects at LIVE, tool 039f2a9a installed."""

    def __init__(self, path, address=b':80'):
        self.root = path
        self.repo, self.kasa = path / 'opt/isletmekontrol', path / 'opt/kasa-canli/deploy'
        self.test, self.state = path / 'opt/isletmekontrol-test', path / 'var/lib/kasa-release'
        for p in (self.kasa, self.test / 'pos-ci', self.state, path / 'etc/systemd/system'):
            p.mkdir(parents=True)
        shutil.copytree(HERE / 'sahte', path / 'bin')
        source = sp.check_output(['git', '-C', HERE, 'rev-parse', '--show-toplevel'], text=True).strip()
        sp.run(['git', 'clone', '-q', '--shared', '--no-checkout', source, self.repo], check=True)
        self.git('init', '-q', '--bare', path / 'origin.git')
        (path / 'origin.git/objects/info/alternates').write_text(str(self.repo / '.git/objects') + '\n')
        self.git('remote', 'set-url', 'origin', path / 'origin.git')
        self.git('checkout', '-q', LIVE, '--', 'deploy')
        self.tools = [self.tool({'release.py': show(TOOL1, 'deploy/kasa-release/release.py').decode()}),
                      self.tool({f: (HERE / f).read_text() for f in ('release.py', 'sunucu_dosyalari.py')})]
        (self.state / 'release.py').write_bytes(self.blob(self.tools[0], 'release.py'))
        (self.state / 'installed').write_text(self.tools[0] + '\n')
        (self.state / 'current').write_text(LIVE)
        (self.test / 'pos-ci/current').write_text(LIVE)
        secrets = 'POSTGRES_PASSWORD=gizli1\nAPP_DB_PASSWORD=gizli2\nACME_EMAIL=a@example.org\n'
        (self.kasa / '.env').write_text(secrets + 'SITE_ADDRESS=kasa.justgida.com\nPOSTGRES_DB=kasa\n'
                                        f'STAFF_SITE_ADDRESS=crm.justgida.com\nIMAGE_TAG={LIVE[:12]}\n')
        (self.repo / 'deploy/.env').write_text(secrets + 'SITE_ADDRESS=test.theroofoffice.com\nAPP_ENVIRONMENT=test\n')
        for p in (self.kasa, self.repo / 'deploy'):
            (p / 'api.env').write_text('JWT_SECRET=gizli3\n')
        (self.kasa / 'docker-compose.yml').write_bytes(b'# yerel not\n' + show(r.BASE, 'deploy/docker-compose.yml'))
        (self.kasa / 'kasa.yml').write_text(KASA_YML)
        (self.kasa / 'Caddyfile').write_bytes(r.web_config(local_caddy(r.BASE, address)))
        (self.test / 'docker-compose.test.yml').write_text(TEST_YML)
        (self.test / 'Caddyfile').write_bytes(local_caddy(LIVE))
        s = dict(images={}, containers={}, calls=[], gateway='172.19.0.1', remote_ip='172.19.0.1',
                 server_ip='198.51.100.9', nginx='append', caddy_bin=CADDY)
        for project in ('kasa', 'isletme'):
            base, extra = ((self.kasa / 'docker-compose.yml', self.kasa / 'kasa.yml') if project == 'kasa' else
                           (self.repo / 'deploy/docker-compose.yml', self.test / 'docker-compose.test.yml'))
            cfg = json.loads(sp.check_output(['docker', 'compose', '--project-name', project, '--env-file',
                             base.parent / '.env', '-f', base, '-f', extra, 'config', '--format', 'json'],
                             env={**os.environ, 'IMAGE_TAG': LIVE[:12]}))
            for name in ('postgres', 'backup', 'web', 'api', 'migrate'):
                image = cfg['services'][name]['image']
                s['images'][image] = f'sha-{name}-{LIVE[:12]}'
                s['containers'][f'{project}-{name}-1'] = dict(
                    project=project, service=name, image=image, files=f'{base},{extra}', logs=[],
                    env=cfg['services'][name]['environment'])
            web = s['containers'][project + '-web-1']
            web['mount'] = str((self.kasa if project == 'kasa' else self.test) / 'Caddyfile')
            web['caddy'] = Path(web['mount']).read_text()
        self.save(s)
        self.refs(LIVE)

    def git(self, *args, **kw):
        return sp.check_output(['git', '-C', self.repo, *args], text=True, stderr=sp.DEVNULL, **kw).strip()

    def blob(self, sha, name):
        return sp.check_output(['git', '-C', self.repo, 'show', f'{sha}:deploy/kasa-release/{name}'])

    def local(self, text):
        for path in ('/opt/', '/var/lib/kasa-release', '/etc/systemd/system'):
            text = re.sub(r'(?<![\w/])' + path, str(self.root) + path, text)
        return text.replace("'PATH': '", f"'PATH': '{self.root}/bin:").replace('time.sleep(', 'time.sleep(0 * ')

    def commit(self, parent, files):
        env = {**os.environ, 'GIT_INDEX_FILE': str(self.root / 'index')}
        for who in ('AUTHOR', 'COMMITTER'):
            env |= {f'GIT_{who}_NAME': 'Deneme', f'GIT_{who}_EMAIL': 'deneme@example.org'}
        self.git('read-tree', parent, env=env)
        for path, text in files.items():
            (self.root / 'tmp').write_text(text)
            blob = self.git('hash-object', '-w', self.root / 'tmp')
            self.git('update-index', '--add', '--cacheinfo', f'100644,{blob},{path}', env=env)
        return self.git('commit-tree', self.git('write-tree', env=env), '-p', parent, '-m', 'deneme', env=env)

    def tool(self, files):
        return self.commit(LIVE, {'deploy/kasa-release/' + k: self.local(v) for k, v in files.items()})

    def refs(self, sha, approve=True, tag=False):
        names = r.REFS if approve else r.REFS[:2]
        for ref in names + (['refs/tags/kasa-db-' + sha[:12]] if tag else []):
            self.git('--git-dir', self.root / 'origin.git', 'update-ref', ref, sha)

    def load(self):
        return json.loads((self.root / 'state.json').read_text())

    def save(self, s):
        (self.root / 'state.json').write_text(json.dumps(s))

    def set(self, **kw):
        self.save({**self.load(), **kw})

    def on_test(self, sha):
        """What pos-test leaves behind after it has published sha on the test site."""
        s = self.load()
        for name in r.SERVICES:
            s['images'][f'isletme-{name}:{sha[:12]}'] = f'sha-{name}-{sha[:12]}'
        for name in ('api', 'web'):
            s['containers'][f'isletme-{name}-1']['image'] = f'isletme-{name}:{sha[:12]}'
            s['containers'][f'isletme-{name}-1']['env']['APP_RELEASE'] = sha[:12]
        self.save(s)

    def py(self, name, *args):
        tools = self.root / 'araclar'
        tools.mkdir(exist_ok=True)
        for f in ('release.py', 'sunucu_dosyalari.py'):
            (tools / f).write_bytes(self.blob(self.tools[1], f))
        path = self.state / 'release.py' if name == 'release' else tools / 'sunucu_dosyalari.py'
        return self.sh('python3', '-IB', path, *args)

    def installer(self, *args):
        (self.root / 'install.sh').write_text(self.local((HERE / 'install.sh').read_text()))
        return self.sh('bash', self.root / 'install.sh', *args)

    def sh(self, *args):
        out = sp.run(args, stdout=sp.PIPE, stderr=sp.STDOUT, text=True, timeout=240,
                     env={**os.environ, 'PATH': f"{self.root}/bin:{os.environ['PATH']}"})
        assert 'gizli' not in out.stdout, 'Çıktıda sır var'
        self.out = out.stdout
        return out.returncode

    def files(self):
        return {p: p.read_bytes() for p in (*self.kasa.iterdir(), *self.test.glob('*'), *self.repo.glob('deploy/*'))
                if p.is_file()}

    def everything(self):
        return {p: p.read_bytes() for top in ('opt/kasa-canli', 'opt/isletmekontrol-test', 'opt/isletmekontrol/deploy',
                'var', 'etc') for p in (self.root / top).rglob('*') if p.is_file()}

    def web(self, project='kasa'):
        return self.load()['containers'][project + '-web-1']


@unittest.skipUnless(have(PR212) and have(PR156) and have(TOOL1), 'PR 156 ve 212 kayıtları bu kopyada yok')
class Server(unittest.TestCase):
    def setUp(self):
        self.new()

    def new(self, **kw):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.w = World(Path(tmp.name), **kw)
        return self.w

    def ok(self, code):
        self.assertEqual(code, 0, self.w.out)

    def refused(self, code, text):
        self.assertNotEqual(code, 0, self.w.out)
        self.assertIn(text, self.w.out)

    def ready(self, sha=PR212, tag=True, **kw):
        """Everything the owner does before the approval."""
        w = self.w
        self.ok(w.py('server', 'kasa', 'apply'))
        w.on_test(sha)
        w.refs(sha, approve=False)
        self.ok(w.installer(w.tools[1], 'install'))
        w.refs(sha, tag=tag)

    # --- the present tool and the reason for this branch
    def test_old_tool_refuses(self):
        self.w.on_test(PR212)
        self.w.refs(PR212, tag=True)
        self.refused(self.w.py('release', 'poll'), 'Kurulum sözleşmesi değişmiş')

    # --- server files
    def test_check_changes_nothing(self):
        for target in ('test', 'kasa'):
            before = self.w.everything()
            self.ok(self.w.py('server', target))
            self.assertIn('KONTROL_OK', self.w.out)
            self.assertEqual(before, self.w.everything())
            self.assertFalse([x for x in self.w.load()['calls'] if ' up ' in x or x.startswith('tag')])

    def test_apply_twice_and_undo(self):
        for target, project in (('kasa', 'kasa'), ('test', 'isletme')):
            with self.subTest(target):
                original = self.w.files()
                self.ok(self.w.py('server', target, 'apply'))
                web = self.w.web(project)
                self.assertEqual(web['env']['TRUSTED_PROXY_ADDRESSES'], '172.19.0.1/32')
                self.assertEqual(web['env']['EXTRA_SITE_ADDRESSES'], '')
                self.assertEqual(web['image'], f'{project}-web:{LIVE[:12]}')
                once = self.w.files()
                self.assertNotEqual(once, original)
                self.ok(self.w.py('server', target, 'apply'))
                self.assertIn('ZATEN', self.w.out)
                self.assertEqual(self.w.files(), once)
                self.ok(self.w.py('server', target, 'undo'))
                self.assertEqual(self.w.files(), original)
                self.assertNotIn('TRUSTED_PROXY_ADDRESSES', self.w.web(project)['env'])
                self.refused(self.w.py('server', target, 'undo'), 'Geri alınacak değişiklik yok')
                self.assertFalse((self.w.state / 'pending').exists())

    def test_named_listener_gets_names(self):
        w = self.new(address=b'http://{$SITE_ADDRESS} http://{$STAFF_SITE_ADDRESS}')
        self.ok(w.py('server', 'kasa', 'apply'))
        self.assertEqual(w.web()['env']['EXTRA_SITE_ADDRESSES'].split(), d.NAMES)

    def test_test_site_gets_reviewed_files_and_failed_is_cleared(self):
        w = self.w
        (w.test / 'pos-ci/failed').write_text(PR212)
        self.ok(w.py('server', 'test', 'apply'))
        for name in ('docker-compose.yml', 'Caddyfile'):
            self.assertEqual((w.repo / 'deploy' / name).read_bytes(), show(PR212, 'deploy/' + name))
        self.assertFalse((w.test / 'pos-ci/failed').exists())
        # The updater's own two conditions for the next release.
        self.assertIn('EXTRA_SITE_ADDRESSES', w.web('isletme')['env'])
        self.assertEqual((w.repo / 'deploy/web.Dockerfile').read_bytes(), show(PR212, 'deploy/web.Dockerfile'))

    def test_updater_of_the_test_site(self):
        """The installed pos-test updater refuses before the change and publishes after it."""
        w = self.w
        for name in ('check.py', 'update.py'):
            text = show(LIVE, 'deploy/pos-test/' + name).decode()
            (w.test / 'pos-ci' / name).write_text(w.local(text))
        poll = ('python3', '-B', w.test / 'pos-ci/update.py', 'poll')
        w.refs(PR212, approve=False)
        self.refused(w.sh(*poll), 'Dağıtım dosyası değişti')
        self.assertEqual((w.test / 'pos-ci/failed').read_text(), PR212)
        self.ok(w.py('server', 'test', 'apply'))
        self.ok(w.sh(*poll))
        self.assertIn('TEST_YAYINDA ' + PR212, w.out)
        self.assertEqual(w.web('isletme')['image'], 'isletme-web:' + PR212[:12])
        # CI has not moved its branch: the timer succeeds and does nothing, as seen today.
        w.git('--git-dir', w.root / 'origin.git', 'update-ref', r.REFS[0], w.commit(PR212, {'x': 'x'}))
        self.ok(w.sh(*poll))
        self.assertIn('CI bekleniyor', w.out)

    def test_unsafe_nginx_header(self):
        w = self.w
        w.set(nginx='pass')
        before = w.everything()
        self.refused(w.py('server', 'kasa', 'apply'), 'proxy_add_x_forwarded_for')
        self.assertEqual(before.keys() | {w.state / 'lock'}, w.everything().keys())
        self.ok(w.py('server', 'kasa', 'apply', '--vekil-bos'))
        self.assertEqual(w.web()['env']['TRUSTED_PROXY_ADDRESSES'], '')

    def test_refuses_unexpected(self):
        w = self.w
        cases = [(w.kasa / 'kasa.yml', b'127.0.0.1:8110', b'127.0.0.1:8111', 'farklı'),
                 (w.kasa / 'Caddyfile', b'reverse_proxy api:3000 {', b'reverse_proxy api:3001 {', 'Caddy API'),
                 (w.kasa / '.env', b'IMAGE_TAG', b'TRUSTED_PROXY_ADDRESSES=1\nTRUSTED_PROXY_ADDRESSES=2\nIMAGE_TAG', 'Birden')]
        for path, old, new, text in cases:
            raw = path.read_bytes()
            path.write_bytes(raw.replace(old, new))
            broken = w.files()
            self.refused(w.py('server', 'kasa', 'apply'), text)
            self.assertEqual(w.files(), broken)
            path.write_bytes(raw)
        w.set(remote_ip='172.19.0.7')
        self.refused(w.py('server', 'kasa', 'apply'), 'ağ geçidi değil')
        (w.repo / 'deploy/web.Dockerfile').write_text('başka')
        self.refused(w.py('server', 'test', 'apply'), 'bilinen sürümle eşleşmiyor')

    def test_failed_health_is_undone(self):
        for target, project in (('kasa', 'kasa'), ('test', 'isletme')):
            original = self.w.files()
            self.w.set(bad_caddy='trusted_proxies_strict')
            self.refused(self.w.py('server', target, 'apply'), 'GERİ ALINDI')
            self.assertEqual(self.w.files(), original)
            self.assertNotIn('trusted_proxies', self.w.web(project)['caddy'])
            self.assertFalse((self.w.state / 'pending').exists())
            self.assertFalse((self.w.state / d.RECORD).exists())

    def test_interrupted_change(self):
        for step in ('up-before', 'up-after'):
            with self.subTest(step):
                original = self.w.files()
                self.w.set(kill=step)
                self.assertEqual(self.w.py('server', 'kasa', 'apply'), -9)
                self.assertNotEqual(self.w.files(), original)
                self.refused(self.w.py('server', 'kasa', 'apply'), 'Yarım kalan')
                self.refused(self.w.py('release', 'poll'), 'Yarım kalan')
                self.refused(self.w.installer(self.w.tools[1], 'install'), 'yarım kalan')
                self.ok(self.w.py('server', 'kasa', 'undo'))
                self.assertEqual(self.w.files(), original)
                self.assertFalse((self.w.state / 'pending').exists())

    def test_file_changed_by_someone_else_is_kept(self):
        """An edit made while apply is working must survive, and the site must not restart."""
        w = self.w
        w.set(edit=[str(w.kasa / 'Caddyfile'), '# baska elden\n'])
        self.refused(w.py('server', 'kasa', 'apply'), 'Dosya bu sırada değişti')
        self.assertTrue((w.kasa / 'Caddyfile').read_text().endswith('# baska elden\n'))
        self.assertFalse([x for x in w.load()['calls'] if ' up ' in x or 'force-recreate' in x])
        self.assertFalse((w.state / 'pending').exists())

    def test_killed_at_the_last_step_can_be_undone(self):
        w = self.w
        original = w.files()
        name = 'sunucu_dosyalari.py'
        text = w.blob(w.tools[1], name).decode()
        end = "    pending.unlink()\n\n\ndef untag"
        self.assertEqual(text.count(end), 1)
        for at in ('    os.kill(os.getpid(), 9)\n' + end, end.replace('\n\n\n', '\n    os.kill(os.getpid(), 9)\n\n\n')):
            tool, w.tools[1] = w.tools[1], w.commit(w.tools[1], {'deploy/kasa-release/' + name: text.replace(end, at)})
            self.assertEqual(w.py('server', 'kasa', 'apply'), -9)
            w.tools[1] = tool
            self.assertNotEqual(w.files(), original)
            self.ok(w.py('server', 'kasa', 'undo'))
            self.assertEqual(w.files(), original)

    def test_failed_undo_after_failed_change_says_what_to_do(self):
        w = self.w
        w.set(fail='up-after')
        self.refused(w.py('server', 'kasa', 'apply'), 'kasa undo')
        self.assertTrue((w.state / 'pending').exists())
        self.refused(w.py('release', 'poll'), 'Yarım kalan')
        w.set(fail=None)
        self.ok(w.py('server', 'kasa', 'undo'))
        self.assertNotIn('trusted_proxies', w.web()['caddy'])

    def test_main_address_is_a_later_step(self):
        w = self.new(address=b'http://{$SITE_ADDRESS} http://{$STAFF_SITE_ADDRESS}')
        self.ok(w.py('server', 'kasa', 'apply'))
        self.assertNotIn('http://roofpos.com', w.web()['env']['EXTRA_SITE_ADDRESSES'].split())
        original = w.files()
        self.ok(w.py('server', 'kasa', 'apply', '--ana-adres'))
        self.assertEqual(w.web()['env']['EXTRA_SITE_ADDRESSES'].split(), [*d.NAMES, 'http://roofpos.com'])
        self.assertEqual({p for p, v in w.files().items() if original[p] != v}, {w.kasa / '.env'})
        self.ok(w.py('server', 'kasa', 'apply'))  # Without the option nothing is taken away.
        self.assertIn('ZATEN', w.out)
        self.refused(w.py('server', 'test', 'apply', '--ana-adres'), 'yalnız kasa')

    # --- upgrade of the controller
    def test_upgrade_and_undo(self):
        w = self.w
        old, new = w.tools
        w.on_test(PR212)
        w.refs(PR212, approve=False)
        self.refused(w.installer(new, 'install'), 'sunucu_dosyalari.py')
        self.assertEqual((w.state / 'release.py').read_bytes(), w.blob(old, 'release.py'))
        self.assertEqual((w.state / 'installed').read_text().strip(), old)
        self.ok(w.py('server', 'kasa', 'apply'))
        before = w.everything()
        self.ok(w.installer(new))
        self.assertEqual(w.everything(), before)
        (w.state / 'pending').write_text('before-x')
        for mode in ('check', 'install', 'undo'):
            self.refused(w.installer(new, mode), 'yarım kalan')
        (w.state / 'pending').unlink()
        self.ok(w.installer(new, 'install'))
        self.ok(w.installer(new, 'install'))  # Repeating keeps the way back.
        self.assertEqual((w.state / 'release.py').read_bytes(), w.blob(new, 'release.py'))
        self.assertEqual((w.state / 'installed').read_text().strip(), new)
        self.assertFalse(list(w.state.glob('*.new')) + list(w.state.glob('check.*')))
        self.refused(w.installer(old, 'undo'), 'kurulu commit farklı')
        self.ok(w.installer(new, 'undo'))
        self.assertEqual((w.state / 'release.py').read_bytes(), w.blob(old, 'release.py'))
        self.assertEqual((w.state / 'installed').read_text().strip(), old)
        self.refused(w.installer(new, 'undo'), 'önceki araç kaydı yok')
        self.assertEqual(w.web()['image'], 'kasa-web:' + LIVE[:12])

    def test_upgrade_stops_on_edited_tool_and_resumes_half_done(self):
        w = self.w
        old, new = w.tools
        self.ok(w.py('server', 'kasa', 'apply'))
        w.on_test(PR212)
        w.refs(PR212, approve=False)
        (w.state / 'release.py').write_text('elle değişmiş')
        self.refused(w.installer(new, 'install'), 'eşleşmiyor')
        (w.state / 'release.py').write_bytes(w.blob(new, 'release.py'))  # Stopped between the two renames.
        self.ok(w.installer(new, 'install'))
        self.ok(w.installer(new, 'undo'))
        self.assertEqual((w.state / 'release.py').read_bytes(), w.blob(old, 'release.py'))

    # --- releases
    def test_release_code_only_and_rollback(self):
        w = self.w
        self.ready()
        self.ok(w.py('release', 'poll'))
        self.assertIn('KASA_YAYINDA ' + PR212[:12], w.out)
        self.assertEqual(w.web()['image'], 'kasa-web:' + PR212[:12])
        self.assertEqual(w.web()['env']['TRUSTED_PROXY_ADDRESSES'], '172.19.0.1/32')
        self.ok(w.py('release', 'poll'))
        self.assertEqual(w.out, '')
        code = w.commit(PR212, {'yalniz-kod.txt': 'x'})
        w.on_test(code)
        w.refs(code)
        self.ok(w.py('release', 'poll'))  # No database tag is needed without a migration.
        self.assertEqual(w.web()['image'], 'kasa-web:' + code[:12])
        self.ok(w.py('release', 'rollback'))
        self.assertEqual(w.web()['image'], 'kasa-web:' + PR212[:12])

    def test_documented_order_from_start_to_end(self):
        w = self.w
        original = w.files()
        for name in ('check.py', 'update.py'):
            (w.test / 'pos-ci' / name).write_text(w.local(show(LIVE, 'deploy/pos-test/' + name).decode()))
        self.ok(w.py('server', 'test'))
        self.ok(w.py('server', 'kasa'))
        self.ok(w.py('server', 'test', 'apply'))
        w.refs(PR212, approve=False)
        self.ok(w.sh('python3', '-B', w.test / 'pos-ci/update.py', 'poll'))
        self.assertIn('TEST_YAYINDA ' + PR212, w.out)
        self.assertEqual(w.web()['image'], 'kasa-web:' + LIVE[:12])
        self.refused(w.installer(w.tools[1]), 'sunucu_dosyalari.py')  # The till's files come first.
        self.ok(w.py('server', 'kasa', 'apply'))
        self.ok(w.installer(w.tools[1]))
        self.ok(w.installer(w.tools[1], 'install'))
        self.ok(w.py('release', 'poll'))  # Nothing goes live without the approval.
        self.assertEqual(w.web()['image'], 'kasa-web:' + LIVE[:12])
        w.refs(PR212, tag=True)
        self.ok(w.py('release', 'poll'))
        self.assertEqual(w.web()['image'], 'kasa-web:' + PR212[:12])
        # The whole way back.
        self.ok(w.py('release', 'rollback'))
        self.ok(w.installer(w.tools[1], 'undo'))
        self.ok(w.py('server', 'kasa', 'undo'))
        self.assertEqual({p: v for p, v in w.files().items() if p.parent == w.kasa},
                         {p: v for p, v in original.items() if p.parent == w.kasa})
        self.assertEqual(w.web()['image'], 'kasa-web:' + LIVE[:12])

    def test_rollback_that_fails_blocks_the_rest(self):
        w = self.w
        self.ready()
        before = w.files()
        w.set(down_after_up=['kasa.justgida.com'])  # Lost for the old version too.
        self.assertNotEqual(w.py('release', 'poll'), 0)
        self.assertNotIn('APP_ROLLBACK_OK', w.out)
        self.assertNotIn('KASA_YAYINDA', w.out)
        self.assertEqual(w.files(), before)  # Old files and old tag are back in place.
        self.assertTrue((w.state / 'pending').exists())
        w.set(down_after_up=None, down=[])
        for args in (('release', 'poll'), ('release', 'retry'), ('release', 'rollback'), ('server', 'kasa', 'apply')):
            self.refused(w.py(*args), 'Yarım kalan')

    def test_rollback_to_release_before_the_change(self):
        w = self.w
        self.ready()
        self.ok(w.py('release', 'poll'))
        self.ok(w.py('release', 'rollback'))
        self.assertEqual(w.web()['image'], 'kasa-web:' + LIVE[:12])
        self.assertEqual((w.state / 'current').read_text(), LIVE)
        self.assertTrue((w.state / 'paused').exists())
        # Then the server files as well, which keeps the running tag.
        self.ok(w.py('server', 'kasa', 'undo'))
        self.assertNotIn('trusted_proxies', w.web()['caddy'])
        self.assertIn(b'IMAGE_TAG=' + LIVE[:12].encode(), (w.kasa / '.env').read_bytes())

    def test_rollback_with_old_caddyfile_and_env(self):
        """A snapshot taken before the server change: old image, Caddyfile and .env, new compose."""
        w = self.w
        snap = w.state / f'before-{PR212[:12]}-eski'
        snap.mkdir()
        for name in ('.env', 'Caddyfile'):
            shutil.copy(w.kasa / name, snap / name)
        (snap / 'previous').write_text(LIVE[:12])
        self.ready()
        self.ok(w.py('release', 'poll'))
        (w.state / 'previous').write_text(snap.name)
        self.ok(w.py('release', 'rollback'))
        self.assertNotIn('trusted_proxies', w.web()['caddy'])
        self.assertEqual(w.web()['env']['TRUSTED_PROXY_ADDRESSES'], '')
        self.ok(w.py('server', 'kasa', 'apply'))
        self.assertEqual(w.web()['env']['TRUSTED_PROXY_ADDRESSES'], '172.19.0.1/32')

    def test_undo_after_release_keeps_the_new_tag(self):
        w = self.w
        self.ready()
        self.ok(w.py('release', 'poll'))
        self.ok(w.py('server', 'kasa', 'undo'))
        self.assertEqual(w.web()['image'], 'kasa-web:' + PR212[:12])
        self.assertIn(b'IMAGE_TAG=' + PR212[:12].encode(), (w.kasa / '.env').read_bytes())

    def test_old_contract_release_still_passes(self):
        w = self.w
        code = w.commit(LIVE, {'yalniz-kod.txt': 'x'})
        w.on_test(code)
        w.refs(code, approve=False)
        self.ok(w.installer(w.tools[1], 'install'))
        w.refs(code)
        self.ok(w.py('release', 'poll'))
        self.assertEqual(w.web()['image'], 'kasa-web:' + code[:12])

    def test_contract_mismatch(self):
        w = self.w
        self.ready()
        for sha in (PR156, w.commit(PR212, {'deploy/web.Dockerfile': 'FROM scratch\n'}),
                    w.commit(PR212, {'deploy/docker-compose.yml': 'x\n'}),
                    w.commit(PR212, {'deploy/backup/yeni.sh': 'x\n'})):
            w.on_test(sha)
            w.refs(sha, tag=True)
            self.refused(w.py('release', 'poll'), 'Kurulum sözleşmesi değişmiş')
        self.assertEqual(w.web()['image'], 'kasa-web:' + LIVE[:12])

    def test_database_tag_is_required(self):
        w = self.w
        self.ready(tag=False)
        self.refused(w.py('release', 'poll'), 'Veritabanı değişikliği için ayrıca sürüm onayı gerekli')
        w.refs(PR212, tag=True)
        self.ok(w.py('release', 'retry'))
        self.assertEqual(w.web()['image'], 'kasa-web:' + PR212[:12])

    def test_failed_health_rolls_back(self):
        w = self.w
        self.ready()
        before = w.files()
        w.set(bad_tags=[PR212[:12]])
        self.refused(w.py('release', 'poll'), 'APP_ROLLBACK_OK ' + LIVE[:12])
        self.assertEqual(w.files(), before)
        self.assertEqual(w.web()['image'], 'kasa-web:' + LIVE[:12])
        self.assertFalse((w.state / 'pending').exists())
        self.ok(w.py('release', 'poll'))  # Not tried again by itself.
        self.assertEqual(w.out, '')

    def test_interrupted_release_blocks_everything(self):
        w = self.w
        self.ready()
        w.set(kill='up-after')
        self.assertEqual(w.py('release', 'poll'), -9)
        self.refused(w.py('release', 'poll'), 'Yarım kalan')
        self.refused(w.py('release', 'rollback'), 'Yarım kalan')
        self.refused(w.installer(w.tools[1], 'undo'), 'yarım kalan')
        self.refused(w.py('server', 'kasa', 'apply'), 'Yarım kalan')
        self.refused(w.py('server', 'kasa', 'undo'), 'bu betiğin değil')

    def test_wrong_trusted_address_is_refused(self):
        w = self.w
        self.ready()
        w.set(gateway='172.30.0.1')  # The Docker network was created again.
        self.refused(w.py('release', 'poll'), 'Güvenilen vekil')

    def test_roofpos_is_watched_only_after_activation(self):
        w = self.w
        self.ready()
        w.set(down=['hq.roofpos.com', 'app.roofpos.com'])
        self.ok(w.py('release', 'poll'))
        self.assertNotIn('ROOFPOS', w.out)
        self.refused(w.py('release', 'roofpos', 'hq.roofpos.com'), 'başarısız')
        self.refused(w.py('release', 'roofpos', 'evil.example'), 'Bilinmeyen')
        w.set(down=[])
        self.ok(w.py('release', 'roofpos', 'hq.roofpos.com', 'app.roofpos.com'))
        self.refused(w.py('server', 'kasa', 'undo'), 'izleniyor')
        w.set(down=['hq.roofpos.com'])
        code = w.commit(PR212, {'yalniz-kod.txt': 'x'})
        w.on_test(code)
        w.refs(code)
        self.ok(w.py('release', 'poll'))
        self.assertIn('ROOFPOS_UYARI hq.roofpos.com', w.out)
        self.assertEqual(w.web()['image'], 'kasa-web:' + code[:12])
        self.ok(w.py('release', 'roofpos', 'kapat'))
        self.ok(w.py('server', 'kasa', 'undo'))


if __name__ == '__main__':
    unittest.main()
