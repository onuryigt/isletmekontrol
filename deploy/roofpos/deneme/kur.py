#!/usr/bin/env python3
"""roofpos.com DENEME kurulumu. Aynı sunucudaki çalışan kasaya ve öteki sitelere dokunmaz.

  python3 -IB kur.py kontrol        yalnız bakar: deneme ve nginx birlikte, sonunda tek karar
  python3 -IB kur.py kur            iki parolayı sorar, derler, kurar, örnek işletmeyi açar, sınar
  python3 -IB kur.py durum          çalışan denemenin durumu
  python3 -IB kur.py ornek-yenile   örnek işletmeyi silip yeni parolalarla baştan kurar
  python3 -IB kur.py kaldir         yalnız denemeyi, verisiyle birlikte siler

Betik, kurulacak commit'in kopyasından çalışır: /root/roofpos-kur/<commit>/deploy/roofpos/deneme.
Kaynak /root/roofpos-kur/depo.git içinden alınır; sunucudaki çalışma klasörüne bakılmaz.
`kur` yeniden çalıştırılabilir: kaldığı yerden sürer; parolalar, veritabanı ve örnek işletme korunur.
Kurulu denemenin sürümünü bu betik değiştirmez; onu aynı klasördeki otomatik.py yapar (yedek alır, sorun olursa geri döner).
Parola ve anahtar hiçbir komutta ekrana, günlüğe ya da komut satırına yazılmaz.
"""
import contextlib
import fcntl
import getpass
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import subprocess as sp
import sys
import tempfile
import time

PROJE = 'roofpos-deneme'
KOMSULAR = ('kasa', 'isletme')
YAYINLAR = ('kasa-release.service', 'pos-test.service')
BURASI = Path(__file__).resolve().parent
KAYNAK = BURASI.parents[2]  # /root/roofpos-kur/<commit>
KOK = KAYNAK.parent
GUNLUK = None
KILIT = '/run/lock/roofpos-deneme.lock'
IMAJLAR = ('api', 'web', 'migrate')
DOSYALAR = ('docker-compose.yml', 'deneme.yml', 'web.Caddyfile', 'ornek-isletme', 'ornek-isletme.log', '.env')
POSTGRES = 'postgres:16-alpine'
ADRES = 'app.roofpos.com'
SAHIP = 'demo@kiyikahve.test'
PERSONEL = 'mert.yilmaz@kiyikahve.test'
DOLULUK = {'users': 15, 'branches': 3, 'sales': 10000, 'stock_products': 40, 'pos_tickets': 10}
ORNEK_PAROLA = 'Demo-Kiyi-2026'  # Depoda yazılı; bu kurulumda çalışmamalı.
# Çalışan denemenin sınırları toplam 1024 MB. Örnek işletme kurulurken bir kapsayıcı daha açılır; 512 MB sınırı
# gerçek dolum sırasında yetmedi (çekirdek kapattı), bu yüzden yalnız ona 1024 MB verilir.
ORNEK_MB = 1024
EN_AZ_BOS_MB = 1300
EN_AZ_DISK_MB = 3000
# Otomatik yayının (otomatik.py) sunucudaki yerleri; `kaldir` bunları da siler.
OTO_AD = 'roofpos-otomatik'
OTO_BIRIM = Path('/etc/systemd/system')
OTO_DURUM = Path('/var/lib/roofpos-otomatik')
OTO_YEDEK = Path('/var/backups/roofpos-deneme')
OTO_KISAYOL = Path('/usr/local/sbin/roofpos-otomatik')
KAPI = 8120  # nginx_kur.py bütün roofpos.com adreslerini buraya verir.
# Derleme. Ölçülen en yüksek kullanım: web 2,1 GB, API 1,5 GB. Sınır derleme kapsayıcısına konur.
YAPI_MB = 2944
WEB_YIGIN_MB = 2304      # web derlemesinin JavaScript belleği; CI aynı derlemeyi daha azıyla dener (ci.yml, web build)
YAPI_PAY_MB = 900       # derleme sınırına ulaşsa bile öteki sitelere kalması gereken boş bellek
YAPI_DUR_MB = 600       # boş bellek buraya inerse derleme bırakılır
YAPI_DISK_MB = 8000
YAPI_DUR_DISK_MB = 2000  # boş disk buraya inerse derleme bırakılır: dolu disk bütün siteleri durdurur
YAPI_IMAJ = 'node:22-bookworm-slim'
TABAN_IMAJLAR = (YAPI_IMAJ, 'caddy:2-alpine', POSTGRES)  # yalnız sunucuda yoksa indirilir
DAMGA = 'com.roofpos.deneme.commit'  # bitmiş imajda: hangi commit
IZ = 'com.roofpos.deneme=derleme'  # derlemenin her ara katmanında ve kapsayıcısında: temizlikte yalnız bunlar silinir
# Derleme adımları bu kabukla çalışır: en düşük işlemci ve disk önceliği, bellek biterse çekirdeğin ilk kapatacağı süreç.
KABUK = 'SHELL ["/bin/sh", "-c", "echo 900 > /proc/self/oom_score_adj; exec nice -n 19 ionice -c 3 /bin/sh -c \\"$0\\""]\n'
OLAGAN_KABUK = 'SHELL ["/bin/sh", "-c"]\n'
BELLEK_MB = {'postgres': 384, 'migrate': 512, 'api': 512, 'web': 128, 'cikis': 96}
YAPAY_ZEKA = ('api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'api.x.ai')  # dışarıya açık tek adresler
KAPALI = {'MAIL_DRIVER': 'none', 'SMS_DRIVER': 'none', 'PUSH_DRIVER': 'none', 'PAYMENT_DRIVER': 'none',
          'AI_DRIVER': 'none', 'CARD_TERMINAL_DRIVER': 'none', 'FISCAL_GMP3_LOCAL': 'off', 'HUGIN_CLOUD_LINK': 'off',
          'DELIVERY_PLATFORM_DRIVER': 'none', 'SENTRY_DSN': '', 'POS_HUB_INTERVAL_MINUTES': '0'}


class Dur(Exception):
    """Beklenen ret ya da hata; iletisi olduğu gibi yazılır."""


class Bellek(Dur):
    """Öteki siteleri korumak için bırakılan derleme."""


def gerek(kosul, neden):
    if not kosul:
        raise Dur(neden)


def yaz(ileti):
    # Bağlantı kopmuşsa ekran yoktur; iş yine de sürer, iletiler kur.log'da kalır.
    with contextlib.suppress(OSError):
        print(ileti, flush=True)
    if GUNLUK:
        with contextlib.suppress(OSError), open(GUNLUK, 'a') as f:  # dolu disk asıl nedeni örtmesin
            print(time.strftime('%H:%M:%S'), ileti, file=f)


def ortam(**ek):
    o = {'PATH': '/usr/local/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/snap/bin', 'HOME': '/root', 'LC_ALL': 'C.UTF-8', **ek}
    if os.environ.get('DOCKER_HOST'):
        o['DOCKER_HOST'] = os.environ['DOCKER_HOST']
    return o


def bellek():
    """/proc/meminfo, MB."""
    return {s.split(':')[0]: int(s.split()[1]) // 1024 for s in Path('/proc/meminfo').read_text().splitlines()}


def systemctl(*komut):
    calistir('systemctl', *komut, ad='systemctl ' + komut[0])


def yayin():
    """Şu an çalışan yayın aracı (kasa ya da test sitesi)."""
    if not shutil.which('systemctl'):
        return ''
    for servis in YAYINLAR:
        hal = sp.run(['systemctl', 'is-active', servis], stdout=sp.PIPE, stderr=sp.DEVNULL).stdout.decode().strip()
        if hal in ('active', 'activating'):
            return servis
    return ''


def yayin_bekle(azami=3600):
    """İki ağır iş üst üste gelmesin. Test sitesinin aracı birkaç dakikada bir kısa süre açılır; o da beklenir."""
    son, yazildi = time.monotonic() + azami, False
    while servis := yayin():
        gerek(time.monotonic() < son, f'{servis} bir saattir çalışıyor. Bitince aynı komutla sürdürün')
        if not yazildi:
            yaz(f'  {servis} çalışıyor, bitmesi bekleniyor…')
            yazildi = True
        time.sleep(10)


def calistir(*komut, girdi=None, sure=120, ad=None, gunluk=None, ek=None):
    """Çıktıyı döndürür. Hatada komutun çıktısı ekrana yazılmaz: ayar ya da parola içerebilir.

    `gunluk` verilirse hatadaki çıktı, girdideki satırlar (parolalar) çıkarılarak yalnız root'un okuduğu o dosyaya gider."""
    try:
        sonuc = sp.run([str(x) for x in komut], input=(girdi or '').encode(), stdout=sp.PIPE, stderr=sp.PIPE,
                       env=ortam(**(ek or {})), timeout=sure, check=True, start_new_session=True)  # Ctrl-C ve kopan bağlantı komutu yarıda kesmesin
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
        self.sunucu = '127.0.0.1'
        self.docker_kok = None  # imajların ve veritabanlarının durduğu disk; ayrı bir disk olabilir

    # --- docker ---
    def dc_komutu(self, *komut, dizin=None):
        d = dizin or self.dizin
        return ('docker', 'compose', '--project-name', PROJE, '--project-directory', d,
                '--env-file', d / '.env', '-f', d / 'docker-compose.yml', '-f', d / 'deneme.yml', *komut)

    def dc(self, *komut, dizin=None, **secenek):
        return calistir(*self.dc_komutu(*komut, dizin=dizin), ad='docker compose ' + komut[0], **secenek)

    @staticmethod
    def incele(*secenek):
        """`docker ps` ile bulunanların ayrıntısı. Listelendikten sonra biri kapanıp silinmişse yeniden listelenir."""
        for kalan in (2, 1, 0):
            idler = calistir('docker', 'ps', '-q', '--no-trunc', *secenek).split()
            try:
                kutular = json.loads(calistir('docker', 'inspect', *idler)) if idler else []
            except Dur:
                if not kalan:
                    raise
                time.sleep(1)
                continue
            for k in kutular:
                k['Config']['Labels'] = k['Config'].get('Labels') or {}
            return kutular

    @classmethod
    def kapsayicilar(cls, proje):
        return cls.incele('-a', '--filter', f'label=com.docker.compose.project={proje}')

    def komsular(self):
        """Öteki bütün kapsayıcıların kimliği ve açılış anı: işlem öncesi ve sonrası aynı kalmalı."""
        return {k['Name']: (k['Id'], k['State']['StartedAt']) for k in self.incele()
                if k['Config']['Labels'].get('com.docker.compose.project') != PROJE}

    @staticmethod
    def imaj_var(ad):
        return bool(calistir('docker', 'image', 'ls', '-q', ad).strip())

    def ayarlar(self):
        satirlar = (s.split('=', 1) for s in self.ayar.read_text().splitlines() if '=' in s and not s.startswith('#'))
        return {k: v.strip().strip('"') for k, v in satirlar}

    # --- kaynak ---
    @staticmethod
    def git(*komut, **secenek):
        return calistir('git', '-C', KOK / 'depo.git', *komut, ad='git ' + komut[0], **secenek)

    def kaynak_dogrula(self):
        """Çalışan betik ve ayar dosyaları gerçekten o commit'in dosyaları mı?"""
        commit = KAYNAK.name
        gerek(re.fullmatch('[0-9a-f]{40}', commit) and (KOK / 'depo.git').is_dir(),
              'Betik beklenen yerde değil. README içindeki ilk komutla alın: /root/roofpos-kur/<40 haneli commit>')
        for satir in self.git('ls-tree', '-r', '-z', commit, '--', 'deploy/').split('\0')[:-1]:
            bilgi, ad = satir.split('\t', 1)
            dosya = KAYNAK / ad
            veri = dosya.read_bytes() if dosya.is_file() else None
            gerek(veri is not None and hashlib.sha1(b'blob %d\0' % len(veri) + veri).hexdigest() == bilgi.split()[2],
                  f'Dosya incelenen sürümden farklı: {ad}. İlk komutu yeniden çalıştırın')
        return commit

    # --- kontrol ---
    def bak(self, hedef=None):
        """Hiçbir şeyi değiştirmez. (commit, etiket, engeller)

        `hedef`: dolu bir denemeye kurulacak başka sürüm (otomatik.py); verilmezse betiğin kendi sürümü."""
        engel = []
        commit = self.kaynak_dogrula()
        commit = hedef or commit
        etiket = commit[:12]
        gerek(shutil.which('docker'), 'docker yok')
        surum = calistir('docker', 'compose', 'version', '--short').strip().lstrip('v')
        if tuple(int(x) for x in re.findall(r'\d+', surum)[:3]) < (2, 24, 4):
            engel.append(f'Docker Compose 2.24.4 ya da yenisi gerekli (var olan {surum})')
        bilgi = json.loads(calistir('docker', 'info', '--format', '{{json .}}'))
        yaz(f"  docker {bilgi.get('ServerVersion')}, compose {surum}, cgroup {bilgi.get('CgroupVersion')} ({bilgi.get('CgroupDriver')}), {bilgi.get('NCPU')} çekirdek")
        if not bilgi.get('MemoryLimit'):
            engel.append('docker bu sunucuda bellek sınırı koyamıyor')
        if not bilgi.get('SwapLimit'):
            yaz('  not: docker takas sınırını uygulamıyor; derleme sırasında takas ayrıca izlenir')

        for proje in KOMSULAR:
            hasta = []
            for k in self.kapsayicilar(proje):
                saglik = k['State'].get('Health', {}).get('Status', 'healthy')
                servis = k['Config']['Labels'].get('com.docker.compose.service', '')
                if not (servis == 'migrate' and not k['State']['Running']) and not (k['State']['Running'] and saglik == 'healthy'):
                    hasta.append(servis)
            yaz(f'  {proje}: ' + ('sağlıklı ya da yok' if not hasta else 'SAĞLIKLI DEĞİL: ' + ', '.join(hasta)) + ', dokunulmayacak')
            # Test sitesinin bozuk olması denemeyi engellemez; çalışan kasanınki engeller.
            if hasta and proje == 'kasa':
                engel.append(f'{proje} projesinde sağlıklı olmayan servis var: {", ".join(hasta)}. Önce o kurulumu inceleyin')

        benim = self.kapsayicilar(PROJE)
        self.benim_mi(benim)
        birimler = calistir('docker', 'volume', 'ls', '-q', '--filter', f'label=com.docker.compose.project={PROJE}').split()
        if birimler and not self.ayar.is_file():
            engel.append('Denemenin veri birimi var ama ayar dosyası yok. Parolası bilinmeyen veritabanına kurulmaz; kur.py kaldir kalanları listeler ve onayınızla siler')

        eksik = self.eksik_imajlar(commit)
        yaz('  imajlar: ' + ('hazır' if not eksik else 'derlenecek: ' + ', '.join(eksik)))
        b = bellek()
        yaz(f"  bellek: toplam {b['MemTotal']} MB, boşta {b['MemAvailable']} MB, takas {b['SwapTotal']} MB (kullanılan {b['SwapTotal'] - b['SwapFree']} MB)")
        # Yarım kalmış kurulumda yalnız veritabanı açık olabilir: her servis ayrı sayılır.
        acik = {k['Config']['Labels'].get('com.docker.compose.service') for k in benim if k['State']['Running']}
        ornek = 0 if hedef or (self.dizin / 'ornek-isletme').exists() else ORNEK_MB + YAPI_DUR_MB
        esik = max(EN_AZ_BOS_MB + ornek - sum(BELLEK_MB[a] for a in ('postgres', 'api', 'web') if a in acik),
                   YAPI_MB + YAPI_PAY_MB if eksik else 0)
        if b['MemAvailable'] < esik:
            engel.append(f"Boş bellek yetersiz: {b['MemAvailable']} MB, en az {esik} MB gerekli")
        bos = self.bos_disk()
        disk = YAPI_DISK_MB if eksik else EN_AZ_DISK_MB
        yaz(f'  disk: {bos} MB boş')
        if bos < disk:
            engel.append(f'Boş disk yetersiz: {bos} MB, en az {disk} MB gerekli')
        if 'web' not in acik and not self.kapi_bos(KAPI):
            engel.append(f'{KAPI} numaralı yerel kapı dolu; nginx kuralları bu kapıyı kullanır')
        if servis := yayin():
            yaz(f'  not: {servis} şu an çalışıyor; kurulum bitmesini kendisi bekler')
        yaz('  durum: ' + ('güncelleme' if self.ayar.is_file() else 'ilk kurulum') + f', sürüm {etiket}, yerel kapı 127.0.0.1:{KAPI}')
        return commit, etiket, engel

    def kontrol(self):
        yaz('## Deneme kurulumu')
        try:
            engel = self.bak()[2]
        except Dur as hata:
            engel = [str(hata)]
        yaz('\n## nginx (bu sunucudaki bütün siteler)')
        nginx = self.nginx_bak()
        yaz('\n==================================================')
        if engel or nginx:
            yaz('SONUÇ: HAZIR DEĞİL. Hiçbir şey değiştirilmedi. Bu çıktının tamamını gönderin.')
            for x in engel:
                yaz('- Deneme: ' + x)
            for x in nginx:
                yaz('- nginx: ' + x)
            return 1
        yaz('SONUÇ: HAZIR. Hiçbir şey değiştirilmedi. Bu çıktının tamamını gönderin; kurulum komutu bundan sonra.')

    @staticmethod
    def nginx_bak():
        """nginx_kur.py'nin salt okunur kontrolü; engelleri döndürür."""
        r = sp.run([sys.executable, '-IB', BURASI.parent / 'nginx_kur.py', '--kontrol', '--kisa'], stdin=sp.DEVNULL,
                   stdout=sp.PIPE, stderr=sp.STDOUT, timeout=600)
        cikti = r.stdout.decode('utf-8', 'replace')
        yaz(cikti.strip())
        if r.returncode == 0:
            return []
        return re.findall(r'(?m)^- (.*)$', cikti.partition('ENGEL VAR:')[2]) or ['kontrol tamamlanamadı']

    def bos_disk(self):
        if self.docker_kok is None:
            self.docker_kok = Path(calistir('docker', 'info', '--format', '{{.DockerRootDir}}').strip() or '/')
        ust = self.dizin if self.dizin.exists() else self.dizin.parent
        yerler = [ust, KOK] + ([self.docker_kok] if self.docker_kok.is_dir() else [])
        return min(shutil.disk_usage(y).free for y in yerler) // 2**20

    # --- derleme ---
    def eksik_imajlar(self, commit):
        """Bu commit için derlenmemiş olanlar. Etiket yetmez, imajın içindeki damga da aynı olmalı."""
        eksik = []
        for ad in ('migrate', 'api', 'web'):
            imaj = f'{PROJE}-{ad}:{commit[:12]}'
            damga = self.imaj_var(imaj) and calistir('docker', 'image', 'inspect', '-f', f'{{{{index .Config.Labels "{DAMGA}"}}}}', imaj).strip()
            if damga != commit:
                eksik.append(ad)
        return eksik

    def derle(self, commit):
        """Eksik imajları tek tek derler. Aynı commit'in hazır imajları yeniden kullanılır."""
        eksik = self.eksik_imajlar(commit)
        if not eksik:
            return
        self.artik_temizle()
        kaynak = Path(tempfile.mkdtemp(prefix='derleme-', dir=KOK))
        try:
            arsiv = kaynak / 'kaynak.tar'
            self.git('archive', '-o', arsiv, commit)
            (kaynak / 'k').mkdir()
            calistir('tar', '-xf', arsiv, '-C', kaynak / 'k')
            arsiv.unlink()
            shutil.copyfile(BURASI / 'derle.js', icindeki(kaynak / 'k', 'apps/api/deneme-derle.js'))
            for ad in ('api', 'web'):
                metin = icindeki(kaynak / 'k', f'deploy/{ad}.Dockerfile').read_text()
                icindeki(kaynak / 'k', f'deploy/deneme-{ad}.Dockerfile').write_text(dockerfile(ad, metin))
            for imaj in TABAN_IMAJLAR:
                if not self.imaj_var(imaj):
                    yaz(f'  indiriliyor: {imaj}')
                    calistir('docker', 'pull', '-q', imaj, sure=900)
            kit = self.derleyici(kaynak)
            for ad in eksik:
                hedef = {'migrate': ['--target', 'migrate'], 'api': ['--target', 'runtime'], 'web': []}[ad]
                yaz(f'  {ad} derleniyor (sunucuyu yormamak için yavaş, 5-25 dakika)…')
                an = time.monotonic()
                self.derleme_calistir(kit, kaynak / 'k', f'{PROJE}-{ad}:{commit[:12]}', *hedef, '--label', f'{DAMGA}={commit}',
                                      '-f', f"deploy/deneme-{'web' if ad == 'web' else 'api'}.Dockerfile")
                yaz(f'  {ad} hazır ({round((time.monotonic() - an) / 60)} dk)')
            gerek(not self.eksik_imajlar(commit), 'Derlenen imaj doğrulanamadı')
        finally:
            self.artik_temizle()

    def derleyici(self, kaynak):
        """Bellek sınırını bu sunucuda gerçekten uygulayan derleyici: '0' eski, '1' BuildKit.

        Eski BuildKit sürümleri --memory seçeneğini uyarmadan yok sayar. Bu yüzden sürüme bakılmaz,
        küçük bir derlemenin içinden sınır okunur; hiçbiri uygulamıyorsa derleme yapılmaz."""
        olcu = kaynak / 'olcu'
        olcu.mkdir()
        (olcu / 'Dockerfile').write_text(f'FROM {YAPI_IMAJ}\n{KABUK}RUN echo "SINIR=$(cat /sys/fs/cgroup$(sed -n s/^0:://p /proc/self/cgroup)/memory.max '
                                         '/sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null | head -1)"\n')
        imaj = f'{PROJE}-olcu:gecici'
        for kit in ('0', '1'):
            try:
                cikti = self.derleme_calistir(kit, olcu, imaj, '--no-cache')
            except Bellek:
                raise
            except Dur:
                continue
            finally:
                if self.imaj_var(imaj):
                    calistir('docker', 'image', 'rm', imaj)
            if f'SINIR={YAPI_MB * 2**20}' in cikti:
                yaz(f"  derleme sınırı sınandı: {YAPI_MB} MB ({'BuildKit' if kit == '1' else 'eski derleyici'})")
                return kit
        raise Dur('Bu docker sürümünde derlemeye bellek sınırı konamıyor. Derleme yapılmadı')

    def derleme_calistir(self, kit, klasor, imaj, *secenek):
        """Tek derleme. Bellek azalırsa ya da başka bir yayın başlarsa bırakılır; öteki siteler önce gelir."""
        for _ in range(5):
            yayin_bekle()
            b = bellek()
            if b['MemAvailable'] < YAPI_MB + YAPI_PAY_MB:
                raise Bellek(f"Derleme için boş bellek yetersiz: {b['MemAvailable']} MB, en az {YAPI_MB + YAPI_PAY_MB} MB gerekli. Sonra aynı komutla sürdürün")
            gerek(self.bos_disk() >= EN_AZ_DISK_MB, 'Derleme için boş disk yetersiz')
            komut = ['docker', 'build', '-t', imaj, '--memory', f'{YAPI_MB}m', '--memory-swap', f'{YAPI_MB}m', '--cpu-shares', '128',
                     '--cpu-period', '100000', '--cpu-quota', str(max(1, (os.cpu_count() or 2) // 2) * 100000),
                     *(['--progress', 'plain'] if kit == '1' else ['--force-rm']), *map(str, secenek), '.']
            gunluk = KOK / 'derleme.log'
            with open(os.open(gunluk, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'wb') as f:
                p = sp.Popen(komut, cwd=klasor, stdin=sp.DEVNULL, stdout=f, stderr=sp.STDOUT, env=ortam(DOCKER_BUILDKIT=kit))
                try:
                    neden = self.derleme_izle(p, b['SwapFree'])
                finally:
                    if p.poll() is None:  # docker, istemci kapanınca derleme kapsayıcısını kendisi durdurur
                        p.terminate()
                        try:
                            p.wait(60)
                        except sp.TimeoutExpired:
                            p.kill()
                            p.wait()
                        self.artik_kapsayici()
            if neden == 'yayin':
                yaz('  başka bir yayın başladı; derleme bırakıldı, o bitince kaldığı adımdan sürecek')
                continue
            if neden:
                raise Bellek(neden)
            cikti = re.sub(r'\x1b\[[\d;]*m', '', gunluk.read_text(errors='replace'))
            if p.returncode:
                son = '\n'.join(x[:200] for x in cikti.splitlines()[-15:])
                raise Dur(f'{imaj} derlenemedi. Günlük: {gunluk}. Son satırlar:\n{son}')
            return cikti
        raise Dur('Başka yayınlar yüzünden derleme tamamlanamadı. Sonra aynı komutla sürdürün')

    def derleme_izle(self, p, takas, azami=5400):
        son, az, mesgul = time.monotonic() + azami, 0, None
        while p.poll() is None:
            time.sleep(1)
            b = bellek()
            az = az + 1 if b['MemAvailable'] < YAPI_DUR_MB or takas - b['SwapFree'] > 1024 else 0
            if az >= 3:
                return f"Boş bellek azaldı ({b['MemAvailable']} MB); öteki siteler etkilenmesin diye derleme bırakıldı. Sonra aynı komutla sürdürün"
            if (disk := self.bos_disk()) < YAPI_DUR_DISK_MB:
                return f'Boş disk azaldı ({disk} MB); öteki siteler etkilenmesin diye derleme bırakıldı. Yer açılınca aynı komutla sürdürün'
            # Test sitesinin aracı her birkaç dakikada kısa süre açılıp kapanır; yalnız uzun süreni gerçek yayındır.
            mesgul = (mesgul or time.monotonic()) if yayin() else None
            if mesgul and time.monotonic() - mesgul > 60:
                return 'yayin'
            if time.monotonic() > son:
                return f'Derleme {azami // 60} dakikada bitmedi, bırakıldı. Aynı komutla kaldığı adımdan sürdürün'

    @classmethod
    def artik_kapsayici(cls):
        """Bırakılan derlemeden kalan kapsayıcı. Compose'un kapsayıcıları imajdan aynı damgayı alır, onlara dokunulmaz."""
        for k in cls.incele('-a', '--filter', f'label={IZ}'):
            if 'com.docker.compose.project' not in k['Config']['Labels']:
                with contextlib.suppress(Dur):
                    calistir('docker', 'rm', '-f', k['Id'])

    def artik_temizle(self):
        """Yalnız bizim derlememizin damgasını taşıyan kapsayıcılar ve geçici klasörler. Ara katmanlar kalır: yarım derleme onlardan sürer."""
        self.artik_kapsayici()
        for klasor in KOK.glob('derleme-*'):
            shutil.rmtree(klasor, ignore_errors=True)

    @staticmethod
    def bizim_imajlar():
        return [x for x in calistir('docker', 'image', 'ls', '--format', '{{.Repository}}:{{.Tag}}').split()
                if re.fullmatch(rf'{PROJE}-(?:{"|".join(IMAJLAR)}):[0-9a-f]{{12}}', x)]

    def eski_imajlar(self, *sakla):
        """Kurulum doğrulandıktan sonra: saklanmayan sürümlerin imajları ve derleme ara katmanları."""
        for imaj in self.bizim_imajlar():
            if imaj.rpartition(':')[2] not in sakla:
                with contextlib.suppress(Dur):
                    calistir('docker', 'image', 'rm', imaj)
        calistir('docker', 'image', 'prune', '-f', '--filter', f'label={IZ}')

    @staticmethod
    def kapi_bos(kapi):
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(('127.0.0.1', kapi))
                return True
            except OSError:
                return False

    # --- kur ---
    def yaz_dosya(self, yol, metin, izin=0o600):
        with tempfile.NamedTemporaryFile('w', prefix='gecici-', dir=yol.parent, delete=False) as gecici:
            os.fchmod(gecici.fileno(), izin)
            gecici.write(metin)
            gecici.flush()
            os.fsync(gecici.fileno())
        os.replace(gecici.name, yol)

    def ayar_metni(self, etiket, kapi):
        metin = ornek = (BURASI / '.env.example').read_text()
        if self.ayar.is_file():
            metin = self.ayar.read_text()
            var = set(re.findall(r'(?m)^(\w+)=', metin))
            eksik = [s for s in ornek.splitlines() if (m := re.match(r'(\w+)=', s)) and m[1] not in var]
            if eksik:
                metin = metin.rstrip('\n') + '\n\n# Sonraki sürümlerle gelen ayarlar\n' + '\n'.join(eksik) + '\n'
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

    def ac(self, etiket, kapi):
        denetle(json.loads(self.dc('config', '--format', 'json')), etiket, kapi)
        yaz('  ayarlar denetlendi: yapay zekâ sağlayıcıları dışında dış hizmetler kapalı, yalnız 127.0.0.1 açık')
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
        b = http.client.HTTPConnection(self.sunucu, kapi, timeout=10)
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

    def sql(self, sorgu):
        a = self.ayarlar()
        return self.dc('exec', '-T', 'postgres', 'psql', '-U', a['POSTGRES_USER'], '-d', a['POSTGRES_DB'], '-AtX', '-v', 'ON_ERROR_STOP=1', '-c', sorgu).strip()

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
        # 192.0.2.1 belgeler için ayrılmış, kimseye ait olmayan adrestir; yol yoksa bağlantı anında reddedilir.
        rota = self.dc('exec', '-T', 'api', 'node', '-e',
                       "const r=require('fs').readFileSync('/proc/net/route','utf8').split('\\n').slice(1);"
                       "const son=x=>{console.log(r.some(x=>x.split('\\t')[1]==='00000000')?'acik':'kapali',"
                       "process.env.APP_ENVIRONMENT,require('fs').existsSync('dist/common/demo-egress.js'),x);process.exit()};"
                       "const s=require('net').connect(443,'192.0.2.1');s.on('connect',()=>son('baglandi'));"
                       "s.on('error',e=>son(e.code));setTimeout(()=>son('sure'),4000)").split()
        gerek(rota == ['kapali', 'demo', 'true', 'ENETUNREACH'], 'API dış ağa kapalı değil ya da imajda dış bağlantı kapısı yok')
        yaz('  doğrulandı: sürüm, deneme işareti, noindex, kapalı kayıt, kapalı asistan girişi, dışarıya doğrudan yolu olmayan API')

    def yapay_zeka_bak(self):
        """Çıkış kapısı sağlayıcılara ulaşıyor, başka adı geri çeviriyor mu? Yalnız bilgi verir: sağlayıcıya
        ulaşılamaması sitenin sürümünü geri aldırmaz. Anahtar gönderilmez; sağlayıcının 'kimlik yok' yanıtı yeterlidir."""
        try:
            sonuc = self.dc('exec', '-T', 'api', 'node', '-e',
                        "const tls=require('tls');"
                        "const dene=(ad,sni)=>new Promise(r=>{const s=tls.connect({host:ad,port:443,servername:sni},()=>{s.destroy();r('acik')});"
                        "s.on('error',()=>r('kapali'));s.on('close',()=>r('kapali'));setTimeout(()=>{s.destroy();r('kapali')},9000)});"
                        f"(async()=>{{const a={json.dumps(YAPAY_ZEKA)};const y=await Promise.all([...a.map(x=>dene(x,x)),dene(a[0],'example.com')]);"
                        "console.log(y.join(' '));process.exit()})()", sure=30).split()
            gerek(len(sonuc) == len(YAPAY_ZEKA) + 1, 'yanıt okunamadı')
        except (Dur, AttributeError) as hata:
            return yaz(f'  yapay zekâ bağlantısı sınanamadı: {hata}')
        kapali = [ad for ad, x in zip(YAPAY_ZEKA, sonuc) if x != 'acik']
        yaz('  yapay zekâ bağlantısı: ' + ('AÇIK' if not kapali else 'KAPALI: ' + ', '.join(kapali))
            + ('; başka adresler kapalı' if sonuc[-1] == 'kapali' else '. DİKKAT: listede olmayan ad da geçti, bu çıktıyı gönderin'))

    def yarim_isi_durdur(self):
        """Süre aşımında ya da kopan bağlantıda `compose run` ölür ama kapsayıcısı yazmayı sürdürür."""
        for k in self.kapsayicilar(PROJE):
            if k['Config']['Labels'].get('com.docker.compose.oneoff') == 'True':
                with contextlib.suppress(Dur):  # --rm ile o anda kendisi de gidebilir
                    calistir('docker', 'rm', '-f', k['Id'])

    @staticmethod
    def parolalari_al():
        yaz('Deneme hesabının iki parolasını siz belirleyin (en az 12 karakter, ikisi farklı).')
        yaz('Türkçe harf (ş, ğ, ı, ö, ü, ç) kullanmayın. Yazarken ekranda hiçbir şey görünmez, bu normaldir. Unutmayacağınız bir yere not edin.')
        sahip = parola_sor('Hesap sahibi')
        personel = parola_sor('Örnek personel')
        gerek(sahip != personel, 'Hesap sahibi ile personel parolası farklı olmalı')
        return sahip, personel

    def ornek_isletme(self, kapi, parolalar, sifirla=False):
        sahip, personel = parolalar
        yaz('  örnek işletme kuruluyor (yaklaşık 10-40 dakika sürer)…')
        # Yenileme yarıda kesilirse `kur` örnek işletmeyi tamam sanmasın.
        (self.dizin / 'ornek-isletme').unlink(missing_ok=True)
        self.yarim_isi_durdur()
        bos = bellek()['MemAvailable']
        gerek(bos >= ORNEK_MB + YAPI_DUR_MB, f'Örnek işletme için boş bellek yetersiz: {bos} MB, en az {ORNEK_MB + YAPI_DUR_MB} MB gerekli. '
              'Deneme kapalı biçimde duruyor; sonra aynı komutu yineleyin')
        gunluk = self.dizin / 'ornek-isletme.log'
        # `run --pull` yalnız Compose 2.33 ve sonrasında var; imaj burada hazır olduğu için zaten indirilmez.
        for kalan in (3, 2, 1, 0):
            try:
                self.dc('run', '--rm', '--no-deps', '-T', '-e', 'DEMO_SEED=evet', '-e', 'NODE_ENV=staging', 'api',
                        'node', 'dist/demo/seed-cli.js', '--parola-stdin', *(['--sifirla'] if sifirla else []), girdi=f'{sahip}\n{personel}\n',
                        sure=5400, ek={'API_SINIRI': f'{ORNEK_MB}m'}, gunluk=gunluk)
                break
            except Dur:
                # Eski örnek silinirken API'nin zamanlayıcısıyla çakışabilir. Veritabanı silmeyi bütünüyle geri alır; yinelemek güvenlidir.
                if not kalan or not gunluk.is_file() or 'deadlock detected' not in gunluk.read_text():
                    raise
                yaz('  veritabanı meşguldü, yeniden deneniyor…')
                time.sleep(5)
            finally:
                self.yarim_isi_durdur()
        self.giris_sina(kapi, sahip, personel)
        self.doluluk_sina()
        self.yaz_dosya(self.dizin / 'ornek-isletme', time.strftime('%Y-%m-%dT%H:%M:%SZ\n', time.gmtime()))

    def giris_sina(self, kapi, sahip, personel):
        giris = lambda ad, p: self.iste(kapi, 'POST', '/api/auth/login', {'email': ad, 'password': p})[0]
        ornek = giris(SAHIP, ORNEK_PAROLA)
        gerek(ornek != 200, 'Belgelerde yazılı parola kabul edildi. Siteyi internete açmayın')
        gerek(ornek == 401, f'Örnek parolanın reddedildiği doğrulanamadı ({ornek}). Birkaç dakika sonra aynı komutu yineleyin')
        gerek(giris(SAHIP, sahip) == 200, 'Hesap sahibi girişi doğrulanamadı. Örnek işletme önceki denemede başka parolayla '
              'tamamlanmış olabilir: o parolayı girin ya da kur.py ornek-yenile ile yeni parola verin')
        gerek(giris(PERSONEL, personel) == 200, 'Örnek personel girişi doğrulanamadı. kur.py ornek-yenile ile yeni parola verin')
        yaz('  doğrulandı: sahip ve personel girişi açık, belgelerdeki örnek parola reddediliyor')

    def doluluk_sina(self):
        say = {}
        for tablo, en_az in DOLULUK.items():
            say[tablo] = int(self.sql(f'SELECT count(*) FROM {tablo}'))
            gerek(say[tablo] >= en_az, f'Örnek işletme eksik: {tablo} {say[tablo]} kayıt, en az {en_az} bekleniyordu')
        yaz('  doğrulandı: örnek işletme dolu (' + ', '.join(f'{k} {v}' for k, v in say.items()) + ')')

    def ornek_yenile(self, onay=input):
        gerek(self.ayar.is_file(), 'Deneme kurulu değil')
        yaz('Örnek işletme ve @kiyikahve.test hesapları, denemede girilen satışlarla birlikte silinip baştan kurulur.')
        gerek(onay('Onaylamak için yenile yazın: ').strip() == 'yenile', 'Onaylanmadı, hiçbir şey değişmedi')
        parolalar = self.parolalari_al()
        kopsa_da_surdur()
        self.ornek_isletme(KAPI, parolalar, sifirla=True)
        yaz('TAMAM. Örnek işletme yenilendi.')

    def iz(self, an):
        """Kurulumun değişmemesi gereken hâli: açık servisler, ayar dosyaları; `an` öncesi kayıtların sayısı."""
        servisler = {k['Name']: (k['Id'], k['State']['StartedAt']) for k in self.kapsayicilar(PROJE) if k['State']['Running']}
        dosyalar = {ad: hashlib.sha256((self.dizin / ad).read_bytes()).hexdigest() for ad in ('.env', 'docker-compose.yml', 'deneme.yml', 'web.Caddyfile')}
        return servisler, dosyalar, {
            t: int(self.sql(f"SELECT count(*) FROM {t} WHERE created_at <= '{an}'")) for t in ('users', 'accounts', 'sales')}

    def tekrar_sina(self, etiket, kapi):
        """Aynı kurulum ikinci kez çalışınca hiçbir şey değişmemeli.

        Site açıktır: bu sırada satış ya da yeni kişi girilebilir. Bu yüzden yalnız başlamadan önce var olan kayıtlar sayılır;
        o anda işlenmekte olan bir satış sayıyı artırabilir, ama hiçbir kayıt kaybolmuş olamaz."""
        an = self.sql("SELECT (now() AT TIME ZONE 'UTC')::text")
        once = self.iz(an)
        gerek(len(once[0]) == 4, 'Açık servis sayısı beklenenden farklı: ' + ', '.join(once[0]))
        self.hazirla(etiket, kapi)
        self.ac(etiket, kapi)
        sonra = self.iz(an)
        gerek(sonra[:2] == once[:2], 'Aynı kurulum ikinci kez çalışınca bir şey değişti')
        for tablo, sayi in once[2].items():
            gerek(sonra[2][tablo] >= sayi, f'Aynı kurulum ikinci kez çalışınca kayıt kayboldu: {tablo} {sayi} iken {sonra[2][tablo]}')
        yaz('  doğrulandı: ikinci çalıştırma hiçbir şeyi değiştirmiyor')

    def kur(self):
        yaz('## 1/4 Kontrol')
        commit, etiket, engel = self.bak()
        gerek(not engel, 'Kurulum başlamadı, hiçbir şey değiştirilmedi:\n- ' + '\n- '.join(engel))
        dolu = (self.dizin / 'ornek-isletme').exists()
        gerek(not dolu or not self.ayar.is_file() or self.ayarlar().get('IMAGE_TAG') == etiket,
              f'Denemede başka bir sürüm çalışıyor; hiçbir şey değiştirilmedi. Sürüm değiştirme komutu: python3 -IB {BURASI}/otomatik.py kur')
        parolalar = None if dolu else self.parolalari_al()
        yaz('Bundan sonra sorulacak bir şey yok. Bağlantı koparsa iş sürer; aynı komut kaldığı yerden devam eder.')
        kopsa_da_surdur()
        once, fark = self.komsular(), []
        try:
            yaz('## 2/4 Derleme')
            self.derle(commit)
            yaz('## 3/4 Kurulum')
            self.hazirla(etiket, KAPI)
            self.ac(etiket, KAPI)
            if parolalar:
                self.ornek_isletme(KAPI, parolalar)
            yaz('## 4/4 Son kontrol')
            self.tekrar_sina(etiket, KAPI)
            self.doluluk_sina()
            self.eski_imajlar(etiket)
        finally:
            fark = self.komsu_karsilastir(once)
        yaz(f'\nSONUÇ: DENEME KURULDU (sürüm {etiket}, yalnız bu sunucunun içinden 127.0.0.1:{KAPI}). İnternete henüz açık değil.')
        if fark:
            yaz('Yukarıdaki DİKKAT satırını da gönderin: öteki sitelerden biri bu sırada değişti.')
        yaz(f'Geri almak için: python3 -IB {BURASI}/kur.py kaldir')

    def komsu_karsilastir(self, once):
        simdi = self.komsular()
        fark = [ad for ad, k in once.items() if simdi.get(ad) != k]
        yaz('  doğrulandı: öteki kapsayıcıların kimliği ve açılış anı aynı' if not fark else 'DİKKAT: bu sırada değişen öteki kapsayıcılar: ' + ', '.join(fark))
        return fark

    # --- durum, kaldir ---
    def durum(self):
        gerek(self.ayar.is_file(), 'Deneme kurulu değil')
        a = self.ayarlar()
        for k in self.kapsayicilar(PROJE):
            yaz(f"  {k['Name'].lstrip('/')}: {k['State']['Status']} {k['State'].get('Health', {}).get('Status', '')}")
        self.dogrula(a['IMAGE_TAG'], int(a['DENEME_PORT']))
        self.yapay_zeka_bak()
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
        # Kurulum derleme sırasında bırakılmışsa yalnız imajlar, ara katmanlar ve kaynak kopyası vardır.
        imajlar = self.bizim_imajlar()
        diger = ([f'imaj: {x}' for x in imajlar] + [f'dosya: {self.dizin / ad}' for ad in DOSYALAR if (self.dizin / ad).exists()]
                 + ['derleme artıkları'] * bool(calistir('docker', 'image', 'ls', '-q', '--filter', 'dangling=true', '--filter', f'label={IZ}').strip()
                                                or list(KOK.glob('derleme-*'))))
        gerek(any(adlar for *_, adlar in kalan) or diger, 'Deneme kurulu değil; silinecek bir şey yok')
        yaz('Yarım kalmış kurulum. Silinecekler (varsa veritabanı, yedekleri ve otomatik yayın dahil):')
        for ad, _, adlar in kalan:
            for x in adlar:
                gerek(x.startswith((PROJE + '-', PROJE + '_')), f'Beklenmeyen ad: {x}. Durdum')
                yaz(f'  {ad}: {x}')
        for x in diger:
            yaz('  ' + x)
        gerek(onay(f'Onaylamak için {PROJE} yazın: ').strip() == PROJE, 'Onaylanmadı, hiçbir şey silinmedi')
        kopsa_da_surdur()
        once = self.komsular()
        try:
            for _, komut, adlar in kalan:
                if adlar:
                    calistir('docker', *komut, *adlar)
            self.son_izler()
        finally:
            self.komsu_karsilastir(once)
        yaz('KALDIRILDI. Yarım kalan denemeden bir şey kalmadı.')

    @staticmethod
    def otomatik_kaldir():
        """Zamanlayıcı kaldırılan denemeyi yeniden kurmaya çalışmasın; yedekler de denemenin verisidir."""
        birimler = [OTO_BIRIM / f'{OTO_AD}.{tur}' for tur in ('timer', 'service')]
        if any(b.exists() for b in birimler):
            systemctl('disable', '--now', OTO_AD + '.timer')
            for b in birimler:
                b.unlink(missing_ok=True)
            systemctl('daemon-reload')
        OTO_KISAYOL.unlink(missing_ok=True)
        for yer in (OTO_DURUM, OTO_YEDEK):
            shutil.rmtree(yer, ignore_errors=True)

    def son_izler(self):
        self.otomatik_kaldir()
        self.artik_temizle()
        for imaj in self.bizim_imajlar():
            calistir('docker', 'image', 'rm', imaj)
        calistir('docker', 'image', 'prune', '-f', '--filter', f'label={IZ}')
        for yol in [self.dizin / ad for ad in DOSYALAR] + list(self.dizin.glob('gecici-*')):
            yol.unlink(missing_ok=True)

    def kaldir(self, onay=input):
        if not all((self.dizin / ad).is_file() for ad in ('.env', 'docker-compose.yml', 'deneme.yml')):
            return self.kalanlari_kaldir(onay)
        yaz(f'Silinecek: {PROJE} projesinin kapsayıcıları, ağları, veritabanı ve dosya birimleri, imajları, {self.dizin} içindeki ayarlar,')
        yaz(f'  otomatik yayın zamanlayıcısı ve {OTO_YEDEK} içindeki veritabanı yedekleri.')
        yaz('Öteki kurulumlara dokunulmaz. nginx kuralları ve DNS burada kaldırılmaz.')
        gerek(onay(f'Onaylamak için {PROJE} yazın: ').strip() == PROJE, 'Onaylanmadı, hiçbir şey silinmedi')
        kopsa_da_surdur()
        once = self.komsular()
        try:
            try:
                self.dc('--profile', 'kapali', 'down', '--volumes', '--remove-orphans', sure=180)
            except Dur as hata:  # ör. ayar dosyası bozulmuş
                yaz(f'  {hata}. Kalanlar tek tek silinecek.')
                return self.kalanlari_kaldir(onay)
            self.son_izler()
        finally:
            self.komsu_karsilastir(once)
        yaz(f'KALDIRILDI. Önce nginx kurallarını kaldırmadıysanız roofpos.com adresleri 502 verir. Kaynak kopyası: {BURASI}')


def denetle(cfg, etiket, kapi):
    """Açılacak ayarların son hâli; biri beklenenden farklıysa hiçbir şey açılmaz."""
    gerek(cfg['name'] == PROJE, 'Proje adı farklı')
    s = cfg['services']
    # `cikis` sonradan geldi: önceki sürümün ayarına dönülürken yoktur.
    gerek(set(s) - {'cikis'} == {'postgres', 'migrate', 'api', 'web'}, 'Beklenmeyen servis')
    aglar = {'web': {'ic', 'disari'}, 'cikis': {'ic', 'cikis'}}
    for ad in IMAJLAR:
        gerek(s[ad]['image'] == f'{PROJE}-{ad}:{etiket}' and not s[ad].get('build'), 'İmaj farklı: ' + ad)
    for ad, sinir in BELLEK_MB.items():
        if ad not in s:
            continue
        gerek(int(s[ad].get('mem_limit', 0)) == int(s[ad].get('memswap_limit', 0)) == sinir * 2**20, 'Bellek sınırı farklı: ' + ad)
        gerek(set(s[ad]['networks']) == aglar.get(ad, {'ic'}), 'Ağ farklı: ' + ad)
        gerek(not s[ad].get('network_mode') and not s[ad].get('privileged'), 'Yetki farklı: ' + ad)
        for b in s[ad].get('volumes', []):
            gerek(b['type'] == 'volume' or (ad == 'web' and b['target'] == '/etc/caddy/deneme.Caddyfile'), 'Beklenmeyen klasör: ' + ad)
    gerek(cfg['networks']['ic'].get('internal') is True, 'İç ağ dışarıya açık')
    if 'cikis' in s:
        c = s['cikis']
        gerek(c['image'] == YAPI_IMAJ and not c.get('build') and not c.get('environment') and not c.get('volumes'), 'Çıkış kapısı farklı')
        gerek(c.get('read_only') is True and c.get('cap_drop') == ['ALL'] and c.get('user') == 'node', 'Çıkış kapısının yetkisi farklı')
        gerek(set((c['networks']['ic'] or {}).get('aliases') or ()) == set(YAPAY_ZEKA), 'Çıkış kapısının adresleri farklı')
    for tur in ('volumes', 'networks'):
        gerek(all(v.get('name', '').startswith(PROJE + '_') and not v.get('external') for v in cfg[tur].values()), 'Ortak birim ya da ağ')
    gerek(not any(s[ad].get('ports') for ad in s if ad != 'web'), 'Beklenmeyen açık kapı')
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
        # Uçbirimin dil ayarı ş, ğ, ı gibi harfleri bozabilir; o zaman tarayıcıdan aynı parolayla girilemez.
        if not p.isascii() or not p.isprintable() or p != p.strip():
            yaz('  Yalnız İngilizce harf, rakam ve işaret kullanın (ş, ğ, ı, ö, ü, ç olmasın); başında ya da sonunda boşluk olmasın.')
        elif not 12 <= len(p) <= 200 or len(set(p)) < 5 or ORNEK_PAROLA.lower() in p.lower():
            yaz('  En az 12 karakter olmalı, tek karakterin tekrarı ya da belgelerdeki örnek parola olamaz.')
        elif getpass.getpass(f'{kim} parolası (tekrar): ') != p:
            yaz('  İki giriş aynı değil.')
        else:
            return p
    raise Dur('Parola belirlenmedi. Kurulum duruyor; aynı komutla sürer')


def icindeki(kok, ad):
    """İndirilen kaynaktaki yol. Depodaki bir simgesel bağlantı root'a sunucunun başka bir dosyasını yazdıramasın."""
    gerek((kok / ad).resolve() == kok.resolve() / ad, 'Kaynaktaki yol dışarıyı gösteriyor: ' + ad)
    return kok / ad


def dockerfile(ad, metin):
    """İncelenen commit'in Dockerfile'ı; yalnız derlemeye özel dört değişiklikle.

    İz etiketi ve düşük öncelikli kabuk eklenir, sağlık kontrolü olağan kabuğa döner, API düşük
    bellekle derlenir (derle.js), web'e bellek sınırı verilir. Beklenen satır yoksa durulur."""
    gerek('SHELL' not in metin and '<<' not in metin, 'Dockerfile beklenenden farklı: ' + ad)
    metin = re.sub(r'(?m)^FROM (\S+).*$', lambda m: m[0] + '\nLABEL ' + IZ + '\n' + ('' if m[1].startswith('caddy:') else KABUK).rstrip('\n'), metin)
    eski, yeni = {
        'api': ('NODE_OPTIONS=--max-old-space-size=8192 npm run build -w apps/api', 'cd apps/api && node --max-old-space-size=1024 deneme-derle.js && rm deneme-derle.js'),
        'web': ('RUN npm run build -w apps/web', f'RUN NODE_OPTIONS=--max-old-space-size={WEB_YIGIN_MB} npm run build -w apps/web'),
    }[ad]
    gerek(metin.count(eski) == 1, 'Dockerfile beklenenden farklı: ' + ad)
    metin = metin.replace(eski, yeni)
    if ad == 'api':
        gerek(len(re.findall(r'(?m)^HEALTHCHECK ', metin)) == 1, 'Dockerfile beklenenden farklı: ' + ad)
        metin = re.sub(r'(?m)^HEALTHCHECK ', OLAGAN_KABUK + 'HEALTHCHECK ', metin)
    return metin


def kes(*_):
    # Dur değil: yolda Dur yakalayan yerler bunu sıradan bir hata sanıp işi sürdürmemeli.
    raise KeyboardInterrupt


def kopsa_da_surdur():
    """Bağlantı kopunca yarıda kalmasın; iletiler kur.log'da da durur."""
    global GUNLUK
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    GUNLUK = KOK / 'kur.log'
    GUNLUK.unlink(missing_ok=True)


def kilitle(kilit, durdurabilir, onay=input):
    """Aynı anda tek işlem. `kaldir` süren işlemi, onay alarak, kendisi durdurur: bağlantısı kopmuş bir
    kurulumu durdurmanın başka yolu yoktur."""
    def al():
        try:
            fcntl.flock(kilit, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return False
        kilit.seek(0)
        kilit.truncate()
        kilit.write(str(os.getpid()))
        kilit.flush()
        return True
    if al():
        return
    kilit.seek(0)
    pid = kilit.read().strip()
    son = (KOK / 'kur.log').read_text().splitlines()[-5:] if (KOK / 'kur.log').is_file() else []
    gerek(durdurabilir, 'Bir deneme işlemi zaten sürüyor, bitmesini bekleyin. Durdurup silmek için: kur.py kaldir. Son satırları:\n' + '\n'.join(son))
    yaz('Bir deneme işlemi şu an sürüyor. Son satırları:\n' + '\n'.join(son))
    gerek(onay('Durdurmak için durdur yazın: ').strip() == 'durdur', 'Onaylanmadı, hiçbir şey değişmedi')
    if al():  # bu arada kendisi bitmiş
        return
    try:
        gerek(pid.isdigit() and re.search(rb'(kur|otomatik)\.py', Path(f'/proc/{pid}/cmdline').read_bytes()), 'Süren işlem bulunamadı. Birkaç dakika sonra yineleyin')
        os.kill(int(pid), signal.SIGTERM)
    except OSError:
        pass  # tam o anda bitmiş
    yaz('Durduruluyor, birkaç dakika sürebilir…')
    son = time.monotonic() + 300
    while not al():
        gerek(time.monotonic() < son, 'Süren işlem 5 dakikada durmadı. Bu çıktıyı gönderin')
        time.sleep(1)


def main(argv):
    if len(argv) != 1 or argv[0] not in ('kontrol', 'kur', 'durum', 'ornek-yenile', 'kaldir'):
        print(__doc__)
        return 2
    sys.stdout.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)  # sunucunun dil ayarı ne olursa olsun
    os.umask(0o077)
    k = Kurulum()
    signal.signal(signal.SIGTERM, kes)
    try:
        gerek(os.geteuid() == 0, 'root yetkisi gerekli (sudo)')
        yazar = argv[0] in ('kur', 'ornek-yenile', 'kaldir')
        with open(KILIT if yazar else os.devnull, 'a+') as kilit:
            if yazar:
                kilitle(kilit, durdurabilir=argv[0] == 'kaldir')
                gerek(argv[0] == 'kaldir' or not (OTO_DURUM / 'gecis.json').exists(),
                      f'Otomatik yayının yarım kalan geçişi var; önce o bitmeli. Bakmak için: python3 -IB {BURASI}/otomatik.py durum')
            return getattr(k, argv[0].replace('-', '_'))() or 0
    except Dur as hata:
        yaz(f'\nDURDUM: {hata}')
        return 1
    except OSError as hata:  # ör. dolu disk
        yaz(f'\nDURDUM: {hata.strerror or type(hata).__name__}: {hata.filename or "?"}')
        return 1
    except (KeyboardInterrupt, EOFError):
        yaz('\nDURDUM: işlem yarıda kesildi. Aynı komutla sürdürülebilir.')
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
