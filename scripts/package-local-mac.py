from io import BytesIO
from pathlib import Path
from subprocess import check_output
import os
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
 for p in src.namelist():
  if p.endswith('/') or p in launchers or p.startswith(('.github/','deploy/')):continue
  out.writestr(root+'Uygulama/'+p,src.read(p))
 for base, folder in [('apps/web/dist', web), ('apps/api/dist', api)]:
  for f in folder.rglob('*'):
   if f.is_file() and f.suffix not in ['.map','.tsbuildinfo']:
    out.write(f,root+'Uygulama/'+base+'/'+str(f.relative_to(folder)))
with z.ZipFile(outname) as out:
 assert out.testzip() is None
 for launcher in launchers:assert out.getinfo(root+launcher).external_attr >> 16 & 0o100
 for f in ['apps/api/dist/main.js','apps/api/dist/platform/ai-settings.controller.js','apps/api/dist/platform/pos-rollout.controller.js','apps/web/dist/index.html','package-lock.json','apps/api/prisma/schema.prisma','scripts/pos-mac.mjs']:
  assert out.getinfo(root+'Uygulama/'+f).file_size
 for f in out.namelist():
  assert not any(t in f for t in ['/.kasa/','/node_modules/','/pilot.json','/deneme.json']) and not f.endswith(('.env','.log','.jks','.apk','.pem'))
 print(len(out.namelist()),'entries, archive checks passed',outname.resolve())
