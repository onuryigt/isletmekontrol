# Kapanış turu: k-ag (genel merkez ağ yönetimi)

Dal: `kardo/k-ag` (`origin/kardo/ustunluk` ucundan; ortak dal en son `f87c902c` ucunda birleştirildi, `2215d55e` ve `30392409` dahil). Göç aralığı 20270301151000–151999; kullanılan: `20270301151000_ag_sube_agi`. Kardo'ya girilmedi; iş `05-kapanis-turu.md` satırından ve haritadan yapıldı.

Yeni sayfa: **Yönetim › Şube ağı** (`/panel/sube-agi`, izin `BRANCH_VIEW`, yalnız şubeli işletme modelleri). Sekmeler `?sekme=` ile adreste kalır: `subeler`, `bolgeler`, `acilis`, `belgeler`, `lansman`, `gorev`. Menüye tek satır eklendi; sayfanın elle yazılmış turu `apps/web/src/lib/tours/partAg.ts`.

Sunucu: `apps/api/src/network/` (`network.logic.ts` saf kurallar, `network.service.ts`, `network-documents.service.ts` dosya + hatırlatma zamanlayıcısı, `network.controller.ts`, `network.dto.ts`). Ağ tanımlarını (bölge, format, lansman) yalnız şube düzenleme yetkisi hesap kapsamında olan değiştirir; şube profili, durumu, açılış projesi ve belgeleri şube kapsamındaki yöneticiye de açıktır. Tek şubeli işletmede bütün uçlar 403. Yeni izin eklenmedi.

## Kapanan (6/6)

| # | İş | Yapılan | Kardo'da olmayan fazlalık |
|---|---|---|---|
| 1 | Bölgeler; şube bölgeye bağlanır; raporlarda ve şube seçicide bölge kırılımı | `network_regions` (iki kat: bölge › alan, kod, bölge sorumlusu, arşiv). Şube profilinde bölge/alan. Şube seçici (`BranchFilter.tsx`) bölge tanımı varsa şubeleri `Bölge › Alan` başlıkları altında listeler (`RegionBranchSelect`; Satışlar ve Raporlar sayfalarında kullanılıyor; tanım yoksa eskisi gibi düz liste). "Bölgeler ve ciro" sekmesinde bölge ve alan kırılımlı ciro (`GET /network/region-sales`, en çok 370 gün, `SALES_VIEW`) | **Bölge › alan iki katı ve bölge sorumlusu; bölge cirosunda şube başına ortalama, ortalama fiş, pay ve önceki eşit döneme göre değişim** |
| 2 | Şube profili, formatı ve durum geçmişi | `branch_formats`, `branch_profiles` (format, açılış günü, m², oturma kapasitesi, telefon, şube sorumlusu, not), `branch_status_changes`. Durumlar: Planlandı, Açılış hazırlığında, Açık, Tadilatta, Geçici kapalı, Kapandı | **Geçiş kuralları (ör. kapanan şube yalnız yeniden açılışa gider, kapanışta neden zorunlu), ileri tarihli geçiş, her durumda kalınan gün ve şube yaşı; ilk "Açık"ta açılış günü kendiliğinden yazılır** |
| 3 | Açılış projeleri (aşamalı kontrol listesi, sorumlu, tarih) | `store_opening_projects`, `store_opening_steps` (aşama, adım, sorumlu, son gün, bitti). Proje açılınca şube "Planlandı"dan "Açılış hazırlığında"ya geçer; bütün adımlar bitmeden proje bitirilemez | **Hazır 14 adımlı aşama şablonu hedef günden geriye takvimlenir; gecikme/risk göstergesi (geciken adım, en uzun gecikme, hedefe kalan gün); adımı şubede göreve çevirme ve görev bitince adımın kendiliğinden kapanması** |
| 4 | Şube belgeleri (dosya, son geçerlilik, hatırlatma) | `branch_documents` (tür, ad, no, veriliş, son geçerlilik, kaç gün önce uyarı, dosya). Dosya PDF/JPEG/PNG/WEBP, kişisel belgelerle aynı boyut sınırı, saklama anahtarı yalnız UUID. Zamanlayıcı (`BRANCH_DOCUMENT_CHECK_INTERVAL_MINUTES`) yaklaşan ve dolan belge için şubeyi kapsayan `BRANCH_UPDATE` sahiplerine bildirim gönderir (`BRANCH_DOCUMENT_EXPIRING` / `BRANCH_DOCUMENT_EXPIRED`), aynı tarih için bir kez | **Zorunlu belge türlerine göre şube uyum yüzdesi, eksik ve süresi dolan tür listesi (Şubeler sekmesinde de görünür); belge yenilenince uyarı yeniden kurulur** |
| 5 | Ürün lansmanı ve şube hazırlık listesi | `product_launches` (ad, gün, isteğe bağlı kasa ürünü, hazırlık maddeleri, durum Planlandı/Satışta/İptal), `product_launch_branches` (madde işaretleri, kim/ne zaman, hazır olma anı). Şube yöneticisi yalnız kendi şubesinin maddelerini işaretler | **Bağlı kasa ürününden otomatik hazırlık denetimi (işletme açık, fiyat/satışta, reçete, görsel); lansmana 3 gün ve daha az kala hazır olmayan şubeler risk listesinde; hedef şubeleri bölge/format ile seçme** |
| 6 | Birden çok şubeye tek seferde görev dağıtma | `network_task_dispatches`; her şubeye ayrı ekip görevi (`groupId` = dağıtım), kontrol listesi, son zaman, fotoğraf zorunluluğu, acilse anında bildirim. `TASK_MANAGE` ister | **Bölge/format ile hedefleme; planlanan, geçici kapalı ve kapanan şubeleri kendiliğinden dışlama (istenirse dahil); şube bazında tamamlanma ve gecikme özeti; bitirmeyen şubelere tek tuşla hatırlatma** |

## İkinci adım: açık kalan üç madde kapandı

Ortak dal `10a61919` ucundan birleştirildi.

| İş | Yapılan | Not |
|---|---|---|
| Bölge kırılımlı şube seçici her yerde | Ortak bileşenler kendiliğinden bölge kırılımlı: panelin `BranchSelect`'i (`pages/panel/BranchFilter.tsx`; bu bileşeni kullanan bütün sayfalar: pano, etkinlik, personel, vardiya, puantaj, mesai, görev, satış, rapor, fiş, kiosk, prim) ve stok `BranchSelect`'i (`stock/common.tsx`; stok düzeyleri, girişler, transferler, sayım, fire, hareketler, ürün talepleri, ayarlar, partiler) ve finansın `FinanceBranchSelect`'i (`finance/common.tsx`; faturalar, e-fatura, toplu okuma, düzenli giderler, diğer ödemeler ve öbür finans raporları). Elle kurulmuş seçimler için yeni `components/BranchTextField.tsx`: satın alma, kasa kapanışı, banka hesabı, çek. Ortak kaynak `useRegionMap` (`lib/network.ts`): birden çok şube yoksa istek atmaz, bölge tanımı yoksa düz liste, hatada sessiz | Bölgesi olmayan şubeler "Bölgesiz" başlığı altında en sonda |
| Bölgeye göre yetki | Yeni izin motoru yok. Yetki yükleyici (`access/access.service.ts`) kişinin sorumlu olduğu bölgenin (üst bölgeyse alanlarının da) şubelerini kişinin bağlı şubelerine ekler (`network/region-access.ts`). Böylece şube kapsamlı her izin (görüntüleme, düzenleme, görev, satış, stok, personel...) sunucuda bölgenin şubelerini kapsar, başka bölgenin şubesini kapsamaz. Hesap ya da işletme kapsamlı rolde değişiklik yok. Bölge yetki verdiği için şubenin bölgesini artık yalnız ağ yöneticisi değiştirir (şube müdürü kendi şubesini başka bölgeye taşıyıp o bölgenin sorumlusuna yetki veremez) | Bölge sorumlusuna şube kapsamlı rol verilmeli; hesap kapsamlı rol zaten her şeyi görür |
| Lansmanda gerçek satışa açma | "Kasada satışa aç" (`POST /network/launches/:id/live`, ya da durumu LIVE yapmak) hedef şubelerde ürünü açar: şubedeki kapalı satış durumu (`pos_menu_item_prices.available`) açılır, tükendi işareti (`pos_stock_outs`) kalkar, terminallere menü olayı gider. Ürün işletmede kapalıysa açılır ve hedef dışındaki şubelerde kapalı tutulur. Önceki durum `pos_before`'a yazılır. "Satışı geri al" (`POST .../revert`; ya da iptal) her şeyi eski hâline döndürür; lansman planlanmışa iner ve bir daha kendiliğinden açılmaz. `ProductLaunchScheduler` (`PRODUCT_LAUNCH_CHECK_INTERVAL_MINUTES`, kurulumda 10 dk) lansman günü gelen, "kendiliğinden aç" işaretli lansmanları açar; açamadığını (ürün arşivde, hedef başka işletmede) bir daha denemez | Geri alma, satışa açıldıktan sonra o şubelerde aynı ürüne elle yapılan satış durumu değişikliğini de eski hâline döndürür |

Fazlalık (Kardo'da yok): bölge sorumlusunun yetkisi rol değiştirmeden bölgeden gelir ve şube bölge değiştirince kendiliğinden güncellenir; lansmanın tek tuşla tamamen geri alınması (tükendi işaretleri dahil); hedef dışındaki şubelerin kapalı tutulması.

## Testler (ikinci adımdan sonra)

- Sunucu tip denetimi (`tsc --noEmit`, 8 GB): hatasız.
- Sunucu birim testleri (`--selectProjects unit`): 241 takım, 2285/2285 geçti.
- Veritabanı testleri (PG 54461): 2 takım, 12/12 geçti. `test/network-ag.e2e-spec.ts` 9/9: ilk yedi test, artı (8) lansman kasada açılır, şube müdürü açamaz (403), hedef dışı şube kapalı tutulur, geri alma kasayı birebir eski hâline döndürür, geri alınan lansman zamanlayıcıyla yeniden açılmaz, günü gelen açılır, ileri tarihli beklemede kalır, iptal geri alır, ürünsüz lansman 400; (9) bölge sorumlusu atanınca bölgenin şubeleri görünür ve düzenlenir, başka bölgenin şubesi 404, başka bölgeye görev 403, `/me/branches` yalnız bölgenin şubeleri, bölgeyi ağ yöneticisi dışındakiler değiştiremez (403), üst bölge sorumlusu alanların şubelerini alır, sorumluluk kalkınca kapsam geri daralır. `test/rls-coverage.e2e-spec.ts` 3/3.
- Web tip denetimi: hatasız.
- Web bütün takım (`vitest run`): 346 dosya, 3430 testten 3429 geçti. Düşen test `kabuk2.test.tsx`'te "menü sayfalarının açıklaması var" testiydi; açıklamasız satır oranı %10'u aşıyordu, "Şube ağı" satırına açıklama eklendi. Ardından `kabuk2.test.tsx`, `rehber.test.tsx`, `design.test.tsx` ve `network.test.ts` yeniden koşuldu: 4 dosya, 47/47 geçti. Son olarak finans seçicisi de bölge kırılımlı yapıldı; ardından web tip denetimi hatasız, finans testleri ve aynı dört dosya birlikte koşuldu: 16 dosya, 139/139 geçti.

### Son birleştirmeden sonra (ortak dal `a1459f13`)

- Çakışma çıkmadı; `guides.ts` TOURS satırında `PART_AG_TOURS` var, satır sonunda `;` yok.
- Sunucu tip denetimi hatasız; birim 245 takım, 2316/2316 geçti; veritabanı (`network-ag` + `rls-coverage`) 12/12 geçti.
- Web tip denetimi hatasız. Web bütün takım: 350 dosya, 3461 testten 3448 geçti, 13 düştü:
  - `i18n.test.ts` (7 test): 60 sarılmamış metin (`ColumnMapper.tsx`, `AssistantPanel.tsx`, `HelpBubble.tsx`; hiçbiri bu dalın dosyası değil) ve her dilde 18 çevirisi eksik menü metni. Bunlardan ikisi bizimdi ("Şube ağı" ve açıklaması); altı dile eklendi, eksik 16'ya indi. Kalan 16 başka ekiplerin menü satırları (eğitim, merkez ofis, müşteri uygulaması, toplu fatura, öneri...).
  - `posCatalogExtras.test.tsx` ve `PosScreenD1c.test.tsx`: bu dal dokunmadı; tek başına koşulunca 2 dosya, 31/31 geçti (yük altında zamanlama).
  - Rehber ve tasarım testleri bütün takım içinde geçti.

## Göç

- `20270301151100_ag_lansman_kasa`: `product_launches`'a `auto_live`, `live_at`, `live_by_name`, `pos_before`; zamanlayıcı için `product_launch_due_account_ids()` (SECURITY DEFINER, PUBLIC'ten geri alınmış, uygulama rolüne yetki).
- `20270301151000_ag_sube_agi`: 10 tablo, hepsi `ENABLE` + `FORCE ROW LEVEL SECURITY` + `tenant_isolation`; `tenant-filter.ts` kaydı. Belge zamanlayıcısı için `branch_document_account_ids()` (SECURITY DEFINER, PUBLIC'ten geri alınmış; uygulama rolüne `scripts/apply-app-role.js` ile yetki).

## Çakışma beklenen dosyalar (yalnız ekleme yapıldı)

`apps/api/prisma/schema.prisma` (yeni modeller; son birleştirmede k-iletisim/k-mobil eklemeleriyle aynı yere düştü, ikisi de korundu), `apps/api/src/db/tenant-filter.ts`, `apps/api/src/audit/audit.ts`, `apps/api/src/app.module.ts`, `apps/api/scripts/apply-app-role.js`, `apps/web/src/pages/panel/PanelLayout.tsx` (Yönetim'de "Şubeler"in altına bir satır), `apps/web/src/routes.tsx`, `apps/web/src/lib/guides.ts`, `apps/web/src/pages/panel/BranchFilter.tsx` (isteğe bağlı `regions` ve `RegionBranchSelect`), `SalesPage.tsx` ve `ReportsPage.tsx` (seçici bileşen adı), `access/access.service.ts` (bölge şubeleri), `pages/panel/stock/common.tsx`, `pages/panel/finance/common.tsx`, `purchasing/PurchasingPage.tsx`, `finance/CashClosingPage.tsx`, `finance/BankAccountsPage.tsx`, `finance/ChequesPage.tsx`, `lib/navDescriptions.ts`, `deploy/docker-compose.yml`, `deploy/.env.example`, `deploy/api.env.example`.

## Yapılmayanlar

- Belge hatırlatması e-posta/telefon kanalını bildirim tercihine bırakır; gerçek posta sağlayıcısıyla denenmedi (kodla kapanmaz).
- Lansmanın kasada açıldığı gerçek bir terminalde denenmedi; doğrulama veritabanı durumu ve hazırlık denetimi üzerinden.
- Az sayıda elle kurulmuş şube seçimi (ör. stok zaman çizelgesi, parti sayfası içindeki ikinci seçim, düzenli gider ayrıntısı) eski düz listede kaldı; `BranchTextField`'e bir satırla geçer.
- Sayfa tarayıcıda gözle denenmedi.
