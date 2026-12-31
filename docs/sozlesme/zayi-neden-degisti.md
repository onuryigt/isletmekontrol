# Zayi neden değişti: ekran sözleşmesi

`GET /stock/wastes/why`: süzgeçler `GET /stock/wastes` ile aynı (`businessId`, `branchId`, `warehouseId`, `productId`, `reasonId`, `q`, `from`, `to`). Yalnız okur. Yetki zayi listesiyle aynıdır; süzgeçteki şubelerin hepsinde maliyeti görmeyen `403` alır (listedeki `seesCost: false` ise düğmeyi göstermeyin).

- `previous`: hemen önceki eşit uzunluktaki dönem. İptal edilen kayıt iki dönemde de sayılmaz; `status` süzgeci uygulanmaz.
- `before.cost`, `after.cost`, `diff`: kuruş. `after.cost`, listedeki `total.cost` ile aynıdır.
- `quantityEffect + priceEffect = diff`. Fiyat etkisi, iki dönemde de zayi olan üründe birim maliyet farkı çarpı bu dönemki miktardır; gerisi miktardandır. Tutarı aynı kalan ürün de (az miktar, yüksek fiyat) bu ayrıma girer, listede yer almaz.
- `products`, `reasons`, `branches`: en çok değişen 6 satır (`key`, `label`, `before`, `after`, `diff`) ile kalanların toplamı `rest: { count, diff }`. Her birinin toplamı `diff`. Miktar yalnız üründe anlamlıdır, stok birimiyledir.
- `unpriced`: alış fiyatı olmadığı için tutara girmeyen kayıt sayısı, iki dönemde.
- `bigDay`: tek bir gün dönemin en az yüzde 40'ıysa o gün; yoksa `null`.
