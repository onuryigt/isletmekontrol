# Ürün maliyeti neden değişti

`GET /stock/costs/:id/why?days=90` · `STOCK_VIEW` ya da `STOCK_MANAGE` · yalnız okur, göç yok. Birim maliyetler sayfasında menü ürününün ayrıntısındaki "Neden değişti?" düğmesi açar. Tutarlar kuruştur, malzeme fiyatları stok birimi başınadır.

`days`: 30, 90, 180 ya da 365; varsayılan 90.

| Alan | Anlamı |
|---|---|
| `status` | `OK`; `INCOMPLETE`: bugünkü maliyette alış fiyatı olmayan malzeme var (`missing`); `NO_HISTORY`: maliyeti tam olan eski kayıt yok |
| `from`, `short` | Kıyasın günü. Geçmiş istenen günden sonra başlıyorsa ilk tam kaydın günü ve `short: true` |
| `before`, `now`, `change` | O günün sonundaki kayıtlı maliyet (`stock_recipe_costs`), bugün hesaplanan maliyet ve farkı |
| `ingredients[]` | Fiyatı değişen malzeme: `before`, `after` birim fiyat; `effect` bir adedin maliyetine etkisi. Etkisi büyük olan önce |
| `recipe` | Fiyatlarla açıklanmayan pay |
| `recipeChanges[]` | Dönemde reçetenin neresinin değiştiği, en çok 5, yeniden eskiye |

**Hesap:** bugünkü reçete önce bütün malzemelerin eski fiyatıyla hesaplanır, sonra malzemeler sırayla bugünkü fiyata çevrilir; her adımdaki fark o malzemenin payıdır. Eski fiyatlı bugünkü reçete ile eski kayıt arasındaki fark `recipe` olur. `ingredients[].effect` toplamı + `recipe` = `change`. Yarı mamulün içindeki malzeme kendi adıyla yazılır.

Eski gündeki malzeme fiyatı stok değerinin nedeniyle aynı kuraldan gelir (`cost-on-day.ts`, `costsAt`): üretimden ve parçalamadan gelen malzemede o günkü üretim fiyatı.

**Sınırlar**
- Üretim ve parçalama da ürünün maliyet geçmişine kayıt yazar. Daha önce yazılmamış olanlar, kıyas gününden önceyse eski tutara (`before`) eklenir; bu yüzden `before` geçmişteki son kayıttan farklı olabilir.
- Reçete dönemde değişmediği hâlde `recipe` sıfır olmayabilir: geriye tarihli alış, sonradan iptal edilen kayıt, ek maliyet kalemi ya da yarı mamul reçetesinin değişmesi. Ekran o zaman "Reçete değişikliği" değil "Öteki" yazar.
- Seçenekli üründe varsayılan seçenek hesaplanır. Şubenin kendi alış fiyatı ayrıca hesaplanmaz. Yarı mamul kartında düğme yoktur.
