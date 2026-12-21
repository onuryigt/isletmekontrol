# s-stok raporu (son tur)

Dal: `kardo/s-stok` (taban `origin/kardo/ustunluk` 24ceb4bc; ortak dalın `2215d55e` düzeltmesi birleştirildi).
Göç: `20270301141000_s_stok` (tek göç; aralık 141000–141999).

## Kapanan maddeler (9/9)

1. **Seçenek kapanır.** Parti engeli artık seçenek reçetelerine de bakar (`StockRecipeOption.saleKey` ↔ `PosOption.saleKey`). Seçeneğin malzemesinde kullanılabilir stok kalmayınca satış ekranında o seçenek "Parti engeli" işaretiyle kapanır, stok gelince kalkar. Seçenek işareti şubede yalnız seçenek etkilendiğinde de konur; test bu hatayı yakaladı ve düzeltildi. `stock-lot-blocks.ts`.
2. **Terminale anında gider.** Stok girişi ve giriş iptali parti engelini eşitler. İşaret değişen şubelere işlem kaydedilince `menu` olayı gider (`onCommit` + `PosEventsService`). Karantina ve geri çağırma yolu zaten olay gönderiyordu.
3. **Dış API kritik seviye.** `/v1/stock/levels` artık `criticalLevel` alanında şubenin etkin eşiğini verir; yanında `criticalLevelSource` (BRANCH|CARD), `cardCriticalLevel` ve `maxLevel` gelir. Not: bu alanın anlamı değişti (önceden kart eşiğiydi). Kart eşiği `cardCriticalLevel` alanında duruyor.
4. **Toplu düzenlemede alış birimi.** Seviye satırları `purchaseUnit` verir: son etkin girişin birimi, stok biriminden farklı ve aynı ailedense. Düzenleme alanında birim seçilir, stok birimine çevrilir ve altında karşılığı yazar. `bulk-adjust` satırı isteğe bağlı `unitId` alır; arşivli ya da farklı aile birimi 400 döner.
5. **Eşleme kaldırma ve mükerrer stok.** Teslimle stoğa girmiş siparişten eşleme kaldırılırken önce 409 `UNMATCH_STOCK_WARNING` döner. Onaylayan iki şeyden birini seçer:
   - **KEEP** (varsayılan): fatura için `purchase_invoice_stock_guards` kaydı açılır. Fatura geri alınıp yeniden onaylansa da mal ikinci kez girmez; giriş sonucu bunu açıkça yazar.
   - **RELEASE**: "fatura bu siparişin değil" demektir. Fatura onaylanınca stoğa girer.

   Yeniden eşleme korumayı siler. Web tarafında uyarı diyaloğu ve seçim kutusu var.
6. **Stok girişi izni olana sekme.** Satın almada `can.receive` olana yeni "Teslim alınacaklar" sekmesi açılır. Sekmede beklenen güne göre sıralı açık siparişler, gecikti/bugün etiketi, "Teslim al" düğmesi ve tedarikçi teslim günleri/iletişim tablosu bulunur. Fiyat gösterilmez. Menüye satır eklenmedi; yeni sayfa da yok, mevcut sayfada sekme.
7. **Sevkiyat.**
   - Kısmi sevk: `ship` isteği isteğe bağlı `lines[{lineId, quantity}]` alır. Kalanı olan talep "Kısmen sevk edildi" (`PARTIAL`) olur ve yeniden sevk edilir. Her sevk `stock_product_request_shipments` tablosuna yazılır, satırlarda `shipped_quantity` tutulur. Bir sevkin transferi iptal edilirse yalnız o sevk geri açılır; tüm transferler teslim alınınca talep "Teslim alındı" olur. Bekleyen talepler raporu yalnız kalanı sayar.
   - Bildirim: onay, ret ve sevk talebi açan kişiye ve talep eden şubede talep izni olanlara gider; işlemi yapan hariç tutulur. Türler `STOCK_REQUEST_APPROVED`, `_REJECTED` ve `_SHIPPED`.
   - Bekleyen talepten sipariş: `POST /purchasing/orders/from-stock-requests` uç noktası tedarikçi başına taslak sipariş açar (kaynak "Talepten", notunda talep numaraları). Talep eksiği satırına `lastSupplierId` eklendi (son tedarikçili giriş). Web'de "Bekleyen talepler" sekmesinde "Eksikten satın alma siparişi" diyaloğu var; yalnız `can.manage` olana görünür.
8. **Satış düşümü parti engelini tetikler (denetim2-b C10).** `syncSales` stoğu değişen ürünlerde engelli partisi olan şubeleri bulur ve eşitler. İşaret değişirse olay gönderir. Son kullanma tarihi geçen parti de engel sayılır (karantina ve geri çağırmanın yanında).
9. **Teslim farkından iade belgesi (denetim2-b D1, kısmen).** `GET /stock/transfers/:id/difference-note`, teslim alınmış ve farklı transfer için "Teslim farkı iade tutanağı" PDF'i üretir. Tutanakta eksik, hasarlı (iade) ve fazla satırlar, neden, kayıp değeri ve imza alanları bulunur. Farksız ya da teslim alınmamış transferde 409 döner.

## Açık kalan / yapılmayanlar

- **Faturalı transferde otomatik fark faturası (D1'in ikinci yarısı) yapılmadı.** Tutanak dayanak belge olarak çıkıyor; fark faturası kendiliğinden kesilmiyor. Nedeni: fatura ve muhasebe akışına (KDV, onay, cari) dokunmak bu turun kapsamını ve çakışma riskini aşıyor. Belgenin alt notunda bu açıkça yazıyor.
- **İade tutanağı web'den düğmeyle açılmıyor**, yalnız uç nokta var. Transfer detay ekranı başka ekiplerle çakışma riski taşıdığı için dokunulmadı.
- **Son kullanma engeli gece kendiliğinden düşmüyor.** Yalnız bir eşitleme olduğunda (giriş, iptal, satış düşümü, karantina) değerlendirilir; gün UTC'ye göre hesaplanır. Gece işi eklenmedi.
- **Kısmi sevk web'de yalnız tek talep detayından satır satır yapılıyor.** Çoklu seçimle sevkte kalanın tamamı gider.
- **Satış düşümünün tetiklediği eşitlemenin veritabanı testi yok.** Kod yolu tip denetiminden geçti. Kasadan satış senkronu kurmak gerektiği için e2e yazılmadı; son kullanma ve seçenek engeli girişten sınandı.

## Testler

- API tip denetimi: temiz.
- Web tip denetimi: temiz.
- API birim: 232 dosya, **2237/2237**.
- Veritabanı (PG 54452), birleştirmeden sonra: 14 dosya, **180/180**. Dosyalar: stock-shipping, stock-lots2, stock-levels2, purchasing, api-access, stock-lots, stock, stock-recipes, pos-stock-out, pos-stock-out-panel, stock-timeline, rls-coverage, rls, notifications. rls-coverage yeni iki tabloyla geçiyor.
- Yeni veritabanı testleri:
  - stock-shipping'e 5 test: kısmi sevk, kısmi sevk iptali, ret bildirimi, eksikten sipariş, iade tutanağı.
  - stock-lots2: seçenek ve son kullanma engeli.
  - stock-levels2: alış birimiyle toplu düzeltme.
  - purchasing: eşleme kaldırma uyarısı ve KEEP/RELEASE.
  - api-access: şube eşiği.
- Web vitest (`src/pages/panel/stock`, `src/pages/panel/purchasing`, `src/lib`): 30 dosya, **278/279**. Düşen tek test `rehber.test.tsx`'teki tur listesi testi; eksik tur `/panel/bildirimler` ve ödeme raporu sekmeleri için. Bu dal o sayfalara dokunmadı; ortak dalda bilinen hata.

## Riskler ve çakışma beklenen dosyalar

- **Çakışma beklenen dosyalar:**
  - `apps/api/prisma/schema.prisma`
  - `apps/api/src/db/tenant-filter.ts`
  - `apps/api/src/purchasing/purchasing.service.ts`, `purchasing.dto.ts`, `purchasing.controller.ts`, `purchasing-insights.service.ts`
  - `apps/api/src/stock/stock-sales.service.ts`, `stock-transfers.service.ts`, `stock-requests.service.ts`, `stock-entries.service.ts`, `stock-lot-blocks.ts`, `stock-shipping.controller.ts`
  - `apps/api/src/api-access/v1.service.ts`
  - `apps/web/src/pages/panel/stock/LevelsPage.tsx`, `ProductRequestsPage.tsx`
  - `apps/web/src/pages/panel/purchasing/PurchasingPage.tsx`, `OrderDetail.tsx`, `purchasing.test.tsx`
  - `apps/web/src/lib/stockRequests.ts`, `purchasing.ts`
- **Dış API sözleşmesi:** `criticalLevel` anlamı değişti. Dış entegrasyon kart eşiğini bekliyorsa `cardCriticalLevel` alanına geçmeli.
- **Talep durum kısıtı:** göç talep durum kısıtını yeniden kurar (`PARTIAL` eklendi). Var olan SHIPPED talepler için `shipped_quantity` ve birer sevk kaydı geri doldurulur. Başka bir dal aynı kısıtı değiştirirse birleştirmede elle bakılmalı.
- **Seçenek kapama kapsamı:** saleKey ile bütün işletmede geçerli. Aynı saleKey'li seçenek her menü ürününde kapanır, yalnız o reçetenin ürününde değil.
- **Bildirim ek yükü:** onay, ret ve sevk işlemi aynı işlem içinde bildirim yazar.
