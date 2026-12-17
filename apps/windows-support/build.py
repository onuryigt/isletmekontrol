"""python build.py CACHE OUTPUT.zip with the same validated .NET SDK cache as windows-pos."""
from pathlib import Path
import os, subprocess, sys, tempfile, zipfile
base=Path(__file__).resolve().parent
tools=Path(sys.argv[1]).resolve()
sys.path.insert(0,str(base.parent/'windows-pos'))
import build as packages
with tempfile.TemporaryDirectory() as t:
    out=Path(t)
    csc=packages.package('microsoft.net.compilers.toolset',out,tools)/'tasks/netcore/bincore/csc.dll'
    refs=packages.package('microsoft.netframework.referenceassemblies.net48',out,tools)/'build/.NETFramework/v4.8'
    exe=out/'KasaDestek.exe'
    subprocess.run(['dotnet',csc,'-nologo','-noconfig','-nostdlib','-deterministic','-optimize+','-warnaserror+',
        '-target:winexe','-platform:x64','-win32manifest:app.manifest','-out:'+str(exe),'KasaDestek.cs',
        *['-r:'+str(refs/(n+'.dll')) for n in ('mscorlib','System','System.Core','System.Drawing','System.Windows.Forms')]],cwd=base,check=True)
    assert exe.read_bytes().startswith(b'MZ')
    with zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED) as z:
        z.write(exe,exe.name)
        z.writestr('BASLA.txt',(base/'BASLA.txt').read_text().replace('\n','\r\n').encode('utf-8-sig'))
