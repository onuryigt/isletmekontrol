"""Sign a prepared public demo UI using a separate private RSA-3072 key."""
from base64 import b64encode
from pathlib import Path
import re
import struct
import subprocess

HERE = Path(__file__).resolve().parent

def sign(demo, names, key, revision):
    if not 1 <= revision <= 9999:
        raise ValueError('Invalid pilot revision')
    key = key.resolve()
    if (not key.is_file() or key.is_relative_to(HERE.parents[1])
            or key.stat().st_mode & 0o077):
        raise ValueError('Use a protected signing key outside the project')
    public = subprocess.check_output(['openssl', 'rsa', '-in', key, '-noout', '-modulus'])
    modulus = bytes.fromhex(public.decode().strip().split('=')[1])
    if len(modulus) != 384 or b64encode(modulus) not in (HERE/'PilotKey.cs').read_bytes():
        raise ValueError('Unexpected signing key')
    body = bytearray(b'KARAALI-WEB-1\0' + struct.pack('<IH', revision, len(names)))
    for name in names:
        path = name.encode('ascii')
        data = (demo/name).read_bytes()
        if name == 'index.html':
            data, changed = re.subn(b'<html ', f'<html data-pilot-version="1.{revision}" '.encode(), data, count=1)
            if not changed or data.count(b'data-pilot-version=') != 1:
                raise ValueError('Missing or ambiguous HTML version marker')
        body.extend(struct.pack('<H',len(path)) + path + struct.pack('<I',len(data)) + data)
    if len(body) + 384 > 8 * 1024 * 1024:
        raise ValueError('UI exceeds 8 MiB')
    signature = subprocess.check_output(['openssl', 'dgst', '-sha256', '-sign', key], input=bytes(body))
    return bytes(body) + signature
