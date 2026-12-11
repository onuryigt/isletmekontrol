# 12. aşama: ilk kurulum sihirbazı ve e-posta doğrulama

Yeni müşteri kayıt olduktan sonra panelde adım adım bir kurulum sihirbazı
açılır; kayıtta e-posta adresi doğrulanır. Gerçek bir e-posta hesabı açılmadı:
varsayılan sağlayıcı e-postaları sunucu günlüğüne yazar (11. aşama).

## E-posta doğrulama

- Kayıtta 6 haneli bir kod ve tek kullanımlık bir bağlantı
  (`/eposta-dogrula#…`) e-postayla gider. İkisi de 60 dakika geçerlidir ve
  bir kez kullanılır; yeni kod istenince eskisi geçersiz olur.
- Kod başına 5 yanlış deneme; sonra yeni kod istenmelidir.
- Yeni kod için en az 60 saniye beklenir; saatte en fazla 5 kod gönderilir.
  Ayrıca IP ve kişi başına istek sınırı vardır.
- Uçlar: `GET /auth/email/verification` (durum), `POST /auth/email/verification`
  (yeni kod), `POST /auth/email/verify` (`{ code }`), `POST /auth/email/verify-link`
  (`{ token }`, giriş gerekmez).
- `user` nesnesinde artık `emailVerified` ve `emailVerifiedAt` var.

### Doğrulanmamış hesap ne yapabilir

- Giriş yapar, paneli ve kurulum sihirbazını kullanır, işletme ve şube
  bilgilerini girer, satış kaynağı ekler; deneme süresi işler.
- Yapamaz (403, `code: EMAIL_NOT_VERIFIED`): ekip daveti göndermek, abonelik
  başlatmak ya da değiştirmek, yeni hesap açmak.
- Bildirim e-postası almaz (uygulama içi bildirimler gelir).
- Davetle katılan yeni kişi ve parolasını e-postadaki bağlantıyla sıfırlayan
  kişi doğrulanmış sayılır (e-postanın sahibi oldukları görülmüş olur).
- Bu aşamadan önce açılmış hesaplar doğrulanmış sayıldı.

## Kurulum sihirbazı (yalnızca hesap sahibi)

Adımlar: e-posta doğrulama (ayrı satır), işletme bilgileri, ilk şube (adres,
konum, giriş-çıkış çemberi, çalışma saatleri), ekip daveti, satışların yolu.

- Her adım atlanabilir; sihirbaz kaldığı yerden (ilk yapılmamış, yoksa ilk
  atlanan adımdan) açılır.
- Hiçbir adıma dokunulmamışsa panel ilk açılışta sihirbazı kendiliğinden açar.
- Panelin genel bakışında kurulum kartı: ilerleme çubuğu, adım listesi,
  "Kuruluma devam et" ve "Kartı gizle". Kurulum tamamlanınca kart kalkar.
  Hesap sahibi olmayan yöneticiler eski kısa "Başlarken" listesini görür.
- Çalışma saatleri şubenin ciro hedefi kaydına yazılır (tutarlar 0, hedef
  yok); gece yarısını geçen saatler desteklenir.
- Ekip adımı, en az bir davet gönderilince ya da hesapta başka kişi varken
  tamamlanır. Davet için e-posta doğrulanmış olmalı; sihirbaz kodu aynı yerde
  sorar.
- Satışlar: "kasa programımdan" seçilirse "Kasa bağlantısı" kaynağı ve ilk şube
  için bağlantı anahtarı açılır (anahtar yalnızca o an gösterilir); "dosya"
  seçilirse ilk şubeye yazan "Satış dosyası" kaynağı açılır; "şimdilik geç"
  adımı atlar.
- Uçlar: `GET /onboarding`, `PUT /onboarding/business`, `PUT /onboarding/branch`,
  `POST /onboarding/team/complete`, `PUT /onboarding/sales`,
  `POST /onboarding/steps/:step/skip`, `POST /onboarding/dismiss`,
  `POST /onboarding/resume`.

## Veritabanı

- `users.email_verified_at` (mevcut kişiler kayıt tarihleriyle doldurulur).
- `email_verifications` (genel tablo; kişiye bağlı, hesaba değil).
- `account_onboarding` (hesaba bağlı, satır düzeyi güvenlik açık).

## Yayına alırken

- Gerçek e-posta servisi bağlanmadan kayıt olanlar kodu alamaz; sunucu
  günlüğünden okunabilir. Yayından önce bir e-posta servisi seçilmeli
  (11. aşamadaki öneriler).
