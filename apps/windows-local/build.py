from io import BytesIO
from pathlib import Path
from subprocess import check_output, run
from tempfile import TemporaryDirectory
import os, json, hashlib, struct, re, zipfile as z
repo=Path.cwd()
src=z.ZipFile(BytesIO(check_output(['git','archive','--format=zip','HEAD'])))
api=Path(os.environ.get('FIRMA_API_DIST','apps/api/dist'))
web=Path(os.environ.get('FIRMA_WEB_DIST','apps/web/dist'))
tools=Path(os.environ.get('WINPOS_TOOLS','/tmp/winpos-tools'))
out=Path(os.environ.get('WINDOWS_LOCAL_OUT','../POS-Windows-x64-Yerel.zip')).resolve()
stage=os.environ.get('WINDOWS_LOCAL_TEST')=='1'
local=Path('apps/windows-local')
def source(p):
 return Path(p).read_bytes() if stage else src.read(str(p))
def digest(f):
 return hashlib.sha256(f.read_bytes()).hexdigest()
def check_pe(f):
 b=f.read_bytes()
 n=struct.unpack_from('<I',b,60)[0]
 assert b[n:n+6]==b'PE\0\0\x64\x86' and b'asInvoker' in b
 assert b'requireAdministrator' not in b and b'highestAvailable' not in b
if stage:assert out.parent==Path('/tmp')
for package,sha in [('microsoft.net.compilers.toolset.4.12.0','fe24ef31a6ffcb7c49383d2fd362763dee291ad9b9d98cc0c19ef80203b99ebc'),('microsoft.netframework.referenceassemblies.net48.1.0.3','8a7e348538e7eb91351696911689f49e3d4f63f8bab517432bbe159b8b1104a2')]:
 assert digest(tools/(package+'.nupkg'))==sha
lock=json.loads(source('package-lock.json'))['packages']
for name,item in lock.items():
 if item.get('resolved') and not item.get('link'):
  assert item['resolved'].startswith('https://registry.npmjs.org/') and item['integrity'].startswith(('sha512-','sha256-')),name
assert lock['node_modules/@prisma/engines-version']['version'].endswith('c2990dca591cba766e3b7ef5d9e8a84796e47ab7')
assert 'node_modules/@esbuild/win32-x64' in lock and 'node_modules/@rollup/rollup-win32-x64-msvc' in lock
with TemporaryDirectory() as td:
 work=Path(td)
 payload=work/'Uygulama.zip'
 def write(archive,path,content):
  assert '\\' not in path and '..' not in path.split('/') and ':' not in path and len(path)<136,path
  assert not path.endswith(('.env','.pem','.key','.log','.jks','.map')) and '/.kasa/' not in path
  archive.writestr(z.ZipInfo(path), content, compress_type=z.ZIP_DEFLATED, compresslevel=5)
 with z.ZipFile(payload,'w') as p:
  for f in ['package.json','package-lock.json','apps/api/package.json','apps/api/scripts/apply-app-role.js','apps/web/package.json','apps/web/vite.config.ts','scripts/pos-preview.mjs','scripts/pos-mac.mjs','scripts/pos-demo.mjs','apps/windows-local/bootstrap.mjs','apps/windows-local/runtime-layout.mjs']:
   write(p,f,source(f))
  for n in source('scripts/local-agent-files.txt').decode().splitlines():
   write(p,n,source(n))
  for n in src.namelist():
   if not n.endswith('/') and n.startswith(('apps/api/prisma/','apps/api/assets/')):write(p,n,src.read(n))
  for prefix,d in [('apps/web/dist/',web),('apps/api/dist/',api)]:
   for f in sorted(d.rglob('*')):
    if f.is_file() and f.suffix not in ['.map','.tsbuildinfo']:write(p,prefix+f.relative_to(d).as_posix(),f.read_bytes())
 with z.ZipFile(payload) as p:
  assert not p.testzip()
  # Reject stale/missing compiled modules before shipping a database schema
  # that does not match the API, and verify the web entry's local assets.
  for n in src.namelist():
   if n.startswith('apps/api/src/') and n.endswith('.ts') and not n.endswith(('.spec.ts','.d.ts')):
    compiled = 'apps/api/dist/' + n[len('apps/api/src/'):-3] + '.js'
    if compiled not in p.namelist(): raise ValueError('API build missing ' + compiled)
  entry = p.read('apps/web/dist/index.html').decode('utf8')
  for asset in re.findall(r'<(?:script|link)\b[^>]*?\b(?:src|href)=[\"\x27]/([^\"\x27?#]+)',entry):
   if not p.getinfo('apps/web/dist/' + asset).file_size: raise ValueError('Empty web asset ' + asset)
  if not any(n.startswith('apps/web/dist/assets/MarketPage-') and n.endswith('.js') for n in p.namelist()):
   raise ValueError('Missing Market page. Rebuild web assets.')
  for f in ['apps/api/dist/main.js','apps/web/dist/index.html','apps/api/dist/platform/ai-settings.controller.js','apps/api/dist/platform/pos-rollout.controller.js','apps/api/dist/auth/password.js','apps/api/prisma/schema.prisma','apps/api/dist/platform/platform.controller.js']:
   assert p.getinfo(f).file_size
 for name in ['Launch.cs','LaunchTests.cs','app.manifest']:
  (work/name).write_bytes(source(local/name))
 (work/'Package.cs').write_text('internal static class Package { public const string Digest = "'+digest(payload)+'"; }')
 compiler=tools/'microsoft.net.compilers.toolset.4.12.0/tasks/netcore/bincore'
 refs=tools/'microsoft.netframework.referenceassemblies.net48.1.0.3/build/.NETFramework/v4.8'
 dotnet=tools/'net/dotnet'
 args=[dotnet,compiler/'csc.dll','-target:exe','-platform:x64','-nologo','-noconfig','-nostdlib','-deterministic','-optimize+','-warnaserror+','Launch.cs','Package.cs']
 args += [f'-r:{refs}/{name}.dll' for name in ['mscorlib','System','System.Core','System.IO.Compression','System.IO.Compression.FileSystem']]
 for name in ['Kasa','Firma']:
  run([*args,'-out:'+name+'.exe','-define:'+name.upper(),'-win32manifest:app.manifest'],cwd=work,check=True)
  check_pe(work/(name+'.exe'))
 run([*args,'-out:Tests.dll','-main:LaunchTests','LaunchTests.cs'],cwd=work,check=True)
 (work/'Tests.runtimeconfig.json').write_bytes((compiler/'csc.runtimeconfig.json').read_bytes())
 run([dotnet,work/'Tests.dll',payload],cwd=work,check=True)
 final=work/'Windows.zip'
 with z.ZipFile(final,'w') as archive:
  for name in ['Firma.exe','Kasa.exe','Uygulama.zip']:
   archive.write(work/name,'Yerel/'+name)
  archive.writestr('Yerel/BASLA.txt',source(local/'BASLA.txt').decode('utf8').replace('\n','\r\n').encode('utf-8-sig'))
  archive.writestr('Yerel/SURUM.txt',check_output(['git','rev-parse','HEAD'])+b'SHA256 Uygulama.zip '+digest(payload).encode()+b'\n')
 with z.ZipFile(final) as archive:
  assert not archive.testzip()
  assert hashlib.sha256(archive.read('Yerel/Uygulama.zip')).hexdigest()==digest(payload)
 out.write_bytes(final.read_bytes())
 print(out, out.stat().st_size, digest(out))
