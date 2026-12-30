# Şubenin denetime yanıtı ve sonucun imzası

Şube, tamamlanan denetimin maddesine not ve fotoğraf ekler; sonucu şube ve denetimi yapan ayrı ayrı imzalar. Puan, denetçinin notu ve fotoğrafları değişmez. Puana itiraz ayrı iştir: [denetim-itirazi.md](denetim-itirazi.md).

**Yetenek bayrağı:** `GET /inspections/meta` içinde `acceptsResponses: true`. Alan yoksa sunucu eskidir; ayrıntıda aşağıdaki alanlar da gelmez.

## Kurallar

- Denetim tamamlanmış ve arşiv dışında olmalıdır. Yanıtı, şubeyi `INSPECTION_VIEW` ya da `INSPECTION_MANAGE` ile kapsayan kişi verir; denetimi yapan veremez.
- Madde başına bir not (en çok 1000 karakter) ve en çok `maxPhotosPerAnswer` şube fotoğrafı olur. Şube fotoğrafı denetçinin zorunlu fotoğrafı yerine geçmez ve onun sınırından düşmez.
- Başkasının notunu ya da fotoğrafını yalnız şubeyi yöneten değiştirir.
- Şube ve denetimi yapan birer kez imzalar. Şube imzalayınca şubenin notları ve fotoğrafları kilitlenir. İmza geri alınmaz.
- Denetim yeniden açılıp bitirilirse sonuç yenidir: eski imzalar gösterilmez, yeniden imzalanır; notlar ve fotoğraflar kalır.

## Uçlar

| Uç | Ne yapar |
|---|---|
| `PUT /inspections/:id/answers/:answerId/response` | `{ note, expected? }`. Boş ya da `null` not kaldırır. `expected`: ekranın gördüğü notun `updatedAt` değeri, not yoksa `null` |
| `POST /inspections/:id/answers/:answerId/response/photos` | `multipart/form-data`, alan adı `photo` |
| `DELETE /inspections/:id/photos/:photoId` | Şube fotoğrafını da kaldırır (yukarıdaki kurallarla) |
| `POST /inspections/:id/signatures` | `{ strokes? }`. Çizgiler `[[x, y, x, y, …], …]`, tam sayı, x 0-600, y 0-200; en çok 80 çizgi, toplam 8000 sayı. Verilmezse kişi adıyla onaylar. Sıfatı (`BRANCH`, `AUDITOR`) sunucu belirler |

`GET /inspections/:id` içine eklenenler:

```json
{
  "canRespond": true, "canSignAs": "BRANCH",
  "signatures": [{ "id": "…", "role": "AUDITOR", "name": "…", "strokes": [[10, 100, 60, 40]], "signedAt": "…", "scorePct": 50, "passed": false }],
  "answers": [{
    "response": { "note": "Dolap tamir edildi", "byName": "…", "updatedAt": "…", "canEdit": true },
    "branchPhotos": [{ "id": "…", "createdAt": "…", "canRemove": true }]
  }]
}
```

`photos` yalnız denetçinin fotoğraflarıdır. Düğmeleri `canRespond`, `canSignAs` (`null`: imzalayamaz), `canEdit` ve `canRemove` ile gösterin. `signatures[].scorePct` imza anındaki puandır; sonradan kabul edilen itiraz puanı değiştirdiyse ikisi ayrılır.

Bildirimler: bir sonuca ilk yanıtta `INSPECTION_RESPONDED`, şube imzalayınca `INSPECTION_SIGNED` denetimi yapana gider.

## Hata kodları

| Kod | Durum | Anlamı |
|---|---|---|
| `RESPONSE_NOT_COMPLETED` | 409 | Denetim tamamlanmadı ya da arşivde |
| `RESPONSE_OWN_AUDIT` | 403 | Denetimi yapan şube adına yanıt veremez |
| `RESPONSE_SIGNED` | 409 | Şube imzaladı; yanıt kilitli |
| `RESPONSE_CHANGED` | 409 | Not bu arada değişti; denetimi yeniden okuyun |
| `SIGNATURE_EXISTS` | 409 | Bu sonuç o sıfatla zaten imzalandı |
| `SIGNATURE_INVALID` | 400 | Çizgiler okunamadı |
