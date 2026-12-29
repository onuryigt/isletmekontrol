# Ay sonu önerisi: ekran sözleşmesi

Sunucu ve ekran hazır (Yapay zekâ, Özetler ve bildirimler). Bildirim ayarlarında günlük "Asistan özeti"nin yanına konur; kişiseldir ve varsayılan kapalıdır.

`GET /notifications/preferences` yanıtına eklenenler:

```json
{ "assistantMonthly": { "enabled": false, "branchId": null, "comment": false }, "assistantMonthlyNextAt": null }
```

**Yetenek bayrağı:** `assistantMonthly` alanı. Yoksa sunucu eskidir; gönderilmez.

`PUT /notifications/preferences`

```json
{ "assistantMonthly": { "enabled": true, "branchId": "uuid", "comment": true } }
```

- Şube listesi günlük özetle aynıdır: `assistantBriefBranches`. Erişilmeyen şube `400` döner.
- `comment: true` yapay zekâ yorumu ister ve ayda bir kez kredi harcar; seçeneğin yanında bu yazılmalıdır. Kapalıyken öneri yalnız sayılardan hazırlanır ve kredisizdir.
- `assistantMonthlyNextAt` sıradaki gönderimdir: ayın ilk günü 09.00, şubenin iş günü daha geç kapanıyorsa kapanınca.

Ay kapanınca kişiye tek bildirim gider (`kind: AI_REPLY_MONTHLY`, "Asistan yanıtları" kategorisi; kapalıysa öneri hazırlanmaz). Bağlantısı asistanda açılan yeni sohbettir. Sohbetteki tablo ve sayılar şube gelir raporu ile satış sayıları raporundandır; ikisi yanıtın kaynaklarında bağlantıyla durur. Kişi aynı sohbette soru sormaya devam edebilir.

İki ayda da satış yoksa bildirim gitmez. Rapor açılamazsa (ör. ayda iki para birimi) "Aylık öneri hazırlanamadı" bildirimi şube raporuna götürür.

## Geçmiş bir ay için öneri

`GET /notifications/preferences` yanıtındaki `assistantMonthlyChoices`, hemen öneri alınabilecek kapanmış ayları şube başına verir: `[{ "branchId": "uuid", "from": "2024-12", "to": "2026-11" }]`. Alan yoksa sunucu eskidir.

`POST /ai/monthly-advice` (`AI_USE` ve `SALES_VIEW` ister; rapor yorumuyla ortak sınır: kişi başına 15 dakikada 30 istek)

```json
{ "requestId": "uuid", "branchId": "uuid", "month": "2026-10", "comment": false }
```

Yanıt `{ "conversationId": "uuid" }`. İçerik ay sonu önerisiyle aynıdır; bildirim gitmez, aylık gönderim ayarı değişmez. Yanıtı kaybolan istek aynı `requestId` ile yinelenir: aynı sohbet döner, kredi ikinci kez düşmez.

| Durum | Yanıt |
|---|---|
| Ay kapanmadı ya da iki yıldan eski | `400` |
| Seçilen ayda ve önceki ayda satış yok | `400`, `code: AI_NO_SALES` |
| Şube yok ya da erişilemiyor | `404` |
| Asistan kapalı | `403`, `code: AI_FEATURE_OFF` |
