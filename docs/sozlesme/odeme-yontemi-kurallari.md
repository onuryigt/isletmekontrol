# Ödeme yöntemi kuralları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Kural koyulmamış yöntem bugünkü gibi çalışır.

## 1. Panel (ödeme yöntemleri sayfası)

`POST /pos/payment-methods` ve `PATCH /pos/payment-methods/:id` iki yeni, isteğe bağlı alan alır. `GET /pos/payment-methods` aynı alanları döner.

| Alan | Değer | Anlamı |
|---|---|---|
| `roleIds` | rol kimlikleri, en çok 50; `[]` herkes | Bu yöntemle yalnız bu roller ödeme alır. Hesap sahibi kısıtlanmaz. |
| `tipMaxPercent` | 1–100 tam sayı; `null` tavan yok | Bir ödemede bahşiş, o ödemenin tutarının en çok bu yüzdesidir. |

Hatalar: 400 `POS_ROLE_NOT_FOUND` (rol bu hesapta yok).

Bütün seçili roller silinirse yöntemi yalnız hesap sahibi kullanabilir; panel bunu göstermelidir.

## 2. Kasa

`GET /pos/terminal/ops`: kişinin rolüne kapalı yöntem varsa `restrictedPaymentMethodIds: ["uuid"]` gelir, yoksa alan hiç gelmez. Bu yöntemlerin düğmesi, hızlı ödemesi ve kısayolu gösterilmez. Satış paketindeki `paymentMethods[]` içinde `tipMaxPercent` vardır; bahşiş alanı buna göre sınırlanır.

`PAY` ve `PAYMENT_EDIT` hataları (hiçbir şey yazılmaz, aynı sürümle yeniden denenebilir):

- 403 `POS_METHOD_ROLE`: yöntem kişinin rolüne kapalı.
- 400 `POS_TIP_LIMIT` `{ "maxTip": 5000, "percent": 10 }`: bahşiş tavanı aşıldı. `maxTip` kuruştur.

Bağlantı yokken alınmış ödeme iki kuralla da reddedilmez, çünkü para kasaya girmiştir. Müşterinin uygulamadan ya da kiosktan kendi ödemesine rol kuralı uygulanmaz.
