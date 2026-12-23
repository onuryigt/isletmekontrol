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
