"""Build a Windows x64 test launcher without embedding any host or web application."""
import argparse
import hashlib
from pathlib import Path
import shutil
import struct
import sys
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent / 'windows-pos'))
from build import PACKAGES, package, run


BRIDGE = [HERE / name for name in ['Json.cs', 'EscPos.cs', 'Bridge.cs', 'Fiscal.cs', 'Printing.cs', 'Hub.cs', 'HubShell.cs', 'LocalPrints.cs']]
# Local hub checks run as their own program over loopback sockets (docs/pos-cevrimdisi.md §23.12),
# including the window's hub channel (HubShell) against an in-memory page storage
# and the turns that go on while a receipt prints (LocalPrints).
HUB_TESTS = [HERE / 'HubTests.cs', HERE / 'LocalPrintsTests.cs', *BRIDGE]


def build(work, cache, output, keep_tests=None):
    compiler, framework, sdk = [package(n, work, cache) for n in PACKAGES]
    compiler /= 'tasks/netcore/bincore'
    refs = framework / 'build/.NETFramework/v4.8'
    stage = work / 'package'
    stage.mkdir()
    for assembly in ['Core', 'WinForms']:
        shutil.copy(sdk / f'lib/net462/Microsoft.Web.WebView2.{assembly}.dll', stage)
    shutil.copy(sdk / 'runtimes/win-x64/native/WebView2Loader.dll', stage)
    for doc in ['LICENSE.txt', 'NOTICE.txt']:
        shutil.copy(sdk / doc, stage / ('WebView2-' + doc))
    # Notepad on Windows 10 also recognises the Turkish UTF-8 text via BOM.
    (stage / 'BASLA.txt').write_bytes((HERE / 'BASLA.txt').read_text('utf-8').replace('\n','\r\n').encode('utf-8-sig'))
    # ICO supports a PNG payload directly.
    png = (HERE.parent / 'web/public/icons/icon-192.png').read_bytes()
    icon = work / 'kasa.ico'
    icon.write_bytes(struct.pack('<HHHBBBBHHII', 0, 1, 1, 192, 192, 0, 0, 1, 32, len(png), 22) + png)
    csc = ['dotnet', compiler / 'csc.dll', '-nologo', '-noconfig', '-nostdlib', '-deterministic',
           '-optimize+', '-warnaserror+', HERE / 'Policy.cs']
    csc += [f'-r:{refs / name}.dll' for name in ['mscorlib', 'System', 'System.Core', 'System.Net.Http']]
    exe = stage / 'KasaSube.exe'
    run(*csc, '-target:winexe', '-platform:x64', '-out:' + str(exe), '-win32icon:' + str(icon),
        '-win32manifest:' + str(HERE / 'app.manifest'), HERE / 'Kasa.cs', HERE / 'Setup.cs', *BRIDGE, HERE / 'Printers.cs', HERE / 'Raster.cs',
        f'-r:{refs}/System.Drawing.dll', f'-r:{refs}/System.Windows.Forms.dll',
        *['-r:' + str(p) for p in sorted(stage.glob('Microsoft.*.dll'))])
    tests = work / 'tests.dll'
    run(*csc, '-target:exe', '-out:' + str(tests), HERE / 'PolicyTests.cs', HERE / 'BridgeTests.cs', HERE / 'FiscalTests.cs', HERE / 'FiscalFake.cs', HERE / 'Raster.cs', *BRIDGE, f'-r:{refs}/System.Drawing.dll')
    shutil.copy(compiler / 'csc.runtimeconfig.json', work / 'tests.runtimeconfig.json')
    run('dotnet', tests)
    hub_tests = work / 'hubtests.dll'
    run(*csc, '-target:exe', '-out:' + str(hub_tests), *HUB_TESTS)
    shutil.copy(compiler / 'csc.runtimeconfig.json', work / 'hubtests.runtimeconfig.json')
    run('dotnet', hub_tests)
    if keep_tests:
        keep_tests.mkdir(parents=True, exist_ok=True)
        for name in ['tests.dll', 'tests.runtimeconfig.json', 'hubtests.dll', 'hubtests.runtimeconfig.json']:
            shutil.copy(work / name, keep_tests / name)
        # On Windows the same file runs on .NET Framework, where drawing is available.
        shutil.copy(work / 'tests.dll', keep_tests / 'tests.exe')
        shutil.copy(work / 'hubtests.dll', keep_tests / 'hubtests.exe')
    slug = 'Sube'
    archive = output / f'Kasa-Windows-x64-{slug}.zip'
    output.mkdir(parents=True, exist_ok=True)
    tmp = work / archive.name
    with zipfile.ZipFile(tmp, 'w', compression=zipfile.ZIP_DEFLATED) as dest:
        for path in sorted(stage.iterdir()):
            dest.write(path, 'KasaSube/' + path.name)
    with zipfile.ZipFile(tmp) as bundle:
        if bundle.testzip():
            raise ValueError('ZIP integrity check failed')
    shutil.copyfile(tmp, archive)
    print(hashlib.sha256(archive.read_bytes()).hexdigest(), archive)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--cache', type=Path, help='Directory of pre-downloaded .nupkg files')
    parser.add_argument('--keep-tests', type=Path, help='Copy the test program here (for the Windows print queue check)')
    args = parser.parse_args()
    if args.output.resolve().is_relative_to(REPO):
        parser.error('Choose a location outside the repository')
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory).resolve()
        build(work, args.cache or work, args.output.resolve(), args.keep_tests and args.keep_tests.resolve())
