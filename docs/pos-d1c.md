# POS-D1c · Ürün seçenekleri

## D1b ile birleşim planı

1. B·P59, P59b, P65–P70 ve C·P3-01 için katalog, seçenek, bölüm ve tükenenler yollarını, yetkileri, işlem kayıtlarını ve göç bantlarını birleştir.
2. B·A1, S1–S7 ve D·E2 için profil ayarlarını, ürün ayrıntısını, günlük sınırı ve barkod seçimini birlikte koru. Açık pencerede kısayolları ve otomatik kilidi denetle.
3. B·S2, S3, S5, S7, S8 ve C·P3-01, P3-16 kanıtlarını karşılaştır. Planı, menü beklentilerini, tip denetimlerini ve ilgili testleri doğrula.

## D1b ile birleşim sonucu

- `audit.ts`, `pos.parts.ts`, `settings.ts`, `posFloor.ts` ve `routes.tsx` iki tarafın kayıtlarını, ayarlarını ve izinlerini birlikte tutuyor. `SaleScreen.tsx` içinde barkod listesi, ürün ayrıntısı ve günlük sınır pencereleri açıkken kısayollar ve hareketsizlik kilidi bekliyor.
- A·P-54, A·P-58 ve B·S1 için kopyanın kaynak ürünle aynı seçenekleri gizlemesi esas alındı. `catalog-d1b.service.ts` ürün ve kategori kopyasında bu bağları taşıyor. `pos-catalog-d1b.e2e-spec.ts` panel ve terminali denetliyor.
- A·S-06 ve B·S5 için satış paketindeki günlük sınır barkod adaylarına da uygulandı. `tickets.service.ts` hesap ve şube kapsamındaki mevcut sayacı okuyor. `pos-options-d1c.e2e-spec.ts` sınır dolunca tek adayın eklenmesini ve sınır kalkınca listenin geri gelmesini denetliyor.
- `pos-devir.md` içinde D1a–D1d göçleri birlikte kayıtlı. Yeni göç yok. `pos-kardo-cizelge.md` içinde B·S7 ve C·P3-01 güncel kanıtlarla bizde kaldı. B·S3, B·S8 ve C·P3-16 için Kardo sonucu korundu. `pos-plan.md` ve `posPanel.test.tsx` iki tarafın eklerini otomatik aldı.

### Birleşim kontrolleri

API ve web tip denetimleri geçti. Jest 41 dosyada 380 testi ve 11 anlık görüntüyü doğruladı. Vitest iki koşuda 38 dosyada 519 testi geçti. `settings.spec.ts` aynı profilde ödeme ve seçenek ayarlarını, `PosScreenD1c.test.tsx` barkod seçimi sırasında kilidin beklemesini sınar. Çakışma işareti ve iki dala karşı boşluk denetimleri temiz. Aşağıdaki önceki devirde bildirilen kroki hataları bu koşuda görülmedi.

```sh
PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1 PRISMA_GENERATE_SKIP_AUTOINSTALL=true npm_config_offline=true npm run prisma:generate -w apps/api
NODE_OPTIONS=--max-old-space-size=4096 npm_config_offline=true npm run typecheck
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/(pos|sales|audit)/')
(cd apps/web && npm_config_offline=true npx vitest run src/pages/pos src/pages/panel/pos src/pages/panel/sales-reports src/lib/pos --maxWorkers=3 --minWorkers=1)
(cd apps/web && npm_config_offline=true npx vitest run src/fileCaseCollisions.test.ts src/pages/panel/person/personPosPin.test.tsx --maxWorkers=1 --minWorkers=1)
```

### Yapılmayanlar

Veritabanı ve port gerektiren e2e koşusu yöneticiye kaldı. Ayrılmış test ortamında `TEST_ADMIN_URL` tanımlıyken aşağıdaki komut kullanılabilir. Git indeksine dokunulmadığından sekiz dosya `UU` görünür.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/pos-')
```

## Önceki devrin uygulama planı

1. Ana dalın denetimlerini, terminal araçlarını, mutfak akışını ve UTC testlerini koruyarak altı çakışmayı çöz. Çizelge ve planın birleşimini denetle.
2. D2-1 (B·S4, D·E2) adisyon notu, hazır notlar, yinelenmeyen komut ve açıklama kurallarını doğrula.
3. D2-2 (B·P67, P70) adresli detaylar, reçete ve toplu malzeme işlemlerini hesap sınırıyla sına.
4. D2-3 (B·P65, P66, P68, P69, P90, P91) liste adresi, arşiv, ad sırası ve not sırasını doğrula.
5. D2-4 (B·P68, P70) geçici kapatma ve adla kopyalamayı sına.
6. D2-5 (B·R267–R270) rapor aralığını, grup ve ürün süzgeçlerini, arşivi ve kartları denetle.
7. D2-6 (B·REA, S1, S2, S5) ürün bağında gizlemeyi satışta ve menü içinde doğrula.
8. D2-7 (B·P59, P59b) ürün penceresinden grup ve bölüm oluşturma ile bağlantıları sına.
9. D2-8 (B·S2) bileşen KDV toplamını 1000 menüde denetle.
10. D2-9, D2b-1 (B·A1, S1) dağıtma ve açık kalma ayarlarının profil önceliğini ve belgesini doğrula.
11. D2-10 (B·S2, S7) alternatiflerin tükenmesini, D2-11 (B·S5, S6) porsiyon barkodu adaylarını sına.
12. D2b-2 (B·A1) basım kabulünü planda koru. B·S3 ve S8 bağımlılıklarını ayır. Testleri ve çizelge kanıtlarını kaydet.

## Devralma ve birleşim

`git log origin/main..HEAD` dört kayıt gösterdi. `89ce9c9` API ve göçü, `bf65249` web akışlarını, `f45d21f` ekran düzeltmeleri ile belgeleri, `a6c7c37` önceki birleşimi ve saat dilimi düzeltmelerini içeriyordu. `git diff origin/main...HEAD --stat` devralınan dalda 55 dosya gösterdi. Aşağıdaki sonuçlar bu kayıtlar ve son birleşim birlikte değerlendirilerek yazıldı.

| Çakışan dosya | Korunan davranış |
| --- | --- |
| `apps/api/src/pos/pos.parts.ts` | Ana dalın tüm denetleyici ve sağlayıcılarına seçenek uçları ve reçete servisi eklendi. |
| `apps/api/src/pos/ticket-ops.ts` | Yerel ve uzaktan onay, fiyat, kampanya, geri alma ve stok zayi sebebi korundu. Adisyon notu yalnız uygun açıklamayı karşılıyor. |
| `apps/api/test/pos-catalog-extras.e2e-spec.ts` | Ana dalın UTC düzeltmesi ve bütün senaryolar korundu. |
| `apps/web/src/pages/panel/pos/PosOptionsPage.tsx` | Ana dalın ekran okuyucu stili ile seçenek listesi, sıralama ve arşiv denetimleri birlikte kaldı. |
| `apps/web/src/pages/panel/pos/Sortable.tsx` | Ana dalın erişilebilir sıralama davranışı korundu. |
| `apps/web/src/pages/pos/SaleScreen.tsx` | Barkod penceresi klavye engeline dahil edildi. Bekleme, mutfak, terminal araçları, el terminali gezinmesi ve açık fiyat akışları korundu. |

Plan ve çizelge otomatik birleşmişti. POS-6 kabul satırları, ana dalın ek bölümleri ve tarihsel oylar korundu. Göç bandı `0840` devir tablosuna işlendi. `20270301000840_pos_2_geriye_donuk_secenekler` yalnız `paused_at` ve `hidden_option_ids` ekler.

## Eksikler, yapılan işler ve Kardo'ya göre fazlamız

Çizelge 1.B içinde 24 bloktan 20'si bizde. B·REA, B·A1, B·S3 ve B·S8 için Kardo sonucu korundu. Test dosyaları aşağıda ilgili kabulün yanında yer alıyor. E2e kayıtları yazılı senaryoları gösterir, çalışma sonucu bekleniyor.

| İş ve blok | Eksik veya devralınan risk | Sonuç ve görünür ek | Kanıt |
| --- | --- | --- | --- |
| D2-1 · B·S4, D·E2 | Adisyon başlığından not, hazır metinler ve zorunlu açıklama | Başlıktan ve menüden aynı pencere açılır. Enter kaydeder, Shift+Enter satır ekler. Not kaldırılabilir. Virgüllü hazır not bütün olarak çıkarılır. İkram, iptal, zayi ve adisyon iptalinde notun açıklama yerine geçtiği gösterilir. Tekrarlanan komut bir kez işlenir. | `TicketNoteD1c.test.tsx`, `PosTicketOps.test.tsx`, `pos-ticket-note-d1c.e2e-spec.ts` |
| D2-2 · B·P67, P70 | Doğrudan adres, reçete düzenleme ve toplu uygulama | Seçenek ve bölüm detaylarında kullanan ürünler ve rapor bağlantısı var. Reçete kapsamı ve ürünler arası fark görünür. Toplu uygulama onay ister. Kopyada ortak satış anahtarı başka ürünlerin reçetelerini değiştirmez. | `posOptionsD1c.test.tsx`, `option-recipes.spec.ts`, `pos-options-d1c.e2e-spec.ts` |
| D2-3 · B·P65, P66, P68, P69, P90, P91 | Ad sırası, tür ve arşivi paylaşma, arşivdeki notları bulma | Elle sıra korunur. Türkçe ad sırası, tür ve arşiv adrestedir. Yalnız arşiv ve etkinlerle birlikte arşiv seçilebilir. Notlarda geri alınabilir A→Z, arşivde arama ve sonuç sayısı var. | `posOptionsD1c.test.tsx` |
| D2-4 · B·P68, P70 | Arşivlemeden kapatma ve adla kopyalama | Onayda etkilenen menüler görünür. Zorunlu kapalı bölüm satışı engeller ve nedeni açıklanır. Kopyada ad değiştirilebilir, çeviriler kalır, barkod çoğaltılmaz. | `selection-d1c.spec.ts`, `posOptionsD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts` |
| D2-5 · B·R267–R270 | 366 gün sınırı, grup seçimi, üst ürün araması, arşiv anahtarı | Dört raporda iki uç dahil 730 gün ve arşiv seçimi var. R267, R268 ve R270 çoklu grup kabul eder. R267 üst ürün adında arar. R269 bölüm payına göre en çok ve en az seçileni yan yana gösterir. | `optionReportsD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts` (700, 730, 731 gün ve yabancı grup) |
| D2-6 · B·REA, S1, S2, S5 | Ürüne göre seçenek gizleme | Bağdaki gizleme diğer ürünleri etkilemez. Grup değişirken zorunlu asgari seçim korunur. Kasada ve menü bileşeninde gizli seçenek seçilemez. Misafir QR yanıtından da çıkarılır. | `selection-d1c.spec.ts`, `PosScreenD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts`, `pos-qr-order.e2e-spec.ts` |
| D2-7 · B·P59, P59b | Üründen ayrılmadan grup ve bölüm ekleme | Yeni tanım kendiliğinden seçilir, ürün kaydedilince bağlanır. Ad bağlantısı ayrıntıyı yeni sekmede açar. | `posOptionsD1c.test.tsx` |
| D2-8 · B·S2 | Karışık KDV oranlarında tutar ve vergi toplamı | Sabit tohumla 1000 menüde bileşen, ek seçenek, adet ve oran kırılımları denetlendi. | `selection-d1c.spec.ts` |
| D2-9, D2b-1 · B·A1, S1 | Dağıtma ve açık kalma belgesi, profil varsayılanı | POS-2b davranışı ve profil önceliği kaydedildi. Çarpanla gelindiğinde adetler ayrı açılır, kg hariç tutulur. | `pos-2.md`, `PosScreenD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts` |
| D2-10 · B·S2, S7 | Bütün alternatifler boşaldığı hâlde menünün satılması | Tekrar ve asgari adet denetlenir. Kullanılabilen alternatif seçilir, kapalı daldaki zorunluluk kaybolmaz. Bileşensiz menü reddedilir. | `selection-d1c.spec.ts`, `posOptions.test.ts`, `pos-options-d1c.e2e-spec.ts` |
| D2-11 · B·S5, S6 | Ortak porsiyon barkodunda belirsiz ürün | Şube ve kanal fiyatıyla ad, boy ve fiyat listesi gelir. Enter, sayı veya dokunma ile seçilir. Gizli ve tükenmiş adaylar elenir. Tek aday doğrudan eklenir. Eksik seçim ve açık fiyat sorulunca boy korunur. | `PosScreenD1c.test.tsx`, `selection-d1c.spec.ts`, `pos-options-d1c.e2e-spec.ts` |
| D2b-2 · B·A1 | Basım ve istasyon kabulü | POS-6 kabulü ile B·S8 marş adları plana işlendi. Uygulama farkı aşağıda. | `pos-plan.md` POS-6, `pos-kitchen.e2e-spec.ts` |

## Varsayımlar ve sonraki aşamalar

- `override_activity` için ürün bağındaki seçenek görünürlüğü esas alındı. Yol adı Kardo'nun tam davranışını kanıtlamıyor. `product_packages` için yeni anlam yüklenmedi.
- Kasa paketi ortak grup tanımını bir kez tutar. Üründe `hiddenOptions` uygulanır. Eski istemci `hidden` göndermediğinde mevcut gizlemeler kalır. Boş dizi gizlemeyi kaldırır. QR menüsü doğrudan süzülmüş seçenekleri verir.
- Raporlar geçmişi korumak için başlangıçta arşivi içerir. Etkin süzgeci bugünkü grup durumuna, R269'da menü ve bölüm durumuna bakar. Satış testleri ödeme yanıtındaki işletme gününü kullanır. Süre sınırı için sabit tarihler kullanıldı.
- “Açık kalsın” için kasiyerin kayıtlı tercihi profilden önce gelir. Ürün veya profil dağıtmayı açabilir. Dağıtma adetle satılan üründe tek komutta en çok 50 birimle sınırlıdır.
- Adisyon notu ayarın istediği açıklamayı karşılar. Kişinin yazdığı gerekçe önceliklidir. Kendi açıklamasını isteyen sebep, indirim ve fiyat değişikliği ayrı tutulur. Onay yetkileri ve zayi sebebi kimliği korunur.
- Dört yeni uç `POS_MANAGE` ile çalışır. Hesap kapsamındaki işlem ve işletme yetkisi denetlenir. Yabancı grup, bölüm ya da stok kartı bulunamadı yanıtı verir. Rapor sorgusu yetkili şubelerin işletmeleri dışında grup kabul etmez.

## Doğrulama

Birleşim öncesindeki yerel Prisma istemcisi yeni alanları tanımıyordu. Kurulu araçlarla çevrimdışı yeniden üretildi. Yeni paket kurulmadı.

```sh
PRISMA_HIDE_UPDATE_MESSAGE=1 CHECKPOINT_DISABLE=1 npm_config_offline=true npm run prisma:generate -w apps/api
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/(pos|sales)/')
(cd apps/web && npx vitest run src/pages/pos src/pages/panel/pos src/pages/panel/sales-reports src/lib/pos)
(cd apps/web && npx vitest run src/pages/pos src/pages/panel/pos src/pages/panel/sales-reports src/lib/pos --exclude '**/posFloor.test.tsx')
npm run typecheck
git diff origin/main --check
```

- API birim testlerinde 38 dosya, 358 test ve 11 anlık görüntü geçti. API tip denetimi test dosyaları dahil geçti.
- Web'in ilk kapsamlı koşusunda 388 test geçti. Dokuz hata yalnız `posFloor.test.tsx` kroki tasarımcısındaydı. Son değişikliklerle bu dosya dışındaki 27 dosyanın 395 testi geçti.
- Web tip denetiminde yalnız bilinen `FloorDesigner` ve `floorDesigner` çakışması kaldı (TS1149, TS1261, TS2305). İlgili dosyalara dokunulmadı.
- Çakışma işareti taraması ve ana dala karşı boşluk denetimi temiz. `git add` yapılmadığından Git dizininde altı dosya hâlâ `UU` görünür.

### Yönetici için veritabanı koşusu

Yalnız ayrılmış test ortamında `TEST_ADMIN_URL` tanımlıyken çalıştırılır. Jest'in `db` hazırlığı `isletme_test` veritabanını yeniden kurar.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/pos-(options(-extras|-d1c)?|ticket-note-d1c|ticket-ops|qr-order|stock-out|catalog-extras)\.e2e-spec\.ts$')
```

## Yapılmayanlar

- Veritabanı ve port isteyen e2e, canlı ekranların masaüstü, tablet ve telefon denetimi, tam depo karşılaştırması ve birleşim kapısı yöneticiye kaldı. Yeni e2e dosyaları `pos-options-d1c.e2e-spec.ts`, `pos-ticket-note-d1c.e2e-spec.ts`. `pos-qr-order.e2e-spec.ts` genişletildi.
- B·A1 için POS-6 ana dalındaki tek satır menü mutfakta da tek karttır. D2b-2 kabulü mutfakta ayrı kart ister. B·S8 için marş komutları ve adları mevcut, atlama 10 saniye geri alınabiliyor. Ödeme ve kapatma öncesi soru, bileşen ve rozet kurallarının tamamı doğrulanmadı. POS-5/6 kapsamına müdahale edilmedi.
- B·S3 seçeneksiz ürün detay penceresi D1a/D1-8'e ait. D·E2'nin ödeme, çekmece, yazıcı ve resmi belge işleri POS-5/6/8/9 kapsamında. Mevcut fiş şablonları ve sahte sağlayıcılar korundu. Gerçek cihaz veya dış servis kullanılmadı.
- B·S5 market kipine özgü 150 ms çok satırlı karekod birleştirme için bu kip bulunmuyor. Mobil kamera Y-19, POS-10 kapsamındadır. P90 için kategoriye göre not önerisi Kardo'da da doğrulanmış bir özellik veya D2-3 kabulü olmadığından eklenmedi.
- D2-8 için yeni bağımlılık yasağı nedeniyle `fast-check` eklenmedi. Aynı özellik denetimi sabit tohumlu üreticiyle çalıştırıldı.
- Git dizinine ekleme, birleşimi tamamlama, commit, push ve PR yöneticiye bırakıldı.

## Değişen dosyalar

Ana dala göre içerik farkları ve iki yeni çalışma dosyası aşağıdadır. Çakışması çözülüp ana dalla aynı kalan `Sortable.tsx` ve `pos-catalog-extras.e2e-spec.ts` yukarıdaki birleşim tablosundadır.

- `apps/api/prisma/migrations/20270301000840_pos_2_geriye_donuk_secenekler/` — `migration.sql`
- `apps/api/prisma/` — `schema.prisma`
- `apps/api/src/audit/` — `audit.ts`
- `apps/api/src/pos/` — `catalog.service.ts`, `ops-policy.ts`, `option-defs.ts`, `option-recipes.service.ts`, `option-recipes.spec.ts`, `options-extra.controller.ts`, `options-extra.dto.ts`, `options.service.ts`, `pos.controller.ts`, `pos.dto.ts`, `pos.parts.ts`, `selection-d1c.spec.ts`, `selection.ts`, `settings.ts`, `ticket-ops.ts`, `tickets.service.ts`
- `apps/api/src/pos/qr/` — `qr.service.ts`
- `apps/api/src/sales/` — `dto.ts`, `option-reports.ts`, `sales-depth.service.ts`
- `apps/api/test/` — `pos-options-d1c.e2e-spec.ts`, `pos-qr-order.e2e-spec.ts`, `pos-ticket-note-d1c.e2e-spec.ts`
- `apps/web/src/lib/` — `pos.ts`, `posFloor.ts`, `posOptionPages.ts`, `posOptions.test.ts`, `posOptions.ts`, `posTicketOps.ts`, `salesReports.ts`
- `apps/web/src/pages/panel/pos/` — `ItemLinks.tsx`, `OptionDetailPages.tsx`, `PosCatalogPage.tsx`, `PosOptionsPage.tsx`, `optionEditors.tsx`, `optionShared.tsx`, `posOptionsD1c.test.tsx`
- `apps/web/src/pages/panel/sales-reports/` — `SalesReportPage.tsx`, `optionReportsD1c.test.tsx`
- `apps/web/src/pages/pos/` — `BarcodeChoiceDialog.tsx`, `OpsMenus.tsx`, `OptionDialog.tsx`, `PosScreenD1c.test.tsx`, `PosTicketOps.test.tsx`, `ReasonDialog.tsx`, `SaleScreen.tsx`, `TicketNoteD1c.test.tsx`, `TicketNoteDialog.tsx`, `routes.tsx`, `useTicketOps.tsx`
- `docs/` — `pos-2.md`, `pos-d1c.md`, `pos-devir.md`, `pos-kardo-cizelge.md`, `pos-plan.md`
