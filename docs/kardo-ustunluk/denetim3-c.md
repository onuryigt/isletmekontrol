# Üçüncü denetim: c
Kapsam: `denetim2-c.md` ile aynı — haritanın "Kardo Loyalty", "Raporlar" (26 + menü dışı), "Anasayfa", "Tekil üst öğeler", "Alt tekiller", "Destek ve yardım", "⌘K arama paleti", "Genel yapı" bölümleri ve "Dikkat çeken yetenekler" / "Menüde görünmeyen rotalar" bölümlerinden bu alanlara düşenler. 81 satır, aynı numara ve sırayla.   Bakılan uç: `aa4bc641` (dal `kardo/ustunluk`, ikinci denetimin ucu `24ceb4bc`'den sonra 193 commit)

Kaynaklar: Kardo tarafı yalnız `00-rea-harita.md`. Kardo'ya girilmedi. Bizim taraf yalnız koddan okundu (grep ve dosya okuma). Derleme, test ve sunucu çalıştırılmadı. Raporlardan ipucu olarak `s-rapor`, `s-finans`, `s-dil`, `s-ai`, `k-kredi`, `k-merkez`, `k-iletisim` ve `k-mobil` kullanıldı. Her hüküm aşağıda kodla bağlıdır.

Kısaltmalar (yollar `apps/` altında):
- `S` = `api/src/sales/sales-depth.service.ts`
- `P` = `web/src/pages/panel/sales-reports/SalesReportPage.tsx`
- `PL` = `web/src/pages/panel/PanelLayout.tsx`
- `PC` = `api/src/overview/pano.controller.ts`
- `PPC` = `web/src/pages/panel/pano/PanoPeopleCards.tsx`
- `PS` = `web/src/pages/panel/pano/PanoSection.tsx`
- `LC` = `api/src/pos/loyalty-control.ts`
- `LCC` = `api/src/pos/pos-loyalty-control.controller.ts`
- `PLC` = `api/src/pos/pos-loyalty.controller.ts`
- `LP` = `web/src/pages/panel/pos/PosLoyaltyProgramPage.tsx`
- `NR` = `api/src/sales/network-reports.ts`
- `RNC` = `api/src/sales/report-network.controller.ts`
- `RSS` = `api/src/report-delivery/report-subscriptions.service.ts`

## Satır satır karşılaştırma

### A. Anasayfa ve tekil üst öğeler

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 1 | Anasayfa › dönem seçici | Bugün, Dün, 7/30 gün, Bu ay, Geçen ay, Diğer; URL'de dönem | `api/src/overview/period-range.ts`; önceki döneme göre değişim ve "aynı saate kadar" kıyas | **Biz** | Biz |
| 2 | Anasayfa › kanal, saatlik, en çok satan, ödeme kartları | Dört kart | `web/src/pages/panel/pano/PanoBreakdowns.tsx` (dört kart, rapor uçlarından) | Eşit | Eşit |
| 3 | Anasayfa › stok nabzı | Satış / fire / ikram / personel ayrımı, maliyet, "maliyet bilinmiyor" | `GET overview/stock-pulse` (`PC:113`). Maliyet artık o günün kart maliyetiyle (s-rapor 2). Zayi satırında liste değeri var: `listPrice` okunuyor (`api/src/overview/pano-home.service.ts:199-201`). Stok kapalıyken kart gizlenmiyor; "Stok modülü kapalı" notu ve "Modülleri yönet" bağlantısı çıkıyor (`PS:283-288,434`). Kapsamada eksik kalemin adı da gösteriliyor. Kısmen kalan: reçetenin kendisi bugünkü sürüm (reçete geçmişi yok). | **Biz** (kapsamada eksik kalem adı, modül kapalı yönlendirmesi) | Eşit |
| 4 | Anasayfa › günlük yapılacaklar, mesailer | İki kart | `web/src/pages/panel/pano/TeamToday.tsx` | Eşit | Eşit |
| 5 | Anasayfa › izinler | Haftanın izinleri, bekleyen talepler | `LeavesCard` (`PPC:167`), `GET overview/people` (`PC:120`) | Eşit | Eşit |
| 6 | Anasayfa › doğum günleri | `dashboard_birth_dates` | `BirthdaysCard` (`PPC:238`) | Eşit | Eşit |
| 7 | Anasayfa › son muhasebe kayıtları | `dashboard_accountings` | `RecentEntriesCard` (`PPC:273`), `GET overview/recent-entries` (`PC:126`). Ayrı "Faturalar" kartı kaldırılmış. Kartın başında "Fatura durumu" şeridi var: ödenecek, tahsil edilecek, vadesi geçmiş ve onay bekleyen (`PS:336-347`). | **Biz** (fatura durumu şeridi aynı kartta) | Eşit |
| 8 | Anasayfa › canlı rozet | "Canlı · saat" | `LiveBadge` (`PPC:341`). Kasa gecikince rozet uyarı rengine dönüyor. Anlık akış SSE ile geliyor: `GET overview/pano-stream` (`PC:62`) ve `connectLive` (`PPC:14,362-364`). Eski yoklama yedek olarak duruyor. | **Biz** (olayla anlık tazeleme ve gecikme uyarısı) | Eşit |
| 9 | Kampanya (`/settings/subscription/year-end-campaign`) | Yıl sonu kampanyası | Yok (`year-end` ve `Yıl sonu kampanya` aramaları web ve api'de boş) | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| 10 | Ciro (`/franchises/revenue-report`) | Şube gelir sayfası | `branches` raporu (`S:101`), şubeli işletmede menü satırı (`PL`), önceki dönem değişimi | **Biz** | Biz |
| 11 | POS Onay Talepleri | Liste | `web/src/pages/pos/routes.tsx`. Yeni: talep edene ve tarihe göre sunucuda süzme (`GET /pos/approvals?from&to&requester`, k-kredi). | Eşit | Eşit |

### B. Kardo Loyalty

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 12 | Genel Bakış | Program panosu | `insightsFor` (`LC:160`), `LP` özet | **Biz** | Biz |
| 13 | Kurulum | Sihirbaz; kanal: Web, Apple Wallet, Samsung Wallet | Sıfırlama `@Post('reset')` (`LCC:218`, denetim kaydında `membersKept` `:227`). Bakiyeli üye uyarısı `withBalance` (`PLC:102`). Cüzdan kanalı yok (`pkpass` araması boş). Müşteri uygulaması kurulabilir web uygulaması; cüzdan kartı değil. | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| 14 | Program Kurgusu | Kazanım ve ödül ürünleri | Dört kurgu, ürün bazlı puan, süre dolumu (`api/src/loyalty/loyalty.service.ts`) | **Biz** | Biz |
| 15 | Cüzdan Kartı Ayarları | 12 tema, Code 128 / QR, konum, e-posta doğrulaması | 12 tema (`PLC`), Code 128 (`web/src/lib/code128.ts:24`), doğrulama ve `campaignReady` (`LC:47`). Konum yalnız metin. | Eşit | Eşit |
| 16 | Loyalty Ürünleri | Liste | `api/src/pos/loyalty-records.ts` (iade düşümü) | **Biz** | Biz |
| 17 | Loyalty Adisyonları | Liste | `PLC` tarih aralıklı liste | Eşit | Eşit |
| 18 | Hareketler | Tür ve durum süzgeci | `loyalty.service.ts` süzgeçler | Eşit | Eşit |
| 19 | Müşteriler | Arama, süzgeç, Excel | XLSX/CSV dışa aktarma, izin kuralı dosyada da geçerli (`PLC`, `loyalty-records.ts`) | **Biz** | Biz |
| 20 | Uç: hesap dondurma | `wallet_accounts[freeze]` | `frozenAt` (`loyalty.service.ts:281`), `LOYALTY_MEMBER_FROZEN` (`api/src/pos/loyalty-pay.ts:206`) | **Biz** | Biz |
| 21 | Uç: düzeltme onayı | `wallet_adjustments[decide]` | Eşik üstü talep, talep eden onaylayamaz (`loyalty.service.ts`) | **Biz** | Biz |
| 22 | Uç: sahtecilik işaretleri | `wallet_fraud_flags[review]` | `detectFlags` (`LC:82`) | **Biz** | Biz |
| 23 | Uç: seviyeler, dağılım, içgörüler | `ranks`, `insights` | `insightsFor` (`LC:160`) | **Biz** | Biz |
| 24 | Apple / Samsung Wallet kartı, konumla bildirim | Var | `pkpass`/imzalama yok. Tarayıcı bildirimi var (k-mobil), ama konumla tetiklenen kilit ekranı kartı yok. | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |

### C. Raporlar (menüdeki 26 öğe)

| # | Kardo raporu | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 25 | Satış Adetleri | Çoklu süzgeç, çipler | `sell-counts` (`S:104`), `MultiPick`/`ActiveFilters` (`P`) | **Biz** | Biz |
| 26 | Günlük Satışlar | Adet ve tutar; iki Excel | `daySheets` (`S:446`). Yeni: gün kovasında her gün bir hafta önceki günle kıyaslanıyor ("Önceki haftanın aynı günüyle kıyas", `S:1158-1194`). | **Biz** (geçen haftanın aynı günüyle kıyas) | Eşit |
| 27 | Saatlik Satış Sayıları / Ciro | İş günü ekseni, pay % | `dayStartHour` (`S:1175`). Saat kovasında da aynı kıyas bölümü var (`S:1158-1183`). | **Biz** (aynı) | Eşit |
| 28 | Satış Grafikleri | Toplamlı lejant, görsel indirme | `web/src/components/charts/chartExport.tsx` | Eşit | Eşit |
| 29 | Kategorilere Göre Satış | Kategori kırılımı | `category-compare` (`S:107`) | **Biz** | Biz |
| 30 | Kuver Raporları | Özet | `covers` (`S:110`) | Eşit | Eşit |
| 31 | Kanal Raporu | Kanal payları | `channels` (`S:105`). Gerçekleşen hakediş artık giriliyor: `channelSettlement` (`RNC:201-273`); "Gerçekleşen kesinti", "Gerçekleşen hakediş" ve "Fark" sütunları (`S:2117`). | **Biz** | Biz |
| 32 | Masa Raporları | Bugün, açık fiş | "Açık fiş" (`S:1654`), masa geçmişi | **Biz** | Biz |
| 33 | Seçim Grubu Satış | Liste | `option-sales` (`S:119`) | Eşit | Eşit |
| 34 | Ürün Opsiyonu | Liste | `product-options` (`S:120`) | Eşit | Eşit |
| 35 | Menü Bileşeni Satış | Liste | `set-components` (`S:121`) | Eşit | Eşit |
| 36 | Opsiyon Raporları | Zorunlu / opsiyonel | `api/src/sales/option-reports.ts` | **Biz** | Biz |
| 37 | Silinen Ürün | Matris | `removedMatrix` (`S:1793`) | **Biz** | Biz |
| 38 | Fiyat Değişiklikleri | Liste | `price-changes` (`S:115`) | **Biz** | Biz |
| 39 | Personel Ürün Satış | Matris | `staff-matrix` (`S:123`) | Eşit | Eşit |
| 40 | Personel Kategori Satış | Matris | `staff-matrix` | Eşit | Eşit |
| 41 | Gelir & Gider Grafiği | Gelir kaynağına göre ayrım | `revenueBySource {till, manual, collection}` (`api/src/finance/finance-reports.service.ts:449-454`). Web'de yığılmış "Gelir kaynağına göre" grafiği (`web/src/pages/panel/finance/FinanceReportsPage.tsx:504`). | Eşit | Kardo |
| 42 | Ödeme Tipi Grafiği | KDV KPI'ı | Ödeme kırılımı (`S`) | Eşit | Eşit |
| 43 | Ödeme Yöntemi Karşılaştırma | Kıyas | Zaman kırılımı ve gün karşılaştırması (`S:108`) | Eşit | Eşit |
| 44 | Kasa Kapanış Giderleri | Açıklamaya göre | `finance-reports.service.ts` | Eşit | Eşit |
| 45 | İndirim Raporları | Elle indirim | "Elle indirim" (`S:1943`) | Eşit | Eşit |
| 46 | İkram ve Personel Tüketimi | Maliyet, kapsama | `unitCosts` (`S:1980`). Maliyeti bilinmeyen kalemin satırında "Reçeteye git" bağlantısı var (`P:520-523`). | **Biz** (eksik maliyeti satırdan reçeteye bağlama) | Eşit |
| 47 | Personel Satış Raporu | Ortalama adisyon, ikram, zayi | `api/src/sales/sales-reports.service.ts` | **Biz** | Biz |
| 48 | Puan ile Satışlar | Liste | `api/src/pos/pos5-reports.service.ts` | **Biz** | Biz |
| 49 | Stok Tüketimi | Tüketim | `web/src/pages/panel/stock/ConsumptionPage.tsx` | Eşit | Eşit |
| 50 | Stok Tüketim Raporu | Rapor | Aynı sayfa | Eşit | Eşit |

### D. Menü dışı raporlar ve rapor uçları

| # | Kardo | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 51 | `/reports/work-hours` | Çalışma saatleri | `web/src/routes.tsx` (`calisma-saatleri`, `puantaj`) | Eşit | Eşit |
| 52 | `/reports/day-offs` | İzin özeti | `routes.tsx` (`izinler`) | Eşit | Eşit |
| 53 | `/reports/personnel-demographics` | Demografi | `staff-demographics` (`NR:11`), küçük grup gizleme | **Biz** | Biz |
| 54 | `/reports/files` | Dosyalar | `report-files` (`api/src/report-delivery/report-delivery.controller.ts:7`) | **Biz** | Biz |
| 55 | `report_subscriptions` | Alıcılar, önizleme, teslim kayıtları | XLSX eki `attachXlsx` (`RSS:66,209`), postada ek (`RSS:458`, `api/src/mail/providers.ts:80,106`). Teslim kaydı değiştirilemiyor: `report_deliveries_no_update` tetikleyicisi (`api/prisma/migrations/20270301145000_s_rapor_attach_royalty_settlements/migration.sql:52-56`). Alıcı başına atlanma nedeni (`RSS:9`). Franchise günlük bölümü de var. | **Biz** (değiştirilemez teslim kaydı, alıcı başına atlanma nedeni) | Eşit |
| 56 | `franchise-sell-counts` | Şube satış adetleri | `branch-sell-counts` (`NR`) | Eşit | Eşit |
| 57 | `network_*` royalty | Oran | Tarihli oran: `rateOnDay` (`NR:88-91`), `validFrom` geçmişi (`NR:498-504`). Dönemde oran değiştiyse ağırlıklı oran ve not. | **Biz** (tarihli oran ve dönem içi oran değişimi) | Eşit |
| 58 | `network_*` olağandışı ikram, personel-saat | İki rapor | `unusual-treats`, `staff-hours` (`NR`) | Eşit | Eşit |
| 59 | `revenue_budgets[import/export]` | Bütçe aktarımı | `GET sales-targets/export`, `POST sales-targets/import` (`api/src/sales/targets.controller.ts:22,33`); önizlemeli yükleme (`web/src/pages/panel/SalesTargetsTransfer.tsx`). Bizim bütçe modelimiz haftanın günlerine göre şube hedefi; aylık bütçe tablosu yok. | Eşit | Kardo |
| 60 | `/franchises/daily-report` | Franchise günlük rapor | `/panel/raporlar/franchise-gunluk` (`web/src/routes.tsx:567`, menü `PL:468`), sunucu `api/src/franchise-office/franchise-daily.ts`. Rapor aboneliğinde `franchise` bölümü var (`RSS`). Kardo'da olmayan fazlalık: geçen haftanın aynı günüyle değişim ve uyarılar. | **Biz** | Kardo |
| 61 | `franchise-matrix`, `franchise-critical` | Şube stok matrisi | `levels/matrix` (`api/src/stock/stock-branch-levels.controller.ts:40`) | Eşit | Eşit |
| 62 | `report_shortcuts` | Kısayol | `report-shortcuts` (`RNC:353`) | **Biz** | Biz |
| 63 | `mobile_*` raporları | Mobil uygulama raporları | Müşteri uygulaması kurulabilir web uygulaması olarak geldi. Raporu: `@Get('reports')` (`api/src/mobile-app/mobile-extras.controller.ts:123`) ve `reports()` (`api/src/mobile-app/mobile-extras.service.ts:483-521`): dönem, önceki dönem, cihazlar, günlük seyir, en çok izlenen içerik. Kardo raporlarının içeriği haritada yok, bu yüzden fazlalık gösterilemiyor. Mağaza yayını kodla kapanmaz, ama bu satırı etkilemiyor. | Eşit | Kardo (kodla kapanmaz) |

### E. Alt tekiller, destek ve yardım, abonelik

| # | Kardo | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 64 | Personel İndirimleri | Liste | `PosStaffWalletsPage` (`routes.tsx`) | Eşit | Eşit |
| 65 | Rehberler | 8 bölüm | 14 bölüm, ekip durumu (`api/src/guides/guides.controller.ts:31`) | **Biz** | Biz |
| 66 | Kardo Destek | Yeni talep, dosya, iptal | Ayrı `CANCELLED` durumu, "İptal edildi" etiketi (`api/src/support/support.dto.ts:17`, `support.service.ts:51,167`). Yanıt süresi göstergesi `supportTiming` (`support.service.ts`, `platform-support.service.ts`); talep türüne göre hedef süre ve "hedef aşıldı" işareti. | **Biz** (yanıt süresi ve hedef aşımı) | Eşit |
| 67 | Yenilikler | Tablo, süzgeç | `ReleaseNotesPage.tsx`, okunmamış rozeti | **Biz** | Biz |
| 68 | Bildirimler | Toplu okundu ve silme | `api/src/notifications/notifications.controller.ts`, sayfa (`PL:296`) | Eşit | Eşit |
| 69 | Yardım balonu | Rehber, tur, destek, WhatsApp | `HelpBubble` telefonda da görünüyor (`web/src/components/shell/HelpBubble.tsx:81,108`). Balondan öneri gönderilebiliyor (`:142,278`). WhatsApp yok (dosyada arama boş). | Eşit (WhatsApp kodla kapanmaz) | Eşit |
| 70 | Ek paket mağazası | Kategori çipleri | `CategoryChips` (`web/src/pages/panel/market/MarketPage.tsx:52`) | Eşit | Eşit |
| 71 | AI Kredisi › "Kredi satın al" | Ek kredi satın alma | `@Controller('ai/credit-packs')`: `GET` paketler, `GET purchases`, `POST purchase` (`api/src/ai/credit-purchase.controller.ts:28,37,63,69`). Ekran `web/src/pages/panel/ai/AiCreditPurchase.tsx`. Fazlalık: kullanım hızına göre "Size önerilen" paket (`:133`) ve yetme süresi. Tahsilat sahte sağlayıcıyla sınandı; gerçek tahsilat canlı iyzico hesabı ister. | **Biz** (sahte sağlayıcıyla uçtan uca; canlı tahsilat kodla kapanmaz) | Kardo |
| 72 | Abonelik taksidi | Taksit | `BILLING_INSTALLMENTS` (`api/src/billing/installments.ts:7`) | Eşit | Eşit |
| 73 | Video eğitimler (`/tutorials`) | Video | Yok (`routes.tsx`'te `tutorials` araması boş) | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| 74 | `/suggestions`, `/feedback` | Panelden öneri | `@Controller('feedback')` (`api/src/iletisim/iletisim.controller.ts:95`), panel sayfası `oneriler` (`routes.tsx:659`), platform yönetiminde gelen öneriler (`routes.tsx:413`). Balonda bulunulan sayfayla öneri gönderme. | **Biz** | Kardo |

### F. ⌘K ve genel yapı

| # | Kardo | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| 75 | ⌘K paleti | Grup başlıkları, açıklama | `web/src/components/shell/CommandPalette.tsx`, kayıt araması | **Biz** | Biz |
| 76 | Kenar menü | Katlanır gruplar, "Yeni" | `web/src/lib/navMenu.ts`, menü içi arama | **Biz** | Biz |
| 77 | "Rehber · N dk", bitmemiş rehber uyarısı | Elle yazılmış rehberler | `web/src/lib/guides.ts` (menüden türeyen tanıtım) | **Biz** | Biz |
| 78 | Sağda kalıcı asistan paneli | Model, öneriler, geçmiş, belge | `AssistantPanel` (`web/src/components/assistant/AssistantPanel.tsx:377`). Belge ekleme geldi (`:139-141,396-397`). | Eşit | Eşit |
| 79 | E-posta doğrulanmadı uyarısı | Var | Doğrulama şeridi (`PL`) | Eşit | Eşit |
| 80 | Yetkiye göre menü ve rota gizleme | Var | `permission`, `models`, `needsModule` (`PL`) | Eşit | Eşit |
| 81 | Dil: panel 7 dilde; varsayılan ve etkin diller | Var | Altyapı 7 dilde: `web/src/i18n/locales/{en,de,fr,es,ru,ar}.ts`; `accounts.default_language` (`api/prisma/schema.prisma:107`); `@Controller('account/languages')` (`api/src/accounts/languages.controller.ts:30`); kabukta dil menüsü. Sayfa gövdeleri çevrilmemiş: örneğin `PS` içinde hiç `t(` çağrısı yok; s-dil'e göre yaklaşık 22.800 metin sarılmamış. **Bekleyen teslim** (panel dili ikinci aşama). | **Kardo (kodla kapanır)** | Kardo |

İçeriği haritada görülemediği için yine hüküm verilmeyen uçlar: `staff-procurement`, `general-reports`, `user-stats`, `usage`, `/scheduled-tasks`, `/fast-control`, `/dashboard-old`.

## Kardo kalan satırlar

- **81 Panel dili (kodla kapanır, bekleyen teslim).**
  - Eksik olan: altyapı, dil ayarları ve kabuk 7 dilde var, ama sayfa gövdelerindeki metinler `t()` ile sarılmamış. Panel Türkçe dışında karışık görünüyor.
  - En küçük iş: `apps/web/src/pages/panel/pano/*` ve rapor sayfalarındaki (`sales-reports/*`) metinleri `t()` ile sarmak ve anahtarları altı sözlüğe eklemek.
  - Doğrulama: `scripts/i18n-denetim.mjs --kapsam` bu iki alanı da kapsasın; `src/i18n/i18n.test.ts` eksiksiz geçsin.
  - Sonra aynı yöntemle stok, finans ve ayarlar sırasıyla sarılır.
- **9 Yıl sonu kampanyası (kodla kapanmaz):** ticari içerik ve kampanya kararı ister.
- **13 Kurulumda cüzdan kanalı (kodla kapanmaz):** Apple ve Samsung Wallet pass sertifikası ve ortaklık ister. Geri kalan kurulum Biz düzeyinde.
- **24 Wallet kartı ve konumla bildirim (kodla kapanmaz):** pkpass imzalama sertifikası gerekir. Kod tarafında yalnız imzalayıcı iskeleti yazılabilir, ama sertifikasız sınanamaz.
- **73 Video eğitimler (kodla kapanmaz):** video içeriği üretmek gerekir.

## Eşit kalan satırlar

- 2 Dört dağılım kartı: kanal ve ödeme kartlarında önceki döneme göre değişim oku (pano KPI kıyas altyapısı hazır).
- 4 Günlük yapılacaklar ve mesailer: geç kalan ya da gelmeyen personeli kartta işaretlemek (mesai başlangıcı ile giriş kaydı farkı).
- 5 İzinler: bekleyen izin talebini karttan onaylama ve reddetme.
- 6 Doğum günleri: karttan sadakat üyesine ya da personele kutlama bildirimi gönderme (bildirim altyapısı var).
- 11 POS onay talepleri: talep başına bekleme süresi ve uzun bekleyeni öne alma.
- 15 Cüzdan kartı ayarları: kartta şube konumunu harita bağlantısıyla vermek (konum şu an düz metin).
- 17 Loyalty adisyonları: adisyondan üyenin hareketine tek tıkla geçiş ve puanı olmayan üyeli adisyon uyarısı.
- 18 Hareketler: hareketi elle düzeltme talebine satırdan çevirme.
- 28 Satış grafikleri: grafiği rapor aboneliğine görsel olarak ekleme.
- 30 Kuver: kişi başı ciroyu önceki haftanın aynı günüyle kıyaslama (kıyas altyapısı `S:1158` hazır).
- 33–35 Seçim grubu, ürün opsiyonu ve menü bileşeni: "dönemde hiç seçilmeyen" kartı (opsiyon raporunda var, buraya da taşınabilir).
- 39–40 Personel matrisleri: hücrede kişi başı ortalamaya göre sapma rengi.
- 41 Gelir & gider: cari tahsilatı ayrı katman olarak gösterme Kardo'da yoksa Biz olur. Haritada Kardo'nun kaynak listesi yok; öneri yok.
- 42–43 Ödeme tipi ve yöntem kıyası: POS sağlayıcısı kesinti oranıyla net tahsilat sütunu.
- 44 Kasa kapanış giderleri: kasa açığı ve fazlasıyla aynı tabloda gösterme.
- 45 İndirim: indirimi yapan personel başına eşik aşımı uyarısı.
- 49–50 Stok tüketimi: teorik ile sayılan tüketim farkını aynı sayfada gösterme.
- 51–52 Çalışma saatleri ve izinler: planlanan ile gerçekleşen saat farkı sütunu.
- 56 Şube satış adetleri: şube başına önceki dönem değişimi.
- 58 Olağandışı ikram ve personel-saat: eşiği aşanı rapor aboneliğinde uyarı olarak gönderme.
- 59 Ciro bütçesi: aylık bütçe tutarı ve gerçekleşen ilerleme yüzdesi. Kardo'da `revenue_budgets[actuals, progress]` var; bizde yalnız günlük hedefler var. Biz olmaktan önce Eşit'i korumak için de gerekebilir.
- 61 Şube stok matrisi: kritik hücreden doğrudan şubeler arası sevk talebi açma.
- 63 Mobil raporlar: rapor bölümünü rapor aboneliğine eklemek.
- 64 Personel indirimleri: kişi başı aylık limit ve limit aşım uyarısı.
- 68 Bildirimler: bildirim türüne göre sessize alma.
- 69 Yardım balonu: öneri yok (eksik WhatsApp kodla kapanmaz).
- 70 Ek paket mağazası: kullanım verisine göre önerilen paket (kredi satın almada olduğu gibi).
- 72 Taksit: öneri yok.
- 78 Asistan paneli: yanıtın dayandığı rapor ya da kayda bağlantı (kaynak gösterimi).
- 79 E-posta doğrulama: öneri yok.
- 80 Yetkiye göre gizleme: "bu sayfayı neden göremiyorum" açıklaması ve sahibine erişim isteği.

## Raporla kod arasındaki tutarsızlıklar

- **s-rapor 2, stok nabzı maliyeti:** ekip "kısmen" diyor, bu doğru. Gün maliyeti tarihli, ama reçete bugünkü sürüm (reçete geçmişi yok).
- **s-rapor 8, zayi liste değeri:** kod var (`pano-home.service.ts:199-201`). Ama `api/src/overview/pano-home.ts:27`'deki tür açıklaması hâlâ "Liste değeri; zayide yok" diyor; açıklama eskimiş.
- **s-rapor 1 ve 10, abonelik eki:** ek ve tetikleyici kodda var. Gönderim yalnız sahte sağlayıcıyla sınanmış; canlı posta denenmemiş. Zamanlayıcının ortam değişkenine bağlılığı sürüyor.
- **k-kredi 1, kredi satın alma:** uçtan uca yol sahte sağlayıcıyla var. Paket fiyatları varsayım (`credit-packs.ts`). Yeni sayfa açılmamış. `data-tour` çapaları eklenmiş, ama mevcut turlara adım eklenmemiş.
- **k-kredi 2, ciro bütçesi:** aktarım haftalık gün hedefleri üstüne kurulmuş. Kardo'nun `revenue_budgets` (aylık bütçe, `actuals`, `progress`) karşılığı tam değil; ekip bunu kendisi de yazmış. Bu yüzden satır Biz değil Eşit.
- **k-mobil, mobil raporlar:** "önceki dönemle karşılaştırma" Kardo'da olmayan fazlalık diye yazılmış. Haritada Kardo'nun `mobile_*` raporlarının içeriği yok, bu iddia kanıtsız. Kod var (`mobile-extras.service.ts:504`).
- **s-dil:** "birinci aşama" olarak doğru tanımlanmış. Panelin 7 dilde olduğu söylenemez; sayfa gövdeleri sarılmamış (ör. `PS` içinde `t(` yok).
- **k-iletisim 4, yardım balonu:** "Eşit → Biz" deniyor. WhatsApp hâlâ yok ve Kardo'nun balonundaki her şey bizde yok. Eşit.
- **k-merkez 3, franchise günlük:** "Biz" beyanı kodla bağlı (`franchise-daily.ts`, rota, menü, abonelik bölümü). Tutarsızlık yok.
- **k-iletisim 2–3, öneri ve destek:** kodla bağlı. Tutarsızlık yok.

## Sayım

Biz 39, Eşit 37, Kardo (kodla kapanır) 1, Kardo (kodla kapanmaz) 4. Toplam 81.

İkinci denetime göre 15 satırın hükmü değişti:
- Eşit → Biz (9): 3, 7, 8, 26, 27, 46, 55, 57, 66
- Kardo → Biz (3): 60, 71, 74
- Kardo → Eşit (3): 41, 59, 63

İkinci denetim: Biz 27, Eşit 43, Kardo 11 (kodla kapanır 6, kodla kapanmaz 5).
