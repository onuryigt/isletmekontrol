# Onaylanan izinle çakışan vardiya: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır; bildirim zilde ve telefonda görünür, tıklayınca bir yere gitmez.

## Kural

- Onaylı izin varken yazılan vardiya bütün yollarda (plan, şablon, taslak, öneri, açık vardiya, değişim) `409` ile engellenir. Bu değişmedi.
- İzin onaylanmadan önce yazılmış vardiya onayla silinmez. O şubede `SHIFT_MANAGE` yetkisi olanlara (onaylayan dahil) `LEAVE_SHIFT_CONFLICT` bildirimi gider. Bitmiş vardiya bildirilmez.
- Çakışma vardiyanın şubesinin saatiyle ölçülür; saatlik izin yalnız kendi saatindeki vardiyayla çakışır.

## Uçlar

`POST /leaves/:id/decide` yanıtına `keptShifts` eklendi (ret ve çakışma yoksa boş liste). İstek ve hata kodları değişmedi.

```json
{ "id": "…", "status": "APPROVED", "keptShifts": [{ "id": "…", "startsAt": "2027-01-05T11:00:00.000Z", "endsAt": "2027-01-05T19:00:00.000Z", "branchName": "Merkez" }] }
```

`GET /leaves` satırındaki `shiftConflicts` artık saatlik izinde yalnız o saatlerin vardiyalarını sayar.

Bildirim: `kind: "LEAVE_SHIFT_CONFLICT"`, `entityType: "LEAVE"`, `entityId`: izin kimliği. Bildirim ayarında "İzinler" başlığındadır.

## Ekranda

- Onaydan sonra `keptShifts` doluysa vardiyaları gün ve saatiyle gösterin, "Vardiya planına git" bağlantısı verin.
- `LEAVE_SHIFT_CONFLICT` bildirimi panelde `/panel/izinler` sayfasını açsın (zilin yönetici eşlemesine eklenecek).
- Yetenek bayrağı yok: `keptShifts` yoksa eski sunucudur, bir şey göstermeyin.
