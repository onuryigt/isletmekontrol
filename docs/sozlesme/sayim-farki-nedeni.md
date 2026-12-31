# Sayım farkının nedeni

Stok sayımında bir malzemenin farkı nereden geliyor: önceki sayımdan bu yana ne girdi, ne çıktı, hangi kayıt farkı açıklayabilir. Yalnız okur, stoğa dokunmaz.

`GET /stock/counts/:id/lines/:productId/why` · `STOCK_VIEW` ister. Kör sayan 403, sayımda olmayan ürün ve başka hesabın sayımı 404 alır.

| Alan | Anlamı |
|---|---|
| `at` | Karşılaştırma anı: onaya gönderildiği an, açık sayımda şimdi. |
| `since`, `start` | Aynı deponun bir önceki **onaylı** sayımı ve orada sayılan miktar. Yoksa `since: null`, `start: 0` ve hareketler ilk kayıttan başlar. |
| `groups[]` | `{ key, quantity, records, types, from, to }`. `from`, `to`: kayıtların belge günleri; geriye tarihli kayıt da listede görünsün diye pencereden geniş olabilir. Anahtarlar: `PURCHASE`, `TRANSFER`, `PRODUCTION`, `SALE`, `WASTE`, `ADJUSTMENT`, `COUNT`, `OTHER`. Geri alma kendi grubuna katılır. `start` ile toplamı her zaman `expected`'dır; tutmayan kısım `OTHER` olarak yazılır. Önceki sayımın kendi düzeltmesi başlangıcın içindedir. |
| `late` | Sayım anından sonra yazılmış, belge günü sayımın **iş gününden önceki** kayıtlar (gün sonu 04.00 olan şubede gece 01.00'de gönderilen sayım önceki güne aittir). Önceki sayımın gününden de eski olan alınmaz: o mal önceki sayımda zaten sayılmıştır. İlk 5'i listelenir, `quantity` hepsinin toplamıdır. |
| `unexplained` | `diff - late.quantity`. Sayılmamış malzemede `null`. |
| `hints` | Olası nedenler; kesin hüküm değildir, toplama katılmaz. |
| `history[]` | Son 5 onaylı sayımın farkı. |

**`hints`** yalnız `unexplained` sıfırdan farklıyken dolar:

- `sameDay`: sayım günü, sayımdan sonra yazılmış ve farkla aynı yönde olan giriş, zayi ya da transfer.
- `equal`: dönemde farka tam eşit tek kayıt. Satış aranmaz (eşitlik rastlantıdır), geri alınmış kayıt gelmez.
- `inTransit`: bu depoya gelen, teslim alınmamış transfer. Yalnız fazla çıkan malzemede.
- `otherWarehouses`: aynı şubenin başka deposunda bir gün içinde yapılmış, onaya gönderilmiş sayımda ters yöndeki fark.
- `unit`: girilen sayı aynı ailenin başka biriminde beklenene yüzde 2'den yakınsa (3.000 g yerine 3.000 kg gibi).

**Panel:** sayım kartında farkı olan satırın "Neden?" düğmesi. Adres `?neden=<ürün>` pencereyi açık tutar. Hareketler sayfası `urun` ile `yazbas`, `yazbit` (yazılma anı; uçta `writtenFrom`, `writtenTo`) süzgeçlerini alır, böylece liste sayımdaki kayıtlarla aynıdır. "Yalnızca farklı olanlar" seçilince tutarı büyük olan önce gelir.

Göç yok.
