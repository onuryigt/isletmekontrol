# Zamdan etkilenen ürünler

`GET /stock/costs/price-rises?businessId=…&days=30&roundTo=100` · `STOCK_VIEW` ya da `STOCK_MANAGE` · yalnız okur, göç yok.

Alış fiyatı arttığı için kârı düşen menü ürünleri, buna yol açan malzeme, aylık tahmini kayıp ve bu kaybı kapatan fiyat. Tutarlar kuruştur.

**Hesap:** bugünkü reçete iki kez hesaplanır, malzemenin dönem başındaki alış fiyatıyla ve bugünkü fiyatıyla. Reçete değişikliği bu yüzden karışmaz. Malzeme dönem içinde ilk kez alındıysa ilk alış fiyatı esas alınır. Yarı mamulün içindeki zam menü ürününe yansır.

| Alan | Anlamı |
|---|---|
| `days` | 7, 30, 90 ya da 180. Varsayılan 30 |
| `roundTo` | Önerilen fiyat bu kuruşun katına yukarı yuvarlanır. Varsayılan 100 |
| `items[]` | Adet başına kârı düşen ürünler, kaybı büyük olan önce |
| `items[].priceNow` | Kasadaki merkez fiyatı; ürün menüde değilse reçetedeki, o da yoksa son satışın fiyatı |
| `items[].priceBefore` | Dönem başındaki fiyat (`sale_price_changes`). Şubenin kendi fiyatının konması ya da kaldırılması (`external_id` içinde `:sube:`) ve adisyonda elle değişen fiyat okunmaz. Fiyat indirildiyse bugünkü fiyata eşittir: indirimin payı zamma yazılmaz |
| `items[].drop`, `sold`, `loss` | Bir adette azalan kâr (KDV hariç), son 30 günde satılan adet, ikisinin çarpımı |
| `items[].causes[]` | En çok 3 malzeme; `effect`: bir adedin maliyetine etkisi |
| `items[].suggestedPrice` | Kaybı kapatan KDV dahil fiyat: bir adetten dönem başındaki kadar lira kazandırır. Taslağa bu yazılır |
| `items[].marginPrice` | Marj yüzdesini de geri getiren fiyat (eski fiyat, maliyetin arttığı oranda). Yalnız bilgi; eskiden de kâr yoksa `null` |
| `items[].draftPrice` | Açık fiyat taslağında bu ürüne yazılmış merkez fiyatı, yoksa ve `canDraft` değilse `null`. Ekranda satır seçili gelmez |
| `items[].branchPrices` | Ayrı fiyatı olan şube sayısı; taslak yalnız merkez fiyatını değiştirir |
| `covered` | Maliyeti artan ama satış fiyatı bunu karşılayan ürün sayısı |
| `unknown` | Maliyeti ya da fiyatı eksik olduğu için hesaplanamayan ürün sayısı (KDV oranı bilinmeyen de burada) |
| `materials[]` | Zam gelen malzemeler ve kaç ürünü etkilediği |
| `canDraft` | Kişi fiyat versiyonu taslağına yazabilir mi (`POS_MANAGE`) |

**Fiyat değişikliği:** ekran, seçilenleri var olan uçlarla açık fiyat versiyonu taslağına yazar (`POST /pos/price-versions`, `PUT …/items`). Taslak yayınlanana kadar kasadaki fiyat değişmez.

**Ana sayfa:** `COST_RISE` satırı (`detail=true`). Son 7 günde zam gelip satılan bir ürünün kârı düştüyse çıkar; fiyat düzeltilince ya da hafta dolunca düşer. `data: { count, loss, material, productName, businessId, businessName }`.

**Sınırlar:** kayıp bir tahmindir, geçmiş satışın aynen süreceğini varsayar. Seçenekli üründe varsayılan seçenek hesaplanır. Şubenin kendi alış fiyatı ayrıca hesaplanmaz.
