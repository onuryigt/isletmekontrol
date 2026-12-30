# Yerel kasa ajanı

Kasa bilgisayarında çalışan küçük bir program. Kasa yazılımının dışa verdiği
satış dosyalarını okur ve panele gönderir. Bağlantı koparsa veri bilgisayarda
kuyrukta bekler, bağlantı gelince sırayla gönderilir. Her dakika panele "çalışıyorum"
haberi (kalp atışı) verir; haber gelmezse panel yöneticiye bildirim gönderir.

## Gerekenler

- Node.js 20 ya da üstü (https://nodejs.org). Ajan tek dosyalık bir program olarak
  paketlenmez; Node.js ile çalışır.
- Panelden indirilen `kasa-ajani.json` yapılandırma dosyası. Dosyada şubeye özel
  bir anahtar vardır; başkasıyla paylaşmayın.

## Kurulum (Windows)

1. Panelde **Kasa bağlantı merkezi > Yerel ajan > Ajan kur** ile şubeyi ve okuma
   yöntemini seçin; `kasa-ajani.json` dosyasını indirin.
2. **Programı indir** ile `kasa-ajani.zip` dosyasını indirip kasa bilgisayarında
   bir klasöre açın (ör. `C:\KasaAjani`).
3. `kasa-ajani.json` dosyasını bu klasöre koyun.
4. Klasörde `windows\kur.cmd` dosyasını çalıştırın. Program önce bağlantıyı dener,
   sonra "KasaAjani" adlı zamanlanmış görevi oluşturur ve başlatır.

Kaldırmak için `windows\kaldir.cmd`.

## Komutlar

```
node bin/kasa-ajani.js                          sürekli çalışır
node bin/kasa-ajani.js --sina                   bağlantıyı ve anahtarı dener
node bin/kasa-ajani.js --kesif                  klasördeki dosyaları, başlıkları gösterir (panele göndermez)
node bin/kasa-ajani.js --gecmis 2026-11-01 2026-11-30   tarih aralığındaki veriyi gönderir
node bin/kasa-ajani.js --tek-tur                bir kez okuyup gönderir
node bin/kasa-ajani.js --kopru-esle AB12CD34    yazdırma köprüsünü panele eşler
node bin/kasa-ajani.js --kopru                  yalnız yazdırma köprüsü çalışır
node bin/kasa-ajani.js --yazici-dene Mutfak     yazıcıya deneme sayfası basar
```

`--yapilandirma <dosya>` ile başka bir yapılandırma dosyası verilebilir.

## Okuma yöntemleri (adaptör)

- **klasor**: kasa yazılımının dışa verdiği klasörü izler.
  - `csv`: ilk satır başlık olmalı. Sütunlar paneldeki dosya kaynağının sütun
    eşlemesiyle okunur; kurulumda eşlemenin alınacağı dosya kaynağı seçilir.
  - `json`: panelin kasa bağlantısı biçimi (`{"sales": [...]}`).
  - Okunan dosya `islenen` alt klasörüne taşınır (`"islenenler": "birak"` ile yerinde kalır).
- **ornek**: gerçek kasa olmadan kurulumu denemek için örnek fiş gönderir. Gönderimler
  kuru denemedir (`?dryRun=1`): panel doğrular ve olay günlüğüne "Deneme" yazar, satış
  kaydı oluşmaz. `"ornek": {"gercek": true}` ile örnek fişler satış olarak yazılır.

Belirli bir kasa markasının veritabanına doğrudan bağlanan adaptör bu sürümde yoktur.

## Klasörler

Ajan, yapılandırma dosyasının yanında `kasa-ajani-veri` klasörünü kullanır:

- `kuyruk`: gönderilmeyi bekleyen veri
- `hatali`: panelin reddettiği gönderimler ve nedenleri (`.neden.txt`)
- `durum.json`: ajanın kimliği, son okuma ve gönderim
- `gunluk.log`: çalışma günlüğü
- Yazdırma köprüsünün klasörleri aşağıda ("Yazdırma köprüsü > Klasörler").

### Teslim kontrolü (1.0.2)

Ajan, satış sayısı veya CSV dosyasının adı ve satır sayısı doğrulanmadan kuyruk
kaydını silmez. Bakım sayfası, boş yanıt ve zaman aşımında kayıt bekler.
CSV aktarımında bazı satırlar reddedilirse geçerli fişler işlenmiş olabilir.
Dosyanın gönderilen bölümü ile ilk hatalı satırların numaraları `hatali` klasöründe
saklanır. Paneldeki kayıtları kontrol edin ve yalnız eksik verileri düzeltip gönderin.

Sürüm değiştirirken çalışan ajanı durdurun. `kasa-ajani.json` ve `kasa-ajani-veri`
klasörünü koruyun. Aynı veri klasörünü iki ajanla eşzamanlı kullanmayın.

## Panelden duraklatma

Kaynak panelden duraklatılırsa ajan çalışmayı ve kalp atışını sürdürür, veri
kuyrukta bekler. Panelde "Yeniden aç" denince sırayla gönderilir.

## Yazdırma köprüsü

Ajan, panelin (POS) mutfak fişlerini, adisyonlarını ve cihaz komutlarını kasa
bilgisayarına bağlı yazıcılara ve cihazlara iletebilir. Köprü şubede bir **POS
terminali** olarak eşlenir; satış anahtarından ayrı, terminal anahtarıyla (`ipt_…`)
çalışır. Sözleşme: `docs/pos-6.md` §3-§4.

### Eşleme

1. Panelde POS terminalleri altında köprü için bir terminal açın (rol "Yazdırma
   köprüsü") ve **Eşleme kodu** alın (8 karakter).
2. Kasa bilgisayarında:

   ```
   node bin/kasa-ajani.js --kopru-esle AB12CD34
   ```

   Anahtar `kasa-ajani-veri/durum.json` dosyasına yazılır. Kod tek kullanımlıktır;
   anahtar iptal edilirse yeni kodla yeniden eşleyin.

### Çalıştırma

- `"kopru": { "etkin": true }`: köprü satış okumayla **birlikte** çalışır (aynı süreç,
  aynı zamanlanmış görev). Kalp atışında köprünün özeti de panele gider.
- `node bin/kasa-ajani.js --kopru`: **yalnız** köprü çalışır, satış okunmaz.
- Yalnız köprü kurulan bilgisayarda yapılandırmada `anahtar` ve `adaptor` gerekmez
  (`"adaptor": "yok"` ya da hiç yazılmaz, `"kopru": { "etkin": true }`). Bu kurulumda
  `--sina` köprü bağlantısını dener.
- `node bin/kasa-ajani.js --yazici-dene Mutfak`: yapılandırmadaki yazıcıya deneme
  sayfası (Türkçe harfler, hizalama, büyük yazı, QR, barkod, kesim) basar.

### Yapılandırma

```json
{
  "sunucu": "https://panel.ornek.com/api",
  "kopru": {
    "etkin": true,
    "cekmece": { "yazici": "Kasa" },
    "zil": { "yontem": "sistem" },
    "tarti": { "baglanti": "dosya", "yol": "C:\\Terazi\\son.txt", "olayGonder": false },
    "musteriEkrani": { "baglanti": "ag", "host": "192.168.1.60", "port": 9100, "sutun": 20 }
  },
  "yazdirma": {
    "yazicilar": [
      { "id": "<paneldeki yazıcı kimliği>", "ad": "Mutfak", "baglanti": "ag", "host": "192.168.1.50", "port": 9100 },
      { "ad": "Kasa", "baglanti": "usb", "usbAd": "KASA" },
      { "ad": "Deneme", "baglanti": "sahte", "kip": "success" }
    ]
  }
}
```

- `yazdirma.yazicilar`: köprünün panele bildirdiği yazıcılar (`hello` yetenekleri).
  `id` paneldeki yazıcının kimliğidir; verilmezse `ad` kimlik olarak bildirilir.
  Panelden gelen işin yazıcısı önce `id`, sonra IP:kapı ya da USB adıyla eşleşir;
  yerelde yazılmayan IP ve kapı panelden alınır. Eşleşmeyen işe `NO_PRINTER` döner.
  Ek alanlar: `sutun` (satır genişliği, panelin değerini ezer), `durumSor: false`
  (durum sorgusunu kapatır).
- `kopru.cekmece.yazici`: çekmeceyi açan yazıcının adı (varsayılan: ilk yazıcı).
  Çekmece yazıcının RJ11 çekmece kapısına bağlı olmalı (ESC p 0, pin 2).
  `"etkin": false` ile kapatılır.
- `kopru.zil.yontem`: `sistem` (bilgisayarın bip sesi; zamanlanmış görevde ve ekransız
  çalışmada duyulmayabilir), `yazici` (`zil.yazici` adlı yazıcının zili, ESC B),
  `gunluk` (yalnız günlüğe yazar), `yok` (yetenek bildirilmez).
- Seri (COM, USB) terazi panelden seçilir: Yazıcılar sayfası, "Terazi". Köprü takılı
  bağlantı noktalarını bildirir, seçim köprüye hemen gider ve oradan denenir. Terazi
  ağırlığı sürekli göndermelidir; komut bekleyen terazi desteklenmez. Aynı bağlantı
  noktasını o sırada başka program kullanamaz.
- `kopru.tarti` (dosyadan terazi, panelde seçim yoksa geçerlidir): `sahte` (`agirlikKg`,
  `kararli`), `dosya` (başka bir programın yazdığı dosyanın son satırı) ve `stdin`
  okuyucuları var. Satır biçimi esnektir (`ST,GS,+  1.250kg`, `1250 g`); `US` içeren
  satır kararsızdır. `"olayGonder": true` ile kararlı ve değişen okuma panele `SCALE`
  olayı olarak gider.
- `kopru.musteriEkrani`: ESC/POS kipindeki VFD direk ekran (ağ üzerinden, iki satır).
  Tanımlı değilse `DISPLAY` komutu `UNSUPPORTED` alır.
- `kopru.akisZamanAsimiSaniye` (90): akışta bu süre veri gelmezse yeniden bağlanır.

### Sürücüler

- **ag**: TCP 9100 (RAW). Bağlantı 3 sn'de kurulamazsa `OFFLINE`; yazıcı veriyi
  15 sn'de almazsa `TIMEOUT`. Basmadan önce durum sorulur (DLE EOT 2/4): kapak açıksa
  `COVER_OPEN`, kağıt bitmişse `PAPER_OUT`. Yanıt vermeyen yazıcıda sorgu atlanır.
  Sorgu baytlarını kağıda basan (ESC/POS olmayan) yazıcıda `"durumSor": false` yazın.
- **usb**:
  - Windows: yazıcıyı Windows'a kurun ve `usbAd` olarak Windows'taki yazıcı adını yazın
    (USB, ağ ya da Bluetooth fark etmez; paylaşım gerekmez). Adları `--yazicilari-bul`
    listeler; `windows\yazici-kur.cmd` hepsini tek adımda kurar. Baytlar yazdırma kuyruğuna
    ham gönderilir. Eski yol için `"yontem": "paylasim"` yazın: `usbAd` paylaşım adı olur
    ve `copy /b` ile `\\localhost\<ad>` adresine gönderilir.
  - Linux: `usbAd` (ya da `yol`) aygıt yolu olmalı (ör. `/dev/usb/lp0`); kullanıcı
    `lp` grubunda olmalı.
  - Diğer sistemlerde `UNSUPPORTED`; ağ yazıcısı kullanın.
- **sahte**: donanımsız deneme. Basılan belgenin metni
  `kasa-ajani-veri/sahte-yazici/<işKimliği>.txt` dosyasına yazılır. `kip`: `success`,
  `paper_out`, `offline`, `timeout`, `flaky` (bir başarılı bir `OFFLINE`);
  `gecikmeMs` ile yavaş yazıcı denenir.

Türkçe harfler CP857 kod sayfasıyla basılır (ESC t 13; Epson ve uyumluları). Kesim
kısmi kesimdir (GS V 66). Logo için işletme logosu, etkin Logo bloğu, “Fişte logo” ayarı, güncel ajan ve GS v 0 destekli ESC/POS yazıcı gerekir. Metin çıktısı görsel içermez.

### Yazdırma nasıl işler

1. İş panelden canlı akışla (SSE) ya da bağlanınca/yeniden bağlanınca bekleyen işler
   çekilerek gelir. Liste alınamazsa akış açıkken 1 saniyeden 30 saniyeye
   kadar artan aralıklarla yeniden istenir.
2. İş önce `yazdirma-kuyrugu` klasörüne yazılır, **sonra** panele "alındı"
   (`RECEIVED`) onayı gider.
3. İş yazıcıya gönderilir; yazıcı başına geliş sırasıyla, farklı yazıcılar aynı anda.
4. Fiziksel gönderimden **sonra** `PRINTED` ya da `FAILED` + hata kodu (`PAPER_OUT`,
   `OFFLINE`, `TIMEOUT`, `COVER_OPEN`, `NO_PRINTER`, `UNSUPPORTED`, `DRIVER_ERROR`)
   gider. Yeniden denemeyi ve yedek yazıcıya aktarmayı panel yönetir; köprü hata
   veren işi kendisi yeniden denemez.
5. Basılan iş kimliği `basilanlar.json` dosyasına yazılır (son 5000 ve onayı bekleyenler). Aynı iş yeniden
   gelirse (bağlantı koptu, ajan yeniden başladı) basılmaz, yalnız `PRINTED` onayı
   gider.
6. Panele ulaşılamazsa onaylar `yazdirma-onay` klasöründe bekler ve bağlantı gelince
   sırayla gönderilir. Yeniden eşleme nedeniyle panelin artık bu köprüye
   ait olmadığını bildirdiği işin onayı atlanır. Bu durum günlükte görünür.
   Eski işin çıktısını fiziksel olarak kontrol edin.
7. Yazma sırasında işlem kapanırsa ya da sürücü aktarımın tamamlandığını doğrulayamazsa
   köprü `DELIVERY_UNKNOWN` bildirir. Aynı iş numarasını sonraki denemelerde de basmaz.
   Önce fiziksel çıktıyı kontrol edin. Gerekiyorsa panelden yeni bir kopya isteyin.
8. Baskı geçmişi okunamazsa veya onay diske kaydedilemezse yazdırma durur. Kayıtları
   silmeden disk alanını, dosya izinlerini ve bağlantıyı kontrol edin. Bozuk kayıt varsa
   desteğe bildirin. Sorun giderildikten sonra köprüyü yeniden başlatın.

Cihaz komutlarının (`DRAWER_OPEN`, `BELL`, `BEEP`, `SCALE_READ`, `DISPLAY`) her birine
yanıt verilir; bilinmeyen türe hemen `UNSUPPORTED` döner.

### Klasörler (köprü)

- `yazdirma-kuyrugu`: alınmış, henüz basılmamış işler
- `yazdirma-onay`: panele gönderilmeyi bekleyen onaylar
- `basilanlar.json`: basılmış iş kimlikleri
- `teslim-belirsiz.json`: fiziksel teslimi belirsiz iş kimlikleri (otomatik silinmez)
- `sahte-yazici`: sahte yazıcının çıktıları, çekmece/zil kayıtları
- `durum.json` içinde `kopru`: terminal anahtarı, son bağlantı

### Sorun giderme

- **"Köprü eşlenmemiş"**: `--kopru-esle <KOD>` çalıştırın. Kodun süresi dolduysa
  panelden yeni kod alın.
- **Akış açılamadı (401)**: terminal panelden silinmiş ya da anahtar iptal edilmiş;
  yeniden eşleyin. Bu sırada onaylar kaybolmaz, `yazdirma-onay` klasöründe bekler.
- **`OFFLINE`**: yazıcının IP'sini (yazıcının kendi ayar fişi), kablo ve gücü kontrol
  edin; kasa bilgisayarından `ping` ile deneyin. Kapı genelde 9100'dür.
- **`PAPER_OUT` / `COVER_OPEN`**: kağıdı takın, kapağı kapatın; panelde
  "yeniden dene" ya da otomatik yeniden deneme işi yeniden gönderir.
- **Türkçe harfler bozuk**: yazıcı CP857'yi desteklemiyor olabilir; yazıcının kod
  sayfası listesine bakın (ESC t 13).
- **Kağıtta anlamsız karakterler en başta**: yazıcı durum sorgusunu desteklemiyor;
  `"durumSor": false`.
- **Windows USB `NO_PRINTER`**: yazıcı adı Windows'takiyle aynı mı? `--yazicilari-bul` ile
  kontrol edin. `"yontem": "paylasim"` kullanıyorsanız paylaşımın açık olduğuna bakın.
- Ayrıntılar `gunluk.log` dosyasında.
