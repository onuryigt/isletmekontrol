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

## Testler

- Sunucu tip denetimi (`tsc --noEmit`, 8 GB): hatasız.
- Sunucu birim testleri (`--selectProjects unit`, son birleştirmeden sonra): 238 takım, 2277/2277 geçti, 11 anlık görüntü (yeni `src/network/network.spec.ts` dahil).
- Veritabanı testleri (PG 54461, son birleştirmeden sonra): 2 takım, 10/10 geçti. `test/network-ag.e2e-spec.ts` 7/7 (tek şube 403; bölge/format/profil/durum geçmişi ve hesap yalıtımı; bölge cirosu; açılış şablonu ve görev eşzamanlaması; belge uyumu, dosya, bildirim ve yenilemede yeniden uyarı; lansman hedefi, bağlanabilir kasa ürünleri, otomatik ve elle hazırlık; toplu görev, yönetici kapsamı, hatırlatma, başka hesap boş). `test/rls-coverage.e2e-spec.ts` 3/3 geçti.
- Web tip denetimi (`tsc --noEmit`): hatasız.
- Web (`vitest run src/lib/rehber.test.tsx src/design/design.test.tsx src/lib/network.test.ts src/pages/panel/sales.test.tsx src/pages/panel/reports.test.tsx`): 5 dosya, 61/61 geçti. Rehber testi (menüdeki her satırın elle yazılmış turu) ve tasarım testi (sabit renk yok) geçiyor. Web'in bütün test takımı koşulmadı.

## Göç

- `20270301151000_ag_sube_agi`: 10 tablo, hepsi `ENABLE` + `FORCE ROW LEVEL SECURITY` + `tenant_isolation`; `tenant-filter.ts` kaydı. Belge zamanlayıcısı için `branch_document_account_ids()` (SECURITY DEFINER, PUBLIC'ten geri alınmış; uygulama rolüne `scripts/apply-app-role.js` ile yetki).

## Çakışma beklenen dosyalar (yalnız ekleme yapıldı)

`apps/api/prisma/schema.prisma` (yeni modeller; son birleştirmede k-iletisim/k-mobil eklemeleriyle aynı yere düştü, ikisi de korundu), `apps/api/src/db/tenant-filter.ts`, `apps/api/src/audit/audit.ts`, `apps/api/src/app.module.ts`, `apps/api/scripts/apply-app-role.js`, `apps/web/src/pages/panel/PanelLayout.tsx` (Yönetim'de "Şubeler"in altına bir satır), `apps/web/src/routes.tsx`, `apps/web/src/lib/guides.ts`, `apps/web/src/pages/panel/BranchFilter.tsx` (isteğe bağlı `regions` ve `RegionBranchSelect`), `SalesPage.tsx` ve `ReportsPage.tsx` (seçici bileşen adı).

## Yapılmayanlar

- Bütün sayfalardaki şube seçicileri bölge kırılımına geçirilmedi; yalnız Satışlar ve Raporlar. Diğerleri `RegionBranchSelect`'e bir satırla geçer.
- Bölgeye göre yetki (bölge müdürü yalnız kendi bölgesini görsün) yok; kapsam bugünkü işletme/şube kapsamıyla çalışır. Bölge sorumlusu bilgi alanıdır.
- Lansman günü gelince ürünün kasada kendiliğinden satışa açılması yok; "Satışa aç" durum işaretidir, fiyat/menü değiştirmez.
- Belge hatırlatması e-posta/telefon kanalını bildirim tercihine bırakır; gerçek posta sağlayıcısıyla denenmedi (kodla kapanmaz).
- Sayfa tarayıcıda gözle denenmedi; doğrulama tip denetimi, birim ve veritabanı testleriyle.
