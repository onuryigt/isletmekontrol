# Sevkiyatta tekrar eden eksik ve hasar

`GET /stock/transfer-differences/repeats?businessId=&branchId=&warehouseId=&from=&to=` (hepsi isteğe bağlı; tarih verilmezse son 30 gün). İzin, fark raporuyla aynıdır: `STOCK_VIEW` ya da `STOCK_TRANSFER`. Adres yoksa sunucu eskidir: ekran bölümü hiç çizmez.

Satır, bir ürünün bir depodan bir şubeye gidişidir. Yalnız **teslim alınmış** sevkiyatlar sayılır ve en az **iki** sevkiyatta eksik ya da hasarlı gelen yol listelenir. Aynı sevkiyattaki iki parti tek sevkiyattır; fazla gelen mal sorun sayılmaz.

| Alan | Anlamı |
|---|---|
| `shipments`, `badShipments` | Dönemde bu yolda teslim alınan ve sorunlu gelen sevkiyat |
| `shortShipments`, `damagedShipments` | Eksik gelen, hasarlı gelen sevkiyat (biri ikisine de girebilir) |
| `sent`, `short`, `damaged` | Miktarlar, `unit` (stok birimi) ile |
| `lossAmount` | Kuruş; fark raporuyla aynı hesap: yolda kayıp sayılan eksik ve hasarlı kısım. Maliyeti görmeyene ya da fiyatı bilinmeyen kayıpta `null` |
| `reason`, `reasonLabel` | En çok yazılan neden |
| `lastDay`, `lastTransferId` | Son sorunlu sevkiyat |
| `others` | Aynı ürünün aynı depodan **öteki** şubelere gidişi: sevkiyat ve sorunlu sevkiyat. Gönderen şubenin kendi depoları arasındaki aktarım girmez. `hidden: true`: kişi gönderen şubeyi görmüyor, öteki sevkiyatların hepsi bilinmez, `origin` boştur |
| `task` | Görevin açılacağı şube ve kişinin oraya görev verip veremeyeceği |

`origin`:

| Değer | Ne zaman |
|---|---|
| `SOURCE` | Öteki şubelere gidenlerin sorunlu oranı, bu yolun oranının en az yarısı |
| `ROUTE` | Öteki şubelere giden en az iki sevkiyatın hiçbiri sorunlu değil |
| `null` | Kıyas için ikiden az sevkiyat var ya da sonuç ikisinin arasında; sorunun yeri söylenmez |

Kıyas yalnız kişinin gördüğü sevkiyatlarla yapılır. Şube ve depo süzgeci listeyi ve satırdaki sayıları daraltır, kıyası daraltmaz. Yalnız sorunlu satırlar okunur, sorunsuzlar veritabanında sayılır. Dönemde 10.000'den çok sorunlu satır varsa en yeni günler okunur, sayım da o günlerle yapılır ve `limited` `true` döner.
