# Hangi malzemeyi saymalı: ekran sözleşmesi

`GET /stock/counts/suggestions?businessId=…&branchId=…&warehouseId=…` (hepsi isteğe bağlı). `STOCK_VIEW` ister; beklenen miktarı ve farkı söylediği için kör sayan 403 alır. Yalnız okur, kişinin gördüğü şubelerle sınırlıdır.

```json
{ "warehouses": [{
  "warehouse": { "id": "…", "name": "Ana depo" }, "branch": { "id": "…", "name": "Merkez" },
  "unpriced": 1, "share": 87,
  "items": [{
    "product": { "id": "…", "name": "Kıyma", "unit": "kg" },
    "negative": false, "stock": 20, "lastCountAt": "2026-12-16T09:00:00.000Z", "days": 15,
    "used": 4, "usedValue": 160000,
    "past": { "counts": 1, "short": 1, "over": 0, "net": -3, "value": -120000 }
  }]
}] }
```

- Önerisi olmayan depo listeye girmez.
- `used`: son **onaylı** sayımdan beri çıkan miktar (satış, zayi, üretimde kullanım, transfer; satış ve zayi iptali, geri alınan üretim ve iptal edilen gönderim düşülür). Malzeme hiç sayılmadıysa (`days: null`) son 90 gün.
- `past`: son en çok 3 onaylı sayım; `short` eksik, `over` fazla çıkan sayım sayısı, `net` farkların toplamı. `value` bugünkü son alış fiyatıyladır.
- **Sıra**: önce stoğu eksiye düşenler. Sonra "çıkan tutar × fark oranı" büyük olan. Fark oranı, önceki sayımlar arasında çıkan malın ne kadarının fark olarak görüldüğüdür; malzemede en az iki sayım aralığı yoksa deponun oranı kullanılır, deponun da geçmişi yoksa sıra yalnız çıkan tutara göredir.
- **Listeye girmeyen**: son 7 günde sayılan (stoğu eksi değilse), son sayımdan beri çıkışı olmayan, açık ya da onay bekleyen sayımda bulunan ve alış fiyatı bilinmeyen malzeme. Sonuncuların sayısı `unpriced` ile gelir.
- Liste, sıralama puanının beşte dördünü kapsayınca kesilir; depo başına en çok 10 malzeme.
- `share`: seçilenlerin, depodan son sayımlardan beri çıkan toplam tutardaki payı (yüzde).
- `usedValue` ve `past.value` maliyet görme yetkisi yoksa `null` gelir.

Ekran: Envanter sayımı sayfasında listenin üstünde. "Yalnız bunları say" `POST /stock/counts` ucunu `productIds` ile çağırır; o gün açık kart varsa malzemeler ona eklenir. Yanıttaki `results[0].countId` açılır.
