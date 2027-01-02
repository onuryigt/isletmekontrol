# Ödeme yöntemi kullanımı ve sıra önerisi

`GET /pos/payment-methods/usage?businessId=` (`POS_MANAGE`). `GET /pos/payment-methods` yanıtındaki `usage: true` sunucunun bu ucu tanıdığını söyler.

```json
{ "days": 30, "total": 220, "uses": [{ "id": "…", "count": 150 }], "swap": { "reason": "MAIN", "from": "…", "to": "…", "fromCount": 50, "toCount": 150 } }
```

- `uses`: açık yöntemlerle kasadan alınan başarılı ödemelerin sayısı. Silinen ödeme, internetten ve misafirin telefonundan gelen ödeme sayılmaz; onlarda yöntemi kasiyer seçmez.
- `total`: arşivdeki yöntemlerle birlikte bütün kasa ödemeleri; paylar buna göre yazılır.
- `swap`: `to` öne, `from` onun yerine geçerse kasada daha kolay seçilir. En çok bir öneri döner; uygulanınca varsa sonraki gelir. Sıra kendiliğinden değişmez, panel `PUT /pos/payment-methods/order` ile yazar.
  - `MAIN`: adisyondaki büyük düğme, türünün (kart ya da nakit) hızlı ödemesi açık ilk yöntemidir. Hızlı ödemesi kapalı yöntem için ya da ödeme alan kasalardan birinde hızlı ödeme kapalıysa bu öneri çıkmaz. Hiçbir karta tuş verilmemişse F9 (nakitte F8) da öne alınana geçer; panel bunu yazar.
  - `MENU`: ödeme ekranı dörtten çok yöntemde ilk üçünü düğme yapar, kalanı menüye koyar. Büyük düğmedeki yöntem menüye gönderilmez, öne alınan kart türünün ilkinin önüne geçmez. Cari yalnız açıksa yer kaplar. Kimi adisyonda görünmeyen sadakat ve ödenmez ile role kapalı yöntem menüyü doldurmuş sayılmaz, ama öne alınan yerin herkeste düğme olması için sayılır.
- Öneri koşulları: arkadaki en az 30 ödemede ve 7 ayrı günde kullanılmış, öndekinin en az 1,5 katı, fark üç standart sapmadan büyük, son 7 günde de önde ve hiçbir şubede öndekinden az değil. Yalnız bazı rollere açık yöntem önerilmez.
