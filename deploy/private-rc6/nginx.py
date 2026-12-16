"""Sadece bilinen test upstream'ini değiştir. Belirsiz yapılandırmada dur."""
import re
import sys
from pathlib import Path


def render(source):
    active = re.sub(r'#.*', '', source)
    names = re.findall(r'\bserver_name\s+([^;]+);', active)
    old = 'http://127.0.0.1:8100'
    targets = re.findall(r'\bproxy_pass\s+([^;]+);', active)
    if (not names or any(n.strip() != 'test.theroofoffice.com' for n in names)
            or not targets or any(t.strip().rstrip('/') != old for t in targets)
            or re.search(r'\b(?:alias|fastcgi_pass|uwsgi_pass|grpc_pass|try_files)\s', active)
            or not re.search(r'\blisten\s+(?:\[::\]:)?443\s+[^;]*ssl', active)):
        raise ValueError('Sanal sunucu beklenen test yapılandırmasıyla eşleşmiyor.')
    # Konum bloğundaki diğer başlıkları ve SSE ayarlarını koru.
    for header in ['Host', 'X-Forwarded-Proto']:
        active = re.sub(r'(?i)\bproxy_set_header\s+' + header + r'\s+[^;]+;', '', active)
    return re.sub(r'\bproxy_pass\s+[^;]+;',
                  'proxy_set_header Host $host;\n        proxy_set_header X-Forwarded-Proto $scheme;\n'
                  '        proxy_pass http://127.0.0.1:8106;', active)


if __name__ == '__main__':
    print(render(Path(sys.argv[1]).read_text()))
