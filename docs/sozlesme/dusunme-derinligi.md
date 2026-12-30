# Düşünme derinliği: ekran sözleşmesi

Sunucu ve ekran hazır. Derinlik değerleri küçükten büyüğe: `off` (düşünmeden), `low`, `medium`, `high`, `xhigh`, `max`. `low`, `medium` ve `high` yanıtın uzunluğunu da belirlediği için her modelde vardır. Ötekiler yalnız sağlayıcının belgelediği modellerde sunulur (`own-key/effort.ts`). `xhigh` ve `max` çok birim harcadığı için yalnız hesabın kendi anahtarında seçilir, platform kredisinde seçilmez.

## Sohbet

`GET /ai` yanıtında:

| Alan | Anlamı |
|---|---|
| `models[].efforts` | Bu modelde seçilebilen değerler. Alan yoksa sunucu eskidir; `low`, `medium`, `high` gösterilir. |
| `models[].defaultEffort` | Yöneticinin asistan için seçtiği derinlik; seçmediyse `medium` |
| `autoModel` | "Otomatik" seçimde ilk denenecek model |

Soru uçlarındaki `effort` alanı (`/ai/ask`, `/ai/runs`, dosyalı sorular, sohbet düzenleme) altı değeri de kabul eder. Seçilen değer modelde yoksa bir aşağısı, o da yoksa bir yukarısı kullanılır; yanıttaki `effort` kullanılanı yazar. `effort` gönderilmezse yöneticinin seçtiği geçerlidir. `xhigh` ve `max` yanıtı birkaç dakika sürebilir (en çok 280 saniye beklenir).

## Model sırasındaki satırlar: `PUT /ai/settings`

```json
{ "taskModelOrder": { "INVOICE_READ": ["claude-opus-5-5"] }, "modelRows": { "INVOICE_READ": { "claude-opus-5-5": { "name": "Dikkatli okuma", "effort": "high" } } } }
```

- Anahtar `GENERAL` (genel sıra) ya da görevdir: `ASSISTANT`, `INVOICE_READ`, `SHIFT_EXPLAIN`. Gönderilen anahtarın satırları bütünüyle değişir, gönderilmeyen durur.
- Kendi sırası olmayan görev genel sıranın satırını kullanır.
- `name` en çok 60 karakter. `effort` modelin platformda seçilebilen değerlerinden olmalı, yoksa `400`.
- Okurken `settings.modelRows`; alan yoksa sunucu eskidir ve ekran satır alanlarını göstermez.
- Fatura okumada ayrılan kredi derinliği de sayar; düşen kredi yine gerçek kullanımdır.

## Kendi anahtar: `PUT /ai/own-keys/:provider`

`taskEfforts`: `{ "ASSISTANT": "high", "INVOICE_READ": null }`. Gönderilirse bütünüyle değişir, boş değer sağlayıcının varsayılanını kullanır. Yanıttaki sağlayıcıda aynı adla döner. Derinlik değişince anahtar yeniden sınanmaz.
