#!/usr/bin/env python3
"""roofpos.com adreslerini sunucunun mevcut nginx'ine ekler.

  python3 -IB nginx_kur.py                          yalnız kontrol, hiçbir şeyi değiştirmez
  python3 -IB nginx_kur.py --kur hepsi --bekle 180  13 adresin hepsi: önce 80 numaralı kapı, sonra DNS'i
                                                    bekler (en çok 180 dakika), sonra sertifika ve 443
  python3 -IB nginx_kur.py --kur alt                yalnız 11 alt adres
  python3 -IB nginx_kur.py --kur ana                yalnız roofpos.com ve www (alt adresler çalıştıktan sonra)
  python3 -IB nginx_kur.py --geri-al                eklenen bütün nginx dosyalarını kaldırır
  python3 -IB nginx_kur.py --geri-al ana            yalnız roofpos.com ve www

DNS, betik "80 HAZIR" yazmadan bu sunucuya çevrilmez: nginx adları tanımadan önce gelen
ziyaretçi başka bir işletmenin sitesini görürdü.
Aynı nginx çalışan kasayı ve başka işletmelerin sitelerini de yayınlar. Bu yüzden
var olan hiçbir nginx dosyası değiştirilmez, beklenmeyen her durumda durulur,
nginx yeniden başlatılmaz (yalnız reload) ve her değişiklikten sonra öteki siteler
öncekiyle karşılaştırılır; fark varsa eski hal kendiliğinden geri gelir.
--kur yeniden çalıştırılabilir: sertifikası hazır olan adları açar, ötekiler bekler.
"""
import argparse
import concurrent.futures
import contextlib
import fcntl
import fnmatch
import glob
import hashlib
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import ssl
import struct
import subprocess as sp
import sys
import tarfile
import tempfile
import time

BURASI = Path(__file__).resolve().parent
KASA = ('kasa.justgida.com', 'crm.justgida.com')
TEST = 'test.theroofoffice.com'
# Kasa ve CRM sağlıklı olmadan başlanmaz. Test sitesi bozuk ya da yok olabilir; deneme ona bağlı değildir,
# ama sağlıklıysa öteki siteler gibi işlemden sonra da sağlıklı kalması aranır.
ZORUNLU = (*KASA, TEST)
YOLLAR = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin'
KAYNAK = {'alt': 'alt-adresler.conf', 'ana': 'ana-adres.conf'}
SITE = {'alt': 'zz-roofpos-alt.conf', 'ana': 'zz-roofpos-ana.conf'}
ORTAK = ('ortak.conf', 'vekil.conf', 'yonetim.conf')
IMZA = '# nginx_kur.py yazdı. Elle değiştirmeyin; kaldırmak için: nginx_kur.py --geri-al\n'
# Uygulamaya giden adlar ve 200 dönmesi gereken yol.
VEKILLI = {ad + '.roofpos.com': '/api/health/ready' for ad in ('hq', 'team', 'app', 'pos', 'menu')}
VEKILLI |= {'status.roofpos.com': '/ready', 'roofpos.com': '/api/health/ready'}


class Dur(Exception):
    """Beklenen ret ya da hata; iletisi olduğu gibi ekrana yazılır."""


class Kesildi(BaseException):
    """Ctrl-C, kopan bağlantı ya da --geri-al ile durdurulma. Dur değil: Dur yakalayan yerler bunu yutmamalı."""


class Ekran:
    """Bağlantı kopunca yazacak yer kalmaz. Yazamamak geri almayı ya da son denetimleri yarıda kesmemeli."""

    def __init__(self, asil):
        self.asil = asil

    def write(self, metin):
        self._dene('write', metin)
        return len(metin)

    def flush(self):
        self._dene('flush')

    def _dene(self, ad, *deger):
        try:
            getattr(self.asil, ad)(*deger)
        except OSError:
            self.asil = open(os.devnull, 'w')


def gerek(kosul, neden):
    if not kosul:
        raise Dur(neden)


class Ortam:
    """Sunucudaki yollar. ROOFPOS_SINAMA_KOKU yalnız test_nginx_kur.py içindir."""

    def __init__(self):
        kok = os.environ.get('ROOFPOS_SINAMA_KOKU')
        self.kok = Path(kok).resolve() if kok else None
        gerek(self.kok != Path('/'), 'Sınama kökü / olamaz')
        self.sinama = json.loads((self.kok / 'sinama.json').read_text()) if self.kok else {}
        self.http = self.sinama.get('http', 80)
        self.https = self.sinama.get('https', 443)
        self.uygulama = self.sinama.get('uygulama', 8120)  # deneme kurulumu; 8110 başka sitenin
        self.nginx = self.yol('/etc/nginx')
        self.durum = self.yol('/var/lib/roofpos-nginx')
        self.acme = self.yol('/var/lib/roofpos-acme')
        self.yedek = self.yol('/var/backups/roofpos-nginx')
        self.sertifika = self.yol('/etc/letsencrypt')
        self.sayfa = self.yol('/srv/roofpos-status')
        self.olcen = self.yol('/etc/systemd/system/roofpos-durum.timer')  # deneme/durum.py kurulu

    def sayfa_baskasinin(self, yol):
        """Durum sayfasını ölçüm betiği üretiyorsa ona dokunulmaz: ne eskisi yazılır ne silinir."""
        return Path(yol) == self.sayfa / 'index.html' and self.olcen.exists() and Path(yol).is_file()

    def yol(self, y):
        return self.kok / y.lstrip('/') if self.kok else Path(y)

    def komut(self, ad):
        if self.kok:
            aday = self.kok / 'bin' / ad
            return str(aday) if aday.exists() else (shutil.which(ad) if ad in ('openssl', 'git') else None)
        return shutil.which(ad, path=YOLLAR)

    def calistir(self, ad, *args, sure=60, **ek):
        yol = self.komut(ad)
        if not yol:
            return sp.CompletedProcess([ad], 127, '', ad + ' yok')
        env = {'PATH': YOLLAR, 'HOME': '/root', 'LC_ALL': 'C', 'GIT_TERMINAL_PROMPT': '0', 'GIT_OPTIONAL_LOCKS': '0', **ek}
        try:
            return sp.run([yol, *map(str, args)], stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.PIPE,
                          text=True, errors='replace', env=env, timeout=sure)
        except sp.TimeoutExpired:
            return sp.CompletedProcess([ad], 124, '', ad + ' zamanında bitmedi')

    def adresler(self, ad):
        if self.sinama:
            return set(json.loads((self.kok / 'sinama.json').read_text())['dns'].get(ad, []))
        # Önce alan adının kendi sunucusu: aradaki önbellek eski yanıtı saatlerce tutabilir.
        with contextlib.suppress(OSError, ValueError, struct.error, IndexError):
            return dns_yetkili(ad)
        try:
            return {b[4][0] for b in socket.getaddrinfo(ad, None, proto=socket.IPPROTO_TCP)}
        except OSError:
            return set()

    def kendi_adresleri(self):
        if self.sinama:
            return set(self.sinama['adresler'])
        try:
            veri = json.loads(self.calistir('ip', '-j', 'addr').stdout or '[]')
        except ValueError:
            veri = []
        return {a['local'] for k in veri for a in k.get('addr_info', [])
                if ipaddress.ip_address(a['local']).is_global}


# --- DNS ----------------------------------------------------------------------

def dns_sor(sunucu, ad, tur, kapi=53, sure=4):
    """Tek UDP sorgusu: [(ad, tür, değer)]. tur: 1 A, 2 NS, 28 AAAA; CNAME (5) yanıtta kendiliğinden gelir."""
    no = secrets.token_bytes(2)
    soru = b''.join(bytes([len(p)]) + p for p in ad.encode('ascii').split(b'.')) + b'\0' + struct.pack('>HH', tur, 1)
    with socket.socket(socket.AF_INET6 if ':' in sunucu else socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(sure)
        s.connect((sunucu, kapi))
        s.send(no + struct.pack('>HHHHH', 0x0100, 1, 0, 0, 0) + soru)
        y = s.recv(4096)
    bayrak, _, kac = struct.unpack('>HHH', y[2:8])
    # 0 yanıt var, 3 böyle bir ad yok. Kesik ya da reddedilmiş yanıt "kayıt yok" sayılmaz.
    if y[:2] != no or y[12:12 + len(soru)] != soru or bayrak & 0x0200 or bayrak & 15 not in (0, 3):
        raise ValueError('DNS yanıtı')

    def oku(i):
        parca, son = [], None
        for _ in range(64):
            n = y[i]
            if n >= 192:
                son = i + 2 if son is None else son
                i = (n & 63) << 8 | y[i + 1]
            elif n:
                parca.append(y[i + 1:i + 1 + n].decode('ascii').lower())
                i += n + 1
            else:
                return '.'.join(parca), i + 1 if son is None else son
        raise ValueError('DNS yanıtı')
    i, cikti = 12 + len(soru), []
    for _ in range(kac):
        kim, i = oku(i)
        t, _, _, boy = struct.unpack('>HHIH', y[i:i + 10])
        i += 10
        if t in (1, 28):
            cikti.append((kim, t, socket.inet_ntop(socket.AF_INET if t == 1 else socket.AF_INET6, y[i:i + boy])))
        elif t in (2, 5):
            cikti.append((kim, t, oku(i)[0]))
        i += boy
    return cikti


def dns_yetkili(ad, alan='roofpos.com'):
    """Adın A ve AAAA adresleri, doğrudan alan adının kendi DNS sunucusundan."""
    yerel = re.findall(r'(?m)^nameserver\s+([0-9a-fA-F.:]+)', Path('/etc/resolv.conf').read_text())
    for y in yerel[:2]:
        with contextlib.suppress(OSError, ValueError, struct.error, IndexError):
            for ns in [d for _, t, d in dns_sor(y, alan, 2) if t == 2][:3]:
                for adres in sorted({b[4][0] for b in socket.getaddrinfo(ns, 53, socket.AF_INET)}):
                    with contextlib.suppress(OSError, ValueError, struct.error, IndexError):
                        yanit = [k for tur in (1, 28) for k in dns_sor(adres, ad, tur)]
                        # www gibi bir takma adın hedefi başka bölgedeyse burada yanıt yarımdır.
                        if any(t == 5 for _, t, _ in yanit) and not any(t in (1, 28) for _, t, _ in yanit):
                            raise ValueError('takma ad')
                        return {d for _, t, d in yanit if t in (1, 28)}
    raise ValueError('yetkili sunucu yanıt vermedi')


# --- nginx yapılandırmasını okuma -------------------------------------------

PARCA = re.compile(r'''\s+|\#[^\n]*|(?P<s>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{};]|(?:\\.|\$\{[^}]*\}|[^\s{};\\])+)''', re.S)


def ayristir(metin, dosya):
    """[(ad, değerler, iç blok ya da None, dosya)]"""
    kok, yigin, cumle, i = [], [], [], 0
    simdi = kok
    while i < len(metin):
        m = PARCA.match(metin, i)
        gerek(m, f'nginx dosyası okunamadı: {dosya}')
        i, s = m.end(), m['s']
        if s is None:
            continue
        if s == ';':
            if cumle:
                simdi.append((cumle[0], cumle[1:], None, dosya))
            cumle = []
        elif s == '{':
            gerek(cumle, f'nginx dosyası okunamadı: {dosya}')
            ic = []
            simdi.append((cumle[0], cumle[1:], ic, dosya))
            yigin.append(simdi)
            simdi, cumle = ic, []
        elif s == '}':
            gerek(yigin and not cumle, f'nginx dosyası okunamadı: {dosya}')
            simdi = yigin.pop()
        else:
            cumle.append(s[1:-1] if s[0] in '"\'' and len(s) > 1 else s)
    gerek(not yigin and not cumle, f'nginx dosyası okunamadı: {dosya}')
    return kok


class Yapi:
    """nginx -T çıktısı: nginx'in kendisinin okuduğu dosyalar, okuduğu sırada."""

    def __init__(self, cikti, kok):
        parcalar = re.split(r'^# configuration file (/.*):$\n', cikti, flags=re.M)
        self.dosyalar = dict(zip(parcalar[1::2], parcalar[2::2]))
        gerek(self.dosyalar, 'nginx -T çıktısı okunamadı')
        self.kok = kok
        self.ana = next(iter(self.dosyalar))
        self.include = []
        self.agac = self._ac(ayristir(self.dosyalar[self.ana], self.ana), ())
        self.http = [d for ad, _, ic, _ in self.agac if ad == 'http' for d in ic]
        self.sunucular = [Sunucu(ic, dosya) for ad, _, ic, dosya in self.http if ad == 'server']
        self.stream = [Sunucu(ic, dosya) for ad, _, blok, _ in self.agac if ad == 'stream'
                       for ad2, _, ic, dosya in blok if ad2 == 'server']

    def _ac(self, agac, baglam):
        cikti = []
        for ad, deger, ic, dosya in agac:
            if ad == 'include' and ic is None and deger:
                kalip = deger[0] if deger[0].startswith('/') else str(self.kok / deger[0])
                self.include.append((baglam, kalip))
                for d in sorted(self.dosyalar, key=os.fsencode):
                    if len(Path(d).parts) == len(Path(kalip).parts) and all(
                            fnmatch.fnmatchcase(a, b) for a, b in zip(Path(d).parts, Path(kalip).parts)):
                        gerek(len(baglam) < 20, 'include döngüsü')
                        cikti += self._ac(ayristir(self.dosyalar[d], d), baglam)
            else:
                cikti.append((ad, deger, self._ac(ic, (*baglam, ad)) if ic is not None else None, dosya))
        return cikti

    def varsayilanlar(self, kapilar):
        """Her adres:kapı için, adı tanınmayan isteğe yanıt veren blok."""
        ilk, acik = {}, {}
        for s in self.sunucular:
            for d in s.dinle:
                if d['kapi'] in kapilar:
                    kimlik = (s.dosya, tuple(s.adlar), s.sira(self.sunucular))
                    ilk.setdefault((d['adres'], d['kapi']), kimlik)
                    if {'default_server', 'default'} & d['ek']:
                        acik.setdefault((d['adres'], d['kapi']), kimlik)
        return {**ilk, **acik}


class Sunucu:
    def __init__(self, ic, dosya):
        self.ic, self.dosya = ic, dosya
        self.adlar = [a.lower() for ad, v, _, _ in ic if ad == 'server_name' for a in v]
        self.dinle = [self._dinle(v) for ad, v, _, _ in ic if ad == 'listen'] or [self._dinle(['80'])]

    def sira(self, hepsi):
        return sum(1 for s in hepsi[:next(i for i, x in enumerate(hepsi) if x is self)] if s.dosya == self.dosya)

    @staticmethod
    def _dinle(v):
        a = v[0]
        if a.startswith('unix:'):
            return {'adres': a, 'kapi': 0, 'ek': set(v[1:])}
        if a.isdigit():
            adres, kapi = '*', a
        else:
            m = re.fullmatch(r'(\[[^]]*\]|[^:]*)(?::(\d+))?', a)
            gerek(m, 'listen satırı anlaşılamadı')
            adres, kapi = m[1], m[2] or '80'
        return {'adres': '*' if adres in ('*', '0.0.0.0') else adres, 'kapi': int(kapi), 'ek': set(v[1:])}

    def topla(self, adlar, ic=None):
        for ad, v, alt, _ in self.ic if ic is None else ic:
            if ad in adlar:
                yield ad, v
            if alt:
                yield from self.topla(adlar, alt)


# --- yazılacak dosyalar ------------------------------------------------------

def bolumler(kip):
    """Kaynak dosyadaki "#@ ad" bölümleri: {ad: 443 bloğu}."""
    parca = re.split(r'^#@ (\S+)\n', (BURASI / 'nginx' / KAYNAK[kip]).read_text(), flags=re.M)
    return dict(zip(parca[1::2], parca[2::2]))


ADLAR = {kip: tuple(bolumler(kip)) for kip in KAYNAK}
HEPSI = tuple(a for v in ADLAR.values() for a in v)


def site_metni(o, kip, hazir, alti):
    """Hazır adlar: 443 ve 80'den yönlendirme. Bekleyenler: yalnız 80, yalnız sertifika doğrulaması."""
    def seksen(adlar, yanit):
        if not adlar:
            return ''
        return ('server {\n    listen 80;\n    server_name ' + ' '.join(adlar) + ';\n    include roofpos/ortak.conf;\n\n'
                '    location ^~ /.well-known/acme-challenge/ {\n        root /var/lib/roofpos-acme;\n'
                '        default_type text/plain;\n        try_files $uri =404;\n    }\n'
                '    location / {\n        return ' + yanit + ';\n    }\n}\n\n')
    blok = bolumler(kip)
    metin = IMZA + '\n' + seksen([a for a in blok if a in hazir], '308 https://$host$request_uri')
    metin += seksen([a for a in blok if a not in hazir], '404')
    metin += '\n'.join(blok[a].strip() + '\n' for a in blok if a in hazir)
    for kapi, gercek, ek in ((80, o.http, ''), (443, o.https, ' ssl')):
        satir = f'    listen {gercek}{ek};\n'
        if kapi in alti:
            satir += f'    listen [::]:{gercek}{ek};\n'
        metin = metin.replace(f'    listen {kapi}{ek};\n', satir)
    if o.kok:  # yalnız sınama
        for y in ('/etc/letsencrypt', '/var/lib/roofpos-acme', '/srv/roofpos-status'):
            metin = metin.replace(y, str(o.yol(y)))
        metin = metin.replace('127.0.0.1:8120', f'127.0.0.1:{o.uygulama}')
    return metin


def dosyalar(o, kipler, hazir, alti, hedef):
    if not kipler:
        return {}
    y = {o.nginx / 'roofpos' / ad: (IMZA + (BURASI / 'nginx' / ad).read_text()).encode() for ad in ORTAK}
    y |= {hedef / SITE[kip]: site_metni(o, kip, hazir, alti).encode() for kip in kipler}
    if 'alt' in kipler and not o.sayfa_baskasinin(o.sayfa / 'index.html'):
        y[o.sayfa / 'index.html'] = (BURASI / 'status/index.html').read_bytes()
    return y


def ozet(b):
    return hashlib.sha256(b).hexdigest()


def yaz(yol, veri, izin=0o644):
    """Tek adımda yaz. Geçici ad noktayla başlar; nginx'in * kalıbı onu okumaz."""
    yol.parent.mkdir(parents=True, exist_ok=True)
    gecici = yol.with_name('.' + yol.name + '.yeni')
    with open(os.open(gecici, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600), 'wb') as f:
        f.write(veri)
        os.fchmod(f.fileno(), izin)
        f.flush()
        os.fsync(f.fileno())
    os.replace(gecici, yol)


# --- yoklamalar --------------------------------------------------------------

def iste(kapi, ad, yol='/', tls=False, sni=True, sure=8, adres='127.0.0.1'):
    """(durum, başlıklar, gövde, sertifika özeti). Yalnız bu makinedeki kapıya gider."""
    soket = socket.create_connection((adres, kapi), timeout=sure)
    iz = None
    try:
        if tls:
            c = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            c.check_hostname, c.verify_mode = False, ssl.CERT_NONE
            soket = c.wrap_socket(soket, server_hostname=ad if sni else None)
            iz = ozet(soket.getpeercert(True))
        b = http.client.HTTPConnection(adres, kapi, timeout=sure)
        b.sock = soket
        b.request('GET', yol, headers={'Host': ad, 'User-Agent': 'roofpos-nginx-kontrol', 'Connection': 'close'})
        r = b.getresponse()
        return r.status, r.headers, r.read(65536), iz
    finally:
        soket.close()


def ornek(is_):
    """Karşılaştırılacak iz: (durum ya da hata türü, sertifika özeti)."""
    kapi, ad, tls, sni = is_
    try:
        durum, _, _, iz = iste(kapi, ad, tls=tls, sni=sni)
        return durum, iz
    except (OSError, http.client.HTTPException, ValueError) as e:
        return 'hata:' + type(e).__name__, None


def yoklanacaklar(o, y):
    isler = {(o.http, 'tanimsiz.invalid', False, False), (o.https, 'tanimsiz.invalid', True, True),
             (o.https, 'tanimsiz.invalid', True, False)}
    for s in y.sunucular:
        for d in s.dinle:
            if d['adres'] == '*' and d['kapi'] in (o.http, o.https):
                isler |= {(d['kapi'], ad, 'ssl' in d['ek'], True) for ad in s.adlar
                          if re.fullmatch(r'[a-z0-9.-]+\.[a-z0-9-]+', ad) and ad not in HEPSI}
    return sorted(isler)


def olc(isler):
    with concurrent.futures.ThreadPoolExecutor(6) as havuz:
        return dict(zip(isler, havuz.map(ornek, isler)))


def saglam(o, kapi=None, ad=None):
    """Uygulamanın sağlık yanıtı. kapi verilirse nginx'siz, yerel kapıdan."""
    try:
        durum, _, govde, _ = iste(kapi or o.https, ad, '/api/health/ready', tls=not kapi)
        veri = json.loads(govde)
        return durum == 200 and veri.get('status') == veri.get('database') == 'ok'
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        return False


def taban_al(o, y):
    isler = yoklanacaklar(o, y)
    a = olc(isler)
    time.sleep(1)
    b = olc(isler)
    # Kendiliğinden değişen site için yalnız "yanıt veriyor ve sertifikası aynı" aranır.
    # Zaten bozuk olan bir site geri almayı engellememeli: yalnız şu an sağlıklı olanlar aranır.
    return {k: (a[k], a[k] == b[k]) for k in isler}, [ad for ad in ZORUNLU if saglam(o, ad=ad)]


def bozulanlar(o, taban):
    taban, saglikli = taban
    simdi = olc(list(taban))
    kotu = []
    for k, ((durum, iz), sabit) in taban.items():
        yeni, yeni_iz = simdi[k]
        if sabit and yeni != durum or iz != yeni_iz or (
                str(yeni).startswith('hata:') and not str(durum).startswith('hata:')):
            kotu.append(f'{k[1]} ({k[0]})')
    return kotu + [ad + ' sağlık yanıtı' for ad in saglikli if not saglam(o, ad=ad)]


def kendi_sorunlari(o, hazir, kipler):
    """Bizim adreslerimiz nginx düzeyinde doğru mu? Uygulamanın adı tanıması ayrı yazılır."""
    kotu = []
    for kip in kipler:
        for ad in ADLAR[kip]:
            try:
                durum, h, _, _ = iste(o.http, ad)
                beklenen = (308, f'https://{ad}/') if ad in hazir else (404, None)
                if (durum, h['Location']) != beklenen:
                    kotu.append(f'{ad} (80): {durum}')
                if ad not in hazir:
                    continue
                durum, h, govde, iz = iste(o.https, ad, tls=True)
                if iz != ozet(ssl.PEM_cert_to_DER_cert(yaprak(o, ad))):
                    kotu.append(f'{ad}: başka bir sertifika geliyor')
                m = re.search(r'return (\d+) (\S+);', bolumler(kip)[ad])
                if ad == 'status.roofpos.com':
                    iyi = durum == 200 and 'Servis durumu' in govde.decode('utf-8', 'replace')
                elif ad == 'api.roofpos.com':
                    iyi = durum == 404
                elif ad in VEKILLI:
                    iyi = durum not in (502, 504)
                else:
                    iyi = m and durum == int(m[1]) and h['Location'] == m[2].strip('"').replace('$request_uri', '/')
                if not iyi:
                    kotu.append(f'{ad} (443): {durum}')
            except (OSError, http.client.HTTPException) as e:
                kotu.append(f'{ad}: {type(e).__name__}')
    return kotu


def tekrar(is_, kac=6, ara=2):
    """Geçici aksaklık geri almaya yol açmasın: sorun kalmayana dek birkaç kez dene."""
    for i in range(kac):
        kotu = is_()
        if not kotu:
            return []
        if i < kac - 1:
            time.sleep(ara)
    return kotu


# --- sertifika ---------------------------------------------------------------

def yaprak(o, ad):
    metin = (o.sertifika / 'live' / ad / 'fullchain.pem').read_text()
    return metin[:metin.index('-----END CERTIFICATE-----')] + '-----END CERTIFICATE-----\n'


def sertifika_hazir(o, ad):
    yer = o.sertifika / 'live' / ad
    if not (yer / 'fullchain.pem').is_file() or not (yer / 'privkey.pem').is_file():
        return False
    r = o.calistir('openssl', 'x509', '-in', yer / 'fullchain.pem', '-noout', '-checkend', '3600', '-ext', 'subjectAltName')
    return r.returncode == 0 and f'DNS:{ad}' in re.split(r'[\s,]+', r.stdout)


def certbot_hesaplari(o):
    return sorted(p.parent.name for p in (o.sertifika / 'accounts').glob('acme-v02.api.letsencrypt.org/directory/*/regr.json'))


def dns_sorunu(o, ad, alti):
    adresler, kendi = o.adresler(ad), o.kendi_adresleri()
    if not adresler:
        return 'DNS kaydı yok'
    if not kendi:
        return 'sunucunun genel adresi okunamadı'
    if adresler - kendi:
        return 'DNS başka bir adresi gösteriyor: ' + ', '.join(sorted(adresler - kendi))
    if any(':' in a for a in adresler) and 80 not in alti:
        return 'AAAA kaydı var ama nginx IPv6 dinlemiyor'
    return ''


def kapi_denemesi(o, ad):
    """Doğrulama dosyası DNS'teki her adresten gerçekten geliyor mu? Deneme hakkı boşa gitmesin."""
    dizin = o.acme / '.well-known/acme-challenge'
    dizin.mkdir(parents=True, exist_ok=True)
    for d in (o.acme, dizin.parent, dizin):
        d.chmod(0o755)
    ad_ = 'roofpos-deneme-' + secrets.token_hex(8)
    try:
        yaz(dizin / ad_, ad_.encode())
        for adres in o.adresler(ad):
            try:
                durum, _, govde, _ = iste(o.http, ad, '/.well-known/acme-challenge/' + ad_, adres=adres)
            except (OSError, http.client.HTTPException):
                return False
            if (durum, govde) != (200, ad_.encode()):
                return False
        return True
    finally:
        with contextlib.suppress(FileNotFoundError):
            (dizin / ad_).unlink()


def sertifika_al(o, ad, hesap):
    kanca = o.durum / 'yenileme-sonrasi.sh'
    return o.calistir(
        'certbot', 'certonly', '--webroot', '-w', o.acme, '-d', ad, '--cert-name', ad, '--non-interactive',
        '--keep-until-expiring', '--preferred-challenges', 'http', '--post-hook', kanca, '--account', hesap,
        sure=240, ROOFPOS_KURULUM='1').returncode == 0


def kanca_metni(o):
    canli = o.sertifika / 'live'
    return f'''#!/bin/sh
# certbot yenilemesinden sonra bir kez çalışır (bütün roofpos.com adları için tek reload).
# Sertifika gerçekten değişmediyse nginx'e dokunmaz.
[ -n "$ROOFPOS_KURULUM" ] && exit 0
damga={o.durum}/son-reload
yeni=$(find -L {canli}/roofpos.com {canli}/*.roofpos.com -name fullchain.pem -newer "$damga" 2>/dev/null)
[ -n "$yeni" ] || exit 0
{o.komut('nginx')} -t -q && {o.komut('systemctl')} reload nginx && touch "$damga"
'''.encode()


# --- ana iş ------------------------------------------------------------------

class Kurulum:
    def __init__(self, o):
        self.o = o
        self.hesap = None
        self.engel = []
        self.y = None

    # Okuma
    def dene(self, *args):
        """nginx -t ya da -T. Ayar hatası göstermeden kapanırsa (bellek, zaman aşımı) yeniden dener."""
        return next((r for r in (self.o.calistir('nginx', *args) for _ in range(2))
                     if not r.returncode or '[emerg]' in r.stderr), None) or self.o.calistir('nginx', *args)

    def nginx_oku(self):
        r = self.dene('-t')
        if r.returncode:
            neden = next((s for s in r.stderr.splitlines() if '[emerg]' in s), 'neden yazılmadı')
            raise Dur('nginx -t şu an geçmiyor, hiçbir şey değiştirilmedi: ' + neden[:300])
        r = self.dene('-T')
        gerek(r.returncode == 0, 'nginx -T çalışmadı: ' + next(
            (x for x in r.stderr.splitlines() if '[emerg]' in x or 'zamanında' in x), f'çıkış {r.returncode}')[:300])
        return Yapi(r.stdout, self.o.nginx)

    def durum_oku(self):
        try:
            return json.loads((self.o.durum / 'durum.json').read_text())
        except FileNotFoundError:
            return {'kipler': [], 'dosyalar': {}}

    def durum_yaz(self, d):
        yaz(self.o.durum / 'durum.json', json.dumps(d, indent=1).encode(), 0o600)

    def alti(self, y):
        return {k for k, g in ((80, self.o.http), (443, self.o.https))
                if any(d['adres'] == '[::]' and d['kapi'] == g for s in y.sunucular
                       if Path(s.dosya).name not in SITE.values() for d in s.dinle)}

    def hedef(self, y):
        """Yeni dosyanın konacağı, nginx'in zaten okuduğu klasör: http içindeki son uygun include."""
        uygun = [Path(k).parent for b, k in y.include if b == ('http',)
                 and Path(k).name in ('*', '*.conf') and Path(k).parent.is_dir()]
        gerek(uygun, 'nginx.conf içinde yeni site dosyası konacak bir include satırı yok')
        return uygun[-1]

    def son_yukleme(self, y):
        """nginx'in yapılandırmayı en son okuduğu an (en genç işçinin başlangıcı) ve ana süreç."""
        pid = next((v[0] for ad, v, _, _ in y.agac if ad == 'pid'), '/run/nginx.pid')
        try:
            ana = int(Path(pid).read_text())
            acik = float(Path('/proc/uptime').read_text().split()[0])
        except (OSError, ValueError):
            raise Dur('nginx ana süreci bulunamadı') from None
        isciler = {}
        for p in glob.glob('/proc/[0-9]*/stat'):
            with contextlib.suppress(OSError):
                alan = Path(p).read_text().rsplit(')', 1)[1].split()
                baslik = Path(p).with_name('cmdline').read_bytes()
                if int(alan[1]) == ana and b'worker process' in baslik and b'shutting' not in baslik:
                    isciler[int(p.split('/')[2])] = time.time() - acik + int(alan[19]) / os.sysconf('SC_CLK_TCK')
        gerek(isciler, 'nginx işçi süreci bulunamadı')
        return max(isciler.values()), isciler

    def yuklenmemis(self, y):
        """Diskte olup nginx'in henüz okumadığı değişiklikler. Bizim reload onları da açardı.
        Kendi dosyalarımız sayılmaz; onları yabanci() denetler."""
        d = self.durum_oku()
        kendi = {str(self.o.nginx / 'roofpos' / a) for a in ORTAK} | set(d['dosyalar']) | set(d.get('bekleyen', {}))
        an, _ = self.son_yukleme(y)
        yollar = set(y.dosyalar) - kendi
        # Yarıda kalan kendi yazmamız klasörün tarihini de değiştirmiştir.
        yollar |= set() if d.get('yarida') else {str(Path(k).parent) for _, k in y.include if '*' in k}
        gec = []
        for s in (x for x in y.sunucular if x.dosya not in kendi):
            yollar |= {str(self.o.nginx / v[0]) for _, v in s.topla({'ssl_certificate'}) if '$' not in v[0]}
        for yol in sorted(yollar):
            for s in (os.lstat, os.stat):
                with contextlib.suppress(OSError):
                    if s(yol).st_mtime > an + .2 or (os.path.isfile(yol) and s(yol).st_ctime > an + .2):
                        gec.append(yol)
                        break
        return gec

    def yabanci(self, d):
        """Yazacağımız yerde bizim olmayan ya da elle değiştirilmiş dosya."""
        kotu = []
        adaylar = {str(self.o.nginx / 'roofpos' / a) for a in ORTAK} | {str(self.o.sayfa / 'index.html')}
        for klasor in {self.o.nginx / 'sites-enabled', self.o.nginx / 'conf.d', self.o.nginx / 'sites-available'}:
            adaylar |= {str(klasor / a) for a in SITE.values()}
        for yol in sorted(adaylar | set(d['dosyalar'])):
            p = Path(yol)
            if self.o.sayfa_baskasinin(p):
                continue
            if p.is_symlink() or p.exists():
                if p.is_symlink() or not p.is_file() or d['dosyalar'].get(yol) != ozet(p.read_bytes()):
                    kotu.append(yol)
        return kotu

    def cakisma(self, y, kendi):
        kotu = []
        for s in y.sunucular:
            if s.dosya in kendi:
                continue
            for ad in s.adlar:
                duz = ad.lstrip('*.')
                desen = ad.startswith('~') and 'roofpos' in ad
                if desen or duz == 'roofpos.com' or duz.endswith('.roofpos.com'):
                    kotu.append(f'{ad} zaten tanımlı: {s.dosya}')
        return kotu

    def dinleme_engeli(self, y):
        o, kotu = self.o, []
        kapilar = (o.http, o.https)
        for s in y.sunucular + y.stream:
            for d in s.dinle:
                if d['kapi'] not in kapilar:
                    continue
                if s in y.stream:
                    kotu.append(f'{d["kapi"]} kapısını stream bloğu dinliyor: {s.dosya}')
                elif d['adres'] not in ('*', '[::]'):
                    kotu.append(f'{s.dosya} belirli bir adresi dinliyor ({d["adres"]}:{d["kapi"]}); '
                                'o adrese gelen istek yeni bloklara ulaşmaz')
                if 'proxy_protocol' in d['ek']:
                    kotu.append(f'{s.dosya} proxy_protocol kullanıyor')
                if 'ipv6only=off' in d['ek']:
                    kotu.append(f'{s.dosya} ipv6only=off kullanıyor')
                if d['adres'] == '*' and (d['kapi'] == o.https) != ('ssl' in d['ek']):
                    kotu.append(f'{s.dosya} {d["kapi"]} kapısında beklenmeyen listen satırı')
        acik = {d['kapi'] for s in y.sunucular for d in s.dinle if d['adres'] == '*'}
        kotu += [f'nginx IPv4 {k} kapısını dinlemiyor' for k in kapilar if k not in acik]
        return sorted(set(kotu))

    # Kontrol: kurulumu engelleyen her şey self.engel'e yazılır.
    def on_kontrol(self, kip=None):
        o = self.o
        self.engel = []
        gerek(os.geteuid() == 0 or o.kok, 'root gerekli: sudo ile çalıştırın')
        for k in ('nginx', 'systemctl', 'openssl'):
            gerek(o.komut(k), k + ' bulunamadı')
        self.y = y = self.nginx_oku()
        self.d = d = self.durum_oku()
        ekle = self.engel.append
        if o.calistir('systemctl', 'is-active', 'nginx').stdout.strip() != 'active':
            ekle('nginx, systemd altında etkin görünmüyor')
        if d.get('bekleyen'):
            ekle('Önceki çalıştırma yarıda kalmış. Önce: nginx_kur.py --geri-al')
        self.engel += [f'Dosya bize ait değil ya da elle değiştirilmiş: {p}' for p in self.yabanci(d)
                       if p not in d.get('bekleyen', {})]
        self.engel += self.dinleme_engeli(y) + self.cakisma(y, set(d['dosyalar']))
        self.engel += [f'nginx bu değişikliği henüz okumamış (önce sahibi incelesin): {p}' for p in self.yuklenmemis(y)]
        try:
            self.klasor = self.hedef(y)
        except Dur as e:
            ekle(str(e))
        for ad in ZORUNLU:
            if not any(ad in s.adlar and any(x['kapi'] == o.https for x in s.dinle) for s in y.sunucular):
                sorun = f'{ad} bu nginx yapılandırmasında yok'
            elif not saglam(o, ad=ad):
                sorun = f'{ad} şu an sağlıklı değil'
            else:
                continue
            if ad == TEST:
                print(f'not: {sorun}. Deneme ona bağlı değil, engel sayılmadı')
            else:
                ekle(sorun)
        if kip in (None, 'hepsi'):
            if not o.komut('certbot'):
                ekle('certbot yok; sertifika alınamaz')
            elif not self.hesap and len(certbot_hesaplari(o)) != 1:
                ekle(f'certbot hesabı seçilemedi ({len(certbot_hesaplari(o))} hesap var)')
        if kip == 'hepsi':
            self.engel += [f'Deneme uygulaması {ad} adına yanıt vermiyor (127.0.0.1:{o.uygulama}). Önce: kur.py kur'
                           for ad in VEKILLI if not saglam(o, o.uygulama, ad)]
        for ad in ('kasa-release', 'pos-test'):
            for _ in range(1 if kip is None else 20):
                hal = o.calistir('systemctl', 'is-active', ad + '.service').stdout.strip()
                if hal != 'activating':
                    break
                time.sleep(0 if kip is None else 3)
            if hal == 'activating':
                ekle(f'{ad} şu an çalışıyor; bitince yeniden deneyin')
        if o.yol('/var/lib/kasa-release/pending').exists():
            ekle('Kasa yayını yarım (kasa-release/pending)')
        if kip == 'ana':
            for ad in ('app.roofpos.com', 'pos.roofpos.com'):
                if 'alt' not in d['kipler'] or not sertifika_hazir(o, ad) or not saglam(o, ad=ad):
                    ekle(f'Ana adresten önce {ad} çalışmalı')
            if not saglam(o, o.uygulama, 'roofpos.com'):
                ekle('Uygulama roofpos.com adını tanımıyor (EXTRA_SITE_ADDRESSES); ziyaretçi boş sayfa görürdü')

    # Değişiklik
    def yedekle(self):
        self.o.yedek.mkdir(parents=True, exist_ok=True)
        self.o.yedek.chmod(0o700)
        yer = Path(tempfile.mkdtemp(prefix=time.strftime('%Y%m%d-%H%M%S-'), dir=self.o.yedek))
        eski = os.umask(0o077)
        try:
            with tarfile.open(yer / 'etc-nginx.tar.gz', 'w:gz') as t:
                t.add(self.o.nginx, 'etc/nginx')
        finally:
            os.umask(eski)
        for yol in self.d['dosyalar']:
            if Path(yol).is_file() and not yol.startswith(str(self.o.nginx)):
                shutil.copy2(yol, yer)
        print(f'Yedek: {yer}')

    def sahnede_dene(self, yeni, silinen):
        """Asıl klasöre dokunmadan önce kopya üzerinde nginx -t."""
        with tempfile.TemporaryDirectory(prefix='sahne-', dir=self.o.durum) as t:
            sahne = Path(t) / 'nginx'
            shutil.copytree(self.o.nginx, sahne, ignore_dangling_symlinks=True)
            for yol in silinen:
                if Path(yol).is_relative_to(self.o.nginx):
                    (sahne / Path(yol).relative_to(self.o.nginx)).unlink(missing_ok=True)
            for yol, veri in yeni.items():
                if yol.is_relative_to(self.o.nginx):
                    yaz(sahne / yol.relative_to(self.o.nginx), veri)
            for p in sahne.rglob('*'):
                if p.is_file() and p.stat().st_size < 2_000_000:
                    b = p.read_bytes()
                    if str(self.o.nginx).encode() + b'/' in b:
                        p.write_bytes(b.replace(str(self.o.nginx).encode() + b'/', str(sahne).encode() + b'/'))
            r = self.dene('-T', '-c', sahne / 'nginx.conf')
            if r.returncode:
                neden = next((s for s in r.stderr.splitlines() if '[emerg]' in s), '')
                raise Dur('Deneme kopyasında nginx -t geçmedi, asıl dosyalara dokunulmadı: '
                          + neden.replace(str(sahne), str(self.o.nginx))[:300])
            return Yapi(r.stdout.replace(str(sahne), str(self.o.nginx)), self.o.nginx)

    def yukle(self, y):
        """reload; ardından gerçekten yeni işçi süreci geldiğini doğrula."""
        eski = set(self.son_yukleme(y)[1])
        r = self.o.calistir('systemctl', 'reload', 'nginx')
        gerek(r.returncode == 0, 'systemctl reload nginx başarısız')
        for _ in range(60):
            time.sleep(.5)
            with contextlib.suppress(Dur):
                if set(self.son_yukleme(y)[1]) - eski:
                    (self.o.durum / 'son-reload').touch()
                    return
        raise Dur('nginx yeni yapılandırmayı yüklemedi')

    def uygula(self, kipler, hazir=(), yeni=None):
        """Dosyaları yaz, dene, yükle, karşılaştır. Bir adım bile geçmezse eski hale dön.
        yeni verilmişse (geri alma) dosyalar olduğu gibi kullanılır."""
        o, d, y, geri = self.o, self.durum_oku(), None, yeni is not None
        try:
            y = self.nginx_oku()
        except Dur:
            # Bozukluk bizim dosyamızdaysa (ör. sertifika silinmiş) geri alma yine çalışmalı.
            if not geri:
                raise
        if not geri:
            yeni = dosyalar(o, kipler, hazir, self.alti(y), self.klasor)
        if geri:
            yeni = {p: v for p, v in yeni.items() if not o.sayfa_baskasinin(p)}
        silinen = [p for p in d['dosyalar'] if Path(p) not in yeni and not o.sayfa_baskasinin(p)]
        ozetler = {str(p): ozet(v) for p, v in yeni.items()}
        if kipler:  # ölçüm betiği kaldırılınca geri konan eski sayfa yine bizim sayılsın
            ozetler |= {p: h for p, h in d['dosyalar'].items() if o.sayfa_baskasinin(p)}
        if not silinen and ozetler == d['dosyalar'] and not d.get('bekleyen') and all(p.is_file() for p in yeni):
            return False
        sahne = self.sahnede_dene(yeni, silinen)
        y = y or sahne
        gec = self.yuklenmemis(y)
        gerek(not gec, 'nginx bu değişiklikleri henüz okumamış, bizim reload onları da açardı; asıl dosyalara '
              'dokunulmadı: ' + ', '.join(gec[:8]) + '. Sahibi incelesin: ya geri çeksin ya da "nginx -t && '
              'systemctl reload nginx" ile kendisi yüklesin, sonra bu komutu yeniden çalıştırın')
        varsayilan = y.varsayilanlar((o.http, o.https))
        kendi = set(d['dosyalar']) | set(ozetler)
        taban = taban_al(o, y)
        onceki = {p: p.read_bytes() if p.is_file() else None for p in [*yeni, *map(Path, silinen)]}
        self.durum_yaz({**d, 'bekleyen': ozetler})
        try:
            for p, veri in yeni.items():
                yaz(p, veri)
            for p in silinen:
                Path(p).unlink(missing_ok=True)
            y2 = self.nginx_oku()
            simdi = y2.varsayilanlar((o.http, o.https))
            gerek(simdi == varsayilan, 'Adı tanınmayan isteğe yanıt veren site değişirdi')
            gerek(not self.cakisma(y2, kendi), 'Aynı ad başka bir dosyada da var')
            for p in yeni:
                gerek(p.name not in SITE.values() or str(p) in y2.dosyalar, 'nginx yeni dosyayı okumuyor')
            self.yukle(y)
            kotu = tekrar(lambda: bozulanlar(o, taban) + kendi_sorunlari(o, hazir, kipler))
            gerek(not kotu, 'Yükleme sonrası sorun: ' + '; '.join(kotu[:8]))
            self.durum_yaz({'kipler': list(kipler), 'dosyalar': ozetler})
        except BaseException as neden:
            self.geri_koy(onceki, d, taban, neden)
            raise
        if not kipler:
            for klasor in (o.nginx / 'roofpos', o.sayfa):
                with contextlib.suppress(OSError):
                    klasor.rmdir()
        return True

    def geri_koy(self, onceki, d, taban, neden):
        for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(s, signal.SIG_IGN)
        print(f'SORUN: {neden or type(neden).__name__}\nÖnceki hale dönülüyor.', flush=True)
        for p, veri in onceki.items():
            if veri is None:
                p.unlink(missing_ok=True)
            else:
                yaz(p, veri)
        for klasor in (self.o.nginx / 'roofpos', self.o.sayfa):
            with contextlib.suppress(OSError):
                klasor.rmdir()
        try:
            self.yukle(self.nginx_oku())
        except Dur as e:
            print(f'ÖNEMLİ: Dosyalar eski halinde ama nginx yüklenemedi ({e}). Çalışan siteler '
                  'bellekteki ayarla sürüyor. nginx yeniden başlatılmamalı, önce nedeni giderin.', flush=True)
            self.durum_yaz(d)
            return
        self.durum_yaz(d)
        kotu = tekrar(lambda: bozulanlar(self.o, taban))
        print('GERİ ALINDI, öteki siteler öncekiyle aynı.' if not kotu else
              'GERİ ALINDI ama şu adresler öncekinden farklı: ' + '; '.join(kotu), flush=True)

    def basla(self, kip):
        self.on_kontrol(kip)
        if self.engel:
            raise Dur('Kurulum başlamadı, hiçbir şey değiştirilmedi:\n- ' + '\n- '.join(self.engel))

    def dns_bekle(self, adlar, dakika):
        """Bütün adlar bu sunucuyu gösterene ya da süre dolana kadar bekler. Bu sırada hiçbir şey değişmez."""
        print(f'\n80 HAZIR. DNS şimdi bu sunucuya çevrilebilir. Bu pencereyi kapatmayın: en çok {dakika} dakika bekleyip '
              'sertifikaları kendisi alacak.\nKapanırsa zararı yok, aynı komutu yeniden çalıştırın.', flush=True)
        o, alti, son, onceki = self.o, self.alti(self.y), time.monotonic() + dakika * 60, None
        while True:
            eksik = {ad: s for ad in adlar if (s := dns_sorunu(o, ad, alti))}
            if len(eksik) != onceki:
                onceki = len(eksik)
                print(f'{time.strftime("%H:%M")} DNS hazır: {len(adlar) - len(eksik)}/{len(adlar)}'
                      + (', beklenen: ' + ', '.join(eksik) if 0 < len(eksik) <= 5 else ''), flush=True)
            if not eksik or time.monotonic() >= son:
                return
            time.sleep(1 if o.kok else 30)

    def kur(self, kip, hesap, bekle=0):
        o = self.o
        self.hesap = hesap
        self.basla(kip)
        o.durum.mkdir(parents=True, exist_ok=True)
        o.durum.chmod(0o700)
        o.acme.mkdir(parents=True, exist_ok=True)
        o.acme.chmod(0o755)
        istenen = tuple(KAYNAK) if kip == 'hepsi' else (kip,)
        kipler = [k for k in KAYNAK if k in istenen or k in self.d['kipler']]
        self.yedekle()
        adlar = [a for k in kipler for a in ADLAR[k]]
        hazir = {a for a in adlar if sertifika_hazir(o, a)}
        # Önce 80: sertifika doğrulaması ve bekleyen adlar.
        if self.uygula(kipler, hazir):
            print('80 numaralı kapı hazır; sertifikası olan adlar açık.')
        yaz(o.durum / 'yenileme-sonrasi.sh', kanca_metni(o), 0o700)
        eksik = [a for k in istenen for a in ADLAR[k] if a not in hazir]
        if bekle and eksik:
            kilide_yaz(self.kilit, 'bekliyor')
            self.dns_bekle(eksik, bekle)
            kilide_yaz(self.kilit, 'suruyor')
            # Beklerken saatler geçmiş olabilir: sunucunun durumuna yeniden bakılır.
            self.basla(kip)
        alti, sorun, ust_uste = self.alti(self.y), {}, 0
        hesaplar = certbot_hesaplari(o)
        for ad in eksik:
            sorun[ad] = dns_sorunu(o, ad, alti)
            if sorun[ad]:
                continue
            if kip == 'hepsi' and ad in ADLAR['ana'] and not {'app.roofpos.com', 'pos.roofpos.com'} <= hazir:
                sorun[ad] = 'önce app.roofpos.com ve pos.roofpos.com açılmalı'
            elif not o.komut('certbot'):
                sorun[ad] = 'certbot yok'
            elif not hesap and len(hesaplar) != 1:
                sorun[ad] = f'certbot hesabı seçilemedi ({len(hesaplar)} hesap); --hesap ile verin'
            elif not kapi_denemesi(o, ad):
                sorun[ad] = 'doğrulama dosyası dışarıdaki adresten okunamadı'
            elif ust_uste >= 2:
                sorun[ad] = 'üst üste iki sertifika hatası; deneme hakkı korunuyor'
            elif sertifika_al(o, ad, hesap or hesaplar[0]) and sertifika_hazir(o, ad):
                hazir.add(ad)
                sorun.pop(ad)
                ust_uste = 0
                print(f'Sertifika alındı: {ad}', flush=True)
            else:
                ust_uste += 1
                sorun[ad] = 'certbot sertifika alamadı (/var/log/letsencrypt/letsencrypt.log)'
        self.uygula(kipler, hazir)
        print('\nSonuç')
        acik = False
        for ad in (a for k in istenen for a in ADLAR[k]):
            if ad in sorun:
                print(f'- {ad}: BEKLİYOR, {sorun[ad]}')
            elif ad in VEKILLI and not self.uygulama_taniyor(ad):
                print(f'- {ad}: açık, ama UYGULAMA BU ADI TANIMIYOR (boş sayfa; EXTRA_SITE_ADDRESSES)')
                acik = True
            elif ad in VEKILLI and 'noindex' not in (iste(o.https, ad, VEKILLI[ad], tls=True)[1]['X-Robots-Tag'] or ''):
                print(f'- {ad}: açık, ama ARAMA MOTORLARINA KAPALI DEĞİL (X-Robots-Tag yok)')
                acik = True
            else:
                print(f'- {ad}: açık')
        if sorun:
            print('Bekleyenler öteki adları etkilemez. Eksik giderilince aynı komutu yeniden çalıştırın.')
        if kip == 'hepsi':
            print('\nSONUÇ: ' + (f'{len(sorun)} ADRES BEKLİYOR.' if sorun else 'DİKKAT, yukarıya bakın.' if acik else 'BÜTÜN ADRESLER AÇIK.')
                  + ' Öteki siteler öncekiyle aynı. Bu çıktının tamamını gönderin.'
                  + f'\nGeri almak için: python3 -IB {BURASI}/nginx_kur.py --geri-al')
        return bool(sorun)

    def uygulama_taniyor(self, ad):
        try:
            return json.loads(iste(self.o.https, ad, VEKILLI[ad], tls=True)[2]).get('status') == 'ok'
        except (OSError, http.client.HTTPException, ValueError, AttributeError):
            return False

    def geri_al(self, ne):
        self.d = d = self.durum_oku()
        if not d['dosyalar'] and not d.get('bekleyen'):
            print('Kurulu bir şey yok.')
            return
        gerek(os.geteuid() == 0 or self.o.kok, 'root gerekli: sudo ile çalıştırın')
        # Yarıda kalan yazma da bizim sayılır.
        if d.get('bekleyen'):
            for p, h in d['bekleyen'].items():
                if Path(p).is_file() and ozet(Path(p).read_bytes()) in (h, d['dosyalar'].get(p)):
                    d['dosyalar'][p] = ozet(Path(p).read_bytes())
            d.pop('bekleyen')
            d['yarida'] = True
            gerek(ne != 'ana', 'Yarıda kalmış kurulum var; --geri-al ile hepsini kaldırın')
        self.yedekle()
        self.durum_yaz(d)
        kipler = [k for k in d['kipler'] if ne == 'ana' and k != 'ana']
        kalan, hazir = {}, set()
        if kipler:
            kalan = {Path(p): Path(p).read_bytes() for p in d['dosyalar'] if Path(p).name != SITE['ana']}
            metin = b''.join(kalan.values()).decode()
            hazir = {a for a in ADLAR['alt'] if f'live/{a}/fullchain.pem' in metin}
        self.uygula(kipler, hazir, kalan)
        print('Kaldırıldı. Sertifikalar silinmedi. Bir daha kurulmayacaksa her ad için '
              '"certbot delete --cert-name <ad>" ile kaldırın; yoksa yenileme denemeleri hata yazar.')


# --- kontrol çıktısı ---------------------------------------------------------

def baslik(s):
    print('\n## ' + s)


GUVENLI_DEGER = re.compile(r'[\w$.:/ ,;=*-]{0,80}')
VEKIL_AYAR = {'proxy_pass', 'proxy_set_header', 'proxy_read_timeout', 'proxy_send_timeout', 'proxy_buffering',
              'proxy_request_buffering', 'proxy_http_version', 'client_max_body_size', 'real_ip_header', 'set_real_ip_from'}
BILINEN_BASLIK = {'host', 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'x-real-ip', 'forwarded',
                  'upgrade', 'connection'}
# http düzeyinde yazılınca bizim bloklara da geçen ve bizde üstüne yazılmayan ayarlar.
GECEN = {'auth_basic', 'auth_request', 'allow', 'deny', 'satisfy', 'limit_req', 'limit_conn', 'limit_rate', 'error_page',
         'sub_filter', 'set_real_ip_from', 'real_ip_header', 'access_log', 'proxy_hide_header', 'proxy_pass_header',
         'keepalive_timeout', 'underscores_in_headers', 'ignore_invalid_headers', 'server_names_hash_bucket_size'}


def yaz_nginx(k):
    o, y = k.o, k.y
    baslik('nginx')
    r = o.calistir('nginx', '-v')
    print((r.stderr or r.stdout).strip()[:120])
    print(f'{len(y.dosyalar)} dosya, {len(y.sunucular)} server bloğu')
    kapilar = {o.http: 80, o.https: 443}
    for (adres, kapi), (dosya, adlar, _) in sorted(y.varsayilanlar(kapilar).items()):
        acik = any({'default_server', 'default'} & d['ek'] for s in y.sunucular for d in s.dinle
                   if (d['adres'], d['kapi']) == (adres, kapi))
        print(f'varsayılan {adres}:{kapilar[kapi]} -> {dosya} ({" ".join(adlar) or "adsız"}), '
              + ('default_server yazılı' if acik else 'yalnız sırada ilk olduğu için'))
    alti = k.alti(y)
    print('IPv6 dinleme: ' + ', '.join(f'{p} {"var" if p in alti else "yok"}' for p in (80, 443)))
    iki = any(a == 'http2' and v == ['on'] for a, v, _, _ in y.http) or any('http2' in d['ek'] for s in y.sunucular for d in s.dinle if d['kapi'] == o.https) or any(
        s.topla({'http2'}) and any(v == ['on'] for _, v in s.topla({'http2'})) for s in y.sunucular)
    print('HTTP/2: ' + ('var' if iki else 'yok. Tarayıcı bir adrese en çok 6 bağlantı açar; canlı akış açık kalan her sekme birini tutar'))
    print('http düzeyinde bizi de etkileyen ayar adları: ' + (', '.join(sorted({a for a, _, ic, _ in y.http if a in GECEN and ic is None})) or 'yok'))
    for ad in ZORUNLU:
        for s in (s for s in y.sunucular if ad in s.adlar):
            kapi = ','.join(sorted({str(kapilar.get(d['kapi'], d['kapi'])) for d in s.dinle}))
            print(f'{ad} ({kapi}): {s.dosya}')
            if not any(d['kapi'] == o.https for d in s.dinle):
                continue
            xff = False
            for a, v in s.topla(VEKIL_AYAR):
                if a == 'proxy_set_header' and v[0].lower() not in BILINEN_BASLIK:
                    print(f'    {a} {v[0] if re.fullmatch("[A-Za-z0-9-]+", v[0]) else "?"} (değer yazılmadı)')
                    continue
                xff |= a == 'proxy_set_header' and v[0].lower() == 'x-forwarded-for'
                deger = ' '.join(v)
                print(f'    {a} {deger if GUVENLI_DEGER.fullmatch(deger) else "(değer yazılmadı)"}')
            if not xff:
                print('    UYARI: X-Forwarded-For yazılmıyor. TRUSTED_PROXY_ADDRESSES açılmadan önce düzeltilmeli; '
                      'yoksa ziyaretçinin kendi yazdığı adres geçerli sayılır')


def yaz_sertifika(k):
    o = k.o
    baslik('certbot')
    print('certbot: ' + ((o.komut('certbot') or 'yok') + ' ' + (o.calistir('certbot', '--version').stdout.strip()[:60])))
    print(f'Let\'s Encrypt hesabı: {len(certbot_hesaplari(o))}')
    for birim in ('certbot.timer', 'snap.certbot.renew.timer'):
        print(f'{birim}: {o.calistir("systemctl", "is-active", birim).stdout.strip() or "yok"}')
    with contextlib.suppress(OSError):
        adlar = {s.split('=')[0].strip() for s in (o.sertifika / 'cli.ini').read_text().splitlines() if s.strip() and s[0] != '#'}
        print('cli.ini ayar adları: ' + ', '.join(sorted(a for a in adlar if re.fullmatch(r'[\w-]+', a))))
    for p in sorted((o.sertifika / 'renewal').glob('*.conf')):
        alan = dict(re.findall(r'^(authenticator|installer) = ([\w-]+)$', p.read_text(errors='replace'), re.M))
        r = o.calistir('openssl', 'x509', '-in', o.sertifika / 'live' / p.stem / 'cert.pem', '-noout', '-enddate')
        print(f'- {p.stem}: {alan.get("authenticator", "?")}/{alan.get("installer", "yok")}, '
              f'bitiş {r.stdout.strip().removeprefix("notAfter=") or "okunamadı"}')


# Satırın ilk sözcüğü yalnız bilinen bir Caddy sözcüğüyse yazılır; değer satır başına düşmüş olabilir.
CADDY_SOZCUK = set("""abort acme_ca admin auto_https basic_auth basicauth bind browse copy_headers default_bind defer
dial_timeout disable_redirects email encode error file file_server forward_auth format handle handle_errors handle_path
header header_down header_up health_interval health_timeout health_uri http_port https_port import intercept issuer lb_policy
log max_size metrics not on output path path_regexp persist_config protocols read_timeout redir remote_ip request_body
respond response_header_timeout reverse_proxy rewrite root route servers skip_log timeouts tls to transport
trusted_proxies trusted_proxies_strict try_files uri vars write_timeout Permissions-Policy""".split())


def caddy_satirlari(metin):
    bilinen = CADDY_SOZCUK | set(re.findall(r'^\s*(\S+)', (BURASI.parent / 'Caddyfile').read_text(), re.M)
                                if (BURASI.parent / 'Caddyfile').is_file() else ())
    metin = re.sub(r'`[^`]*`', '``', metin)
    yigin, cikti = [], []
    for s in metin.splitlines():
        s = re.sub(r'(^|\s)#.*', '', s).strip()
        if not s:
            continue
        if s == '}':
            yigin = yigin[:-1]
            continue
        ilk = s.split()[0]
        ilk = 'genel' if s == '{' else ilk if ilk in bilinen and not any('auth' in y for y in yigin) else '?'
        cikti.append((' > '.join([*yigin, ilk]), ' '.join(s.split())))
        if s.endswith('{'):
            yigin = [*yigin, 'site' if not yigin and ilk != 'genel' else ilk]
    return cikti


def compose_satirlari(metin):
    yigin, cikti = [], []
    for s in metin.splitlines():
        if not s.strip() or s.lstrip().startswith('#'):
            continue
        ic = len(s) - len(s.lstrip())
        yigin = [x for x in yigin if x[0] < ic]
        m = re.match(r'\s*([\w.-]{1,60}):(\s|$)', s)
        ust = '.'.join(x[1] for x in yigin)
        cikti.append((ust + '.' + m[1] if m and ust else m[1] if m else ust + '[]', s.strip()))
        if m:
            yigin.append((ic, m[1]))
    return cikti


def fark(depo, canli, cevir):
    a, b = cevir(depo), cevir(canli)
    yalniz_depo = sorted({ad for ad, s in a if (ad, s) not in set(b)})
    yalniz_canli = sorted({ad for ad, s in b if (ad, s) not in set(a)})
    ikisi = sorted(set(yalniz_depo) & set(yalniz_canli))
    return {'değeri farklı': ikisi, 'yalnız depoda': [x for x in yalniz_depo if x not in ikisi],
            'yalnız sunucuda': [x for x in yalniz_canli if x not in ikisi]}


def yaz_dosya_farklari(k):
    o, depo = k.o, BURASI.parent
    baslik('Uygulama dosyaları (yalnız ayar adları; karşılaştırılan: bu betiğin yanındaki depo sürümü)')
    for yol, asil, cevir in (
            ('/opt/kasa-canli/deploy/Caddyfile', 'Caddyfile', caddy_satirlari),
            ('/opt/kasa-canli/deploy/docker-compose.yml', 'docker-compose.yml', compose_satirlari),
            ('/opt/kasa-canli/deploy/kasa.yml', None, compose_satirlari),
            ('/opt/isletmekontrol/deploy/Caddyfile', 'Caddyfile', caddy_satirlari),
            ('/opt/isletmekontrol/deploy/docker-compose.yml', 'docker-compose.yml', compose_satirlari),
            ('/opt/isletmekontrol-test/Caddyfile', 'Caddyfile', caddy_satirlari),
            ('/opt/isletmekontrol-test/docker-compose.test.yml', None, compose_satirlari)):
        try:
            canli = o.yol(yol).read_text()
        except (OSError, UnicodeDecodeError):
            print(f'{yol}: yok ya da okunamadı')
            continue
        if asil is None:
            print(f'{yol}: ' + ', '.join(sorted({a for a, _ in cevir(canli)})))
            continue
        if not (depo / asil).is_file():
            print(f'{yol}: depo kopyası betiğin yanında yok ({asil})')
            continue
        f = fark((depo / asil).read_text(), canli, cevir)
        print(f'{yol}: ' + ('aynı' if not any(f.values()) else ''))
        for ad, v in f.items():
            if v:
                print(f'    {ad}: ' + ', '.join(v[:40]) + (f' ve {len(v) - 40} ad daha' if len(v) > 40 else ''))
        if asil == 'Caddyfile':
            for ad in ('EXTRA_SITE_ADDRESSES', 'TRUSTED_PROXY_ADDRESSES'):
                print(f'    {ad} ayarını {"okuyor" if "{$" + ad in canli else "OKUMUYOR"}')


def yaz_guncelleyici(k):
    o, depo = k.o, k.o.yol('/opt/isletmekontrol')
    baslik('Test sitesi güncelleyicisi')

    def git(*a):
        r = o.calistir('git', '-c', f'safe.directory={depo}', '-c', 'core.fsmonitor=false', '-C', depo, *a)
        return r.stdout if r.returncode == 0 else None
    durum = git('status', '--porcelain')
    if durum is None:
        print('/opt/isletmekontrol okunamadı')
    else:
        print('Değişmiş dosya adları (/opt/isletmekontrol): ' + (', '.join(
            s[:2].strip() + ' ' + s[3:] for s in durum.splitlines()) or 'yok'))
    uc = (git('ls-remote', 'origin', 'refs/heads/test/pos') or '')[:40]
    if re.fullmatch('[0-9a-f]{40}', uc):
        print(f'test/pos: {uc[:12]}')
        if git('cat-file', '-e', uc + '^{commit}') is None:
            print('Bu sürüm sunucuya henüz indirilmemiş')
        else:
            for f in ('deploy/docker-compose.yml', 'deploy/Caddyfile', 'deploy/api.Dockerfile', 'deploy/web.Dockerfile'):
                ayni = (git('hash-object', depo / f) or 'a').strip() == (git('rev-parse', f'{uc}:{f}') or 'b').strip()
                print(f'    {f}: ' + ('aynı' if ayni else 'FARKLI; güncelleyici bu yüzden durur'))
    pos = o.yol('/opt/isletmekontrol-test/pos-ci')
    for ad in ('current', 'previous', 'failed', 'pending'):
        with contextlib.suppress(OSError):
            v = (pos / ad).read_text().strip()
            print(f'{ad}: ' + (v[:12] if re.fullmatch('[0-9a-f]{12,40}', v) else 'var, sürüm okunamadı'))
    r = o.calistir('journalctl', '-u', 'pos-test.service', '-n', '600', '--no-pager', '-o', 'json')
    gorulen = {}
    for s in r.stdout.splitlines():
        try:
            j = json.loads(s)
            ileti, an = j['MESSAGE'], int(j['__REALTIME_TIMESTAMP']) / 1e6
        except (ValueError, KeyError, TypeError):
            continue
        # Yalnız güncelleyicinin kendi sabit iletileri; komut çıktısı ve değişken değer yazılmaz.
        if not isinstance(ileti, str):
            continue
        if m := re.match(r"(?:subprocess\.)?CalledProcessError: Command (\[.*\]) returned non-zero exit status (\d+)", ileti):
            kelime = re.findall(r"'([a-z-]{1,20})'", m[1])[:2]
            ileti = f'Komut başarısız: {" ".join(kelime) or "?"}, çıkış {m[2]}'
        elif not re.fullmatch(r'(RuntimeError: |CI bekleniyor|TEST_YAYINDA |SUNUCU_OK |Yayın başarısız)[\w .,:()/-]{0,160}', ileti):
            continue
        gorulen[ileti] = (gorulen.get(ileti, (0,))[0] + 1, an)
    print('Son iletiler (kaç kez, en son ne zaman):')
    for ileti, (kac, an) in sorted(gorulen.items(), key=lambda x: x[1][1])[-8:]:
        print(f'    {time.strftime("%Y-%m-%d %H:%M", time.gmtime(an))}Z x{kac} {ileti}')
    if not gorulen:
        print('    tanınan ileti yok')


def yaz_uygulama(k):
    o = k.o
    baslik('Uygulama roofpos.com adlarını tanıyor mu (yerel 8120)')
    for ad in VEKILLI:
        print(f'{ad}: ' + ('evet' if saglam(o, o.uygulama, ad) else 'hayır'))
    r = o.calistir('docker', 'inspect', '-f', '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}', 'kasa-web-1')
    aday = [a for a in r.stdout.split() if re.fullmatch(r'[0-9.]+', a)]
    r = o.calistir('docker', 'logs', '--tail', '300', 'kasa-web-1')
    gorulen = set(re.findall(r'"remote_ip":"([0-9a-f.:]+)"', r.stdout + r.stderr))
    gorulen = sorted(a for a in gorulen if not ipaddress.ip_address(a).is_global)
    print(f'TRUSTED_PROXY_ADDRESSES adayı: ağ geçidi {", ".join(aday) or "okunamadı"}; '
          f'erişim kaydında görünen yerel adres {", ".join(gorulen) or "yok"}. İkisi aynıysa /32 ile yazılır')


def kontrol(k, kisa=False):
    try:
        k.on_kontrol()
        yaz_nginx(k)
    except Dur as e:
        k.engel.append(str(e))
    yaz_sertifika(k)
    yaz_uygulama(k)
    if not kisa:
        yaz_dosya_farklari(k)
        yaz_guncelleyici(k)
    baslik('DNS ve sertifika')
    kendi = k.o.kendi_adresleri()
    print('Bu sunucunun genel adresi: ' + (', '.join(sorted(kendi)) or 'okunamadı'))
    if not kendi:  # DNS çevrildikten sonra değil, şimdi anlaşılsın
        k.engel.append('sunucunun genel adresi okunamadı; DNS denetlenemez ve sertifika alınamaz')
    alti = k.alti(k.y) if k.y else ()
    for ad in HEPSI:
        print(f'{ad}: {dns_sorunu(k.o, ad, alti) or "DNS bu sunucuyu gösteriyor"}, sertifika {"hazır" if sertifika_hazir(k.o, ad) else "yok"}')
    baslik('Sonuç')
    print('Kurulu bölümler: ' + (', '.join(k.durum_oku()['kipler']) or 'yok'))
    if k.engel:
        print('ENGEL VAR:\n- ' + '\n- '.join(k.engel))
        return 1
    print('Kurulum için engel görülmedi. Hiçbir şey değiştirilmedi.')
    return 0


def kes(*_):
    raise Kesildi('İşlem kesildi')


def kilitle(f, geri):
    """Aynı anda tek işlem. Penceresi kapanmış ama hâlâ bekleyen kurulum yolu tıkamasın: --geri-al süreni durdurur
    (dosya yazıyorsa o önce kendi yazdığını geri alır), --kur ise yalnız DNS bekleyenin yerine geçer."""
    def al():
        with contextlib.suppress(BlockingIOError):
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            kilide_yaz(f, 'suruyor')
            return True
    if al():
        return
    f.seek(0)
    pid, _, hal = f.read().partition(' ')
    gerek(geri or hal == 'bekliyor', 'Başka bir kurulum çalışıyor. Bitmesini bekleyin; durdurup kaldırmak için: nginx_kur.py --geri-al')
    with contextlib.suppress(OSError):  # tam o anda bitmiş olabilir
        if pid.isdigit() and b'nginx_kur.py' in Path(f'/proc/{pid}/cmdline').read_bytes():
            print('Öteki pencerede süren işlem durduruluyor…', flush=True)
            os.kill(int(pid), signal.SIGTERM)
    son = time.monotonic() + 180
    while not al():
        gerek(time.monotonic() < son, 'Öteki pencerede süren işlem durmadı. Bu çıktıyı gönderin')
        time.sleep(.5)


def kilide_yaz(f, hal):
    f.seek(0)
    f.truncate()
    f.write(f'{os.getpid()} {hal}')
    f.flush()


def main(argv=None):
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = a.add_mutually_exclusive_group()
    g.add_argument('--kontrol', action='store_true', help='varsayılan')
    g.add_argument('--kur', choices=['hepsi', 'alt', 'ana'])
    g.add_argument('--geri-al', choices=['hepsi', 'ana'], nargs='?', const='hepsi')
    a.add_argument('--hesap', help='birden çok certbot hesabı varsa kullanılacak olan')
    a.add_argument('--bekle', type=int, default=0, metavar='DAKİKA', help='80 numaralı kapı hazır olunca DNS bu kadar beklenir')
    a.add_argument('--kisa', action='store_true', help='kontrolde kasa dosyaları ve test güncelleyicisi yazılmaz')
    a = a.parse_args(argv)
    sys.stdout.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)  # sunucunun dil ayarı ne olursa olsun
    sys.stdout, sys.stderr = Ekran(sys.stdout), Ekran(sys.stderr)
    os.umask(0o022)
    try:
        k = Kurulum(Ortam())
        if not a.kur and not a.geri_al:
            return kontrol(k, a.kisa)
        gerek(os.geteuid() == 0 or k.o.kok, 'root gerekli: sudo ile çalıştırın')
        for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(s, kes)
        kilit = k.o.yol('/run/lock/roofpos-nginx.lock')
        kilit.parent.mkdir(parents=True, exist_ok=True)
        with open(kilit, 'a+') as f:
            kilitle(f, bool(a.geri_al))
            k.kilit = f
            if a.geri_al:
                k.geri_al(a.geri_al)
                return 0
            return 2 if k.kur(a.kur, a.hesap, a.bekle) else 0
    except (Dur, Kesildi) as e:
        print(f'DURDU. {e}', file=sys.stderr)
        return 1
    except OSError as e:  # ör. dolu disk
        print(f'DURDU. {e.strerror or type(e).__name__}: {e.filename or "?"}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
