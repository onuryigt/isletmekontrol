# İndirme merkezi

Firma panelinde **İndirme merkezi** (`/panel/indirme`) sayfası, firmanın
kullanabileceği bütün istemcileri tek yerde toplar: Windows kasa kurulumu
(`Kasa-Kurulum-Windows-x64.zip`: KasaSube ve KasaDestek), Android kasa
telefonu (arayan numara) ve personel uygulaması. İleride eklenecek garson ve
patron uygulamaları da aynı yoldan yayımlanır; yeni ürün için kod değişikliği
gerekmez, yalnız yeni bir ürün anahtarı girilir.

## Ne görünür, kim indirir

- Her hesap üyesi listeyi görür. Ürün başına güncel sürüm kart olarak çıkar:
  ad, platform, sürüm, yayın tarihi, boyut, kurulum adımları, SHA-256
  (kopyala düğmesiyle) ve **İndir**. Eski yayındaki sürümler kartta açılır
  listede durur.
- Sürüm bir market ürününe bağlanabilir (`requiredSku`: modül anahtarı ya da
  market entegrasyonu, ör. `POS`, `ANDROID_CALLER_ID`). O ürünün gerektirdiği
  modüller hesapta **çalışmıyorsa** (satın alınmamış ya da kapalı) kart
  kilitli görünür: "Bu uygulama X modülüyle gelir". İndirme ucu da
  `403 MODULE_DISABLED` döner. Denetim `marketRequirements` ile yapılır;
  yani bir modül satın alınıp açıldığında ona bağlı uygulama kendiliğinden
  açılır, ayrı bir satın alma kaydı yoktur.
- Varsayılan bağlar: `windows-kasa` → `POS`, `android-kasa-telefonu` →
  `ANDROID_CALLER_ID` (POS ve SALES ister), `android-personel` → yok
  (herkes). Yayımlarken değiştirilebilir.
- Android kartında **Telefona kur** QR gösterir. QR dosyaya değil, panelin
  bu sayfasına (`/panel/indirme?urun=<anahtar>`) götürür; telefonda oturum
  açmak gerekir.

## İndirme nasıl yetkilendirilir

Panel oturum jetonunu başlıkta taşır; tarayıcının kendi indiricisi başlık
gönderemez. Bu yüzden:

1. Panel `POST /downloads/:id/link` ile kısa ömürlü bağlantı ister. Sunucu
   sürümün yayında olduğunu ve modül hakkını denetler.
2. Dönen bağlantı (`/api/downloads/file/<jeton>`) **120 saniye** geçerlidir;
   jeton sürüme, hesaba ve kişiye bağlıdır, `JWT_SECRET`'tan türetilmiş ayrı
   anahtarla imzalıdır.
3. Dosya istenince sunucu yeniden denetler: kişi hâlâ hesabın etkin üyesi mi,
   sürüm hâlâ yayında mı, modül hakkı sürüyor mu. Süresi dolmuş bağlantı
   `410`, değiştirilmiş bağlantı `404` döner.
4. Dosya akışla gönderilir (belleğe alınmaz). Başlıklar:
   `Content-Disposition: attachment`, `X-Checksum-Sha256`, `nosniff`,
   `Cache-Control: private, no-store`.

Her indirme hesabın işlem kaydına `download.downloaded` olarak yazılır (kim,
ne zaman, hangi sürüm ve SHA-256). Panelde **İşlem geçmişi** sayfasında görünür.

## Sürüm nasıl yayımlanır

Yükleme ve yayın yalnız platform yöneticisine (`ADMIN`, iki adımlı oturum)
açıktır. Firma kullanıcısı, destek ve operasyon ekibi yükleyemez; veritabanı
politikası da yönetici olmayan yazmayı reddeder.

### Yönetim ekranından

**Yönetim → İndirme merkezi** (`/yonetim/indirmeler`):

1. **Yeni sürüm**: bilinen üründen seçin ya da yeni ürün anahtarı girin;
   ad, kısa açıklama, sürüm, kurulum adımları (satır başına bir adım) ve
   gereken modül.
2. **Dosya yükle**: `.zip`, `.apk`, `.exe` ya da `.msi`. Dosya ham gövdeyle
   akarak gelir; sunucu boyutu ve SHA-256'yı kendisi hesaplar, ilk baytların
   uzantıyla uyuştuğunu denetler. Dosya yalnız taslağa yüklenir; yeniden
   yüklemek eskisinin yerine geçer.
3. **Yayımla**: sürüm ürünün güncel sürümü olur; öncekiler "eski sürümler"
   listesine iner.
4. Hatalı sürüm **Geri çek** (gerekçe zorunlu): listeden düşer, verilmiş
   bağlantılar da çalışmaz; varsa önceki yayındaki sürüm güncel olur. Geri
   çekilen sürüm yeniden yayımlanmaz, yeni sürüm numarası açılır. Yalnız
   taslak silinir.

Uçlar: `GET/POST /platform/downloads`, `PATCH /platform/downloads/:id`,
`PUT /platform/downloads/:id/file?ad=<dosya adı>` (gövde:
`application/octet-stream`), `POST .../publish`, `POST .../withdraw`,
`DELETE /platform/downloads/:id`. Her işlem platform işlem kaydına yazılır.

### Komut satırından (sunucuda)

`apps/api/scripts/download-release.js` tablo sahibi bağlantısıyla
(`DATABASE_URL`) çalışır, dosyayı akışla kopyalar ve SHA-256'yı hesaplar:

```sh
node scripts/download-release.js yayinla ./Kasa-Kurulum-Windows-x64.zip --urun windows-kasa --surum 1.4.2
node scripts/download-release.js yayinla ./kasa-telefonu.apk --urun android-kasa-telefonu --surum 0.9.0 --not-dosyasi notlar.txt
node scripts/download-release.js liste
node scripts/download-release.js geri-cek --urun windows-kasa --surum 1.4.1 --gerekce "Hatalı paket"
```

Bilinmeyen ürünlerde `--platform`, `--ad`, `--aciklama` da verilir.
`--modul yok` gereksinimi kaldırır, `--guncel-degil` güncel sürümü
değiştirmeden yayımlar.

Canlıda `migrate` servisi `uploads` birimini bağlamaz; betiği çalıştırırken
birimi ve dosyayı bağlayın (birim adı compose proje adıyla başlar,
`docker volume ls` ile bakın):

```sh
docker compose run --rm -e UPLOAD_DIR=/data/uploads \
  -v <proje>_uploads:/data/uploads -v "$PWD/dist:/dist:ro" \
  migrate node scripts/download-release.js yayinla /dist/Kasa-Kurulum-Windows-x64.zip --urun windows-kasa --surum 1.4.2
```

## Dosya nerede durur

```
<UPLOAD_DIR>/platform/releases/<sürüm kimliği>.bin
```

Canlıda `UPLOAD_DIR=/data/uploads` (`uploads` Docker birimi). Diskteki ad
yalnız veritabanının ürettiği UUID'dir; yöneticinin verdiği dosya adı
temizlenip yalnız indirme adı olarak kullanılır. Yükleme önce aynı klasörde
geçici dosyaya (`.yukleniyor-*`) yazılır, kayıt işlendikten sonra yerine
taşınır. Klasör web sunucusundan açık sunulmaz.

Varsayılan en büyük dosya 200 MB'tır (`DOWNLOAD_MAX_MB`, 1–1024). Yavaş
bağlantıda büyük yüklemelerde Node'un istek süresi (varsayılan 300 sn)
dolabilir; gerekirse sunucudan komut satırıyla yayımlayın.

Geri çekilen sürümün dosyası kayıt için diskte kalır; yalnız taslak
silindiğinde dosyası da silinir.

## Yedeğe dahil mi

- Sürüm kayıtları (`download_releases`) veritabanı yedeğindedir.
- Dosyalar `uploads` birimindedir. Yedek servisi (`deploy/backup/yedek.sh`)
  bu birimin tamamını `fotograf_<tarih>.tar.gz` arşivine aldığı için sürüm
  dosyaları da **yedeğe dahildir**. Her yayımlanan paket (200 MB'a kadar) her
  günlük arşivde yeniden yer kaplar; saklama süresi `BACKUP_KEEP_DAYS`.
  Paketler derleme çıktısından yeniden üretilebildiği için ileride arşivden
  `platform/releases` hariç tutulabilir (henüz yapılmadı).
- Geri yüklemede veritabanı ve `uploads` arşivi birlikte açılmalı; yalnız
  veritabanı geri yüklenirse kart görünür ama indirme "dosya sunucuda
  bulunamadı" der.

## Veri modeli

`download_releases` platform tablosudur (hesaba ait değil). Satır düzeyi
güvenlik açık ve zorunlu: yayındaki satırı herkes okur; taslak ve geri
çekilen yalnız platform yöneticisine görünür; yazma yalnız yöneticiye.
`rls-coverage` testindeki platform tabloları listesine eklidir. Ürün başına en
çok bir "güncel" sürüm (kısmi tekil dizin); ürün + sürüm tekildir.
