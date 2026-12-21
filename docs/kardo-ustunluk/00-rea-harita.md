# Kardo işletme paneli: sayfa ve özellik haritası (REA ekibi)

Kaynak: `venue.kardopos.com` canlı panelinde yalnız okuma (menü DOM'u, rota paketi, sayfa metinleri, ağ istek yolları). Kişisel/ticari veri, anahtar, çerez yazılmadı. Kardo kodu ya da metni kopyalanmadı; aşağıdaki başlıklar ekrandaki adların kısa karşılığıdır, yapıyı anlatmak içindir.

Durum: **v2 (rota listesi + sayfa ayrıntıları + uç kataloğu)**. İçindekiler: Genel yapı → Menü (görünen) → Menüde görünmeyen rotalar → Ayrıntılar (menü grubuna göre) → ⌘K paleti → Dikkat çeken yetenekler → Sunucu uçları → Erişilemeyen yerler.

Sayılar: rota paketinde **299** benzersiz yol parçası; menüde görünen **105** sayfa (⌘K paletinde 26 rapor dahil); sunucu tarafında **311** kaynak adı (`/venue_api/v1/<kaynak>`).

## Genel yapı

- Teknoloji: React SPA, TanStack Router (dosya tabanlı rota ağacı, sayfalar tembel yüklenen parçalar), TanStack Query, Radix/shadcn tabanlı UI (`data-sidebar` bileşenleri), react-hook-form, i18n, Sentry, Clarity.
- Kabuk: sol kenar menü (katlanır gruplar, "Yeni" rozeti), üstte breadcrumb + ⌘K arama + destek/bildirim simgeleri; sağda kalıcı **Kardo Asistan** yapay zekâ sohbet paneli (model seçici, hazır soru önerileri, konuşma geçmişi, belge ekleme); sağ altta bağlama göre **yardım balonu** ("bu sayfayı göstereyim mi?", rehber turu, destek talebi, WhatsApp).
- Her sayfa başlığında "Rehber · N dk" düğmesi (sayfa içi etkileşimli tur). E-posta doğrulanmadıysa kenar menü altında uyarı kartı.
- Yetki: `ability-provider` (CASL tarzı yetenek denetimi) menü/rota gizler.
- Kök `/` ve `/settings` bazen satış ekranına yönlendiriyor; derin bağlantılar çalışıyor.

## Menü (görünen), grup sırasıyla

### Tekil üst öğeler
| Rota | Başlık |
|---|---|
| `/` | Anasayfa (gösterge paneli) |
| `/settings/subscription/year-end-campaign` | Kampanya (abonelik yıl sonu kampanyası) |
| `/franchises/revenue-report` | Ciro |
| `/pos-action-requests` | POS Onay Talepleri |

### POS Ayarları
| Rota | Başlık |
|---|---|
| `/products/categories` | Menü Yönetimi |
| `/products/price-versions` | Fiyat Versiyonları |
| `/products/product-variants` | Ürün Opsiyonları |
| `/products/bundle-slots` | Menü Slotları |
| `/products/sold-outs` | Ürün Satış Durumu (tükendi) |
| `/venue/sections` | Bölümler / Masalar |
| `/pos-settings/table-color-timers` | Masa Renkleri (süreye göre renk) |
| `/campaigns/pos-campaigns` | Kampanyalar |
| `/discounts/happy-hours` | Happy Hour |
| `/discounts/timed-discounts` | Süreli İndirimler |
| `/pos-settings/discount-types` | İndirim Türleri |
| `/pos-settings/payment-methods` | Ödeme Yöntemleri |
| `/delivery-addresses` | Paket Servis Adresleri |
| `/pos-settings/pre-defined-notes` | Ön Tanımlı Notlar |
| `/pos-settings/devices` | Tanımlı Cihazlar |
| `/pos-settings/printers` | Yazıcılar |
| `/pos-settings/order-status-boards` | Numaratör Ekranları |
| `/pos-settings/receipt-templates` | Fiş Şablonları (+ `/$id/designer` tasarımcı) |
| `/pos-settings/pay-screen-sliders` | Arka Ekran Slider (müşteri ekranı) |

### QR Menü
| Rota | Başlık |
|---|---|
| `/pos-settings/qr-menu` | Menüler |
| `/pos-settings/qr-menu/feedback` | Geri Bildirimler |
| `/pos-settings/qr-menu/settings` | QR Ayarları |
| `/pos-settings/qr-menu/reports` | QR Raporları |

### Entegrasyonlar
| Rota | Başlık |
|---|---|
| `/integrations/ai` | AI Ayarları (müşterinin kendi yapay zekâ anahtarı) |
| `/integrations/wegs-settings` | WEGS Ayarları (e-belge) |
| `/integrations/invoice-line-matches` | Fatura Satır Eşleşmeleri |
| `/integrations/delivery-requests` | Paket Siparişler |

### Personel Yönetimi
| Rota | Başlık |
|---|---|
| `/shops` | Yönetici & Personel (`/shops/$shopId` ayrıntı) |
| `/settings/staff-roles` | Personel Rolleri |
| `/shifts` | Mesai Yönetimi |
| `/staff-trackings` | Personel Takip |
| `/staff/targets` | Hedefler |
| `/staff/notifications` | Personel Bildirimleri |
| `/staff/break-times` | Mola Süreleri |
| `/staff/leave-requests` | İzin Talepleri |
| `/staff/tasks` | Personel Görevleri |
| `/staff/restaurant-questionnaires` | Anket Soruları |
| `/staff/questionnaires` | Operasyon Anketleri |
| `/products/staff-points` | Personel Ürün Puanları (prim) |

### Tekil
| Rota | Başlık |
|---|---|
| `/shift-qr` | Mesai / Mola QR |
| `/customers` | Cari Hesap / Müşteriler |
| `/complaints` | Şikâyetler (`/complaints/$id`) |

### Muhasebe Kayıtları
| Rota | Başlık |
|---|---|
| `/accounting/receipts` | Adisyonlar |
| `/accounting/daily-summary` | Hesaplar (günlük özet) |
| `/accounting/receipt-items` | Satılan Ürünler |
| `/accounting/transactions` | Ödemeler |
| `/accounting/receipt-amount-mismatches` | Tutar Hatalı Adisyonlar |
| `/accounting/product-pos-types` | Ürün KDV Oranları |
| `/accounting/suppliers` | Tedarikçiler |
| `/accounting/invoice-customers` | Müşteri İşletmeler |
| `/accounting/invoices` | Faturalar (`/accounting/invoices/$id`) |
| `/accounting/tags` | Etiketler |
| `/accounting/income-invoices` | Satış Faturaları |
| `/accounting/expense-invoices` | Alış Faturaları |
| `/accounting/wegs-incoming-invoices` | WEGS Gelen Faturalar |
| `/accounting/fixed-costs` | Sabit Maliyetler |
| `/accounting/shop-accountings` | Personel Ödemeleri |
| `/accounting/invoice-items` | Fatura Kalemleri |
| `/accounting/product-costs` | Birim Maliyetler |
| `/accounting/register-closings` | Kasa Kapanışları |
| `/accounting/other-payments` | Diğer Ödemeler |
| `/accounting/reports` | Adisyon Raporları |

### Stok
| Rota | Başlık |
|---|---|
| `/warehouses` | Depolar |
| `/warehouse-transactions` | Depo Transferleri |
| `/stock/stock-units` | Stok Birimleri |
| `/stock/stock-item-categories` | Stoklu Ürün Kategorileri |
| `/stock/stock-items` | Stoklu Ürünler |
| `/stock/stock-inputs` | Stok Girişi |
| `/stock/stock-cards` | Stok Kartları |
| `/stock/stock-statuses` | Stok Durumu |
| `/stock/wasted-products` | Atık Ürünler |
| `/stock/own-recalls` | Parti Geri Çağırmaları |

### Kardo Loyalty
| Rota | Başlık |
|---|---|
| `/loyalty/dashboard` | Genel Bakış |
| `/loyalty/setup` | Kurulum |
| `/loyalty/program` | Program Kurgusu |
| `/loyalty/settings` | Cüzdan Ayarları |
| `/loyalty/products` | Loyalty Ürünleri |
| `/loyalty/receipts` | Loyalty Adisyonları |
| `/loyalty/transactions` | Hareketler |
| `/loyalty/cards` | Müşteriler (kartlar) |

### Kardo AI ("Yeni" rozeti)
| Rota | Başlık |
|---|---|
| `/kardo-ai/asistan` | Kardo Asistan (tam sayfa sohbet) |
| `/kardo-ai/mcp` | Yapay Zekâ Bağlantısı (MCP) |

### Raporlar (26 öğe; ⌘K paletindeki sırayla)
`/reports` tek başına sayfa değil (404); her rapor `/reports/<ad>`.

| Rota | Başlık |
|---|---|
| `/reports/sell-counts` | Satış Adetleri |
| `/reports/daily-sell-counts` | Günlük Satışlar |
| `/reports/sell-count-by-hour` | Saatlik Satış Sayıları / Ciro |
| `/reports/sell-count-graphics` | Satış Grafikleri |
| `/reports/sell-counts-by-category` | Kategorilere Göre Satış |
| `/reports/couvert-summary` | Kuver Raporları |
| `/reports/channel-breakdown` | Kanal Raporu (salon / gel-al / paket; platform kırılımı) |
| `/reports/table-summary` | Masa Raporları |
| `/reports/product-variant-item-sales` | Seçim Grubu Satış Raporları |
| `/reports/product-item-sales` | Ürün Opsiyonu Raporları |
| `/reports/bundle-item-sales` | Menü Bileşeni Satış Raporları |
| `/reports/product-variant-sales` | Opsiyon Raporları |
| `/reports/removed-products` | Silinen Ürün Raporları |
| `/reports/price-changes` | Fiyat Değişiklikleri Raporu |
| `/reports/staff-product-sales` | Personel Ürün Satış Sayıları |
| `/reports/staff-category-sales` | Personel Kategori Satış Sayıları |
| `/reports/income-chart` | Gelir & Gider Grafiği |
| `/reports/payment-type-chart` | Ödeme Tipi Grafiği |
| `/reports/payment-method-comparison` | Ödeme Yöntemi Karşılaştırma |
| `/reports/register-expense-summary` | Kasa Kapanış Giderleri |
| `/reports/discount-summary` | İndirim Raporları |
| `/reports/complimentary-items` | İkram ve Personel Tüketimi |
| `/reports/staff-sales-summary` | Personel Satış Raporu |
| `/reports/point-sales` | Puan ile Satışlar |
| `/reports/stock-usages` | Stok Tüketimi |
| `/reports/stock-consumptions` | Stok Tüketim Raporu |

Menü dışı ama açılan raporlar: `/reports/work-hours` (Çalışma Saatleri), `/reports/day-offs` (İzin Özeti), `/reports/personnel-demographics` (Personel Demografi), `/reports/files` (Rapor Dosyaları: arka planda üretilen dışa aktarımlar).

### Alt tekiller
| Rota | Başlık |
|---|---|
| `/staff-discounts` | Personel İndirimleri |
| `/guides` | Rehberler |
| `/support/tickets` | Kardo Destek (`/support/tickets/$id`) |
| `/yenilikler` | Yenilikler (değişiklik günlüğü) |
| `/settings` | Ayarlar |

## Menüde görünmeyen rotalar (rota paketinden)

Toplam rota paketinde 299 benzersiz yol parçası var (tam yollar + iç içe göreli parçalar). Menüde olmayan tam yollar:

- **Ayarlar alt sayfaları:** `/settings/restaurant-info`, `/settings/restaurant-settings`, `/settings/pos-approvals`, `/settings/pos-action-requests`, `/settings/staff-roles`, `/settings/api`, `/settings/ai-mcp`, `/settings/subscription` (+ `/addons`, `/ai-credits`, `/saved-cards`, `/year-end-campaign`).
- **POS ayarları (ek):** `/pos-settings/pos-devices`, `/pos-settings/mobile-menu`, `/pos-settings/tsm-configs` (yazar kasa/ÖKC yapılandırması).
- **Ürün (ek):** `/products/categories/pos`, `/products/categories/$categoryId/products/$productId`, `/products/product-variants/$id`, `/products/barcode-labels`, `/products/recurring-barcodes`, `/products/report-groups`, `/products/mobile-gifts`; göreli `all-products`, `bulk`, `bulk-update-prices`, `import`, `product-packages`.
- **Üretim:** `/manufacturing/recipes` (+`/$id`), `/manufacturing/recipe-categories`, `/manufacturing/work-orders`.
- **Stok (ek):** `/stock/goods-receipts`, `/stock/incoming-recalls`, `/stock/incoming-shipments`, `/stock/product-requests`; göreli `stock-movements`, `pending-demands`.
- **Personel (ek):** `/staff/hq-audits`, `/staff/hq-messages` (+`/$id`), `/staff/hq-tasks`, `/staff/register-opening-logs`, `/staff/trainings`; göreli `shift-settings`, `schedule`, `bonus-shares`, `staff-roles/`.
- **Muhasebe (ek):** `/accounting/central-office`, `/accounting/erp-accounts`, `/accounting/invoice-line-matches`, `/accounting/parasut-configuration`, `/accounting/we-fact-invoices`, `/accounting/we-fact-settings`, `/accounting/register-closings`; göreli `ledger`, `vat-report`, `check/$date`, `accounting-settings`.
- **Entegrasyonlar (ek):** `/integrations`, `/integrations/parasut-settings`, `/integrations/we-fact-settings`, `/integrations/delivery-settings`; göreli `qapera`, `wegs`, `courier`, `e-tab`.
- **Raporlar (menü dışı; `/reports` merkezi):** `bundle-item-sales`, `channel-breakdown`, `complimentary-items`, `couvert-summary`, `daily-sell-counts`, `day-offs`, `discount-summary`, `files`, `franchise-sell-counts`, `income-chart`, `mobile-package-subscriptions`, `mobile-payment-statistics`, `mobile-ratings`, `mobile-reports`, `mobile-users-count-graphics`, `payment-method-comparison`, `payment-type-chart`, `personnel-demographics`, `point-sales`, `price-changes`, `product-item-sales`, `product-variant-item-sales`, `product-variant-sales`, `register-expense-summary`, `removed-products`, `sell-count-by-hour`, `sell-count-graphics`, `sell-counts`, `sell-counts-by-category`, `staff-category-sales`, `staff-procurement`, `staff-product-sales`, `staff-sales-summary`, `table-summary`, `work-hours`; ayrıca `general-reports`, `user-stats`, `usage`.
- **Franchise / çok şube:** `/franchises` (+`/$id`), `/franchises/branch-overrides`, `/franchises/daily-report`, `/franchises/revenue-report`; göreli `franchise-matrix`, `franchise-critical`, `branches`.
- **Mobil uygulama / müşteri:** `/mobile`, göreli `stories`, `sliders`, `popup`, `announcements`, `notification-templates`, `points`, `users`, `wifi-passwords`, `qr-codes`, `contracted-companies`.
- **Kampanya / indirim:** `/campaigns`, `/campaigns/pos-campaigns`, `/discounts/happy-hours`, `/discounts/timed-discounts`.
- **Destek / iletişim:** `/support`, `/support/tickets`, `/notifications`, `/guides`, `/tutorials`, `/changelog`, `/yenilikler`, `/suggestions`, `/feedback`, `forms/$formId`.
- **Paket servis:** `/delivery-requests`, `/delivery-addresses`, `/integrations/delivery-settings`.
- **Diğer:** `/pos-action-requests`, `/staff-trackings`, `/staff-discounts`, `/shift-qr`, `/wifi-passwords`, `/dashboard-old`, `/fast-control`, `/payments` (+`/$id`), `/payment-return`, `/scheduled-tasks`, `/test/flow-test`.
- **Hesap / kimlik / kurulum:** `/account/`, `/account/security`, `/account/inactive`, `/account/verify-email`, `/auth/*` (sign-in, register, forgot-password, password-reset, accept-invitation, callback, handoff, inspection), `/business/login`, `/business/register`, `/isletme/giris`, `/isletme/kayit`, `/onboarding/restaurant-setup`, `/onboarding/verification`, `/onboarding/phone-verification`, `/oauth/consent` (MCP/OAuth istemci onay ekranı).
- **Parametreli parçalar:** `$id/edit`, `$id/report`, `$id/designer`, `$menuId`, `$tableId`, `$deviceId`, `$stockItemId`, `$productItemId`, `$productVariantId`, `$slug`, `new`, `edit`, `mine`, `writes`, `matches`.

## Ayrıntılar (menü grubuna göre)

Ortak liste deseni (neredeyse her liste sayfasında): başlıkta kayıt sayısı "(N)", sağ üstte "… Ekle" birincil düğme, "Arşivi Göster" anahtarı (silme yerine arşivleme), sütun başlığında sıralama + "Varsayılan sıralama" seçici, satır sonunda "İşlemler" menüsü (Düzenle / Arşivle / Sil), çoğu sayfada sürükle-bırak sıralama, sayfalama (ilk/önceki/sonraki/son + sayfa boyu), tarih aralığı seçici ("Tüm zamanlar", önceki/sonraki ay), çoklu seçimli süzgeçler ve "Filtreler" çekmecesi, dışa aktarma "XLSX İndir / Excel'e Aktar / PDF'e Aktar". Her sayfada "Rehber · N dk" etkileşimli tur ve "Bitirilmemiş rehber var" uyarısı.

### Anasayfa `/`
- Dönem seçici: Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Diğer (gün seç). URL'de `period`, `from`, `to`.
- Kartlar: Kanal dağılımı, Saatlik satış, En çok satan ürünler, Ödeme dağılımı, Stok nabzı, Günlük Yapılacaklar, Günlük Mesailer, İzinler (+ uçlarda doğum günleri, uyarılar, son muhasebe kayıtları, faaliyetler var).

### POS Ayarları
- **Menü Yönetimi** `/products/categories`: sekmeler Liste / POS (POS düzeni önizleme), "Kategori veya ürün ara", "Arşivi Göster", "Kategori Ekle", sürükle sırala, "Ürünleri görüntüle". Alt sayfalar: `all-products` (**Toplu Fiyat Düzenle**: kategoriye göre gruplu tablo Ürün/Barkod/Fiyat/KDV Oranı, toplu "KDV Oranını Güncelle"), `import` (Excel'den ürün içe aktarma, alan eşleme), `bulk`, `bulk-update-prices`, `product-packages`. Ürün ayrıntısı `/products/categories/$categoryId/products/$productId` (uçlardan: fiyat geçmişi, kopyala, görsel + kiosk görseli, barkodlar, opsiyon ilişkileri, reçete/tüketim kalemleri, taslak sürüm).
- **Fiyat Versiyonları**: fiyat değişikliklerini taslakta toplayıp birlikte yayınlama; durum süzgeci, "Ayarlar", "Fiyat değişikliği ekle". Uçlar: taslak, kalemler, `publish`, `unschedule` (zamanlanmış yayın), `impact` (etki önizleme), ürün fiyat geçmişi.
- **Ürün Opsiyonları**: süzgeç Aktif / Arşivlenenler dahil; sekmeler Tümü / Zorunlu / Opsiyonel; sütunlar Ad, Seçim (tekli/çoklu), Tür, Min/Maks, İşlemler; "Reçeteleri yönet"; klonlama.
- **Menü Slotları** (combo/menü bileşenleri): sütunlar Ad, Bileşenler, Min/Maks, Tekrar Seçim, Durum.
- **Ürün Satış Durumu**: sekmeler Ürünler / Opsiyonlar, "Yalnızca satışa kapalılar", kategori yoluyla gruplu liste, satır başına "Satışa kapat" (bugünlük tükendi).
- **Bölümler / Masalar**: sütunlar Oturma Alanı Adı, Satır × Sütun Sayısı; "Tasarımı düzenle" (ızgara masa yerleşim tasarımcısı), bölüm ayrıntısında masalar, toplu masa oluşturma.
- **Masa Renkleri**: form Renk + Süre (dk) — masa açık kalma süresine göre renk.
- **Kampanyalar**: sütunlar Kampanya Başlığı, Açıklama, Tarih Aralığı, Günlük Saatler; form: başlık, açıklama, başlangıç/bitiş, günlük saat aralığı; ayrıntıda kampanya kalemleri.
- **Happy Hour**: form Başlık, Başlama/Bitiş Tarihi, İndirim Türü (Yüzde / Tutar), İndirim Yüzdesi, Ürün veya Kategori, Haftalık Program (gün gün saat).
- **Süreli İndirimler**: Happy Hour'un tarih-saat aralıklı tek seferlik hali (aynı alanlar, haftalık program yok).
- **İndirim Türleri**: Adı, İndirim Türü (Yüzde / Birim), Miktar.
- **Ödeme Yöntemleri**: sütunlar Ad, Ödeme Türü, Rapor Türü; form: Ödeme Yöntemi, POS Ödeme Tipi (Seçim yok / Nakit / Kredi Kartı / Mobil / Multinet / Sodexo — son ikisi POS cihazında uygulama ister), Rapor Türü (Nakit / Kart / Yemek kartı / Online ödeme / Diğer), POS çıktısı, ödemeden sonra para çekmecesi aç, para üstü hesaplayıcı, entegrasyonsuz kapatılabilsin.
- **Paket Servis Adresleri**: sütunlar Müşteri, Adres Adı, Adres, İletişim Numarası; "XLSX İndir", "Yeni Müşteri".
- **Ön Tanımlı Notlar**: tek alan Not.
- **Tanımlı Cihazlar**: boş durum + "Tanımlı Cihaz Ekle".
- **Yazıcılar**: sütunlar Ad, Tür, Bağlantı; form: Yazıcı Adı, Tür (Yazıcı / Mutfak Ekranı), Yazıcı Tipi (Termal Fiş / Etiket / Nokta Vuruşlu), Bağlantı (Ethernet / USB), Bağlantı Noktası, Satır Genişliği (48 / 42 karakter); varsayılan yazıcı yapma.
- **Numaratör Ekranları** (sipariş durumu TV ekranı): sütunlar Ad, TV kısa adresi, Tema, Aktif, Hazır kalma süresi, Son bağlantı; form: Ad, Tema (Mavi/Turuncu, Sıcak, Koyu), Logo, Renkler (arka plan / ana / vurgu, **"Logodan renk öner"**), hazır numaranın ekranda kalma süresi (dk), hazır olunca ses çal + ses türü (7 seçenek, "Dinle"), masalı siparişleri göster, rozet konumu (her yerde / yalnız hazır / hiçbir yerde), paket siparişlerin müşteri ekranında gösterimi (ayrı şerit / birlikte / gizle), Aktif; jeton yenileme ucu.
- **Fiş Şablonları**: üç tür (Adisyon Fişi, Mutfak Fişi, Rapor Fişi); "Yeni Şablon" (yalnız ad), düzenleyici `/pos-settings/receipt-templates/$id`: bölüm aç/kapa ile blok düzenleyici — Adisyon No Bandı, Logo, Başlık Alanları, Ürün Tablosu, Toplamlar, Ödemeler, KDV Tablosu, Not, QR Kod, Alt Metinler, İşletme Bilgileri; canlı önizleme; "Varsayılana Dön"; uçlar `schema`, `activate`, `duplicate`, `reset`, `preview`.
- **Arka Ekran Slider**: sütunlar Önizleme, Tür, Süre (müşteri ekranı görselleri); kiosk slider ayrı uç.

### QR Menü (bu hesapta "QR Menü aboneliği gerekli" kapısı)
- Menüler, Geri Bildirimler, QR Ayarları, QR Raporları. Uçlardan: menü yayınla/senkronize et, logo/kapak, PDF, şablondan içe aktar, masa QR üretimi (SVG, toplu indir), tıklama raporu + saatlik tıklama raporu, geri bildirim formları (etkin/pasif), "görüldü" işaretleme, QR ödeme ücretsiz kodları.

### Entegrasyonlar
- **AI Ayarları** `/integrations/ai`: "Yapay zekâ hangi anahtarla çalışıyor" (Kardo kredisi ↔ kendi anahtarım), "Kredi hareketleri"; sağlayıcı kartları **Claude (Anthropic), OpenAI, xAI (Grok), Gemini (Google)** — her biri "Yapılandırılmadı" durumu, açılır panelde API Anahtarı alanı, model bilgisi; **"Görev başına model sırası"** (hangi iş için hangi modelin önce deneneceği). Kendi anahtarı için "Kendi AI Anahtarı" ek paketi gerekiyor. Uçlar: `ai_config/test_connection`, `effort_levels`, `model_catalogue`.
- **WEGS Ayarları** (e-belge): entegrasyon durumu, API Anahtarı (X-API-Key), "Kapalı adisyonları WEGS'e aktar (saatte bir, son 48 saat)", ödeme yöntemi → WEGS tipi → Kasa/Banka eşleme tablosu, bağlantı testi.
- **Fatura Satır Eşleşmeleri**: "Satır adında ara", "VKN ile ara", "Eşleştirme Ekle" (gelen fatura satırını stok kalemine bağlama kuralı).
- **Paket Siparişler**: süzgeç Tüm zamanlar, Kaynak, Sipariş Durumu, Filtreler; uçlarda istatistik, kurye çağırma, ödeme atama. Platform yapılandırmaları: Getir, Yemeksepeti, Trendyol (test siparişi oluştur), Fuudy, Migros, Delivery Hero, Hesap Kurye, MaxiJet.
- Menü dışı: Paraşüt, WeFact (yurt dışı muhasebe; gelen faturadan yapay zekâ ile satır çıkarma), DIA, Qapera, e-Adisyon (`e_tab`), kurye entegrasyonları.

### Personel Yönetimi
- **Yönetici & Personel** `/shops`: arama (ad, soyad, e-posta), rol çoklu süzgeci, sütunlar Email, Pozisyon, Personel Rolü. Form: ad, soyad, e-posta, pozisyon (Personel / Kurye), rol, işe başlama, toplam mola süresi (dk), **günlük ücretsiz içecek**, satış ekranı PIN'i, mesai aktif; **mesai planlama profili**: çalışma şekli (tam / yarı zamanlı / çağrı üzerine), haftalık hedef saat, haftalık/günlük en fazla saat, en az dinlenme, üst üste en fazla gün, çalışabildiği günler, istasyonlar, planlama notu. Uçlarda: davet yenile, PIN göster, sahibi yap, sabit vardiyalar, zamanlanmış görevler.
- **Personel Rolleri** `/settings/staff-roles`: ön tanımlı roller (Yönetici, Barista, Şef, Garson, Müdür, Muhasebe Denetçisi, Stok Denetçisi, Kasiyer, Mesai); "Rol Ekle" yalnız ad; yetkiler sunucudan (`/permissions`) gelir, istemcide CASL `manage`/`update` denetimi.
- **Mesai Yönetimi** `/shifts`: Takvim / Liste görünümü, Ay / Hafta / Gün, önceki/bu/sonraki hafta, "Yeni Mesai", "İndir" (haftalık/aylık PDF), toplu ekleme `/shifts/bulk`, rapor `/shifts/report`. Uçlarda otomatik planlama: istasyonlar, vardiya şablonları, personel kuralları, kadro şablonları (geçmişten üret), **plan taslağı üret → hücre düzenle → uygula/geri al/onayla**, onay özeti.
- **Personel Takip**: ay gezinme, tarih aralığı, personel + rol süzgeci, "Kayıt Ekle" (giriş-çıkış kaydı), dışa aktarma.
- **Hedefler**: sekmeler Aktif / Süresi Doldu / Arşiv; form: Hedef Türü (Ürün Satışı / Kategori Satışı / Ödeme Yöntemi / Abonelik), tarih aralığı, ürünler, personeller, **Prim Adımları** ("Adım Ekle"); uç `create_bonuses`.
- **Personel Bildirimleri**: form Bildirim Türü (Genel / Kişisel / Vardiyası olan), Başlık, İçerik, Görsel.
- **Mola Süreleri**: "Mola Süre Aralığı Ekle".
- **İzin Talepleri**: süzgeç Durum, İzin türü, Personel, tarih; onay/ret.
- **Personel Görevleri**: "Genel Görev Raporu", "Yeni Acil Görev", "Görev Ekle"; form: Başlık, Açıklama, Görev Türü (Tek seferlik / Her gün / Haftanın belirli günleri / Ayın belirli günleri / Günlük çoklu), Hedef (Bireysel / Ekip / Rol tabanlı), Saat, Personel, yanıt zorunlu, **fotoğraf zorunlu**, acil görev (anında bildirim); görev raporu `/staff/tasks/$id/report`.
- **Anket Soruları** (soru bankası): Soru Metni + Ağırlık.
- **Operasyon Anketleri**: sütunlar Tarih, Evet, Hayır, Yüzde; "Yeni Anket".
- **Personel Ürün Puanları**: kategori süzgeci, sütunlar Ürün, Kaç Puan ile Ücretsiz Alınır, Personel alabilir mi.
- Tekiller: **Mesai / Mola QR** `/shift-qr?mode=shift|break` (personel QR okutarak giriş/mola), **Personel İndirimleri** (Kalan Puan, Günlük Puan).
- Menü dışı (genel merkez ağı): `/staff/hq-audits`, `/staff/hq-messages`, `/staff/hq-tasks`, `/staff/register-opening-logs`, `/staff/trainings` (eğitim kursları, oturum, katılım, sertifika).

### Cari Hesap / Müşteriler, Şikâyetler, POS Onay Talepleri
- **Cari Hesap** `/customers`: "İsim veya telefona göre ara", sütunlar Ad, Telefon, Bakiye, Negatif; satırda "Hareketleri Görüntüle"; form Ad, Soyad, Telefon, Negatif Bakiyeye İzin Ver.
- **Şikâyetler** `/complaints`: iş akışı sekmeleri Açıklama bekleyen / Görev ve müşteriye dönüş / Kapatma onayında / Gıda güvenliği / Genel merkeze geçen / Tümü; arama (numara, özet, müşteri); ayrıntı `/complaints/$id`; yanıt şablonları ve şikâyet ayarları uçları.
- **POS Onay Talepleri**: süzgeç Durum, İşlem, Talep eden, tarih; onayla/reddet. Kuralları Ayarlar ▸ POS Onayları'nda.

### Muhasebe Kayıtları
- **Adisyonlar**: tarih, Tüm Adisyonlar / durum, "Loyalty adisyonları"; sütunlar Adisyon No, Masa, Müşteri Sayısı, Oluşturulma/Kapatılma Saati, Toplam, İndirim, Ödenen; ayrıntı sayfası; uçlarda e-Adisyon PDF/XML/gönder, SAP Excel.
- **Hesaplar** (günlük özet): Gün, Toplam, Nakit, KDV, KDV Hariç, Silinen Ürün Tutarı, Atık Ürün Tutarı; Excel + PDF.
- **Satılan Ürünler**: Ürün, Masa, Tarih, Adet, Toplam, İndirim, Tutar, Durum; ürün durumu süzgeci; satırda ürün değiştir / silinmiş işaretle.
- **Ödemeler**: Tarih, Yöntem, Cari Hesap, Personel, Tutar, Durum, Kaynak, Uniq ID, Batch No, STAN, BKM ID, Yetki Kodu, Adisyon, Banka; geç tahsilat uygula/yok say.
- **Tutar Hatalı Adisyonlar**: tür süzgeci, tarih.
- **Ürün KDV Oranları**: Ad, Vergi Oranı, POS Sırası.
- **Tedarikçiler** / **Müşteri İşletmeler**: aynı bileşen; Ad, Telefon, Yetkili, Şehir, Vergi No, Güncel Borç; "Tümünü Dışa Aktar", KDV raporu.
- **Faturalar** / **Satış** / **Alış Faturaları**: sekmeler Tümü / Onaysız / Onaylı; fatura türü, hızlı arama, tarih; sütunlar Tarih, Fatura No, Açıklama, Tutar, Durum; uçlarda onayla/geri çek/şubeye taşı/irsaliye PDF/WEGS e-fatura/iade/satın alma eşleme.
- **WEGS Gelen Faturalar**: Yenile, Durum, Kardo Tedarikçisi; satır eşleme, içe aktar, kabul/ret, geri al.
- **Etiketler**: Etiket, Yön (gelir/gider).
- **Sabit Maliyetler**: Tedarikçi, Açıklama, Periyot, Tutar; sözleşme dosyası.
- **Personel Ödemeleri**: "Borç Ekle", "Ödeme Ekle", personel ve işlem türü (8) süzgeci.
- **Fatura Kalemleri**: tarih, fatura türü; Excel.
- **Birim Maliyetler**: Ürün, Satış Fiyatı, Maliyet, Opsiyon Gruplarına Göre Maliyet Aralığı, Brüt Kâr, Kâr Marjı, Maliyet Üzerine Kâr; "Tümünü Hesapla".
- **Kasa Kapanışları**: Tarih, Nakit, Kredi Kartı, Giderler, Toplam, Kardo Tutarı (sistem), Durum, Oluşturan; onayla/onayı kaldır; gider kalemleri.
- **Diğer Ödemeler**: Genel Toplam, Nakit, Kredi Kartı; fatura tipi süzgeci.
- **Adisyon Raporları**: Günlük Özet (Tarih, Toplam, KDV, İptal, Fire); "Günlük Rapor (XLSX)", "Kalem Listesi (XLSX)".
- Uçlarda (menü dışı): banka hesapları + ekstre içe aktarma + satır eşleme önerileri, çekler, hazine, vergi takvimi, demirbaşlar, maliyet kapanışı + yevmiye, satın alma talep/sipariş.

### Stok
- **Depolar**: Ad. **Depo Transferleri**: yön, tarih, "Ürünlere Göre Grupla", Kaynak → Hedef Depo, Belgeler, "Faturalandır" (irsaliye).
- **Stok Birimleri**: Ad, Kısaltma, Tür, Oran (dönüşüm); varsayılan birim.
- **Stoklu Ürün Kategorileri**, **Stoklu Ürünler** (arama ad/stok kodu, Dışa/İçe Aktar; ayrıntıda `ledger`, `stock-movements`, `stock-usages` alt sekmeleri, şube kritik seviyeleri, maliyetler).
- **Stok Girişi**: Ürün, Marka, Miktar, Miktar (varsayılan birim), Depo, Tedarikçi, Eklenme Tarihi, Ekleyen.
- **Stok Kartları** (sayım): Depo, Doldurulan / Toplam, Eşitleme; "Yeni Sayım"; `check/$date` fark kontrolü, hızlı kontrol, barkodla sayım.
- **Stok Durumu**: Düzenleme Modu, depo, hızlı arama, kategori, "Sadece Kritik Seviye"; Ürün, Birim Maliyet, Miktar, Stok Maliyeti; "Stokları Sıfırla", Excel.
- **Atık Ürünler**: "Toplu Ekle" (`/stock/wasted-products/bulk`), "Atık Ekle", "Ürünleri Grupla".
- **Parti Geri Çağırmaları** `/stock/own-recalls`: durum süzgeci; "Geri çağırma başlat" formu: Parti, Kaynak (Tedarikçi bildirimi / İç kalite kontrol / Resmi talep), Gerekçe, Sorumlu. Uçlar: parti izlenebilirliği (`stock_lots/:id/trace`), karantina, belgeler, gelen geri çağırmada sayım + onay.
- Menü dışı: Gelen geri çağırmalar, Mal kabul, Ürün talepleri, Gelen sevkiyatlar (fark fotoğrafı) — genel merkez/şube ağı özellikleri.

### Kardo Loyalty
- **Kurulum** (sihirbaz, Geri/İleri): kurgu seçimi **Damga** (N alımda 1 bedava, eşik artır/azalt) / **Para Puan** (harcamanın bir kısmı geri) / **Yüzdelik İndirim** (günlük/haftalık/aylık/sınırsız); kanal: Web sitesi, **Apple Wallet**, **Samsung Wallet**; önizleme; "Kurulumu Sıfırla".
- **Program Kurgusu**: sekmeler Kazanım Ürünleri / Ödül Ürünleri, ürün/kategori arayıp ekle, "Tüm ürünleri ekle", ödeme yöntemleri kapsamı, "Kurgu Değiştir".
- **Cüzdan Kartı Ayarları**: marka adı, kart sembolojisi (Code 128 / QR), hazır temalar (12), damga ikonu, Apple/Samsung logo, işletme konumu (konuma yaklaşınca bildirim), e-posta doğrulaması zorunlu, Apple/Samsung önizleme, işletme QR kodu indir.
- **Loyalty Ürünleri**, **Loyalty Adisyonları**, **Hareketler** (tür + durum süzgeci), **Müşteriler** (arama ad/telefon/kart kodu/e-posta; e-posta doğrulaması, kampanya izni süzgeci; Excel). Uçlarda: seviyeler (ranks), içgörüler, cashback, indirim kuralı, cüzdan hesap dondurma, sahtecilik işaretleri, düzeltme onayı, pazarlama izinleri.

### Kardo AI
- **Kardo Asistan** `/kardo-ai/asistan`: tanıtım + "Asistanı aç"; konu sekmeleri (Satış ve ciro, Ürün ve stok, Ödemeler ve indirimler, Vardiya ve çalışma saatleri, Şubeler, Gelir ve gider, Masa ve kuver, Mobil uygulama); yetenekler: **faturadan taslak**, **grafikle cevap**, **sesle sorma**, AI kredisi; SSS. Sağ panel: model seçici ("model · çaba" biçimi), hazır sorular, geçmiş, belge ekleme, mesaj puanlama/yeniden dene.
- **Yapay Zekâ Bağlantısı** `/kardo-ai/mcp`: ChatGPT ve Claude'a bağlantı (MCP); sorulabilecek konu sekmeleri; **yazma yetenekleri**: fatura taslağı, cari kart aç/güncelle, tahsilat kaydet, vardiya planla; "Kayıtlar nasıl işlenir?"; "Kardo API paketi" gerekir; SSS (veri paylaşımı, personel bağlanabilir mi, nasıl kaldırılır).

### Ayarlar (`/settings/*`, sayfa içi ikincil menü: 10 öğe)
- **İşletme Bilgileri**: Logo (2 MB), Genel & Konum (ad, çalışma saatleri, adres, ülke/şehir/ilçe), Fatura Bilgileri (fatura tipi bireysel/kurumsal, şirket tipi, ünvan), Vergi (daire, numara, vergi levhası dosyası), **Admin Erişimi** (destek ekibinin panele girmesine onay anahtarı; erişimler güvenlik kaydına yazılır).
- **İşletme Ayarları** (akordeon, bölüm başına ayar sayısı):
  - Tercihler (2): varsayılan dil, etkin diller (7 dil).
  - Genel (32): masalı satış, ödeme bitince masayı/adisyonu kapat, açık masaları göster, "Benim Masalarım", masa kartında personel adı, sipariş sonrası yönlendirme, paroladan sonra açılacak sayfa, otomatik şifre ekranına dönme süresi, hızlı satış (+ ürün yazdır, servis türü sor), mola kullanımı, onaylanmamış vardiya hatırlatma, çoklu adisyon, zil numarası, personel ücretsiz ekstra alamaz, satışta stok düşümü, telefondan sipariş, kurye atama, masa açılışında müşteri adı/sayısı sor, arka ekranda adisyon, ürün ekledikten sonra detayda kal, adetli seçimde opsiyon dağıt, POS cihazı kontrolü, **tartı entegrasyonu**, **mutfak yönlendirme (KDS)**, mutfak ekranında ürünler ayrı, **marş (kurs) sistemi**.
  - Yazdırma (15): sipariş girilince, fişte logo, masa değişikliği/birleşmesi, iptal/iade, masa kapanışında, kuver kapanışında, paket servis onayında, mutfak fişi küçük yazı, menü ürünlerini tek satırda, hesap yazdırılınca renk değiştir, fiş no, personel adı, notları göster, POS'tan yazıcıya mesaj.
  - Ödeme (7): izin verilen indirim oranları (liste), yalnız tanımlı indirimler, POS ödeme doğrulamasını kapat, cari hesap aktif, cari ödemeler/ikramlar ortalama hesaba katılmasın, POS entegrasyon tipi.
  - Notlar (5): ikram / atık / iptal / indirim / fiyat değişikliğinde not zorunlu.
  - Servis Ücreti (3): tip, tutar, otomatik uygula.
  - Vardiya kuralları (salt okunur özet, düzenleme Mesai ▸ Planlama Ayarları): haftalık en fazla 45 sa, günlük 11 sa, vardiya arası 11 sa dinlenme, üst üste 6 gün; her biri "Uyar".
- **POS Onayları**: onay isteyen işlemler (her biri anahtar + tutar eşiği): kalem iptali, adisyon iptali, ikram, fiyat düşürme, ödeme silme, zayi, indirim (happy hour/kampanya/sadakat hariç); onaycılar (çoklu seçim), karar gelmezse **SMS linki** gönderme süresi (1–120 dk), push bildirimi gidecek uygulamalar (yönetici uygulaması), bildirim gidecek POS cihazları.
- **Personel Rolleri**: yukarıda.
- **Abonelik**: abonelik faturaları, ödeme geçmişi (son 6 ay); uçlarda paket değiştir/checkout önizleme, taksit.
- **Ek Abonelikler** (`/settings/subscription/addons`, "Ek Paketler"): kategori çipleri Tümü 28 · AI ve API 5 · Yazar kasa ve POS 9 · Paket servis 5 · e-Adisyon ve muhasebe 6 · QR Menü 2 · Sadakat 1; paket arama; "Satın Al".
- **Kayıtlı Kartlar**: faturalama portalı, eşitleme.
- **AI Kredisi**: Bakiye, kullanım geçmişi, aylık ücretsiz kredi, ek kredi, "Kredi satın al", "Kendi anahtarımı kullan", kredi hareketleri.
- **AI - MCP**: API paketi/kontör durumu, **Bağlı asistanlar** (arşivlenenleri göster, kesilenleri arşivle), **Son yazma işlemleri** (asistanın yaptığı değişikliklerin günlüğü), "Gelişmiş: API anahtarıyla bağlan (masaüstü/kod istemcileri)". OAuth onay ekranı `/oauth/consent` (onayla/reddet).
- **API**: API Erişimi kartları (anahtarlar, kullanım, yazma kayıtları, yenilikler, bloklu sayısı), API Anahtarları listesi, "İptal edilenleri arşivle", "Anahtar Oluştur"; uçlar: kredi bakiyesi, kullanım defteri, istek günlükleri, yazma olayları, API değişiklik günlüğü.

### Destek ve yardım
- **Rehberler** `/guides`: bölümler Başlangıç, Anasayfa, Menü, Stok, Salon, POS ayarları, Sadakat, Abonelik ve paketler; her rehber "Başlat / Tekrar" (durum sunucuda: `guide/states`).
- **Kardo Destek** `/support/tickets`: "Yeni Talep", ayrıntı + dosya, iptal.
- **Yenilikler** `/yenilikler`: arama, Tür ve Modül süzgeci; sütunlar Yenilik, Tür, Modüller, Tarih.
- Kabuk yardım balonu: sayfaya özel "göstereyim mi?", tüm rehberler, panel turu, destek talebi oluştur, WhatsApp.

## ⌘K arama paleti

- Kısayol ⌘K; başlıkta "Ara…" düğmesi. Giriş metni "Sayfa ara…".
- İçerik: menüdeki **tüm sayfalar, menü gruplarıyla aynı başlıklar altında**, her öğede başlık + bir satırlık açıklama (ör. "Fiyat Versiyonları — fiyat değişikliklerini taslakta toplayıp birlikte yayınla", "Ürün Satış Durumu — bugün tükenenleri satışa kapat", "Numaratör Ekranları — sipariş durumu TV ekranları").
- Grup sayıları: tekil üst öğeler (Anasayfa, Kampanya, Ciro, POS Onay Talepleri…), POS Ayarları 19, QR Menü 4, Entegrasyonlar 4, Personel Yönetimi 12, Muhasebe Kayıtları 20, Stok 10, Kardo Loyalty 8, Kardo AI 2, Raporlar 26, tekil alt öğeler, Ayarlar 10.
- Yalnız gezinme; kayıt (ürün, müşteri) araması ya da komut çalıştırma yok. Ayarlar alt sayfalarında aynı palet ikincil menüyle birlikte görünüyor.

## Dikkat çeken yetenekler (bizde olup olmadığına ekipler baksın)

1. **Kendi yapay zekâ anahtarı (BYOK)**: 4 sağlayıcı, sağlayıcı başına anahtar + bağlantı testi, görev başına model sırası, kredi ↔ kendi anahtar seçimi, ek paketle açılıyor.
2. **MCP / ChatGPT–Claude bağlantısı**: OAuth onay ekranı, bağlı asistan listesi ve iptali, **yazma işlemleri günlüğü**, API anahtarıyla gelişmiş bağlantı, kredi/kontör.
3. **Panel içi asistan**: kalıcı sağ panel, model/çaba seçici, sesle soru, grafikli cevap, faturadan taslak, sohbet geçmişi, mesaj puanlama.
4. **Herkese açık API**: anahtar yaşam döngüsü (oluştur/iptal/arşivle), kullanım defteri, istek ve yazma günlükleri, API değişiklik günlüğü.
5. **POS onay akışı**: işlem türü + tutar eşiği, onaycılar, push + süre dolunca SMS linki.
6. **Fiş şablonu düzenleyici**: 3 fiş türü, blok aç/kapa, canlı önizleme, varsayılana dön, şema ucu.
7. **Numaratör (sipariş durumu TV)**: tema, logodan renk önerisi, ses türleri, kısa TV adresi + jeton, son bağlantı.
8. **Sadakat**: damga / para puan / yüzde indirim; Apple ve Samsung Wallet kartı, konum bildirimi, seviyeler, sahtecilik işaretleri.
9. **Kampanya türleri**: POS kampanyası (tarih + günlük saat), Happy Hour (haftalık program), Süreli İndirim, İndirim Türleri; uçlarda genel merkez kampanyaları ve mobil kampanyalar.
10. **Stok partisi ve geri çağırma**: parti izlenebilirliği, karantina, kaynak/gerekçe/sorumlu, gelen geri çağırmada sayım ve onay.
11. **Anketler ve görevler**: ağırlıklı soru bankası, operasyon anketi (evet/hayır yüzdesi), fotoğraf zorunlu görevler, acil görev.
12. **Hedefler ve prim**: hedef türü + çok adımlı prim, prim oluşturma.
13. **Fiyat versiyonları**: taslak, zamanlanmış yayın, etki önizleme.
14. **Otomatik vardiya planlama**: kurallar, istasyonlar, şablonlar, taslak üret/uygula/geri al.
15. **Şikâyet iş akışı**: aşamalı sekmeler, gıda güvenliği, genel merkeze aktarma, yanıt şablonları.
16. **Rehber/tur sistemi**: sayfa başına süre etiketli etkileşimli tur, bitmemiş rehber uyarısı, bağlama göre yardım balonu.
17. **Ek paket mağazası**: kategori çipli paket listesi (28 paket).
18. **Admin erişim onayı**: destek ekibinin panele girişi müşterinin anahtarına bağlı ve kayıtlı.
19. **Rapor dosyaları ve abonelikleri**: arka planda üretilen dışa aktarımlar, e-postayla rapor aboneliği (`report_subscriptions`, özet önizleme).

## Sunucu uçları (`/venue_api/v1/<kaynak>[/:id][/<eylem>]`)

Biçim: REST, kaynak adı snake_case çoğul; tekil kayıt `/:id`; eylemler alt yol (`toggle`, `archive_toggle`, `move` = sıralama, `approve`/`reject`, `export`, `import`, `publish`, `duplicate`, `reset`, `preview`, `test_connection`). Oturum `sessions` (+ `ws_ticket` ile WebSocket bileti). Aşağıda yalnız kaynak ve eylem adları vardır.

- **Kimlik/hesap**: sessions[check_flow, ws_ticket], passwords[reset, update, change], registrations[change_email], verifications[send/verify email & phone code, change], invitations[accept], profile[profile_photo], permissions, inspection_handoffs[redeem], panel_session, oauth[authorizations/:id/approve|deny].
- **İşletme/ağ**: restaurants, restaurant_settings[logo, kiosk_header, mobile_popup_image, toggle_admin_access, tax_certificate], restaurant_setup_wizard, franchises[revenue_report(+export, async), daily_report/async, central_office_accountings, receivables], chain_companies[merge], regions[areas], branch_profiles, branch_formats, branch_status_changes, opening_hour_schedules, special_days, public_holidays, opening_hours[resolved], store_opening_projects, branch_transfers, branch_documents, network_scope, network_devices, device_faults, royalty_rate, fee_schedules, fee_billing_*.
- **Menü/ürün**: product_categories[copy, archive_toggle, move, rebuild, reset_cache, cache_status, apply_course, update_vat_rates, export, export_prices, import_products, select_excel_fields, update_prices], products[price_history, copy, archive_toggle, image, kiosk_image, barcodes, barcode_search, generate_barcode, recurring_barcodes, product_variant_relations, product_items, product_consumables], product_variants[toggle, clone, move, override_activity], product_variant_items[variant_consumables], product_packages, product_sold_outs, variant_item_sold_outs, price_versions[draft, items, publish, unschedule, impact, product_history, setting], menu_publications, product_launches, product_readiness, report_groups, barcode_labels[bulk_search, print], branch_product_overrides.
- **Salon/POS**: sections[design, tables, bulk_create, move], table_color_timers, discount_types, pre_defined_notes, payment_methods, printers[set_default_printer], devices, pos_devices, pos_credentials, order_status_boards[sounds, regenerate_token], pay_screen_sliders, kiosk_sliders, receipt_templates[schema, activate, duplicate, reset, preview], restaurant_tsm_configs, pos_approval_settings, pos_action_requests[approve, reject], shop_discounts, discount_rate_limits.
- **Kampanya/indirim**: pos_campaigns[items], happy_hours, timed_discounts, hq_campaigns[branches, local], mobile_campaigns, year_end_campaign[accept, call_request], christmas_lotteries[draw].
- **Satış/muhasebe**: receipts[close, daily_summary, amount_mismatches, daily_report, sap_excel, e_tab_pdf, e_tab_xml, send_e_tab], receipt_items[change_product, toggle_removed, export], restaurant_transactions[toggle_removed, apply_late_capture, dismiss_late_capture, export, banks], accountings[approve, withdraw, synchronize, move_to_branch, waybill_pdf, wegs_*, purchase_match], accounting_items, accounting_tags, invoices, invoice_customers[vat_report], suppliers[vat_report], supplier_items[prices], fixed_costs[agreement], shop_accountings, product_costs[recalculate], register_closings[approve, unapprove, expenses], product_pos_types, erp_accounts, e_documents[queue], e_document_submissions[refresh, retry], invoice_disputes, statement_rounds/letters, franchise_accounts, payment_plans, payment_promises, bank_accounts, bank_statement_lines[suggestions, matches, confirm_suggestions], known_ibans, cheques[transitions], treasury, tax_calendar_entries[generate], fixed_assets, cost_closes[journal], purchase_requests, purchase_orders[from_requests, match_candidates, receipts], purchasing[summary, scorecard].
- **E-belge/muhasebe entegrasyonu**: wegs_config[test_connection, accounts, expense_categories], wegs_incoming_invoices[draft, line_matches, import, accept, decline, revert], parasut_configurations[test_connection, integrations], parasut_suppliers, we_fact_config, we_fact_incoming_invoices[extract, bulk_extract, import], invoice_read_batches, invoice_ai_extractions[rerun, confirm_matches], invoice_line_matches, integration_matches[import, match], dia_config, e_tab_config.
- **Stok/üretim**: warehouses, warehouse_transactions[create_waybill, grouped, stock_items_by_barcode], warehouse_countings, stock_units[make_default], stock_item_categories, stock_items[costs, ledger_movements, stock_movements, consumption_breakdown, branch_critical_stock_levels, export, import, requestable], stock_inputs, stock_cards[fast_control, counted_items, check, approve], stock_statuses[reset, franchise_matrix, franchise_critical, export], stock_consumptions, stock_usages, wasted_products[bulk_create, grouped], stock_lots[summary, pickable, trace, quarantine], stock_recalls[lines, documents], incoming_recalls[count, confirm], shipments, incoming_shipments[receive], shipment_differences[photo], goods_receipts, product_requests[approve, revert, merge, pending_demands, export], order_rules, order_suggestions[why, deviations], delivery_schedules, manufacturing[recipes, recipe_items, routings, work_orders(start/record/stop/complete/reverse/cancel)], recipe_versions[approve, reject], production_plans[capacity, materials, lock], production_lines.
- **Personel**: shops[toggle, reinvite, reveal_staff_pin, make_owner, stable_shifts, scheduled_tasks], staffs[planning_profile], staff_roles, staff_breaks, break_times, shifts[approve, approve_all, week_context, work_hour_report, weekly_pdf, monthly_pdf], stations[seed_defaults], shift_templates[suggested], staffing_rules, shift_rules, roster_templates[generate_from_history], shift_plan_drafts[generate, cells, apply, revert, approve], shift_qr_requests, staff_trackings[export], leave_requests[approve, reject], targets[create_bonuses], bonus_shares[calculate], staff_tasks[task_report], staff_todos[complete], restaurant_questionnaires[move], questionnaires, questionnaire_answers, shop_notifications[send_notification], staff_product_points, register_opening_logs, training_* (kurs, oturum, katılım, sertifika, ihtiyaç), audit_templates, audit_visits, hq_audits, audit_findings, branch_audits.
- **Müşteri/cari/paket servis**: customers[toggle], balance_transactions, delivery_addresses[export], delivery_customers, delivery_sources, delivery_requests[stats, set_payments, request_courier], delivery_request_logs, delivery_commission_rates, courier_integrations, getir/yemek_sepeti/trendyol/fuudy/migros/delivery_hero configs, hesap_kurye_config, maxi_jet_config, contracted_companies[users, versions, usage, contacts], complaints, complaint_reply_templates, complaint_settings.
- **Sadakat/cüzdan**: loyalty[onboarding(select_mode, set_barcode_format, complete, reset), stamp(set_icon, set_threshold, toggle), products_points(earn/reward, toplu), product_scopes, payment_methods, cashback, discount_rule, ranks, insights, rank_distribution, dashboard, transactions, cards(export, toggle_status), settings(logo, samsung_logo, preview_banner), sharing, scan, redeemable, earn, spend], wallet_accounts[freeze], wallet_adjustments[decide], wallet_fraud_flags[review], wallet_settings, marketing_consents.
- **Mobil uygulama/QR**: mobile_announcements, mobile_app_tutorials, mobile_badges, mobile_sliders, mobile_stories[items], mobile_branches, mobile_suggestions, mobile_points, product_mobile_gifts, notification_templates[send_notification], users[summary, spending_stats], payments[refund, cancel], ratings, qr_menus[sync, publish, pdf, download_qr, import_template], qr_menu_resources, qr_menu_reports[click_report, hourly_click_report], qr_tables[generate, bulk_delete], qr_menu_feedbacks[mark_seen], qr_menu_feedback_forms[activate, deactivate], qr_payment_free_codes[bulk_create], wifi_passwords, qapera_config[sync].
- **Raporlar** (`reports/<ad>`): financial_other_payments_summary, personnel_demographics, management_day_offs_summary, management_work_hours_summary, staff_product_sales, staff_category_sales, product_sell_count_timeseries, channel_breakdown, couvert_summary, sell_count_by_hour, sell_counts_by_category, wasted_products_summary, table_summary, table_history, point_sales, daily_sell_counts(+export), complimentary_items, price_changes, discount_summary, franchise_sell_counts, product_item_sales, product_variant_item_sales, product_variant_sales, register_expense_summary(+export), removed_products_summary, sell_counts(+export), delivery_items(+export), staff_based_procurement_summary, staff_sales_summary, income_outgoings_summary(+export), payment_method_comparison(+export), dashboard_* (overview, channel_breakdown, hourly_sales, top_products, payment_breakdown, alerts, leave_requests, stock_pulse, revenue, activities, todos, birth_dates, shift_lists, accountings), network_* (genel merkez: şubeler, bölgeler, satış serisi, alışlar, olağandışı ikramlar, royalty, personel-saat başı satış, sayım farkları, KDV, SAP, iptal, atık, faturalar), mobile_* raporları, user_transactions. Ayrıca report_files[download], report_subscriptions[catalog, recipients, digest_preview, deliveries], report_shortcuts, revenue_budgets[actuals, progress, import/export].
- **Yapay zekâ/API**: ai_config[test_connection, effort_levels, model_catalogue], ai_credit_balance, ai_usage_ledger, copilot[model_options, effort_levels, conversations(read, messages), messages(retry, rating, attachments)], api_keys[archive, archive_revoked], api_credit_balance, api_usage_ledger, api_request_logs, api_write_events, api_changelog.
- **Abonelik/destek/bildirim**: restaurant_subscriptions[checkout, checkout_preview], subscription_packages, subscription[packages, payments], restaurant_usage, saved_cards[billing_portal, sync], invoices[stripe_checkout, init_payment, check_instalment, switch_period, download], restaurant_integrations[orphans, reattach], integrations, tickets[cancel, file, summary], branch_tickets, my_hq_tickets, hq_conversations[convert_to_ticket], hq_inbox[ack], notifications, general_notifications[mark_as_read, bulk_mark_as_read, bulk_destroy], customer_notifications, changelog_entries, guide[states], work_items, alert_rules[preview], countries, country_codes, cities[towns], tax_regimes.

## Erişilemeyen ya da boş açılan yerler

- **QR Menü** (4 sayfa): "QR Menü aboneliği gerekli" kapısı; içerik uçlardan çıkarıldı.
- **Üretim** (`/manufacturing/recipes`) ve `/reports/staff-procurement`: "Erişim Engellendi" (modül/yetki kapısı). `/manufacturing/work-orders` boş.
- Boş başlıkla ya da içeriksiz açılanlar (modül kapalı / genel merkez ağına bağlı): `/mobile`, `/products/mobile-gifts`, `/pos-settings/tsm-configs`, `/pos-settings/pos-devices`, `/pos-settings/mobile-menu`, `/reports/franchise-sell-counts`, `/reports/mobile-*`, `/stock/incoming-recalls`, `/stock/goods-receipts`, `/stock/product-requests`, `/stock/incoming-shipments`.
- `/integrations` kökü `/integrations/delivery-settings`'e yönlendiriyor ve içerik vermedi; `/shift-qr` `main` öğesi olmadan tam ekran QR görünümü açıyor.
- `/reports` kökü 404; `/pos-settings/receipt-templates/$id/designer` 404 (düzenleyici doğrudan `/$id`).
- Genel merkez (HQ) ekranları (denetim, eğitim, bölge, satın alma, banka, çek, maliyet kapanışı) bu tek şube hesabında menüde yok; yalnız uç adları biliniyor.
- Rol yetki listesi istemcide yok; sunucudan geliyor ve bu hesapta rol penceresi yalnız ad alanı gösteriyor.
- Açılır menülerin (combobox) tüm seçenekleri değil, yalnız yerel `select` seçenekleri okundu. Kaydetme/gönderme gerektiren akışlar (anahtar üretme, fiyat versiyonu yayınlama, kampanya kaydetme) çalıştırılmadı.
