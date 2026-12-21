# İkinci denetim b: Muhasebe Kayıtları ve Stok

Kapsam `denetim-b.md` ile aynı. Haritadaki "Muhasebe Kayıtları" (20 sayfa) ve "Stok" (10 sayfa) bölümleri. Bunlara ek olarak menü dışı rotalardan ve sunucu uçlarından bu alanlara düşenler: üretim, mal kabul, ürün talepleri, sevkiyat, satın alma, banka, çek, hazine, vergi takvimi, demirbaş, maliyet kapanışı, cari ilişkileri, e-belge ve muhasebe aktarımı.

- Kardo tarafı: yalnız `00-rea-harita.md`. Kardo'ya ya da herhangi bir tarayıcıya girilmedi.
- Bizim taraf: `origin/kardo/ustunluk` ucu `24ceb4bc`. Kod `~/Projects/isletmekontrol-wt/ustun` kopyasından okundu. Bu kopyanın ucu aynı commit; içinde yalnız `git`, `grep`, `sed -n` ve `ls` çalıştırıldı. Derleme ya da test koşulmadı. Bu yüzden test sayıları ekip raporlarındaki beyandır.
- Bu uçta son tur ekiplerinin (`s-*`) işi henüz yok. `04-son-tur.md`'de onlara verilen işler aşağıda **(işte)** diye işaretlendi ve açık sayılmadı.
- Dosya yolları `apps/` altına görelidir.

**Hüküm kuralı.** Bizde de varsa hüküm "Eşit"tir. "Biz" için Kardo'da olmayan somut bir fazlalık gerekir. Kardo'nun bir özelliği yalnız uç adıyla biliniyorsa (ör. `treasury`, `fixed_assets`), "Biz" hükmü yalnız şu durumda verildi: bizdeki eylemin haritadaki eylem listesinde (`[...]`) karşılığı yok. Bu hükümler "Biz (uç)" diye işaretlidir. Haritadaki uç listesi eksiksiz olmayabilir; bu hükümler o ölçüde zayıftır.

## A. Muhasebe Kayıtları: menü sayfaları

| # | Kardo sayfası | Kardo'da ne var (harita) | Bizde ne var (kanıt) | Hüküm |
|---|---|---|---|---|
| A1 | Adisyonlar | Tarih, durum, "Loyalty adisyonları", sütunlar, ayrıntı; uçlarda e-Adisyon PDF/XML/gönder, SAP Excel | "Satış ve kasa › Fişler" sayfası (`t-kabuk2.md:15`). Sadakat adisyonları sekmesi var (`web/src/lib/posPayments.ts:572`). e-Adisyon gönderimi dış hesap ister; SAP için bkz. B2 | Eşit |
| A2 | Hesaplar (günlük özet) | Gün, Toplam, Nakit, KDV, KDV Hariç, Silinen, Atık; Excel + PDF | Günlük hesap sekmesi: XLSX ve PDF (`web/src/pages/panel/pos/PosPaymentReportsPage.tsx:478-479`, `api/src/pos/daily-methods-pdf.ts`), CSV. Fazlası: yöntem sütunları ve yöntem payı tablosu, açık adisyon uyarısı, hücreden o günün ödemelerine iniş | **Biz** |
| A3 | Satılan Ürünler | 8 sütun, ürün durumu süzgeci, ürün değiştir, silinmiş işaretle | Satılan ürünler sekmesi (`api/src/pos/payment-reports.service.ts:53`). Ürünü değiştirme: önizleme, ödeme etkisi, stok uzlaştırma (`api/src/pos/panel-tickets.controller.ts:167`). Fazlası: kategori, personel, kaldıran, iptal, atık, indirimli süzgeçleri ve gruplama (`PosPaymentReportsPage.tsx:431`) | **Biz** |
| A4 | Ödemeler | Uniq ID, Batch No, STAN, BKM ID, Banka; geç tahsilatı uygula/yok say | Yetki kodu, referans, kart son 4 (`api/src/pos/payment-reports.service.ts:273-275`). Banka POS alanları ve geç tahsilat yok | **Kardo** (kodla kapanmaz) |
| A5 | Tutar Hatalı Adisyonlar | Tür süzgeci, tarih | İncelendi ve uzlaştırıldı işareti, not, bayat işaret tespiti, süzgeç ve dışa aktarma (`20270301127000_pos_ticket_reviews`, `panel-tickets.controller.ts:86`) | **Biz** |
| A6 | Ürün KDV Oranları | Ad, Vergi Oranı, POS Sırası | Katalogda KDV oranı yönetimi (`web/src/pages/panel/pos/PosCatalogPage.tsx`) | Eşit |
| A7 | Tedarikçiler / Müşteri İşletmeler | Ad, Telefon, Yetkili, Şehir, Vergi No, Borç; dışa aktarma, KDV raporu | Cari listesi, sıralama, KDV raporu, dışa aktarma (`PartiesPage.tsx:27,42-43`), dar ekranda kart (`PartiesPage.tsx:365`). Fazlası: IBAN sağlaması (`api/src/finance/parties.service.ts:233`), ödeme planı, ödeme sözü ve itiraz sekmeleri (B13, B15) | **Biz** |
| A8 | Faturalar | Tümü, Onaysız ve Onaylı sekmeleri; onayla, geri çek, şubeye taşı, irsaliye PDF, WEGS, iade, satın alma eşleme | Şubeye taşıma (`api/src/finance/ledger.controller.ts:270`), fatura ve irsaliye PDF'i (`:278`), satın alma eşlemesi (`api/src/purchasing/purchasing.controller.ts:162-167`), itiraz paneli. Eşleme kaldırılınca mükerrer stok girişi açığı var **(işte: s-stok 5)** | Eşit |
| A9 | Satış Faturaları / Alış Faturaları | Ayrı menü satırları | Menü satırları ve `?tur=` (`web/src/pages/panel/PanelLayout.tsx:378-379`) | Eşit |
| A10 | WEGS Gelen Faturalar | Yenile, durum, tedarikçi; satır eşleme, içe aktarma, kabul/ret, geri alma | Gelen kutusu, XML, eşleme, aktarma; kabul ve ret (`api/src/finance/e-belge/einvoice.service.ts:870`), geri alma. Canlı çekme yok (dış). Gelen kutusunda Excel dışa aktarma yok (`t-cari2.md`) | Eşit |
| A11 | Etiketler | Etiket, Yön | Etiket araması ve yön süzgeci (`LedgerTagsPage.tsx`). Fazlası: kalem etiketiyle fatura süzme (`api/src/finance/ledger-common.ts:117`), etiket başına muhasebe hesap kodu (`web/src/pages/panel/accounting/MapsTab.tsx`) | **Biz** |
| A12 | Sabit Maliyetler | Tedarikçi, Açıklama, Periyot, Tutar; sözleşme dosyası | Belge eki ve takvim (`RecurringCostsPage.tsx`, `RecurringCostDetailPage.tsx`). Fazlası: beklenen ödemeler hazine projeksiyonuna girer (`api/src/treasury/treasury.service.ts`) | **Biz** |
| A13 | Personel Ödemeleri | Borç ve ödeme ekleme, personel ve 8 tür süzgeci | Hak ediş ve ödeme, 7 kategori (`api/src/staff-payments/staff-payments.ts:13,17`) | Eşit |
| A14 | Fatura Kalemleri | Tarih, tür, Excel | Kalem listesi, fiyat geçmişi (`api/src/finance/ledger-reports.service.ts:42`). Kardo'da da `supplier_items[prices]` var | Eşit |
| A15 | Birim Maliyetler | 7 sütun, "Tümünü Hesapla" | Aynı sütunlar ve toplu hesaplama (`web/src/pages/panel/stock/CostsPage.tsx:81,181`) | Eşit |
| A16 | Kasa Kapanışları | 8 sütun, onayla ve onayı kaldır, gider kalemleri | Onay ve yeniden açma (`api/src/finance/closings.service.ts`). Fazlası: paket servis bölümü (`ClosingFormDialog.tsx:436-438`); kapanış, adisyon düzeltmeyi ve paket ödeme atamasını kilitler | **Biz** |
| A17 | Diğer Ödemeler | Genel toplam, Nakit, Kredi kartı; tür süzgeci | Süzgeç, dışa aktarma, dar ekranda kart (`OtherPaymentsPage.tsx:251`) | Eşit |
| A18 | Adisyon Raporları | Günlük özet; "Günlük Rapor (XLSX)", "Kalem Listesi (XLSX)" | İki düğme (`web/src/pages/panel/sales-reports/SalesReportPage.tsx:792-793`) | Eşit |

## B. Muhasebe: menü dışı sayfalar ve uçlar

| # | Kardo özelliği | Kardo'da ne var | Bizde ne var (kanıt) | Hüküm |
|---|---|---|---|---|
| B1 | ERP hesap planı (`/accounting/erp-accounts`, `erp_accounts`) | Hesap planı eşlemesi | Temel hesaplar, ödeme yöntemleri, KDV oranları, gider kategorileri ve etiketler için eşleme. Yevmiye dosyası Genel, Luca, Logo ve Mikro düzeninde (`api/src/accounting/accounting.ts`, `journal.ts`, `MapsTab.tsx`, `JournalTab.tsx`). Düzenler gerçek programla denenmedi **(işte: s-finans 5)** | Eşit |
| B2 | SAP Excel (`receipts[sap_excel]`) | SAP biçiminde dışa aktarma | Yok. `api/src/accounting` altında SAP biçimi yok; ekip "Genel düzen sütun eşlemesiyle uyar" diyor (`t-kapanis.md`) | **Kardo** |
| B3 | Merkez ofis muhasebesi (`/accounting/central-office`, `franchises[central_office_accountings]`, `franchise_accounts`) | Şubeler arası muhasebe ve mahsup | Yok. `api/src/accounting` altında "central", "mahsup" ya da "merkez ofis" araması boş. Ekip de yapmadığını yazıyor | **Kardo** |
| B4 | Fatura satır eşleşmeleri (`/accounting/invoice-line-matches`) | Satır eşleme | `LineMatchesPage.tsx`, menüde (`PanelLayout.tsx:385`) | Eşit |
| B5 | KDV raporu (göreli `vat-report`) | KDV raporu | `VatReportsPage.tsx` | Eşit |
| B6 | Paraşüt, WeFact, DIA canlı bağlantıları | Yapılandırma ve eşitleme | Muhasebe aktarımı ekranı ve eşleme var, ama canlı sürücü yok (`api/src/pos/accounting/accounting.service.ts:146` `liveDrivers: []`) | **Kardo** (kodla kapanmaz) |
| B7 | Maliyet kapanışı (`cost_closes[journal]`) | Kapanış ve yevmiye | Ay kapanışı, donmuş anlık görüntü, kapalı döneme yazma engeli. Engel stok defterinin tek giriş noktasında (`api/src/stock/stock-ledger.ts:26,110`). Fazlası: gerekçeli geri açma, geç hareket uyarısı, şube kırılımı, Excel (`api/src/accounting/period-lock.ts`, `PeriodsTab.tsx`) | **Biz (uç)** |
| B8 | Demirbaşlar (`fixed_assets`) | Demirbaş kaydı | Kart, faturadan açma (`api/src/accounting/fixed-assets.service.ts:20`), iki yöntemle amortisman, zimmet geçmişi, elden çıkarma, yevmiyeye bağlantı. Zimmet kişisi serbest metin | **Biz (uç)** |
| B9 | Banka (`bank_accounts`, `bank_statement_lines[suggestions, matches, confirm_suggestions]`, `known_ibans`) | Hesap, ekstre, öneri, toplu onay, bilinen IBAN | Hepsi var (`api/src/treasury/bank.service.ts`, `BankAccountsPage.tsx`, `BankImportWizard.tsx`). Fazlası: içe aktarmayı geri alma, çeke eşleme. Eksikleri: MT940 ve döviz hesabı **(işte: s-finans 3)**. Ekstre satırından yeni gider açılamıyor | Eşit |
| B10 | Çekler (`cheques[transitions]`) | Portföy ve durum geçişleri | Alınan ve verilen çek ile senet, durum makinesi, cariye belge, vade takvimi (`api/src/treasury/cheques.service.ts`, `ChequesPage.tsx`). Çek görüntüsü yok **(işte: s-finans 3)** | Eşit |
| B11 | Hazine (`treasury`) | Toplu görünüm | Kasa, banka, çek ve açık alacak-borç toplamı. 4–26 haftalık projeksiyon; sabit maliyet ve vergi kalemleri dahil, eksiye düşen hafta uyarılı (`api/src/treasury/treasury.service.ts`, `TreasuryPage.tsx`) | **Biz (uç)** |
| B12 | Vergi takvimi (`tax_calendar_entries[generate]`) | Takvim üretimi | Üretim ve tatile göre kaydırma. Fazlası: `.ics` dışa aktarma (`api/src/treasury/treasury.controller.ts:194`) ve 3 ile 1 gün kala bildirim (`treasury.parts.ts`). Dinî bayramlar elle **(işte: s-finans 3)** | **Biz (uç)** |
| B13 | Ödeme planı ve ödeme sözü (`payment_plans`, `payment_promises`) | Plan ve söz | Taksit planı ve söz, durumları tahsilattan hesaplanır (`api/src/finance/party-relations/`, `PartyPlansTab.tsx`, `PartyPromisesTab.tsx`) | Eşit |
| B14 | Mutabakat turları (`statement_rounds/letters`) | Tur ve mektup | Donmuş bakiye, PDF mektup (`party-relations/letter-pdf.ts`), cevap takibi, menüde (`PanelLayout.tsx:382`). E-postayla gönderim yok | Eşit |
| B15 | Fatura itirazı (`invoice_disputes`) | İtiraz | Fatura başına tek açık itiraz, panel (`PartyDisputesTab.tsx`, `InvoiceDetailDialog.tsx`) | Eşit |
| B16 | Cari tahsilat iskontosu (ilk denetim 19) | İndirim oranı ile tahsil edilecek tutar | `settlementDiscount`, iskonto gideri, CSV ve XLSX sütunu (`web/src/pages/panel/finance/settlementDiscount.ts`). Ekstre ekranında sütun yok **(işte: s-finans 2)** | Eşit |
| B17 | Toplu fatura okuma (`invoice_read_batches`, `invoice_ai_extractions[rerun, confirm_matches]`) | Toplu okuma, yeniden okuma, eşleşme onayı | Tek belge okuma var (ilk denetim: `api/src/ai/ai-ledger.ts:22`). Toplu okuma, yeniden okuma ve parti kuyruğu yok. s-ai işi yalnız sohbetten tek belge | **Kardo** |
| B18 | e-Belge kuyruğu (`e_documents[queue]`, `e_document_submissions[refresh, retry]`) | Gönderim kuyruğu, yenileme, yeniden deneme | Belge üretimi var. Gönderim için entegratör hesabı gerekir. Yalnız e-fatura yanıtında yeniden iletme var | **Kardo** (kodla kapanmaz) |
| B19 | Satın alma (`purchase_requests`, `purchase_orders[from_requests, match_candidates, receipts]`) | Talep, sipariş, teslim, eşleme | 30 uç (`api/src/purchasing/purchasing.controller.ts:48-199`), menüde (`PanelLayout.tsx:409`). Fazlası: talepte ve onay sınırında dört göz (`purchasing.service.ts:750`), teslimi gerekçeyle geri alma (`purchasing.controller.ts:157`), sipariş PDF'i ve e-posta metni | **Biz (uç)** |
| B20 | Sipariş önerisi (`order_rules`, `order_suggestions[why, deviations]`, `delivery_schedules`) | Kural, gerekçe, sapma, teslim takvimi | Öneri, adım adım gerekçe, sapma, teslim takvimi, öneriden sipariş (`purchasing.controller.ts:179-184`). Kardo'da da gerekçe ve sapma var | Eşit |
| B21 | Tedarikçi özeti ve karnesi (`purchasing[summary, scorecard]`) | Özet ve karne | Özet, karne, dışa aktarma (`purchasing.controller.ts:189-199`) | Eşit |

## C. Stok: menü sayfaları

| # | Kardo sayfası | Kardo'da ne var | Bizde ne var (kanıt) | Hüküm |
|---|---|---|---|---|
| C1 | Depolar | Ad | Stok tanımları (`web/src/pages/panel/stock/SettingsPage.tsx`) | Eşit |
| C2 | Depo Transferleri | Yön, tarih, gruplama, kaynak ve hedef, belgeler, "Faturalandır" | Yolda, teslim al ve iptal; otomatik irsaliye ve fatura; gruplama; barkod (`TransfersPage.tsx`). Fazlası: satır satır teslim farkı ve stok etkisi (`api/src/stock/stock-shipping.controller.ts:53-70`), transferde parti taşıma (`stock-transfers.service.ts:222`), iptalde iki tarafın sıfırlanması | **Biz** |
| C3 | Stok Birimleri | Ad, kısaltma, tür, oran, varsayılan | Tanımlarda birim ve dönüşüm | Eşit |
| C4 | Stoklu Ürün Kategorileri | Kategori | Tanımlarda kategori | Eşit |
| C5 | Stoklu Ürünler | Arama, içe ve dışa aktarma; ayrıntıda `ledger`, `stock-movements`, `stock-usages`; şube kritik seviyeleri; maliyet | İçe ve dışa aktarma, hareketler, maliyet sekmesi, şubeye özel seviyeler (`api/src/stock/stock-branch-levels.controller.ts:28-34`, `BranchLevelsEditor.tsx`). Zaman grafiği (`ProductDetailPage.tsx:18`, `ProductTimelineChart.tsx`), "talep edilebilir" işareti. Fazlası: şubeye özel azami seviye; grafikte zayi ve bakiye birlikte | **Biz** |
| C6 | Stok Girişi | Ürün, Marka, Miktar (iki birim), Depo, Tedarikçi, Tarih, Ekleyen | Aynı alanlar, marka dahil (`EntriesPage.tsx:68`), parti ve son kullanma tarihi, dar ekranda kart | Eşit |
| C7 | Stok Kartları (sayım) | Doldurulan / Toplam, eşitleme, `check/$date`, hızlı kontrol, barkod | Barkodla sayım, kontrol, onay, eşitleme (`CountsPage.tsx:149,400`) | Eşit |
| C8 | Stok Durumu | Düzenleme modu, süzgeçler, maliyet, sıfırlama, Excel; uçlarda `franchise_matrix`, `franchise_critical` | Düzenleme modunda tek gerekçeyle toplu düzeltme (`LevelsPage.tsx:49`, `BulkAdjust.tsx`). Şube matrisi ve şubeler geneli kritik liste (`stock-branch-levels.controller.ts:40-50`). Fazlası: kritik listede azamiye tamamlama önerisi ve son alış fiyatıyla tahmini tutar (`CrossBranchCriticalView.tsx`). Toplu modda alış birimiyle giriş yok **(işte: s-stok 4)** | **Biz** |
| C9 | Atık Ürünler | Toplu ekle, ekle, gruplama | Çok satırlı giriş ve gruplama (`WastesPage.tsx:86-92`). Fazlası: zayide parti seçimi (`api/src/stock/stock-wastes.service.ts:91`) | **Biz** |
| C10 | Parti Geri Çağırmaları | Form (parti, kaynak, gerekçe, sorumlu); uçlarda iz, karantina, belge, gelen geri çağırmada sayım ve onay | Hepsi var: karantina (`api/src/stock/stock-lots.controller.ts:33-39`), belge (`:66-72`), sayım ve onay (`:90-97`), parti izi (`stock-lots.service.ts:179`). Fazlası: karantina ya da geri çağırma satış ekranında ürünü kendiliğinden "tükendi" yapar (`api/src/stock/stock-lot-blocks.ts:9`). Sayım onayında dört göz. Seçenek reçetesi engeli ve stok girişinden anlık bildirim yok **(işte: s-stok 1, 2)** | **Biz** |

## D. Stok ve üretim: menü dışı sayfalar

| # | Kardo özelliği | Kardo'da ne var | Bizde ne var (kanıt) | Hüküm |
|---|---|---|---|---|
| D1 | Mal kabul ve gelen sevkiyatlar (`goods_receipts`, `incoming_shipments[receive]`, `shipment_differences[photo]`) | Teslim alma, fark fotoğrafı | Siparişe karşı teslim (`purchasing.controller.ts:152`). Transferde satır satır gelen ve hasarlı miktar, neden, fotoğraf (`stock-shipping.controller.ts:64-70`). Fazlası: eksik için kaynağa iade ya da kayıp düzeltmesi, kayıp değeri, fark raporu ve dışa aktarma (`:53-58`). Farktan otomatik iade belgesi yok | **Biz** |
| D2 | Ürün talepleri (`product_requests[approve, revert, merge, pending_demands, export]`, `stock_items[requestable]`) | Talep, onay, geri alma, birleştirme, bekleyen talepler, dışa aktarma | Hepsinin ucu var (`stock-shipping.controller.ts:89-164`), menüde (`PanelLayout.tsx:408`). Kısmi sevk, bildirim ve talepten satın alma siparişi yok **(işte: s-stok 7)** | Eşit |
| D3 | Gelen geri çağırmalar (`/stock/incoming-recalls`) | Sayım ve onay | C10'daki sayım ve onay; başka işletmenin geri çağırması listede görünür (`stock-lots.service.ts:241`) | Eşit |
| D4 | Üretim reçeteleri ve sürüm onayı (`/manufacturing/recipes`, `recipe_versions[approve, reject]`) | Reçete, sürüm onayı ve reddi | Sürüm önerisi, dört göz, geçmiş (`api/src/production/production-setup.service.ts`, `web/src/pages/panel/production/Recipes.tsx`) | Eşit |
| D5 | Reçete kategorileri (`/manufacturing/recipe-categories`) | Kategori | `Setup.tsx`, `production-setup.service.ts` | Eşit |
| D6 | İş emirleri (`work_orders(start/record/stop/complete/reverse/cancel)`) | Yaşam döngüsü | Aynı eylemler (`api/src/production/production-orders.service.ts`, `WorkOrders.tsx`). Fazlası: üretimde malzeme partisinden ürün partisine izlenebilirlik, eksik maliyetin işaretlenmesi | **Biz** |
| D7 | Üretim planı ve hatlar (`production_plans[capacity, materials, lock]`, `production_lines`) | Kapasite, malzeme, kilit; hat | Aynısı; kilit iş emri açar (`Plans.tsx`, `Setup.tsx`) | Eşit |
| D8 | Operasyon rotası (`manufacturing[routings]`) | Adım bazlı rota | Yok. `api/src` ve `web/src` altında "routing" eşleşmeleri yalnız mutfak yönlendirmesinde (`api/src/pos/kitchen/kitchen-routing`) **(işte: s-uretim)** | **Kardo** |
| D9 | Parti izi (`stock_lots[trace]`) | İzlenebilirlik | Parti ayrıntısında hareket izi ve transfer kopyaları (`stock-lots.service.ts:179-218`) | Eşit |

**Sayılar:** 58 satır. Biz 19, Eşit 32, Kardo 7. Kardo satırlarının 3'ü dış hesap gerektiriyor (A4, B6, B18), 1'i işte (D8). Kodla kapanacak ve hiçbir son tur ekibine verilmemiş 3 satır kalıyor: B3, B17, B2.

## 1. Hâlâ "Kardo" olan satırlar (öncelik sırasıyla)

| Sıra | Satır | Önerilen iş | Büyüklük | Durum |
|---|---|---|---|---|
| 1 | B3 Merkez ofis muhasebesi | Şubeler arası mahsup fişi; transfer ve ortak giderden şube cari hesabı (`franchise_accounts`); yevmiyede şube kırılımlı fiş | orta-büyük | **Açık, ekibe verilmemiş** |
| 2 | D8 Operasyon rotası | Reçeteye adım, hat, süre ve sıra; kapasite hesabı adımlardan | orta | işte (s-uretim) |
| 3 | B17 Toplu fatura okuma | Çok dosya yükleme, parti kuyruğu, satır başına yeniden okuma, eşleşme önerisini toplu onaylama. Tek belge okuma yolunun üstüne kurulur | orta | **Açık, ekibe verilmemiş** (s-ai yalnız sohbetten tek belge) |
| 4 | B2 SAP Excel | Yevmiye dökümüne SAP toplu yükleme şablonu (sütun düzeni) | küçük | **Açık, ekibe verilmemiş** |
| 5 | A4 Ödemelerde banka POS alanları ve geç tahsilat | Bkz. 3. bölüm | — | kodla kapanmaz |
| 6 | B6 Paraşüt, WeFact, DIA canlı | Bkz. 3. bölüm | — | kodla kapanmaz |
| 7 | B18 e-Belge gönderim kuyruğu | Bkz. 3. bölüm | — | kodla kapanmaz |

Son tur görev dosyasında eksik kalanlar (04'e eklenmeli): 1, 3 ve 4. satır ile 2. bölümdeki "ekibe verilmemiş" maddeler.

## 2. "Eşit" olup küçük bir işle "Biz" olacaklar

| Satır | İş | Büyüklük | Durum |
|---|---|---|---|
| A10 WEGS Gelen | Gelen kutusunda Excel/CSV dışa aktarma; yanıt süresini belgenin ulaşma tarihinden başlatma | küçük | **ekibe verilmemiş** |
| B9 Banka | Ekstre satırından doğrudan gider kaydı açma (kategori ve şube seçimiyle); MT940 ve döviz | küçük | gider açma **ekibe verilmemiş**; MT940 ve döviz işte (s-finans 3) |
| B10 Çek | Çek görüntüsü eki | küçük | işte (s-finans 3) |
| B16 Tahsilat iskontosu | Ekstre ekranında "İskonto" sütunu | küçük | işte (s-finans 2) |
| D2 Ürün talepleri | Kısmi sevk, onay ve sevk bildirimi, bekleyen talepten sipariş | orta | işte (s-stok 7) |
| A8 Faturalar | Eşleme kaldırılınca mükerrer stok girişi koruması ve uyarı | küçük | işte (s-stok 5) |
| B1 ERP | Program düzenleri için örnek dosya testi | küçük | işte (s-finans 5) |
| B14 Mutabakat | Mektubu mevcut posta altyapısıyla gönderme (testte sahte sağlayıcı) ve cevabı bağlantıyla alma | küçük-orta | **ekibe verilmemiş** |
| D1 (Biz'i güçlendirir) | Teslim farkından otomatik iade irsaliyesi ya da faturalı transferde fark faturası | küçük-orta | **ekibe verilmemiş** |
| C10 (Biz'i güçlendirir) | Satış düşümü parti engeli eşitlemesini de tetiklesin (`t-stok2.md` "Yapılmayanlar") | küçük | **ekibe verilmemiş** (s-stok 2 yalnız stok girişini kapsıyor) |
| B8 (Biz'i güçlendirir) | Zimmette kişi seçici (sunucuda üyelik bağlantısı hazır) | küçük | **ekibe verilmemiş** |
| A1 Menü | "Hesaplar" menü satırını düzelt: Kardo'da bu ad günlük özettir, bizde satır "Cari bakiyeleri" sekmesine gidiyor (bkz. 4. bölüm) | çok küçük | **ekibe verilmemiş** |

## 3. Kodla kapanmayanlar

- **Banka POS alanları ve geç tahsilat (A4).** Batch No, STAN, BKM ID, Uniq ID ve ön provizyon akışı için banka ya da ödeme kuruluşu hesabı gerekir.
- **Canlı muhasebe programı bağlantıları (B6).** Paraşüt, WeFact, DIA, Luca, Logo, Mikro ve SAP için dış hesap ve sözleşme gerekir. Ayrıca dosya düzenleri gerçek programla doğrulanmadı; bunun için program erişimi ya da gerçek örnek dosya gerekir.
- **e-Fatura ve e-Adisyon gerçek iletimi (A10, B18).** Gelen faturayı canlı çekme, kabul ve ret yanıtını GİB'e iletme, e-Adisyon gönderimi: entegratör hesabı gerekir. Mantık sahte sağlayıcıyla var.
- **Bankadan otomatik ekstre çekme.** Banka API sözleşmesi gerekir. Dosyayla içe aktarma var.
- **Tedarikçi geri çağırma bildiriminin otomatik alınması.** Tedarikçi bağlantısı gerekir.
- **Gerçek cihaz ve tarayıcı.** Parti engelinin satış terminalinde görünmesi ve bütün yeni ekranların dar ekran düzeni hiçbir ekipçe gözle denenmedi (bkz. 4. bölüm, son madde).

## 4. Abartılı ya da yanlış ekip beyanları

1. **`t-kapanis.md`: "Kapanan 3/3, Açık 0"; madde 15 "kapandı · biz". Abartılı.** Aynı raporun "Yapılmayanlar" bölümünde merkez ofis muhasebesi ve SAP biçimi yapılmadı, program düzenleri de doğrulanmadı yazıyor. Haritada madde 15 `erp_accounts`, `receipts[sap_excel]` ve `/accounting/central-office` üçlüsüdür. Bunun yalnız ilki karşılandı. Doğru hüküm: B1 Eşit, B2 ve B3 Kardo.
2. **`t-satinalma.md`: "fatura ile teslim aynı malı iki kez stoğa sokamaz" (Biz gerekçesi). Kendi raporuyla çelişiyor.** Aynı raporun "Yapılmayanlar" bölümüne göre eşleme kaldırılıp fatura yeniden onaylanırsa mal ikinci kez girebilir. Koruma yalnız eşleme dururken geçerli. Açık s-stok 5'e verildi.
3. **`t-kabuk2.md` B-25: Muhasebe menüsünde "Hesaplar" satırı. Yanlış eşleme.** Kardo'da "Hesaplar" günlük özettir (`/accounting/daily-summary`). Bizde bu adın satırı `?sekme=cari`'ye, yani "Cari bakiyeleri" sekmesine gidiyor (`PanelLayout.tsx:354`, `web/src/lib/posPayments.ts:574`). Günlük özetin karşılığı ayrı "Günlük hesap" satırı. Kullanıcı Kardo alışkanlığıyla yanlış sayfaya gider.
4. **`t-adisyon2.md` madde 26 (dar ekran): "Kapandı". Kısmen.** Aynı raporun "Yapılmayanlar" bölümüne göre sabit maliyet, KDV raporu, e-belge, sayım, parti ve reçete tabloları karta çevrilmedi. Doğru hüküm: kısmen kapandı. Kalan iş s-finans 4'e verildi.
5. **`t-sevkiyat.md`: Ürün talepleri "Biz … Kardo'daki her adım var". Erken.** Kısmi sevk ve bildirim kendi "Yapılmayanlar" listesinde açık. Kardo'nun `pending_demands`'ı bizde var, ama talepten satın alma siparişi de açılamıyor. Bunlar kapanana kadar hüküm Eşit (D2).
6. **`t-cari2.md`: mutabakat, ödeme planı, söz, itiraz ve şubeye taşıma için hep "Kapandı — Biz". Kanıtsız "Biz".** Kardo'da bu özellikler yalnız uç adıyla biliniyor. Haritada Kardo'nun bunlarda neyi eksik yaptığı yok; mutabakatta biz e-postayla gönderemiyoruz bile. "Kapandı" doğru, "Biz" değil. Doğru hüküm: Eşit (B13–B15, A8).
7. **`t-banka.md`: madde 4 "kapandı". Hafif abartılı.** İlk denetimin önerisi "CSV/MT940 ekstre içe aktarma" idi; MT940 ve döviz yok. Ekip bunu açıkça yazıyor, ama tablodaki "kapandı" hükmü bunu göstermiyor. Kalan iş s-finans 3'e verildi.
8. **`t-paket.md`: WEGS ayarları "ekran, eşleme, zamanlama ve güvenlikte biz".** Ekip gerçek gönderimin olmadığını dürüstçe yazıyor ve sürücü listesi boş (`accounting.service.ts:146`). Hüküm ekran düzeyinde doğru. Ama Kardo'nun asıl değeri olan aktarımın gerçekleşmesi bizde yok. "Biz" sözcüğü bu satırda yanıltıcı.
9. **Genel: test beyanları ve dar ekran.** Bütün ekipler `rls-coverage`'ın dört modelle düştüğünü yazmıştı. Uçta bu dört model `apps/api/src/db/tenant-filter.ts`'de kayıtlı (4 eşleşme); bu yüzden o düşüş artık geçerli olmamalı. Bu denetimde test koşulmadı. Hiçbir ekip yeni ekranları 360–390 px'te gözle açmadı; "dar ekranda kart" beyanları yalnız kod ve bileşen testine dayanıyor.

## 5. Alan alan özet

| Alan | Satır | Biz | Eşit | Kardo | Kardo satırları |
|---|---|---|---|---|---|
| Muhasebe menüsü (A) | 18 | 7 | 10 | 1 | A4 (dış) |
| Muhasebe menü dışı ve uçlar (B) | 21 | 5 | 11 | 5 | B3, B17, B2; B6, B18 (dış) |
| Stok menüsü (C) | 10 | 5 | 5 | 0 | — |
| Stok ve üretim menü dışı (D) | 9 | 2 | 6 | 1 | D8 (işte) |
| **Toplam** | **58** | **19** | **32** | **7** | |

İlk denetimde bu kapsamda 26 "Kardo önde" maddesi vardı. Hepsine kodda karşılık geldi. Yalnız 6. maddenin içindeki operasyon rotası (D8) kaldı ve son tura verildi. İlk denetimin göremediği üç fark yeni satır oldu: merkez ofis muhasebesi, toplu fatura okuma ve SAP. Bu alanlarda "her konuda daha iyi" cümlesi hâlâ kurulamaz. Önce B3, B17 ve B2 kapanmalı; satırların çoğu da şu an "Biz" değil "Eşit".
