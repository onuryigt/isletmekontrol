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

## İkinci geçiş (yapılmayanların kapatılması)

1. **İade tutanağı web düğmesi:** transfer ayrıntısında farklı teslimde "İade tutanağı (PDF)" düğmesi (indirir).
2. **Son kullanma için zamanlanmış iş:** `LotExpiryScheduler` (`LOT_EXPIRY_SYNC_INTERVAL_MINUTES`, önerilen 30; verilmezse kapalı; birden çok sunucuda yalnız birinde açılmalı). Var olan zamanlayıcı düzeniyle (setInterval + SECURITY DEFINER aday hesap fonksiyonu `stock_lot_expiry_account_ids()`) çalışır. "Bugün" artık **şubenin, yoksa işletmenin saat dilimine** göre hesaplanır (UTC değil); depo başına gruplanır.
3. **Çoklu seçimde satır satır kısmi sevk:** sevk diyaloğunda "Satır satır miktar gir" seçilince seçili taleplerin satırları yüklenir, her satıra miktar girilir.
4. **Satış düşümünün tetiklediği eşitleme için veritabanı testi:** `test/stock-lot-sync.e2e-spec.ts` (kasadan satış → düşüm → parti engeli).
5. **Seçenek kapama riski doğrulandı ve daraltıldı:** işaret şube geneli seçenek başınadır (ürün başına değil). Aynı satış anahtarlı seçenek başka bir menü reçetesinde engelsiz malzemeyle tanımlıysa önceki kod onu da yanlışlıkla kapatıyordu (o üründe hâlâ satılabilir). Artık yalnız **bütün reçete tanımları engelliyse** kapanır; malzeme ortaksa (hepsi aynı engelli malzeme) kapanır. Testi var.
6. **Faturalı transferde fark faturası taslağı:** `POST /stock/transfers/:id/difference-invoice` teslim alan şubede açılır; eksik + hasarlı miktar için iki taraflı **taslak iade faturası** (hedefte alış iadesi, kaynakta satış iadesi; KDV ve iskonto transferden) oluşturur, kendiliğinden onaylanmaz. Kalemler stok kartına bağlanmaz (stok teslimde düzeldi; onay ikinci stok hareketi yazmaz). Teslim farkı tutanağı PDF'i iki taslağa belge olarak eklenir. Transfer başına iptal edilmemiş bir taslak çifti; ikincisi 409 `DIFFERENCE_DRAFT_EXISTS`. Web: transfer ayrıntısında "Fark faturası taslağı" düğmesi ve taslak listesi. Fazla gelen kalem faturaya yansıtılmaz (yalnız tutanakta).

Yeni göç: `20270301141100_s_stok_lot_expiry` (aday hesap fonksiyonu; `ledger_invoices.difference_of_transfer_id`).

## Geriye dönük uyumsuz

- **Dış API `/v1/stock/levels` → `criticalLevel`:** önceden ürün kartının kritik seviyesiydi; artık şubenin **etkin** eşiğidir (şube ezmesi varsa o, yoksa kart). Kart eşiği `cardCriticalLevel`, kaynağı `criticalLevelSource` (`BRANCH` | `CARD`) alanında. Kart eşiğini bekleyen entegrasyon `cardCriticalLevel`'a geçmeli.

## Açık kalan / yapılmayanlar

- Fark faturası taslağının onayı ve e-belgeye dönüşmesi olağan fatura akışındadır; gerçek e-fatura gönderimi kodla kapanmaz (dış hesap).
- Zamanlayıcı ortam değişkeniyle açılır; canlıda açılması dağıtım işi.

## Testler

İkinci geçiş (ortak dal birleştirildikten sonra):
- Tip denetimi: API temiz, web temiz.
- API birim: 237 dosya, **2272/2272**.
- Veritabanı (PG 54452): 16 dosya, 192 test. İlk koşuda `pos-quick-sale` 8 testi "Unable to start a transaction in the given time" zaman aşımıyla düştü; bu koşu birim testleriyle eşzamanlıydı, makine yükü altındaydı. Ayrıca koşunca `pos-quick-sale` ve yeni `stock-lot-sync` birlikte **11/11** geçti. Kalan 14 dosya **181/181** geçti; içlerinde `rls-coverage`, `stock-shipping` (fark faturası taslağı dahil 21 test) ve `stock-lots2` var.
- Yeni veritabanı testleri:
  - `stock-lot-sync`: satış düşümünün tetiklediği engel, saat dilimine göre son kullanma ve zamanlayıcı, ortak satış anahtarlı seçenek.
  - `stock-shipping`: fark faturası taslağı.
- Web vitest: `src/pages/panel/stock`, `src/pages/panel/purchasing`, `rehber.test.tsx` ve `design.test.tsx` birlikte 13 dosya, **120/120**.

İlk geçiş: API birim 2237/2237, veritabanı 180/180, web 278/279 (rehber, o zaman ortak dalda düşüyordu).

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
