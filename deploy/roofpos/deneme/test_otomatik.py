"""otomatik.py sınamaları. Gerçek sunucuya, docker'a ve GitHub'a dokunmaz.

  python3 -B deploy/roofpos/deneme/test_otomatik.py
"""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import tempfile
import time
import unittest
from unittest import mock

import kur
import otomatik

DEPO = kur.KAYNAK
A, B, C = 'a' * 40, 'b' * 40, 'c' * 40


class Oldur(BaseException):
    """Süreç o anda yok oldu (elektrik, kill -9): hiçbir yakalama çalışmaz."""


class Kural(unittest.TestCase):
    def test_yalniz_ekleyen_gecis(self):
        for sql in ('ALTER TABLE "sale_items" ADD COLUMN "line_no" INTEGER;',
                    'ALTER TABLE x ADD COLUMN a TEXT, ADD COLUMN b NUMERIC(10,2) NOT NULL DEFAULT 0;',
                    '-- DROP TABLE x;\n/* DELETE FROM x; */ CREATE INDEX i ON x(a);',
                    'CREATE TABLE "y" ("id" UUID NOT NULL, a TEXT CHECK (a IN (\'drop; table\'))); CREATE UNIQUE INDEX u ON "y"("id"); '
                    'ALTER TABLE "public"."y" ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON y USING (true); INSERT INTO y VALUES (1);',
                    "CREATE FUNCTION f() RETURNS int AS $$ BEGIN DELETE FROM x; END; $$ LANGUAGE plpgsql; GRANT SELECT ON x TO r;",
                    'CREATE TYPE t AS ENUM (\'a\')', ''):
            self.assertTrue(otomatik.yalniz_ekler(sql), sql)

    def test_supheli_her_sey_uyumsuz_sayilir(self):
        for sql in ('DROP TABLE x', 'ALTER TABLE x DROP COLUMN a', 'ALTER TABLE x ADD COLUMN a TEXT NOT NULL', 'ALTER TABLE x RENAME COLUMN a TO b',
                    'ALTER TABLE x ADD COLUMN a TEXT, DROP COLUMN b', 'ALTER TABLE x ADD COLUMN a INT UNIQUE', 'CREATE UNIQUE INDEX i ON x(a)',
                    'ALTER TABLE x ALTER COLUMN a TYPE INT', 'ALTER TABLE x ADD CONSTRAINT c CHECK (a > 0)', 'UPDATE x SET a = 1', 'DELETE FROM x',
                    "ALTER TYPE t ADD VALUE 'b'", 'CREATE OR REPLACE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql', 'DO $$ BEGIN END $$',
                    'CREATE TRIGGER t BEFORE INSERT ON x EXECUTE FUNCTION f()', 'CREATE POLICY p ON x USING (true)', 'INSERT INTO x VALUES (1)',
                    'REVOKE SELECT ON x FROM r', 'CREATE INDEX CONCURRENTLY i ON x(a)', 'CREATE TABLE y (a INT); DROP TABLE x',
                    'DROP INDEX "i"; CREATE UNIQUE INDEX "i" ON "x"("a", "b")',
                    'CREATE TABLE IF NOT EXISTS x (a INT); ALTER TABLE x DROP COLUMN b'):  # tablo zaten varsa yeni değildir
            self.assertFalse(otomatik.yalniz_ekler(sql), sql)

    def test_kendi_islemi(self):
        self.assertTrue(otomatik.kendi_islemi_var('BEGIN; CREATE TABLE x (a INT); COMMIT;'))
        self.assertTrue(otomatik.kendi_islemi_var('CREATE INDEX CONCURRENTLY i ON x(a)'))
        self.assertFalse(otomatik.kendi_islemi_var('CREATE FUNCTION f() RETURNS trigger AS $x$ BEGIN RETURN NEW; END; $x$ LANGUAGE plpgsql; -- COMMIT;'))

    def test_incelenmis_liste_depodaki_dosyalarla_ayni(self):
        liste = otomatik.uyumlu_liste((kur.BURASI / 'uyumlu-gecisler.txt').read_text())
        self.assertTrue(liste)
        for ad, saglama in liste.items():
            self.assertEqual(hashlib.sha256((DEPO / otomatik.GECISLER / ad / 'migration.sql').read_bytes()).hexdigest(), saglama, ad)

    def test_bagimli_dosyalar_depoda_var(self):
        for ad in otomatik.BAGIMLI:
            self.assertTrue((DEPO / ad).is_file(), ad)


class Ortak(unittest.TestCase):
    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.t = Path(gecici.name)
        self.cikti = io.StringIO()
        for y in (mock.patch.multiple(kur, KOK=self.t, OTO_BIRIM=self.t / 'birim', OTO_DURUM=self.t / 'durum', OTO_YEDEK=self.t / 'yedek',
                                      OTO_KISAYOL=self.t / 'sbin/roofpos-otomatik', KILIT=str(self.t / 'kilit'), GUNLUK=None,
                                      kopsa_da_surdur=lambda: None),
                  mock.patch.dict(os.environ, {'ROOFPOS_DENEME_DIZIN': str(self.t / 'opt')}), contextlib.redirect_stdout(self.cikti)):
            y.__enter__()
            self.addCleanup(y.__exit__, None, None, None)
        (self.t / 'opt').mkdir()
        (self.t / 'opt/ornek-isletme').write_text('x')


class Karar(Ortak):
    """Gerçek git: uzak depo geçici bir klasörde."""

    def setUp(self):
        super().setUp()
        self.uzak = self.t / 'uzak'
        self.uzak.mkdir()
        self.g('init', '-q', '-b', 'test/pos')
        self.g('config', 'uploadpack.allowAnySHA1InWant', 'true')
        for ad in otomatik.BAGIMLI:
            (self.uzak / ad).parent.mkdir(parents=True, exist_ok=True)
            (self.uzak / ad).write_text(ad)
        self.eski = self.isle('eski')
        self.yeni = self.isle('yeni')
        sp.run(['git', 'init', '-q', '--bare', self.t / 'depo.git'], check=True)
        # Bugünkü komut gibi: yalnız kurulu sürüm, geçmişi olmadan.
        sp.run(['git', '-C', self.t / 'depo.git', 'fetch', '-q', '--depth', '1', self.uzak.as_uri(), self.eski], check=True)
        self.asil_depo = otomatik.DEPO
        yama = mock.patch.object(otomatik, 'DEPO', self.uzak.as_uri())
        yama.start()
        self.addCleanup(yama.stop)
        self.kurulu(self.eski)
        self.o = otomatik.Otomatik()
        self.o.pin = self.eski

    def g(self, *a):
        return sp.run(['git', '-C', self.uzak, '-c', 'user.name=x', '-c', 'user.email=x@x', *a], check=True, stdout=sp.PIPE).stdout.decode().strip()

    def isle(self, ad, dosya='uygulama.ts'):
        (self.uzak / dosya).write_text(ad)
        self.g('add', '.')
        self.g('commit', '-q', '-m', ad)
        return self.g('rev-parse', 'HEAD')

    def yayin(self, commit):
        self.g('update-ref', 'refs/heads/release/roofpos', commit)

    def kurulu(self, commit):
        (self.t / 'opt/.env').write_text(f'IMAGE_TAG={commit[:12]}\n')

    def bekle(self, kod, ileti, hedef=None):
        k = self.o.karar()
        self.assertEqual((k[0], k[3]), (kod, hedef), k[1])
        self.assertRegex(k[1], ileti)
        return k[1]

    def test_ileri_yonde_yeni_surum(self):
        self.bekle('BEKLİYOR', 'henüz açılmadı')
        self.yayin(self.eski)
        self.bekle('GÜNCEL', 'kurulu')
        self.yayin(self.yeni)
        self.bekle('YENİ SÜRÜM', self.yeni[:12], self.yeni)
        self.bekle('YENİ SÜRÜM', self.yeni[:12], self.yeni)  # geçmiş tamamlandıktan sonra da
        self.kurulu(self.yeni)
        self.yayin(self.eski)
        self.bekle('GÜNCEL', 'daha yeni')

    def test_onay_komutu_gecmisi_kisaltsa_da_karar_dogru(self):
        self.yayin(self.yeni)
        self.o.karar()  # bütün geçmiş indi
        son = self.isle('daha yeni')
        sp.run(['git', '-C', self.t / 'depo.git', 'fetch', '-q', '--depth', '1', self.uzak.as_uri(), son], check=True)
        self.yayin(son)
        self.bekle('YENİ SÜRÜM', son[:12], son)

    def test_test_dalinda_olmayan_ve_geri_giden_surum_kurulmaz(self):
        self.g('checkout', '-q', '-b', 'yan')
        self.yayin(self.isle('yan'))
        self.bekle('DURDU', 'test dalında')
        self.g('checkout', '-q', 'test/pos')
        self.yayin(self.yeni)
        self.o.durum_yaz(son_uc=self.yeni)
        self.g('checkout', '-q', '-b', 'dal2', self.eski)
        baska = self.isle('başka')
        self.g('checkout', '-q', 'test/pos')
        self.g('merge', '-q', '-s', 'ours', '-m', 'm', baska)
        self.yayin(baska)  # test dalında var, kurulu sürümün devamı; ama yayın dalı yeni'den buraya atlamış
        self.bekle('DURDU', 'ileri yönde ilerlemedi')
        self.kurulu(self.yeni)
        self.bekle('DURDU', 'devamı değil')

    def test_dagitim_dosyasi_degisince_onay_beklenir(self):
        for ad in ('deploy/docker-compose.yml', 'deploy/roofpos/deneme/kur.py'):
            c = self.isle('değişik ' + ad, ad)
        self.yayin(c)
        ileti = self.bekle('ONAY BEKLİYOR', r'docker-compose\.yml, deploy/roofpos/deneme/kur\.py')
        self.assertIn(f'S={c};', ileti)
        self.o.pin = c  # sahip onayladı
        self.bekle('YENİ SÜRÜM', c[:12], c)
        # Belge ya da sınama değişikliği onay istemez.
        self.yayin(self.isle('belge', 'deploy/roofpos/deneme/README.md'))
        self.assertEqual(self.o.karar()[0], 'YENİ SÜRÜM')

    def test_basarisiz_surum_yinelenmez(self):
        self.yayin(self.yeni)
        kayit = {'commit': self.yeni, 'sayi': 1, 'kalici': False, 'neden': 'n', 'sonra': time.time() + 60}
        self.o.durum_yaz(basarisiz=kayit)
        self.bekle('BEKLİYOR', '1. denemede')
        self.o.durum_yaz(basarisiz={**kayit, 'sonra': 0})
        self.bekle('YENİ SÜRÜM', self.yeni[:12], self.yeni)
        self.o.durum_yaz(basarisiz={**kayit, 'kalici': True})
        self.bekle('DURDU', 'yeniden denenmeyecek')
        self.yayin(self.isle('düzeltme'))
        self.assertEqual(self.o.karar()[0], 'YENİ SÜRÜM')

    def test_github_okunamazsa_beklenir(self):
        with mock.patch.object(otomatik, 'DEPO', (self.t / 'yok').as_uri()), self.assertRaisesRegex(otomatik.Bekle, 'GitHub okunamadı'):
            self.o.karar()

    def test_onay_komutu_kabukta_calisir(self):
        """Sahibin yapıştıracağı satır: indirir, açar, betiği çalıştırır; indiremezse de SONUÇ yazar."""
        c = self.isle('import sys\nprint("ÇALIŞTI", sys.argv[1])', 'deploy/roofpos/deneme/otomatik.py')
        komut = lambda x: otomatik.Otomatik.onay_komutu(x).replace('/root/roofpos-kur', str(self.t / 'kök'))
        for _ in range(2):  # kopan bağlantıdan sonra yinelenebilir
            r = sp.run(['bash', '-c', komut(c)], stdout=sp.PIPE, stderr=sp.PIPE)
            self.assertEqual(r.stdout.decode(), 'ÇALIŞTI kur\n', r.stderr)
        r = sp.run(['bash', '-c', komut('d' * 40)], stdout=sp.PIPE, stderr=sp.PIPE)
        self.assertRegex(r.stdout.decode(), r"^SONUÇ: BAŞLAMADI.*GitHub'dan.*\n$")
        self.assertIn(otomatik.Otomatik.onay_komutu('<commit>').replace(otomatik.DEPO, self.asil_depo), (kur.BURASI / 'README.md').read_text())


class Dunya:
    """Sahte sunucu: çalışan sürümler, veritabanı (uygulanan geçişler ve kayıtlar), yedekler.

    Web açıkken her adımda bir satış girilir. Hangi adımda ne bozulursa bozulsun bu satışların hiçbiri kaybolmamalı."""

    def __init__(self, sinama, uyumlu):
        self.s, self.uyumlu = sinama, uyumlu
        self.db = {'sema': {A}, 'satis': set()}
        self.api, self.web, self.sema_ister = A, A, {A: {A}, B: {A, B}}
        self.yedekler, self.adim, self.boz, self.adimlar, self.sayac = {}, 0, {}, [], 0
        self.bozuk_surum = None
        self.pg_bozan = None  # ayarlarıyla veritabanı kapsayıcısı açılmayan sürüm
        self.pg = True

    def olay(self, ad):
        self.adim += 1
        self.adimlar.append(ad)
        self.musteri()
        hata = self.boz.pop(self.adim, None)
        if hata:
            raise hata

    def saglikli(self, surum):
        if surum is None or surum == self.bozuk_surum or not self.sema_ister[surum] <= self.db['sema']:
            return False
        return self.uyumlu or surum == B or B not in self.db['sema']  # uyumsuzda eski uygulama yeni şemada çalışamaz

    def musteri(self):
        if self.web and self.api and self.saglikli(self.api):
            self.sayac += 1
            self.db['satis'].add(self.sayac)

    def kopya(self):
        return {k: set(v) for k, v in self.db.items()}


class Gecis(Ortak):
    def kurulum(self, uyumlu):
        d = Dunya(self, uyumlu)
        for eski in (kur.OTO_DURUM, kur.OTO_BIRIM):
            shutil.rmtree(eski, ignore_errors=True)
        o = otomatik.Otomatik()
        self.o = o
        for ad in otomatik.AYARLAR:
            (self.t / 'opt' / ad).write_text(f'IMAGE_TAG={A[:12]}\n')
        o.k.kaynak_dogrula = lambda: A
        o.k.bak = lambda hedef=None: (hedef, hedef[:12], list(self.engel))
        o.k.dogrula = lambda etiket, kapi: kur.gerek(d.web and d.saglikli(d.api) and d.api[:12] == etiket, 'sağlıksız')
        o.k.derle = lambda c: d.olay('derle')
        o.k.komsular = dict
        o.k.eski_imajlar = lambda *s: self.saklanan.append(s)
        o.k.yarim_isi_durdur = lambda: None
        o.k.hazirla = lambda etiket, kapi: (d.olay('hazirla'), (o.k.ayar).write_text(f'IMAGE_TAG={etiket}\n'))
        o.k.dc = lambda *a, **_: d.olay('dc ' + a[0])
        self.saklanan, self.engel = [], []

        def yedek_al(commit):
            d.olay('yedek')
            ad = f'y{len(d.yedekler)}'
            d.yedekler[ad] = d.kopya()
            return ad

        def prova(yedek, yeni, plan):
            d.olay('prova')
            return {}

        def goc(yeni, coz, prova=None):
            d.olay('goc')
            d.db['sema'].add(yeni)
            d.olay('goc bitti')

        def oturum_kes(**_):
            kur.gerek(d.pg, 'veritabanı kapalı')

        def postgres_ac():
            d.pg = d.pg_bozan is None or d.pg_bozan[:12] not in o.k.ayar.read_text()
            kur.gerek(d.pg, 'veritabanı açılmadı')

        def ac_api(etiket):
            surum = {A[:12]: A, B[:12]: B}[etiket]
            self.assertIn(etiket, o.k.ayar.read_text())
            d.olay('api kapanır')
            d.api = None
            d.olay('api açılır')
            d.api = surum
            kur.gerek(d.saglikli(surum), 'API hazır olmadı')

        def ac_web(etiket):
            d.olay('web')
            d.web = {A[:12]: A, B[:12]: B}[etiket]
            d.musteri()
            d.olay('web sınanır')
            kur.gerek(d.saglikli(d.api) and d.api[:12] == etiket, 'sağlam açılmadı')

        def durdur():
            d.olay('durdur')
            d.web = d.api = None

        def geri_yukle(g):
            if g.get('geri') == 'bitti':
                return
            d.olay('geri yükle')
            kur.gerek(d.pg, 'veritabanı kapalı')
            self.assertIsNone(d.web, 'kapı açıkken geri yüklenemez')
            d.db = {k: set(v) for k, v in d.yedekler[g['yedek']].items()}
            d.olay('geri yüklendi')
            o.gecis_yaz(g, geri='bitti')

        def sina(etiket):
            d.olay('kapalı sınama')
            self.assertIsNone(d.web)
            kur.gerek(d.saglikli(d.api), 'kapalı sınama geçmedi')
        for ad, f in dict(yedek_al=yedek_al, yedek_yolu=lambda ad: kur.gerek(ad in d.yedekler, 'Yedek bulunamadı'), prova=prova, goc=goc, ac_api=ac_api, ac_web=ac_web, durdur=durdur, geri_yukle=geri_yukle,
                          kapali_kapida_sina=sina, yeni_ayar=lambda _: False, yedek_yeri=lambda: None, db_sil=lambda *_: None,
                          adlar=lambda: ('a', 'b', 'c', 'd'), oturum_kes=oturum_kes, postgres_ac=postgres_ac, web_acik=lambda: bool(d.web), eski_yedekler=lambda *_: None,
                          gecis_plani=lambda _: {'bekleyen': {B: ''}, 'uyumsuz': [] if uyumlu else [B], 'yarim': {}},
                          uclar=lambda: {otomatik.YAYIN: B}, karar=self.karar).items():
            setattr(o, ad, f)
        o.durum_yaz(kurulu=A)
        return d, o

    def karar(self):
        """Gerçek karar Karar sınıfında; burada yalnız kurulu mu, denenir mi."""
        kurulu, b = self.o.kurulu(), self.o.durum.get('basarisiz') or {}
        if kurulu == B or b.get('commit') == B and b['kalici']:
            return ('GÜNCEL' if kurulu == B else 'DURDU'), '', B, None
        return 'YENİ SÜRÜM', '', B, B

    def bak(self, d, o, iz):
        """Site açık, sürüm ile şema uyumlu, girilen her satış duruyor, yarım kayıt yok."""
        self.assertTrue(d.web and d.api and d.web == d.api, iz)
        self.assertTrue(d.saglikli(d.api), iz)
        self.assertEqual(d.db['satis'], set(range(1, d.sayac + 1)), iz)
        self.assertFalse(o.gecis_dosyasi.exists(), iz)
        self.assertEqual(o.kurulu(), d.api, iz)

    def test_duzgun_gecis(self):
        for uyumlu in (True, False):
            d, o = self.kurulum(uyumlu)
            self.assertEqual(o.yokla(), 0)
            self.bak(d, o, d.adimlar)
            self.assertEqual(d.api, B)
            self.assertEqual(o.durum['onceki']['commit'], A)
            self.assertEqual(o.durum['onceki']['yedek'], 'y0' if uyumlu else 'y1')
            self.assertEqual(self.saklanan[-1], (B[:12], A[:12]))
            # Derleme, yedek ve prova site açıkken; uyumluysa geçiş de. Uyumsuzda önce kapı kapanır, sonra son yedek alınır.
            sira = d.adimlar[:d.adimlar.index('web')]
            self.assertEqual(sira, ['derle', 'yedek', 'prova'] + (['hazirla', 'goc', 'goc bitti', 'api kapanır', 'api açılır'] if uyumlu else
                                    ['durdur', 'yedek', 'hazirla', 'goc', 'goc bitti', 'api kapanır', 'api açılır', 'kapalı sınama']))

    def test_her_adimda_hata(self):
        """n. adım hata verir: site hemen, tek çalıştırmada açık bir sürüme döner; veri kaybolmaz."""
        for uyumlu in (True, False):
            n = 0
            while True:
                n += 1
                d, o = self.kurulum(uyumlu)
                d.boz = {n: kur.Dur('bozuldu')}
                with self.subTest(uyumlu=uyumlu, n=n):
                    try:
                        o.yokla()
                    except kur.Dur:
                        self.assertTrue(o.durum['basarisiz']['commit'] == B)
                    iz = (uyumlu, n, d.adimlar)
                    self.bak(d, o, iz)
                    if d.boz:
                        self.assertEqual(d.api, B)
                if d.boz:
                    break
            self.assertGreater(n, 8)

    def test_her_adimda_olen_surec(self):
        """n. adımda süreç ölür; zamanlayıcının sonraki bakışları siteyi toparlar."""
        for uyumlu in (True, False):
            for ikinci in (None, 1, 2, 3, 4):  # toparlarken de bir kez daha ölebilir
                n = 0
                while True:
                    n += 1
                    d, o = self.kurulum(uyumlu)
                    d.boz = {n: Oldur()}
                    if ikinci:
                        d.boz[n + ikinci] = Oldur()
                    bozuldu = 0
                    for _ in range(4):
                        try:
                            o.yokla()
                        except Oldur:
                            bozuldu += 1
                    with self.subTest(uyumlu=uyumlu, n=n, ikinci=ikinci):
                        self.bak(d, o, d.adimlar)
                        self.assertEqual(d.api, B)
                    if not bozuldu:
                        break

    def test_bozuk_surum_geri_alinir_ve_yinelenmez(self):
        for uyumlu in (True, False):
            d, o = self.kurulum(uyumlu)
            d.bozuk_surum = B
            with self.assertRaisesRegex(otomatik.Kalici, 'dönüldü'):
                o.yokla()
            self.bak(d, o, d.adimlar)
            self.assertEqual(d.api, A)
            self.assertEqual(B in d.db['sema'], uyumlu)  # uyumluysa yeni şema kalır, uyumsuzsa yedek yüklenir
            n = len(d.adimlar)
            self.assertTrue(o.yokla())
            self.assertEqual(len(d.adimlar), n)

    def test_kapi_acildiktan_sonra_yedek_kendiliginden_yuklenmez(self):
        d, o = self.kurulum(False)
        asil = o.ac_web

        def ac_web(etiket):  # içeride sağlamdı, açılınca bozuldu; arada satış girildi
            if etiket == B[:12]:
                asil(etiket)
                d.bozuk_surum = B
            raise kur.Dur('sağlam açılmadı')
        o.ac_web = ac_web
        with self.assertRaisesRegex(otomatik.Elle, 'girilenleri siler'):
            o.yokla()
        satis = set(d.db['satis'])
        for _ in range(5):
            with self.assertRaises(otomatik.Elle):
                o.yokla()
        self.assertEqual(d.db['satis'], satis)
        self.assertNotIn('geri yükle', d.adimlar)
        self.assertEqual(d.web, B)
        # Sahip karar verir: önce bugünkü hâlin yedeği alınır, onaysız bir şey değişmez.
        o.k.eksik_imajlar = lambda _: []
        o.psql = lambda *_: '3'
        g = json.loads(o.gecis_dosyasi.read_text())
        o.gecis_yaz(g, yedek='20261223T100000Z-' + A[:12] + '.dump')
        d.yedekler[g['yedek']] = d.yedekler['y1']
        o.ac_web = asil
        with self.assertRaisesRegex(kur.Dur, 'Onaylanmadı'):
            o.geri_al(onay=lambda _: 'evet')
        self.assertEqual(d.db['satis'], satis)
        o.geri_al(onay=lambda _: 'geri al')
        self.assertIn('3 satış', self.cikti.getvalue())
        self.assertTrue(any(satis <= y['satis'] for y in d.yedekler.values()))  # silinenler dosyada duruyor
        self.assertEqual((d.api, d.web, B in d.db['sema']), (A, A, False))
        self.assertTrue(o.durum['basarisiz']['kalici'])

    def test_veritabani_kapsayicisi_acilmazsa_eski_ayarla_acilir(self):
        d, o = self.kurulum(False)
        d.pg_bozan, o.yeni_ayar = B, lambda _: True
        with self.assertRaisesRegex(otomatik.Kalici, 'dönüldü'):
            o.yokla()
        self.bak(d, o, d.adimlar)
        self.assertEqual((d.api, d.pg), (A, True))

    def test_arada_acilan_siteye_yedek_yuklenmez(self):
        """Geçiş yarıda öldü, site başka yoldan açıldı ve satış girildi: toparlama o satışları silemez."""
        d, o = self.kurulum(False)
        d.boz = {8: Oldur()}
        with self.assertRaises(Oldur):
            o.yokla()
        self.assertEqual(json.loads(o.gecis_dosyasi.read_text())['asama'], 'gecis')
        d.db['sema'].add(B)
        d.web = d.api = B
        d.musteri()
        o.yokla()
        self.bak(d, o, d.adimlar)
        self.assertNotIn('geri yükle', d.adimlar)

    def test_toparlanamayan_gecis_durumda_elle_bakilmali_gorunur(self):
        d, o = self.kurulum(True)
        d.boz = {5: Oldur()}
        with self.assertRaises(Oldur):
            o.yokla()
        o.ac_api = mock.Mock(side_effect=kur.Dur('docker yok'))
        for _ in range(4):
            with self.assertRaises(otomatik.Elle):
                o.yokla()
        with mock.patch.object(o, 'birim_hali', lambda t: 'active' if t == 'timer' else 'inactive'):
            o.durum_goster()
        self.assertRegex(self.cikti.getvalue().splitlines()[-1], '^SONUÇ: ELLE BAKILMALI')

    def test_geri_almada_yedek_yazilamazsa_site_hemen_acilir(self):
        d, o = self.kurulum(False)
        o.yokla()
        o.k.eksik_imajlar, o.psql = lambda _: [], lambda *_: '1'
        ad = '20261223T100000Z-' + A[:12] + '.dump'
        d.yedekler[ad] = d.yedekler['y1']
        o.durum_yaz(onceki={**o.durum['onceki'], 'yedek': ad})
        o.yedek_al = mock.Mock(side_effect=OSError(28, 'No space left on device'))
        with self.assertRaises(OSError):
            o.geri_al(onay=lambda _: 'geri al')
        self.bak(d, o, d.adimlar)
        self.assertEqual(d.api, B)

    def test_geri_almada_silinen_her_kayit_bir_yedekte_durur(self):
        """Sahip soruyu okurken de satış girilir. Hangi adımda ölürse ölsün site açılır, her satış ya sitede ya bir yedektedir."""
        n = 0
        while True:
            n += 1
            d, o = self.kurulum(False)
            o.yokla()
            o.k.eksik_imajlar, o.psql = lambda _: [], lambda *_: '1'
            ad = '20261223T100000Z-' + A[:12] + '.dump'
            d.yedekler[ad] = d.yedekler['y1']
            o.durum_yaz(onceki={**o.durum['onceki'], 'yedek': ad})
            d.boz = {len(d.adimlar) + n: Oldur()}
            try:
                o.geri_al(onay=lambda _: (d.musteri(), 'geri al')[1])
            except Oldur:
                o.yokla()
            with self.subTest(n=n):
                self.assertTrue(d.web and d.web == d.api and d.saglikli(d.api), d.adimlar)
                self.assertFalse(o.gecis_dosyasi.exists())
                self.assertEqual(o.kurulu(), d.api)
                kayitli = d.db['satis'].union(*(y['satis'] for y in d.yedekler.values()))
                self.assertEqual(kayitli, set(range(1, d.sayac + 1)), d.adimlar)
            if d.boz:
                break
        self.assertGreater(n, 5)

    def test_uyumlu_geri_alma_kayit_silmez(self):
        d, o = self.kurulum(True)
        o.yokla()
        o.k.eksik_imajlar = lambda _: ['migrate']
        o.geri_al(onay=lambda _: 'geri al')
        self.bak(d, o, d.adimlar)
        self.assertEqual(d.api, A)
        self.assertTrue(o.yokla())  # geri alınan sürüm kendiliğinden yeniden kurulmaz
        with self.assertRaisesRegex(kur.Dur, 'önceki sürüm kaydı yok'):
            o.geri_al(onay=lambda _: 'geri al')

    def test_denemeler_sayilir(self):
        d, o = self.kurulum(True)
        o.k.derle = lambda _: (_ for _ in ()).throw(kur.Bellek('bellek azaldı'))
        for sayi in (1, 2, 3):
            with self.assertRaises(kur.Bellek):
                o.yokla()
            self.assertEqual((o.durum['basarisiz']['sayi'], o.durum['basarisiz']['kalici']), (sayi, sayi == 3))
        self.assertTrue(o.yokla())
        o.yeniden_dene()
        self.assertIsNone(o.durum['basarisiz'])

    def test_engel_varken_ve_dal_degisince_deneme_harcanmaz(self):
        d, o = self.kurulum(True)
        self.engel = ['Boş disk yetersiz']
        with self.assertRaisesRegex(otomatik.Bekle, 'Boş disk'):
            o.yokla()
        self.engel = []
        with mock.patch.object(kur, 'yayin', lambda: 'pos-test.service'), self.assertRaisesRegex(otomatik.Bekle, 'pos-test'):
            o.yokla()
        o.uclar = lambda: {otomatik.YAYIN: C}
        with self.assertRaisesRegex(otomatik.Bekle, 'bu sırada değişti'):
            o.yokla()
        self.assertIsNone(o.durum.get('basarisiz'))
        self.assertEqual((d.api, d.db['sema']), (A, {A}))

    def test_ayni_anda_tek_is(self):
        d, o = self.kurulum(True)
        with open(kur.KILIT, 'a+') as f:
            kur.kilitle(f, False)
            self.assertEqual(o.yokla(), 0)
        self.assertEqual(d.adimlar, [])

    def test_ilk_komut(self):
        d, o = self.kurulum(True)
        komut = []
        o.pin, o.k.kaynak_dogrula = B, lambda: B
        o.indir = lambda _: None
        o.atasi = lambda x, y: x == y or (x, y) in ((A, B), (B, otomatik.YEREL[otomatik.SINAMA]))
        o.degisen_dosyalar = lambda _: []
        with mock.patch.object(kur, 'systemctl', lambda *a: komut.append(a[0])), mock.patch.object(otomatik, 'SISTEM', self.t):
            for _ in range(2):  # ikinci kez: sürüm kurulu, bir şey değişmez
                self.assertEqual(o.kur(), 0)
                self.assertRegex(self.cikti.getvalue().splitlines()[-1], '^SONUÇ: OTOMATİK YAYIN AÇIK')
        self.bak(d, o, d.adimlar)
        self.assertEqual(d.adimlar.count('derle'), 1)
        self.assertEqual(komut, ['daemon-reload', 'enable', 'restart', 'is-active'] * 2)
        servis = (kur.OTO_BIRIM / 'roofpos-otomatik.service').read_text()
        self.assertIn(f'-IB {kur.BURASI}/otomatik.py yokla', servis)
        self.assertNotIn('{', servis)
        with mock.patch.object(o, 'birim_hali', lambda t: 'active' if t == 'timer' else 'inactive'):
            self.assertEqual(o.durum_goster(), 0)
        self.assertRegex(self.cikti.getvalue().splitlines()[-1], '^SONUÇ: GÜNCEL')

    def test_ilk_komut_basarisizsa_zamanlayici_kurulmaz(self):
        for hata, sonuc in ((None, 'BAŞLAMADI. Siteye dokunulmadı'), (B, 'GÜNCELLENMEDİ. Site önceki sürümde')):
            d, o = self.kurulum(True)
            self.engel, d.bozuk_surum = ([] if hata else ['bellek']), hata
            o.pin, o.k.kaynak_dogrula = B, lambda: B
            o.indir, o.atasi = lambda _: None, lambda x, y: x != B or y != A
            with mock.patch.object(kur, 'systemctl', side_effect=AssertionError), mock.patch.object(otomatik, 'SISTEM', self.t), \
                    mock.patch.object(otomatik, 'Otomatik', lambda: o), mock.patch.object(otomatik.os, 'nice', lambda _: 0), \
                    mock.patch.object(otomatik.os, 'geteuid', lambda: 0), mock.patch.object(otomatik.signal, 'signal'), \
                    mock.patch.object(self.cikti, 'reconfigure', create=True):
                self.assertEqual(otomatik.main(['kur']), 1)
            self.assertRegex(self.cikti.getvalue().splitlines()[-1], '^SONUÇ: ' + sonuc)
            self.assertFalse(kur.OTO_BIRIM.exists())
            self.bak(d, o, d.adimlar)


    def calistir_kur(self, o):
        o.pin, o.k.kaynak_dogrula = B, lambda: B
        o.indir, o.atasi = lambda _: None, lambda x, y: x != B or y != A
        o.degisen_dosyalar = lambda _: []
        with mock.patch.object(otomatik, 'SISTEM', self.t), mock.patch.object(otomatik, 'Otomatik', lambda: o), \
                mock.patch.object(otomatik.os, 'nice', lambda _: 0), mock.patch.object(otomatik.os, 'geteuid', lambda: 0), \
                mock.patch.object(otomatik.signal, 'signal'), mock.patch.object(self.cikti, 'reconfigure', create=True):
            self.assertEqual(otomatik.main(['kur']), 1)
        return self.cikti.getvalue().splitlines()[-1]

    def test_son_satir_sitenin_gercek_halini_soyler(self):
        d, o = self.kurulum(True)
        with mock.patch.object(kur, 'systemctl', side_effect=kur.Dur('systemctl enable başarısız')):
            son = self.calistir_kur(o)
        self.assertEqual(d.api, B)
        self.assertRegex(son, f'^SONUÇ: OTOMATİK YAYIN AÇILAMADI. Site {B[:12]} sürümünde')
        d, o = self.kurulum(True)
        o.gecis_plani = mock.Mock(side_effect=ValueError('beklenmeyen çıktı'))  # hiç beklenmeyen hatada da SONUÇ yazılır
        self.assertRegex(self.calistir_kur(o), '^SONUÇ: GÜNCELLENMEDİ. Site önceki sürümde')
        d, o = self.kurulum(True)
        d.boz = {5: kur.Dur('x')}
        o.toparla = mock.Mock(side_effect=OSError(28, 'No space left on device'))
        self.assertRegex(self.calistir_kur(o), '^SONUÇ: YARIDA KALDI')

    def test_ilk_komut_oteki_yayinin_bitmesini_bekler(self):
        d, o = self.kurulum(True)
        o.sahip, hal = True, ['pos-test.service', '', '']
        with mock.patch.object(kur, 'yayin', lambda: hal.pop(0) if hal else 'pos-test.service'), mock.patch.object(kur.time, 'sleep', lambda _: None):
            o.yayinla(A, B)
        self.bak(d, o, d.adimlar)
        self.assertEqual(d.api, B)


class Plan(Ortak):
    """Prisma'nın kayıtlarından bekleyen, uyumsuz ve yarım geçişler."""

    def setUp(self):
        super().setUp()
        self.o = otomatik.Otomatik()
        self.dosya = {'1_a': b'CREATE TABLE a (x INT);', '2_b': b'ALTER TABLE a ADD COLUMN y INT;', '3_c': b'DROP TABLE a;'}
        self.o.gecis_dosyalari = lambda _: self.dosya
        self.o.incelenmis = lambda _: {}
        self.satir = [('1_a', 't', 'f')]
        self.o.psql = lambda *_: '\n'.join(f"{ad}\t{hashlib.sha256(self.dosya.get(ad, b'')).hexdigest()}\t{b}\t{h}" for ad, b, h in self.satir)

    def test_plan(self):
        p = self.o.gecis_plani(B)
        self.assertEqual((list(p['bekleyen']), p['uyumsuz'], p['yarim']), (['2_b', '3_c'], ['3_c'], {}))
        self.o.incelenmis = lambda _: {'3_c': hashlib.sha256(self.dosya['3_c']).hexdigest()}
        self.assertEqual(self.o.gecis_plani(B)['uyumsuz'], [])
        self.o.incelenmis = lambda _: {'3_c': 'eski özet'}
        self.assertEqual(self.o.gecis_plani(B)['uyumsuz'], ['3_c'])
        self.satir.append(('2_b', 'f', 't'))
        self.assertEqual(self.o.gecis_plani(B)['yarim'], {'2_b': True})

    def test_uygulanmis_gecis_kaybolmus_ya_da_degismisse_durur(self):
        self.satir.append(('0_yok', 't', 'f'))
        with self.assertRaisesRegex(otomatik.Kalici, 'sürümünde yok'):
            self.o.gecis_plani(B)
        self.satir.pop()
        satirlar = self.o.psql()
        self.o.psql = lambda *_: satirlar
        self.dosya['1_a'] += b' '
        with self.assertRaisesRegex(otomatik.Kalici, 'değişmiş'):
            self.o.gecis_plani(B)

    def prova(self, yarim, sonuclar, api=lambda *_: None):
        self.denenen = []

        def goc(yeni, coz, prova):
            self.denenen.append(coz)
            if not sonuclar.pop(0):
                raise kur.Dur('geçmedi')
        with mock.patch.multiple(self.o, goc=goc, api_provasi=api, db_ac=lambda *_: None, db_sil=lambda *_: None, yedek_yolu=lambda x: x, psql=lambda *_: 't',
                                 adlar=lambda: ('a', 'b', 'c', 'd')), mock.patch.object(kur, 'bellek', lambda: {'MemAvailable': 5000}):
            return self.o.prova('y', B, {'bekleyen': {k: v.decode() for k, v in self.dosya.items() if k != '1_a'}, 'uyumsuz': [], 'yarim': yarim})

    def test_yarim_gecis_kopyada_denenerek_cozulur(self):
        self.assertEqual(self.prova({'3_c': True}, [True]), {'3_c': 'geri'})  # Prisma hatayı yazmış: veritabanı geri almış
        self.assertEqual(self.prova({'2_b': False}, [True]), {'2_b': 'geri'})  # kesilmiş, etkisi yok
        self.assertEqual(self.prova({'2_b': False}, [False, True]), {'2_b': 'olmus'})  # tam bitmişken kesilmiş
        with self.assertRaisesRegex(otomatik.Kalici, 'kopyada başarısız'):
            self.prova({'2_b': False}, [False, False])
        with self.assertRaisesRegex(otomatik.Elle, 'yarıda kesilmiş'):
            self.prova({'3_c': False}, [])
        self.assertEqual(self.denenen, [])
        self.dosya['3_c'] = b'BEGIN; DROP TABLE a; COMMIT; SELECT 1/0;'
        with self.assertRaises(otomatik.Elle):
            self.prova({'3_c': True}, [])


    def test_yalniz_cikis_agi_kendiliginden_eklenir(self):
        ayar = lambda *ag, birim='b': {'services': {'postgres': {}}, 'networks': {x: {} for x in ag}, 'volumes': {birim: {}}}
        eski = ayar('ic', 'disari')
        (self.t / 'opt/.env').write_text('')
        kur.OTO_DURUM.mkdir(exist_ok=True)

        def gecer(yeni):
            dc = lambda k, *_, **__: json.dumps(eski if k is self.o.k else yeni)
            with mock.patch.object(kur.Kurulum, 'dc', dc), mock.patch.object(kur.Kurulum, 'hazirla', lambda *_: None), mock.patch.object(kur, 'denetle', lambda *_: None):
                return self.o.yeni_ayar(B)
        self.assertFalse(gecer(ayar('ic', 'disari', 'cikis')))
        for yeni in (ayar('ic', 'disari', 'baska'), ayar('ic', 'cikis'), ayar('ic', 'disari', 'cikis', birim='c')):
            with self.assertRaisesRegex(otomatik.Kalici, 'kendiliğinden yapılmaz'):
                gecer(yeni)

    def test_yeni_api_once_kopyada_acilir(self):
        """Açılamayan sürüm siteyi hiç kapatmadan elenir; kopyaya bağlanan API asıl veriye ve dosyalara dokunamaz."""
        with self.assertRaisesRegex(kur.Dur, 'açılmıyor'):
            self.prova({}, [True], mock.Mock(side_effect=kur.Dur('açılmıyor')))
        komut, silinen = [], []
        ortam = {'APP_DATABASE_URL': 'postgresql://r:p@postgres:5432/deneme', 'X_INTERVAL_MINUTES': '5', 'PRINT_QUEUE_TICK_MS': '2000', 'PORT': '3000'}

        def dc(*a, **s):
            komut.append((a, s))
            return json.dumps({'services': {'api': {'environment': ortam}}}) if a[0] == 'config' else ''
        kapali = {'State': {'Running': False}}
        with mock.patch.object(kur.Kurulum, 'dc', lambda k, *a, **s: dc(*a, **s)), mock.patch.object(kur.Kurulum, 'hazirla', lambda *_: None), \
                mock.patch.object(self.o.k, 'yarim_isi_durdur', lambda: silinen.append(1)):
            (self.t / 'opt/.env').write_text('')
            kur.OTO_DURUM.mkdir(exist_ok=True)
            with mock.patch.object(self.o, 'hazir_mi', lambda _: True):
                self.o.api_provasi(B, 'kopya')
            secenek, ek = komut[1][0], komut[1][1]['ek']
            self.assertEqual(ek, {'APP_DATABASE_URL': 'postgresql://r:p@postgres:5432/kopya', 'X_INTERVAL_MINUTES': '0', 'PRINT_QUEUE_TICK_MS': '0', 'UPLOAD_DIR': '/tmp/prova'})
            self.assertTrue(all(secenek[secenek.index(a) - 1] == '-e' for a in ek))
            self.assertNotIn('r:p@', ' '.join(secenek))  # parola süreç listesinde görünmesin
            self.assertNotIn('--service-ports', secenek)
            self.assertNotIn('--use-aliases', secenek)
            self.assertEqual(len(silinen), 2)
            # Süreç kapanmışsa üç dakika beklenmez.
            with mock.patch.object(self.o, 'hazir_mi', lambda *_: False), mock.patch.object(kur, 'calistir', lambda *_, **__: json.dumps([kapali])), \
                    self.assertRaisesRegex(kur.Dur, 'kapandı'):
                self.o.api_provasi(B, 'kopya')


class Yedek(Ortak):
    def setUp(self):
        super().setUp()
        self.o = otomatik.Otomatik()
        (self.t / 'opt/.env').write_text('POSTGRES_USER=u\nPOSTGRES_DB=deneme\n')
        self.o.psql = lambda *_: str(100 * 2**20)
        self.o.k.bos_disk = lambda: self.bos
        self.bos, self.okunur = 60000, True
        yama = mock.patch.object(otomatik.shutil, 'disk_usage', lambda _: mock.Mock(free=60000 * 2**20))
        yama.start()
        self.addCleanup(yama.stop)

        def akit(*komut, girdi=None, cikti=None):
            if cikti:
                Path(cikti).write_bytes(b'PGDMP')
            elif not self.okunur:
                raise kur.Dur('pg_restore başarısız')
        self.o.akit = akit

    def test_yedek_yalniz_okununca_adini_alir(self):
        yol = self.o.yedek_yolu(self.o.yedek_al(A))
        self.assertEqual((yol.stat().st_mode & 0o777, yol.parent.stat().st_mode & 0o777), (0o600, 0o700))
        self.okunur = False
        with self.assertRaises(kur.Dur):
            self.o.yedek_al(B)
        self.assertEqual([p.name for p in kur.OTO_YEDEK.glob('*.dump')], [yol.name])
        yol.write_bytes(b'bozuk')
        with self.assertRaisesRegex(kur.Dur, 'bozulmuş'):
            self.o.yedek_yolu(yol.name)

    def test_yarim_yedek_diskte_kalmaz(self):
        def dolu(*komut, girdi=None, cikti=None):
            Path(cikti).write_bytes(b'x' * 1000)
            raise kur.Dur('pg_dump başarısız')
        self.o.akit = dolu
        with self.assertRaises(kur.Dur):
            self.o.yedek_al(A)
        self.assertEqual(list(kur.OTO_YEDEK.iterdir()), [])

    def test_yayin_hic_bitmese_de_yedek_sayisi_sinirli(self):
        self.o.durum_yaz(onceki={'yedek': '20200101T000000Z-x.dump'})
        self.o.gecis_yaz({}, yedek='20200102T000000Z-x.dump')
        for i in range(1, 10):
            for ek in ('dump', 'sha256'):
                (kur.OTO_YEDEK).mkdir(exist_ok=True)
                (kur.OTO_YEDEK / f'2020010{i}T000000Z-x.{ek}').write_text('')
        self.o.yedek_al(A)
        kalan = sorted(p.name[:8] for p in kur.OTO_YEDEK.glob('*.dump'))
        self.assertEqual(kalan[:6], ['20200101', '20200102', '20200106', '20200107', '20200108', '20200109'])
        self.assertEqual(len(kalan), 7)

    def test_disk_azsa_alinmaz(self):
        self.bos = kur.YAPI_DUR_DISK_MB + 200
        with self.assertRaisesRegex(otomatik.Bekle, 'boş disk'):
            self.o.yedek_al(A)
        self.assertFalse(kur.OTO_YEDEK.exists())

    def test_sayisi_sinirli_ama_donus_yedegi_silinmez(self):
        kur.OTO_YEDEK.mkdir()
        for i in range(9):
            for ek in ('dump', 'sha256'):
                (kur.OTO_YEDEK / f'2026010{i}T000000Z-x.{ek}').write_text('')
        self.o.eski_yedekler('20260100T000000Z-x.dump')
        kalan = sorted(p.name[7] for p in kur.OTO_YEDEK.glob('*.dump'))
        self.assertEqual(kalan, list('045678'))
        self.assertEqual(len(list(kur.OTO_YEDEK.glob('*.sha256'))), 6)

    def test_asil_veritabani_silinmez(self):
        with self.assertRaisesRegex(kur.Dur, 'silinmez'):
            self.o.db_sil('deneme')


if __name__ == '__main__':
    unittest.main()
