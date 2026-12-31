# Üye uygulamasından bahşiş

Üye "Uygulamadan öde" seçtiyse sepette bahşiş seçer; tutar hesapla birlikte karttan çekilir ve adisyona ödemenin bahşişi olarak yazılır. Bahşiş adisyon toplamına ve ciroya girmez; bahşiş raporu ve havuzu onu öteki bahşişler gibi sayar.

## Ne zaman sorulur

- "Mobil menüde bahşiş öner" açık, "Bahşiş alınır" kapalı değil ve ödeme sağlayıcısı varsa. Ödeme yönteminin "Bahşiş alınabilir" işareti ve üst sınırı kasadaki ödeme içindir, burada aranmaz.
- Seçenekler `appTips` ile gelir: `POST /pos/qr/quote` ve `POST /mobile-app/pickup/:branchId/quote`, `{ kind, options: [{ value, amount }], default }`. Alan yoksa sunucu bahşiş kabul etmez, ekran sormaz.
- Önerilen seçenek yalnız yazıyla belirtilir; hiçbir seçenek seçili gelmez.

## İstek

`tip` (kuruş): `POST /mobile-app/pickup/:branchId/order` ve `POST /mobile-app/orders`. `seenTotal` bahşişi içermez.

| Kod | Anlamı |
| --- | --- |
| `APP_TIP_OFF` | Bahşiş alınmıyor ya da ödeme uygulamadan değil |
| `APP_TIP_LIMIT` | Bahşiş hesabı ve önerilen en büyük tutarı aşıyor |

Gel-al ve eve serviste 400 döner, sipariş açılmaz. Masada sipariş zaten verilmiştir: yanıt 201 ve `payment: null`, `paymentError`, `paymentCode`. İki durumda da para çekilmez.

Garson onayı bekleyen masa siparişi adisyonda olmadığı için uygulamadan ödenmez: yanıt `APP_PAY_AFTER_APPROVAL`, sipariş "Kasada ödenecek" olur. Üye ekranı bu menüde ödemeyi baştan kasaya alır.

## Kayıt ve iade

- `mobile_payments.amount` karttan çekilen tutardır, `tip` onun içindeki bahşiştir.
- Kısmi iade önce hesaptan düşer. Hesabın kalanı bütünüyle iade edilirse bahşiş de döner. `GET /mobile-admin/payments/:id/refunds` yanıtında `remaining` hesabın kalanı, `tip` onunla dönecek bahşiştir.
- Kasada ödeme silinirse ya da sipariş reddedilip ödeme iade edilirse tamamı döner.
- Raporda bahşiş adisyonun garsonuna yazılır (garson yoksa "Mobil uygulama"). Havuzda yalnız ödeme alan personel pay alır.
- Kasası sayılmış ödeme açık adisyonda iade edilirse bahşiş alındığı kayıtta, personelde kalır: üyeye yalnız hesap döner, yeniden işlenen ödeme bahşişsizdir, hesabın tamamı dönünce ödeme "İade edildi" olur.
- Kapanmış adisyonun iadesinde bahşiş personelde kalır (nakit ve karttaki kural). Bu ödeme "Alındı" görünmeyi sürdürür.
- Adisyona kendiliğinden işlenemeyen ödeme kasada hesap tutarıyla, bahşişsiz elle işlenir.
