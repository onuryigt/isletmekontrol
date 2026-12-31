# Daha ucuza alabilirdiniz

`GET /purchasing/savings?businessId&branchId&from&to`: dönemin mal girişleri, o gün başka tedarikçiden alınabilecek fiyatla kıyaslanır. Dönem yazılmazsa son 90 gün, en çok 366 gün. Yetki stok görme ya da yönetimi (`STOCK_VIEW`, `STOCK_MANAGE`). Birden çok para birimi varsa işletme seçilmelidir.

```json
{
  "range": { "from": "2026-10-03", "to": "2026-12-31" }, "lookbackDays": 30, "currency": "TRY",
  "compared": 12000, "saving": 2000,
  "items": [{ "product": { "id": "uuid", "name": "Un" }, "unit": "kg", "lines": 1, "quantity": 10, "paid": 12000, "saving": 2000,
    "example": { "supplierName": "Halk Gıda", "day": "2026-12-26", "cost": 1200, "alternative": { "supplierId": "uuid", "supplierName": "Metro", "cost": 1000, "source": "OFFER", "day": "2026-12-26" } } }],
  "rest": { "count": 0, "saving": 0 }, "unknownSupplier": 0
}
```

**Seçenekler.** Her alış satırı için, başka her tedarikçiden bir fiyat:

1. `OFFER`: alış gününde geçerli tedarikçi fiyatı (anlaşma ya da süreli teklif). Sonradan başlayan teklif geçmiş alışa uygulanmaz.
2. Teklifi yoksa `PURCHASE`: o tedarikçiye alış gününde ya da önceki 30 günde ödenmiş **en son** fiyat. Daha eski ucuz fiyat, sonradan pahalılaştıysa sayılmaz. İki satırda da marka yazılıysa ve farklıysa kıyaslanmaz.

En ucuz seçenek alış fiyatından en az yüzde bir düşükse fark `saving` olur (KDV hariç, stok birimine çevrilmiş).

- `compared`: en az bir seçeneği bulunan alışların tutarı. Sıfırsa ekranda kart görünmez.
- `example`: ürünün en çok fark eden alışı. Fiyatlar `unit` birimi başına kuruştur (varsa gösterim birimi).
- `unknownSupplier`: tedarikçisi yazılmadığı için kıyaslanmayan satır sayısı.
- Şube seçilse de seçenekler, kişinin görebildiği öbür şubelerin alışlarını kapsar. Göremediği şubenin fiyatı kullanılmaz.
- İptal edilen giriş, fiyatsız satır ve arşivlenen tedarikçi seçenek olmaz.
- Geri giden mala ödenmiş sayılmaz: asıl faturaya bağlı onaylı iade ve teslimde geri çevrilen mal alıştan düşülür. Faturaya bağlanmamış iadenin hangi alıştan olduğu bilinmez, düşülmez.
- İşletme seçilmediyse bütünüyle arşivlenmiş işletme hesaba girmez.
- Kalite, teslim ve en az sipariş farkı hesaba katılmaz; ekranda yazar.

En çok 20 ürün gelir, kalanlar `rest` içindedir.

**Asistan:** "Hangi ürünü daha ucuza alabilirdim?", "Geçen ay hangi malzemeleri pahalı aldık?" gibi sorular (`purchase_savings`) aynı hesapla, kredi harcamadan yanıtlanır. Dönem yazılmazsa bu ay. Tek ürünün adı yazılırsa bu araç yanıtlamaz; dökümü satın alma ekranındadır.
