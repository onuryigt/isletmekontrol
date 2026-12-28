# Arka planda rapor, Excel fiyatını geri alma, kritik seviye: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı (`ekran/rapor-bildirimi` dalında 1. bölümün ekranı var, birleşmedi). Bugünkü ekranlar aynen çalışır. Tutarlar kuruş, zamanlar ISO 8601, `message` kişinin dilindedir.

**Yetenek bayrakları:**

- `GET /notifications/preferences` içinde `REPORTS` kategorisi varsa 1. bölüm açıktır.
- `GET /pos/menu/price-batches/last` yanıtında `batch.branchPriceCount` varsa 2. bölüm açıktır.
- `GET /stock/overview` yanıtında `levelProductCount` varsa 3. bölüm açıktır.

## 1. Arka planda hazırlanan rapor

`POST /report-files` gövdesi değişmedi: `{ "slug": "staff-hours", "format": "csv" | "xlsx" | "pdf", "params": { … } }`. Artık `staff-hours`, `unusual-treats`, `staff-demographics`, `branch-sell-counts` ve `royalty` da hazırlanır; bölge, format ve çıkarılan şube süzgeçleri de geçer.

- `404` bilinmeyen rapor; `403` ek izin yok ya da tek işletmeli hesapta şube ağı raporu.
- `GET /report-files/catalog` yalnız kişinin hazırlayabileceği raporları döner: `[{ "slug": "ledger", "title": "…", "group": "…", "exportFormats": ["csv", "xlsx", "pdf"] }]`.

**Bildirim:** dosya bitince yalnız isteyen kişiye tek bildirim gider.

```json
{ "kind": "REPORT_FILE_READY", "entityType": "REPORT_FILE", "entityId": "<dosya>", "link": "/panel/raporlar/dosyalar?dosya=<dosya>&hesap=<hesap>" }
```

- Hazırlanamazsa `kind: "REPORT_FILE_FAILED"`, neden `body` içindedir.
- Kalıcı "İndir" düğmesi için `GET /report-files/:id` (`status`, `error`, `fileName`) ve `GET /report-files/:id/download`. İndirince kişinin bildirimi okundu olur.
- Tercihlerde yeni kategori: `{ "code": "REPORTS", "label": "Rapor dosyaları", "description": "…" }`. Metinlerin altı dildeki web çevirisi gerekir.

**İndirirken erişim:** kişinin o günkü yetkisi dosyadaki şubelere, ek izne ve maliyet yazıyorsa maliyete göre yeniden aranır. Yetki kalktıysa:

```json
{ "statusCode": 403, "code": "REPORT_ACCESS_CHANGED", "message": "Bu dosya artık erişiminiz olmayan bilgiler içeriyor. Raporu yeniden hazırlayın." }
```

İletiyi gösterip yeniden hazırlamayı önerin. Rapor aboneliğinin gönderdiği dosyalar bu bölümden etkilenmez (`rapor-aboneligi.md`).

## 2. Excel fiyatını geri alma

`GET /pos/menu/price-batches/last` → `batch` içine `branchPriceCount` ve `branchAvailabilityCount` eklendi; geri alma onayında gösterin. `itemCount` yalnız şube sütunu değişen ürünü de sayar. Şube farklarını merkeze döndürme burada görünmez, kendi ucundan geri alınır (`toplu-katalog.md`).

`POST /pos/menu/price-batches/:id/undo`:

```json
{
  "prices": 1, "taxes": 0, "cancelled": 0, "skipped": ["Çay (Kadıköy)"],
  "branchPrices": 2, "branchAvailability": 1,
  "branchSkipped": [{ "itemId": "…", "itemName": "Çay", "branchId": "…", "branchName": "Kadıköy", "field": "price", "reason": "CHANGED", "previous": null, "imported": 9500, "current": 9000 }]
}
```

- `reason`: `CHANGED` sonradan değiştirilmiş, `NO_ACCESS` o şubede satış ekranını yönetme yetkisi yok ya da bölüm kapalı. Bugünkü "sonradan değiştirildiği için" metni `NO_ACCESS` için yanlıştır. `NO_ACCESS` satırında `previous`, `imported` ve `current` her zaman `null` gelir; ekran fiyat yazmaz.
- Fiyatta `null`: şube ana fiyatı kullanır. `field`: `price` ya da `available`.
- `skipped` atlanan şube satırlarını da "Ürün (Şube)" olarak içerir; `branchSkipped` ile iki kez listelemeyin.

## 3. Kritik seviye girilmemiş ürün

Yeni sayılar: `levelProductCount` (ürün), `levelTrackedCount` (seviyesi girilen), `levelMissingCount` (en az bir şubede seviyesi olmayan). "Yalnız kritik" süzgecinden etkilenmezler. Bilerek 0 girilen seviye eksik sayılmaz; bir ürün iki sayıda birden olabilir.

- `GET /stock/overview` ve `GET /purchasing/suggestions`: en üstte.
- `GET /stock/levels`, `/stock/levels/critical`, `/stock/levels/matrix`, `/stock/products`: `total` içinde.
- `GET /stock/levels` satırlarında `levelTracked` ve `levelMissing`. `levelTracked: false` satıra "Yeterli" yazmayın. Matriste seviyesi girilmemiş dolu hücre `status: "OK"` döner; sesli etiketi de "yeterli" dememelidir.

Kritik liste boşken sırayla: `levelProductCount` 0 → henüz ürün yok; `levelTrackedCount` 0 → "Kritik seviye girilmemiş" ve seviye girme bağlantısı; `levelMissingCount` > 0 → kaç üründe eksik olduğu; yalnız kalan durumda "Hepsi yeterli".
