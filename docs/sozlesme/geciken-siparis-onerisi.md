# Gecikmiş siparişe güvenip önerilmeyen ürün

Sipariş önerisi açık siparişleri yolda sayar. Günü geçmiş bir sipariş ihtiyacı kapatıyor görünürse ürün listeye girmez, mal gelmezse kimse fark etmez. `GET /purchasing/suggestions` bunu artık söyler. Göç yok, yetki aynı. Alanlar yoksa sunucu eskidir; ekran bölümü göstermez.

| Alan | Anlamı |
|---|---|
| `overdue[]` | Gecikmiş ve gelmediğinde öneriyi değiştiren siparişler; malı önce bitecek olan önce |
| `overdue[].days` | Kaç gün gecikti. Günü yazılmamış siparişte (`expectedDate: null`) tedarikçinin alıştığı süre, bilinmiyorsa 7 gün geçince başlar. Taslakta bekleyen sipariş onaylandığı günden sayılır; o siparişte `orderDate` onay günüdür |
| `overdue[].delayDays`, `sent` | Tedarikçinin alışılmış gecikmesi; sipariş gönderildi olarak işaretli mi |
| `overdue[].items[]` | `quantity`: beklenen, `runsOut`: gelmezse biteceği gün (60 günde bitmiyorsa `null`), `needed`: gelmezse önerilecek miktar, `suggested`: listedeki güncel öneri (yoksa 0); öteki geciken sipariş gelmeyecek sayıldıysa onsuz öneridir. Miktarlar stok biriminde. Aynı ürünün bir siparişteki satırları toplanır |
| `overdue[].items[].alsoLate` | Aynı ürünü getirecek öteki geciken siparişlerin numaraları. Doluysa `runsOut` ve `needed` hiçbiri gelmediğindedir; ihtiyaç her siparişte ayrıca istenmez. Gelmeyecek sayılan sipariş burada yazılmaz; kalanın ekleyeceği miktar yoksa ürün satırı çıkmaz |
| `overdue[].items[].listed` | Ürün bu yanıtın `items` listesinde var. Sipariş gelmeyecek sayıldığı halde `false` ise ürün başka siparişle geleceği için önerilmiyordur |
| `overdue[].ignored` | Bu istekte gelmeyecek sayıldı |

**`?withoutOrders=<id>,<id>`** (en çok 50): bu siparişler gelmeyecek sayılır, ürünleri olağan öneri olur. Gecikmemiş ya da tanınmayan sipariş yok sayılır. Hiçbir şey kaydedilmez, sipariş değişmez. Satırda:

- `withoutOrders[]`: sayılmayan sipariş ve miktarı; o da gelirse fazla olur.
- `alternative`: geciktiren, önerilen tedarikçinin kendisiyse bu ürün için fiyatı olan başkası; önce erken getiren, sonra ucuz. `arrival` bilinmiyorsa `null`, `unitPrice` maliyet yetkisi yoksa `null`.

Bir ürünü geciktiren tedarikçi o ürün için `risk.faster` olarak da önerilmez.

**Ekran:** önerilerin üstünde "Geciken siparişler". "Gelmeyecek say" listeyi yeniden hesaplar ve geri alınabilir; seçim adreste durur (`gelmez`). "Siparişi aç" kalanı kapatmaya ya da günü değiştirmeye götürür.
