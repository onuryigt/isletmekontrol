# 28. aşama: dönen QR ile giriş-çıkış ve kiosk

Bu aşamada giriş-çıkışa ikinci bir yol eklendi. Şubede duran bir tablet ya
da ekran (**kiosk**) sürekli değişen bir QR gösteriyor. Personel bu QR'ı
telefonundan okutuyor; içerideyse çıkış, değilse giriş yapılıyor.

Telefondan konumla giriş-çıkış (3. aşama) olduğu gibi duruyor. QR ek bir
yöntem; ikisi birlikte kullanılabilir. Örneğin QR ile giren biri
uygulamadan çıkış yapabilir.

## Ekranlar

| Kim | Nerede | Ne yapar |
| --- | --- | --- |
| Yönetici (giriş-çıkış yönetme izni) | Panel › Giriş-çıkış › **Kiosk ve QR** (`/panel/giris-cikis/kiosk`) | Şubeye kiosk ekler, eşleştirme kodu alır, adını değiştirir, cihazı değiştirir, kioskı kaldırır |
| Kiosk cihazı (oturum yok) | `/kiosk` | Bir kez kodla eşleşir, sonra yalnızca o şubenin dönen QR'ını, saati ve tarihi gösterir. "Tam ekran" düğmesi var |
| Personel (web/PWA) | Giriş-çıkış ekranında **Kiosk QR'ı ile giriş/çıkış** ya da `/m/qr` | Kamerayı açıp QR'ı okutur. Telefonun kendi kamerasıyla okutulursa açılan bağlantı aynı sayfaya gelir ve kayıt hemen gönderilir |
| Personel (Expo uygulaması) | Giriş - çıkış › **Kiosk QR'ı ile giriş/çıkış** | Uygulama içi kamerayla okutur |
| Yönetici | Panel › Giriş-çıkış listesi | QR ile yapılan kayıtlar **QR** etiketiyle görünür |

Menüye yeni bir satır eklenmedi; kiosk sayfasına giriş-çıkış sayfasının
üstündeki düğmeyle gidiliyor.

## Kiosk kurulumu

1. Yönetici panelde **Kiosk ekle** der, şubeyi seçer, bir ad verir
   (ör. "Kapı yanı tablet").
2. Ekranda `ABCD-2345` biçiminde 8 karakterlik bir kod çıkar. Kod
   15 dakika geçerli, tek kullanımlık ve yalnızca bu pencerede gösterilir.
3. Kiosk olacak cihazda `/kiosk` adresi açılır, kod girilir. Cihaz kendi
   anahtarını tarayıcıda saklar ve QR göstermeye başlar.
4. **Cihazı değiştir** (ya da yeni kod) eski cihazın eşleşmesini hemen
   kaldırır; yeni cihaz kodu girene kadar QR gösterilmez.
5. **Kaldır**: kiosk QR göstermeyi bırakır, gösterdiği son QR da geçersiz
   olur. Kaldırılan kiosk listede görünmez.

Kiosk cihazı kimsenin oturumunu kullanmaz. Aynı tarayıcıda bir kişinin
oturumu açık olsa bile kiosk kendi anahtarıyla çalışır; eşleşme kalkınca
yalnızca kod ekranına döner, kişinin oturumu kapanmaz.

## QR nasıl çalışır

- QR'ın içeriği `https://<alan>/m/qr#K1.<kiosk>.<adım>.<imza>`
  biçimindedir. İmza sunucunun gizli anahtarından türetilen ayrı bir
  anahtarla (HMAC-SHA256) atılır; dışarıdan üretilemez.
- QR her **20 saniyede** değişir. Okutma anında geçerli adım ve bir önceki
  adım kabul edilir, yani bir QR en fazla **40 saniye** işe yarar. İleri
  tarihli adım kabul edilmez. Kiosk, cihaz saatine değil sunucu saatine
  göre yenilenir.
- QR kiosk cihazına, kiosk da tek şubeye bağlıdır. Kayıt kioskun
  şubesine yazılır.
- Kontroller sırasıyla: imza ve süre; kiosk bu hesaba ait mi (başka
  hesabın QR'ı görünmez, "başka işletmeye ait" denir); kiosk kaldırılmış
  mı; kişi o şubede çalışıyor mu; hesap salt okunur mu.
- Konum istenmez. Şube doğrulaması QR ile yapılır: QR yalnızca o şubedeki
  ekranda görünür ve kısa sürede geçersiz olur. Şubede konum zorunlu olsa
  bile QR ile giriş konumsuz kabul edilir. Telefon konum gönderirse
  mesafe kayda yazılır.

Sonuç kuralları:

- Açık kaydı yoksa giriş, aynı şubede açık kaydı varsa çıkış yapılır.
- Başka şubede açık kaydı varsa işlem durur ("önce oradan çıkış yapın").
- Aynı kişi 60 saniye içinde ikinci kez okutursa (ör. giriş yaptıktan
  hemen sonra yanlışlıkla tekrar) çıkış yapılmaz, "az önce okuttunuz"
  denir.
- Kayıtta `clockInMethod` / `clockOutMethod` alanları `APP` ya da `QR`
  olur; kiosk kimliği de saklanır. Eski kayıtlar `APP` sayılır.

## Güvenlik notları

- **Fotoğrafla paylaşma:** QR'ın fotoğrafı en fazla 40 saniye işe yarar.
  Bu süre içinde şubedeki birinin anlık gönderdiği fotoğrafı engellemek
  mümkün değil; bunu bilerek kabul ettik (kioskun karşısında birinin
  durması gerekiyor). Gerekirse sonraki adım: kiosk kamerasıyla yüz/fotoğraf
  ya da adımı kısaltmak.
- Eşleştirme kodu ve cihaz anahtarı veritabanında yalnızca SHA-256 özeti
  olarak tutulur. Cihaz anahtarı `ikk_` ile başlar, listede yalnızca ilk
  karakterleri görünür.
- Oturumsuz uçlar (`POST /kiosk/pair`, `GET /kiosk/qr`) kodu/anahtarı dar
  kapsamlı iki veritabanı fonksiyonuyla (`kiosk_pairing_resolve`,
  `kiosk_device_resolve`, SECURITY DEFINER) çözer, sonra işi hesabın
  satır güvenliği (RLS) bağlamında yapar. `kiosk_devices` tablosu diğer
  tablolar gibi hesap bazında RLS'li.
- Hız sınırları: eşleştirme IP başına 15 dakikada 20, QR yenileme IP başına
  15 dakikada 900, okutma kişi+IP başına 15 dakikada 30.
- Yönetici işlemleri (ekle, ad, kod, eşleşme, kaldır) denetim kaydına
  yazılır.

## API

| Uç | İzin | Not |
| --- | --- | --- |
| `GET /kiosks?branchId=` | Giriş-çıkış yönetme | Yetkili olunan şubelerin kioskları |
| `POST /kiosks` | Giriş-çıkış yönetme | `{ branchId, name }` → kiosk + eşleştirme kodu |
| `PATCH /kiosks/:id` | Giriş-çıkış yönetme | `{ name }` |
| `POST /kiosks/:id/pairing-code` | Giriş-çıkış yönetme | Yeni kod; eski cihaz düşer |
| `POST /kiosks/:id/revoke` | Giriş-çıkış yönetme | Kaldırır |
| `POST /kiosk/pair` | Oturumsuz | `{ code }` → `{ deviceToken, kiosk }` |
| `GET /kiosk/qr` | `Authorization: Bearer ikk_…` | QR (SVG), içerik, sunucu saati, yenileme ve bitiş zamanı |
| `POST /attendance/qr` | Kendi giriş-çıkışı | `{ token, action?: 'auto' \| 'in' \| 'out' }` → `{ action, record }` |

Hata kodları: `QR_INVALID`, `QR_EXPIRED`, `QR_OTHER_ACCOUNT`,
`QR_OTHER_BRANCH`, `QR_KIOSK_REVOKED`, `QR_DUPLICATE`, `ALREADY_IN`,
`NOT_IN`, `OPEN_ELSEWHERE`, `KIOSK_PAIRING_INVALID`, `KIOSK_NOT_PAIRED`,
`KIOSK_BRANCH_CLOSED`, `ACCOUNT_READ_ONLY`.

## Kurulum notu

- Yeni göç: `20261231100000_kiosk_qr` (tablo, alanlar, RLS, iki fonksiyon).
  Göçten sonra `apps/api/scripts/apply-app-role.js` yeniden çalışmalı;
  uygulama rolüne iki fonksiyonun çalıştırma izni verilir. Normal yayın
  akışı (migrate servisi) bunu zaten yapıyor.
- QR imza anahtarı `JWT_SECRET`'tan türetilir; ayrı bir ortam değişkeni
  gerekmez. `JWT_SECRET` değişirse ekrandaki QR'lar 40 saniye içinde
  kendiliğinden yenilenir, kioskların yeniden eşleşmesi gerekmez.
- QR içindeki bağlantı `APP_URL` ile kurulur; test ve canlıda doğru alan
  adı olmalı.
- Expo uygulamasına `expo-camera` eklendi (kamera izni metni `app.json`'da).
  Mağaza derlemesinde iOS kamera izni açıklaması gösterilir.
- Web'de sayfa içi okuma tarayıcının kendi okuyucusunu (BarcodeDetector),
  yoksa `jsqr` kütüphanesini kullanır. iPhone'da Safari'de kamera izni
  sorulur; istenirse telefonun kendi kamerasıyla okutmak da çalışır.

## Henüz yok

- Kiosk cihazında yüz ya da fotoğraf doğrulama.
- Kioskun kapalı/çevrim dışı kaldığında yöneticiye bildirim (son görülme
  zamanı listede görünüyor).
- QR ile mola başlat/bitir (29. aşama).
- Personelin hangi yöntemi kullanabileceğini şube bazında sınırlama
  (ör. "bu şubede yalnızca QR").
