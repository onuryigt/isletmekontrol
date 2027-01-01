# Kullanıma göre kritik seviye

Kritik seviye bir kez yazılıp unutulur. Satış artınca uyarı mal yetişmeden gelir, azalınca boşuna gelir; düzenli kullanılan ürünün seviyesi hiç yazılmamışsa azaldığı bilinmez. Göç yok.

## `GET /stock/levels/advice?businessId&branchId&categoryId&q`

Yetki `STOCK_VIEW`; süzgeçler `/stock/levels/critical` ile aynı. Yalnız okur. Uç yoksa bölüm görünmez.

| Alan | Anlamı |
|---|---|
| `windowDays` | Bakılan son tam gün sayısı (28; bugün sayılmaz) |
| `counts` | `LOW`, `MISSING`, `HIGH` toplamları. `items` en çok 200 satırdır |
| `unknownBranches` | Satış günlerinin yüzde 10'undan çoğu stoktan düşülmemiş şube: kullanım eksik göründüğü için değerlendirilmez |
| `items[].kind` | `LOW`: seviye, mal gelene kadar kullanılandan az. `MISSING`: seviye yok. `HIGH`: önerinin üç katından ve 21 günlük kullanımdan çok |
| `items[].waitDays`, `waitKnown` | Sipariş haftanın en kötü gününde verilse malın kaç günde geldiği (teslim takvimi ve tedarikçinin alışılmış gecikmesi; takvim yoksa geçmiş teslimleri). Bilinmiyorsa 3 gün sayılır, `waitKnown: false` |
| `items[].perDay`, `need` | Günlük ortalama; `waitDays` boyunca haftanın en yoğun günlerinde kullanılan |
| `items[].suggested` | Bir gün payla önerilen seviye, yukarı okunur sayıya yuvarlanır (adetle sayılan tam sayı) |
| `items[].suggestedMax` | Öneri azamiyi geçiyorsa yeni azami; geçmiyorsa `null` |
| `items[].canEdit` | O şubede `STOCK_MANAGE` |

Kullanım: satış, zayi, üretimde harcanan ve başka şubeye gönderilen mal. Şubenin kendi depoları arasında taşınan sayılmaz. 14 günden kısa süredir izlenen, dört günden az kullanılan ve şubede izlemesi kapatılan (0) ürün listeye girmez.

## `PUT /stock/levels/advice`

`{ items: [{ productId, branchId, criticalLevel, maxLevel? }] }`, en çok 200; her satırın şubesinde `STOCK_MANAGE` ister. Hepsi birlikte yazılır ya da hiçbiri yazılmaz. `maxLevel` verilmezse azami değişmez. Yanıt `{ changed }`.

Şubeye özel seviye olarak yazılır; öteki şubelerin seviyesi değişmez. Tek şubeli işletmede ürün kartına yazılır, çünkü şubeye özel seviye orada hiçbir ekranda görünmez.

**Ekran:** Stok durumu, "Şubeler geneli kritik" sekmesi. Öneriler seçili gelir; miktar değiştirilebilir, "Seçilenleri yaz" ile kaydedilir.
