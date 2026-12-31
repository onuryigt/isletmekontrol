# Alış fiyatının kâra etkisi (kaydetmeden önce)

`POST /stock/costs/price-effect` · `STOCK_VIEW` ya da `STOCK_MANAGE` (zamdan etkilenenler ile aynı) · yalnız okur, göç yok.

Mal kabulde ve sipariş tesliminde yazılan fiyatların menü ürünlerinin kârını nasıl değiştireceği. Tutarlar kuruştur.

**İstek:** `businessId`, `entryDate` (yoksa bugün), `supplierId` ya da `supplierName`, `lines[]: { productId, unitId, unitPrice }`. `unitPrice` satırın birimi başınadır, en çok 6 ondalık. Fiyatsız satır gönderilmez.

**Hesap:** bugünkü reçete iki kez hesaplanır, karttaki son alış fiyatıyla ve yazılan fiyatla. Aynı ürün iki satırdaysa kayıtta olduğu gibi sondaki geçer. Yarı mamulün içindeki malzeme de sayılır.

| Alan | Anlamı |
|---|---|
| `materials[]` | Fiyatı son alıştan farklı malzemeler; `before`, `after` stok birimi başına |
| `materials[].older` | Kartta daha yeni tarihli alış var. Giriş son alış fiyatını değiştirmez, etkisi hesaba katılmaz |
| `materials[].agreed` | Bu tedarikçinin fiyat listesindeki daha düşük fiyat (yalnız fiyat arttıysa) |
| `materials[].cheaper` | Fiyat listesinde yazılandan ucuza veren başka tedarikçinin en düşük fiyatı (yalnız fiyat arttıysa) |
| `items[]` | Kârı değişen en çok 20 ürün: önce zararına düşenler, sonra aylık etkisi büyük olanlar |
| `items[].diff`, `sold`, `monthly` | Bir adette kâr farkı (eksi azalma), son 30 günde satılan adet, ikisinin çarpımı |
| `items[].loss` | Ürün bu fiyatla zararına satılır, önceden satılmıyordu |
| `count`, `monthly`, `losing` | Gösterilmeyenler dahil bütün ürünler |
| `first[]` | Kayıtlı alış fiyatı olmayan malzemelerin adı; kıyaslanacak fiyat yoktur, "aynı" denmez |
| `unknown` | Maliyeti, fiyatı ya da KDV oranı eksik olduğu için hesaplanamayan ürün |

**Ekran:** mal kabulde fiyat son alıştan farklıysa, sipariş tesliminde fiyat görünüyorsa "Bu fiyatlar kârı nasıl değiştirir?" düğmesi çıkar. Sunucu fiyat sapmasını sorduğunda (409 `PRICE_DEVIATION`) etki aynı yerde kendiliğinden açılır. Yetki yoksa (403) hiçbir şey çizilmez; kaydetmeyi engellemez.

**Sınırlar:** aylık tutar tahmindir, son 30 günün satışının süreceğini varsayar. İşletmenin son alış fiyatıyla hesaplanır; ortalama maliyet yöntemi ve şubeye özel maliyet ayrıca hesaplanmaz. Seçenekli üründe varsayılan seçenek alınır.
