# Gözden geçirilecek sabit maliyetler: ekran sözleşmesi

`GET /finance/recurring-costs/attention?businessId=…&branchId=…`: yetki `FINANCE_VIEW` ya da `FINANCE_MANAGE`, yalnız okur. Yanıt `{ monthlyEffect, items }`; satırda en az biri dolu:

- `drift: { planned, actual, payments }`: ödenen tutar tanımdakinden ayrılmış. Sabit tutarda son ödeme yüzde 2'den, değişken tutarda son 3 ödemenin ortalaması yüzde 10'dan çok ayrıysa. Tanım son ödemeden sonra değiştirildiyse söylenmez. Değişken tutarda ortalamaya yalnız bugünkü tutarla beklenmiş ödemeler girer.
- `rise: { day, amount, average, pct, yearAgo }`: değişken tutarda son ödeme, önceki 3 ödemenin ortalamasından en az yüzde 15 fazla. `yearAgo` geçen yıl aynı dönemdeki (20 gün içindeki) ödemedir; mevsimlik artış ayırt edilsin diye.
- `ending: { day, daysLeft }`: bitişine 60 gün kalan ya da 60 gün içinde bitmiş, arşivlenmemiş tanım. Geçmişse gün eksidir; bitmiş tanımda `drift` ve `rise` boştur, `monthlyEffect` 0’dır.
- `monthlyEffect`: tutar `drift.actual` yapılırsa aylık gider tahmininin değişimi (kuruş); kökteki alan toplamdır. Sıralama bunun büyüklüğüne göredir.
- `canManage`: tutarı değiştirebilir.

Tutarlar gerçek gider kaydından okunur; silinen giderin ödemesi sayılmaz. Düzeltme var olan `PATCH /finance/recurring-costs/:id` ile `{ amount, expectedAmount }` gönderilerek yapılır; `expectedAmount` ekranda görünen tutardır (`drift.planned`). Tutar bu arada değiştiyse kayıt yapılmaz, `409 COST_AMOUNT_CHANGED` döner. Kayıtta bugünden sonraki bekleyen ödemeler yeni tutarla yeniden yazılır, ödenmişler değişmez.
