# İkinci denetim: a

Kapsam (ilk denetimle aynı): POS Ayarları (menü yönetimi sayfaları hariç), QR Menü, Entegrasyonlar, Kardo AI, Ayarlar (10 alt sayfa, İşletme Ayarları dahil), Cari Hesap, Şikâyetler, POS Onay Talepleri; "Dikkat çeken yetenekler" ve "Menüde görünmeyen rotalar" bölümlerinden bu alanlara düşenler.

Yöntem: Kardo tarafı yalnız `00-rea-harita.md`. Bizim taraf `origin/kardo/ustunluk` ucu (`24ceb4bc`; son tur onarım dalları henüz birleşmemiş). Kod yalnız okundu; derleme ve test koşulmadı. Ekip raporlarındaki (`t-ai2`, `t-qr2`, `t-paket`, `t-kabuk2`, `t-rehber`, `t-entegre`) beyanlar dosya açılarak, rotaya ve modüle bağlı olup olmadığına bakılarak denendi. Yollar `apps/` altına göredir. `04-son-tur.md` içindeki onarım ve dil işleri "işte" diye işaretlendi, açık sayılmadı.

Hüküm: **Biz** yalnız bizde Kardo'da olmayan somut bir fazlalık gösterilebildiyse; yalnız "var" ise **Eşit**.

## Satır satır karşılaştırma

### POS Ayarları (menü yönetimi hariç)

| # | Kardo sayfası | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 1 | Bölümler / Masalar | Ad, satır × sütun ızgara tasarımcısı, toplu masa | Serbest kroki + ızgara hazır boyutları (`web/src/lib/posFloor.ts:317`, `web/src/pages/panel/pos/FloorDesigner.tsx:47`), bölüm masaları `AreaTables.tsx` | Biz (serbest kroki) |
| 2 | Masa Renkleri | Renk + süre (dk) | Dakika + renk kuralları, 0/30/60/120. dakika önizlemesi (`web/src/pages/panel/pos/ColorRulesEditor.tsx:2, 23, 175`), işletme → profil → terminal katmanı (`settingsLayers.ts`) | Biz (önizleme, katman) |
| 3 | Kampanyalar | Başlık, tarih, günlük saat, kalemler | Tek promosyon motoru: koşul (kapsam, tetik, sepet tutarı, sipariş türü, şube, müşteri), n birincil → m ikincil, kupon ve elle uygulama, kullanım sınırı, öncelik ve birleştirilebilirlik, "neden uygulandı" açıklaması (`api/src/pos/promotions.ts:1-30, 33-67`) | Biz |
| 4 | Happy Hour | Yüzde/tutar, ürün/kategori, haftalık program | Aynı motor, gün başına saatli `schedule`, gece yarısını aşan aralık, sipariş anına göre fiyat (`promotions.ts:14-29`) | Biz |
| 5 | Süreli İndirimler | Tarih-saat aralıklı tek seferlik | Aynı motor; ek olarak sipariş türü, şube, müşteri koşulu (`promotions.ts:33-60`) | Biz |
| 6 | İndirim Türleri | Ad, yüzde/birim, miktar | Kapsam, üst sınır, açıklama zorunluluğu, rol kısıtı (listede olmayan rol onaya düşer), arşiv (`web/src/pages/panel/pos/OpsLists.tsx:204-384`) | Biz |
| 7 | Ödeme Yöntemleri | POS ödeme tipi, rapor türü, fiş, çekmece, para üstü, entegrasyonsuz kapatma | Hepsi + bahşiş, sadakatli adisyonda kullanım, hızlı ödeme, kısayol tuşu, kasa kapanış kalemi bağı (`web/src/pages/panel/pos/PosPaymentMethodsPage.tsx:95-99, 353-411`) | Biz |
| 8 | Paket Servis Adresleri | Liste, XLSX indir, yeni müşteri | XLSX indir **ve yükle** (`web/src/pages/pos/delivery/PanelAddressBook.tsx:225-227`) | Biz (içe aktarma) |
| 9 | Ön Tanımlı Notlar | Tek alan Not | Hazır notlar sekmesi (`web/src/pages/panel/pos/PosOptionsPage.tsx:67, 754`) | Eşit |
| 10 | Tanımlı Cihazlar (+ menü dışı `pos-devices`) | Cihaz listesi | Terminaller ve PIN'ler, eşleme zorunlu (eşlenmemiş cihaz 401) (`web/src/pages/panel/pos/posNav.tsx:56`, `PosTerminalsPage.tsx`) | Biz (eşleme, PIN, açık oturumlar) |
| 11 | Yazıcılar | Termal/etiket/nokta vuruşlu, Ethernet/USB, 48/42 sütun, varsayılan | Aynı türler + mutfak ekranı, bulut bağlantı, kopya sayısı (`api/src/pos/printing/printers.dto.ts:10-52`); yazdırma kuyruğu, istasyon, çekmece kaydı (`pos6Nav.tsx:19-29`) | Biz |
| 12 | Numaratör Ekranları | Tema, logo, logodan renk önerisi, **7 ses türü**, rozet, paket gösterimi, jeton | Tema, logodan renk önerisi, 3:1 karşıtlık denetimi, rozet konumu, paket şeridi (`api/src/pos/kitchen/board-look.ts:9, 93`, `board.ts:50-73`); ses türü **4** (`board-look.ts:9`) | Eşit (karşıtlık denetimi bizde, ses çeşidi Kardo'da) |
| 13 | Fiş Şablonları | 3 tür, blok aç/kapa, önizleme, varsayılana dön, çoğalt | 6 tür (adisyon, mutfak, iptal, taşıma, rapor, etiket) (`api/src/pos/printing/receipt-blocks.ts:18`), önizleme, test baskısı, kopya, etkinleştir, sıfırla, **sürüm geçmişi ve geri yükleme** (`templates.controller.ts:15-94`) | Biz |
| 14 | Arka Ekran Slider (+ kiosk) | Önizleme, tür, süre | Yükleme, sıralama, tarih aralığı (`api/src/pos/printing/slides.controller.ts:74-120`), kiosk slaytı QR menü ekranından (`PosDisplaysPage.tsx:125`) | Biz (tarih aralığı) |
| 15 | Menü dışı `/pos-settings/mobile-menu` | Kardo'da boş açıldı | "QR ve mobil menü" (`posNav.tsx:50`) | Eşit (Kardo tarafı görülemedi) |
| 16 | Menü dışı `/pos-settings/tsm-configs` | ÖKC yapılandırması | "ÖKC ve satış belgeleri" (`posNav.tsx:58`), Hugin bulut ve GMP3 sürücüsü (`api/src/pos/edocument/hugin-cloud.ts`, `gmp3-local.ts`) | Eşit (gerçek cihaz doğrulanmadı) |

### QR Menü

| # | Kardo sayfası | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 17 | Menüler | Yayınla, logo/kapak, PDF, şablondan içe aktar | Katalogdan canlı menü; çoklu "menü görünümü" (`api/src/pos/qr/menu-admin.ts:56, 137-151`), özel adres `/menu/:slug` (`api/src/pos/qr/menu-slug.ts`, `web/src/pages/pos/routes.tsx:52`), ürün başına saat (`menu-rules.ts`, `ProductHours.tsx` → `delivery/Settings.tsx`), basılı menü PDF'i (`menu-print.ts`, `QrMenuTools.tsx:114-128`), Excel içe aktarma (`ProductImportStep` → `QrMenuTools.tsx`) | Biz (fiyat/stok tek kaynak, eski adres yönlendirmesi) |
| 18 | Geri Bildirimler | Çoklu form, etkin/pasif, görüldü | `api/src/pos/qr/feedback-forms*.ts` (`pos.parts.ts`'e kayıtlı), `FeedbackForms.tsx` ve misafir tarafı `GuestFeedbackForm.tsx` (`GuestActions.tsx`'ten açılıyor); soru bazlı rapor, olumsuz yorum şikâyete döner | Biz |
| 19 | QR Ayarları | Ayarlar | Ad zorunluluğu, Wi-Fi, kalori, konum doğrulaması, Google yorum bağlantısı (`web/src/pages/pos/delivery/Settings.tsx`) | Biz (adda telefon yasağı, konum doğrulaması) |
| 20 | QR Raporları | Tıklama, saatlik tıklama | Saatlik açılış/tıklama + **masa doluluğu**, ürün başına baktı-almadı oranı, kategori payı (`web/src/pages/pos/delivery/types.ts:57-64`) | Biz |
| 21 | QR ile ödeme, "QR ödeme ücretsiz kodları" | Var | Yok (sanal POS yalnız abonelikte) | Kardo (kodla kapanmaz) |
| 22 | Masa QR üretimi | SVG, toplu indir | Masa QR PDF'i (`api/src/pos/qr/menu.ts:77`) | Eşit |

### Entegrasyonlar

| # | Kardo sayfası | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 23 | AI Ayarları | 4 sağlayıcı, bağlantı testi, görev başına model sırası, kredi ↔ kendi anahtar | 4 sağlayıcı (`api/src/ai/own-key/providers.ts:17`), görev başına sıra (`api/src/ai/ai.service.ts:73-80` `orderFor`); kendi anahtarda tek model | Eşit |
| 24 | WEGS Ayarları | Anahtar, test, saatlik aktarım, eşleme tablosu, **gerçek gönderim** | Ekran, eşleme, zamanlanmış iş var (`api/src/pos/accounting/*`, `web/src/pages/panel/pos/accounting/AccountingTransferPage.tsx`, `pages/pos/routes.tsx:41`); gerçek sürücü yok: `liveDrivers: []` (`api/src/pos/accounting/accounting.service.ts:146`) | Kardo (kodla kapanmaz) |
| 25 | Fatura Satır Eşleşmeleri | Satır adı / VKN ile ara, eşleştirme ekle | `api/src/finance/line-matches*.ts` (ilk denetimde doğrulandı) | Eşit |
| 26 | Paket Siparişler (ekran) | Tüm zamanlar, kaynak, durum, kurye süzgeci; istatistik, kurye çağırma, ödeme atama | Sayfalamalı geçmiş, çoklu süzgeç, son hanelerle telefon araması, istatistik, Excel, kilit kurallı ödeme düzeltme (`api/src/pos/delivery/order-history.ts`, `OrderHistory.tsx` → `DeliveryPanel.tsx`), kurye çağırma (`api/src/pos/delivery/orders.service.ts:218-237`) | Biz (ekran); platform bağlantısı ayrı satırda |
| 27 | Platform yapılandırmaları (Getir, Yemeksepeti, Trendyol, Fuudy, Migros, Delivery Hero, Hesap Kurye, MaxiJet) | Canlı bağlantı | Sahte sürücü yalnız üretim dışında (`api/src/pos/delivery/drivers.ts:65`), kurye her zaman sahte (`drivers.ts:153`) | Kardo (kodla kapanmaz) |
| 28 | Paraşüt, WeFact, DIA, Qapera, e-Adisyon | Ayar ekranları ve gönderim | Paraşüt/WeFact aktarım ayarında seçilebilir ama gönderim yok (`accounting.service.ts:146`); DIA ve Qapera için kod yok | Kardo (kodla kapanmaz) |
| 29 | Menü dışı `/integrations/delivery-settings` | Teslimat ayarları | "Teslimat ayarları", "Kanal fiyatları" (`posNav.tsx:48-49`) | Eşit |

### Kardo AI

| # | Kardo sayfası | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 30 | Kardo Asistan | Konu sekmeleri, faturadan taslak, grafik, ses, puan, model · çaba | Ses (`web/src/lib/ai.ts:551`, `AssistantPanel.tsx:289`), grafik (`AssistantPanel.tsx:73`), puan (`AssistantPanel.tsx:181-186, 291`), çaba seçici (`AssistantPanel.tsx:564`), fatura okuyucuya kısayol (`AssistantPanel.tsx:508`). Konu sekmeleri ve sohbete yükleyip taslak çıkarma yok | Kardo (s-ai işte) |
| 31 | Yapay Zekâ Bağlantısı (MCP) / Ayarlar ▸ AI - MCP | Yazma (fatura taslağı, cari, tahsilat, vardiya), son yazma işlemleri, bağlı asistanlar | Altı yazma aracı (`api/src/ai/write-tools.ts:78-160`), yazma günlüğü onay/ret/**geri alma** ve önce→sonra (`write-actions.controller.ts`, `ai.parts.ts`'e kayıtlı; `AiWriteLog.tsx` → `AiConnectionsTab.tsx`), bağlantı başına yazma anahtarı | Biz (geri alma, önce/sonra) |
| 32 | `/oauth/consent` | Onay ekranı | `/baglan/yapay-zeka` (`web/src/routes.tsx:500`), `api/src/ai/oauth*.ts` (`ai.parts.ts`'e kayıtlı) | Eşit (gerçek ChatGPT/Claude bağlayıcısıyla denenmedi) |

### Ayarlar

| # | Kardo sayfası | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 33 | İşletme Bilgileri (+ Admin Erişimi) | Logo, saatler, adres, fatura ve vergi bilgisi, vergi levhası, admin erişim anahtarı | Logo (`settings/BusinessLogo.tsx`), çalışma saatleri (`WorkingHoursDialog.tsx`), vergi bilgisi (`api/src/businesses/dto.ts:13-44`), vergi levhası (`TaxCertificate.tsx` → `BusinessesPage.tsx`); destek erişimi tek kullanımlık kodla, 60 dk, salt okunur (`api/src/platform/view.service.ts:1-12`) | Biz (destek erişimi sıkı) |
| 34 | İşletme Ayarları ▸ Tercihler | Varsayılan dil, 7 etkin dil (panel) | Satış ekranı 8 dil (`api/src/pos/settings.ts:39`); panel yalnız Türkçe | Kardo (s-dil işte) |
| 35 | İşletme Ayarları ▸ Genel (32) | Masa, hızlı satış, mola, çoklu adisyon, stok düşümü, tartı, KDS, marş vb. | Karşılıklar `api/src/pos/settings.ts` (masalı satış, hızlı satış, Benim Masalarım, otomatik kilit, misafir sayısı, çoklu adisyon, seçenek dağıtma…), tartı ve marş yazdırma ayarında (`api/src/pos/printing/print-settings.ts:11-75`), stok düşümü `stockSettings.saleDeduction`; katmanlı (işletme → profil → terminal) | Biz (terminal başına katman) |
| 36 | İşletme Ayarları ▸ Yazdırma (15) | 15 anahtar | 15'in karşılığı + yedek yazıcı, kopya, müşteri ekranı (`print-settings.ts:11-75`) | Biz |
| 37 | İşletme Ayarları ▸ Ödeme (7) | İndirim oranları, yalnız tanımlı indirim, doğrulama, cari, ortalamadan hariç, entegrasyon tipi | `averageExcludesAccountAndTreat` (`api/src/pos/settings.ts:137, 194, 315`), izinli oranlar (`api/src/pos/ops.dto.ts:64-69`); entegrasyon tipi satış kaynağı başına | Eşit (pano ortalaması s-rapor işte) |
| 38 | İşletme Ayarları ▸ Notlar (5) | 5 not zorunluluğu | 5 + adisyon iptali (`settings.ts` `noteOnTreat…noteOnPriceChange`, `noteOnCancel`) | Biz |
| 39 | İşletme Ayarları ▸ Servis Ücreti (3) | Tip, tutar, otomatik | Kişi başı tip, sipariş türü kapsamı (`ops.dto.ts:64-69`) | Biz |
| 40 | İşletme Ayarları ▸ Vardiya kuralları özeti | Salt okunur özet | Planlama ayarları sayfası (`/panel/planlama-ayarlari`, turu `lib/tours/partC.ts`) | Eşit (ayrıntısı bu kapsamda açılmadı) |
| 41 | POS Onayları | 7 işlem + eşik, onaycılar, push, SMS linki | 10 işlem (iade, ödeme düzenleme, yeniden açma ek) ve rol limitleri (`api/src/pos/ops-policy.ts:17`), imzalı SMS bağlantısı (`api/src/pos/remote-approval.service.ts:120, 239`) | Biz |
| 42 | Personel Rolleri | Rol penceresi yalnız ad | 7 hazır şablon + yetki düzenleme (`web/src/pages/pos/rolePresets.ts:5-13`) | Biz |
| 43 | Abonelik | Faturalar, ödeme geçmişi, checkout önizleme, taksit | Faturalar, kayıtlı kart, taksit önizlemesi (`web/src/pages/panel/BillingPage.tsx:377`, `api/src/billing/installments.ts`) | Eşit |
| 44 | Ek Abonelikler | Kategori çipli 28 paket, arama | Kategori çipleri + sayı + arama (`web/src/pages/panel/market/MarketPage.tsx:67`) | Eşit |
| 45 | Kayıtlı Kartlar | Portal, eşitleme | Kayıtlı kart `BillingPage.tsx` | Eşit |
| 46 | AI Kredisi | Bakiye, geçmiş, aylık ücretsiz, ek kredi, **kredi satın al**, kendi anahtarım | Bakiye, aylık, ek kredi, geçmiş, CSV (`web/src/pages/panel/ai/AiCreditsTab.tsx:128-150`); satın alma düğmesi yok | Kardo |
| 47 | AI - MCP (bağlı asistanlar, yazma günlüğü) | Liste, arşiv, son yazma işlemleri | Satır 31 ile aynı kod; ayrıca OAuth bağlantıları da süre (≤90 gün) ve veri grubu kısıtıyla | Biz |
| 48 | API | Anahtarlar, kullanım, yazma kayıtları, yenilikler, kredi bakiyesi | Anahtarlar, kullanım, "Yazma kayıtları", "Yenilikler" sekmeleri (`web/src/pages/panel/ApiAccessPage.tsx:52-108, 536, 638`); kontör satılmıyor | Eşit |

### Cari Hesap, Şikâyetler, POS Onay Talepleri

| # | Kardo sayfası | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 49 | Cari Hesap | Ad, telefon, bakiye, negatife izin, hareketler | Bunlara ek kredi limiti, kalan limit, vadesi geçmiş rozeti (`api/src/pos/accounts.service.ts:3, 98-143`) | Biz |
| 50 | Şikâyetler | Aşamalı sekmeler, gıda güvenliği, genel merkeze devir, şablon, ayar | Şablon, ayar, ek, zamanlanmış devir (`api/src/pos/complaints/complaint-extras.ts`, `complaint-attachments.ts`, `complaint-clock.ts`; `ComplaintSetup.tsx` → `ComplaintsPage.tsx`); kapatma onayı ve mühürlü iletişim ilk turdan | Biz (devir e-postası s-satis işte) |
| 51 | POS Onay Talepleri | Durum, işlem, **talep eden**, tarih süzgeci; onayla/reddet | Onay ekranı (`web/src/pages/pos/routes.tsx:59`), geçmiş: şube, durum, işlem süzgeci, özet, hatalı PIN, medyan karar süresi (`web/src/pages/panel/pos/PosApprovalsPage.tsx:110-205`); talep eden süzgeci yok | Eşit |

### Menü dışı rotalar ve kabuk yetenekleri (kapsama düşenler)

| # | Kardo | Kardo'da | Bizde (kanıt) | Hüküm |
|---|---|---|---|---|
| 52 | Anlaşmalı şirketler | Şirket, kullanıcılar, kullanım | Şirket ve çalışan kartı, limit, sübvansiyon, ekstre (`api/src/pos/corporate/*`, `web/src/routes.tsx:591`); satış ekranında çalışan kodu alanı **yok** (web'de `employeeCode` geçmiyor; API `corporate.controller.ts:6-7, 76`) | Eşit (satış ekranı alanı gelince Biz; s-satis işte) |
| 53 | `/wifi-passwords` | Wi-Fi şifreleri | QR menüde ve fişte Wi-Fi (`delivery/Settings.tsx`, `PosPrintSettingsPage.tsx`) | Eşit |
| 54 | `/payments` (mobil ödeme iade/iptal) | Mobil uygulama ödemeleri | Mobil uygulama ödemesi yok | Kardo (kodla kapanmaz: sanal POS) |
| 55 | `/scheduled-tasks` | Haritada içerik yok | — | Hüküm yok (Kardo tarafı bilinmiyor) |
| 56 | `/account/security` | Hesap güvenliği | Parola, e-posta, açık oturumlar (`web/src/pages/panel/account/AccountPage.tsx:50, 66`) | Eşit |
| 57 | `/settings/subscription/year-end-campaign` | Yıl sonu abonelik kampanyası | Yok | Kardo (iş kararı, ürün özelliği değil) |
| 58 | ⌘K paleti | Grup başlıkları, tek satır açıklama, yalnız gezinme | Açıklama ve grup başlıkları (`web/src/lib/navDescriptions.ts:20, 186`, `CommandPalette.tsx`), **kayıt araması** (kişi, fiş, fatura, ürün) | Biz |
| 59 | "Rehber · N dk" (kapsam sayfaları) | Her sayfada tur | Kapsamdaki çoğu sayfada elle tur (`web/src/lib/tours/partA.ts:17-241`, `partC.ts`), turu olmayanda menüden türeyen tanıtım, kaldığı yerden devam, ekip durumu | Biz (elle tur eksikleri s-rehber işte; aşağıda) |
| 60 | Yardım balonu | Sayfaya özel öneri, rehber, destek, WhatsApp | `components/shell/HelpBubble.tsx` (`PanelLayout.tsx`'e bağlı); telefonda gizli, WhatsApp yok | Eşit |
| 61 | Rehberler sayfası | 8 bölüm, Başlat/Tekrar | 14 bölüm, yarıda kalanlar listesi (`help/GuidesPage.tsx`, `lib/tours/types.ts`) | Biz |

Sayılar (61 satır, 1 satır hükümsüz): **Biz 31 · Eşit 20 · Kardo 9**.

## 1. Hâlâ "Kardo" olan satırlar (öncelik sırasıyla)

| Öncelik | Satır | Ne eksik | Durum | Büyüklük |
|---|---|---|---|---|
| 1 | 34 Panel dili | Panel yedi dilde, kişi başına dil | s-dil işte (birinci aşama kabuk; sayfa gövdeleri ikinci aşamada) | büyük |
| 2 | 30 Kardo Asistan | Konu sekmeleri; sohbete fotoğraf/PDF yükleyip faturadan taslak | s-ai işte | orta |
| 3 | 46 AI Kredisi | "Kredi satın al" düğmesi. Ek kredi bakiyesi zaten tutuluyor; abonelik ödeme sayfası (`api/src/billing/iyzico.ts`) ek kredi paketine bağlanabilir. **Bu turda kimseye verilmemiş** | açık | küçük (gerçek tahsil sağlayıcı hesabı ister) |
| 4 | 24 WEGS, 28 Paraşüt/WeFact/DIA/Qapera/e-Adisyon | Gerçek gönderim | kodla kapanmaz | — |
| 5 | 27 Paket platformları ve kurye | Canlı sürücü | kodla kapanmaz | — |
| 6 | 21 QR ile ödeme, 54 mobil ödemeler | Sanal POS | kodla kapanmaz | — |
| 7 | 57 Yıl sonu kampanyası | Abonelik pazarlaması | iş kararı | küçük |

Kodla kapanan ve kimseye verilmemiş tek satır 46'dır.

## 2. "Eşit" olup küçük bir işle "Biz" olacaklar

- **12 Numaratör:** ses türünü 4'ten en az 7'ye çıkarmak (`board-look.ts:9`); karşıtlık denetimi zaten fazlalık. Küçük.
- **51 POS Onay Talepleri:** talep eden kişi ve tarih aralığı süzgeci (`PosApprovalsPage.tsx`). Medyan karar süresi ve hatalı PIN sayısı Kardo'da yok; süzgeç eklenince Biz. Küçük.
- **52 Anlaşmalı şirketler:** satış ekranında çalışan kodu alanı (s-satis işte). Gelince limit, onay ve sübvansiyonla Biz.
- **23 AI Ayarları:** kendi anahtarda da görev başına model (bugün kendi anahtar tek model saklıyor). Küçük.
- **48 API:** anahtar başına istek sayısı ve son kullanım (s-ai işte); ayrıca anahtar başına kapsam/izin özeti Kardo'da görünmüyor, eklenirse Biz.
- **60 Yardım balonu:** telefonda gizlemek yerine küçük simgeye indirmek; WhatsApp dış hesap ister. Küçük.
- **9 Ön tanımlı notlar:** not başına ürün/kategori kapsamı ya da sıralama. Küçük.
- **22 Masa QR:** SVG ve toplu indirme. Küçük.
- **Elle tur eksikleri (59):** bu turda eklenen `finans/anlasmali-sirketler`, `satis-ekrani/onaylar/gecmis`, muhasebe aktarımı sayfası için `lib/tours/` altında elle yazılmış tur yok (grep sonuçsuz). s-rehber'in işine giriyor; listesine eklensin.

## 3. Kodla kapanmayanlar

- **Paket platformları ve kurye** (Getir, Yemeksepeti, Trendyol, Fuudy, Migros, Delivery Hero, Hesap Kurye, MaxiJet): üretimde sahte sürücü kapalı (`drivers.ts:65`), kurye hep sahte (`drivers.ts:153`). Platform ortaklığı ve anahtar gerekir.
- **Muhasebe aktarımı** (WEGS, Paraşüt, WeFact): ekran ve iş hazır, `liveDrivers: []`. Sağlayıcı hesabı ve API sözleşmesi gerekir. DIA, Qapera kodu hiç yok.
- **OAuth ile gerçek ChatGPT/Claude bağlayıcısı:** akış uçtan uca testte sınanmış, gerçek bağlayıcıyla denenmemiş.
- **Kendi yapay zekâ anahtarının gerçek sağlayıcıyla denenmesi**, çaba ve `tool_choice` davranışı.
- **QR ile ödeme, mobil ödeme iade/iptal, AI kredisi tahsilatı, abonelik taksitinin gerçek vade farkı:** sanal POS / ödeme sağlayıcısı.
- **ÖKC (Hugin, GMP3):** gerçek cihazla doğrulama.
- **Telefon siparişinde arayan numara:** santral sürücüsü üretimde hata verir (`drivers.ts:139`).
- **Yardım balonunda WhatsApp:** işletme hesabı.
- **Video rehberler:** içerik işi.

## 4. Abartılı beyanlar

- **t-ai2, "Kardo Asistan (çaba seçici): Kapandı. Eşit":** abartılı. Bizdeki çaba yalnız yanıt uzunluğu sınırı ve yönerge cümlesi (`api/src/ai/ai.service.ts:48-52`); modelin düşünme çabası değil. Kardo'da `effort_levels` modele bağlı bir seçenek. Doğru ad "yanıt ayrıntısı"; hüküm Eşit değil, "benzeri var".
- **t-paket, "Anlaşmalı şirketler: Biz":** abartılı. Satış ekranında çalışan kodunu girecek alan yok; özellik bugün kasada kullanılamıyor (web'de `employeeCode` yok). Ekip bunu "Yapılmayanlar"da yazmış ama hüküm sütunu "Biz".
- **t-paket, "Paket Siparişler: Biz":** ekran için doğru, ama sipariş platformlardan üretimde gelmiyor (`drivers.ts:65`). Liste ve istatistik gerçek veride yalnız elle ve QR siparişlerle dolar. "Biz" hükmü bu ayrımı yazmadan verilmemeli.
- **t-paket, "POS cihazı kontrolü: Biz (kapatılamaz)":** kapatılamaması fazlalık değil, seçenek yokluğu. Eşit.
- **t-rehber, "Sahibin menüsündeki sayfaların tamamının elle yazılmış turu var (test bunu denetliyor)":** kendi dalında doğruydu, birleşik dalda değil. `04-son-tur.md` `rehber.test.tsx`'in düştüğünü yazıyor; kapsamımda anlaşmalı şirketler, onay geçmişi ve muhasebe aktarımı sayfalarının elle turu yok.
- **t-kabuk2, "Yardım balonu: Kapandı. Biz":** telefonda balon hiç görünmüyor, WhatsApp yok. Eşit.
- **t-qr2, "Şikâyet devri: Biz":** devir bildirimi yalnız uygulama içi; e-posta/telefon gitmiyor (s-satis işte). Hüküm iş bitince savunulur.
- **İlk denetimin (denetim-a) kendi hatası:** "Ayarlar ▸ API: değişiklik günlüğü yok" yanlıştı; API sayfasında "Yenilikler" ve "Yazma kayıtları" sekmeleri tabandan beri var (`ApiAccessPage.tsx:50-108`). t-ai2 bunu doğru düzeltmiş.

Doğrulanan beyanlar (dosya var, rotaya/modüle bağlı): t-ai2 yazma araçları, yazma günlüğü, OAuth onay ekranı, ses, grafik, puan, görev başına model; t-qr2 şablon, ayar, ek, devir, formlar, slug, ürün saati, menü PDF'i, görünümler; t-paket geçmiş liste, muhasebe aktarımı ekranı, vergi levhası, ortalama ayarı, taksit; t-kabuk2 palet açıklamaları, yardım balonu; t-rehber tur sayısı ve isteğe bağlı adım.

## 5. Alan alan özet

| Alan | Satır | Biz | Eşit | Kardo | Not |
|---|---|---|---|---|---|
| POS Ayarları | 16 | 12 | 4 | 0 | Numaratör ses çeşidi küçük açık |
| QR Menü | 6 | 4 | 1 | 1 | Kardo satırı ödeme (kodla kapanmaz) |
| Entegrasyonlar | 7 | 1 | 3 | 3 | Üç Kardo satırı da dış hesap |
| Kardo AI | 3 | 1 | 1 | 1 | Asistan s-ai işte |
| Ayarlar | 16 | 8 | 6 | 2 | Panel dili (işte), kredi satın alma (açık) |
| Cari, Şikâyet, Onay | 3 | 2 | 1 | 0 | |
| Menü dışı ve kabuk | 10 | 3 | 4 | 2 | 1 satır hükümsüz (`/scheduled-tasks`) |
| **Toplam** | **61** | **31** | **20** | **9** | |

İlk denetime göre: ilk denetimin 1. bölümündeki 16 "Kardo önde" satırından 15'i kapandı ya da işte; kalan WEGS satırı dış hesap ister. Bu denetimde yeni bulunan ve kimseye verilmemiş tek kod işi AI kredisi satın almadır. Kalan Kardo satırlarının çoğu dış hesap ister.
