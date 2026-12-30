# Dış programın depo transferleri: ekran ve entegrasyon sözleşmesi

Göç: `20270301285100_dis_transfer`. Var olan anahtarlar değişmeden çalışır; izin yalnız açıkça seçilirse açılır.

Lojistik ya da e-irsaliye programı şubeler arası transferi okur, varan malı teslim alır ve düzenlediği e-irsaliyenin numarasını yazar.

## Ekran

- Anahtar oluşturma: `GET /api-access/keys` → `acceptsTransfers: true` ise `dataGroups` içinde `TRANSFERS`. Anahtarı yalnız depo transferi yapabilen (`STOCK_TRANSFER`) biri açabilir: `403 KEY_ABOVE_YOUR_RIGHTS`.
- Transfer ayrıntısı ve listesi: `despatch` (`{ number, source, at }` ya da `null`). Listede numarayla aranır.

## Uçlar

`Authorization: Bearer <anahtar>`. `API_ACCESS` ve `STOCK` modülleri açık olmalı.

| Uç | İş |
|---|---|
| `GET /v1/stock-transfers` | Liste; en eski değişiklik önce. `branchId`, `status`, `updatedSince`, `limit`, `cursor` |
| `GET /v1/stock-transfers/:id` | Tek transfer |
| `POST /v1/stock-transfers/:id/receive` | Teslim alma (`READ_WRITE`) |
| `POST /v1/stock-transfers/:id/despatch` | e-İrsaliye numarası (`READ_WRITE`) |

Fiyat ve maliyet hiçbir uçta verilmez. Göndereni ya da alanı anahtarın şubelerinde olan transfer görünür.

**Teslim alma.** Gövde boşsa her satır gönderildiği gibi alınır. Farklı gelen satır:

```json
{ "lines": [{ "lineId": "…", "receivedQuantity": 5, "damagedQuantity": 0, "reason": "SHORT" }], "shortageAction": "RETURN_TO_SOURCE", "note": "Rampa 2" }
```

Kurallar paneldekiyle aynıdır: eksik varsa `shortageAction` zorunludur (`RETURN_TO_SOURCE`, `WRITE_OFF`, `NEXT_SHIPMENT`, `SOURCE_DECIDES`). Alan şube anahtarın şubelerinde olmalıdır. Teslim alınmış transfer yeniden gönderilirse stok ikinci kez girmez, `changed: false` döner.

**e-İrsaliye.** `{ "number": "IRS2027000000001", "issuedAt": "2027-01-05T09:30:00+03:00" }`. Gönderen şube anahtarın şubelerinde olmalıdır. Numara yeniden yazılabilir; eskisi işlem kaydında kalır. Belgeyi bu sistem düzenlemez ve Gelir İdaresi'nde sorgulamaz, yalnız numarayı saklar.

| Kod | Ne zaman |
|---|---|
| `403 SCOPE` | Anahtarda `TRANSFERS` yok ya da `READ_WRITE` değil |
| `403 BRANCH_SCOPE` | İşlem yapılacak şube anahtarın dışında |
| `403 KEY_OWNER_RIGHTS` | Anahtarı açan kişinin transfer yetkisi kalmamış |
| `404 NOT_FOUND` | Transfer yok ya da anahtarın görebildiği şubelerde değil |
| `409 TRANSFER_CANCELLED` | Transfer iptal edilmiş |
