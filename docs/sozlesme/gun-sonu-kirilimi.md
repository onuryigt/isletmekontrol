# Gün sonu ve rapor kırılımları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Tutarlar kuruştur. Yeni uç ve yeni zorunlu alan yoktur; bugünkü ekran ve eski cihaz aynen çalışır. Ayrı bir yetenek bayrağı da yoktur: aşağıdaki alan yanıtta varsa sunucu destekliyordur, yoksa ekran bugünkü gibi davranmalıdır.

Rapor uçlarının tamamı `GET /sales-reports/<rapor>` biçimindedir, `SALES_VIEW` ister ve `from`, `to`, `businessId`, `branchId` alır.

## 1. Kasa kapanışında paket kanalları

`GET /finance/closings/form?branchId=<uuid>&businessDate=2027-03-01`

```json
"deliveries": [
  { "channel": "DELIVERY", "label": "Kendi paket servisi", "count": 2, "total": 11001, "online": 0, "cash": 10000, "card": 1001, "net": 10000 },
  { "channel": "GETIR", "label": "Getir", "count": 1, "total": 10000, "online": 10000, "cash": 0, "card": 0, "net": 10000 }
]
```

| Alan | Anlamı |
|---|---|
| `online` | Çevrim içi ödenen; kasaya girmez |
| `cash` (yeni) | Kapıda nakit |
| `card` (yeni) | Kapıda kart |
| `total` | Müşteriden alınan tutar; her zaman `online + cash + card` |
| `net` (yeni) | Ciroya giren kısım; kanal raporundaki platform cirosu. `total` ile farkı ciro dışı ürünlerdir |

- Liste bilgi içindir, kasa toplamına ve farka katılmaz. Sistem tutarını görmeyen kişiye `[]` döner.
- `cash` alanı yoksa (eski sunucu) yalnız `total` ve `online` gösterilir.
- `system.total` da alınan paradır: gün defterindeki `receiptTotal` ile aynıdır, `net` ile değil.

## 2. Kasa özeti (`register`)

`sections` içine iki bölüm eklendi; ilk bölüm yine "Gelir kaynakları"dır. Bölümü başlığından bulun, sırasına güvenmeyin. Bugünkü ekran bölümleri genel tabloyla kendiliğinden çizer.

```json
{ "title": "KDV dökümü",
  "columns": [ { "key": "rate", "label": "Oran", "kind": "text" }, { "key": "base", "label": "Matrah", "kind": "money" }, { "key": "tax", "label": "KDV", "kind": "money" } ],
  "rows": [ { "rate": "%10", "base": 45455, "tax": 4545 }, { "rate": "%20", "base": 5555, "tax": 1111 }, { "rate": "Oranı bilinmeyen", "base": 200, "tax": null } ] }
```

`tax` toplamı `tax` kartına ve gün defterinin KDV toplamına eşittir. `rate` "Fiş KDV farkı", "Kalemlere dağılmayan" ya da "Oranı bilinmeyen" olabilir.

```json
{ "title": "Sebebe göre iptal ve iade",
  "rows": [ { "label": "Müşteri ayrıldı", "cancelledCount": 1, "cancelled": 9999, "returnCount": 0, "returns": 0 },
            { "label": "Müşteri iade etti", "cancelledCount": 0, "cancelled": 0, "returnCount": 1, "returns": 3333 } ] }
```

`cancelled` toplamı `cancelled` kartına, `returns` toplamı `returns` kartına eşittir. Sebebi olmayan "Sebep girilmemiş" satırındadır. En çok 200 sebep ayrı satırdır, kalanı "Diğer (n)" satırında toplanır. Adisyon açıkken çıkarılan tek kalemler burada değil, "Silinen ürünler" raporundadır.

## 3. Şube gelir raporu (`branches`)

Aralıkta paket satışı varsa her platform ayrı sütundur: anahtar `platform_<ad>`, başlık `label` (ör. `platform_GETIR`, "Getir"). `<ad>`, kanal raporunda "Paket platformları" bölümündeki `label` ile aynıdır; `totals.platform_<ad>` o satırın `net` tutarına eşittir. En çok satan 20 platform ayrı sütundur, kalanı `platformOther` sütununda toplanır. Paket satışı yoksa sütun gelmez. Sütun listesi `columns` içinden okunmalıdır.

## 4. Bölüm × gün (`matrix`)

`GET /sales-reports/matrix?dim=section&from=2027-03-01&to=2027-03-07`

`dim` yeni değer alır: `section`. Satır bölüm (salon, bahçe), sütun gündür (`b_2027-03-01`); bölümü olmayan fiş "Bölüm bilgisi yok" satırındadır. `totals.b_<gün>`, gün defterindeki `net` ile aynıdır. `bucket`, `measure`, dışa aktarma öteki kırılımlardaki gibidir. Ekrandaki "Satırlar" seçicisine "Bölüm" eklenmelidir. Eski sunucu `dim=section` için `400` döner.

## 5. Kendiliğinden kırılım (`matrix`, `covers`, `channels`)

`bucket` gönderilmezse sunucu seçer: 92 güne kadar `day`, 93–179 gün `week`, 180 gün ve üstü `month`. Kullanılan değer her zaman yanıtın kökündeki `bucket` alanındadır; `channels` raporunda grafiğin eksenidir.

```json
{ "range": { "fromDay": "2026-09-01", "toDay": "2027-02-28" }, "bucket": "month", "columns": [], "rows": [] }
```

- Kırılım seçicisi, adreste `bucket` yoksa "Gün" varsaymak yerine yanıttaki `bucket` değerini göstermelidir. Kuver raporunda bugünkü ekran 93 gün ve üstünde seçicide "Gün" yazarken haftalık ya da aylık tablo gösterir; gün için `bucket=day` gönderilmelidir (366 güne kadar açılır).
- `matrix` için `bucket=day` açıkça gönderilirse sınır 92 gündür. Gönderilmezse 1830 güne kadar açılır; ekrandaki 92 gün sınırı yalnız `bucket=day` iken kalmalıdır.
- `weekly=yes` ve `sheets=day` her zaman gün kırılımıdır.

## 6. Aralık sınırları

| Rapor | Eski | Yeni |
|---|---|---|
| `channels` | 92 gün | 366 gün |
| `tables`, `tables-none`, `table-history` | 366 gün | 731 gün |

Masa raporlarında ekrandaki 366 gün sınırı 731 yapılmalıdır. Yıllık kanal raporunda hakediş, ay ay alınan raporların toplamıdır; dönemi seçilen aralığı aşan kayıt katılmaz ve notta sayılır (ay sınırını aşan bir kayıt yılda sayılır, tek ayda sayılmaz).

**Masa geçmişinde bütün zamanlar:** `GET /sales-reports/table-history?table=<anahtar>&branchId=<şube>&allTime=yes` seçilen masanın ilk adisyonundan bugüne kadar her şeyi, sayfa sayfa verir (`limit`, `offset`; toplam `count`). `from` ve `to` yok sayılır; açılan aralık `range` içindedir. Masa seçilmezse `400`, "Bütün zamanlar için bir masa seçin." Dosyada da geçerlidir. `GET /sales-reports` listesinde `table-history` satırında `allTime: true` varsa seçeneği gösterin; yoksa sunucu eskidir ve alanı `400` ile reddeder.

## Hatalar

| Durum | Yanıt |
|---|---|
| Aralık sınırı aşıldı, tarih ya da süzgeç geçersiz | `400` |
| Yetki yok ya da kişi şubeyi görmüyor | `403` |
| Başka hesabın ya da olmayan şube | `404` |
| Kapsamda birden çok para birimi | `409 MIXED_CURRENCY` |

## Ekranın çevireceği yeni metinler

"Sebebe göre iptal ve iade", "İptal edilen fiş", "İade fişi", "Sebep girilmemiş", "Bölüm bilgisi yok", "Fiş KDV farkı", "Kalemlere dağılmayan", "Oranı bilinmeyen". Altı dildeki karşılıkları sunucu sözlüğündedir: `apps/api/src/i18n/locales/<dil>/platform.ts`.
