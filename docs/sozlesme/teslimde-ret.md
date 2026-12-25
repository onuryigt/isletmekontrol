# Teslimde geri çevrilen mal ve tedarikçi kartı: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. `GET /purchasing/meta` içinde `acceptsRejected: true` yoksa sunucu eskidir; alanları göndermeyin.

## Teslim alma

`POST /purchasing/orders/:id/receipts` satırına iki isteğe bağlı alan geldi:

- `quantity`: **kabul edilen** miktar. Stoğa ve teslim toplamına yalnız bu yazılır; malın tamamı geri çevrildiyse `0`.
- `rejectedQuantity`: geri çevrilen miktar, sipariş satırının birimiyle. `quantity` içinde değildir.
- `rejectReason`: `DAMAGED` (hasarlı), `EXPIRED` (tarihi geçmiş ya da kısa), `WRONG_ITEM` (yanlış ürün), `QUALITY` (kalitesi düşük), `TEMPERATURE` (soğuk zincir bozuk), `OTHER` (başka). Miktar varsa zorunlu, yoksa gönderilmez (400).

Gövdenin köküne `receiptCount` eklenir: ekrandaki siparişin `receipts.length` değeri (geri alınanlar dahil). Geri çevrilen mal varsa **zorunludur**. Arada başka teslim işlendiyse ya da istek yinelendiyse 409 döner; siparişi yeniden yükleyin.

Geri çevrilen miktar siparişte eksik kalır (`remaining`): yerine mal gelirse yeni teslim olarak girilir, gelmezse sipariş eksikle kapatılır. Tamamı geri çevrilip kapatılan sipariş `CLOSED` olur (karnede kalır), malın istendiği talep yeniden siparişe dönebilir.

Yanıtın `receipt` alanında `rejectedRemoved: [{ orderLineId, quantity }]`: bu mal onaylı faturayla stoğa girmişti, sunucu geri çevrilen miktarı stoktan **kendisi düştü**. Boş değilse kişiye söyleyin; ayrıca zayi girilmez, girilirse stok iki kez düşer. Tedarikçiye iade faturası kesilirken geri çevrilen kaleme stok kartı bağlanmaz.

Geri çevrilen malın faturası sonradan bağlanır, eşlenir ya da onaylanırsa mal stoğa girmez; yerine gelen mal teslim alınınca girer. Mal zaten stoktayken fatura siparişe eşlenirse sunucu o an düşer: eşleme yanıtında `match.refusedRemoved` düşülen satır sayısıdır. Teslim geri alınırsa (`receipts/:id/cancel`) geri çevirme kaydı ve stok düşümü de geri alınır.

Fatura teslimden önce onaylandıysa faturadaki malın **tamamı** stoktadır. Eksik gelen sipariş kapatılınca hiç gelmeyen miktar stokta kalır, sunucu onu düşmez: sipariş kapatma penceresi bunu söylemeli, kişi faturayı ya da sayımı düzeltmelidir.

Bağ ya da eşleme kaldırılırken mal geri çevrilmişse `UNLINK_STOCK_WARNING` / `UNMATCH_STOCK_WARNING` (409) döner; metni gösterip onay alın.

Siparişte `receipts[].lines[]` artık `rejectedQuantity` ve `rejectReason` (yoksa `null`) döner.

## Karne

`GET /purchasing/scorecard` satırları ve Excel:

- `rejectRate`: geri çevrilen / (kabul edilen + geri çevrilen), 0–1; hiç mal gelmediyse `null`.
- `rejectedLines`: mal geri çevrilen teslim satırı sayısı. `rejectedAmount`: tutarı (kuruş, KDV hariç; fiyatsız satır sayılmaz).
- Puanın karşılama payı (%40) artık karşılama ile (1 − geri çevirme) oranının küçüğüdür. Geri çevirme yoksa puan eskisiyle aynıdır.
- Hiç kabul edilir mal getirmemiş tedarikçinin zamanında teslim payı sıfırdır. Excel'de iki yeni sütun sondadır.
- Tamamı geri çevrilen araç teslim sayılmaz; süre malın kabul edildiği güne kadar işler.

`GET /purchasing/scorecard/:supplierId` (aynı `businessId`, `branchId`, `from`, `to`; varsayılan son 90 gün). Tedarikçi görünen işletmede yoksa 404.

```json
{
  "range": { "from": "2027-01-01", "to": "2027-03-31" },
  "supplier": { "id": "…", "name": "Hal Toptan" }, "scoreAlert": 70,
  "card": { "…": "karne satırının alanları; dönemde siparişi yoksa card null" },
  "rejectReasons": [{ "reason": "DAMAGED", "lines": 3, "amount": 42000 }],
  "deliveries": [{
    "id": "…", "receiptDate": "2027-03-30", "order": { "id": "…", "no": "S-00012", "orderDate": "2027-03-28", "expectedDate": "2027-03-29" },
    "branch": { "id": "…", "name": "Merkez" }, "receivedByName": "…", "late": true,
    "acceptedLines": 4, "acceptedAmount": 182000, "rejectedAmount": 4000,
    "rejected": [{ "product": { "id": "…", "name": "Domates" }, "quantity": 2, "unit": "kg", "reason": "DAMAGED" }]
  }]
}
```

`deliveries` dönemde teslim alınan son 10 teslimattır, en yenisi üsttedir. `late: null`: beklenen gün yazılmamış. `card` sipariş tarihine, `deliveries` ve `rejectReasons` teslim tarihine göre seçilir.
