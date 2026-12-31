# Mal gelmeden biter mi: sipariş önerisinde gerçek teslim günü

`GET /purchasing/suggestions` satırlarına üç alan eklenir. Göç yok, yetki aynı. Alanlar yoksa sunucu eskidir; ekran bir şey göstermez.

| Alan | Anlamı |
|---|---|
| `habit` | Tedarikçinin son 90 gündeki alışkanlığı: günü yazılı ve teslim alınmış sipariş (`timed`), geç gelen (`late`), ortanca gecikme (`delayDays`), siparişten teslime ortanca gün (`leadDays`). Üçten az teslimde `null` |
| `expectedArrival` | Bugün sipariş verilse malın beklendiği gün: teslim takvimi varsa takvim günü + gecikme, yoksa bugün + `leadDays`. İkisi de yoksa `null` |
| `risk` | Mal gelmeden bitecekse; yetiyorsa `null` |
| `risk.day`, `gapDays`, `quantity` | Biteceği gün, mal gelene kadar geçen gün, o boşlukta gereken miktar (stok birimi) |
| `risk.uncounted[]` | Günü geçmiş ya da günü yazılmamış açık siparişler. Ne zaman geleceği bilinmediği için hesaba katılmaz, adıyla söylenir |
| `risk.faster` | Bu ürün için kayıtlı fiyatı olan, daha erken getiren tedarikçi. Bitmeden getirenlerin ucuzu, yoksa en erken getiren. `unitPrice` maliyet yetkisi yoksa `null` |
| `risk.warehouse` | Boşluğu kapatacak fazlası olan başka şubenin deposu ve verebileceği miktar; o depodan onaylanıp gitmemiş talepler düşülür |
| `risk.transfer` | Bu şubeye yoldaki sevkiyat |
| `risk.requested` | Öteki şubeden onaylanmış, yola çıkmamış kendi talebi: miktar ve belge numaraları (`nos`) |

**Hesap**
- Şubenin eldeki stoğundan onaylı ürün talepleri düşülür; gün gün ortalama kullanım çıkarılır, günü belli siparişler (tedarikçisinin gecikmesiyle) eklenir. Mal geldiği gün kullanılabilir sayılır.
- Öneri miktarı da artık gerçek beklenen güne göre çıkar; gerekçede söylenir. `deliveryDate` takvim günü olarak kalır.
- Tamamı geri çevrilen araç teslim sayılmaz.

**Ekran:** satırda uyarı; "… firmasından al" o satırın siparişini seçilen tedarikçiye yazar (`POST /purchasing/suggestions/order` satırında `supplierId`), geri alınabilir. "Transferi hazırla" transfer formunu dolu açar; kaydetmez.

**Sınırlar:** alışkanlık yalnız kişinin gördüğü şubelerin siparişlerinden çıkar. Kullanım düz ortalamadır, haftanın günü hesaba girmez. Tedarikçi değişince miktar yeniden hesaplanmaz.
