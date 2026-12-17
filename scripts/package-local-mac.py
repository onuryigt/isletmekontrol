from io import BytesIO
from pathlib import Path
from subprocess import check_output
import os, re
import zipfile as z
src=z.ZipFile(BytesIO(check_output(['git','archive','--format=zip','HEAD'])))
root='POS-Firma/'
outname=Path(os.environ.get('MAC_LOCAL_OUT','../POS-Mac-Firma.zip'))
api=Path(os.environ.get('FIRMA_API_DIST','apps/api/dist'))
web=Path(os.environ.get('FIRMA_WEB_DIST','apps/web/dist'))
launchers=['Firma.command','Kasa.command']
with z.ZipFile(outname,'w',z.ZIP_DEFLATED,compresslevel=6) as out:
 for name in launchers:
  zi=z.ZipInfo(root+name)
  zi.external_attr=0o100755<<16
  out.writestr(zi,src.read(name))
 out.writestr(root+'Once Beni Oku.txt',src.read('scripts/firma-mac.txt'))
 out.writestr(root+'SURUM.txt',check_output(['git','rev-parse','HEAD']))
 files={'package.json','package-lock.json','apps/api/package.json','apps/api/scripts/apply-app-role.js',
        'apps/web/package.json','apps/web/vite.config.ts','scripts/pos-preview.mjs','scripts/pos-mac.mjs','scripts/pos-demo.mjs'}
 agent=set(src.read('scripts/local-agent-files.txt').decode().splitlines())
 files.update(agent)
 assert files.issubset(src.namelist())
 for p in src.namelist():
  if p.endswith('/') or (p not in files and not p.startswith(('apps/api/prisma/','apps/api/assets/'))):continue
  out.writestr(root+'Uygulama/'+p,src.read(p))
 for base, folder in [('apps/web/dist', web), ('apps/api/dist', api)]:
  for f in folder.rglob('*'):
   if f.is_file() and f.suffix not in ['.map','.tsbuildinfo']:
    out.write(f,root+'Uygulama/'+base+'/'+str(f.relative_to(folder)))
with z.ZipFile(outname) as out:
 assert out.testzip() is None
 names=set(out.namelist())
 for path in src.namelist():
  if path.startswith('apps/api/src/') and path.endswith('.ts') and not path.endswith(('.spec.ts','.d.ts')):
   compiled=root+'Uygulama/apps/api/dist/'+path[len('apps/api/src/'):-3]+'.js'
   if compiled not in names: raise ValueError('API build missing '+compiled)
 web_root=root+'Uygulama/apps/web/dist/'
 html=out.read(web_root+'index.html').decode('utf8')
 for asset in re.findall(r"""<(?:script|link)\b[^>]*?\b(?:src|href)=["']/([^"'?#]+)""",html):
  if not out.getinfo(web_root+asset).file_size: raise ValueError('Empty web asset '+asset)
 if not any(n.startswith(web_root+'assets/MarketPage-') and n.endswith('.js') for n in names):
  raise ValueError('Market page missing')
 for launcher in launchers:assert out.getinfo(root+launcher).external_attr >> 16 & 0o100
 for f in ['apps/api/dist/main.js','apps/api/dist/platform/ai-settings.controller.js','apps/api/dist/platform/pos-rollout.controller.js','apps/web/dist/index.html','package-lock.json','apps/api/prisma/schema.prisma','scripts/pos-mac.mjs']:
  assert out.getinfo(root+'Uygulama/'+f).file_size
 assert not any(('/src/' in f and f.removeprefix(root+'Uygulama/') not in agent) or '/test/' in f or '/docs/' in f for f in out.namelist())
 for f in out.namelist():
  assert not any(t in f for t in ['/.kasa/','/node_modules/','/pilot.json','/deneme.json']) and not f.endswith(('.env','.log','.jks','.apk','.pem'))
 print(len(out.namelist()),'entries, archive checks passed',outname.resolve())
