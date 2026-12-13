# Kardo işletme paneli: site şeması

Tarih: 2026-12-13. Yöntem: Mac'teki Chrome (Claude uzantısı), `venue.kardopos.com` girişli oturum, salt okunur. REA kurulu değildi; şema panelin kendi yan menü tanımı ve rota tablosundan (yayınlanan JS paketindeki yol adları) ile sayfa metinlerinden çıkarıldı. Kod kopyalanmadı.

## Alan adları ve servisler

| Adres | Rolü |
|---|---|
| `venue.kardopos.com` | Yeni işletme paneli (React SPA, TanStack Router, Radix UI, Vite). |
| `kardopos.com/venue_api/v1/...` | Panelin REST API'si (ör. `restaurants`, `restaurant_settings`, `permissions`, `product_variants`, `profile`, `guide`, `general_notifications`, `copilot/conversations`, `sessions/ws_ticket`). |
| `wss://kardopos.com/cable` | WebSocket (Rails ActionCable deseni): canlı bildirim/güncelleme. |
| `api.kardopos.com` | Herkese açık API. |
| `headquarter.kardopos.com` | Franchise / genel merkez paneli. |
| `tabbstudio.kardopos.com` | Ayrı bir stüdyo uygulaması (adı bu; içeriği incelenmedi). |
| `kardopos.com/qr-menu` | QR menü. |
| `admin.kardoapp.com` | Kardo'nun kendi yönetim paneli. |
| `kardoapp.com/pos_app` | **Satış ekranı (POS)**. Paneldeki "Satış Ekranına Git" düğmesi buraya yönlendiriyor. Bu Chrome'da kardoapp.com oturumu açık değil, o yüzden POS ekranı canlı incelenemedi (bkz. `pos/09`). |

Panelin üst çubuğunda komut paleti (⌘K, sayfa arama), "Kardo Asistan" (yapay zekâ), destek, dil ve bildirim düğmeleri var. Birçok sayfada "Rehber · N dk" etiketli adım adım kılavuzlar ve "Bitirilmemiş rehber var" uyarısı var. Ana sayfada kurulum ilerleme kartı var: örnek menüyü değiştir, 10 masa, yazıcı bağla, ekip ekle, POS şifresi; 4/5 tamamlandı.

## Yan menü ağacı (★ = satış ekranına doğrudan bağlı)

- Anasayfa `/` (günlük ciro, adisyon sayısı, açık masa, kanal dağılımı, saatlik satış, en çok satanlar, ödeme dağılımı, stok)
- Kampanya `/settings/subscription/year-end-campaign` (abonelik kampanyası)
- Franchise: Liste `/franchises`, Şube ürün geçersiz kılma `/franchises/branch-overrides`, Ciro `/franchises/revenue-report`, Günlük ciro `/franchises/daily-report`
- ★ POS Onay Talepleri `/pos-action-requests`
- ★ **POS Ayarları**
  - ★ Menü Yönetimi `/products/categories` (Liste / POS görünümü), ürün `/products/categories/:kategori/products/:ürün`, POS ızgarası `/products/categories/pos`
  - ★ Ürün Opsiyonları `/products/product-variants`
  - ★ Menü Slotları `/products/bundle-slots`
  - ★ Bölümler / Masalar `/venue/sections`, bölüm `/venue/sections/:id`, tasarımcı `/venue/sections/:id/designer`
  - ★ Masa Renkleri `/pos-settings/table-color-timers`
  - ★ Kampanyalar `/campaigns/pos-campaigns`
  - ★ Happy Hour `/discounts/happy-hours`
  - ★ Süreli İndirimler `/discounts/timed-discounts`
  - ★ İndirim Türleri `/pos-settings/discount-types`
  - ★ Ödeme Yöntemleri `/pos-settings/payment-methods`
  - ★ Paket Servis Adresleri `/delivery-addresses`
  - ★ Ön Tanımlı Notlar `/pos-settings/pre-defined-notes`
  - ★ Tanımlı Cihazlar `/pos-settings/devices`
  - ★ POS Cihazları / Terminaller `/pos-settings/pos-devices`
  - ★ TSM Ayarları `/pos-settings/tsm-configs` (yetki yok)
  - ★ Yazıcılar `/pos-settings/printers`
  - ★ Numaratör Ekranları `/pos-settings/order-status-boards`
  - ★ Fiş Şablonları `/pos-settings/receipt-templates`
  - ★ Arka Ekran Slider `/pos-settings/pay-screen-sliders`
  - Mobil Menü `/pos-settings/mobile-menu`
- QR Menü: Menüler `/pos-settings/qr-menu`, Geri bildirim, Ayarlar, Raporlar (ayrı abonelik gerekiyor)
- Entegrasyonlar: ★ Teslimat ayarları `/integrations/delivery-settings`, ★ Paket siparişler `/integrations/delivery-requests` (ikisinde de yetki yok), AI, WeFact, Paraşüt, WEGS (e-fatura), Fatura satırı eşleme
- Personel Yönetimi: Yönetici & Personel `/shops`, ★ Roller `/settings/staff-roles`, Mesai `/shifts`, Takip, Hedefler, Bildirimler, Mola süreleri, İzinler, Görevler, Operasyon denetim soru/anketleri, Ürün puanları `/products/staff-points`, ★ Kasa açma geçmişi `/staff/register-opening-logs` (yetki yok)
- Mesai / Mola QR `/shift-qr`
- ★ Cari Hesap / Müşteriler `/customers`
- Muhasebe Kayıtları: ★ Adisyonlar `/accounting/receipts`, ★ Hesaplar `/accounting/daily-summary`, Satılan ürünler, ★ Ödemeler `/accounting/transactions`, ★ Tutar hatalı adisyonlar `/accounting/receipt-amount-mismatches`, Ürün KDV oranları `/accounting/product-pos-types`, Tedarikçiler, Müşteri işletmeler, Faturalar (satış/alış/WeFact/WEGS), Etiketler, Sabit maliyetler, Şube/merkez muhasebe, Fatura kalemleri, Birim maliyetler, ★ Kasa Kapanışları `/accounting/register-closings`, Diğer ödemeler, Raporlar, ERP hesapları
- Stok: Depolar, Depo transfer, Birimler, Kategoriler, Stoklu ürünler, Stok girişi, Stok kartları, Stok durumu (+ franchise matrisi), ★ Atık ürünler `/stock/wasted-products`, Ürün talepleri
- Üretim: Reçete kategorileri, Reçeteler, İş emirleri
- Kardo Loyalty: Pano, Kurulum, Program, Ayarlar, Ürünler, Fişler, İşlemler, Kartlar
- Kardo AI: Asistan `/kardo-ai/asistan`, MCP `/kardo-ai/mcp`
- Raporlar (~30): satış adetleri (günlük/saatlik/grafik/kategori/franchise), kuver özeti, kanal dağılımı, masa özeti, ürün/opsiyon/menü kalemi satışları, ★ iptal edilen ürünler `/reports/removed-products`, ★ fiyat değişiklikleri `/reports/price-changes`, personel ürün/kategori satışı, gelir grafiği, ödeme türü grafiği ve karşılaştırma, kasa gider özeti, ★ indirim özeti, ★ ikramlar `/reports/complimentary-items`, personel satış özeti, puanlı satışlar, personel alımı, stok kullanım/tüketim
- Mobil Uygulama (işletmeye özel müşteri uygulaması): kullanıcılar, işlemler, ödemeler, puanlar, slider, hikâye, kampanya, popup, şube, öneri, duyuru, eğitim, bildirim şablonu, anlaşmalı şirketler, paket abonelikler, bonus paylaşımı, QR kodlar, ayarlar; mobil raporlar
- Mobil puan hediyeleri `/products/mobile-gifts`, Personel İndirimleri `/staff-discounts`, Wi-Fi şifreleri
- Rehberler, Kardo Destek, Yenilikler
- ★ **Satış Ekranına Git** (kardoapp.com POS'a geçiş, `go_to_pos` yetkisine bağlı)
- Ayarlar: İşletme bilgileri, ★ İşletme ayarları `/settings/restaurant-settings`, ★ POS Onayları `/settings/pos-approvals`, Personel rolleri, Abonelik, Ek abonelikler, Kayıtlı kartlar, AI kredisi, AI-MCP, API

Rota tablosunda menüde görünmeyen başka rotalar da var: `/courier`, `/fast-control`, `/e-tab`, `/kiosk` benzeri (`/check/:tarih`, `/forms/:id`, `/oauth/consent`, `/auth/handoff`), `/onboarding/*`, `/scheduled-tasks`, `/pending-demands`. Toplam yaklaşık 240 yol, menüde yaklaşık 160 sayfa var.

## İncelenen sayfalar

`pos/` altındaki dosyalarda: 01 menü/ürün, 02 masa/bölüm, 03 indirim/kampanya, 04 ödeme yöntemleri ve cihazlar, 05 yazıcı/fiş/KDS/numaratör, 06 işletme (POS) ayarları, 07 onay ve yetkiler, 08 adisyon/kasa/cari, 09 satış ekranının kendisi (erişilemedi).
