"""Exercise the shared application inside both release archives on Linux.
Uses freshly installed, matching Linux dependencies and PostgreSQL, never a live site.
This does not exercise macOS Gatekeeper, Windows launchers or drivers.
"""
from io import BytesIO
from pathlib import Path
from subprocess import Popen, check_output, run
from tempfile import TemporaryDirectory
from urllib.request import Request, ProxyHandler, build_opener
from urllib.error import HTTPError
from zipfile import ZipFile
import argparse, hashlib, os, time

parser = argparse.ArgumentParser()
for name in ('mac', 'windows', 'runtime', 'postgres'):
    parser.add_argument('--'+name, type=Path, required=True)
parser.add_argument('--alternate-register-ports',action='store_true',help='Use 36190–36192 in the temporary test copy only')
args = parser.parse_args()
repo = Path(__file__).resolve().parents[1]
head = check_output(['git', 'rev-parse', 'HEAD'], cwd=repo).strip()
client = build_opener(ProxyHandler({}))

def probe(port, foreign=False):
    req = Request(f'http://127.0.0.1:{port}/api/health', headers={'Origin':'https://example.invalid'} if foreign else {})
    try:
        with client.open(req, timeout=3) as response:
            return response.status
    except HTTPError as error:
        return error.code

def check_app(root, firma):
    port = 35190 if firma else 34190
    data = root / ('.kasa/firma/deneme.json' if firma else '.kasa/deneme.json')
    marker = b'Firma denemesi' if firma else b'Deneme Kasa Sorumlusu'
    script = 'pos-field-acceptance.cjs' if firma else 'pos-acceptance.cjs'
    (root/'scripts'/script).write_bytes((repo/'scripts'/script).read_bytes())
    if not firma and args.alternate_register_ports:
        print('Register test only: remapping loopback ports 34190–34192 to 36190–36192',flush=True)
        port = 36190
        for filename in (script,'pos-mac.mjs','pos-preview.mjs','pos-demo.mjs'):
            path = root/'scripts'/filename
            path.write_bytes(path.read_bytes().replace(b'3419', b'3619'))
    env = {k:os.environ[k] for k in ('HOME','PATH','LANG','TMPDIR') if k in os.environ}
    env.update(POS_MAC_DEMO='1', POS_DEMO='local', NODE_ENV='development')
    for attempt in range(2):
        with (root/'startup.log').open('wb') as log:
            proc = Popen(['node','scripts/pos-mac.mjs'] + (['--firma'] if firma else []),
                         cwd=root,env=env,stdout=log,stderr=log)
            try:
                for _ in range(180):
                    if proc.poll() is not None:
                        raise RuntimeError('Local application exited during startup')
                    if marker in (root/'startup.log').read_bytes():
                        break
                    time.sleep(.5)
                else:
                    raise TimeoutError('Local application did not start')
                assert probe(port)==200 and probe(port,True)==403
                current = hashlib.sha256(data.read_bytes()).digest()
                if attempt:
                    assert current==first, 'Unexpected account replacement after restart'
                else:
                    first=current
                    run(['node','scripts/'+script],cwd=root,check=True,timeout=180,
                        env=dict(env, FIELD_DISPOSABLE='1', NODE_PATH=os.pathsep.join(filter(None,[str(repo/'node_modules'),os.environ.get('NODE_PATH')])),
                                 CHROMIUM_PATH=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium')))
            except Exception:
                # Keep raw local logs private. They can contain synthetic credentials.
                for path in [root/'startup.log', data.parent/'kasa.log', data.parent/'postgres.log']:
                    if path.is_file():
                        import tempfile
                        with tempfile.NamedTemporaryFile(prefix='pos-diagnostic-',delete=False) as output:
                            output.write(path.read_bytes())
                            print(path.name, output.name,flush=True)
                raise
            finally:
                stopping = proc.poll() is None
                proc.terminate()
                try:
                    proc.wait(timeout=20)
                except TimeoutError:
                    proc.kill()
                    proc.wait()
                    raise
                if stopping: assert proc.returncode==0, 'Unclean local shutdown'
    print(script, 'restart and origin checks passed',flush=True)

with ZipFile(args.mac) as mac, ZipFile(args.windows) as win:
    assert mac.read('POS-Firma/SURUM.txt').strip()==head==win.read('Yerel/SURUM.txt').splitlines()[0]
    with ZipFile(BytesIO(win.read('Yerel/Uygulama.zip'))) as payload:
        prefix='POS-Firma/Uygulama/'
        shared={n[len(prefix):] for n in mac.namelist() if n.startswith(prefix)}
        assert shared=={n for n in payload.namelist() if not n.startswith('apps/windows-local/')}
        agent={n for n in shared if n.startswith('apps/kasa-ajani/')}
        assert {'apps/kasa-ajani/bin/kasa-ajani.js','apps/kasa-ajani/windows/kur.cmd','apps/kasa-ajani/package.json'} <= agent
        assert all('/test/' not in n and (n.endswith(('.js','.cmd','.md')) or n in
                   ('apps/kasa-ajani/package.json','apps/kasa-ajani/ornek-yapilandirma.json')) for n in agent)
        assert agent==set((repo/'scripts/local-agent-files.txt').read_text().splitlines())
        for name in shared:
            assert mac.read(prefix+name)==payload.read(name), name
        for archive, firma in [(payload,False),(mac,True)]:
            with TemporaryDirectory(prefix='POS pilot ') as folder:
                archive.extractall(folder)
                root=Path(folder)/prefix if firma else Path(folder)
                for name in ['package.json','package-lock.json','apps/api/package.json','apps/web/package.json','apps/api/prisma/schema.prisma']:
                    assert (root/name).read_bytes()==(args.runtime/name).read_bytes(), name
                for name in ['node_modules','apps/api/node_modules','apps/web/node_modules']:
                    dep=(args.runtime/name).resolve()
                    if dep.is_dir():
                        (root/name).symlink_to(dep)
                (root/'.kasa').mkdir()
                (root/'.kasa/node_modules').symlink_to(args.postgres.resolve())
                check_app(root,firma)
