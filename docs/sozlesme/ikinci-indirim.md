# Aynı adisyona birden çok indirim: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır: `addDiscount` göndermeyen istek eskisi gibi var olan indirimin yerine geçer.

- Ekleme: `{ "type": "DISCOUNT", "addDiscount": true, ... }`. Öbür alanlar bugünkü adisyon indirimiyle aynıdır. Adisyonda indirim yoksa ilk indirim olur.
- Her indirim, öncekilerden **kalan** tutara uygulanır: 100 ₺'de %10 ve %10 toplam 19 ₺ indirir.
- Yetki sınırı ve onay, indirimlerin **toplamıyla** tartılır; küçük parçalarla sınır aşılamaz. Onay penceresindeki tutar ve yüzde toplamdır.
- İşletme izinli oranları seçtiyse elle girilen yüzdelerin **birleşik** etkisi en yüksek izinli oranı aşamaz: en çok %20 izinliyken %10 ve %10 (toplam %19) olur, üçüncüsü 400 `POS_DISCOUNT_RATE_NOT_ALLOWED` ve `max` döner. Tanımlı indirimler bu sınıra girmez.
- Adisyon yanıtı: `discounts: [{ id, type, value, maxAmount, name, reason, byName, amount }]`, uygulanma sırasıyla. `discount.amount` hepsinin toplamıdır; `discount.name` yalnız ilkinin adıdır. Ekran birden çok indirimde listeyi göstermelidir.
- Kaldırma: `{ "type": "REMOVE_DISCOUNT", "discountKey": "<discounts[].id>" }` yalnız o indirimi, `discountKey` verilmezse hepsini kaldırır. Kimlikler her yanıtta yeniden okunmalıdır; ilk indirim kalkınca sıradaki ilk sıraya geçer.
- Hatalar (400): `POS_DISCOUNT_LIMIT` (en çok 5), `POS_DISCOUNT_DUPLICATE` (aynı tanımlı indirim), `POS_NO_DISCOUNT`, `POS_COMMAND_INVALID` (kaleme ikinci indirim).
- Kapanan satışta indirim adları ve sebepleri ` + ` ile birleşir.

**Kesintide tutar:** `apps/web/src/pages/pos/ticketPricing.ts` şu an yalnız ilk indirimi (`discount`) hesaba katar. Birden çok indirimi olan adisyonda `discounts[]` listesinin kalanı `priceTicket`'a `extraDiscounts` olarak verilmeli; yoksa internet kesikken eklenen kalemle ekrandaki toplam fazla görünür.
