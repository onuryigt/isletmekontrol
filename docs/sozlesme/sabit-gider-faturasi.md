# Sabit maliyetten taslak fatura

Sabit maliyetin günü gelen her kalemi için tek taslak alış faturası açılır. Bugünkü ekran değişmeden çalışır: alan
verilmezse fatura açılmaz.

Yetenek bayrağı: `GET /finance/recurring-costs` satırlarında `autoInvoice` alanı varsa sunucu destekler.

## Tanım alanları

`POST /finance/recurring-costs` ve `PATCH /finance/recurring-costs/:id` (FINANCE_MANAGE), ikisi de isteğe bağlı:

| Alan | Tür | Açıklama |
|---|---|---|
| `autoInvoice` | boolean | Günü gelince taslak fatura açılsın mı |
| `invoiceVatRate` | 0-100 ya da null | Tutarın içindeki KDV oranı. Boşsa faturaya KDV yazılmaz; ekran oranı sorsun |

`autoInvoice: true` için arşivde olmayan bir tedarikçi kartı (`supplierId`) gerekir; yoksa 400
`RECURRING_SUPPLIER_REQUIRED`. Yeni tanımda başlangıç gününden, var olan tanımda açıldığı günden sonraki kalemler
faturalanır; geçmişte bekleyenlere kendiliğinden fatura açılmaz.

Yanıta eklenenler: `autoInvoice`, `autoInvoiceFrom`, `invoiceVatRate`, `autoInvoiceProblem` (`NO_SUPPLIER`: tedarikçi
kartı kaldırılmış ya da arşivlenmiş, fatura açılamıyor; yoksa null).

## Beklenen ödeme

Takvim ve ayrıntıdaki kalemlere eklenen alan:

```json
"invoice": { "id": "…", "documentNo": "SBT-20270301-A1B2C3", "status": "DRAFT", "grandTotal": 1200000 }
```

Silinen ya da iptal edilen fatura null görünür. Fatura onaylanınca kalem `status: "PAID"`,
`statusLabel: "Faturalandı"` olur (para ödenmiş sayılmaz, gider yazılmıştır); onay kalkınca yeniden `PENDING` olur.

`POST /finance/recurring-costs/occurrences/:id/invoice` (gövdesiz; şubede FINANCE_MANAGE ve INVOICE_CREATE):
bekleyen kalemin faturasını elle açar, yanıt güncel kalemdir. Açık faturası varsa yenisini açmaz, var olanı döndürür.

| Durum | Kod | Ne zaman |
|---|---|---|
| 409 | `OCCURRENCE_INVOICED` (`invoiceId` ile) | Açık faturası olan kaleme `pay`, `skip` ya da `reset`. Ekran faturaya götürmeli |
| 409 | yok | Bekleyen olmayan kaleme fatura |
| 400 | `RECURRING_SUPPLIER_REQUIRED` | Tedarikçi kartı yok |
| 403 / 404 | yok | Yetki ya da şube dışında |

## Taslak faturanın içeriği

Belge tarihi kalemin günüdür (dönem kapalıysa bugün), tutar beklenen tutardır, gider kategorisi ve etiketler
tanımdan gelir. Belge numarası `SBT-` ile başlayan geçici numaradır: gerçek fatura gelince numara ve değişken tutar
taslakta düzeltilir. `amountType: "VARIABLE"` olan kalemde ekran "tutarı kontrol edin" uyarısı göstermelidir.
Silinen taslağın yerine kendiliğinden yenisi açılmaz.
