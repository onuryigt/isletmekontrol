# Kendi anahtarda sohbet modelleri ve model karşılaştırması

Uçların hepsi `AI_MANAGE` ister. Eski sunucuda sağlayıcı satırında `maxChatModels` yoktur; ekran karşılaştırmayı istemez.

## Sohbet modelleri

`PUT /ai/own-keys/:provider/chat-models` `{ "add": ["claude-haiku-5-5"], "remove": ["claude-sonnet-5-6"] }`

- Yalnız fark gönderilir; aynı anda çalışan iki yönetici birbirinin seçimini geri almaz. Listede en çok 8 model, ad en çok 60 karakter.
- Listeye yeni giren her model kaydedilmeden ücretsiz sınanır. Biri açılmazsa 400 döner, hiçbir şey yazılmaz, anahtarın durumu değişmez.
- Yanıt `GET /ai/own-keys` ile aynıdır; satırda `chatModels` ve `maxChatModels` bulunur.

`GET /ai` içinde `models`: asistanın modeli önce, sonra eklenenler. `autoModel` asistanın modelidir (göreve ayrı model seçildiyse o).
`POST /ai/ask`, `/ai/runs`, `/ai/runs/file` içindeki `model` listedeyse kullanılır; listede yoksa asistanın modeli yanıtlar. `/ai/ask` ve `/ai/runs` sorusunda seçilen model hata verirse bir kez asistanın modeli denenir; dosyalı soruda denenmez (`asistan-yedek-model.md`).

### Birden çok sağlayıcı

Bir anahtar etkindir (ana anahtar): "Otomatik", fatura okuma ve vardiya açıklaması onunla çalışır. Öteki kayıtlı anahtarların `chatModels` listesindeki modeller de sohbette seçilir.

- `GET /ai` içinde `models` önce ana anahtarın, sonra öteki sağlayıcıların modellerini verir; `provider` ve `providerLabel` modelin kendi sağlayıcısıdır. `ownKey.others`: `[{ provider, label, chatModels, effort }]`.
- Seçilen model kendi sağlayıcısının anahtarıyla gider; kullanım, tavan ve fiyat o anahtarın satırına yazılır. Yanıt alınamazsa bir kez ana anahtarın asistan modeli denenir.
- Anahtarı reddedilmiş ya da sınanmamış sağlayıcının modelleri listelenmez; kota ya da bağlantı hatası gizlemez.
- Seçilen sağlayıcı PDF okumuyorsa PDF'li soruyu ana anahtarın modeli yanıtlar.
- Etkin anahtar yoksa öteki anahtarlar kullanılmaz; asistan yapay zekâ kredisiyle çalışır.

## Aylık tavan ve fiyat

`PUT /ai/own-keys/:provider/cap` ile yazılan fiyat ana modelindir. İstek başka modelle yanıtlandıysa harcama o modelin liste fiyatıyla sayılır; uzun istek kademesi ikisinde de uygulanır.

- Tavan açıkken liste fiyatı bilinmeyen model sohbete ya da göreve eklenemez, ana model yapılamaz (400). Böyle bir model kullanılıyorsa tavan konamaz.
- Tavan açıkken ana model değişirse yazılan fiyat yeni modelin liste fiyatına çevrilir.
- Tavandan önce eklenmiş, fiyatı bilinmeyen model sağlayıcının en yüksek liste fiyatıyla sayılır.

## Karşılaştırma

`GET /ai/own-keys/comparison`

```json
{ "days": 90, "pricesReadOn": "2026-12-30", "providers": [{ "provider": "claude", "label": "…", "priceUrl": "https://…", "defaultModel": "…",
  "models": [{ "id": "…", "label": "…", "cost": 1, "note": "…",
    "price": { "inputUsd": 0.1, "outputUsd": 0.5, "over": { "units": 100000, "inputUsd": 0.5, "outputUsd": 2.5 } },
    "chat": { "medianMs": 2100, "count": 5 }, "invoice": null, "closing": null }] }] }
```

- `chat`: son 90 günde bu işletmedeki yanıt sürelerinin ortancası (`ai_messages.duration_ms`). `invoice`: okunan faturalardaki `readerMs`; bu sürümden önce okunan belgede süre yoktur.
- `price`: sağlayıcının yayımladığı 1 milyon birim fiyatı. Bilinmeyen modelde `null`; tahmin yazılmaz. Fiyatlar ve kapanış günleri `apps/api/src/ai/own-key/model-facts.ts` içinde elle tutulur.

## Kapanan model

Sağlayıcı satırında ve karşılaştırmada `closing`: `{ "model": "gpt-5", "on": "2026-12-11", "closed": true, "replacement": "gpt-6.2-sol" }`. Model kendiliğinden değiştirilmez; ekran yenisini önerir, yönetici kaydeder.
