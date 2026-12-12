# 13. aşama: canlıya çıkış hazırlığı

Ürün artık boş bir sunucuya tek komutla kurulabilir. Sunucu kiralanmadı, alan
adı alınmadı, dış hesap açılmadı; kurulum adımları ve alan adı ayarları
`docs/canliya-cikis.md` içinde.

## Eklenenler

- **Üretim kurulumu (`deploy/`):** Docker Compose ile PostgreSQL 16,
  `migrate` (rol + migration + yetkiler, her açılışta), API, web (Caddy) ve
  yedek servisi. Veritabanı ve API dışarıya port açmaz; yalnızca 80/443.
- **Otomatik HTTPS:** Caddy, Let's Encrypt sertifikasını alır ve yeniler; HTTP
  HTTPS'e yönlenir. Web arayüzü kökte, API `/api` altında (geliştirmedeki Vite
  vekiliyle aynı düzen). HSTS, `nosniff`, `X-Frame-Options`, `Referrer-Policy`
  ve `Permissions-Policy` başlıkları; `index.html` ve hizmet çalışanı
  önbelleklenmez, özetli dosyalar bir yıl önbelleklenir.
- **Sağlık uçları:** `GET /health` ve `GET /health/ready` (veritabanı; 503
  döner, hata ayrıntısı sızdırmaz). Giriş istemez. Docker sağlık kontrolü, Caddy
  ve dış izleme bunlara bakar.
- **Uygulama rolü kurulumu:** `apps/api/scripts/ensure-app-role.js` kısıtlı
  rolü oluşturur ya da parolasını günceller (`NOSUPERUSER NOBYPASSRLS`);
  ardından `db:migrate` yetkileri verir. API'ye veritabanı sahibi parolası
  hiç verilmez (`api.env` ayrı dosya).
- **Zamanlayıcılar açık:** ciro hedefi 15 dk, bildirim/e-posta kuyruğu 5 dk,
  hesap silme taraması 60 dk. Abonelik yenilemesi ödeme sağlayıcısı gelene kadar kapalı.
- **Günlük yedek servisi (`yedek` komutu):** her gün 03:30 (İstanbul) ve açılışta
  yedek, 14 gün saklama, `.sha256` özeti, isteğe bağlı GPG şifreleme, isteğe
  bağlı rsync/SSH ile sunucu dışı kopya (hedef ayardan, karar Onur'da),
  son başarılı yedek 26 saatten eskiyse servis sağlıksız görünür.
- **Geri yükleme denemesi (`scripts/restore-test.sh`, `yedek dene`):** yedeği
  geçici veritabanına açar; özet, eksiksiz geri yükleme, migration kaydı,
  tablo ve satır düzeyi güvenlik sayısı, isteğe bağlı satır sayısı karşılaştırması.
- **Gerçek geri yükleme (`yedek geri-yukle`):** yalnızca boş veritabanına
  yükler, dolu veritabanının üzerine yazmayı reddeder.
- **Uçtan uca kurulum denemesi (`deploy/smoke-test.sh`, CI'da her PR'da):**
  imajları derler, `localhost` ile kurar; HTTPS yönlendirmesi, web, güvenlik
  başlıkları, sağlık, kayıt ve giriş; yedek + geri yükleme denemesi (satır
  sayıları birebir); şifreli yedek ve sunucu dışı kopya; veritabanını silip
  yedekten dönme ve aynı kişiyle yeniden giriş.
- `scripts/backup.sh`: özet dosyasına yalnızca dosya adı yazılır (yedek başka
  makineye taşınınca da doğrulanabilir).

## Bilinçli olarak yapılmayanlar

- **Redis:** kod kullanmıyor; tek sunucuda istek sınırı bellek içinde yeterli.
  İkinci API sunucusunda gerekir.
- **Sunucu dışı yedek yeri, e-posta servisi, dış izleme:** hesap ve ücret
  gerektirir, Onur'un kararı. Ayarları hazır.
- **Otomatik dağıtım (GitHub'dan sunucuya):** sunucu belli olunca eklenebilir;
  şimdilik `git pull && docker compose up -d --build`.

## Ortam değişkenleri

`deploy/.env.example` (kurulum) ve `deploy/api.env.example` (API). API'nin
bütün seçenekleri hâlâ `apps/api/.env.example` içinde açıklanıyor.
