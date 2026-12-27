# Dış programın satınalma siparişleri: ekran ve entegrasyon sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç: `20270301279800_dis_satinalma`. Bugünkü ekran ve anahtarlar değişmeden çalışır.

Muhasebe ya da tedarikçi programı onaylanmış siparişleri okur ve kendi tarafındaki durumu geri yazar. Yazılan durum bilgidir: siparişin kendi durumu, teslim alma ve stok yalnız panelden değişir.

## 1. Ekranda yapılacak

- **Anahtar oluşturma:** `GET /api-access/keys` → `acceptsPurchases: true` ise `dataGroups` içinde `PURCHASES` seçtirin ("Satınalma siparişlerini okur, durumunu yazar"). Yanında "Tedarikçi adı ve alış fiyatları bu programa açılır" deyin. Kendiliğinden açılmaz; eski anahtarda kapalıdır. `READ` kapsamlı anahtar yalnız okur, durum yazmak `READ_WRITE` ister.
- **Sipariş ayrıntısı ve listesi:** `/purchasing/orders` yanıtlarında `external`; bildirim yoksa `null`. Alan hiç yoksa sunucu eskidir.

```json
{ "external": { "status": "SHIPPED", "statusLabel": "Yola çıktı", "reference": "LG-778", "note": "Plaka 34 ABC 12", "source": "Muhasebe", "at": "2027-01-06T05:00:00.000Z" } }
```

`source` yazan anahtarın adıdır. `REJECTED` uyarı rengiyle gösterilsin: tedarikçi siparişi kabul etmemiştir, mal beklenmez ama sipariş açık durur.

## 2. Uçlar

`Authorization: Bearer <anahtar>`. `API_ACCESS` ve `STOCK` modülleri açık olmalı.

| Uç | İş |
|---|---|
| `GET /v1/purchase-orders` | Liste; en eski değişiklik önce |
| `GET /v1/purchase-orders/:id` | Tek sipariş |
| `POST /v1/purchase-orders/:id/status` | Durum bildirimi |

Liste süzgeçleri: `branchId`, `supplierId`, `status` (`OPEN` ya da `APPROVED`, `SENT`, `PARTIAL`, `RECEIVED`, `CLOSED`, `CANCELLED`), `updatedSince` (saat dilimiyle: `2027-01-05T09:30:00Z`), `limit` (en çok 200), `cursor`.

Taslak sipariş hiçbir uçta görünmez. Düzenli okuyan program son okuduğu `updatedAt` değerinden beş dakika öncesini `updatedSince` olarak versin ve `id` ile eşlesin; aynı anda kaydedilen değişiklik böylece kaçmaz.

```json
{
  "id": "…", "number": "S-00001", "status": "APPROVED", "branchId": "…", "warehouseId": "…", "warehouseName": "Ana depo",
  "supplierId": "…", "supplierName": "Değirmen Toptan", "orderDate": "2027-01-05", "expectedDate": "2027-01-06", "note": null,
  "currency": "TRY", "total": 125,
  "lines": [{ "id": "…", "productId": "…", "productCode": "STK-1", "productName": "Un", "quantity": "10", "receivedQuantity": "0", "unit": "kg", "unitPrice": "12.5", "note": null }],
  "external": null, "createdAt": "…", "updatedAt": "…"
}
```

Tutarlar KDV hariç ve para birimi cinsindendir. Fiyatı girilmemiş satırda `unitPrice` `null` olur, `total` o satırı içermez.

## 3. Durum bildirimi

```json
{ "status": "SHIPPED", "reference": "LG-778", "note": "Plaka 34 ABC 12", "occurredAt": "2027-01-06T08:00:00+03:00" }
```

- `status`: `ACCEPTED`, `PREPARING`, `SHIPPED`, `DELIVERED`, `INVOICED`, `REJECTED`.
- `reference` siparişin dış programdaki numarasıdır; gönderilmezse eskisi kalır, `null` siler. `note` yalnız o duruma aittir; gönderilmezse silinir.
- `occurredAt` verilirse ve kayıtlı andan eskiyse bildirim yok sayılır (`changed: false`); geciken bildirim yenisini ezmez. Verilmezse şimdiki an yazılır.
- Yanıt siparişin kendisi ve `changed`. Aynı durum yeniden gönderilirse bir şey değişmez; tekrar kimliği gerekmez.
- Teslim alınmış ve kapatılmış siparişe de yazılabilir (faturalandı bildirimi sonra gelir).

| Kod | Ne zaman |
|---|---|
| `403 SCOPE` | Anahtarda `PURCHASES` yok ya da yazma için `READ_WRITE` değil |
| `403 BRANCH_SCOPE` | Süzgeçteki şube anahtarın dışında |
| `404 NOT_FOUND` | Sipariş yok, taslak ya da anahtarın şubeleri dışında |
| `409 ORDER_CANCELLED` | Sipariş iptal edilmiş |

İşlem kaydına `api.purchase_order_status` düşer (`meta`: önceki ve yeni durum, anahtarın adı).
