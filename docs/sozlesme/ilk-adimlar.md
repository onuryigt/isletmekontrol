# İlk adımlar, kayıt ve bağlantı denetimi: ekran sözleşmesi

Sunucu ve ekran hazır (`apps/web/src/pages/panel/FirstSteps.tsx`, `pages/auth`). Kayıtta il ve ilçe henüz sorulmaz.

## İlk adımlar (`GET /onboarding`, hesap sahibi)

```json
{ "activation": { "printers": { "total": 2, "untested": 1 }, "firstSale": { "at": "2026-12-25T09:10:00.000Z", "isNew": true } } }
```

**Yetenek bayrağı:** `activation` alanı.

- `printers.untested`: hiç çıktı vermemiş yazıcı. 0 değilse adım "denenmedi" görünür. `total: 0` ise adım gösterilmez.
- `firstSale: null`: daha gerçek satış yok. İptal edilen, tamamı iade edilen ve kurulum sihirbazı sürerken yapılan deneme satışı sayılmaz.
- `isNew: true` iken kutlama gösterilir; kapanınca `POST /onboarding/first-sale/seen` çağrılır. Hesapta bir kez çıkar. 7 günden eski ilk satış ve salt okunur destek görüntülemesi için hep `false`.

Şubenin denetim listesinde (`GET /pos/onboarding/:branchId/readiness`) denenmemiş yazıcı artık `missing` döner. Zorunlu değildir, deneme satışını engellemez.

## Kurulumu süren işletme (`GET /me/access`)

`setupInProgress: true`: hesap sahibi kurulumu bitirmedi. Yalnız çalışana döner; sahipte `false`. Bilgi bandı içindir, ekran kilitlenmez. Kurulum bitince, kapatılınca, ilk gerçek satış yapılınca ya da hesap 30 günü geçince kalkar.

## Kayıt

1. Form açılınca `GET /auth/signup/form` → `{ "formToken": "..." }`; kayıtla geri gönderilir.
2. `referralNote`: ekranda görünmeyen metin alanı. `tabindex="-1"`, `autocomplete="off"`, `aria-hidden` olmalı; görünür bir etiketi olmaz. Doluysa kayıt reddedilir.
3. İsteğe bağlı `city` ve `district` (en çok 60 karakter) işletmeye yazılır. `POST /accounts` ve `PUT /onboarding/business` de alır. `PUT /onboarding/business` ayrıca `companyType`, `phone` ve `contactEmail` alır; kurallar `PATCH /businesses/:id` ile aynıdır, gönderilmeyen alan değişmez, `null` ya da boş metin siler. `GET /onboarding` yanıtında `business.companyType` alanı yoksa sunucu eskidir, sihirbaz bu üç alanı sormaz.

Reddedilen kayıt `400` "Kayıt tamamlanamadı. Birkaç saniye bekleyip yeniden deneyin." döner; neden yazılmaz. Form açıldıktan sonra 3 saniyeden kısa sürede gelen kayıt da böyledir. `formToken` göndermeyen eski form etkilenmez.

## Bağlantı denetimi

- `POST /auth/password/reset/check` `{ "token" }` → `{ "valid": true }`. Süresi dolmuş, kullanılmış ve uydurma bağlantı aynı yanıtı alır. Bağlantıyı tüketmez. `false` ise parola formu yerine "yeni bağlantı isteyin" ekranı açılır.
- `POST /invitations/preview` `{ "token" }`: `GET` ile aynı yanıt; anahtar adreste görünmediği için bu kullanılmalı.
