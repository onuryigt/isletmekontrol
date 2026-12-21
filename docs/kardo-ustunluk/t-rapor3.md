# Kardo üstünlük turu, ikinci dalga: rapor3

Kapsam: `denetim-c.md` 1. bölüm satır 2, 3, 18, 19, 32, 33 ve 4. bölümdeki ilgili hükümler ("Stok nabzı Eşit", "Rapor Dosyaları Biz", "Ciro Biz"). Kardo'ya tarayıcıyla girilmedi. Kaynak olarak denetim ve ilk tur raporları kullanıldı.

Göçler (aralık 20270301132000–132999):
- `20270301132000_report_files_subscriptions`: `report_files`, `report_subscriptions`, `report_deliveries` tabloları ve `report_job_account_ids()` zamanlayıcı fonksiyonu (SECURITY DEFINER, PUBLIC'ten geri alındı).
- `20270301132500_report_shortcuts_royalty`: `report_shortcuts` ve `branch_royalty_rates` tabloları.

Bütün yeni tablolarda RLS, FORCE ve `tenant_isolation` var. `tenant-filter.ts` kaydı ve `apply-app-role.js` GRANT'leri eklendi. `report_deliveries` için uygulama rolünden UPDATE, DELETE ve TRUNCATE yetkisi geri alındı; tablo yalnız ekleme kabul ediyor.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| C-2 Raporlar › Rapor Dosyaları + e-posta aboneliği | Arka planda XLSX hazırlama ve dosya listesi; rapor aboneliği (alıcılar, önizleme, teslim kaydı) | Yalnız anında indirme vardı; abonelik yoktu | `apps/api/src/report-delivery/*`, `apps/web/src/pages/panel/report-delivery/*`, `apps/web/src/lib/reportDelivery.ts`, rapor sayfasında "Arka planda hazırla" | **Kapandı, biz.** İki yol da var: anında indirme ve arka planda dosya. Dosyada durum ve hata metni görünür, 7 gün sonra kendiliğinden silinir, süzgeçler dosyaya aynen taşınır. E-posta gönderimsiz birebir önizlenir; alıcı başına atlanma nedeni gösterilir. Deneme gönderiminde 60 sn sınırı var. Teslim kaydı alıcı başına tutulur ve değiştirilemez. Aynı dönem iki kez gönderilmez. Alıcılar şube yetkisine göre süzülür; dış adres izin ister. Her işlem denetim kaydına düşer. |
| C-3 Anasayfa › Stok nabzı | Satış / fire / ikram / personel tüketimi ayrımı, maliyet, "maliyet bilinmiyor" notu | Stok değeri, kritik ürün, haftalık zayi, eksik reçete | `apps/api/src/overview/pano-home.ts`, `pano-home.service.ts`, `GET overview/stock-pulse`, `apps/web/src/pages/panel/pano/PanoPeopleCards.tsx`, `PanoSection.tsx` | **Kapandı, biz.** Seçilen dönem ve şube için dört satır var; her satırda liste fiyatı ve reçeteli maliyet görünür. "N/M kalemin maliyeti biliniyor" kapsaması, maliyeti bilinmeyen ilk üç kalemin adı ve reçeteye bağlantı eklendi. Her satır aynı dönem ve şubeyle ilgili rapora bağlanır. Kritik seviye uyarısı korundu. |
| C-18 Ciro (`/franchises/revenue-report`) | Ayrı şube gelir sayfası, servis ve zayi sütunları, tazelik rozeti, menü kısayolu | `branches` raporunda bu sütunlar ve rozet yoktu; menü kısayolu da yoktu | `sales-depth.service.ts` (şube raporu), `SalesReportPage.tsx` ("Güncel · ss:dd" rozeti, tıklayınca yenilenir), `PanelLayout.tsx` "Ciro" satırı (yalnız şubeli işletme) | **Kapandı, biz.** Servis ücreti, zayi, önceki döneme göre değişim, rozet ve Excel aynı ekranda. Menüde tek tıkla açılıyor; tek şubeli işletmede görünmüyor. |
| C-19 Anasayfa › izinler, doğum günleri, canlı rozet, son muhasebe kayıtları | Dört kart ve rozet | Yalnız "İzinli" durumu ve 5 dakikalık tazeleme vardı | `GET overview/people`, `GET overview/recent-entries`, `PanoPeopleCards.tsx` (`LeavesCard`, `BirthdaysCard`, `RecentEntriesCard`, `LiveBadge`) | **Kapandı, biz.** İzinler kartında bu haftanın onaylı izinleri, bugün izinli olanlar ve bekleyen talepler var; LEAVE_APPROVE kapsamına göre süzülür. Doğum günlerinde yalnız gün ve ay gösterilir; yıl ve yaş uçtan hiç dönmez. Canlı rozet tıklayınca bütün panoyu tazeler, kasa verisi gecikince uyarı rengine döner. Muhasebe kartında fatura, ödeme, tahsilat, irsaliye ve gider son 8 kayıt olarak tek listede; para yönü ve belge durumu yazar. |
| C-32 Menüde görünmeyen raporlar | Personel demografisi, şube satış adetleri, royalty, olağandışı ikram, personel-saat başı satış | Hiçbiri yoktu | `apps/api/src/sales/network-reports.ts`, `report-network.controller.ts`, `dto.ts`, `RoyaltyRatesDialog.tsx` | **Kapandı.** Ayrıntı: (a) Personel-saat başı satış giriş-çıkıştan molalar düşülerek hesaplanır; personel ya da şube kırılımı seçilir. Biz iyiyiz. (b) Olağandışı ikramda eşik ayarlanır (katsayı ve en az tutar). Her satır nedenini yazar ve kalem dökümüne bağlanır. Biz iyiyiz. (c) Şube satış adetleri ürün × şube matrisi olarak gelir; adet ya da tutar seçilir. Eşit ya da biz. (d) Personel demografisi yalnız toplu sayı gösterir; 3 kişinin altındaki grup ve onu ele verecek komşu grup gizlenir. Biz iyiyiz. (e) Royalty şube başına oranla hesaplanır; oranı değiştirmek izin ister ve işlem geçmişine yazılır. Eşit (oran tarihli değil). |
| C-33 Raporlar › kısayollar (`report_shortcuts`) | Kişinin kendi rapor kısayolları | Sabit kısayol ızgarası vardı | `ReportShortcutStar.tsx`, `PanoShortcuts.tsx`, `apps/web/src/lib/reportShortcuts.ts`, `GET/POST/DELETE /report-shortcuts` | **Kapandı, biz.** Kısayol süzgeçlerle birlikte kaydedilir ve kişiye özeldir (sunucuda, RLS ile). Panoda önce gelir, oradan kaldırılabilir. Kişi başına en çok 24 kısayol. |
| 4. bölüm: rapor "Stok nabzı Eşit" | | | C-3 ile | Kapandı, biz |
| 4. bölüm: rapor "Rapor Dosyaları Biz" | | Abonelik ele alınmamıştı | C-2 ile | Kapandı, biz |
| 4. bölüm: rapor "Ciro Biz" | | Sütunlar, rozet ve kısayol eksikti | C-18 ile | Kapandı, biz |

Kapanan madde: 6 denetim satırı ve 3 hüküm düzeltmesi. Açık kalan madde yok; sınırlar aşağıda.

## Yapılmayanlar ve sınırlar

- **Abonelik e-postasında dosya eki yok.** Mevcut posta tipi ek taşımıyor; özet e-postanın içinde HTML ve düz metin olarak gidiyor. Ek için posta altyapısının değişmesi gerekir.
- **Gerçek e-posta sağlayıcısıyla gönderim denenmedi.** Testler bellek içi ve sahte hata veren sağlayıcıyla koştu.
- **Zamanlayıcı ancak `SCHEDULED_NOTICES_INTERVAL_MINUTES` tanımlıysa çalışır.** Haftalık özetteki düzenle aynı.
- **Stok nabzında maliyet bugünkü maliyetle hesaplanıyor.** Son alış fiyatı ve reçetenin bugünkü hali kullanılıyor, dönemin kendi maliyeti değil; mevcut personel tüketimi raporu da aynı yöntemi kullanıyor.
- **Zayi satırında satış değeri yok.** Stok kartlarında liste fiyatı bulunmuyor.
- **Stok modülü kapalıyken** stok nabzı kartı hiç görünmüyor.
- **Royalty oranı tarihli değil.** Tek güncel oran tüm dönemlere uygulanıyor.
- **Personel-saat başı satış** fiş ile personeli `staff_membership_id` üzerinden eşliyor. Eşleşmeyen kasa kullanıcısının cirosu yalnız şube kırılımında görünüyor.
- **Doğum günleri kartı bilerek PERSONNEL_VIEW istiyor.** Daha geniş görünürlük ürün kararı.
- **Eski "Faturalar" pano kartı yerinde duruyor.** Yeni muhasebe kartıyla kısmen örtüşüyor; birleştirilip birleştirilmeyeceği kabuk ve ürün kararı.
- **Ekranlar tarayıcıda gözle denetlenmedi.** Dar ekran davranışı yalnız bileşen testleri ve düzen koduyla doğrulandı.

## Sınama

Son durumda, birleşik çalışma kopyasında lider tarafından koşuldu. Bütün komutlar `agir.sh` kuyruğundan geçti.

- `apps/api`: `npx tsc --noEmit -p tsconfig.json`, çıkış 0.
- `apps/web`: `npx tsc --noEmit -p tsconfig.json`, çıkış 0.
- `apps/web`: `npx vitest run src/pages/panel/report-delivery src/pages/panel/pano src/pages/panel/sales-reports src/pages/panel/navMenu.test.tsx src/pages/panel/shell.test.tsx src/pages/panel/phase51.test.tsx src/pages/panel/overview.test.tsx src/pages/panel/reports.test.tsx`: 13 dosya, 169/169 geçti.
- Veritabanlı testler, PG_PORT=54433, `--selectProjects db`, dosyalar `report-delivery`, `report-network`, `pano-home`, `sales-depth`, `rls-coverage`, `phase51` (`.e2e-spec.ts`): 6 dosya, 105/105 geçti.
- Birim testleri, `jest --selectProjects unit`, dosyalar `src/overview/pano-home.spec.ts`, `src/report-delivery/digest.spec.ts`, `src/overview/period-range.spec.ts`: 3 dosya, 19/19 geçti.

## Bizde zaten daha iyi olanlar

- Anında Excel, CSV, PDF dışa aktarma ve yazdırma. Arka planda dosya hazırlama bunlara ek bir seçenek.
- Pano dağılım kartları rapor uçlarıyla besleniyor; panoyla rapor aynı sayıyı gösteriyor.
- Pano KPI'larında önceki döneme göre değişim ve aynı saate kadar kıyas.
- Şube raporunda önceki döneme göre değişim.
