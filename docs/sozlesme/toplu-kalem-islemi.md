# Toplu kalem işlemi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Tek kalemlik kullanım (`lineId`) değişmedi.

`POST /pos/tickets/:id/commands` ile `TREAT`, `UNTREAT`, `VOID_LINE`, `WASTE_LINE`, `DISCOUNT` ve `REMOVE_DISCOUNT` artık `lineId` yerine `lineIds: ["uuid", ...]` alır (en çok 100).

- Ya hepsi uygulanır ya hiçbiri. Hata, uygun olmayan kalemin kendi hatasıdır (örneğin `POS_ALREADY_TREAT`, `LINE_PAID`).
- İşlem seçilen kalemlerin tamamınadır. `quantity` ya da `lineId` birlikte gelirse 400 `POS_COMMAND_INVALID`.
- `lineIds: []` 400 `POS_COMMAND_INVALID` döner. Bütün adisyona indirim için `lineIds` hiç gönderilmez.
- Sebep ve açıklama bir kez girilir, her kaleme yazılır.
- Yüzde indirim her kaleme ayrı işler. Tutar indirimi de **her kaleme** o tutarda işler; ekran bunu açıkça yazmalıdır ("Her kalemden 10 ₺").
- Onay bir kez istenir: 403 `POS_APPROVAL_REQUIRED` içindeki `amount` toplam tutar, `summary` "İptal: 3 kalem (…)" biçimindedir. Uzaktan onay da aynı komutla çalışır.
- Yanıt: `result.bulk` = `{ "count": 3, "amount": 34000 }`.
- İptal ve zayide `undo` tek düğmedir; `UNDO_REMOVE` ile `undo.eventId` gönderilince kalemlerin hepsi döner.
- Mutfak kartları ve iptal fişi tek seferde güncellenir.
