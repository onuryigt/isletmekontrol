# Kardo yeni panel site şeması ↔ bizim ürün: satır satır eşleşme

**13 Aralık, 51–57 sonrası son güncelleme:** dördüncü dalganın yedi fazı (51 pano, kabuk, rehberler, yenilikler; 52 yerel kasa ajanı ve veri API'si; 53 telefonda yönetici ekranları; 54 hesap, ayarlar, destek, işlem geçmişi; 55 e-Belge, fatura eşleşmeleri, sadakat; 56 asistan, kredi, MCP, vardiya önerisi; 57 cila 5) `origin/main` üzerinde koda karşı yeniden okundu. Bütün kısmi ve eksik satırlar tek tek denetlendi, 20 "var" satırı yerinde mi diye yoklandı (gerileme yok). Kardo Loyalty'nin abonelik sonrası 9 sayfası eklendi (231 satır). Açık satırlarda kalan iş yalnızca kendi satış ekranımızla kapanıyorsa "eksik olan" sütunu `[POS'a bağlı]` ile başlar. Kardo Destek iki satırı bizdeki destek talebi ekranı geldiği için "kapsam dışı"ndan "var"a alındı.

Hazırlanış: 13 Aralık 2026. Güncelleme: 13 Aralık 10:00 UTC, 36–50. fazların hepsi koda karşı satır satır yeniden okundu; Onur'un kuralıyla bizim sayfa Kardo'nunkinden daha iyiyse "var" sayıldı. Yalnızca okuma yapıldı; Kardo'dan kod, metin ya da görsel alınmadı, karşılaştırma yetenek düzeyindedir.

## Kaynaklar

- **Kardo şeması:** `canli-envanter/yeni-panel/00-site-semasi.md` (bölüm 2 sayfa ağacı, 3 pencereler, 4 kayıt türleri, 5 ilişkiler, 6 desenler, 11 ek bulgular). Ayrıntı için aynı klasördeki 05, 08 ve 11 numaralı dosyalara bakıldı.
- **Bizim hedef listemiz:** `final-hedef-listesi.md` (R, P, S, M, T, K, G, B kodları; fazlar 37–54 ve POS-1…10).
- **Bizim ürün:** `/home/claude/isletmekontrol`, çalışma ağacındaki `entegrasyon-dalga3` dalı (36–50. fazların hepsi dahil; 40, 42, 46 ve 50 ana dala alınıyor). Bakılan yerler: `apps/web/src/routes.tsx`, `apps/web/src/pages/panel/PanelLayout.tsx`, `apps/web/src/pages/**`, `apps/api/src/**` denetleyicileri, `apps/api/prisma/schema.prisma`, `docs/asama-*.md`, `docs/derinlik-*.md`.

## Okuma kılavuzu

- **Durum:** **var** = aynı işi gören ekranımız var ve derinliği yeterli · **kısmi** = ekran var, Kardo'daki alan/süzgeç/pencere/işlemin belirgin bir kısmı yok (eksik sütununda yazılı) · **eksik** = karşılığı yok · **kapsam dışı** = Kardo'nun kendi ticari sayfası (bizdeki eşdeğeri varsa yazıldı).
- **Satır öneki:** öneksiz = Kardo sol menüsündeki giriş (106 adet) · `·` = menü dışı, ayrı yolu olan sayfa · `↳` = aynı sayfanın sorgu parametreli ya da sekmeli görünümü.
- **Bizdeki karşılık:** web yolu ve dosya; dosyalar `apps/web/src/pages/` altına göre yazıldı (ör. `panel/ReceiptsPage.tsx`). Karşılık yoksa "—"; yanında yazan "benzeri" notu eşdeğer değil, yalnızca üzerine kurulacak mevcut parçadır.
- **Faz / madde:** final listedeki kod ve faz. "bitti" = o faz bu dalda var. Listede olmayan iş "YENİ (N…)" ile işaretli; N kodları bu dosyanın sonundaki öneri tablosuna bakar.
- Kardo'da "kilitli / görülemedi" olan sayfalarda fark sütununda "Kardo'da görülemedi; kendi tasarımımızla" yazar.

---

## 2.1 Çerçeve ve üst düzey sayfalar

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Anasayfa (Gösterge Paneli) | `/` | `/panel` (`panel/OverviewPage.tsx`, `pano/PanoSection.tsx`: dönem satışı, personel maliyeti, haftalık eğilim, kasa verisi tazeliği, stok nabzı, son faturalar, durum akışı, kısayollar; `DailyOverview.tsx`, `TeamToday.tsx`, `AttentionList.tsx`); tam sayfa akış `/panel/akis` (`pano/ActivityPage.tsx`) | var | — | G1–G3 (Faz 51 bitti) | Pano satış verisi olmasa da "şu an içeride, geç kalanlar, bekleyen onaylar" ile dolu açılır ve dikkat isteyenleri tek listede toplar. |
| ↳ Anasayfa — dönem görünümü | `/?period=…&from=…&to=…` | `/panel?donem=…&bas=…&bit=…&sube=…` (`panel/pano/PanoSection.tsx`; API `GET /overview/period`) | var | Onur'un kuralıyla var: Bugün, Dün, Bu hafta, Geçen hafta, Bu ay, Geçen ay ve en fazla 92 günlük özel aralık; seçim adreste ve bütün kartlara uygulanır, önceki eşit dönemle (bugün içeren dönemde aynı saate kadar) karşılaştırılır | G3, G5 (Faz 51 bitti) | Seçilen dönem adreste kalır ve bütün kartlar aynı aralığı önceki dönem farkıyla gösterir. |
| Kampanya (yıl sonu abonelik teklifi) | `/settings/subscription/year-end-campaign` | eşdeğer: `/fiyatlar` (`site/PricingPage.tsx`), `/panel/abonelik` (`panel/BillingPage.tsx`) | kapsam dışı | Kardo'nun kendi teklifi | — | Teklif menüde yer kaplamaz; fiyat, dönem ve modül değişimi abonelik sayfasında tek yerde, şube başı fiyatı açık yazılı durur. |
| Ciro (Şube Gelir Raporu) | `/franchises/revenue-report` | `/panel/satis-raporlari/branches` "Şube ciroları" (`panel/sales-reports/SalesReportPage.tsx`); şubeye tıklayınca o şubenin gün defteri (`/panel/satis-raporlari/ledger?branchId=…`); `/panel` şube tablosu (`panel/DailyOverview.tsx`) | var | Onur'un kuralıyla var: bizim şube tablosu ikram, iptal, iade, kişi, ortalama hesap ve ödeme tipini de verir; servis ücreti ve atık şubeye inince gün defterinde görünür | S9 (Faz 38 bitti) | Şube satırında ciro hedefine göre gerçekleşme ve personel maliyeti oranı da görünür. |
| · Şube günlük raporu | `/franchises/daily-report` | `/panel/finans/raporlar` günlük özet (`panel/finance/FinanceReportsPage.tsx`); gün gün ikram, servis, iptal ve atık: `/panel/satis-raporlari/ledger` "Gün defteri" (`panel/sales-reports/SalesReportPage.tsx`) | var | Kardo'da görülemedi (yalnız merkez ofis hesabı); günlük özette ciro, gider, kasa farkı ve artık fire maliyeti (kutu, sütun, gün ayrıntısında zayi listesi) var; ikram ve satış atığı gün defterinde | M7 (Faz 47 bitti); S8 (Faz 38 bitti); fire maliyeti Faz 57 bitti | Günlük özet merkez hesabı şartı olmadan her şube müdürüne kendi kapsamıyla açılır ve güne tıklayınca şube şube ayrıntı verir. |
| POS Onay Talepleri | `/pos-action-requests` | — (benzeri: şüpheli işlem incelemesi `/panel/fisler`, `panel/ReceiptAlerts.tsx`; birleşik onay kutusu `/panel/onaylar`, `panel/ApprovalsPage.tsx`) | eksik | [POS'a bağlı] Kendi satış ekranına bağlı; onay kutusunda satış işlemi talebi türü yok | K6, R8 (POS-4) | Talep bildirimden tek dokunuşla yanıtlanır, ret ve onayın sebebi işlem kaydına yazılır, yanıtsız talep süresi dolunca kendiliğinden kapanır. |
| Mesai / Mola QR | `/shift-qr` | `/kiosk` (`kiosk/KioskPage.tsx`); cihaz yönetimi `/panel/giris-cikis/kiosk` (`panel/KiosksPage.tsx`) | var | — | P18, P19 (Faz 41 bitti) | Kiosk eşleştirme koduyla bağlanır ve hangi tabletin sessiz kaldığı panelden izlenir. |
| ↳ Mesai / Mola QR — mesai modu | `/shift-qr?mode=shift` | `/kiosk` "Giriş / çıkış" kipi (dönen QR ve dört haneli kod), okutma `/m/qr` (`staff/QrScanPage.tsx`) | var | — | P18, P19 (Faz 41 bitti) | Kod saniyeler içinde yenilenir ve şube konum çemberiyle birlikte denetlenir; ekran görüntüsüyle giriş yapılamaz. |
| ↳ Mesai / Mola QR — mola modu | `/shift-qr?mode=break` | `/kiosk` "Mola başlat / bitir" kipi (`kiosk/KioskPage.tsx`, API `/kiosk/qr?mode=break`); mola hakkı kuralları `/panel/mesai-kurallari` (`panel/AttendanceRulesPage.tsx`) | var | — | P18, P21, P22 (Faz 41 bitti) | Mola QR'ı mola türünü (ücretli/ücretsiz) sorar ve süre aşımında çalışana ve yöneticiye bildirim gönderir. |
| Cari Hesap / Müşteriler | `/customers` | `/panel/finans/musteri-isletmeler` (`panel/finance/PartiesPage.tsx`, müşteri cari kartı, bakiye ve vade süzgeci) | kısmi | [POS'a bağlı] Müşteri cari kartı, bakiye ve tahsilat var; satış ekranından veresiye satış, veresiye sınırı ve fişe bağlı bakiye yok (kendi satış ekranına bağlı) | M11, R12 (Faz 48 bitti); K10 (POS-8) | Müşteri kartında veresiye sınırı ve eksiye düşme izni ayrı yetkiyle verilir, her bakiye değişimi fişe bağlanır. |
| · POS müşterisi detayı | kayıtta yok | `/panel/finans/cariler/:id` (`panel/finance/PartyDetailPage.tsx`: özet, belgeler, tahsilatlar, ekstre) | kısmi | [POS'a bağlı] Kardo'da görülemedi; kendi tasarımımızla. Cari ekstre ve yazdırma var; ekstre satırları faturaya bağlı, kasa fişine bağlı değil | R12 (Faz 48 bitti); K10 (POS-8) | Ekstre satırından ilgili fişe tek tıkla geçilir ve dönem sonu bakiye mutabakatı PDF olarak alınır. |
| Kardo Loyalty | `/loyalty/promo` | Sadakat modülü (`LOYALTY`, Faz 55): kapalıyken menüde kilitli görünür, `/panel/ayarlar/moduller` kartından açılır; sayfalar 2.10'da | var | Kardo'nun tanıtım sayfası abonelikten sonra menüden kalktı; sayfa sayfa eşleşme 2.10'daki Loyalty satırlarında | N1 (Faz 55 bitti) | Sadakat programı müşteri carisiyle aynı kayıtta tutulur; puan ve veresiye tek müşteri ekranında görünür. |
| Personel İndirimleri | `/staff-discounts` | — | eksik | [POS'a bağlı] Personel puan cüzdanı ve ücretsiz alım yok (kendi satış ekranına bağlı) | K11, R17 (POS-9) | Personel kalan puanını ve alabileceği ürünleri telefonundaki personel ekranında (`/m`) görür; puanı yetmeyen ürün gizlenmez, "kaç puan eksik" yazar. |
| Rehberler | `/guides` | `/panel/rehberler` (`panel/help/GuidesPage.tsx`: kurulum adımları, 15 sayfa turu, durum, Başlat / Devam et / Yeniden izle); tur balonu ve öneri kutusu bütün panelde | var | — | N10 (Faz 51 bitti) | Tur yalnızca kişinin yetkisi olan sayfaları gösterir ve "Geri" adımı vardır. |
| Kardo Destek (Destek Talepleri) | `/support/tickets` | `/panel/destek` (`panel/support/SupportPage.tsx`); kullanıcı menüsü ve yardım sayfasında "Destek talebi aç"; yönetim tarafı `/yonetim/destek` | var | Onur'un kuralıyla var: talep açma, durum, yazışma, ek dosya; açık olan sayfa talebe kendiliğinden eklenir | G8 (Faz 54 bitti) | Talep açılırken bulunulan sayfa, hesap ve tarayıcı bilgisi kendiliğinden eklenir; kullanıcıdan tekrar sorulmaz. |
| · Destek talebi detayı | kayıtta yok | `/panel/destek/:id` (`panel/support/SupportTicketPage.tsx`, `SupportThread.tsx`) | var | Kardo'da görülemedi; kendi tasarımımızla: yazışma, ek, kapatma; gelen e-posta yanıtı talebe yazılır (`POST /support/inbound-email`) | G8 (Faz 54 bitti) | Talep yazışması e-postayla da sürer, panele girmeden yanıtlanabilir. |
| Yenilikler | `/yenilikler` | `/panel/yenilikler` (`panel/help/ReleaseNotesPage.tsx`: arama, tür, kapsam, modül ve okunmamış süzgeçleri adreste, "Dene" bağlantısı, tümünü okundu say); menüde "N yeni" rozeti; içerik `/yonetim/yenilikler` | var | — | N11 (Faz 51 bitti) | Yenilik kartı ilgili sayfaya "dene" bağlantısı verir ve yalnızca hesabın açık modüllerine ait olanlar öne çıkar. |
| · Yenilik detayı | `/yenilikler/<kimlik>` | `/panel/yenilikler/:slug` (`panel/help/ReleaseNotesPage.tsx`) | var | — | N11 (Faz 51 bitti) | Detayda değişikliğin hangi yetkiyi ve modülü ilgilendirdiği yazar. |
| Satış Ekranına Git → eski uygulama girişi | eski uygulama `/isletme/giris` | — | eksik | [POS'a bağlı] Kendi satış ekranımız yok | K4 (POS-2) | Satış ekranına aynı oturumla geçilir; ikinci kez e-posta ve şifre istenmez. |
| Ayarlar | `/settings` | `/panel/ayarlar` (`panel/settings/SettingsHubPage.tsx`, `settingsIndex.ts`: tek giriş, on sekme, arama, her ayarın etkilediği düzey, son ayar değişiklikleri); komut paleti ayarları da bulur; modül ayar sayfaları yerinde | var | — | G9 (Faz 54 bitti) | Ayarlar tek sayfada aranabilir ve her ayarın yanında hangi şubeleri etkilediği yazar. |
| · Hesap › Profil | `/account` | `/panel/hesabim` (`panel/account/AccountPage.tsx`: profil fotoğrafı, ad soyad, telefon doğrulaması, e-posta durumu, üyelikler); personelde `/m/hesabim` | var | — | N13 (Faz 54 bitti); fotoğraf Faz 53 | Kişi birden çok işletmede çalışıyorsa tek hesapla hepsine girer ve profilini bir kez doldurur. |
| · Hesap › E-posta & Şifre (Güvenlik) | `/account/security` | `/panel/hesabim` güvenlik bölümü (`POST /me/password`, `POST /me/email-change`, `GET /me/sessions`, `DELETE /me/sessions/:id`, `GET /me/security-events`) | var | Onur'un kuralıyla var: parola ve e-posta değişimi (yeni adrese onay, eskiye bilgi), açık oturumlar ve cihazlar, tek tek ya da toplu kapatma, güvenlik olayları | N13 (Faz 54 bitti) | Güvenlik sayfasında açık oturumlar ve cihazlar listelenir, tek tıkla kapatılır. |

## 2.2 POS Ayarları — Menü (kategori, ürün, opsiyon, slot)

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Menü Yönetimi (liste, kategori ağacı) | `/products/categories` | — (benzeri: kasa eşleme kategorileri `/panel/kasa-merkezi`, `panel/PosHubPage.tsx`; kasadan gelen ürün listesi `/panel/stok/receteler` menü ürünleri sekmesi, `panel/stock/RecipesPage.tsx`) | eksik | [POS'a bağlı] Kendi menü, kategori ve ürün tanımı yok; ürünler yalnızca kasadan gelen adla biliniyor | K1 (POS-1) | Kasasını değiştirmeyen işletmede ağaç kasadan gelen ürünlerle eşlenerek dolar; ürün ikinci kez elle girilmez. |
| ↳ Menü Yönetimi — POS görünümü | `/products/categories/pos?parent=…` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | YENİ (N15); K1 (POS-1) | Panelde görülen kutucuk düzeni satış ekranında birebir aynıdır ve sürükleyerek sıralanır. |
| ↳ Menü Yönetimi — arşiv dahil | `?show_archive=true` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K1 (POS-1), G6 | Arşiv anahtarı bütün tanım listelerinde aynı yerde durur ve arşivden geri alma tek tıktır. |
| · Kategori detayı | `/products/categories/<kimlik>` | — (benzeri: kategoriye göre satış `/panel/satis-raporlari/sell-counts`, Faz 38) | eksik | [POS'a bağlı] Kategori tanımı yok; kategori yalnızca kasadan gelen addır | K1 (POS-1) | Kategori sayfasında ürünlerin son 30 gün satışı ve payı da görünür. |
| · Ürün detayı | `/products/categories/<kimlik>/products/<kimlik>` | `/panel/stok/receteler` kasa ürünü reçetesi (`panel/stock/RecipesPage.tsx`: malzemeler, opsiyon grupları, satış fiyatı, maliyet aralığı, marj, 90 günlük satış); `/panel/stok/maliyet` | kısmi | [POS'a bağlı] Reçete ve maliyet tarafı var; ürünün kendisi (ad, fiyat, KDV grubu, yazıcı, rapor grubu ataması) panelden tanımlanamaz | K1 (POS-1); reçete T10 ve maliyet M16 (Faz 50 bitti) | KDV grubu, yazıcı ve rapor grubu detay kartında da görünür (Kardo'da yalnız düzenleme formunda). |
| ↳ Ürün detayı — Menü Ürünü (set menü) hali | aynı yol | — (benzeri: reçete opsiyon grupları ve maliyet aralığı, Faz 50) | eksik | [POS'a bağlı] Set menü, slot ve alternatif grup yok; Faz 50 belgesi bunu POS aşamasına bıraktı | K7 (POS-5) | Set menünün maliyeti seçilen bileşenlere göre aralık olarak gösterilir. |
| · Toplu Fiyat Düzenle | `/products/categories/all-products` | — | eksik | [POS'a bağlı] Satış fiyatı kasada; panelden fiyat yazılmıyor (kendi satış ekranına bağlı) | K1 (POS-1) | Kaydetmeden önce eski-yeni fiyat farkı önizlenir, toplu değişiklik tek adımda geri alınır. |
| · Excel ile Toplu Fiyat Güncelleme | `/products/categories/bulk-update-prices` | — (benzeri: dosya önizlemesi `/panel/satis-kaynaklari`; stok ürün kartı içe aktarma önizlemesi `/panel/stok/urunler`, Faz 49) | eksik | [POS'a bağlı] Menü fiyatı tanımı yok (kendi satış ekranına bağlı) | K1 (POS-1) | Dosya yüklenince satır satır önizleme ve hatalı satır raporu çıkar; onaylanmadan hiçbir fiyat değişmez. |
| · Barkod Etiketleri | `/products/barcode-labels` | — (stok kartında barkod okuma ve ekleme var: `/panel/stok/urunler/:id`, `panel/stock/ProductDetailPage.tsx`) | eksik | [POS'a bağlı] Etiket şablonu ve etiket basımı yok | K1 (POS-1); T9 (Faz 49 bitti, yalnızca barkod okuma) | Etiket ölçüsü ve yazıcı şablonu işletme başına saklanır, son seçim hatırlanır. |
| · Tekrarlanan Barkodlar | `/products/recurring-barcodes` | Stok ürün kartında aynı barkod ikinci karta kaydedilemez, hangi üründe kayıtlı olduğu söylenir (API `stock-products.service.ts`, 409) | var | Onur'un kuralıyla var: Kardo tekrarı sonradan listeler, bizde stok kartında tekrar baştan engellenir (409); menü ürünü barkodu kendi satış ekranıyla (POS-1) gelir | YENİ (N15); T9 (Faz 49 bitti) | Aynı barkod kaydedilirken uyarı verilir; sorun sonradan aranacak bir listeye bırakılmaz. |
| · Ürün Rapor Grupları | `/products/report-groups` | `/panel/satis-raporlari/gruplar` (`panel/sales-reports/ReportGroupsPage.tsx`; API `/sales-report-groups`) | var | Fark yok: muhasebe grup kodu, arşiv ve geri alma var; satış sayıları, kalem dökümü, zaman kırılımı ve personel satış tablosunda süzgeç | S18 (Faz 38 bitti) | Rapor grubu satış raporlarında gerçekten süzgeç ve kırılım olur (Kardo'da tüketen rapor bulunamadı). |
| Ürün Opsiyonları | `/products/product-variants` | — (benzeri: reçetedeki opsiyon grupları, zorunlu/isteğe bağlı, varsayılan seçenek, kasadaki karşılık; `panel/stock/RecipesPage.tsx`) | eksik | [POS'a bağlı] Satış ekranında seçilen opsiyon tanımı yok; reçete grupları yalnızca stok düşümü ve maliyet için | K7 (POS-5); stok etkisi T10 (Faz 50 bitti) | Opsiyon grubunun asgari/azami seçim kuralı ve stok etkisi listede tek satırda okunur. |
| ↳ Ürün Opsiyonları — sekme/arşiv görünümü | aynı yol, sorgu parametreli | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K7 (POS-5), G6 | Sekme ve arşiv seçimi adreste tutulur, bağlantı paylaşılır. |
| · Ürün opsiyonu detayı | `/products/product-variants/<kimlik>` | — (benzeri: reçete seçeneğinin malzemeleri ve maliyete etkisi, `/panel/stok/receteler`) | eksik | [POS'a bağlı] Opsiyonun hangi ürünlerde kullanıldığını gösteren ayrı sayfa yok | K7 (POS-5); T10 (Faz 50 bitti) | Opsiyon öğesinin hangi ürünlerde kullanıldığı ve maliyete etkisi aynı sayfada görünür. |
| Menü Slotları | `/products/bundle-slots` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı; Faz 50'de POS aşamasına bırakıldı | K7 (POS-5) | Slot kopyalama onay ister ve kopyanın adı o anda düzenlenir. |
| ↳ Menü Slotları — arşiv dahil | aynı yol, arşiv parametresi | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K7 (POS-5), G6 | Arşivli slot bağlı olduğu set menüde uyarıyla görünür. |
| · Menü slotu detayı | `/products/bundle-slots/<kimlik>` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K7 (POS-5) | Bileşen satışları slot sayfasından rapora bağlanır. |

## 2.3 POS Ayarları — Salon, kampanya, indirim, ödeme, not

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Bölümler / Masalar | `/venue/sections` | — (benzeri: kasadan gelen masa ve bölüm adıyla masa raporu `/panel/satis-raporlari/tables`, Faz 38) | eksik | [POS'a bağlı] Masa ve bölüm tanımı yok; masa yalnızca fişten biliniyor (kendi satış ekranına bağlı) | K3 (POS-2) | Bölüm şubeye bağlıdır; çok şubeli işletmede şube seçmeden masa açılmaz. |
| ↳ Bölümler — arşiv dahil | `/venue/sections?show_archive=true` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K3 (POS-2), G6 | Açık adisyonu olan masa arşivlenemez, nedeni söylenir. |
| · Bölüm detayı (masalar) | `/venue/sections/<kimlik>` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K3 (POS-2) | Toplu masa açarken numara aralığı ve önek önizlenir. |
| · Kroki tasarımcısı | `/venue/sections/<kimlik>/designer` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K3 (POS-2) | Kroki taslak olarak kaydedilir ve "yayınla" denene kadar satış ekranı eski düzeni kullanır. |
| Masa Renkleri (zamanlayıcılar) | `/pos-settings/table-color-timers` | — (benzeri: açık adisyonların ne kadar süredir açık olduğu `/panel/satis-raporlari/open-checks`, Faz 38) | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K9 (POS-7) | Renk eşikleri bölüm başına ayrı tanımlanabilir (teras ve salon aynı hızda dönmez). |
| Kampanyalar | `/campaigns/pos-campaigns` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K8 (POS-6) | Kampanya silinmez, arşivlenir; geçmiş fişlerde hangi kampanyanın uygulandığı okunur. |
| · Kampanya detayı (koşullar) | `/campaigns/pos-campaigns/<kimlik>` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K8 (POS-6) | Koşul kaydedilmeden önce örnek sepet üzerinde sonucu gösterilir. |
| Happy Hour | `/discounts/happy-hours` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K8 (POS-6) | Gün-saat tablosu satış yoğunluk haritasının (`panel/SalesInsights.tsx`) üzerinde gösterilir; boş saat görülerek seçilir. |
| Süreli İndirimler | `/discounts/timed-discounts` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K8 (POS-6) | Bittiğinde indirimin getirdiği ciro ve verilen indirim tutarı özetlenir. |
| İndirim Türleri | `/pos-settings/discount-types` | — (indirim raporları var: `/panel/fisler`, `panel/ReceiptDiscounts.tsx`; kasadan gelen indirim adı ve nedenine göre `/panel/satis-raporlari/discounts`, Faz 38) | eksik | [POS'a bağlı] Tanımlı indirim türü, üst sınır ve kural yok; indirim adı yalnızca kasadan okunuyor (kendi satış ekranına bağlı) | K2 (POS-1) | İndirim türüne üst sınır ve "not zorunlu" kuralı bağlanır; sınırı aşan indirim onaya düşer. |
| ↳ İndirim Türleri — arşiv dahil | `?show_archive=true` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K2 (POS-1), G6 | Arşivli tür eski raporlarda adıyla görünmeye devam eder. |
| Ödeme Yöntemleri | `/pos-settings/payment-methods` | `/panel/finans/ayarlar` ödeme kalemleri (`panel/finance/FinanceSettingsPage.tsx`); kasa ödeme eşlemesi `/panel/kasa-merkezi` | kısmi | [POS'a bağlı] Yalnızca kapanış kalemi ve eşleme; satış ekranı davranışı (para üstü, çekmece, çıktı, entegrasyonsuz kapatma) yok | K2 (POS-1) | Tek ödeme yöntemi listesi hem satış ekranını hem kasa kapanışını besler; iki ayrı yerde tanım tutulmaz. |
| ↳ Ödeme Yöntemleri — arşiv dahil | `?show_archive=true` | `/panel/finans/ayarlar` (sekme, işletme ve arşiv görünümü adreste; arşivledikten sonra "Geri al") | kısmi | [POS'a bağlı] Arşiv görünümü Faz 57 ile adreste; kalan, ödeme yönteminin satış ekranındaki karşılığı (Ödeme Yöntemleri satırıyla aynı) | K2 (POS-1), G6; arşiv Faz 57 bitti | Arşivli kalem geçmiş kapanışlarda görünür, yeni kapanışta seçilemez. |
| Paket Servis Adresleri | `/delivery-addresses` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K10 (POS-8) | Telefon numarasıyla arayan müşterinin adresleri ve son siparişi tek ekranda açılır. |
| Ön Tanımlı Notlar | `/pos-settings/pre-defined-notes` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı (kalem notu yalnızca kasadan okunuyor, Faz 38) | K2 (POS-1) | Not kategoriye bağlanabilir; içecekte "az pişmiş" çıkmaz. |
| ↳ Ön Tanımlı Notlar — arşiv dahil | `?show_archive=true` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K2 (POS-1), G6 | Arşiv deseni ortaktır. |

## 2.4 POS Ayarları — Cihaz, yazıcı, numaratör, fiş, slider

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Tanımlı Cihazlar | `/pos-settings/devices` | — (benzeri: kiosk eşleştirme `/panel/giris-cikis/kiosk`, `panel/KiosksPage.tsx`; kasadan gelen cihaz adına göre kırılım `/panel/satis-raporlari/register`, Faz 38) | eksik | [POS'a bağlı] Satış terminali kaydı yok (kendi satış ekranına bağlı) | K9 (POS-7) | Cihaz kartında son sinyal ve sürüm görünür, kaybolan cihaz tek tıkla yetkisizleştirilir (kiosktaki desen). |
| Yazıcılar | `/pos-settings/printers` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K9 (POS-7) | Yazıcı eklerken deneme çıktısı alınır ve bağlantı sorunu panelde uyarı olarak görünür. |
| ↳ Yazıcılar — arşiv dahil | `?show_archive=true` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K9 (POS-7), G6 | Arşivlenen yazıcıya bağlı kategoriler listelenir ve yenisine taşınması istenir. |
| Numaratör Ekranları | `/pos-settings/order-status-boards` | — | eksik | [POS'a bağlı] Kardo'da kayıt yokken görüldü; kendi satış ekranına bağlı | YENİ (N8); POS | Numaratör hangi mutfak ekranını izleyeceğini seçtirir ve bağlantı için karekod verir (Kardo'da ikisi de yok). |
| · Numaratör TV ekranı | kayıtta yok | — | eksik | [POS'a bağlı] Kardo'da görülemedi; kendi tasarımımızla; kendi satış ekranına bağlı | YENİ (N8); POS | TV ekranı bağlantı kopunca "bağlantı yok" gösterir ve kendiliğinden yeniden bağlanır; pasif ekran düz hata sayfası vermez. |
| Fiş Şablonları | `/pos-settings/receipt-templates` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K9 (POS-7) | Etkin şablon açıkça seçilir ve şube başına farklı şablon atanabilir. |
| · Fiş Şablonu Editörü | `/pos-settings/receipt-templates/<kimlik>` | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | K9 (POS-7) | Editörde gerçek bir fişle canlı önizleme ve deneme çıktısı vardır. |
| Arka Ekran Slider | `/pos-settings/pay-screen-sliders` | — | eksik | [POS'a bağlı] Kardo'da kayıt yokken görüldü; kendi satış ekranına bağlı | K9 (POS-7) | Görsele başlangıç ve bitiş tarihi verilir; süresi dolan kendiliğinden kalkar. |

## 2.5 QR Menü

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Menüler (QR Menü) | `/pos-settings/qr-menu` | — | eksik | [POS'a bağlı] Kardo'da kilitli, görülemedi; kendi tasarımımızla; kendi menü tanımımıza bağlı | K11 (POS-9) | QR menü ürün ve fiyatı menü yönetiminden okur; ayrı bir menü kopyası tutulmaz. |
| Geri Bildirimler | `/pos-settings/qr-menu/feedback` | — | eksik | Kardo'da görülemedi; kendi tasarımımızla. Masa ve adisyona bağlanmayan misafir anketi (şube QR'ı + form) satış ekranı olmadan kurulabilir; denetim formu altyapısı (Faz 44) kullanılabilir | K11 (POS-9); POS dışı parça: `sadakat-qr-eksikleri.md` | Düşük puanlı geri bildirim şube müdürüne bildirim olarak düşer ve "ilgilenildi" diye kapatılır. |
| QR Ayarları | `/pos-settings/qr-menu/settings` | — | eksik | [POS'a bağlı] Kardo'da görülemedi; kendi tasarımımızla; masa tanımına bağlı | K11 (POS-9) | Masa QR'ları toplu PDF olarak basılır ve masa değişince kod değişmez. |
| QR Raporları | `/pos-settings/qr-menu/reports` | — | eksik | [POS'a bağlı] Kardo'da görülemedi; kendi tasarımımızla; QR menüye bağlı | K11 (POS-9) | Tıklanan ürünle satılan ürün yan yana gösterilir (bakılıp alınmayanlar). |

## 2.6 Entegrasyonlar

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| AI Ayarları | `/integrations/ai` | `/panel/yapay-zeka?sekme=ayarlar` (`panel/ai/AiSettingsTab.tsx`: sağlayıcı kartları, model tablosu, model sırası, özellik anahtarları, kişi başı kredi sınırı ve uyarı eşiği) | var | Onur'un kuralıyla var (Kardo'da alanlar pasif görüldü). Gerçek yapay zekâ sağlayıcısı sürücüsü yok (`AI_DRIVER` yalnız none/fake); sağlayıcı bağlanınca model listesi dolar | N3, G12 (Faz 56 bitti) | Asistanın hangi veriye eriştiği kişinin kendi yetki kapsamıyla sınırlıdır ve bu ayar ekranında okunur. |
| WEGS Ayarları | `/integrations/wegs-settings` | `/panel/finans/e-belge` entegratör ayarları (`panel/finance/EInvoicePage.tsx`; parola şifreli saklanır, "Bağlantıyı dene", ödeme şekli eşlemesi) | kısmi | Ekran ve ayar kaydı var; gerçek e-belge entegratörü sürücüsü yok (`EINVOICE_DRIVER` yalnız none/fake), bu yüzden canlıda hiçbir entegratöre bağlanılamıyor ve otomatik alma yok | N4 (Faz 55 bitti; sürücü açık) | Bağlantı kaydedilirken sınanır ve hata nedeni açık yazılır (kasa bağlantı merkezindeki "bağlantıyı dene" deseni). |
| Fatura Satır Eşleşmeleri | `/integrations/invoice-line-matches` | `/panel/finans/fatura-eslesmeleri` (`panel/finance/LineMatchesPage.tsx`: VKN + satır metni / barkod / tedarikçi stok kodu → stok kartı, birim, çarpan; "yalnızca eşlenmemiş", tek aday önerisi, arşiv); onaylı alış faturasından öğrenme | var | — | N5 (Faz 55 bitti); R13 (Faz 50 bitti) | Eşleşmeyen satırlar "yalnızca eşlenmemiş" süzgeciyle toplanır ve tek adayda öneri gösterilir. |

## 2.7 Personel Yönetimi

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Yönetici & Personel | `/shops` | `/panel/kisiler` (`panel/PeoplePage.tsx`, `PeopleDialogs.tsx`) | var | — | P1 (Faz 39, bitti) | Listede canlı durum (şu an işte, izinde), ayın saat özeti, belge uyarısı ve ayrılanlar sekmesi vardır. |
| · Personel detayı › Genel Bakış | `/shops/<kimlik>` | `/panel/kisiler/:id` (`panel/person/PersonDetailPage.tsx`, `WorkTabs.tsx`) | var | — | P5 (Faz 39, bitti) | Genel görünümde ay takvimi, dakiklik, son 6 ay ve kişinin maliyeti tek sayfada; her bölüm kendi izniyle açılır. |
| · Personel detayı › Hesap Ayarları | `/shops/<kimlik>/account` | `/panel/kisiler/:id?sekme=hesap` (`panel/person/AccountTab.tsx`); kişiye özel günlük mola hakkı `/panel/mesai-kurallari` (`panel/AttendanceRulesPage.tsx`); çalışma koşulları `?sekme=calisma-kosullari` (`panel/person/LeaveTermsTab.tsx`) | kısmi | [POS'a bağlı] Kalan: satış ekranı PIN'i ve günlük ücretsiz içecek hakkı. Kişi düzeyi planlama sınırları (çalışma şekli, haftalık hedef ve en çok saat, günlük en çok, dinlenme, üst üste gün, çalışabildiği günler, istasyon) Faz 56 ile Vardiyalar sekmesinde; mola hakkı Mesai kurallarında | P2 (PIN: POS); R17 (POS-9); P22 (Faz 41 bitti); N9 kişi düzeyi (Faz 56 bitti) | "Mesai aktif" kapatılınca yazılmış ileri tarihli vardiyaların sayısı söylenir, sessizce silinmez. |
| · Personel detayı › Kişisel Bilgiler | `/shops/<kimlik>/personal` | `/panel/kisiler/:id?sekme=ozluk` (`panel/person/ProfileTab.tsx`) | var | — | P3 (Faz 39, bitti) | Hassas alanlar ayrı izinle korunur ve çalışanın gönderdiği düzeltme yönetici onayından geçer. |
| · Personel detayı › Diğer Bilgiler | `/shops/<kimlik>/other` | `/panel/kisiler/:id?sekme=ozluk` (adres, banka, acil durum: `panel/person/ProfileTab.tsx`) | var | — | P4 (Faz 39, bitti) | Çalışan aynı bilgileri telefonundan görür ve düzeltme gönderir (`/m/dosyam`). |
| · Personel detayı › Shift Bilgileri | `/shops/<kimlik>/shifts` | `/panel/kisiler/:id?sekme=vardiyalar` (`panel/person/WorkTabs.tsx`: liste ve ay takvimi, "Yeni mesai", vardiyaya tıklayınca düzenleme, şubelere göre saat; Mesai planlama sınırları) | var | — | P5; Faz 57 bitti | Kişi başka şubelerde de çalışıyorsa toplam saati bütün şubelerle birlikte gösterilir. |
| Personel Rolleri | `/settings/staff-roles` | `/panel/roller` (`panel/RolesPage.tsx`) | var | — | P11 | İzin × rol karşılaştırma tablosu, kapsam (hesap/işletme/şube/kendisi) ve hassas izin uyarısı vardır; rol silme onay ister. |
| Mesai Yönetimi › Takvim | `/shifts` | `/panel/vardiya` (`panel/ShiftPlanPage.tsx`, `ShiftPlanExtras.tsx`, `ShiftWeekInsights.tsx`) | var | Ay ve Gün görünümü yok (haftalık ızgara, saat saat kapsama ve eksik kadro uyarısı var) | P13 (Faz 41, bitti), P16 | Plan beklenen ciro, planlanan personel maliyeti ve izinle birlikte görünür; haftalık sınırı aşan kişi adıyla uyarılır. |
| ↳ Mesai Takvimi — liste görünümü | `/shifts?view=list` | `/panel/vardiya` "Vardiya listesi" menüsü: haftalık ve aylık liste Excel, yazdırma görünümü `/vardiya-listesi/yazdir` (`panel/ShiftListPrintPage.tsx`) | var | Liste panel içinde ayrı görünüm değil, açık zeminli yazdırma sayfası olarak açılır (oradan PDF'e kaydedilir) | P14 (Faz 41, bitti) | Haftalık ve aylık liste Excel ve PDF olarak iner, çalışana gönderilecek biçimde hazır gelir. |
| · Mesai Yönetimi › Toplu Giriş | `/shifts/bulk` | `/panel/vardiya` (şablondan oluştur, geçen haftayı kopyala, klavyeyle saat yaz, "Plan öner" önizleme / uygula / geri al: `panel/ShiftSuggest.tsx`; hazır vardiya şeridi; kişi hedefi ve "planı olmayan N kişi") | var | Onur'un kuralıyla var: öneri kural tabanlıdır (yapay zekâ gerekmez), izin, müsaitlik, dinlenme ve kişi sınırlarına uyar; hazır vardiya şeritten tek dokunuşla yazılır | P13, N9 (Faz 41 bitti); plan öner Faz 56 bitti | Toplu girişte çakışma ve sınır uyarısı kaydetmeden önce toplu gösterilir (Faz 36 diyaloğu). |
| · Mesai Yönetimi › Çalışma Saati Raporu | `/shifts/report` | `/panel/calisma-saatleri` (`panel/WorkingHoursPage.tsx`, Excel ve CSV); `/panel/puantaj` (`panel/TimesheetPage.tsx`) | var | — | P15 (Faz 41, bitti) | Rapor önceki dönemle farkı ve "bordrodan önce bakın" listesini (açık kayıt, devamsızlık) verir. |
| · Mesai Yönetimi › Planlama Ayarları | `/shifts/settings` | `/panel/planlama-ayarlari` (`panel/PlanningSettingsPage.tsx`: istasyonlar, hazır vardiyalar, kadro kuralı, dinlenme ve üst üste gün kuralı, kural başına uyar / engelle); `/panel/vardiya-sablonlari` | var | — | YENİ (N9) ve P13 (Faz 41, bitti) | Kadro kuralı satış yoğunluğuna göre önerilir ve eksik kişi saat saat kapsama şeridinde görünür. |
| ↳ Planlama Ayarları › Haftalık şablonlar çapası | `/shifts/settings#roster-templates` | `/panel/vardiya-sablonlari` | var | — | P13 | Şablon kartında gün gün yük, kişi başı saat ve yasal sınır uyarısı görünür. |
| · Haftalık şablon editörü | kayıtta yok | `/panel/vardiya-sablonlari` düzenleme penceresi (`panel/ShiftTemplatesPage.tsx`) | var | Kardo'da görülemedi; kendi tasarımımızla | P13 | Düzenlerken haftalık kişi-saat canlı hesaplanır ve sınır aşımı anında uyarılır. |
| Personel Takip | `/staff-trackings` | `/panel/giris-cikis` (`panel/AttendancePanelPage.tsx`) | var | — | P20 | Her kayıt vardiyasıyla eşleşir (geç giriş, erken çıkış rozeti), gelmeyenler ayrı tabloda ve elle girilen kayıt işaretlidir. |
| Hedefler — Aktif | `/staff/targets` | `/panel/prim` Aktif sekmesi (`panel/BonusPage.tsx`; genel, ürün, kategori ve ödeme tipi hedefi, tarih aralıklı dönem) | var | — | P36 (Faz 38, bitti) | Hedef kartı "bu hızla dönem sonunda" tahminini ve üst kademeye yakın olanları gösterir. |
| ↳ Hedefler — Süresi Doldu | `/staff/targets?bucket=deactive` | `/panel/prim?durum=gecmis` (Geçmiş sekmesi) | var | — | P36 (Faz 38, bitti) | Biten dönemde prim "ödendi" diye işaretlenir ve geri alınabilir. |
| ↳ Hedefler — Arşiv | `/staff/targets?bucket=archive` | `/panel/prim?durum=silinen` (Silinen sekmesi, geri alma) | var | Kardo'daki arşiv bizde "Silinen" sekmesidir; ödeme kayıtları yerinde durur | P36 (Faz 38, bitti); G6 | Arşivlenen planın geçmiş hakedişleri kişi kartında görünmeye devam eder. |
| Personel Bildirimleri | `/staff/notifications` | `/panel/duyurular` (`panel/AnnouncementsPage.tsx`); personel `/m/duyurular` | var | — | P38 (Faz 42, bitti) | Duyuruda "o gün vardiyası olanlar" hedef kitlesi ve okundu bilgisi vardır. |
| Mola Süreleri | `/staff/break-times` | `/panel/mesai-kurallari` (`panel/AttendanceRulesPage.tsx`: vardiya uzunluğuna göre mola hakkı, işletme / rol / kişi günlük hakkı); `/panel/giris-cikis` molalar bölümü (`panel/BreaksPanel.tsx`) | var | — | P21, P22 (Faz 41, bitti) | Mola hakkı kişi, rol ve işletme sırasıyla çözülür; aşımda çalışana ve yöneticiye bildirim gider. |
| İzin Talepleri | `/staff/leave-requests` | `/panel/izinler` (`panel/LeavesPanelPage.tsx`: "İzin ata", `?sekme=bakiyeler`, `?sekme=ayarlar`) | var | — | P29, P30 (Faz 40, bitti) | Onay kartında aynı günlere düşen diğer izinler ve o günlerin vardiyaları görünür; 5 haftalık izin takvimi vardır. |
| Personel Görevleri | `/staff/tasks` | `/panel/gorevler` (`panel/TasksPanelPage.tsx`, `TaskRecurrences.tsx`); `/panel/gorevler/bugun` (`panel/TaskDayPage.tsx`); `/panel/gorevler/sablonlar` (`panel/TaskLibraryPage.tsx`) | var | — | P39–P41, P43 (Faz 43, bitti) | Görevler son zamana göre gruplanır (geciken, bugün, bu hafta) ve "kimde ne var" tablosu vardır. |
| · Görev Raporu (tek görev) | `/staff/tasks/<kimlik>/report` | `/panel/gorevler/rapor/gorev?key=…` (`panel/TaskSingleReportPage.tsx`) | var | — | P42, P44 (Faz 43, bitti) | Rapor satırında fotoğraf, not ve yöneticinin 1–5 değerlendirmesi birlikte durur. |
| · Genel Görev Raporu | `/staff/tasks/general-reports` | `/panel/gorevler/rapor` (`panel/TaskReportPage.tsx`: kişi, görev, şube ve değerlendiren tabloları) | var | — | P42 (Faz 43, bitti) | Tamamlanma oranı önceki dönemle kıyaslanır; geç tamamlanan ayrı sayılır. |
| Anket Soruları (soru bankası) | `/staff/restaurant-questionnaires` | `/panel/denetimler/sorular` (`panel/inspections/QuestionBankPage.tsx`); formlar `/panel/denetimler/formlar` (`panel/inspections/FormsPage.tsx`) | var | — | P45 (Faz 44, bitti) | Soru kategoriye ve şube türüne bağlanır; soru kaldırma arşivdir, eski denetimlerin puanı bozulmaz. |
| Operasyon Anketleri | `/staff/questionnaires` | `/panel/denetimler` (`panel/inspections/InspectionsPage.tsx`); plan `/panel/denetimler/plan`, rapor `/panel/denetimler/rapor` | var | — | P45, R5 (Faz 44, bitti) | Denetim puanı şubeler arasında ve zaman içinde karşılaştırılır. |
| · Anket Detayı | `/staff/questionnaires/<kimlik>` | `/panel/denetimler/:id` (`panel/inspections/InspectionDetailPage.tsx`); telefonda `/m/denetimler/:id` | var | Kardo'da yanıtlama akışı görülemedi; kendi tasarımımızla | P45 (Faz 44, bitti) | Denetim telefonda doldurulur; düşük puanlı soruya fotoğraf ve düzeltici görev bağlanır. |
| Personel Ürün Puanları | `/products/staff-points` | `/panel/prim` puan planı (`panel/BonusPage.tsx`) | kısmi | [POS'a bağlı] Ürün başına "ücretsiz alım puanı" tablosu yok (bizdeki satış ve görev prim puanı) | P37 (POS) | Puan değişikliği kimin yaptığıyla birlikte geçmişe yazılır. |
| ↳ Personel Ürün Puanları — kategori süzgeci | aynı yol, kategori parametresi | — | eksik | [POS'a bağlı] Kendi satış ekranına bağlı | P37 (POS) | Kategoriye toplu puan uygulamadan önce etkilenecek ürün sayısı gösterilir. |

## 2.8 Muhasebe Kayıtları (adisyon, cari, fatura, gider)

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Adisyonlar | `/accounting/receipts` | `/panel/fisler` (`panel/ReceiptsPage.tsx`: masa, kişi sayısı, açılış-kapanış, açık kalma süresi sütunları, sunucu tarafında sıralama, CSV ve Excel; "Açık adisyonlar" süzgeci) | var | — | S1 (Faz 37), S5 (Faz 38); sütunlar Faz 57 bitti | Şüpheli fişler (iptal, kapandıktan sonra iptal, iade, yüksek indirim) rozetle işaretlenir ve inceleme durumu listede görünür. |
| ↳ Adisyonlar — açık süzgeçli | `/accounting/receipts?active=open` | `/panel/fisler?tur=acik`; `/panel/satis-raporlari/open-checks` (açık kalma süresiyle) | var | — | S5, S20 (Faz 38, bitti) | Uzun süredir açık kalan adisyon için gün sonunda uyarı gider. |
| · Adisyon Detayı | `/accounting/receipts/<kimlik>` | `/panel/fisler` fiş ayrıntısı (`panel/ReceiptDetail.tsx`, `sales-reports/ReceiptDepth.tsx`: masa, kişi, açılış-kapanış, silen kişi, cihaz, silinen kalemler, geçmeyen ödemeler) | kısmi | [POS'a bağlı] Panelden ödeme ekleme, adisyonu kapatma ve kalem kaldırma / geri alma yok (kendi satış ekranına bağlı) | S1; S5 (Faz 38, bitti); K4 (POS-2) | Fişte inceleme formu (sorun yok / sorunlu + not) vardır; panelden kalem kaldırma yalnızca sebep yazılarak ve işlem kaydıyla yapılır. |
| Hesaplar (gün defteri) | `/accounting/daily-summary` | `/panel/satis-raporlari/ledger` (Gün defteri: ciro, KDV matrahı ve oran dökümü, silinen, atık, ödeme tipleri; Excel, CSV, yazdır / PDF) | var | — | S8 (Faz 38, bitti) | Gün satırı gideri, kasa farkını ve kapanış durumunu da gösterir. |
| ↳ Hesaplar — tarih parametreli | `/accounting/daily-summary?date_from=…` | `/panel/satis-raporlari/ledger` (tarih süzgeci adreste) | var | Satışlar sayfasının kendi süzgeci hâlâ adreste değil; gün defteri raporunda adreste | S8 (Faz 38, bitti); G5 (Faz 51) | Bütün rapor süzgeçleri adreste durur ve tarayıcının geri tuşu çalışır. |
| Satılan Ürünler | `/accounting/receipt-items` | `/panel/satis-raporlari/items` (Kalem dökümü: ikram, indirimli, menü içi, garson, kategori, kanal, cihaz süzgeci); silinen ve atık kalemler `/panel/satis-raporlari/removed` | var | Silinen ve atık kalemler aynı listede değil, ayrı "Silinen ürünler" raporunda | S6, S16 (Faz 38, bitti) | Kalem dökümünde satırdan fişe ve personel kartına geçilir. |
| Ödemeler (Ödeme Hareketleri) | `/accounting/transactions` | `/panel/satis-raporlari/payments` (her ödeme; banka, yetki kodu, referans, terminal, kart son dört hane; geçmeyen ve silinen ödemeler) | var | — | S7 (Faz 38, bitti) | Ödeme satırı kasa kapanışındaki beyan kalemiyle eşleşir; fark hangi kalemden geliyor görülür. |
| Tutar Hatalı Adisyonlar | `/accounting/receipt-amount-mismatches` | `/panel/kasa-merkezi` gün sonu mutabakatı (`panel/PosHubPage.tsx`) | var | — | S4 (Faz 34, bitti) | Hatalı fişler Z mutabakatıyla aynı ekranda ve hangi kaynaktan geldiğiyle görünür. |
| Ürün KDV Oranları | `/accounting/product-pos-types` | `/panel/finans/kdv-raporlari?sekme=gruplar` (`panel/finance/VatReportsPage.tsx`: ad, oran, sıra; dört hazır grup); kasadaki KDV eşlemesi `/panel/kasa-merkezi` | kısmi | [POS'a bağlı] Tanım ekranı Faz 48 ile geldi ama gruplar fatura kalemlerinde kullanılıyor; satış ürününe ve yazar kasa (ÖKC) sırasına bağlanması kendi satış ekranıyla | M15 (Faz 48, bitti); POS-1 | Kullanımdaki KDV grubu silinemez; oran değişimi tarihli tutulur, eski fişler eski oranla kalır. |
| Tedarikçiler | `/accounting/suppliers` | `/panel/finans/tedarikciler` (`panel/finance/PartiesPage.tsx`) | var | — | M10 (Faz 48, bitti) | Vergi numarası mükerrer kaydı engeller; giderlerde yazılmış serbest tedarikçi adları kartlara eşlenir. |
| ↳ Tedarikçiler — arşiv dahil | `?show_archive=true` | `/panel/finans/tedarikciler` "Arşivdekiler" seçimi, geri alma | var | Seçim adreste tutulmuyor | M10 (Faz 48, bitti); G6 | Bakiyesi olan tedarikçi arşivlenirken uyarı verilir. |
| · Tedarikçi detayı (cari ekstre) | `/accounting/suppliers/<kimlik>` | `/panel/finans/cariler/:id` (`panel/finance/PartyDetailPage.tsx`: özet, belgeler, ödemeler, `?sekme=ekstre`) | var | — | M10, M12, R12 (Faz 48, bitti) | Ekstrede taslak ve onaylı ayrı gösterilir; bakiye yalnızca onaylılardan hesaplanır ve sabit maliyetler de görünür. |
| · Tedarikçi KDV Raporu | `/accounting/suppliers/vat-report` | `/panel/finans/kdv-raporlari?sekme=tedarikci` (`panel/finance/VatReportsPage.tsx`) | var | — | M14 (Faz 48, bitti) | Rapor aralığı ay ön ayarlıdır ve hesaplar yalnızca onaylı faturalardan yapılır; sınırsız aralık hata vermez. |
| Müşteri İşletmeler | `/accounting/invoice-customers` | `/panel/finans/musteri-isletmeler` (`panel/finance/PartiesPage.tsx`) | var | — | M11 (Faz 48, bitti) | Tedarikçi ve müşteri aynı cari kart yapısını kullanır; hem alan hem satan firma tek kartta tutulabilir. |
| · Müşteri İşletme detayı (cari ekstre) | `/accounting/invoice-customers/<kimlik>` | `/panel/finans/cariler/:id` (`panel/finance/PartyDetailPage.tsx`) | var | — | M11, M12, R12 (Faz 48, bitti) | Taslak satış faturası bakiyeye girmez (Kardo'da giriyor); kural tedarikçi tarafıyla aynıdır. |
| · Müşteri KDV Raporu | `/accounting/invoice-customers/vat-report` | `/panel/finans/kdv-raporlari?sekme=musteri` (`panel/finance/VatReportsPage.tsx`) | var | — | M14 (Faz 48, bitti) | Rapor Excel ve PDF olarak iner, dönem toplamı mali müşavire gidecek biçimdedir. |
| Faturalar | `/accounting/invoices` | `/panel/finans/faturalar` (`panel/finance/InvoicesPage.tsx`, `InvoiceDetailDialog.tsx`) | var | — | M12 (Faz 48, bitti) | Beş tür tek listede; vadesi yaklaşan ve geçen faturalar üstte uyarı olarak görünür. |
| ↳ Faturalar — Onaysız sekmesi | `?approved_eq=false` | `/panel/finans/faturalar?durum=PENDING` ("Onay bekleyen" sekmesi, sayıyla; ayrıca Taslak sekmesi) | var | — | M12 (Faz 48, bitti) | Onay bekleyenler menü rozetinde sayıyla görünür. |
| ↳ Faturalar — Onaylı sekmesi | `?approved_eq=true` | `/panel/finans/faturalar?durum=APPROVED` | var | — | M12 (Faz 48, bitti) | Onaylı fatura düzeltilemez; düzeltme için onay gerekçeyle kaldırılır ve kayda geçer. |
| ↳ Faturalar — hızlı arama sonucu | `?q=…` | `/panel/finans/faturalar` "Ara" (belge no, cari, açıklama) | var | Arama adreste tutulmuyor ve kalem adında aramıyor | M12 (Faz 48, bitti); G5 | Arama fatura no, cari adı ve kalem adında birlikte arar. |
| · Fatura detayı | `/accounting/invoices/<kimlik>` | `/panel/finans/faturalar?belge=<kimlik>` (`panel/finance/InvoiceDetailDialog.tsx`) | var | — | M12 (Faz 48, bitti) | Detayda faturanın stoğa ve cariye etkisi (hangi hareketleri açtı) görünür. |
| Etiketler | `/accounting/tags` | `/panel/finans/etiketler` (`panel/finance/LedgerTagsPage.tsx`) | var | — | YENİ (N7) → Faz 48, bitti | Etiket fatura listesi süzgecinde ve sabit maliyet formunda da kullanılır (Kardo'da yalnız kalem düzeyinde). |
| Satış Faturaları | `/accounting/income-invoices` | `/panel/finans/faturalar` belge türü "Gelir faturası" | var | Ayrı sayfa değil, ortak listede tür süzgeci (süzgeç adreste değil) | M12 (Faz 48, bitti) | Liste tahsil edilen ve kalan tutarı ayrı sütunda gösterir. |
| · Yeni Satış Faturası | `/accounting/income-invoices/new` | `/panel/finans/faturalar/yeni?tur=satis` tam sayfa (`panel/finance/InvoiceFormPage.tsx`; tarayıcı taslağı ve "Geri yükle", çıkış uyarısı); pencere de duruyor | var | Onur'un kuralıyla var. "Belgeden oku" `InvoiceReader` ile hazır ama gerçek yapay zekâ sağlayıcısı bağlanana kadar kapalı (`AI_DRIVER`, `INVOICE_READER_DRIVER=ai`) | M12 (Faz 48), N6 (Faz 55–56 bitti) | Form yarım kalırsa taslak saklanır ve çıkarken kaydedilmemiş değişiklik uyarısı verir. |
| Alış Faturaları | `/accounting/expense-invoices` | `/panel/finans/faturalar` belge türü "Gider faturası" (`panel/finance/InvoicesPage.tsx`); onaylı faturadan gider `/panel/finans/giderler` | var | Ayrı sayfa değil, ortak listede tür süzgeci | M12 (Faz 48, bitti) | Alış faturası onaylanınca ilgili gider kaydı kendiliğinden oluşur; aynı tutar iki kez girilmez. |
| · Yeni Alış Faturası | `/accounting/expense-invoices/new` | `/panel/finans/faturalar/yeni?tur=alis` tam sayfa (`panel/finance/InvoiceFormPage.tsx`: stok kartı, birim, depo, son alış fiyatı, "XML'den aktar", "Eşleşmeleri uygula", "Belgeden oku") | var | Onur'un kuralıyla var. UBL-TR XML'den doldurma çalışır; "Belgeden oku" gerçek yapay zekâ sağlayıcısı bağlanana kadar kapalı | M12 (Faz 48), stok bağı Faz 50, N5–N6 (Faz 55–56 bitti) | Kalem girilirken son alış fiyatı ve fark yüzdesi gösterilir. |
| WEGS Gelen Faturalar | `/accounting/wegs-incoming-invoices` | `/panel/finans/e-belge` gelen e-Faturalar (`panel/finance/EInvoicePage.tsx`: durum sekmeleri ve sayıları, gönderen, VKN, tedarikçi, tarih süzgeçleri adreste; XML indir; taslak alış faturasına aktar; yok say / geri al) | var | Onur'un kuralıyla var: UBL-TR XML yüklenerek bugün çalışır; entegratörden kendiliğinden alma sürücü gelince (WEGS Ayarları satırı) | N4 (Faz 55 bitti) | Gelen e-fatura tek tıkla taslak alış faturasına döner ve tedarikçi vergi numarasından kendiliğinden bulunur. |
| Sabit Maliyetler | `/accounting/fixed-costs` | `/panel/finans/sabit-maliyetler` (`panel/finance/RecurringCostsPage.tsx`) | var | — | M4 (Faz 47, bitti); M10 tedarikçi kartı bağı (Faz 48, bitti) | Takvime göre beklenen ödemeler üretilir; "ödendi" gider kaydı açar, "atla" ve "geri al" vardır (Kardo'da fatura ya da ödeme üretmiyor). |
| · Sabit Gider Detayı | `/accounting/fixed-costs/<kimlik>` | `/panel/finans/sabit-maliyetler/:id` (`panel/finance/RecurringCostDetailPage.tsx`: tutarlar, ödeme planı, belgeler, geçmiş, düzenle, arşivle) | var | — | M4 (Faz 47); detay Faz 57 bitti | Geciken, bugün ve yaklaşan ödemeler tek takvimde durur; belge eklenir. |
| Personel Ödemeleri | `/accounting/shop-accountings` | `/panel/personel-odemeleri` (`panel/staffPayments/StaffPaymentsPage.tsx`: hak ediş ve ödeme defteri, kişi bakiyeleri, silinenler); `/panel/tahmini-maas` (`panel/staffPayments/PayEstimatePage.tsx`) | var | — | P33, P34 (Faz 46, bitti) | Prim hakedişi ve tahmini maaş ödeme kaydına hazır tutarla gelir. |
| ↳ Personel Ödemeleri — filtreli görünüm | aynı yol, sorgu parametreli | `/panel/personel-odemeleri?kisi=…` (süzgeçler adreste); kişi kartı `?sekme=odemeler` (`panel/person/PaymentsTab.tsx`) | var | — | P33 (Faz 46, bitti) | Kişi kartında "Ödemeler" sekmesi aynı listeyi kişiye süzülmüş açar. |
| Fatura Kalemleri | `/accounting/invoice-items` | `/panel/finans/fatura-kalemleri` (`panel/finance/InvoiceLinesPage.tsx`, fiyat geçmişi) | var | — | M13 (Faz 48, bitti) | Kalem listesinde aynı ürünün tedarikçiler arası birim fiyat karşılaştırması yapılır. |
| Birim Maliyetler (Ürün Maliyetleri) | `/accounting/product-costs` | `/panel/stok/maliyet` (`panel/stock/CostsPage.tsx`; Stok modülü) | var | — | M16 (Faz 50, bitti) | Maliyeti eksik hammadde yüzünden hesaplanamayan ürünler ayrıca listelenir. |
| · Ürün Maliyet Detayı | `/accounting/product-costs/<kimlik>` | `/panel/stok/maliyet` ayrıntısı (maliyet geçmişiyle); stok kartı Maliyet sekmesi `/panel/stok/urunler/:id` | var | — | M16 (Faz 50, bitti) | Maliyetin hangi hammadde fiyatı değiştiği için oynadığı tarihli olarak gösterilir. |
| Kasa Kapanışları | `/accounting/register-closings` | `/panel/finans/kasa-kapanisi` (`panel/finance/CashClosingPage.tsx`, `ClosingFormDialog.tsx`) | var | — | M1, M2, M9 (Faz 47, bitti) | Kapanışı giren kişi kasadaki tutarı görmez (kör), kalem kalem fark hesaplanır ve girilmemiş günler "eksik gün" olarak görünür. |
| · Kasa kapanışı detayı ve onay akışı | kayıtta yok | `/panel/finans/kasa-kapanisi` (taslak → gönderildi → onaylandı; yeniden açma) | var | Kardo'da görülemedi; kendi tasarımımızla | M1 (Faz 47, bitti) | Yeniden açma gerekçe ister; eskimiş kasa verisiyle onay ancak gerekçeyle verilir. |
| Diğer Ödemeler | `/accounting/other-payments` | `/panel/finans/diger-odemeler` (`panel/finance/OtherPaymentsPage.tsx`) | var | Kardo'da yalnız özet (ekleme yok); bizde kayıt ve onay var. Faturaya bağlanmadı (cari ödemeleri Faturalar'da "Ödeme" belgesi olarak tutulur) | M5 (Faz 47, bitti) | Her kayıt onay bekler; onaylı kayıt düzeltilince yeniden onaya düşer. |
| Adisyon Raporları | `/accounting/reports` | `/panel/satis-raporlari/ledger` (günlük rapor, Excel) ve `/panel/satis-raporlari/items` (kalem listesi, Excel); `/panel/finans/raporlar` günlük özet | var | İki Excel aynı kartta değil, iki ayrı rapor sayfasında | S8, S6 (Faz 38, bitti); G5 (Faz 51) | Dışa aktarma her listede aynı menüden (Excel, CSV, PDF, yazdır) yapılır. |

## 2.9 Stok

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Depolar | `/warehouses` | `/panel/stok/tanimlar?sekme=depolar` (`panel/stock/SettingsPage.tsx`) | var | — | T1 (Faz 49, bitti) | Depo şubeye bağlıdır ve satış deposu şube başına tektir; yanlış depo seçimi engellenir. |
| Depo Transferleri | `/warehouse-transactions` | `/panel/stok/transfer` (`panel/stock/TransfersPage.tsx`; giden/gelen, durum, "ürüne göre grupla") | var | — | T14, R15 (Faz 50, bitti) | Transfer gönderildi ve teslim alındı diye iki adımlıdır; yoldaki stok ayrı görünür. |
| · Yeni Depo Transferi | `/warehouse-transactions/new` | `/panel/stok/transfer` "Transfer yap" penceresi | var | — | T14 (Faz 50, bitti) | Kaynak depoda yeterli stok yoksa satırda uyarı çıkar. |
| · Depo Transferini Düzenle | `/warehouse-transactions/<kimlik>/edit` | `/panel/stok/transfer` ayrıntı, "Düzenle" (yoldaki ve faturasız transfer) | var | — | T14 (Faz 50, bitti) | Teslim alınan transfer düzeltilmez; ters hareketle düzeltilir. |
| Stok Birimleri | `/stock/stock-units` | `/panel/stok/tanimlar?sekme=birimler` (`panel/stock/SettingsPage.tsx`) | var | — | T2 (Faz 49, bitti) | Birim çevrimi kaydedilirken örnekle gösterilir (1 koli = 12 adet). |
| Stoklu Ürün Kategorileri | `/stock/stock-item-categories` | `/panel/stok/tanimlar?sekme=kategoriler` (sıralama, arşiv) | var | — | T3 (Faz 49, bitti) | Kategori sırası sayım ve stok durumu ekranlarında aynıdır. |
| Stoklu Ürünler | `/stock/stock-items` | `/panel/stok/urunler` (`panel/stock/ProductsPage.tsx`; Excel/CSV içe aktarma önizlemeli, hata raporu CSV) | var | — | T3, T9 (Faz 49, bitti) | İçe aktarma önizlemelidir; hatalı satırlar dosya olarak geri verilir. |
| ↳ Stoklu Ürünler — açık grup | aynı yol, grup parametresi | `/panel/stok/urunler?kategori=…` | var | — | T3 (Faz 49, bitti); G5 | Açık grup ve arama adreste tutulur. |
| · Stoklu ürün detayı | `/stock/stock-items/<kimlik>` | `/panel/stok/urunler/:id` (`panel/stock/ProductDetailPage.tsx`; özet, hareketler, girişler, depolar, Maliyet sekmesi `panel/stock/ProductCostTab.tsx`) | var | — | T3 (Faz 49, bitti); T10, M16 (Faz 50, bitti) | Detayda son alış fiyatı, ortalama maliyet ve hangi menü ürünlerinde kullanıldığı birlikte görünür. |
| · Stok Hareketleri (Hareket Akışı) | `/stock/stock-items/<kimlik>/stock-movements` | `/panel/stok/urunler/:id?sekme=hareketler` | var | — | T6 (Faz 49, bitti) | Tek hareket defteri vardır; fire dahil her hareket her görünümde aynı çıkar (Kardo'da fire bu sekmede görünmüyor). |
| · Tüm Hareketler (hareket defteri) | `/stock/stock-items/<kimlik>/ledger` | `/panel/stok/hareketler` (`panel/stock/MovementsPage.tsx`; depo, tür, arama süzgeçleri) | var | — | T6 (Faz 49, bitti) | Defter satırı kaynak belgeye (fatura, sayım, satış) bağlantı verir ve süre sınırı olmadan saklanır. |
| · Stok Tüketimi (ürün bazlı) | `/stock/stock-items/<kimlik>/stock-usages` | `/panel/stok/tuketim?ara=…` (`panel/stock/ConsumptionPage.tsx`); ürün kartı Maliyet sekmesinde son 90 günde satıştan düşen miktar | var | — | T12 (Faz 50, bitti) | Reçeteye göre beklenen tüketim sayımla bulunan tüketimle yan yana gösterilir. |
| Stok Girişi | `/stock/stock-inputs` | `/panel/stok/giris` (`panel/stock/EntriesPage.tsx`); onaylı alış faturası da seçilen depoya giriş yazar | var | — | T4 (Faz 49, bitti); R13 (Faz 50, bitti) | Giriş faturaya bağlanabilir ve yanlış giriş ters hareketle düzeltilir; silme iz bırakır. |
| · Stok girişi detayı | `/stock/stock-inputs/<kimlik>` | `/panel/stok/giris` ayrıntı penceresi | var | — | T4 (Faz 49, bitti) | Detayda girişin maliyete etkisi görünür. |
| Stok Kartları (sayım) | `/stock/stock-cards` | `/panel/stok/sayim` (`panel/stock/CountsPage.tsx`; depo ve gün başına kart, isteğe bağlı kategori); kör gün sonu sayımı ayrıca `/panel/sayim` | var | — | T13 (Faz 50, bitti) | Yeni sayım onay isteyerek açılır; sayılmayan günler ve tekrarlayan farklar ayrıca gösterilir. |
| · Sayım kartı detayı | `/stock/stock-cards/<kimlik>` | `/panel/stok/sayim/:id` (kategori süzgeci, beklenen, fark ve fark tutarı) | var | — | T13 (Faz 50, bitti) | Sayan kişi beklenen miktarı görmez; fark yalnızca yöneticiye görünür. |
| ↳ Sayım kartı — tüm depolar | `?multi=…` | `/panel/stok/sayim/kontrol` (şubenin o günkü bütün depo sayımları yan yana) | var | — | T1, T13 (Faz 49–50, bitti) | Depolar yan yana sütunlarda gösterilir. |
| · Hızlı Sayım | `/stock/stock-cards/<kimlik>/fast-control` | `/panel/stok/sayim/:id` barkod ya da stok kodu okutma, destekleyen tarayıcıda kamera; personel ana ekranında "Envanter sayımı" kartı | var | Bağlantı kopunca taslak saklama yok; her okutma anında sunucuya yazılır | T9, T13 (Faz 49–50, bitti) | Sayım telefon kamerasıyla barkod okutularak yapılır ve bağlantı kopsa da taslak kaybolmaz. |
| · Kontrol Et | `/stock/stock-cards/check/<tarih>` | `/panel/stok/sayim/kontrol`; kartta satır onayı ve "Stokları eşitle" (fark sayım düzeltmesi hareketi olarak yazılır) | var | — | T13, R14 (Faz 50, bitti) | Eşitleme onay ister ve farkı "sayım düzeltmesi" hareketi olarak, fark tutarıyla birlikte yazar. |
| Stok Durumu | `/stock/stock-statuses` | `/panel/stok/durum` (`panel/stock/LevelsPage.tsx`; depo sütunları, değer, kritik, sıfırları gizle) | var | — | T5, T8 (Faz 49, bitti) | Kritik seviyenin altına geçişte bir kez bildirim gider. |
| ↳ Stok Durumu — depo seçili | `?warehouse_id=…` | `/panel/stok/durum?depo=…` | var | — | T5 (Faz 49, bitti) | Depo seçimi adreste tutulur. |
| ↳ Stok Durumu — düzenleme modu | `?warehouse_id=…&edit_mode=true` | `/panel/stok/durum` satırdan gerekçeli düzeltme; "SIFIRLA" yazılarak ve gerekçeyle depo sıfırlama | var | — | T5, T6 (Faz 49, bitti) | Elle düzeltme neden sormadan kaydedilmez ve ayrı izin ister; "stokları sıfırla" ikinci onay ve gerekçe ister. |
| Atık Ürünler | `/stock/wasted-products` | `/panel/stok/zayi` (`panel/stock/WastesPage.tsx`; nedene, ürüne, güne göre gruplama) | var | — | T7 (Faz 49, bitti) | Atık kaydında depo ve neden zorunludur (Kardo'da depo alanı yok). |
| · Toplu Atık Ekle | `/stock/wasted-products/bulk` | `/panel/stok/zayi` çok satırlı kayıt, satır başına fotoğraf; personel ana ekranında "Zayi kaydı" kartı | var | — | T7 (Faz 49, bitti) | Toplu atık personelin telefonundan da girilir ve fotoğraf eklenebilir. |

## 2.10 Kardo Loyalty ve Kardo AI

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Kardo Asistan | `/kardo-ai/asistan` | Üst çubukta asistan çekmecesi (`components/assistant/AssistantPanel.tsx`), tam sayfa `/panel/yapay-zeka` (`panel/ai/AiPage.tsx`): 15 hazır soru, yetkiye göre süzülür, kaynak bağlantılı yanıt, geçmiş, model seçimi, metin belge ekleme | kısmi | Hazır sorular kredisiz ve sağlayıcısız çalışır; serbest soru-yanıt için gerçek yapay zekâ sağlayıcısı sürücüsü yok (`AI_DRIVER` yalnız none/fake), eşleşmeyen soruda asistan yalnızca hazır soruları önerir; PDF'ten metin okuma yok | G12, N3 (Faz 56 bitti; sağlayıcı açık) | Asistan yalnızca soran kişinin yetki kapsamındaki veriyi okur ve yanıtın dayandığı rapora bağlantı verir. |
| Yapay Zekâ Bağlantısı | `/kardo-ai/mcp` | `/panel/yapay-zeka?sekme=baglantilar` (`panel/ai/AiConnectionsTab.tsx`); sunucu `POST /mcp` (`ai/mcp.controller.ts`) | var | Onur'un kuralıyla var: ChatGPT ve Claude için kılavuz, bağlantı anahtarı (bir kez gösterilir, en çok 90 gün), veri grupları, bağlı asistanlar, son erişimler, iptal ve arşiv. Yazma aracı bilerek yok (salt okunur) | N2 (Faz 56 bitti) | Dış asistan bağlantısı varsayılan salt okunurdur; yazma izni işlem türü bazında ayrıca verilir. |
| Loyalty › Genel Bakış | `/loyalty/dashboard` | `/panel/sadakat/rapor` (`panel/loyalty/LoyaltyReportPages.tsx`: etkin, yeni ve toplam üye, geri gelme oranı, ziyaret, üye harcaması, kazanılan / kullanılan / bekleyen / süresi dolan puan, verilen indirim, günlük ziyaret, en sık gelen üyeler) | var | Kardo'da dolu pano görülemedi (kurulum bitmeden boş durum); bizde rapor şube ve tarih aralığıyla açılır | N1 (Faz 55 bitti) | Program kaydedilmemişken de varsayılanla açılır; geri gelme oranı ve bekleyen bakiye ilk bakışta görünür. |
| Loyalty › Kurulum (sihirbaz) | `/loyalty/setup?step=1..4` | `/panel/sadakat/program` tek form (`panel/loyalty/LoyaltyProgramPage.tsx`) | kısmi | Adım adım sihirbaz ve canlı kart önizlemesi (web, Apple, Samsung) yok; 2. ve 3. adımın kazanım ve ödül ürünü seçimi yok (Program Kurgusu satırı); 4. adımın kart görünümü yok (Cüzdan Ayarları satırı) | N1 (Faz 55 bitti); kalan: `sadakat-qr-eksikleri.md` | Kurulum ilk kayıtta "örnek hesap" kutusuyla sonucu gösterir ve yarım kalan kurulum taslak olarak saklanır. |
| Loyalty › Program Kurgusu | `/loyalty/program` | `/panel/sadakat/program`: damga (eşik 2–100, ödül adı), para puan (oran, en az harcama), yüzde indirim (oran, en çok indirim, günlük / haftalık / aylık / sınırsız), süre dolumu, kod biçimi, açık / kapalı; tür değişiminde uyarı | kısmi | Kazanım ürünleri ve ödül ürünleri listesi (ürün ve kategori seçimi, "tüm ürünleri ekle") yok: damga her uygun alışverişte bir tanedir, ürüne bakmaz. Kasadan gelen ürün ve kategori adlarıyla satış ekranı olmadan kurulabilir | N1 (Faz 55 bitti); kalan: `sadakat-qr-eksikleri.md` | Kurgu değişince bakiyeler sessizce sıfırlanmaz; ne olacağı önce sayıyla söylenir. |
| · Loyalty › Ödeme yöntemleri | `/loyalty/payment-methods` | — | eksik | Ödeme yöntemine göre sadakat geçerliliği yok. Satış alımında "bu ödeme tipiyle ödenen fişe puan verme" kuralı satış ekranı olmadan kurulabilir; sadakat kullanılan adisyonun o yöntemle ödenmesini engellemek kendi satış ekranına bağlı (K2, POS-1) | YENİ; kalan: `sadakat-qr-eksikleri.md` | Kural kasa kapanışı ödeme kalemleriyle aynı listeden seçilir; kapalı yöntemle gelen fiş hareketlerde nedeniyle görünür. |
| Loyalty › Cüzdan Ayarları | `/loyalty/settings` | — (benzeri: programda "Kod biçimi" QR / barkod ve "Kart başlığı" alanları; kod hiçbir yerde çizilmiyor) | eksik | Marka adı, tema, damga simgesi, logo, işletme konumu, e-posta doğrulaması zorunluluğu, işletme kayıt QR'ı ve indirme, canlı kart önizlemesi, müşterinin telefonundaki web kartı ve Apple / Samsung cüzdan kartı yok | YENİ; kalan: `sadakat-qr-eksikleri.md` | Web kartı cüzdan uygulaması olmadan da tam çalışır; kayıt QR'ı şube başına ayrı basılır ve hangi şubeden üye geldiği raporlanır. |
| Loyalty › Loyalty Ürünleri | `/loyalty/products?product_category_id=…` | — | eksik | [POS'a bağlı] Sadakat indirimi adisyon satırlarına dağıtılmıyor; ürün bazında adet ve toplam sadakat indirimi raporu kendi satış ekranının uyguladığı indirimle gelir | K2, K8 (POS-1, POS-6) | Rapor ürün satış raporuyla aynı süzgeçleri kullanır; indirim payı ürünün cirosuna oranla gösterilir. |
| Loyalty › Loyalty Adisyonları | `/loyalty/receipts` | `/panel/sadakat/hareketler` (satış alımından gelen kazanımlar "Satış alımı" olarak; hareket fişe `saleId` ile bağlı) | kısmi | Sadakat hareketi olan fişlerin ayrı listesi, fiş no sütunu ve fişe geçiş yok (bağ veride var, ekranda yok). Adisyona uygulanan sadakat indirimi sütunu kendi satış ekranına bağlı | N1 (Faz 55 bitti); kalan: `sadakat-qr-eksikleri.md` | Fiş satırından fiş ayrıntısına ve üye kartına tek tıkla geçilir; fiş iptal edilince kazanımın geri alındığı aynı satırda okunur. |
| Loyalty › Hareketler | `/loyalty/transactions?date_from=…&transaction_type=…&status=…` | `/panel/sadakat/hareketler` (`panel/loyalty/LoyaltyReportPages.tsx`: işletme, şube, işlem türü (kazanım, kullanım, düzeltme, süre dolumu), tarih aralığı; şube ve giren kişi sütunu) | kısmi | Müşteri adı ya da telefonla arama yok; süzgeçler adreste tutulmuyor. Kardo'daki "Beklemede / Reddedildi" durumu bizde yok (hareket anında yazılır; iptalde geri alınır) | N1 (Faz 55 bitti); kalan: `sadakat-qr-eksikleri.md` | Düzeltme hareketi gerekçe ister ve kimin girdiği satırda görünür (Kardo'da elle hareket yok). |
| Loyalty › Müşteriler (kartlar) | `/loyalty/cards?sort=…&user=…&email_verified=…&email_marketing_consent=…` | `/panel/sadakat/uyeler` (`panel/loyalty/LoyaltyMembersPage.tsx`: ad, telefon ya da kart koduyla arama, arşiv, sıralama adreste; üye kartı, hareketler, puan ver, ödül kullandır, gerekçeli düzeltme, arşivle / geri al, silmede anonimleştirme; panelden ve personel ekranından `/m/sadakat` üye kaydı, açık rıza zorunlu; müşteri cari kartında Sadakat sekmesi) | kısmi | Excel'e aktarma, kayıt tarihi aralığı süzgeci, e-posta, e-posta doğrulaması ve kampanya izni alanları (ve bu alanlara göre süzgeç) yok | N1 (Faz 55 bitti); kalan: `sadakat-qr-eksikleri.md` | Kardo'da panelden üye açılamıyor ve bakiye düzeltilemiyor; bizde ikisi de izinle ve işlem kaydıyla yapılır. |

(Kardo Loyalty tanıtım satırı `/loyalty/promo` 2.1'de sayıldı. Loyalty satırları 13 Aralık'ta abonelik sonrası envanterden (`canli-envanter/yeni-panel/12-loyalty.md`, `12-loyalty-c-sihirbaz.md`) eklendi; menü dışı sorgu parametreli görünümler kendi sayfasının satırında anıldı. Ayrıntılı açık listesi: `sadakat-qr-eksikleri.md`.)

## 2.11 Raporlar

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| Satış Adetleri | `/reports/sell-counts` | `/panel/satis-raporlari/sell-counts` (`panel/sales-reports/SalesReportPage.tsx`; ikram ve menü içi adet, personel, cihaz, kanal, en az adet süzgeçleri); `/panel/satislar` ürünler sekmesi | var | Atık adedi bu tabloda değil, Silinen ürünler raporunda (atık süzgeci, ürüne göre) | S11 (Faz 38, bitti) | Ürüne tıklayınca önceki dönem kıyası, en çok satıldığı saatler ve en çok satan personel açılır. |
| ↳ Satış Adetleri — Paket Satışları sekmesi | aynı yol, sekme parametresi | `/panel/satis-raporlari/sell-counts` kanal süzgeci; `/panel/satis-raporlari/register` satış türüne ve kanala göre kırılım | var | Ürün adetlerinde satış türü (paket, gel-al) süzgeci yok; kanal süzgeciyle ayrılır | S5, S10 (Faz 38, bitti) | Kanal ayrımı kasa bağlantı merkezindeki eşlemeyle yapılır; platform adları koda gömülmez. |
| ↳ Satış Adetleri — kategori kırılımı | `?group_by=category` | `/panel/satis-raporlari/sell-counts?groupBy=category`; `/panel/satislar` kategoriler sekmesi | var | — | S11 (Faz 38, bitti) | Kategoriye tıklayınca o kategorinin ürünleri aynı sayfada açılır. |
| Günlük Satışlar | `/reports/daily-sell-counts` | `/panel/satis-raporlari/matrix` (Zaman kırılımı: ürün × gün, 92 güne kadar, satışsız gün de sütun); `/panel/satislar` günlere göre ciro | var | — | S11, S12 (Faz 38, bitti) | Matris 31 güne kadar açılır ve satış olmayan gün de sütun olarak görünür. |
| Saatlik Satış Sayıları / Ciro | `/reports/sell-count-by-hour` | `/panel/satislar` saatler ve yoğunluk (`panel/SalesInsights.tsx`, `components/charts/HourlyChart.tsx`); `/panel/satis-raporlari/matrix?bucket=hour` | var | — | S12 (Faz 38, bitti) | Gün × saat yoğunluk haritası ve en yoğun üç saat vardır; vardiya planındaki kapsama şeridiyle aynı veriyi kullanır. |
| ↳ Saatlik — çizgi grafik | `?chart_type=line` | `/panel/satislar` saat grafiği; `/panel/satis-raporlari/matrix` grafiği | var | Grafik türü değiştirme yok | S12 (Faz 38, bitti) | Grafik türü yerine yoğunluk haritası aynı soruyu tek bakışta yanıtlar. |
| Satış Grafikleri | `/reports/sell-count-graphics` | `/panel/satislar` günlere göre net ciro grafiği; `/panel` satış eğilimi (`panel/PeriodSales.tsx`); `/panel/satis-raporlari/matrix` | var | — | S12 (Faz 38, bitti) | Grafikte önceki dönem gölge olarak gösterilir. |
| ↳ Satış Grafikleri — kırılım | `?dimension=…` | `/panel/satis-raporlari/matrix?dim=…` (satırlar: kategori, ürün, garson, ödeme tipi, kanal, şube; ilk beş satır grafikte, seçim adreste) | var | — | S12 (Faz 38, bitti) | Kırılım seçimi adreste tutulur. |
| Kategorilere Göre Satış (Aralık) | `/reports/sell-counts-by-category` | `/panel/satis-raporlari/sell-counts?groupBy=category`; `/panel/satislar` kategoriler sekmesi | var | — | S13 (Faz 38, bitti) | Kategori payı çubukla, ürünlere inme tek tıkla. |
| ↳ Kategorilere Göre Satış — Karşılaştır | `?mode=compare` | `/panel/satis-raporlari/category-compare` (iki serbest aralık, kategori ya da ürün bazında adet, tutar, fark, yüzde) | var | — | S13 (Faz 38, bitti) | Fark tutar ve yüzde olarak renkle verilir. |
| ↳ Kategorilere Göre Satış — Günler | `?mode=days` | `/panel/satis-raporlari/days-side` (en fazla 10 gün; toplam, ödeme tipi ve kanal satırları); `/panel/satis-raporlari/matrix?dim=category&bucket=day` | var | Onur'un kuralıyla var: Günler yan yana raporunda "Kırılım: Toplam / Kategori / Ürün", satış türü süzgeci ve "Son 4 aynı gün", "Son 7 gün" hazır seçimleri | N16 (Faz 38, Faz 57 bitti) | "Son dört cumartesi" gibi hazır gün kümeleri sunulur. |
| Kuver Raporları | `/reports/couvert-summary` | `/panel/satis-raporlari/covers` (kişi sayısı, kişi başı ciro; gün, hafta, ay, yıl) | var | — | S14 (Faz 38, bitti) | Kuver başı ciro saat dilimine göre de verilir. |
| Kanal Raporu | `/reports/channel-breakdown` | `/panel/satis-raporlari/register?groupBy=channel` (Kasa özeti; kanala ve satış türüne göre, kanalı gelmeyen satış ayrı satırda) | var | Ayrı kanal sayfası değil, Kasa özetinin kırılımı; Kardo'da veri yokken görüldü | S5, S10 (Faz 38, bitti) | Kanal raporu kapanmış bütün fişleri kapsar ve kanalı tanımsız satış ayrı satırda gösterilir. |
| Masa Raporları | `/reports/table-summary` | `/panel/satis-raporlari/tables` (ciro, adisyon, kişi, ortalama hesap, oturma süresi, devir) | var | — | S15 (Faz 38, bitti) | Hiç adisyon açılmamış masalar da listelenir (Kardo yalnız adisyonu olanları gösteriyor). |
| ↳ Masa Raporları — Masa / Take Away sekmesi | `?tab=…` | `/panel/satis-raporlari/tables` "Masalar / Masasız" sekmeleri; masasız satışlar satış türü ve kanala göre (`tables-none`) | var | — | S15 (Faz 38); sekme Faz 57 bitti | Sekme adreste tutulur. |
| · Masa geçmişi | `/reports/table-summary/<kimlik>` | `/panel/satis-raporlari/table-history` (masa raporunda satıra tıklayınca) | var | — | S15 (Faz 38, bitti) | Masa geçmişinde ortalama oturma süresi ve devir sayısı görünür. |
| Seçim Grubu Satış Raporları | `/reports/product-variant-item-sales` | — | eksik | [POS'a bağlı] Kardo'da veri yokken görüldü; opsiyon satışı kasadan yapılı alınmıyor (reçetedeki opsiyon grubu yalnızca stok düşümü için, Faz 50) | S19 (POS) | Opsiyon raporu ürün sayfasından süzülmüş açılır. |
| Ürün Opsiyonu Raporları | `/reports/product-item-sales` | — | eksik | [POS'a bağlı] Kardo'da veri yokken görüldü; opsiyon satışı kasadan yapılı alınmıyor | S19 (POS) | Ücretli ek seçilme oranı (kaç satışta eklendi) verilir. |
| Menü Bileşeni Satış Raporları | `/reports/bundle-item-sales` | — (benzeri: `/panel/satis-raporlari/sell-counts` "Menü içinde" adedi) | eksik | [POS'a bağlı] Kardo'da veri yokken görüldü; set menü tanımı ve bileşen seçimi yok | S19, K7 (POS-5) | Set menüde en çok ve en az seçilen bileşen yan yana gösterilir. |
| Opsiyon Raporları | `/reports/product-variant-sales` | — | eksik | [POS'a bağlı] Kardo'da veri yokken görüldü; opsiyon satışı kasadan yapılı alınmıyor | S19 (POS) | Dört ayrı opsiyon raporu tek sayfada sekmelerle birleşir. |
| Silinen Ürün Raporları | `/reports/removed-products` | `/panel/satis-raporlari/removed` (kim, ne zaman, neden; mutfağa gitti mi, atık mı; kişiye, ürüne, sebebe göre) | var | — | S16 (Faz 38, bitti) | Silinen kalem şüpheli işlem kuralına bağlanır ve inceleme ister. |
| Fiyat Değişiklikleri Raporu | `/reports/price-changes` | `/panel/satis-raporlari/price-changes` (eski ve yeni fiyat, fark, değiştiren, neden) | var | Fiyat değişikliği yalnızca gönderim ucu ve çekme bağlantısından gelir, dosyadan alınmaz | S16 (Faz 38, bitti); K1 | Fiyat değişikliğinin sonraki 7 gün satış adedine etkisi yanında gösterilir. |
| Personel Ürün Satış Sayıları | `/reports/staff-product-sales` | `/panel/satis-raporlari/staff-matrix?groupBy=product` (garson × ürün, adet ya da tutar); `/panel/satislar` personel sekmesi | var | — | S17 (Faz 38, bitti) | Kasadaki adı eşlenmemiş personel "Eşlenmedi" diye görünür ve eşleme ekranına yönlendirir. |
| ↳ Personel Ürün Satış — ürün seçili | aynı yol, ürün parametresi | `/panel/satis-raporlari/staff-matrix` "Ürünler" çoklu seçimi (seçim adreste); kategori ve rapor grubu süzgeci | var | — | S17, S18 (Faz 38); çoklu ürün Faz 57 bitti | Seçilen ürünler adreste tutulur. |
| Personel Kategori Satış Sayıları | `/reports/staff-category-sales` | `/panel/satis-raporlari/staff-matrix` (garson × kategori, adet ya da tutar) | var | — | S17 (Faz 38, bitti) | Kişi satırından personel kartına geçilir. |
| Gelir & Gider Grafiği | `/reports/income-chart` | `/panel/finans/raporlar` gider grafiği ve tahmini kâr (`panel/finance/FinanceReportsPage.tsx`) | var | — | M6, R11 (Faz 47, bitti) | Grafik personel maliyetini de düşer ve "işletme tahminidir" notunu taşır. |
| ↳ Gelir & Gider — grafik türü | `?period=…` | `/panel/finans/raporlar` (gün, hafta, ay, yıl) | var | — | S22 (Faz 38, bitti); M6 (Faz 47, bitti) | Sabit maliyet istenirse aya eşit yayılır. |
| Ödeme Tipi Grafiği | `/reports/payment-type-chart` | `/panel/satislar` ödeme tipleri; `/panel` ödeme dağılımı (`panel/PeriodSales.tsx`); `/panel/satis-raporlari/matrix?dim=payment` | var | — | S22 (Faz 38, bitti) | Ödeme dağılımı kasa kapanışı beyanıyla yan yana okunur. |
| Ödeme Yöntemi Karşılaştırma | `/reports/payment-method-comparison` | `/panel/satis-raporlari/day-compare` (iki gün aynı saate kadar; toplam, ödeme tipi ve kanal) | var | — | YENİ (N16) (Faz 38, bitti) | "Bugün ile geçen hafta aynı gün, aynı saate kadar" karşılaştırması panoda tek kart olarak durur. |
| Kasa Kapanış Giderleri | `/reports/register-expense-summary` | `/panel/finans/raporlar` kasa kapanış giderleri | var | — | M6 (Faz 47, bitti) | Kasadan ödenen gider gider listesine de düşer ve ciroya oranı görünür. |
| İndirim Raporları | `/reports/discount-summary` | `/panel/satis-raporlari/discounts` (indirim adına, sebebine, garsona göre); `/panel/fisler` indirimler sekmesi (`panel/ReceiptDiscounts.tsx`); kalem indirimi `/panel/satis-raporlari/items` ("indirimli" süzgeci, indirim adı sütunu) | var | Kalem indirimleri İndirimler raporunda toplanmaz, Kalem dökümünde satır satır görünür | S3 (Faz 37, bitti); S5 (Faz 38, bitti) | Yüksek indirim şüpheli işlem olarak bildirilir; açık adisyondaki indirim ayrı gösterilir. |
| İkram ve Personel | `/reports/complimentary-items` | `/panel/satis-raporlari/treats` (ürüne, garsona, güne göre adet ve liste değeri) | var | İkram liste değeriyle gösterilir; reçeteden maliyet bu raporda yok | S5, S11 (Faz 38, bitti) | İkramın maliyeti (reçeteden) ve kimin verdiği birlikte gösterilir. |
| ↳ İkram ve Personel — Personel sekmesi | `?kind=staff` | — (benzeri: `/panel/satis-raporlari/treats?groupBy=staff`, ikram eden garsona göre) | eksik | [POS'a bağlı] Personele verilen ürün (personel tüketimi) kaydı yok; Kardo'da veri yokken görüldü | P48 (POS) | Personel tüketimi kişi kartında da görünür. |
| Personel Satış Raporu | `/reports/staff-sales-summary` | `/panel/satislar` personel sekmesi (`panel/SalesInsights.tsx`); `/panel/satis-raporlari/staff-matrix` | var | — | S17 (Faz 38, bitti) | Kişi başı ortalama sepet, fiş başına ürün ve verdiği indirim aynı satırda. |
| Puan ile Satışlar | `/reports/point-sales` | — | eksik | [POS'a bağlı] Kardo'da veri yokken görüldü (Çalışan Raporları altında). Sadakat hareketlerinde ödül kullanımı var (`/panel/sadakat/hareketler`, Faz 55) ama ürünün puanla alındığı satış satırı yok | R17, P48 (POS-9) | Puanla alınan ürünlerin maliyeti personel maliyeti raporuna eklenir. |
| Stok Tüketimi | `/reports/stock-usages` | `/panel/stok/tuketim?gorunum=kullanim` (reçeteden düşen, zayi, sayım farkı, gerçek kullanım ve sapma; gün, hafta, ay, yıl) | var | — | T12 (Faz 50, bitti) | Tüketim satış adediyle yan yana verilir; reçete sapması görünür. |
| Stok Tüketim Raporu | `/reports/stock-consumptions` | `/panel/stok/tuketim` (`panel/stock/ConsumptionPage.tsx`; hareket türüne göre açılış, giriş, çıkış, kapanış, tutar; şube, depo, kategori süzgeci) | var | — | T12 (Faz 50, bitti) | Hareket türüne göre giriş, çıkış ve maliyet tek tabloda; depo ve şube süzgeci vardır. |
| ↳ Stok Tüketim Raporu — tarih ön ayarı | `?date_gteq=…` | `/panel/stok/tuketim?bas=…&bit=…` hazır tarih aralıkları | var | — | T12 (Faz 50, bitti); G5 | Tarih ön ayarları bütün raporlarda aynıdır. |

## 2.12 Ayarlar

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| · İşletme Bilgileri | `/settings/restaurant-info` | `/panel/isletmeler` (şirket türü, adres, il, ilçe, telefon, iletişim e-postası, logo yükle / kaldır: `panel/settings/BusinessLogo.tsx`), şube haftalık çalışma saatleri (`panel/settings/WorkingHoursDialog.tsx`), `/panel/ayarlar` merkezinde dizinli; iş günü kesim saati `/panel/satis-raporlari/is-gunu` | var | — | G9 (Faz 54 bitti) | Çalışma saati şube başına tutulur ve iş günü sınırı raporlara bu değerden gider. |
| · İşletme Ayarları | `/settings/restaurant-settings` | `/panel/ayarlar` ayarlar merkezi (dağınık ayar sayfaları dizinlenir ve aranır, son değişiklikler); sayfalar yerinde: `/panel/finans/ayarlar`, `/panel/planlama-ayarlari`, `/panel/mesai-kurallari`, `/panel/hatirlatmalar`, `/panel/stok/satis-dusumu`, `/panel/satis-raporlari/is-gunu`, şüpheli işlem ayarları | kısmi | [POS'a bağlı] Tek ayar ekranı Faz 54 ile geldi; kalan yalnızca satış ekranı anahtarları (yaklaşık 60) | K5 (POS-3); G9 (Faz 54 bitti) | Ayar değişikliği kaydet düğmesiyle ve "kim, ne zaman değiştirdi" kaydıyla yapılır; anında sessiz kayıt yoktur. |
| · POS Onayları | `/settings/pos-approvals` | — (benzeri: şüpheli işlem kuralları `panel/ReceiptAlerts.tsx`; `/panel/onaylar` onay kutusu yalnızca izin, vardiya ve mesai onayları içindir) | eksik | [POS'a bağlı] Satış ekranı işlemleri için onay kuralı ve onaycı tanımı yok | K6 (POS-4) | Eşikler şube başına tanımlanır ve onaycı yoksa kural kaydedilmez. |
| · Abonelik | `/settings/subscription` | `/panel/abonelik` (`panel/BillingPage.tsx`) | var | — | — (mevcut) | Dönem ve modül değişiminin tutarı ödeme öncesi satır satır gösterilir. |
| · Ek Paketler | `/settings/subscription/addons` | `/panel/ayarlar/moduller` (`panel/ModulesPage.tsx`) | var | Kardo'da 29 paket; bizde 8 modül (Satış ve kasa, Prim ve hedef, Kasa bağlantı merkezi, Gider ve kasa, Stok, Veri API'si, Sadakat, Yapay zekâ asistanı), dört kategoride | — (mevcut, Faz 27; Stok modülü Faz 49, bitti) | Kapalı modül menüde kilitli görünür ve tek tıkla açılır; satın alınmamışsa fiyatı o anda söylenir. |
| ↳ Ek Paketler — kategori süzgeci | `?category=…` | `/panel/ayarlar/moduller?kategori=…` (`panel/ModulesPage.tsx`: kategori çipleri, kartta kategori adı) | var | — | Faz 57 bitti | Modül kartında neyi açtığı ve hangi modüle bağlı olduğu yazar. |
| · Paketlerim | `/settings/subscription/addons/mine` | `/panel/ayarlar/moduller`, `/panel/abonelik` modül listesi | var | — | — (mevcut) | Açık modüller aboneliğin sonraki dönem tutarıyla birlikte görünür. |
| · Kayıtlı Kartlar | `/settings/subscription/saved-cards` | `/panel/abonelik` kayıtlı kart bölümü (`panel/BillingPage.tsx`) | var | Tek kart; ayrı sayfa değil | — (mevcut) | Kart süresi dolmadan önce uyarı gider ve kart numarası bizde saklanmaz. |
| · AI Kredisi › Bakiye | `/settings/subscription/ai-credits` | `/panel/yapay-zeka?sekme=kredi` (`panel/ai/AiCreditsTab.tsx`: kalan kredi, aylık ücretsiz kullanılan / verilen, ek kredi; düşük ve biten kredide bildirim) | var | Ek kredi satın alma akışı yok (Kardo'da da görülemedi); aylık ücretsiz kredi modülle gelir | N3 (Faz 56 bitti) | Kota ay içinde bitmeden önce uyarır ve kişi başı sınır konabilir. |
| · AI Kredisi › Kullanım geçmişi | `/settings/subscription/ai-credits/usage` | `/panel/yapay-zeka?sekme=kredi` kullanım tablosu (süzgeçler adreste: dönem, hareket, özellik, kişi; kişiye ve özelliğe göre dağılım; CSV ve Excel) | var | — | N3 (Faz 56 bitti) | Kullanım kişi ve özellik bazında dışa aktarılır. |
| · AI - MCP | `/settings/ai-mcp` | `/panel/yapay-zeka?sekme=baglantilar` (`panel/ai/AiConnectionsTab.tsx`: bağlı asistanlar, son 30 erişim, iptal; yönetici hesaptaki bütün bağlantıları görür) | var | — | N2 (Faz 56 bitti) | Bağlı asistanın son erişimi ve okuduğu kapsam görünür; bağlantı tek tıkla kesilir. |
| · API Erişimi › API anahtarları | `/settings/api` | `/panel/ayarlar/api` Anahtarlar sekmesi (`panel/ApiAccessPage.tsx`: salt okuma ya da okuma+yazma, şube kapsamı, son kullanma, iptal / geri al); `/v1` okuma uçları | var | — | B3 (Faz 52 bitti) | Anahtar şube kapsamı ve salt okuma/yazma ayrımıyla oluşturulur. |
| · API › Kullanım | `/settings/api/usage` | `/panel/ayarlar/api?sekme=kullanim` (anahtar başına günlük istek ve ret, reddedilenler nedenleriyle) | var | — | N12, B2 (Faz 52 bitti) | Reddedilen istekler nedenleriyle listelenir. |
| · API › Yazma kayıtları | `/settings/api/writes` | `/panel/ayarlar/api?sekme=yazma` (satış gönderme anahtarları dahil dış kaynaklı her yazma; işlem geçmişinde "kaynak: API") | var | — | N12 (Faz 52 bitti) | Dış kaynaklı her yazma işlem geçmişinde "kaynak: API" olarak görünür. |
| · API › Yenilikler | `/settings/api/changelog` | `/panel/ayarlar/api?sekme=yenilikler` (API kapsamlı sürüm notları; `GET /release-notes?scope=API`); uyumsuz değişiklik anahtar sahibine bildirim ve e-postayla | var | — | N12, N11 (Faz 51–52 bitti) | Kırıcı değişiklik anahtar sahibine e-postayla önceden bildirilir. |

## 11.1 Ek bulgular (şemaya sonradan eklenen satırlar)

| Kardo sayfası | yol kalıbı | bizdeki karşılık | durum | eksik olan / fark | faz veya madde | Kardo'dan iyi yapacağımız |
|---|---|---|---|---|---|---|
| · Adisyon Fişi düzenleyicisi | `/pos-settings/receipt-templates/<kimlik>` | — | eksik | [POS'a bağlı] 11 bloklu düzenleyici; kendi satış ekranına bağlı | K9 (POS-7) | Bloklar sürüklenerek sıralanır ve gerçek fişle önizlenir. |
| · Mutfak Fişi düzenleyicisi | `/pos-settings/receipt-templates/<kimlik>` | — | eksik | [POS'a bağlı] 5 bloklu düzenleyici; kendi satış ekranına bağlı | K9 (POS-7) | Mutfak fişinde not ve alerjen uyarısı büyük puntoyla ayrı blok olur. |
| · Günlük Şube Raporu | `/franchises/daily-report` | `/panel/finans/raporlar` günlük özet (`panel/finance/FinanceReportsPage.tsx`); gün defteri `/panel/satis-raporlari/ledger` | var | Kardo'da kilitli (yalnız merkez ofis); kendi tasarımımızla; günlük özette fire maliyeti artık var (kutu, sütun, gün ayrıntısında zayi listesi) | M7 (Faz 47), S8 (Faz 38); fire Faz 57 bitti | Rapor elle "oluşturulmaz"; her gün için hazırdır ve kapanış durumunu gösterir. |
| · Numaratör TV ekranı | eski uygulama, gizli anahtarlı yol | — | eksik | [POS'a bağlı] Kardo'da görülemedi; kendi tasarımımızla; kendi satış ekranına bağlı | YENİ (N8); POS | Bağlantı yenilendiğinde eski ekran "bağlantı değişti" der; anahtar sızarsa tek tıkla iptal edilir. |
| · Hızlı Sayım | `/stock/stock-cards/<kimlik>/fast-control` | `/panel/stok/sayim/:id` envanter sayımı kartı (`panel/stock/CountsPage.tsx`: depo ve gün başına kart, barkod ve kamerayla okutma, kör sayım); kör gün sonu sayımı `/m/sayim` ayrı tür | var | — | T9, T13 (Faz 49–50 bitti) | Okutulan barkod tanınmıyorsa o anda stok kartına eşlenir. |
| · Sayım kontrolü | `/stock/stock-cards/check/<tarih>` | `/panel/stok/sayim/kontrol` (`panel/stock/CountsPage.tsx`, `StockCountCheckPage`: depolar yan yana, beklenen, fark, tutar); kartta satır onayı ve "Stokları eşitle" (API `counts/:id/lines/approve`, `counts/:id/approve`) | var | — | T13, R14 (Faz 50 bitti) | Eşitleme yalnızca onaylanan satırlara uygulanır ve geri alınabilir bir düzeltme hareketi açar. |

## Pencere açığı özeti

Şema bölüm 3 (3.1–3.9) ve 11.2'deki pencerelerden bizde karşılığı olmayanlar. "Var" olanlar kısaca anıldı, açık olanlar hangi fazda gelecekse yanında yazıldı.

**13 Aralık (51–57 sonrası):** artık bizde olan pencereler: komut paleti, yardım menüsü ve `/panel/yardim`, rehber kutusu ve tur balonları (Geri, sonra hatırlat), ortak tarih aralığı seçici, Yeni Destek Talebi (3.1); asistan yan paneli, model seçimi, hazır soru önerileri, geçmiş, belge ekleme (mikrofon yok), Modeller hakkında bilgi, Model sırasını yönet (3.1, 3.4); Eşleştirme Ekle (N5); gelen e-Fatura süzgeçleri (WEGS Filtreler); AI ile Kalemleri Oku (yapay zekâ sağlayıcısı bağlanınca açılır); Anahtar Oluştur ve dış asistan bağlantı rehberleri (3.9). Aşağıdaki maddeler ilk sayımdan kalmadır; POS dışı açık pencere olarak yalnızca dil menüsü ve Etkin Diller (N14) kaldı.

**Çerçeve ve üst düzey (3.1)**
- Bizde var: bildirim çekmecesi (`components/NotificationBell.tsx`), hesap seçici ve kullanıcı menüsü, tema seçimi, e-posta doğrulama bandı (`panel/PanelLayout.tsx`).
- Kardo Asistan yan paneli, model seçimi, hazır soru önerileri, geçmiş, belge ekleme ve mikrofon → G12 (sonra) ve N3.
- Komut paleti (⌘K) → G4 (Faz 51).
- Yardım penceresi (sayfa rehberi, ilk adımlar, destek) → G4 (Faz 51), G8 (Faz 54).
- Rehber kutusu ve tur balonları → N10.
- Dil menüsü → N14.
- Ortak tarih aralığı seçici (tek bileşen, hazır aralık + iki ay) → G5 (Faz 51); bugün sayfa başına ayrı hazır aralık çipleri var.
- Yeni Destek Talebi → G8 (Faz 54).
- Yeni Müşteri (cari) → K10 (POS-8).
- POS onay talebi işlemleri → K6 (POS-4).
- Kardo Loyalty'ye Abone Ol → N1.

**POS Ayarları › Menü (3.2)** — 20 pencerenin hiçbiri yok
- İşlemler menüsü, Yeni Kategori, kategori/ürün ⋯ menüsü, Arşivle onayı, Kategoriyi Taşı, Kategori KDV oranını güncelle, Yeni Ürün, Ek Barkod Ekle, satır içi fiyat/KDV düzenleyici → K1 (POS-1); Taşı ve toplu KDV ayrıca N15.
- Opsiyon Ekle, Bağlı anahtarı, Yeni Ürün Opsiyonu, Malzeme ekle, Yeni Menü Slotu, Menü slotu ekle, Alternatif grup → K7 (POS-5).
- Ham Madde Ekle ve ham madde sil onayı → T10 (Faz 50).
- Yeni Rapor Grubu → S18 (Faz 38).
- Kategoriye Toplu Uygula ve satır içi puan düzenleyici → P37 (POS-9).

**POS Ayarları › Salon, kampanya, indirim, ödeme (3.3)** — 18 pencerenin hiçbiri yok
- Yeni Bölüm, Grid boyutu, Yeni Masa, Toplu masa oluştur, masa yerleşimi, Aksesuarı düzenle → K3 (POS-2).
- Yeni Masa Renk Zamanlayıcısı → K9 (POS-7).
- Yeni Kampanya, Kampanyayı sil, Yeni Kampanya Koşulu, Yeni Happy Hour ve sil, Yeni Süreli İndirim ve sil → K8 (POS-6).
- Yeni İndirim Türü, Yeni Ödeme Yöntemi, Yeni Ön Tanımlı Not → K2 (POS-1). Ödeme kalemi ekleme penceresi kasa kapanışı için var (`panel/finance/FinanceSettingsPage.tsx`).
- Yeni Paket Servis Müşterisi → K10 (POS-8).

**Cihaz, yazıcı, fiş; Entegrasyonlar (3.4, 11.2)** — hiçbiri yok
- Yeni Tanımlı Cihaz, Yeni Yazıcı, Yeni Şablon, şablon ⋯ menüsü, Yeni Slider → K9 (POS-7).
- Yeni Numaratör Ekranı, numaratör ⋯ menüsü, yazıcı çekmecesinin "Mutfak Ekranı" hâli ve mutfak ekranı ⋯ menüsü → N8 (POS-7).
- Modeller hakkında bilgi, Model sırasını yönet, Eklentiyi seç → N3.
- Eşleştirme Ekle (fatura satırı ↔ stok kartı) → N5.

**Personel (3.5)**
- Bizde var: kişi davet etme ve düzenleme (`panel/PeopleDialogs.tsx`), özlük sekmelerini düzenleme, yeni vardiya, rol ekleme ve silme, şablon uygulama / haftayı şablon yapma, elle giriş-çıkış kaydı, yeni prim planı, yeni görev ve tekrarlı görev.
- Yeni hızlı vardiya, İstasyon ekle, Yeni kadro kuralı → N9 (Faz 41).
- Şablon ekle menüsündeki "boş şablon / geçmişten" yolları → P13 (Faz 41); "haftayı kopyala" var.
- Yeni Personel Bildirimi → P38 (Faz 42).
- Yeni Mola Süre Aralığı → P21 (Faz 41).
- İzin Talebi Ekle (yönetici adına) → P30 (Faz 40).
- Yeni Acil Görev → P41 (Faz 43); görev ⋯ › Görev Raporu → P42 (Faz 43).
- Yeni Soru, Soruyu Kaldır → P45 (Faz 44).

**Muhasebe Kayıtları (3.6)**
- Bizde var: süzgeçler, yeni sabit maliyet ve arşivleme, yeni kasa kapanışı, gider ve diğer ödeme pencereleri (`panel/finance/*`).
- Ödeme Ekle, kalem kaldır / geri al → K4 (POS-2).
- Yeni Ürün KDV Oranı ve sil onayı → M15 (Faz 48; POS-1).
- Yeni Borç / Yeni Ödeme (personel) → P33 (Faz 46).
- Yeniden Hesapla (ürün maliyeti) → M16 (Faz 50).
- Yeni Tedarikçi, Yeni Fatura Müşterisi, cari hareketler ⋯ menüleri (yeni fatura, ödeme, tahsilat, irsaliye, Excel) → M10, M11 (Faz 48).
- Yeni Fatura / Fatura Düzenle, fatura ⋯ menüsü (onayla, PDF, sil), Faturayı Sil, Onayla, Satış/Alış Faturasını Düzenle, Alan ekle menüsü → M12 (Faz 48).
- AI ile Kalemleri Oku → N6.
- Yeni Etiket → N7.
- WEGS Filtreler → N4.

**Stok (3.7)** — 14 pencerenin hiçbiri yok
- Yeni Depo, Yeni Stok Birimi, Yeni Stok Ürün Kategorisi, Yeni Stok Ürünü, Stok Kartlarını İçe Aktar, Yeni Stok Girişi, Düzenleme Modunu Aç, miktar satır içi düzenleyici, Yeni Atık Kaydı, kaydedilmemiş değişiklik uyarısı, Stokları Sıfırla → T1–T9 (Faz 49).
- Yeni Maliyet Kaydı, sepet satırı düzenleyici (transfer), Stokları Eşitle → T13, T14, M16 (Faz 50).
- Ürünlere Opsiyon Olarak Ekle → K7 (POS-5).

**Raporlar (3.8)**
- Bizde var: hazır tarih aralıkları ve iki tarih alanı, işletme / şube / personel süzgeçleri.
- Tarih ekle takvimi (10 güne kadar ayrı gün) → N16 (Faz 38).
- Kategori ağaç seçimi → S11 (Faz 38).
- Ürün ve seçim grubu çoklu seçimi → S17 (Faz 38), S19 (POS).
- Ödeme yöntemi ve entegrasyon çoklu seçimi → S7, S10 (Faz 38).

**Ayarlar (3.9)**
- Bizde var: kart ekleme ve değiştirme, modül satın alma (`panel/BillingPage.tsx`, `panel/ModulesPage.tsx`).
- Etkin Diller → K12 (POS-9), N14.
- İzin Verilen İndirim Oranları → K5 (POS-3).
- Onaycı seçimi → K6 (POS-4).
- Anahtar Oluştur → B3 (Faz 52).
- "API anahtarıyla bağlan" ve bağlantı rehberleri → N2.

---

## Kayıt türü açığı özeti

Şema bölüm 4'teki 95 kayıt türü `apps/api/prisma/schema.prisma` ile karşılaştırıldı: **19 var, 10 kısmi, 66 yok.**

**13 Aralık notu:** bu özet ilk sayımdan kalmadır ve yeniden sayılmadı. 36–57. fazlarla rehber ilerlemesi, yenilik, destek talebi, API anahtarı, istek ve yazma kaydı, asistan konuşması, AI kredi hareketi, bağlı asistan, AI ayarı, gelen e-fatura, e-belge entegratör ayarı, fatura satır eşleşmesi ve sadakat programı / üye / hareketi tabloları geldi; yukarıdaki "yok" listesinin POS dışı kalemlerinin hepsi artık şemada var.

**Var (19):** personel (`User`, `Membership`), kişisel ve diğer bilgiler (`MemberProfile`), rol (`Role`, `RolePermission`), vardiya (`Shift`), haftalık şablon (`ShiftTemplate`, `ShiftTemplateSlot`), giriş-çıkış kaydı (`AttendanceRecord`), izin (`LeaveRequest`), görev (`Task`, `TaskRecurrence`), adisyon (`Sale`), adisyon kalemi (`SaleItem`), ödeme (`SalePayment`), sabit gider (`RecurringCost`, `RecurringCostOccurrence`), kasa kapanışı (`CashClosing`, `CashClosingLine`), ek paket aboneliği (`AccountModule`), kayıtlı kart (`Subscription` üzerindeki sağlayıcı anahtarı), abonelik faturası ve ödemesi (`Invoice`, `Payment`), panel bildirimi (`Notification`), şube (`Branch`), kullanıcı hesabı (`User`).

**Kısmi (10):** menü kategorisi (`ProductCategory` yalnız eşleme kategorisi) · personel ürün puanı (`BonusPlan` puan planı; ürün başına ücretsiz alım puanı yok) · ödeme yöntemi (`ClosingPaymentLine` ve `PosMapping`; satış ekranı davranışı yok) · vardiya kuralları (`TimesheetSettings` günlük ve haftalık sınır; dinlenme ve üst üste gün yok) · hedef (`BonusPlan`; ürün, kategori ve ödeme yöntemi türleri yok) · ürün KDV oranı (`PosMapping` KDV eşlemesi) · sayım kartı (`CountSession`, `CountEntry` kör sayım; depo ve eşitleme yok) · API anahtarı (`SalesApiKey` yalnız satış gönderme) · rehber ilerlemesi (`AccountOnboarding` kurulum ilerlemesi) · işletme bilgileri ve ayarları (`Business`, `BillingProfile` ve modül ayar tabloları; logo ve çalışma saati yok).

**Yok (66), modül bazında:**
- **Menü (13)** → POS-1, POS-5, Faz 50: ürün, ürüne özel opsiyon, reçete satırı, ek barkod, ürün fiyat geçmişi, rapor grubu (Faz 38), ürün opsiyonu, opsiyon öğesi, öğe malzemesi, ürün–opsiyon bağlantısı, menü slotu, slot bileşeni, ürün–slot bağlantısı ve alternatif grup.
- **Salon, kampanya, indirim, ödeme (11)** → POS-1, 2, 6, 7, 8: bölüm, masa, kroki yerleşimi, masa renk zamanlayıcısı, kampanya, kampanya koşulu, happy hour, süreli indirim, indirim türü, paket servis müşterisi ve adresleri, ön tanımlı not.
- **Cihaz, yazıcı, fiş, onay (7)** → POS-4, POS-7, N8: tanımlı cihaz (bizdeki `KioskDevice` yalnız giriş-çıkış tableti), yazıcı / mutfak ekranı, numaratör ekranı, fiş şablonu, slider görseli, POS onay talebi, POS onay kuralı ve onaycılar.
- **Personel (7)** → Faz 41, 42, 44: istasyon, hızlı vardiya, kadro kuralı (N9), personel bildirimi (P38), mola süre aralığı (P21; bizdeki `BreakType` mola türüdür), anket sorusu, operasyon anketi oturumu (P45).
- **Muhasebe, cari, fatura (10)** → Faz 46, 48, 50: tedarikçi, müşteri işletme, POS (cari) müşterisi (POS-8), fatura, fatura kalemi, etiket (N7), personel ödemesi / borcu (P33), ürün maliyet geçmişi (M16), gelen e-fatura (N4), fatura satır eşleşmesi (N5).
- **Stok (9)** → Faz 49–50: depo, depo transferi, stok birimi, stoklu ürün kategorisi, stoklu ürün, stok maliyet kaydı, stok hareketi, stok girişi, atık kaydı.
- **Entegrasyon, AI, çerçeve (9)** → N1–N4, N11, N12, G8: AI ayarı, e-belge entegratör ayarı, asistan konuşması, AI kredi hareketi, API istek ve yazma kaydı, bağlı asistan, destek talebi, yenilik, sadakat programı.

Not: Kardo'da karşılığı olmayıp bizde bulunan kayıt türleri de var (vardiya değişim talebi, açık vardiya ve başvurusu, müsaitlik, belge onayı ve sürümleri, personel belgesi ve bitiş takibi, not/uyarı kaydı, şüpheli işlem incelemesi, gider, elle ciro, sayım şablonu, prim hakedişi, sessiz saatler). Bunlar eşleşme tablosunun dışında kaldı.

---

## İlişki kuralları

Şema bölüm 5 ve 11.4'te doğrulanan davranışlardan uygulamamızın uyacağı kurallar.

**Aynen uyacağımız (Kardo'da doğrulanan, doğru davranış)**
1. **Taslak fatura stoğa ve maliyete dokunmaz.** Stok girişi, defter hareketi ve maliyet kaydı yalnızca onayla oluşur; fatura kalemleri listesi ve KDV raporları yalnızca onaylıları sayar (Faz 48, 49).
2. **Onayı kaldırmak ters hareket açar.** Hareket defterinde "fatura" ve "fatura onayı kaldırıldı" ayrı türlerdir; kayıt silinmez (Faz 49).
3. **Elle stok düzeltmesi ayrı hareket türüdür.** Yeni toplam girilir, fark kadar "elle düzeltme" hareketi oluşur; maliyet satırı eklenmez (T5, T6).
4. **Sayım kendi başına stoğu değiştirmez.** Sayım yalnızca farkı gösterir; stok ancak "eşitle" ya da satır onayıyla "sayım düzeltmesi" hareketi olarak değişir (T13, R14).
5. **Depo transferi iki bacaklıdır:** kaynakta çıkış, hedefte giriş; iki depo bakiyesi birlikte değişir (T14).
6. **Ürün maliyeti = ana reçete + zorunlu opsiyon öğeleri.** İsteğe bağlı ekler maliyete katılmaz, maliyet aralığı olarak gösterilir (M16, T10).
7. **Satış, satış deposundan düşer;** satışta stok düşümü işletme ayarıyla açılıp kapanır (T1, T11).
8. **Stoklu ürün detayında "kullanan ürünler" görünür** (reçete ve opsiyon üzerinden); hammadde değişikliğinin etkisi oradan okunur (T3, T10).
9. **Toplu fiyat değişikliği de fiyat geçmişine düşer** (K1, S16).
10. **İş günü işletmenin açılış saatinde başlar;** raporlar, kasa kapanışı ve Z mutabakatı aynı pencereyi kullanır (bizde Faz 47'de böyle; S20 ile bütün raporlara yayılır).
11. **Kampanya, happy hour ve süreli indirim onay istemez;** elle yapılan indirim, ikram ve iptal onay kuralına tabidir (K6, K8).
12. **Rol, personel formunu, takip süzgecini ve görev atamasını besler;** "mesai aktif" kapalı kişi vardiya seçicilerinde çıkmaz (bizde Faz 39'da var).
13. **Onaylı izin vardiya planına girer** (bizde var: izinli hücre ve çakışma uyarısı).
14. **Stok birimi, KDV grubu, yazıcı ve kategori ağacı** bütün formlarda tek kaynaktan seçilir; kullanımdaki tanım silinmez, arşivlenir.

**Kardo'nun zayıf yanları ve bizim kuralımız**
1. *Onaysız tek tıkla oluşturma (kopyala; yeni sayım kartı bütün depolar için).* → Kopyalama ve toplu oluşturma önizleme ve onay ister; işlem geri alınabilir.
2. *Kalıcı silme istisnaları (kampanya, happy hour, süreli indirim, KDV oranı, sabit gider, fatura, rol; stok girişi yalnız silinir).* → Varsayılan arşivdir; geçmiş kayıtlarda kullanılmış tanım silinemez. Belge niteliğindeki kayıt (fatura, stok girişi) silinmez, iptal edilir ve ters hareket açar.
3. *Taslak faturanın cariye etkisi tutarsız (satış taslağı bakiyeye giriyor, alış taslağı yalnız "toplam borç"a).* → İki yönde tek kural: taslak hiçbir bakiyeye girmez; ekstrede "taslak" rozetiyle ayrı satırda görünür.
4. *Elle stok düzeltmesinde neden sorulmuyor.* → Neden zorunludur (sayım farkı, bozulma, kayıp, hatalı giriş, diğer + not), ayrı izin ister ve işlem geçmişine eski-yeni değerle yazılır.
5. *Fire, kalemin "hareket akışı"nda görünmüyor ama defterde görünüyor (iki ayrı kaynak).* → Tek hareket defteri, tek yazım noktası; bütün görünümler aynı tablodan okur (T6).
6. *Atık kaydında depo alanı yok.* → Atıkta depo ve neden zorunludur.
7. *Stok girişi düzenlenemiyor, yalnız siliniyor; hareket defteri yaklaşık 6 ay saklanıyor.* → Düzeltme ters kayıtla yapılır; defter süre sınırı olmadan saklanır.
8. *Sabit maliyet tedarikçi sayfasında görünmüyor, fatura ya da ödeme üretmiyor; etiket alanı yok.* → Bizde beklenen ödemeler üretiliyor ve "ödendi" gider açıyor (Faz 47); Faz 48'de cari karta bağlanır ve etiket alır.
9. *Rapor grubu tanımlanıyor ama hiçbir rapor kullanmıyor.* → Rapor grubu ancak en az bir raporda süzgeç ve kırılım olarak kullanılacaksa eklenir (S18).
10. *Etiket yalnız fatura kalemi düzeyinde; fatura listesi süzgecinde yok.* → Etiket fatura, kalem, gider ve sabit maliyette ortak ve her listede süzgeçtir (N7).
11. *Masa raporu yalnız adisyonu olan masaları, Personel İndirimleri yalnız puanı yeten ürünleri gösteriyor.* → Boş olan da gösterilir (sıfır satış, "kaç puan eksik"); gizlenen kayıt yoktur.
12. *KDV grubu, yazıcı ve rapor grubu detay kartlarında görünmüyor.* → Detay sayfası formdaki bütün alanları gösterir.
13. *Ayarlar anında, kaydet düğmesi olmadan kaydediliyor (varsayım).* → Hassas ayarlar kaydet düğmesi ve işlem kaydıyla değişir.
14. *"Tüm zamanlar" aralığında KDV raporu hata veriyor.* → Her raporda üst sınır açık yazılır ve sınır aşımı anlaşılır iletiyle reddedilir.
15. *Türün tek fiş şablonu silinemiyor ama etkin şablonu seçtiren denetim yok; numaratör hangi mutfak ekranını izleyeceğini seçtirmiyor.* → Etkin şablon ve izlenen ekran açıkça seçilir.
16. *Satış ekranına geçişte ikinci giriş isteniyor.* → Tek oturum.
17. *Tur balonlarında "Geri" yok.* → Turda geri adımı ve "sonra hatırlat" vardır.

---

## Final listeye eklenecek YENİ maddeler

Final hedef listesinde karşılığı olmayan Kardo sayfaları için öneriler. Listede zaten bulunanlar buraya alınmadı; hangi koda bağlandıkları tablonun altında yazılı.

| kod | ad | kısa kapsam | önerilen faz / modül | öncelik |
|---|---|---|---|---|
| N1 | Sadakat programı | Damga, para puan ya da yüzdelik indirim; müşteri kaydı ve puan hareketleri; ayrı ücretli modül | POS-9 sonrası (yeni: Sadakat); K10 müşteri carisine bağlı | düşük |
| N2 | Dış yapay zekâ asistanı bağlantısı | Dış asistanların hesaba bağlanması, bağlı asistan listesi, bağlantı kesme, salt okuma varsayılanı | Faz 52 sonrası (B3 üzerine); Kasa bağlantı merkezi ya da yeni modül | düşük |
| N3 | Asistan kotası ve ayarları | Aylık kota ve kullanım geçmişi (kişi, özellik), sağlayıcı ve model ayarı; G12'nin yönetim ekranları | G12 ile birlikte (sonra) | düşük |
| N4 | e-Belge entegrasyonu ve gelen faturalar | Entegratör bağlantı ayarı, gelen e-fatura listesi, taslak alış faturasına dönüştürme, ödeme yöntemi eşlemesi | Faz 48 sonrası (48b); Gider ve Muhasebe | orta |
| N5 | Fatura satır eşleşmeleri | Tedarikçi vergi no + satır metni / barkod / stok kodu → stok kartı, birim, çarpan; eşlenmemişler listesi | Faz 49 (stok kartıyla birlikte); Stok | orta |
| N6 | Belgeden fatura kalemi okuma | Yüklenen fatura görselinden kalem önerisi; kullanıcı onaylamadan kaydedilmez | Faz 48 sonrası; G12 ve N3'e bağlı ücretli ek | düşük |
| N7 | Etiketler | Yönlü (gelir / gider), renkli etiket; fatura, kalem, gider ve sabit maliyette ortak; listelerde süzgeç | Faz 48; Gider ve Muhasebe | orta |
| N8 | Numaratör ve mutfak ekranı | Mutfak ekranı (yazıcı türü olarak), müşteriye dönük sipariş durumu TV ekranı, gizli bağlantı ve yenileme, tema, ses | POS-7; Satış Ekranı | orta |
| N9 | Planlama ayarları | İstasyon, hızlı vardiya, kadro kuralı (gün/saat başı kişi), dinlenme ve üst üste gün kuralı, kural başına uyar / engelle | Faz 41; çekirdek | orta |
| N10 | Rehber turları | Sayfa başına etkileşimli tur, rehberler sayfası, tamamlanma durumu; kurulum sihirbazıyla birleşir | Faz 51; çekirdek | orta |
| N11 | Yenilikler | Sürüm notları listesi ve detayı, menüde "yeni" rozeti; içerik platform panelinden girilir | Faz 54; çekirdek | düşük |
| N12 | API kullanım ve yazma kayıtları | Anahtar başına kullanım, reddedilen istekler, dış kaynaklı yazma kaydı, API sürüm notları | Faz 52 (B2, B3 üzerine); Kasa bağlantı merkezi | düşük |
| N13 | Hesap: profil ve güvenlik | Oturum açıkken ad, profil resmi, telefon, e-posta ve parola değiştirme; açık oturumlar | Faz 54; çekirdek | yüksek |
| N14 | Arayüz dili | Panel ve personel ekranında dil seçimi (önce Türkçe + İngilizce); K12'deki çok dilli adlardan ayrı | POS-9 ile ya da sonra; çekirdek | düşük |
| N15 | Menü yönetimi ekleri | Menünün satış ekranı görünümü (kutucuk düzeni), kategori taşıma, kategoriye toplu KDV, tekrarlanan barkod denetimi | POS-1; Satış Ekranı | düşük |
| N16 | Gün karşılaştırma raporları | İki günü "aynı saate kadar" ödeme yöntemi ve kanal bazında karşılaştırma; seçilen ayrı günleri (10'a kadar) yan yana koyma | Faz 38; Satış | orta |

**Aday görünüp listede zaten olanlar (yeni madde açılmadı):** kroki tasarımcısı → K3 · fiş şablonu düzenleyicisi → K9 (blok düzenleyici ayrıntısı POS-7 kapsamına yazılmalı) · satış ve alış faturaları tam sayfa formu → M12 · kanal raporu → S5, S10 · komut paleti → G4 · çok dilli ad → K12 · barkod etiketleri, toplu fiyat, Excel ile fiyat → K1 · ek paket kataloğu, kayıtlı kart, abonelik → bizde mevcut (Faz 27 ve abonelik) · ikram ve personel tüketimi → S5, S11, P48 · API anahtarları → B3 · yapay zekâ asistanının kendisi → G12 · destek talebi → G8 · işlem geçmişi → G7.

---

## Sayılar

Güncel (13 Aralık, 51–57 sonrası; 231 satır = önceki 222 + 9 Loyalty satırı). "POS'a bağlı" = kalan açık yalnızca kendi satış ekranımızla (POS-1…10) kapanır; bu satırların "eksik olan" sütunu `[POS'a bağlı]` ile başlar.

| ölçü | toplam | var | kısmi | eksik | kapsam dışı |
|---|---|---|---|---|---|
| Bütün satırlar | 231 | 156 | 17 | 57 | 1 |
| önceki 222 satır | 222 | 155 | 12 | 54 | 1 |
| yeni Loyalty satırları | 9 | 1 | 5 | 3 | — |
| açık satırlardan POS'a bağlı | 64 | — | 10 | 54 | — |
| POS'a bağlı olmayan açık | 10 | — | 7 | 3 | — |

Alt başlığa göre (var / kısmi / eksik): 2.1 → 16/2/3 (+1 kapsam dışı) · 2.2 → 2/1/14 · 2.3 → 0/2/14 · 2.4 → 0/0/8 · 2.5 → 0/0/4 · 2.6 → 2/1/0 · 2.7 → 26/2/1 · 2.8 → 36/2/0 · 2.9 → 24/0/0 · 2.10 → 2/6/3 · 2.11 → 32/0/6 · 2.12 → 13/1/1 · 11.1 → 3/0/3.

POS'a bağlı olmayan 10 açık satır:
- WEGS Ayarları (kısmi): gerçek e-belge entegratörü sürücüsü yok (`EINVOICE_DRIVER` yalnız none/fake).
- Kardo Asistan (kısmi): serbest soru için gerçek yapay zekâ sağlayıcısı sürücüsü yok (`AI_DRIVER` yalnız none/fake); 15 hazır soru çalışıyor.
- Geri Bildirimler, QR Menü (eksik): masaya bağlanmayan misafir anketi satış ekranı olmadan kurulabilir.
- Loyalty › Kurulum (kısmi): adım adım sihirbaz ve canlı kart önizlemesi yok.
- Loyalty › Program Kurgusu (kısmi): kazanım ve ödül ürünü listeleri yok.
- Loyalty › Ödeme yöntemleri (eksik): ödeme tipine göre puan vermeme kuralı yok.
- Loyalty › Cüzdan Ayarları (eksik): kart görünümü, kayıt QR'ı, web kartı ve cüzdan kartı yok.
- Loyalty › Loyalty Adisyonları (kısmi): fiş no sütunu ve fişe geçiş yok.
- Loyalty › Hareketler (kısmi): ad ya da telefonla arama ve adreste süzgeç yok.
- Loyalty › Müşteriler (kısmi): Excel'e aktarma, kayıt tarihi süzgeci, e-posta ve kampanya izni alanları yok.

İlk ikisi yalnızca gerçek sağlayıcı sürücüsü bekliyor (ekranlar hazır). Loyalty ve QR ayrıntısı ve faz önerisi: `sadakat-qr-eksikleri.md`.

Dalga 4 planının beklediği (222 satır üzerinden): 155 var / 10 kısmi / 54 eksik / 3 kapsam dışı. Gerçekleşen (aynı 222 satır): 155 var / 12 kısmi / 54 eksik / 1 kapsam dışı. Fark: Kardo Destek iki satırı "var"a geçti; WEGS Ayarları ve Kardo Asistan sağlayıcı sürücüsü olmadığı için kısmi kaldı; Geri Bildirimler POS dışına alındı.

Önceki sayımlar: 13 Aralık 10:00 UTC (36–50 sonrası) 121 var / 27 kısmi / 71 eksik / 3 kapsam dışı · 03:15 (37/39/45/47 dalı) 30 / 49 / 140 / 3.

## Belirsizlikler

- Kardo'da veri olmadığı için içeriği görülemeyen raporlar (kanal, ikram, opsiyon raporları, ödeme yöntemi karşılaştırma, adisyon raporları) yalnızca ad ve süzgeçlerinden eşlendi.
- "var / kısmi" ayrımında ölçü şu oldu: Kardo sayfasındaki bir işlem ya da pencere bizde yoksa ve final listede açık iş olarak duruyorsa "kısmi". Vardiya takvimi (ay ve gün görünümü yok) ve saatlik çizgi grafik bu ölçüyle "var" bırakıldı; daha katı sayılırsa "kısmi" olur.
- Ödeme Yöntemleri "kısmi" sayıldı; bizdeki karşılık satış ekranı tanımı değil, kasa kapanışı ödeme kalemleri ve kasa eşlemesidir. Katı okumada "eksik"tir.
- Bizim taraf yalnızca kaynak koddan ve faz belgelerinden okundu; ekranlar çalıştırılmadı (depoda test koştuğu için komut çalıştırılmadı).
- Prim planlarının ürün ya da kategoriye göre daraltılıp daraltılamadığı kodda ayrıntılı doğrulanmadı; Hedefler satırı final listedeki P36 durumuna (kısmi) dayanır.
