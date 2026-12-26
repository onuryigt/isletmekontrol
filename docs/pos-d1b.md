# POS-D1b · Satış kataloğu

## Uygulama planı

1. A·P-54, A·P-58 (D1-5) — Ürün ve kategori kopyalarını fiyatlar, seçenekler ve tekil barkodlar açısından doğrula.
2. A·P-57, A·P-58 (D1-6) — Adresli kategori ve ürün ayrıntısını, reçete kartını, 30 günlük satışı ve şube sınırını denetle.
3. A·P-54, A·P-56 (D1-7) — Sıralama, arama, satır işlemleri, arşiv adresi ve geri almayı ana dalın dar tablo düzeniyle birleştir.
4. A·P-129 (D1-9, §7.1) — Kişi kartında, davette ve Hesabım'da PIN yetkisini ve gizliliğini denetle.
5. A·P-54F (D1b-1) — Kategori tipi, ciro dışı satış, görsel ve dilleri birlikte doğrula.
6. A·P-55 (D1b-2) — Ön izlemeden düzenleme, taşıma, sıralama ve görünüm tercihini sına.
7. A·P-60, A·P-61 (D1b-3) — Toplu ve Excel fiyatlarını, ileri tarihli değişiklikleri ve geri almayı sına.
8. A·P-54F, A·P-58F (D1b-4) — Etiketin KP-75'te kaldığını doğrula. Açık fiyat ve POS-7 paket fiyatını ürünle birlikte ele al.
9. A·S-15 (D1b-5) — Hollandacayı katalog içerik dillerinde doğrula.

## Devralma ve birleştirme

`git log origin/main..HEAD` dokuz kayıt gösterdi. `git diff origin/main...HEAD --stat` ile devralınan fark 52 dosya, 3.797 ekleme ve 299 silmeydi. Kopyalama, kategori tipi ve görseli, satış özeti, ön izleme, geri alma, kartlar, PIN ve Hollandaca bu kayıtlarda başlamıştı. Aşağıdaki tablo devralınan kod ile bu çalışmadaki düzeltmelerin birlikte ulaştığı durumu gösterir.

- `catalog.service.ts` terminal paketindeki çevirileri, kategori tipini ve görseli birlikte döndürür. `pos.parts.ts` ana dalın tüm kayıtlarına katalog denetleyicisini ve servisini ekler.
- `pos-catalog-extras.e2e-spec.ts` zaman damgasını UTC olarak yazar. Yanıtın tamamını denetlerken `batchId` alanını da bekler.
- `BulkPriceTab.tsx`, `PosCatalogPage.tsx` ve `posPanel.test.tsx` içinde erişilebilir başlıklar, sabit işlem alanı, dar görünüm, sıra okları ve ok testi korundu. Sürükleme, klavye ve satır menüleri bunlarla birlikte çalışır.
- Plan ve çizelge otomatik birleşmişti. KP-13, etiket için yalnız KP-75'e gönderir. Çizelgedeki oylar korundu. E2e kanıtları yazılmış senaryolardır, yerelde çalıştırılmadı.
- Göçler `20270301000820_pos_d1b_katalog` ve `20270301000821_pos_d1b_davet_pin`. İkisi de devir tablosunda. Yeni bant açılmadı. `PosPriceBatch` için hesap filtresi, bileşik işletme bağı ve satır güvenliği var.

## Kapsam ve Kardo karşılaştırması

| Çizelge | Eksik görünen iş ve sonuç | Kanıt ve görünür fazlamız |
| --- | --- | --- |
| A·P-54, A·P-58 · D1-5 | Ürün ve kategori kopyası. Kopyaya yeni ad ve ürün anahtarı verilir. Seçenek koşulları, menü bölümleri, açık fiyat, şube, kanal ve bekleyen fiyatlar korunur. | `pos-catalog-d1b.e2e-spec.ts`, `posCatalogD1b.test.tsx`. Kategori ürünleri isteğe bağlı kopyalanır. Kod ve barkod tekrarlanmaz. |
| A·P-57, A·P-58 · D1-6 | Kategori ve ürünün kendi adresi, doğrudan açılan kartlar, reçete satırları, birim maliyete geçiş ve hazır ürünü stok kartına bağlama. | `PosItemDetailPage.tsx`, `posCatalogD1b.test.tsx`, `catalog-d1b.spec.ts`. İşletme adresle taşınır. Yetkili şubelerde 30 günün adet, satış payı ve günlük grafiği vardır. Arama payın paydasını değiştirmez. |
| A·P-54, A·P-56 · D1-7 | Üst ve alt kategori sıralama, kategori ve barkod araması, tek dokunuşla durum değişimi, işlem menüsü, adresli arşiv. | `posPanel.test.tsx`, `posCatalogExtras.test.tsx`, `posCatalogD1b.test.tsx`. İki dakikalık rehber, oluşturma bildirimi ve beş saniyelik geri alma. |
| A·P-129 · D1-9, §7.1 | Kişi kartında PIN yönetimi, davette isteğe bağlı atama, panel ve personel web profilinden değiştirme. | `personPosPin.test.tsx`, `posPinExtras.test.tsx`, `pos-catalog-d1b.e2e-spec.ts`. Kilit ve son kullanım yalnız yetkilide görünür. Davet kabulünde veya iptalinde davetteki özet silinir. |
| A·P-54F · D1b-1 | Ana, ekstra, ciro dışı kategori ve kategori fotoğrafı. Ciro dışı tutar satış özetinde ayrılır. | `catalog-d1b.spec.ts`, `pos-catalog-d1b.e2e-spec.ts`, `posCatalogD1b.test.tsx`. Üst kategori, menü bileşeni ve seçenekler dahil. Fiş ve vergi tutarları korunur. |
| A·P-55 · D1b-2 | Şube ön izlemesinden kategori ve ürün işlemleri, taşıma, klavyeyle ve sürükleyerek sıralama. | `posCatalogD1b.test.tsx`, `posCatalogExtras.test.tsx`. Görünüm ve düzenleme tercihi hesap ve kullanıcıya özeldir. Doğrudan kategori ve arşiv bağlantısı önceliklidir. |
| A·P-60, A·P-61 · D1b-3 | Kategori sayacı, menü rozeti, diğer taslakları koruyan satır kaydı, Excel dosyasını sürükleyip bırakma, toplu fiyat ve KDV geri alma. | `posCatalogExtras.test.tsx`, `posCatalogD1b.test.tsx`, `pos-catalog-d1b.e2e-spec.ts`. Yüzde, yuvarlama ve ileri tarih yanında eski planı geri getirme ve sonradan değişen tutarı atlama. Aynı işlem iki kez geri alınamaz. |
| A·P-54F, A·P-58F · D1b-4 | Etiket sorumluluğu KP-75'te. Ürün formu ve ayrıntısı POS-4 açık fiyatını ve POS-7 paket fiyatını kullanır. | `pos-plan.md`, `posCatalogD1b.test.tsx`, `pos-catalog-d1b.e2e-spec.ts`. Paket fiyatı şube bazında ürünle aynı işlemde kaydedilir. |
| A·S-15 · D1b-5 | Hollandaca içerik dili. Türkçe asıl adla birlikte sekiz dil. | `catalog-d1b.spec.ts`, `posCatalogD1b.test.tsx`, `posOptions.test.tsx`, `pos-catalog-d1b.e2e-spec.ts`. Grup, seçenek ve menü bölümleri mevcut çeviri altyapısını kullanır. |

Çizelgede A·P-55, 56, 57, 60 ve 61 için mevcut sonuç bizde kaldı. A·P-54, 54F, 58, 58F, 129 ve A·S-15 için aşağıdaki eksikler nedeniyle Kardo sonucu korundu.

## Varsayımlar ve sonraki aşamalar

- Kategori kopyası yalnız doğrudan bağlı, arşivlenmemiş ürünleri kapsar. Alt kategori ağacı, görsel dosyaları ve stok reçetesinin kendisi çoğaltılmaz. Kopya için stok bağı ayrıca kurulabilir.
- Paket fiyatında sıfır geçerli tutardır. Boşaltılan alan POS-7 kanal kaydını kaldırır ve şube fiyatına döner. Yalnız değişen şubeler gönderilir.
- Gün sınırı işletmenin saat dilimine göre belirlenir. Satışın iş günü varsa o gün kullanılır. Katalogdaki satış tutarı fişteki hareketi gösterir. Ciro dışı ürünler de burada görünür. Ciro raporu bu tutarı ayırır.
- Geri alma işletmenin en son toplu fiyat ve KDV kaydıyla sınırlıdır. Ad ve barkod değişiklikleri kapsam dışıdır. Bekleyen plan iptal edilince aynı andaki önceki plan geri gelir. Uygulanmış tutar sonradan değiştirilmişse o fiyat atlanır.
- Yeni uçlar `POS_MANAGE` ve hesap bağlamını kullanır. Satış özeti şube kapsamına iner. Katalog yazımı işletme yetkisi ister. PIN durumu, PIN'i yönetebilene görünür (kural: `docs/pos-1.md`, "Kim kimin PIN'ini yönetir"). E2e senaryoları ikinci hesap ve sınırlı şube yöneticisi içerir.
- POS-5 için mevcut satış satırı ve ödeme arayüzü, D1c için `OptionGroupLinks`, POS-7 için mevcut kanal fiyatı kullanıldı. Dış servis, gerçek cihaz ve yeni bağımlılık gerekmedi.

## Doğrulama

Node 22.22.0 ile birleşik şema için yerel istemci yenilendi. İlk derleme eski istemciyle başarısız olmuştu.

```sh
PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
npm run typecheck
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/(pos|sales|db)/')
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit)
(cd apps/web && npx vitest run src/pages/panel/pos/ src/pages/panel/person/personPosPin.test.tsx)
(cd apps/web && npx vitest run src/pages/panel/pos/posCatalogD1b.test.tsx src/pages/panel/pos/posCatalogExtras.test.tsx src/pages/panel/pos/posPanel.test.tsx src/pages/panel/pos/posOptions.test.tsx src/pages/panel/person/personPosPin.test.tsx src/pages/panel/pos/posPinExtras.test.tsx src/pages/pos/delivery/Delivery.test.tsx)
git diff --check origin/main
```

- POS, satış ve veritabanı katmanlarında 24 dosyada 274 birim testi geçti.
- Tüm API birim koşusunda 909 testten 906 geçti. Yalnız `src/observability/error-reporter.spec.ts` içindeki üç test yerel sahte sunucuyu açamadı (`listen EPERM 127.0.0.1`).
- Son hedefli web koşusunda 7 dosyada 91 test geçti. Daha önceki geniş panel koşusunda 149 test geçti, 9 test ve bunlarla ilişkili 9 çalışma zamanı hatası yalnız `posFloor.test.tsx` içinde görüldü. macOS üzerinde tasarımcı bileşeni aynı adlı yardımcı dosyaya çözümleniyor.
- API tip denetimi geçti. Web tip denetiminde yalnız `FloorDesigner` ve `floorDesigner` kaynaklı TS1149, TS2305 ve TS1261 görüldü. İki dosyaya da dokunulmadı.

Yönetici için, `TEST_ADMIN_URL` test PostgreSQL sunucusuna ayarlandıktan sonra odaklı e2e komutu aşağıdadır. Değişen e2e dosyaları `pos-catalog-d1b.e2e-spec.ts` ve `pos-catalog-extras.e2e-spec.ts`.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --testPathPattern='(pos-catalog(-d1b|-extras)?|pos-channel-price|pos-cross-account|pos-terminal|sales|sales-depth)\.e2e-spec\.ts$')
```

## Yapılmayanlar

- A·P-54, 54F, 58 ve 58F için yazıcı, KDS ve barkod etiketi POS-6, ÖKC sıralı KDV grubu ve resmi belge POS-9 işidir. Konaklama plan §12 gereği kapsam dışıdır.
- A·P-58 ürüne özel seçenekler D1c kapsamındadır. D1a ve D1d işleri, POS-5 ödeme, bölme, iade, cari ve ücretsiz içecek, POS-8 ve POS-10a çevrimdışı kuyruk bu dalda uygulanmadı. Bu aşamalara ait sağlayıcı yazılmadı.
- A·P-129 kayıtlı PIN'i göz simgesiyle geri göstermez. D1-9 gereği yalnız özet saklanır. Hesabım kapsamı panel ve mobil webdir. Yerel telefon uygulaması değiştirilmedi.
- A·S-15 terminal arayüzü Türkçe ve İngilizceyle sınırlı. İşletme düzeyinde etkin dil seçimi ve diğer arayüz çevirileri POS-10'a bağlı.
- Veritabanı ve port gerektiren göç uygulaması, e2e ve canlı tarayıcı denetimi çalıştırılmadı. Tam web koşusu, saf ana dal karşılaştırması ve birleşme sonrası derleme yönetici test kapısında. Git dizinine ekleme, commit ve PR yöneticiye ait. Altı dosya bu nedenle Git dizininde hâlâ `UU` görünür.

## Değişen dosyalar

Birleşik çalışma ağacının `origin/main` ile farkı ve bu yeni belge birlikte 55 dosyadır. Liste devralınan kayıtları da içerir.

### apps/api/prisma

- [`apps/api/prisma/migrations/20270301000820_pos_d1b_katalog/migration.sql`](../apps/api/prisma/migrations/20270301000820_pos_d1b_katalog/migration.sql)
- [`apps/api/prisma/migrations/20270301000821_pos_d1b_davet_pin/migration.sql`](../apps/api/prisma/migrations/20270301000821_pos_d1b_davet_pin/migration.sql)
- [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma)

### apps/api/src

- [`apps/api/src/audit/audit.ts`](../apps/api/src/audit/audit.ts)
- [`apps/api/src/auth/auth.service.ts`](../apps/api/src/auth/auth.service.ts)
- [`apps/api/src/db/tenant-filter.ts`](../apps/api/src/db/tenant-filter.ts)
- [`apps/api/src/members/dto.ts`](../apps/api/src/members/dto.ts)
- [`apps/api/src/members/members.service.ts`](../apps/api/src/members/members.service.ts)
- [`apps/api/src/pos/catalog-d1b.controller.ts`](../apps/api/src/pos/catalog-d1b.controller.ts)
- [`apps/api/src/pos/catalog-d1b.service.ts`](../apps/api/src/pos/catalog-d1b.service.ts)
- [`apps/api/src/pos/catalog-d1b.spec.ts`](../apps/api/src/pos/catalog-d1b.spec.ts)
- [`apps/api/src/pos/catalog-extras.ts`](../apps/api/src/pos/catalog-extras.ts)
- [`apps/api/src/pos/catalog-tools.service.ts`](../apps/api/src/pos/catalog-tools.service.ts)
- [`apps/api/src/pos/catalog.service.ts`](../apps/api/src/pos/catalog.service.ts)
- [`apps/api/src/pos/d1b.dto.ts`](../apps/api/src/pos/d1b.dto.ts)
- [`apps/api/src/pos/mirror.ts`](../apps/api/src/pos/mirror.ts)
- [`apps/api/src/pos/pos.dto.ts`](../apps/api/src/pos/pos.dto.ts)
- [`apps/api/src/pos/pos.parts.ts`](../apps/api/src/pos/pos.parts.ts)
- [`apps/api/src/pos/tickets.service.ts`](../apps/api/src/pos/tickets.service.ts)
- [`apps/api/src/sales/normalized.ts`](../apps/api/src/sales/normalized.ts)
- [`apps/api/src/sales/sales-depth.service.ts`](../apps/api/src/sales/sales-depth.service.ts)
- [`apps/api/src/sales/sales-reports.service.ts`](../apps/api/src/sales/sales-reports.service.ts)
- [`apps/api/src/sales/sales-writer.ts`](../apps/api/src/sales/sales-writer.ts)

### apps/api/test

- [`apps/api/test/pos-catalog-d1b.e2e-spec.ts`](../apps/api/test/pos-catalog-d1b.e2e-spec.ts)
- [`apps/api/test/pos-catalog-extras.e2e-spec.ts`](../apps/api/test/pos-catalog-extras.e2e-spec.ts)

### apps/web/src

- [`apps/web/src/api/types.ts`](../apps/web/src/api/types.ts)
- [`apps/web/src/lib/pos.ts`](../apps/web/src/lib/pos.ts)
- [`apps/web/src/lib/posCatalog.ts`](../apps/web/src/lib/posCatalog.ts)
- [`apps/web/src/lib/posD1b.ts`](../apps/web/src/lib/posD1b.ts)
- [`apps/web/src/lib/posPanel.ts`](../apps/web/src/lib/posPanel.ts)
- [`apps/web/src/pages/panel/PeopleDialogs.tsx`](../apps/web/src/pages/panel/PeopleDialogs.tsx)
- [`apps/web/src/pages/panel/SalesPage.tsx`](../apps/web/src/pages/panel/SalesPage.tsx)
- [`apps/web/src/pages/panel/account/AccountPage.tsx`](../apps/web/src/pages/panel/account/AccountPage.tsx)
- [`apps/web/src/pages/panel/person/AccountTab.tsx`](../apps/web/src/pages/panel/person/AccountTab.tsx)
- [`apps/web/src/pages/panel/person/personPosPin.test.tsx`](../apps/web/src/pages/panel/person/personPosPin.test.tsx)
- [`apps/web/src/pages/panel/pos/BulkPriceTab.tsx`](../apps/web/src/pages/panel/pos/BulkPriceTab.tsx)
- [`apps/web/src/pages/panel/pos/CatalogD1b.tsx`](../apps/web/src/pages/panel/pos/CatalogD1b.tsx)
- [`apps/web/src/pages/panel/pos/CatalogExtras.tsx`](../apps/web/src/pages/panel/pos/CatalogExtras.tsx)
- [`apps/web/src/pages/panel/pos/ExcelPriceDialog.tsx`](../apps/web/src/pages/panel/pos/ExcelPriceDialog.tsx)
- [`apps/web/src/pages/panel/pos/PosCatalogPage.tsx`](../apps/web/src/pages/panel/pos/PosCatalogPage.tsx)
- [`apps/web/src/pages/panel/pos/PosItemDetailPage.tsx`](../apps/web/src/pages/panel/pos/PosItemDetailPage.tsx)
- [`apps/web/src/pages/panel/pos/PosPinExtras.tsx`](../apps/web/src/pages/panel/pos/PosPinExtras.tsx)
- [`apps/web/src/pages/panel/pos/PosPinSection.tsx`](../apps/web/src/pages/panel/pos/PosPinSection.tsx)
- [`apps/web/src/pages/panel/pos/PosPreviewTab.tsx`](../apps/web/src/pages/panel/pos/PosPreviewTab.tsx)
- [`apps/web/src/pages/panel/pos/posCatalogD1b.test.tsx`](../apps/web/src/pages/panel/pos/posCatalogD1b.test.tsx)
- [`apps/web/src/pages/panel/pos/posCatalogExtras.test.tsx`](../apps/web/src/pages/panel/pos/posCatalogExtras.test.tsx)
- [`apps/web/src/pages/panel/pos/posOptions.test.tsx`](../apps/web/src/pages/panel/pos/posOptions.test.tsx)
- [`apps/web/src/pages/panel/pos/posPanel.test.tsx`](../apps/web/src/pages/panel/pos/posPanel.test.tsx)
- [`apps/web/src/pages/panel/pos/posPinExtras.test.tsx`](../apps/web/src/pages/panel/pos/posPinExtras.test.tsx)
- [`apps/web/src/pages/panel/stock/RecipesPage.tsx`](../apps/web/src/pages/panel/stock/RecipesPage.tsx)
- [`apps/web/src/pages/pos/routes.tsx`](../apps/web/src/pages/pos/routes.tsx)

### docs

- [`docs/pos-d1b.md`](../docs/pos-d1b.md)
- [`docs/pos-devir.md`](../docs/pos-devir.md)
- [`docs/pos-kardo-cizelge.md`](../docs/pos-kardo-cizelge.md)
- [`docs/pos-plan.md`](../docs/pos-plan.md)
