# Hazır açılış tutarları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Tutarlar kuruştur. Göç yoktur.

**Yetenek bayrağı:** `GET /pos/settings` yanıtındaki `keys` içinde `openingPresets` varsa panel alanı gösterir. Terminalde `settings.openingPresets` yoksa ya da boşsa düğme çıkmaz.

## Panel

`openingPresets` öteki satış ekranı ayarları gibidir: `PUT /pos/settings` (`POS_MANAGE`), terminal profili ve tek terminal katmanında da yazılabilir; `null` üst katmanı kullanır.

```json
{ "businessId": "uuid", "settings": { "openingPresets": [50000, 100000, 200000] } }
```

En çok 6 tutar, her biri `0` ile `2000000000` arasında tam sayı. Sunucu yinelenenleri atar ve küçükten büyüğe sıralar. Uymayan istek `400 POS_SETTINGS_INVALID` alır, `message` gösterilebilir. `settings` katmanın tamamıdır: ekran, okuduğu öteki anahtarları da geri göndermelidir.

## Kasa açılışı

`GET /pos/terminal/settings` yanıtında `settings.openingPresets: [50000, 100000, 200000]`. Her tutar bir düğmedir; basınca tutar alanını doldurur, açılış yine onayla gider. İstek değişmedi: `POST /pos/drawers/:id/open` `{ "opening": 50000 }`. Önceki kasadan kalan tutar (`suggested`) varsa ilk öneri odur; hazır tutar onun yerine geçmez.
