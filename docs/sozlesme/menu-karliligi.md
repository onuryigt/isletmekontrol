# Menü kârlılığı raporu: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Rapor, rapor listesinde (`GET /sales-reports`) `menu-engineering` adıyla gelir; ortak rapor sayfası çizebilir. İstenen ek görünüm: dört bölmeli tablo (yatayda satış, dikeyde adet başına kâr).

- `GET /sales-reports/menu-engineering?businessId&from&to&categories&group&channel`, dosya: `/export?format=csv|xlsx|pdf`.
- Satır: `label, category, kind, advice, sold, categoryShare, netPrice, unitCost, unitProfit, categoryProfit, profit, revenue`. Renk ve bölme için `_kind`: `STAR | VOLUME | HIDDEN | WEAK | NO_COST | FEW`. `_link` ürünün günlük satışını, `_recipe` eksik reçeteyi açar.
- Ürün kendi kategorisiyle kıyaslanır. Eşit payın en az %70'i satılan ürün çok satan; adet başına kârı kategorinin adetle ağırlıklı ortalamasına ulaşan ürün çok kazandırandır.
- Yalnız menü ürünleri girer: ücretli seçenek, teslimat ücreti ve menüde olmayan ürün satışı alınmaz. Aynı adlı iki ayrı ürün ayrı satırdır.
- `NO_COST`: reçetesi, malzeme fiyatı ya da KDV oranı eksik. `FEW`: kategoride üçten az ürün.
- `costInfo.state` `OK` değilse kâr alanları boştur; `costInfo.text` gösterilir.
