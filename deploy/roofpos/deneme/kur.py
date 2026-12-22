#!/usr/bin/env python3
"""roofpos.com DENEME kurulumu. Aynı sunucudaki çalışan kasaya ve test sitesine dokunmaz.

  sudo python3 -IB kur.py kontrol <commit>    yalnız bakar, hiçbir şeyi değiştirmez
  sudo python3 -IB kur.py kur <commit>        kurar ya da günceller, örnek işletmeyi açar
  sudo python3 -IB kur.py durum               çalışan denemenin durumu
  sudo python3 -IB kur.py ornek-yenile        örnek işletmeyi silip yeni parolalarla baştan kurar
  sudo python3 -IB kur.py kaldir              yalnız denemeyi, verisiyle birlikte siler

`kur` yeniden çalıştırılabilir: parolalar, veritabanı ve örnek işletme korunur.
İmajlar burada derlenmez; test sitesinin güncelleyicisinin derlediği isletme-*
imajları deneme adıyla etiketlenir. Parola ve anahtar hiçbir komutta ekrana,
günlüğe ya da komut satırına yazılmaz.
"""
import contextlib
import fcntl
import getpass
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess as sp
import sys
import tempfile
import time

PROJE = 'roofpos-deneme'
KOMSULAR = ('kasa', 'isletme')
YAYINLAR = ('kasa-release.service', 'pos-test.service')
BURASI = Path(__file__).resolve().parent
IMAJLAR = ('api', 'web', 'migrate')
POSTGRES = 'postgres:16-alpine'
ADRES = 'app.roofpos.com'
SAHIP = 'demo@kiyikahve.test'
ORNEK_PAROLA = 'Demo-Kiyi-2026'  # Depoda yazılı; bu kurulumda çalışmamalı.
# Sınırların toplamı 1024 MB; örnek işletme kurulurken 512 MB'lık bir API daha açılır.
EN_AZ_BOS_MB = 1800
EN_AZ_DISK_MB = 3000
BELLEK_MB = {'postgres': 384, 'migrate': 512, 'api': 512, 'web': 128}
KAPALI = {'MAIL_DRIVER': 'none', 'SMS_DRIVER': 'none', 'PUSH_DRIVER': 'none', 'PAYMENT_DRIVER': 'none',
          'AI_DRIVER': 'none', 'CARD_TERMINAL_DRIVER': 'none', 'FISCAL_GMP3_LOCAL': 'off', 'HUGIN_CLOUD_LINK': 'off',
          'DELIVERY_PLATFORM_DRIVER': 'none', 'SENTRY_DSN': '', 'POS_HUB_INTERVAL_MINUTES': '0'}


class Dur(Exception):
    """Beklenen ret ya da hata; iletisi olduğu gibi yazılır."""


def gerek(kosul, neden):
    if not kosul:
        raise Dur(neden)


def yaz(ileti):
    print(ileti, flush=True)


def calistir(*komut, girdi=None, sure=120, ad=None, gunluk=None):
    """Çıktıyı döndürür. Hatada komutun çıktısı ekrana yazılmaz: ayar ya da parola içerebilir.

    `gunluk` verilirse hatadaki çıktı, girdideki satırlar (parolalar) çıkarılarak yalnız root'un okuduğu o dosyaya gider."""
    ortam = {'PATH': '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', 'HOME': '/root', 'LC_ALL': 'C.UTF-8'}
    if os.environ.get('DOCKER_HOST'):
        ortam['DOCKER_HOST'] = os.environ['DOCKER_HOST']
    try:
        sonuc = sp.run([str(x) for x in komut], input=(girdi or '').encode(), stdout=sp.PIPE, stderr=sp.PIPE,
                       env=ortam, timeout=sure, check=True)
    except (sp.SubprocessError, OSError) as hata:
        kod = getattr(hata, 'returncode', type(hata).__name__)
        if gunluk:
            metin = b'\n'.join(getattr(hata, alan, None) or b'' for alan in ('stdout', 'stderr')).decode('utf-8', 'replace')
            for satir in filter(None, (girdi or '').splitlines()):
                metin = metin.replace(satir, '***')
            with open(os.open(gunluk, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as f:
                f.write(metin)
        raise Dur(f'{ad or komut[0]} başarısız ({kod})' + (f'. Ayrıntı: {gunluk}' if gunluk else '')) from None
    return sonuc.stdout.decode()


class Kurulum:
    def __init__(self, dizin=None):
        self.dizin = Path(dizin or os.environ.get('ROOFPOS_DENEME_DIZIN') or '/opt/roofpos-deneme')
        self.ayar = self.dizin / '.env'

    # --- docker ---
    def dc(self, *komut, dizin=None, **secenek):
        d = dizin or self.dizin
        return calistir('docker', 'compose', '--project-name', PROJE, '--project-directory', d,
                        '--env-file', d / '.env', '-f', d / 'docker-compose.yml', '-f', d / 'deneme.yml',
                        *komut, ad='docker compose ' + komut[0], **secenek)

    @staticmethod
    def kapsayicilar(proje):
        idler = calistir('docker', 'ps', '-aq', '--filter', f'label=com.docker.compose.project={proje}').split()
        return json.loads(calistir('docker', 'inspect', *idler)) if idler else []

    def komsular(self):
        """Öteki bütün kapsayıcıların kimliği ve açılış anı: işlem öncesi ve sonrası aynı kalmalı."""
        idler = calistir('docker', 'ps', '-q', '--no-trunc').split()
        if not idler:
            return {}
        return {k['Name']: (k['Id'], k['State']['StartedAt']) for k in json.loads(calistir('docker', 'inspect', *idler))
                if k['Config']['Labels'].get('com.docker.compose.project') != PROJE}

    @staticmethod
    def imaj_var(ad):
        return bool(calistir('docker', 'image', 'ls', '-q', ad).strip())

    def ayarlar(self):
        satirlar = (s.split('=', 1) for s in self.ayar.read_text().splitlines() if '=' in s and not s.startswith('#'))
        return {k: v.strip().strip('"') for k, v in satirlar}

    # --- kontrol ---
    def kontrol(self, commit):
        gerek(re.fullmatch('[0-9a-f]{40}', commit), 'Tam 40 haneli commit kimliği verin')
        etiket = commit[:12]
        for ad in ('kur.py', 'compose.yml', 'web.Caddyfile', '.env.example', '../../docker-compose.yml'):
            gerek((BURASI / ad).is_file(), f'Eksik dosya: {ad}')
        gerek(shutil.which('docker'), 'docker yok')
        surum = calistir('docker', 'compose', 'version', '--short').strip().lstrip('v')
        gerek(tuple(int(x) for x in re.findall(r'\d+', surum)[:2]) >= (2, 24), f'Docker Compose 2.24 ya da yenisi gerekli (var olan {surum})')

        for servis in YAYINLAR:
            durum = sp.run(['systemctl', 'is-active', servis], stdout=sp.PIPE, stderr=sp.DEVNULL).stdout.decode().strip() if shutil.which('systemctl') else ''
            gerek(durum not in ('active', 'activating'), f'{servis} şu an çalışıyor. Bitmesini bekleyin (bellek ve imajlar ortak)')

        for proje in KOMSULAR:
            for k in self.kapsayicilar(proje):
                saglik = k['State'].get('Health', {}).get('Status', 'healthy')
                servis = k['Config']['Labels'].get('com.docker.compose.service', '')
                if servis in ('migrate',) and not k['State']['Running']:
                    continue
                gerek(k['State']['Running'] and saglik == 'healthy', f'{proje} projesinde {servis} sağlıklı değil. Önce o kurulumu inceleyin')
            yaz(f'  {proje}: sağlıklı ya da yok, dokunulmayacak')

        benim = self.kapsayicilar(PROJE)
        self.benim_mi(benim)
        birimler = calistir('docker', 'volume', 'ls', '-q', '--filter', f'label=com.docker.compose.project={PROJE}').split()
        gerek(self.ayar.is_file() or not birimler, 'Denemenin veri birimi var ama ayar dosyası yok. Parolası bilinmeyen veritabanına kurulmaz; kur.py kaldir kalanları listeler ve onayınızla siler')

        for ad in IMAJLAR:
            gerek(self.imaj_var(f'isletme-{ad}:{etiket}') or self.imaj_var(f'{PROJE}-{ad}:{etiket}'),
                  f'İmaj yok: isletme-{ad}:{etiket}. Sürüm önce test sitesinde yayınlanmalı; burada derleme yapılmaz')
        gerek(self.imaj_var(POSTGRES), f'{POSTGRES} imajı yok')

        bellek = {s.split(':')[0]: int(s.split()[1]) // 1024 for s in Path('/proc/meminfo').read_text().splitlines()}
        yaz(f"  bellek: toplam {bellek['MemTotal']} MB, boşta {bellek['MemAvailable']} MB, takas {bellek['SwapTotal']} MB (kullanılan {bellek['SwapTotal'] - bellek['SwapFree']} MB)")
        # Yarım kalmış kurulumda yalnız veritabanı açık olabilir: her servis ayrı sayılır.
        acik = {k['Config']['Labels'].get('com.docker.compose.service') for k in benim if k['State']['Running']}
        esik = EN_AZ_BOS_MB - sum(BELLEK_MB[a] for a in ('postgres', 'api', 'web') if a in acik)
        gerek(bellek['MemAvailable'] >= esik, f"Boş bellek yetersiz: {bellek['MemAvailable']} MB, en az {esik} MB gerekli")
        ust = self.dizin if self.dizin.exists() else self.dizin.parent
        bos = shutil.disk_usage(ust).free // 2**20
        yaz(f'  disk: {bos} MB boş')
        gerek(bos >= EN_AZ_DISK_MB, f'Boş disk yetersiz: en az {EN_AZ_DISK_MB} MB gerekli')

        kapi = int(self.ayarlar()['DENEME_PORT']) if self.ayar.is_file() else self.bos_kapi()
        if 'web' not in acik:
            gerek(self.kapi_bos(kapi), f'{kapi} numaralı yerel kapı dolu')
        yaz(f'  yerel kapı: 127.0.0.1:{kapi}')
        yaz('  durum: ' + ('güncelleme' if self.ayar.is_file() else 'ilk kurulum') + f', sürüm {etiket}')
        return etiket, kapi

    @staticmethod
    def kapi_bos(kapi):
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(('127.0.0.1', kapi))
                return True
            except OSError:
                return False

    def bos_kapi(self):
        for kapi in range(8120, 8130):
            if self.kapi_bos(kapi):
                return kapi
        raise Dur('8120-8129 arasında boş yerel kapı yok')

    # --- kur ---
    def yaz_dosya(self, yol, metin, izin=0o600):
        with tempfile.NamedTemporaryFile('w', dir=yol.parent, delete=False) as gecici:
            os.fchmod(gecici.fileno(), izin)
            gecici.write(metin)
        os.replace(gecici.name, yol)

    def ayar_metni(self, etiket, kapi):
        metin = (self.ayar if self.ayar.is_file() else BURASI / '.env.example').read_text()
        for ad in ('POSTGRES_PASSWORD', 'APP_DB_PASSWORD', 'JWT_SECRET'):
            metin = re.sub(rf'(?m)^{ad}=$', lambda m: ad + '=' + secrets.token_hex(32), metin)
        metin = re.sub(r'(?m)^DENEME_PORT=.*$', f'DENEME_PORT={kapi}', metin)
        return re.sub(r'(?m)^IMAGE_TAG=.*$', f'IMAGE_TAG={etiket}', metin)

    def hazirla(self, etiket, kapi):
        self.dizin.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.yaz_dosya(self.dizin / 'docker-compose.yml', (BURASI / '../../docker-compose.yml').read_text())
        self.yaz_dosya(self.dizin / 'deneme.yml', (BURASI / 'compose.yml').read_text())
        # Konteyner içindeki kullanıcı okuyabilmeli; dizinin kendisi 700 olduğu için dışarıya kapalı.
        self.yaz_dosya(self.dizin / 'web.Caddyfile', (BURASI / 'web.Caddyfile').read_text(), 0o644)
        self.yaz_dosya(self.ayar, self.ayar_metni(etiket, kapi))
        for ad in IMAJLAR:
            hedef = f'{PROJE}-{ad}:{etiket}'
            if self.imaj_var(f'isletme-{ad}:{etiket}'):
                calistir('docker', 'tag', f'isletme-{ad}:{etiket}', hedef)

    def ac(self, etiket, kapi):
        denetle(json.loads(self.dc('config', '--format', 'json')), etiket, kapi)
        yaz('  ayarlar denetlendi: dış hizmetler kapalı, yalnız 127.0.0.1 açık')
        # Önceki açılışı bozuk kalan API "sağlıksız" damgasıyla durur ve yeni açılışı hemen düşürür;
        # içinde veri yoktur, silinip temiz açılır.
        for k in self.kapsayicilar(PROJE):
            if k['Config']['Labels'].get('com.docker.compose.service') == 'api' and not (
                    k['State']['Running'] and k['State'].get('Health', {}).get('Status') == 'healthy'):
                calistir('docker', 'rm', '-f', k['Id'])
        try:
            self.dc('up', '-d', '--no-build', '--pull', 'never', '--remove-orphans', sure=420)
        except Dur as hata:
            raise Dur(f'{hata}. Günlükler: docker logs {PROJE}-postgres-1, -migrate-1, -api-1') from None
        self.bekle(etiket, kapi)

    def iste(self, kapi, yontem, yol, veri=None, ad=ADRES):
        b = http.client.HTTPConnection('127.0.0.1', kapi, timeout=10)
        try:
            b.request(yontem, yol, json.dumps(veri) if veri is not None else None,
                      {'Host': ad, 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.1'})
            y = b.getresponse()
            return y.status, dict((k.lower(), v) for k, v in y.getheaders()), y.read().decode('utf-8', 'replace')
        finally:
            b.close()

    def bekle(self, etiket, kapi):
        son = time.monotonic() + 180
        while True:
            with contextlib.suppress(OSError, http.client.HTTPException, ValueError):
                durum, _, govde = self.iste(kapi, 'GET', '/api/health/ready')
                if durum == 200 and json.loads(govde).get('database') == 'ok':
                    break
            gerek(time.monotonic() < son, 'API 3 dakikada hazır olmadı. Günlük: docker logs ' + PROJE + '-api-1')
            time.sleep(3)
        self.dogrula(etiket, kapi)

    def dogrula(self, etiket, kapi):
        ayar = self.iste(kapi, 'GET', '/runtime-config.js')[2]
        gerek(f'__APP_RELEASE__="{etiket}"' in ayar and '__APP_ENV__="demo"' in ayar, 'Web sürümü ya da deneme işareti farklı')
        for yol in ('/', '/api/health/ready', '/olmayan-dosya.js'):
            gerek('noindex' in self.iste(kapi, 'GET', yol)[1].get('x-robots-tag', ''), 'Arama motoru başlığı eksik: ' + yol)
        for ad in (ADRES, 'roofpos.com'):
            gerek('Disallow: /\n' in self.iste(kapi, 'GET', '/robots.txt', ad=ad)[2], 'robots.txt denemeyi kapatmıyor')
        gerek(self.iste(kapi, 'POST', '/api/auth/signup', {})[0] == 403, 'Dışarıdan hesap açma kapalı değil')
        for yontem, yol in (('POST', '/api/mcp'), ('POST', '/api/oauth/register'), ('GET', '/.well-known/oauth-authorization-server')):
            gerek(self.iste(kapi, yontem, yol, {} if yontem == 'POST' else None)[0] == 403, 'Dış asistan girişi kapalı değil: ' + yol)
        rota = self.dc('exec', '-T', 'api', 'node', '-e',
                       "const r=require('fs').readFileSync('/proc/net/route','utf8').split('\\n').slice(1);"
                       "console.log(r.some(x=>x.split('\\t')[1]==='00000000')?'acik':'kapali',"
                       "process.env.APP_ENVIRONMENT,require('fs').existsSync('dist/common/demo-egress.js'))").split()
        gerek(rota == ['kapali', 'demo', 'true'], 'API dış ağa kapalı değil ya da imajda dış bağlantı kapısı yok')
        yaz('  doğrulandı: sürüm, deneme işareti, noindex, kapalı kayıt, kapalı asistan girişi, dışarıya kapalı API')

    def yarim_isi_durdur(self):
        """Süre aşımında ya da kopan bağlantıda `compose run` ölür ama kapsayıcısı yazmayı sürdürür."""
        for k in self.kapsayicilar(PROJE):
            if k['Config']['Labels'].get('com.docker.compose.oneoff') == 'True':
                with contextlib.suppress(Dur):  # --rm ile o anda kendisi de gidebilir
                    calistir('docker', 'rm', '-f', k['Id'])

    def ornek_isletme(self, kapi, sifirla=False):
        yaz('Örnek işletme. Parolaları siz belirleyin (en az 12 karakter, ikisi farklı). Yazdıklarınız ekranda görünmez.')
        sahip = parola_sor('Hesap sahibi')
        personel = parola_sor('Örnek personel')
        gerek(sahip != personel, 'Hesap sahibi ile personel parolası farklı olmalı')
        yaz('  kuruluyor (yaklaşık 5-15 dakika sürer)…')
        # Yenileme yarıda kesilirse `kur` örnek işletmeyi tamam sanmasın.
        (self.dizin / 'ornek-isletme').unlink(missing_ok=True)
        self.yarim_isi_durdur()
        try:
            self.dc('run', '--rm', '--no-deps', '-T', '--pull', 'never', '-e', 'DEMO_SEED=evet', '-e', 'NODE_ENV=staging', 'api',
                    'node', 'dist/demo/seed-cli.js', '--parola-stdin', *(['--sifirla'] if sifirla else []), girdi=f'{sahip}\n{personel}\n', sure=1500,
                    gunluk=self.dizin / 'ornek-isletme.log')
        finally:
            self.yarim_isi_durdur()
        giris = lambda p: self.iste(kapi, 'POST', '/api/auth/login', {'email': SAHIP, 'password': p})[0]
        ornek = giris(ORNEK_PAROLA)
        gerek(ornek != 200, 'Belgelerde yazılı parola kabul edildi. Siteyi internete açmayın')
        gerek(ornek == 401, f'Örnek parolanın reddedildiği doğrulanamadı ({ornek}). Birkaç dakika sonra aynı komutu yineleyin')
        gerek(giris(sahip) == 200, 'Hesap sahibi girişi doğrulanamadı. Örnek işletme önceki denemede başka parolayla '
              'tamamlanmış olabilir: o parolayı girin ya da kur.py ornek-yenile ile yeni parola verin')
        self.yaz_dosya(self.dizin / 'ornek-isletme', time.strftime('%Y-%m-%dT%H:%M:%SZ\n', time.gmtime()))
        yaz(f'  hazır. Sahip: {SAHIP}, personel: ad.soyad@kiyikahve.test (ör. mert.yilmaz@kiyikahve.test)')

    def ornek_yenile(self, onay=input):
        gerek(self.ayar.is_file(), 'Deneme kurulu değil')
        yaz('Örnek işletme ve @kiyikahve.test hesapları, denemede girilen satışlarla birlikte silinip baştan kurulur.')
        gerek(onay('Onaylamak için yenile yazın: ').strip() == 'yenile', 'Onaylanmadı, hiçbir şey değişmedi')
        self.ornek_isletme(int(self.ayarlar()['DENEME_PORT']), sifirla=True)

    def kur(self, commit):
        etiket, kapi = self.kontrol(commit)
        once = self.komsular()
        try:
            self.hazirla(etiket, kapi)
            self.ac(etiket, kapi)
            if not (self.dizin / 'ornek-isletme').exists():
                self.ornek_isletme(kapi)
        finally:
            self.komsu_karsilastir(once)
        yaz(f'TAMAM. Deneme 127.0.0.1:{kapi} üzerinde. nginx roofpos.com adreslerini bu kapıya vermeli (8110 değil).')

    def komsu_karsilastir(self, once):
        simdi = self.komsular()
        fark = [ad for ad, k in once.items() if simdi.get(ad) != k]
        yaz('  öteki kapsayıcılar değişmedi' if not fark else 'DİKKAT: bu sırada değişen öteki kapsayıcılar: ' + ', '.join(fark))

    # --- durum, kaldir ---
    def durum(self):
        gerek(self.ayar.is_file(), 'Deneme kurulu değil')
        a = self.ayarlar()
        for k in self.kapsayicilar(PROJE):
            yaz(f"  {k['Name'].lstrip('/')}: {k['State']['Status']} {k['State'].get('Health', {}).get('Status', '')}")
        self.dogrula(a['IMAGE_TAG'], int(a['DENEME_PORT']))
        engel = re.findall(r'Dış bağlantı engellendi: ([^"\s\\]+)', self.dc('logs', '--no-color', 'api'))
        yaz(f'  engellenen dış bağlantı denemesi: {len(engel)}' + (' (' + ', '.join(sorted(set(engel))) + ')' if engel else ''))

    def benim_mi(self, kapsayicilar):
        for k in kapsayicilar:
            dosyalar = k['Config']['Labels'].get('com.docker.compose.project.config_files', '')
            gerek(all(Path(d).parent == self.dizin for d in dosyalar.split(',')), f'{PROJE} adında başka bir proje var. Durdum')

    def kalanlari_kaldir(self, onay):
        """Ayar dosyası kaybolmuş kurulum: proje etiketini taşıyanlar tek tek yazılıp silinir."""
        etiket = ('--filter', f'label=com.docker.compose.project={PROJE}')
        benim = self.kapsayicilar(PROJE)
        self.benim_mi(benim)
        kalan = [('kapsayıcı', ('rm', '-f'), [k['Name'].lstrip('/') for k in benim])]
        for ad, tur in (('veri birimi', 'volume'), ('ağ', 'network')):
            kalan.append((ad, (tur, 'rm'), calistir('docker', tur, 'ls', '--format', '{{.Name}}', *etiket).split()))
        gerek(any(adlar for *_, adlar in kalan), 'Deneme kurulu değil; silinecek bir şey yok')
        yaz('Ayar dosyaları eksik. Silinecekler, veritabanı dahil:')
        for ad, _, adlar in kalan:
            for x in adlar:
                gerek(x.startswith((PROJE + '-', PROJE + '_')), f'Beklenmeyen ad: {x}. Durdum')
                yaz(f'  {ad}: {x}')
        gerek(onay(f'Onaylamak için {PROJE} yazın: ').strip() == PROJE, 'Onaylanmadı, hiçbir şey silinmedi')
        once = self.komsular()
        try:
            for _, komut, adlar in kalan:
                if adlar:
                    calistir('docker', *komut, *adlar)
            self.son_izler()
        finally:
            self.komsu_karsilastir(once)
        yaz('KALDIRILDI. Yarım kalan denemeden bir şey kalmadı.')

    def son_izler(self):
        for imaj in calistir('docker', 'image', 'ls', '--format', '{{.Repository}}:{{.Tag}}').split():
            if re.fullmatch(rf'{PROJE}-(?:{"|".join(IMAJLAR)}):[0-9a-f]{{12}}', imaj):
                calistir('docker', 'image', 'rm', imaj)
        for ad in ('docker-compose.yml', 'deneme.yml', 'web.Caddyfile', 'ornek-isletme', 'ornek-isletme.log', '.env'):
            (self.dizin / ad).unlink(missing_ok=True)

    def kaldir(self, onay=input):
        if not all((self.dizin / ad).is_file() for ad in ('.env', 'docker-compose.yml', 'deneme.yml')):
            return self.kalanlari_kaldir(onay)
        yaz(f'Silinecek: {PROJE} projesinin kapsayıcıları, ağları, veritabanı ve dosya birimleri, imaj etiketleri ve {self.dizin} içindeki ayarlar.')
        yaz('Öteki kurulumlara dokunulmaz. nginx kuralları ve DNS burada kaldırılmaz.')
        gerek(onay(f'Onaylamak için {PROJE} yazın: ').strip() == PROJE, 'Onaylanmadı, hiçbir şey silinmedi')
        once = self.komsular()
        try:
            self.dc('--profile', 'kapali', 'down', '--volumes', '--remove-orphans', sure=180)
            self.son_izler()
        finally:
            self.komsu_karsilastir(once)
        yaz(f'KALDIRILDI. Önce nginx kurallarını kaldırmadıysanız roofpos.com adresleri 502 verir. Kaynak kopyası: {BURASI}')


def denetle(cfg, etiket, kapi):
    """Açılacak ayarların son hâli; biri beklenenden farklıysa hiçbir şey açılmaz."""
    gerek(cfg['name'] == PROJE, 'Proje adı farklı')
    s = cfg['services']
    gerek(set(s) == {'postgres', 'migrate', 'api', 'web'}, 'Beklenmeyen servis')
    for ad in IMAJLAR:
        gerek(s[ad]['image'] == f'{PROJE}-{ad}:{etiket}' and not s[ad].get('build'), 'İmaj farklı: ' + ad)
    for ad, sinir in BELLEK_MB.items():
        gerek(int(s[ad].get('mem_limit', 0)) == int(s[ad].get('memswap_limit', 0)) == sinir * 2**20, 'Bellek sınırı farklı: ' + ad)
        gerek(set(s[ad]['networks']) == ({'ic', 'disari'} if ad == 'web' else {'ic'}), 'Ağ farklı: ' + ad)
        gerek(not s[ad].get('network_mode') and not s[ad].get('privileged'), 'Yetki farklı: ' + ad)
        for b in s[ad].get('volumes', []):
            gerek(b['type'] == 'volume' or (ad == 'web' and b['target'] == '/etc/caddy/deneme.Caddyfile'), 'Beklenmeyen klasör: ' + ad)
    gerek(cfg['networks']['ic'].get('internal') is True, 'İç ağ dışarıya açık')
    for tur in ('volumes', 'networks'):
        gerek(all(v.get('name', '').startswith(PROJE + '_') and not v.get('external') for v in cfg[tur].values()), 'Ortak birim ya da ağ')
    gerek(not any(s[ad].get('ports') for ad in ('postgres', 'migrate', 'api')), 'Beklenmeyen açık kapı')
    p = s['web']['ports']
    gerek(len(p) == 1 and p[0].get('host_ip') == '127.0.0.1' and str(p[0]['published']) == str(kapi) and p[0]['target'] == 8080, 'Web kapısı farklı')
    api, web = s['api']['environment'], s['web']['environment']
    gerek(api.get('APP_ENVIRONMENT') == web.get('APP_ENVIRONMENT') == 'demo', 'Deneme işareti yok')
    gerek(api.get('NODE_ENV') == 'production' and not web.get('WEB_SENTRY_DSN'), 'Çalışma ayarı farklı')
    for ad, deger in KAPALI.items():
        gerek((api.get(ad) or '') == deger, 'Dış hizmet kapalı değil: ' + ad)
    db = s['postgres']['environment']
    gerek(len(db.get('POSTGRES_PASSWORD') or '') >= 48, 'Veritabanı parolası zayıf')
    gerek(len(api.get('JWT_SECRET') or '') >= 48, 'Oturum anahtarı zayıf')


def parola_sor(kim):
    for _ in range(3):
        p = getpass.getpass(f'{kim} parolası: ')
        if not 12 <= len(p) <= 200 or len(set(p)) < 5 or ORNEK_PAROLA.lower() in p.lower():
            yaz('  En az 12 karakter olmalı, tek karakterin tekrarı ya da belgelerdeki örnek parola olamaz.')
        elif getpass.getpass(f'{kim} parolası (tekrar): ') != p:
            yaz('  İki giriş aynı değil.')
        else:
            return p
    raise Dur('Parola belirlenmedi. Kurulum duruyor; aynı komutla sürer')


def main(argv):
    if len(argv) not in (1, 2) or argv[0] not in ('kontrol', 'kur', 'durum', 'ornek-yenile', 'kaldir') or (len(argv) == 2) != (argv[0] in ('kontrol', 'kur')):
        print(__doc__)
        return 2
    os.umask(0o077)
    k = Kurulum()
    try:
        gerek(os.geteuid() == 0, 'root yetkisi gerekli (sudo)')
        yazar = argv[0] in ('kur', 'ornek-yenile', 'kaldir')
        with open('/run/lock/roofpos-deneme.lock' if yazar else os.devnull, 'a') as kilit:
            if yazar:
                try:
                    fcntl.flock(kilit, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except OSError:
                    raise Dur('Başka bir deneme işlemi sürüyor') from None
            getattr(k, argv[0].replace('-', '_'))(*argv[1:])
            if argv[0] == 'kontrol':
                yaz('KONTROL TAMAM. Hiçbir şey değiştirilmedi.')
    except Dur as hata:
        print('DURDUM:', hata, file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print('\nDURDUM: işlem yarıda kesildi. Aynı komutla sürdürülebilir.', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
