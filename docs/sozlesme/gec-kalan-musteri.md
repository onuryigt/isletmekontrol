# Bu kez geç kalan müşteri: ekran sözleşmesi

`GET /finance/parties/late-payers?businessId=…`: yetki cari kartları görenlerle aynı, yalnız okur. Açık faturası **kendi ödeme alışkanlığını** aşan müşteri işletmeleri verir. Vadesi geçenler süzgecinden farkı: hep 40. günde ödeyen firma her ay listeye girmez, 10 günde ödeyen firma 25. günde hâlâ ödemediyse vadesi dolmadan söylenir.

Yanıt `{ items, total }`; satırda:

- `usualDays`, `settled`: en yeni en çok 12 ödenmiş faturada belge gününden kapatan tahsilata kadar geçen günlerin ortancası ve fatura sayısı. Dörtten az ödenmiş faturayla yorum yapılmaz.
- `oldest: { id, documentNo, day, dueDate, daysOpen }`, `count`, `amount`: alışkanlığı aşan açık faturaların en eskisi, sayısı ve kalan toplamı (kuruş).
- `name`, `contactName`, `phone`; `promise: { day, amount } | null`: bugün ya da sonrası için verilmiş ilk ödeme sözü. Söz verenler sonda sıralanır.
- `canManage`: söz yazabilir.

## Kural

- Fatura, açık kaldığı gün hem ortancadan 7 gün fazlaysa hem de ödemelerin beşte dördünün bittiği günü geçtiyse gecikmiş sayılır.
- Yalnız onaylı satış faturaları ve onaylı tahsilatlar sayılır. Bağlı onaylı iade faturadan düşülür; tamamı iade edilen fatura alışkanlık göstermez.
- Faturaya eşlenmeden yazılan tahsilat en eski açık faturadan düşülür, parası gelmiş müşteri aranmaz.
- En çok 1 liralık kalan kuruş farkıdır: fatura ödenmiş sayılır, müşteri bunun için listeye girmez.
- Açık itirazdaki ya da etkin ödeme planındaki fatura söylenmez. Arşivdeki müşteri gelmez.
- Kullanıcı yalnız gördüğü şubelerin faturalarını görür.

## Bilinen sınırlar

- Kasada cariye yazılan adisyonlar (veresiye) sayılmaz; onların gecikmesi carinin tahsilat sekmesindedir.
- İşletme başına en yeni 20.000 satış faturasına bakılır.
