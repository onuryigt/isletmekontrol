# Kardo işletme paneli: sayfa ve özellik haritası (REA ekibi)

Kaynak: `venue.kardopos.com` canlı panelinde yalnız okuma (menü DOM'u, rota paketi, sayfa metinleri, ağ istek yolları). Kişisel/ticari veri, anahtar, çerez yazılmadı. Kardo kodu ya da metni kopyalanmadı; aşağıdaki başlıklar ekrandaki adların kısa karşılığıdır, yapıyı anlatmak içindir.

Durum: **v1 (rota listesi)**. Sayfa ayrıntıları ilerledikçe "Ayrıntılar" bölümüne eklenir.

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

### Raporlar (menüde görünen)
| Rota | Başlık |
|---|---|
| `/reports/stock-usages` | Stok Tüketimi |
| `/reports/stock-consumptions` | Stok Tüketim Raporu |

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

## Ayrıntılar

(Derinleştikçe eklenecek.)
