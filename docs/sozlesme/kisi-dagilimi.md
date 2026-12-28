# Kişi dağılımı (kadın, erkek, çocuk): ekran sözleşmesi

Sunucu hazır, ekran yapılmadı.

- Ayar `guestMix`: `OFF` (bugünkü tek sayı), `ADULTS` (kadın, erkek), `CHILD` (çocuk da). Kişi penceresinin alanlarını belirler; sunucu hangi alanın zorunlu olduğunu dayatmaz.
- `POST /pos/tickets`, `SET_INFO` ve `SERVICE_CHARGE` `APPLY` (kişi başı ücrette): `guests: { women, men, children }`. Toplam kişi sayısı olur; `guestCount` da gönderilirse eşit olmalıdır, değilse 400 `POS_GUEST_MIX_INVALID`.
- Yalnız `guestCount` değişirse ayrım silinir (`guests: null`). Birleştirmede iki taraf da ayrımlıysa toplanır, değilse boş kalır; geri alma eskiyi getirir.
- Adisyon yanıtında `guests`. Kuver raporunda (`covers`) ayrım girildiyse "Kadın, erkek ve çocuk" bölümü çıkar.

Toplu masa ekleme (`POST /pos/areas/:id/tables`) artık bir seferde 200 masaya kadar; bir bölümde en çok 400 masa olur. Panelde pencerenin sınırı 100'den 200'e çıkarılmalı.
