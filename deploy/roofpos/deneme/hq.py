#!/usr/bin/env python3
"""hq.roofpos.com girişini şirket sahibine açar. Yalnız roofpos-deneme projesinde çalışır.

  python3 -IB hq.py        e-postayı sorar, hesabı ve HQ'yu açar, parola belirleme bağlantısını ekrana yazar

Yeniden çalıştırılabilir: var olanı bozmaz, yalnız yeni parola bağlantısı verir (eskisi geçersiz olur).
E-posta denemede kapalıdır; bu yüzden unutulan parola da bu komutla yenilenir.
Bağlantı yalnız ekrana yazılır: dosyaya, günlüğe ve komut satırına girmez.
"""
import contextlib
import http.client
import json
import os
from pathlib import Path
import re
import signal
import ssl
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I bu klasörü yola koymaz; klasör yalnız root'undur
import kur  # noqa: E402
from kur import Dur, gerek, yaz  # noqa: E402

ALAN = 'theroofglobal.com'
ADRESLER = ('hq.roofpos.com', 'team.roofpos.com')
PAROLASIZ = '!parola-belirlenmedi'  # platform-admin.js: parolası henüz belirlenmemiş kişi
BOS_MB = kur.BELLEK_MB['migrate'] + kur.YAPI_DUR_MB
EK_DOSYA = 'gecici-hq.yml'  # adı `gecici-` ile başlar: kesilirse kur.py kaldir da siler
# migrate kapsayıcısında çalışır. Kurallar sürümün kendi betiklerindedir (roofpos-owner.js, platform-admin.js).
# O kapsayıcının dış ağa yolu yoktur ve açılmaz: adreslerin yanıtlarını sunucu toplar, kararı aynı betik verir.
NODE = r'''
const { bindOwner, verifyPortals } = require('./scripts/roofpos-owner.js');
const { run } = require('./scripts/platform-admin.js');
(async () => {
  const { eposta, ad, uye, yanitlar } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
  const ag = async (url, secenek) => {
    const y = yanitlar[url + ' ' + (secenek.headers?.Origin ?? '')];
    if (!y) throw new TypeError('fetch failed');
    return { status: y.durum, headers: { get: () => y.tur }, text: async () => y.metin, json: async () => JSON.parse(y.metin) };
  };
  const db = process.env.DATABASE_URL, sus = () => undefined, sonuc = {};
  try {
    await verifyPortals(ag);
    if (ad) await run(db, { command: 'olustur', email: eposta, fullName: ad, role: 'yonetici' }, sus);
    sonuc.hq = await bindOwner(db, eposta, true, () => verifyPortals(ag));
    if (!uye) sonuc.baglanti = (await run(db, { command: 'parola-baglantisi', email: eposta }, sus)).link;
  } catch (e) {
    sonuc.hata = e.constructor === Error ? e.message : 'Beklenmeyen hata (' + (e.code || e.name) + ')';
  }
  console.log(JSON.stringify(sonuc));
})();
'''


# --- adres denetimi ---
def getir(ad, yol, koken=''):
    """Tek HTTPS isteği: sertifika doğrulanır, yönlendirme izlenmez."""
    b = http.client.HTTPSConnection(ad, timeout=15, context=ssl.create_default_context())
    try:
        b.request('GET', yol, headers={'Origin': koken} if koken else {})
        y = b.getresponse()
        return {'durum': y.status, 'tur': y.getheader('Content-Type') or '', 'metin': y.read().decode('utf-8', 'replace')}
    finally:
        b.close()


def adresleri_topla():
    """roofpos-owner.js denetiminin soracağı bütün yanıtlar ve ulaşılamayan adreslerin nedenleri."""
    yanitlar, sorunlar = {}, []

    def al(ad, yol, koken=''):
        for kalan in (1, 0):
            try:
                y = getir(ad, yol, koken)
                break
            except (OSError, http.client.HTTPException) as hata:
                if not kalan:
                    sorunlar.append(f'{ad}: {type(hata).__name__}')
                    return ''
                time.sleep(2)
        metin = y['metin']
        # Kod dosyasının yalnız türü ve boş olmadığı denetlenir; megabaytlarca metin taşınmaz.
        yanitlar[f'https://{ad}{yol} {koken}'] = {**y, 'metin': metin[:200]} if yol.startswith('/assets/') else y
        return metin

    for ad in ADRESLER:
        if m := re.search(r'<script[^>]+src="(/assets/[^"]+\.js)"', al(ad, '/giris')):
            al(ad, m[1])
        al(ad, '/runtime-config.js')
        for koken in ADRESLER:
            al(ad, '/api/health/ready', 'https://' + koken)
    return yanitlar, sorted(set(sorunlar))


# --- sorular ---
def eposta_sor(sor=input):
    for _ in range(3):
        e = sor(f'Şirket e-postanız (@{ALAN}): ').strip().lower()
        if re.fullmatch(r'[a-z0-9][a-z0-9._+-]{0,63}@' + re.escape(ALAN), e):
            return e
        yaz(f'  HQ yalnız @{ALAN} ile biten bir adresle açılır. Örnek: ad@{ALAN} (Türkçe harf ve boşluk olmasın)')
    raise Dur('Geçerli bir e-posta yazılmadı')


def ad_sor(sor=input):
    for _ in range(3):
        ad = ' '.join(sor('Adınız ve soyadınız: ').split())
        if 2 <= len(ad) <= 120 and ad.isprintable() and '\ufffd' not in ad and not ad.startswith('-'):
            return ad
        yaz('  Adınızı ve soyadınızı yazın')
    raise Dur('Ad yazılmadı')


def gizle(eposta):
    return eposta[:2] + '***@' + eposta.partition('@')[2]


class Hq:
    def __init__(self):
        self.k = kur.Kurulum()

    def hal(self, eposta):
        """HQ kime bağlı, bu e-postanın hesabı ne durumda? Yalnız okur."""
        try:
            return json.loads(self.k.sql(
                "SELECT json_build_object('sahip', (SELECT owner_email FROM platform_hq_owner), 'kisi', (SELECT json_build_object("
                "'rol', a.role, 'kapali', a.disabled_at IS NOT NULL, 'dogrulanmis', u.email_verified_at IS NOT NULL, "
                f"'parola', u.password_hash <> '{PAROLASIZ}', 'telefon', a.totp_enabled_at IS NOT NULL, "
                "'uye', EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)) "
                f"FROM users u LEFT JOIN platform_admins a ON a.user_id = u.id WHERE lower(u.email) = '{eposta}'))"))
        except (Dur, ValueError):
            raise Dur('Denemenin veritabanı okunamadı. Site kapalı olabilir; bakmak için: roofpos-otomatik durum') from None

    @staticmethod
    def uygun(hal, eposta):
        """Açılamayacak durumlar, hiçbir şey yazılmadan önce."""
        sahip, kisi = hal['sahip'], hal['kisi']
        gerek(sahip in (None, eposta), f'HQ daha önce başka bir e-postayla açılmış ({gizle(sahip or "")}). Komutu yineleyip o e-postayı yazın')
        if not kisi:
            return
        # Yetki, parolasını başkasının belirlemiş olabileceği bir hesaba kendiliğinden verilmez.
        gerek(kisi['rol'], f'{eposta} denemede zaten sıradan bir kullanıcı. Güvenlik için o hesaba HQ yetkisi verilmez. '
              f'Başka bir @{ALAN} adresi yazın ya da bu çıktıyı gönderin')
        gerek(kisi['rol'] == 'ADMIN' and not kisi['kapali'] and kisi['dogrulanmis'],
              f'{eposta} hesabı yönetici olarak etkin değil. Bu çıktıyı gönderin')

    def surum(self):
        """Parola sayfası bu betikle birlikte gelen sürümden önce denemede açılmıyordu; eski sitede bağlantı işe yaramaz."""
        etiket, benim = self.k.ayarlar().get('IMAGE_TAG', ''), kur.KAYNAK.name
        if benim[:12] == etiket:
            return
        try:
            gerek(re.fullmatch('[0-9a-f]{12}', etiket), 'Kurulu sürüm okunamadı')
            self.k.git('merge-base', '--is-ancestor', benim, etiket)
        except Dur:
            raise Dur(f'Site henüz gereken sürümde değil (kurulu {etiket or "?"}, gereken {benim[:12]} ya da sonrası). '
                      'Bakmak için: roofpos-otomatik durum. Güncellenince aynı komutu yineleyin') from None

    @contextlib.contextmanager
    def kilit(self):
        with open(kur.KILIT, 'a+') as kilit:
            for kalan in range(20, -1, -1):  # zamanlayıcının birkaç saniyelik bakışına denk gelmiş olabilir
                try:
                    kur.kilitle(kilit, False)
                    break
                except Dur:
                    gerek(kalan, 'Site şu an güncelleniyor. Bitince (en çok 1-2 saat) aynı komutu yineleyin')
                    time.sleep(1)
            gerek(not (kur.OTO_DURUM / 'gecis.json').exists(), 'Yarım kalan bir güncelleme var; önce o bitmeli. Bakmak için: roofpos-otomatik durum')
            yield

    def calistir(self, eposta, ad, uye, yanitlar):
        """Tek kapsayıcıda: denetim, hesap, HQ, bağlantı. Girdi ve bağlantı komut satırına ve docker günlüğüne girmez."""
        ek = self.k.dizin / EK_DOSYA
        self.k.yaz_dosya(ek, 'services:\n  migrate:\n    logging:\n      driver: none\n')
        komut = list(self.k.dc_komutu('run', '--rm', '--no-deps', '-T', 'migrate', 'node', '-e', NODE))
        yer = komut.index('run')
        komut[yer:yer] = ['-f', ek]
        kesme = signal.signal(signal.SIGINT, signal.SIG_IGN)  # birkaç saniye; ortasında kesilirse bağlantı kaybolur
        try:
            return json.loads(kur.calistir(*komut, ad='hesap betiği', sure=180,
                                           girdi=json.dumps({'eposta': eposta, 'ad': ad, 'uye': uye, 'yanitlar': yanitlar})))
        except ValueError:
            raise Dur('hesap betiğinin yanıtı okunamadı') from None
        finally:
            ek.unlink(missing_ok=True)
            with contextlib.suppress(Dur):
                self.k.yarim_isi_durdur()
            signal.signal(signal.SIGINT, kesme)

    def ac(self, sor=input):
        gerek(self.k.ayar.is_file(), 'Deneme bu sunucuda kurulu değil')
        self.k.kaynak_dogrula()
        self.surum()
        eposta = eposta_sor(sor)
        hal = self.hal(eposta)
        self.uygun(hal, eposta)
        ad = None
        if not hal['kisi']:
            ad = ad_sor(sor)
            yaz(f'\nHQ sahibi: {ad}, {eposta}\nHQ yalnız bu e-postayla açılacak; sonradan değiştirilmesi destek ister.')
            gerek(sor('Doğruysa evet yazın: ').strip().lower() == 'evet', 'Onaylanmadı, hiçbir şey değişmedi')
        with self.kilit():
            signal.signal(signal.SIGHUP, signal.SIG_IGN)  # bağlantı koparsa yarıda kalmasın
            self.surum()  # soru beklerken site güncellenmiş olabilir
            bos = kur.bellek()['MemAvailable']
            gerek(bos >= BOS_MB, f'Sunucuda boş bellek az ({bos} MB, en az {BOS_MB} MB gerekli). Hiçbir şey değişmedi; biraz sonra aynı komutu yineleyin')
            yaz('Adresler denetleniyor…')
            yanitlar, sorunlar = adresleri_topla()
            yaz('Hesap ve HQ hazırlanıyor (yarım dakika sürebilir)…')
            uye = bool(hal['kisi'] and hal['kisi']['uye'])
            try:
                sonuc = self.calistir(eposta, ad, uye, yanitlar)
            except Dur as hata:
                sonuc = {'hata': str(hata)}
            if sonuc.get('hata'):
                ek = f' Ulaşılamayan: {", ".join(sorunlar)}.' if sorunlar else ''
                raise Dur(f"{sonuc['hata'].rstrip('.')}.{ek}\n{self.kalan(eposta)}")
        self.bitti(eposta, hal['kisi'] or {}, sonuc)

    def kalan(self, eposta):
        """Yarıda kaldıysa neyin yapıldığı, veritabanının kendisinden."""
        try:
            h = self.hal(eposta)
        except Dur:
            return 'Neyin yapıldığı okunamadı. Aynı komutu yinelemek güvenlidir.'
        return ('Yapılanlar: hesap ' + ('açık' if h['kisi'] else 'AÇILMADI') + ', HQ ' + ('açık' if h['sahip'] else 'AÇILMADI') +
                ', parola bağlantısı VERİLMEDİ.\nDeneme sitesi ve satış ekranı etkilenmedi. Aynı komutu yineleyin; kaldığı yerden sürer.')

    @staticmethod
    def bitti(eposta, kisi, sonuc):
        yaz('\n' + ('HQ zaten açıktı; hiçbir şey bozulmadı.' if sonuc['hq'] == 'HQ_ZATEN_ETKIN' else 'HQ açıldı.'))
        telefon = ('Telefonunuzdaki doğrulayıcı uygulamanın gösterdiği 6 haneli kodu yazın.' if kisi.get('telefon') else
                   'Telefonunuza Google Authenticator kurun. Ekran parolanızı bir kez daha sorar, sonra bir anahtar gösterir; '
                   'onu uygulamaya ekleyip çıkan 6 haneli kodu yazın.')
        adimlar = [f'https://hq.roofpos.com adresinde {eposta} ve parolanızla girin.', telefon]
        baglanti = sonuc.get('baglanti')
        if baglanti:
            if kisi.get('parola'):
                yaz('Parolanızı biliyorsanız bağlantıyı kullanmayın, doğrudan 2. adıma geçin.')
            adimlar.insert(0, 'Aşağıdaki bağlantıyı tarayıcıda açın, yeni parolanızı yazın (en az 8 karakter). 30 dakika geçerlidir, bir kez kullanılır.')
        else:
            yaz('Bu hesap bir işletmeye de üye olduğu için parola bağlantısı verilmez; işletme panelindeki parolanızla girilir.')
        yaz('\nSıradaki adımlar:')
        for i, adim in enumerate(adimlar, 1):
            yaz(f'  {i}. {adim}')
        if baglanti:
            yaz('\nBu bağlantı parolanız kadar gizlidir. Kimseye göndermeyin, sohbete yapıştırmayın, ekran görüntüsünü paylaşmayın:\n')
            print(baglanti, flush=True)
            yaz('\nSüresi dolarsa ya da parolanızı unutursanız aynı komutu yineleyin; e-posta gelmez.')
        yaz('\nSONUÇ: HQ AÇIK.')


def main(argv):
    if argv:
        print(__doc__)
        return 2
    for akis in (sys.stdin, sys.stdout):
        akis.reconfigure(encoding='utf-8', errors='replace')
    os.umask(0o077)
    signal.signal(signal.SIGTERM, kur.kes)
    try:
        gerek(os.geteuid() == 0, 'root yetkisi gerekli (sudo)')
        gerek(sys.stdin.isatty() and sys.stdout.isatty(), 'Bu komut doğrudan sunucunun ekranında çalıştırılmalı: soru sorar ve gizli bir bağlantı yazar')
        Hq().ac()
        return 0
    except Dur as hata:
        yaz(f'\nDURDUM: {hata}')
    except OSError as hata:
        yaz(f'\nDURDUM: {hata.strerror or type(hata).__name__}: {hata.filename or "?"}')
    except (KeyboardInterrupt, EOFError):
        yaz('\nDURDUM: işlem yarıda kesildi. Aynı komutu yinelemek güvenlidir.')
    yaz('SONUÇ: TAMAMLANMADI.')
    return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
