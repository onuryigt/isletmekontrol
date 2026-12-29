# Okunan belgede para birimi ve düşük güvenli alanlar

Fotoğraf, PDF ve e-Fatura XML'inden okunan taslakta para birimi ve emin olunamayan alanlar gelir. İşletme para
biriminden (`TRY`) farklı belge, kişi karar vermeden taslak faturaya aktarılmaz.

Yetenek bayrağı: toplu okuma belgesinde `currencyMismatch` alanı varsa sunucu destekler.

## Yeni alanlar

Toplu okuma belgesi (`GET /finance/invoice-reader/batches/:id` ve `/batches/items/:id`):

```json
{ "currency": "USD", "currencyMismatch": true, "suggestedRate": 40.5, "uncertainFields": ["documentNo", "lines.1.vatRate"] }
```

`suggestedRate` yalnız belgenin kendisinde kur yazıyorsa ve işletme TL kullanıyorsa doludur (belgedeki kur TL karşılığıdır). Tek belge okumada (`POST
/finance/invoice-reader/read`) aynı bilgiler `draft.currency`, `draft.exchangeRate`, `draft.uncertainFields` alanlarındadır.
Eski okumalarda `currency` null, `uncertainFields` boştur.

`uncertainFields` değerleri: `documentNo`, `documentDate`, `dueDate`, `supplierName`, `supplierTaxId`, `currency`,
`expectedTotal`, `discount` ve kalemlerde `lines.<sıra>.<alan>` (sıra 0'dan, `lines` dizisindeki yerdir; alan
`productName`, `quantity`, `unit`, `unitPrice`, `vatRate`, `discount`). Okuyan emin olmadığını söylediyse, alan okunamayıp
varsayılanla dolduysa, vergi numarasının denetim hanesi ya da genel toplam tutmuyorsa eklenir. Ekran bu alanları
işaretler; kayıt engellenmez.

## Tek belge

- `POST /finance/invoice-reader/read` yanıtında `businessCurrency`, `currencyMismatch` ve `suggestedRate` gelir. Alanlar yoksa sunucu eskidir.
- `GET /finance/ledger/scope` içindeki her işletmede `currency` vardır.
- `POST /finance/invoice-reader/convert` `{ businessId, currency, lines: [{ unitPrice, discount }], discount, expectedTotal, exchangeRate? , acknowledgeCurrency? }` → `{ businessCurrency, exchangeRate, lines, discount, expectedTotal }`. Toplu aktarmayla aynı kur ve yuvarlama; satır sırası korunur, hiçbir şey kaydedilmez. Karar yoksa aynı `409 CURRENCY_MISMATCH`. Belgenin yuvarlama önerisi (`rounding`) kurla çevrilince geçersizdir, sıfırlayın.

## Aktarma

`POST /finance/invoice-reader/batches/items/:id/confirm` ve `POST /finance/e-belge/incoming/:id/convert` gövdesine
isteğe bağlı:

| Alan | Etki |
|---|---|
| `exchangeRate` (sayı, en çok 6 ondalık) | Belgenin 1 biriminin TL karşılığı; bütün tutarlar çevrilir |
| `acknowledgeCurrency: true` | Fark görüldü, tutarlar çevrilmeden yazılır (taslakta elle düzeltilecek) |

İkisi de yoksa ve para birimi farklıysa 409:

```json
{ "code": "CURRENCY_MISMATCH", "message": "Belge USD cinsinden, …", "documentCurrency": "USD", "businessCurrency": "TRY", "suggestedRate": 40.5 }
```

Ekran kur alanını `suggestedRate` ile doldurup yeniden göndermelidir. Belge ayrılmaz, yeniden denenebilir. Toplu
onay (`confirm-all`) dövizli belgeyi nedeniyle atlar. TL belgede bu alanlar yok sayılır.

Asistana yüklenen belge (`POST /ai/invoice-draft`): `exchangeRate` sorgu alanı alır. Kur yoksa taslak açılmaz,
`result.status: "FAILED"`, `result.code: "CURRENCY_MISMATCH"` ve aynı üç alan döner.
