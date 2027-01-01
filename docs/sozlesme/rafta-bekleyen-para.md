# Rafta bekleyen para: ekran sözleşmesi

`GET /stock/levels/idle?businessId=…&branchId=…` (ikisi de isteğe bağlı). Yetki `STOCK_VIEW`; kişi yalnız gördüğü
şubeleri alır. Yalnız okur, göç yok. Uç yoksa bölüm görünmez.

Yanıt: `windowDays` (60), `keepDays` (60), `count`, `value` (bütün satırların tutarı), `stockValue` (bakılan şubelerdeki
malın tutarı), `unknownBranches` (adlar), `items` (tutara göre ilk 30).

| Alan | Anlamı |
|---|---|
| `kind` | `NEVER`: hiç çıkışı yazılmamış. `STOPPED`: eskiden çıkıyordu, 60 gündür çıkmadı. `SLOW`: çıkıyor ama 90 günden uzun yetecek kadar var |
| `quantity`, `excess`, `value` | Şubede duran (eksideki depo düşülmüş); `SLOW` için 60 günlükten fazlası, ötekilerde son 60 günde gelen düşülünce kalan; fazlanın son alış maliyetiyle tutarı (kuruş) |
| `perDay`, `lasts` | Günlük çıkış ve kaç gün yeteceği; çıkış yoksa 0 ve null |
| `lastOut`, `lastIn`, `inRecipe` | Son satış, üretim ya da başka şubeye çıkış; son giriş; süren bir reçetede var mı |
| `expired` | Deponun son kullanma günü geçmiş partilerinde kalan; varsa `moveTo` gelmez |
| `onOrder` | Yolda daha varsa (faturayla stoğa girmiş olan düşülerek) kalan toplam ve en yeni açık siparişin `id`, `no` bilgisi |
| `moveTo` | Aynı işletmede, kişinin gördüğü şubelerden, elindekini ve yoldakini bitirdikten sonra bunun en az dörtte birini 30 günde kullanabilecek olan |
| `warehouse` | Malın şubede en çok durduğu depo; öneri bu depodaki miktarı aşmaz |

## Kurallar

- Kullanım bol tutulur: satış ve üretimle birlikte zayi, başka şubeye çıkış ve sayım eksiği de sayılır. Reçeteden düşmeyen
  temizlik malzemesi sayımda eksiliyorsa kullanılıyordur. Aynı şubenin depoları arasındaki aktarım kullanım değildir.
- Şubede 60 günden kısa süredir bulunan mal, maliyeti bilinmeyen mal ve tutarı 50 liranın altında kalan fazla söylenmez.
- Günlük çıkış 60'a değil, malın rafta bulunduğu gün sayısına bölünür: biten ya da yeni açılan şubeye gelen mal yavaş
  görünmesin. Dipte kalanın üstüne en az üç katı mal geldiyse sayım o günden başlar: mevsimlik malın boş ayları hızı
  düşürmez. Mal 14 günden az bulunduysa hızı bilinmez, söylenmez.
- Öteki şubenin eksi kaydı boş yer değildir; miktarı en az sıfır sayılır.
- Sevk en yakın tarihli partiden düştüğü için öneri, öteki şubenin o partinin son gününe kadar (en çok 30 gün)
  bitirebileceği kadardır; ürünün en az sevk ömrü kalmadıysa önerilmez. Karantinadaki ve geri çağrılan parti sayılmaz.
  Taneyle sayılan mal tam sayıya indirilir.
- Hazırlanan sevkiyata konmuş miktar fazladan düşülür.
- Satış yapılan günlerin onda birinden çoğu stoktan hiç düşülmemiş şubede çıkış eksik görünür; o şube listelenmez, adı `unknownBranches` içinde gelir.

Ekran: Stok durumu sayfasında kapalı özet; "Ürünleri göster" listeyi açar. "Transferi hazırla" transfer penceresini dolu
açar; kaydı kişi yapar. Arama, kategori, depo ve kritik süzgeci açıkken bölüm gizlidir.
