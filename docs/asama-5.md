# 5. aşama: bildirimler, yönetici raporları, KVKK ve güvenlik

Bu aşamada ürün; kişilere olan biteni haber veriyor, yöneticiye özet rapor
çıkarıyor, kişisel verilerin dökümünü ve silinmesini sağlıyor, önemli işlemleri
değiştirilemez biçimde kaydediyor ve giriş uçlarını deneme yağmuruna karşı
koruyor. Dış servis hesabı **açılmadı**: e-posta, SMS ve tarayıcı bildirimi
sürücü olarak hazır ama bir sağlayıcıya bağlı değil.

## Ekranlar

| Adres | Kim için | Ne var |
| --- | --- | --- |
| Üst çubuktaki zil (`/panel`, `/m`) | Herkes | Okunmamış sayısı (dakikada bir yenilenir), son 20 bildirim, tek tek ya da toplu okundu sayma; dokununca ilgili ekran açılır |
| `/panel/raporlar` | `REPORT_VIEW` izni olanlar | Tarih, işletme ve şube filtresiyle mesai, geç kalma/devamsızlık, izin ve görev raporları; her biri CSV olarak indirilir |
| `/panel/gizlilik` | Herkes; alt bölümleri yalnızca sahip | Kişisel veri dökümü ve kullanıcı hesabını silme; sahip için hesabın tüm verisi, hesap kapatma talebi ve işlem kayıtları |
| `/m/verilerim` | Personel (V1) | Kişisel veri dökümü ve kullanıcı hesabını silme |

Hesap kapatılırken panelde uyarı çıkar, sahibe "Kapatmayı geri al" düğmesi
görünür.

## Bildirimler

Uygulama içi bildirim her zaman açık ve hesaba özel (RLS). Bugün üretilenler:

| Olay | Kime |
| --- | --- |
| İzin talebi | O kişinin izinlerini onaylayabilen yöneticiler |
| İzin onayı / reddi | Talep sahibi |
| Görev atama | Atanan kişi (kişi seçilmemiş şube görevinde bildirim gitmez) |
| Görev tamamlandı | Görevi veren |
| Vardiya eklendi, değişti, iptal edildi | Vardiyanın sahibi (kişi değişirse eski ve yeni kişi) |
| Davet kabul edildi | Daveti gönderen |
| Hesap kapatma talebi ve geri alınması | Hesaptaki diğer etkin kişiler |

Bildirim, işlem veritabanına yazıldıktan sonra kanallara gönderilir
(`afterCommit`); işlem geri alınırsa bildirim de çıkmaz. Ek kanallar
`NOTIFICATION_CHANNELS` ile açılır: `email` mevcut e-posta göndericisini
(`MAIL_DRIVER`) kullanır, `webpush` ve `sms` şimdilik yalnızca "bağlı değil"
uyarısı yazar. Yeni sağlayıcı `src/notifications/channels.ts` içindeki
`NotificationChannel` arayüzüyle eklenir.

## Raporlar

Hepsi `GET /reports/...` altında, `REPORT_VIEW` izni ve kişinin kapsamıyla
sınırlı (şube müdürü yalnızca kendi şubelerini görür). Ortak filtreler:
`from`, `to` (YYYY-MM-DD, en çok 366 gün; boşsa son 30 gün), `businessId`,
`branchId`, `membershipId`, `format=csv`.

| Rapor | İçerik |
| --- | --- |
| `attendance` | Kişi başına çalışılan gün, kayıt sayısı, çalışılan ve planlanan süre, fark, açık kalan ve elle düzeltilen kayıt |
| `punctuality` | Vardiya başına zamanında / geç / gelmedi / izinli / erken çıkış; `graceMinutes` (varsayılan 5) |
| `leaves` | Onaylı izin günleri türe göre, bekleyen ve reddedilen talepler |
| `tasks` | Verilen, tamamlanan, geç tamamlanan, açık, süresi geçen görev ve tamamlanma oranı; `groupBy=assignee|branch` |

Günler şubenin saat dilimine göre hesaplanır. CSV dosyaları Excel'in Türkçe
ayarına uygun: UTF-8 BOM, `;` ayırıcı, ondalıkta virgül. `=`, `+`, `-`, `@`
ile başlayan hücrelerin önüne `'` eklenir (CSV formül saldırısı). Her CSV
indirmesi işlem kaydına yazılır.

## KVKK araçları

| Yol | Ne yapar |
| --- | --- |
| `GET /me/export` | Kişinin kendi verileri: profil, onayladığı metinler, her hesaptaki rolü, vardiyaları, mesai kayıtları, görevleri, izinleri, bildirimleri (JSON) |
| `POST /me/delete` | Parolayla kullanıcı hesabını siler (aşağıya bakın) |
| `GET /account/export` | Sahip: hesabın tüm verisi; parola, jeton ve ödeme sağlayıcısı anahtarları hariç |
| `GET /account/closure`, `POST /account/closure`, `POST /account/closure/cancel` | Sahip: hesap kapatma talebi (parola + hesap adı), geri alma |
| `GET /account/audit-logs` | Sahip: işlem kayıtları (`action`, `actorUserId`, `from`, `to`, `before`, `limit`) |

**Hesap kapatma.** Talep verilince hesap `ACCOUNT_DELETION_GRACE_DAYS`
(varsayılan 30) gün salt okunur olur, abonelik yenilenmez, ekibe bildirim
gider. Sahip bu sürede geri alabilir. Süre dolunca
`ACCOUNT_PURGE_INTERVAL_MINUTES` ile açılan zamanlayıcı hesabı ve ona bağlı
bütün kayıtları siler. Kalan tek iz `trial_claims` tablosundaki **özetlenmiş**
telefon/vergi numarası değerleridir; amaç, hesabı silip yeniden açarak
ücretsiz denemeyi tekrar almayı önlemek. Bu, aydınlatma metninde yazılmalı
(avukata sorulacaklar listesinde).

**Kullanıcı hesabını silme.** Kişinin adı "Silinmiş kullanıcı" olur, e-posta
ve telefon silinir, parolası kullanılamaz hale gelir, açık oturumları kapanır,
bütün üyelikleri pasifleşir ve bildirimleri silinir. İşyerinin yasal olarak
saklaması gereken mesai, vardiya ve izin kayıtları **adsız** kalır. Başka
sahibi olmayan ve kapanmakta olmayan bir hesabın sahibi önce o hesabı
kapatmalıdır.

## İşlem kaydı (audit log)

Roller, kişiler, davetler, işletme/şube değişiklikleri, mesai düzeltmeleri,
izin kararları, abonelik işlemleri, veri dışa aktarma, rapor indirme, hesap
kapatma ve kullanıcı silme kaydedilir: kim, ne zaman, hangi IP ve tarayıcıdan,
neyi değiştirdi. Kayıtlar hesaba özeldir (RLS). Uygulamanın veritabanı rolünün
bu tabloda `UPDATE`, `DELETE` ve `TRUNCATE` yetkisi yoktur; kayıtlar yalnızca
eklenebilir. Hesap silinince kayıtları da silinir.

## İstek sınırı

Bellek içinde sabit pencere. Aşılınca `429`, `Retry-After` başlığı ve Türkçe
mesaj döner.

| Uç | Sınır |
| --- | --- |
| `POST /auth/signup` | IP başına saatte 10 |
| `POST /auth/login` | IP başına 15 dakikada 50; IP + e-posta başına 15 dakikada 10 |
| `POST /auth/password/forgot` | IP başına saatte 20; IP + e-posta başına saatte 5 |
| `POST /auth/password/reset` | IP başına 15 dakikada 10 |
| `GET /invitations/preview`, `POST /invitations/accept` | IP başına 15 dakikada 30 / 10 |
| `POST /me/delete`, `POST /account/closure` | Kişi başına 15 dakikada 5 parola denemesi |

E-postalar sınır anahtarında özetlenmiş (SHA-256) tutulur. Nginx arkasında
`TRUST_PROXY=1` verilmezse bütün istekler vekilin adresinden gelmiş sayılır.
Birden fazla API sunucusu çalışacaksa sınır ortak bir depoya (Redis)
taşınmalı; arayüz (`RateLimiter`) buna hazır.

## Yedekleme

`scripts/backup.sh` ve `docs/yedekleme.md`. Yedeğin sunucu dışına nereye
kopyalanacağı Onur'un kararı; betik dış bir depolama hesabı kullanmıyor.

## Ortam değişkenleri

`NOTIFICATION_CHANNELS`, `RATE_LIMIT_ENABLED`, `TRUST_PROXY`,
`ACCOUNT_DELETION_GRACE_DAYS`, `ACCOUNT_PURGE_INTERVAL_MINUTES` (ayrıntı
`apps/api/.env.example` içinde).

## Yayından önce Onur'da kalanlar

- E-posta servisi (bildirim ve parola sıfırlama e-postaları için) ve
  istenirse SMS sağlayıcısı.
- Yedeklerin sunucu dışında saklanacağı yer.
- Avukat: aydınlatma metnine saklama süreleri, silinen kullanıcının adsız
  kalan mesai kayıtları, deneme kötüye kullanımı için tutulan özet değerler,
  işlem kayıtlarındaki IP adresleri.
