"""nginx_kur.py: gerçek nginx, sahte sunucu kökü. Yüksek kapılar, DNS ve internet yok.

  ROOF_NGINX=/yol/nginx python3 deploy/roofpos/test_nginx_kur.py

(Değişkenin adı NGINX olamaz: nginx o adı kendisi için kullanır.)
"""
import http.client
import importlib.util
import json
import os
from pathlib import Path
import pty
import re
import shutil
import signal
import socket
import struct
import subprocess as sp
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BURASI = Path(__file__).resolve().parent
NGINX = shutil.which(os.environ.get('ROOF_NGINX', 'nginx')) or os.environ.get('ROOF_NGINX', 'nginx')
ZORUNLU = ('kasa.justgida.com', 'crm.justgida.com', 'test.theroofoffice.com')
ALT = tuple(a + '.roofpos.com' for a in
            ('hq', 'team', 'app', 'pos', 'menu', 'market', 'developers', 'support', 'partners', 'api', 'status'))
ANA = ('roofpos.com', 'www.roofpos.com')
sys.dont_write_bytecode = True
sys.path.insert(0, str(BURASI))
from check_routes import free_port  # noqa: E402


def sertifika(yer, *adlar, gun=30):
    yer.mkdir(parents=True, exist_ok=True)
    sp.run(['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', str(gun),
            '-subj', '/CN=' + adlar[0], '-addext', 'subjectAltName=' + ','.join('DNS:' + a for a in adlar),
            '-keyout', yer / 'privkey.pem', '-out', yer / 'fullchain.pem'], check=True, stderr=sp.DEVNULL)
    shutil.copy(yer / 'fullchain.pem', yer / 'cert.pem')


class Uygulama(BaseHTTPRequestHandler):
    """8120 yerine: bildiği ada sağlık yanıtı, bilmediğine Caddy gibi boş 200."""
    protocol_version = 'HTTP/1.1'

    def do_GET(self):
        ad, kok = self.headers['Host'], self.server.kok
        govde, durum = b'APP', 200
        if self.path.startswith('/api/health/ready'):
            govde = b'{"status":"ok","database":"ok"}'
        if ad not in self.server.adlar:
            govde = b''
        if (kok / 'ariza-saglik').exists() and ad == ZORUNLU[0]:
            durum, govde = 500, b'x'
        self.send_response(durum)
        self.send_header('Content-Length', str(len(govde)))
        if not (kok / 'noindex-yok').exists():
            self.send_header('X-Robots-Tag', 'noindex, nofollow, noarchive')
        self.end_headers()
        self.wfile.write(govde)

    def log_message(self, *_):
        pass


NGINX_KOMUT = '''#!/bin/sh
# Sahte kök için: ayar yolu verilmemişse sahte kökteki dosya. "ariza" dosyası istenen denemeyi bozar.
K="{kok}"
case " $* " in *" -t "*|*" -T "*)
  if [ -f "$K/ariza" ]; then
    read -r tur n < "$K/ariza"; n=$((n-1)); echo "$tur $n" > "$K/ariza"
    if [ $n -eq 0 ]; then
      case $tur in
        t) rm "$K/ariza"; echo 'nginx: [emerg] sinama arizasi' >&2; exit 1;;
        oldur) rm "$K/ariza"; kill -9 $PPID; exit 1;;
        kes) rm "$K/ariza"; kill -TERM $PPID; sleep 1;;
        sus) rm "$K/ariza"; exit 1;;
        kop) rm "$K/ariza"; touch "$K/kop"; sleep 2;;
      esac
    fi
  fi;;
esac
case " $* " in *" -c "*) exec "{nginx}" "$@";; esac
exec "{nginx}" -c "$K/etc/nginx/nginx.conf" "$@"
'''
SYSTEMCTL = '''#!/bin/sh
K="{kok}"
case "$1" in
  is-active) cat "$K/birim/$2" 2>/dev/null || {{ echo inactive; exit 3; }};;
  reload)
    echo x >> "$K/reload-sayisi"
    [ -f "$K/ariza-saglik-reload" ] && mv "$K/ariza-saglik-reload" "$K/ariza-saglik"
    [ -f "$K/ariza-yuklenmez" ] && {{ rm "$K/ariza-yuklenmez"; exit 0; }}
    [ -f "$K/ariza-saglik-bitir" ] && [ "$(wc -l < "$K/reload-sayisi")" -ge "$(cat "$K/ariza-saglik-bitir")" ] && rm -f "$K/ariza-saglik"
    exec "{nginx}" -c "$K/etc/nginx/nginx.conf" -s reload;;
  *) exit 9;;
esac
'''
# Gerçek certbot gibi: doğrulama dosyasını webroot'a koyar, 80'den okuyamazsa sertifika vermez.
CERTBOT = '''#!{python} -B
import http.client, os, subprocess, sys
from pathlib import Path
sys.path.insert(0, {burasi!r}); sys.dont_write_bytecode = True
from test_nginx_kur import sertifika
K = Path('{kok}'); a = sys.argv[1:]
if a == ['--version']: print('certbot 1.21.0'); sys.exit()
assert a[0] == 'certonly' and '--non-interactive' in a, a
v = lambda k: a[a.index(k) + 1]
ad = v('-d'); assert v('--cert-name') == ad and v('--account') == 'hesap1'
open(K / 'certbot-cagrilari', 'a').write(ad + '\\n')
if (K / 'certbot-ret').exists() and ad in (K / 'certbot-ret').read_text().split(): sys.exit(1)
d = Path(v('-w')) / '.well-known/acme-challenge/jeton'; d.write_text('jeton.anahtar')
c = http.client.HTTPConnection('127.0.0.1', {http}); c.request('GET', '/.well-known/acme-challenge/jeton', headers={{'Host': ad}})
r = c.getresponse(); ok = (r.status, r.read()) == (200, b'jeton.anahtar'); d.unlink()
if not ok: sys.exit(1)
sertifika(K / 'etc/letsencrypt/live' / ad, ad)
(K / 'etc/letsencrypt/renewal' / (ad + '.conf')).write_text('authenticator = webroot\\n')
subprocess.run([v('--post-hook')], check=True)
if (K / 'araya-giren').exists(): (K / 'araya-giren').rename(K / 'etc/nginx/sites-enabled/araya-giren')
'''


class SahteSunucu:
    def __init__(self, uygulama=Uygulama):
        self.kok = Path(tempfile.mkdtemp(prefix='roofpos-'))
        self.kok.chmod(0o755)
        self.http, self.https = free_port(), free_port()
        self.app = ThreadingHTTPServer(('127.0.0.1', 0), uygulama)
        self.app.kok, self.app.adlar = self.kok, {*ZORUNLU, *ALT, *ANA}
        threading.Thread(target=self.app.serve_forever, daemon=True).start()
        k = self.kok
        for d in ('etc/nginx/conf.d', 'etc/nginx/sites-enabled', 'etc/nginx/sites-available', 'var/log', 'var/lib', 'run',
                  'bin', 'birim', 'tmp', 'srv', 'etc/letsencrypt/renewal', 'etc/letsencrypt/live'):
            (k / d).mkdir(parents=True)
        self.dns({})
        for b in ('nginx', 'certbot.timer'):
            (k / 'birim' / b).write_text('active\n')
        hesap = k / 'etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory/hesap1'
        hesap.mkdir(parents=True)
        (hesap / 'regr.json').write_text('{}')
        gecici = '\n'.join(f'  {x}_temp_path {k}/tmp/{x};' for x in ('client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi'))
        (k / 'etc/nginx/nginx.conf').write_text(f'''worker_processes 1;
pid {k}/run/nginx.pid;
error_log {k}/var/log/error.log;
events {{ worker_connections 256; }}
http {{
{gecici}
  types {{ text/html html; }}
  default_type application/octet-stream;
  access_log {k}/var/log/access.log;
  gzip on;
  add_header X-Genel "sizmasin" always;
  include {k}/etc/nginx/conf.d/*.conf;
  include {k}/etc/nginx/sites-enabled/*;
}}
''')
        # İlk blok başka bir işletmenin; default_server yazılı değil, sırada ilk olduğu için varsayılan.
        self.site('baska', ('baska-isletme.example',), 'return 200 "baska";')
        for ad in ZORUNLU:
            self.site(ad, (ad,), f'proxy_pass http://127.0.0.1:{self.app.server_port}; proxy_set_header Host $host;'
                                 ' proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;')
        for ad, metin in (('nginx', NGINX_KOMUT), ('systemctl', SYSTEMCTL), ('certbot', CERTBOT)):
            p = k / 'bin' / ad
            p.write_text(metin.format(kok=k, nginx=NGINX, python=sys.executable, burasi=str(BURASI), http=self.http))
            p.chmod(0o755)
        # Açılmazsa nedeni (kapı, sertifika, ayar) sonuçta görünsün.
        r = sp.run([k / 'bin/nginx'], text=True, stderr=open(k / 'acilis', 'w'))
        if r.returncode:
            raise RuntimeError(f'nginx açılmadı ({r.returncode}): ' + (k / 'acilis').read_text()[-2000:])
        for _ in range(100):
            if (k / 'run/nginx.pid').exists() and (k / 'run/nginx.pid').read_text().strip():
                break
            time.sleep(.05)

    def site(self, dosya, adlar, govde, dizin='sites-available'):
        yer = self.kok / 'etc/letsencrypt/live' / dosya
        sertifika(yer, *adlar)
        p = self.kok / 'etc/nginx' / dizin / dosya
        p.write_text(f'''server {{ listen {self.http}; server_name {' '.join(adlar)}; return 301 https://$host$request_uri; }}
server {{ listen {self.https} ssl; server_name {' '.join(adlar)};
  ssl_certificate {yer}/fullchain.pem; ssl_certificate_key {yer}/privkey.pem;
  location / {{ {govde} }} }}
''')
        if dizin == 'sites-available':
            (self.kok / 'etc/nginx/sites-enabled' / dosya).symlink_to(p)

    def dns(self, tablo):
        yeni = self.kok / 'sinama.yeni'
        yeni.write_text(json.dumps({
            'http': self.http, 'https': self.https, 'uygulama': self.app.server_port,
            'dns': tablo, 'adresler': ['127.0.0.1']}))
        yeni.replace(self.kok / 'sinama.json')  # bekleyen kurulum yarım dosya okumasın

    def calistir(self, *args):
        r = sp.run([sys.executable, '-IB', BURASI / 'nginx_kur.py', *args], text=True, stdout=sp.PIPE, stderr=sp.STDOUT,
                   env={**os.environ, 'ROOFPOS_SINAMA_KOKU': str(self.kok)}, timeout=400)
        return r.returncode, r.stdout

    def iz(self):
        """nginx'in okuduğu her dosya, içeriğiyle."""
        return {str(p.relative_to(self.kok)): p.read_bytes() for p in (self.kok / 'etc/nginx').rglob('*') if p.is_file()}

    def reload(self):
        with open(self.kok / 'reload-sayisi', 'a') as f:
            f.flush()
        return len((self.kok / 'reload-sayisi').read_text().splitlines())

    def kapat(self):
        surec = self.kok / 'run/nginx.pid'
        if surec.exists():
            os.kill(int(surec.read_text()), signal.SIGTERM)
        self.app.shutdown()
        self.app.server_close()
        time.sleep(.3)
        shutil.rmtree(self.kok, ignore_errors=True)


def kur_modulu():
    spec = importlib.util.spec_from_file_location('nginx_kur', BURASI / 'nginx_kur.py')
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


KUR = kur_modulu()


class Deneme(unittest.TestCase):
    def setUp(self):
        self.s = SahteSunucu()
        self.addCleanup(self.s.kapat)
        self.k = self.s.kok
        self.once = self.s.iz()

    def yanit(self, ad, yol='/', tls=True):
        d, h, g, _ = KUR.iste(self.s.https if tls else self.s.http, ad, yol, tls=tls)
        return d, h['Location'], g

    def ayni(self):
        self.assertEqual(self.s.iz(), self.once)
        self.assertEqual(self.yanit('baska-isletme.example')[2], b'baska')
        self.assertEqual(self.yanit('kasa.justgida.com')[2], b'APP')
        self.assertEqual(self.yanit('tanimsiz.example')[2], b'baska')
        self.assertFalse((self.k / 'srv/roofpos-status').exists())

    def test_kontrol_degistirmez(self):
        butun = lambda: {str(p): (p.lstat().st_mtime_ns, p.lstat().st_size) for p in self.k.rglob('*')
                         if 'var/log' not in str(p) and '/tmp/' not in str(p)}
        # nginx -t kendi günlüğünü açar; onun dışında hiçbir dosya değişmemeli.
        a = butun()
        kod, cikti = self.s.calistir()
        self.assertEqual(kod, 0, cikti)
        self.assertEqual({p for p, v in butun().items() if a.get(p) != v}, set())
        self.assertIn('engel görülmedi', cikti)
        self.assertIn('yalnız sırada ilk olduğu için', cikti)
        self.assertEqual(self.s.reload(), 0)
        (self.k / 'birim/kasa-release.service').write_text('activating\n')
        kod, cikti = self.s.calistir()
        self.assertEqual(kod, 1, cikti)
        self.assertIn('kasa-release şu an çalışıyor', cikti)

    def test_bastan_sona(self):
        s = self.s
        # DNS yok: yalnız 80; hiçbir ad 443'te açılmaz, certbot çağrılmaz.
        kod, cikti = s.calistir('--kur', 'alt')
        self.assertEqual(kod, 2, cikti)
        self.assertEqual(cikti.count('DNS kaydı yok'), 11, cikti)
        self.assertEqual(self.yanit('app.roofpos.com', tls=False)[0], 404)
        self.assertFalse((self.k / 'certbot-cagrilari').exists())
        # İkinci kez: değişiklik yok, reload yok.
        n, iz = s.reload(), s.iz()
        self.assertEqual(s.calistir('--kur', 'alt')[0], 2)
        self.assertEqual((s.reload(), s.iz()), (n, iz))
        # Üç ad eksik (biri yanlış yeri gösteriyor), biri certbot'ta reddediliyor: ötekiler açılır.
        dns = {a: ['127.0.0.1'] for a in ALT if a not in ('hq.roofpos.com', 'team.roofpos.com')}
        dns['menu.roofpos.com'] = ['203.0.113.7']
        s.dns(dns)
        (self.k / 'certbot-ret').write_text('market.roofpos.com')
        kod, cikti = s.calistir('--kur', 'alt')
        self.assertEqual(kod, 2, cikti)
        self.assertEqual(cikti.count('BEKLİYOR'), 4, cikti)
        self.assertEqual(self.yanit('app.roofpos.com', '/x')[2], b'APP')
        self.assertEqual(self.yanit('app.roofpos.com', '/x?a=1', tls=False)[:2], (308, 'https://app.roofpos.com/x?a=1'))
        self.assertEqual(self.yanit('hq.roofpos.com', tls=False)[0], 404)
        self.assertEqual(self.yanit('hq.roofpos.com')[2], b'baska')  # sertifikasız ad eskisi gibi varsayılana gider
        self.assertNotIn('menu.roofpos.com', (self.k / 'certbot-cagrilari').read_text())
        # Eksikler tamamlanınca hepsi; hazır olanlar için yeniden sertifika istenmez.
        s.dns({a: ['127.0.0.1'] for a in ALT + ANA})
        (self.k / 'certbot-ret').unlink()
        kod, cikti = s.calistir('--kur', 'alt')
        self.assertEqual(kod, 0, cikti)
        cagri = (self.k / 'certbot-cagrilari').read_text().split()
        self.assertEqual(sorted(cagri), sorted([*ALT, 'market.roofpos.com']))
        self.assertIn('Servis durumu', self.yanit('status.roofpos.com')[2].decode())
        # Ana adres daha kurulmadı.
        self.assertEqual(self.yanit('roofpos.com')[2], b'baska')
        kod, cikti = s.calistir('--kur', 'ana')
        self.assertEqual(kod, 0, cikti)
        self.assertEqual(self.yanit('www.roofpos.com', '/a?b=1')[:2], (301, 'https://roofpos.com/a?b=1'))
        self.assertEqual(self.yanit('roofpos.com')[2], b'APP')
        self.assertEqual(self.yanit('tanimsiz.example')[2], b'baska')
        # Yenileme kancası: sertifika değişmediyse reload yok, değiştiyse bir kez var.
        kanca, n = self.k / 'var/lib/roofpos-nginx/yenileme-sonrasi.sh', s.reload()
        sp.run([kanca], check=True)
        self.assertEqual(s.reload(), n)
        time.sleep(1.1)
        for ad in ('app.roofpos.com', 'roofpos.com'):
            sertifika(self.k / 'etc/letsencrypt/live' / ad, ad)
        sp.run([kanca], check=True, stderr=sp.DEVNULL)
        sp.run([kanca], check=True)
        self.assertEqual(s.reload(), n + 1)
        time.sleep(1)
        # Kontrol kipi kurulu durumda da engel görmez.
        kod, cikti = s.calistir()
        self.assertEqual(kod, 0, cikti)
        self.assertIn('Kurulu bölümler: alt, ana', cikti)
        # Yalnız ana adresi geri al, sonra hepsini, sonra bir daha.
        self.assertEqual(s.calistir('--geri-al', 'ana')[0], 0)
        self.assertEqual(self.yanit('roofpos.com')[2], b'baska')
        self.assertEqual(self.yanit('app.roofpos.com')[2], b'APP')
        self.assertEqual(s.calistir('--geri-al')[0], 0)
        self.ayni()
        n = s.reload()
        kod, cikti = s.calistir('--geri-al')
        self.assertEqual((kod, s.reload()), (0, n), cikti)
        # Sertifikalar duruyor: yeniden kurulum tek seferde.
        self.assertEqual(s.calistir('--kur', 'alt')[0], 0)

    def kurulu(self):
        self.s.dns({a: ['127.0.0.1'] for a in ALT + ANA})

    def test_olcum_sayfasina_dokunulmaz(self):
        """Durum sayfasını deneme/durum.py üretiyorsa ne üzerine eskisi yazılır ne de geri alma onu siler."""
        s = self.s
        self.kurulu()
        self.assertEqual(s.calistir('--kur', 'alt')[0], 0)
        sayfa, birim = self.k / 'srv/roofpos-status/index.html', self.k / 'etc/systemd/system/roofpos-durum.timer'
        eski = sayfa.read_bytes()
        birim.parent.mkdir(parents=True, exist_ok=True)
        birim.write_text('')
        for i, komut in enumerate((('--kur', 'alt'), ('--kur', 'ana'), ('--geri-al', 'ana'))):
            sayfa.write_text(f'<meta content="Servis durumu">ölçüm {i}')  # dakikada bir değişir
            kod, cikti = s.calistir(*komut)
            self.assertEqual(kod, 0, cikti)
            self.assertEqual(sayfa.read_text(), f'<meta content="Servis durumu">ölçüm {i}')
        # Ölçüm kaldırılıp eski sayfa geri konunca kurulum onu yine kendi dosyası sayar.
        sayfa.write_bytes(eski)
        birim.unlink()
        kod, cikti = s.calistir('--kur', 'alt')
        self.assertEqual(kod, 0, cikti)
        birim.write_text('')
        kod, cikti = s.calistir('--geri-al')
        self.assertEqual(kod, 0, cikti)
        self.assertEqual(sayfa.read_bytes(), eski)
        birim.unlink()

    def test_ortada_hata(self):
        self.kurulu()
        # -t/-T çağrıları: 1-2 ön kontrol, 3-4 uygula, 5 sahne, 6-7 asıl klasör yazıldıktan sonra.
        for ariza in ('t 6', 't 5', 't 7', 'kes 6'):
            with self.subTest(ariza):
                (self.k / 'ariza').write_text(ariza + '\n')
                kod, cikti = self.s.calistir('--kur', 'alt')
                self.assertEqual(kod, 1, cikti)
                self.assertIn('asıl dosyalara dokunulmadı' if ariza == 't 5' else 'GERİ ALINDI, öteki siteler', cikti)
                self.ayni()
        with self.subTest('nginx yüklemiyor'):
            (self.k / 'ariza-yuklenmez').touch()
            kod, cikti = self.s.calistir('--kur', 'alt')
            self.assertEqual(kod, 1, cikti)
            self.assertIn('yeni yapılandırmayı yüklemedi', cikti)
            self.ayni()
        with self.subTest('kasa bozuldu'):
            (self.k / 'ariza-saglik-reload').touch()
            (self.k / 'ariza-saglik-bitir').write_text(str(self.s.reload() + 2))
            kod, cikti = self.s.calistir('--kur', 'alt')
            self.assertEqual(kod, 1, cikti)
            self.assertIn('kasa.justgida.com', cikti)
            self.assertIn('GERİ ALINDI, öteki siteler', cikti)
            self.ayni()
        # Hepsinden sonra temiz kurulum yine çalışır.
        self.assertEqual(self.s.calistir('--kur', 'alt')[0], 0)

    def uctan(self, *args):
        """Gerçek uçbirimde başlatır: (süreç, uç). Ucu kapatmak kopan SSH bağlantısıyla aynıdır."""
        pid, uc = pty.fork()
        if not pid:
            os.environ['ROOFPOS_SINAMA_KOKU'] = str(self.k)
            os.execv(sys.executable, [sys.executable, '-IB', str(BURASI / 'nginx_kur.py'), *args])
        return pid, uc

    def bekle(self, kosul, sure=60):
        son = time.monotonic() + sure
        while not kosul():
            self.assertLess(time.monotonic(), son, 'beklenen olmadı')
            time.sleep(.1)

    def test_baglanti_dosyalar_yazilirken_koparsa(self):
        # Ekran artık yoktur; "geri alınıyor" yazılamadı diye geri alma yarıda kalmamalı.
        self.kurulu()
        (self.k / 'ariza').write_text('kop 6\n')
        pid, uc = self.uctan('--kur', 'alt')
        self.bekle((self.k / 'kop').exists)
        self.assertNotEqual(self.s.iz(), self.once)
        os.close(uc)
        os.waitpid(pid, 0)
        self.ayni()
        self.assertEqual(json.loads((self.k / 'var/lib/roofpos-nginx/durum.json').read_text())['dosyalar'], {})
        self.assertEqual(self.s.calistir('--kur', 'alt')[0], 0)

    def bekleyen(self):
        """80'i açıp DNS bekleyen, ekranı artık okunmayan kurulum."""
        yaz = open(self.k / 'bekleyen.log', 'w')
        self.addCleanup(yaz.close)
        p = sp.Popen([sys.executable, '-IB', BURASI / 'nginx_kur.py', '--kur', 'hepsi', '--bekle', '5'], text=True,
                     stdout=yaz, stderr=yaz, env={**os.environ, 'ROOFPOS_SINAMA_KOKU': str(self.k)})
        self.addCleanup(p.kill)
        self.bekle(lambda: 'DNS hazır: 0/13' in (self.k / 'bekleyen.log').read_text())
        return p

    def test_yarim_acik_pencere_yolu_tikamaz(self):
        # Ağ koptuysa sunucu bunu saatlerce anlamayabilir; eski süreç hâlâ DNS bekler.
        p = self.bekleyen()
        kod, cikti = self.s.calistir('--kur', 'hepsi')
        self.assertEqual(kod, 2, cikti)
        self.assertIn('SONUÇ: 13 ADRES BEKLİYOR', cikti)
        self.assertEqual(p.wait(10), 1)
        p = self.bekleyen()
        kod, cikti = self.s.calistir('--geri-al')
        self.assertEqual(kod, 0, cikti)
        self.assertEqual(p.wait(10), 1)
        self.ayni()

    def test_geri_al_yazan_kurulumu_da_durdurur(self):
        self.kurulu()
        (self.k / 'ariza').write_text('kop 6\n')
        p = sp.Popen([sys.executable, '-IB', BURASI / 'nginx_kur.py', '--kur', 'alt'], text=True, stdout=sp.PIPE, stderr=sp.STDOUT,
                     env={**os.environ, 'ROOFPOS_SINAMA_KOKU': str(self.k)})
        self.bekle((self.k / 'kop').exists)
        self.assertIn('Başka bir kurulum çalışıyor', self.s.calistir('--kur', 'alt')[1])
        kod, cikti = self.s.calistir('--geri-al')
        self.assertEqual(kod, 0, cikti)
        self.assertIn('GERİ ALINDI', p.communicate(timeout=60)[0])
        self.ayni()

    def test_ikinci_asamada_hata(self):
        # 80 aşaması başarılı, sertifikalar alındı, 443 aşaması bozuluyor: 80 aşamasına dönülür.
        self.kurulu()
        (self.k / 'ariza').write_text('t 11\n')
        kod, cikti = self.s.calistir('--kur', 'alt')
        self.assertEqual(kod, 1, cikti)
        self.assertIn('Sertifika alındı: status.roofpos.com', cikti)
        self.assertIn('GERİ ALINDI', cikti)
        self.assertEqual(self.yanit('app.roofpos.com', tls=False)[0], 404)
        self.assertEqual(self.yanit('kasa.justgida.com')[2], b'APP')
        self.assertEqual(self.s.calistir('--kur', 'alt')[0], 0)
        self.assertEqual(self.yanit('app.roofpos.com')[2], b'APP')

    def test_surec_oldurulurse(self):
        self.kurulu()
        (self.k / 'ariza').write_text('oldur 6\n')
        kod, _ = self.s.calistir('--kur', 'alt')
        self.assertEqual(kod, -9)
        self.assertNotEqual(self.s.iz(), self.once)
        kod, cikti = self.s.calistir('--kur', 'alt')
        self.assertEqual(kod, 1)
        self.assertIn('yarıda kalmış', cikti)
        # Araya başkasının bekleyen dosyası girdiyse geri alma durur, o çekilince sürer.
        araya = self.k / 'etc/nginx/sites-enabled/x-araya'
        araya.write_text(f'server {{ listen {self.s.http}; server_name araya.example; }}')
        for _ in range(2):
            kod, cikti = self.s.calistir('--geri-al')
            self.assertEqual(kod, 1, cikti)
            self.assertIn('x-araya', cikti)
        araya.unlink()
        self.assertEqual(self.s.calistir('--geri-al')[0], 0)
        self.ayni()

    def reddeder(self, metin, kip='alt'):
        n, iz = self.s.reload(), self.s.iz()
        kod, cikti = self.s.calistir('--kur', kip)
        self.assertEqual(kod, 1, cikti)
        self.assertIn(metin, cikti)
        self.assertEqual((self.s.reload(), self.s.iz()), (n, iz))
        self.assertFalse((self.k / 'certbot-cagrilari').exists())

    def yukle(self):
        sp.run([self.k / 'bin/systemctl', 'reload', 'nginx'], check=True, stderr=sp.DEVNULL)
        time.sleep(1.5)

    def test_reddedilenler(self):
        self.kurulu()
        k, e = self.k, self.k / 'etc/nginx/sites-enabled'
        time.sleep(2.5)

        def dene(yol, icerik, beklenen, yuklu=True):
            with self.subTest(beklenen):
                yol.parent.mkdir(exist_ok=True)
                yol.write_text(icerik)
                if yuklu:
                    self.yukle()
                self.reddeder(beklenen)
                yol.unlink()
                self.yukle()
        h, t = self.s.http, self.s.https
        dene(e / 'zz-roofpos-alt.conf', '# baskasinin\n', 'bize ait değil')
        dene(k / 'etc/nginx/roofpos/vekil.conf', '# baskasinin\n', 'bize ait değil')
        dene(k / 'srv/roofpos-status/index.html', 'x', 'bize ait değil', yuklu=False)
        dene(e / 'eski', f'server {{ listen {h}; server_name app.roofpos.com; }}', 'app.roofpos.com zaten tanımlı')
        dene(e / 'eski', f'server {{ listen {h}; server_name *.roofpos.com; }}', '*.roofpos.com zaten tanımlı')
        dene(e / 'ozel', f'server {{ listen 127.0.0.1:{h}; server_name x.example; }}', 'belirli bir adresi dinliyor')
        dene(e / 'bekleyen', f'server {{ listen {h}; server_name x.example; }}', 'henüz okumamış', yuklu=False)
        # Başka birinin yüklenmemiş bozuk dosyası.
        dene(e / 'bozuk', 'server { listen ; }', 'nginx -t şu an geçmiyor', yuklu=False)
        (k / 'birim/kasa-release.service').write_text('active\n')
        # Deneme uygulaması adlardan birini tanımıyorsa toplu kurulum hiç başlamaz.
        self.s.app.adlar.discard('menu.roofpos.com')
        self.reddeder('Deneme uygulaması menu.roofpos.com adına yanıt vermiyor', 'hepsi')
        self.s.app.adlar.add('menu.roofpos.com')
        (k / 'ariza-saglik').touch()
        self.reddeder('kasa.justgida.com şu an sağlıklı değil')
        (k / 'ariza-saglik').unlink()
        self.reddeder('Ana adresten önce app.roofpos.com çalışmalı', 'ana')
        (k / 'birim/nginx').write_text('inactive\n')
        self.reddeder('etkin görünmüyor')
        (k / 'birim/nginx').write_text('active\n')
        kod, cikti = self.s.calistir('--kur', 'alt')
        self.assertEqual(kod, 0, cikti)
        # Kurulu dosya elle değiştirilmişse üzerine yazılmaz ama geri alma onu yedekleyip kaldırır.
        p = e / 'zz-roofpos-alt.conf'
        p.write_text(p.read_text() + '# elle\n')
        self.yukle()
        self.assertIn('elle değiştirilmiş', self.s.calistir('--kur', 'alt')[1])
        self.assertEqual(self.s.calistir('--geri-al')[0], 0)
        self.assertEqual(self.s.iz(), self.once)

    def test_varsayilan_degismez(self):
        # Yeni dosya öne geçseydi adı tanınmayan istekler bize düşerdi: kurulum bunu görüp geri alır.
        for p in (self.k / 'etc/nginx/sites-enabled').iterdir():
            p.rename(p.with_name('zzz-' + p.name))
        self.yukle()
        self.once = self.s.iz()
        self.kurulu()
        kod, cikti = self.s.calistir('--kur', 'alt')
        self.assertEqual(kod, 1, cikti)
        self.assertIn('Adı tanınmayan isteğe yanıt veren site değişirdi', cikti)
        self.ayni()

    def test_acik_varsayilan_http2_ve_ipv6(self):
        # default_server ve http2 yazılı bir sunucu; IPv6 dinliyorsa bizim bloklara da IPv6 satırı eklenir.
        p, h, t = self.k / 'etc/nginx/sites-available/baska', self.s.http, self.s.https
        alti = Path('/proc/net/if_inet6').exists()
        ek = (lambda kapi, son: f'listen [::]:{kapi}{son};') if alti else (lambda *_: '')
        p.write_text(p.read_text().replace(f'listen {h};', f'listen {h} default_server;' + ek(h, ' default_server'))
                     .replace(f'listen {t} ssl;', f'listen {t} ssl http2 default_server;' + ek(t, ' ssl http2 default_server')))
        self.yukle()
        self.kurulu()
        cikti = self.s.calistir()[1]
        self.assertIn(f'IPv6 dinleme: 80 {"var" if alti else "yok"}', cikti)
        self.assertIn('HTTP/2: var', cikti)
        self.assertIn('default_server yazılı', cikti)
        kod, cikti = self.s.calistir('--kur', 'alt')
        self.assertEqual(kod, 0, cikti)
        self.assertEqual(self.yanit('tanimsiz.example')[2], b'baska')
        if alti:
            self.assertEqual(KUR.iste(t, 'app.roofpos.com', tls=True, adres='::1')[2], b'APP')
        # Yazılan metin: IPv6 yalnız sunucu o kapıda zaten dinliyorsa.
        os.environ['ROOFPOS_SINAMA_KOKU'] = str(self.k)
        self.addCleanup(os.environ.pop, 'ROOFPOS_SINAMA_KOKU')
        o = KUR.Ortam()
        for kapilar, seksen, dort in (({80, 443}, 1, 11), ({80}, 1, 0), (set(), 0, 0)):
            metin = KUR.site_metni(o, 'alt', set(ALT), kapilar)
            self.assertEqual((metin.count(f'listen [::]:{h};'), metin.count(f'listen [::]:{t} ssl;')), (seksen, dort))
            self.assertNotIn('default_server', re.sub('#.*', '', metin))

    def test_silinen_sertifika_geri_almayi_engellemez(self):
        # certbot delete sonrası nginx -t bizim yüzümüzden geçmez; --geri-al yine çalışmalı.
        self.kurulu()
        self.assertEqual(self.s.calistir('--kur', 'alt')[0], 0)
        shutil.rmtree(self.k / 'etc/letsencrypt/live/app.roofpos.com')
        (self.k / 'ariza-saglik').touch()  # kasa başka bir nedenle zaten bozukken de
        self.assertIn('nginx -t şu an geçmiyor', self.s.calistir('--kur', 'alt')[1])
        kod, cikti = self.s.calistir('--geri-al')
        self.assertEqual(kod, 0, cikti)
        (self.k / 'ariza-saglik').unlink()
        self.ayni()

    def test_baskasinin_bekleyen_degisikligi_yuklenmez(self):
        # Reload bütün dosyaları okur: başkasının diskte bekleyen değişikliği bizim yüzümüzden açılmamalı.
        k, e = self.k, self.k / 'etc/nginx/sites-enabled'
        # Adı önde: yüklenseydi adı tanınmayan isteklere yanıt veren siteyi de değiştirirdi.
        yeni = f'server {{ listen {self.s.http}; server_name araya.example; return 200 "araya"; }}'
        acik = lambda: self.yanit('araya.example', tls=False)[2] == b'araya'
        with self.subTest('sertifika alınırken'):
            self.kurulu()
            (k / 'araya-giren').write_text(yeni)
            kod, cikti = self.s.calistir('--kur', 'alt')
            self.assertEqual(kod, 1, cikti)
            self.assertIn('henüz okumamış', cikti)
            self.assertEqual(self.s.reload(), 1)  # yalnız 80 aşaması
            self.assertFalse(acik())
        with self.subTest('geri alırken'):
            iz = self.s.iz()
            kod, cikti = self.s.calistir('--geri-al')
            self.assertEqual(kod, 1, cikti)
            self.assertIn('henüz okumamış', cikti)
            self.assertEqual((self.s.reload(), self.s.iz()), (1, iz))
            self.assertFalse(acik())
        # Sahibi geri çekip kendisi yükleyince geri alma çalışır.
        (e / 'araya-giren').unlink()
        self.yukle()
        self.assertEqual(self.s.calistir('--geri-al')[0], 0)
        self.ayni()

    def test_gecici_nginx_aksakligi(self):
        # Ayar hatası olmayan tek seferlik aksaklık (nginx -t neden yazmadan kapandı) kurulumu da geri almayı da bozmaz.
        for n in (1, 2, 6, 7):
            (self.k / 'ariza').write_text(f'sus {n}\n')
            kod, cikti = self.s.calistir('--kur', 'alt')
            self.assertEqual(kod, 2, cikti)
            self.assertEqual(self.s.calistir('--geri-al')[0], 0)
            self.ayni()

    def test_tek_komut_dns_bekler(self):
        s = self.s
        # Süre dolarsa: 13 ad da yalnız 80'de, başka hiçbir şey açılmamış.
        s.dns({'roofpos.com': ['203.0.113.7'], 'www.roofpos.com': ['203.0.113.7']})
        kod, cikti = s.calistir('--kur', 'hepsi')
        self.assertEqual(kod, 2, cikti)
        self.assertIn('SONUÇ: 13 ADRES BEKLİYOR', cikti)
        self.assertEqual(s.reload(), 1)
        for ad in (*ALT, *ANA):
            self.assertEqual(self.yanit(ad, tls=False)[0], 404)
            self.assertEqual(self.yanit(ad)[2], b'baska')
        self.assertFalse((self.k / 'certbot-cagrilari').exists())
        # Bekleyen komut: DNS parça parça gelir, hepsi gelince sertifikalar alınır.
        surec = sp.Popen([sys.executable, '-IB', BURASI / 'nginx_kur.py', '--kur', 'hepsi', '--bekle', '5'], text=True,
                         stdout=sp.PIPE, stderr=sp.STDOUT, env={**os.environ, 'ROOFPOS_SINAMA_KOKU': str(self.k)})
        self.addCleanup(surec.kill)
        satirlar = []
        for satir in surec.stdout:
            satirlar.append(satir)
            if '80 HAZIR' in satir:
                break
        self.assertFalse((self.k / 'certbot-cagrilari').exists())
        self.s.dns({a: ['127.0.0.1'] for a in ALT})
        time.sleep(3)
        self.assertFalse((self.k / 'certbot-cagrilari').exists())
        self.kurulu()
        kalan = surec.communicate(timeout=300)[0]
        cikti = ''.join(satirlar) + kalan
        self.assertEqual(surec.returncode, 0, cikti)
        self.assertIn('DNS hazır: 11/13, beklenen: roofpos.com, www.roofpos.com', cikti)
        self.assertIn('SONUÇ: BÜTÜN ADRESLER AÇIK', cikti)
        self.assertEqual(len((self.k / 'certbot-cagrilari').read_text().split()), 13)
        self.assertEqual(self.yanit('roofpos.com')[2], b'APP')
        self.assertEqual(self.yanit('www.roofpos.com', '/a')[:2], (301, 'https://roofpos.com/a'))
        # İkinci kez: beklemez, değiştirmez, reload yapmaz.
        n, iz = s.reload(), s.iz()
        self.assertEqual(s.calistir('--kur', 'hepsi', '--bekle', '5')[0], 0)
        self.assertEqual((s.reload(), s.iz()), (n, iz))
        (self.k / 'noindex-yok').touch()
        self.assertIn('app.roofpos.com: açık, ama ARAMA MOTORLARINA KAPALI DEĞİL', s.calistir('--kur', 'hepsi')[1])
        self.assertEqual(s.calistir('--geri-al')[0], 0)
        self.ayni()

    def test_ana_adres_alt_adresleri_bekler_ve_bekleme_kesilebilir(self):
        # app sertifikası alınamazsa ana adres açılmaz: ana adresin giriş bağlantıları oraya gider.
        self.kurulu()
        (self.k / 'certbot-ret').write_text('app.roofpos.com')
        kod, cikti = self.s.calistir('--kur', 'hepsi', '--bekle', '1')
        self.assertEqual(kod, 2, cikti)
        self.assertEqual(cikti.count('önce app.roofpos.com ve pos.roofpos.com açılmalı'), 2, cikti)
        self.assertEqual(self.yanit('pos.roofpos.com', '/x')[2], b'APP')
        self.assertEqual(self.yanit('roofpos.com')[2], b'baska')
        self.assertEqual(self.s.calistir('--geri-al')[0], 0)
        # Beklerken kesilirse 80 aşaması yerinde kalır ve geri alınabilir.
        shutil.rmtree(self.k / 'etc/letsencrypt/live/pos.roofpos.com')
        self.s.dns({})
        surec = sp.Popen([sys.executable, '-IB', BURASI / 'nginx_kur.py', '--kur', 'hepsi', '--bekle', '5'], text=True,
                         stdout=sp.PIPE, stderr=sp.STDOUT, env={**os.environ, 'ROOFPOS_SINAMA_KOKU': str(self.k)})
        for satir in surec.stdout:
            if 'DNS hazır: 0/' in satir:
                break
        surec.terminate()
        self.assertIn('İşlem kesildi', surec.communicate(timeout=60)[0])
        self.assertEqual(self.yanit('pos.roofpos.com', tls=False)[0], 404)
        self.assertEqual(self.s.calistir('--geri-al')[0], 0)
        self.ayni()

    def test_test_sitesi_engel_degil(self):
        # Test sitesi nginx'te hiç olmasa da kurulum yürür; kasa olmazsa yürümez.
        for ad, kod_ in (('test.theroofoffice.com', 0), ('kasa.justgida.com', 1)):
            (self.k / 'etc/nginx/sites-enabled' / ad).unlink()
            self.yukle()
            time.sleep(1)
            kod, cikti = self.s.calistir('--kontrol', '--kisa')
            self.assertEqual(kod, kod_, cikti)
            self.assertIn(f'{ad} bu nginx yapılandırmasında yok', cikti)
            self.assertNotIn('Test sitesi güncelleyicisi', cikti)

    def test_dns_yaniti(self):
        # Yetkili sunucu yerine geçen küçük bir sunucu: A, takma ad, olmayan ad, reddedilen sorgu.
        ad = lambda x: b''.join(bytes([len(p)]) + p.encode() for p in x.split('.')) + b'\0'
        kayit = lambda kim, t, veri: kim + struct.pack('>HHIH', t, 1, 60, len(veri)) + veri
        yanitlar = {'app.roofpos.com': (0, [kayit(b'\xc0\x0c', 1, bytes([203, 0, 113, 5]))]),
                    'www.roofpos.com': (0, [kayit(b'\xc0\x0c', 5, b'\xc0\x10'), kayit(b'\xc0\x10', 1, bytes([203, 0, 113, 6]))]),
                    'yok.roofpos.com': (3, []), 'red.roofpos.com': (5, [])}
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.bind(('127.0.0.1', 0))
        self.addCleanup(s.close)

        def sun():
            while True:
                try:
                    q, kim = s.recvfrom(512)
                except OSError:
                    return
                for a, (kod, kayitlar) in yanitlar.items():
                    if q[12:].startswith(ad(a)):
                        s.sendto(q[:2] + struct.pack('>HHHHH', 0x8400 | kod, 1, len(kayitlar), 0, 0) + q[12:] + b''.join(kayitlar), kim)
        threading.Thread(target=sun, daemon=True).start()
        sor = lambda a: KUR.dns_sor('127.0.0.1', a, 1, s.getsockname()[1], 2)
        self.assertEqual(sor('app.roofpos.com'), [('app.roofpos.com', 1, '203.0.113.5')])
        self.assertEqual(sor('www.roofpos.com'), [('www.roofpos.com', 5, 'roofpos.com'), ('roofpos.com', 1, '203.0.113.6')])
        self.assertEqual(sor('yok.roofpos.com'), [])
        with self.assertRaises(ValueError):
            sor('red.roofpos.com')

    def test_kontrol_sir_yazmaz(self):
        k, sir = self.k, 'COKGIZLI123'
        d = k / 'opt/kasa-canli/deploy'
        d.mkdir(parents=True)
        caddy = (BURASI.parent / 'Caddyfile').read_text()
        d.joinpath('Caddyfile').write_text(caddy.replace('encode zstd gzip', f'encode gzip\n\tbasic_auth {{\n\t\t{sir} {sir}\n\t}}\n\theader X-Ozel "{sir}"')
                                           .replace('trusted_proxies static {$TRUSTED_PROXY_ADDRESSES}', ''))
        d.joinpath('docker-compose.yml').write_text((BURASI.parent / 'docker-compose.yml').read_text() + f'\n  ek:\n    command: {sir}\n    list:\n      - {sir}\n')
        d.joinpath('kasa.yml').write_text(f'services:\n  web:\n    environment:\n      ANAHTAR: {sir}\n')
        depo = k / 'opt/isletmekontrol'
        depo.mkdir(parents=True)
        g = lambda *a: sp.run(['git', '-C', depo, '-c', 'user.name=x', '-c', 'user.email=x@x', *a], check=True, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
        g('init', '-b', 'test/pos')
        (depo / 'deploy').mkdir()
        for f in ('docker-compose.yml', 'Caddyfile', 'api.Dockerfile', 'web.Dockerfile'):
            (depo / 'deploy' / f).write_text('a\n')
        g('add', 'deploy'), g('commit', '-m', 'x'), g('remote', 'add', 'origin', str(depo))
        (depo / 'deploy/Caddyfile').write_text(sir)
        gunluk = [{'MESSAGE': m, '__REALTIME_TIMESTAMP': str(1766400000000000 + i)} for i, m in enumerate([
            'RuntimeError: Dağıtım dosyası değişti. Elle inceleyin: deploy/Caddyfile', f'RuntimeError: x={sir}', f'POSTGRES_PASSWORD {sir}',
            f"subprocess.CalledProcessError: Command ['docker', 'compose', '--env-file', '{sir}'] returned non-zero exit status 1.", [1, 2]])]
        (k / 'bin/journalctl').write_text("#!/bin/sh\ncat <<'S'\n" + '\n'.join(map(json.dumps, gunluk)) + '\nS\n')
        (k / 'bin/journalctl').chmod(0o755)
        p = k / 'etc/nginx/sites-available/kasa.justgida.com'
        p.write_text(p.read_text().replace('proxy_set_header Host', f'proxy_set_header X-Anahtar "{sir}"; proxy_set_header Host'))
        self.yukle()
        kod, cikti = self.s.calistir()
        self.assertNotIn(sir, cikti)
        for beklenen in ('M deploy/Caddyfile', 'deploy/Caddyfile: FARKLI', 'Elle inceleyin: deploy/Caddyfile',
                         'Komut başarısız: docker compose, çıkış 1', 'site > header', 'volumes.ek.command',
                         'TRUSTED_PROXY_ADDRESSES ayarını OKUMUYOR', 'services.web.environment.ANAHTAR',
                         'X-Anahtar (değer yazılmadı)', 'X-Forwarded-For $proxy_add_x_forwarded_for'):
            self.assertIn(beklenen, cikti)
        self.assertEqual(kod, 0, cikti)


if __name__ == '__main__':
    unittest.main(verbosity=2)
