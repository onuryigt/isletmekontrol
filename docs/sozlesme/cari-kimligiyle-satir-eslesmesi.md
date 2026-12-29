# Vergi numarası olmayan tedarikçide fatura satırı eşleşmesi

Ekran: `apps/web/src/pages/panel/finance/LineMatchesPage.tsx` carinin adını gösterir, `supplierPartyId` değerini korur ve öneri kabulünde geri gönderir.

Vergi numarası yazılmamış tedarikçinin onaylı alış faturası da öğretir. Öğrenilen kural cari kartına bağlıdır ve
yalnız o carinin satırlarına uygulanır. Karta sonradan vergi numarası yazılırsa öğrenilenler geçerli kalır.

Yetenek bayrağı: `GET /finance/line-matches` satırlarında `supplierPartyId` alanı varsa sunucu destekler. Yetkiler
değişmedi (INVOICE_CREATE, Stok modülü açık).

## Alanlar

| Uç | Yeni alan |
|---|---|
| `GET /finance/line-matches` | `items[].supplierPartyId`: dolu ise kural yalnız bu carinin. `supplierName` artık bu kurallarda da dolu. `supplierTaxId` ve `supplierPartyId` ikisi de boşsa kural bütün tedarikçiler içindir |
| `POST /finance/line-matches`, `PUT /finance/line-matches/:id` | isteğe bağlı `supplierPartyId`. Kartta vergi numarası varsa kural numarayla tutulur. `PUT` isteğinde alan hiç gönderilmezse kuralın carisi korunur; kuralı genele çevirmek için `null` gönderilir |
| `GET /finance/line-matches/unmatched` | `items[].supplierPartyId` (yalnız vergi numarası olmayan caride) |
| `POST /finance/line-matches/accept-suggestions` | `items[].supplierPartyId`: listeden gelen değer geri gönderilmelidir. Gönderilmezse kural bugünkü gibi bütün tedarikçiler için yazılır |
| `POST /finance/line-matches/resolve` | `partyId` artık vergi numarası olmayan caride de eşleşme getirir |
| `GET /finance/invoice-reader/batches/items/:id` | `partyId` sorgu alanı: seçilen tedarikçiye göre eşleşmeler. Yanıtta `suggestedSupplier: { id, name }` ya da null: belgede vergi numarası yokken adı birebir tutan tedarikçi. Ekran bunu seçili önerir ve aktarırken `partyId` olarak gönderir; kendiliğinden atanmaz |

Örnek:

```json
{ "businessId": "…", "supplierPartyId": "…", "lineText": "Kavanoz büyük", "productId": "…", "unitId": "…", "multiplier": 1 }
```

Hatalar: 400 "Cari kart bu işletmeye ait değil.", 400 "Seçilen kart tedarikçi değil.", 409 `LINE_MATCH_EXISTS` (aynı
cari ve satır adı). Aynı satır adı iki ayrı caride iki ayrı stok kartına gidebilir.
