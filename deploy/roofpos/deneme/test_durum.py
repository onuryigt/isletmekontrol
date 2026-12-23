"""status.roofpos.com ölçümünün testleri. Ağa çıkmaz; systemctl sahtedir, birimdeki komutu kendisi çalıştırır."""
import contextlib
import copy
import http.server
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import durum as D  # noqa: E402

T0 = D.gun_basi('2026-12-24') + 14 * 3600


def iyi(an):
    return {'iyi': True, 'ilk': None, 'hata': 0, 'son': an}


def kotu(an, hata=8):
    return {'iyi': False, 'ilk': an, 'hata': hata, 'son': an + 40}


def kosu(olcum, an, **ozel):
    D.isle(olcum, an, {b: ozel.get(b) or ozel.get('hepsi') or iyi(an) for b in D.BOLUMLER})
    return olcum


def sessiz(is_, *a):
    cikti = io.StringIO()
    with contextlib.redirect_stdout(cikti), contextlib.redirect_stderr(cikti):
        try:
            sonuc = is_(*a)
        except SystemExit as c:
            sonuc = c.code
    return sonuc, cikti.getvalue()


class Gecmis(unittest.TestCase):
    def gun(self, o, bolum='menu', gun='2026-12-24'):
        return o['bolumler'][bolum]['gunler'][gun]

    def test_olagan_ve_ilk_olcum(self):
        o = kosu(D.bos_olcum(), T0)
        self.assertEqual(self.gun(o), [0, 0, 1])
        for i in range(1, 11):
            kosu(o, T0 + 60 * i)
        self.assertEqual(self.gun(o), [600, 0, 11])
        self.assertEqual(o['olaylar'], [])

    def test_tek_dakika_olay_degildir_iki_dakika_kesintidir(self):
        o = kosu(D.bos_olcum(), T0)
        kosu(o, T0 + 60, menu=kotu(T0 + 61))
        self.assertEqual(o['bolumler']['menu']['hal'], 'supheli')
        self.assertNotIn('çalışmıyor', D.manset(o, [], T0, 'tr')[1])
        tek = kosu(copy.deepcopy(o), T0 + 120)
        self.assertEqual(tek['olaylar'], [])
        self.assertEqual(self.gun(tek)[1], 59)  # kısa da olsa süreye yazılır
        kosu(o, T0 + 120, menu=kotu(T0 + 121))
        olay = o['olaylar'][0]
        self.assertEqual((olay['basladi'], olay['bitti']), (T0 + 61, None))  # başlangıç ilk hatadır
        self.assertEqual(D.manset(o, [], T0, 'tr'), ('r', 'QR menü çalışmıyor'))
        kosu(o, T0 + 180)
        self.assertEqual(o['olaylar'][0]['bitti'], T0 + 180)
        self.assertEqual(self.gun(o)[1], 119)
        self.assertEqual(self.gun(o, 'satis')[1], 0)

    def test_olcum_icinde_kapanip_acilan_yayin_saniyesiyle_yazilir(self):
        o = kosu(D.bos_olcum(), T0)
        kosu(o, T0 + 60, satis={'iyi': True, 'ilk': T0 + 61, 'hata': 2, 'son': T0 + 73}, menu={'iyi': True, 'ilk': T0 + 61, 'hata': 1, 'son': T0 + 66})
        self.assertEqual((self.gun(o, 'satis')[1], self.gun(o)[1]), (12, 0))  # tek kopan istek sayılmaz
        self.assertEqual(o['olaylar'], [])

    def test_birlikte_kapanan_bolumler_tek_olay(self):
        o = kosu(D.bos_olcum(), T0)
        for i in (1, 2):
            kosu(o, T0 + 60 * i, hepsi=kotu(T0 + 60 * i))
        self.assertEqual(len(o['olaylar']), 1)
        self.assertEqual(D.manset(o, [], T0, 'tr')[1], 'Roof POS çalışmıyor')
        kosu(o, T0 + 180, menu=kotu(T0 + 180))
        self.assertIsNone(o['olaylar'][0]['bitti'])
        self.assertEqual(D.olay_listesi(o, [], T0 + 180, 'tr')[0]['baslik'], 'QR menü çalışmıyor')
        kosu(o, T0 + 240)
        self.assertEqual(o['olaylar'][0]['bitti'], T0 + 240)

    def test_gun_donumu(self):
        gece = D.gun_basi('2026-12-25')
        o = kosu(D.bos_olcum(), gece - 90)
        for t in (gece - 30, gece + 30, gece + 90):
            kosu(o, t, menu=kotu(t))
        kosu(o, gece + 150)
        self.assertEqual(self.gun(o)[:2], [90, 30])
        self.assertEqual(self.gun(o, gun='2026-12-25')[:2], [150, 150])

    def gecmis(self, o, duyurular=()):
        parca = D.govde(o, list(duyurular), 'tr').split('Geçmiş olaylar')[1].split('<footer')[0]
        return [re.sub('<[^>]+>+', ' ', g).split() for g in parca.split('<div class="gun">')[1:]]

    def test_gece_yarisini_asan_olay_ertesi_gun_de_anilir(self):
        gece = D.gun_basi('2026-12-25')
        o = kosu(D.bos_olcum(), gece - 2 * D.GUN)
        for t in range(int(gece - 180), int(gece + 180), 60):
            kosu(o, t, menu=kotu(t) if t >= gece - 120 else None)
        yirmibes, yirmidort, _ = map(' '.join, self.gecmis(o))
        self.assertIn('Süren olay yukarıda.', yirmibes)
        self.assertIn('Süren olay yukarıda.', yirmidort)
        kosu(o, gece + 180)
        yirmibes, yirmidort, _ = map(' '.join, self.gecmis(o))
        self.assertIn('Önceki günden süren olay aşağıda.', yirmibes)
        self.assertIn('Kesinti 5 dakika sürdü.', yirmidort)
        self.assertEqual((self.gun(o)[1], self.gun(o, gun='2026-12-25')[1]), (120, 180))

    def test_olculmeyen_gune_olay_yok_denmez(self):
        o = kosu(kosu(D.bos_olcum(), T0), T0 + 2 * D.GUN)
        self.assertEqual([' '.join(g[3:]) for g in self.gecmis(o)], ['Olay yok.', 'Ölçüm yok', 'Olay yok. Kayıtlar bu tarihte başladı.'])

    def test_es_zamanli_eski_olcum_yenisini_ezmez(self):
        o = kosu(kosu(D.bos_olcum(), T0), T0 + 60)
        once = copy.deepcopy(o)
        kosu(o, T0 + 30, menu=kotu(T0 + 30))
        self.assertEqual(o, once)

    def test_betik_calismadiysa_acik_sayilmaz(self):
        o = kosu(kosu(D.bos_olcum(), T0), T0 + 60)
        kosu(o, T0 + 7260)
        self.assertEqual(self.gun(o), [60, 0, 3])
        # Kesinti sürerken ölçüm durduysa: süre uydurulmaz, bitişin kesin olmadığı yazılır.
        for i in (1, 2):
            kosu(o, T0 + 7260 + 60 * i, menu=kotu(T0 + 7260 + 60 * i))
        kosu(o, T0 + 20000)
        self.assertTrue(o['olaylar'][0]['belirsiz'])
        self.assertEqual(self.gun(o)[1], 60)
        self.assertIn('bitiş anı kesin değil', D.sayfa(o, []))

    def test_boslugun_iki_ucundaki_hata_ust_uste_sayilmaz(self):
        o = kosu(D.bos_olcum(), T0, menu=kotu(T0))
        kosu(o, T0 + 9000, menu=kotu(T0 + 9000))
        self.assertEqual((o['olaylar'], o['bolumler']['menu']['hal']), ([], 'supheli'))

    def test_saat_geri_alinirsa(self):
        o = D.bos_olcum()
        for i in range(10):
            kosu(o, T0 + 60 * i)
        for i in (1, 2):
            kosu(o, T0 + 540 + 60 * i, menu=kotu(T0 + 540 + 60 * i))
        kosu(o, T0 - 3600)
        olay = o['olaylar'][0]
        self.assertGreaterEqual(olay['bitti'], olay['basladi'])
        self.assertGreaterEqual(self.gun(o)[0], self.gun(o)[1])
        for i in range(1, 5):
            kosu(o, T0 - 3600 + 60 * i)
        D.olcum_gecerli(o)
        D.sayfa(o, [])
        # Aynı dakikalar yeniden ölçülünce gün, geçen süreyi aşamaz.
        o = D.bos_olcum()
        gun = D.gun_basi('2026-12-24')
        for _ in range(3):
            for i in range(30):
                kosu(o, gun + 1 + 60 * i)
        self.assertLessEqual(self.gun(o)[0], 60 * 29 + 1)

    def test_yanlis_saat_gecmisi_bozmaz(self):
        o = kosu(D.bos_olcum(), T0)
        with self.assertRaises(D.Dur):
            kosu(o, 100_000)
        self.assertEqual(o['son'], T0)
        for i in (1, 2, 3):
            kosu(o, T0 + 60 * i, menu=kotu(T0 + 60 * i) if i < 3 else None)
        kosu(o, T0 + 900 * D.GUN)
        self.assertEqual(o['olaylar'][0]['basladi'], T0 + 60)
        self.assertIn('2026-12-24', o['bolumler']['menu']['gunler'])

    def test_olculemeyen_ne_acik_ne_kapalidir(self):
        yok = {'iyi': None, 'ilk': None, 'hata': 0, 'son': T0}
        o = kosu(D.bos_olcum(), T0)
        for i in (1, 2, 3):
            kosu(o, T0 + 60 * i, hepsi=yok)
        self.assertEqual(self.gun(o), [0, 0, 1])
        self.assertEqual(D.manset(o, [], T0, 'tr')[1], 'Şu an ölçüm yapılamıyor')
        kosu(o, T0 + 240)
        self.assertEqual(self.gun(o), [0, 0, 2])

    def test_eski_gunler_90dan_once_silinmez(self):
        o = D.bos_olcum()
        for i in range(200):
            kosu(o, T0 + i * D.GUN)
        self.assertEqual(len(o['bolumler']['menu']['gunler']), D.GUN_SAKLA)
        self.assertGreater(D.GUN_SAKLA, 90)


class Yoklama(unittest.TestCase):
    """Gerçek HTTP yanıtlarıyla: yalnız TLS yerine düz bağlantı kullanılır."""
    KABUK = '<!doctype html><title>Roof POS</title><script type="module" crossorigin src="/assets/a-1.js"></script></html>'

    def setUp(self):
        self.yanit = {}
        test = self

        class Sunucu(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                durum, tur, govde = test.yanit.get((self.headers['Host'].split(':')[0], self.path), (200, '', ''))
                self.send_response(durum)
                self.send_header('Content-Type', tur)
                self.send_header('Content-Length', str(len(govde.encode())))
                self.end_headers()
                self.wfile.write(govde.encode())

            def log_message(self, *a):
                pass
        s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Sunucu)
        threading.Thread(target=s.serve_forever, daemon=True).start()
        self.addCleanup(s.server_close)
        self.addCleanup(s.shutdown)

        class Baglanti(D.http.client.HTTPConnection):
            def __init__(self, ad, timeout, context):
                super().__init__(ad, timeout=timeout)

            def connect(self):
                self.sock = D.socket.create_connection(('127.0.0.1', s.server_port), self.timeout)
        m = mock.patch.object(D.http.client, 'HTTPSConnection', Baglanti)
        m.start()
        self.addCleanup(m.stop)
        for ad, yol in (('pos', '/satis'), ('app', '/giris'), ('menu', '/menu'), ('', '/')):
            self.ver(ad, yol, 200, 'text/html; charset=utf-8', self.KABUK)
            self.ver(ad, '/assets/a-1.js', 200, 'text/javascript', 'import 1')
            self.ver(ad, '/api/health/ready', 200, 'application/json', '{"status":"ok","database":"ok"}')
        self.ver('menu', '/api/pos/qr/m/durum-olcumu', 404, 'application/json', '{"statusCode":404}')
        self.ver('api', '/v1/me', 401, 'application/json', '{"code":"KEY_INVALID"}')

    def ver(self, ad, yol, *yanit):
        self.yanit[(ad + '.' if ad else '') + 'roofpos.com', yol] = yanit

    def hal(self):
        return {ad: D.yokla(y) for ad, y in D.YOKLAMALAR.items()}

    def test_hepsi_calisiyor(self):
        self.assertEqual(self.hal(), dict.fromkeys(D.BOLUMLER, True))

    def test_taninmayan_ad_bos_govdeyle_200_doner(self):
        self.yanit.clear()
        self.assertEqual(self.hal(), dict.fromkeys(D.BOLUMLER, False))

    def test_veritabani_kopuksa_satis_calismiyor(self):
        for ad in ('pos', 'app', 'menu'):
            self.ver(ad, '/api/health/ready', 503, 'application/json', '{"status":"error","database":"unreachable"}')
        self.ver('api', '/v1/me', 500, 'application/json', '{"statusCode":500}')
        self.assertEqual(self.hal(), {'satis': False, 'panel': False, 'menu': False, 'api': False, 'site': True})

    def test_tek_bolumun_bozulmasi_otekileri_etkilemez(self):
        for bolum, yanit in (('satis', ('pos', '/assets/a-1.js', 200, 'text/html', self.KABUK)),
                             ('panel', ('app', '/giris', 502, 'text/html', '<html></html>')),
                             ('menu', ('menu', '/api/pos/qr/m/durum-olcumu', 502, 'text/html', 'x')),
                             ('menu', ('menu', '/api/pos/qr/m/durum-olcumu', 404, 'application/json', '{"message":"Cannot GET /pos/qr/m/durum-olcumu","statusCode":404}')),
                             ('api', ('api', '/v1/me', 200, '', '')),
                             ('site', ('', '/', 200, 'text/html', self.KABUK[:60]))):
            with self.subTest(bolum):
                self.yanit, eski = dict(self.yanit), self.yanit
                self.ver(*yanit)
                self.assertEqual([b for b, h in self.hal().items() if not h], [bolum])
                self.yanit = eski

    def test_tanitim_sitesi_iki_halde_de_taninir(self):
        self.ver('', '/', 200, 'text/html', '<title>Roof POS</title><h1>Kasa</h1></html>')
        self.assertTrue(self.hal()['site'])

    def test_ag_sorunu_ayri_sayilir(self):
        for no, beklenen in ((D.socket.EAI_AGAIN, None), (D.socket.EAI_NONAME, False)):
            with mock.patch.object(D.socket, 'create_connection', side_effect=D.socket.gaierror(no, 'x')):
                self.assertEqual(self.hal()['satis'], beklenen)

    def test_betigin_kendi_hatasi_kesinti_degildir(self):
        self.assertIsNone(sessiz(D.yokla, lambda: None + 1)[0])

    def test_hatada_yeniden_dener(self):
        def cevap(*hepsi):
            sira = iter(hepsi)
            return lambda: next(sira)
        an = iter(range(1000, 2000, 5))
        s = D.bolum_olc(cevap(False, False, True), saat=lambda: next(an), bekle=lambda _: None)
        self.assertEqual((s['iyi'], s['hata'], s['ilk']), (True, 2, 1000))
        self.assertGreater(s['son'], s['ilk'])
        s = D.bolum_olc(lambda: False, sure=.05, bekle=lambda _: None)
        self.assertFalse(s['iyi'])
        self.assertEqual(D.bolum_olc(lambda: True)['hata'], 0)

    def test_ad_sunucusu_gec_yanit_verirse_kesinti_sayilmaz(self):
        gecen = [0]

        def yavas():
            gecen[0] += 14
            raise D.Olculemedi
        with mock.patch.object(D.time, 'monotonic', lambda: gecen[0]):
            self.assertIsNone(D.bolum_olc(yavas, sure=40, bekle=lambda _: None)['iyi'])
        self.assertEqual(gecen[0], 14)

    def test_takilan_yoklama_olcumu_durdurmaz(self):
        with mock.patch.object(D, 'DENEME_SURESI', -14.8):
            _, s = D.hepsini_olc({'satis': lambda: time.sleep(5), 'menu': lambda: True})
        self.assertEqual((s['satis']['iyi'], s['menu']['iyi']), (False, True))


class Sayfa(unittest.TestCase):
    def test_yuzde_yuze_yuvarlanmaz(self):
        self.assertEqual(D.yuzde(90 * D.GUN, 1, 'tr'), '%99,99 açık kaldı')
        self.assertEqual(D.yuzde(90 * D.GUN, 0, 'tr'), '%100 açık kaldı')
        self.assertEqual(D.yuzde(1000, 1, 'en'), '99.90% uptime')
        self.assertEqual(D.yuzde(3, 1, 'tr'), '%66,66 açık kaldı')
        self.assertEqual(D.yuzde(100, 100, 'tr'), '%0,00 açık kaldı')

    def test_sure(self):
        for sn, metin in ((5, '1 dakikadan kısa'), (60, '1 dakika'), (719, '12 dakika'), (3599, '1 saat'), (3700, '1 saat 2 dakika'), (7200, '2 saat')):
            self.assertEqual(D.sure(sn, 'tr'), metin)

    def test_yuzde_yalniz_olculen_sureden(self):
        o = kosu(D.bos_olcum(), T0)
        o['bolumler']['menu']['gunler']['2026-12-20'] = [1000, 100, 17]
        gunler = ['2026-12-19', '2026-12-20', '2026-12-24']
        self.assertEqual(D.acik_kaldi(o['bolumler']['menu'], gunler, '2026-12-24', 'tr'), '%90,00 açık kaldı')
        self.assertEqual(D.gun_ozeti(o['bolumler']['menu'], '2026-12-19', '2026-12-24', 'tr'), ('n', 'Ölçüm yok'))
        self.assertIn('Günün 17 dakika kadarı ölçüldü', D.gun_ozeti(o['bolumler']['menu'], '2026-12-20', '2026-12-24', 'tr')[1])

    def test_ilk_gun_gecmis_uydurmaz(self):
        s = D.sayfa(kosu(D.bos_olcum(), T0), [])
        self.assertEqual(s.count('data-m="Ölçüm yok"'), 89 * len(D.BOLUMLER))
        self.assertEqual(s.count('data-m="Kesinti yok"'), len(D.BOLUMLER))
        self.assertNotIn('açık kaldı', s)
        self.assertIn('Ölçüm 24 Aralık 2026 tarihinde başladı.', s)
        self.assertNotIn('23 Aralık 2026</span><div>', s)

    def test_sayfa_kurallari(self):
        s = D.sayfa(kosu(D.bos_olcum(), T0), [])
        self.assertIn('content="noindex', s)
        self.assertIn('Servis durumu', s[:3000])  # nginx_kur.py sayfayı bununla tanır
        for yasak in ('target=', 'document.cookie', 'localStorage', '{{', 'http://127', '/opt/', '/var/'):
            self.assertNotIn(yasak, s)
        self.assertNotRegex(s, r'(?:src|href)="https?://(?!roofpos\.com")')
        self.assertEqual(set(D.M['tr']), set(D.M['en']))

    def test_adlar_cumlede_duzgun_dizilir(self):
        self.assertEqual(D.bolum_basligi(['panel'], 'tr', True), 'Yönetim paneli ve personel telefonu çalışmıyor')
        self.assertEqual(D.bolum_basligi(['satis', 'panel'], 'tr', True), 'Satış ekranı, yönetim paneli ve personel telefonu çalışmıyor')
        self.assertEqual(D.bolum_basligi(['panel', 'menu', 'api'], 'tr', True), 'Yönetim paneli, personel telefonu ve 2 bölüm daha çalışmıyor')
        self.assertEqual(D.bolum_basligi(['satis', 'menu', 'api'], 'en', True), 'Sales screen and 2 other services down')

    def test_kacis(self):
        kotu_metin = '<script>alert(1)</script>"\'&{{TR}}'
        d = [{'no': 'd1', 'tur': 'duyuru', 'basla': T0, 'bolumler': ['menu', '<b>'], 'baslik': {'tr': kotu_metin, 'en': ''},
              'asamalar': [{'an': T0, 'asama': 'inceleniyor', 'metin': {'tr': kotu_metin, 'en': kotu_metin}}]}]
        s = D.sayfa(kosu(D.bos_olcum(), T0), d)
        self.assertNotIn('<script>alert', s)
        self.assertEqual(s.count('<script>'), 1)
        self.assertIn('&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#x27;&amp;{{TR}}', s)

    def test_bakim(self):
        o = kosu(D.bos_olcum(), T0)
        d = [{'no': 'd1', 'tur': 'bakim', 'basla': T0 + 60, 'bitis': T0 + 3600, 'bolumler': ['menu'], 'baslik': {'tr': 'Bakım', 'en': ''},
              'metin': {'tr': 'Kısa sürer.', 'en': ''}, 'asamalar': []}]
        bas = lambda: D.manset(o, D.olay_listesi(o, d, o['son'], 'tr'), o['son'], 'tr')[1]
        self.assertEqual(bas(), 'Bütün sistemler çalışıyor')
        for i in (2, 3):
            kosu(o, T0 + 60 * i, menu=kotu(T0 + 60 * i))
        self.assertEqual(bas(), 'Planlı bakım sürüyor')
        self.assertEqual(o['bolumler']['menu']['gunler']['2026-12-24'][1], 60)  # bakım da ölçülür
        kosu(o, T0 + 240, satis=kotu(T0 + 240), menu=kotu(T0 + 240))
        kosu(o, T0 + 300, satis=kotu(T0 + 300), menu=kotu(T0 + 300))
        self.assertEqual(bas(), 'Satış ekranı çalışmıyor')


class Dosya(unittest.TestCase):
    def setUp(self):
        self.k = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.k)
        for ad, yer in (('VERI', 'veri'), ('SAYFA', 'sayfa/index.html')):
            m = mock.patch.object(D, ad, self.k / yer)
            m.start()
            self.addCleanup(m.stop)
        m = mock.patch.object(D, 'KOK', 'test')
        m.start()
        self.addCleanup(m.stop)
        D.SAYFA.parent.mkdir()
        self.an = T0
        self.sonuc = {}
        m = mock.patch.object(D, 'hepsini_olc', lambda: (self.an, {b: self.sonuc.get(b) or iyi(self.an) for b in D.BOLUMLER}))
        m.start()
        self.addCleanup(m.stop)

    def olc(self, kac=1):
        for _ in range(kac):
            sonuc, _ = sessiz(D.olc)
            self.assertEqual(sonuc, 0)
            self.an += 60

    def kayit(self):
        return json.loads((D.VERI / 'olcum.json').read_text())

    def test_bozuk_dosya_yedekten_surer(self):
        self.olc(3)
        for bozuk in ('', '{"son":', '[]', '{"son":1,"basladi":1,"bolumler":{"menu":{}},"olaylar":[]}', '\x00' * 50):
            with self.subTest(bozuk):
                (D.VERI / 'olcum.json').write_text(bozuk)
                self.olc()
                self.assertEqual(self.kayit()['basladi'], T0)
        for ad in ('olcum.json', 'olcum.yedek.json'):
            (D.VERI / ad).write_text('x')
        yeni = self.an
        self.olc()
        self.assertEqual(self.kayit()['basladi'], yeni)  # baştan başlar, geçmiş uydurmaz
        self.assertTrue((D.VERI / 'olcum.bozuk').exists())

    def test_bozuk_duyuru_olcumu_durdurmaz(self):
        self.olc()
        ortak = {'no': 'd1', 'basla': 1, 'bolumler': [], 'asamalar': []}
        for d in ({'no': 3}, {**ortak, 'tur': 'ek'}, {**ortak, 'tur': 'bakim', 'bitis': 2, 'baslik': {'tr': 'x'}}):
            with self.subTest(d):
                (D.VERI / 'duyuru.json').write_text(json.dumps({'duyurular': [d]}))
                self.olc()
                self.assertIn('Bütün sistemler', D.SAYFA.read_text())

    def test_disk_dolu(self):
        self.olc(2)
        once = {p: p.read_bytes() for p in (D.VERI / 'olcum.json', D.SAYFA)}
        with mock.patch.object(D.os, 'fsync', side_effect=OSError(28, 'No space left on device')), self.assertRaises(OSError):
            sessiz(D.olc)
        self.assertEqual({p: p.read_bytes() for p in once}, once)
        self.assertEqual([p.name for p in self.k.rglob('*.gecici')], [])
        self.olc()

    def test_kayit_yazilamasa_da_sayfa_tazelenir(self):
        self.olc()
        asil = D.sakla

        def yaz(yol, metin):
            if yol.name == 'olcum.json':
                raise OSError(28, 'dolu')
            asil(yol, metin)
        with mock.patch.object(D, 'sakla', yaz), self.assertRaises(D.Dur):
            sessiz(D.olc)
        self.assertIn(f'name="olcum" content="{int(self.an)}"', D.SAYFA.read_text())

    def test_okunamayan_dosya_bozuk_sayilmaz(self):
        self.olc()
        with mock.patch.object(Path, 'read_text', side_effect=PermissionError()), self.assertRaises(OSError):
            sessiz(D.olc)
        self.assertEqual(self.kayit()['son'], T0)

    def test_baga_yazilmaz(self):
        hedef = self.k / 'baska'
        hedef.write_text('dokunma')
        (D.SAYFA.parent / '.index.html.gecici').symlink_to(hedef)
        self.olc()
        self.assertEqual(hedef.read_text(), 'dokunma')

    def olay(self, *a):
        return sessiz(D.main, ['olay', *a])

    def test_duyuru_bastan_sona(self):
        self.olc()
        with mock.patch.object(D.time, 'time', lambda: self.an):
            kod, cikti = self.olay('ac', '--baslik', 'Fiş <geç> basılıyor', '--metin', 'Yazıcı\nyavaş.', '--bolum', 'satis')
            self.assertEqual(kod, 0, cikti)
            self.assertIn('SONUÇ: YAZILDI. Numarası d20261224-1.', cikti)
            s = D.SAYFA.read_text()
            self.assertIn('<span>Fiş &lt;geç&gt; basılıyor</span></h1>', s)
            self.assertIn('Yazıcı yavaş. Etkilenen: Satış ekranı.', s)
            self.assertIn('<span lang="tr">Yazıcı yavaş.</span>', s)
            for asama in ('bulundu', 'izleniyor', 'cozuldu'):
                self.assertEqual(self.olay('ekle', 'd20261224-1', '--asama', asama, '--metin', 'x')[0], 0)
            self.assertIn('Bütün sistemler çalışıyor</span></h1>', D.SAYFA.read_text())
            self.assertIn('kapalı', self.olay('liste')[1])
            self.assertEqual(self.olay('sil', 'd20261224-1')[0], 0)
            self.assertNotIn('basılıyor', D.SAYFA.read_text())
            for kotu_komut in (['ekle', 'yok', '--asama', 'cozuldu', '--metin', 'x'], ['ac', '--baslik', ' ', '--metin', 'x'],
                               ['ac', '--baslik', 'x' * 101, '--metin', 'x'], ['sil', 'k1'],
                               ['bakim', '--baslik', 'x', '--metin', 'x', '--basla', 'yarın', '--bitis', '2026-12-28 04:00'],
                               ['bakim', '--baslik', 'x', '--metin', 'x', '--basla', '2026-12-28 05:00', '--bitis', '2026-12-28 04:00']):
                self.assertEqual(self.olay(*kotu_komut)[0], 1, kotu_komut)
            self.assertEqual(self.olay('bakim', '--baslik', 'x', '--metin', 'x', '--basla', '2026-12-28 03:00', '--bitis', '2026-12-28 04:00')[0], 0)
            self.assertIn('28 Aralık 03.00 – 04.00', D.SAYFA.read_text())

    def test_olculen_kesintiye_asama_eklenir_ama_silinmez(self):
        self.olc()
        for _ in range(2):
            self.sonuc = {'menu': kotu(self.an)}
            self.olc()
        no = self.kayit()['olaylar'][0]['no']
        with mock.patch.object(D.time, 'time', lambda: self.an):
            for asama in ('inceleniyor', 'cozuldu'):
                self.assertEqual(self.olay('ekle', no, '--asama', asama, '--metin', 'Bakıyoruz.')[0], 0)
            self.assertEqual(self.olay('sil', no)[0], 1)
        self.assertIn('Bakıyoruz.', D.SAYFA.read_text())
        self.assertIn('QR menü çalışmıyor</span></h1>', D.SAYFA.read_text())  # ölçüm sürdükçe olay kapanmaz


SAHTE_SYSTEMCTL = '''#!{py}
import json, os, pathlib, re, subprocess, sys
k = pathlib.Path(os.environ['ROOFPOS_DURUM_KOKU'])
with open(k / 'cagri', 'a') as f: f.write(' '.join(sys.argv[1:]) + '\\n')
if (k / 'bozuk').exists() and (k / 'bozuk').read_text() in sys.argv: sys.exit(1)
if sys.argv[1] == 'start':
    komut = re.search('ExecStart=(.*)', (k / 'etc/systemd/system' / sys.argv[2]).read_text())[1].split()
    sys.exit(subprocess.run([sys.executable, '-c', """
import os, pathlib, sys, time
k = pathlib.Path(os.environ['ROOFPOS_DURUM_KOKU'])
sys.path.insert(0, sys.argv[1].rpartition('/')[0]); sys.argv = sys.argv[1:]
import durum
durum.hepsini_olc = lambda: (time.time(), {{b: dict(iyi=not (k / 'kapali').exists(), ilk=None, hata=0, son=time.time()) for b in durum.BOLUMLER}})
sys.exit(durum.main(sys.argv[1:]))""", *komut[2:]]).returncode)
if sys.argv[1] == 'is-active': print('active')
'''


class Kurulum(unittest.TestCase):
    def setUp(self):
        self.k = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.k)
        (self.k / 'bin').mkdir()
        s = self.k / 'bin/systemctl'
        s.write_text(SAHTE_SYSTEMCTL.format(py=sys.executable))
        s.chmod(0o755)
        self.ortam = {**os.environ, 'ROOFPOS_DURUM_KOKU': str(self.k), 'PATH': f"{self.k / 'bin'}:{os.environ['PATH']}"}
        self.depo = self.k / 'root/roofpos-kur/depo.git'
        self.sayfa = self.k / 'srv/roofpos-status/index.html'
        self.sayfa.parent.mkdir(parents=True)
        self.sayfa.write_text('eski sayfa')
        self.kod = self.k / 'usr/local/lib/roofpos-durum'
        self.betik = Path(D.__file__).read_text()
        self.sablon = D.sablon()

    def calistir(self, *a, betik=None):
        r = sp.run([sys.executable, '-IB', betik or D.__file__, *a], env=self.ortam, stdout=sp.PIPE, stderr=sp.STDOUT, text=True)
        return r.returncode, r.stdout

    def yayin(self, betik, sablon):
        """Depoya yeni bir sürüm koyar ve onu kurulu sayar."""
        if not self.depo.exists():
            self.depo.mkdir(parents=True)
            self.git('init', '-q')
        for yol, metin in (('deploy/roofpos/deneme/durum.py', betik), ('deploy/roofpos/status/sablon.html', sablon)):
            p = self.depo / yol
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(metin) if metin else p.unlink(missing_ok=True)
        self.git('add', '.')
        self.git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x')
        commit = self.git('rev-parse', 'HEAD').strip()
        kayit = self.k / 'var/lib/roofpos-otomatik/durum.json'
        kayit.parent.mkdir(parents=True, exist_ok=True)
        kayit.write_text(json.dumps({'kurulu': commit}))
        return commit[:12]

    def git(self, *a):
        return sp.run(['git', '-C', self.depo, *a], check=True, stdout=sp.PIPE, text=True).stdout

    def gecerli(self):
        return os.readlink(self.kod / 'gecerli')

    def yenile(self):
        return self.calistir('yenile', betik=self.kod / 'kurucu/durum.py')

    def test_kur_yinele_kaldir(self):
        for _ in range(2):
            kod, cikti = self.calistir('kur')
            self.assertEqual(kod, 0, cikti)
            self.assertIn('SONUÇ: DURUM SAYFASI AÇIK', cikti.splitlines()[-1])
            self.assertIn(D.IZ, self.sayfa.read_text())
        self.assertEqual((self.kod / 'eski-sayfa.html').read_text(), 'eski sayfa')
        self.assertEqual(self.sayfa.stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.calistir('bak')[0], 0)
        kod, cikti = self.calistir('kaldir')
        self.assertEqual(kod, 0, cikti)
        self.assertEqual(self.sayfa.read_text(), 'eski sayfa')
        self.assertFalse(self.kod.exists() or list((self.k / 'etc/systemd/system').iterdir()))
        self.assertTrue((self.k / 'var/lib/roofpos-durum/olcum.json').exists())

    def test_ilk_kurulum_yarida_kalirsa_eski_sayfa_doner(self):
        for neden in ('start', 'enable'):
            (self.k / 'bozuk').write_text(neden)
            kod, cikti = self.calistir('kur')
            self.assertEqual(kod, 1)
            self.assertIn('SONUÇ: DURUM SAYFASI KURULMADI. Eski sayfa yerinde.', cikti)
            self.assertEqual(self.sayfa.read_text(), 'eski sayfa')
            self.assertFalse((self.k / 'etc/systemd/system/roofpos-durum.timer').exists())
        (self.k / 'bozuk').unlink()
        self.assertEqual(self.calistir('kur')[0], 0)

    def test_ilk_olcumde_hicbirine_ulasilamazsa_kirmizi_yayinlanmaz(self):
        (self.k / 'kapali').touch()
        kod, cikti = self.calistir('kur')
        self.assertEqual((kod, self.sayfa.read_text()), (1, 'eski sayfa'), cikti)
        self.assertIn('hiçbirine ulaşamadı', cikti)
        (self.k / 'kapali').unlink()
        self.assertEqual(self.calistir('kur')[0], 0)
        (self.k / 'kapali').touch()  # sonraki kurulumda gerçek kesinti yenilemeyi durdurmaz
        self.assertEqual(self.calistir('kur')[0], 0)

    def test_yeni_surum_kendiliginden_gelir_bozugu_gelmez(self):
        self.yayin(self.betik, self.sablon)
        self.assertEqual(self.calistir('kur')[0], 0)
        ilk = self.gecerli()
        self.assertEqual(self.yenile()[0], 0)
        self.assertEqual(self.gecerli(), ilk)
        for betik, sablon in ((self.betik, self.sablon.replace('{{TR}}', '')), ('syntax error', self.sablon), (self.betik, '')):
            self.yayin(betik, sablon)
            self.yenile()
            self.assertEqual(self.gecerli(), ilk)
            self.assertEqual(sorted(p.name for p in self.kod.iterdir() if p.is_dir() and not p.is_symlink()), sorted([ilk, 'kurucu']))
        yeni = self.yayin(self.betik, self.sablon.replace('padding:64px 0', 'padding:60px 0'))
        kod, cikti = self.yenile()
        self.assertEqual((kod, self.gecerli()), (0, yeni), cikti)
        self.assertEqual((self.kod / 'kurucu/sablon.html').read_text(), self.sablon)  # root'un çalıştırdığı kopya değişmez
        # Sınamadan geçip ölçüm yapamayan sürümden dönülür ve bir daha denenmez.
        eski = time.time() - 600
        os.utime(self.k / 'var/lib/roofpos-durum/olcum.json', (eski, eski))
        d = json.loads((self.kod / 'kayit.json').read_text())
        (self.kod / 'kayit.json').write_text(json.dumps({**d, 'gecis': eski}))
        for _ in range(2):
            self.yenile()
            self.assertEqual(self.gecerli(), ilk)

    def test_birimler(self):
        b = D.birimler()
        olcen, yenileyen = b['roofpos-durum.service'], b['roofpos-durum-yenile.service']
        self.assertIn('User=roofpos-durum\n', olcen)
        self.assertIn('CapabilityBoundingSet=\n', olcen)
        self.assertIn('PrivateNetwork=yes', yenileyen)
        self.assertIn('/kurucu/durum.py yenile', yenileyen)
        if arac := shutil.which('systemd-analyze'):
            with tempfile.TemporaryDirectory() as t:
                for ad, metin in b.items():
                    (Path(t) / ad).write_text(metin)
                r = sp.run([arac, 'verify', *(str(Path(t) / ad) for ad in b)], stdout=sp.PIPE, stderr=sp.STDOUT, text=True)
            self.assertEqual([s for s in r.stdout.splitlines() if 'roofpos-durum' in s and 'executable' not in s], [])


if __name__ == '__main__':
    unittest.main()
