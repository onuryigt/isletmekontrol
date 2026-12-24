"""hq.py sınamaları. Gerçek sunucuya, docker'a ve ağa dokunmaz.

  python3 -B deploy/roofpos/deneme/test_hq.py

Kapsayıcıda çalışan kodun gerçek veritabanı sınaması: apps/api/test/hq-acilis.e2e-spec.ts
"""
import contextlib
import io
import json
import os
from pathlib import Path
import signal
import subprocess as sp
import tempfile
import unittest
from unittest import mock

import hq
import kur
import otomatik

BENIM = kur.KAYNAK.name
SAHIP = 'sahip@theroofglobal.com'
BAGLANTI = 'https://hq.roofpos.com/sifre-yenile#kayit.gizli-deger'
YENI = {'sahip': None, 'kisi': None}
KISI = {'rol': 'ADMIN', 'kapali': False, 'dogrulanmis': True, 'parola': False, 'telefon': False, 'uye': False}


class Acilis(unittest.TestCase):
    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.t = Path(gecici.name)
        (self.t / 'opt').mkdir()
        (self.t / 'opt/.env').write_text(f'IMAGE_TAG={BENIM[:12]}\nPOSTGRES_USER=u\nPOSTGRES_DB=d\n')
        self.haller, self.sonuc, self.kosulan, self.bellek, self.yayimda = [YENI], {'hq': 'HQ_TEAM_ETKIN', 'baglanti': BAGLANTI}, [], 4000, True
        for y in (mock.patch.multiple(kur, KOK=self.t, OTO_DURUM=self.t / 'durum', KILIT=str(self.t / 'kilit'), GUNLUK=None,
                                      calistir=self.calistir, bellek=lambda: {'MemAvailable': self.bellek}),
                  mock.patch.object(kur.Kurulum, 'kaynak_dogrula', lambda _: BENIM),
                  mock.patch.object(hq, 'adresleri_topla', lambda: ({'x': 1}, self.sorunlar)),
                  mock.patch.object(hq.time, 'sleep', lambda _: None),
                  mock.patch.dict(os.environ, {'ROOFPOS_DENEME_DIZIN': str(self.t / 'opt')})):
            y.start()
            self.addCleanup(y.stop)
        self.sorunlar = []
        eski = signal.getsignal(signal.SIGHUP)
        self.addCleanup(signal.signal, signal.SIGHUP, eski)

    def calistir(self, *komut, girdi=None, **_):
        komut = [str(x) for x in komut]
        if 'psql' in komut:
            hal = self.haller.pop(0) if len(self.haller) > 1 else self.haller[0]
            if isinstance(hal, Exception):
                raise hal
            return json.dumps(hal)
        if 'merge-base' in komut:
            if not self.yayimda:
                raise kur.Dur('git merge-base başarısız (1)')
            return ''
        if komut[1] == 'ps':
            return ''
        self.assertEqual(komut[:2], ['docker', 'compose'], komut)
        ek = Path(komut[komut.index('run') - 1])
        self.kosulan.append((komut, json.loads(girdi), ek.read_text(), ek))
        if isinstance(self.sonuc, Exception):
            raise self.sonuc
        return json.dumps(self.sonuc)

    def ac(self, *yanitlar):
        yanitlar = list(yanitlar)
        cikti = io.StringIO()
        with contextlib.redirect_stdout(cikti):
            try:
                hq.Hq().ac(lambda _: yanitlar.pop(0))
                self.hata = None
            except kur.Dur as hata:
                self.hata = str(hata)
        self.assertFalse(yanitlar, 'Sorulmayan yanıt kaldı')
        self.assertFalse((self.t / 'opt' / hq.EK_DOSYA).exists())
        return cikti.getvalue()

    def dokunulmadi(self, ileti):
        self.assertRegex(self.hata or '', ileti)
        self.assertEqual(self.kosulan, [])

    def test_ilk_acilis(self):
        cikti = self.ac('yanlis@gmail.com', ' Sahip@TheRoofGlobal.com ', 'Şirket  Sahibi', 'evet')
        self.assertIsNone(self.hata)
        self.assertIn('HQ yalnız @theroofglobal.com', cikti)
        (komut, girdi, ek, _), = self.kosulan
        self.assertEqual((girdi['eposta'], girdi['ad'], girdi['uye']), (SAHIP, 'Şirket Sahibi', False))
        self.assertNotIn(SAHIP, ' '.join(komut))
        # Bağlantı docker günlüğüne düşmesin: tek seferlik kapsayıcının günlüğü kapalı.
        self.assertIn('driver: none', ek)
        self.assertLess(komut.index('-f'), komut.index('run'))
        self.assertEqual(komut[komut.index('run'):-1], ['run', '--rm', '--no-deps', '-T', 'migrate', 'node', '-e'])
        self.assertIn('HQ açıldı.', cikti)
        self.assertEqual(cikti.count(BAGLANTI), 1)
        self.assertLess(cikti.index('Google Authenticator'), cikti.index(BAGLANTI))
        self.assertTrue(cikti.endswith('SONUÇ: HQ AÇIK.\n'))

    def test_baglanti_hicbir_dosyada_yok(self):
        with mock.patch.object(kur, 'GUNLUK', self.t / 'kur.log'):
            self.ac(SAHIP, 'Şirket Sahibi', 'evet')
        self.assertTrue((self.t / 'kur.log').is_file())
        for dosya in filter(Path.is_file, self.t.rglob('*')):
            self.assertNotIn('gizli-deger', dosya.read_text(), dosya)

    def test_yineleme(self):
        self.haller = [{'sahip': SAHIP, 'kisi': {**KISI, 'parola': True, 'telefon': True}}]
        self.sonuc['hq'] = 'HQ_ZATEN_ETKIN'
        cikti = self.ac(SAHIP)  # ad ve onay sorulmaz
        self.assertIsNone(self.hata)
        self.assertIsNone(self.kosulan[0][1]['ad'])
        for beklenen in ('HQ zaten açıktı', 'Parolanızı biliyorsanız', '6 haneli kodu yazın', BAGLANTI):
            self.assertIn(beklenen, cikti)
        self.assertNotIn('Google Authenticator kurun', cikti)

    def test_yarida_kalan_hesap_surer(self):
        self.haller = [{'sahip': None, 'kisi': KISI}]
        self.assertIn('HQ açıldı.', self.ac(SAHIP))
        self.assertIsNone(self.kosulan[0][1]['ad'])

    def test_isletmeye_uye_sahibe_baglanti_verilmez(self):
        self.haller = [{'sahip': SAHIP, 'kisi': {**KISI, 'parola': True, 'uye': True}}]
        self.sonuc = {'hq': 'HQ_ZATEN_ETKIN'}
        cikti = self.ac(SAHIP)
        self.assertTrue(self.kosulan[0][1]['uye'])
        self.assertIn('işletme panelindeki parolanızla', cikti)
        self.assertNotIn('Aşağıdaki bağlantı', cikti)

    def test_yanlis_eposta(self):
        self.ac('a@gmail.com', "x'--@theroofglobal.com", 'şirket@theroofglobal.com')
        self.dokunulmadi('Geçerli bir e-posta')

    def test_onaylanmazsa_dokunulmaz(self):
        self.ac(SAHIP, 'Şirket Sahibi', 'hayır')
        self.dokunulmadi('hiçbir şey değişmedi')

    def test_uygun_olmayan_hesap(self):
        for hal, ileti in (({'sahip': 'onur@theroofglobal.com', 'kisi': None}, r'başka bir e-postayla açılmış \(on\*\*\*@'),
                           ({'sahip': None, 'kisi': {**KISI, 'rol': None}}, 'sıradan bir kullanıcı'),
                           ({'sahip': None, 'kisi': {**KISI, 'rol': 'SUPPORT'}}, 'etkin değil'),
                           ({'sahip': None, 'kisi': {**KISI, 'kapali': True}}, 'etkin değil'),
                           (kur.Dur('docker compose exec başarısız (1)'), 'veritabanı okunamadı')):
            with self.subTest(ileti):
                self.haller = [hal]
                self.ac(SAHIP)
                self.dokunulmadi(ileti)

    def test_yarida_kalirsa_ne_yapildigi_yazilir(self):
        for sonuc in ({'hata': 'hq.roofpos.com giriş sayfası açılmıyor. Değişiklik yapılmadı.'}, kur.Dur('hesap betiği başarısız (1)')):
            with self.subTest(str(sonuc)):
                self.kosulan.clear()
                self.haller, self.sonuc, self.sorunlar = [YENI, {'sahip': None, 'kisi': KISI}], sonuc, ['hq.roofpos.com: SSLCertVerificationError']
                self.assertNotIn('HQ AÇIK', self.ac(SAHIP, 'Şirket Sahibi', 'evet'))
                self.assertIn('hesap açık, HQ AÇILMADI, parola bağlantısı VERİLMEDİ', self.hata)
                self.assertIn('SSLCertVerificationError', self.hata)

    def test_eski_surumde_baslamaz(self):
        (self.t / 'opt/.env').write_text('IMAGE_TAG=0123456789ab\nPOSTGRES_USER=u\nPOSTGRES_DB=d\n')
        self.yayimda = False
        self.ac()
        self.dokunulmadi('Site henüz gereken sürümde değil')
        self.yayimda = True
        self.ac(SAHIP, 'Şirket Sahibi', 'evet')
        self.assertIsNone(self.hata)

    def test_guncelleme_surerken_ve_az_bellekte_baslamaz(self):
        with open(kur.KILIT, 'a+') as baska:
            kur.fcntl.flock(baska, kur.fcntl.LOCK_EX)
            self.ac(SAHIP, 'Şirket Sahibi', 'evet')
            self.dokunulmadi('güncelleniyor')
        kur.OTO_DURUM.mkdir()
        (kur.OTO_DURUM / 'gecis.json').write_text('{}')
        self.ac(SAHIP, 'Şirket Sahibi', 'evet')
        self.dokunulmadi('Yarım kalan')
        (kur.OTO_DURUM / 'gecis.json').unlink()
        self.bellek = 700
        self.ac(SAHIP, 'Şirket Sahibi', 'evet')
        self.dokunulmadi('boş bellek az')

    def test_ekransiz_calismaz(self):
        r = sp.run(['python3', '-IB', Path(hq.__file__)], stdin=sp.DEVNULL, stdout=sp.PIPE)
        self.assertEqual(r.returncode, 1)
        self.assertIn('SONUÇ: TAMAMLANMADI.', r.stdout.decode())


class Adresler(unittest.TestCase):
    def topla(self, getir):
        with mock.patch.object(hq, 'getir', getir), mock.patch.object(hq.time, 'sleep', lambda _: None):
            return hq.adresleri_topla()

    def test_denetimin_soracagi_butun_yanitlar(self):
        sayfa = '<script type="module" crossorigin src="/assets/index-x1.js"></script>'
        yanitlar, sorunlar = self.topla(lambda ad, yol, koken='': {'durum': 200, 'tur': 't', 'metin': sayfa if yol == '/giris' else 'x' * 999})
        self.assertEqual(sorunlar, [])
        self.assertEqual(set(yanitlar), {f'https://{ad}{yol}' for ad in hq.ADRESLER for yol in (
            '/giris ', '/assets/index-x1.js ', '/runtime-config.js ', '/api/health/ready https://hq.roofpos.com', '/api/health/ready https://team.roofpos.com')})
        self.assertEqual(len(yanitlar['https://hq.roofpos.com/assets/index-x1.js ']['metin']), 200)

    def test_ulasilamayan_adres(self):
        def getir(ad, *_):
            raise hq.ssl.SSLCertVerificationError('x') if ad.startswith('hq') else ConnectionRefusedError()
        self.assertEqual(self.topla(getir), ({}, ['hq.roofpos.com: SSLCertVerificationError', 'team.roofpos.com: ConnectionRefusedError']))


class Yayin(unittest.TestCase):
    def test_otomatik_yayini_durdurmaz(self):
        """Bu dosya onaylı kopyanın çalışması için gerekli değildir; değişmesi yeni onay istetmemeli."""
        self.assertNotIn(otomatik.BENIM + 'hq.py', otomatik.BAGIMLI)

    def test_sabitler_betiklerle_ayni(self):
        betikler = kur.KAYNAK / 'apps/api/scripts'
        self.assertIn(f"'{hq.PAROLASIZ}'", (betikler / 'platform-admin.js').read_text())
        self.assertIn('@theroofglobal\\.com', (betikler / 'roofpos-owner.js').read_text())


if __name__ == '__main__':
    unittest.main()
