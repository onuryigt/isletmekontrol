# Kardo üstünlük turu: ekipler ve alanları

Her ekip önce `00-ekip-kurallari.md` dosyasını okur. Aşağıda kendi kısa adının bölümünü bul; yalnız o alan senin.

Ortak görev: alanındaki Kardo sayfalarının her birini (alt sekmeleri, pencereleri, süzgeçleri, boş durumları, satır işlemleri dahil) incele; bizim karşılığıyla madde madde kıyasla; Kardo'da daha iyi olan her maddeyi bizde daha iyi biçimde yaz; sına; raporu (`docs/kardo-ustunluk/<kısa ad>.md`) yaz; dalı gönder. İş büyükse alt ekip kur (model: opus). Ürün sahibi "sormadan yap" dedi: soru sorma, karar ver, kararını rapora yaz.

Her ekip için: çalışma kopyası `~/Projects/isletmekontrol-wt/u-<kısa ad>`, dal `kardo/u-<kısa ad>`. Kardo adresleri `https://venue.kardopos.com` altındadır. "Bizde" satırları yalnız ipucudur; kendin de ara.

| Kısa ad | Göç numarası aralığı | PG_PORT |
|---|---|---|
| menu | 20270301101000–20270301101999 | 54401 |
| salon | 20270301102000–20270301102999 | 54402 |
| cihaz | 20270301103000–20270301103999 | 54403 |
| qr | 20270301104000–20270301104999 | 54404 |
| ai | 20270301105000–20270301105999 | 54405 |
| personel | 20270301106000–20270301106999 | 54406 |
| adisyon | 20270301107000–20270301107999 | 54407 |
| fatura | 20270301108000–20270301108999 | 54408 |
| stok | 20270301109000–20270301109999 | 54409 |
| loyalty | 20270301110000–20270301110999 | 54410 |
| rapor | 20270301111000–20270301111999 | 54411 |
| kabuk | 20270301112000–20270301112999 | 54412 |

## salon (salon, kampanya, ödeme)
Kardo: `/venue/sections` (Bölümler / Masalar), `/pos-settings/table-color-timers` (Masa Renkleri), `/campaigns/pos-campaigns` (Kampanyalar), `/discounts/happy-hours` (Happy Hour), `/discounts/timed-discounts` (Süreli İndirimler), `/pos-settings/discount-types` (İndirim Türleri), `/pos-settings/payment-methods` (Ödeme Yöntemleri), `/delivery-addresses` (Paket Servis Adresleri), `/pos-settings/pre-defined-notes` (Ön Tanımlı Notlar), `/staff-discounts` (Personel İndirimleri).
Bizde: salon/masa planı, kampanya, indirim, ödeme türü, paket servis bölgesi/adresi, hazır not sayfaları ve `apps/api/src` altındaki pos modülleri.

## cihaz (cihazlar, yazıcılar, ekranlar)
Kardo: `/pos-settings/devices` (Tanımlı Cihazlar), `/pos-settings/printers` (Yazıcılar), `/pos-settings/order-status-boards` (Numaratör Ekranları), `/pos-settings/receipt-templates` (Fiş Şablonları), `/pos-settings/pay-screen-sliders` (Arka Ekran Slider), `/pos-action-requests` (POS Onay Talepleri).
Bizde: kasa/terminal yönetimi, yazıcı ve yazdırma yönlendirme, fiş tasarımı, müşteri ekranı, sipariş durum ekranı, uzaktan onay (RemoteApproval) sayfaları; `apps/windows-branch` yalnız okunur, bu turda Windows koduna dokunma.

## qr (QR menü ve geri bildirim)
Kardo: `/pos-settings/qr-menu` (Menüler), `/pos-settings/qr-menu/feedback` (Geri Bildirimler), `/pos-settings/qr-menu/settings` (QR Ayarları), `/pos-settings/qr-menu/reports` (QR Raporları), `/complaints` (Şikayetler).
Bizde: QR menü, masadan sipariş, müşteri geri bildirimi/şikâyet sayfaları ve halka açık menü sayfası.

## ai (yapay zekâ ve entegrasyonlar)
Kardo: `/integrations/ai` (AI Ayarları: müşterinin kendi API anahtarı, sağlayıcı ve model seçimi), `/kardo-ai/asistan` (Kardo Asistan; yalnız ekranı incele, mesaj gönderme), `/kardo-ai/mcp` (Yapay Zekâ Bağlantısı; bağlantı ya da anahtar üretme), `/integrations/wegs-settings` (WEGS Ayarları), `/integrations/invoice-line-matches` (Fatura Satır Eşleşmeleri), `/integrations/delivery-requests` (Paket Siparişler).
Bizde: yapay zekâ/asistan özellikleri, entegrasyon ve bağlantı merkezi sayfaları, API erişimi (api-access), paket servis entegrasyonları. Öncelik: **müşterinin kendi yapay zekâ anahtarını girebilmesi** (sağlayıcı ve model seçimi, anahtarı sınama, mühürlü saklama, yalnız son 4 haneyi gösterme, anahtarı kaldırma, kullanım ve hata durumu) ve dış yapay zekâ araçlarının hesaba güvenli bağlanması (kapsamlı, iptal edilebilir erişim). Anthropic tarafı için `claude-api` becerisini oku. Gerçek sağlayıcı çağrısını testlerde sahte istemciyle sına.

## personel (personel yönetimi)
Kardo: `/shops` (Yönetici & Personel), `/settings/staff-roles` (Personel Rolleri), `/shifts` (Mesai Yönetimi), `/staff-trackings` (Personel Takip), `/staff/targets` (Hedefler), `/staff/notifications` (Personel Bildirimleri), `/staff/break-times` (Mola Süreleri), `/staff/leave-requests` (İzin Talepleri), `/staff/tasks` (Personel Görevleri), `/staff/restaurant-questionnaires` (Anket Soruları), `/staff/questionnaires` (Operasyon Anketleri), `/products/staff-points` (Personel Ürün Puanları), `/shift-qr` (Mesai / Mola QR).
Bizde: personel, rol/yetki, vardiya, giriş-çıkış, mola, izin, görev, hedef/prim, anket sayfaları. `apps/api/test/phone-manager.e2e-spec.ts` dosyasına dokunma. Bu alan büyük; en az üç alt ekibe böl.

## adisyon (adisyonlar, kasa, cari)
Kardo: `/accounting/receipts` (Adisyonlar), `/accounting/daily-summary` (Hesaplar), `/accounting/receipt-items` (Satılan Ürünler), `/accounting/transactions` (Ödemeler), `/accounting/receipt-amount-mismatches` (Tutar Hatalı Adisyonlar), `/accounting/product-pos-types` (Ürün KDV Oranları), `/accounting/register-closings` (Kasa Kapanışları), `/accounting/other-payments` (Diğer Ödemeler), `/accounting/reports` (Adisyon Raporları), `/customers` (Cari Hesap / Müşteriler ve müşteri ayrıntısı).
Bizde: adisyon listesi/ayrıntısı, ödeme hareketleri, gün sonu/kasa kapanışı, KDV, cari hesap/veresiye ve müşteri sayfaları.

## fatura (faturalar, tedarikçiler, giderler)
Kardo: `/accounting/suppliers` (Tedarikçiler), `/accounting/invoice-customers` (Müşteri İşletmeler), `/accounting/invoices` (Faturalar), `/accounting/tags` (Etiketler), `/accounting/income-invoices` (Satış Faturaları), `/accounting/expense-invoices` (Alış Faturaları), `/accounting/wegs-incoming-invoices` (WEGS Gelen Faturalar), `/accounting/fixed-costs` (Sabit Maliyetler), `/accounting/shop-accountings` (Personel Ödemeleri), `/accounting/invoice-items` (Fatura Kalemleri), `/accounting/product-costs` (Birim Maliyetler).
Bizde: fatura, tedarikçi, gider, sabit maliyet, personel ödemesi, maliyet sayfaları. Gerçek e-fatura gönderimi yok; mevcut sahte sağlayıcı deseni.

## stok
Kardo: `/warehouses` (Depolar), `/warehouse-transactions` (Depo Transferleri), `/stock/stock-units` (Stok Birimleri), `/stock/stock-item-categories` (Stoklu Ürün Kategorileri), `/stock/stock-items` (Stoklu Ürünler), `/stock/stock-inputs` (Stok Girişi), `/stock/stock-cards` (Stok Kartları), `/stock/stock-statuses` (Stok Durumu), `/stock/wasted-products` (Atık Ürünler), `/stock/own-recalls` (Parti Geri Çağırmaları), `/reports/stock-usages` (Stok Tüketimi), `/reports/stock-consumptions` (Stok Tüketim Raporu).
Bizde: stok, depo, reçete, sayım, fire, tedarik sayfaları ve ilgili API modülleri.

## loyalty (sadakat)
Kardo: `/loyalty/dashboard` (Genel Bakış), `/loyalty/setup` (Kurulum), `/loyalty/program` (Program Kurgusu), `/loyalty/settings` (Cüzdan Ayarları), `/loyalty/products` (Loyalty Ürünleri), `/loyalty/receipts` (Loyalty Adisyonları), `/loyalty/transactions` (Hareketler), `/loyalty/cards` (Müşteriler).
Bizde: sadakat/puan, müşteri kartı, cüzdan, kampanya sayfaları. Bizde yoksa baştan, modül kapısıyla yaz. Gerçek Apple/Google cüzdan kartı dış hesap ister; onu "yapılmadı" diye yaz, geri kalanını yap.

## rapor (raporlar ve gösterge paneli)
Kardo: menüde **Raporlar** grubunun dört alt grubu (Satış, Ürün, Finans, Çalışan raporları; menüde alt grupları açıp tüm `/reports/...` sayfalarını tek tek gez), `/` Anasayfa gösterge paneli (derin bağlantıyla açılmazsa menüden "Anasayfa"), `/franchises/revenue-report` (Ciro).
Bizde: panel ana sayfası (gösterge), tüm rapor sayfaları, dışa aktarma. Tarih aralığı kısayolları, karşılaştırma, kanal/saat/ödeme dağılımı, "stok nabzı" benzeri özetler, boş durum yönlendirmeleri dahil.

## kabuk (panel kabuğu, menü, ayarlar, yardım)
Kardo: sol menünün **gruplanması** (POS Ayarları, QR Menü, Entegrasyonlar, Personel Yönetimi, Muhasebe Kayıtları, Stok, Loyalty, AI, Raporlar; alt gruplar ve "YENİ" etiketi), menü daraltma, üst çubuk, ⌘K arama paleti, işletme/şube değiştirici, dil seçimi, bildirimler, sayfa başındaki "Rehber · 2 dk" yardımları, `/settings` ve tüm alt sayfaları (abonelik dahil; satın alma düğmelerine basma), `/guides` (Rehberler), `/support/tickets` (Kardo Destek; kayıt açma), `/yenilikler` (Yenilikler), e-posta doğrulama şeridi, yükleniyor ve boş durumlar, 360–390 px görünüm.
Bizde: `apps/web/src/layout/PanelLayout.tsx` (menü; `NavItem.models` ve `needsModule` desenleri korunur), üst çubuk, arama, ayarlar, yardım, sürüm notları sayfaları. Öncelik: **menüyü anlamlı gruplara ayır** (açılır gruplar, açık grup hatırlansın, etkin sayfanın grubu kendiliğinden açılsın, dar ekranda da çalışsın, işletme türü ve modül kapıları bozulmasın) ve ⌘K komut paleti. Menü dosyasının sahibi sensin; diğer ekipler menüye yalnız birer satır ekleyecek, grupları onların ekleyeceği sayfaları da karşılayacak biçimde kur (Sadakat, Yapay zekâ, QR menü, Stok, Muhasebe, Personel, Raporlar, Satış ekranı ayarları).
