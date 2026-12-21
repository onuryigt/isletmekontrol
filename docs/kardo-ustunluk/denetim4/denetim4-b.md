# Dördüncü denetim: b
Kapsam: `denetim3-b.md` ile aynı. Haritadaki "Muhasebe Kayıtları" ve "Stok" bölümleri; ayrıca üretim, mal kabul, ürün talepleri, sevkiyat, satın alma, banka, çek, hazine, vergi takvimi, demirbaş, maliyet kapanışı, cari ilişkileri, e-belge, muhasebe aktarımı. 58 satır, numara ve sıra üçüncü denetimle aynı.   Bakılan uç: `f1d94dcb` (dal `kardo/ustunluk`)

- Kardo tarafı: yalnız `00-rea-harita.md` ve `denetim3-b.md`'deki Kardo sütunu. Kardo'ya, tarayıcıya, dış adrese gidilmedi.
- Bizim taraf: `~/Projects/isletmekontrol-wt/ustun` yalnız `git`, `grep`, `ls`, `sed -n` ile okundu. Derleme, test, sunucu yok; raporlardaki test sayıları ekip beyanıdır, doğrulanmadı.
- İpucu raporları: `u-muhasebe.md`, `u-stok.md`, `08-ustunluk-turu.md` (u-muhasebe ve u-stok satırları). Göçler `20270301166000_u_muhasebe` ve `20270301167000_u_stok` dalda var.
- Üçüncü denetimdeki **Biz** satırlarından 15'i yoklandı (A10, B3, B7, B8, B12, B14, B17, B19, C2, C5, C10, D1, D2, D6, D8): kanıtlar duruyor. Öteki Biz satırlarının dosyalarına üstünlük turunda dokunulmadı (`git diff --stat aa4bc641 HEAD`).
- Dosya yolları `apps/` altına görelidir. Panel dili ve satış ekranı satırları bu kapsamda yok.

## Satır satır karşılaştırma

### A. Muhasebe Kayıtları: menü sayfaları

| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| A1 | Adisyonlar (`receipts[e_tab_pdf, e_tab_xml, send_e_tab, sap_excel]`) | Yeni: `POST /sales/receipts/e-adisyon` (`api/src/sales/e-adisyon.ts`, kayıt `api/src/sales/report-network.controller.ts:13`), Fişler sayfasında "e-Adisyon XML" düğmesi (`web/src/pages/panel/ReceiptsPage.tsx:359,445-462`). Satır seçimi yok, sayfadaki kapanmış adisyonları (en çok 200) indirir. İmzasız arşiv kopyası; `send_e_tab` karşılığı yok (entegratör ister) | Eşit | Eşit |
| A2 | Hesaplar (günlük özet) | değişmedi | **Biz** | Biz |
| A3 | Satılan Ürünler | değişmedi | **Biz** | Biz |
| A4 | Ödemeler (Batch No, STAN, BKM ID, geç tahsilat) | Hâlâ yalnız yetki kodu, referans, kart son 4 (`api/src/pos/payment-reports.service.ts:254,301-302`); geç tahsilat yok | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| A5 | Tutar Hatalı Adisyonlar | değişmedi | **Biz** | Biz |
| A6 | Ürün KDV Oranları | İleri tarihli oran: `pendingRateBp/pendingFrom` (`api/src/pos/edocument/fiscal.controller.ts:175`), günü gelince `TaxChangeScheduler` uygular (`api/src/pos/edocument/tax-change.ts:49-61`), bekleyeni geri alma `DELETE …/pending` 409 (`fiscal.controller.ts:195-203`). Ekran: "Oran geçerlilik tarihi", etki önizlemesi, bekleyen çipi ve geri alma (`web/src/pages/panel/pos/PosFiscalPage.tsx:210,241,279-281`) | **Biz** | Eşit |
| A7 | Tedarikçiler / Müşteri İşletmeler | değişmedi | **Biz** | Biz |
| A8 | Faturalar | Önceki eşleme koruması duruyor; yeni: onayda kalem bazında son alış fiyatı sapması `priceDeviations` (`api/src/finance/controls/controls.service.ts:75`), onaysız 409 `PRICE_DEVIATION` (`api/src/finance/invoices.service.ts:1181-1196`), `acknowledgePriceDeviation` (`api/src/finance/ledger.controller.ts:246`), onay penceresi (`web/src/pages/panel/finance/ApproveInvoiceDialog.tsx:20`) | **Biz** | Eşit |
| A9 | Satış / Alış Faturaları | `?tur=` satırları; değişiklik yok | Eşit | Eşit |
| A10 | WEGS Gelen Faturalar | Yoklandı: `GET e-belge/incoming/export` (`api/src/finance/e-belge/einvoice.controller.ts:50`); değişmedi | **Biz** (not: canlı akış sahte sağlayıcıyla) | Biz |
| A11 | Etiketler | değişmedi | **Biz** | Biz |
| A12 | Sabit Maliyetler | değişmedi | **Biz** | Biz |
| A13 | Personel Ödemeleri | Puantajdan tahmini maaşı hak ediş borcu yazma zaten vardı: `api/src/staff-payments/pay-estimates.service.ts`, `web/src/pages/panel/staffPayments/PayEstimatePage.tsx:251,365,406`, rota `web/src/routes.tsx:594`. Üstünlük turunda değişiklik yok | Eşit | Eşit |
| A14 | Fatura Kalemleri | Fiyat geçmişi stok kartı bazında, bütün tedarikçiler (`api/src/finance/ledger-reports.service.ts:214-222`, başka hesabın kartı 404 `:219`); pencerede "Satır adına göre / Stok kartına göre" (`web/src/pages/panel/finance/InvoiceLinesPage.tsx:23-43`) | **Biz** | Eşit |
| A15 | Birim Maliyetler | `costJump` eşiği (`api/src/stock/stock-costs.service.ts:159,190,193,208`), "Yalnız maliyeti sıçrayanlar" süzgeci ve uyarı (`web/src/pages/panel/stock/CostsPage.tsx:222,231-233`) | **Biz** | Eşit |
| A16 | Kasa Kapanışları | değişmedi | **Biz** | Biz |
| A17 | Diğer Ödemeler | değişiklik yok | Eşit | Eşit |
| A18 | Adisyon Raporları | değişiklik yok | Eşit | Eşit |

### B. Muhasebe: menü dışı sayfalar ve uçlar

| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| B1 | ERP hesap planı (`erp_accounts`) | değişiklik yok; gerçek programa yükleme denenmedi | Eşit | Eşit |
| B2 | SAP Excel (`receipts[sap_excel]`) | Yevmiyede `salesBasis: 'TICKET'` (`api/src/accounting/accounting.dto.ts:50`), her kapanmış adisyon ayrı satış fişi (`api/src/accounting/ticket-journal.ts`), SAP dahil bütün düzenlerde; ekranda "Adisyon bazında" seçimi ve çift sayım uyarısı (`web/src/pages/panel/accounting/JournalTab.tsx:77,102,108,121`). Önceki "SAP denetimi" sayfası duruyor. Gerçek SAP'ye yüklenmedi | **Biz** | Eşit |
| B3 | Merkez ofis muhasebesi | Yoklandı: 17 uç `franchise-office.controller.ts`, yevmiyede `FRANCHISE` (`api/src/accounting/journal.ts:185,270`) | **Biz (uç)** | Biz (uç) |
| B4 | Fatura satır eşleşmeleri | `POST line-matches/accept-suggestions` (öneri sunucuda yeniden hesaplanır) ve `archive-unused` (`api/src/finance/e-belge/einvoice.controller.ts:151,157`); ekranda toplu seçim, "Kullanılmıyor" rozeti, arşivleme (`web/src/pages/panel/finance/LineMatchesPage.tsx:256,303,358`) | **Biz** | Eşit |
| B5 | KDV raporu | Beyanname kilidi: `assertVatOpen` 409 `VAT_PERIOD_LOCKED` (`api/src/finance/controls/controls.service.ts:129-137`), fatura kaydı/onay/geri almada çağrılıyor (`api/src/finance/invoices.service.ts:731,1191,1281`), bekleyen faturada 409 `VAT_PENDING_INVOICES` (`controls.service.ts:293`), kilitli dönemi kapsayan maliyet kapanışı geri açılamaz (`api/src/accounting/accounting.service.ts:407`). Sekme `web/src/pages/panel/finance/VatLockTab.tsx`, `VatReportsPage.tsx:403` | **Biz** | Eşit |
| B6 | Paraşüt, WeFact, DIA canlı | `liveDrivers: []` (`api/src/pos/accounting/accounting.service.ts:146`) | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| B7 | Maliyet kapanışı | Yoklandı: `assertStockPeriodsOpen` (`api/src/stock/stock-ledger.ts:26`), geri açma kaydı (`accounting.service.ts:299-300`) | **Biz (uç)** | Biz (uç) |
| B8 | Demirbaşlar | Yoklandı: ayrılan kişide zimmet (`api/src/accounting/fixed-assets.service.ts:28-29`) | **Biz (uç)** | Biz (uç) |
| B9 | Banka | değişmedi | **Biz (uç)** | Biz (uç) |
| B10 | Çekler | değişmedi | **Biz (uç)** | Biz (uç) |
| B11 | Hazine | değişmedi | **Biz (uç)** | Biz (uç) |
| B12 | Vergi takvimi | Yoklandı: `.ics` (`api/src/treasury/treasury.controller.ts:201-202`) | **Biz (uç)** | Biz (uç) |
| B13 | Ödeme planı ve sözü | `runDueReminders` → `FINANCE_DUE_REMINDER` bildirimi (`api/src/finance/controls/controls.service.ts:341,389`), finans zamanlayıcısında (`api/src/finance/finance.scheduler.ts:47`), tekrar önleme tablosu `ledger_due_reminders`; gün ayarı `VatLockTab.tsx` (`ControlSettingsCard`). Yalnız panel bildirimi, cariye gitmez | **Biz** | Eşit |
| B14 | Mutabakat turları | Yoklandı: e-posta uçları ve oturumsuz cevap (`statement-mail.controller.ts:45,51,57` ve `:token`, `:token/pdf`, `:token/answer`) | **Biz (uç)** | Biz (uç) |
| B15 | Fatura itirazı | `POST invoice-disputes/:id/email` ve oturumsuz `:token` / `:token/answer` (`api/src/finance/party-relations/statement-mail.controller.ts:93-140`, `dispute-mail.service.ts`); `/itiraz/:token` sayfası (`web/src/routes.tsx:152,530`, `web/src/pages/public/ItirazAnswerPage.tsx`); "Tedarikçiye gönder" (`web/src/pages/panel/finance/PartyDisputesTab.tsx:242,253,276`). E-posta gerçek sağlayıcıyla denenmedi | **Biz** (not: posta sahte sağlayıcıyla) | Eşit |
| B16 | Cari tahsilat iskontosu | Ekstre sütunu duruyor; yevmiyede iskonto ayrı satır: `SALES_DISCOUNT` 611, `PURCHASE_DISCOUNT` 649 (`api/src/accounting/accounting.ts:34-35`, `api/src/accounting/journal.ts:208-209`) | **Biz** | Eşit |
| B17 | Toplu fatura okuma | Yoklandı: 12 uç `invoice-batch.controller.ts` | **Biz** (not: okuyucu testte sahte) | Biz |
| B18 | e-Belge kuyruğu | İletim yok, değişiklik yok | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| B19 | Satın alma | Yoklandı: `purchasing.controller.ts` 31 uç | **Biz (uç)** | Biz (uç) |
| B20 | Sipariş önerisi | Onaylı/kısmi taleplerin kalanı öneriye girer (`api/src/purchasing/purchasing-insights.service.ts:13,102`), gerekçede talep no (`api/src/purchasing/purchasing.ts:138`), ekranda "Talep bekliyor" (`web/src/pages/panel/purchasing/SuggestionsTab.tsx:50`) | **Biz** | Eşit |
| B21 | Tedarikçi özeti ve karnesi | `checkScoreAlert` iniş anında bir kez `STOCK_SUPPLIER_SCORE_LOW` (`api/src/purchasing/purchasing-score.ts:63,104`, çağrı `purchasing.service.ts`); eşik ayarı (`web/src/pages/panel/purchasing/SettingsTab.tsx:21,42`), "Eşiğin altında" çipi (`SuppliersTab.tsx:38`) | **Biz** | Eşit |

### C. Stok: menü sayfaları

| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| C1 | Depolar | değişiklik yok | Eşit | Eşit |
| C2 | Depo Transferleri | Yoklandı: fark tutanağı ve fark faturası (`api/src/stock/stock-shipping.controller.ts:69,77`) | **Biz** | Biz |
| C3 | Stok Birimleri | değişiklik yok | Eşit | Eşit |
| C4 | Stoklu Ürün Kategorileri | değişiklik yok | Eşit | Eşit |
| C5 | Stoklu Ürünler | Yoklandı: şube matrisi (`api/src/stock/stock-branch-levels.controller.ts:40-45`); ek: kritik hücreden sevk talebi (`stock-branch-levels.service.ts`, `BranchMatrixView.tsx`) | **Biz** | Biz |
| C6 | Stok Girişi | Elle girişte son alıştan sapma: `checkPrices` 409 `PRICE_DEVIATION`, `confirmPriceDeviation` (`api/src/stock/stock-entries.service.ts:86,104-119`); ekranda onay penceresi (`web/src/pages/panel/stock/EntriesPage.tsx:278,298`). Faturadan/siparişten girişte sorulmaz | **Biz** | Eşit |
| C7 | Stok Kartları (sayım) | `needsRecount` (`api/src/stock/stock-counts.service.ts:31,246`), `POST counts/:id/recount` (`api/src/stock/stock2.controller.ts:262`), onayda 409 `RECOUNT_REQUIRED` (`stock-counts.service.ts:533`); ekranda eşik kartı ve "İkinci sayım" penceresi (`web/src/pages/panel/stock/CountsPage.tsx:145,178`) | **Biz** | Eşit |
| C8 | Stok Durumu | değişmedi | **Biz** | Biz |
| C9 | Atık Ürünler | değişmedi | **Biz** | Biz |
| C10 | Parti Geri Çağırmaları | Yoklandı: satışta parti engeli (`api/src/stock/stock-sales.service.ts:30,358`) | **Biz** | Biz |

### D. Stok ve üretim: menü dışı sayfalar

| # | Kardo sayfası | Bizde (kanıt: dosya:satır) | Hüküm | Üçüncü denetimdeki hüküm |
|---|---|---|---|---|
| D1 | Mal kabul ve gelen sevkiyatlar | Yoklandı: fark raporu, fotoğraf (`stock-shipping.controller.ts:58,63,83,89`) | **Biz** | Biz |
| D2 | Ürün talepleri | Yoklandı: `PARTIAL` (`api/src/stock/stock-requests.service.ts:41,364`) | **Biz** | Biz |
| D3 | Gelen geri çağırmalar | `estimateRecallSales` (`api/src/stock/stock-lots.ts:258`), `salesImpact` (`api/src/stock/stock-lots.service.ts:421,452`), `RecallSalesImpactCard` (`web/src/pages/panel/stock/LotsExtras.tsx:449`, `LotsPage.tsx:570`). Tahmindir | **Biz** | Eşit |
| D4 | Reçete sürüm onayı | `costPreview` (`api/src/production/production.ts:332`), `versionCost` ve %10 üstü artışta not zorunlu 400 `COST_NOTE_REQUIRED` (`api/src/production/production-setup.service.ts:221,314,584-586`); ekranda `CostPreview` (`web/src/pages/panel/production/Recipes.tsx:427,505`) | **Biz** | Eşit |
| D5 | Reçete kategorileri | değişiklik yok | Eşit | Eşit |
| D6 | İş emirleri | Yoklandı: 409 `STEPS_OPEN` (`api/src/production/production-orders.service.ts:664`) | **Biz** | Biz |
| D7 | Üretim planı ve hatlar | `rebalanceSuggestions` (`api/src/production/production.ts:373`), `POST plans/:id/items/:itemId/move` (`api/src/production/production.controller.ts:259`), hedef hat doluysa 409 `LINE_FULL` (`production-orders.service.ts:846`); "Kaydırma önerileri" ve tek tıkla taşıma (`web/src/pages/panel/production/Plans.tsx:64-79`) | **Biz** | Eşit |
| D8 | Operasyon rotası | Yoklandı: `workedMinutes`, `stepDiff` (`production.ts:263,299`); olay günlüğüne silme engeli de eklendi (`api/prisma/migrations/20270301167000_u_stok/migration.sql:49-59`) | **Biz (uç)** | Biz (uç) |
| D9 | Parti izi | `canRecall` (`api/src/stock/stock-lots.service.ts:233`), parti penceresinde "Geri çağırma başlat / Geri çağırmayı aç" (`web/src/pages/panel/stock/LotsPage.tsx:209-214`) | **Biz** | Eşit |

## Kardo kalan satırlar

Kodla kapanan "Kardo" satırı yok. Kalan üçü kodla kapanmaz, üçüncü denetimden bu yana değişmedi:

- **A4 Ödemelerde banka POS alanları ve geç tahsilat.** Batch No, STAN, BKM ID, Uniq ID, geç tahsilatı uygula/yok say yok (`api/src/pos/payment-reports.service.ts:301-302` yalnız kart son 4 ve yetki kodu). Kodla kapanmaz: alanları banka ya da ödeme kuruluşu entegrasyonu doldurur. Hazırlık: `PosTicketPayment`'a boş alanlar ve sahte sağlayıcıyla geç tahsilat durumu, ama değer dış hesapsız gelmez.
- **B6 Paraşüt, WeFact, DIA canlı bağlantı.** `liveDrivers: []` (`api/src/pos/accounting/accounting.service.ts:146`). Her program için hesap ve sözleşme gerekir.
- **B18 e-Belge gönderim kuyruğu.** Üretim var, iletim yok. Entegratör hesabı gerekir. A1'deki e-Adisyon XML'i de aynı nedenle yalnız imzasız arşiv kopyası.

## Eşit kalan satırlar

- A1 Adisyonlar: bizde eksik ayrıntı. e-Adisyon XML artık var ama iletim (`send_e_tab`) dış hesap ister ve satır satır seçim yok. "Biz" için en küçük iş: Fişler listesinde satır seçim kutusu ve seçilenleri `POST /sales/receipts/e-adisyon`'a gönderme (`web/src/pages/panel/ReceiptsPage.tsx`). Bu bile `send_e_tab` eksikliğini kapatmaz, o yüzden hüküm Eşit kalır.
- A9 Satış / Alış Faturaları: düz menü ayrımı. "Biz" yapacak anlamlı iş yok.
- A13 Personel Ödemeleri: puantajdan hak ediş zaten vardı. Kardo'nun 8 tür süzgecine karşı bizde 7 kategori var. En küçük iş: kategorileri Kardo'nun 8 türüyle karşılaştırıp eksik türü `api/src/staff-payments/staff-payments.ts`'e eklemek. Ancak haritada türlerin adı yok, bu yüzden doğrulanamaz.
- A17 Diğer Ödemeler: düz liste ekranı. Öneri yok.
- A18 Adisyon Raporları: iki XLSX düğmesi, düz dışa aktarma. Öneri yok.
- B1 ERP hesap planı: Luca/Logo/Mikro için gerçek programdan alınmış örnek dosya olmadan üstünlük gösterilemez. Dosya bulunamazsa kodla kapanmaz.
- C1 Depolar: düz tanım ekranı.
- C3 Stok Birimleri: düz tanım ekranı.
- C4 Stoklu Ürün Kategorileri: düz tanım ekranı.
- D5 Reçete kategorileri: düz tanım ekranı.

## Raporla kod arasındaki tutarsızlıklar

Kodda hiç bulunamayan bir "yapıldı" beyanı yok. Raporlarda iddia edilen her uç, kural ve ekran yukarıdaki satırlarda kodda gösterildi. Yarım kalan ya da istenenden dar tutulan 6 madde var. Ekip bunların hepsini "Yapılmayanlar" bölümünde kendisi yazmış:

1. **A1 "seçili adisyonlar".** `08-ustunluk-turu.md` seçili adisyonları istiyordu. Düğme ise sayfadaki kapanmış adisyonların hepsini indiriyor (`ReceiptsPage.tsx:445-452`, `closed.slice(0, 200)`), satır seçimi yok.
2. **B13 hatırlatma.** Hatırlatma yalnız panel bildirimi olarak cari yetkililerine gidiyor (`controls.service.ts:389`). Borçluya e-posta ya da SMS gitmiyor.
3. **C6 fiyat sapması.** Kontrol yalnız elle stok girişinde çalışıyor (`stock-entries.service.ts:86`). Fatura ya da sipariş teslimiyle gelen girişte sorulmuyor. A8'deki fatura onayı kontrolü bunu kısmen dengeliyor.
4. **D4 maliyet notu.** Bekleyen sürümler kutusundaki "Onayla" düğmesinde not alanı yok. Sunucu 400 `COST_NOTE_REQUIRED` dönüyor (`production-setup.service.ts:586`), not yalnız sürüm penceresinden girilebiliyor.
5. **A13 önerisi zaten karşılanmıştı.** Üçüncü denetimin önerisi (puantajdan taslak borç) kodda zaten vardı (`PayEstimatePage.tsx:251,365`). Bu, ekibin değil üçüncü denetimin hatası.
6. **Test beyanları doğrulanmadı.** `u-stok.md`'ye göre `test/pos-options.e2e-spec.ts` içindeki bir sınama dalda düşüyor. `u-muhasebe.md`'ye göre 906 web testinin biri zaman aşımına uğradı. Bu denetimde test koşulmadı, ikisi de açık.

## Alan özeti

- A. Muhasebe Kayıtları (menü): Biz 12, Eşit 5, Kardo 1 (kodla kapanmaz). Biz önde: fatura onayında fiyat sapması, ileri tarihli KDV ve maliyet sıçraması gibi denetim kuralları Kardo'da yok. Kardo'nun tek üstünlüğü banka POS alanları.
- B. Muhasebe (menü dışı): Biz 18, Eşit 1, Kardo 2 (kodla kapanmaz). Biz açık ara önde: beyanname kilidi, itiraz ve mutabakat bağlantıları, iskonto satırı, merkez ofis ve hazine. Kardo yalnız canlı muhasebe programı ve e-belge iletiminde önde, ikisi de dış hesap ister.
- C. Stok (menü): Biz 7, Eşit 3, Kardo 0. Biz önde: giriş fiyatı sapması, ikinci sayım, şube matrisinden sevk ve parti engeli. Eşit kalanlar düz tanım ekranları.
- D. Stok ve üretim (menü dışı): Biz 8, Eşit 1, Kardo 0. Biz önde: geri çağırmanın satış etkisi, sürüm maliyet farkı, hat kaydırma ve rota/adım izi Kardo'da yok.

## Sayım

Biz 45, Eşit 10, Kardo (kodla kapanır) 0, Kardo (kodla kapanmaz) 3. Toplam 58.

Üçüncü denetime göre değişen satır sayısı: 18. Hepsi Eşit → Biz: A6, A8, A14, A15, B2, B4, B5, B13, B15, B16, B20, B21, C6, C7, D3, D4, D7, D9.

Üçüncü denetim: Biz 27, Eşit 28, Kardo 3 (üçü de kodla kapanmaz).
