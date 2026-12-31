# Tedarikçi karnesinin nedeni: ekran sözleşmesi

`GET /purchasing/scorecard/:supplierId` yanıtına iki alan eklendi. Yoksa sunucu eskidir, bölümler çizilmez. Yetki karneyle aynıdır (`STOCK_VIEW` ya da `STOCK_MANAGE`).

## `change`: önceki döneme göre

| Alan | Anlamı |
| --- | --- |
| `previous` | Seçilen dönemden hemen önceki, aynı uzunluktaki dönem (`from`, `to`) |
| `compared` | İki dönemde de en az üç siparişe dayanan ölçüt sayısı; `0` ise kıyas yapılmamıştır |
| `overdue` | Tedarikçinin günü geçmiş, tamamlanmamış sipariş sayısı. Sıfır değilse yalın "değişiklik yok" yazmayın |
| `items[]` | Belirgin değişen ölçütler, kötüleşenler önce: `measure`, `before`, `now`, `worse` |

| `measure` | Birim | Belirgin sayılan fark |
| --- | --- | --- |
| `ON_TIME` | 0–1 | 0,10 |
| `FILL` | 0–1 | 0,05 |
| `REJECT` | 0–1 | 0,03 |
| `PRICE` | binde, işaretli | 10 |
| `LEAD` | gün | 1 |

Günü geçmiş, hâlâ gelmemiş sipariş varsa `ON_TIME` ve `LEAD` için iyileşme yazılmaz: geç gelen mal bu oranlara daha girmemiştir.

## `problems`: sorunun geldiği ürünler

`total` bütün ürünler, `items` en sık sorun çıkaran ilk beşi. Ürün en az iki siparişte sorun çıkardıysa listelenir.

| Alan | Anlamı |
| --- | --- |
| `orders`, `bad` | Ürünün geçtiği ve sorun çıkan sipariş sayısı. Bir sipariş birden çok nedenle de bir kez sayılır |
| `counts` | Nedene göre sipariş: `LATE` (ilk kabul beklenen günden sonra), `WAITING` (açık siparişte günü geçti, tamamı gelmedi; bir kısmı geç geldiyse ayrıca `LATE` sayılmaz), `SHORT` (tamamlanan siparişte eksik), `REJECTED`, `DEARER` (teslim fiyatı siparişten en az %1 pahalı) |
| `extraPaid` | Siparişten pahalı yazılan malın farkı (kuruş). Yalnız teslimdeki fiyata bakılır; fatura fiyatı katılmaz |
| `cases[]` | En yeni beş sorunlu sipariş: `orderId`, `no`, `orderDate`, `problems`, `daysLate` |
| `alternative` | Aynı ürünü dönemde en az iki siparişte getirmiş, hiç sorun çıkarmamış tedarikçi; yoksa `null`. `pricePct`: son teslim fiyatlarının farkı (yüzde, eksi: daha ucuz); fiyat bilinmiyorsa `null` |

Miktar ve fiyat stok birimine çevrilerek kıyaslanır. Seçenek yalnız kişinin gördüğü şubelerin (süzgeçte şube seçiliyse o şubenin) siparişlerinden aranır; arşivlenen tedarikçi önerilmez.
