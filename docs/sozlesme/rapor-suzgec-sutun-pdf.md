# Satış raporu: bölge ve format süzgeci, çıkarılan şube, sütun seçimi, PDF, kampanya kıyası

Sunucu hazır, ekran yapılmadı. Bütün alanlar isteğe bağlıdır; hiçbiri gönderilmezse yanıt ve dosyalar bugünküyle aynıdır. Yeni uç yoktur, hepsi `SALES_VIEW` ister ve yalnız kişinin görebildiği şubelerle çalışır.

**Yetenek bayrağı:** `GET /sales-reports` satırındaki `exportFormats` (`["csv","xlsx","pdf"]`). Yoksa sunucu eskidir; aşağıdaki alanlar gönderilmez (`400` alır).

## Şube süzgeci

`GET /sales-reports/:slug`, `GET /sales-reports/:slug/export`, `GET /sales-reports/options`

| Alan | Değer |
|---|---|
| `regions` | Bölge ya da alan kimlikleri, virgülle (en çok 150). Bölge seçilince alanlarının şubeleri de girer |
| `formats` | Şube formatı kimlikleri, virgülle. Bölgeyle birlikte verilirse ikisine de uyan şubeler |
| `excludeBranches` | Rapordan çıkarılan şubeler, virgülle |

Seçenekler `GET /sales-reports/options` yanıtına eklendi. Yalnız kişinin görebildiği şubelerden gelir, seçili bölgeyle daralmaz:

```json
{
  "regions": [{ "value": "uuid", "label": "Marmara", "parentId": null }, { "value": "uuid", "label": "Anadolu Yakası", "parentId": "uuid" }],
  "formats": [{ "value": "uuid", "label": "AVM" }],
  "branches": [{ "value": "uuid", "label": "Kadıköy", "business": "Kafe", "archived": false }]
}
```

`regions` ve `formats` boşsa süzgeç gösterilmez. Süzgeç kullanılınca rapor yanıtına şu eklenir:

```json
{ "appliedUnits": { "regions": ["Marmara"], "formats": [], "excluded": ["İzmir"] }, "notes": ["Bölge: Marmara", "Rapordan çıkarılan şubeler toplama girmez: İzmir"] }
```

- `appliedUnits.excluded` doluysa toplam satırının adı `Toplam (çıkarılan şubeler hariç)` yazılır. Dosyalarda böyledir.
- `notes` bugün de vardır; süzgeç satırları istek dilinde ve en başta gelir, olduğu gibi gösterilir.

## Dosya

`GET /sales-reports/:slug/export?format=pdf&columns=net,branch,receipts&regions=...`

| Alan | Kural |
|---|---|
| `format` | `csv` (varsayılan), `xlsx`, `pdf` |
| `columns` | Rapor yanıtındaki `columns[].key` değerleri, istenen sırayla, virgülle (en çok 400). Her anahtar ayrıca `encodeURIComponent` ile yazılır (platform adında virgül olabilir) ve sonra bütün değer adrese konur. Yalnız dosyayı etkiler; ekranda sütun gizlemek ekranın işidir |
| `sheets=branch` | Yalnız `slug=branches` ve `format=xlsx`: ilk sayfa rapor, ardından şube başına gün gün ciro. `columns` şube sayfalarına da uygulanır. Dosya adı `-subeler` ile biter |
| `sheets=day` | Bugünkü gibi (`matrix`); `columns` bu sayfalara uygulanmaz |

- Döneme göre çıkan sütunlar (KDV oranı, platform, gün) seçilip o dönemde yoksa hata olmaz; yazılmadığı dosyanın altında belirtilir. Rapora ait olmayan anahtar `400` alır.
- `staff-matrix` sütunları (`c_0`, `c_1`...) sıra numarasıdır, dönem değişince başka kategoriyi gösterebilir. Bu raporda sütun seçimi aboneliğe kaydettirilmemelidir.
- PDF en çok 2.000 satır ve 20.000 hücredir; sütuna sığmayan uzun metin `…` ile kısalır, tamamı CSV ve Excel'dedir. Geniş tabloda sığmayan sütunlar, ilk sütun ve satır numarası yinelenerek alttaki tabloya geçer.

Aynı seçimler `POST /report-files` (`format`, `params`) ve abonelikte `report.format` ile `report.params` içinde de geçer. Bölge ve sütun orada kaydedilirken sınanır. `GET /report-files/catalog` satırında `exportFormats`, `GET /report-subscriptions/catalog` yanıtında `reportFormats` gelir.

## Hatalar

| Durum | Yanıt |
|---|---|
| Kimlik listesi bozuk | `400` |
| Bölge ya da format yok, ya da başka hesabın | `404` |
| Seçimden sonra görülebilen şube kalmadı | `400` |
| Kişinin göremediği şube `excludeBranches` içinde | Yok sayılır, `excluded` listesine yazılmaz |
| Bilinmeyen sütun | `400`, `Bilinmeyen sütun: yok` |
| Seçilen sütunların hiçbiri o dönemde yok | `400` |
| `staff-demographics` raporunda çıkarılan şubede 3 kişiden az personel var | `400`; o kişiler farktan okunmasın diye dağılım gösterilmez |
| Rapor PDF için uzun | `400`; ileti CSV ya da Excel önerir |
| Şube sayfaları çok büyük (şube × gün 50.000'i aşar) | `400` |

## Kampanyalar raporu

`GET /sales-reports/campaigns?from=2026-12-01&to=2026-12-07`. Kataloğa yeni satır olarak gelir; ekran genel tabloyla kendiliğinden gösterir. Ekran sözlüğüne eklenecekler (Türkçe gelir): "Kampanyalar" başlığı, sütun adları (`columns[].label`) ve açıklamalar (`notes`; üçüncüsü yalnız 300 kampanyayı aşan hesapta çıkar).

```json
{
  "rows": [{
    "name": "Köfte %10", "business": "Kafe", "receipts": 42, "items": 60, "discount": 120000, "receiptRevenue": 2400000,
    "quantity": 75, "prevQuantity": 50, "quantityDiff": 25, "quantityChange": 50,
    "revenue": 1350000, "prevRevenue": 1000000, "revenueDiff": 350000, "revenueChange": 35,
    "compare": "Önceki 7 gün (2026-11-24 – 2026-11-30)"
  }],
  "totals": { "receipts": 42, "items": 60, "discount": 120000 }
}
```

- `quantity` ve `revenue` kampanyanın kapsamındaki ürünlerin, kampanyanın şube ve satış türündeki bütün satışlarıdır (iade düşülmüş). `receipts`, `items`, `discount` yalnız kampanyanın uygulandığı fişlerdir.
- Dönem, seçilen aralığın kampanyanın sürdüğü günleridir. Önceki dönem hemen öncesindeki aynı sayıda gündür.
- Karşılaştırılamıyorsa `prev*`, `*Diff`, `*Change` `null` gelir ve `compare` nedeni yazar ("Karşılaştırılamıyor: ..."). Boş değer sıfır gibi gösterilmez. Önceki değer sıfırsa yalnız `*Change` `null` olur.
- En çok indirim veren 300 kampanya gelir; kesilirse `notes` içinde yazar, `totals` hepsini sayar.
- Süren gün de döneme girer: bugünü kapsayan aralıkta eksik gün, önceki dönemin tam günüyle karşılaşır.
- `compare` yanıtta da dosyada da istek dilinde gelir, olduğu gibi gösterilir.
