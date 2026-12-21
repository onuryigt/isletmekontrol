# Üçüncü denetim: b
Kapsam: `denetim2-b.md` ile aynı. Haritadaki "Muhasebe Kayıtları" ve "Stok" bölümleri; ayrıca üretim, mal kabul, ürün talepleri, sevkiyat, satın alma, banka, çek, hazine, vergi takvimi, demirbaş, maliyet kapanışı, cari ilişkileri, e-belge, muhasebe aktarımı ve bu alanlara düşen ek rotalar. 58 satır, numara ve sıra ikinci denetimle aynı.   Bakılan uç: `aa4bc641` (dal `kardo/ustunluk`)

- Kardo tarafı: yalnız `00-rea-harita.md` (özellikle 370, 374, 376. satırlardaki uç listeleri). Kardo'ya ya da tarayıcıya girilmedi.
- Bizim taraf: `~/Projects/isletmekontrol-wt/ustun` yalnız `git`, `grep`, `ls`, `sed -n` ile okundu. Derleme, test, sunucu yok; test sayıları ekip beyanıdır, burada doğrulanmadı.
- Raporlar (`s-finans`, `s-stok`, `s-uretim`, `k-fatura`, `k-merkez`, `k-cihaz`) yalnız ipucu olarak kullanıldı; her hüküm aşağıdaki kod kanıtına dayanır.
- Dosya yolları `apps/` altına görelidir.
- "Biz (uç)": Kardo özelliği yalnız uç adıyla biliniyor; bizdeki fazlalığın haritadaki eylem listesinde karşılığı yok. Harita eksiksiz olmayabilir; bu hükümler o ölçüde zayıftır.

## Satır satır karşılaştırma

### A. Muhasebe Kayıtları: menü sayfaları

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| A1 | Adisyonlar | Tarih, durum, sadakat adisyonları, ayrıntı; `receipts[e_tab_pdf, e_tab_xml, send_e_tab, sap_excel]` | Fişler sayfası ve sadakat sekmesi (ikinci denetim kanıtı değişmedi). Menü düzeltildi: "Hesaplar" artık günlük hesaba gidiyor (`web/src/pages/panel/PanelLayout.tsx:358`), cari satırı "Cari bakiyeleri" (`:362`). e-Adisyon gönderimi dış hesap ister | Eşit | Eşit |
| A2 | Hesaplar (günlük özet) | Gün, toplam, nakit, KDV, silinen, atık; Excel, PDF | Günlük hesap sekmesi XLSX/PDF/CSV, yöntem sütunları ve payı, açık adisyon uyarısı, hücreden ödemelere iniş (`web/src/pages/panel/pos/PosPaymentReportsPage.tsx`, `api/src/pos/daily-methods-pdf.ts`) | **Biz** | Biz |
| A3 | Satılan Ürünler | 8 sütun, durum süzgeci, ürün değiştir, silinmiş işaretle | Ürün değiştirme önizleme ve stok uzlaştırma, ek süzgeçler ve gruplama (`api/src/pos/payment-reports.service.ts`, `api/src/pos/panel-tickets.controller.ts`) | **Biz** | Biz |
| A4 | Ödemeler | Uniq ID, Batch No, STAN, BKM ID, banka; geç tahsilatı uygula/yok say (`restaurant_transactions[apply_late_capture, dismiss_late_capture, banks]`) | Yalnız yetki kodu, referans, kart son 4 (`api/src/pos/payment-reports.service.ts:301-303`). Banka POS alanları ve geç tahsilat yok | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| A5 | Tutar Hatalı Adisyonlar | Tür süzgeci, tarih | İncelendi/uzlaştırıldı işareti, not, bayat işaret, dışa aktarma (`api/src/pos/panel-tickets.controller.ts`, göç `20270301127000_pos_ticket_reviews`) | **Biz** | Biz |
| A6 | Ürün KDV Oranları | Ad, oran, POS sırası | Katalogda KDV oranı yönetimi (`web/src/pages/panel/pos/PosCatalogPage.tsx`) | Eşit | Eşit |
| A7 | Tedarikçiler / Müşteri İşletmeler | Liste, borç, dışa aktarma, KDV raporu | Cari listesi, KDV raporu, dışa aktarma; IBAN sağlaması, ödeme planı/söz/itiraz sekmeleri (`api/src/finance/parties.service.ts`) | **Biz** | Biz |
| A8 | Faturalar | Onayla, geri çek, şubeye taşı, irsaliye PDF, WEGS, iade, satın alma eşleme | Şubeye taşıma ve PDF (`api/src/finance/ledger.controller.ts:270,278`), eşleme. Açık kapandı: eşleme kaldırılırken 409 `UNMATCH_STOCK_WARNING`, KEEP/RELEASE seçimi ve `purchaseInvoiceStockGuard` (`api/src/purchasing/purchasing.service.ts:1028-1059`); yeniden eşlemede koruma silinir (`:1004`) | Eşit | Eşit (açık işte) |
| A9 | Satış / Alış Faturaları | Ayrı menü satırları | `?tur=` satırları (`PanelLayout.tsx`) | Eşit | Eşit |
| A10 | WEGS Gelen Faturalar | Yenile, durum, eşleme, aktarma, kabul/ret, geri alma | Gelen kutusu, eşleme, kabul/ret, geri alma (`api/src/finance/e-belge/einvoice.service.ts`). Yeni: `GET e-belge/incoming/export` (`api/src/finance/e-belge/einvoice.controller.ts:50`), sayfada "Excel'e aktar" (`web/src/pages/panel/finance/EInvoicePage.tsx:599-610`); ikinci sayfa "Kalemler", "Yanıt son günü" ve "Yanıta kalan gün" sütunları. Canlı çekme sahte sağlayıcıyla; gerçek iletim dış hesap | **Biz** (not: canlı akış sahte sağlayıcıyla) | Eşit |
| A11 | Etiketler | Etiket, yön | Etiket araması, kalem etiketiyle fatura süzme, etiket başına hesap kodu (`api/src/finance/ledger-common.ts`, `web/src/pages/panel/accounting/MapsTab.tsx`) | **Biz** | Biz |
| A12 | Sabit Maliyetler | Tedarikçi, periyot, tutar, sözleşme | Belge eki, takvim; hazine projeksiyonuna giriş (`api/src/treasury/treasury.service.ts`) | **Biz** | Biz |
| A13 | Personel Ödemeleri | Borç/ödeme, 8 tür süzgeci | Hak ediş ve ödeme, 7 kategori (`api/src/staff-payments/staff-payments.ts`) | Eşit | Eşit |
| A14 | Fatura Kalemleri | Tarih, tür, Excel | Kalem listesi, fiyat geçmişi (`api/src/finance/ledger-reports.service.ts`) | Eşit | Eşit |
| A15 | Birim Maliyetler | 7 sütun, "Tümünü Hesapla" | Aynı sütunlar, toplu hesaplama (`web/src/pages/panel/stock/CostsPage.tsx`) | Eşit | Eşit |
| A16 | Kasa Kapanışları | Onay/onay kaldır, gider kalemleri | Onay, yeniden açma, paket servis bölümü, kilitler (`api/src/finance/closings.service.ts`) | **Biz** | Biz |
| A17 | Diğer Ödemeler | Toplamlar, tür süzgeci | Süzgeç, dışa aktarma, dar ekranda kart (`OtherPaymentsPage.tsx`) | Eşit | Eşit |
| A18 | Adisyon Raporları | Günlük Rapor XLSX, Kalem Listesi XLSX | İki düğme (`web/src/pages/panel/sales-reports/SalesReportPage.tsx`) | Eşit | Eşit |

### B. Muhasebe: menü dışı sayfalar ve uçlar

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| B1 | ERP hesap planı (`erp_accounts`) | Hesap planı eşlemesi | Eşleme ve Genel/Luca/Logo/Mikro/SAP düzenleri (`api/src/accounting/accounting.ts:139`). Örnek dosya testi `api/src/accounting/accounting-ornek.spec.ts` (s-finans 5). Gerçek programa yükleme yok, ekranda "Denenmedi" notu (`JournalTab.tsx`) | Eşit | Eşit |
| B2 | SAP Excel (`receipts[sap_excel]`) | Adisyonların SAP biçiminde dışa aktarımı | Yevmiyeye SAP düzeni (`api/src/accounting/accounting.ts:139,158,215-228`), şirket kodu doğrulaması (`web/src/pages/panel/accounting/JournalTab.tsx:76-81`), XLSX'te "SAP denetimi" sayfası (`api/src/accounting/accounting.service.ts:587`). Kardo'nunki adisyon kaynaklı, bizimki fiş (yevmiye) kaynaklı; satışlar yevmiyede `SALES` kaynağıyla yer alır. Gerçek SAP'ye yüklenmedi | Eşit | Kardo |
| B3 | Merkez ofis muhasebesi (`franchises[central_office_accountings]`, `franchise_accounts`) | Şubeler arası muhasebe | `api/src/franchise-office/`: cari hareket ve iptal (`franchise-office.controller.ts:138,144`), şubeler arası mahsup (`:151`), ortak gider dağıtımı önizlemeli (`:157,164`), şube ekstresi (`:128`), ücret faturası (`:170-223`). Yevmiyede `FRANCHISE` kaynağı ve 136/336 hesapları (`api/src/accounting/journal.ts:182,251`, `api/src/franchise-office/franchise-journal.ts`). Sayfa `/panel/finans/merkez-ofis` (`web/src/routes.tsx:612`, menü `PanelLayout.tsx:403`). Fazlalık: ciro payına göre ortak gider dağıtımı, şubenin ekstreyi onay/itirazı | **Biz (uç)** | Kardo |
| B4 | Fatura satır eşleşmeleri | Satır eşleme | `LineMatchesPage.tsx`, menüde | Eşit | Eşit |
| B5 | KDV raporu | KDV raporu | `VatReportsPage.tsx` | Eşit | Eşit |
| B6 | Paraşüt, WeFact, DIA canlı | Yapılandırma ve eşitleme | Ekran ve eşleme var, sürücü yok (`api/src/pos/accounting/accounting.service.ts:146` `liveDrivers: []`) | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| B7 | Maliyet kapanışı (`cost_closes[journal]`) | Kapanış ve yevmiye | Kapalı döneme yazma engeli stok defterinin tek girişinde (`api/src/stock/stock-ledger.ts:26,110`), gerekçeli geri açma, şube kırılımı (`api/src/accounting/period-lock.ts`) | **Biz (uç)** | Biz (uç) |
| B8 | Demirbaşlar (`fixed_assets`) | Demirbaş kaydı | Faturadan açma, amortisman, zimmet, elden çıkarma (`api/src/accounting/fixed-assets.service.ts`). Yeni: kişi seçici (`web/src/pages/panel/accounting/AssigneePicker.tsx`, `AssetsTab.tsx:182`), ayrılan personele zimmet engeli ve "ayrıldı" işareti (`fixed-assets.service.ts:81-82,186`) | **Biz (uç)** | Biz (uç) |
| B9 | Banka (`bank_accounts`, `bank_statement_lines[suggestions, matches, confirm_suggestions]`, `known_ibans`) | Hesap, ekstre, öneri, toplu onay, bilinen IBAN | Hepsi var (`api/src/treasury/bank.service.ts`). Kapananlar: MT940 okuma (`web/src/lib/mt940.ts`, `web/src/lib/bankStatement.ts:93-103`), döviz hesabı ve elle kur (`bank.service.ts:100-109,159`), ekstre satırından gider açma ve geri almada silme (`bank.service.ts:713-721,755`). Fazlalık: içe aktarmayı geri alma, çeke eşleme, satırdan gider | **Biz (uç)** | Eşit |
| B10 | Çekler (`cheques[transitions]`) | Portföy ve durum geçişleri | Alınan/verilen çek ve senet, durum makinesi, vade takvimi (`api/src/treasury/cheques.service.ts`). Yeni: çek görüntüsü eki (`FinanceDocumentOwner` `CHEQUE`, `api/prisma/schema.prisma:3738`; `cheques.service.ts:10` belge altyapısı). Fazlalık: senet, cariye belge, görüntü | **Biz (uç)** | Eşit |
| B11 | Hazine (`treasury`) | Toplu görünüm | Kasa, banka, çek, alacak-borç, 4–26 haftalık projeksiyon; döviz hesapları TL karşılığıyla (`api/src/treasury/treasury.service.ts`) | **Biz (uç)** | Biz (uç) |
| B12 | Vergi takvimi (`tax_calendar_entries[generate]`) | Takvim üretimi | `.ics` (`api/src/treasury/treasury.controller.ts:201-203`), bildirim; dinî bayram tablosu ve kaydırma nedeni (`api/src/treasury/treasury.ts:445,492`). 2028–2030 hesaplı | **Biz (uç)** | Biz (uç) |
| B13 | Ödeme planı ve sözü | Plan ve söz | `api/src/finance/party-relations/`, `PartyPlansTab.tsx`, `PartyPromisesTab.tsx` | Eşit | Eşit |
| B14 | Mutabakat turları (`statement_rounds/letters`) | Tur ve mektup | Donmuş bakiye, PDF. Yeni: tek ve toplu e-posta (`api/src/finance/party-relations/statement-mail.controller.ts:44,50`), PDF eki ayarı (`:56`), oturumsuz cevap bağlantısı (`:84`, `web/src/pages/public/MutabakatAnswerPage.tsx`), sayfada düğmeler (`MutabakatPage.tsx:354,359`). Fazlalık: karşı tarafın bağlantıdan cevabı, açılma takibi, cari başına atlama nedeni. Gerçek posta sağlayıcısıyla denenmedi (sahte) | **Biz (uç)** | Eşit |
| B15 | Fatura itirazı (`invoice_disputes`) | İtiraz | `PartyDisputesTab.tsx`, `InvoiceDetailDialog.tsx` | Eşit | Eşit |
| B16 | Cari tahsilat iskontosu | İndirim oranı ile tahsil | `settlementDiscount`; ekstre ekranında "İskonto" sütunu ve toplamı (`web/src/pages/panel/finance/PartyDetailPage.tsx:230,268,285`) | Eşit | Eşit (açık işte) |
| B17 | Toplu fatura okuma (`invoice_read_batches`, `invoice_ai_extractions[rerun, confirm_matches]`) | Toplu okuma, yeniden okuma, eşleşme onayı | `api/src/finance/e-belge/invoice-batch.controller.ts:95-162` (parti, yeniden okuma `:121`, atlama `:127`, onay `:139`, sıra `:156`, toplu onay `:162`, depo `:133,150`); en çok 20 dosya (`invoice-batch.service.ts:38`); mükerrer tespiti sha256 ve VKN+no (`:81,281`). Sayfa `InvoiceBatchPage.tsx`, rota `routes.tsx:591`, menü `PanelLayout.tsx:394`. Fazlalık: mükerrer uyarısı, toplam–kalem farkı, XML kredisiz, onayda taslak fatura. Fotoğraf/PDF okuma testte sahte okuyucuyla | **Biz** (not: okuyucu testte sahte) | Kardo |
| B18 | e-Belge kuyruğu (`e_documents[queue]`, `e_document_submissions[refresh, retry]`) | Gönderim kuyruğu | Belge üretimi var; gönderim entegratör hesabı ister | **Kardo (kodla kapanmaz)** | Kardo (kodla kapanmaz) |
| B19 | Satın alma | Talep, sipariş, teslim, eşleme | 30+ uç (`api/src/purchasing/purchasing.controller.ts:50-206`), dört göz, gerekçeli teslim geri alma (`:159`), PDF ve e-posta metni (`:144,149`); "Teslim alınacaklar" sekmesi (`purchasing.test.tsx:121`) | **Biz (uç)** | Biz (uç) |
| B20 | Sipariş önerisi | Kural, gerekçe, sapma, teslim takvimi | Öneri, gerekçe, sapma, öneriden sipariş (`purchasing.controller.ts:181,186`). Kardo'da da gerekçe ve sapma var | Eşit | Eşit |
| B21 | Tedarikçi özeti ve karnesi | Özet ve karne | `purchasing.controller.ts:196-206` | Eşit | Eşit |

### C. Stok: menü sayfaları

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| C1 | Depolar | Ad | Stok tanımları (`web/src/pages/panel/stock/SettingsPage.tsx`) | Eşit | Eşit |
| C2 | Depo Transferleri | Yön, gruplama, belgeler, faturalandır | Satır satır teslim farkı, partili transfer; yeni: fark faturası taslağı (`api/src/stock/stock-shipping.controller.ts:77`, `api/src/stock/stock-difference-invoice.service.ts:48`), iade tutanağı PDF (`stock-shipping.controller.ts:69`), web düğmeleri (`web/src/pages/panel/stock/TransfersPage.tsx:346,495,500`) | **Biz** | Biz |
| C3 | Stok Birimleri | Ad, oran, varsayılan | Tanımlarda birim ve dönüşüm | Eşit | Eşit |
| C4 | Stoklu Ürün Kategorileri | Kategori | Tanımlarda kategori | Eşit | Eşit |
| C5 | Stoklu Ürünler | Ayrıntı, şube kritik seviyeleri, maliyet | Şubeye özel asgari/azami seviye, zaman grafiği (`api/src/stock/stock-branch-levels.controller.ts`, `ProductTimelineChart.tsx`); dış API'de şubenin etkin eşiği (`api/src/api-access/v1.service.ts:394`) | **Biz** | Biz |
| C6 | Stok Girişi | Ürün, marka, miktar, depo, tedarikçi | Aynı alanlar, parti ve son kullanma | Eşit | Eşit |
| C7 | Stok Kartları (sayım) | Doldurulan/toplam, kontrol, barkod | Barkodla sayım, kontrol, onay (`CountsPage.tsx`) | Eşit | Eşit |
| C8 | Stok Durumu | Düzenleme modu, `franchise_matrix`, `franchise_critical` | Toplu düzeltme; açık kapandı: alış birimiyle giriş (`web/src/pages/panel/stock/BulkAdjust.tsx:79`, `LevelsPage.tsx:61-79`). Kritik listede azamiye tamamlama ve tahmini tutar | **Biz** | Biz |
| C9 | Atık Ürünler | Toplu ekle, gruplama | Çok satırlı giriş, zayide parti seçimi (`api/src/stock/stock-wastes.service.ts`) | **Biz** | Biz |
| C10 | Parti Geri Çağırmaları | Karantina, belge, sayım, iz | Hepsi; parti engeli satış ekranında. Kapananlar: seçenek reçetesi engeli (`api/src/stock/stock-lot-blocks.ts:152,181-213`), stok girişinden eşitleme (`stock-entries.service.ts:62`), satış düşümünden eşitleme (`stock-sales.service.ts:358,412`), son kullanma zamanlayıcısı (`stock-lot-expiry.scheduler.ts`, `stock-lot-blocks.ts:48`) | **Biz** | Biz |

### D. Stok ve üretim: menü dışı sayfalar

| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |
|---|---|---|---|---|---|
| D1 | Mal kabul ve gelen sevkiyatlar (`goods_receipts`, `incoming_shipments[receive]`, `shipment_differences[photo]`) | Teslim alma, fark fotoğrafı | Siparişe karşı teslim (`purchasing.controller.ts:154`), satır satır fark ve fotoğraf (`stock-shipping.controller.ts:83-100`), fark raporu ve dışa aktarma (`:58,63`). Yeni: iade tutanağı PDF (`:69`) ve fark faturası taslağı (`:77`) | **Biz** | Biz |
| D2 | Ürün talepleri (`product_requests[approve, revert, merge, pending_demands, export]`) | Talep, onay, geri alma, birleştirme, bekleyenler, dışa aktarma | Hepsi (`stock-shipping.controller.ts:108-183`). Kapananlar: kısmi sevk `PARTIAL` (`api/src/stock/stock-requests.service.ts:41,414`), onay/ret/sevk bildirimi (`:272,420`), bekleyen talepten satın alma siparişi (`purchasing.controller.ts:191`, `web/src/pages/panel/stock/ProductRequestsPage.tsx:1096`). Fazlalık: satır satır kısmi sevk ve sevk kaydı, talepten tedarikçi başına sipariş | **Biz** | Eşit |
| D3 | Gelen geri çağırmalar (`incoming_recalls[count, confirm]`) | Sayım ve onay | C10'daki sayım ve onay (`stock-lots.service.ts`) | Eşit | Eşit |
| D4 | Üretim reçeteleri ve sürüm onayı (`recipe_versions[approve, reject]`) | Sürüm onayı/reddi | Sürüm önerisi, dört göz; rota da sürümle değişir, sürüm farkı (`api/src/production/production.ts:299` `stepDiff`) | Eşit | Eşit |
| D5 | Reçete kategorileri | Kategori | `Setup.tsx`, `production-setup.service.ts` | Eşit | Eşit |
| D6 | İş emirleri | start/record/stop/complete/reverse/cancel | Aynı eylemler; parti izlenebilirliği; yeni: adım adım ilerletme, açık adım varken 409 `STEPS_OPEN` (`api/src/production/production-orders.service.ts:663`), başka şubeye üretim | **Biz** | Biz |
| D7 | Üretim planı ve hatlar (`production_plans[capacity, materials, lock]`) | Kapasite, malzeme, kilit | Aynısı; kapasite artık adımlardan kendi hattına (`api/src/production/production.ts:83` `loadOf`) | Eşit | Eşit |
| D8 | Operasyon rotası (`manufacturing[routings]`) | Adım bazlı rota | `PUT recipes/:id/steps` (`api/src/production/*.controller.ts:97`), `StepsEditor` (`web/src/pages/panel/production/parts.tsx:217`, `Recipes.tsx:348,595`), plan–gerçek süre ve duraklama düşümü (`production.ts:263` `workedMinutes`), olay günlüğüne UPDATE engeli (göç `20270301142000_production_routing`). Fazlalık: hazırlık süresi ayrı, gerekçeli adım atlama, plan/gerçek farkı | **Biz (uç)** | Kardo (işte) |
| D9 | Parti izi (`stock_lots[trace]`) | İzlenebilirlik | Parti ayrıntısında hareket izi (`stock-lots.service.ts`) | Eşit | Eşit |

## Kardo kalan satırlar

Kodla kapanan "Kardo" satırı kalmadı. Kalanların üçü de kodla kapanmaz:

- **A4 Ödemelerde banka POS alanları ve geç tahsilat.** Batch No, STAN, BKM ID, Uniq ID ve geç tahsilatı uygula/yok say akışı yok. Kodla kapanmaz: alanların dolması banka ya da ödeme kuruluşu entegrasyonu ister. Hazırlık işi olarak kodla yapılabilecek kısım: `PosTicketPayment`'a boş alanlar ve sahte sağlayıcıyla geç tahsilat durumu (`api/src/pos/payment-reports.service.ts`), ama değer yine dış hesapsız gelmez.
- **B6 Paraşüt, WeFact, DIA canlı bağlantı.** `liveDrivers: []` (`api/src/pos/accounting/accounting.service.ts:146`). Kodla kapanmaz: her program için hesap ve sözleşme gerekir.
- **B18 e-Belge gönderim kuyruğu, yenileme, yeniden deneme.** Belge üretimi var, iletim yok. Kodla kapanmaz: entegratör hesabı gerekir. Kuyruk ve yeniden deneme mantığı sahte entegratörle kodda kurulabilir (`api/src/finance/e-belge/`), ama gerçek iletim yine dış hesaba bağlı.

## Eşit kalan satırlar

- A1 Adisyonlar: adisyon listesinden seçili adisyonları e-Adisyon XML'i olarak toplu indirme (iletim olmadan arşiv için).
- A6 Ürün KDV Oranları: oran değişikliğinde geçerlilik tarihi ve değişiklikten etkilenecek açık adisyon/ürün sayısının önizlemesi.
- A8 Faturalar: faturada kalem bazında alış fiyatı sapması uyarısı (son alış fiyatına göre yüzde eşiği) ve onay ekranında gösterimi.
- A9 Satış / Alış Faturaları: öneri yok.
- A13 Personel Ödemeleri: hak edişi vardiya/mesai kaydından önerme (puantajdan taslak borç).
- A14 Fatura Kalemleri: kalem fiyat geçmişinde tedarikçiler arası aynı stok kartı karşılaştırması.
- A15 Birim Maliyetler: maliyeti önceki hesaplamaya göre eşiği aşan ürünleri işaretleme.
- A17 Diğer Ödemeler: öneri yok.
- A18 Adisyon Raporları: öneri yok.
- B1 ERP hesap planı: Luca/Logo/Mikro düzenleri için gerçek programdan alınmış bir örnek dosyayla karşılaştırma testi (dosya bulunursa; değilse kodla kapanmaz).
- B2 SAP Excel: adisyon düzeyinde (fiş başına değil, adisyon başına) SAP satış dökümü seçeneği; Kardo'nun `receipts[sap_excel]` biçimine doğrudan karşılık olur, mevcut "SAP denetimi" sayfasıyla birlikte Biz yapar.
- B4 Fatura satır eşleşmeleri: eşleşmemiş kalemlerde stok kartı önerisinin toplu kabulü.
- B5 KDV raporu: KDV raporunu beyanname dönemine göre (aylık/3 aylık) kilitleme ve dönem kapanışına bağlama.
- B13 Ödeme planı ve sözü: vadesi gelen taksit ya da sözde kişiye hatırlatma bildirimi.
- B15 Fatura itirazı: itirazdan tedarikçiye mevcut posta altyapısıyla bildirim ve cevap bağlantısı (mutabakattaki yolun aynısı).
- B16 Cari tahsilat iskontosu: iskonto gider hesabının yevmiyede ayrı satır olarak ayrıştırılması (kodda yoksa) ya da iskonto oranı süzgeci; öneri zayıf.
- B20 Sipariş önerisi: öneriyi bekleyen ürün taleplerinin kalan miktarıyla birleştirme.
- B21 Tedarikçi karnesi: karne puanı eşiğin altına düşünce bildirim.
- C1 Depolar: öneri yok.
- C3 Stok Birimleri: öneri yok.
- C4 Stoklu Ürün Kategorileri: öneri yok.
- C6 Stok Girişi: girişte son alış fiyatından sapma uyarısı.
- C7 Stok Kartları (sayım): sayım farkının tutar eşiğini aşan satırlarında ikinci sayım zorunluluğu.
- D3 Gelen geri çağırmalar: gelen geri çağırmanın etkilediği satılmış porsiyon tahmini (parti izinden).
- D4 Reçete sürüm onayı: sürüm onayında maliyet farkı önizlemesi (eski/yeni reçete birim maliyeti).
- D5 Reçete kategorileri: öneri yok.
- D7 Üretim planı ve hatlar: hat kapasitesi aşımında adımları başka hatta kaydırma önerisi.
- D9 Parti izi: parti izinden geri çağırma belgesine tek tıkla geçiş (varsa öneri yok).

## Raporla kod arasındaki tutarsızlıklar

1. **`k-fatura.md` madde 3 (SAP): "Kardo'da olmayan fazlalık" çerçevesi eksik.** Haritada Kardo'nun SAP'si `receipts[sap_excel]`, yani adisyon kaynaklı. Bizdeki SAP düzeni yevmiye fişi kaynaklı (`api/src/accounting/accounting.ts:215-228`). Kod var ve çalışıyor görünüyor, ama Kardo'nun dökümüyle birebir aynı şey değil. Bu yüzden B2 "Biz" değil "Eşit".
2. **`k-fatura.md`, `k-merkez.md`, `s-finans.md`: e-posta ve okuyucu akışları yalnız sahte sağlayıcıyla.** Ekipler bunu açıkça yazıyor; kodda `MemoryMailSender` ve `INVOICE_READER_DRIVER=fake` yolları var. Uyumsuzluk değil, ama B14 ve B17'deki "Biz" bu nota bağlı.
3. **`s-uretim.md`: olay günlüğü "değiştirilemez".** Göçte yalnız `BEFORE UPDATE` tetikleyicisi var (1 eşleşme). Silme engellenmedi; ekip bunu yazıyor. "Değiştirilemez" demek, silinemez anlamına gelmiyor.
4. **`s-stok.md` madde 9: "teslim farkından iade belgesi (kısmen)".** İkinci geçişte fark faturası taslağı da eklendi (`stock-difference-invoice.service.ts`), ama taslak kendiliğinden onaylanmaz ve fazla gelen kalem faturaya girmez. Rapordaki sınır doğru.
5. Kodda bulunamayan "yapıldı" beyanı bu kapsamda çıkmadı. Kontrol edilen beyanlar: SAP düzeni, toplu okuma uçları, gelen kutusu dışa aktarma, mutabakat e-postası ve cevap sayfası, "Hesaplar" menü düzeltmesi, merkez ofis uçları ve yevmiye, MT940, döviz hesabı, satırdan gider, çek görüntüsü, bayram tablosu, iskonto sütunu, seçenek engeli, satış ve girişten parti eşitlemesi, son kullanma zamanlayıcısı, eşleme kaldırma koruması, kısmi sevk ve bildirim, talepten sipariş, alış birimiyle toplu düzeltme, fark tutanağı ve fark faturası, rota uçları ve `STEPS_OPEN`, zimmet kişi seçici. Test geçtiği beyanları doğrulanmadı (test koşulmadı).

## Sayım
Biz 27, Eşit 28, Kardo (kodla kapanır) 0, Kardo (kodla kapanmaz) 3. Toplam 58.

İkinci denetime göre değişen satır sayısı: 9.
- Kardo → Biz: B3, B17, D8
- Kardo → Eşit: B2
- Eşit → Biz: A10, B9, B10, B14, D2

İkinci denetim: Biz 19, Eşit 32, Kardo 7 (3'ü kodla kapanmaz).
