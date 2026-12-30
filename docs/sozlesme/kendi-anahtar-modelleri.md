# Kendi anahtarda sohbet modelleri ve model karşılaştırması

Uçların hepsi `AI_MANAGE` ister. Eski sunucuda sağlayıcı satırında `maxChatModels` yoktur; ekran karşılaştırmayı istemez.

## Sohbet modelleri

`PUT /ai/own-keys/:provider/chat-models` `{ "models": ["claude-haiku-5-5"] }`

- Listenin tamamı gönderilir. En çok 8 model, ad en çok 60 karakter.
- Listeye yeni giren her model kaydedilmeden ücretsiz sınanır. Biri açılmazsa 400 döner, hiçbir şey yazılmaz, anahtarın durumu değişmez.
- Yanıt `GET /ai/own-keys` ile aynıdır; satırda `chatModels` ve `maxChatModels` bulunur.

`GET /ai` içinde `models`: asistanın modeli önce, sonra eklenenler. `autoModel` asistanın modelidir (göreve ayrı model seçildiyse o).
`POST /ai/ask`, `/ai/runs`, `/ai/runs/file` içindeki `model` listedeyse kullanılır; listede yoksa asistanın modeli yanıtlar. Seçilen model hata verirse bir kez asistanın modeli denenir.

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
