#!/usr/bin/env python3
"""Kasa, yazdırma ajanı ve destek uygulamasını tek kurulum paketinde toplar.

Kullanım: python3 -B apps/windows-kurulum/build.py --cache <araç dizini> --output <çıktı dizini>
Çıktı dizini depo dışında olmalı. Kasa ve destek derlemeleri kendi betikleriyle yapılır.
"""
import argparse
import hashlib
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

APPS = Path(__file__).resolve().parent.parent
AGENT = ('bin', 'src', 'windows', 'package.json', 'README.md', 'ornek-yapilandirma.json')


def run(*args):
    subprocess.run([sys.executable, '-B', *map(str, args)], check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', required=True, type=Path)
    ap.add_argument('--output', required=True, type=Path)
    a = ap.parse_args()
    out = a.output.resolve()
    if APPS.parent in out.parents or out == APPS.parent:
        sys.exit('Çıktı dizini depo dışında olmalı.')
    out.mkdir(parents=True, exist_ok=True)
    a.cache.mkdir(parents=True, exist_ok=True)
    target = out / 'Kasa-Kurulum-Windows-x64.zip'
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        run(APPS / 'windows-branch' / 'build.py', '--cache', a.cache, '--output', tmp)
        run(APPS / 'windows-support' / 'build.py', a.cache.resolve(), tmp / 'destek.zip')
        part = tmp / 'paket.zip'
        with zipfile.ZipFile(part, 'w', zipfile.ZIP_DEFLATED) as z:
            z.write(Path(__file__).with_name('KURULUM.txt'), 'KURULUM.txt')
            for src in sorted(tmp.glob('Kasa-Windows-x64-*.zip')) + [tmp / 'destek.zip']:
                with zipfile.ZipFile(src) as inner:
                    for info in inner.infolist():
                        if not info.is_dir():
                            z.writestr(('KasaDestek/' if src.name == 'destek.zip' else '') + info.filename, inner.read(info))
            for name in AGENT:
                p = APPS / 'kasa-ajani' / name
                for f in ([p] if p.is_file() else sorted(x for x in p.rglob('*') if x.is_file())):
                    z.write(f, Path('kasa-ajani') / f.relative_to(APPS / 'kasa-ajani'))
        with zipfile.ZipFile(part) as z:
            names = z.namelist()
            if z.testzip() or not {'KURULUM.txt', 'KasaSube/KasaSube.exe', 'kasa-ajani/bin/kasa-ajani.js', 'kasa-ajani/windows/yazici-kur.cmd'} <= set(names):
                sys.exit('Paket eksik ya da bozuk.')
            if 'KasaDestek/KasaDestek.exe' not in names:
                sys.exit('Destek uygulaması pakette yok.')
        part.replace(target)
    print(hashlib.sha256(target.read_bytes()).hexdigest(), target)


if __name__ == '__main__':
    main()
