# Belgenin muhasebeye geçme durumu

Muhasebe dosyasına (`GET /accounting/journal/export`) giren alış ve satış faturası, ödeme ve tahsilat
işaretlenir. Gider, adisyon, kapanış ve amortisman fişlerinde işaret yoktur. Bugünkü ekranın isteği değişmeden
çalışır; aldığı dosya da belgeleri işaretler.

Yetenek bayrağı: `GET /finance/invoices/meta` yanıtında `accountingExport: true`.

## Durumlar

| Değer | Anlamı | Önerilen etiket |
|---|---|---|
| `NONE` | Hiç geçmedi | Geçmedi |
| `EXPORTED` | Geçti, değişmedi | Muhasebeye geçti |
| `CHANGED` | Geçtikten sonra değişip yeniden onaylandı | Yeniden aktarılmalı |
| `REMOVED` | Geçtikten sonra onayı kalktı ya da iptal edildi | Muhasebeden çıkarılmalı |

Onayı kaldırılıp hiçbir muhasebe alanı değişmeden yeniden onaylanan belge `EXPORTED` kalır.

## Fatura listesi ve ayrıntısı

`GET /finance/invoices` ve `/finance/invoices/export`: `accounting=NONE|EXPORTED|CHANGED` süzgeci.
`NONE` yalnız onaylı belgeleri getirir (taslak zaten geçmez). `CHANGED`, `REMOVED` belgeleri de getirir.

Listedeki her satırda ve ayrıntıda:

```json
"accounting": { "state": "EXPORTED", "exportedAt": "2027-03-01T09:12:00.000Z", "exportedByName": "Ayşe", "layout": "GENEL", "batchId": "…" }
```

İrsaliyede `accounting` null'dır. `NONE` durumunda öteki alanlar null'dır.

## Yevmiye önizlemesi ve dosyası

`GET /accounting/journal` ve `/accounting/journal/export` için isteğe bağlı alanlar:

| Alan | Değer | Etki |
|---|---|---|
| `documents` | `ALL` (varsayılan), `NEW` | `NEW`: yalnız `NONE` ve `CHANGED` belgelerin fişleri; gider, adisyon, kapanış fişi eklenmez |
| `batchId` | dosya kimliği | Daha önce alınan dosyanın belgeleri yeniden iner; işaretler değişmez. Tarih aralığı yine zorunludur (dosyanın `from`/`to` değerleri verilir) |
| `mark` | `true` (varsayılan), `false` | `false`: dosya iner, belge işaretlenmez |

Önizleme hiçbir zaman işaretlemez. Yanıtına eklenenler:

```json
"exportCounts": { "none": 4, "exported": 31, "changed": 1, "removed": 1 },
"removedDocuments": [{ "id": "…", "documentNo": "ABC2027000000007", "documentDate": "2027-02-11", "grandTotal": 12000, "status": "CANCELLED", "deleted": false, "exportedAt": "…" }]
```

`entries[]` içindeki belge fişleri `documentId`, `exportState`, `exportedAt` taşır. `removedDocuments` en çok 100
satırdır; bu belgeler muhasebe programından elle çıkarılmalıdır.

Aynı işletme için aynı anda istenen iki `NEW` dosyası aynı belgeyi paylaşmaz.

## Alınan dosyalar

`GET /accounting/journal/batches?businessId=…` (FINANCE_VIEW, FINANCE_MANAGE ya da FINANCE_APPROVE)

```json
{ "items": [{ "batchId": "…", "layout": "LOGO", "exportedAt": "…", "exportedByName": "Ayşe", "documentCount": 12, "from": "2027-02-01", "to": "2027-02-28" }], "canUnmark": true }
```

Belge başına yalnız son aktarım tutulur: yeniden aktarılan belge eski dosyanın sayısından düşer.

## İşareti kaldırma

`POST /accounting/journal/unmark` (işletme genelinde FINANCE_MANAGE; `canUnmark` ile gösterilir)

```json
{ "businessId": "…", "invoiceIds": ["…"], "reason": "Yanlış dosya" }
```

Yanıt `{ "unmarked": 1 }`. Hatalar: 400 gerekçe 3 karakterden kısa ya da liste boş, 403 yetki yok, 404 belge bu
işletmede yok ya da işaretli değil (hiçbiri değişmez).
