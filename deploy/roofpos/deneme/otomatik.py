#!/usr/bin/env python3
"""roofpos.com denemesinin otomatik yayını. Yalnız roofpos-deneme projesini değiştirir.

  python3 -IB otomatik.py kur             denemeyi bu sürüme geçirir ve otomatik yayını açar; soru sormaz
  python3 -IB otomatik.py yokla           zamanlayıcının çalıştırdığı: yayın dalı ilerlediyse yeni sürüme geçer
  python3 -IB otomatik.py durum           yalnız bakar: kurulu sürüm, son yayın, yedekler
  python3 -IB otomatik.py yeniden-dene    başarısız sürümü bir daha denetir
  python3 -IB otomatik.py geri-al         bir önceki sürüme döner (onay sorar)

Sunucu GitHub'a yalnız sorar; dışarıdan bağlantı ve anahtar yoktur. Root olarak yalnız `kur` ile onaylanmış kopyadaki
dosyalar çalışır (/root/roofpos-kur/<commit>); indirilen yeni kod yalnız kapsayıcı içinde derlenir ve çalışır.
Bu kopyadaki dağıtım dosyaları (BAGIMLI) yeni sürümde değişmişse geçiş yapılmaz, sahibin onayı beklenir.
Veritabanı kuralları README.md içindedir ("Otomatik yayın").
"""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess as sp
import sys
import tarfile
import tempfile
import time
import traceback

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I bu klasörü yola koymaz; klasör yalnız root'undur
import kur  # noqa: E402
from kur import Dur, gerek, yaz  # noqa: E402

DEPO = 'https://github.com/onuryigt/isletmekontrol.git'
YAYIN = 'refs/heads/release/roofpos'
SINAMA = 'refs/heads/test/pos'
YEREL = {YAYIN: 'refs/roofpos/yayin', SINAMA: 'refs/roofpos/sinama'}
BENIM = 'deploy/roofpos/deneme/'
# Biri değişmişse onaylı kopya yeni sürümü doğru kuramaz ya da denetleyemez.
BAGIMLI = ('.dockerignore', 'deploy/docker-compose.yml', 'deploy/Caddyfile', 'deploy/api.Dockerfile', 'deploy/web.Dockerfile',
           *(BENIM + ad for ad in ('kur.py', 'otomatik.py', 'compose.yml', 'web.Caddyfile', 'derle.js', '.env.example')))
GECISLER = 'apps/api/prisma/migrations'
UYUMLU_LISTE = BENIM + 'uyumlu-gecisler.txt'
AYARLAR = ('.env', 'docker-compose.yml', 'deneme.yml', 'web.Caddyfile')
YEDEK_SAYISI = 5
DENEME_SAYISI = 3
DENEME_ARASI = 1800
BOS_MB = kur.BELLEK_MB['migrate'] + kur.YAPI_DUR_MB
SISTEM = Path('/run/systemd/system')
# migrate kapsayıcısında çalışır. PROVA_DB verilirse canlı veritabanına değil kopyasına bağlanır.
GOC = '''set -e
PATH="$PWD/node_modules/.bin:/app/node_modules/.bin:$PATH"
if [ -n "$PROVA_DB" ]; then export DATABASE_URL="${DATABASE_URL%/*}/$PROVA_DB"; else node scripts/ensure-app-role.js; fi
for g in $GERI_SAY; do prisma migrate resolve --rolled-back "$g"; done
for g in $OLMUS_SAY; do prisma migrate resolve --applied "$g"; done
npm run db:migrate'''
IZINLER = 'node scripts/ensure-app-role.js && node scripts/apply-app-role.js'


class Bekle(Dur):
    """Sürümün suçu olmayan geçici engel; sonraki bakışta yeniden denenir."""


class Kalici(Dur):
    """Bu sürüm yeniden denenmez."""


class Elle(Dur):
    """Kendiliğinden ilerlemek veri kaybettirebilir."""


# --- SQL: eski uygulama yeni şemada çalışabilir mi? ---
def ifadeler(sql):
    """Açıklamaları atılmış, metin sabitleri ve $$ gövdeleri boşaltılmış ifadeler."""
    parca = re.compile(r"--[^\n]*|/\*.*?\*/|(\$\w*\$).*?\1|'(?:[^']|'')*'|\"(?:[^\"]|\"\")*\"|;|[^-/$'\";]+|.", re.S)
    simdi, hepsi = [], []
    for m in parca.finditer(sql):
        x = m[0]
        if x == ';':
            hepsi.append(''.join(simdi))
            simdi = []
        elif x.startswith(('--', '/*')):
            simdi.append(' ')
        elif m[1]:
            simdi.append(" '' ")
        elif x.startswith("'"):
            simdi.append("''")
        else:
            simdi.append(x.strip('"') if x.startswith('"') else x)
    hepsi.append(''.join(simdi))
    return [t for t in (' '.join(x.split()).lower() for x in hepsi) if t]


def virgullerden(metin):
    derin, son, parcalar = 0, 0, []
    for i, c in enumerate(metin):
        derin += (c == '(') - (c == ')')
        if c == ',' and not derin:
            parcalar.append(metin[son:i].strip())
            son = i + 1
    return [*parcalar, metin[son:].strip()]


def yalniz_ekler(sql):
    """Eski uygulamanın bildiği hiçbir şeyi değiştirmeyen geçiş mi? Emin olunamayan her şey hayır sayılır."""
    yeni = set()

    def guvenli(s):
        s = s.replace('public.', '')
        if s.startswith('create table if not exists '):
            return True  # tablo zaten varsa yeni değildir; ardından gelen değişiklikler ayrıca denetlenir
        if m := re.match(r'create table ([\w.]+)', s):
            yeni.add(m[1])
            return True
        if m := re.match(r'create (unique )?index (?:if not exists )?[\w.]+ on (?:only )?([\w.]+)', s):
            return not m[1] or m[2] in yeni
        if m := re.match(r'alter table (?:if exists )?(?:only )?([\w.]+) (.*)', s):
            return m[1] in yeni or all(
                re.match(r'add column ', a) and not re.search(r'\b(unique|primary key|references|check|generated|constraint)\b', a)
                and ('not null' not in a or ' default ' in a) for a in virgullerden(m[2]))
        if m := re.match(r'(?:insert into|create (?:policy|trigger) .*? on) ([\w.]+)', s):
            return m[1] in yeni
        return bool(re.match(r'(create (type|function|sequence)|grant|comment on) ', s))
    return all([guvenli(s) for s in ifadeler(sql)])


def kendi_islemi_var(sql):
    """Yarıda kesilince bütünüyle geri alınmayabilecek geçiş: kendi BEGIN/COMMIT'i ya da işlem dışı komutu var."""
    return any(re.match(r'(begin|start transaction|commit|end|rollback|vacuum)\b', s) or 'concurrently' in s for s in ifadeler(sql))


def uyumlu_liste(metin):
    """`<geçiş adı> <migration.sql sha256>` satırları; # açıklamadır."""
    return dict(s.split('#')[0].split() for s in metin.splitlines() if s.split('#')[0].strip())


# --- dosyalar ---
def oku(yol):
    try:
        return json.loads(yol.read_text())
    except FileNotFoundError:
        return {}


def sakla(yol, veri):
    """Elektrik kesilse bile dosya ya eski ya yeni hâliyledir."""
    metin = veri if isinstance(veri, str) else json.dumps(veri, ensure_ascii=False, indent=1)
    with tempfile.NamedTemporaryFile('w', prefix='gecici-', dir=yol.parent, delete=False) as f:
        f.write(metin)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, yol)
    klasor = os.open(yol.parent, os.O_RDONLY)
    try:
        os.fsync(klasor)
    finally:
        os.close(klasor)


def zaman(sn=None):
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(sn))


def ozet(yol):
    h = hashlib.sha256()
    with open(yol, 'rb') as f:
        while parca := f.read(2**20):
            h.update(parca)
    return h.hexdigest()


def kisa(commit):
    return (commit or '?')[:12]


class Otomatik:
    def __init__(self):
        self.k = kur.Kurulum()
        self.durum_dosyasi = kur.OTO_DURUM / 'durum.json'
        self.gecis_dosyasi = kur.OTO_DURUM / 'gecis.json'
        self.bakis_dosyasi = kur.OTO_DURUM / 'bakis.json'
        self.pin = kur.KAYNAK.name
        self.sahip = False    # komutu sahip mi çalıştırdı, zamanlayıcı mı
        self.basladi = False  # ağır işe geçildi mi
        self.surum_tamam = ''  # istenen sürüm sağlam çalışıyor; geriye yalnız zamanlayıcı kaldı

    # --- kayıtlar ---
    @property
    def durum(self):
        return oku(self.durum_dosyasi)

    def durum_yaz(self, **degisen):
        kur.OTO_DURUM.mkdir(mode=0o700, parents=True, exist_ok=True)
        sakla(self.durum_dosyasi, {**self.durum, **degisen})

    def bakis(self, kod, ileti, uc=None):
        kur.OTO_DURUM.mkdir(mode=0o700, parents=True, exist_ok=True)
        sakla(self.bakis_dosyasi, {'zaman': time.time(), 'kod': kod, 'ileti': ileti, 'uc': uc or oku(self.bakis_dosyasi).get('uc')})
        yaz(f'{kod}: {ileti}')

    def gecmis(self, ileti):
        kur.OTO_DURUM.mkdir(mode=0o700, parents=True, exist_ok=True)
        yol = kur.OTO_DURUM / 'gecmis.log'
        satirlar = yol.read_text().splitlines()[-199:] if yol.exists() else []
        sakla(yol, '\n'.join([*satirlar, f'{zaman()} {ileti}']) + '\n')

    # --- git ---
    def git(self, *komut, sure=120):
        return self.k.git(*komut, sure=sure, ek={'GIT_TERMINAL_PROMPT': '0'}).strip()

    def uclar(self):
        try:
            return {ad: c for c, ad in (s.split() for s in self.git('ls-remote', DEPO, YAYIN, SINAMA).splitlines())}
        except Dur as hata:
            raise Bekle(f'GitHub okunamadı ({hata})') from None

    def indir(self, uclar):
        """İki dalın bütün geçmişi: ileri yönde mi, test dalında mı soruları kısa geçmişle yanıtlanamaz."""
        kisa_gecmis = self.git('rev-parse', '--is-shallow-repository') == 'true'
        try:
            self.git('-c', 'gc.autoDetach=false', 'fetch', '-q', '--no-tags', *(['--unshallow'] if kisa_gecmis else []), DEPO,
                     *(f'+{ad}:{YEREL[ad]}' for ad in YEREL if ad in uclar), sure=1800)
        except Dur as hata:
            raise Bekle(f'GitHub\'dan indirilemedi ({hata})') from None

    def atasi(self, eski, yeni):
        kod = sp.run(['git', '-C', kur.KOK / 'depo.git', 'merge-base', '--is-ancestor', eski, yeni],
                     stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL, env=kur.ortam()).returncode
        gerek(kod in (0, 1), f'Sürüm geçmişi okunamadı: {kisa(eski)}, {kisa(yeni)}')
        return kod == 0

    def kurulu(self):
        """Çalışan sürümün tam kimliği."""
        gerek(self.k.ayar.is_file(), 'Deneme kurulu değil')
        etiket = self.k.ayarlar().get('IMAGE_TAG', '')
        gerek(re.fullmatch('[0-9a-f]{12}', etiket), 'Kurulu sürümün etiketi okunamadı')
        bilinen = self.durum.get('kurulu', '')
        return bilinen if bilinen.startswith(etiket) else self.git('rev-parse', '--verify', etiket + '^{commit}')

    def degisen_dosyalar(self, commit):
        """Onaylı kopyaya göre değişmiş dağıtım dosyaları."""
        def listele(c):
            return {s.split('\t', 1)[1]: s.split('\t', 1)[0] for s in self.git('ls-tree', c, '--', *BAGIMLI).splitlines()}
        onayli, yeni = listele(self.pin), listele(commit)
        return [ad for ad in BAGIMLI if onayli.get(ad) != yeni.get(ad)]

    @staticmethod
    def onay_komutu(commit):
        return (f'(S={commit}; D=/root/roofpos-kur; umask 077; mkdir -p $D/$S && {{ [ -d $D/depo.git ] || git init -q --bare $D/depo.git; }} && '
                f'GIT_TERMINAL_PROMPT=0 git -C $D/depo.git fetch -q --depth 1 {DEPO} $S && git -C $D/depo.git archive -o $D/$S.tar $S deploy && '
                'tar -xf $D/$S.tar -C $D/$S && rm $D/$S.tar && exec python3 -IB $D/$S/deploy/roofpos/deneme/otomatik.py kur; '
                "echo 'SONUÇ: BAŞLAMADI. Sürüm GitHub'\\''dan indirilemedi, siteye dokunulmadı. Aynı komutu yineleyin.')")

    # --- karar ---
    def karar(self):
        """(kod, ileti, uç, kurulacak sürüm ya da None). Siteyi değiştirmez."""
        eski, uclar = self.kurulu(), self.uclar()
        uc, d = uclar.get(YAYIN), self.durum
        if not uc:
            return 'BEKLİYOR', 'Yayın dalı (release/roofpos) henüz açılmadı', None, None
        gerek(re.fullmatch('[0-9a-f]{40}', uc), 'Yayın dalının kimliği okunamadı')
        if uc == eski:
            return 'GÜNCEL', f'Yayındaki son sürüm kurulu ({kisa(uc)})', uc, None
        b = d.get('basarisiz') or {}
        if b.get('commit') == uc:
            if b['kalici']:
                return 'DURDU', (f"{kisa(uc)} sürümü kurulamadı, yeniden denenmeyecek. Site {kisa(eski)} sürümünde. Neden: {b['neden']}\n"
                                 'Yeni sürüm gelince kendisi dener; aynı sürümü denetmek için: roofpos-otomatik yeniden-dene'), uc, None
            if time.time() < b['sonra']:
                return 'BEKLİYOR', f"{kisa(uc)} sürümü {b['sayi']}. denemede kurulamadı, {zaman(b['sonra'])} sonrasında yeniden denenecek. Neden: {b['neden']}", uc, None
        self.indir(uclar)
        neden = self.uygunsuz(uc, eski)
        if neden:
            return 'DURDU', neden, uc, None
        if self.atasi(uc, eski):
            return 'GÜNCEL', f'Kurulu sürüm ({kisa(eski)}) yayın dalından ({kisa(uc)}) daha yeni', uc, None
        if d.get('son_uc') and not self.atasi(d['son_uc'], uc):
            return 'DURDU', f"Yayın dalı ileri yönde ilerlemedi ({kisa(d['son_uc'])} yerine {kisa(uc)}). Site değişmedi", uc, None
        degisen = self.degisen_dosyalar(uc)
        if degisen:
            return 'ONAY BEKLİYOR', (f"{kisa(uc)} sürümünde dağıtım dosyaları değişti: {', '.join(degisen)}. Site {kisa(eski)} sürümünde çalışmayı sürdürüyor.\n"
                                     'İncelendikten sonra root olarak tek komutla onaylanır:\n' + self.onay_komutu(uc)), uc, None
        return 'YENİ SÜRÜM', f'{kisa(eski)} yerine {kisa(uc)} kurulacak', uc, uc

    def uygunsuz(self, yeni, eski):
        if not self.atasi(yeni, YEREL[SINAMA]):
            return f'{kisa(yeni)} test dalında (test/pos) yok. Site değişmedi'
        if not self.atasi(eski, yeni) and not self.atasi(yeni, eski):
            return f'{kisa(yeni)}, kurulu sürümün ({kisa(eski)}) devamı değil. Site değişmedi'

    # --- veritabanı ---
    def psql(self, sorgu, db=None):
        a = self.k.ayarlar()
        return self.k.dc('exec', '-T', 'postgres', 'psql', '-U', a['POSTGRES_USER'], '-d', db or a['POSTGRES_DB'],
                         '-AtX', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sorgu, sure=600).strip()

    def adlar(self):
        """Asıl veritabanı ve yanında geçici olarak açılanlar."""
        ad = self.k.ayarlar()['POSTGRES_DB']
        gerek(re.fullmatch('[a-z][a-z0-9_]{0,50}', ad), 'Beklenmeyen veritabanı adı')
        return ad, ad + '_prova', ad + '_geri', ad + '_bozuk'

    def db_var(self, ad):
        return self.psql(f"SELECT 1 FROM pg_database WHERE datname = '{ad}'", 'postgres') == '1'

    def db_sil(self, *adlar):
        gerek(self.adlar()[0] not in adlar, 'Asıl veritabanı silinmez')
        for ad in adlar:
            self.psql(f'DROP DATABASE IF EXISTS "{ad}" WITH (FORCE)', 'postgres')

    def akit(self, *komut, girdi=None, cikti=None, sure=3600):
        """Büyük dosyayı belleğe almadan docker'a verir ya da ondan alır."""
        with open(girdi or os.devnull, 'rb') as g, open(cikti or os.devnull, 'wb') as c:
            try:
                sp.run([str(x) for x in self.k.dc_komutu(*komut)], stdin=g, stdout=c, stderr=sp.DEVNULL, env=kur.ortam(),
                       timeout=sure, check=True, start_new_session=True)
                if cikti:
                    os.fsync(c.fileno())
            except (sp.SubprocessError, OSError) as hata:
                raise Dur(f"{komut[3]} başarısız ({getattr(hata, 'returncode', type(hata).__name__)})") from None

    def pg(self, komut, *secenek, db=None):
        a = self.k.ayarlar()
        return ('exec', '-T', 'postgres', komut, '-U', a['POSTGRES_USER'], '-w', *(['-d', db] if db else []), *secenek)

    def yedek_yeri(self):
        """Yedek, iki geçici kopya ve öteki sitelere kalması gereken pay sığıyor mu?"""
        mb = int(self.psql('SELECT pg_database_size(current_database())')) // 2**20 + 1
        ust = next(y for y in (kur.OTO_YEDEK, *kur.OTO_YEDEK.parents) if y.exists())
        bos, gerekli = min(self.k.bos_disk(), shutil.disk_usage(ust).free // 2**20), kur.YAPI_DUR_DISK_MB + 3 * mb
        if bos < gerekli:
            raise Bekle(f'Yedek için boş disk yetersiz: {bos} MB, en az {gerekli} MB gerekli')

    def yedek_al(self, commit):
        """Veritabanının tamamı, tek dosyada. Baştan sona okunabildiği görülmeden adı konmaz."""
        self.yedek_yeri()
        kur.OTO_YEDEK.mkdir(mode=0o700, parents=True, exist_ok=True)
        kur.OTO_YEDEK.chmod(0o700)
        for yarim in kur.OTO_YEDEK.glob('*.yarim'):
            yarim.unlink()
        ad = self.k.ayarlar()['POSTGRES_DB']
        hedef = kur.OTO_YEDEK / f"{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}-{kisa(commit)}.dump"
        yarim = hedef.with_suffix('.yarim')
        try:
            self.akit(*self.pg('pg_dump', '-Fc', db=ad), cikti=yarim)
            self.akit('exec', '-T', 'postgres', 'pg_restore', '-f', '/dev/null', girdi=yarim)
            sakla(hedef.with_suffix('.sha256'), f'{ozet(yarim)}  {hedef.name}\n')
            os.replace(yarim, hedef)
        finally:
            yarim.unlink(missing_ok=True)  # dolan diskte yer tutmasın: dönüş de diske yazar
        self.eski_yedekler((self.durum.get('onceki') or {}).get('yedek'), oku(self.gecis_dosyasi).get('yedek'))
        yaz(f'  yedek alındı ve okundu: {hedef} ({hedef.stat().st_size // 1024} KB)')
        return hedef.name

    def yedek_yolu(self, ad):
        yol = kur.OTO_YEDEK / Path(ad).name
        gerek(yol.is_file() and yol.with_suffix('.sha256').read_text().split()[0] == ozet(yol), f'Yedek bulunamadı ya da bozulmuş: {yol}')
        return yol

    def eski_yedekler(self, *sakla_adlar):
        for eski in sorted(kur.OTO_YEDEK.glob('*.dump'))[:-YEDEK_SAYISI]:
            if eski.name not in sakla_adlar:
                eski.with_suffix('.sha256').unlink(missing_ok=True)
                eski.unlink()

    def db_ac(self, ad, yol):
        """Yedeği yeni bir veritabanına yükler."""
        self.db_sil(ad)
        self.psql(f'CREATE DATABASE "{ad}" TEMPLATE template0', 'postgres')
        self.akit(*self.pg('pg_restore', '--exit-on-error', db=ad), girdi=yol)
        self.psql('ANALYZE', ad)

    def geri_yukle(self, g):
        """Yedeği asıl veritabanının yerine koyar. Kapı kapalıyken çağrılır; kesilirse baştan ya da kaldığı yerden sürer."""
        ad, _, geri, bozuk = self.adlar()
        if g.get('geri') == 'bitti':
            return
        if not self.db_var(bozuk):
            yaz(f"  veritabanı yedekten geri yükleniyor: {g['yedek']}")
            self.db_ac(geri, self.yedek_yolu(g['yedek']))
            for kalan in (4, 3, 2, 1, 0):
                self.oturum_kes(hepsi=True)
                try:  # iki ad tek işlemde değişir: arada veritabanısız bir an yoktur
                    self.psql(f'ALTER DATABASE "{ad}" RENAME TO "{bozuk}"; ALTER DATABASE "{geri}" RENAME TO "{ad}"', 'postgres')
                    break
                except Dur:
                    if not kalan:
                        raise
                    time.sleep(2)
        self.gecis_yaz(g, geri='bitti')

    def oturum_kes(self, hepsi=False):
        """Kesilen geçişin veritabanında süren işi. Kesilmezse arkada bitip şemayı sonradan değiştirebilir."""
        kim = '' if hepsi else ' AND usename = current_user'
        self.psql(f"SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '{self.adlar()[0]}' AND pid <> pg_backend_pid(){kim}", 'postgres')

    # --- geçişler ---
    def gecis_dosyalari(self, commit):
        with tempfile.TemporaryDirectory(prefix='gecis-', dir=kur.OTO_DURUM) as t:
            arsiv = Path(t) / 'a.tar'
            self.git('archive', '-o', arsiv, commit, GECISLER)
            with tarfile.open(arsiv) as a:
                return {Path(m.name).parent.name: a.extractfile(m).read() for m in a if m.isfile() and Path(m.name).name == 'migration.sql'}

    def gecis_plani(self, yeni):
        """Bekleyen geçişler, eski uygulamayla uyumları ve yarım kalmış olanlar."""
        dosyalar = self.gecis_dosyalari(yeni)
        olmus, yarim = {}, {}
        for satir in self.psql("SELECT migration_name, checksum, finished_at IS NOT NULL, coalesce(logs, '') <> '' FROM _prisma_migrations "
                               'WHERE rolled_back_at IS NULL ORDER BY started_at').splitlines():
            ad, saglama, bitti, hata_yazili = satir.split('\t')
            (olmus if bitti == 't' else yarim)[ad] = saglama if bitti == 't' else hata_yazili == 't'
        for ad, saglama in olmus.items():
            if ad not in dosyalar:
                raise Kalici(f'Veritabanına uygulanmış {ad} geçişi {kisa(yeni)} sürümünde yok')
            if hashlib.sha256(dosyalar[ad]).hexdigest() != saglama:
                raise Kalici(f'Veritabanına uygulanmış {ad} geçişinin dosyası {kisa(yeni)} sürümünde değişmiş')
        bekleyen = {ad: dosyalar[ad].decode() for ad in sorted(set(dosyalar) - set(olmus))}
        incelenmis = self.incelenmis(yeni)
        uyumsuz = [ad for ad, sql in bekleyen.items()
                   if not yalniz_ekler(sql) and incelenmis.get(ad) != hashlib.sha256(dosyalar[ad]).hexdigest()]
        return {'bekleyen': bekleyen, 'uyumsuz': uyumsuz, 'yarim': yarim}

    def incelenmis(self, commit):
        """Kuralın tek başına anlayamadığı ama elle incelenip eski uygulamayla uyumlu bulunan geçişler."""
        if not self.git('ls-tree', commit, '--', UYUMLU_LISTE):
            return {}
        return uyumlu_liste(self.git('show', f'{commit}:{UYUMLU_LISTE}'))

    def goc(self, yeni, coz, prova=None):
        """Geçişleri çalıştırır. Hata çıktısı veri içerebilir; yalnız root'un okuduğu dosyaya gider."""
        ek = {'PROVA_DB': prova or '', 'GERI_SAY': ' '.join(a for a, s in coz.items() if s == 'geri'),
              'OLMUS_SAY': ' '.join(a for a, s in coz.items() if s == 'olmus')}
        secenek = [x for ad, deger in ek.items() for x in ('-e', f'{ad}={deger}')]
        try:
            self.k.dc('run', '--rm', '--no-deps', '-T', *secenek, 'migrate', 'sh', '-c', GOC, sure=1800,
                      ek={'IMAGE_TAG': kisa(yeni)}, gunluk=kur.OTO_DURUM / 'gecis-hatasi.log')
        finally:
            self.k.yarim_isi_durdur()

    def prova(self, yedek, yeni, plan):
        """Yedeği ayrı bir veritabanına açar, geçişleri önce orada dener. Dönen değer yarım geçişlerin nasıl çözüleceğidir."""
        prova = self.adlar()[1]
        bos = kur.bellek()['MemAvailable']
        if bos < BOS_MB:
            raise Bekle(f'Geçiş provası için boş bellek yetersiz: {bos} MB, en az {BOS_MB} MB gerekli')
        coz = {}
        for ad, hata_yazili in plan['yarim'].items():
            sql = plan['bekleyen'].get(ad)
            if sql is None or (hata_yazili and not kendi_islemi_var(sql)):
                # Prisma dosyayı tek işlem olarak çalıştırır; hata yazdıysa veritabanı hepsini geri almıştır.
                coz[ad] = 'geri'
            elif yalniz_ekler(sql) and not kendi_islemi_var(sql):
                coz[ad] = None  # kesilmiş: geri mi alındı, tam o anda bitmiş mi, kopyada denenerek anlaşılır
            else:
                raise Elle(f'{ad} geçişi yarıda kesilmiş ve sonucu dosyasından anlaşılamıyor. Site eski sürümde çalışıyor; elle bakılmalı')
        adaylar = [{ad: s or son for ad, s in coz.items()} for son in (('geri', 'olmus') if None in coz.values() else ('geri',))]
        say = "SELECT count(*) FROM pg_class WHERE relkind IN ('r', 'i', 'v') AND relnamespace = 'public'::regnamespace"
        try:
            for sira, aday in enumerate(adaylar):
                self.db_ac(prova, self.yedek_yolu(yedek))
                dolu = 'SELECT count(*) > 0 FROM accounts'
                gerek(self.psql(say, prova) == self.psql(say) and (self.psql(dolu, prova) == 't' or self.psql(dolu) == 'f'),
                      'Yedek geri yüklenince eksik çıktı')
                if not plan['bekleyen']:
                    break
                try:
                    self.goc(yeni, aday, prova)
                    break
                except Dur as hata:
                    if sira == len(adaylar) - 1:
                        raise Kalici(f'Veritabanı geçişi kopyada başarısız oldu, siteye dokunulmadı ({hata})') from None
            self.api_provasi(yeni, prova)
        finally:
            with contextlib.suppress(Dur):
                self.db_sil(prova)
        yaz('  yedek ayrı bir veritabanına geri yüklendi' + (f", {len(plan['bekleyen'])} geçiş orada denendi" if plan['bekleyen'] else '') + '; yeni API kopyada açıldı')
        return aday

    def api_provasi(self, yeni, prova):
        """Yeni API'yi kopyaya bağlayıp dışarıya kapalı açar: hiç açılamayan sürüm için site kapatılmamış olur.
        Zamanlayıcıları kapalıdır ve dosyaları geçicidir; asıl veritabanına ve yüklenen dosyalara dokunamaz."""
        ad = kur.PROJE + '-api-prova'
        self.k.yarim_isi_durdur()
        with tempfile.TemporaryDirectory(prefix='deneme-ayar-', dir=kur.OTO_DURUM) as t:
            aday = kur.Kurulum(t)
            shutil.copyfile(self.k.ayar, aday.ayar)
            aday.hazirla(kisa(yeni), kur.KAPI)
            ortam = json.loads(aday.dc('config', '--format', 'json'))['services']['api']['environment']
            ek = {a: '0' for a in ortam if a.endswith(('_INTERVAL_MINUTES', '_TICK_MS'))}
            ek.update(APP_DATABASE_URL=ortam['APP_DATABASE_URL'].rsplit('/', 1)[0] + '/' + prova, UPLOAD_DIR='/tmp/prova')
            try:
                # Parola komut satırında görünmesin diye değer ortamdan verilir, compose adı görünce oradan alır.
                aday.dc('run', '-d', '--no-deps', '--name', ad, *(x for a in ek for x in ('-e', a)), 'api', sure=180, ek=ek)
                self.api_bekle(kisa(yeni), ad)
            finally:
                self.k.yarim_isi_durdur()

    # --- açma, kapama ---
    def durdur(self):
        self.k.dc('stop', '-t', '30', 'web', 'api')

    def ac_api(self, etiket):
        cfg = json.loads(self.k.dc('config', '--format', 'json'))
        kur.denetle(cfg, etiket, kur.KAPI)
        for k in self.k.kapsayicilar(kur.PROJE):  # bozuk kalan API yeni açılışı düşürmesin
            if k['Config']['Labels'].get('com.docker.compose.service') == 'api' and k['State'].get('Health', {}).get('Status') != 'healthy':
                kur.calistir('docker', 'rm', '-f', k['Id'])
        self.k.dc('up', '-d', '--no-build', '--pull', 'never', '--no-deps', 'api', *({'cikis'} & set(cfg['services'])), sure=180)
        self.api_bekle(etiket, self.k.dc('ps', '-a', '-q', 'api').strip())

    @staticmethod
    def hazir_mi(kutu):
        with contextlib.suppress(Dur):
            kur.calistir('docker', 'exec', kutu, 'node', '-e', "fetch('http://127.0.0.1:3000/health/ready').then(async r=>process.exit("
                         "r.ok&&(await r.json()).database==='ok'?0:1)).catch(()=>process.exit(1))", sure=20)
            return True
        return False

    def api_bekle(self, etiket, kutu):
        """Hazır olana kadar en çok 3 dakika; kapanıp duran ya da yeniden yeniden açılan API için sonuna kadar beklenmez."""
        son = time.monotonic() + 180
        while not self.hazir_mi(kutu):
            k = json.loads(kur.calistir('docker', 'inspect', kutu))[0]
            gerek(k.get('RestartCount', 0) < 3 and (k['State']['Running'] or k.get('RestartCount', 0)), f'{etiket} sürümünün API\'si açılırken kapandı')
            gerek(time.monotonic() < son, f'{etiket} sürümünün API\'si 3 dakikada hazır olmadı')
            time.sleep(2)

    def ac_web(self, etiket):
        self.k.dc('up', '-d', '--no-build', '--pull', 'never', '--no-deps', 'web', sure=180)
        self.saglam(etiket)

    def saglam(self, etiket, kapi=None):
        """Bütün denetimler art arda iki kez geçmeli; tek bir kopan istek yeni sürümü geri aldırmaz."""
        son, iyi, neden = time.monotonic() + 180, 0, ''
        while iyi < 2:
            try:
                self.k.bekle(etiket, kapi or kur.KAPI)
                iyi += 1
            except (Dur, OSError, ValueError, kur.http.client.HTTPException) as hata:
                iyi, neden = 0, hata if isinstance(hata, Dur) else type(hata).__name__
                gerek(time.monotonic() < son, f'{etiket} sürümü sağlam açılmadı: {neden}')
            time.sleep(4)

    def kapali_kapida_sina(self, etiket):
        """Web'i dışarı kapı açmadan çalıştırıp yeni sürümü baştan sona sınar; bu sırada kimse veri giremez."""
        ad = kur.PROJE + '-kapali-sinama'
        self.k.yarim_isi_durdur()
        try:
            self.k.dc('run', '-d', '--no-deps', '--name', ad, 'web')
            aglar = json.loads(kur.calistir('docker', 'inspect', ad))[0]['NetworkSettings']['Networks']
            self.k.sunucu = next(a['IPAddress'] for n, a in aglar.items() if n.endswith('_disari'))
            self.saglam(etiket, 8080)
        finally:
            self.k.sunucu = '127.0.0.1'
            self.k.yarim_isi_durdur()

    def postgres_ac(self):
        """Ayarı değişmediyse dokunmaz."""
        self.k.dc('up', '-d', '--no-build', '--pull', 'never', '--no-deps', '--wait', 'postgres', sure=180)

    # --- sürüm değiştirme ---
    def ayar_kopyasi(self, commit):
        """Dönüşte aynen geri konacak ayar dosyaları (parolalar içindedir; klasör yalnız root'undur)."""
        yer = Path(tempfile.mkdtemp(prefix=f'ayar-{kisa(commit)}-', dir=kur.OTO_DURUM))
        for ad in AYARLAR:
            shutil.copyfile(self.k.dizin / ad, yer / ad)
        return yer.name

    def ayar_geri(self, g):
        yer = kur.OTO_DURUM / Path(g['ayar']).name
        for ad in AYARLAR:
            self.k.yaz_dosya(self.k.dizin / ad, (yer / ad).read_text(), 0o644 if ad == 'web.Caddyfile' else 0o600)

    def yeni_ayar(self, yeni):
        """Yeni ayarları geçici bir klasörde denetler. Veritabanı kapsayıcısı da değişecekse True döner."""
        with tempfile.TemporaryDirectory(prefix='deneme-ayar-', dir=kur.OTO_DURUM) as t:
            aday = kur.Kurulum(t)
            shutil.copyfile(self.k.ayar, aday.ayar)
            aday.hazirla(kisa(yeni), kur.KAPI)
            yeni_cfg = json.loads(aday.dc('config', '--format', 'json'))
        kur.denetle(yeni_cfg, kisa(yeni), kur.KAPI)
        eski_cfg = json.loads(self.k.dc('config', '--format', 'json'))
        for tur in ('networks', 'volumes'):
            # Çıkış ağı yalnız eklenir; veritabanı, API ve web ona bağlanmaz (kur.denetle).
            eski_t, yeni_t = ({a: x for a, x in c[tur].items() if (tur, a) != ('networks', 'cikis')} for c in (eski_cfg, yeni_cfg))
            if eski_t != yeni_t:
                raise Kalici('Ağ ya da veri birimi tanımı değişmiş; bu geçiş kendiliğinden yapılmaz')
        return eski_cfg['services']['postgres'] != yeni_cfg['services']['postgres']

    def gecis_yaz(self, g, **degisen):
        g.update(degisen)
        sakla(self.gecis_dosyasi, g)

    def yayinla(self, eski, yeni):
        """Kontrol, derleme, yedek, prova, geçiş. Geçişe kadar çalışan siteye dokunulmaz."""
        yaz(f'## 1/4 Kontrol ({kisa(eski)} → {kisa(yeni)})')
        if self.sahip:
            kur.yayin_bekle()  # komut yeniden yapıştırılmasın; zamanlayıcı ise sonraki bakışta yine dener
        engel = self.k.bak(yeni)[2]
        if not self.sahip and (servis := kur.yayin()):
            engel.append(f'{servis} şu an çalışıyor')
        if engel:
            raise Bekle('Başlamadı, hiçbir şey değiştirilmedi:\n- ' + '\n- '.join(engel))
        try:
            self.k.dogrula(kisa(eski), kur.KAPI)
        except (Dur, OSError, ValueError, kur.http.client.HTTPException) as hata:
            raise Bekle(f'Başlamadı: çalışan {kisa(eski)} sürümü sağlıklı değil ({hata}). Önce kur.py durum ile bakın') from None
        self.yedek_yeri()
        b = self.durum.get('basarisiz') or {}
        sayi = b['sayi'] + 1 if b.get('commit') == yeni else 1
        # Ağır iş başlamadan yazılır: yarıda kesilen denemeler de sayılır, sonsuza kadar yinelenmez.
        kayit = {'commit': yeni, 'sayi': sayi, 'kalici': sayi >= DENEME_SAYISI, 'neden': 'yarıda kesildi', 'sonra': time.time() + DENEME_ARASI}
        self.durum_yaz(basarisiz=kayit, son_uc=yeni)
        self.basladi = True
        once = self.k.komsular()
        try:
            yaz('## 2/4 Derleme (site eski sürümle açık)')
            self.k.derle(yeni)
            yaz('## 3/4 Yedek ve prova (site eski sürümle açık)')
            self.db_sil(*self.adlar()[1:])  # önceki yarım denemeden kalan geçici kopyalar
            pg_degisir = self.yeni_ayar(yeni)
            plan = self.gecis_plani(yeni)
            yedek = self.yedek_al(eski)
            coz = self.prova(yedek, yeni, plan)
            if not self.sahip and self.uclar().get(YAYIN) != yeni:
                self.durum_yaz(basarisiz=b or None)
                raise Bekle('Yayın dalı bu sırada değişti; bu sürüm kurulmadı')
            yaz('## 4/4 Geçiş')
            self.gec(eski, yeni, plan, yedek, coz, pg_degisir)
        except Dur as hata:
            if not isinstance(hata, Bekle):
                self.durum_yaz(basarisiz={**kayit, 'neden': str(hata).splitlines()[0], 'kalici': kayit['kalici'] or isinstance(hata, Kalici)})
                self.gecmis(f'{kisa(yeni)} kurulamadı: {str(hata).splitlines()[0]}')
                if self.durum['basarisiz']['kalici'] and not self.gecis_dosyasi.exists():
                    self.temizle()  # denenmeyecek sürümün imajları yer tutmasın
            elif self.durum.get('basarisiz') == kayit:
                self.durum_yaz(basarisiz={**kayit, 'neden': str(hata).splitlines()[0]})
            raise
        finally:
            self.k.komsu_karsilastir(once)

    def gec(self, eski, yeni, plan, yedek, coz, pg_degisir):
        """Uyumluysa geçişler eski sürüm açıkken çalışır, yalnız API yeniden açılırken kesinti olur. Uyumsuzsa önce kapı kapanır."""
        uyumlu = not plan['uyumsuz'] and not pg_degisir
        g = {'eski': eski, 'yeni': yeni, 'uyumlu': uyumlu, 'yedek': yedek, 'ayar': self.ayar_kopyasi(eski)}
        signal.signal(signal.SIGINT, signal.SIG_IGN)  # birkaç dakika; yarıda bırakmak siteyi kapalı bırakabilir
        try:
            if uyumlu:
                self.gecis_yaz(g, asama='gecis')
            else:
                yaz('  bu sürüm eski uygulamayla uyumlu olmayan bir değişiklik getiriyor (' + (', '.join(plan['uyumsuz']) or 'veritabanı ayarı')
                    + '); site birkaç dakika kapanacak')
                self.gecis_yaz(g, asama='kapandi')
                self.durdur()
                self.gecis_yaz(g, yedek=self.yedek_al(eski))  # kapı kapandıktan sonraki son hâl: dönülürse hiçbir kayıt kaybolmaz
            self.k.hazirla(kisa(yeni), kur.KAPI)
            if not uyumlu:
                self.gecis_yaz(g, asama='gecis')
                self.postgres_ac()
            self.goc(yeni, coz)
            self.ac_api(kisa(yeni))
            if not uyumlu:
                self.kapali_kapida_sina(kisa(yeni))
            self.gecis_yaz(g, asama='acildi')
            self.ac_web(kisa(yeni))
        except Exception as hata:  # ne olursa olsun site açık bir sürümde kalmalı
            yaz(f'  {hata or type(hata).__name__}\n  yeni sürüm açılamadı, {kisa(eski)} sürümüne dönülüyor…')
            if self.toparla(g):
                return
            raise Kalici(f'Yeni sürüm açılamadı, {kisa(eski)} sürümüne dönüldü. {hata}') from None
        finally:
            signal.signal(signal.SIGINT, signal.default_int_handler)
        self.tamamla(g)

    def tamamla(self, g):
        self.durum_yaz(kurulu=g['yeni'], kurulus=time.time(), basarisiz=None, elle=None,
                       onceki={'commit': g['eski'], 'uyumlu': g['uyumlu'], 'yedek': g['yedek'], 'ayar': g['ayar']})
        self.gecis_dosyasi.unlink()
        self.gecmis(f"{kisa(g['yeni'])} kuruldu (önceki {kisa(g['eski'])}, yedek {g['yedek']})")
        self.temizle()

    def temizle(self):
        """Çalışan ve bir önceki sürüm kalır."""
        onceki = self.durum.get('onceki') or {}
        with contextlib.suppress(Dur):
            self.db_sil(*self.adlar()[1:])
        with contextlib.suppress(Dur):
            self.k.dc('rm', '-f', 'migrate')  # eski sürümün bitmiş geçiş kapsayıcısı imajını tutar
        with contextlib.suppress(Dur):
            self.k.eski_imajlar(kisa(self.kurulu()), kisa(onceki.get('commit')))
        self.eski_yedekler(onceki.get('yedek'))
        for yer in kur.OTO_DURUM.glob('ayar-*'):
            if yer.name != onceki.get('ayar'):
                shutil.rmtree(yer, ignore_errors=True)

    def web_acik(self):
        """Dışarıya açık web çalışıyor mu? (yoklama kapsayıcıları sayılmaz)"""
        return any(k['State']['Running'] and k['Config']['Labels'].get('com.docker.compose.service') == 'web'
                   and k['Config']['Labels'].get('com.docker.compose.oneoff') != 'True' for k in self.k.kapsayicilar(kur.PROJE))

    def toparla(self, g=None):
        """Yarım kalan geçişi güvenli bir sürümde bitirir. Yeni sürümde kaldıysa True, eskiye döndüyse False."""
        g = g or oku(self.gecis_dosyasi)
        sayi = g.get('toparlama', 0) + 1
        gerek_elle = 'Yarım kalan geçiş kendiliğinden toparlanamadı; elle bakılmalı. Komut: roofpos-otomatik durum'
        if sayi > DENEME_SAYISI:
            self.durum_yaz(elle=self.durum.get('elle') or gerek_elle)
            raise Elle(gerek_elle)
        self.gecis_yaz(g, toparlama=sayi)
        eski, yeni = g['eski'], g['yeni']
        try:
            self.k.yarim_isi_durdur()
            if not g['uyumlu'] and g['asama'] == 'gecis' and not g.get('geri') and self.web_acik():
                # Bu aşamada kapı kapalıydı; başka yoldan açılmış. Kayıt girilmiş olabilir, yedek yüklenmez.
                self.gecis_yaz(g, asama='acildi')
            if g['asama'] == 'acildi':
                try:
                    self.ac_api(kisa(yeni))  # çalışıyorsa dokunmaz; geri-al yarıda kaldıysa kapalı olabilir
                    self.ac_web(kisa(yeni))
                    self.tamamla(g)
                    return True
                except Exception:
                    if not g['uyumlu']:
                        # Kapı açıldı, yeni kayıt girilmiş olabilir. Yedeği geri yüklemek onları sessizce silerdi.
                        raise Elle(f'{kisa(yeni)} sürümü açıldıktan sonra sağlıksız kaldı. Eski sürüm bu veritabanıyla çalışamaz, yedeğe dönmek '
                                   'açıldıktan sonra girilenleri siler. Karar sahibin: roofpos-otomatik yeniden-dene ya da geri-al') from None
            self.ayar_geri(g)
            if not g['uyumlu']:
                self.postgres_ac()  # yeni ayarla hiç açılmamış olabilir; yedek ancak çalışan veritabanına yüklenir
            self.oturum_kes()
            if not g['uyumlu'] and g['asama'] == 'gecis':
                self.durdur()
                self.geri_yukle(g)
            if g['uyumlu']:
                with contextlib.suppress(Dur):  # yeni sürümün daralttığı yetkiler eski uygulamaya geri verilir
                    self.k.dc('run', '--rm', '--no-deps', '-T', 'migrate', 'sh', '-c', IZINLER, sure=300)
            self.ac_api(kisa(eski))
            self.ac_web(kisa(eski))
        except Elle as hata:
            self.durum_yaz(elle=str(hata))
            raise
        except Exception as hata:
            self.gecmis(f'toparlama {sayi}. kez başarısız: {hata}')
            raise Elle(f'{gerek_elle}. {hata}') from None
        self.durum_yaz(kurulu=eski, elle=None)
        self.gecis_dosyasi.unlink()
        with contextlib.suppress(Dur):
            self.db_sil(*self.adlar()[1:])
        if (kur.OTO_DURUM / g['ayar']).is_dir() and g['ayar'] != (self.durum.get('onceki') or {}).get('ayar'):
            shutil.rmtree(kur.OTO_DURUM / g['ayar'])
        self.gecmis(f"{kisa(yeni)} sürümünden {kisa(eski)} sürümüne dönüldü" + (', veritabanı yedekten yüklendi' if g.get('geri') else ''))
        yaz(f'  {kisa(eski)} sürümü yeniden çalışıyor')
        return False

    # --- komutlar ---
    def yokla(self):
        """Zamanlayıcı birkaç dakikada bir çağırır. İş yoksa kilit almaz, yalnız bakış kaydını yazar."""
        if not self.gecis_dosyasi.exists():
            kod, ileti, uc, hedef = self.karar()
            if not hedef:
                self.bakis(kod, ileti, uc)
                return kod in ('DURDU', 'ONAY BEKLİYOR')
        with open(kur.KILIT, 'a+') as kilit:
            try:
                kur.kilitle(kilit, False)
            except Dur:
                yaz('Başka bir deneme işlemi sürüyor; sonra bakılacak')
                return 0
            kur.kopsa_da_surdur()
            if self.gecis_dosyasi.exists():
                yaz('Yarım kalan geçiş toparlanıyor')
                self.toparla()
            self.k.kaynak_dogrula()
            kod, ileti, uc, hedef = self.karar()
            self.bakis(kod, ileti, uc)
            if hedef:
                self.yayinla(self.kurulu(), hedef)
                self.bakis('GÜNCEL', f'{kisa(hedef)} kuruldu', uc)
        return 0

    def kur(self):
        self.sahip = True
        yaz('## Ön kontrol (siteye dokunulmaz)')
        gerek(SISTEM.is_dir(), 'Bu sunucuda systemd zamanlayıcısı kullanılamıyor')
        commit = self.k.kaynak_dogrula()
        gerek(self.k.ayar.is_file() and (self.k.dizin / 'ornek-isletme').exists(), 'Deneme kurulu değil ya da ilk kurulumu bitmemiş. Önce kur.py kur')
        with open(kur.KILIT, 'a+') as kilit:
            for kalan in range(20, -1, -1):  # zamanlayıcının birkaç saniyelik bakışına denk gelmiş olabilir
                try:
                    kur.kilitle(kilit, False)
                    break
                except Dur:
                    if not kalan:
                        raise
                    time.sleep(1)
            uclar = self.uclar()
            self.indir(uclar)
            if self.gecis_dosyasi.exists():
                yaz('Önceki çalıştırmada yarım kalan geçiş toparlanıyor')
                self.gecis_yaz(oku(self.gecis_dosyasi), toparlama=0)
                self.basladi = True
                self.toparla()
            eski = self.kurulu()
            gerek(self.atasi(commit, YEREL[SINAMA]), f'{kisa(commit)} test dalında (test/pos) yok')
            geride = self.atasi(commit, eski)
            gerek(geride or self.atasi(eski, commit), f'{kisa(commit)}, kurulu sürümün ({kisa(eski)}) devamı değil')
            degisen = self.degisen_dosyalar(eski) if geride else []
            gerek(not degisen, f"Site daha yeni bir sürümde ({kisa(eski)}) ve bu komut eskimiş: {', '.join(degisen)} farklı. Güncel komutu isteyin")
            yaz('Soru sorulmayacak. Bağlantı koparsa iş sürer; aynı komut kaldığı yerden devam eder.')
            kur.kopsa_da_surdur()
            if geride:
                yaz(f'  site zaten {kisa(eski)} sürümünde')
                self.k.dogrula(kisa(eski), kur.KAPI)
                self.durum_yaz(kurulu=eski)
            else:
                self.yayinla(eski, commit)
            self.surum_tamam = kisa(self.kurulu())
            self.zamanlayici_kur()
            self.bakis('GÜNCEL', f'{kisa(self.kurulu())} kurulu, otomatik yayın açık')
        self.k.yapay_zeka_bak()
        yaz(f'\nSONUÇ: OTOMATİK YAYIN AÇIK. Site {kisa(self.kurulu())} sürümünde; yeni sürümler kendiliğinden kurulacak. Bakmak için: roofpos-otomatik durum')
        return 0

    def zamanlayici_kur(self):
        python = '/usr/bin/python3' if Path('/usr/bin/python3').exists() else sys.executable
        betik = f'{python} -IB {kur.BURASI}/otomatik.py'
        dosyalar = {kur.OTO_KISAYOL: (f'#!/bin/sh\nexec {betik} "$@"\n', 0o700),
                    kur.OTO_BIRIM / f'{kur.OTO_AD}.service': (SERVIS.format(betik=betik), 0o644),
                    kur.OTO_BIRIM / f'{kur.OTO_AD}.timer': (ZAMANLAYICI, 0o644)}
        for yol, (metin, izin) in dosyalar.items():
            yol.parent.mkdir(parents=True, exist_ok=True)
            sakla(yol, metin)
            yol.chmod(izin)
        self.durum_yaz(pin=self.pin)
        kur.systemctl('daemon-reload')
        kur.systemctl('enable', kur.OTO_AD + '.timer')
        kur.systemctl('restart', kur.OTO_AD + '.timer')
        kur.systemctl('is-active', kur.OTO_AD + '.timer')
        yaz('  zamanlayıcı açık: 5 dakikada bir yayın dalına bakılır')

    @staticmethod
    def birim_hali(tur):
        with contextlib.suppress(OSError):
            return sp.run(['systemctl', 'is-active', f'{kur.OTO_AD}.{tur}'], stdout=sp.PIPE, stderr=sp.DEVNULL).stdout.decode().strip()
        return ''

    def durum_goster(self):
        """Yalnız okur; GitHub'a da siteye de dokunmaz."""
        gerek(self.durum_dosyasi.exists(), 'Otomatik yayın kurulu değil')
        d, b, g = self.durum, oku(self.bakis_dosyasi), oku(self.gecis_dosyasi)
        acik, calisiyor = self.birim_hali('timer') == 'active', self.birim_hali('service') == 'activating'
        dakika = round((time.time() - b.get('zaman', 0)) / 60)
        yaz(f"Kurulu sürüm     : {kisa(self.kurulu())}" + (f" ({zaman(d['kurulus'])})" if d.get('kurulus') else ''))
        yaz(f"Yayın dalındaki  : {kisa(b.get('uc'))}")
        yaz(f"Önceki sürüm     : {kisa((d.get('onceki') or {}).get('commit'))}")
        yaz(f"Onaylı araç      : {kisa(d.get('pin'))}")
        yaz(f"Zamanlayıcı      : {'açık' if acik else 'KAPALI'}, son bakış {dakika} dakika önce")
        yedekler = sorted(kur.OTO_YEDEK.glob('*.dump'))
        yaz(f'Yedekler         : {len(yedekler)} dosya, {kur.OTO_YEDEK}' + (f', son {yedekler[-1].name}' if yedekler else ''))
        yaz(f"Son bakış        : {b.get('kod', '?')}: {b.get('ileti', '')}")
        son = kur.OTO_DURUM / 'gecmis.log'
        if son.exists():
            yaz('Son yayınlar     :\n  ' + '\n  '.join(son.read_text().splitlines()[-5:]))
        if d.get('elle'):
            sonuc = 'ELLE BAKILMALI. ' + d['elle']
        elif calisiyor:
            sonuc = 'YAYIN SÜRÜYOR. Birkaç dakika sonra yeniden bakın'
        elif g:
            sonuc = 'YARIM KALAN GEÇİŞ VAR. Zamanlayıcı birkaç dakika içinde toparlar' + ('' if acik else '; ama zamanlayıcı KAPALI')
        elif not acik:
            sonuc = 'OTOMATİK YAYIN KAPALI. Açmak için: systemctl enable --now roofpos-otomatik.timer'
        elif dakika > 60:
            sonuc = 'ZAMANLAYICI ÇALIŞMIYOR GÖRÜNÜYOR. Bu çıktıyı gönderin'
        else:
            sonuc = f"{b['kod']}. " + b['ileti'].splitlines()[0]
        yaz('SONUÇ: ' + sonuc)
        return 0

    def yeniden_dene(self):
        with open(kur.KILIT, 'a+') as kilit:
            kur.kilitle(kilit, False)
            gerek(self.durum_dosyasi.exists(), 'Otomatik yayın kurulu değil')
            self.durum_yaz(basarisiz=None, elle=None)
            if self.gecis_dosyasi.exists():
                self.gecis_yaz(oku(self.gecis_dosyasi), toparlama=0)
        yaz('SONUÇ: KAYIT SİLİNDİ. Zamanlayıcı 5 dakika içinde yeniden dener.')
        return 0

    def geri_al(self, onay=input):
        with open(kur.KILIT, 'a+') as kilit:
            kur.kilitle(kilit, False)
            d, g = self.durum, oku(self.gecis_dosyasi)
            if g:
                gerek(g['asama'] == 'acildi' and not g['uyumlu'], 'Yarım kalan geçiş var; önce o bitmeli: roofpos-otomatik yeniden-dene')
                hedef, simdi = {**g, 'commit': g['eski']}, g['yeni']
            else:
                hedef, simdi = d.get('onceki') or {}, self.kurulu()
            gerek(hedef.get('commit'), 'Dönülecek önceki sürüm kaydı yok')
            eski = hedef['commit']
            gerek(not {'api', 'web'} & set(self.k.eksik_imajlar(eski)), f'{kisa(eski)} sürümünün imajları silinmiş; dönülemez')
            yaz(f'{kisa(simdi)} yerine {kisa(eski)} açılacak. {kisa(simdi)} bir daha kendiliğinden kurulmaz; sonraki sürüm kurulur.')
            if hedef['uyumlu']:
                yaz('Eski sürüm bugünkü veritabanıyla çalışır: girilen hiçbir kayıt silinmez.')
            else:
                an = time.strftime('%Y-%m-%d %H:%M:%S', time.strptime(hedef['yedek'][:16], '%Y%m%dT%H%M%SZ'))
                sayi = {t: self.psql(f"SELECT count(*) FROM {t} WHERE created_at > '{an}'") for t in ('sales', 'users')}
                self.yedek_yolu(hedef['yedek'])
                self.yedek_yeri()
                yaz(f"DİKKAT: eski sürüm bugünkü veritabanıyla çalışamaz; {an} (UTC) yedeği yüklenecek.\nO andan sonra girilen her şey siteden silinir "
                    f"({sayi['sales']} satış, {sayi['users']} kişi ve ötekiler). Silmeden önce site kapatılıp bugünkü hâlin yedeği alınır.")
            gerek(onay('Onaylamak için geri al yazın: ').strip() == 'geri al', 'Onaylanmadı, site değişmedi')
            kur.kopsa_da_surdur()
            self.db_sil(*self.adlar()[1:])
            self.durum_yaz(basarisiz={'commit': simdi, 'sayi': 1, 'kalici': True, 'neden': 'sahip geri aldı', 'sonra': 0})
            g = {'eski': eski, 'yeni': simdi, 'uyumlu': hedef['uyumlu'], 'yedek': hedef['yedek'], 'ayar': hedef['ayar']}
            if not hedef['uyumlu']:
                self.gecis_yaz(g, asama='acildi')  # yedek bitmeden kesilirse bugünkü sürüm yeniden açılır
                self.durdur()  # soruyu okurken girilenler de yedeğe girsin
                try:
                    yaz(f'Bugünkü hâl şu dosyada: {kur.OTO_YEDEK / self.yedek_al(simdi)}')
                except (Dur, OSError):  # OSError: ör. dolu disk
                    self.toparla(g)
                    raise
            self.gecis_yaz(g, asama='gecis')
            self.toparla(g)
            self.durum_yaz(onceki=None)
            self.temizle()
        yaz(f'SONUÇ: GERİ ALINDI. Site {kisa(eski)} sürümünde.')
        return 0


SERVIS = '''[Unit]
Description=roofpos.com denemesinin otomatik yayını
Requires=docker.service
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart={betik} yokla
TimeoutStartSec=8h
TimeoutStopSec=5min
KillMode=mixed
UMask=0077
Nice=19
IOSchedulingClass=idle
'''
ZAMANLAYICI = '''[Unit]
Description=roofpos.com yayın dalına bakar

[Timer]
OnActiveSec=2min
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
'''


def main(argv):
    o = Otomatik()
    isler = {'kur': o.kur, 'yokla': o.yokla, 'durum': o.durum_goster, 'yeniden-dene': o.yeniden_dene, 'geri-al': o.geri_al}
    if len(argv) != 1 or argv[0] not in isler:
        print(__doc__)
        return 2
    sys.stdout.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    os.umask(0o077)
    signal.signal(signal.SIGTERM, kur.kes)
    try:
        gerek(os.geteuid() == 0, 'root yetkisi gerekli (sudo)')
        if argv[0] in ('kur', 'yokla'):
            os.nice(max(0, 19 - os.nice(0)))
        return int(isler[argv[0]]() or 0)
    except (KeyboardInterrupt, EOFError):
        yaz('\nSONUÇ: YARIDA KESİLDİ. ' + ('Aynı komutu yineleyin; kaldığı yerden sürer.' if argv[0] == 'kur' else 'Sonraki bakışta toparlanır.'))
        return 1
    except Exception as hata:  # beklenmeyen hata da görünür olmalı: komut SONUÇ yazar, zamanlayıcı kaydını günceller
        ileti = str(hata)
        if not isinstance(hata, (Dur, OSError)):
            satir = traceback.extract_tb(hata.__traceback__)[-1]
            ileti = f'Beklenmeyen hata: {type(hata).__name__} ({Path(satir.filename).name}:{satir.lineno})'
        if argv[0] == 'yokla':
            kod = 'BEKLİYOR' if isinstance(hata, Bekle) else 'ELLE BAKILMALI' if isinstance(hata, Elle) else 'DURDU'
            with contextlib.suppress(OSError):
                o.bakis(kod, ileti)
            return 0 if isinstance(hata, Bekle) else 1
        yaz(f'\nDURDUM: {ileti}')
        if argv[0] == 'kur':
            if isinstance(hata, Elle):
                yaz('SONUÇ: ELLE BAKILMALI. Bu çıktının tamamını gönderin.')
            elif o.surum_tamam:
                yaz(f'SONUÇ: OTOMATİK YAYIN AÇILAMADI. Site {o.surum_tamam} sürümünde çalışıyor, veriler duruyor. Bu çıktının tamamını gönderin.')
            elif o.gecis_dosyasi.exists():
                yaz('SONUÇ: YARIDA KALDI. Veriler duruyor ama site kapalı olabilir. Aynı komutu yineleyin; kaldığı yerden sürer.')
            elif not o.basladi:
                yaz('SONUÇ: BAŞLAMADI. Siteye dokunulmadı. Bu çıktının tamamını gönderin.')
            else:
                yaz('SONUÇ: GÜNCELLENMEDİ. Site önceki sürümde çalışıyor, veriler duruyor. Bu çıktının tamamını gönderin.')
        else:
            yaz('SONUÇ: YAPILMADI.')
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
