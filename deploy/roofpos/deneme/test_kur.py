"""kur.py sınamaları. Gerçek sunucuya ve docker'a dokunmaz.

  python3 -B deploy/roofpos/deneme/test_kur.py
"""
import contextlib
import copy
import io
from pathlib import Path
import re
import shutil
import socket
import ssl
import subprocess as sp
import tempfile
import textwrap
import threading
import time
import unittest
from unittest import mock

import kur

SHA = 'a' * 40
TAG = SHA[:12]


def ornek_ayar():
    servis = {}
    for ad, mb in kur.BELLEK_MB.items():
        servis[ad] = {'image': f'{kur.PROJE}-{ad}:{TAG}', 'mem_limit': str(mb * 2**20), 'memswap_limit': str(mb * 2**20),
                      'networks': {'ic': None}, 'environment': {}}
    servis['postgres'].update(image=kur.POSTGRES, environment={'POSTGRES_PASSWORD': 'x' * 64},
                              volumes=[{'type': 'volume', 'source': 'pgdata', 'target': '/var/lib/postgresql/data'}])
    servis['api']['environment'] = {**kur.KAPALI, 'APP_ENVIRONMENT': 'demo', 'NODE_ENV': 'production', 'JWT_SECRET': 'y' * 64}
    servis['web'].update(networks={'ic': None, 'disari': None}, environment={'APP_ENVIRONMENT': 'demo', 'WEB_SENTRY_DSN': ''},
                         ports=[{'host_ip': '127.0.0.1', 'published': '8120', 'target': 8080}],
                         volumes=[{'type': 'bind', 'source': '/x', 'target': '/etc/caddy/deneme.Caddyfile'}])
    servis['cikis'].update(image=kur.YAPI_IMAJ, user='node', read_only=True, cap_drop=['ALL'], networks={'ic': {'aliases': list(kur.YAPAY_ZEKA)}, 'cikis': None})
    return {'name': kur.PROJE, 'services': servis, 'networks': {'ic': {'internal': True, 'name': 'roofpos-deneme_ic'}, 'disari': {'name': 'roofpos-deneme_disari'},
                                                                      'cikis': {'name': 'roofpos-deneme_cikis'}},
            'volumes': {'pgdata': {'name': 'roofpos-deneme_pgdata'}}}


class Denetle(unittest.TestCase):
    def test_dogru_ayar_gecer(self):
        kur.denetle(ornek_ayar(), TAG, 8120)

    def test_cikis_kapisi_olmayan_onceki_surume_donulebilir(self):
        c = ornek_ayar()
        del c['services']['cikis'], c['networks']['cikis']
        kur.denetle(c, TAG, 8120)

    def test_her_sapma_durdurur(self):
        def degis(f):
            c = copy.deepcopy(ornek_ayar())
            f(c)
            return c
        api = lambda k, v: lambda c: c['services']['api']['environment'].update({k: v})
        sapmalar = {
            'canlı proje adı': lambda c: c.update(name='kasa'),
            'başka imaj': lambda c: c['services']['api'].update(image='kasa-api:' + TAG),
            'dış veri birimi': lambda c: c['volumes']['pgdata'].update(name='kasa_pgdata'),
            'external birim': lambda c: c['volumes']['pgdata'].update(external=True),
            'herkese açık kapı': lambda c: c['services']['web']['ports'][0].update(host_ip='0.0.0.0'),
            'adressiz kapı': lambda c: c['services']['web']['ports'][0].pop('host_ip'),
            'ikinci kapı': lambda c: c['services']['web']['ports'].append({'host_ip': '127.0.0.1', 'published': '443', 'target': 443}),
            'açık veritabanı': lambda c: c['services']['postgres'].update(ports=[{}]),
            'dış ağa çıkan api': lambda c: c['services']['api']['networks'].update(disari=None),
            'çıkış ağına bağlı api': lambda c: c['services']['api']['networks'].update(cikis=None),
            'çıkış kapısında başka ad': lambda c: c['services']['cikis']['networks']['ic']['aliases'].append('example.com'),
            'çıkış kapısında açık kapı': lambda c: c['services']['cikis'].update(ports=[{'published': '443', 'target': 443}]),
            'çıkış kapısına ayar': lambda c: c['services']['cikis'].update(environment={'X': 'y'}),
            'çıkış kapısında başka imaj': lambda c: c['services']['cikis'].update(image='alpine/socat'),
            'yetkili çıkış kapısı': lambda c: c['services']['cikis'].pop('cap_drop'),
            'açık iç ağ': lambda c: c['networks']['ic'].update(internal=False),
            'host ağı': lambda c: c['services']['api'].update(network_mode='host'),
            'klasör bağlama': lambda c: c['services']['api'].update(volumes=[{'type': 'bind', 'target': '/data'}]),
            'sınırsız bellek': lambda c: c['services']['api'].pop('mem_limit'),
            'takas': lambda c: c['services']['api'].update(memswap_limit=str(2**31)),
            'yedek açık': lambda c: c['services'].update(backup={}),
            'canlı işareti': api('APP_ENVIRONMENT', 'production'),
            'e-posta': api('MAIL_DRIVER', 'smtp'), 'sms': api('SMS_DRIVER', 'netgsm'), 'ödeme': api('PAYMENT_DRIVER', 'iyzico'),
            'yazar kasa': api('HUGIN_CLOUD_LINK', 'on'), 'pazaryeri': api('DELIVERY_PLATFORM_DRIVER', 'bridge'),
            'hata takibi': api('SENTRY_DSN', 'https://k@example.com/1'), 'kısa anahtar': api('JWT_SECRET', 'x'),
        }
        for ad, f in sapmalar.items():
            with self.subTest(ad), self.assertRaises(kur.Dur):
                kur.denetle(degis(f), TAG, 8120)


@unittest.skipUnless(shutil.which('node'), 'node yok')
class CikisKapisi(unittest.TestCase):
    """compose.yml içindeki betik gerçekten çalıştırılır; yalnız ad çözme ve hedef kapı yerel sunucuya çevrilir."""

    def setUp(self):
        self.hedef = socket.create_server(('127.0.0.1', 0))
        self.gelen = []
        threading.Thread(target=self.kabul, daemon=True).start()
        with socket.create_server(('127.0.0.1', 0)) as s:
            self.kapi = s.getsockname()[1]
        metin = (Path(kur.__file__).parent / 'compose.yml').read_text()
        betik = textwrap.dedent(metin.split('// CIKIS-BASLA\n')[1].rsplit('        // CIKIS-BITTI')[0])
        self.assertNotIn('$', betik)  # compose değişken sanmasın
        self.assertEqual(set(re.search(r"new Set\(\[(.*?)\]\)", betik)[1].replace("'", '').split(', ')), set(kur.YAPAY_ZEKA))
        for eski, yeni in (('await cozucu.resolve4(hedef)', "['127.0.0.1']"), ('port: 443 }', f'port: {self.hedef.getsockname()[1]} }}'),
                           ("listen(443, '0.0.0.0')", f"listen({self.kapi}, '127.0.0.1', () => console.log('hazir'))")):
            self.assertEqual(betik.count(eski), 1)
            betik = betik.replace(eski, yeni)
        self.addCleanup(self.hedef.close)
        self.betik = betik

    def baslat(self, betik):
        self.surec = sp.Popen(['node', '-e', betik], stdout=sp.PIPE)
        self.addCleanup(self.surec.stdout.close)
        self.addCleanup(self.surec.wait)
        self.addCleanup(self.surec.kill)
        self.assertEqual(self.surec.stdout.readline(), b'hazir\n')

    def kabul(self):
        with contextlib.suppress(OSError):
            while True:
                c, _ = self.hedef.accept()
                c.settimeout(5)
                self.gelen.append(c.recv(65536))
                c.sendall(b'yanit')
                c.close()

    @staticmethod
    def merhaba(ad):
        giden = ssl.MemoryBIO()
        baglam = ssl.create_default_context()
        nesne = baglam.wrap_bio(ssl.MemoryBIO(), giden, server_hostname=ad)
        with contextlib.suppress(ssl.SSLWantReadError):
            nesne.do_handshake()
        return giden.read()

    def yolla(self, *parcalar):
        with socket.create_connection(('127.0.0.1', self.kapi), timeout=5) as c:
            for p in parcalar:
                c.sendall(p)
                time.sleep(.05)
            with contextlib.suppress(ConnectionError):
                return c.recv(100)
            return b''

    def test_ozel_adrese_baglanilmaz(self):
        # Yerel hedef sunucu açık olduğu hâlde, ad ona çözülünce bağlantı kurulmaz.
        self.baslat(self.betik)
        self.assertEqual(self.yolla(self.merhaba('api.openai.com')), b'')
        self.assertEqual(self.gelen, [])
        suzgec = self.betik.split('const { Resolver }')[0]
        adresler = ['169.254.169.254', '10.1.2.3', '172.18.0.3', '192.168.1.1', '100.100.100.200', '104.18.6.192', '160.79.104.10', '142.250.187.10']
        cikti = sp.run(['node', '-e', f'{suzgec};console.log({adresler}.map((x) => OZEL.check(x, "ipv4") ? 1 : 0).join(""))'], stdout=sp.PIPE, check=True).stdout
        self.assertEqual(cikti.strip(), b'11111000')

    def test_yalniz_listedeki_adlar_gecer(self):
        self.assertEqual(self.betik.count("['127.0.0.0', 8], "), 1)
        self.baslat(self.betik.replace("['127.0.0.0', 8], ", ''))  # hedef sunucu bu makinede
        for ad in kur.YAPAY_ZEKA:
            m = self.merhaba(ad)
            self.assertEqual(self.yolla(m[:3], m[3:90], m[90:]), b'yanit', ad)  # parça parça gelse de
            self.assertEqual(self.gelen[-1], m)
        gecen = len(self.gelen)
        for kotu in (self.merhaba('example.com'), self.merhaba('api.openai.com.example.com'), self.merhaba('192.0.2.1'),
                     b'GET / HTTP/1.1\r\nHost: api.openai.com\r\n\r\n', b'\x16\x03\x01\x00\x05\x01\x00\x00\x01\x00'):
            self.assertEqual(self.yolla(kotu), b'')
        self.assertEqual(len(self.gelen), gecen)
        self.assertIsNone(self.surec.poll())


class Kontrol(unittest.TestCase):
    """docker yanıtları sahte; değiştiren bir komut çağrılırsa sınama düşer."""

    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.k = kur.Kurulum(Path(gecici.name) / 'roofpos-deneme')
        self.sifirla()

        def sahte(*komut, **_):
            komut = [str(x) for x in komut]
            if komut[:3] == ['docker', 'compose', 'version']:
                return self.compose
            if komut[1] == 'info':
                return '/' if komut[-1] == '{{.DockerRootDir}}' else kur.json.dumps(self.bilgi)
            if komut[1] == 'ps':
                proje = next((x.split('=')[-1] for x in komut if x.startswith('label=')), None)
                return proje if self.konteyner.get(proje) else ''
            if komut[1] == 'inspect':
                return kur.json.dumps(self.konteyner[komut[2]])
            if komut[1:3] == ['volume', 'ls']:
                return self.birim
            if komut[1:3] == ['image', 'ls']:
                return 'id' if komut[-1] in self.imajlar else ''
            if komut[1:3] == ['image', 'inspect']:
                return self.imajlar[komut[-1]]
            raise AssertionError('Kontrol sırasında beklenmeyen komut: ' + ' '.join(komut))

        ek = [mock.patch.object(kur, 'calistir', sahte), mock.patch.object(kur.shutil, 'which', lambda ad: ad == 'docker'),
              mock.patch.object(kur.Kurulum, 'kaynak_dogrula', lambda _: SHA),
              mock.patch.object(kur.Kurulum, 'nginx_bak', staticmethod(lambda: self.nginx)),
              mock.patch.object(kur.Kurulum, 'kapi_bos', staticmethod(lambda kapi: self.kapi_bos)),
              mock.patch.object(kur.shutil, 'disk_usage', lambda _: mock.Mock(free=self.disk * 2**20)),
              mock.patch.object(kur, 'bellek', lambda: {'MemTotal': 7936, 'MemAvailable': self.bellek, 'SwapTotal': 0, 'SwapFree': 0})]
        for m in ek:
            m.start()
            self.addCleanup(m.stop)

    def sifirla(self):
        self.konteyner, self.birim, self.imajlar = {}, '', {}
        self.bellek, self.disk, self.kapi_bos, self.nginx, self.compose = 5152, 60000, True, [], '2.29.1\n'
        self.bilgi = {'ServerVersion': '27.1', 'MemoryLimit': True, 'SwapLimit': True, 'CgroupVersion': '2', 'NCPU': 4}

    def calis(self):
        with contextlib.redirect_stdout(io.StringIO()) as c:
            kod = self.k.kontrol()
        return kod, c.getvalue()

    def kutu(self, servis, calisiyor=True, saglik='healthy', dosya='/baska/docker-compose.yml'):
        return {'Name': '/x', 'State': {'Running': calisiyor, 'Health': {'Status': saglik}},
                'Config': {'Labels': {'com.docker.compose.service': servis, 'com.docker.compose.project.config_files': dosya}}}

    def test_temiz_sunucu(self):
        self.konteyner['kasa'] = [self.kutu('api'), self.kutu('migrate', calisiyor=False)]
        # Test sitesinin bozuk olması denemeyi durdurmaz.
        self.konteyner['isletme'] = [self.kutu('api', saglik='unhealthy')]
        kod, cikti = self.calis()
        self.assertFalse(kod, cikti)
        self.assertIn('SONUÇ: HAZIR. Hiçbir şey değiştirilmedi', cikti)
        self.assertIn('derlenecek: migrate, api, web', cikti)
        self.assertIn('isletme: SAĞLIKLI DEĞİL: api', cikti)
        self.assertFalse(self.k.dizin.exists())

    def test_engeller_birlikte_yazilir(self):
        def kasa_hasta(): self.konteyner['kasa'] = [self.kutu('api', saglik='unhealthy')]
        def kasa_kapali(): self.konteyner['kasa'] = [self.kutu('web', calisiyor=False)]
        def ad_dolu(): self.konteyner[kur.PROJE] = [self.kutu('api')]
        def birim_kalmis(): self.birim = 'roofpos-deneme_pgdata'
        def bellek_az(): self.bellek = 3100
        def disk_az(): self.disk = 5000
        def eski_compose(): self.compose = '2.24.3'
        def sinir_yok(): self.bilgi['MemoryLimit'] = False
        def kapi_dolu(): self.kapi_bos = False
        def nginx_engeli(): self.nginx = ['nginx -t geçmiyor']
        for f, neden in [(kasa_hasta, 'kasa projesinde sağlıklı olmayan'), (kasa_kapali, 'kasa projesinde sağlıklı olmayan'), (ad_dolu, 'başka bir proje'),
                         (birim_kalmis, 'ayar dosyası yok'), (bellek_az, 'bellek yetersiz: 3100 MB, en az 3844'), (disk_az, 'disk yetersiz'),
                         (eski_compose, '2.24.4'), (sinir_yok, 'bellek sınırı koyamıyor'), (kapi_dolu, 'kapı dolu'), (nginx_engeli, 'nginx: nginx -t')]:
            with self.subTest(f.__name__):
                self.sifirla()
                f()
                kod, cikti = self.calis()
                self.assertEqual(kod, 1)
                self.assertRegex(cikti.partition('SONUÇ: HAZIR DEĞİL')[2], neden)
        self.sifirla()
        bellek_az(), disk_az(), nginx_engeli()
        self.assertEqual(self.calis()[1].partition('SONUÇ')[2].count('\n- '), 3)

    def test_hazir_imaj_ve_calisan_kurulumda_esik_duser(self):
        # Etiket yetmez, damga da aynı commit olmalı.
        self.imajlar = {f'{kur.PROJE}-{a}:{TAG}': SHA for a in kur.IMAJLAR}
        self.bellek = 3000  # derlemeye yetmez (3844), hazır imajları açıp örneği doldurmaya yeter (2924)
        self.assertFalse(self.calis()[0])
        self.imajlar[f'{kur.PROJE}-web:{TAG}'] = 'b' * 40
        kod, cikti = self.calis()
        self.assertEqual(kod, 1)
        self.assertIn('derlenecek: web', cikti)
        self.imajlar[f'{kur.PROJE}-web:{TAG}'] = SHA
        # Yalnız veritabanı açık: web'in kapısını bu arada başkası almış olabilir.
        benim = lambda servis: self.kutu(servis, dosya=str(self.k.dizin / 'deneme.yml'))
        self.konteyner[kur.PROJE], self.kapi_bos = [benim('postgres')], False
        self.assertIn('kapı dolu', self.calis()[1])
        self.konteyner[kur.PROJE], self.bellek = [benim('postgres'), benim('api'), benim('web')], 800
        self.assertIn('en az 1900', self.calis()[1])
        self.k.dizin.mkdir()
        (self.k.dizin / 'ornek-isletme').write_text('x')
        self.assertFalse(self.calis()[0])
        self.konteyner[kur.PROJE] = [benim('postgres')]
        self.assertIn('bellek yetersiz', self.calis()[1])


class Kaynak(unittest.TestCase):
    def test_yalniz_incelenen_commit_calisir(self):
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            g = lambda *a: sp.run(['git', '-C', t / 'depo.git', '-c', 'user.name=x', '-c', 'user.email=x@x', *a], check=True, stdout=sp.PIPE, stderr=sp.DEVNULL).stdout.decode().strip()
            (t / 'depo.git').mkdir()
            g('init')
            (t / 'depo.git/deploy').mkdir()
            (t / 'depo.git/deploy/türkçe ad.yml').write_text('a')
            g('add', 'deploy'), g('commit', '-m', 'x')
            commit = g('rev-parse', 'HEAD')
            shutil.copytree(t / 'depo.git/deploy', t / commit / 'deploy')
            k = kur.Kurulum(t / 'x')
            with mock.patch.multiple(kur, KOK=t, KAYNAK=t / commit):
                self.assertEqual(k.kaynak_dogrula(), commit)
                (t / commit / 'deploy/türkçe ad.yml').write_text('b')
                with self.assertRaisesRegex(kur.Dur, 'incelenen sürümden farklı'):
                    k.kaynak_dogrula()
            with mock.patch.multiple(kur, KOK=t, KAYNAK=t / 'main'), self.assertRaisesRegex(kur.Dur, 'beklenen yerde değil'):
                k.kaynak_dogrula()


class Derleme(unittest.TestCase):
    """Sahte docker: gerçek süreç açılır, imaj derlenmez."""

    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.t = Path(gecici.name)
        self.k = kur.Kurulum(self.t / 'kurulum')
        (self.t / 'bin').mkdir()
        self.bos, self.disk, self.yayin, self.temizlenen = 5000, 60000, [], []
        for m in (mock.patch.object(kur, 'KOK', self.t), mock.patch.object(kur, 'bellek', lambda: {'MemAvailable': self.bos, 'SwapFree': 0}),
                  mock.patch.object(kur, 'yayin', lambda: self.yayin.pop(0) if self.yayin else ''),
                  mock.patch.object(kur, 'ortam', lambda **ek: {'PATH': f'{self.t}/bin:/usr/bin:/bin', **ek}),
                  mock.patch.object(kur.Kurulum, 'imaj_var', staticmethod(lambda _: False)),
                  mock.patch.object(kur.Kurulum, 'bos_disk', lambda _: self.disk),
                  mock.patch.object(kur.Kurulum, 'artik_kapsayici', lambda _: self.temizlenen.append(1)),
                  contextlib.redirect_stdout(io.StringIO())):
            m.__enter__()
            self.addCleanup(m.__exit__, None, None, None)

    def docker(self, govde):
        p = self.t / 'bin/docker'
        p.write_text(f'#!/bin/bash\necho "$DOCKER_BUILDKIT $*" >> {self.t}/cagri\n{govde}\n')
        p.chmod(0o755)

    def cagri(self):
        return (self.t / 'cagri').read_text().splitlines()

    def test_sinir_sinanir(self):
        dogru = f'echo SINIR={kur.YAPI_MB * 2**20}'
        for ad, govde, beklenen in (('eski derleyici uyguluyor', dogru, '0'),
                                    ('eski derleyici kaldırılmış', f'[ $DOCKER_BUILDKIT = 0 ] && exit 1; {dogru}', '1'),
                                    ('eski yok sayıyor', f'[ $DOCKER_BUILDKIT = 0 ] && echo SINIR=max || {dogru}', '1'),
                                    ('hiçbiri', 'echo SINIR=max', None)):
            with self.subTest(ad):
                self.docker(govde)
                yer = Path(tempfile.mkdtemp(dir=self.t))
                if beklenen is None:
                    with self.assertRaisesRegex(kur.Dur, 'bellek sınırı konamıyor'):
                        self.k.derleyici(yer)
                else:
                    self.assertEqual(self.k.derleyici(yer), beklenen)
        for x in self.cagri():
            self.assertIn(f'--memory {kur.YAPI_MB}m --memory-swap {kur.YAPI_MB}m --cpu-shares 128', x)

    def test_web_derlemesi_sunucudan_once_daha_az_bellekle_denenir(self):
        ci = (Path(__file__).resolve().parents[3] / '.github/workflows/ci.yml').read_text()
        denenen = re.findall(r'--max-old-space-size=(\d+) npm run build -w apps/web', ci)
        self.assertEqual(len(denenen), 1)
        self.assertLessEqual(int(denenen[0]), kur.WEB_YIGIN_MB - 256)
        self.assertLessEqual(kur.WEB_YIGIN_MB + 512, kur.YAPI_MB)  # yığın dışı bellek ve esbuild

    def test_bellek_azken_baslamaz_azalinca_birakir(self):
        self.docker('exec sleep 60')
        self.bos = 3100
        with self.assertRaisesRegex(kur.Bellek, 'boş bellek yetersiz'):
            self.k.derleme_calistir('0', self.t, 'x')
        self.assertFalse((self.t / 'cagri').exists())
        self.bos = 5000
        threading.Timer(2, lambda: setattr(self, 'bos', 500)).start()
        an = kur.time.monotonic()
        with self.assertRaisesRegex(kur.Bellek, 'öteki siteler etkilenmesin'):
            self.k.derleme_calistir('0', self.t, 'x')
        self.assertLess(kur.time.monotonic() - an, 30)
        self.assertTrue(self.temizlenen)
        self.bos = 5000
        threading.Timer(2, lambda: setattr(self, 'disk', 1500)).start()
        with self.assertRaisesRegex(kur.Bellek, 'Boş disk azaldı'):
            self.k.derleme_calistir('0', self.t, 'x')

    def test_yayin_baslarsa_birakilir_sonra_surer(self):
        self.docker(f'[ $(wc -l < {self.t}/cagri) = 1 ] && exec sleep 60; echo bitti')
        gercek, bekle, kayma = kur.time.monotonic, kur.time.sleep, [0]
        self.yayin = ['', 'pos-test.service', 'pos-test.service', 'pos-test.service', '']

        def uyku(s):  # her uyku 40 saniye saysın
            kayma[0] += 40
            bekle(.3)
        with mock.patch.object(kur.time, 'sleep', uyku), mock.patch.object(kur.time, 'monotonic', lambda: gercek() + kayma[0]):
            self.assertIn('bitti', self.k.derleme_calistir('0', self.t, 'x'))
        self.assertEqual(len(self.cagri()), 2)

    def test_hatada_gunlugun_sonu_yazilir(self):
        self.docker('echo npm agi yok; exit 1')
        with self.assertRaisesRegex(kur.Dur, '(?s)derlenemedi.*npm agi yok'):
            self.k.derleme_calistir('0', self.t, 'x')

    def test_dockerfile_yalniz_bilinen_bicimde(self):
        for ad in ('api', 'web'):
            asil = (kur.BURASI / f'../../{ad}.Dockerfile').read_text()
            yeni = kur.dockerfile(ad, asil)
            # Eklenen satırlar dışında tek satır farklı.
            ek = {'LABEL ' + kur.IZ, kur.KABUK.strip(), kur.OLAGAN_KABUK.strip()}
            kalan = [s for s in yeni.splitlines() if s not in ek and s]
            eski = [s for s in asil.splitlines() if s]
            self.assertEqual(len(kalan), len(eski))
            self.assertEqual(sum(a != b for a, b in zip(kalan, eski)), 1)
            self.assertEqual(yeni.count('LABEL ' + kur.IZ), len(re.findall('(?m)^FROM ', asil)))
            with self.assertRaisesRegex(kur.Dur, 'beklenenden farklı'):
                kur.dockerfile(ad, asil.replace('npm run build', 'npm run baska'))


class Dosyalar(unittest.TestCase):
    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.k = kur.Kurulum(gecici.name)
        # Kaldırma sınamaları, betiğin çalıştığı makinedeki gerçek otomatik yayına dokunmasın.
        yok = Path(gecici.name) / 'yok'
        oto = mock.patch.multiple(kur, OTO_BIRIM=yok, OTO_DURUM=yok, OTO_YEDEK=yok, OTO_KISAYOL=yok)
        oto.start()
        self.addCleanup(oto.stop)

    def test_ayarlar_uretilir_ve_korunur(self):
        ilk = self.k.ayar_metni(TAG, 8123)
        gizli = re.findall(r'(?m)^(?:POSTGRES_PASSWORD|APP_DB_PASSWORD|JWT_SECRET)=([0-9a-f]{64})$', ilk)
        self.assertEqual(len(set(gizli)), 3)
        self.k.yaz_dosya(self.k.ayar, ilk)
        self.assertEqual(self.k.ayar.stat().st_mode & 0o777, 0o600)
        sonra = self.k.ayar_metni('b' * 12, 8123)
        for g in gizli:
            self.assertIn(g, sonra)
        self.assertIn('IMAGE_TAG=' + 'b' * 12, sonra)
        self.assertEqual(self.k.ayarlar()['DENEME_PORT'], '8123')

    def test_ornekteki_yeni_ayar_guncellemede_eklenir(self):
        ilk = self.k.ayar_metni(TAG, 8120)
        eksik = re.sub(r'(?m)^(?:ACME_EMAIL|JWT_SECRET)=.*\n', '', ilk).replace('app.roofpos.com', 'baska.example', 1)
        self.k.yaz_dosya(self.k.ayar, eksik)
        self.k.yaz_dosya(self.k.ayar, self.k.ayar_metni('b' * 12, 8120))
        yeni = self.k.ayarlar()
        self.assertEqual(yeni['ACME_EMAIL'], 'deneme@roofpos.com')
        self.assertRegex(yeni['JWT_SECRET'], '^[0-9a-f]{64}$')
        self.assertEqual(yeni['SITE_ADDRESS'], 'baska.example')  # var olan değer değişmez
        self.assertIn(yeni['POSTGRES_PASSWORD'], ilk)
        metin = self.k.ayar.read_text()
        self.assertEqual(self.k.ayar_metni('b' * 12, 8120), metin)  # yinelenince bir şey eklenmez

    def tekrar(self, satis, kutu='k1'):
        """tekrar_sina; ikinci bakışta (created_at, silinmiş mi) satırları `satis` olur."""
        kutular = lambda kimlik: [{'Name': f'/{s}', 'Id': kimlik, 'State': {'Running': True, 'StartedAt': 'x'}} for s in ('postgres', 'api', 'web', 'cikis')]
        for ad in ('.env', 'docker-compose.yml', 'deneme.yml', 'web.Caddyfile'):
            (self.k.dizin / ad).write_text('x')
        tur = []

        def sql(sorgu):
            if 'now()' in sorgu:
                return '2026-12-23 10:00:00'
            satirlar = ['09:00', '09:30'] if len(tur) == 1 else satis
            an = re.search(r"created_at <= '\S+ (\d\d:\d\d)", sorgu)
            return str(sum(s <= an[1] for s in satirlar)) if an else str(len(satirlar))

        def kapsayicilar(_):
            tur.append(1)
            return kutular('k1' if len(tur) == 1 else kutu)
        with mock.patch.multiple(self.k, sql=sql, kapsayicilar=kapsayicilar, hazirla=mock.Mock(), ac=mock.Mock()), \
                contextlib.redirect_stdout(io.StringIO()):
            self.k.tekrar_sina(TAG, 8120)

    def test_son_kontrol_sirasinda_satis_durdurmaz(self):
        self.tekrar(['09:00', '09:30', '10:01'])
        # Kaybolan kayıt, o sırada yeni satış gelse de görülür; yeniden açılan servis de.
        with self.assertRaisesRegex(kur.Dur, 'kayıt kayboldu'):
            self.tekrar(['09:00', '10:01', '10:02'])
        with self.assertRaisesRegex(kur.Dur, 'bir şey değişti'):
            self.tekrar(['09:00', '09:30'], kutu='k2')

    def test_dolu_kurulumun_surumu_burada_degismez(self):
        # Yedeksiz ve uzun kesintili yol kapalı: sürüm değişikliğini otomatik.py yapar.
        (self.k.dizin / '.env').write_text('IMAGE_TAG=' + 'b' * 12 + '\n')
        (self.k.dizin / 'ornek-isletme').write_text('x')
        with mock.patch.multiple(self.k, bak=lambda: (SHA, TAG, []), derle=mock.Mock(side_effect=AssertionError)), \
                contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(kur.Dur, 'otomatik.py kur'):
            self.k.kur()

    def test_yarim_gecis_varken_kur_calismaz(self):
        # Yarıda kalan geçişin yedeği varken siteyi buradan açmak, sonradan girilenleri tehlikeye atar.
        durum = self.k.dizin / 'durum'
        durum.mkdir()
        (durum / 'gecis.json').write_text('{}')
        for komut in ('kur', 'ornek-yenile'):
            cikti = io.StringIO()
            with mock.patch.multiple(kur, OTO_DURUM=durum, KILIT=str(self.k.dizin / 'kilit')), mock.patch.object(kur.os, 'geteuid', lambda: 0), \
                    mock.patch.object(kur.signal, 'signal'), mock.patch.object(kur.Kurulum, komut.replace('-', '_'), side_effect=AssertionError), \
                    contextlib.redirect_stdout(cikti), mock.patch.object(cikti, 'reconfigure', create=True):
                self.assertEqual(kur.main([komut]), 1)
            self.assertIn('yarım kalan', cikti.getvalue())

    def test_indirilen_kaynak_baglantiyla_disariya_yazdiramaz(self):
        kok = self.k.dizin / 'k'
        (kok / 'deploy').mkdir(parents=True)
        self.assertEqual(kur.icindeki(kok, 'deploy/yeni'), kok / 'deploy/yeni')
        (kok / 'deploy/yeni').symlink_to(self.k.dizin / 'baska')
        (kok / 'apps').symlink_to(self.k.dizin)
        for ad in ('deploy/yeni', 'apps/x'):
            with self.assertRaisesRegex(kur.Dur, 'dışarıyı gösteriyor'):
                kur.icindeki(kok, ad)

    def test_kaldir_otomatik_yayini_da_kaldirir(self):
        t = self.k.dizin / 'sistem'
        for yol in ('birim/roofpos-otomatik.timer', 'birim/roofpos-otomatik.service', 'durum/durum.json', 'yedek/a.dump', 'sbin/roofpos-otomatik'):
            (t / yol).parent.mkdir(parents=True, exist_ok=True)
            (t / yol).write_text('x')
        komut = []
        with mock.patch.multiple(kur, OTO_BIRIM=t / 'birim', OTO_DURUM=t / 'durum', OTO_YEDEK=t / 'yedek', OTO_KISAYOL=t / 'sbin/roofpos-otomatik'), \
                mock.patch.object(kur, 'systemctl', lambda *a: komut.append(a)):
            self.k.otomatik_kaldir()
            self.k.otomatik_kaldir()
        self.assertEqual(komut, [('disable', '--now', 'roofpos-otomatik.timer'), ('daemon-reload',)])
        self.assertEqual([p for p in t.rglob('*') if p.is_file()], [])

    def test_kaldirma_onaysiz_calismaz(self):
        for ad in ('.env', 'docker-compose.yml', 'deneme.yml'):
            (self.k.dizin / ad).write_text('')
        with mock.patch.object(kur, 'calistir', side_effect=AssertionError('komut çalıştı')), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(kur.Dur, 'hiçbir şey silinmedi'):
                self.k.kaldir(onay=lambda _: 'evet')

    def kalan_sina(self, dosya, onay, kutu_var=True):
        silinen = []
        kutu = {'Name': '/roofpos-deneme-postgres-1', 'Id': 'k1', 'State': {'StartedAt': 'x'},
                'Config': {'Labels': {'com.docker.compose.project': kur.PROJE, 'com.docker.compose.project.config_files': dosya}}}
        komsu = {'Name': '/kasa-api-1', 'Id': 'k2', 'State': {'StartedAt': 'x'}, 'Config': {'Labels': {'com.docker.compose.project': 'kasa'}}}

        def sahte(*komut, **_):
            if komut[1] == 'ps': return 'k1' if '-a' in komut and kutu_var else 'k1 k2' if kutu_var else 'k2' * ('-a' not in komut)
            if komut[1] == 'inspect': return kur.json.dumps([{'k1': kutu, 'k2': komsu}[i] for i in komut[2:]])
            if komut[2] == 'ls':
                if komut[1] == 'image': return '' if '-q' in komut else f'isletme-api:{TAG}\nroofpos-deneme-api:{TAG}\nkasa-api:{TAG}'
                self.assertIn(f'label=com.docker.compose.project={kur.PROJE}', komut)
                if not kutu_var: return ''
                return {'volume': 'roofpos-deneme_pgdata', 'network': 'roofpos-deneme_ic'}[komut[1]]
            silinen.append(komut[1:])
            return ''
        with mock.patch.object(kur, 'calistir', sahte), mock.patch.object(kur, 'kopsa_da_surdur'), \
                mock.patch.object(kur, 'KOK', self.k.dizin), contextlib.redirect_stdout(io.StringIO()):
            try:
                self.k.kaldir(onay=lambda _: onay)
            finally:
                self.silinen = silinen

    def test_ayari_kaybolan_kurulum_kaldirilabilir(self):
        self.kalan_sina(str(self.k.dizin / 'deneme.yml'), kur.PROJE)
        self.assertEqual(self.silinen, [('rm', '-f', 'roofpos-deneme-postgres-1'), ('volume', 'rm', 'roofpos-deneme_pgdata'),
                                        ('network', 'rm', 'roofpos-deneme_ic'), ('image', 'rm', f'roofpos-deneme-api:{TAG}'),
                                        ('image', 'prune', '-f', '--filter', 'label=' + kur.IZ)])

    def test_derlemede_birakilan_kurulum_kaldirilabilir(self):
        # Kapsayıcı ve ayar yokken de derlenmiş imajlar, ara katmanlar ve kaynak kopyası gigabaytlarca yer tutar.
        (self.k.dizin / 'derleme-x').mkdir()
        self.kalan_sina('', kur.PROJE, kutu_var=False)
        self.assertEqual(self.silinen, [('image', 'rm', f'roofpos-deneme-api:{TAG}'), ('image', 'prune', '-f', '--filter', 'label=' + kur.IZ)])
        self.assertFalse((self.k.dizin / 'derleme-x').exists())

    def test_ayari_bozuk_kurulum_da_kaldirilabilir(self):
        for ad in ('.env', 'docker-compose.yml', 'deneme.yml', 'gecici-x'):
            (self.k.dizin / ad).write_text('')
        with mock.patch.object(self.k, 'dc', side_effect=kur.Dur('ayar okunamadı')):
            self.kalan_sina(str(self.k.dizin / 'deneme.yml'), kur.PROJE)
        self.assertIn(('volume', 'rm', 'roofpos-deneme_pgdata'), self.silinen)
        self.assertEqual(list(self.k.dizin.iterdir()), [])

    def test_ayari_kaybolan_kurulum_baskasininsa_ya_da_onaysizsa_silinmez(self):
        for dosya, onay in (('/baska/docker-compose.yml', kur.PROJE), (str(self.k.dizin / 'deneme.yml'), 'evet')):
            with self.assertRaises(kur.Dur):
                self.kalan_sina(dosya, onay)
            self.assertEqual(self.silinen, [])

    def test_hata_ciktisi_gizli_bilgi_tasimaz(self):
        with self.assertRaises(kur.Dur) as h:
            kur.calistir('sh', '-c', 'cat; echo gizli-cikti >&2; exit 3', girdi='gizli-parola')
        self.assertNotIn('gizli', str(h.exception))

    def test_kesilen_yenileme_tamam_sayilmaz(self):
        # Örnek işletme kurulurken komut düşerse işaret kalmaz, arkada kalan kapsayıcı durdurulur.
        self.k.dizin.joinpath('ornek-isletme').write_text('eski')
        silinen = []
        artik = [{'Id': 'r1', 'Config': {'Labels': {'com.docker.compose.oneoff': 'True'}}},
                 {'Id': 'a1', 'Config': {'Labels': {'com.docker.compose.oneoff': 'False'}}}]
        with mock.patch.object(self.k, 'kapsayicilar', side_effect=[[], [], artik]), \
                mock.patch.object(self.k, 'dc', side_effect=kur.Dur('süre doldu')), \
                mock.patch.object(kur, 'calistir', lambda *k, **_: silinen.append(k)), contextlib.redirect_stdout(io.StringIO()):
            with mock.patch.object(kur, 'bellek', lambda: {'MemAvailable': 1600}), self.assertRaisesRegex(kur.Dur, 'boş bellek yetersiz'):
                self.k.ornek_isletme(8120, ('mavi kapi 4412', 'sari pencere 87'))
            with mock.patch.object(kur, 'bellek', lambda: {'MemAvailable': 5000}), self.assertRaisesRegex(kur.Dur, 'süre doldu'):
                self.k.ornek_isletme(8120, ('mavi kapi 4412', 'sari pencere 87'), sifirla=True)
        self.assertEqual(silinen, [('docker', 'rm', '-f', 'r1')])
        self.assertFalse((self.k.dizin / 'ornek-isletme').exists())

    def test_veritabani_cakismasi_yinelenir_baska_hata_yinelenmez(self):
        for metin, sonuc, sayi in (('deadlock detected', 'tamam', 3), ('deadlock detected', 'hep', 4), ('başka hata', 'hep', 1)):
            cagri = []

            def dc(*komut, gunluk, ek, **_):
                self.assertNotIn('--pull', komut)  # `compose run --pull` 2.33 öncesinde yok
                cagri.append(ek)
                gunluk.write_text(metin)
                if sonuc == 'hep' or len(cagri) < 3:
                    raise kur.Dur('dolum başarısız')
            with self.subTest(metin=metin, sonuc=sonuc), mock.patch.multiple(self.k, dc=dc, yarim_isi_durdur=lambda: None, giris_sina=mock.Mock(), doluluk_sina=mock.Mock()), \
                    mock.patch.object(kur, 'bellek', lambda: {'MemAvailable': 5000}), mock.patch.object(kur.time, 'sleep'), contextlib.redirect_stdout(io.StringIO()):
                with contextlib.nullcontext() if sonuc == 'tamam' else self.assertRaisesRegex(kur.Dur, 'dolum başarısız'):
                    self.k.ornek_isletme(8120, ('mavi kapi 4412', 'sari pencere 87'))
                self.assertEqual(cagri, [{'API_SINIRI': '1024m'}] * sayi)
                self.assertEqual((self.k.dizin / 'ornek-isletme').exists(), sonuc == 'tamam')

    def test_listelenirken_silinen_kapsayici_isi_durdurmaz(self):
        yanit = iter(['a b', kur.Dur('yok'), 'a', kur.json.dumps([{'Name': '/a', 'Id': 'a', 'State': {'StartedAt': 'x'}, 'Config': {'Labels': None}}])])

        def sahte(*_, **__):
            y = next(yanit)
            if isinstance(y, Exception):
                raise y
            return y
        with mock.patch.object(kur, 'calistir', sahte), mock.patch.object(kur.time, 'sleep'):
            self.assertEqual(self.k.komsular(), {'/a': ('a', 'x')})

    def test_kaldir_suren_islemi_durdurur(self):
        # Bağlantısı kopmuş kurulum SIGHUP'ı yok sayar; onu durdurmanın yolu kaldir'dır.
        kilit = self.k.dizin / 'kilit'
        kod = ("import sys,time;sys.path.insert(0,sys.argv[2]);import kur,signal;signal.signal(signal.SIGTERM,kur.kes)\n"
               "f=open(sys.argv[1],'a+');kur.kilitle(f,False);signal.signal(signal.SIGHUP,signal.SIG_IGN)\n"
               # 'hazir' try'ın içinde yazılır: dışında yazılsa durdurma, çocuk try'a girmeden gelebilirdi.
               "try:\n  print('hazir',flush=True)\n  try:time.sleep(60)\n  except kur.Dur:time.sleep(60)\nexcept KeyboardInterrupt:kur.os._exit(7)")
        p = sp.Popen([kur.sys.executable, '-B', '-c', kod, kilit, kur.BURASI, 'kur.py'], stdout=sp.PIPE)
        self.addCleanup(p.stdout.close)
        self.addCleanup(p.kill)
        p.stdout.readline()
        p.send_signal(kur.signal.SIGHUP)
        with open(kilit, 'a+') as f, mock.patch.object(kur, 'KOK', self.k.dizin), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(kur.Dur, 'zaten sürüyor'):
                kur.kilitle(f, False)
            with self.assertRaisesRegex(kur.Dur, 'Onaylanmadı'):
                kur.kilitle(f, True, onay=lambda _: 'hayır')
            self.assertIsNone(p.poll())
            kur.kilitle(f, True, onay=lambda _: 'durdur')
            self.assertEqual(p.wait(10), 7)
            self.assertEqual(kilit.read_text(), str(kur.os.getpid()))

    def test_hata_gunlugunde_parola_kalmaz(self):
        yol = self.k.dizin / 'x.log'
        with self.assertRaisesRegex(kur.Dur, 'Ayrıntı: ') as h:
            kur.calistir('sh', '-c', 'cat; echo neden >&2; exit 3', girdi='mavi kapi 4412\nsari pencere 87\n', gunluk=yol)
        self.assertNotIn('neden', str(h.exception))
        self.assertIn('neden', yol.read_text())
        self.assertNotRegex(yol.read_text(), 'mavi|sari')
        self.assertEqual(yol.stat().st_mode & 0o777, 0o600)

    def test_eski_surum_imajlari_yalniz_bizimkiler(self):
        silinen = []

        def sahte(*komut, **_):
            if komut[1:3] == ('image', 'ls'):
                return '\n'.join(f'{a}:{e}' for a in ('roofpos-deneme-api', 'isletme-api', 'kasa-web', 'node') for e in (TAG, 'b' * 12))
            silinen.append(komut[1:])
            return ''
        with mock.patch.object(kur, 'calistir', sahte):
            self.k.eski_imajlar(TAG)
        self.assertEqual(silinen, [('image', 'rm', 'roofpos-deneme-api:' + 'b' * 12), ('image', 'prune', '-f', '--filter', 'label=' + kur.IZ)])
        silinen.clear()
        with mock.patch.object(kur, 'calistir', sahte):
            self.k.eski_imajlar(TAG, 'b' * 12)  # geri dönüş için önceki sürüm de saklanır
        self.assertEqual(silinen, [('image', 'prune', '-f', '--filter', 'label=' + kur.IZ)])

    def test_birakilan_derlemede_compose_kapsayicisi_silinmez(self):
        silinen = []
        kutular = [{'Id': 'yarim', 'Config': {'Labels': {}}}, {'Id': 'api', 'Config': {'Labels': {'com.docker.compose.project': kur.PROJE}}}]

        def sahte(*komut, **_):
            if komut[1] == 'ps':
                self.assertIn('label=' + kur.IZ, komut)
                return 'yarim api'
            if komut[1] == 'inspect':
                return kur.json.dumps(kutular)
            silinen.append(komut[1:])
        with mock.patch.object(kur, 'calistir', sahte):
            self.k.artik_kapsayici()
        self.assertEqual(silinen, [('rm', '-f', 'yarim')])

    def test_ornek_parola_depodakiyle_ayni(self):
        kaynak = (kur.BURASI / '../../../apps/api/src/demo/demo-data.ts').read_text()
        self.assertIn(f"DEMO_PASSWORD = '{kur.ORNEK_PAROLA}'", kaynak)

    def test_parola_sorusu(self):
        yanit = iter(['kisa', 'mavi kapı 4412', 'mavi kapi 4412 '])
        with mock.patch.object(kur.getpass, 'getpass', lambda _: next(yanit)), contextlib.redirect_stdout(io.StringIO()) as c, \
                self.assertRaisesRegex(kur.Dur, 'Parola belirlenmedi'):
            kur.parola_sor('Sahip')
        self.assertEqual(c.getvalue().count('Yalnız İngilizce harf'), 2)
        yanit = iter([kur.ORNEK_PAROLA, 'mavi kapi 4412', 'mavi kapi 4412'])
        with mock.patch.object(kur.getpass, 'getpass', lambda _: next(yanit)), contextlib.redirect_stdout(io.StringIO()) as c:
            self.assertEqual(kur.parola_sor('Sahip'), 'mavi kapi 4412')
        self.assertNotIn('mavi', c.getvalue())


if __name__ == '__main__':
    unittest.main()
