# Tedarikçi fiyatları, sipariş e-postası ve yıllık alış: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır; göndermeyen ekran bugünkü gibi çalışır. Fiyatlar kuruştur, KDV hariçtir ve ondalıklı olabilir (en çok 4 basamak yazılır); tutarlar tam kuruştur. Günler `YYYY-AA-GG`.

**Yetenek bayrakları**, `GET /purchasing/meta` kökünde (yoksa sunucu eskidir, bu uçları çağırmayın):

- `acceptsSupplierPrices: true`: 1., 2., 3. ve 5. bölüm.
- `orderMail: { enabled, code, reason }`: 4. bölüm. `enabled: false` ise "E-postayla gönder" düğmesini kapalı gösterip `reason` metnini yazın (kişinin dilinde gelir, `code` `MAIL_DISABLED`).

Ortak hatalar: başka hesabın kaydı `404`; yetkisiz istek `403`; bilinmeyen alan `400`.

## 1. Tedarikçi fiyatları

Bir kayıt, tedarikçinin bir ürüne belirli günler için verdiği fiyattır; anlaşma da teklif de budur. Aynı ürüne bir günde birden çok kayıt geçerliyse **en son başlayan** sayılır: süreli teklif bitince önceki anlaşma kendiliğinden döner.

Yetki: görmek `STOCK_VIEW` ya da `STOCK_MANAGE` (işletmenin bir şubesi yeter); değiştirmek işletmenin tamamında `STOCK_MANAGE`. Düzenleme düğmelerini satırdaki `canManage` ile gösterin.

`GET /purchasing/prices`: hepsi isteğe bağlı `businessId`, `supplierId`, `productId`, `q` (ürün adı, kodu, tedarikçi adı), `status` (`ACTIVE`, `UPCOMING`, `EXPIRED`, `ALL`; varsayılan `ALL`). En çok 500 satır; `count` hepsinin sayısı, `truncated` kesildi demektir.

```json
{
  "items": [{
    "id": "…", "businessId": "…",
    "supplier": { "id": "…", "name": "Değirmen", "archived": false },
    "product": { "id": "…", "name": "Un", "code": null },
    "unit": { "id": "…", "abbreviation": "g" }, "unitPrice": 2.2,
    "basePrice": 2200, "baseUnit": { "id": "…", "abbreviation": "kg" },
    "validFrom": "2027-03-01", "validTo": null,
    "status": "ACTIVE", "current": true, "note": null,
    "createdByName": "…", "updatedByName": "…", "updatedAt": "…", "canManage": true
  }],
  "count": 1, "truncated": false
}
```

`current: false` ve `status: "ACTIVE"`: geçerli ama daha yeni başlayan bir fiyat önüne geçmiş. `basePrice: null`: birim stok birimine çevrilemiyor.

`POST /purchasing/prices` (en çok 300 satır; hepsi yazılır ya da hiçbiri), yanıt `201 { "items": [...] }`:

```json
{ "businessId": "…", "supplierId": "…", "validFrom": "2027-03-01", "validTo": null,
  "lines": [{ "productId": "…", "unitId": "…", "unitPrice": 2000, "note": "Yıllık anlaşma" }] }
```

`validFrom` boşsa bugün, `validTo` boşsa süresiz (son gün dahildir).

### Fiyat listesini dosyadan alma

`GET /purchasing/meta` → `acceptsPriceImport: true` ise vardır; bu alan yoksa düğmeyi göstermeyin.

- `GET /purchasing/prices/template?businessId=…&supplierId=…&format=xlsx|csv`: tedarikçiye doldurtulacak dosya. Tedarikçinin geçerli fiyatları satır olarak gelir.
- Teklif isteme (`meta.acceptsQuoteRequest: true`): aynı adrese `productIds` (virgülle, en çok 100) ve `blank=true` eklenir. Yalnız o ürünler gelir, fiyat sütunu boştur; tedarikçi şimdiki fiyatı görmez.
- `POST /purchasing/prices/import` (yanıt `200`):

```json
{ "businessId": "…", "supplierId": "…", "validFrom": "2027-03-01", "validTo": null, "dryRun": true,
  "rows": [{ "code": "STK-0001", "supplierCode": "", "barcode": "", "name": "Un", "unit": "kg", "unitPrice": "21,50", "note": "" }] }
```

Yanıt öteki dosyadan alma işlemleriyle aynıdır: `{ dryRun, summary: { total, create, update, skip, error }, rows: [{ row, code, name, action, messages }] }`. `dryRun: true` hiçbir şey yazmaz.

- Ürün sırasıyla stok kodu, barkod, bu tedarikçinin faturalarından öğrenilen eşleşme ve tam adla bulunur. Öğrenilen eşleşmede çarpan varsa (koli 12 adet) fiyat stok birimine bölünür ve `messages` içinde yazılır. Çarpan yalnız `unit` boşken, tanınmazken ya da ürünün birimine çevrilemezken uygulanır; ürünün birim ailesinden bir birim yazılmışsa (gramla tutulan üründe `kg`) fiyat o birimin fiyatıdır.
- Aynı gün başlayan kayıt varsa fiyatı güncellenir (`UPDATE`); fiyat aynıysa ya da fiyat hücresi boşsa satır atlanır (`SKIP`).
- Hatalı satır (`ERROR`) ötekilerin yazılmasını durdurmaz. Aynı ürünün ikinci satırı hatadır.
- `"1.250"` bin iki yüz elli liradır; `"0,0225"` gibi kuruşun altındaki fiyat korunur.

`PUT /purchasing/prices/:id`: `unitId`, `unitPrice`, `validFrom`, `validTo` (`null` süresiz), `note`. Gönderilmeyen değişmez. Birim değişiyorsa `unitPrice` da gönderilir. Yanıt satırın kendisidir. `DELETE /purchasing/prices/:id` kaydı kaldırır: `{ "id": "…" }`. Yazılmış siparişlerin fiyatı değişmez, ama fatura uyarısı kalan kayıtlara göre yeniden hesaplanır.

| Hata | Ne zaman |
|---|---|
| `409 SUPPLIER_PRICE_EXISTS` (`priceIds`) | Aynı tedarikçi ve üründe aynı gün başlayan fiyat var; o kaydı düzeltmeye götürün |
| `400` | Ters tarih, sıfır fiyat, aynı ürün iki satırda, arşivdeki ürün ya da tedarikçi, ürünle uyuşmayan birim; `message` hangi satır olduğunu söyler |

## 2. Teklif karşılaştırma

`GET /purchasing/prices/compare?businessId=…`, isteğe bağlı `productIds` (virgülle), `supplierId` (onun fiyat verdiği ürünler, ötekilerin fiyatıyla), `day`. Geçerli fiyatı olmayan ürün gelmez; arşivdeki tedarikçi sayılmaz.

```json
{
  "day": "2027-03-01",
  "items": [{
    "product": { "id": "…", "name": "Un", "code": null },
    "unit": { "id": "…", "abbreviation": "kg" }, "lastCost": 2100,
    "offers": [
      { "priceId": "…", "supplierId": "…", "supplierName": "Değirmen", "unitPrice": 2000, "unit": "kg", "validFrom": "2027-01-01", "validTo": null, "basePrice": 2000, "best": true, "diffPct": 0 },
      { "priceId": "…", "supplierId": "…", "supplierName": "Toptancı", "unitPrice": 2.2, "unit": "g", "validFrom": "2027-02-01", "validTo": null, "basePrice": 2200, "best": false, "diffPct": 10 }
    ],
    "comparable": true, "bestSupplierId": "…"
  }],
  "truncated": false
}
```

`basePrice` satırın `unit` birimi başınadır; sıralama ucuzdan pahalıyadır. Eşit en ucuzların hepsinde `best: true`. `comparable: false`: kıyaslanacak ikinci teklif yok, "en uygun" demeyin.

## 3. Sipariş, öneri ve fatura

- **Sipariş:** fiyatı boş (`unitPrice` yok ya da `null`) satıra sunucu önce tedarikçinin sipariş günü geçerli fiyatını, yoksa son alış fiyatını yazar. Elle yazılan fiyat değişmez. Yanıtta satır başına `agreedPrice` (satırın birimiyle; yoksa ya da kişi fiyat görmüyorsa `null`) ve `overAgreement` (yazılan fiyat anlaşmadan yüksek) gelir.
- **Öneri** (`GET /purchasing/suggestions`): `unitCost` ve `estimatedAmount` artık siparişe yazılacak fiyattır; `priceSource` `AGREEMENT`, `LAST_COST` ya da `null`. `bestOffer: { supplier: { id, name }, unitPrice, offerCount } | null` bugün en ucuz veren tedarikçidir. Önerilen `supplier` son alınan tedarikçi olarak kalır; ikisi farklıysa "daha ucuzu var" deyin. Ürün hiç alınmamışsa ya da son alınan tedarikçi arşivdeyse `supplier` en ucuz verendir.
- **Fatura:** alış faturası yanıtlarında (`POST`, `PUT`, `GET /finance/invoices/:id`, onay) `agreementWarnings` gelir; boş dizi: uyarı yok. Belge günündeki fiyatla, iskontolar düşülerek kıyaslanır; anlaşmanın faturaya yazılabilen en yakın hali (iki ondalık) pahalı sayılmaz. Yalnız stok kartına bağlı satırlara bakılır; iade faturasında uyarı yoktur.

```json
"agreementWarnings": [{ "lineId": "…", "productName": "Un", "supplierPriceId": "…", "unitNet": 2100, "agreedUnitPrice": 2000, "unit": "kg", "overPct": 5, "overAmount": 1000, "validFrom": "2027-01-01", "validTo": null }]
```

Onayda sormak için `POST /finance/invoices/:id/approve` gövdesine `confirmAgreementPrice: false` ekleyin: pahalı kalem varsa `409 AGREEMENT_PRICE_EXCEEDED` ve `agreementWarnings` döner, fatura onaylanmaz. Kişi onaylayınca `confirmAgreementPrice: true` gönderin. Alan yoksa sorulmaz; onay geçer ve denetim kaydına yazılır. Önce `409 PRICE_DEVIATION` gelebilir (içinde `agreementWarnings` de vardır); iki soruyu tek pencerede sorun.

## 4. Siparişi e-postayla gönderme

`POST /purchasing/orders/:id/send` (`STOCK_MANAGE`):

| Gövde | Sonuç |
|---|---|
| Boş ya da `{ "via": "MANUAL" }` | Bugünkü davranış: posta gitmez, sipariş "gönderildi" diye işaretlenir |
| `{ "via": "EMAIL" }` | PDF ekiyle tedarikçinin sipariş adresine (teslim takvimindeki, yoksa cari kartındaki) gider |
| `{ "via": "EMAIL", "to": "…" }` | Yazılan adrese gider |
| `{ "via": "EMAIL", "resendOf": "<mails[0].id>" }` | Bilerek yeniden gönderir |

Düğmeyi siparişteki `can.email` ile gösterin. Adres ve metin önizlemesi bugünkü `GET /purchasing/orders/:id/message` ucundadır; yanıtlar gönderen kişinin e-postasına döner. İstek bir dakika kadar sürebilir; beklerken düğmeyi kilitleyin.

Başarıda `201`, siparişin kendisi ve `alreadySent`. `alreadySent: true`: önceden gitmişti, **ikinci posta gönderilmedi**. Sipariş yanıtlarının hepsinde son beş deneme gelir (yenisi üstte):

```json
"mails": [{ "id": "…", "to": "siparis@ornek.test", "status": "SENT", "errorCode": null, "requestedByName": "…", "createdAt": "…", "finishedAt": "…" }]
```

`status`: `SENDING`, `SENT` (posta servisi kabul etti; alıcının okuduğu anlamına gelmez), `FAILED` (gitmedi), `UNKNOWN` (servis yanıt vermedi, gitmiş olabilir). `errorCode`: `REJECTED`, `UNREACHABLE`, `PREPARE`, `NO_ANSWER`.

Hatalarda posta sonucu ne olursa olsun sipariş "gönderildi" olmaz; `message` kişiye gösterilir:

| Kod | Ekran |
|---|---|
| `409 MAIL_DISABLED` | Gönderim kurulumda kapalı; metni kopyalama ve elle işaretleme yolunu gösterin |
| `409 ORDER_MAIL_IN_PROGRESS` (`mailId`) | Gönderim sürüyor; siparişi birkaç saniyede bir yenileyin |
| `409 ORDER_MAIL_UNKNOWN` | "Gitmiş olabilir, yine de gönderilsin mi?" sorun; onayda siparişi yenileyip `resendOf` olarak `mails[0].id` gönderin |
| `409 ORDER_MAIL_REJECTED`, `ORDER_MAIL_UNREACHABLE`, `ORDER_MAIL_PREPARE` | Gitmedi; `resendOf` olmadan yeniden denenebilir |
| `409 ORDER_NOT_SENDABLE` | Sipariş onaylı değil ya da kapanmış |
| `400 ORDER_MAIL_NO_ADDRESS`, `ORDER_MAIL_BAD_ADDRESS` | Adres alanını açın |

## 5. Yıllık alış

`GET /purchasing/yearly`: isteğe bağlı `year` (varsayılan bu yıl), `businessId`, `branchId`, `supplierId`, `categoryId`. `STOCK_VIEW` ya da `STOCK_MANAGE`; kişi yalnız kendi şubelerini görür.

```json
{
  "year": 2027, "currency": "TRY",
  "months": [{ "month": "2027-01", "amount": 125000, "unpricedCount": 0 }],
  "suppliers": [{ "id": "…", "name": "Değirmen", "businessId": "…", "businessName": "…", "months": [125000, 0], "total": 125000, "unpricedCount": 0 }],
  "categories": [{ "id": "…", "name": "Kuru gıda", "businessId": "…", "businessName": "…", "months": [125000, 0], "total": 125000, "unpricedCount": 0 }],
  "total": { "amount": 125000, "unpricedCount": 0 }
}
```

- `months` her zaman 12 ögedir (örnek kısaltıldı); satırlardaki `months` ocaktan aralığa 12 tutardır.
- Kaynak iptal edilmemiş stok girişleridir. `total.amount`, aynı süzgeçle `GET /stock/entries?from=YYYY-01-01&to=YYYY-12-31` yanıtındaki `total.amount` ile aynıdır. Tedarikçiye iade düşülmez; bunu ekranda yazın.
- `suppliers[].id: null`: cari kartı olmayan, elle yazılmış ad. `name: ""`: tedarikçisi yazılmamış girişler ("Belirtilmedi" yazın). Elle yazılan ad bir cariyle aynıysa onun satırında toplanır.
- `unpricedCount`: fiyatı girilmemiş satır; toplam eksik olabilir, sıfırdan büyükse uyarın.
- Para birimleri farklı işletmeler birlikte istenirse `409 MIXED_CURRENCY`; işletme seçtirin.

`GET /purchasing/yearly/export`: aynı süzgeçler, `groupBy` (`SUPPLIER` ya da `CATEGORY`), `format` (`csv` ya da `xlsx`).
