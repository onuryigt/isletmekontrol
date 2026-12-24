# Nakit sınırı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Kurallar `docs/pos-8.md` "Nakit sınırı" bölümündedir. Tutarlar kuruştur.

**Yetenek bayrağı yoktur, alanın varlığı bayraktır.** Sınır belirlenmemiş şubede aşağıdaki `cashLimit` alanları hiç gelmez; ekran bugünkü gibi çalışır.

## 1. Ödeme ekranı (kasa)

`GET /pos/terminal/ops` yanıtına, sınır varsa:

```json
{ "cashLimit": { "mode": "WARN", "limit": 700000 } }
```

`mode`: `WARN` uyar, `BLOCK` engelle. Ayar değişince terminale bugünkü `settings` olayı gider, ekran bu ucu yeniden okur. Çevrimdışı kopyada da saklanmalıdır.

Ekranın hesabı: adisyondaki `kind: "CASH"` ve `status` değeri `SUCCESS`, `PENDING` ya da `PENDING_DEVICE_VOID` olan ödemelerin `amount` toplamı + girilen tutar. Bahşiş girmez. Toplam `limit` değerini **aşarsa** uyarı çıkar; eşitse çıkmaz. Kuralı kesen sunucudur, ekran yalnız önceden söyler.

- `WARN`: "Bu adisyonda nakit 7.000 TL sınırını aşıyor" onayı gösterilir, kasiyer sürdürebilir.
- `BLOCK`: çevrimiçi iken nakit düğmesi kalan nakit hakkıyla sınırlanır.
- Bağlantı yokken ikisinde de para alınır; ekran yalnız bilgi verir.

`POST /pos/tickets/:id/commands`, `PAY` ve `PAYMENT_EDIT` için sınır aşılıp ödeme alındıysa `result` içinde:

```json
{ "cashLimit": { "mode": "WARN", "limit": 700000, "cashTotal": 700100, "over": 100 } }
```

Engellendiyse `422`:

```json
{ "statusCode": 422, "code": "CASH_LIMIT_EXCEEDED", "limit": 700000, "cashTaken": 600000, "cashTotal": 700100, "cashRemaining": 100000,
  "message": "Bir adisyonda en çok 7.000,00 TL nakit alınır. ..." }
```

`message` kişinin dilindedir, olduğu gibi gösterilebilir. Hiçbir şey yazılmamıştır; aynı adisyon sürümüyle yeniden denenebilir.

Cari tahsilat (`POST /pos/accounts/:id/collect`, `method: "CASH"`) aynı kodu döner; sınır, carinin o iş gününde verdiği bütün nakde bakar. Aşılıp alındıysa yanıtın kökünde aynı `cashLimit` nesnesi bulunur.

## 2. Kasa durumu

`GET /pos/drawers/status` ve `GET /pos/day-end`, kasa açık ve kasa sınırı varsa:

| Kişi | Alan |
|---|---|
| `POS_REPORTS_VIEW` yetkisi yok | `"cashLimit": { "over": true }` |
| `POS_REPORTS_VIEW` var | `"cashLimit": { "over": true, "limit": 5000000, "cash": 5200000, "excess": 200000 }` |

`over: true` iken kasada kalıcı uyarı gösterilir: "Kasada nakit birikti. Parayı bankaya ya da merkeze gönderip çıkışını yazın." Düğme, bugünkü para çıkışı ekranını açar (`POST /pos/drawers/:id/movements`, `kind: "DROP"` ya da `"OUT"`). Çıkıştan sonra durum yeniden okunur. Kasiyere tutar gösterilmez; ekran kendi hesabını da yapmaz.

## 3. Panel ayarı

`GET /pos-admin/cash-limits?businessId=uuid` (`POS_MANAGE`). Yalnız yetkili olunan şubeler gelir.

```json
{ "canEditBusiness": true,
  "business": { "single": { "mode": "WARN", "limit": 700000 }, "tillLimit": 5000000, "updatedByName": "Ayşe", "updatedAt": "2027-03-01T10:00:00.000Z" },
  "branches": [ { "id": "uuid", "name": "Merkez",
    "own": { "single": { "mode": "OFF", "limit": null }, "tillLimit": null, "updatedByName": "Ayşe", "updatedAt": "..." },
    "effective": { "single": null, "till": 5000000 } } ] }
```

`business` ve `own` hiç kayıt yoksa `null` olur.

`PUT /pos-admin/cash-limits`, yanıtı yukarıdakiyle aynıdır:

```json
{ "businessId": "uuid", "branchId": "uuid", "single": { "mode": "BLOCK", "limit": 700000 }, "tillLimit": 3000000 }
```

- `branchId` yoksa işletme kaydıdır ve bütün işletmede `POS_MANAGE` ister (`403`).
- Gönderilmeyen alan değişmez. `null`: şubede "işletmenin sınırını kullan", işletmede "kapalı".
- `single.mode: "OFF"` ve `tillLimit: 0` o şubede sınırı kapatır.
- `WARN` ve `BLOCK` için `limit` zorunludur, 1 ile 1.000.000.000 arasındadır (`400`). Başka hesabın işletmesi ya da şubesi `404`.

## 4. Sınırı aşan nakit listesi

`GET /pos-admin/cash-limits/breaches?branchId=uuid&from=2027-03-01&to=2027-03-31` (`POS_REPORTS_VIEW`, en çok 92 gün, en çok 500 satır, yeniden eskiye):

```json
{ "truncated": false, "items": [ { "id": "uuid", "source": "TICKET", "recordId": "uuid", "ownerId": "uuid", "ticketNumber": 42, "accountName": null,
  "mode": "BLOCK", "limit": 700000, "cashTotal": 1000000, "amount": 1000000, "over": 300000, "offline": true, "active": true, "byName": "Ali", "at": "..." } ] }
```

`source`: `TICKET` adisyon (`ownerId` adisyondur), `COLLECTION` cari tahsilat (`ownerId` caridir). `offline: true` bağlantı yokken alınmıştır. `active: false`: ödeme sonradan silinmiş, geri verilmiş ya da başka yönteme çevrilmiştir.

## 5. Uyarılar

`GET /pos-admin/drawers` şube kartında `alerts` içinde `POS_TILL_CASH` ve `tillCash: { limit, cash, over, excess }`. Ana sayfanın dikkat satırı aynı türdedir (`data`: `amount`, `limit`). Bildirim türü `POS_TILL_CASH`, kategorisi `FINANCE`; başlık ve gövde sunucudan kişinin dilinde gelir, tutar içermez.
