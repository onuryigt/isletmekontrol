# Şube fiyat tablosunda düzenleme: ekran sözleşmesi

Karşılanan eksik: simpra-urun-stok-16. Sunucu ve ekran hazır (`apps/web/src/pages/panel/pos/BranchMatrix.tsx`); bölüm fiyatı şubesinin yanında kendi sütunundadır. Liste fiyatı kaydedilmeden hemen önce yeniden okunup karşılaştırılır. Göç yok. Yetki `POS_MANAGE`.

## Okuma

`GET /pos/menu/branch-matrix?businessId=…&areas=1` bugünkü yanıta şunları ekler; `areas` alanı gelmezse sunucu eskidir, tablo salt okunur kalır:

- `areas: [{ id, name, branchId, listId, revenueCenter: { id, name } | null }]`: kendi fiyat listesi olan salon bölümleri. Gelir merkezi sütunu bununla kurulur.
- `lists: [{ id, name, branchIds }]`: bağlı fiyat listeleri; `branchIds` listenin şubenin tamamında geçtiği yerler.
- `items[].areaPrices: [{ areaId, price }]`: bölümün ayrı fiyatı. Satırı olmayan bölümde şubenin fiyatı geçer.
- `items[].cells[].listPrice`: şubeye bağlı listedeki fiyat ya da `null`. Doluysa kasa bunu kullanır, hücrenin `price` değeri geçmez.

## Yazma

`PUT /pos/menu/branch-matrix`

```json
{ "businessId": "…", "reason": "Yaz fiyatı", "cells": [
  { "itemId": "…", "branchId": "…", "price": 2300, "was": null },
  { "itemId": "…", "branchId": "…", "price": null, "was": 10800 },
  { "itemId": "…", "branchId": "…", "available": false } ] }
```

- Yalnız değişen hücreler gönderilir, en çok 5000. `price: null` merkez fiyatına döndürür. `was` ekranda görülen şubeye özel fiyattır (`override` değilse `null`).
- Yanıt `{ changed, drafted }`. Fiyat versiyonu açıksa fiyatlar taslağa yazılır ve `drafted` sayılır; merkez fiyatına dönüş ve satış durumu hemen geçer.
- Biri geçmezse hiçbiri yazılmaz: 409 `POS_MATRIX_STALE` (`cells`: değişmiş hücrelerin şimdiki fiyatı), 403 yetki dışı şube, 400 `POS_BULK_INVALID`.
- Liste ya da bölüm fiyatı `PUT /pos-admin/price-lists/:listId/prices` ile değişir (`target: "item:<ürün>"`). Aynı liste başka yerlere de bağlıysa orada da değişir; ekran bunu kaydetmeden söylemelidir.
