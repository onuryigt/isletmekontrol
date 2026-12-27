# RoofPOS ekran kontrolü

27 Aralık 2026 · [Tasarım dili](../DESIGN.md) · [Giriş ekranı seçenekleri için plan](pos-plan.md)

## Nasıl sayıldı?

- Web uygulamasındaki 247 benzersiz sayfa bileşeni için Chromium 143 ile 360 × 820 açık ve 1366 × 820 koyu görünüm istendi. Sabit renkli sayfalar kendi görünümünü korudu. Her sayfada denenen adreslerden biri aşağıda. Tanıtım sitesi, yönlendirmeler, ortak yerleşimler, sekmeler ve işlem pencereleri ayrıca sayılmadı.
- Yerel derlemede Türkçe örnek veriler, sahte API yanıtları ve örnek oturumlar kullanıldı. Otomatik kontrol sayfa genişliğini, ekrandan taşan görünür kontrolleri ve bazı başlıklarla düğmelerin iç genişliğini karşılaştırdı. Kaydırılabilir tablolar ve sekme şeritleri ayrı değerlendirildi. Son 494 ölçümde sayfa düzeyinde yatay taşma saptanmadı.
- Mobil uygulamada 39 Expo sayfası, Jest ile React Native test ortamında örnek oturum ve veriyle açıldı. Bu kontrol, bileşenin çıktı verdiğini doğrular. Fiziksel ekran boyutunu, kamera erişimini veya klavyeyi ölçmez.
- Her satır yalnız denenen durumu kapsar. Bir sayfanın açılması bütün işlemlerinin çalıştığını göstermez. Gerçek davet, e-posta ve müşteri bağlantıları, canlı cihaz eşlemesi, çevrimdışı kullanım, Safari ve Firefox ayrıca sınanmalı. Windows masaüstü pencereleri ve Android telefon kurulumu bu sayıların dışındadır.

## Düzeltmeler

| Alan | Gözlem ve sonuç |
| --- | --- |
| Fazla mesai | 360 px genişlikte 570 px taşma vardı. İki tablo kendi alanında kayıyor. Toplu işlem düğmeleri satır değiştirebiliyor. |
| İndirme merkezi ve fiyat sürümü | Görünmez etiketlerin genişliği yüzdeye çevriliyordu. Ölçü piksel olarak düzeltildi. Aynı kullanım satış raporunda da düzeltildi. |
| Müşteri uygulaması ve onay geçmişi | Küçük ekranda özet kartları alt alta geliyor. Uzun tarih aralığı iki satıra sığıyor. |
| Masa planı | Kart dışındaki sandalye işaretleri kaldırıldı. Kapasite ve durum metni korundu. |
| Kasa üst çubuğu | #369 ve #374 ile ayrı ayrı yerel birleştirme denendi. #374 ile birlikte açık ve koyu görünümde 360, 390, 768 ve 1366 px ölçüldü. 360 px genişlikte bekleyen adisyonlara menüden ulaşıldı. |

## Web kontrol listesi

Her iki genişlikte ölçülen durumlar aşağıdadır. Aynı sayfanın yeni kayıt ve düzenleme gibi farklı adreslerinde tek örnek kullanıldı. Bağlantı veya cihaz isteyen ekranlarda denenen durum ayrıca belirtilmiştir.

### Yönetim paneli (172)

| Örnek yol | Bileşen | Denenen görünüm |
| --- | --- | --- |
| `/panel` | `OverviewPage` | İlk açılış |
| `/panel/abonelik` | `BillingPage` | İlk açılış |
| `/panel/acik-vardiyalar` | `OpenShiftsPanelPage` | İlk açılış |
| `/panel/akis` | `ActivityPage` | İlk açılış |
| `/panel/ayarlar` | `SettingsHubPage` | İlk açılış |
| `/panel/ayarlar/api` | `ApiAccessPage` | İlk açılış |
| `/panel/ayarlar/moduller` | `ModulesPage` | İlk açılış |
| `/panel/belge-onaylari` | `AckDocumentsPage` | İlk açılış |
| `/panel/belge-onaylari/:id` | `AckDocumentDetailPage` | İlk açılış |
| `/panel/belgeler` | `PersonnelDocumentsPage` | İlk açılış |
| `/panel/bildirimler` | `NotificationsPage` | İlk açılış |
| `/panel/calisma-saatleri` | `WorkingHoursPage` | İlk açılış |
| `/panel/denetimler` | `InspectionsPage` | İlk açılış |
| `/panel/denetimler/:id` | `InspectionDetailPage` | İlk açılış |
| `/panel/denetimler/formlar` | `InspectionFormsPage` | İlk açılış |
| `/panel/denetimler/plan` | `InspectionPlanPage` | İlk açılış |
| `/panel/denetimler/rapor` | `InspectionReportPage` | İlk açılış |
| `/panel/denetimler/sorular` | `InspectionQuestionsPage` | İlk açılış |
| `/panel/destek` | `SupportPage` | İlk açılış |
| `/panel/destek/:id` | `SupportTicketPage` | İlk açılış |
| `/panel/duyurular` | `AnnouncementsPage` | İlk açılış |
| `/panel/egitim` | `TrainingPage` | İlk açılış |
| `/panel/egitim/:id` | `TrainingCoursePage` | İlk açılış |
| `/panel/fazla-mesai` | `OvertimePage` | Kayıtlar ve kişi toplamları |
| `/panel/finans/anlasmali-sirketler` | `CorporatePage` | İlk açılış |
| `/panel/finans/ayarlar` | `FinanceSettingsPage` | İlk açılış |
| `/panel/finans/banka` | `BankAccountsPage` | İlk açılış |
| `/panel/finans/cariler/:id` | `PartyDetailPage` | İlk açılış |
| `/panel/finans/cekler` | `ChequesPage` | İlk açılış |
| `/panel/finans/diger-odemeler` | `OtherPaymentsPage` | İlk açılış |
| `/panel/finans/e-belge` | `EInvoicePage` | İlk açılış |
| `/panel/finans/elle-ciro` | `ManualRevenuePage` | İlk açılış |
| `/panel/finans/etiketler` | `LedgerTagsPage` | İlk açılış |
| `/panel/finans/fatura-eslesmeleri` | `LineMatchesPage` | İlk açılış |
| `/panel/finans/fatura-kalemleri` | `InvoiceLinesPage` | İlk açılış |
| `/panel/finans/faturalar` | `InvoicesPage` | İlk açılış |
| `/panel/finans/faturalar/:id/duzenle` | `InvoiceFormPage` | Düzenleme formu, bazı yardımcı veri listeleri eksik |
| `/panel/finans/giderler` | `ExpensesPage` | İlk açılış |
| `/panel/finans/hazine` | `TreasuryPage` | İlk açılış |
| `/panel/finans/kasa-kapanisi` | `CashClosingPage` | İlk açılış |
| `/panel/finans/kdv-raporlari` | `VatReportsPage` | İlk açılış |
| `/panel/finans/merkez-ofis` | `FranchiseOfficePage` | İlk açılış |
| `/panel/finans/muhasebe-kapanisi` | `AccountingClosePage` | İlk açılış |
| `/panel/finans/musteri-isletmeler` | `PartiesPage` | İlk açılış |
| `/panel/finans/mutabakat` | `MutabakatPage` | İlk açılış |
| `/panel/finans/raporlar` | `FinanceReportsPage` | İlk açılış |
| `/panel/finans/sabit-maliyetler` | `RecurringCostsPage` | İlk açılış |
| `/panel/finans/sabit-maliyetler/:id` | `RecurringCostDetailPage` | İlk açılış |
| `/panel/finans/toplu-fatura-okuma` | `InvoiceBatchPage` | İlk açılış |
| `/panel/finans/vergi-takvimi` | `TaxCalendarPage` | İlk açılış |
| `/panel/fisler` | `ReceiptsPage` | İlk açılış |
| `/panel/gec-kalanlar` | `LateTodayPage` | İlk açılış |
| `/panel/giris-cikis` | `AttendancePanelPage` | İlk açılış |
| `/panel/giris-cikis/kiosk` | `KiosksPage` | İlk açılış |
| `/panel/gizlilik` | `PrivacyPage` | İlk açılış |
| `/panel/gorevler` | `TasksPanelPage` | İlk açılış |
| `/panel/gorevler/bugun` | `TaskDayPage` | İlk açılış |
| `/panel/gorevler/rapor` | `TaskReportPage` | İlk açılış |
| `/panel/gorevler/rapor/gorev` | `TaskSingleReportPage` | İlk açılış |
| `/panel/gorevler/sablonlar` | `TaskLibraryPage` | İlk açılış |
| `/panel/hatirlatmalar` | `ReminderSettingsPage` | İlk açılış |
| `/panel/hesabim` | `AccountPage` | İlk açılış |
| `/panel/ik-karnesi` | `HrScorePage` | İlk açılış |
| `/panel/indirme` | `DownloadsPage` | İndirme kartı |
| `/panel/islem-gecmisi` | `AuditTrailPage` | İlk açılış |
| `/panel/isletmeler` | `BusinessesPage` | İlk açılış |
| `/panel/izinler` | `LeavesPanelPage` | İlk açılış |
| `/panel/kasa-merkezi` | `PosHubPage` | İlk açılış |
| `/panel/kisiler` | `PeoplePage` | İlk açılış |
| `/panel/kisiler/:id` | `PersonDetailPage` | İlk açılış |
| `/panel/market` | `MarketPage` | İlk açılış |
| `/panel/market/api` | `OpenApiPage` | İlk açılış |
| `/panel/market/franchise` | `FranchisePage` | İlk açılış |
| `/panel/market/talepler` | `FranchiseRequestsPage` | İlk açılış |
| `/panel/mesai-kurallari` | `AttendanceRulesPage` | İlk açılış |
| `/panel/onaylar` | `ApprovalsPage` | İlk açılış |
| `/panel/oneriler` | `FeedbackPage` | İlk açılış |
| `/panel/personel-maliyeti` | `LaborCostPage` | İlk açılış |
| `/panel/personel-odemeleri` | `StaffPaymentsPage` | İlk açılış |
| `/panel/planlama-ayarlari` | `PlanningSettingsPage` | İlk açılış |
| `/panel/prim` | `BonusPage` | İlk açılış |
| `/panel/prim-paylasimi` | `BonusSharePage` | İlk açılış |
| `/panel/puantaj` | `TimesheetPage` | İlk açılış |
| `/panel/raporlar` | `ReportsPage` | İlk açılış |
| `/panel/raporlar/dosyalar` | `ReportDeliveryPage` | İlk açılış |
| `/panel/raporlar/franchise-gunluk` | `FranchiseDailyPage` | İlk açılış |
| `/panel/rehberler` | `GuidesPage` | İlk açılış |
| `/panel/roller` | `RolesPage` | İlk açılış |
| `/panel/sadakat/hareketler` | `LoyaltyTransactionsPage` | İlk açılış |
| `/panel/sadakat/kasa` | `PosLoyaltyProgramPage` | İlk açılış |
| `/panel/sadakat/mobil-uygulama` | `MobileAppPage` | Özet kartları |
| `/panel/sadakat/program` | `LoyaltyProgramPage` | İlk açılış |
| `/panel/sadakat/rapor` | `LoyaltyReportPage` | İlk açılış |
| `/panel/sadakat/uyeler` | `LoyaltyMembersPage` | İlk açılış |
| `/panel/satis-ekrani/ayarlar` | `PosSettingsPage` | İlk açılış |
| `/panel/satis-ekrani/cekmece-kaydi` | `PosDrawerLogPage` | İlk açılış |
| `/panel/satis-ekrani/etiketler` | `PosLabelsPage` | İlk açılış |
| `/panel/satis-ekrani/fis-sablonlari` | `PosTemplatesPage` | İlk açılış |
| `/panel/satis-ekrani/fis-sablonlari/:id` | `PosTemplateEditorPage` | İlk açılış |
| `/panel/satis-ekrani/fiyat-versiyonlari` | `PosPriceVersionsPage` | İlk açılış |
| `/panel/satis-ekrani/fiyat-versiyonlari/:id` | `PosPriceVersionDetail` | Taslak fiyat sürümü |
| `/panel/satis-ekrani/garson-zilleri` | `PosCallButtonsPage` | İlk açılış |
| `/panel/satis-ekrani/islem-gunlugu` | `PosOpsLogPage` | İlk açılış |
| `/panel/satis-ekrani/islem-kurallari` | `PosOpsRulesPage` | İlk açılış |
| `/panel/satis-ekrani/kasa` | `DrawerPanel` | İlk açılış |
| `/panel/satis-ekrani/katalog` | `PosCatalogPage` | İlk açılış |
| `/panel/satis-ekrani/katalog/urun/:id` | `PosItemDetailPage` | İlk açılış |
| `/panel/satis-ekrani/kurulum` | `PosSetupCenter` | İlk açılış |
| `/panel/satis-ekrani/mali` | `PosFiscalPage` | İlk açılış |
| `/panel/satis-ekrani/muhasebe-aktarimi` | `AccountingTransferPage` | İlk açılış |
| `/panel/satis-ekrani/musteri-ekrani` | `PosDisplaysPage` | İlk açılış |
| `/panel/satis-ekrani/mutfak-istasyonlari` | `PosStationsPage` | İlk açılış |
| `/panel/satis-ekrani/mutfak-raporu` | `PosKitchenReportPage` | İlk açılış |
| `/panel/satis-ekrani/numarator` | `PosBoardsPage` | İlk açılış |
| `/panel/satis-ekrani/odeme-raporlari` | `PosPaymentReportsPage` | İlk açılış |
| `/panel/satis-ekrani/odeme-yontemleri` | `PosPaymentMethodsPage` | İlk açılış |
| `/panel/satis-ekrani/onaylar` | `ApprovalPage` | İlk açılış |
| `/panel/satis-ekrani/onaylar/gecmis` | `PosApprovalsPage` | Onay geçmişi ve tarih seçimi |
| `/panel/satis-ekrani/paket/:section` | `DeliveryPanel` | İlk açılış |
| `/panel/satis-ekrani/personel-indirimleri` | `PosStaffWalletsPage` | İlk açılış |
| `/panel/satis-ekrani/personel-puanlari` | `PosStaffPointsPage` | İlk açılış |
| `/panel/satis-ekrani/pinim` | `PosMyPinPage` | İlk açılış |
| `/panel/satis-ekrani/promosyonlar` | `PosPromotionsPage` | İlk açılış |
| `/panel/satis-ekrani/salon` | `PosFloorPage` | İlk açılış |
| `/panel/satis-ekrani/secenekler` | `PosOptionsPage` | İlk açılış |
| `/panel/satis-ekrani/secenekler/:id` | `PosOptionGroupPage` | İlk açılış |
| `/panel/satis-ekrani/secenekler/bolum/:id` | `PosSetSlotPage` | İlk açılış |
| `/panel/satis-ekrani/sikayetler` | `ComplaintsPage` | İlk açılış |
| `/panel/satis-ekrani/terminaller` | `PosTerminalsPage` | İlk açılış |
| `/panel/satis-ekrani/tukenenler` | `PosStockOutsPage` | İlk açılış |
| `/panel/satis-ekrani/yazdirma-ayarlari` | `PosPrintSettingsPage` | İlk açılış |
| `/panel/satis-ekrani/yazdirma-kuyrugu` | `PosPrintQueuePage` | İlk açılış |
| `/panel/satis-ekrani/yazicilar` | `PosPrintersPage` | İlk açılış |
| `/panel/satis-kaynaklari` | `SalesSourcesPage` | İlk açılış |
| `/panel/satis-raporlari` | `SalesReportsHub` | İlk açılış |
| `/panel/satis-raporlari/:slug` | `SalesReportPage` | İlk açılış |
| `/panel/satis-raporlari/gruplar` | `ReportGroupsPage` | İlk açılış |
| `/panel/satis-raporlari/is-gunu` | `DayRulePage` | İlk açılış |
| `/panel/satislar` | `SalesPage` | İlk açılış |
| `/panel/sayim` | `CountsPage` | İlk açılış |
| `/panel/stok/durum` | `StockLevelsPage` | İlk açılış |
| `/panel/stok/genel` | `StockOverviewPage` | İlk açılış |
| `/panel/stok/giris` | `StockEntriesPage` | İlk açılış |
| `/panel/stok/hareketler` | `StockMovementsPage` | İlk açılış |
| `/panel/stok/maliyet` | `StockCostsPage` | İlk açılış |
| `/panel/stok/partiler` | `StockLotsPage` | İlk açılış |
| `/panel/stok/receteler` | `StockRecipesPage` | İlk açılış |
| `/panel/stok/satin-alma` | `PurchasingPage` | İlk açılış |
| `/panel/stok/satis-dusumu` | `StockSaleDeductionPage` | İlk açılış |
| `/panel/stok/sayim` | `StockCountsPage` | İlk açılış |
| `/panel/stok/sayim/:id` | `StockCountDetailPage` | İlk açılış |
| `/panel/stok/sayim/kontrol` | `StockCountCheckPage` | İlk açılış |
| `/panel/stok/tanimlar` | `StockSettingsPage` | İlk açılış |
| `/panel/stok/transfer` | `StockTransfersPage` | İlk açılış |
| `/panel/stok/tuketim` | `StockConsumptionPage` | İlk açılış |
| `/panel/stok/uretim` | `ProductionPage` | İlk açılış |
| `/panel/stok/urun-talepleri` | `StockProductRequestsPage` | İlk açılış |
| `/panel/stok/urunler` | `StockProductsPage` | İlk açılış |
| `/panel/stok/urunler/:id` | `StockProductDetailPage` | İlk açılış |
| `/panel/stok/zayi` | `StockWastesPage` | İlk açılış |
| `/panel/sube-agi` | `NetworkPage` | İlk açılış |
| `/panel/sube-yazismalari` | `HqMessagesPage` | İlk açılış |
| `/panel/sube-yazismalari/:id` | `HqConversationPage` | İlk açılış |
| `/panel/subeler` | `BranchesPage` | İlk açılış |
| `/panel/tahmini-maas` | `PayEstimatePage` | İlk açılış |
| `/panel/vardiya` | `ShiftPlanPage` | İlk açılış |
| `/panel/vardiya-sablonlari` | `ShiftTemplatesPage` | İlk açılış |
| `/panel/vardiya-talepleri` | `ShiftRequestsPage` | İlk açılış |
| `/panel/yapay-zeka` | `AiPage` | İlk açılış |
| `/panel/yardim` | `HelpPage` | İlk açılış |
| `/panel/yenilikler` | `ReleaseNotesPage` | İlk açılış |
| `/panel/yenilikler/:slug` | `ReleaseNoteDetailPage` | İlk açılış |

### Platform yönetimi (19)

| Örnek yol | Bileşen | Denenen görünüm |
| --- | --- | --- |
| `/yonetim` | `PlatformOverviewPage` | İlk açılış |
| `/yonetim/ayarlar` | `PlatformSettingsPage` | İlk açılış |
| `/yonetim/destek` | `PlatformSupportPage` | İlk açılış |
| `/yonetim/destek/:id` | `PlatformSupportTicketPage` | İlk açılış |
| `/yonetim/ekip` | `PlatformStaffPage` | İlk açılış |
| `/yonetim/epostalar` | `PlatformNoticesPage` | İlk açılış |
| `/yonetim/faturalar` | `PlatformInvoicesPage` | İlk açılış |
| `/yonetim/guncellemeler` | `PlatformUpdatesPage` | İlk açılış |
| `/yonetim/hesaplar` | `PlatformAccountsPage` | İlk açılış |
| `/yonetim/hesaplar/:id` | `PlatformAccountPage` | İlk açılış |
| `/yonetim/iletisim` | `PlatformChannelsPage` | İlk açılış |
| `/yonetim/indirmeler` | `PlatformDownloadsPage` | İlk açılış |
| `/yonetim/kayit` | `PlatformAuditPage` | İlk açılış |
| `/yonetim/market` | `PlatformMarketPage` | İlk açılış |
| `/yonetim/odemeler` | `PlatformPaymentsPage` | İlk açılış |
| `/yonetim/oneriler` | `PlatformFeedbackPage` | İlk açılış |
| `/yonetim/tanilama` | `PlatformDiagnosticsPage` | İlk açılış |
| `/yonetim/yapay-zeka` | `PlatformAiPage` | İlk açılış |
| `/yonetim/yenilikler` | `PlatformReleaseNotesPage` | İlk açılış |

### Personel (30)

| Örnek yol | Bileşen | Denenen görünüm |
| --- | --- | --- |
| `/m` | `StaffHome` | İlk açılış |
| `/m/acik-vardiyalar` | `OpenShiftsPage` | İlk açılış |
| `/m/anket` | `MySurveyPage` | İlk açılış |
| `/m/belgelerim` | `MyDocumentsPage` | İlk açılış |
| `/m/belgelerim/:id` | `MyDocumentPage` | İlk açılış |
| `/m/denetimler` | `MyInspectionsPage` | İlk açılış |
| `/m/denetimler/:id` | `MyInspectionPage` | İlk açılış |
| `/m/dosyam` | `MyFilePage` | İlk açılış |
| `/m/duyurular` | `MyAnnouncementsPage` | İlk açılış |
| `/m/duyurular/:id` | `MyAnnouncementPage` | İlk açılış |
| `/m/egitim` | `MyTrainingPage` | İlk açılış |
| `/m/egitim/:id` | `MyTrainingCoursePage` | İlk açılış |
| `/m/giris-cikis` | `MyAttendancePage` | İlk açılış |
| `/m/gorevler` | `MyTasksPage` | İlk açılış |
| `/m/haftalik-ozet` | `WeeklySummaryPage` | İlk açılış |
| `/m/hesabim` | `MyAccountPage` | İlk açılış |
| `/m/izin` | `MyLeavePage` | İlk açılış |
| `/m/karnem` | `MyHrScorePage` | İlk açılış |
| `/m/musaitlik` | `MyAvailabilityPage` | İlk açılış |
| `/m/pos-giris` | `ConfirmTerminalPage` | İlk açılış |
| `/m/prim` | `MyBonusPage` | İlk açılış |
| `/m/profil` | `MyProfilePage` | İlk açılış |
| `/m/puanim` | `MyStaffPointsPage` | İlk açılış |
| `/m/puanim/onay/:token` | `MyStaffPurchasePage` | İlk açılış |
| `/m/qr` | `QrScanPage` | Kamera öncesi ekran |
| `/m/sadakat` | `LoyaltyStaffPage` | İlk açılış |
| `/m/sayim` | `MyCountPage` | İlk açılış |
| `/m/vardiya` | `MyShiftsPage` | İlk açılış |
| `/m/vardiya/talep` | `ShiftRequestPage` | İlk açılış |
| `/m/verilerim` | `MyDataPage` | İlk açılış |

### Kasa, giriş ve diğer sayfalar (26)

| Örnek yol | Bileşen | Denenen görünüm |
| --- | --- | --- |
| `/baglan/yapay-zeka` | `OAuthConsentPage` | İlk açılış |
| `/belge-onay-kaydi/:id/:membershipId` | `AckRecordPrintPage` | İlk açılış |
| `/davet` | `AcceptInvitePage` | Davet bağlantısı olmadan |
| `/denetim-raporu/:id` | `InspectionPrintPage` | İlk açılış |
| `/eposta-degistir` | `EmailChangeConfirmPage` | Adres değişikliği bağlantısı olmadan |
| `/eposta-dogrula` | `VerifyEmailPage` | E-posta doğrulama bağlantısı olmadan |
| `/giris` | `LoginPage` | İlk açılış |
| `/goruntule` | `ViewHandoffPage` | Geçersiz görüntüleme bağlantısı |
| `/hesaplar` | `AccountPickerPage` | İlk açılış |
| `/itiraz/:token` | `ItirazAnswerPage` | İlk açılış |
| `/kayit` | `SignupPage` | İlk açılış |
| `/kiosk` | `KioskPage` | İlk açılış |
| `/menu` | `MobileMenu` | Örnek masa menüsü |
| `/menu/:slug` | `SlugMenu` | Örnek şube menüsü |
| `/mutabakat/:token` | `MutabakatAnswerPage` | İlk açılış |
| `/mutfak` | `KdsPage` | Örnek mutfak siparişi |
| `/numarator/:anahtar` | `BoardPage` | Örnek sıra yayını |
| `/sadakat/eposta` | `LoyaltyEmailPage` | Doğrulama bağlantısı olmadan |
| `/sadakat/katil` | `LoyaltyJoinPage` | Örnek katılım formu |
| `/satis` | `PosScreenPage` | PIN ve çalışan listesi |
| `/satis/musteri-ekrani` | `CustomerDisplayPage` | Bekleme görünümü |
| `/sifre-yenile` | `ResetPasswordPage` | Parola sıfırlama bağlantısı olmadan |
| `/sifremi-unuttum` | `ForgotPasswordPage` | İlk açılış |
| `/siparis-takip` | `OrderTrackingPage` | Geçersiz takip bağlantısı |
| `/uye` | `MemberAppPage` | Üyelik bağlantısı olmadan |
| `/vardiya-listesi/yazdir` | `ShiftListPrintPage` | İlk açılış |

## Mobil kontrol listesi (39)

| Sayfa | Bileşen kontrolü |
| --- | --- |
| `/acik-vardiya-onay` | Açıldı |
| `/acik-vardiyalar` | Açıldı |
| `/ana` | Açıldı |
| `/belge` | Açıldı |
| `/belgelerim` | Açıldı |
| `/bildirim-ayarlari` | Açıldı |
| `/bildirimler` | Açıldı |
| `/durum` | Açıldı |
| `/duyuru` | Açıldı |
| `/duyurular` | Açıldı |
| `/duzeltme` | Açıldı |
| `/ekip-gorevleri` | Açıldı |
| `/giris-cikis` | Açıldı |
| `/gorev-ver` | Açıldı |
| `/gorevler` | Açıldı |
| `/haftalik-ozet` | Açıldı |
| `/izin-onay` | Açıldı |
| `/izin` | Açıldı |
| `/kisi` | Açıldı |
| `/musaitlik` | Açıldı |
| `/onaylar` | Açıldı |
| `/personel` | Açıldı |
| `/prim` | Açıldı |
| `/profil` | Açıldı |
| `/qr-okut` | Açıldı |
| `/satis-onay` | Açıldı |
| `/satis-raporu` | Açıldı |
| `/satis` | Açıldı |
| `/sayim` | Açıldı |
| `/telefon` | Açıldı |
| `/vardiya-duzenle` | Açıldı |
| `/vardiya-plani` | Açıldı |
| `/vardiya-talep` | Açıldı |
| `/vardiya-talepleri` | Açıldı |
| `/vardiya` | Açıldı |
| `/yonetici` | Açıldı |
| `/giris` | Açıldı |
| `/hesaplar` | Açıldı |
| `/telefon-dogrula` | Açıldı |
