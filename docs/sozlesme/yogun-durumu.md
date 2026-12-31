# Yoğun durumu: ekran sözleşmesi

Karşılanan eksik: simpra-musteri-baglanti-38 (kendi kanallarımız ve onaylanan süre). Yemek platformunun kendi "yoğun" düğmesine istek gitmez; canlı bağlantı kurulunca eklenir.

Yönetici kasadaki paket ekranından süreli bir durum açar. İki seçim vardır, birlikte de kullanılabilir:
- **Ek süre** (`extra`: 0, 10, 15, 20, 30 dk): hazırlama süresine eklenir.
- **Müşteri siparişini durdur** (`stop`): QR menü, üye uygulaması ve kiosktan sipariş alınmaz; menü görünür. Personel, telefon ve platform siparişi sürer.

Süre (`minutes`: 30, 60, 120) dolunca kendiliğinden biter. Göç ve yeni ayar yoktur; şubenin paket ayarında `busy` alanında durur.

## Kasa

- `GET /pos/terminal/delivery` yanıtında `acceptsBusy: true` ve `busy: { since?, until, extra, stop } | null`. Alan yoksa sunucu eskidir, düğme gösterilmez.
- `POST /pos/terminal/delivery/busy` gövdesi `{ minutes, extra?, stop? }`; `minutes: 0` bitirir. Yönetici olmayan 403, ikisi de seçilmemişse 400 alır.
- Kişi onayda süreyi kendisi seçmediyse ek süre onaylanan siparişin sözüne eklenir. Platform yalnız 10, 15, 20, 30 dakikayı tanır: toplam bir üst süreye çıkar, 30'u aşmaz. MaxiJett'te sınır 60'tır.
- Onaylanmış sipariş değişmez. Açma ve bitirme `pos.busy_changed` olarak denetim kaydına yazılır.

## Misafir

- Menü yanıtında (QR, uygulama, kiosk) yoğunken `busy: { extra, stop }` gelir; bitiş saati verilmez. Ürünün `prepMinutes` değeri uzamış süredir.
- `stop` iken `open: false` gelir, fiyat ve sipariş isteği 403 alır. Daha önce alınmış siparişin yinelenen isteği eski yanıtını alır. Uygulamadan ödemesi alınmış sipariş yine açılır.
