# Dördüncü denetim: c
Kapsam: `denetim3-c.md` ile aynı. Bölümler: Anasayfa ve tekil üst öğeler, Kardo Loyalty, Raporlar (26 + menü dışı), alt tekiller, destek ve yardım, ⌘K ve genel yapı. 81 satır, aynı numara ve sırayla.   Bakılan uç: `f1d94dcb` (dal `kardo/ustunluk`; üçüncü denetimin ucu `aa4bc641`'den sonra 136 commit)

Kaynaklar: Kardo tarafı yalnız `00-rea-harita.md`. Kardo'ya girilmedi, dış adrese istek atılmadı. Bizim taraf yalnız koddan okundu (grep ve dosya okuma). Derleme, test ve sunucu çalıştırılmadı. İpucu olarak `08-ustunluk-turu.md`, `u-pano`, `u-rapor-satis`, `u-rapor-isletme`, `u-sadakat-qr`, `u-kabuk`, `u-ai` ve `u-stok` raporları kullanıldı.

Kısaltmalar (yollar `apps/` altında):
- `S` = `api/src/sales/sales-depth.service.ts`
- `P` = `web/src/pages/panel/sales-reports/SalesReportPage.tsx`
- `PPC` = `web/src/pages/panel/pano/PanoPeopleCards.tsx`
- `PHS` = `api/src/overview/pano-home.service.ts`
- `RSS` = `api/src/report-delivery/report-subscriptions.service.ts`
- `NR` = `api/src/sales/network-reports.ts`
- `PLC` = `api/src/pos/pos-loyalty.controller.ts`
- `REC` = `web/src/pages/panel/pos/PosLoyaltyRecords.tsx`

## Satır satır karşılaştırma

### A. Anasayfa ve tekil üst öğeler

| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 1 | Anasayfa › dönem seçici | Değişmedi. Kanıt duruyor: `api/src/overview/period-range.ts:10` | **Biz** | Biz |
| 2 | Anasayfa › kanal, saatlik, en çok satan, ödeme kartları | Dört kart. Yeni: her kalemde önceki eş döneme göre değişim. Tutar değişimi (%) ve pay farkı (puan) gösteriliyor. Dönem bugünü içeriyorsa yalnız pay farkı çıkıyor. Önceki dönemde olmayan kalem "yeni" diye işaretleniyor. Kod: `web/src/pages/panel/pano/PanoBreakdowns.tsx:88` (`shareChanges`), `:114` (`pointsText`), `:164` (`ChangeText`). Sayılar rapor ucundan, önceki dönem aralığıyla geliyor. | **Biz** | Eşit |
| 3 | Anasayfa › stok nabzı | Değişmedi. Kanıt duruyor: `stock-pulse` (`api/src/overview/pano.controller.ts:118`). Eskimiş "zayide yok" açıklaması düzelmiş (`api/src/overview/pano-home.ts:27`). | **Biz** | Biz |
| 4 | Anasayfa › günlük yapılacaklar, mesailer | Kartta "Gelmedi · süre" ve geç kalma rozeti var: `web/src/pages/panel/TeamToday.tsx:39-53` (`shiftBadge`). Sunucuda geç kalma ve gelmeme hesabı: `api/src/overview/team.service.ts:39,59-64,217` (`ABSENT`, `LATE`, `lateMinutes`). Bu kod üçüncü denetimden önce de vardı; o denetim görmemiş. | **Biz** | Eşit |
| 5 | Anasayfa › izinler | Bekleyen talebi karttan onaylama ve reddetme: `PendingLeaveRow` (`PPC:176,193`). Sunucu her satıra `canDecide` veriyor (`PHS:290`). Kişi kendi talebine karar veremiyor; yalnız hesap sahibi verebiliyor. Karar var olan `POST /leaves/:id/decide` ucunda zorlanıyor. | **Biz** | Eşit |
| 6 | Anasayfa › doğum günleri | Karttan "Kutla" (`PPC:330-359`): `POST overview/birthdays/:membershipId/celebrate` (`api/src/overview/pano.controller.ts:131`). Günde bir kez gönderilebiliyor (`celebratedToday`, `PHS:320-333`). Kişi duyuruları kapattıysa ekran bunu söylüyor. Kutlama yalnız personele; sadakat üyesine kutlama yok. | **Biz** | Eşit |
| 7 | Anasayfa › son muhasebe kayıtları | Değişmedi. Kanıt duruyor: "Fatura durumu" şeridi (`web/src/pages/panel/pano/PanoSection.tsx:336`) | **Biz** | Biz |
| 8 | Anasayfa › canlı rozet | Değişmedi. Kanıt duruyor: `pano-stream` (`api/src/overview/pano.controller.ts:67`) | **Biz** | Biz |
| 9 | Kampanya (yıl sonu) | Yok. `year-end` ve "yıl sonu kampanya" aramaları boş. | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| 10 | Ciro (`/franchises/revenue-report`) | Değişmedi. `branches` (`S:105`). Yeni: ortalama hesap yöntemi raporda yazıyor (`averageBasis`, `S:941`). | **Biz** | Biz |
| 11 | POS Onay Talepleri | Bekleme süresi ve "uzun bekliyor" işareti sunucuda hesaplanıyor: `waitInfo` (`api/src/pos/approval-wait.ts:19-20`). Kullanan yer: `api/src/pos/remote-approval.service.ts:5` (`panelOrder`, `waitInfo`). Ekranda: `web/src/pages/pos/ApprovalCard.tsx:53` ("Uzun süredir bekliyor"), `web/src/pages/pos/approvals.ts:94,101` (`sortRequests`, `waitText`), `ApprovalPage.tsx:163` ("Önce en uzun bekleyen"). | **Biz** | Eşit |

### B. Kardo Loyalty

| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 12 | Genel Bakış | Değişmedi. Kanıt duruyor: `insightsFor` (`api/src/pos/loyalty-control.ts:160`) | **Biz** | Biz |
| 13 | Kurulum (cüzdan kanalı) | `pkpass` araması yine boş. Cüzdan kanalı yok. | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| 14 | Program Kurgusu | Değişmedi | **Biz** | Biz |
| 15 | Cüzdan Kartı Ayarları | Yeni: harita bağlantısı verilecek şube seçilebiliyor. Kod: `PLC:44,120,147` (`locationBranchId`, başka şube 400) ve `mapUrl` (`api/src/pos/loyalty-location.ts:13`). Bağlantı kurulum ön izlemesinde (`web/src/pages/panel/pos/PosLoyaltyProgramPage.tsx:113`) ve müşterinin katılma sayfasında (`web/src/pages/pos/LoyaltyJoinPage.tsx:24-29`) görünüyor. Kartın kendisinde konum yok. Kardo'da konum kartın üstünde ve konuma yaklaşınca bildirim gönderiyor. Bizdeki yol tarifi bağlantısı bunu karşılamıyor (bildirim kısmı satır 24'te sayılıyor). Kuşku olduğu için Eşit. | Eşit | Eşit |
| 16 | Loyalty Ürünleri | Değişmedi | **Biz** | Biz |
| 17 | Loyalty Adisyonları | Puanı yazılmamış üyeli adisyon `missingPoints` ile işaretleniyor: "Puan yazılmadı" çipi ve uyarı (`REC:137,191`). Sunucu: `PLC` `tickets`, `missing=yes` süzgeci. Satırdan "Hareketleri" bağlantısı üyenin hareketlerine geçiyor (`REC:141`, `memberId` süzgeci `PLC:75`). | **Biz** | Eşit |
| 18 | Hareketler | Satırdan "Düzeltme talebi": `POST /pos-admin/loyalty/control/transactions/:id/correction` (`api/src/pos/pos-loyalty-control.controller.ts:150-151`). Ekranda `Correction` (`REC:145,226`). Veritabanında kaynak hareket alanı var (`api/prisma/schema.prisma:10602` `source_transaction_id`). Düzeltme her zaman dört göz onayından geçiyor. | **Biz** | Eşit |
| 19 | Müşteriler | Değişmedi | **Biz** | Biz |
| 20 | Uç: hesap dondurma | Değişmedi. Kanıt duruyor: `frozenAt` (`api/src/loyalty/loyalty.service.ts:281`) | **Biz** | Biz |
| 21 | Uç: düzeltme onayı | Değişmedi. Yeni: satırdan açılan düzeltmede de eşik aranmadan dört göz uygulanıyor. | **Biz** | Biz |
| 22 | Uç: sahtecilik işaretleri | Değişmedi. Kanıt duruyor: `detectFlags` (`api/src/pos/loyalty-control.ts:82`) | **Biz** | Biz |
| 23 | Uç: seviyeler, dağılım, içgörüler | Değişmedi | **Biz** | Biz |
| 24 | Apple / Samsung Wallet kartı, konumla bildirim | `pkpass` ve imzalama yok | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |

### C. Raporlar (menüdeki 26 öğe)

| # | Kardo raporu | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 25 | Satış Adetleri | Değişmedi. Kanıt duruyor: `sell-counts` (`S:108`) | **Biz** | Biz |
| 26 | Günlük Satışlar | Değişmedi. Kanıt duruyor: önceki haftanın aynı günüyle kıyas (`S:1210`) | **Biz** | Biz |
| 27 | Saatlik Satış | Değişmedi (aynı kıyas) | **Biz** | Biz |
| 28 | Satış Grafikleri | Grafik indirme var (`web/src/components/charts/chartExport.tsx`). Yeni: rapor aboneliğinde "Satış grafiği" bölümü. Grafik e-postaya SVG eki olarak gidiyor: `salesChartSvg` ve `chartFile` (`RSS:36,449-451,470`). Önizlemede ek görünüyor (`web/src/pages/panel/report-delivery/ReportDeliveryPage.tsx:569-572`). | **Biz** | Eşit |
| 29 | Kategorilere Göre Satış | Değişmedi. Kanıt duruyor: `category-compare` (`S:111`) | **Biz** | Biz |
| 30 | Kuver Raporları | Gün kovasında "Geçen hafta aynı gün kişi başı" ve "Kişi başı değişim" sütunları (`S:1649`) | **Biz** | Eşit |
| 31 | Kanal Raporu | Değişmedi. Kanıt duruyor: hakediş mutabakatı (`api/src/sales/report-network.controller.ts:197`) | **Biz** | Biz |
| 32 | Masa Raporları | Değişmedi | **Biz** | Biz |
| 33 | Seçim Grubu Satış | Dönemde hiç seçilmeyen seçenekler listeleniyor: `idleOptions` (`api/src/sales/option-reports.ts:85,173`) | **Biz** | Eşit |
| 34 | Ürün Opsiyonu | Ürün × seçenek düzeyinde hiç seçilmeyenler: `idleProductOptions` (`option-reports.ts:106,214`) | **Biz** | Eşit |
| 35 | Menü Bileşeni Satış | Hiç seçilmeyen menü bileşenleri: `idleComponents` (`option-reports.ts:126,287`) | **Biz** | Eşit |
| 36 | Opsiyon Raporları | Değişmedi | **Biz** | Biz |
| 37 | Silinen Ürün | Değişmedi. Kanıt duruyor: `removedMatrix` (`S:1873`) | **Biz** | Biz |
| 38 | Fiyat Değişiklikleri | Değişmedi | **Biz** | Biz |
| 39 | Personel Ürün Satış | Her hücreye ortalamadan sapma yazılıyor: `staffDeviation`, `dev_<sütun>` (`S:2290,2330-2333`). Ekranda renk: `ReportCell` (`P:462,471`). | **Biz** | Eşit |
| 40 | Personel Kategori Satış | Aynı `staffDeviation` | **Biz** | Eşit |
| 41 | Gelir & Gider Grafiği | Değişmedi: `revenueBySource` (`api/src/finance/finance-reports.service.ts:449`). Kardo'nun kaynak listesi haritada yok. | Eşit | Eşit |
| 42 | Ödeme Tipi Grafiği | "Kesinti oranı", "Tahmini kesinti" ve "Net tahsilat" sütunları: `withFees` (`S:178,1023-1036`). Oranlar sunucu ayarında tutuluyor: `@Controller('sales-report-settings')` (`api/src/sales/sales-report-settings.ts:223`). Ayar ekranı: `SalesThresholdsDialog` (`web/src/pages/panel/sales-reports/SalesThresholdsDialog.tsx:73`). Hesap bugünkü oranla yapılan bir tahmin. | **Biz** | Eşit |
| 43 | Ödeme Yöntemi Karşılaştırma | "Kesinti sonrası net tahsilat" bölümü (`S:1369-1371`) | **Biz** | Eşit |
| 44 | Kasa Kapanış Giderleri | Gün × şube tablosu: gider, kasa açığı, kasa fazlası. Sunucu: `closingExpenseRows` (`finance-reports.service.ts:478,572,608`). Ekran: `web/src/pages/panel/finance/FinanceReportsPage.tsx:616`. | **Biz** | Eşit |
| 45 | İndirim Raporları | Personel başına eşik aşımı uyarısı (`S:2025-2042`, `discountAlert`) | **Biz** | Eşit |
| 46 | İkram ve Personel Tüketimi | Değişmedi | **Biz** | Biz |
| 47 | Personel Satış Raporu | Değişmedi | **Biz** | Biz |
| 48 | Puan ile Satışlar | Değişmedi | **Biz** | Biz |
| 49 | Stok Tüketimi | Reçeteden beklenen tüketim, zayi, sayım farkı ve sapma yüzdesi aynı tabloda: `usage()` (`api/src/stock/stock-reports.service.ts:159`), ekranı `web/src/pages/panel/stock/ConsumptionPage.tsx:5,168,180`. Bu kod üçüncü denetimden önce de vardı. Kardo'nun tüketim raporunun içeriği haritada yok, bu yüzden fazlalık kanıtlanamıyor. | Eşit | Eşit |
| 50 | Stok Tüketim Raporu | Aynı sayfa | Eşit | Eşit |

### D. Menü dışı raporlar ve rapor uçları

| # | Kardo | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 51 | `/reports/work-hours` | "Tanımlı vardiya" ve "Fark" sütunları (`web/src/pages/panel/WorkingHoursPage.tsx:63,68`). Bu kod önceden de vardı. Kardo'daki `management_work_hours_summary` raporunun içeriği haritada yok. Plan ile fiilî saat farkı böyle bir raporun doğal içeriği; fazlalık gösterilemiyor. | Eşit | Eşit |
| 52 | `/reports/day-offs` | Yeni: onaylı ve başlamış her izin için "Gerçekleşen" hesaplanıyor. İzinliyken giriş yapılan gün ve fark gösteriliyor. Sunucu: `leaveActual` (`api/src/workforce/leave-actuals.ts:40`), `api/src/workforce/leaves.service.ts:11,308`. Ekran: `web/src/pages/panel/LeavesPanelPage.tsx:139,507`. | **Biz** | Eşit |
| 53 | `/reports/personnel-demographics` | Değişmedi. Kanıt duruyor: `NR:11` | **Biz** | Biz |
| 54 | `/reports/files` | Değişmedi | **Biz** | Biz |
| 55 | `report_subscriptions` | Değişmedi. Kanıt duruyor: `report_deliveries_no_update` (`api/prisma/migrations/20270301145000_s_rapor_attach_royalty_settlements/migration.sql:56`). Yeni bölümler eklenmiş: chart, alerts, budget, mobile (`api/src/report-delivery/digest.ts:6`). | **Biz** | Biz |
| 56 | `franchise-sell-counts` | Şube başına önceki dönemle değişim: `branchChange` (`NR:395,410`) | **Biz** | Eşit |
| 57 | `network_*` royalty | Değişmedi. Kanıt duruyor: `rateOnDay` (`NR:99`) | **Biz** | Biz |
| 58 | `network_*` olağandışı ikram, personel-saat | Rapor aboneliğinde "Eşik uyarıları" bölümü: `alertsOf` (`RSS:356,369`), katalogda `digest.ts:23`. Uyarılar aboneliğin sahibinin yetkisiyle hesaplanıyor. | **Biz** | Eşit |
| 59 | `revenue_budgets[import/export]` | Aylık ciro bütçesi geldi. Tablo `branch_revenue_budgets` (`api/prisma/schema.prisma:2355`). Uçlar `GET/PUT sales-targets/budgets` (`api/src/sales/targets.controller.ts:23`). Gerçekleşen, ilerleme, ay sonu tahmini ve geçen yıl kıyası var. Sapma bildirimi: `runBudgetChecks` (`api/src/sales/budgets.service.ts:258`), zamanlayıcıdan çağrılıyor (`api/src/sales/targets.scheduler.ts:46`). Ekran: `SalesBudgets` (`web/src/pages/panel/SalesBudgets.tsx:420`, `SalesPage.tsx:291`). Kardo'nun `actuals` ve `progress` karşılığı artık var. Fazlalık: tahmin, geçen yıl kıyası ve otomatik sapma bildirimi. | **Biz** | Eşit |
| 60 | `/franchises/daily-report` | Değişmedi. Kanıt duruyor: `api/src/franchise-office/franchise-daily.ts:20` | **Biz** | Biz |
| 61 | `franchise-matrix`, `franchise-critical` | Kritik hücreden şubeler arası sevk talebi açılabiliyor. Uçlar: `GET levels/matrix/transfer-options`, `POST levels/matrix/transfer-request` (`api/src/stock/stock-branch-levels.controller.ts:51,57`). Hesap: `transferOptions` (`stock-branch-levels.service.ts:244-297`). Ekran: "Sevk iste" (`web/src/pages/panel/stock/BranchMatrixView.tsx:193`). | **Biz** | Eşit |
| 62 | `report_shortcuts` | Değişmedi. Kanıt duruyor: `api/src/sales/report-network.controller.ts:355` | **Biz** | Biz |
| 63 | `mobile_*` raporları | Rapor ve abonelik bölümü var: `mobileDigest` (`api/src/report-delivery/mobile-digest.ts:17,31-33`, yetki kontrolü `LOYALTY_MANAGE`). Bölüm katalogda (`digest.ts:20`) ve `mobileOf` içinde (`RSS:360,419`). Kardo'nun `mobile_*` raporlarının içeriği haritada yok; fazlalık kanıtlanamıyor. | Eşit (Kardo tarafı bilinmiyor) | Eşit |

### E. Alt tekiller, destek ve yardım, abonelik

| # | Kardo | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 64 | Personel İndirimleri | Kişi başı aylık limit sunucuda zorlanıyor: `staffMonthUsed`, `monthlyLimitState`, aşımda 422 `STAFF_MONTHLY_LIMIT` (`api/src/pos/staff-points.ts:140,151,234-239`). Alan `monthly_limit` (`schema.prisma:8253`). Ekranda "Aylık limit" sütunu ve uyarı (`web/src/pages/panel/pos/PosStaffWalletsPage.tsx:80,202-204`). | **Biz** | Eşit |
| 65 | Rehberler | Değişmedi | **Biz** | Biz |
| 66 | Kardo Destek | Değişmedi. Kanıt duruyor: `api/src/support/support.service.ts:51` | **Biz** | Biz |
| 67 | Yenilikler | Değişmedi | **Biz** | Biz |
| 68 | Bildirimler | Bildirim türüne göre sessize alma. Uçlar: `POST notifications/mute-kind` ve `unmute-kind` (`api/src/notifications/notifications.controller.ts:242,250`). Ekran: "Bu türü sessize al" (`web/src/pages/panel/notifications/NotificationsPage.tsx:56,104`). | **Biz** | Eşit |
| 69 | Yardım balonu | Değişmedi. WhatsApp yok (`HelpBubble.tsx`'te arama boş). | Eşit (WhatsApp kodla kapanmaz) | Eşit |
| 70 | Ek paket mağazası | Kullanıma göre önerilen paket: `GET modules/market/recommendations` (`api/src/modules/modules.controller.ts:47`), `api/src/modules/market-recommend.ts:13`. Ekran: `web/src/pages/panel/market/MarketPage.tsx:95,216-219`. | **Biz** | Eşit |
| 71 | AI Kredisi › "Kredi satın al" | Değişmedi. Yeni: platform sağlayıcısı (`u-ai`). Canlıda ortam değişkeni ister. | **Biz** | Biz |
| 72 | Abonelik taksidi | Değişmedi: `api/src/billing/installments.ts:7` | Eşit | Eşit |
| 73 | Video eğitimler | `tutorials` rotası yok | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| 74 | `/suggestions`, `/feedback` | Değişmedi. Kanıt duruyor: `api/src/iletisim/iletisim.controller.ts:95` | **Biz** | Biz |

### F. ⌘K ve genel yapı

| # | Kardo | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| 75 | ⌘K paleti | Değişmedi. Kanıt duruyor: `web/src/components/shell/CommandPalette.tsx:37` | **Biz** | Biz |
| 76 | Kenar menü | Değişmedi | **Biz** | Biz |
| 77 | "Rehber · N dk" | Değişmedi | **Biz** | Biz |
| 78 | Sağda kalıcı asistan paneli | Yanıtta kaynak gösterimi geldi. Sunucu: `numberSources`, `applyCitations`, `groundingOf` (`api/src/ai/citations.ts:29,40,55`). Listede olmayan kaynak imi siliniyor. Ekran: `AnswerSources` ("Dayanak: …" yazısı, `web/src/components/assistant/AnswerSources.tsx:53-54`); panele bağlantısı `AssistantPanel.tsx:89`. Bağlantı sayfa düzeyinde; tek kayda inmiyor. | **Biz** | Eşit |
| 79 | E-posta doğrulanmadı uyarısı | Değişmedi | Eşit | Eşit |
| 80 | Yetkiye göre menü ve rota gizleme | Gizlenen sayfada "Bu sayfayı neden göremiyorum?" kutusu ve "Hesap sahibinden erişim iste" düğmesi (`web/src/pages/panel/access/NoAccess.tsx:111,159`; `web/src/routes.tsx:62,314,327` `Denied`). Açıklamayı ve isteği sunucu yürütüyor: `POST notifications/access-explain` ve `access-request` (`notifications.controller.ts:227,234`). | **Biz** | Eşit |
| 81 | Dil: panel 7 dilde | Altyapı 7 dilde (`web/src/i18n/locales/{ar,de,en,es,fr,ru}`). Ama `locales/en/` altında yalnız `kabuk.ts` ve `tur.ts` var; sayfa gövdesi parçası yok. Test dışı 585 sayfa dosyasından yalnız 46'sı `t('…')` kullanıyor. Pano, satış raporu, tüketim, finans raporları, sadakat programı, bildirimler, mağaza ve çalışma saatleri dosyalarının hiçbirinde `t(` yok. `kardo/d-*` dalları var ama ortak dala birleşmemiş. **İkinci aşama sürüyor.** | **Kardo (kodla kapanır)** | Kardo (kodla kapanır) |

Haritada içeriği görülemediği için yine hüküm verilmeyen uçlar: `staff-procurement`, `general-reports`, `user-stats`, `usage`, `/scheduled-tasks`, `/fast-control`, `/dashboard-old`.

Rastgele yoklanan "Biz" kanıtları (21 satır; hepsi yerinde): 1, 3, 7, 8, 10, 12, 20, 22, 25, 26, 29, 31, 37, 53, 55, 57, 60, 62, 66, 74, 75. Satır numaraları kaymış ama işlevler duruyor; örneğin `sell-counts` `S:104`'ten `S:108`'e, `removedMatrix` `S:1793`'ten `S:1873`'e, `pano-stream` `:62`'den `:67`'ye geçmiş.

## Kardo kalan satırlar

- **81 Panel dili (kodla kapanır; ikinci aşama sürüyor).**
  - Eksik olan: sayfa gövdeleri çevrilmemiş. `en/` altında gövde parçası yok, sayfaların yaklaşık %92'sinde `t(` yok.
  - En küçük iş: `kardo/d-*` dallarını (`d-panel1..3`, `d-finans`, `d-stok`, `d-pos1..2`, `d-genel`, `d-lib`, `d-kabuk`) `06-dil-ikinci-asama.md`'ye göre birleştirmek. Öncelik: `pages/panel/pano/*` ve `pages/panel/sales-reports/*` için `locales/<dil>/` altında parça dosyaları açmak.
  - Doğrulama: `src/i18n/i18n.test.ts` ve `scripts/i18n-denetim.mjs --kapsam`.
- **9 Yıl sonu kampanyası (kodla kapanmaz):** ticari karar ve içerik ister.
- **13 Kurulumda cüzdan kanalı (kodla kapanmaz):** Apple ve Samsung pass sertifikası ve ortaklık ister.
- **24 Wallet kartı ve konumla bildirim (kodla kapanmaz):** pkpass imzalama sertifikası gerekir.
- **73 Video eğitimler (kodla kapanmaz):** video içeriği üretmek gerekir.

## Eşit kalan satırlar

- **15 Cüzdan kartı ayarları:** bizde eksik bir ayrıntı var. Kardo'nun konumu kartın üstünde duruyor ve yaklaşınca bildirim gönderiyor; bizim yol tarifi yalnız katılma sayfasında ve ön izlemede. Biz yapacak en küçük iş: üye ekranında ve müşteri uygulamasının kart görünümünde (`mobile-app`) şube konumuna "Yol tarifi" ve "en yakın şube" bağlantısı. Konum bildirimi kodla kapanmaz.
- **41 Gelir ve gider:** Kardo'nun gelir kaynağı listesi haritada yok, karşılaştırılamıyor. Öneri: gelir kaynağı dağılımında önceki döneme göre değişim.
- **49–50 Stok tüketimi:** teorik, zayi ve sayım farkı bizde var, ama Kardo raporunun içeriği bilinmediği için fazlalık kanıtlanamıyor. Biz yapacak iş: sapması eşiği aşan ürün için "sayım iste" ya da reçete düzeltme bağlantısı (`ConsumptionPage.tsx`, `stock-reports.service.ts` `usage`).
- **51 Çalışma saatleri:** fark sütunu doğal içerik, Kardo tarafı bilinmiyor. Biz yapacak iş: fark eşiğini aşan kişileri rapor aboneliğinde uyarı olarak göndermek (`digest.ts` `alerts` bölümüne eklemek).
- **63 Mobil raporlar:** Kardo tarafı bilinmiyor. Kod tamam; öneri yok.
- **69 Yardım balonu:** düz yardım öğesi. Eksik WhatsApp kodla kapanmaz; öneri yok.
- **72 Taksit:** düz tanım; öneri yok.
- **79 E-posta doğrulama uyarısı:** düz tanım; öneri yok.

## Raporla kod arasındaki tutarsızlıklar

Bu turda "yapıldı" denip kodda hiç bulunamayan madde yok. Yarım kalan ya da rapordan farklı olanlar şunlar:

1. **u-sadakat-qr 15 "Biz":** yarım. Harita bağlantısı kartın verisinde yok; yalnız katılma sayfasında (`LoyaltyJoinPage.tsx:24-29`) ve kurulum ön izlemesinde (`PosLoyaltyProgramPage.tsx:113`) var. Ekip bunu kendisi de not etmiş, ama sonuç sütununa "Biz" yazmış. Denetim hükmü: Eşit.
2. **u-pano 6:** "sadakat üyesine kutlama" kısmı yapılmamış (ekip söylüyor). Kutlama yalnız personele: `PHS:325` (`canCelebrate`).
3. **u-pano 4, "zaten vardı":** doğru, ama raporda yol yanlış yazılmış (`web/.../pano/TeamToday.tsx`). Gerçek dosya `web/src/pages/panel/TeamToday.tsx:39-53`. Üçüncü denetim de bu kodu görmemişti.
4. **u-rapor-isletme 52:** raporun ana tablosunda "Yapılmadı · Kardo" yazıyor, ek bölümde "Biz" yazıyor. Kod ek bölümle uyumlu (`leave-actuals.ts:40`, `leaves.service.ts:308`); rapor kendi içinde çelişkili.
5. **u-rapor-satis 42–43 "net tahsilat":** hesap bugünkü kesinti oranıyla yapılan bir tahmin. Tarihli oran ve bankayla mutabakat yok (`S:192` notu). Rapor bunu yazmış; "Biz" hükmü tahmin olarak geçerli.
6. **u-ai 78:** kaynak bağlantısı sayfa düzeyinde, tek kayda inmiyor (`citations.ts`). Öneri "rapor ya da kayıt" diyordu; kayıt kısmı yarım.
7. **u-rapor-satis 28 ve 58, u-rapor-isletme 63:** abonelik ekleri ve uyarılar gerçek posta sağlayıcısıyla denenmemiş; yalnız sahte sağlayıcı ve önizlemeyle sınanmış. Grafik eki SVG; bazı posta istemcileri önizleme göstermeyebilir.

Kodla doğrulanan ve tutarsızlık bulunmayanlar: u-pano 2, 5, 11 ve "zayide yok" düzeltmesi; u-rapor-satis 30, 33–35, 39–40, 44, 45, 56; u-rapor-isletme 59 ve 64; u-sadakat-qr 17 ve 18; u-stok 61; u-kabuk 68, 70, 80.

Denetim notu: `ctx_execute` çağrısı otomatik izin denetiminden geçemedi. Bütün okumalar `grep` ile ve salt okunur yapıldı.

## Alan özeti

- **A. Anasayfa ve tekil üst öğeler (11):** Biz 10, Eşit 0, Kardo 1 (kodla kapanmaz). Biz önde: kartlarda kıyas var ve karar karttan verilebiliyor (izin onayı, kutlama, onay bekleme süresi). Kalan tek eksik ticari kampanya.
- **B. Kardo Loyalty (13):** Biz 10, Eşit 1, Kardo 2 (kodla kapanmaz). Kurallar ve denetim tarafında Biz önde; Apple/Samsung cüzdan kartı ve konum bildiriminde Kardo önde, bu kodla kapanmaz.
- **C. Raporlar, menüdeki 26 öğe:** Biz 23, Eşit 3, Kardo 0. Biz önde: kıyas, sapma, net tahsilat, hiç seçilmeyen kalemler ve eşik uyarıları sunucuda.
- **D. Menü dışı raporlar ve uçlar (13):** Biz 11, Eşit 2, Kardo 0. Biz önde: aylık bütçe tahmin ve uyarıyla geldi, sevk talebi ve abonelik uyarıları var.
- **E. Alt tekiller, destek, abonelik (11):** Biz 8, Eşit 2, Kardo 1 (kodla kapanmaz). Biz önde; video eğitim ve WhatsApp kodla kapanmaz.
- **F. ⌘K ve genel yapı (7):** Biz 5, Eşit 1, Kardo 1 (kodla kapanır). Kabuk tarafında Biz önde, ama panel dili sayfa gövdelerinde hâlâ Kardo'nun gerisinde.

## Sayım

Biz 67, Eşit 9, Kardo (kodla kapanır) 1, Kardo (kodla kapanmaz) 4. Toplam 81.

Üçüncü denetime göre 28 satırın hükmü değişti; hepsi Eşit → Biz: 2, 4, 5, 6, 11, 17, 18, 28, 30, 33, 34, 35, 39, 40, 42, 43, 44, 45, 52, 56, 58, 59, 61, 64, 68, 70, 78, 80.

Üçüncü denetim: Biz 39, Eşit 37, Kardo (kodla kapanır) 1, Kardo (kodla kapanmaz) 4.
