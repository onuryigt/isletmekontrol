"""Build an offline-capable Windows x64 sample, optionally signing the public demo UI separately."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
DEMO = HERE.parent / 'web/public-rc6'
PACKAGES = {
    'microsoft.net.compilers.toolset': ('4.12.0', 'fe24ef31a6ffcb7c49383d2fd362763dee291ad9b9d98cc0c19ef80203b99ebc'),
    'microsoft.netframework.referenceassemblies.net48': ('1.0.3', '8a7e348538e7eb91351696911689f49e3d4f63f8bab517432bbe159b8b1104a2'),
    'microsoft.web.webview2': ('1.0.3537.50', '5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa'),
}


def package(name, work, cache):
    version, digest = PACKAGES[name]
    filename = f'{name}.{version}.nupkg'
    source = cache / filename
    if not source.exists():
        source = work / filename
        url = f'https://api.nuget.org/v3-flatcontainer/{name}/{version}/{filename}'
        with urllib.request.urlopen(url, timeout=120) as response, source.open('xb') as out:
            shutil.copyfileobj(response, out)
    if hashlib.sha256(source.read_bytes()).hexdigest() != digest:
        raise ValueError('Unexpected NuGet checksum for ' + filename)
    with zipfile.ZipFile(source) as archive:
        archive.extractall(work / name)
    return work / name


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def prepare(demo):
    index = demo / 'index.html'
    html = index.read_text('utf-8')
    match = re.search(r'<title>Deneme Kasası · (Karaali Pilot)</title>', html)
    if not match or 'Gerçek veri girme' not in html:
        raise ValueError('Expected a versioned sample checkout')
    # Keep the install element for install.js, but disable redundant PWA installation.
    html = html.replace('</head>', '<style>#test-info #install{display:none!important}</style></head>')
    html = html.replace('<link rel="manifest" href="/kasa.webmanifest">', '')
    index.write_text(html, 'utf-8')
    files = ['index.html', 'demo-menu.webp']
    for directory in ['assets', 'icons']:
        for path in sorted((demo / directory).iterdir()):
            if not path.is_file() or path.is_symlink() or not re.fullmatch(
                    r'[\w.-]+\.(?:js|css|woff2?|webp|png|svg)', path.name):
                raise ValueError('Unexpected asset: ' + path.name)
            files.append(path.relative_to(demo).as_posix())
    for asset in re.findall(r'(?:src|href)="/([^"]+)"', html):
        if asset not in files:
            raise ValueError('Missing asset: ' + asset)
    return match[1], files


def build(work, cache, output, key=None, revision=1):
    demo = work / 'demo'
    run('node', 'build.mjs', cwd=DEMO, env=dict(os.environ, RC6_OUTPUT=str(demo)))
    version, assets = prepare(demo)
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
    for font in ['inter', 'inter-tight']:
        shutil.copy(REPO / 'node_modules/@fontsource-variable' / font / 'LICENSE', stage / (font + '-LICENSE.txt'))
    # Notepad on Windows 10 also recognises the Turkish UTF-8 text via BOM.
    (stage / 'BASLA.txt').write_bytes((HERE / 'BASLA.txt').read_text('utf-8').replace('\n','\r\n').encode('utf-8-sig'))
    # ICO supports a PNG payload directly.
    png = (demo / 'icons/icon-192.png').read_bytes()
    icon = work / 'kasa.ico'
    icon.write_bytes(struct.pack('<HHHBBBBHHII', 0, 1, 1, 192, 192, 0, 0, 1, 32, len(png), 22) + png)
    csc = ['dotnet', compiler / 'csc.dll', '-nologo', '-noconfig', '-nostdlib', '-deterministic',
           '-optimize+', '-warnaserror+', HERE / 'Policy.cs', HERE / 'PilotKey.cs', HERE / 'UiBundle.cs']
    csc += [f'-r:{refs / name}.dll' for name in ['mscorlib', 'System', 'System.Core', 'System.Net.Http']]
    exe = stage / 'Kasa.exe'
    run(*csc, '-target:winexe', '-platform:x64', '-out:' + str(exe), '-win32icon:' + str(icon),
        '-win32manifest:' + str(HERE / 'app.manifest'), HERE / 'Kasa.cs', HERE / 'Updates.cs',
        f'-r:{refs}/System.Drawing.dll', f'-r:{refs}/System.Windows.Forms.dll',
        *['-r:' + str(p) for p in sorted(stage.glob('Microsoft.*.dll'))],
        *[f'-resource:{asset},{asset}' for asset in assets], cwd=demo)
    tests = work / 'tests.dll'
    run(*csc, '-target:exe', '-out:' + str(tests), HERE / 'PolicyTests.cs', HERE / 'UiTests.cs')
    shutil.copy(compiler / 'csc.runtimeconfig.json', work / 'tests.runtimeconfig.json')
    signed = work / 'karaali.bin'
    extra = []
    if key:
        from sign_bundle import sign
        signed.write_bytes(sign(demo, assets, key, revision))
        extra = [signed, '1.' + str(revision)]
    run('dotnet', tests, exe, *extra)
    slug = 'Karaali-Update'
    archive = output / f'Kasa-Windows-x64-{slug}.zip'
    output.mkdir(parents=True, exist_ok=True)
    tmp = work / archive.name
    with zipfile.ZipFile(tmp, 'w', compression=zipfile.ZIP_DEFLATED) as dest:
        for path in sorted(stage.iterdir()):
            dest.write(path, 'Kasa/' + path.name)
    with zipfile.ZipFile(tmp) as bundle:
        if bundle.testzip():
            raise ValueError('ZIP integrity check failed')
    if key:
        shutil.copyfile(signed, output / signed.name)
        print(hashlib.sha256(signed.read_bytes()).hexdigest(), output / signed.name)
    shutil.copyfile(tmp, archive)
    print(hashlib.sha256(archive.read_bytes()).hexdigest(), archive)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--cache', type=Path, help='Directory of pre-downloaded .nupkg files')
    parser.add_argument('--sign-key', type=Path, help='External pilot signing key, never included in the ZIP')
    parser.add_argument('--revision', type=int, default=1)
    args = parser.parse_args()
    if args.output.resolve().is_relative_to(REPO):
        parser.error('Choose a location outside the repository')
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory).resolve()
        build(work, args.cache or work, args.output.resolve(), args.sign_key, args.revision)
