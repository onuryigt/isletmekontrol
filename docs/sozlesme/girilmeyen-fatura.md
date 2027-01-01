# Girilmesi unutulan düzenli alış faturası: ekran sözleşmesi

Her ay ya da her hafta fatura kesen tedarikçinin bu dönemki faturası girilmediyse gider az, kâr fazla görünür.
Faturalar sayfası bunu kendiliğinden söyler. Uç yoksa kart görünmez.

`GET /finance/invoices/missing?businessId=…&branchId=…` (ikisi de isteğe bağlı): fatura listesini gören herkes, yalnız
kendi şubeleri. Yanıt `{ items, total, stopped }`.

Satır şube ve tedarikçi başınadır: `partyId`, `name`, `phone`, `branchId`, `branchName`, `everyDays`, `monthly`,
`lastDay` (son fatura), `expectedDay` (ilk eksiğin beklendiği gün), `missed` (eksik dönem), `usualAmount` (bir dönemin
ortanca tutarı), `amount` (`usualAmount × missed`), `deliveries` (son faturadan sonra faturasız stok girişi ya da
irsaliye olan gün sayısı), `inbox` (aktarılmayı bekleyen e-fatura: `id`, `documentNo`, `day`, `amount`; yoksa ya da kişi
gelen kutusunu göremiyorsa null), `canCreate`, `canDecide`. Sıra tutara göredir.

## Düzen nasıl anlaşılır

- Son 400 günün alış faturaları; taslak ve onay bekleyen girilmiş sayılır, reddedilen, iptal edilen, silinen ve iade sayılmaz.
- En az 4 dönem gerekir. 2 gün içinde gelenler tek dönemdir.
- Ortanca aralık 6-100 gün olmalı ve aralıkların en az beşte dördü ortancaya yakın (yüzde 30 ya da 3 gün) olmalıdır.
- Aralık düzensizse ama son en az 4 ayın hiçbiri boş geçmediyse `monthly: true`: bu ay, en geç başladığı günden sonra beklenir.
- Aralığın dörtte biri kadar (en az 3, en çok 10 gün) beklenir, sonra söylenir. 3 dönemden uzun süredir yoksa iş bitmiş sayılır.
- Arşivli tedarikçi, arşivli şube, süren sabit maliyeti tanımlı tedarikçi (kendi takvimi var) ve beklenen gün çevresinde
  doğrudan gider yazılmış tedarikçi söylenmez.

## Karar

`POST /finance/invoices/missing/decision` `{ branchId, partyId, decision, expectedDay }`: o şubede `INVOICE_CREATE` ya da
`FINANCE_MANAGE`.

| `decision` | Anlamı |
|---|---|
| `SKIP` | Bu dönem gelmeyecek; sonraki dönem yeniden bakılır |
| `STOP` | Artık beklenmiyor; `stopped` listesine geçer, yeni faturası girilirse karar düşer |
| `EXPECT` | Karar geri alınır (`expectedDay` gerekmez) |

`expectedDay` ekranda görünen değerdir; fatura bu arada girildiyse ya da karar verildiyse `409 EXPECTATION_CHANGED`.
Karar işlem kaydına yazılır.
