# 11. aşama: sessiz saatler ve e-posta bildirimleri

Telefon ve e-posta bildirimleri artık sessiz saatlere uyar. Sessiz saatler
kişinin kendisi ve şube için ayrı ayrı girilir, saat diliminde çalışır ve gece
yarısını geçebilir (ör. 22:00 – 08:00). Uygulama içi bildirimler her zaman
hemen görünür; sessiz saat yalnızca dış kanalları (telefon, e-posta) bekletir.
E-posta yeni bir kanal olarak eklendi; gerçek bir e-posta hesabı açılmadı,
varsayılan sağlayıcı e-postaları yalnızca sunucu günlüğüne yazar.

## Gece yarısını geçen şube saatleri

`PUT /sales-targets/:branchId` artık kapanışı açılıştan küçük saatleri kabul
eder (ör. açılış 18, kapanış 2). Kural: açılış ve kapanış aynı olamaz.

- İş günü açılış günüdür: 18:00 – 02:00 açık bir şubede gece 01:30'daki satış
  bir önceki takvim gününün hedefine sayılır.
- Günlük hedef kontrolü ve gün içi uyarılar (hedefin gerisinde, satış yok) bu
  iş gününe göre çalışır.
- `intradayFromHour` verilmezse açık saatlerdeki 13:00, değilse açılıştan bir
  saat sonrası kullanılır.
- Satış raporları takvim günüyle kalmaya devam ediyor (bilinen sınır).

## Kişinin sessiz saatleri

`GET /notifications/preferences` şunları da döndürür:

- her bildirim türü için `email` (e-postayla gelsin mi),
- `emailEnabled` (sunucuda e-posta kanalı açık mı),
- `quietHours`: `{ enabled, start, end, timeZone, mode }`.

`PUT /notifications/preferences` gövdesi `{ categories?, quietHours? }`.
Verilmeyen kısım değişmez. Saatler `SS:DD`, saat dilimi IANA adı
(ör. `Europe/Istanbul`). `mode`:

- `DIGEST`: sessiz saatte gelenler bekletilir, bitince tek özet olarak gider
  (telefonda bir bildirim, e-postada bir özet e-postası; tek bildirimse olduğu
  gibi gider).
- `SKIP`: sessiz saatte gelenler dış kanala hiç gitmez.

Ekranlar: web **Bildirim ayarları** penceresi (E-postada sütunu, Sessiz
saatler bölümü), mobil **Bildirim ayarları** ekranı.

## Şubenin sessiz saatleri

- `GET /notifications/branch-quiet-hours/:branchId`
- `PUT /notifications/branch-quiet-hours/:branchId` gövde
  `{ enabled, useOpenHours, start, end, mode }`

`BRANCH_UPDATE` izni ve o şubeyi kapsayan yetki gerekir; değişiklik denetim
kaydına `branch.quiet_hours_set` olarak düşer. `useOpenHours: true` ise şube
kapalıyken (ciro hedefindeki çalışma saatlerinin dışında) sessizdir; çalışma
saatleri gece yarısını geçiyorsa sessiz aralık buna göre hesaplanır. Saatler
şubenin saat dilimindedir (şubede yoksa işletmeninki).

Şubeye bağlı bildirimler (satış uyarıları, vardiya, görev) hem kişinin hem
şubenin sessiz saatine bakar. Biri `SKIP` ise gönderilmez; ikisi de `DIGEST`
ise geç biten sessiz saatin sonunda gider.

Ekran: **Panel → Şubeler → şube kartındaki zil simgesi**.

## Kuyruk

Bekletilen bildirimler `notification_outbox` tablosuna yazılır. Kuyruk döngüsü
zamanı gelenleri alır, sessiz saati yeniden kontrol eder (ayar değiştiyse yeni
saate erteler) ve gönderir. 48 saatten eski kayıtlar gönderilmeden silinir.
Kişi hesabını silerse kuyruktaki kayıtları da silinir.

## E-posta

Kanal `NOTIFICATION_CHANNELS` içine `email` yazılınca açılır. E-posta
sağlayıcısı uygulamanın geri kalanından bağımsız bir arayüzün arkasında:

| `MAIL_DRIVER` | Gerekenler |
| --- | --- |
| `log` (geliştirmede varsayılan) | yok; e-postayı günlüğe yazar |
| `none` (canlıda varsayılan) | yok; e-posta gönderilmez |
| `smtp` | `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` |
| `resend` | `RESEND_API_KEY` |
| `postmark` | `POSTMARK_SERVER_TOKEN`, isteğe bağlı `POSTMARK_MESSAGE_STREAM` |
| `brevo` | `BREVO_API_KEY` |

`log` ve `none` dışındakiler için `MAIL_FROM` zorunlu
(ör. `İşletme Paneli <bildirim@alanadi.com>`), `MAIL_REPLY_TO` isteğe bağlı.
`APP_NAME` e-postalardaki ürün adını, `APP_URL` bağlantıların adresini verir.

Türkçe şablonlar (`src/mail/templates.ts`), düz metin ve HTML birlikte:
parola sıfırlama, ekibe davet (artık davet e-postası da gönderilir, ekranda
gidip gitmediği yazar), tek bildirim ve sessiz saat özeti.

## Sunucu ayarları

| Değişken | Öneri |
| --- | --- |
| `NOTIFICATION_OUTBOX_INTERVAL_MINUTES` | 5 (boşsa kuyruk çalışmaz) |
| `NOTIFICATION_CHANNELS` | ör. `push,email` |
| `MAIL_DRIVER`, `MAIL_FROM` ve sağlayıcı anahtarı | sağlayıcı seçilince |

Yeni migration: `20261221000000_quiet_hours_email`. Uygulama rolü için
`scripts/apply-app-role.js` yeniden çalıştırılmalı (kuyruk fonksiyonu yetkisi).

## Bilinen sınırlar

- SMTP, Resend, Postmark ve Brevo bağdaştırıcıları sahte sunucularla test
  edildi; gerçek hesapla denenmedi.
- Kişinin saat dilimi listesi web'de sık kullanılanlarla sınırlı; mobilde
  değiştirilemez (web'den girilir).
- Satış raporları takvim gününe göre.
