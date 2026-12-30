# Fiş seçenekleri ve etiket ölçüsü: ekran sözleşmesi

Sunucu hazır, yeni ekran yapılmadı. Yeni uç yoktur; var olan uçlara isteğe bağlı alanlar eklendi. Bütün seçenekler kapalı gelir ve kapalıyken fiş eskisiyle bayt bayt aynıdır. Seçenekler yalnız kâğıdı değiştirir: adisyon, tutar, mutfak ekranı ve mali fiş aynı kalır.

## 1. Fiş şablonu seçenekleri

`GET /pos/receipt-templates/schema?kind=…` (izin `POS_MANAGE`), saklama `PUT /pos/receipt-templates/:id`, ön izleme `POST /pos/receipt-templates/preview`.

**Yetenek bayrağı:** ilgili blokta seçeneğin şemada bulunması. Eski sunucu tanımadığı seçeneği yok sayar.

| Tür | Blok | Seçenek | Tür, varsayılan | Kâğıtta |
|---|---|---|---|---|
| `BILL` | `ITEMS` | `mergeSame` | `boolean`, `false` | Aynı satırlar tek satır: `3 x Çay` |
| `KITCHEN`, `VOID`, `MOVE` | `ITEMS` | `mergeSame` | `boolean`, `false` | Aynı marştaki aynı ürünler tek satır |
| `KITCHEN`, `VOID`, `MOVE` | `ITEMS` | `secondLanguage` | `select`, `""` | Asıl adın altında ikinci dildeki ad |
| `BILL` | `TOTALS` | `perPerson` | `boolean`, `false` | Kişi sayısı 2 ve üstündeyse paylar |
| `BILL` | `TOTALS` | `tipSuggestions` | `boolean`, `false` | Oran ve tutarlar, "isteğe bağlı" notuyla |
| `BILL` | `TOTALS` | `tipView` | `select`, `""` | Önerinin görünümü: `""` oran ve tutar, `SUM` oran, tutar ve bahşişle toplam, `TOTAL` yalnız bahşişle toplam, `LINE` tek satır, `TICK` işaret kutulu ve başka tutar satırı, `WRITE` elle yazma alanı (oran tanımlı olmasa da basılır) |

`boolean` seçenekler bugünkü şablon düzenleyicisinde kendiliğinden onay kutusu olarak çıkar. `select` yeni bir türdür; bugünkü düzenleyici onu metin kutusu olarak gösterir, kod elle yazılabilir. Yapılacak ekran işi: `type: "select"` görülünce `choices` listesinden seçtirmek.

```json
{ "key": "secondLanguage", "label": "Ürün adının ikinci dili", "type": "select", "default": "",
  "choices": [ { "value": "", "label": "Kapalı" }, { "value": "en", "label": "İngilizce" }, { "value": "uz", "label": "Özbekçe" } ] }
```

**Toplama.** Ad, birim fiyatı, seçimler, not, ikram, KDV oranı ve adet başına indirim aynıysa toplanır; satır ilk göründüğü yerde kalır. Tartılı ürün, kesirli adet ve konaklama ayrı kalır. Mutfakta farklı marş ayrı kalır, adet değişikliği fişi hiç toplanmaz.

**Kişi başı.** 100,00 TL, 3 kişi:

```
KİŞİ BAŞI (3 kişi)
1 kişi x 33,34                     33,34
2 kişi x 33,33                     66,66
```

Bölünmeyen kuruş ilk kişilere birer birer yazılır, sağ sütunun toplamı hesaba eşittir.

**Bahşiş.** Yalnız ödeme alınmadan verilen hesap fişinde basılır; ödeme başlamışsa (kart yanıtı beklenirken ve internetten ödenmiş siparişte de, `paymentStarted`), kapanış fişinde ve paket siparişte (`DELIVERY`) çıkmaz. Şablon ön izlemesinde her zaman görünür. Oranlar işletmenin `tipPresets` ayarıdır (`PUT /pos/settings`, en çok 5 oran, 1–100). Kasa ya da profil bazında değiştirilen oran kâğıda geçmez. Tutar telefondaki öneriyle aynı yuvarlanır; sıfır çıkan oran yazılmaz.

**İkinci dil.** Ad, ürünün `nameI18n` alanından gelir. Çevirisi olmayan ya da çevirisi asıl adla aynı olan ürün yalnız kendi adıyla çıkar. Geçerli kodlar `en, uz, pl, ro, sr, nl, de, fr`. Rusça ve Arapça sunulmaz: yazıcının harf tablosunda Kiril ve Arap harfleri yoktur. Tablodaki karşılığı olmayan harf işaretsiz yazılır (`Żurek` → `Zurek`); Kiril yazılmış Sırpça ad gibi hiç basılamayan ad kâğıda çıkmaz. Seçenek ve menü bileşeni adları çevrilmez.

Hata: tanınmayan dil ya da yanlış türde değer `400 POS_TEMPLATE_INVALID`.

## 2. Kesintide kasanın kendi baskısı

`GET /pos/print/kit` yalnız açık seçeneklerin verisini ekler; hepsi kapalıysa yanıt eskisiyle aynıdır.

| Alan | Ne zaman | İçerik |
|---|---|---|
| `itemNames` | bir mutfak şablonunda ikinci dil seçili | `{ "<menuItemId>": { "en": "Lentil soup" } }` |
| `weighedItemIds` | bir şablonda toplama açık | tartılı ürünlerin kimlikleri |
| `tipRates` | adisyon şablonunda bahşiş önerisi açık | `[5, 10, 15]` |
| `billLogoByColumns` | "Fişte logo" ayarı ve etkin adisyon şablonundaki logo açık, işletmenin logosu okunuyor | `{ "42": { "stride": 40, "height": 160, "bits": "<base64>" } }` |

`billLogoByColumns` anahtarı yazıcının `columns` değeridir (32, 42, 48) ve yalnız paketteki yazıcıların genişlikleri gelir; genişlik başına en çok yaklaşık 9 KB. Logo yoksa ya da görsel bozuksa alan hiç gelmez, fiş logosuz basılır. Değer, çevrimiçi fişteki `raster` ile aynıdır: `renderReceipt`'e `logoOnReceipt` açık ve dolu bir `business.logoUrl` verin, çıkan `image` satırının `raster` alanına bu değeri yazın. Yazıcının genişliği için değer yoksa `logoOnReceipt: false` ile basın.

Bugünkü `localPrint.ts` bu alanları kullanmaz. Güncellenene dek kesintide yerel basılan fişte satırlar ayrı kalır, ikinci dil ve bahşiş çıkmaz; kişi başı pay çıkar. Yapılacak iş:

- Adisyon satırına `taxRateBp`, `weighed: weighedItemIds.includes(menuItemId)` ver; `BillReceiptData.tipRates` yalnız `tipsAllowed(fiş)` doğruysa verilir (`receipt-render`).
- Mutfak kalemine `course` (marşsızda `null`), `weighed` ve `names: itemNames[menuItemId]` ver.

`taxRateBp` ya da `course` hiç verilmezse satır bilerek toplanmaz. Toplama açıkken `weighed` de verilmelidir; verilmezse tam kilo gelen iki tartım birleşir.

### Ürün başına fişte yarım kalan baskı

**Yetenek bayrağı:** `GET /pos/print/kit` → `acceptsPrintedParts: true`. Yoksa `KITCHEN_PART` gönderilmez; sunucu tanımadığı işareti `400` ile reddeder ve kuyruktaki işlem takılır.

"Tek fiş" kapalıyken (`settings.singleTicket: false`) bir yazıcının fişlerinden yalnız bir bölümü basıldıysa `localPrinted` listesine basılanlar yazılır:

`<yazıcı kimliği>:KITCHEN_PART:<menuItemId>:<adet × 1000>:<basılan fiş sayısı>`

- Aynı ürün ve adetten birden çok fiş varsa **tek işaret** gönderilir, sayı basılan fişlerin sayısıdır (en çok 99).
- Sunucu, aynı ürün ve adetten beklediği fiş sayısı bildirilen sayıya eşitse onları yeniden basmaz. Bir bölümü basıldıysa hangisi olduğu bilinemez (notları farklı olabilir); o ürünün fişleri birlikte yeniden basılır. Eksik fiş çıkmaz.
- Yazıcının fişlerinin hepsi basıldıysa bugünkü `<yazıcı>:KITCHEN:<toplam × 1000>` işareti gönderilir. Bir yazıcı için ikisi birlikte gönderilmez.
- `menuItemId` olmayan kalem bildirilmez, sunucudan basılır. Bir işlemde en çok 100 işaret vardır; aşılırsa parça işaretleri hiç gönderilmez.
- Ana kasa düzeninde istemci ile ana kasa arasındaki işaret denetimi (`KITCHEN_MARK`, `hub/protocol.ts`) de yeni biçimi tanımalıdır.

## 3. Etiket ölçüsü ve yönü

**Yetenek bayrağı:** `GET /pos/print-settings` yanıtındaki `labelLimits`. Alan yoksa yalnız `A4` ve `60x40` gönderilir, `orientation` gönderilmez.

```json
{ "values": { "labelSize": "58x30", "labelOrientation": "HORIZONTAL" },
  "labelLimits": { "min": 20, "max": 150, "orientations": ["HORIZONTAL", "VERTICAL"] } }
```

`POST /pos/labels/pdf`

```json
{ "businessId": "uuid", "size": "30x58", "orientation": "VERTICAL", "items": [ { "menuItemId": "uuid", "copies": 2 } ] }
```

- `size`: `A4` ya da `EnxBoy`; tam milimetre, küçük `x`, her biri `min`–`max`. Verilmezse son kullanılan.
- `orientation`: `VERTICAL` yazıyı etiketin boyuna çevirir, kâğıt ölçüsü değişmez. A4'te etkisi yoktur. Verilmezse: ölçü son kullanılanla aynıysa son yön, farklıysa `HORIZONTAL`.
- Yanıt başlıkları: `X-Label-Size`, `X-Label-Orientation`, `X-Label-Count`, `X-Page-Count`.
- Son ölçü ve yön işletmede hatırlanır; `PUT /pos/print-settings` ile de yazılır. `GET /pos/labels/changed` yanıtındaki `size` artık `58x30` gibi bir değer de olabilir: ekran listede olmayan değeri "Özel" olarak göstermelidir.
- **Yazı boyları:** yanıtta `labelTextLimits` (`{ min: 50, max: 200 }`) varsa `textSize: { name, price, unitPrice, barcode }` gönderilebilir; tam sayı yüzde, 100 bugünkü boydur. Verilmeyen boy son kullanılandır (`labelNameSize`, `labelPriceSize`, `labelUnitPriceSize`, `labelBarcodeSize`). `barcode`, barkodun altındaki numaradır; çubuklar değişmez. Boylar yalnız PDF basımında geçer; etiket yazıcısında şablon kullanılır.
- Yazı etikete sığacak kadar küçülür. Küçük etikette barkod inceldiği için ekran "Barkodu okutup deneyin" diye uyarmalıdır.

| Durum | Yanıt |
|---|---|
| Ölçü sınır dışı ya da biçimi yanlış | `400 POS_LABEL_SIZE` |
| Tanınmayan yön | `400` |
| Ayar ucunda geçersiz ölçü ya da yön | `400 POS_PRINT_SETTINGS_INVALID` (ayar kaydedilmez) |
