# Bağımsız denetim b: Muhasebe Kayıtları ve Stok

Kapsam: haritadaki "Muhasebe Kayıtları" (20 sayfa), "Stok" (10 sayfa ve menü dışı stok sayfaları). Ayrıca "Dikkat çeken yetenekler", "Menüde görünmeyen rotalar" ve "Sunucu uçları" bölümlerinden bu alanlara düşenler: üretim, mal kabul, ürün talepleri, sevkiyat, banka, çek, maliyet kapanışı vb. Ekip raporları: `adisyon.md`, `fatura.md`, `stok.md`.

Denetlenen kopya: `kardo/ustunluk` dalı (`0a3ac796`). `kardo/u-stok`, `kardo/u-fatura` ve `kardo/u-adisyon` dallarının üçü de bu dala birleşmiş (`git merge-base --is-ancestor` ile doğrulandı). Dosya yolları `apps/` altına görelidir.

Yöntem: harita satırları tek tek ekip raporlarıyla eşlendi. Her "bizde var" hükmü kodda dosya ve satırla arandı. Menü dışı uç adları (`purchase_orders`, `bank_accounts`, `cheques`, `cost_closes`, `manufacturing` vb.) için İngilizce ve Türkçe anahtar sözcüklerle `api/src`, `web/src` ve `api/prisma/schema.prisma` tarandı. 1422 kaynak dosyası tarandı; test dosyaları sayılmadı.

## 1. Kardo hâlâ önde (kodla kapanır)

En önemliden başlayarak:

| # | Kardo sayfası | Kardo'da olan | Bizde durum | Önerilen iş | Büyüklük |
|---|---|---|---|---|---|
| 1 | Satın alma (uçlar: `purchase_requests`, `purchase_orders[from_requests, match_candidates, receipts]`, `purchasing[summary, scorecard]`) | Satın alma talebi, talepten sipariş, siparişe karşı teslim alma, faturayla eşleme adayları, tedarikçi özeti ve karnesi | Yok. Şemada ve kodda satın alma talebi ya da siparişi yok. Stok girişi serbest metinle tedarikçi ve fatura numarası alıyor (`api/src/stock/stock-entries.service.ts:42`) | Talep → sipariş → mal kabul → fatura üçlü eşleme zinciri. Tedarikçi karnesi: zamanında teslim, fiyat sapması, eksik teslim | büyük |
| 2 | Mal kabul `/stock/goods-receipts`, Gelen sevkiyatlar `/stock/incoming-shipments` (`shipments`, `incoming_shipments[receive]`, `shipment_differences[photo]`) | Siparişe ya da sevkiyata karşı teslim alma. Eksik ve fazla teslim farkının fotoğrafla kaydı | Kısmen. Transferde "yolda → teslim al" var, ama teslim tek adım. Satır bazında alınan miktar, fark ve fotoğraf yok (`api/src/stock/stock-transfers.service.ts:383-398`) | Teslimde satır bazında alınan miktar. Farkın gerekçe ve fotoğrafla kaydı. Fark için otomatik düzeltme ya da iade belgesi | orta |
| 3 | Ürün talepleri `/stock/product-requests` (`product_requests[approve, revert, merge, pending_demands, export]`, `stock_items[requestable]`) | Şubenin merkezden ya da depodan mal istemesi, onay, talepleri birleştirme, bekleyen talep listesi | Yok. "product request" ve "ürün talebi" araması stokta sonuç vermedi (yalnız paket servis dosyalarında ilgisiz eşleşmeler var) | Şube talep formu, talep edilebilir ürün işareti, merkezde birleştirme, talepten transfer üretme | büyük |
| 4 | Banka (`bank_accounts`, `bank_statement_lines[suggestions, matches, confirm_suggestions]`, `known_ibans`) | Banka hesapları, ekstre içe aktarma, satırları cari ya da faturayla eşleme önerileri, bilinen IBAN eşlemesi | Yok. IBAN yalnız cari kartında doğrulanıyor (`api/src/finance/parties.service.ts:49`); banka hesabı ya da ekstre modeli yok | Banka hesabı kartı, CSV/MT940 ekstre içe aktarma, IBAN ve tutarla otomatik eşleme önerisi, toplu onay | büyük |
| 5 | Sipariş önerisi (`order_rules`, `order_suggestions[why, deviations]`, `delivery_schedules`) | Kurala dayalı sipariş önerisi ve gerekçesi, tedarikçi teslim takvimi | Yok. Kartta kritik ve azami seviye var (`web/src/pages/panel/stock/ProductsPage.tsx:299`), ama bunlardan öneri üreten kod yok | Kritik/azami seviye, ortalama tüketim ve teslim gününden sipariş önerisi. Öneriden satın alma siparişine geçiş (1. madde ile) | orta |
| 6 | Üretim `/manufacturing/recipes`, `/manufacturing/recipe-categories`, `/manufacturing/work-orders` (`routings`, `work_orders(start/record/stop/complete/reverse/cancel)`, `recipe_versions[approve, reject]`, `production_plans[capacity, materials, lock]`, `production_lines`) | Merkez mutfak üretimi: iş emri, üretim planı, kapasite ve malzeme ihtiyacı, hat, reçete sürümü onayı, reçete kategorileri | Kısmen. Yarı mamul reçetesi ve verim miktarı var (`web/src/pages/panel/stock/RecipesPage.tsx:212,237`, `api/src/stock/stock-calc.ts:14`). İş emri, üretim planı, reçete sürümü ve reçete kategorisi yok | Önce "üretim kaydı": yarı mamulü N birim üret → malzemeler düşer, ürün girer, maliyet partiye yazılır. Sonra plan ve malzeme ihtiyacı. Reçete kategorisi ve sürüm onayı küçük ekler | büyük |
| 7 | Maliyet kapanışı (`cost_closes[journal]`) | Dönem maliyet kapanışı ve yevmiye kaydı | Yok | Ay sonu kapanışı: dönem stok değerini, satılan malın maliyetini ve zayiyi dondurur, kapanmış döneme yazmayı engeller, yevmiye özeti verir | büyük |
| 8 | Çekler (`cheques[transitions]`) | Çek ve senet portföyü, durum geçişleri (portföyde, ciro, tahsil, karşılıksız) | Yok | Çek/senet kartı, vade, durum makinesi, cari bakiyeye etkisi, vade takvimi | orta |
| 9 | Hazine (`treasury`) | Kasa, banka ve çeklerin toplu görünümü, nakit akışı | Yok. "nakit akış" ve "cash flow" araması boş | Nakit akışı: vadesi gelen alacak/borç, sabit maliyet takvimi, çekler. Haftalık projeksiyon | orta |
| 10 | Demirbaşlar (`fixed_assets`) | Demirbaş kaydı | Yok (yalnız denetim ve rapor dosyalarında "demirbaş" sözcüğü var, kayıt modeli yok) | Demirbaş kartı, alış faturasından oluşturma, amortisman tablosu, zimmet | orta |
| 11 | Vergi takvimi (`tax_calendar_entries[generate]`) | Beyanname ve ödeme takvimi üretimi | Yok. KDV raporları var (`web/src/pages/panel/finance/VatReportsPage.tsx`), takvim yok | Dönemsel KDV, muhtasar ve SGK tarihlerini üreten takvim ve hatırlatma | küçük |
| 12 | Cari (`payment_plans`, `payment_promises`, `statement_rounds/letters`, `invoice_disputes`) | Taksitli ödeme planı, ödeme sözü, cari mutabakat mektubu turları, fatura itirazı | Yok. Cari ekstre var (`web/src/pages/panel/finance/PartyDetailPage.tsx:3`); mutabakat mektubu, itiraz ve ödeme planı yok | Ekstreden mutabakat mektubu (PDF ve e-posta), cevap takibi. Faturaya itiraz durumu. Borç için taksit planı | orta |
| 13 | Faturalar (`accountings[move_to_branch, waybill_pdf, purchase_match]`) | Faturayı başka şubeye taşıma, irsaliye PDF'i, satın alma siparişiyle eşleme | Yok. Onay ve onayı kaldırma var (`api/src/finance/invoices.service.ts:159`), yazdırma düğmesi var (`web/src/pages/panel/finance/ledgerCommon.tsx:252`). Şubeye taşıma ve irsaliye PDF'i yok | Taslak ya da onaysız belgede şube değiştirme (denetim kaydıyla). İrsaliye türü için PDF şablonu. Satın alma eşlemesi 1. maddeyle birlikte | küçük |
| 14 | WEGS Gelen Faturalar (`wegs_incoming_invoices[accept, decline, revert]`) | Gelen ticari e-faturaya kabul ya da ret yanıtı, geri alma | Kısmen. Gelen kutusu, eşleme ve aktarma var (`web/src/pages/panel/finance/EInvoicePage.tsx:3-84`). Kabul/ret yanıtı yok | Sağlayıcı arayüzüne kabul/ret ekle, sahte sağlayıcıyla uçtan uca sına. Gerçek gönderim 2. bölümde | orta |
| 15 | Muhasebe entegrasyonu (`erp_accounts`, `receipts[sap_excel]`, `/accounting/central-office`) | ERP hesap planı eşlemesi, SAP biçiminde Excel, merkez ofis muhasebesi | Kısmen. Rapor gruplarında "Muhasebe kodu" var (`web/src/pages/panel/sales-reports/ReportGroupsPage.tsx:179`); fatura ve gider tarafında hesap planı eşlemesi ve muhasebeci aktarım dosyası yok | Gelir/gider etiketine ve ödeme yöntemine muhasebe hesap kodu. Muhasebe programlarının içe aldığı biçimde yevmiye dışa aktarımı (dosya; canlı bağlantı gerekmez) | orta |
| 16 | Parti Geri Çağırmaları (`stock_lots[quarantine]`, `stock_recalls[documents]`, `incoming_recalls[count, confirm]`) | Parti karantinası (geri çağırmadan bağımsız bekletme), geri çağırmaya belge ekleme, şubede gelen geri çağırmanın sayılıp onaylanması | Kısmen. Geri çağırma, dört göz, kaynak/gerekçe/sorumlu var (`api/src/stock/stock-lots.service.ts:6,22-23`). Karantina, belge eki ve şube sayım onayı yok ("quarantine", "karantina" araması boş) | Karantina durumu (otomatik çıkışta atlanır, geri çağırma açmadan). Geri çağırmaya belge eki. Her depo için "kalan miktar sayıldı, onaylandı" adımı | orta |
| 17 | Satılan Ürünler (`receipt_items[change_product, toggle_removed]`) | Satılmış kalemde ürünü değiştirme, satırdan silinmiş işaretleme | Kısmen. Liste ve süzgeçler var (`api/src/pos/payment-reports.service.ts:181`). Kalem kaldırma adisyon düzeltmede var; satılmış kalemin ürününü değiştirme yok ("change product" araması boş) | Adisyon düzeltmeye "ürünü değiştir": fiyat farkı, stok düşümünün düzeltilmesi ve denetim kaydıyla | küçük |
| 18 | Stok Durumu (`stock_statuses[franchise_matrix, franchise_critical]`), Stoklu Ürünler (`branch_critical_stock_levels`) | Şube × ürün stok matrisi, şubeler genelinde kritik liste, şubeye özel kritik seviye | Kısmen. İşletme kapsamında depo bazlı bakiye var (`web/src/pages/panel/stock/LevelsPage.tsx:40-55`). Kritik seviye kartta tek değer; şube başına toplamla karşılaştırılıyor (`api/src/stock/stock-products.service.ts:94`). Şubeye özel farklı kritik seviye bulunamadı | Şube sütunlu matris görünümü. Kartta şube bazında kritik ve azami seviye ezmesi | orta |
| 19 | Cari tahsilat (Cari Hesap) | Tahsilatta indirim oranı ↔ tahsil edilecek tutar | Yok (adisyon ekibi açık bıraktı; doğrulandı) | Tahsilat belgesinde iskonto satırı: borcu kapatan ve kasaya giren tutar farkı iskonto gideri olarak yazılır | orta |
| 20 | Tutar Hatalı Adisyonlar | "Uzlaştırıldı" işareti | Yok (`api/src/pos/payment-reports.service.ts:584` yalnız listeliyor; "reconcil" araması boş) | Satıra "incelendi/uzlaştırıldı" ve not. Yok sayılanları süzgeçle gizleme | küçük |
| 21 | Stok Kartları ayrıntısı (`stock_items[consumption_breakdown]`) | Ürün bazında zamana göre tüketim grafiği | Yok. Ürün ayrıntısında yalnız kutucuklar ve sekmeler var (`web/src/pages/panel/stock/ProductDetailPage.tsx:2,47-56`) | Tüketim raporundaki dönem verisiyle ürün ayrıntısına haftalık tüketim, zayi ve giriş grafiği | küçük |
| 22 | Hesaplar | PDF dışa aktarma | Yok; XLSX ve CSV var (`web/src/pages/panel/pos/PosPaymentReportsPage.tsx:447`) | Günlük hesap tablosuna PDF (mevcut PDF altyapısıyla) | küçük |
| 23 | Depo Transferleri (`warehouse_transactions[stock_items_by_barcode]`) | Transfer formunda barkodla ürün ekleme | Yok. Girişte ve sayımda barkod var (`web/src/pages/panel/stock/CountsPage.tsx:400`), transfer sayfasında barkod yok | Girişteki barkod alanını transfer formuna taşı | küçük |
| 24 | Stok Durumu "Düzenleme Modu" | Tablo üstünde toplu miktar düzenleme | Kısmen. Satır satır gerekçeli düzeltme var (`web/src/pages/panel/stock/LevelsPage.tsx:42`); toplu mod yok | Tabloda düzenleme modu: değişen satırlar tek gerekçeyle tek toplu düzeltme olarak yazılır | küçük |
| 25 | Menü yerleşimi (Muhasebe Kayıtları grubu) | Adisyonlar, Hesaplar, Satılan Ürünler, Ödemeler, Tutar Hatalı, Satış/Alış Faturaları ayrı menü satırları | Günlük hesap, satılan ürünler ve tutar hatalı yalnız "Satış ekranı" menüsünde ("Ödeme raporları", `web/src/pages/panel/pos/posNav.tsx:51`), Muhasebe grubunda yok. Satış ve alış faturası için ayrı satır yok (`web/src/pages/panel/PanelLayout.tsx:316-323`) | Kabuk ekibi Muhasebe grubuna "Günlük hesap", "Satış faturaları" ve "Alış faturaları" bağlantılarını eklesin (sekme adresleri hazır) | küçük |
| 26 | Genel (dar ekran) | Dar ekranda tablolar kart listesine dönüyor | Tablolar yatay kayıyor (adisyon ekibi açık bıraktı) | Muhasebe ve stok listelerinde dar ekranda kart görünümü | orta |

## 2. Kodla kapanmaz

- **Ödemelerde Batch No, STAN, BKM ID, Uniq ID; geç tahsilatı uygula/yok say** (`restaurant_transactions[apply_late_capture, dismiss_late_capture]`). Banka POS entegrasyonundan gelen alanlar ve ön provizyon akışı. Banka ya da ödeme kuruluşu hesabı gerekir. Bizde yetki kodu, referans ve kart son 4 hane var (`api/src/pos/payment-reports.service.ts:273-275`).
- **Gerçek WEGS / e-fatura entegratörü**: gelen faturayı canlı çekme, kabul/ret yanıtını GİB'e iletme, giden e-fatura. Entegratör hesabı gerekir. Kodda sahte sağlayıcı var (`api/src/finance/e-belge/einvoice-provider.ts:58`). Kabul/ret mantığının kendisi 1. bölüm 14. madde.
- **e-Adisyon gönderimi, PDF ve XML** (`receipts[e_tab_pdf, e_tab_xml, send_e_tab]`). Belge oluşturma kodda var (`api/src/pos/edocument/documents.ts:147-154`); gönderim entegratör hesabı ister.
- **Paraşüt, WeFact, DIA ve ERP canlı bağlantıları** (`parasut_configurations`, `we_fact_*`, `dia_config`, `/accounting/erp-accounts` eşitleme). Her biri dış hesap ister. Dosyayla aktarım 1. bölüm 15. madde.
- **Banka ekstresinin bankadan otomatik çekilmesi.** Banka API sözleşmesi gerekir. Dosyayla içe aktarma ve eşleme kodla kapanır (1. bölüm 4. madde).
- **Tedarikçi geri çağırma bildirimlerinin otomatik alınması.** Tedarikçi bağlantısı gerekir (stok ekibi de belirtti).
- **Sayfa başı rehber turları ve videoları.** İçerik üretimi ister; kabuk ekibinin alanı.

## 3. Ekip hükmü doğrulandı

- **Adisyon: günlük hesap** (yöntem sütunları, KDV, iptal, atık, XLSX). Kanıt: `api/src/pos/payment-reports.service.ts:183` (`dailyMethods`), `web/src/pages/panel/pos/PosPaymentReportsPage.tsx:110,447,467`.
- **Adisyon: satılan ürünler ve tutar hatalı** sekmeleri. Kanıt: `payment-reports.service.ts:181` (`soldLines`), `:584` (`mismatch`), `:667` (süzgeç yorumu).
- **Adisyon: kasa kapanışında paket servis bölümü; onay ve yeniden açma.** Kanıt: `web/src/pages/panel/finance/ClosingFormDialog.tsx:436-438`, `api/src/finance/closings.service.ts:62,73,354`.
- **Adisyon: ödemelerde yetki kodu, referans, kart son 4.** Kanıt: `payment-reports.service.ts:226,273-275`.
- **Fatura: türe göre fatura görünümü** (`?tur=`). Kanıt: `web/src/pages/panel/finance/listViews.ts:9-12`, `InvoicesPage.tsx:21,119`.
- **Fatura: kalem etiketiyle süzme.** Kanıt: `api/src/finance/ledger-common.ts:117` (`invoicesWithTag`).
- **Fatura: etiket araması ve yön süzgeci.** Kanıt: `web/src/pages/panel/finance/LedgerTagsPage.tsx:12-17`.
- **Fatura: cari sıralaması, KDV raporu bağlantısı, dışa aktarma.** Kanıt: `PartiesPage.tsx:27,42-43`.
- **Fatura: birim maliyette "maliyet üzerine kâr" sütunu, opsiyon aralığı, toplu yeniden hesaplama.** Kanıt: `web/src/pages/panel/stock/CostsPage.tsx:2,81,181`.
- **Fatura: sabit maliyette belge eki ve takvim.** Kanıt: `RecurringCostsPage.tsx:53,60-64`.
- **Fatura: diğer ödemelerde süzgeç ve dışa aktarma.** Kanıt: `OtherPaymentsPage.tsx:35,142`.
- **Fatura: personel ödemelerinde hak ediş/ödeme ve 7 kategori** (Kardo'nun 8 işlem türüne denk). Kanıt: `api/src/staff-payments/staff-payments.ts:13,17`, `api/prisma/schema.prisma:5544-5552`.
- **Fatura: e-fatura gelen kutusu, XML yükleme, ödeme şekli eşlemesi.** Kanıt: `web/src/pages/panel/finance/EInvoicePage.tsx:3-4,76-84`.
- **Stok: parti geri çağırma** (kaynak, gerekçe, sonuç, dört göz). Kanıt: `api/src/stock/stock-lots.service.ts:6,20-23`. Ekran: `web/src/pages/panel/stock/LotsPage.tsx:1-3`. Menü: `PanelLayout.tsx:344`.
- **Stok: zayide parti seçimi.** Kanıt: `api/src/stock/stock-wastes.service.ts:91`.
- **Stok: transferde parti taşıma.** Kanıt: `api/src/stock/stock-transfers.service.ts:222`.
- **Stok: zayide çok satırlı giriş** (Kardo "Toplu ekle" karşılığı) **ve gruplama.** Kanıt: `WastesPage.tsx:3,86-92`.
- **Stok: sayımda barkodla hızlı sayım, kontrol, onay ve eşitleme.** Kanıt: `CountsPage.tsx:1-10,149,400`.
- **Stok: stok durumunda kritik süzgeci, stok değeri, dışa aktarma, sıfırlama ve içe aktarma.** Kanıt: `LevelsPage.tsx:2-3,38,203`.
- **Stok: transferde yolda / teslim al / iptal ve otomatik irsaliye ve fatura.** Kanıt: `stock-transfers.service.ts:35,307`, `TransfersPage.tsx:5`.
- **Stok: yarı mamul reçetesi.** Kanıt: `RecipesPage.tsx:2,212`.
- **Stok: tüketimde sapma.** Kanıt: `ConsumptionPage.tsx:1-5`.
- **Stok: ürün kartında içe ve dışa aktarma.** Kanıt: `ProductsPage.tsx:1-5`.

## 4. Ekip hükmü yanlış ya da abartılı

- **Fatura ekibi: "Kalan farklar liste görünümlerindeydi; hepsi kapatıldı" (`fatura.md:5`). Abartılı.** Kardo'nun fatura uçlarında şubeye taşıma, irsaliye PDF'i, satın alma eşleme ve gelen e-faturaya kabul/ret var (harita satır 374-375). Bizde bunların hiçbiri yok ("move.?branch", "waybill.*pdf", "decline" aramaları `api/src/finance` altında boş). Satış ve alış faturası menü satırları da yok (`PanelLayout.tsx:316-323`). Ekip yalnız menüdeki 11 sayfayı karşılaştırmış; uç düzeyindeki farklara bakmamış.
- **Stok ekibi: Depo Transferleri için "Kardo'da onay akışı yok → Biz" (`stok.md:15,49`). Kısmen yanlış.** Kardo'nun ayrı sevkiyat akışı var: `shipments`, `incoming_shipments[receive]` ve fotoğraflı `shipment_differences`. Bizde teslim alma tek adım; alınan miktar farkı ve fotoğraf yok (`stock-transfers.service.ts:383-398`). Tek şube ekranında Kardo'nun transfer onayı yok, bu doğru; ağ özelliğinde Kardo önde.
- **Stok ekibi: Parti Geri Çağırmaları "Biz" (`stok.md:11`). Abartılı.** Karşılaştırma menüdeki forma göre doğru. Ancak Kardo'nun aynı alandaki karantina, belge eki ve şubede gelen geri çağırmanın sayılıp onaylanması (`stock_lots[quarantine]`, `stock_recalls[documents]`, `incoming_recalls[count, confirm]`) bizde yok.
- **Adisyon ekibi: Satılan Ürünler "Biz" (`adisyon.md:12`). Abartılı.** Rapor yönünden doğru. Kardo'da satırdan ürün değiştirme (`receipt_items[change_product]`) var, bizde yok.
- **Stok ekibi: Stoklu Ürünler "Belirgin üstünlük yok" (`stok.md:19`). Eksik bakılmış.** Kardo'da şubeye özel kritik seviye (`branch_critical_stock_levels`) ve şube × ürün matrisi (`franchise_matrix`) var. Bizde kritik seviye kartta tek değer (`stock-products.service.ts:94`).
- **Genel:** üç ekip de Kardo'nun menüde görünmeyen genel merkez ekranlarını (satın alma, banka, çek, maliyet kapanışı, üretim) karşılaştırmaya almamış. Bu yüzden "Biz" sonuçları yalnız tek şube menüsü için geçerli. "Her konuda daha iyi" cümlesi bu alanlarda henüz kurulamaz.

## 5. Hiç bakılmamış Kardo sayfaları

Haritada olup üç raporun hiçbirinde geçmeyenler:

- **Üretim:** `/manufacturing/recipes` (+`/$id`), `/manufacturing/recipe-categories`, `/manufacturing/work-orders`.
- **Stok (menü dışı):** `/stock/goods-receipts`, `/stock/incoming-recalls`, `/stock/incoming-shipments`, `/stock/product-requests`; göreli `pending-demands`. Ürün ayrıntısında `stock-usages` alt sekmesi.
- **Muhasebe (menü dışı):** `/accounting/central-office`, `/accounting/erp-accounts`, `/accounting/invoice-line-matches`, `/accounting/parasut-configuration`, `/accounting/we-fact-invoices`, `/accounting/we-fact-settings`; göreli `ledger`, `vat-report`, `check/$date`, `accounting-settings`. Not: bizde `finans/fatura-eslesmeleri` (`LineMatchesPage`) ve `finans/kdv-raporlari` var, ama raporlarda Kardo karşılığıyla kıyaslanmamış.
- **Yalnız uç düzeyinde bilinenler:** `bank_accounts`, `bank_statement_lines`, `known_ibans`, `cheques`, `treasury`, `tax_calendar_entries`, `fixed_assets`, `cost_closes`, `purchase_requests`, `purchase_orders`, `purchasing[summary, scorecard]`, `supplier_items[prices]`, `order_rules`, `order_suggestions`, `delivery_schedules`, `production_plans`, `production_lines`, `recipe_versions`, `stock_consumptions`, `invoice_disputes`, `statement_rounds/letters`, `payment_plans`, `payment_promises`, `franchise_accounts`, `e_documents[queue]`, `e_document_submissions[retry]`, `invoice_read_batches`, `invoice_ai_extractions`, `integration_matches`.
  - Not: bizde fatura okuma var (`api/src/ai/ai-ledger.ts:22`, `api/src/ai/provider.ts:56`), ama Kardo'nun toplu okuma (`invoice_read_batches`) karşılığıyla kıyaslanmamış.
  - Not: tedarikçi bazında fiyat geçmişi var (`api/src/finance/ledger-reports.service.ts:204`).
- **"Dikkat çeken yetenekler" 10. madde** (stok partisi ve geri çağırma) stok ekibince ele alınmış. Bu alana düşen başka madde yok.

Sayılar: 1. bölümde 26 madde (büyük 5, orta 12, küçük 9), 2. bölümde 7 madde, 4. bölümde 6 hüküm.
