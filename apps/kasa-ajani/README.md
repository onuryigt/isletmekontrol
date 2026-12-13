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

## Panelden duraklatma

Kaynak panelden duraklatılırsa ajan çalışmayı ve kalp atışını sürdürür, veri
kuyrukta bekler. Panelde "Yeniden aç" denince sırayla gönderilir.
