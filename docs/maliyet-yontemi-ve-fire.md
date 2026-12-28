# Maliyet yöntemi, şube maliyeti ve fire

## Maliyet yöntemi

Satış raporundaki kâr, satış günündeki malzeme fiyatı ve bugünkü reçeteyle hesaplanır. Malzeme fiyatının nereden geleceği işletme ayarıdır (`stock_settings`, Stok › Satış düşümü):

| Ayar | Değer | Anlamı |
| --- | --- | --- |
| `cost_method` | `LAST` (varsayılan) | O güne kadarki son alış fiyatı. |
| | `AVERAGE` | Ağırlıklı ortalama. |
| `cost_by_branch` | kapalı (varsayılan) | Bütün şubelerde işletmenin fiyatı. |
| | açık | Her şube kendi alışlarıyla; hiç almadığı malzemede işletmenin fiyatıyla. |

Varsayılan ayarla raporun bütün tutarları ve metni eskisiyle aynıdır. Rapor isteği `costMethod=LAST|AVERAGE` ve `costScope=BUSINESS|BRANCH` ile ayara dokunmadan öteki yöntemi de gösterir. Satış raporu, ikram raporu ve ana sayfa fiyatı tek yerden okur: `apps/api/src/stock/daily-costs.ts`. Ay kapanışı, stok değeri ve kartın son alış fiyatı değişmez.

### Ağırlıklı ortalama

Fiyatlı alış yapılan her gün yenilenir:

`(gün başı stok × eski ortalama + günün alış tutarı) ÷ (gün başı stok + günün alış miktarı)`

- 10 kg 100 TL stok + 10 kg 200 TL alış = 150 TL/kg.
- Gün başı stok eksiyse 0 sayılır; yeni alışın fiyatı geçerli olur.
- Aynı günün satışı o günün yeni ortalamasını kullanır. İlk alıştan önceki satış ilk ortalamayı kullanır.
- İptal edilen alış kendi gününden bütünüyle düşülür. Geriye tarihli alış sonraki günleri de düzeltir.
- Ortalamaya giren hareketler: fiyatlı alış, açılış, üretim çıktısı, başka işletmeden fiyatlı transfer ve bunların iptali. Satış, sayım, zayi, tedarikçiye iade, fiyatsız giriş ve işletme içi transfer yalnız miktarı değiştirir.
- Fiyatlı girişi hiç olmayan malzeme son alış fiyatıyla hesaplanır. Rapor bunların sayısını yazar (`costInfo.fallbackIngredients`).

### Günlük toplamlar

`stock_daily_totals` şube, ürün ve gün başına miktarı, fiyatlı miktarı ve tutarı tutar. Yalnız `stock_movements` tetikleyicisi yazar; önceki sürümün hareketi de işlenir. `stock_movements.cost_given` fiyatın belgeden geldiğini söyler (boş: önceki sürüm yazdı).

`SELECT stock_daily_totals_diff()` hareketlerin toplamıyla tutmayan kayıt sayısını verir ve 0 olmalıdır. Geçiş `20270301196000` eski hareketleri doldurduktan sonra bu denetimi yapar; tutmazsa durur ve hiçbir şey değişmez.

### Birim maliyetler

`GET /stock/costs?branchId=` her reçeteye şubenin kendi son alış fiyatıyla maliyetini (`branchCost`), farkını (`branchDifference`) ve kaç malzemede şube fiyatı olduğunu (`branchPricedIngredients`, "2/3") ekler. Kişi o şubenin maliyetini göremiyorsa 403.

## Fire ve ek maliyetler

### Fire

Reçete satırında `wastePercent` (0-95, en çok 2 ondalık). Yazılan miktar nettir; stoktan brüt düşer:

`brüt = net ÷ (1 − fire)`; net 800 g ve %20 fire → 1.000 g.

Fire miktar olarak da girilir: `wasteQuantity`, satırın kendi birimiyle; `brüt = net + fire`, 800 g ve 50 g fire → 850 g. İkisi birlikte dolu gelirse 400; kayıtta en çok biri doludur, öteki 0 döner. Biri yazılınca ötekinin yerine geçer. `wasteQuantity: 0` miktarı kaldırır. Miktarla fireyi bilmeyen ekran `wastePercent: 0` yolladığında kayıtlı miktar korunur; satırın birimi değiştiyse çevrilir. Seçenek reçetesi, üretim reçetesi sürümü ve kaydetmeden deneme aynı alanı alır.

`stock_recipe_lines.quantity` neti, `base_quantity` stok birimiyle brütü tutar. Satış, seçenek, yarı mamul, üretim emri ve maliyet hep `base_quantity` okuduğu için fireyi ayrıca hesaplamaz; önceki sürüm de doğru miktarı düşer. Fire 0 iken `base_quantity` eskisiyle aynıdır.

### Ek maliyetler

`laborCost`, `packagingCost`, `otherCost`, `transferCost` (kuruş; sonuncusu malın şubeye ya da mutfağa taşınma gideri). Menüde bir porsiyon, yarı mamul ve üretimde verim miktarı içindir. Maliyete eklenir, stok hareketi yazmaz. Birim maliyet dökümünde ve dosyasında ayrı satır ve sütundur; satış raporunda maliyetin içindedir. İkram anında saklanan maliyet yalnız malzemedir.

### Kurallar

- İstekte fire ya da ek kalem hiç gönderilmezse kayıtlı değer korunur (eski ekran bunları silmez). Sıfırlamak için 0 gönderilir.
- Reçete değişikliği eski stok hareketlerine dokunmaz.
- Fire ve ek kalem değişimi maliyet geçmişine nedeniyle yazılır ("Un firesi %0 → %20"). Onaylı üretim reçetesinde her sürüm kendi fire ve kalemlerini taşır.
- Ek kalemler maliyettir: stok değerini göremeyen kişiye gönderilmez, o kişinin önerdiği sürüm bunlara dokunmaz.

### Deneme

`POST /stock/recipes/preview` reçete kaydıyla aynı içeriği alır, maliyeti ve kâr oranını döner, hiçbir şey yazmaz. Maliyet görme yetkisi yeterlidir, çünkü kayıt yapılmaz.
