# Mutfak ekranı kartında gösterilen alanlar

Üç satış ayarı eklendi: `kdsShowWaiter`, `kdsShowChannel`, `kdsShowStation`. Üçü de doğru/yanlış, varsayılanı açık. Öteki ayarlar gibi okunur: önce cihazın, sonra profilin, sonra işletmenin değeri geçer (`PUT /pos/settings`, terminal profili, `PATCH /pos/terminals/:id`).

`GET /pos/kds/state` yanıtında:

```json
"cardFields": { "waiter": true, "channel": true, "station": true }
```

- Alan yoksa sunucu eskidir; üçü de gösterilir.
- Masa, süre, aşama, ürün ayrıntısı, not, iptal ve değişiklik her zaman görünür; bunlar için ayar yoktur.
- Kapalı alan yalnız ekranda gizlenir, yanıttaki sipariş verisi değişmez.
- Ayar değişince ekran, sonraki okumada yeni değeri alır.

Aynı yanıtta `languages` açık kasa dillerinin tam listesidir (ilki açılış dili). Mutfak ekranı bu dillerde görünür; dil o cihazda seçilir ve isteklerin `Accept-Language` başlığına yazılır. Alan yoksa sunucu eskidir, ekran bildiği dilleri sunar. Marşın kendi adı yoksa sunucu `2. Marş` yazar, değişiklik özeti `Adet 1 → 2 · Not: …` biçimindedir; ikisini ekran çevirir.
