# Ödemeler listesi PDF'i

`GET /pos-admin/reports/payments?format=pdf` (SALES_VIEW). Listenin bütün süzgeçleri aynen geçer: `businessId`,
`branchId`, `from`, `to`, `status`, `methodId`, `kind`, `bank`, `source`, `provider`, `deleted`, `offline`, `match`, `q`.
`limit` ve `offset` dikkate alınmaz.

Dosya `odemeler-<şube>-<baş>_<son>.pdf` adıyla iner; istek dilinde yazılır. İçinde uygulanan süzgeçler, ekrandaki
`totals` alanıyla aynı durum toplamları (adet, tutar, bahşiş) ve ödemeler (banka, kart son 4, yetki kodu dahil) vardır.
En yeni 5.000 ödeme listelenir; fazlası varsa dosyada yazar ve toplamlar yine bütün ödemeleri kapsar.

`q` fiş numarası, yetki (onay) kodu, referans ve kartın son 4 hanesinde arar. `bank` banka adının bir parçasıdır; seçenekler
yanıtın `options.banks` alanındadır.

Liste yanıtına `timeZone` ve `scopeLabel` alanları eklendi (`scopeLabel` varsa sunucu ödemeler PDF'ini destekler).

Hatalar: 400 bilinmeyen durum ya da geçersiz tarih; 403 yetkisiz; 404 başka hesabın şubesi. PDF yalnız `daily-methods`
ve `payments` için hazırlanır, öteki raporlar 400 döner.
