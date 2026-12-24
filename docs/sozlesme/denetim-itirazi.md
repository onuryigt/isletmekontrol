# Denetime itiraz ve bağımsız karar

Sunucu hazır; ekran yapılacak (panelde ve telefonda denetim ayrıntısı, listede itiraz süzgeci). Yeni alanlar yalnız eklenir; bugünkü ekran aynen çalışır.

**Yetenek bayrağı:** `GET /inspections/meta` içinde `acceptsAppeals: true`. Fotoğraf sınırları da buradadır: `maxPhotosPerAnswer: 10`, `maxPhotosPerInspection: 120`. Alanlar yoksa sunucu eskidir (soru başına 4 fotoğraf, itiraz yok).

## Kurallar

- Tamamlanan ve arşivde olmayan denetime, şubeyi `INSPECTION_VIEW` ya da `INSPECTION_MANAGE` ile kapsayan kişi gerekçeyle itiraz eder. Denetimi yapan itiraz edemez.
- Kararı işletme ya da hesap kapsamında `INSPECTION_MANAGE` izni olan verir. Denetime atanan, denetimi tamamlayan ya da bir sorusunu yanıtlayan kişi ile itiraz eden karar veremez.
- Kabulde en az bir yanıt düzeltilir; puan, geçti/kaldı ve uygunsuz sayıları yenilenir. Eski puan, eski ve yeni yanıtlar itiraz kaydında kalır. Rette puan değişmez.
- Aynı anda bir itiraz bekler; bir sonuca bir kez karar verilir. Bekleyen itiraz varken denetim yeniden açılmaz ve arşivlenmez.
- Karardan sonra denetimi yapan kişi denetimi yeniden açamaz; bağımsız bir yönetici açabilir. Yeniden bitirilen denetim yeni bir sonuçtur, ona yeniden itiraz edilebilir.
- Düzeltici görevler kendiliğinden kapanmaz; kabul yanıtındaki `openTaskIds` artık uygun sayılan maddelerin açık görevleridir. Kullanıcıya görevi silmeyi önerin.

## Uçlar

| Uç | Ne yapar |
|---|---|
| `POST /inspections/:id/appeals` | İtiraz eder. `deciders: 0` dönerse karar verebilecek bağımsız yönetici yoktur; ekran uyarsın |
| `POST /inspections/:id/appeals/:appealId/decide` | Kabul ya da ret; `note` zorunlu (3-2000) |
| `POST /inspections/:id/appeals/:appealId/withdraw` | İtiraz eden, karardan önce geri alır |
| `GET /inspections?appeal=PENDING` | Karar bekleyenler (`ANY`: itiraz edilmiş bütün denetimler) |

```json
// POST /inspections/:id/appeals   (items isteğe bağlı)
{ "reason": "Ölçüm kapı açıkken alındı", "items": [{ "answerId": "…", "note": "Servis fişi var" }] }
// 201
{ "id": "…", "status": "PENDING", "deciders": 2 }

// POST …/decide   (answers: soru türündeki değer: yes | scale 1-5 | number | textValue, ya da na: true)
{ "accept": true, "note": "Servis fişi görüldü", "answers": [{ "answerId": "…", "yes": true }] }
// 200
{ "status": "ACCEPTED", "scoreBefore": 33.3, "scoreAfter": 66.7, "passedBefore": false, "passedAfter": true, "openTaskIds": [] }
```

`GET /inspections/:id` içine eklenenler:

```json
{
  "appealStatus": "ACCEPTED", "canAppeal": false, "canDecideAppeal": false,
  "appeals": [{
    "id": "…", "status": "ACCEPTED", "reason": "…", "mine": false,
    "items": [{ "answerId": "…", "text": "Dolap 0-4 derece mi?", "note": "Servis fişi var" }],
    "createdByName": "…", "createdAt": "…", "decidedByName": "…", "decisionNote": "…", "decidedAt": "…",
    "scoreBefore": 33.3, "scoreAfter": 66.7, "passedBefore": false, "passedAfter": true,
    "changes": [{ "answerId": "…", "text": "…", "before": { "na": false, "yes": false }, "after": { "na": false, "yes": true } }]
  }]
}
```

`appeals` yeniden eskiye sıralıdır. `appealStatus` (listede de var) bugünkü sonuca yapılan son itirazdır: `PENDING`, `ACCEPTED`, `REJECTED`, `WITHDRAWN` ya da `null`. Düğmeleri `canAppeal` ve `canDecideAppeal` ile gösterin; yetkiyi ekranda hesaplamayın.

Bildirimler: `INSPECTION_APPEALED` karar verebileceklere, `INSPECTION_APPEAL_DECIDED` itiraz edene ve denetçiye gider; ikisi de denetimi açar.

## Hata kodları

| Kod | Durum | Anlamı |
|---|---|---|
| `APPEAL_NOT_COMPLETED` | 409 | Denetim tamamlanmadı ya da arşivde |
| `APPEAL_PENDING` | 409 | Karar bekleyen itiraz var (itiraz, yeniden açma, arşivleme) |
| `APPEAL_DECIDED` | 409 | Bu sonuca yapılan itiraz karara bağlandı |
| `APPEAL_CLOSED` | 409 | İtiraz başkasınca sonuçlandırıldı ya da geri alındı; ekranı yenileyin |
| `APPEAL_OWN_AUDIT` | 403 | Kişi denetimi yapan taraf |
| `APPEAL_OWN` | 403 | Kişi itiraz eden taraf |
| `APPEAL_NO_CHANGE` | 400 | Kabulde düzeltilen yanıt yok |
| (kodsuz) | 400 | Gerekçe ya da değer geçersiz; madde bu denetimde yok; soru başına 10 fotoğraf doldu |
| (kodsuz) | 403 / 404 | Yetki yok / denetim başka şubenin ya da hesabın |
