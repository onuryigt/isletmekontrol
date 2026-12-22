"""nginx dosyalarını gerçek nginx'te, Caddyfile'ı gerçek Caddy'de çalıştırıp aynı isteklere
verdikleri yanıtı ve uygulamaya ilettiklerini karşılaştırır. Yerel, yüksek kapılar; DNS yok.

  ROOF_NGINX=/yol/nginx CADDY=/yol/caddy python3 deploy/roofpos/check_nginx.py [--uzun]

--uzun: 65 saniye sessiz kalan yanıtı da dener (nginx'in varsayılan sınırı 60 saniyedir).
"""
import contextlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_routes  # noqa: E402
from test_nginx_kur import ALT, ANA, KUR, SahteSunucu, bos_kapi, sertifika  # noqa: E402

BURASI = Path(__file__).resolve().parent
SURDUR = threading.Event()
GELEN = threading.Event()


class Uygulama(BaseHTTPRequestHandler):
    """Uygulama yerine: gerçek uygulamanın başlıklarıyla, kendisine ulaşan isteği geri yazar."""
    protocol_version = 'HTTP/1.1'

    def do_GET(self):
        yol = self.path.split('?')[0]
        if yol == '/api/akis':
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
            self.send_header('Transfer-Encoding', 'chunked')
            self.end_headers()
            for parca in (b'data: 1\n\n', b'data: 2\n\n'):
                self.wfile.write(b'%x\r\n%s\r\n' % (len(parca), parca))
                SURDUR.wait(20)
            self.wfile.write(b'0\r\n\r\n')
            return
        if yol == '/api/ws':
            self.connection.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: ' + self.headers['Upgrade'].encode()
                                    + b'\r\nConnection: ' + self.headers['Connection'].encode() + b'\r\n\r\n')
            while veri := self.connection.recv(100):
                self.connection.sendall(veri[::-1])
            self.close_connection = True
            return
        if yol == '/api/uzun':
            time.sleep(65)
        boy, ilk = 0, True
        if self.headers['Transfer-Encoding'] == 'chunked':
            while n := int(self.rfile.readline(), 16):
                boy += len(self.rfile.read(n))
                self.rfile.readline()
                GELEN.set()
            self.rfile.readline()
        else:
            kalan = int(self.headers['Content-Length'] or 0)
            while kalan:
                b = self.rfile.read1(min(kalan, 1 << 20))
                kalan, boy = kalan - len(b), boy + len(b)
                GELEN.set()
        basliklar = {k.lower(): v for k, v in self.headers.items()}
        govde = json.dumps({'yontem': self.command, 'yol': self.path, 'boy': boy, 'basliklar': basliklar}).encode()
        self.send_response(404 if yol == '/yok' else 500 if yol == '/hata' else 200)
        for k, v in (('Content-Type', 'application/json; charset=utf-8'), ('Cache-Control', 'no-cache'),
                     ('Referrer-Policy', 'strict-origin-when-cross-origin'), ('X-Frame-Options', 'DENY'),
                     ('Strict-Transport-Security', 'max-age=31536000; includeSubDomains'),
                     ('Content-Security-Policy', "script-src 'self'"), ('Set-Cookie', 'a=1'), ('Set-Cookie', 'b=2'),
                     ('Content-Length', str(len(govde)))):
            self.send_header(k, v)
        if yol == '/buyuk':
            self.send_header('X-Buyuk', 'x' * 20000)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(govde)

    do_POST = do_HEAD = do_PUT = do_OPTIONS = do_DELETE = do_GET

    def log_message(self, *_):
        pass


def yerlestir(s):
    """Betiğin kuracağı dosyaları, bütün sertifikalar hazırmış gibi koy ve yükle."""
    os.environ['ROOFPOS_SINAMA_KOKU'] = str(s.kok)
    try:
        o = KUR.Ortam()
        for ad in ALT + ANA:
            sertifika(s.kok / 'etc/letsencrypt/live' / ad, ad)
        for p, v in KUR.dosyalar(o, ['alt', 'ana'], {*ALT, *ANA}, set(), s.kok / 'etc/nginx/sites-enabled').items():
            KUR.yaz(p, v)
    finally:
        del os.environ['ROOFPOS_SINAMA_KOKU']
    r = subprocess.run([s.kok / 'bin/nginx', '-t'], stderr=subprocess.PIPE, text=True)
    assert r.returncode == 0, r.stderr
    assert '[warn]' not in r.stderr, r.stderr
    subprocess.run([s.kok / 'bin/systemctl', 'reload', 'nginx'], check=True, stderr=subprocess.DEVNULL)
    ust_uste = 0  # eski işçi süreci kısa bir an daha yanıt verebilir
    for _ in range(200):
        with contextlib.suppress(OSError):
            ust_uste = ust_uste + 1 if KUR.iste(s.https, 'www.roofpos.com', tls=True)[0] == 301 else 0
            if ust_uste == 10:
                return
        time.sleep(.1)
    raise RuntimeError('nginx yüklenmedi')


@contextlib.contextmanager
def caddy(yukari):
    """Aynı uygulamanın önünde bu dizindeki Caddyfile'lar; HTTPS ve HTTP yönlendirmesi dahil."""
    http_, https = bos_kapi(), bos_kapi()
    with tempfile.TemporaryDirectory() as t:
        p = Path(t) / 'Caddyfile'
        p.write_text(f'{{\n admin off\n persist_config off\n local_certs\n skip_install_trust\n default_bind 127.0.0.1\n'
                     f' http_port {http_}\n https_port {https}\n}}\n'
                     + (BURASI / 'Caddyfile').read_text() + (BURASI / 'Caddyfile.site').read_text())
        c = subprocess.Popen([os.environ.get('CADDY', 'caddy'), 'run', '--adapter', 'caddyfile', '--config', p], cwd=t,
                             env={**os.environ, 'ROOF_UPSTREAM': f'127.0.0.1:{yukari}', 'ROOF_STATUS_DIR': str(BURASI / 'status'),
                                  'XDG_DATA_HOME': t, 'XDG_CONFIG_HOME': t}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(200):
                try:
                    if all(KUR.iste(https, ad, tls=True)[0] for ad in ALT + ANA):
                        break
                except OSError:
                    assert c.poll() is None, 'Caddy kapandı'
                    time.sleep(.1)
            yield http_, https
        finally:
            c.terminate()
            c.wait(10)


SAHTE = {'X-Forwarded-For': '6.6.6.6', 'X-Forwarded-Host': 'hq.roofpos.com', 'X-Forwarded-Proto': 'http',
         'X-Real-IP': '6.6.6.6', 'Forwarded': 'for=6.6.6.6;host=hq.roofpos.com'}


def ham(kapi, ad, yol, yontem='GET', tls=True, basliklar=None, govde=None):
    c = http.client.HTTPConnection('127.0.0.1', kapi, timeout=90, source_address=('127.0.0.9', 0))
    c.connect()
    if tls:
        c.sock = ssl._create_unverified_context().wrap_socket(c.sock, server_hostname=ad)
    c.putrequest(yontem, yol, skip_host=True, skip_accept_encoding=True)
    for k, v in {'Host': ad, **(basliklar or {})}.items():
        c.putheader(k, v)
    if govde is not None:
        c.putheader('Content-Length', str(len(govde)))
    c.endheaders(govde)
    return c, c.getresponse()


KARSILASTIR = ('Location', 'Cache-Control', 'Referrer-Policy', 'Content-Security-Policy', 'X-Robots-Tag', 'X-Frame-Options',
               'Strict-Transport-Security', 'Content-Encoding', 'Set-Cookie', 'X-Buyuk', 'Allow')


def sonuc(kapi, ad, yol, yontem, tls, govde):
    c, r = ham(kapi, ad, yol, yontem, tls, SAHTE, govde)
    try:
        metin = r.read()
        h = {k: sorted(r.headers.get_all(k) or []) for k in KARSILASTIR}
        vekil = {}
        with contextlib.suppress(ValueError):
            vekil = json.loads(metin)
            b = vekil['basliklar']
            # Caddy'nin kendi eklediği ya da nginx'te bilerek silinen başlıklar ayrıca denetlenir.
            vekil['fazla'] = {k: b.pop(k, None) for k in ('via', 'accept-encoding', 'x-real-ip', 'forwarded', 'connection')}
        if r.status >= 400 and not vekil:
            metin, h['Allow'] = b'', []  # hata sayfası ve Allow satırı sunucuya göre değişir
        if r.status in (301, 302, 308):
            metin = b''  # nginx kısa bir HTML yazar, Caddy boş bırakır
        tur = r.headers['Content-Type'] if metin and r.status == 200 else None
        return {'durum': r.status, 'baslik': h, 'tur': tur, 'govde': vekil or metin}, r.headers
    finally:
        c.close()


def istekler():
    yollar = ['/', '/?x=1', '/a%20b/%C3%A7?q=%2F&r=a+b', '/a%2Fb', '//cift', '/api/health/ready', '/panel', '/yok', '/hata', '/buyuk',
              '/v1/me?x=1', '/V1/me', '/v1', '/v1/', '/v1x', '/v1/a%2Fb%20c', '//v1/me', '/v1/../api/platform/me',
              '/v1/%2e%2e/api/platform/me', '/x/../v1/me', '/api/v1/me', '/ready', '/READY?x=1', '/ready/', '/readyx', '/index.html',
              '/satis', '/menu', '/.well-known/acme-challenge/yok', '/' + 'u' * 20000]
    for ad in ALT + ANA:
        for yol in yollar:
            yield ad, yol, 'GET', True, None
        for yontem, govde in (('POST', b'x' * 1000), ('PUT', b''), ('HEAD', None), ('OPTIONS', None), ('DELETE', None)):
            for yol in ('/', '/v1/me', '/ready', '/giris'):
                yield ad, yol, yontem, True, govde
        for yol in ('/', '/a%20b?x=1', '/giris'):
            yield ad, yol, 'GET', False, None
    for ad in ('giris', 'kayit', 'sifremi-unuttum', 'sifre-yenile', 'eposta-dogrula', 'eposta-degistir', 'davet', 'hesaplar',
               'panel', 'm', 'satis'):
        for yol in (ad, ad + '/', ad + '/a%2Fb?x=1&y=%C3%A7', ad + '?x', ad + 'x', ad.upper(), '/' + ad, 'x/../' + ad, ad + '%2Fx',
                    ad + '%0A', 'x/' + ad):
            yield 'roofpos.com', '/' + yol, 'GET', True, None


def karsilastir(s, c):
    kotu, say = [], 0
    for ad, yol, yontem, tls, govde in istekler():
        for _ in range(5):
            # Caddy, yanıtı istek gövdesi biter bitmez gelen POST'u arada bir yarım bırakıyor; nginx'e bu hoşgörü yok.
            with contextlib.suppress(http.client.IncompleteRead):
                a, _ = sonuc(c[1] if tls else c[0], ad, yol, yontem, tls, govde)
                break
        else:
            raise AssertionError('Caddy yanıt vermedi')
        b, h = sonuc(s.https if tls else s.http, ad, yol, yontem, tls, govde)
        say += 1
        etiket = f'{yontem} {"https" if tls else "http"}://{ad}{yol[:60]}'
        fazla = b['govde'].pop('fazla', {}) if isinstance(b['govde'], dict) else {}
        if isinstance(a['govde'], dict):
            a['govde'].pop('fazla', None)
        if fazla and (fazla['x-real-ip'] or fazla['forwarded']):
            kotu.append(etiket + ': istemcinin yönlendirme başlığı geçti')
        if isinstance(b['govde'], dict):
            g = b['govde']['basliklar']
            if (g['host'], g['x-forwarded-for'], g['x-forwarded-proto'], g.get('x-forwarded-host')) != (ad, '127.0.0.9', 'https', None):
                kotu.append(f'{etiket}: uygulamaya giden başlıklar yanlış {g}')
        if h['X-Genel'] or h['X-Roofpos'] is not None:
            kotu.append(etiket + ': sunucunun genel başlığı sızdı')
        # Bilinen iki fark. Caddy /v1 yolunda %2F'yi açar, nginx geldiği gibi iletir; durum sayfasına
        # GET dışı istekte (405) Caddy Cache-Control yazmaz, nginx yazar.
        if ad == 'api.roofpos.com' and '%2F' in yol and isinstance(b['govde'], dict):
            assert b['govde'].pop('yol') == '/api' + yol and a['govde'].pop('yol') == '/api' + yol.replace('%2F', '/')
        if a['durum'] == 405:
            a['baslik'].pop('Cache-Control'), b['baslik'].pop('Cache-Control')
        if a != b:
            for k in (k for k in a if a[k] != b[k]):
                kotu.append(f'{etiket} [{k}]\n    caddy {str(a[k])[:500]}\n    nginx {str(b[k])[:500]}')
    assert not kotu, f'{len(kotu)} fark:\n' + '\n'.join(kotu[:15])
    print(f'nginx ve Caddy aynı: {say} istek, {len(ALT + ANA)} ad')


def akis(s, kapi):
    """SSE'nin ilk olayı ikincisi beklenmeden, yüklemenin ilk parçası sonu beklenmeden geçmeli."""
    for ad in ('app.roofpos.com', 'pos.roofpos.com', 'roofpos.com'):
        SURDUR.clear()
        c, r = ham(kapi, ad, '/api/akis')
        assert r.read1(100) == b'data: 1\n\n', ad
        assert r.headers['Content-Encoding'] is None
        SURDUR.set()
        assert r.read() == b'data: 2\n\n'
        c.close()
        for cok_parcali in (False, True):
            GELEN.clear()
            c = http.client.HTTPConnection('127.0.0.1', kapi, timeout=30)
            c.connect()
            c.sock = ssl._create_unverified_context().wrap_socket(c.sock, server_hostname=ad)
            c.putrequest('POST', '/api/yukle', skip_host=True)
            c.putheader('Host', ad)
            c.putheader(*(('Transfer-Encoding', 'chunked') if cok_parcali else ('Content-Length', str(40 << 20))))
            c.endheaders()
            blok = b'y' * (1 << 20)
            for i in range(40):
                c.send(b'%x\r\n%s\r\n' % (len(blok), blok) if cok_parcali else blok)
                if i == 1:
                    assert GELEN.wait(10), 'Yükleme nginx içinde bekletildi'
            if cok_parcali:
                c.send(b'0\r\n\r\n')
            r = c.getresponse()
            assert (r.status, json.loads(r.read())['boy']) == (200, 40 << 20)
            c.close()
        c, r = ham(kapi, ad, '/api/ws', basliklar={'Upgrade': 'websocket', 'Connection': 'keep-alive, Upgrade'})
        assert r.status == 101, r.status
        for i in range(3):
            c.sock.sendall(b'abc%d' % i)
            assert c.sock.recv(10) == b'%dcba' % i
        c.close()
        # WebSocket dışındaki yükseltme uygulamaya geçmez.
        c, r = ham(kapi, ad, '/x', basliklar={'Upgrade': 'h2c', 'Connection': 'Upgrade, X-Forwarded-For'})
        b = json.loads(r.read())['basliklar']
        assert 'upgrade' not in b and b['connection'] == 'close' and b['x-forwarded-for'] == '127.0.0.9', b
        c.close()
    print('Canlı akış, 40 MB yükleme ve WebSocket bekletilmeden geçiyor')


def yabanci_adlar(s):
    for ad in ('yok.roofpos.com', 'example.org', 'roofpos.com.example.org', '127.0.0.1'):
        for tls in (True, False):
            c, r = ham(s.https if tls else s.http, ad, '/', tls=tls)
            r.read()
            assert r.headers['X-Genel'] == 'sizmasin' or r.status == 301, ad  # varsayılan site, bizim blok değil
            assert not tls or r.status == 200
            c.close()
    # SNI'siz bağlantı da eski varsayılanın sertifikasını alır.
    iz = lambda ad, sni: KUR.iste(s.https, ad, tls=True, sni=sni)[3]
    assert iz('app.roofpos.com', False) == iz('baska-isletme.example', True) != iz('app.roofpos.com', True)
    print('Tanınmayan adlara eski varsayılan site yanıt veriyor')


@contextlib.contextmanager
def nginx_onu(ic_kapi):
    """check_routes zinciri için: nginx -> deploy/Caddyfile -> API."""
    s = SahteSunucu()
    try:
        asil = s.app.server_port
        tablo = json.loads((s.kok / 'sinama.json').read_text())
        (s.kok / 'sinama.json').write_text(json.dumps({**tablo, 'uygulama': ic_kapi}))
        assert asil != ic_kapi
        yerlestir(s)
        yield s.https
    finally:
        s.kapat()


def main():
    s = SahteSunucu(Uygulama)
    try:
        yerlestir(s)
        yabanci_adlar(s)
        with caddy(s.app.server_port) as c:
            karsilastir(s, c)
        akis(s, s.https)
        if '--uzun' in sys.argv:
            c, r = ham(s.https, 'app.roofpos.com', '/api/uzun')
            assert r.status == 200, r.status
            c.close()
            print('65 saniye sessiz kalan yanıt kesilmedi')
    finally:
        s.kapat()
    check_routes.test_chain(nginx_onu)


if __name__ == '__main__':
    main()
