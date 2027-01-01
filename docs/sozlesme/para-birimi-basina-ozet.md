# Para birimi başına ayrı özet: ekran sözleşmesi

Sunucu hazır; ekranı `apps/web/src/pages/panel/SalesPage.tsx` (Satışlar), kapsamda birden çok birim varsa her birimi ayrı düğmeyle açar. Tutarlar kuruştur. Farklı para birimleri hiçbir yerde toplanmaz, kur çevirisi yapılmaz.

## Bugün

`GET /sales/summary` kapsamında (işletme, şube, tarih) birden çok para biriminden satış varsa `409` döner:

```json
{ "statusCode": 409, "code": "MIXED_CURRENCY", "currencies": ["EUR", "TRY"], "message": "Seçilen kapsamda birden çok para birimi var ..." }
```

Bu davranış değişmedi; `byCurrency` göndermeyen ekran aynen çalışır.

## Yeni istek

`GET /sales/summary?from=2027-03-01&to=2027-03-07&byCurrency=1` (`SALES_VIEW`)

Öteki süzgeçler aynıdır: `businessId`, `branchId`, `compare` (`previous`, `lastYear`), `top`. `byCurrency` yalnız `1` değerini alır, başka değer `400`.

**Yetenek bayrağı yoktur, `byCurrency` alanının varlığı bayraktır.** Eski sunucu bu parametreyi tanımaz ve `400` döner. Ekran önce bugünkü isteği atmalı, yalnız `409 MIXED_CURRENCY` alınca `byCurrency=1` ile yinelemeli; ikinci istek `200` değilse bugünkü uyarı kutusunu göstermelidir.

### Yanıt, birden çok birim

```json
{
  "period": { "from": "2027-03-01", "to": "2027-03-07", "timeZone": "Europe/Istanbul" },
  "currency": null,
  "currencies": ["EUR", "TRY"],
  "byCurrency": [
    { "currency": "EUR",
      "totals": { "gross": 4000, "returns": 0, "net": 4000, "receipts": 1, "avgBasket": 4000, "discount": 0, "cancelledCount": 0, "cancelledTotal": 0, "returnCount": 0 },
      "compare": null,
      "branches": [ { "branchId": "uuid", "branchName": "Atina Merkez", "businessId": "uuid", "businessName": "Atina", "net": 4000, "previousNet": null, "change": null } ],
      "businesses": [], "days": [], "hours": [], "payments": [], "products": [], "categories": [] },
    { "currency": "TRY", "totals": { "net": 30000 } }
  ]
}
```

Örnek kısaltılmıştır. `byCurrency` içindeki her öğe, bugünkü özet gövdesinin `period`, `currencies` dışındaki bütün alanlarını (`totals`, `compare`, `branches`, `businesses`, `days`, `hours`, `payments`, `products`, `categories`) tam taşır; yalnız o birimdeki fişlerden hesaplanır. Sıra birim koduna göredir.

- Kökte `totals`, `branches` ve öteki toplam alanları **bulunmaz**; ekran kökten toplam okumamalı, birimleri toplamamalıdır.
- `compare` istenirse her birim kendi önceki dönemiyle karşılaştırılır.
- Bir birimin `branches` listesinde o birimde satışı olan ya da ayarı o birim olan şubeler vardır. Ayarı sonradan değişen şube iki birimde de görünebilir.

### Yanıt, tek birim ya da satış yok

Kök bugünkü gövdeyle aynıdır, yanına `byCurrency` eklenir: tek birimde bir öğe, birimi belirsiz boş kapsamda `[]`.

### Hatalar

| Durum | Yanıt |
|---|---|
| Kişinin görmediği işletme ya da şube | `403` |
| Başka hesabın ya da olmayan işletme, şube | `404` |
| Geçersiz tarih ya da `byCurrency` değeri | `400` |

Şube yöneticisi yalnız kendi şubelerinin birimlerini görür.

## Kapsam dışı

`/sales/breakdown`, `/sales/product`, `/sales/export`, `/sales-reports/*` ve `/sales-alerts/*` karışık birimde `409` dönmeyi sürdürür. Ekran bu bölümlerde birim yerine işletme ya da şube seçtirmelidir.

## Şube anahtarıyla dış özet: `GET /external/v1/summary`

`currency` o günün satışlarının saklanan birimidir; satış yoksa işletme ayarıdır. Tek birimde gövde değişmez. Gün içinde birden çok birim varsa toplam verilmez:

```json
{ "branchId": "uuid", "currency": null, "currencies": ["EUR", "TRY"], "revenue": null, "receipts": 2, "localFrom": "2027-03-07T00:00", "localTo": "2027-03-07T14:30" }
```

`currencies` yalnız bu durumda gelir. Yetki (`sales:read`) ve hata kodları aynıdır.

## Kapanmış fişin birimi

`GET /pos/tickets/:id`, adisyon komutlarının yanıtı (`ticket`), `GET /pos/tickets?view=RECENT` satırları, `GET /pos/receipts` satırları ve `GET /pos/receipts/:id` (hem satırda hem `ticket` içinde) kapanmış fişte `currency` verir: satış kaydındaki birimdir, işletmenin birimi sonradan değişse de aynı kalır. Açık adisyonda ve satış kaydı olmayan kapanmış adisyonda alan gelmez; açık adisyonun birimi `GET /pos/menu` içindeki `terminal.currency` değeridir. Ödeme düzeltmesi ve iade kayıtlı birimi değiştirmez; iade satışı da asıl satışın birimindedir.

`GET /pos/receipts` içindeki `summary.currency` süzgece uyan bütün ödenmiş fişlerin (bütün sayfalar) ortak birimidir. Fişlerin birimleri farklıysa, birinin satış kaydı yoksa ya da ödenmiş fiş yoksa alan gelmez; o durumda toplamı birimle göstermeyin.

## Aylık ciro bütçesi ve onay yazıları

- `GET /sales-targets/budgets`: şube satırında `currency` (işletmenin bugünkü ayarı) ve
  `otherCurrencies` (gösterilen iki yılda sayılmayan başka birimli satışlar). Bütçe, gerçekleşen,
  geçen yıl ve tahmin yalnız `currency` birimindedir.
- Şubelerin birimi aynıysa üstte `currency` dolu, `currencyTotals` boştur. Farklıysa `currency`,
  `totals` ve `total` tutarları `null`, her birimin kendi toplamı `currencyTotals` içindedir:
  `[{ currency, totals, total: { budget, actual, progressPct } }]`. `total.behind` hep doludur.
- Excel'de tek birimde başlık o birimi yazar; farklı birimlerde "Para birimi" sütunu eklenir.
- Onay özeti, açıklamaları ve bildirimi tutarı kendi biriminde yazar ("45,00 €"). Satışı yazılmış
  adisyonda satışın kayıtlı birimi, açık adisyonda işletmenin ayarı geçerlidir. Uzaktan onay
  talebinin `snapshot.currency` alanı onaylayanın ekranındaki tutarların birimidir; eski taleplerde yoktur.

## Lira dışı ana birim

Varsayılan kapalıdır. `POST /businesses`, `PATCH /businesses/:id` ve `PUT /onboarding/business` TRY dışında yeni bir birim için 400 `CURRENCY_CLOSED` döner, hiçbir alan yazılmaz. İşletmenin zaten kullandığı birim kabul edilir; önceden başka birimle açılmış işletme çalışmayı sürdürür ama birimi, para kaydı olmasa da, liraya bile çevrilmez. Sunucuda `FOREIGN_BASE_CURRENCY=on` sınırı kaldırır. Dövizle ödeme bundan ayrıdır ve açıktır.

Sınırı açmadan önce iki şart: ilk cari, kart, üye ve stok kaydı birim değişikliğiyle aynı işletme kilidinde sıraya girmeli (yarış testiyle; bugün yalnız adisyon, kasa açılışı ve fişsiz kayıt sıraya girer) ve ekranlarla dökümlerde sabit lira kalmamalı.

## Para birimini değiştirme

`PATCH /businesses/:id` ve `PUT /onboarding/business`: işletmede ilk para kaydı oluştuktan sonra farklı bir `currency` 409 `CURRENCY_IN_USE` alır ve hiçbir alan kaydedilmez. Para kaydı: satış, adisyon, kasa oturumu, cari hareketi, hediye kartı ya da üye bakiyesi, personel ödemesi, gider ve öbür finans kayıtları, maliyetli stok kaydı (tam liste `apps/api/src/sales/currency-lock.ts`). Kapanmış ya da silinmiş kayıt da sayılır. Aynı birim ya da birimsiz istek etkilenmez. Menü fiyatı, sınır ve hedef gibi ayarlar engellemez. Başka birimle çalışmak için yeni işletme açılır. Bağlantısı kesik kasanın bekleyen ödemesi, kasa bunu sunucuya bildirdiyse sayılır.

## Günlük ciro hedefi

`GET /sales-targets` şube satırında `currency` vardır: hedefin, `recent` ve `alerts` tutarlarının birimi. Başka birimde satışı olan günler bu iki listeye girmez. Excel dökümünde ortalama yalnız işletmenin birimindeki satıştan hesaplanır ve "Para birimi" sütunu gelir.

## Uzaktan onay listesi

`GET /pos/approvals` ve kasadaki liste:

- `snapshot.currency`: talebin birimi. Alan eklenmeden önce açılmış talepte adisyonun satışındaki birim yazılır; satışı yoksa alan gelmez.
- `snapshot.voids` ve `snapshot.treats`: bütün işlemler aynı birimdeyse `currency` vardır, karışıksa gelmez. İşlem yoksa işletmenin birimidir.
- `requesters[].amounts`: `[{ "currency": "EUR", "amount": 100000 }]`; birimi bilinmeyenler `currency: null` satırındadır. `amount` ham toplamdır, birden çok birimde gösterilmez.

## Ödenecek tutarlar: prim, bayi faturası, ortak gider

İşletmenin birimi dönem ortasında değiştiyse tutar yalnız **bugünkü** birimin satışından hesaplanır, kalanı `otherCurrencies` ile söylenir (boş dizi: sayılmayan satış yok). Ekran bu dizi doluysa kesmeden ya da ödemeden önce uyarmalıdır.

| Uç | Alan |
|---|---|
| `GET /bonus/plans`, `GET /bonus/plans/:id/results`, `GET /bonus/my` | plan ve sonuçta `currency`; `current.otherCurrencies` / `otherCurrencies`. Yalnız ciro hedefi süzülür; adet, fiş ve puan ölçütü bütün satışları sayar. `metricLabel` birimi taşır ("Ciro (EUR)"). |
| `GET /franchise-office/bills/preview`, `/bills`, `/bills/:id` | `currency`, `otherCurrencies`. Kesilmiş ve iptal faturada `otherCurrencies` boştur, tutarı donmuştur. |
| `POST /franchise-office/shared-costs`, `/preview` (`method: REVENUE`) | Şubelerin birimi farklıysa ya da dönemde başka birimde satış varsa 409 `MIXED_CURRENCY`, `currencies`. Eşit ve sabit dağıtım etkilenmez. |

## Finans, personel ve genel merkez

Gider, kasa kapanışı, elle ciro ve ücret kendi birimini saklamaz; işletmenin biriminde sayılır. Raporlarda işletmenin birimi, dönemdeki satışlarının birimidir; satış yoksa ayarıdır.

| Uç | Davranış |
|---|---|
| `GET /finance/reports/daily`, `/daily/day`, `/expenses`, `/closing-expenses`, `/profit` ve dosyaları | `currency`. Kapsamda iki birim varsa 409 `MIXED_CURRENCY`, `currencies`. Dosya başlıkları birimi yazar: "Ciro (EUR)". |
| `/finance/reports/expenses` | Önceki dönem başka birimdeyse `previousRevenueSources` ve `revenueSourceChanges` `null`. |
| `GET /finance/expenses` | Liste her zaman açılır. `currency`, `currencies`, `otherCurrencies`; satırda `currency`. İşletmelerin birimi farklıysa `total.amount`, `byCategory[].amount/sharePct`, `byMethod[].amount` `null`, sıralama adede göredir. Dönemin satışı başka birimdeyse `revenue` `null`. Dosyası farklı birimlerde 409. |
| `GET /finance/closings` | Satırda `currency` ve `currencies` (günün satışından, satış yoksa işletmeden). Aynı gün iki birim varsa `currency`, `systemTotal`, `totalDiff` `null`. `summary.currency`, `summary.totalDiff` (iki birimde `null`), `summary.totalDiffs: [{ currency, amount }]`. |
| `GET /finance/closings/form` | Aynı gün iki birim varsa sistem tutarı gelmez, `warnings` içinde `MIXED_CURRENCY` (onayı durdurmaz). |
| `GET /reports/labor-cost` | `currency`, `otherCurrencies`. `net` yalnız işletmenin birimindeki satıştır; başka birimde satış olan dönemin `ratio` değeri `null`. İşletmelerin birimi farklıysa 409. |
| `GET /shifts/week-summary` | `currency`, `otherCurrencies`. Beklenen ciro yalnız işletmenin birimindeki satıştan. |
| `GET /members/:id/profile` | `sales.currency`, `sales.otherCurrencies`. Kişinin en çok fişinin olduğu birim gösterilir, sıralama da o birimdedir. |
| `GET /network/region-sales` | `currency`; iki birimde 409. Önceki dönem başka birimdeyse `previous` ve `changePct` `null`. |
| `GET /pos-admin/mobile/:id/summary` | `currency`, `currencies`; iki birimde `currency` ve `revenue` `null`, fiş sayısı gelir. |
