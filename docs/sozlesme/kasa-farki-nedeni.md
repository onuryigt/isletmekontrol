# Kasa farkının nedeni

`GET /pos-admin/drawers/:branchId/sessions/:sessionId/why` · yetki `POS_REPORTS_VIEW` · yalnız okur.

Kapanan bir kasada nakit farkının hangi kayıtlardan gelebileceğini anlatır. Tutarlar kuruş; `diff` = sayılan − beklenen.

| Alan | Anlamı |
| --- | --- |
| `expected`, `counted`, `diff.{cash,card,mobile}` | Kapanış anında saklanan değerler; sonradan değişmez |
| `parts[]` | Beklenen nakdin parçaları (`OPENING, SALES, COLLECTIONS, IN, REFUNDS, OUT, DROP, EXPENSES, TIPS, OTHER`). Toplamı `expected`. `OTHER`: kapanıştan sonra değişen kayıtların payı |
| `late` | Kapanıştan sonra yazılan ve bu kasaya ait olduğu kesin giderler: kasası yazılmış olanlar, o gün tek kasa açıldıysa kasası yazılmamış olanlar da |
| `unassigned` | O gün başka kasa da açıldıysa kasası yazılmamış giderler. Hangi kasadan çıktığı bilinmez, `unexplained` hesabına girmez |
| `unexplained` | `late` giderleri düşüldükten sonra kalan fark |
| `hints.swap` | Bir türün eksiği öbürünün fazlasına eşitse yanlış türle yazılmış ödeme ihtimali |
| `hints.payments`, `hints.moves` | Farka eşit ödeme ve kasa hareketleri |
| `hints.window` | Ara sayımlara göre farkın çıktığı aralık; `from` boşsa ilk sayımda da fark vardı |
| `hints.opening` | Önceki kapanışta bırakılan ile açılış farklı ve yönü kalan farkı açıklıyorsa: fazla yazılan açılış eksik, az yazılan fazla çıkarır. `explains`: farkın buradan gelebilecek kısmı |
| `hints.kept` | Adisyona yazılamayıp kasada bırakılan çevrimdışı tutar |
| `history[]` | Aynı kasanın önceki kapanışları |

İpuçları kesin sonuç değildir; ekran "olabilir" diye yazar. Açık ya da bulunamayan kasa: 404 `TILL_COUNT_NOT_FOUND`.

**Ana sayfa:** `GET /overview/today` içindeki `POS_CASH_DIFF` satırı bugünün ve bir önceki iş gününün farkla kapanan kasalarını şube başına tek satırda verir: `data: { count, cashier, cash, other, closedAt }` (en büyük fark; `other` kart ve diğer ödemelerin farkı), `link` içinde `fark=<sessionId>`. Panel bu adresle açılınca pencere kendiliğinden gelir. Kasa ekranındaki uyarı listesi yalnız bugünü sayar.
