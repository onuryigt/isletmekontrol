# Ödeme yöntemi kullanımı ve sıra önerisi

`GET /pos/payment-methods/usage?businessId=` (`POS_MANAGE`). `GET /pos/payment-methods` yanıtındaki `usage: true` sunucunun bu ucu tanıdığını söyler.

```json
{ "days": 30, "uses": [{ "id": "…", "count": 150 }], "swap": { "reason": "MAIN", "from": "…", "to": "…", "fromCount": 50, "toCount": 150 } }
```

- `uses`: açık yöntemlerle kasadan alınan başarılı ödemelerin sayısı. Silinen ödeme, internetten ve misafirin telefonundan gelen ödeme sayılmaz; onlarda yöntemi kasiyer seçmez.
- `swap`: `to` öne, `from` onun yerine geçerse kasada daha kolay seçilir. En çok bir öneri döner; uygulanınca varsa sonraki gelir. Sıra kendiliğinden değişmez, panel `PUT /pos/payment-methods/order` ile yazar.
  - `MAIN`: aynı türde (kart ya da nakit) ilk sıradaki yöntem adisyonda büyük düğmedir.
  - `MENU`: ödeme ekranı dörtten çok yöntemde ilk üçünü düğme yapar, kalanı menüye koyar. İlk nakit ve ilk kart bu öneriyle yerinden oynamaz. Her adisyonda görünmeyen türler (cari, sadakat, ödenmez, personel puanı) sayılmaz.
- Öneri koşulları: arkadaki en az 30 ödemede ve 7 ayrı günde kullanılmış, öndekinin en az 1,5 katı, fark üç standart sapmadan büyük, son 7 günde de önde ve hiçbir şubede öndekinden az değil. Yalnız bazı rollere açık yöntem önerilmez.
