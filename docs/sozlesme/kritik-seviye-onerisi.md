# Kullanıma göre kritik seviye

Kritik seviye bir kez yazılıp unutulur. Satış artınca uyarı mal yetişmeden gelir, azalınca boşuna gelir; düzenli kullanılan ürünün seviyesi hiç yazılmamışsa azaldığı bilinmez. Göç yok.

## `GET /stock/levels/advice?businessId&branchId&categoryId&q`

Yetki `STOCK_VIEW`; süzgeçler `/stock/levels/critical` ile aynı. Yalnız okur. Uç yoksa bölüm görünmez.

| Alan | Anlamı |
|---|---|
| `windowDays` | Bakılan son tam gün sayısı (28; bugün sayılmaz) |
| `counts` | `LOW`, `MISSING`, `HIGH` toplamları. `items` en çok 200 satırdır |
| `unknownBranches` | Satış günlerinin yüzde 10'undan çoğu stoktan düşülmemiş ya da satışı hiç gelmeyen (başka şubelere düzenli mal da göndermeyen) şube: kullanım eksik göründüğü için değerlendirilmez |
| `items[].kind` | `LOW`: seviye, mal gelene kadar kullanılandan az. `MISSING`: seviye yok. `HIGH`: önerinin üç katından ve 21 günlük kullanımdan çok; geliş süresi bilinmiyorsa söylenmez |
| `items[].waitDays`, `waitKnown` | Sipariş haftanın en kötü gününde verilse malın kaç günde geldiği (teslim takvimi ve tedarikçinin alışılmış gecikmesi; takvim yoksa geçmiş teslimleri). Bilinmiyorsa 3 gün sayılır, `waitKnown: false` |
| `items[].source` | Malın son 90 günde çoğunlukla geldiği yer. `SUPPLIER`; `TRANSFER`: başka şubeden, süre `waitBasis` ile bulunur. `ASKED`: talepten teslime geçen gün (en az üç talep), araç hep aynı günlerde geliyorsa iki araç arasından az değil. `ROUND`: talep yazılmıyorsa şubeye gelen bütün sevklerin aralığı, ürünün kendi aralığı değil. İkisi de bilinmiyorsa ürün listeye girmez; `KITCHEN`: şubede üretiliyor, 1 gün sayılır |
| `items[].perDay`, `need` | Günlük ortalama; `waitDays` boyunca haftanın en yoğun günlerinde kullanılan |
| `items[].suggested` | Bir gün payla önerilen seviye, yukarı okunur sayıya yuvarlanır (adetle sayılan tam sayı) |
| `items[].suggestedMax` | Öneri azamiyi geçiyorsa yeni azami: öneri artı iki teslim arasında kullanılan, raf ömründe biteceğinden çok değil (ama öneriden en az bir günlük fazla). Geçmiyorsa `null` |
| `items[].canEdit` | O şubede `STOCK_MANAGE` |

Kullanım: satış, zayi, üretimde harcanan ve başka şubeye gönderilen mal. Şubenin kendi depoları arasında taşınan, geri alınan üretim ve transfer sayılmaz. Günlük zayide en yüksek gün ikinciye indirilir: tek büyük fire öneriyi şişirmez. 14 günden kısa süredir izlenen, dört günden az satılan, üretimde harcanan ya da gönderilen (yalnız zayisi yazılan ürünün satışı stoktan düşmüyordur) ve şubede izlemesi kapatılan (0) ürün listeye girmez.

## `PUT /stock/levels/advice`

`{ items: [{ productId, branchId, criticalLevel, maxLevel?, seenCritical? }] }`, en çok 200; her satırın şubesinde `STOCK_MANAGE` ister. Hepsi birlikte yazılır ya da hiçbiri yazılmaz. `maxLevel` verilmezse azami değişmez. `seenCritical` kişinin gördüğü seviyedir (yoksa null); o sırada değiştiyse 409, hiçbiri yazılmaz. Yanıt `{ changed }`.

Şubeye özel seviye olarak yazılır; öteki şubelerin seviyesi değişmez. Tek şubeli işletmede ürün kartına yazılır, çünkü şubeye özel seviye orada hiçbir ekranda görünmez.

**Ekran:** Stok durumu, "Şubeler geneli kritik" sekmesi. Öneriler seçili gelir; miktar değiştirilebilir, "Seçilenleri yaz" ile kaydedilir.
