# X raporunda salon süzgeci ve yazıcı seçimi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç yoktur. Hepsi `POS_REPORTS_VIEW` ister (`403`).

**Yetenek bayrağı:** `GET /pos/day-end` yanıtındaki `reportPrinters` ve `reportAreas`. Yalnız rapor yetkisi olana gelir; yoksa yeni alanlar gönderilmez (eski sunucu `400` döner).

```json
{ "reportPrinters": [ { "id": "uuid", "name": "Kasa", "isDefault": true } ], "reportAreas": [ { "id": "uuid", "name": "Bahçe" } ] }
```

Etiket yazıcısı ve mutfak ekranı listede yoktur. Tek yazıcı varsa seçim göstermeye gerek yoktur.

## Rapor

`GET /pos/reports/x?scope=branch&areaId=uuid` ve panelde `GET /pos-admin/drawers/:branchId?areaId=uuid`. Öteki süzgeçlerle (`from`, `to`, `memberId`, `terminalId`) birlikte kullanılabilir. Gövde aynıdır; X yanıtında `applied` içine `"areaName": "Bahçe"` eklenir (süzgeç yoksa alan gelmez).

- Ciro, ödemeler, iadeler, ürünler, iptal ve ikramlar, açık masalar o salonun masalarındaki adisyonlardır. İade, adisyonunun salonunda düşer.
- Masasız satış, paket ve cari tahsilat hiçbir salona girmez: salonların toplamı şube toplamından az olabilir. Kurye vardiya nakdi `null` gelir.
- Masa başka salona taşındıysa eski adisyonları da yeni salonunda görünür.

## Fiş

`POST /pos/reports/x/print`, iki yeni isteğe bağlı alan:

```json
{ "clientRequestId": "uuid", "sections": ["SUMMARY", "PRODUCTS"], "scope": "branch", "areaId": "uuid", "printerId": "uuid" }
```

Yanıt değişmedi: `{ "clientRequestId", "jobId", "status", "duplicate", "printerName", "language" }`. Başlığın altında `Salon: Bahçe` yazar (İngilizce fişte `Area:`), tutarlar o salonundur. `printerId` yoksa terminalin adisyon yazıcısı, o da yoksa şubenin varsayılanı kullanılır. Aynı `clientRequestId` başka süzgeçle gelse de ikinci fiş basılmaz; süzgeç ya da yazıcı değişince yeni kimlik üretilir.

Eski yol `GET /pos/reports/x?print=yes` da `areaId` ve `printerId` alır. Kişi, terminal ya da salon süzgeci seçildiyse adı özetin altına yazılır.

| Durum | Yanıt |
|---|---|
| Salon yok ya da başka şubenin | `404 POS_AREA_NOT_FOUND` |
| Yazıcı yok, başka şubenin, kaldırılmış ya da rapor basamaz | `400 POS_PRINTER_INVALID` |
| Yazıcı seçilmedi, varsayılan da yok | `400 POS_NO_BILL_PRINTER` |
| Süzgeçte kayıt yok (özet istenmediyse) | `422 POS_REPORT_EMPTY` |
