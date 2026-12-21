# Kardo üstünlük turu: stok

Dal: `kardo/u-stok` · Göç: `20270301109000_stock_lots` · Sınama portu: 54409

Kardo tarafında yalnız gezinildi ve okundu. Kardo'da hiçbir kayıt değiştirilmedi. İnceleme sırasında bazı "ekle" pencereleri açıldı ve kaydedilmeden İptal ya da Esc ile kapatıldı. Yeni Sayım, İçe Aktar, dışa aktarma ve indirme, Düzenleme Modu, Stokları Sıfırla ve Stokları Eşitle hiç açılmadı. Koordinatörün sonradan getirdiği daha sıkı kural ("seçenek kartı, radyo düğmesi, anahtar, açılır liste seçeneğine tıklanmaz") bu ekip için not edildi. O kuraldan sonra Kardo'da hiçbir etkileşim yapılmadı ve alt ekip açılmadı.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Parti Geri Çağırmaları (`/stock/own-recalls`) | Partiyi geri çağırma kaydı (kaynak, gerekçe, sorumlu, durum) | Yoktu | Geri çağırma kaydı eklendi. Partinin transferle gittiği bütün depolardaki kopyalarını kapsar. Geri çağrılan parti otomatik çıkışlarda (satış, transfer, sayım) atlanır. Geri çağırmadan sonra çıkan miktar depo bazında gösterilir, o malzemeyi kullanan reçeteler listelenir. Kapatma dört gözle yapılır: açan kişi kapatamaz. Kapanışta kalan miktar zayi, iade ya da serbest bırakma olarak sonuçlanır. Denetim kaydı tutulur. (`apps/api/src/stock/stock-lots.service.ts`, `stock-lots.controller.ts`, `stock-lots.dto.ts`, `apps/web/src/pages/panel/stock/LotsPage.tsx`) | Biz |
| Stok Girişi (`/stock/stock-inputs`) | Girişte parti numarası ve son kullanma tarihi | Parti ve son kullanma tarihi yoktu | Ürün kartına "Parti ve son kullanma takibi" anahtarı eklendi. Takipli ürünün girişinde parti numarası ve son kullanma tarihi sorulur. Parti numarası boşsa giriş gününden otomatik verilir. Numara sadeleştirilir (boşluklar, Türkçe büyük harf). Aynı numaranın farklı tarihle girilmesi reddedilir. (`stock-lots.ts`, `stock-ledger.ts`, `stock-entries.service.ts`, `EntriesPage.tsx`, `ProductsPage.tsx`) | Biz |
| Stok Durumu / Stok Kartları | Parti bazında kalan miktarın ve son kullanma tarihinin görülmesi | Yalnız ürün ve depo toplamı vardı | "Partiler ve geri çağırma" ekranı eklendi: yaklaşan, geçen ve geri çağrılan partiler ile değerleri, parti hareket izi ve transferle gittiği depolar. Partiye dağılmamış miktar ayrı uyarıyla gösterilir. Genel bakışa son kullanma uyarısı eklendi. (`LotsPage.tsx`, `OverviewPage.tsx`, `apps/web/src/lib/stock-lots.ts`) | Biz |
| Atık Ürünler (`/stock/wasted-products`) | Atığın hangi partiden düştüğünün seçilebilmesi | Partisiz düşüm vardı | Zayi formunda takipli ürün için parti seçimi eklendi. Seçilmezse ilk biten ilk çıkar kuralıyla düşülür. İptal düşülen partiye geri koyar. (`stock-wastes.service.ts`, `WastesPage.tsx`, `LotSelect.tsx`) | Biz |
| Depo Transferleri (`/warehouse-transactions`) | Kardo'da onay akışı yok | Yolda / teslim al / iptal / fatura akışı zaten vardı | Transfer artık partileri taşıyor: hedef depoda aynı numara ve son kullanma tarihiyle alt parti açılır. Birim farkında oransal paylaşılır. (`stock-transfers.service.ts`, `stock-lots.ts`) | Biz |
| Depolar (`/warehouses`) | Belirgin üstünlük yok | Satış deposu, şube bağlantısı ve arşiv zaten vardı | Değişiklik yok | Biz |
| Stok Birimleri (`/stock/stock-units`) | Belirgin üstünlük yok | Birim ailesi ve oranla çevrim zaten vardı | Değişiklik yok | Biz |
| Stoklu Ürün Kategorileri | Belirgin üstünlük yok | Kategori ve sıralama zaten vardı | Değişiklik yok | Biz |
| Stoklu Ürünler (`/stock/stock-items`) | Belirgin üstünlük yok (parti takibi dışında) | Barkod, marka, kritik/azami seviye, içe/dışa aktarma zaten vardı | Parti takibi anahtarı eklendi (yukarıda) | Biz |
| Stok Kartları (`/stock/stock-cards`) | Ürün bazında zamana göre tüketim grafiği | Ürün ayrıntısında hareketler, reçetelerde kullanım ve satış bilgileri var; zaman grafiği yok | Yapılmadı (aşağıda) | Kardo (yalnız grafikte) |
| Stok Tüketimi / Stok Tüketim Raporu (`/reports/stock-usages`, `/reports/stock-consumptions`) | Satış maliyeti ve fire maliyetinin ayrı gösterilmesi | Raporumuzda "Reçeteden", "Zayi", "Sayım farkı" ve "Sapma" zaten ayrı kartlarda | Değişiklik yok | Biz |

Kapanan madde: 5 (parti geri çağırma, girişte parti ve son kullanma, parti bazında stok görünümü ve son kullanma uyarısı, zayide parti seçimi, transferde parti taşıma). Açık kalan: 3 (aşağıda).

## Yapılmayanlar

- **Satış ekranında geri çağrılan partinin satışını engellemek.** Nedeni: satış ekranı (POS) modüllerine dokunmak gerekiyor. O modüller başka ekiplerin alanında. Yerine şu yapıldı: geri çağrılan parti otomatik düşümlerin hiçbirinde kullanılmaz, geri çağırma ekranı malzemeyi kullanan reçeteleri ve geri çağırmadan sonra çıkan miktarı gösterir.
- **Ürün bazında zamana göre tüketim grafiği (stok kartı).** Nedeni: süre bu turda parti ve geri çağırma işine ayrıldı. Tüketim raporumuzda dönem ve hareket türü kırılımı zaten var; grafik ayrı bir iş olarak kalıyor.
- **Tedarikçiden gelen geri çağırma bildirimlerinin otomatik alınması.** Nedeni: dış hesap ve tedarikçi bağlantısı gerekir. Geri çağırma kaydında kaynak olarak "Tedarikçi bildirimi" ve "Resmî kurum" seçilebiliyor; kayıt elle açılıyor.
- Kardo'nun yardımcı ve rehber öğeleri, ekip kuralı gereği "kabuk" ekibinin alanında olduğu için ele alınmadı.

## Sınama

Komutlar `~/Projects/isletmekontrol-wt/agir.sh` ile, Node 22, `TZ=UTC`, `PG_PORT=54409` ile çalıştırıldı.

| Komut | Sonuç |
|---|---|
| `npm run test:local -w apps/api -- --selectProjects db --runTestsByPath test/stock-lots.e2e-spec.ts test/rls-coverage.e2e-spec.ts test/rls.e2e-spec.ts` | 18 test geçti |
| `npm run test:local -w apps/api -- --selectProjects db --runTestsByPath test/stock.e2e-spec.ts test/stock-recipes.e2e-spec.ts test/rls-coverage.e2e-spec.ts` | 69 test geçti. Hesap ayrımı kapsam testi yeni üç modelin hesap süzgecine kaydını istedi; `apps/api/src/db/tenant-filter.ts` dosyasına eklendi ve yukarıdaki koşuda geçti |
| `npx jest --selectProjects unit --runTestsByPath src/stock/stock-lots.spec.ts` (apps/api) | 3 test geçti |
| `npx vitest run src/pages/panel/stock/` (apps/web) | 5 dosya, 54 test geçti |
| `npx tsc --noEmit -p tsconfig.json` (apps/api) | Hatasız |
| `npx tsc --noEmit -p tsconfig.json` (apps/web) | Hatasız |

Parti e2e testi şunları kapsıyor: girişte partiye yazma, numaranın sadeleşmesi ve farklı tarihin reddedilmesi; otomatik parti numarası ve takip açılmadan önceki partisiz miktar; ilk biten ilk çıkar düşümü, seçilen partiden düşüm, iptalin partiye geri koyması, başka depodaki partinin reddi; transferle parti taşıma; geri çağırmanın bütün kopyaları kapsaması, otomatik çıkışta atlanması, dört göz kuralı, başka hesabın 404 alması, zayi ile kapanış ve ikinci kapanışın reddi; hesaplar arası ayrım.

## Bizde zaten daha iyi olanlar

- Depo transferinde yolda / teslim al / iptal akışı, transfer faturası ve iskonto. Kardo'da onay akışı yok.
- Zayi gerekçelerinin sabit listeden seçilmesi. Kardo serbest metin kullanıyor; bizdeki liste raporlanabilir.
- Envanter sayımında kör sayım, kontrol, hata oranı ve onay adımı.
- Tüketim raporunda reçeteye göre beklenen ile gerçek tüketimin karşılaştırılması, sapma oranı ve hareket türüne göre kırılım.
- Ürün kartında reçetelerde kullanım ve satış bilgisi; kritik seviye bildirimleri; Excel ile içe ve dışa aktarma.
- Birim ailesi ve oranla otomatik birim çevrimi; girişte son alışa göre fiyat farkı uyarısı; barkod okuyucuyla satır ekleme.
- Stok hareketleri yalnız eklenir, düzeltme ters kayıtla yapılır. Bütün stok tabloları satır düzeyi güvenlikle hesap bazında ayrılır.

## Çakışma riski olan ortak dosyalar

Yalnız ekleme yapıldı, sıra değiştirilmedi.

- `apps/api/prisma/schema.prisma`: Account, StockWarehouse ve StockProduct modellerine ilişki satırları; StockProduct'a `trackLots`; dosya sonuna üç yeni model.
- `apps/api/scripts/apply-app-role.js`: `stock_lot_allocations` için UPDATE/DELETE/TRUNCATE geri alma satırı.
- `apps/api/src/audit/audit.ts`: iki denetim eylemi.
- `apps/api/src/db/tenant-filter.ts`: üç model kaydı.
- `apps/web/src/routes.tsx`: bir tembel yükleme ve bir rota satırı.
- `apps/web/src/pages/panel/PanelLayout.tsx`: Stok grubuna bir menü satırı ve bir simge içe aktarımı.
- `apps/api/src/stock/stock-ledger.ts`: takipli ürünlerde hareket sonrası parti dağılımı çağrısı. Takipsiz ürünlerde davranış değişmedi; mevcut stok ve reçete testleri geçti.
