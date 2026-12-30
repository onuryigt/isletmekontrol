# Şüpheli işlem: ikram, ödenmez, alıcı ve sapma. Ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Kurallar `docs/asama-37.md` içindedir. Yanıtlarda tutar kuruş, `PUT` gövdesinde TL'dir (var olan uçla aynı).

**Yetenek bayrağı:** `GET /sales-alerts/settings` yanıtındaki `defaults.treatEnabled` alanının varlığıdır. Alan yoksa sunucu eskidir; aşağıdakilerin hiçbiri gösterilmez.

**Önce yapılacak:** `SuspiciousKind` türüne ve rozet adlarına `UNPAID` ("Ödenmez") ile `TREAT` ("İkram") eklenir. Kurallar kapalı başladığı için bugünkü ekran bu türleri görmez; kuralı açan alan, rozet eklenmeden yayımlanmamalıdır.

## 1. Şube kuralları

`GET /sales-alerts/settings` (`SALES_VIEW`), şube satırına eklenenler:

```json
{ "defaults": { "treatEnabled": false, "treatMinTotal": 0, "unpaidEnabled": false, "unpaidMinTotal": 0 },
  "branches": [ { "branchId": "uuid", "canManage": true,
    "rules": { "treatEnabled": true, "treatMinTotal": 5000, "unpaidEnabled": false, "unpaidMinTotal": 0 },
    "notifyMemberIds": ["uuid"], "activeRecipientCount": 1 } ] }
```

- Ödenmez kuralı yalnız satış ekranında "Ödenmez" ile kapanan adisyonu tanır: dış kasanın ödeme eşlemesinde bu tür yoktur. Dış kasada ikram kuralı kullanılır.
- `notifyMemberIds` boşsa bildirim şubenin satışlarını gören herkese gider; o zaman `activeRecipientCount` `null` olur.
- `activeRecipientCount: 0` ise seçilen hiç kimse artık şubeyi göremiyordur ve **bildirim kimseye gitmez**. Ekran bunu uyarı olarak göstermelidir.

`GET /sales-alerts/settings/:branchId/recipients` (`SALES_MANAGE`):

```json
{ "branchId": "uuid", "everyone": false, "members": [
  { "membershipId": "uuid", "name": "Ayşe", "roleName": "Şube Müdürü", "selected": true, "canReceive": true } ] }
```

`canReceive: false`: daha önce seçilmiş, yetkisi bitmiş kişi. Kaydederken listeden çıkarılır, yoksa `400` döner.

`PUT /sales-alerts/settings/:branchId` (`SALES_MANAGE`), bütün alanlar isteğe bağlıdır, gönderilmeyen değişmez:

```json
{ "treatEnabled": true, "treatMinTotal": 50, "unpaidEnabled": true, "unpaidMinTotal": 40, "notifyMemberIds": ["uuid"] }
```

Yanıt: `{ "branchId", "custom": true, "rules", "notifyMemberIds" }`. `notifyMemberIds: []` seçimi kaldırır, en çok 50 kişi. `DELETE` kurallarla birlikte alıcı seçimini de siler.

## 2. Liste, özet ve dosya

- `GET /sales-alerts`: `kind` süzgecine `TREAT` ve `UNPAID` eklendi. Satırda `kinds` (bütün türler; `kind` ilkidir), `treatValue`, `unpaidValue`. Bir fişte birden çok rozet gösterilebilir.
- `GET /sales-alerts/summary`: toplam, şube ve personel satırlarında `treatCount`, `treatTotal`, `unpaidCount`, `unpaidTotal`. Tamamı ödenmezle kapanan fiş ikisinde de sayılır; ikisi toplanmaz.
- `GET /sales`, `GET /sales/:id`: `flags` içinde aynı türler.

## 3. Kişinin geçmişine göre sapma

`GET /sales-alerts/deviations?from=2027-03-01&to=2027-03-31&branchId=uuid&historyDays=90&limit=50&offset=0` (`SALES_VIEW`). `historyDays` 28-366, varsayılan 90. `businessId` ve `staffId` de verilebilir; `staffId` yalnız satırları süzer, şube geçmişi değişmez.

```json
{ "period": { "from": "2027-03-01", "to": "2027-03-31", "timeZone": "Europe/Istanbul" },
  "history": { "from": "2026-12-01", "to": "2027-02-28", "days": 90 },
  "rules": { "minReceipts": 20, "minOwnHistory": 50, "minBranchHistory": 100, "minEvents": 3, "factor": 2, "minPoints": 2 },
  "total": 12, "deviating": 1,
  "rows": [
    { "branchId": "uuid", "branchName": "Merkez", "membershipId": "uuid", "name": "Can", "status": "DEVIATES", "score": 100,
      "reasons": ["İptal oranı %20 (6/30 fiş); kendi geçmişi %1,7, şube geçmişi %1,6."], "insufficient": [],
      "metrics": [ { "metric": "CANCEL", "label": "İptal oranı", "rate": 20, "events": 6, "receipts": 30, "ownRate": 1.7, "branchRate": 1.6, "score": 100, "deviates": true } ] },
    { "branchId": "uuid", "branchName": "Merkez", "membershipId": null, "name": "Eda", "status": "INSUFFICIENT", "score": null, "reasons": [],
      "insufficient": [ { "code": "FEW_OWN_HISTORY", "have": 5, "need": 50, "text": "Kişinin geçmişinde 5 fiş var; puan için en az 50 fiş gerekir." } ], "metrics": [] } ] }
```

(`metrics` her satırda üç ölçü taşır: `CANCEL`, `RETURN`, `DISCOUNT`; örnekte kısaltıldı.)

- Sıra: puanı yüksek olan önce, puansızlar sonda. Aynı kişi iki şubede iki satırdır.
- `status`: `DEVIATES`, `NORMAL`, `INSUFFICIENT`. `INSUFFICIENT` satırda puan yerine `insufficient[].text` gösterilir; "sorun yok" gibi yazılmaz.
- İndirim ölçüsünde `rate` tutardan (indirim / indirimsiz tutar) hesaplanır; `events` indirimli fiş, `receipts` satış fişi sayısıdır. `events / receipts` bu oranı vermez.
- `insufficient[].code`: `FEW_RECEIPTS`, `FEW_OWN_HISTORY`, `FEW_BRANCH_HISTORY`.
- `membershipId: null`: kasadaki personel kimseyle eşleşmemiştir; `name` kasadaki adıdır.
- Şubede iki para birimi varsa `DISCOUNT` ölçüsünün `ownRate`, `branchRate` ve `score` alanları `null` olur.
- Sonuç suçlama değildir. Satırdan, o kişinin fişlerine (`/panel/fisler?sekme=supheli&sube=...&personel=...`) gidilir. Metinler kişinin dilinde gelir.

## 3b. Sıra dışılık puanı

`GET /sales-alerts/oddities?from=2027-03-01&to=2027-03-31&branchId=uuid&minScore=35&review=PENDING&limit=50&offset=0` (`SALES_VIEW`). Sunucu bunu tanıyorsa `GET /sales-alerts/settings` yanıtında `oddity: true` vardır. Kapanan, iptal edilen ve iade edilen her fiş puanlanır; `minScore` (1-100, varsayılan 35) altındakiler dönmez.

```json
{ "history": { "from": "2026-12-01", "to": "2027-02-28", "days": 90, "needed": 100 }, "minScore": 35, "scored": 240, "total": 1,
  "branches": [ { "branchId": "uuid", "branchName": "Merkez", "receipts": 40, "compared": false } ],
  "rows": [ { "id": "uuid", "receiptNo": "12", "score": 40, "review": null,
    "reasons": [ { "code": "REOPEN", "points": 25, "text": "Ödendikten sonra 1 kez yeniden açılmış." }, { "code": "VOIDS", "points": 15, "text": "Adisyondan 3 kalem silinmiş." } ] } ] }
```

| Kod | Puan | Ne zaman |
|---|---|---|
| `LATE_CANCEL` | 50 | Kapandıktan sonra iptal |
| `CANCEL`, `RETURN` | 35 | İptal, iade |
| `REOPEN` | 25 | Ödendikten sonra yeniden açılmış |
| `DISCOUNT` | 25 | İndirim en az %10 ve şubede fişlerin %95'inin en az 2 katı |
| `PAYMENT_VOID` | 20 | Alınan ödeme silinmiş |
| `TREAT` | 20 | Fişin en az yarısı ikram |
| `VOIDS` | 15 | En az 3 kalem silme (geri alınan ve kaydedilmeden çıkarılan sayılmaz) |
| `HOUR` | 15 | Şubenin fişlerinin %0,2'sinden azının kesildiği saat (geçmişte en az 500 fiş) |
| `TOTAL` | 10 | Tutar, şubede fişlerin %99'unun 1,5 katından çok (tek para biriminde) |
| `LONG_OPEN` | 10 | En az 6 saat açık |

- Puan, nedenlerin toplamıdır, en çok 100. Yalnız sayılabilir işaretler vardır, tahmin yoktur.
- `compared: false` olan şubede (önceki 90 günde 100 fişten az) `DISCOUNT`, `TOTAL` ve `HOUR` çalışmaz; ekran bunu söyler.
- `REOPEN`, `PAYMENT_VOID` ve `VOIDS` yalnız bizim kasanın adisyonunda bilinir; başka kasadan gelen fişte olmaz.
- Zayi puana girmez: nedeni, sınırı ve raporu ayrıdır.
- Bu listeden yapılan inceleme `PUT /sales-alerts/:id/review` gövdesinde `odd: true` taşır; fiş şubenin kurallarına girmese de kaydedilir.
- Ekran: `/panel/fisler?sekme=supheli&gorunum=puan`.

## 4. Hata kodları

| Durum | Ne zaman |
|---|---|
| `400` | Geçersiz tutar, `historyDays` aralık dışı, seçilen kişi bu şubenin satışlarını görmüyor (`message` gösterilir) |
| `403` | `SALES_VIEW` / `SALES_MANAGE` yok ya da şube kişinin kapsamında değil |
| `403 MODULE_DISABLED` | Satışlar modülü kapalı |
| `404` | Şube bu hesapta yok |

## 5. Bildirim

Tür yine `SALES_SUSPICIOUS`, bağlantı bugünkü gibidir. Bir fişin birden çok türü varsa tek işlem sayılır: başlık ilk türü, gövde hepsinin tutarını yazar. Başlık "Merkez: ikram yapıldı", gövde "Fiş 12 · 100 TL · ikram 90 TL · Ali".
