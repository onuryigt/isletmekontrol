# İkinci denetim c: Loyalty, Raporlar, Anasayfa, tekil öğeler, destek, ⌘K, genel yapı

Kapsam ilk denetimdeki `denetim-c.md` ile aynıdır: haritanın "Kardo Loyalty", "Raporlar" (26 + menü dışı), "Anasayfa", "Tekil üst öğeler", "Alt tekiller", "Destek ve yardım", "⌘K arama paleti" ve "Genel yapı" bölümleri. Bunlara "Dikkat çeken yetenekler" ve "Menüde görünmeyen rotalar" bölümlerinden bu alanlara düşenler eklenir.

Kaynaklar: Kardo tarafı için yalnız `00-rea-harita.md`; Kardo'ya girilmedi. Bizim taraf `origin/kardo/ustunluk` ucundaki kod (`24ceb4bc`). Kod yalnız okundu ve grep ile arandı; derleme ve test koşulmadı. Ekip raporlarından bakılanlar: `t-loyalty2.md`, `t-rapor2.md`, `t-rapor3.md`, `t-kabuk2.md`, `t-rehber.md`, `t-paket.md`, `t-ai2.md`.

Hüküm ölçüsü:
- **Biz**: bizde Kardo'da (haritada) olmayan somut bir fazlalık var.
- **Eşit**: iki tarafta da var.
- **Kardo**: Kardo'da olan bizde yok ya da eksik.

`04-son-tur.md`'deki onarım ve dil işleri "işte" diye işaretlendi; onlar hükmü değiştirmez, ama açık olarak yeniden yazılmadı.

Kısaltmalar (yollar `apps/` altında):
- `S` = `api/src/sales/sales-depth.service.ts`
- `P` = `web/src/pages/panel/sales-reports/SalesReportPage.tsx`
- `PL` = `web/src/pages/panel/PanelLayout.tsx`
- `LC` = `api/src/pos/loyalty-control.ts`
- `LCC` = `api/src/pos/pos-loyalty-control.controller.ts`
- `PLC` = `api/src/pos/pos-loyalty.controller.ts`
- `LP` = `web/src/pages/panel/pos/PosLoyaltyProgramPage.tsx`
- `NR` = `api/src/sales/network-reports.ts`

---

## Satır satır karşılaştırma

### A. Anasayfa ve tekil üst öğeler

| # | Kardo sayfası / özelliği | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 1 | Anasayfa › dönem seçici | Bugün, Dün, 7/30 gün, Bu ay, Geçen ay, Diğer; URL'de dönem | Aynı dönemler, URL'de (`api/src/overview/period-range.ts`). Fazlası: önceki döneme göre değişim ve "aynı saate kadar" kıyas (`P:299`, pano KPI) | **Biz** |
| 2 | Anasayfa › kanal, saatlik, en çok satan, ödeme kartları | Dört dağılım kartı | Dört kart rapor uçlarından besleniyor (`web/src/pages/panel/pano/PanoBreakdowns.tsx:131,165,201,204`) | Eşit |
| 3 | Anasayfa › stok nabzı | Satış / fire / ikram / personel ayrımı, maliyet, "maliyet bilinmiyor" | Dört tür (`api/src/overview/pano-home.ts:7-13`) ve uç `GET overview/stock-pulse` (`api/src/overview/pano.controller.ts:65`). Kapsama ve eksik kalem adı var. Maliyet dönemin değil bugünün maliyeti; zayi satırında satış değeri yok. | Eşit (dönem maliyeti işte: s-rapor 2) |
| 4 | Anasayfa › günlük yapılacaklar, günlük mesailer | İki kart | Bugünün ekibi ve görevler (`web/src/pages/panel/pano/TeamToday.tsx`) | Eşit |
| 5 | Anasayfa › izinler | Bu haftanın izinleri ve bekleyen talepler | `LeavesCard` (`web/src/pages/panel/pano/PanoPeopleCards.tsx:165`). Bekleyen sayısı izin sayfasına bağlanıyor (`:194-196`). Uç `GET overview/people` (`pano.controller.ts:72`). | Eşit |
| 6 | Anasayfa › doğum günleri (uç) | `dashboard_birth_dates` | `BirthdaysCard` (`PanoPeopleCards.tsx:236`). Yalnız gün ve ay dönüyor. | Eşit |
| 7 | Anasayfa › son muhasebe kayıtları (uç) | `dashboard_accountings` | `RecentEntriesCard` (`PanoPeopleCards.tsx:271`) ve `GET overview/recent-entries` (`pano.controller.ts:78`). Eski "Faturalar" kartı da duruyor, ikisi örtüşüyor. | Eşit (örtüşme işte: s-rapor 5) |
| 8 | Anasayfa › canlı rozet | "Canlı · saat" | `LiveBadge` (`PanoPeopleCards.tsx:338`). Tıklayınca tazeliyor, kasa gecikince uyarı renginde. Altta hâlâ dönemsel tazeleme var, anlık akış yok. | Eşit |
| 9 | Kampanya (`/settings/subscription/year-end-campaign`) | Yıl sonu abonelik kampanyası, geri sayımlı bant | Yok (`year-end`, `campaign` aramaları pano ve abonelik sayfasında boş) | **Kardo** (kodla kapanmaz: ticari içerik) |
| 10 | Ciro (`/franchises/revenue-report`) | Şube gelir sayfası; servis ve zayi sütunları, tazelik rozeti, menü kısayolu | `branches` raporu "Şube gelir raporu (ciro)" (`S:101`); servis toplamı (`S:667`). Tazelik rozeti `freshnessLabel` (`P:621`). Menüde "Ciro" satırı yalnız şubeli işletmede (`PL:454`, `models: WITH_BRANCHES`). Fazlası: önceki döneme göre değişim. | **Biz** |
| 11 | POS Onay Talepleri | Onay talepleri listesi | POS onay talepleri (`web/src/pages/pos/routes.tsx:54,66`) | Eşit |

### B. Kardo Loyalty (8 sayfa ve uçlar)

| # | Kardo sayfası / özelliği | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 12 | Genel Bakış | Program panosu | `Summary`: 30 günlük sekiz ölçü, kademe çubukları, öneriler, açık uyarı ve onay sayaçları (`LP`, `insightsFor` `LC:160`). Fazlası: uyarı ve onay sayaçları, geri gelme oranı. | **Biz** |
| 13 | Kurulum | Kurgu sihirbazı; kanal: Web, Apple Wallet, Samsung Wallet; önizleme; sıfırla | Boş durum kartı `SetupEmpty` (`LP:117,224`). Sunucuda sıfırlama `POST control/reset` (`LCC:218`, web `LP:96`). Bakiyeli üyede kaydetmeden önce uyarı (`withBalance`, `PLC:102`). Apple ve Samsung kanalı yalnız önizleme; kart üretilmiyor. | **Kardo** (cüzdan kanalı dış hesap ister; geri kalan Biz düzeyinde) |
| 14 | Program Kurgusu | Kazanım ve ödül ürünleri, ödeme yöntemi kapsamı, kurgu değiştir | Dört kurgu, ürün bazlı puan, damga eşiği 2–100 (`api/src/loyalty/loyalty.dto.ts:19`). Süre dolumu (`loyalty.service.ts:250-253`). Bakiyeli üyede kurgu değişikliği engelli. | **Biz** (ürün bazlı puan ve süre dolumu) |
| 15 | Cüzdan Kartı Ayarları | 12 tema, Code 128 / QR, damga ikonu, logolar, konum, e-posta doğrulaması zorunlu, işletme QR'ı | 12 tema (`PLC:23-26`). Kendi Code 128 kodlayıcımız (`web/src/lib/code128.ts:24,39`); kartta ve katılım sayfasında çiziliyor (`LP:186`, `web/src/pages/pos/LoyaltyJoinPage.tsx:32`). Doğrulama artık uygulanıyor: imzalı jeton (`LC:27,32`); onay ucu `verifiedAt`'i dolduruyor (`LCC:248,264`); sayfa `/sadakat/eposta` (`web/src/pages/pos/routes.tsx:48`); doğrulanmamış adres kampanyaya ve dışa aktarmaya girmiyor (`campaignReady` `LC:47`, `api/src/pos/loyalty-records.ts:135`, `PLC:204`). "Konum" kartta yalnız metin (`LP:160`). | Eşit (konum bildirimi: 24. satır) |
| 16 | Loyalty Ürünleri | Ürün listesi | Kalem dağıtımı, iade düşümü, "Adisyon geneli" satırı (`api/src/pos/loyalty-records.ts:49-85`) | **Biz** (iade düşümü) |
| 17 | Loyalty Adisyonları | Liste | Tarih aralıklı adisyon listesi (`PLC`, kayıtlar) | Eşit |
| 18 | Hareketler | Tür ve durum süzgeci | Aynı süzgeçler; genel yığında da bir yıl sınırı (`api/src/loyalty/loyalty.service.ts:645,667`) | Eşit |
| 19 | Müşteriler | Arama, doğrulama ve izin süzgeci, Excel | Doğrulanmış süzgeci artık anlamlı (`PLC:195`). Dışa aktarma gerçek XLSX ya da CSV, üç sekmede (`PLC:212`, `loyalty-records.ts:104-116`, web `PosLoyaltyRecords.tsx:101,166`). Fazlası: izin ve doğrulama kuralı dosyada da geçerli; her dışa aktarma denetim kaydında. | **Biz** |
| 20 | Uç: cüzdan hesap dondurma | `wallet_accounts[freeze]` | `frozenAt` (`loyalty.service.ts:281`). Kasada 409 `LOYALTY_MEMBER_FROZEN` (`api/src/pos/loyalty-pay.ts:206`). Satıştan kazanım durur (`loyalty-sales.service.ts:50`). Fazlası: neden ve kimin dondurduğu kayıtlı. | **Biz** |
| 21 | Uç: düzeltme onayı | `wallet_adjustments[decide]` | Eşik üstü düzeltme talep olur (`loyalty.service.ts:623-624`); talep eden onaylayamaz. Fazlası: geri çekme, üye başına tek bekleyen talep. | **Biz** |
| 22 | Uç: sahtecilik işaretleri | `wallet_fraud_flags[review]` | Beş kural `detectFlags` (`LC:82`); inceleme kararı ve not. Fazlası: kural açıklaması ve incelemeden dondurma. | **Biz** |
| 23 | Uç: seviyeler, seviye dağılımı, içgörüler | `ranks`, `rank_distribution`, `insights` | `insightsFor` (`LC:160`): kademe dağılımı, 60 gün gelmeyen bakiyeliler, öneri cümleleri; web `PosLoyaltyControl.tsx`. Fazlası: öneri cümleleri. | **Biz** |
| 24 | Apple / Samsung Wallet kartı ve konumla bildirim | Var | `pkpass` ve imzalama yok; önizlemede not var | **Kardo** (kodla kapanmaz) |

### C. Raporlar (menüdeki 26 öğe)

| # | Kardo raporu | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 25 | Satış Adetleri | Çoklu süzgeç, etkin süzgeç çipleri, "Tümünü temizle" | `sell-counts` (`S:104`). `MultiPick` ve `ActiveFilters` (`P:247,279,436`). Çipler bütün rapor sayfalarında. | **Biz** (çipler her raporda) |
| 26 | Günlük Satışlar | Hücrede adet ve tutar; iki Excel biçimi | Zaman kırılımında iki ölçü; gün başına sayfa `daySheets` (`S:446,458`) | Eşit |
| 27 | Saatlik Satış Sayıları / Ciro | İş günü ekseni (05→04), Pay % | Eksen iş günü kesiminden başlıyor (`dayStartHour` `S:1205,1308`); hücre ve saat payı | Eşit |
| 28 | Satış Grafikleri | Toplamlı lejant, görsel indirme | PNG ve SVG indirme (`web/src/components/charts/chartExport.tsx:38-62`); lejantta toplam | Eşit |
| 29 | Kategorilere Göre Satış | Kategori kırılımı | Kategori kırılımı. Fazlası: A/B kategori karşılaştırma (`category-compare` `S:107`). | **Biz** |
| 30 | Kuver Raporları | Kuver özeti | `covers` (`S:110,1498-1527`) | Eşit |
| 31 | Kanal Raporu | Salon / gel-al / paket; pazaryeri ↔ komisyonsuz; yığılmış günlük | `channels` "Kanal payları" (`S:105,2005`). Fazlası: tahmini komisyon ve komisyon sonrası net. Komisyon tahmin, hakediş değil. | **Biz** (hakediş ayrımı işte: s-rapor 6) |
| 32 | Masa Raporları | Bugün sütunu, açık fiş rozeti | "Açık fiş" ve "Bugün" (`S:1557,1609`). Fazlası: masa geçmişi ve masasız satışlar (`S:112-113`). | **Biz** |
| 33 | Seçim Grubu Satış Raporları | Liste | `option-sales` (`S:119`) | Eşit |
| 34 | Ürün Opsiyonu Raporları | Liste | `product-options` (`S:120`) | Eşit |
| 35 | Menü Bileşeni Satış Raporları | Liste | `set-components` (`S:121`) | Eşit |
| 36 | Opsiyon Raporları | Zorunlu / Opsiyonel sekmesi, tarihsiz yapı | Sekmeler (`P:346`, `api/src/sales/option-reports.ts:59-64`); tarihsiz yapı raporu. Fazlası: "dönemde hiç seçilmeyen" kartı ve ek ciro. | **Biz** |
| 37 | Silinen Ürün Raporları | Personel × gün matrisi, hücreden inme | `removedMatrix` (`S:1748,1786`). Fazlası: mutfağa gitti mi, atık ayrımı (`S:541-556`). | **Biz** |
| 38 | Fiyat Değişiklikleri Raporu | Liste | `price-changes` (`S:115,355`). Fazlası: 7 günlük adet etkisi. | **Biz** |
| 39 | Personel Ürün Satış Sayıları | Matris | `staff-matrix` (`S:123`, personel × ürün `S:2077`) | Eşit |
| 40 | Personel Kategori Satış Sayıları | Matris | `staff-matrix` kategori kırılımı | Eşit |
| 41 | Gelir & Gider Grafiği | Gelir kaynaklarına göre ayrım | Gelir kaynakları yalnız Kasa özetinde tablo olarak (`revenueSources` `S:917,976`). Finans grafiğinde gelir serisi kaynağa göre bölünmemiş (`web/src/pages/panel/finance/FinanceReportsPage.tsx`). | **Kardo** (işte: s-finans 1) |
| 42 | Ödeme Tipi Grafiği | KDV KPI'ı | Ödeme görünümünde KDV kartı; ödeme kırılımı (`S:944-970`) | Eşit |
| 43 | Ödeme Yöntemi Karşılaştırma | Yöntem kıyası | Zaman kırılımının ödeme görünümü ve gün karşılaştırması (`S:944`, `S:108`). Ayrı rapor yok, işlev var. | Eşit |
| 44 | Kasa Kapanış Giderleri | Açıklamaya göre dağılım | Kategori ya da açıklama (`api/src/finance/finance-reports.service.ts:498`) | Eşit |
| 45 | İndirim Raporları | Elle indirim ayrı satır | "Elle indirim" kartı ve bölümü (`S:1898-1917`) | Eşit |
| 46 | İkram ve Personel Tüketimi | Satış değeri ile maliyet, kapsama | Reçete maliyeti ve kapsama (`unitCosts` `S:1935,1985`) | Eşit (iki tarafta da kapsama var) |
| 47 | Personel Satış Raporu | Ortalama adisyon, ikram, zayi | İkram, silinen ve atık sütunları (`api/src/sales/sales-reports.service.ts:113-118`). Fazlası: silinen ve atık ayrı. | **Biz** |
| 48 | Puan ile Satışlar | Müşteri puanıyla alınan ürünler | `loyaltyPointSales` (`api/src/pos/pos5-reports.service.ts:112`, `staff-points.controller.ts:226`). Fazlası: müşteri ve personel puanı ayrı sekme. | **Biz** |
| 49 | Stok Tüketimi | Tüketim | `web/src/pages/panel/stock/ConsumptionPage.tsx` | Eşit |
| 50 | Stok Tüketim Raporu | Tüketim raporu | Aynı sayfa ve stok hareketleri | Eşit |

### D. Menü dışı raporlar ve rapor uçları

| # | Kardo | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 51 | `/reports/work-hours` | Çalışma saatleri | `calisma-saatleri`, `puantaj` (`web/src/routes.tsx:534-535`) | Eşit |
| 52 | `/reports/day-offs` | İzin özeti | `izinler` (`routes.tsx:532`) | Eşit |
| 53 | `/reports/personnel-demographics` | Demografi | `staff-demographics` (`NR:74,116`). Fazlası: 3 kişinin altındaki grup gizleniyor (`NR:12,361`). | **Biz** |
| 54 | `/reports/files` (yetenek 19) | Arka planda dosya listesi | `report-files` (`api/src/report-delivery/report-delivery.controller.ts:14,44`), `BackgroundExportButton.tsx`. Fazlası: anında indirme de var. | **Biz** |
| 55 | `report_subscriptions` (yetenek 19) | Alıcılar, özet önizleme, teslim kayıtları | `report-subscriptions`, önizleme (`report-delivery.controller.ts:62,83,110`). Dosya eki yok; zamanlayıcı ortam değişkenine bağlı. | Eşit (dosya eki işte: s-rapor 1) |
| 56 | `franchise-sell-counts` | Şube satış adetleri | `branch-sell-counts` (`NR:75`) | Eşit |
| 57 | `network_*` royalty | Royalty oranı | `royalty` ve oran penceresi (`NR:76`, `api/src/sales/report-network.controller.ts:143`). Oranın tarihi yok. | Eşit (tarihli oran işte: s-rapor 3) |
| 58 | `network_*` olağandışı ikram, personel-saat başı satış | İki rapor | `unusual-treats`, `staff-hours` (`NR:72-73`) | Eşit |
| 59 | `revenue_budgets[import/export]` | Ciro bütçesini içe ve dışa aktarma | Hedefler var (`api/src/sales/targets.controller.ts`); yalnız Get, Put ve Delete; içe ya da dışa aktarma yok | **Kardo** |
| 60 | `/franchises/daily-report` | Franchise günlük rapor (async) | Karşılığı bulunamadı | **Kardo** |
| 61 | `franchise-matrix`, `franchise-critical` | Şube stok matrisi, kritik stok | `GET levels/matrix` ve dışa aktarma (`api/src/stock/stock-branch-levels.controller.ts:40-45`) | Eşit |
| 62 | `report_shortcuts` | Kişisel kısayol | `report-shortcuts` (`report-network.controller.ts:156`, `web/src/lib/reportShortcuts.ts:30`). Fazlası: süzgeçlerle birlikte kaydediliyor. | **Biz** |
| 63 | `mobile_*` raporları (5) | Mobil uygulama | Yok | **Kardo** (kodla kapanmaz: müşteri uygulaması yok) |

### E. Alt tekiller, destek ve yardım, abonelik

| # | Kardo | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 64 | Personel İndirimleri | Liste | `PosStaffWalletsPage` (`routes.tsx:171,577`) | Eşit |
| 65 | Rehberler (`/guides`) | 8 bölüm; Başlat ve Tekrar; durum sunucuda | 14 bölüm (`web/src/lib/tours/types.ts:11-27`), 109 tur. "Devam et", bölüm sayaçları. Ekip durumu `GET guides/team` (`api/src/guides/guides.controller.ts:31`). Fazlası: ekibin rehber durumu, yarıda kalandan sürme. | **Biz** |
| 66 | Kardo Destek | Yeni talep, dosya, iptal | İptal (`api/src/support/support.controller.ts:98`), sayaçlar (`support.service.ts:144`), dosya eki | Eşit |
| 67 | Yenilikler | Tablo; Tür ve Modül süzgeci | Kart ve tablo görünümü (`web/src/pages/panel/help/ReleaseNotesPage.tsx:7-19`). Fazlası: okunmamış rozeti (`ReleaseNotesBadge.tsx`). | **Biz** |
| 68 | Bildirimler (`/notifications`, `bulk_destroy`) | Toplu okundu ve silme, sayfa | Sil, seçilenleri sil, seçilenleri okundu (`api/src/notifications/notifications.controller.ts:209-223`). Sayfa `/panel/bildirimler` (`PL:291`). | Eşit |
| 69 | Yardım balonu | "Göstereyim mi?", rehberler, panel turu, destek, WhatsApp | `HelpBubble` (`PL:823`, `web/src/components/shell/HelpBubble.tsx`). WhatsApp yok; telefonda balon gizli. | Eşit (WhatsApp kodla kapanmaz) |
| 70 | Ek paket mağazası (yetenek 17) | Kategori çipleri | `CategoryChips` (`web/src/pages/panel/market/MarketPage.tsx:45-52`) | Eşit |
| 71 | AI Kredisi › "Kredi satın al" | Ek kredi satın alma | Kredi satın alma akışı yok (`Kredi satın al` aranınca web'de sonuç yok) | **Kardo** |
| 72 | Abonelik taksidi | Taksit | `BILLING_INSTALLMENTS` (`api/src/billing/installments.ts:17`, `iyzico.ts:291`) | Eşit |
| 73 | Video eğitimler (`/tutorials`) | Video | Yok | **Kardo** (kodla kapanmaz: içerik) |
| 74 | `/suggestions`, `/feedback` | Panelden öneri ve geri bildirim | Panelde karşılığı yok (rota aranınca sonuç yok) | **Kardo** |

### F. ⌘K ve genel yapı

| # | Kardo | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 75 | ⌘K paleti | Bütün sayfalar menü grubu başlıklarıyla; tek satır açıklama; kayıt araması yok | Grup başlıkları ve açıklama (`web/src/components/shell/CommandPalette.tsx:100-112`); 75 açıklama (`web/src/lib/navDescriptions.ts:20`). Fazlası: kayıt araması ve son açılanlar. | **Biz** |
| 76 | Kenar menü | Katlanır gruplar, "Yeni" rozeti | Hatırlanan gruplar, alt başlıklar, süreli "Yeni", simge şeridi, menü içi arama (`web/src/lib/navMenu.ts`) | **Biz** (menü içi arama) |
| 77 | "Rehber · N dk" her sayfada, bitmemiş rehber uyarısı | Elle yazılmış rehberler | Elle yazılmış tur yoksa menüden türeyen tanıtım (`web/src/lib/guides.ts:316,341`). Yarıda kalan uyarısı var. Fazlası: yeni sayfa ilk günden tanıtım alıyor. | **Biz** |
| 78 | Sağda kalıcı asistan paneli | Model seçici, öneriler, geçmiş, belge | `AssistantPanel` (`web/src/components/assistant/AssistantPanel.tsx:275`). Belge ekleme işte (s-ai 1). | Eşit |
| 79 | E-posta doğrulanmadı uyarı kartı | Var | E-posta doğrulama şeridi (`PL`, ilk denetimde `:139,704`) | Eşit |
| 80 | Yetkiye göre menü ve rota gizleme | Var | `permission`, `models` ve `needsModule` süzgeci (`PL`), turda da (`guides.ts` `canSeeTour`) | Eşit |
| 81 | Dil: panel 7 dilde; varsayılan ve etkin diller | Var | Yalnız menü ve kabuk için TR→EN (`web/src/pages/panel/panelLanguage.ts`, `PL:153`). Şemada dil alanı yok. | **Kardo** (işte: s-dil) |

İçeriği haritada görülemediği için hüküm verilmeyen uçlar: `staff-procurement` (Kardo'da "Erişim Engellendi"), `general-reports`, `user-stats`, `usage`, `/scheduled-tasks`, `/fast-control`, `/dashboard-old`. Bizde `scheduled-tasks` karşılığı bir sayfa da bulunamadı.

---

## Sonuç

### (1) Hâlâ "Kardo" olan satırlar (öncelik sırasıyla)

| Öncelik | # | Satır | Neden geride | Büyüklük | Durum |
|---|---|---|---|---|---|
| 1 | 81 | Panel dili | Yerelleştirme altyapısı ve işletme dil ayarı yok | büyük | işte (s-dil) |
| 2 | 41 | Gelir & Gider grafiği | Gelir serisi kaynağa göre bölünmemiş | küçük | işte (s-finans 1) |
| 3 | 71 | AI kredisi satın alma | Satın alma akışı yok. Ödeme altyapısı (iyzico) var; sahte sağlayıcıyla yazılabilir. | orta | **son turda kimseye verilmemiş, eklenmeli** |
| 4 | 60 | Franchise günlük rapor | Çok şube günlük özet raporu yok | orta | **verilmemiş** |
| 5 | 59 | Ciro bütçesi içe/dışa aktarma | Hedefler yalnız tek tek giriliyor | küçük | **verilmemiş** |
| 6 | 74 | Öneri / geri bildirim sayfası | Panelden ürün önerisi gönderme yok | küçük | **verilmemiş** |
| — | 13, 24 | Cüzdan kanalı ve kartı | Dış hesap | — | kodla kapanmaz |
| — | 9, 63, 73 | Yıl sonu kampanyası, mobil raporlar, videolar | İçerik ya da ürün | — | kodla kapanmaz |

### (2) "Eşit" olup küçük bir işle "Biz" olacaklar

- **3 Stok nabzı:** dönem maliyeti (işte: s-rapor 2). Buna zayi satırında liste değeri eklenirse Biz olur. Ayrıca stok modülü kapalıyken kart tamamen gizleniyor; bunun yerine "stok kapalı" notu gösterilebilir.
- **7 Son muhasebe kayıtları:** eski "Faturalar" kartıyla örtüşmesi giderilince (işte: s-rapor 5) tek ve daha zengin kart olur.
- **8 Canlı rozet:** mevcut canlı bildirim yoluyla (stokta kullanılan) pano kartlarını anlık tazelemek.
- **55 Rapor aboneliği:** dosya eki (işte: s-rapor 1) gelince alıcı başına atlanma nedeni ve değiştirilemez teslim kaydıyla Biz olur.
- **57 Royalty:** tarihli oran (işte: s-rapor 3).
- **46 İkram raporu:** maliyeti bilinmeyen kalemi reçeteye bağlayan satır bağlantısı (stok nabzında var).
- **66 Destek:** ayrı "İptal edildi" durumu ve talebe yanıt süresi göstergesi.
- **69 Yardım balonu:** telefonda da kısaltılmış balon (şu an gizli).
- **27 Saatlik ve 26 Günlük satışlar:** yoğun saat ya da gün için önceki haftanın aynı günüyle kıyas satırı (karşılaştırma altyapısı `S:108` hazır).

### (3) Kodla kapanmayanlar

- Apple Wallet ve Samsung Wallet kartı, konuma yaklaşınca kilit ekranı bildirimi: pass sertifikası ve ortaklık gerekir (13, 24).
- Yardım balonunda WhatsApp hattı: işletme hesabı gerekir (69).
- Mobil uygulama raporları: müşteri uygulaması yok (63).
- Yıl sonu kampanyası: ticari içerik (9).
- Video eğitimler: içerik (73).
- Canlı olarak hiç denenmeyenler: e-posta doğrulama postası, rapor özeti postası, taksitli ödeme. Hepsi sahte sağlayıcıyla sınandı; kod var ama gerçek gönderim doğrulanmadı.
- 109 turun seçicileri canlı ekranda denenmedi (`t-rehber.md` de söylüyor).

### (4) Abartılı ya da yanlış ekip beyanları

| Ekip | Beyan | Gerçek |
|---|---|---|
| t-rehber | "Sahibin menüsündeki sayfaların tamamının elle yazılmış turu var (test bunu denetliyor)" | Birleşik uçta bu doğru değil. `04-son-tur.md` s-rehber satırına göre `rehber.test.tsx` düşüyor; ikinci turda eklenen sayfaların turu yok. Beyan yalnız dal anında doğruydu. |
| t-rehber | "`data-tour` çapası 241" | Benzersiz çapa adı 214. 241 tekrar sayısı olabilir; ölçü belirtilmemiş. |
| t-rapor3 | C-3 Stok nabzı "Kapandı, biz" | Maliyet dönemin değil bugünün maliyeti. Zayi satırında satış değeri yok. Stok kapalıyken kart görünmüyor. Ekip bunları kendisi de yazmış. Eşit. |
| t-rapor3 | C-2 abonelik "Kapandı, biz" | Dosya eki yok. Zamanlayıcı `SCHEDULED_NOTICES_INTERVAL_MINUTES` olmadan çalışmıyor. Gerçek posta denenmedi. Dosyalar Biz, abonelik Eşit. |
| t-rapor3 | C-19 "Kapandı, biz" | Kartlar var. Ama canlı rozet dönemsel tazeleme üstünde, eski Faturalar kartı örtüşüyor. Eşit. |
| t-rapor2 | C4 İkram "Biz" | Kapsama göstergesi Kardo'da da var (harita ve ilk denetim). Eşit. |
| t-rapor2 | C7, C11, C13, C14, C15, C17 "Eşit+" | "Eşit+" bir hüküm değil. Kardo'da olmayan somut fazlalık gösterilmemiş; Eşit. |
| t-kabuk2 | C-27 Yardım balonu "Biz" | WhatsApp yok ve telefonda balon gizli. Kardo'nun balonundaki her şey bizde yok. Eşit. |
| t-kabuk2 | C-30 Destek "Biz" | Kardo'da da iptal var. Ayrı iptal durumu açılmamış ("kapandı + not"). Eşit. |
| t-loyalty2 | Kurulum sıfırlama: "Kardo puanları sıfırlıyor, biz koruyoruz" | Haritada Kardo'nun sıfırlamada puanları sildiğine dair bilgi yok. Kardo hakkında kanıtsız iddia. Bizdeki davranış doğru (`LCC:218`). |
| t-loyalty2 | Doğrulama bağlantısı "kendiliğinden gider" | Kod bağlantıyı hazırlıyor (`PLC:169`); gönderim yalnız bellek içi posta kutusuyla sınandı. "Gider" yerine "gönderilmeye hazırlanıyor, canlı denenmedi" yazılmalı. |

Doğru bulunan beyanlar (kodla bağlı): loyalty2'deki dondurma, onaylı düzeltme, sahtecilik kuralları, içgörüler, XLSX, 12 tema, Code 128; rapor2'deki çoklu süzgeç, silinen matrisi, kanal payları, sadakat puanı sekmesi; rapor3'teki dosyalar, kısayollar, ağ raporları; kabuk2'deki palet açıklaması, bildirim sayfası, menü birleşimi; rehber bölümleri ve ekip durumu.

### (5) Alan alan özet

| Alan | Satır | Biz | Eşit | Kardo | Kardo satırları |
|---|---|---|---|---|---|
| A. Anasayfa ve tekil öğeler | 11 | 2 | 8 | 1 | 9 (kodla kapanmaz) |
| B. Loyalty | 13 | 8 | 3 | 2 | 13, 24 (kodla kapanmaz) |
| C. Raporlar (26) | 26 | 9 | 16 | 1 | 41 (işte) |
| D. Menü dışı raporlar ve uçlar | 13 | 3 | 7 | 3 | 59, 60, 63 |
| E. Alt tekiller, destek, abonelik | 11 | 2 | 6 | 3 | 71, 73, 74 |
| F. ⌘K ve genel yapı | 7 | 3 | 3 | 1 | 81 (işte) |
| **Toplam** | **81** | **27** | **43** | **11** | |

İlk denetimle karşılaştırma: ilk denetimde 33 "Kardo önde" maddesi vardı. Bugün kodla kapanıp hâlâ geride olan 6 satır var: dil, gelir grafiği, AI kredisi, franchise günlük rapor, bütçe aktarımı, öneri sayfası. Bunların ikisi işte (dil, gelir grafiği), dördü son turda kimseye verilmemiş. Kalan 5 Kardo satırı kodla kapanmaz.
