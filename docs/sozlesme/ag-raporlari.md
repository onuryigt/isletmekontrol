# Ağ raporları ve telefonda bütün şubeler

Sunucu tarafı hazır; ekran yapılacak. Bütün yeni alanlar isteğe bağlıdır, gönderilmezse yanıt bugünkü gibidir. Tutarlar kuruş, günler `YYYY-AA-GG`. Uçlar yalnız kişinin yetkili olduğu şubeleri okur; şube sütunu `b_<şube kimliği>` anahtarıyla gelir ve o şubenin tek başına açılan raporundaki değerle aynıdır.

## Yetenek bayrağı

| İş | Sunucu destekliyorsa |
|---|---|
| Şube satış adetlerinde menü sütunları | `GET /sales-reports` listesinde `branch-sell-counts` satırının `filters` alanında `bundle` var |
| Şube × seçenek | `option-sales` satırının `filters` alanında `byBranch` var |
| Sayım farkı, KDV, fatura | Listede `branch-count-diff`, `branch-vat`, `branch-invoices` var (tek işletmede hiç gelmez) |
| Günlük raporda aralık, şehir, Excel | `GET /franchise-daily` yanıtında `cities` var |
| Matriste arşivli ürün | `GET /stock/levels/matrix` satırında `archived` alanı var. Ürün yoksa süzgeç yine gösterilebilir; eski sunucu `archived` parametresine `400` verir |
| Telefonda bütün şubeler | `GET /pos-admin/mobile/total` `404` vermiyor |

`bundle`, `byBranch`, `countMeasure` ve `side` yeni süzgeç adlarıdır; bugünkü ekran tanımadığı süzgeci göstermez.

## Satış raporları

Hepsi `GET /sales-reports/:slug` (izin `SALES_VIEW`), dosyası `GET /sales-reports/:slug/export?format=csv|xlsx|pdf`. Tarih, işletme, şube, bölge ve çıkarılan şube süzgeçleri bugünkü gibidir. Aynı parametreler `POST /report-files` ve abonelikte de geçer.

| Rapor | Parametre | Gelen |
|---|---|---|
| `branch-sell-counts` | `bundle=yes` | `bundleQty` (Menü içinde) ve `bundleExtra` (Menü ek ücreti) sütunları, toplamları ve ilk bölümde şube başına `quantity`, `outside`, `bundleQty`, `bundleExtra`. Değerler `sell-counts` raporuyla aynıdır |
| `option-sales` | `byBranch=yes` | `quantity` yanında şube başına adet sütunları |
| `branch-count-diff` | `measure=quantity` (varsayılan tutar), `q` | Ürün satırları, şube sütunları; bölümde şube başına `counts`, `shortage`, `surplus`, `net` |
| `branch-vat` | yok | KDV oranı satırları, şube sütunları; `Matrah` bölümü aynı düzende |
| `branch-invoices` | `side=purchase` (varsayılan) ya da `sales`, `q` | Cari satırları, şube sütunları (KDV dahil, iade düşülmüş); bölümde şube başına `invoices`, `returns`, `base`, `vat`, `total` |

- `option-sales` satırı parametresiz de `groupId`, `optionId` ve `optionIds` taşır. Aynı adlı seçenek birden çok tanımdan geliyorsa `optionId` `null`, `optionIds` hepsidir. `_link` satırın ayrıntısını (`product-options`) açar; ekranın bugünkü `_link` davranışı yeter.
- `branch-count-diff` miktar görünümünde `totals` `null` gelir: kilo ile adet toplanmaz. Maliyeti bilinmeyen satırın tutarı 0'dır ve kartta sayısı yazar.
- `branch-count-diff` için `STOCK_VIEW` ve Stok modülü, `branch-invoices` için `FINANCE_VIEW` ve Finans modülü de gerekir. İzin yalnız bazı şubelerdeyse yalnız onların sütunu gelir; hiçbirinde yoksa `403`.
- `branch-sell-counts`, `branch-count-diff` ve `branch-invoices` ekranda en çok 2000 satır verir; fazlası varsa `notes` içinde yazar, toplamlar hepsini kapsar. Dosyaya bütün satırlar (en çok 50.000) yazılır.
- Şubeler arası belge `type: "Şube"` satırında durur.
- `staff-demographics` raporuna `Medeni durum` ve `Eğitim düzeyi` boyutları eklendi. 3 kişiden küçük grup `count: null` ve adında `(gizli)` ile gelir; bir boyutta görünen grup kalmazsa boyut tek `Bütün gruplar (gizli)` satırıdır, grup adları gelmez; gizli sayılar toplamdan bulunabiliyorsa (tek gizli grup ya da hepsi birer kişi) en küçük komşusu da gizlenir. Ekran kendi hesabıyla açığa çıkarmamalı.

Örnek, `GET /sales-reports/branch-sell-counts?from=2026-05-01&to=2026-05-31&bundle=yes`:

```json
{
  "columns": [
    { "key": "name", "label": "Ürün", "kind": "text" }, { "key": "category", "label": "Kategori", "kind": "text" },
    { "key": "b_11111111-1111-4111-8111-111111111111", "label": "Kadıköy", "kind": "number" },
    { "key": "total", "label": "Toplam", "kind": "number" },
    { "key": "bundleQty", "label": "Menü içinde", "kind": "number" }, { "key": "bundleExtra", "label": "Menü ek ücreti", "kind": "money" }
  ],
  "rows": [{ "name": "Hamburger", "category": "Yemek", "b_11111111-1111-4111-8111-111111111111": 7, "total": 7, "bundleQty": 3, "bundleExtra": 4665 }],
  "totals": { "b_11111111-1111-4111-8111-111111111111": 7, "total": 7, "bundleQty": 3, "bundleExtra": 4665 },
  "sections": [{ "title": "Şubelere göre menü içi satış", "columns": [], "rows": [{ "branch": "Kadıköy", "quantity": 7, "outside": 4, "bundleQty": 3, "bundleExtra": 4665, "_branchId": "11111111-1111-4111-8111-111111111111" }] }],
  "currency": "TRY", "currencies": ["TRY"]
}
```

`bundle` süzgeci onay kutusudur ("Menü içi adet ve ek ücret"), `byBranch` onay kutusudur ("Şubeler sütunda"), `side` iki seçenektir ("Alış", "Satış"), `countMeasure` `measure` parametresine yazılan iki seçenektir ("Tutar", "Miktar" → `quantity`). Bir yıllık çok yoğun ağda menü sütunları 20 saniye sürebilir; varsayılan açık gelmesin.

## Günlük şube raporu

`GET /franchise-daily` ve `GET /franchise-daily/export` (yalnız Excel). İzin `SALES_VIEW`, tek işletmede `403`.

| Alan | Kural |
|---|---|
| `day` | Tek gün, bugünkü gibi. Verilmezse dün |
| `from`, `to` | Uçlar dahil, en çok 31 gün. İkisi birlikte verilir; verilince `day` okunmaz |

Yanıta eklenenler: `from`, `to`, `compareFrom`, `compareTo`, `days`, `cities`; her şube satırında `city`. `day` ve `compareDay` aralığın son günü ve onun karşılığıdır. Aralık, haftanın günleri örtüşen önceki aralıkla kıyaslanır (31 gün için 35 gün geri). Aralıkta düşüş uyarısı "Ciro önceki dönemin %40 altında" diye gelir.

```json
{
  "from": "2026-05-01", "to": "2026-05-31", "compareFrom": "2026-03-27", "compareTo": "2026-04-26", "days": 31,
  "currency": "TRY", "currencies": ["TRY"], "currencyTotals": [],
  "totals": { "net": 6000000, "receipts": 60, "avgBasket": 100000, "discount": 0, "treat": 0, "cancelledCount": 0, "returnCount": 1, "prevNet": 5000000, "change": 20 },
  "cities": [
    { "city": "İstanbul", "branchCount": 2, "net": 4000000, "receipts": 40, "share": 66.7, "currency": "TRY", "currencies": ["TRY"], "currencyTotals": [] },
    { "city": null, "branchCount": 1, "net": 2000000, "receipts": 20, "share": 33.3, "currency": "TRY", "currencies": ["TRY"], "currencyTotals": [] }
  ],
  "rows": [{ "branchId": "uuid", "branch": "Kadıköy", "city": "İstanbul", "net": 4000000 }]
}
```

- `cities` satırı şube satırıyla aynı tutar alanlarını taşır (`avgBasket`, `discount`, `treat`, `prevNet`, `change`...). `city: null` için "Şehir girilmemiş" yazılır. Şehir, şube kaydındaki alandır; "istanbul" ile "İstanbul" birleşir.
- Birden çok para birimi varsa `net` ve öteki tutarlar `null` gelir, birim başına toplam `currencyTotals` içindedir. Ekran toplamaz, birimleri ayrı gösterir.
- Excel iki sayfadır: Şubeler ve Şehirler. Her para biriminin toplam satırı ayrıdır.

## Şube stok matrisi

`GET /stock/levels/matrix` ve `GET /stock/levels/matrix/export` (izin `STOCK_VIEW`).

| `archived` | Gelen |
|---|---|
| Verilmez | Bugünkü gibi yalnız etkin ürünler |
| `include` | Görülebilen bir şubenin deposunda stoku kalan arşivli ürünler de |
| `only` | Yalnız o arşivli ürünler |

Her satırda `archived: true|false` gelir; `true` ise "Arşivde" etiketi gösterilir. Arşivli ürün kritik sayılmaz ve sevk talebi açılmaz (sunucu `400` verir), bu yüzden hücresinde talep düğmesi gösterilmez. Dosyada `archived` verilince "Durum" sütunu eklenir.

## Telefonda bütün şubeler

`GET /pos-admin/mobile/total?period=today|yesterday|week|month|custom` (`custom` için `from`, `to`: `YYYY-AA-GGTSS:DD`, en çok 45 gün). İzin `SALES_VIEW`. Satış ekranı kapalı ve arşivli şubeler gelmez.

```json
{
  "accountId": "uuid", "period": "today", "currency": null, "currencies": ["EUR", "TRY"], "revenue": null, "receipts": 14,
  "currencyTotals": [{ "currency": "EUR", "revenue": 20000, "receipts": 4 }, { "currency": "TRY", "revenue": 150000, "receipts": 10 }],
  "branches": [{
    "branchId": "uuid", "branch": "Kadıköy", "businessId": "uuid", "business": "Kafe", "localFrom": "2026-05-04T06:00", "localTo": "2026-05-05T06:00", "timezone": "Europe/Istanbul",
    "currency": "TRY", "currencies": ["TRY"], "revenue": 150000, "receipts": 10, "currencyTotals": [{ "currency": "TRY", "revenue": 150000, "receipts": 10 }]
  }]
}
```

- Şube satırı `GET /pos-admin/mobile/:id/sales` yanıtındaki `revenue` ve `receipts` ile aynıdır. Her şube kendi iş günü saatiyle okunur, bu yüzden `localFrom` şubeden şubeye değişebilir.
- `currency` `null` ve `currencies` boşsa o dönemde satış yoktur (`revenue` 0). Birden çok birim varsa `revenue` `null` gelir; `currencyTotals` gösterilir.
- Yanıt saklanmaz (`Cache-Control: no-store`).

Tek şube, `GET /pos-admin/mobile/:id/sales`:

- `currency`, `currencies`, `currencyTotals` ve `revenue` yukarıdaki gibidir; tek fark, dönemde satış yoksa `currency` işletmenin birimidir. `open`, `losses`, `orders`, `payments`, `lossTotals` ve `breakdowns` satırlarında `currency` gelir: satışı yazılmış adisyonda satışın kayıtlı birimi, öbüründe işletmenin bugünkü birimi. Aynı ad iki birimdeyse iki satırdır, `percent` kendi birimi içindedir.
- `cost` işletmenin bugünkü birimindedir; dönemde başka birimli satış varsa `null` gelir.
- `GET /pos-admin/tickets/:id` yanıtında `currency` hep vardır. Alanların gelmediği eski sunucuda tutar birimsiz yazılır, lira varsayılmaz.

## Hatalar

| Durum | Yanıt |
|---|---|
| Kapsamda birden çok para birimi var (satış raporları) | `409`, `code: "MIXED_CURRENCY"`, `currencies`. `branch-sell-counts` adet görünümü yalnız `bundle=yes` ile bu denetime girer |
| Bilinmeyen `bundle`, `byBranch`, `side`, `archived` değeri | `400` |
| `from` ya da `to` tek başına | `400`, `Başlangıç ve bitiş gününü birlikte seçin.` |
| 31 günden uzun ya da ters aralık, geçersiz gün | `400` |
| Tek işletmede ağ raporu | `403` |
| Stok ya da fatura izni hiçbir şubede yok, modül kapalı | `403` |
| Yetkisiz ya da başka hesabın şubesi | `403` ya da `404` |
| Satış ekranı modülü kapalı (telefon) | `403`, `code: "MODULE_DISABLED"` |

Hata iletileri altı dilde gelir. Rapor başlığı, sütun adı ve açıklamalar Türkçe gelir; ekran sözlüğüne eklenecekler: üç yeni raporun adı ve açıklaması, "Menü içinde", "Menü ek ücreti", "Tek başına", "Şubelere göre menü içi satış", "Eksik", "Fazla", "Onaylı sayım", "Net sayım farkı", "Maliyeti bilinmeyen satır", "Belge", "İade belgesi", "Eğitim düzeyi", "Şehir girilmemiş" ve yanıtlardaki `notes`.
