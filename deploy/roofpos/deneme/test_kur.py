"""kur.py sınamaları. Gerçek sunucuya ve docker'a dokunmaz.

  python3 -B deploy/roofpos/deneme/test_kur.py
"""
import contextlib
import copy
import io
from pathlib import Path
import re
import tempfile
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
    return {'name': kur.PROJE, 'services': servis, 'networks': {'ic': {'internal': True, 'name': 'roofpos-deneme_ic'}, 'disari': {'name': 'roofpos-deneme_disari'}},
            'volumes': {'pgdata': {'name': 'roofpos-deneme_pgdata'}}}


class Denetle(unittest.TestCase):
    def test_dogru_ayar_gecer(self):
        kur.denetle(ornek_ayar(), TAG, 8120)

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


class Kontrol(unittest.TestCase):
    """docker yanıtları sahte; değiştiren bir komut çağrılırsa sınama düşer."""

    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.k = kur.Kurulum(Path(gecici.name) / 'roofpos-deneme')
        self.konteyner, self.birim, self.imajlar = {}, '', {f'isletme-{a}:{TAG}' for a in kur.IMAJLAR} | {kur.POSTGRES}
        self.bellek = 5152

        def sahte(*komut, **_):
            komut = [str(x) for x in komut]
            if komut[:3] == ['docker', 'compose', 'version']:
                return '2.29.1\n'
            if komut[1] == 'ps':
                proje = next((x.split('=')[-1] for x in komut if x.startswith('label=')), None)
                return proje if self.konteyner.get(proje) else ''
            if komut[1] == 'inspect':
                return kur.json.dumps(self.konteyner[komut[2]])
            if komut[1:3] == ['volume', 'ls']:
                return self.birim
            if komut[1:3] == ['image', 'ls']:
                return 'id' if komut[-1] in self.imajlar else ''
            raise AssertionError('Kontrol sırasında beklenmeyen komut: ' + ' '.join(komut))

        ek = [mock.patch.object(kur, 'calistir', sahte), mock.patch.object(kur.shutil, 'which', lambda ad: ad == 'docker'),
              mock.patch.object(kur.Kurulum, 'kapi_bos', staticmethod(lambda kapi: kapi != 8120)),
              mock.patch.object(kur.shutil, 'disk_usage', lambda _: mock.Mock(free=60 * 2**30))]
        gercek = Path.read_text
        ek.append(mock.patch.object(Path, 'read_text', lambda y, *a, **s: (
            f'MemTotal: {7936 * 1024} kB\nMemAvailable: {self.bellek * 1024} kB\nSwapTotal: 0 kB\nSwapFree: 0 kB' if str(y) == '/proc/meminfo' else gercek(y, *a, **s))))
        for m in ek:
            m.start()
            self.addCleanup(m.stop)

    def calis(self):
        with contextlib.redirect_stdout(io.StringIO()):
            return self.k.kontrol(SHA)

    def kutu(self, servis, calisiyor=True, saglik='healthy', dosya='/baska/docker-compose.yml'):
        return {'Name': '/x', 'State': {'Running': calisiyor, 'Health': {'Status': saglik}},
                'Config': {'Labels': {'com.docker.compose.service': servis, 'com.docker.compose.project.config_files': dosya}}}

    def test_temiz_sunucu(self):
        self.konteyner['kasa'] = [self.kutu('api'), self.kutu('migrate', calisiyor=False)]
        self.assertEqual(self.calis(), (TAG, 8121))
        self.assertFalse(self.k.dizin.exists())

    def test_durma_kosullari(self):
        def kasa_hasta(): self.konteyner['kasa'] = [self.kutu('api', saglik='unhealthy')]
        def kasa_kapali(): self.konteyner['kasa'] = [self.kutu('web', calisiyor=False)]
        def ad_dolu(): self.konteyner[kur.PROJE] = [self.kutu('api')]
        def birim_kalmis(): self.birim = 'roofpos-deneme_pgdata'
        def imaj_yok(): self.imajlar.discard(f'isletme-migrate:{TAG}')
        def bellek_az(): self.bellek = 1200
        for f, neden in [(kasa_hasta, 'sağlıklı değil'), (kasa_kapali, 'sağlıklı değil'), (ad_dolu, 'başka bir proje'),
                         (birim_kalmis, 'ayar dosyası yok'), (imaj_yok, 'İmaj yok'), (bellek_az, 'bellek yetersiz')]:
            with self.subTest(f.__name__):
                self.konteyner, self.birim, self.bellek = {}, '', 5152
                self.imajlar |= {f'isletme-{a}:{TAG}' for a in kur.IMAJLAR}
                f()
                with self.assertRaisesRegex(kur.Dur, neden):
                    self.calis()

    def test_yarim_kurulumda_dolu_kapi_ve_bellek(self):
        # Yalnız veritabanı açık: web'in kapısını bu arada başkası almış olabilir.
        self.k.dizin.mkdir()
        self.k.ayar.write_text('DENEME_PORT=8120\n')
        benim = lambda servis: self.kutu(servis, dosya=str(self.k.dizin / 'deneme.yml'))
        self.konteyner[kur.PROJE] = [benim('postgres')]
        with self.assertRaisesRegex(kur.Dur, 'kapı dolu'):
            self.calis()
        self.konteyner[kur.PROJE] = [benim('postgres'), benim('api'), benim('web')]
        self.assertEqual(self.calis(), (TAG, 8120))
        self.bellek = 1300
        self.calis()
        self.konteyner[kur.PROJE] = [benim('postgres')]
        with self.assertRaisesRegex(kur.Dur, 'bellek yetersiz'):
            self.calis()

    def test_kisa_kimlik(self):
        with self.assertRaisesRegex(kur.Dur, '40 haneli'):
            self.k.kontrol('test/pos')


class Dosyalar(unittest.TestCase):
    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.k = kur.Kurulum(gecici.name)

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

    def test_kaldirma_onaysiz_calismaz(self):
        for ad in ('.env', 'docker-compose.yml', 'deneme.yml'):
            (self.k.dizin / ad).write_text('')
        with mock.patch.object(kur, 'calistir', side_effect=AssertionError('komut çalıştı')), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(kur.Dur, 'hiçbir şey silinmedi'):
                self.k.kaldir(onay=lambda _: 'evet')

    def kalan_sina(self, dosya, onay):
        silinen = []
        kutu = {'Name': '/roofpos-deneme-postgres-1', 'Id': 'k1', 'State': {'StartedAt': 'x'},
                'Config': {'Labels': {'com.docker.compose.project': kur.PROJE, 'com.docker.compose.project.config_files': dosya}}}
        komsu = {'Name': '/kasa-api-1', 'Id': 'k2', 'State': {'StartedAt': 'x'}, 'Config': {'Labels': {'com.docker.compose.project': 'kasa'}}}

        def sahte(*komut, **_):
            if komut[1:3] == ('ps', '-aq'): return 'k1'
            if komut[1] == 'ps': return 'k1 k2'
            if komut[1] == 'inspect': return kur.json.dumps([{'k1': kutu, 'k2': komsu}[i] for i in komut[2:]])
            if komut[2] == 'ls':
                if komut[1] == 'image': return f'isletme-api:{TAG}\nroofpos-deneme-api:{TAG}\nkasa-api:{TAG}'
                self.assertIn(f'label=com.docker.compose.project={kur.PROJE}', komut)
                return {'volume': 'roofpos-deneme_pgdata', 'network': 'roofpos-deneme_ic'}[komut[1]]
            silinen.append(komut[1:])
            return ''
        with mock.patch.object(kur, 'calistir', sahte), contextlib.redirect_stdout(io.StringIO()):
            try:
                self.k.kaldir(onay=lambda _: onay)
            finally:
                self.silinen = silinen

    def test_ayari_kaybolan_kurulum_kaldirilabilir(self):
        self.kalan_sina(str(self.k.dizin / 'deneme.yml'), kur.PROJE)
        self.assertEqual(self.silinen, [('rm', '-f', 'roofpos-deneme-postgres-1'), ('volume', 'rm', 'roofpos-deneme_pgdata'),
                                        ('network', 'rm', 'roofpos-deneme_ic'), ('image', 'rm', f'roofpos-deneme-api:{TAG}')])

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
        with mock.patch.object(kur, 'parola_sor', side_effect=['mavi kapi 4412', 'sari pencere 87']), \
                mock.patch.object(self.k, 'kapsayicilar', side_effect=[[], artik]), \
                mock.patch.object(self.k, 'dc', side_effect=kur.Dur('süre doldu')), \
                mock.patch.object(kur, 'calistir', lambda *k, **_: silinen.append(k)), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(kur.Dur, 'süre doldu'):
                self.k.ornek_isletme(8120, sifirla=True)
        self.assertEqual(silinen, [('docker', 'rm', '-f', 'r1')])
        self.assertFalse((self.k.dizin / 'ornek-isletme').exists())

    def test_hata_gunlugunde_parola_kalmaz(self):
        yol = self.k.dizin / 'x.log'
        with self.assertRaisesRegex(kur.Dur, 'Ayrıntı: ') as h:
            kur.calistir('sh', '-c', 'cat; echo neden >&2; exit 3', girdi='mavi kapi 4412\nsari pencere 87\n', gunluk=yol)
        self.assertNotIn('neden', str(h.exception))
        self.assertIn('neden', yol.read_text())
        self.assertNotRegex(yol.read_text(), 'mavi|sari')
        self.assertEqual(yol.stat().st_mode & 0o777, 0o600)

    def test_ornek_parola_depodakiyle_ayni(self):
        kaynak = (kur.BURASI / '../../../apps/api/src/demo/demo-data.ts').read_text()
        self.assertIn(f"DEMO_PASSWORD = '{kur.ORNEK_PAROLA}'", kaynak)

    def test_parola_sorusu(self):
        yanit = iter(['kisa', kur.ORNEK_PAROLA, 'mavi kapi 4412', 'mavi kapi 4412'])
        with mock.patch.object(kur.getpass, 'getpass', lambda _: next(yanit)), contextlib.redirect_stdout(io.StringIO()) as c:
            self.assertEqual(kur.parola_sor('Sahip'), 'mavi kapi 4412')
        self.assertNotIn('mavi', c.getvalue())


if __name__ == '__main__':
    unittest.main()
