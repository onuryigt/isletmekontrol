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
