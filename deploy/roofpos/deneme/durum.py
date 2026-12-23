#!/usr/bin/env python3
"""status.roofpos.com: ölçüm, geçmiş ve durum sayfası. Uygulama kapsayıcılarından bağımsız çalışır.

  python3 -IB durum.py kur       kurar ya da yeniler (root); soru sormaz, yinelenebilir
  python3 -IB durum.py kaldir    zamanlayıcıları kaldırır, eski sayfayı geri koyar; ölçüm kayıtları kalır
  roofpos-durum bak              yalnız bakar: son ölçüm, sürüm, açık olaylar
  roofpos-durum olc              bir ölçüm yapar ve sayfayı yeniler (zamanlayıcı dakikada bir çalıştırır)
  roofpos-durum olay -h          duyuru ve planlı bakım yazar

Her şey bu dosya ve yanındaki sayfa şablonudur; yalnız standart kütüphane kullanılır. Ölçüm ve sayfa yetkisiz
`roofpos-durum` kullanıcısıyla çalışır. Yeni sürümdeki betik root olarak hiç çalışmaz: `yenile` onu depodan alır,
yetkisiz kullanıcıyla sınar ve ancak ondan sonra ölçüme verir.
"""
import argparse
import base64
import contextlib
import datetime
import fcntl
import hashlib
import html
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import subprocess as sp
import sys
import tempfile
import threading
import time

BURASI = Path(__file__).resolve().parent
KOK = os.environ.get('ROOFPOS_DURUM_KOKU', '')  # yalnız testler
AD = 'roofpos-durum'
KULLANICI = AD
VERI = Path(KOK + '/var/lib/roofpos-durum')
KOD = Path(KOK + '/usr/local/lib/roofpos-durum')
SAYFA = Path(KOK + '/srv/roofpos-status/index.html')
BIRIM = Path(KOK + '/etc/systemd/system')
KISAYOL = Path(KOK + '/usr/local/sbin/roofpos-durum')
DEPO = Path(KOK + '/root/roofpos-kur/depo.git')
YAYIN_KAYDI = Path(KOK + '/var/lib/roofpos-otomatik/durum.json')
DEPODA = {'durum.py': 'deploy/roofpos/deneme/durum.py', 'sablon.html': 'deploy/roofpos/status/sablon.html'}
IZ = 'name="roofpos-durum"'  # üretilen sayfada bulunur

TR = datetime.timezone(datetime.timedelta(hours=3))  # Türkiye yaz saati uygulamaz
GUN = 86400
BOSLUK = 150          # iki ölçüm arası bundan uzunsa aradaki süre ölçülmemiş sayılır
BAYAT = 300           # sayfa bundan eski ölçümle "çalışıyor" demez
UZUN = 30 * 60        # günde bundan uzun kesinti kırmızıdır
TEKRAR_ARASI = 5
DENEME_SURESI = 40    # hatalı bölüm bu süre boyunca yeniden denenir
ISTEK_SURESI = 8
GUN_SAKLA, OLAY_SAKLA = 120, 500
EN_ERKEN = 1767225600  # 2026 başı; sunucunun saati bundan geriyse yanlıştır
SAYFADA_GUN, DAR_GUN = 90, 45

BOLUMLER = ('satis', 'panel', 'menu', 'api', 'site')
ASAMALAR = ('inceleniyor', 'bulundu', 'izleniyor', 'cozuldu')


class Dur(Exception):
    """Beklenen ret ya da hata; iletisi olduğu gibi yazılır."""


class Olculemedi(Exception):
    """Sorun ölçen tarafta: ne açık ne kapalı sayılır."""


def gerek(kosul, neden):
    if not kosul:
        raise Dur(neden)


def yaz(ileti):
    print(ileti, flush=True)


# --- ölçüm ---
def iste(ad, yol, sinir=300_000, **baslik):
    """(durum, içerik türü, gövde). Yönlendirme izlenmez, sertifika denetlenir."""
    b = http.client.HTTPSConnection(ad, timeout=ISTEK_SURESI, context=ssl.create_default_context())
    try:
        b.request('GET', yol, headers={'User-Agent': 'roofpos-durum', 'Accept-Encoding': 'identity', **baslik})
        r = b.getresponse()
        return r.status, r.headers.get('Content-Type', ''), r.read(sinir)
    except socket.gaierror as hata:
        if hata.errno == socket.EAI_AGAIN:  # ad sunucusuna ulaşılamıyor: sunucunun kendi ağ sorunu
            raise Olculemedi from None
        raise
    finally:
        b.close()


def json_iste(ad, yol, **baslik):
    durum, tur, govde = iste(ad, yol, **baslik)
    veri = json.loads(govde) if 'json' in tur else None
    return durum, veri if isinstance(veri, dict) else {}


def hazir(ad):
    """Uygulama ve veritabanı. Tanınmayan ad boş gövdeyle 200 döndüğü için gövdeye bakılır."""
    durum, veri = json_iste(ad, '/api/health/ready')
    return durum == 200 and veri.get('status') == veri.get('database') == 'ok'


def ekran(ad, yol):
    """Sayfa bütün geliyor mu, çağırdığı kod dosyası gerçekten kod mu?"""
    durum, tur, govde = iste(ad, yol)
    metin = govde.decode('utf-8', 'replace')
    if durum != 200 or 'text/html' not in tur or '</html>' not in metin or not re.search(r'<title>[^<]*\w', metin):
        return False
    kod = re.search(r'<script type="module"[^>]*\ssrc="(/assets/[\w./-]+\.js)"', metin)
    if not kod:  # tanıtım sitesi: kod dosyası olmadan da okunur
        return ad == 'roofpos.com' and '<h1' in metin
    durum, tur, govde = iste(ad, kod[1], sinir=1024)
    return durum == 200 and 'javascript' in tur and bool(govde)


def menu_yaniti():
    """Olmayan bir menü adresini veritabanında aratır; "yok" yanıtı menünün çalıştığını gösterir."""
    durum, veri = json_iste('menu.roofpos.com', '/api/pos/qr/m/durum-olcumu')
    return durum in (200, 404) and bool(veri) and 'Cannot GET' not in str(veri.get('message'))  # adresin kendisi yoksa menü de yoktur


def api_yaniti():
    """Uydurma anahtarı veritabanında aratır; düzgün ret, veri API'sinin çalıştığını gösterir."""
    durum, veri = json_iste('api.roofpos.com', '/v1/me', Authorization='Bearer ika_durum-olcumu')
    return durum == 401 and isinstance(veri.get('code'), str)


# Panel ile personel telefonu aynı adres, aynı kod ve aynı sunucudur; ayrı ölçülemediği için tek satırdır.
YOKLAMALAR = {
    'satis': lambda: ekran('pos.roofpos.com', '/satis') and hazir('pos.roofpos.com'),
    'panel': lambda: ekran('app.roofpos.com', '/giris') and hazir('app.roofpos.com'),
    'menu': lambda: ekran('menu.roofpos.com', '/menu') and hazir('menu.roofpos.com') and menu_yaniti(),
    'api': api_yaniti,
    'site': lambda: ekran('roofpos.com', '/'),
}


def yokla(yoklama):
    """True çalışıyor, False çalışmıyor, None ölçülemedi."""
    try:
        return bool(yoklama())
    except Olculemedi:
        return None
    except (OSError, ValueError, http.client.HTTPException):
        return False
    except Exception as hata:  # betiğin kendi hatası siteyi kapalı göstermez
        yaz(f'UYARI: yoklama hatası: {type(hata).__name__}: {hata}')
        return None


def bolum_olc(yoklama, sure=None, saat=time.time, bekle=time.sleep):
    """Hatada kısa aralıkla yeniden dener. {iyi, ilk: ilk hatanın anı, hata: üst üste hata sayısı, son: son denemenin anı}"""
    bas, ilk, hata = time.monotonic(), None, 0
    sure = DENEME_SURESI if sure is None else sure
    while True:
        an = saat()
        iyi = yokla(yoklama)
        if iyi is False:
            hata += 1
            ilk = an if ilk is None else ilk
        # Ölçen taraftaki sorun az denenir: süresi dolup çalışmıyor sayılmasın.
        if iyi or time.monotonic() - bas + TEKRAR_ARASI > (sure / 3 if iyi is None else sure):
            return {'iyi': iyi, 'ilk': ilk, 'hata': hata, 'son': saat()}
        bekle(TEKRAR_ARASI)


def hepsini_olc(yoklamalar=None):
    """Bölümler aynı anda ölçülür. Takılıp kalan yoklama çalışmıyor sayılır."""
    basla, sonuc = time.time(), {}

    def is_(ad, yoklama):
        sonuc[ad] = bolum_olc(yoklama)
    isler = [threading.Thread(target=is_, args=x, daemon=True) for x in (yoklamalar or YOKLAMALAR).items()]
    for i in isler:
        i.start()
    son = time.monotonic() + DENEME_SURESI + 15  # sonraki dakikaya sarkmasın
    for i in isler:
        i.join(max(0, son - time.monotonic()))
    bitti = dict(sonuc)
    return basla, {ad: bitti.get(ad) or {'iyi': False, 'ilk': basla, 'hata': 1, 'son': time.time()} for ad in (yoklamalar or YOKLAMALAR)}


# --- geçmiş ---
def gun_adi(an):
    return datetime.datetime.fromtimestamp(an, TR).strftime('%Y-%m-%d')


def gun_basi(ad):
    return datetime.datetime.strptime(ad, '%Y-%m-%d').replace(tzinfo=TR).timestamp()


def ekle(bolum, alan, a, b):
    """[a, b) süresini gün dönümünden bölerek ekler. alan 0: ölçülen, 1: kesinti (saniye)."""
    while a < b:
        ad = gun_adi(a)
        son = min(b, gun_basi(ad) + GUN)
        bolum['gunler'].setdefault(ad, [0, 0, 0])[alan] += son - a
        a = son


def isle(olcum, an, sonuclar):
    """Bir ölçümü geçmişe ekler."""
    gerek(an >= EN_ERKEN, 'Sunucunun saati yanlış, ölçüm yazılmadı')
    onceki = olcum.get('son')
    if onceki is not None and 0 < onceki - an <= 60:
        return  # aynı anda çalışan ve sonra başlayan ölçüm yazılmış; eskisi onu ezmez
    olcum.setdefault('basladi', an)
    surekli = onceki is not None and 0 < an - onceki <= BOSLUK  # saat geri alındıysa da süre sayılmaz
    for ad, s in sonuclar.items():
        b = olcum['bolumler'].setdefault(ad, {'hal': 'yok', 'ilk': None, 'gunler': {}})
        eski, ilk = b['hal'], b['ilk']
        if ilk is not None:
            ilk = b['ilk'] = min(ilk, an)
        if s['iyi'] is None:
            b['hal'] = 'yok'  # süren kesinti kaydı açık kalır; bu aralık ölçülmemiş sayılır
            continue
        olculdu = surekli and eski != 'yok'
        b['gunler'].setdefault(gun_adi(an), [0, 0, 0])[2] += 1
        if olculdu:
            ekle(b, 0, onceki, an)
        olay = next((o for o in olcum['olaylar'] if ad in o['parcalar'] and o['parcalar'][ad][1] is None), None)
        if s['iyi']:
            duzeldi = min(max(s['son'], an), an + BOSLUK)
            if ilk is not None and olculdu:
                ekle(b, 1, max(onceki, ilk), duzeldi)
            elif ilk is None and s['hata'] > 1:  # aynı ölçüm içinde açılıp kapanmış; tek kopan istek sayılmaz
                ekle(b, 1, max(s['ilk'], an), duzeldi)
            if olay:
                olay['parcalar'][ad][1] = duzeldi
                olay['belirsiz'] = olay.get('belirsiz', False) or not olculdu
            b.update(hal='iyi', ilk=None)
        elif olay or (olculdu and ilk is not None):
            if olculdu:
                ekle(b, 1, max(onceki, ilk), an)
            if not olay:  # üst üste ikinci dakika: başlangıç ilk hatadır
                olay_ac(olcum, ad, ilk)
            b['hal'] = 'kesinti'
        else:
            b.update(hal='supheli', ilk=max(s['ilk'], an) if s['ilk'] else an)
    for o in olcum['olaylar']:
        bitisler = [p[1] for p in o['parcalar'].values()]
        if o['bitti'] is None:
            o['basladi'] = min(o['basladi'], an)
            o['bitti'] = None if None in bitisler else max(o['basladi'], *bitisler)
    olcum['son'] = an
    # Ölçüm dakikada bir yapılır; aynı dakikalar saat geri alındığı için iki kez sayılmış olabilir.
    gecen = max(1, an - gun_basi(gun_adi(an)))
    for b in olcum['bolumler'].values():
        if g := b['gunler'].get(gun_adi(an)):
            g[0] = min(g[0], gecen)
        for eski_gun in sorted(b['gunler'])[:-GUN_SAKLA]:
            del b['gunler'][eski_gun]
    olcum['olaylar'] = olcum['olaylar'][-OLAY_SAKLA:]  # güne göre silinmez: ileri kaymış saat geçmişi götürmesin


def olay_ac(olcum, bolum, ilk):
    for o in olcum['olaylar']:  # birlikte kapanan bölümler tek olaydır
        if o['bitti'] is None and abs(o['basladi'] - ilk) <= 180 and bolum not in o['parcalar']:
            o['parcalar'][bolum] = [ilk, None]
            o['basladi'] = min(o['basladi'], ilk)
            return
    olcum['olaylar'].append({'no': yeni_no('k', ilk, olcum['olaylar']), 'basladi': ilk, 'bitti': None, 'belirsiz': False,
                             'parcalar': {bolum: [ilk, None]}})


def yeni_no(harf, an, var_olan):
    on, nolar = harf + gun_adi(an).replace('-', '') + '-', {o['no'] for o in var_olan}
    return next(on + str(i) for i in range(1, 100_000) if on + str(i) not in nolar)


# --- dosyalar ---
def sayi(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and 0 <= x < 4e10


def olcum_gecerli(v):
    gerek(sayi(v['son']) and sayi(v['basladi']) and isinstance(v['bolumler'], dict) and isinstance(v['olaylar'], list), 'biçim')
    for b in v['bolumler'].values():
        gerek(b['hal'] in ('iyi', 'supheli', 'kesinti', 'yok') and (b['ilk'] is None or sayi(b['ilk'])), 'biçim')
        for ad, g in b['gunler'].items():
            gun_basi(ad)
            gerek(isinstance(g, list) and len(g) == 3 and all(map(sayi, g)), 'biçim')
    for o in v['olaylar']:
        gerek(isinstance(o['no'], str) and sayi(o['basladi']) and (o['bitti'] is None or sayi(o['bitti'])) and o['parcalar'], 'biçim')
        for a, z in o['parcalar'].values():
            gerek(sayi(a) and (z is None or sayi(z)), 'biçim')


def duyuru_gecerli(v):
    """Duyuru biçimi. Yazan taraf sunucu komutudur; panelden yazılacaksa aynı biçimi üretmesi yeter."""
    for d in v['duyurular']:
        gerek(isinstance(d['no'], str) and d['tur'] in ('duyuru', 'bakim', 'ek') and sayi(d['basla']), 'biçim')
        gerek(d['tur'] != 'bakim' or sayi(d['bitis']) and d['bitis'] > d['basla'], 'biçim')
        gerek(d['tur'] == 'ek' or metin_gecerli(d['baslik']), 'biçim')
        gerek(isinstance(d['bolumler'], list) and all(isinstance(b, str) for b in d['bolumler']), 'biçim')
        gerek(d['tur'] != 'duyuru' or d['asamalar'], 'biçim')
        gerek(d['tur'] != 'bakim' or metin_gecerli(d['metin']), 'biçim')
        gerek(d['tur'] != 'ek' or isinstance(d['bagli'], str), 'biçim')
        for a in d['asamalar']:
            gerek(sayi(a['an']) and a['asama'] in ASAMALAR and metin_gecerli(a['metin']), 'biçim')


def metin_gecerli(m):
    return isinstance(m['tr'], str) and bool(m['tr']) and isinstance(m.get('en', ''), str)


def bos_olcum():
    return {'surum': 1, 'bolumler': {}, 'olaylar': []}


def bos_duyuru():
    return {'surum': 1, 'duyurular': []}


def oku(ad, gecerli, bos, onar=True):
    """Bozuk dosya kenara konur, son sağlam yedek kullanılır. O da yoksa baştan başlanır; eksik günler "ölçüm yok" kalır."""
    asil, yedek = VERI / f'{ad}.json', VERI / f'{ad}.yedek.json'
    for yol in (asil, yedek):
        try:
            veri = json.loads(yol.read_text('utf-8'))
            gecerli(veri)
            return veri
        except FileNotFoundError:
            continue
        except (ValueError, KeyError, TypeError, AttributeError, OverflowError, RecursionError, Dur):
            if onar:
                yaz(f'UYARI: {yol.name} bozuk, kenara konuyor')
                os.replace(yol, yol.with_suffix('.bozuk'))
    return bos()


def sakla(yol, metin):
    """Elektrik kesilse ya da disk dolsa bile dosya ya eski ya yeni hâliyledir."""
    gecici = yol.with_name('.' + yol.name + '.gecici')
    try:
        gecici.unlink(missing_ok=True)
        with open(gecici, 'x', encoding='utf-8') as f:  # x: var olan bir bağa yazılmaz
            os.fchmod(f.fileno(), 0o644)
            f.write(metin)
            f.flush()
            os.fsync(f.fileno())
        os.replace(gecici, yol)
    except OSError:
        with contextlib.suppress(OSError):
            gecici.unlink(missing_ok=True)
        raise
    klasor = os.open(yol.parent, os.O_RDONLY)
    try:
        os.fsync(klasor)
    finally:
        os.close(klasor)


@contextlib.contextmanager
def kilitli():
    VERI.mkdir(parents=True, exist_ok=True)
    with open(VERI / 'kilit', 'a') as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def sayfayi_yaz(olcum, duyurular):
    if olcum.get('son'):
        sakla(SAYFA, sayfa(olcum, duyurular))


def olc():
    an, sonuclar = hepsini_olc()  # ağ beklenirken kilit tutulmaz
    with kilitli():
        olcum = oku('olcum', olcum_gecerli, bos_olcum)
        onceki = olcum.get('son')
        isle(olcum, an, sonuclar)
        metin, hata = json.dumps(olcum, separators=(',', ':')), None
        try:
            sakla(VERI / 'olcum.json', metin)
            if onceki is None or onceki // 3600 != an // 3600:
                sakla(VERI / 'olcum.yedek.json', metin)
        except OSError as h:
            hata = h
        sayfayi_yaz(olcum, oku('duyuru', duyuru_gecerli, bos_duyuru)['duyurular'])
        if hata:
            raise Dur(f'Ölçüm kaydedilemedi: {hata.strerror}')
    yaz(' '.join(f"{ad}={ {True: 'iyi', False: 'HATA', None: 'ölçülemedi'}[s['iyi']]}" for ad, s in sonuclar.items()))
    return 0


# --- sayfa: metinler ---
AYLAR = {'tr': 'Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık'.split(),
         'en': 'January February March April May June July August September October November December'.split()}
M = {
    'tr': {
        'satis': 'Satış ekranı', 'panel': 'Yönetim paneli ve personel telefonu', 'menu': 'QR menü', 'api': 'Bağlantılar (API)', 'site': 'Tanıtım sitesi',
        'iyi': 'Çalışıyor', 'kesinti': 'Çalışmıyor', 'supheli': 'Yeniden kontrol ediliyor', 'yok': 'Ölçülemiyor', 'bakim': 'Bakımda', 'bilinmiyor': 'Bilinmiyor',
        'hepsi_iyi': 'Bütün sistemler çalışıyor', 'hepsi_kotu': 'Roof POS çalışmıyor', 'calismiyor': '{} çalışmıyor', 'calismadi': '{} çalışmadı',
        'hepsi_kotuydu': 'Roof POS çalışmadı', 've': ' ve ', 've_bolum': '{} ve {} bölüm daha',
        'supheli_bas': '{} yeniden kontrol ediliyor', 'supheli_cok': 'Bazı bölümler yeniden kontrol ediliyor',
        'yok_bas': 'Bazı bölümler şu an ölçülemiyor', 'yok_hepsi': 'Şu an ölçüm yapılamıyor', 'bakim_bas': 'Planlı bakım sürüyor',
        'son_kontrol': 'Son kontrol {}. Sayfa her dakika yenilenir.',
        'bayat_bas': 'Şu an ölçüm alınamıyor', 'bayat': 'Son kontrol {}. O zamandan beri ölçüm yok, sistemlerin şu anki durumu bilinmiyor.',
        'son_gun': 'Son {} gün', 'gun_once': '{} gün önce', 'bugun': 'Bugün', 'acik': '%{} açık kaldı',
        'kesinti_yok': 'Kesinti yok', 'kisa': 'Kısa kesinti', 'uzun': '30 dakikadan uzun ya da süren kesinti', 'olcum_yok': 'Ölçüm yok',
        'gun_kesinti': '{} kesinti', 'gun_suruyor': '{} kesinti, sürüyor', 'gun_eksik': 'Günün {} kadarı ölçüldü', 'baslangic': 'Ölçüm {} tarihinde başladı.',
        'ozet_yok': 'Ölçülen günlerde kesinti yok.', 'ozet': 'Kesinti olan günler: {}.', 'gun_sec': '{}, gün seçin',
        'gecmis': 'Geçmiş olaylar', 'olay_yok': 'Olay yok.', 'suren_ustte': 'Süren olay yukarıda.', 'onceki_gun': 'Önceki günden süren olay aşağıda.', 'kayit_basi': 'Kayıtlar bu tarihte başladı.',
        'basladi': 'Başladı', 'bitti': 'Bitti', 'basladi_c': '{} yanıt vermiyor.', 'basladi_g': '{} yanıt vermedi.', 'bitti_c': 'Kesinti {} sürdü.',
        'belirsiz_c': 'Bu saatte yeniden çalıştığı görüldü. Arada ölçüm yapılamadığı için bitiş anı kesin değil.',
        'inceleniyor': 'İnceleniyor', 'bulundu': 'Nedeni bulundu', 'izleniyor': 'İzleniyor', 'cozuldu': 'Çözüldü', 'tamam': 'Tamamlandı',
        'planli': 'Planlı bakım', 'etkilenen': 'Etkilenen: {}.', 'saat': '{} saat', 'dakika': '{} dakika', 'dakikadan_kisa': '1 dakikadan kısa',
        'bildir': 'Sorun bildirin', 'oteki_dil': 'English', 'saatler': 'Saatler Türkiye saatidir.', 'baslik': 'Roof POS servis durumu',
    },
    'en': {
        'satis': 'Sales screen', 'panel': 'Management panel and staff phone', 'menu': 'QR menu', 'api': 'Integrations (API)', 'site': 'Website',
        'iyi': 'Operational', 'kesinti': 'Down', 'supheli': 'Checking again', 'yok': 'Cannot be measured', 'bakim': 'Under maintenance', 'bilinmiyor': 'Unknown',
        'hepsi_iyi': 'All systems operational', 'hepsi_kotu': 'Roof POS is down', 'calismiyor': '{} down', 'calismadi': '{} outage',
        'hepsi_kotuydu': 'Roof POS outage', 've': ' and ', 've_bolum': '{} and {} other services',
        'supheli_bas': '{}: checking again', 'supheli_cok': 'Checking some services again',
        'yok_bas': 'Some services cannot be measured right now', 'yok_hepsi': 'Measurements are unavailable right now', 'bakim_bas': 'Scheduled maintenance in progress',
        'son_kontrol': 'Last checked {}. This page refreshes every minute.',
        'bayat_bas': 'Measurements are unavailable right now', 'bayat': 'Last checked {}. There has been no measurement since, so the current status is unknown.',
        'son_gun': 'Last {} days', 'gun_once': '{} days ago', 'bugun': 'Today', 'acik': '{}% uptime',
        'kesinti_yok': 'No downtime', 'kisa': 'Short outage', 'uzun': 'Outage over 30 minutes or ongoing', 'olcum_yok': 'Not measured',
        'gun_kesinti': '{} of downtime', 'gun_suruyor': '{} of downtime, ongoing', 'gun_eksik': 'About {} of the day was measured', 'baslangic': 'Measurement started on {}.',
        'ozet_yok': 'No downtime on measured days.', 'ozet': 'Days with downtime: {}.', 'gun_sec': '{}, choose a day',
        'gecmis': 'Past incidents', 'olay_yok': 'No incidents.', 'suren_ustte': 'The ongoing incident is shown above.', 'onceki_gun': 'The incident that continued from the previous day is below.', 'kayit_basi': 'Records start on this date.',
        'basladi': 'Started', 'bitti': 'Ended', 'basladi_c': 'Not responding: {}.', 'basladi_g': 'Stopped responding: {}.', 'bitti_c': 'The outage lasted {}.',
        'belirsiz_c': 'Seen working again at this time. The exact end is unknown because no measurement was possible in between.',
        'inceleniyor': 'Investigating', 'bulundu': 'Identified', 'izleniyor': 'Monitoring', 'cozuldu': 'Resolved', 'tamam': 'Completed',
        'planli': 'Scheduled maintenance', 'etkilenen': 'Affected: {}.', 'saat': '{} h', 'dakika': '{} min', 'dakikadan_kisa': 'less than 1 min',
        'bildir': 'Report a problem', 'oteki_dil': 'Türkçe', 'saatler': 'Times are in Türkiye time (UTC+3).', 'baslik': 'Roof POS service status',
    },
}
k = html.escape


def saat(an, dil):
    return datetime.datetime.fromtimestamp(an, TR).strftime('%H.%M' if dil == 'tr' else '%H:%M')


def tarih(an, dil, yil=True):
    d = datetime.datetime.fromtimestamp(an, TR)
    return f'{d.day} {AYLAR[dil][d.month - 1]}' + (f' {d.year}' if yil else '')


def tarih_saat(an, dil):
    return f'{tarih(an, dil, False)} {saat(an, dil)}'


def sure(sn, dil):
    m, dk = M[dil], round(sn / 60)
    if sn < 60:
        return m['dakikadan_kisa']
    parca = [m['saat'].format(dk // 60)] if dk >= 60 else []
    return ' '.join(parca + ([m['dakika'].format(dk % 60)] if dk % 60 else []))


def yuzde(olculen, kesinti, dil):
    """Aşağı yuvarlanır: en küçük kesinti bile %100 göstermez."""
    y = int((olculen - min(kesinti, olculen)) * 10000 // olculen)
    metin = '100' if kesinti <= 0 else f'{min(y, 9999) // 100}.{min(y, 9999) % 100:02d}'
    return M[dil]['acik'].format(metin.replace('.', ',') if dil == 'tr' else metin)


def adlar(bolumler, dil):
    """Cümle içinde: Satış ekranı, QR menü ve tanıtım sitesi"""
    a = [ad for b in BOLUMLER if b in bolumler for ad in M[dil][b].split(M[dil]['ve'])]  # iki "ve" yan yana gelmesin
    a[1:] = [x if x[1].isupper() else x[0].lower() + x[1:] for x in a[1:]]
    return a[0] if len(a) == 1 else ', '.join(a[:-1]) + M[dil]['ve'] + a[-1] if a else ''


def kisa_adlar(bolumler, dil):
    a, m = [b for b in BOLUMLER if b in bolumler], M[dil]
    if len(a) <= 2:
        return adlar(a, dil)
    return m['ve_bolum'].format(adlar(a[:1], dil).replace(m['ve'], ', '), len(a) - 1)


def bolum_basligi(bolumler, dil, suruyor):
    m = M[dil]
    if set(BOLUMLER) <= set(bolumler):
        return m['hepsi_kotu' if suruyor else 'hepsi_kotuydu']
    return m['calismiyor' if suruyor else 'calismadi'].format(kisa_adlar(bolumler, dil))


# --- sayfa: olaylar ---
def cevir(metin, dil):
    """Kaçışlı metin. İngilizcesi yazılmamışsa Türkçesi, dili belirtilerek gösterilir."""
    if dil == 'en' and not metin.get('en'):
        return f'<span lang="tr">{k(metin["tr"])}</span>'
    return k(metin[dil])


def olay_listesi(olcum, duyurular, an, dil):
    """Ölçülen kesintiler ve yazılan duyurular, tek biçimde: {basla, son, acik, baslik, asamalar, no}"""
    m, hepsi = M[dil], []
    ekler = {}
    for d in duyurular:
        if d['tur'] == 'ek':
            ekler.setdefault(d['bagli'], []).extend(d['asamalar'])
    for o in olcum['olaylar']:
        bolumler, acik = list(o['parcalar']), o['bitti'] is None
        if not set(bolumler) & set(BOLUMLER):
            continue
        satir = [(o['basladi'], m['basladi'], k(m['basladi_c' if acik else 'basladi_g'].format(adlar(bolumler, dil))))]
        satir += [(a['an'], m[a['asama']], cevir(a['metin'], dil)) for a in ekler.get(o['no'], [])]
        if not acik:
            satir.append((o['bitti'], m['bitti'], k(m['belirsiz_c'] if o.get('belirsiz') else m['bitti_c'].format(sure(o['bitti'] - o['basladi'], dil)))))
        suren = [b for b, p in o['parcalar'].items() if p[1] is None]
        hepsi.append({'no': o['no'], 'basla': o['basladi'], 'son': o['bitti'], 'acik': acik, 'tur': 'olcum', 'bolumler': suren, 'son_asama': None,
                      'baslik': k(bolum_basligi(suren or bolumler, dil, acik)), 'asamalar': satir})
    for d in duyurular:
        if d['tur'] == 'ek':
            continue
        etki = ' ' + k(m['etkilenen'].format(adlar(d['bolumler'], dil))) if adlar(d['bolumler'], dil) else ''
        satir = [(a['an'], m['tamam' if d['tur'] == 'bakim' and a['asama'] == 'cozuldu' else a['asama']], cevir(a['metin'], dil)) for a in d['asamalar']]
        cozuldu = any(a['asama'] == 'cozuldu' for a in d['asamalar'])
        acik, son = not cozuldu, d['asamalar'][-1]['an'] if d['asamalar'] else d['basla']
        if d['tur'] == 'bakim':
            aralik = f"{tarih_saat(d['basla'], dil)} – " + (saat if gun_adi(d['basla']) == gun_adi(d['bitis']) else tarih_saat)(d['bitis'], dil)
            satir.append((None, m['planli'], f"{k(aralik)}. {cevir(d['metin'], dil)}{etki}"))
            acik, son = acik and an < d['bitis'], d['bitis'] if acik else min(son, d['bitis'])
        else:
            satir[0] = (*satir[0][:2], satir[0][2] + etki)
        hepsi.append({'no': d['no'], 'basla': d['basla'], 'son': son, 'acik': acik, 'tur': d['tur'], 'bolumler': d['bolumler'],
                      'son_asama': d['asamalar'][-1]['asama'] if d['asamalar'] else None, 'baslik': cevir(d['baslik'], dil), 'asamalar': satir})
    for o in hepsi:
        o['asamalar'].sort(key=lambda s: s[0] or 0, reverse=True)
    return sorted(hepsi, key=lambda o: o['basla'], reverse=True)


def asama_html(o, dil):
    satir = []
    for zaman, ad, metin in o['asamalar']:
        baska_gun = zaman and gun_adi(zaman) != gun_adi(o['basla'])
        satir.append(f'<div class="asama"><b>{k(ad)}' + (f'<time>{(tarih_saat if baska_gun else saat)(zaman, dil)}</time>' if zaman else '')
                     + f'</b><span>{metin}</span></div>')
    return ''.join(satir)


# --- sayfa: günler ---
def gun_ozeti(b, ad, bugun, dil):
    """(sınıf, metin) tek gün, tek bölüm."""
    m, g = M[dil], b['gunler'].get(ad)
    if not g or not g[2] and not g[0]:
        return 'n', m['olcum_yok']
    suruyor = ad == bugun and b['hal'] == 'kesinti'
    kesinti = g[1]
    if kesinti > 0 or suruyor:
        sinif = 'r' if suruyor or kesinti >= UZUN else 'y'
        metin = m['gun_suruyor' if suruyor else 'gun_kesinti'].format(sure(kesinti, dil))
        metin = metin[0].upper() + metin[1:]
    else:
        sinif, metin = '', m['kesinti_yok']
    if ad != bugun and g[0] < GUN * .95:
        metin += '. ' + m['gun_eksik'].format(sure(max(60, g[0]), dil))
    return sinif, metin


def acik_kaldi(b, gunler, bugun, dil):
    olculen = [b['gunler'][g] for g in gunler if g in b['gunler']]
    if not olculen or not (toplam := sum(g[0] for g in olculen)):
        return '' if bugun in b['gunler'] else M[dil]['olcum_yok']
    if set(b['gunler']) == {bugun} and toplam < GUN / 2 and not olculen[0][1]:
        return ''  # birkaç dakikalık ölçümle %100 yazmak yanıltır
    return yuzde(toplam, sum(g[1] for g in olculen), dil)


def bolum_html(kod, olcum, an, dil, bakimda):
    m, bugun = M[dil], gun_adi(an)
    b = olcum['bolumler'].get(kod) or {'hal': 'yok', 'ilk': None, 'gunler': {}}
    gunler = [gun_adi(gun_basi(bugun) + 3600 - i * GUN) for i in range(SAYFADA_GUN - 1, -1, -1)]
    cubuk, kesintili = [], []
    for g in gunler:
        sinif, metin = gun_ozeti(b, g, bugun, dil)
        gun = tarih(gun_basi(g), dil)
        if sinif in ('y', 'r'):
            kesintili.append(f'{gun}, {metin}')
        cubuk.append(f'<i{f" class={sinif}" if sinif else ""} data-g="{gun}" data-m="{k(metin)}"></i>')
    hal = 'bakim' if bakimda and b['hal'] != 'iyi' else b['hal']
    ozet = m['ozet'].format('; '.join(reversed(kesintili))) if kesintili else m['ozet_yok']
    return (f'<div class="p"><div class="ad"><h3>{k(m[kod])}</h3><span class="d{" kotu" if hal == "kesinti" else ""}"><span class="guncel">{k(m[hal])}</span>'
            f'<span class="bayatken">{k(m["bilinmiyor"])}</span></span></div>'
            f'<div class="g" data-ad="{k(m["gun_sec"].format(m[kod]))}">{"".join(cubuk)}</div><p class="gizli">{k(ozet)}</p>'
            f'<div class="alt"><span><span class="gen">{m["gun_once"].format(SAYFADA_GUN - 1)}</span><span class="dar">{m["gun_once"].format(DAR_GUN - 1)}</span></span>'
            f'<span><span class="gen">{k(acik_kaldi(b, gunler, bugun, dil))}</span><span class="dar">{k(acik_kaldi(b, gunler[-DAR_GUN:], bugun, dil))}</span></span>'
            f'<span>{m["bugun"]}</span></div></div>')


def manset(olcum, olaylar, an, dil):
    """(nokta rengi, kaçışlı başlık)"""
    m = M[dil]
    haller = {b: (olcum['bolumler'].get(b) or {'hal': 'yok'})['hal'] for b in BOLUMLER}

    def olan(hal):
        return [b for b in BOLUMLER if haller[b] == hal]
    bakim = [o for o in olaylar if o['tur'] == 'bakim' and o['acik'] and o['basla'] <= an]
    bakimda = {b for o in bakim for b in o['bolumler']}
    kotu = [b for b in olan('kesinti') if b not in bakimda]
    if kotu:
        return 'r', k(bolum_basligi(kotu, dil, True))
    if duyuru := next((o for o in olaylar if o['tur'] == 'duyuru' and o['acik']), None):
        return 'y', duyuru['baslik']
    if bakim:
        return 'y', k(m['bakim_bas'])
    if supheli := olan('supheli'):
        return 'y', k(m['supheli_bas'].format(m[supheli[0]]) if len(supheli) == 1 else m['supheli_cok'])
    if yok := olan('yok'):
        return 'n', k(m['yok_hepsi' if len(yok) == len(BOLUMLER) else 'yok_bas'])
    return 'i', k(m['hepsi_iyi'])


def govde(olcum, duyurular, dil):
    m, an = M[dil], olcum['son']
    bugun, olaylar = gun_adi(an), olay_listesi(olcum, duyurular, an, dil)
    renk, baslik = manset(olcum, olaylar, an, dil)
    bakimda = {b for o in olaylar if o['tur'] == 'bakim' and o['acik'] and o['basla'] <= an for b in o['bolumler']}
    kartlar = ''.join(f'<section class="olay"><h2>{o["baslik"]}</h2>{asama_html(o, dil)}</section>' for o in sorted((o for o in olaylar if o['acik']), key=lambda o: o['basla'] > an))
    basi = min(olcum['basladi'], an)

    gecmis, gunluk = [], {}
    for o in olaylar:
        if not o['acik']:
            gunluk.setdefault(gun_adi(o['basla']), []).append(o)
    ilk = gun_adi(basi)
    son_gunler = [g for g in (gun_adi(gun_basi(bugun) + 3600 - i * GUN) for i in range(3)) if g >= ilk]

    def gun_notu(g):
        """O gün başlayan kapanmış olay yoksa ne yazılır? Olay başka günde yazılıysa ya da ölçüm yoksa "Olay yok" denmez."""
        suren = {o['acik'] for o in olaylar if gun_adi(o['basla']) <= g and o['basla'] <= an and (o['acik'] or gun_adi(o['son']) >= g)}
        olculdu = any(g in b['gunler'] for b in olcum['bolumler'].values())
        return m['suren_ustte' if True in suren else 'onceki_gun' if suren else 'olay_yok' if olculdu else 'olcum_yok']
    sinir = gun_adi(gun_basi(bugun) - SAYFADA_GUN * GUN)
    for g in sorted({*son_gunler, *(g for g in gunluk if sinir < g <= bugun)}, reverse=True):
        icerik = ''.join(f'<article><h3>{o["baslik"]}</h3>{asama_html(o, dil)}</article>' for o in gunluk.get(g, [])) or f'<p>{gun_notu(g)}</p>'
        if g == ilk != bugun:
            icerik += f'<p class="ikinci">{m["kayit_basi"]}</p>'
        gecmis.append(f'<div class="gun"><span>{tarih(gun_basi(g), dil)}</span><div>{icerik}</div></div>')

    yeni = f'<p class="basi">{m["baslangic"].format(tarih(basi, dil))}</p>' if gun_adi(an - (SAYFADA_GUN - 1) * GUN) < ilk else ''
    lejant = ''.join(f'<span><i class="{s}"></i>{m[a]}</span>' for s, a in (('', 'kesinti_yok'), ('y', 'kisa'), ('r', 'uzun'), ('n', 'olcum_yok')))
    oteki = 'en' if dil == 'tr' else 'tr'
    return (f'<header>{LOGO}<nav><a href="#{oteki}" lang="{oteki}" hreflang="{oteki}">{m["oteki_dil"]}</a>'
            f'<a href="mailto:destek@roofpos.com">{m["bildir"]}</a></nav></header><main>'
            f'<section class="bas"><div class="guncel"><h1><i class="{renk}"></i><span>{baslik}</span></h1><p>{m["son_kontrol"].format(tarih_saat(an, dil))}</p></div>'
            f'<div class="bayatken"><h1><i class="n"></i><span>{m["bayat_bas"]}</span></h1><p>{m["bayat"].format(tarih_saat(an, dil))}</p></div></section>'
            f'{kartlar}<section><h2><span class="gen">{m["son_gun"].format(SAYFADA_GUN)}</span><span class="dar">{m["son_gun"].format(DAR_GUN)}</span></h2>{yeni}'
            + ''.join(bolum_html(b, olcum, an, dil, b in bakimda) for b in BOLUMLER)
            + f'<div class="lejant">{lejant}</div></section><section class="gec"><h2>{m["gecmis"]}</h2>{"".join(gecmis)}</section></main>'
            f'<footer><span>{m["saatler"]}</span><a href="https://roofpos.com">roofpos.com</a></footer>')


LOGO = ''


def sablon():
    yol = BURASI / 'sablon.html'
    return (yol if yol.exists() else BURASI.parent / 'status/sablon.html').read_text('utf-8')


def sayfa(olcum, duyurular):
    """Veri gömülü tek dosya. Sayfaya dışarıdan gelen her metin kaçışlıdır; betiğe yalnız özetiyle izin verilir."""
    global LOGO
    metin = sablon()
    LOGO = re.search(r'<!--LOGO(.*?)-->', metin, re.S)[1].strip()
    betik = re.search(r'<script>(.*?)</script>', metin, re.S)[1]
    guvenlik = ("default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; "
                f"script-src 'sha256-{base64.b64encode(hashlib.sha256(betik.encode()).digest()).decode()}'")
    basliklar = {dil: re.sub('<[^>]+>', '', manset(olcum, olay_listesi(olcum, duyurular, olcum['son'], dil), olcum['son'], dil)[1]) for dil in M}
    yerine = {'CSP': guvenlik, 'SURUM': hashlib.sha256(metin.encode()).hexdigest()[:12], 'OLCUM': str(int(olcum['son'])),
              'BASLIK': basliklar['tr'] + ' · Roof POS', 'BASLIK_EN': basliklar['en'] + ' · Roof POS',
              'BAYAT': M['tr']['bayat_bas'] + ' · Roof POS', 'BAYAT_EN': M['en']['bayat_bas'] + ' · Roof POS',
              'TR': govde(olcum, duyurular, 'tr'), 'EN': govde(olcum, duyurular, 'en')}
    metin = re.sub(r'<!--LOGO.*?-->\s*', '', metin, flags=re.S)
    return re.sub(r'\{\{(\w+)\}\}', lambda e: yerine[e[1]], metin)


# --- duyurular ---
def temiz(metin, azami):
    metin = ' '.join(''.join(c if c.isprintable() else ' ' for c in metin or '').split())
    gerek(len(metin) <= azami, f'Metin çok uzun: en çok {azami} harf')
    return metin


def iki_dil(tr, en, azami, ad):
    tr, en = temiz(tr, azami), temiz(en, azami)
    gerek(tr, f'{ad} boş olamaz')
    return {'tr': tr, 'en': en}


def yerel_an(metin):
    try:
        return datetime.datetime.strptime(metin, '%Y-%m-%d %H:%M').replace(tzinfo=TR).timestamp()
    except ValueError:
        raise Dur(f'Tarih okunamadı: {temiz(metin, 60)}. Örnek: "2026-12-28 03:00" (Türkiye saati)') from None


def olay(argv, an=None):
    p = argparse.ArgumentParser(prog='roofpos-durum olay', description='Durum sayfasına duyuru yazar. Yazılanı herkes görür.')
    alt = p.add_subparsers(dest='is_', required=True, metavar='ac|ekle|bakim|liste|sil')

    def komut(ad, aciklama, baslikli=False, asamali=True):
        c = alt.add_parser(ad, help=aciklama)
        if baslikli:
            c.add_argument('--baslik', required=True)
            c.add_argument('--baslik-en', default='')
            c.add_argument('--bolum', action='append', default=[], choices=BOLUMLER, help='etkilenen bölüm; yinelenebilir')
        c.add_argument('--metin', required=True)
        c.add_argument('--metin-en', default='', help='verilmezse İngilizce sayfada Türkçesi görünür')
        if asamali:
            c.add_argument('--asama', choices=ASAMALAR, default='inceleniyor' if baslikli else None, required=not baslikli)
        return c
    komut('ac', 'yeni duyuru', baslikli=True)
    komut('ekle', 'var olan duyuruya ya da ölçülen kesintiye aşama ekler; --asama cozuldu kapatır').add_argument('no')
    b = komut('bakim', 'planlı bakım', baslikli=True, asamali=False)
    b.add_argument('--basla', required=True, help='"2026-12-28 03:00", Türkiye saati')
    b.add_argument('--bitis', required=True)
    alt.add_parser('liste', help='kayıtlar ve numaraları')
    alt.add_parser('sil', help='duyuruyu bütünüyle kaldırır; ölçülen kesinti silinemez').add_argument('no')
    a = p.parse_args(argv)
    an = time.time() if an is None else an
    kullanici_ol()
    with kilitli():
        olcum, veri = oku('olcum', olcum_gecerli, bos_olcum), oku('duyuru', duyuru_gecerli, bos_duyuru)
        liste = veri['duyurular']
        if a.is_ == 'liste':
            for o in olay_listesi(olcum, liste, an, 'tr')[:30]:
                yaz(f"{o['no']:<14} {'AÇIK  ' if o['acik'] else 'kapalı'} {tarih_saat(o['basla'], 'tr'):<18} {html.unescape(o['baslik'])}")
            return 0
        if a.is_ == 'sil':
            kalan = [d for d in liste if d['no'] != a.no]
            gerek(len(kalan) < len(liste), f'{a.no} numaralı duyuru yok. Ölçülen kesinti silinmez')
            veri['duyurular'], no = kalan, a.no
        else:
            metin = iki_dil(a.metin, a.metin_en, 600, 'Metin')
            if a.is_ == 'ekle':
                no = a.no
                asama = {'an': an, 'asama': a.asama, 'metin': metin}
                if d := next((d for d in liste if d['no'] == no and d['tur'] != 'ek'), None):
                    d['asamalar'].append(asama)
                else:
                    gerek(any(o['no'] == no for o in olcum['olaylar']), f'{no} numaralı kayıt yok. Bakmak için: roofpos-durum olay liste')
                    d = next((d for d in liste if d['tur'] == 'ek' and d['bagli'] == no), None)
                    if not d:
                        d = {'no': 'e' + no, 'tur': 'ek', 'bagli': no, 'bolumler': [], 'basla': an, 'asamalar': []}
                        liste.append(d)
                    d['asamalar'].append(asama)
            else:
                no = yeni_no('d', an, liste)
                d = {'no': no, 'tur': 'duyuru', 'baslik': iki_dil(a.baslik, a.baslik_en, 100, 'Başlık'), 'bolumler': sorted(set(a.bolum)), 'basla': an, 'asamalar': []}
                if a.is_ == 'bakim':
                    d.update(tur='bakim', basla=yerel_an(a.basla), bitis=yerel_an(a.bitis), metin=metin)
                    gerek(d['basla'] < d['bitis'] <= d['basla'] + 7 * GUN and d['bitis'] > an, 'Bakım bitişi başlangıçtan sonra ve ileride olmalı, en çok 7 gün sürebilir')
                else:
                    d['asamalar'].append({'an': an, 'asama': a.asama, 'metin': metin})
                liste.append(d)
        duyuru_gecerli(veri)
        metin = json.dumps(veri, ensure_ascii=False, indent=1)
        sakla(VERI / 'duyuru.json', metin)
        sakla(VERI / 'duyuru.yedek.json', metin)
        sayfayi_yaz(olcum, veri['duyurular'])
    yaz(f'SONUÇ: YAZILDI. Numarası {no}.' if a.is_ != 'sil' else f'SONUÇ: SİLİNDİ. {no}')
    return 0


def kullanici_ol():
    """root yetkisini bırakır: kayıtlar hep aynı kullanıcınındır, root o klasöre hiç yazmaz."""
    if os.geteuid() == 0 and not KOK:
        import pwd
        try:
            p = pwd.getpwnam(KULLANICI)
        except KeyError:
            raise Dur('Durum sayfası kurulu değil') from None
        sablon()  # şablon yetki varken okunabiliyor mu: hata açık görünsün
        os.setgroups([])
        os.setgid(p.pw_gid)
        os.setuid(p.pw_uid)
    os.umask(0o022)


# --- kurulum ---
def calistir(*komut, **secenek):
    try:
        return sp.run([str(x) for x in komut], stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.PIPE, timeout=120, check=True, **secenek).stdout
    except (sp.SubprocessError, OSError) as hata:
        ayrinti = (getattr(hata, 'stderr', None) or b'').decode('utf-8', 'replace').strip().splitlines()
        raise Dur(f"{Path(str(komut[0])).name} {komut[1] if len(komut) > 1 else ''} başarısız" + (f': {ayrinti[-1][:200]}' if ayrinti else '')) from None


def kimlik():
    if KOK:
        return {}
    import pwd
    p = pwd.getpwnam(KULLANICI)
    return {'user': p.pw_uid, 'group': p.pw_gid, 'extra_groups': []}


def sina(veri=None):
    """Bu sürüm, sunucudaki gerçek kayıtlarla sayfa üretebiliyor mu? Ağa çıkmaz, hiçbir şey yazmaz."""
    global VERI
    VERI = Path(veri) if veri else VERI
    olcum, duyurular = oku('olcum', olcum_gecerli, bos_olcum, False), oku('duyuru', duyuru_gecerli, bos_duyuru, False)['duyurular']
    an = time.time()
    for iyi in (True, False, None):
        isle(olcum, an, {b: {'iyi': iyi, 'ilk': None if iyi else an, 'hata': 0 if iyi else 3, 'son': an} for b in YOKLAMALAR})
        olcum = json.loads(json.dumps(olcum))
        olcum_gecerli(olcum)
        metin = sayfa(olcum, duyurular)
        gerek(IZ in metin and metin.count('class="p"') == 2 * len(BOLUMLER) and metin.rstrip().endswith('</html>') and '{{' not in metin, 'sayfa eksik')
        an += 60
    yaz('SINAMA GEÇTİ')
    return 0


def surum_koy(ad, dosyalar):
    """Dosyaları yeni bir sürüm klasörüne koyar, yetkisiz kullanıcıyla sınar. Geçmezse iz bırakmaz."""
    KOD.mkdir(parents=True, exist_ok=True)
    KOD.chmod(0o755)
    gecici = Path(tempfile.mkdtemp(prefix='.yeni-', dir=KOD))
    try:
        for dosya, veri in dosyalar.items():
            (gecici / dosya).write_bytes(veri)
            (gecici / dosya).chmod(0o644)
        gecici.chmod(0o755)
        calistir(python(), '-IB', gecici / 'durum.py', 'sina', VERI, cwd='/', env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C.UTF-8'}, **kimlik())
        hedef = KOD / ad
        if hedef.exists() and all((hedef / d).is_file() and (hedef / d).read_bytes() == v for d, v in dosyalar.items()):
            return ad
        if hedef.exists():
            os.replace(hedef, gecici / 'eski')
        os.replace(gecici, hedef)
        shutil.rmtree(hedef / 'eski', ignore_errors=True)
    finally:
        shutil.rmtree(gecici, ignore_errors=True)
    return ad


def baglan(ad):
    """Zamanlayıcının çalıştırdığı sürüm tek adımda değişir."""
    gecici = KOD / '.gecerli'
    gecici.unlink(missing_ok=True)
    gecici.symlink_to(ad)
    os.replace(gecici, KOD / 'gecerli')


def python():
    return '/usr/bin/python3' if Path('/usr/bin/python3').exists() else sys.executable


def kod_kaydi():
    try:
        return json.loads((KOD / 'kayit.json').read_text())
    except (FileNotFoundError, ValueError):
        return {}


def yayindaki():
    try:
        c = json.loads(YAYIN_KAYDI.read_text()).get('kurulu', '')
        return c if re.fullmatch('[0-9a-f]{40}', c) else ''
    except (OSError, ValueError, AttributeError):
        return ''


def yenile():
    """Site yeni sürüme geçtiyse betiği ve şablonu o sürümden alır (root; indirilen betiği kendisi çalıştırmaz).

    Sınamayı geçmeyen sürüm bir daha denenmez, ölçüm son iyi kopyayla sürer."""
    d, simdi = kod_kaydi(), os.readlink(KOD / 'gecerli')
    onceki = d.get('onceki')
    # Yeni kopya sınamadan geçip yine de ölçüm yapamıyorsa: eskisine dön.
    if onceki and (KOD / onceki).is_dir() and time.time() - d['gecis'] > 240:
        try:
            yas = time.time() - (VERI / 'olcum.json').stat().st_mtime
        except FileNotFoundError:
            yas = BAYAT + 1
        if yas > 240:
            baglan(onceki)
            sakla(KOD / 'kayit.json', json.dumps({**d, 'onceki': None}))
            yaz(f'{simdi} kopyası ölçüm yapamadı, {onceki} kopyasına dönüldü')
            return 1
        if time.time() - d['gecis'] > 3600:
            d['onceki'] = None
            sakla(KOD / 'kayit.json', json.dumps(d))
    commit = yayindaki()
    if not commit or commit == d.get('bakilan'):
        return 0
    d['bakilan'] = commit
    try:
        dosyalar = {ad: calistir('git', '-C', DEPO, 'show', f'{commit}:{yol}', env={'PATH': '/usr/bin:/bin', 'HOME': '/root', 'LC_ALL': 'C'})
                    for ad, yol in DEPODA.items()}
    except Dur:
        yaz(f'{commit[:12]} sürümünde durum sayfası yok; {simdi} kopyası sürüyor')
        sakla(KOD / 'kayit.json', json.dumps(d))
        return 0
    if all((KOD / simdi / ad).read_bytes() == veri for ad, veri in dosyalar.items()):
        sakla(KOD / 'kayit.json', json.dumps(d))
        return 0
    try:
        yeni = surum_koy(commit[:12], dosyalar)
    except Dur as hata:
        yaz(f'{commit[:12]} sürümünün durum betiği sınamadan geçmedi, {simdi} kopyası sürüyor. {hata}')
        sakla(KOD / 'kayit.json', json.dumps(d))
        return 1
    if yeni != simdi:
        d['onceki'] = simdi
    d['gecis'] = time.time()
    sakla(KOD / 'kayit.json', json.dumps(d))
    baglan(yeni)
    eski_kopyalar(yeni, simdi)
    yaz(f'Durum betiği {yeni} sürümüne geçti')
    return 0


def eski_kopyalar(*kalan):
    for yer in KOD.iterdir():
        if yer.is_dir() and not yer.is_symlink() and yer.name not in (*kalan, 'kurucu'):
            shutil.rmtree(yer, ignore_errors=True)


KORUMA = '''NoNewPrivileges=yes
ProtectSystem=strict
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
MemoryDenyWriteExecute=yes
SystemCallArchitectures=native
SystemCallFilter=@system-service
MemoryMax=192M
TasksMax=32
'''


def birimler():
    py = python()
    return {
        f'{AD}.service': f'''[Unit]
Description=status.roofpos.com ölçümü
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User={KULLANICI}
Group={KULLANICI}
ExecStart={py} -IB {KOD}/gecerli/durum.py olc
TimeoutStartSec=90
StateDirectory={AD}
ReadWritePaths={SAYFA.parent}
UMask=0022
ProtectHome=yes
ProtectProc=invisible
CapabilityBoundingSet=
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
{KORUMA}''',
        f'{AD}.timer': '''[Unit]
Description=status.roofpos.com dakikada bir ölçülür

[Timer]
OnCalendar=*-*-* *:*:00
AccuracySec=1s

[Install]
WantedBy=timers.target
''',
        f'{AD}-yenile.service': f'''[Unit]
Description=status.roofpos.com betiğini kurulu sürümle eşitler
After={AD}.service

[Service]
Type=oneshot
ExecStart={py} -IB {KOD}/kurucu/durum.py yenile
TimeoutStartSec=5min
ReadWritePaths={KOD}
UMask=0022
ProtectHome=read-only
PrivateNetwork=yes
CapabilityBoundingSet=CAP_SETUID CAP_SETGID
{KORUMA}''',
        f'{AD}-yenile.timer': '''[Unit]
Description=status.roofpos.com betiğinin sürümüne bakar

[Timer]
OnActiveSec=5min
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
''',
    }


# Yeni sürümden gelen kopya root olarak çalışmaz; kaldırmayı kuran kopya yapar.
KISAYOL_METNI = '''#!/bin/sh
cd /
if [ "$1" = kaldir ]; then exec {py} -IB {kod}/kurucu/durum.py kaldir; fi
exec runuser -u {kullanici} -- {py} -IB {kod}/gecerli/durum.py "$@"
'''


def bizim_sayfa():
    return SAYFA.is_file() and IZ in SAYFA.read_text('utf-8', 'replace')


def kur():
    """Kurar ya da yeniler. Başarıda 0 döner; son satır hep SONUÇ: ile başlar. Başka bir betikten de çağrılabilir."""
    ilk, degisti = not (BIRIM / f'{AD}.timer').exists(), False
    try:
        gerek(os.geteuid() == 0 or KOK, 'root yetkisi gerekli (sudo)')
        gerek(KOK or Path('/run/systemd/system').is_dir(), 'Bu sunucuda systemd zamanlayıcısı kullanılamıyor')
        os.umask(0o022)
        if not KOK:
            try:
                kimlik()
            except KeyError:
                calistir('useradd', '--system', '--user-group', '--no-create-home', '--home-dir', '/nonexistent', '--shell', '/usr/sbin/nologin', KULLANICI)
        dosyalar = {'durum.py': Path(__file__).read_bytes(), 'sablon.html': sablon().encode()}
        commit = next((y.name for y in BURASI.parents if re.fullmatch('[0-9a-f]{40}', y.name)), '')
        ad = commit[:12] or 'elle-' + hashlib.sha256(b''.join(dosyalar.values())).hexdigest()[:12]
        surum_koy(ad, dosyalar)
        surum_koy('kurucu', dosyalar)
        eski = os.readlink(KOD / 'gecerli') if (KOD / 'gecerli').is_symlink() else None
        # Sayfa klasörü yetkisiz kullanıcınındır; eski sayfa `kaldir` için saklanır.
        SAYFA.parent.mkdir(parents=True, exist_ok=True)
        if ilk and SAYFA.is_file() and not SAYFA.is_symlink() and not bizim_sayfa():
            sakla(KOD / 'eski-sayfa.html', SAYFA.read_text('utf-8'))
        degisti = True
        baglan(ad)
        sakla(KOD / 'kayit.json', json.dumps({'bakilan': yayindaki(), 'onceki': None, 'gecis': time.time()}))
        BIRIM.mkdir(parents=True, exist_ok=True)
        for dosya, metin in birimler().items():
            sakla(BIRIM / dosya, metin)
        KISAYOL.parent.mkdir(parents=True, exist_ok=True)
        sakla(KISAYOL, KISAYOL_METNI.format(py=python(), kod=KOD, kullanici=KULLANICI))
        KISAYOL.chmod(0o755)
        SAYFA.parent.chmod(0o755)
        if not KOK:
            shutil.chown(SAYFA.parent, KULLANICI, KULLANICI)
        calistir('systemctl', 'daemon-reload')
        yaz('İlk ölçüm yapılıyor (en çok bir dakika)…')
        an = time.time()
        calistir('systemctl', 'start', f'{AD}.service')
        gerek(bizim_sayfa() and SAYFA.stat().st_mtime >= an - 90, 'Ölçüm çalıştı ama sayfa oluşmadı')
        # Hiçbirine ulaşılamıyorsa sorun büyük olasılıkla ölçümdedir: herkese yanlış kırmızı gösterilmesin.
        gerek(not ilk or any(b['hal'] == 'iyi' for b in oku('olcum', olcum_gecerli, bos_olcum, False)['bolumler'].values()),
              'Sunucu kendi dış adreslerinin hiçbirine ulaşamadı (roofpos.com, pos, app, menu, api)')
        calistir('systemctl', 'enable', '--now', f'{AD}.timer', f'{AD}-yenile.timer')
        calistir('systemctl', 'is-active', f'{AD}.timer', f'{AD}-yenile.timer')
        eski_kopyalar(ad, eski)
    except (Dur, OSError) as hata:
        yaz(f'DURDUM: {hata}')
        if ilk and degisti:
            with contextlib.suppress(Dur, OSError):
                sok()
                yaz('Eski durum sayfası geri kondu.')
        elif degisti and eski:
            with contextlib.suppress(OSError):
                baglan(eski)
        yaz('SONUÇ: DURUM SAYFASI KURULMADI. ' + ('Eski sayfa yerinde.' if ilk else 'Önceki kurulum sürüyor.') + ' Bu çıktının tamamını gönderin.')
        return 1
    olcum = oku('olcum', olcum_gecerli, bos_olcum, False)
    if kalan := [M['tr'][b] for b in BOLUMLER if olcum['bolumler'].get(b, {'hal': 'yok'})['hal'] != 'iyi']:
        yaz('DİKKAT: ilk ölçümde yanıt alınamayan bölümler: ' + ', '.join(kalan) + '. Siteler dışarıdan açılıyorsa bu çıktıyı gönderin; '
            'sunucu kendi adreslerine ulaşamıyor olabilir.')
    yaz('SONUÇ: DURUM SAYFASI AÇIK. https://status.roofpos.com dakikada bir ölçülür. Bakmak için: roofpos-durum bak')
    return 0


def sok():
    zamanlayici = [f'{AD}.timer', f'{AD}-yenile.timer']
    if any((BIRIM / z).exists() for z in zamanlayici):
        calistir('systemctl', 'disable', '--now', *zamanlayici)
        calistir('systemctl', 'stop', f'{AD}.service', f'{AD}-yenile.service')
    # Klasör önce root'a döner: eski sayfa yazılırken yetkisiz kullanıcı araya giremesin.
    if SAYFA.parent.is_dir():
        if not KOK:
            shutil.chown(SAYFA.parent, 0, 0)
        eski = KOD / 'eski-sayfa.html'
        if bizim_sayfa() or not SAYFA.exists():
            sakla(SAYFA, eski.read_text('utf-8') if eski.exists() else ESKI_SAYFA)
    for dosya in birimler():
        (BIRIM / dosya).unlink(missing_ok=True)
    calistir('systemctl', 'daemon-reload')
    KISAYOL.unlink(missing_ok=True)
    shutil.rmtree(KOD, ignore_errors=True)


ESKI_SAYFA = '''<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Roof POS</title><h1>Servis durumu</h1><p><a href="/ready">Son sağlık kontrolü</a></p></html>
'''


def kaldir():
    gerek(os.geteuid() == 0 or KOK, 'root yetkisi gerekli (sudo)')
    sok()
    yaz(f'SONUÇ: KALDIRILDI. Eski durum sayfası yerinde. Ölçüm kayıtları duruyor: {VERI}')
    return 0


def bak():
    """Yalnız okur."""
    gerek((KOD / 'gecerli').is_symlink(), 'Durum sayfası kurulu değil. Kurmak için: durum.py kur')
    olcum = oku('olcum', olcum_gecerli, bos_olcum, False)
    duyurular = oku('duyuru', duyuru_gecerli, bos_duyuru, False)['duyurular']
    d = kod_kaydi()
    yaz(f"Betik       : {os.readlink(KOD / 'gecerli')}" + (f" (yayındaki sürüm {d['bakilan'][:12]})" if d.get('bakilan') else ''))
    hal = sp.run(['systemctl', 'is-active', f'{AD}.timer'], stdout=sp.PIPE, stderr=sp.DEVNULL).stdout.decode().strip()
    yaz(f"Zamanlayıcı : {'açık' if hal == 'active' else 'KAPALI'}")
    if not olcum.get('son'):
        yaz('SONUÇ: HENÜZ ÖLÇÜM YOK.')
        return 1
    yas = time.time() - olcum['son']
    yaz(f"Son ölçüm   : {tarih_saat(olcum['son'], 'tr')} ({round(yas / 60)} dakika önce), başlangıç {tarih(olcum['basladi'], 'tr')}")
    for b in BOLUMLER:
        yaz(f"  {M['tr'][b]:<38} {M['tr'][olcum['bolumler'].get(b, {'hal': 'yok'})['hal']]}")
    acik = [o for o in olay_listesi(olcum, duyurular, time.time(), 'tr') if o['acik']]
    for o in acik:
        yaz(f"  açık: {o['no']} {html.unescape(o['baslik'])}")
    if yas > BAYAT or hal != 'active':
        yaz('SONUÇ: ÖLÇÜM DURMUŞ. Bakılacak yer: journalctl -u roofpos-durum')
        return 1
    yaz('SONUÇ: ' + html.unescape(manset(olcum, olay_listesi(olcum, duyurular, olcum['son'], 'tr'), olcum['son'], 'tr')[1]) + '.')
    return 0


def main(argv):
    isler = {'kur': kur, 'kaldir': kaldir, 'olc': lambda: (kullanici_ol(), olc())[1], 'bak': bak, 'yenile': yenile}
    try:
        if argv[:1] == ['olay']:
            return olay(argv[1:])
        if argv[:1] == ['sina'] and len(argv) <= 2:
            return sina(*argv[1:])
        if len(argv) == 1 and argv[0] in isler:
            return isler[argv[0]]()
        print(__doc__)
        return 2
    except (Dur, OSError) as hata:
        yaz(f'DURDUM: {hata}\nSONUÇ: YAPILMADI.')
        return 1


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    kod = main(sys.argv[1:])
    sys.stdout.flush()
    os._exit(kod)  # takılıp kalmış bir yoklama kapanışı bekletmesin
