"""Build the per-user installer and prepare the detached release index outside the repo."""
import argparse
import base64
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
BRANCH = HERE.parent / 'windows-branch'
REPO = HERE.parents[1]
VERSION = re.search(r'const string Current = "([0-9.]+)"', (BRANCH / 'Release.cs').read_text()).group(1)


def sign(exe, key_file):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    if key_file.is_relative_to(REPO) or key_file.is_relative_to(exe.parent):
        raise ValueError("Keep the signing key outside the repository and public files.")
    key = serialization.load_pem_private_key(key_file.read_bytes(), password=None)
    public = key.public_key()
    modulus = base64.b64encode(public.public_numbers().n.to_bytes(384, 'big')).decode()
    if modulus not in (BRANCH / 'UpdateKey.cs').read_text() or public.public_numbers().e != 65537:
        raise ValueError("Unexpected update key")
    payload = exe.read_bytes()
    if not payload.startswith(b'MZ') or len(payload) > 32 * 1024 * 1024:
        raise ValueError("Invalid installer")
    sha = hashlib.sha256(payload).hexdigest()
    info = f'ik-kasa-win-x64-v1\n{VERSION}\n{len(payload)}\n{sha}\n'.encode('ascii')
    signature = key.sign(info, padding.PKCS1v15(), hashes.SHA256())
    public.verify(signature, info, padding.PKCS1v15(), hashes.SHA256())
    (exe.parent / 'latest.txt').write_bytes(info + base64.b64encode(signature) + b'\n')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', type=Path, required=True)
    ap.add_argument('--output', type=Path, required=True)
    ap.add_argument('--sign-key', type=Path)
    args = ap.parse_args()
    dest = args.output.resolve()
    if dest.is_relative_to(REPO):
        ap.error("Use an output directory outside the repository")
    dest.mkdir(parents=True, exist_ok=True)
    exe = dest / f'Kasa-{VERSION}.exe'
    if exe.exists() or (dest / 'latest.txt').exists():
        ap.error('Choose a new output directory for each build')
    args.cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        subprocess.run([sys.executable, '-B', str(BRANCH / 'build.py'), '--output', tmp,
                        '--cache', str(args.cache.resolve()), '--keep-tests', str(work / 'checks')], check=True)
        with zipfile.ZipFile(work / 'Kasa-Windows-x64-Sube.zip') as z:
            z.extractall(work)
        subprocess.run(['makensis', '-V2', '-DOUTFILE=' + str(exe), '-DPAYLOAD=' + str(work / 'KasaSube'),
                        '-DKVERSION=' + VERSION, str(HERE / 'Kasa.nsi')], check=True)
        if args.sign_key:
            sign(exe, args.sign_key.resolve())
            subprocess.run(['dotnet', str(work / 'checks/tests.dll'), '--release',
                            str(dest / 'latest.txt'), str(exe)], check=True)
    checksum = hashlib.sha256(exe.read_bytes()).hexdigest()
    (dest / 'SHA256SUMS').write_text(f'{checksum}  {exe.name}\n', encoding='ascii')
    print(checksum, exe)


if __name__ == '__main__':
    main()
