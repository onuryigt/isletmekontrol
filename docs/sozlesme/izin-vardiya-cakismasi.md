# Onaylanan izinle çakışan vardiya: ekran sözleşmesi

Panelde onay penceresi yapıldı (aşağıda "Onaylarsam ne olur"). Telefondaki onay ekranı değişmeden çalışır.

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

## Onaylarsam ne olur

`GET /leaves/:id/impact` (`LEAVE_APPROVE`, kişiyi kapsayan). Bekleyen talep için; sonuçlanmışsa `409`. Hiçbir şey kaydetmez.

- `shiftCount`: izne düşen, bitmemiş vardiya sayısı. `shifts`: ilk 14'ü; `day`, `start`, `end` şubenin saatiyledir.
- `candidates`: o saatte aynı şubede engeli olmayan en çok 5 kişi (sıra ve kural `POST /shifts/check` ile aynıdır). O saatte kendisi de izin istemiş kişi `leavePending: true` ile sona düşer. `canCover: false`: vardiya başlamış ya da kişinin o şubede `SHIFT_MANAGE` yetkisi yok; kişi önerilmez.
- `partial: true`: saatlik izin vardiyanın bir bölümüne düşüyor. Vardiya kişide kalır, yalnız izin saatleri boşalır; devredilmez.
- `gaps`: vardiyalar boşalınca en az kişi kuralının altında kalan saatler (`before`, `after`, `required`). Kural saat saat ölçülür: izinden önce de aynı sayıda eksik olan saat yazılmaz, yeni eksilen saat yazılır. Gece vardiyasının ertesi güne taşan saatleri de bakılır. Taslak vardiyalar sayılmaz.
- `?cover=vardiya:kişi,vardiya:kişi`: pencerede seçilmiş kişiler. Hepsi birlikte yazılmış gibi hesaplanır: adayların haftalık süresi ve uyarıları, `gaps` ve `warningKey` buna göre gelir. Seçilmiş kişi, öteki seçimler yüzünden engeli çıksa da listede kalır (`warnings` içinde `severity: "BLOCK"`).

`POST /leaves/:id/decide` isteğe bağlı `cover: [{ shiftId, membershipId }]` alır (yalnız `APPROVED`, en çok 31) ve `warningKey`. Devir ve onay tek işlemdir: biri yazılamazsa izin de onaylanmaz. Uyarılar bütün devirler yazıldıktan sonra ölçülür; yöneticinin gördüğü özet (`impact` yanıtındaki `warningKey`) bulunanla aynı değilse `SHIFT_WARNING` döner, yanıtta yeni uyarılar ve yeni `warningKey` vardır. Hatalar vardiya düzenlemeyle aynıdır (`SHIFT_CONFLICT`, `SHIFT_WARNING`); vardiya artık bu izne düşmüyorsa ya da başladıysa `SHIFT_CHANGED`. Devredilen vardiya `keptShifts` içinde ve çakışma bildiriminde yer almaz.
