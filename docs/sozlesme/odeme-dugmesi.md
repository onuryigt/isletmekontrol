# Ödeme notu, yöntem onayı ve ödeme düğmesi: ekran sözleşmesi

Karşılanan eksik: simpra-satis-37. Sunucu hazır, ekran yapılmadı.

## 1. Yöntemde onay ve not (panel)

Ödeme yönteminin ekleme ve düzenleme gövdesine isteğe bağlı üç alan eklendi; yanıtlarda ve kasanın yöntem listesinde de gelir:

- `askConfirm`: yöntem seçilince onay sorulur. Yalnız ekran uygular, sunucu ödemeyi reddetmez.
- `noteMode`: `NONE` (not istenmez), `OPTIONAL` (sorulur, boş geçilebilir), `REQUIRED` (boş geçilemez).
- `notePresets`: en çok 12 hazır not, her biri 1–60 karakter. Büyük küçük harf ayrılmadan yinelenen düşer.

## 2. Kasada not

- Not, ödeme isteğinin var olan `note` alanıyla gönderilir ve ödemenin kaydına yazılır.
- 400 `POS_PAY_NOTE_REQUIRED`: yöntem not istiyor, not boş. Notu sorup aynı ödemeyi yeniden gönderin.
- Kesintide alınmış ödeme, panelden alınan ödeme ve kioskta müşterinin kendi ödemesi not yok diye reddedilmez.

## 3. Ödeme düğmesi

`payButtons` satış ayarıdır, yalnız işletme katmanında tutulur; en çok 12 düğme:

```json
{ "name": "Personel yemeği", "steps": [
  { "type": "DISCOUNT", "discountId": "…" },
  { "type": "CONFIRM", "text": "Personel kartını gördünüz mü?" },
  { "type": "PAY", "paymentMethodId": "…", "note": "Personel" },
  { "type": "PRINT" },
  { "type": "GO", "to": "TABLES" } ] }
```

- Adımlar yazıldığı sırayla, her biri kendi var olan ucuyla ekranda çalıştırılır. Sunucuda zinciri tek seferde yapan bir uç yoktur; bir adım reddedilirse ekran durur ve nedenini gösterir.
- Her düğmede tam bir `PAY`, öteki adımlardan en çok birer tane olur. `DISCOUNT`, `SERVICE_CHARGE` (`APPLY` / `REMOVE`) ve `CONFIRM` ödemeden önce; `PRINT`, `DRAWER` ve `GO` (`TABLES` / `QUICK` / `PIN`) sonra gelir, `GO` en sondadır.
- `SERVICE_CHARGE` yalnız işletmenin zaten açık olan servis ücreti ayarını adisyona uygular ya da kaldırır.
- Yetki genişlemez: indirim, servis ücreti ve yöntem için kişinin kendi yetkisi aranır.
- 400 `POS_SETTINGS_INVALID`: adımlar geçersiz ya da seçilen yöntem veya indirim kaldırılmış.
- Ayarı `payButtons` olmadan kaydeden eski ekran düğmeleri silmez; `null` hepsini kaldırır.
