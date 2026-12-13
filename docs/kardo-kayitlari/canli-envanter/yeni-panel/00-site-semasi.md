DURUM: tamam

# Kardo yeni yönetim paneli — site şeması

Bu dosya, yeni panelin (venue alan adındaki tek sayfa uygulaması) dokuz ajan kaydından (01–09), menü haritasından (00-menu-haritasi.md) ve eski panel dizininden (../00-dizin.md) derlenmiş yapı haritasıdır. Yeni gezinti yapılmadı. Kayıtlarda geçmeyen hiçbir şey eklenmedi; kayıtta olmayan bilgi "kayıtta yok", benim yorumum "çıkarım" diye işaretlidir. Kimlikler `<kimlik>` olarak yazıldı.

Kaynak gösterimi: "01 §1.2" = 01-pos-menu.md içindeki o bölüm; "09 Ciro" = 09 dosyasındaki o başlık. 00 = menü haritası, D = eski panel dizini (../00-dizin.md).

Kapsam notu: Klasörde 10-ek-numarator-fis-sablonlari.md ve 11-iliskiler-dogrulama.md dosyaları da var, ancak bu şema yazılırken ikisi de "DURUM: sürüyor" durumundaydı ve görev girdileri arasında değildi; bu şemaya alınmadı.

---

## 1. Genel mimari

### 1.1 Uygulama ve hesap
- Yeni panel eski panelden (kardopos.com/isletme) ayrı bir tek sayfa uygulaması; aynı hesap ve aynı veriyi kullanıyor. Eski panelin üst çubuğundaki "Hemen Dene" ile geçiliyor; yeni panelde profil menüsündeki "Eski panele dön" geri götürüyor (basılmadı). (00 başlık; 09 §5)
- Sayfa yolları İngilizce (tek istisna `/yenilikler`). (00; 09 Yenilikler)
- Kırıntı yolu her sayfada "Gösterge Paneli › <grup> › <sayfa> › <kayıt>" kalıbında. Bazı sayfalarda kırıntı menü grubundan farklı: QR Menü sayfaları "POS Ayarları" altında, Fatura Satır Eşleşmeleri "Muhasebe Kayıtları" altında, Personel Rolleri "Ayarlar" altında, Barkod Etiketleri ve Ürün Rapor Grupları yalnız "Gösterge Paneli" gösteriyor. (03 QR Menü; 06 Fatura Satır Eşleşmeleri; 04 Personel Rolleri; 01 §1.8, §1.10)

### 1.2 Çerçeve öğeleri
| öğe | konum | ne yapar | kaynak |
|---|---|---|---|
| Sol menü | sol | 106 giriş; açılır-kapanır gruplar (ayrıntı 1.3) | 00 |
| Restoran (şube) seçici | sol üst | açılır menü başlığı "Şubeler"; satırda baş harf avatarı + şube adı, seçilide onay işareti; şube ekleme seçeneği görülmedi | 09 §5 |
| Satış Ekranına Git | sol menünün en altı, düğme (bağlantı değil) | aynı sekmede eski Kardo web uygulamasının alan adındaki işletme giriş sayfasına (/isletme/giris) gider; oturum taşınmaz | 03 Satış Ekranına Git |
| E-posta doğrulama bandı | sol alt, menünün altında | başlık + e-posta + "Şimdi doğrula" (koşullu) | 09 §5 |
| Kullanıcı kartı → profil menüsü | sol alt | ad + e-posta başlığı; Hesap (→ /account); Eski panele dön; tema seçimi (açık / sistem / koyu); Çıkış Yap | 09 §5 |
| Kenar çubuğu aç/kapa | üst bar, en sol | menüyü daraltır | 09 §5; 05 Ortak |
| Kırıntı yolu | üst bar | bkz. 1.1 | 09 §5 |
| Kardo Asistan | üst bar | her sayfada sağdan açılan sohbet yan paneli | 09 §2 |
| Ara… (⌘K / Ctrl+K) | üst bar | ortada komut paleti "Sayfa ara…"; grup başlıklı liste, her satırda simge + sayfa adı + kısa açıklama; 112 sayfa + 12 grup başlığı; "Satış Ekranına Git" listede yok; Ayarlar grubundaki 10 sekme burada var (menüde yok) | 09 §5, "Arama kutusunun sunduğu tüm sayfalar" |
| Yardım (kulaklık) | üst bar | Kardo Asistan yardım penceresi (bağlama duyarlı "Bu sayfada: <rehber>", Tüm rehberler, Paneli tanı, İlk adımlar ilerlemesi, Destek talebi oluştur, WhatsApp'tan yazın, Destek taleplerim) | 09 §5 |
| Dil | üst bar (bayrak + kod) | 7 dil: Türkçe, English, Русский, Oʻzbekcha, Polski, Română, Srpski | 09 §5 |
| Bildirimler (zil) | üst bar | sağdan çekmece "Bildirimler"; en üstte koşullu e-posta doğrulama kartı; boşta "Bildirim yok" | 09 §5 |
| Rehber · N dk | çoğu sayfa başlığının yanında | etkileşimli tur başlatma kutusu; bitmemiş rehber noktası | 09 Rehberler; 05 Ortak |
| Toast bildirimleri | sağ üst | yeşil başarı, kırmızı hata | 06 Ortak; 07 Ortak |

### 1.3 Sol menü grupları (106 giriş)
Sıra, arama paletinin grup sırasından alındı; sol menü sırasının bununla aynı olduğu çıkarım (04, Personel İndirimleri'nin "Raporlar'ın altında" durduğunu söylüyor, bu sırayla uyumlu).

| grup | giriş sayısı | girişler | kaynak |
|---|---|---|---|
| Üst düzey (grupsuz, ilk blok) | 4 | Anasayfa, Kampanya, Ciro, POS Onay Talepleri | 00; 09 arama |
| POS Ayarları | 17 | Menü Yönetimi, Ürün Opsiyonları, Menü Slotları, Bölümler / Masalar, Masa Renkleri, Kampanyalar, Happy Hour, Süreli İndirimler, İndirim Türleri, Ödeme Yöntemleri, Paket Servis Adresleri, Ön Tanımlı Notlar, Tanımlı Cihazlar, Yazıcılar, Numaratör Ekranları, Fiş Şablonları, Arka Ekran Slider | 00 |
| QR Menü | 4 | Menüler, Geri Bildirimler, QR Ayarları, QR Raporları | 00 |
| Entegrasyonlar | 3 | AI Ayarları, WEGS Ayarları, Fatura Satır Eşleşmeleri | 00 |
| Personel Yönetimi | 12 | Yönetici & Personel, Personel Rolleri, Mesai Yönetimi, Personel Takip, Hedefler, Personel Bildirimleri, Mola Süreleri, İzin Talepleri, Personel Görevleri, Anket Soruları, Operasyon Anketleri, Personel Ürün Puanları | 00 |
| Üst düzey (ikinci blok) | 2 | Mesai / Mola QR, Cari Hesap / Müşteriler | 00; 09 arama |
| Muhasebe Kayıtları | 20 | Adisyonlar, Hesaplar, Satılan Ürünler, Ödemeler, Tutar Hatalı Adisyonlar, Ürün KDV Oranları, Tedarikçiler, Müşteri İşletmeler, Faturalar, Etiketler; alt başlık "Gelirler ›": Satış Faturaları; alt başlık "Giderler ›": Alış Faturaları, WEGS Gelen Faturalar, Sabit Maliyetler, Personel Ödemeleri, Fatura Kalemleri, Birim Maliyetler, Kasa Kapanışları, Diğer Ödemeler, Adisyon Raporları | 00 |
| Stok | 9 | Depolar, Depo Transferleri, Stok Birimleri, Stoklu Ürün Kategorileri, Stoklu Ürünler, Stok Girişi, Stok Kartları, Stok Durumu, Atık Ürünler | 00 |
| Kardo Loyalty (YENİ rozeti, tek giriş) | 1 | Kardo Loyalty | 00; 09 §1 |
| Kardo AI (YENİ rozeti) | 2 | Kardo Asistan, Yapay Zekâ Bağlantısı | 00 |
| Raporlar | 26 | Satış Raporları (8), Ürün Raporları (8), Finans Raporları (6), Çalışan Raporları (2), Stok (2) — tam liste bölüm 2.11'de | 00 |
| Üst düzey (son blok) | 6 | Personel İndirimleri, Rehberler, Kardo Destek, Yenilikler (YENİ), Satış Ekranına Git (düğme), Ayarlar | 00; 09 arama |

### 1.4 Yol aileleri
| yol öneki | içerik | modül (bölüm 2) |
|---|---|---|
| `/` | Anasayfa (pano), dönem parametreleri | Çerçeve ve üst düzey |
| `/products/...` | menü kategorileri, ürünler, POS görünümü, toplu fiyat, Excel fiyat, barkod etiketleri, tekrarlanan barkodlar, rapor grupları, ürün opsiyonları, menü slotları, personel ürün puanları | POS-Menü, Personel |
| `/venue/sections/...` | bölümler, masalar, kroki tasarımcısı | POS-Satış |
| `/pos-settings/...` | masa renkleri, indirim türleri, ödeme yöntemleri, ön tanımlı notlar, cihazlar, yazıcılar, numaratör ekranları, fiş şablonları, slider, QR menü sayfaları | POS-Satış, POS-Cihaz, QR Menü |
| `/campaigns/pos-campaigns/...` | POS kampanyaları ve koşulları | POS-Satış |
| `/discounts/...` | happy hour, süreli indirimler | POS-Satış |
| `/delivery-addresses` | paket servis müşterileri | POS-Satış |
| `/pos-action-requests` | POS onay talepleri | Çerçeve ve üst düzey |
| `/customers` | Cari Hesap / Müşteriler (POS müşterisi) | Çerçeve ve üst düzey |
| `/shops/...` | personel listesi ve personel detayı | Personel |
| `/shifts/...` | mesai takvimi, toplu giriş, çalışma saati raporu, planlama ayarları | Personel |
| `/staff-trackings` | personel giriş-çıkış (PDKS) | Personel |
| `/staff/...` | hedefler, bildirimler, mola süreleri, izin talepleri, görevler, anket soruları, operasyon anketleri | Personel |
| `/shift-qr` | mesai/mola QR kiosk ekranı | Çerçeve ve üst düzey |
| `/staff-discounts` | personel indirimleri | Çerçeve ve üst düzey |
| `/accounting/...` | adisyon, hesap, ödeme, KDV, cari, fatura, etiket, sabit gider, personel ödemesi, maliyet, kasa kapanışı, diğer ödemeler, adisyon raporları | Muhasebe |
| `/warehouses`, `/warehouse-transactions/...` | depolar, depo transferleri | Stok |
| `/stock/...` | birimler, stok kategorileri, stoklu ürünler ve alt sayfaları, stok girişi, sayım kartları, stok durumu, atık | Stok |
| `/reports/...` | 26 rapor + masa geçmişi | Raporlar |
| `/integrations/...` | AI ayarları, WEGS ayarları, fatura satır eşleşmeleri | Entegrasyonlar |
| `/kardo-ai/...` | Kardo Asistan ve Yapay Zekâ Bağlantısı tanıtımları | Kardo AI |
| `/loyalty/promo` | Kardo Loyalty tanıtımı | Çerçeve ve üst düzey |
| `/franchises/...` | şube gelir raporu, şube günlük raporu | Çerçeve ve üst düzey |
| `/settings/...` | işletme bilgileri/ayarları, POS onayları, personel rolleri, abonelik, ek paketler, kayıtlı kartlar, AI kredisi, AI - MCP, API, yıl sonu kampanyası | Ayarlar, Çerçeve |
| `/account/...` | kullanıcı profili ve güvenlik | Çerçeve ve üst düzey |
| `/guides` | rehberler | Çerçeve ve üst düzey |
| `/support/tickets` | destek talepleri | Çerçeve ve üst düzey |
| `/yenilikler/...` | yenilikler ve detayı | Çerçeve ve üst düzey |

### 1.5 Panelin dışında kalanlar
- **Satış (POS) ekranı:** yeni panelin içinde değil. "Satış Ekranına Git" düğmesi ve Anasayfa'daki "POS'a git" eski uygulamanın alan adındaki işletme giriş sayfasına gidiyor; orada ayrı e-posta + şifre girişi isteniyor (TR/EN dil seçici, "Şifremi unuttum?", "Beni Hatırla", Cloudflare bot denetimi, "Giriş", "Hemen Oluştur"). Satış ekranının kendisi görülmedi. (03 Satış Ekranına Git; 09 Anasayfa)
- **Mesai / Mola QR:** panel içinde ama panel çerçevesi olmadan tam sayfa kiosk ekranı olarak açılıyor. (04 Mesai / Mola QR)
- **Numaratör TV ekranı:** her numaratör ekranının TV'de açılacak bir bağlantısı olduğu form metninden anlaşılıyor; görülmedi. (03 Numaratör Ekranları)
- **Mobil uygulamalar ve cihazlar:** personel uygulaması (push bildirimi, görev, izin talebi, QR okutma), Kardo Boss (onay bildirimi), KardoPos cihazları, kiosk, POS uygulaması; hepsi panelin dışında, yalnız panelden yapılandırılıyor. (03 POS Onayları; 04 Personel Bildirimleri, Mesai / Mola QR)
- **Dış entegrasyonlar:** WEGS e-belge entegratörü, AI sağlayıcıları (Anthropic, OpenAI, xAI, Google), ChatGPT/Claude MCP bağlantısı, paket servis platformları, yazar kasa/ÖKC. (06; 09)

---

## 2. Tam sayfa ağacı

Sütun "menüde mi": "evet" = sol menüde ayrı giriş; "hayır" = menü dışı sayfa, alt yol ya da sorgu parametreli görünüm. Durum: tam görüldü / kısmen / kilitli / görülemedi.

### 2.1 Çerçeve ve üst düzey sayfalar
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Anasayfa (Gösterge Paneli) | `/` | rapor (pano) | evet | sol menü "Anasayfa"; logo | tam görüldü (çok şubeli "Şubeler" görünümü hariç) | 09 §4 Anasayfa |
| Anasayfa — dönem görünümü | `/?period=<dönem>&from=<tarih>&to=<tarih>` | görünüm | hayır | dönem seçici (Bugün … Diğer) | tam görüldü | 09 §4, Menü dışı sayfalar |
| Kampanya (yıl sonu abonelik teklifi) | `/settings/subscription/year-end-campaign` | tanıtım/kilit (teklif) | evet | sol menü "Kampanya"; Anasayfa kampanya bandı "Teklifimi gör" | kısmen (hiçbir düğmeye basılmadı) | 09 Kampanya |
| Ciro (Şube Gelir Raporu) | `/franchises/revenue-report` | rapor | evet | sol menü "Ciro" | tam görüldü (tek şube) | 09 §4 Ciro |
| Şube günlük raporu | `/franchises/daily-report` | rapor | hayır | Ciro tablosunda şube adı bağlantısı | görülemedi (açılmadı) | 09 Ciro |
| POS Onay Talepleri (Onay Talepleri) | `/pos-action-requests` | liste | evet | sol menü | kısmen (kayıt yok; satır işlemleri görülmedi) | 03 POS Onay Talepleri |
| Mesai / Mola QR | `/shift-qr` | görünüm (tam ekran kiosk) | evet | sol menü | tam görüldü | 04 Mesai / Mola QR |
| Mesai / Mola QR — mesai modu | `/shift-qr?mode=shift` | görünüm | hayır | "Mesai Giriş / Çıkış" düğmesi (varsayılan) | tam görüldü | 04 Mesai / Mola QR |
| Mesai / Mola QR — mola modu | `/shift-qr?mode=break` | görünüm | hayır | "Mola Başlat / Bitir" düğmesi | tam görüldü | 04 Mesai / Mola QR |
| Cari Hesap / Müşteriler | `/customers` | liste | evet | sol menü | kısmen (liste boş; sütunlar görülmedi) | 06 Cari Hesap / Müşteriler |
| POS müşterisi detayı (bakiye/veresiye hareketleri) | kayıtta yok | detay | hayır | kayıtta yok | görülemedi (müşteri yok) | 06 Cari Hesap / Müşteriler |
| Kardo Loyalty | `/loyalty/promo` | tanıtım/kilit | evet | sol menü (YENİ) | kilitli (yalnız tanıtım; modül kapalı) | 09 §1 |
| Personel İndirimleri | `/staff-discounts` | görünüm | evet | sol menü | kısmen (ürün kartı yok) | 04 Personel İndirimleri |
| Rehberler | `/guides` | liste (rehber kartları) | evet | sol menü; Yardım penceresi "Tüm rehberler" | tam görüldü (yalnız "Anasayfayı tanı" turu çalıştırıldı) | 09 Rehberler |
| Kardo Destek (Destek Talepleri) | `/support/tickets` | liste | evet | sol menü; Yardım penceresi "Destek taleplerim" | kısmen (liste boş) | 09 Kardo Destek |
| Destek talebi detayı | kayıtta yok | detay | hayır | kayıtta yok | görülemedi (talep yok) | 09 Kardo Destek |
| Yenilikler | `/yenilikler` | liste | evet | sol menü (YENİ) | tam görüldü | 09 Yenilikler |
| Yenilik detayı | `/yenilikler/<kimlik>` (okunur ad) | detay | hayır | satırdaki göz simgesi | tam görüldü | 09 Yenilikler |
| Satış Ekranına Git → eski uygulama giriş sayfası | eski uygulama alan adı, `/isletme/giris` | dış sayfa (giriş) | evet (düğme) | sol menü alt düğmesi; Anasayfa "POS'a git" | görülemedi (giriş sayfasında durduruldu) | 03 Satış Ekranına Git; 09 §5 |
| Ayarlar | `/settings` (→ `/settings/restaurant-info`) | ayar (yönlendirme) | evet | sol menü en altta | yönlendirme; hedef 2.12'de | 09 §3 |
| Hesap › Profil | `/account` | ayar | hayır | profil menüsü › Hesap | tam görüldü (hiçbir alan değiştirilmedi) | 09 §5 |
| Hesap › E-posta & Şifre (Güvenlik) | `/account/security` | ayar | hayır | Hesap sayfasındaki sekme | tam görüldü | 09 §5 |

### 2.2 POS Ayarları — Menü (kategori, ürün, opsiyon, slot)
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Menü Yönetimi (Liste görünümü, kategori ağacı) | `/products/categories` | liste (ağaç) | evet | POS Ayarları › Menü Yönetimi | tam görüldü | 01 §1.1 |
| Menü Yönetimi — POS görünümü | `/products/categories/pos?parent=<kimlik>[&cat=<kimlik>]` | görünüm (kutucuk ızgarası) | hayır | başlıktaki "POS" sekmesi; sayfa son görünümü hatırlıyor | tam görüldü | 01 §1.1.b |
| Menü Yönetimi — arşiv dahil | aynı yol `?show_archive=true` (POS görünümünde gözlendi) | görünüm | hayır | "Arşivi Göster" anahtarı | tam görüldü | 01 §1.1, §1.1.b |
| Kategori detayı (kategorideki ürünler) | `/products/categories/<kimlik>` | detay | hayır | ağaçta kategori adı | tam görüldü | 01 §1.2 |
| Ürün detayı | `/products/categories/<kimlik>/products/<kimlik>` | detay | hayır | kategori detayında ürün adı veya "Detayları göster" | tam görüldü | 01 §1.3 |
| Ürün detayı — Menü Ürünü (set menü) hali | aynı yol | detay (değişken düzen) | hayır | "Menü Ürünü" anahtarı açık ürün | tam görüldü | 01 §1.5 |
| Toplu Fiyat Düzenle (Tüm Ürünler) | `/products/categories/all-products` | düzenleyici (toplu, satır içi) | hayır | Menü Yönetimi › İşlemler › Toplu Fiyat Düzenle | tam görüldü | 01 §1.6 |
| Excel ile Toplu Fiyat Güncelleme (Toplu Fiyat Güncelle) | `/products/categories/bulk-update-prices` | tam sayfa form | hayır | İşlemler › Excel ile Toplu Fiyat Güncelleme | kısmen (dosya sonrası adım görülmedi) | 01 §1.7 |
| Barkod Etiketleri | `/products/barcode-labels` | düzenleyici (seçim + PDF) | hayır | İşlemler › Barkod Etiketleri | kısmen (PDF indirilmedi) | 01 §1.8 |
| Tekrarlanan Barkodlar | `/products/recurring-barcodes` | liste | hayır | İşlemler › Tekrarlanan Barkodlar | kısmen (yalnız boş hali) | 01 §1.9 |
| Ürün Rapor Grupları | `/products/report-groups` | liste | hayır | İşlemler › Ürün Rapor Grupları | tam görüldü | 01 §1.10 |
| Ürün Opsiyonları | `/products/product-variants` | liste | evet | POS Ayarları › Ürün Opsiyonları | tam görüldü | 01 §2.1 |
| Ürün Opsiyonları — sekme/arşiv görünümü | aynı yol, tür ve arşiv sorgu parametresi (adları kayıtta yok) | görünüm | hayır | Tümü / Zorunlu / Opsiyonel sekmeleri; "Aktif" / "Arşivlenenler dahil" | tam görüldü | 01 Ek (1.3'e) |
| Ürün opsiyonu detayı | `/products/product-variants/<kimlik>` | detay | hayır | listede satır veya detay simgesi | tam görüldü | 01 §2.3 |
| Menü Slotları | `/products/bundle-slots` | liste | evet | POS Ayarları › Menü Slotları | tam görüldü (boş hali hariç) | 01 §3.1 |
| Menü Slotları — arşiv dahil | aynı yol, arşiv sorgu parametresi (adı kayıtta yok) | görünüm | hayır | "Arşivi Göster" | tam görüldü | 01 §3.1 |
| Menü slotu detayı | `/products/bundle-slots/<kimlik>` | detay | hayır | listede satır/göz; menü ürünü detayında slot adı | tam görüldü | 01 §3.3 |

### 2.3 POS Ayarları — Salon, kampanya, indirim, ödeme, not
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Bölümler / Masalar | `/venue/sections` | liste | evet | POS Ayarları › Bölümler / Masalar | tam görüldü | 02 Bölümler / Masalar |
| Bölümler — arşiv dahil | `/venue/sections?show_archive=true` | görünüm | hayır | "Arşivi Göster" | tam görüldü | 02 Bölümler / Masalar |
| Bölüm detayı (masalar) | `/venue/sections/<kimlik>` | detay | hayır | bölüm adı veya göz simgesi | tam görüldü | 02 Bölüm detay sayfası |
| Kroki tasarımcısı (Tasarım görünümü) | `/venue/sections/<kimlik>/designer` | düzenleyici | hayır | listede ızgara simgesi "Tasarımı düzenle"; detayda "Tasarımı düzenle" | tam görüldü | 02 Kroki tasarımcısı |
| Masa Renkleri (Masa Renk Zamanlayıcıları) | `/pos-settings/table-color-timers` | liste | evet | POS Ayarları › Masa Renkleri | kısmen (kayıt yok; liste görülmedi) | 02 Masa Renkleri |
| Kampanyalar | `/campaigns/pos-campaigns` | liste | evet | POS Ayarları › Kampanyalar | tam görüldü | 02 Kampanyalar |
| Kampanya detayı (koşullar) | `/campaigns/pos-campaigns/<kimlik>` | detay | hayır | satırdaki göz simgesi | tam görüldü | 02 Kampanya detay sayfası |
| Happy Hour | `/discounts/happy-hours` | liste | evet | POS Ayarları › Happy Hour | tam görüldü | 02 Happy Hour |
| Süreli İndirimler | `/discounts/timed-discounts` | liste | evet | POS Ayarları › Süreli İndirimler | tam görüldü | 02 Süreli İndirimler |
| İndirim Türleri | `/pos-settings/discount-types` | liste | evet | POS Ayarları › İndirim Türleri | tam görüldü | 02 İndirim Türleri |
| İndirim Türleri — arşiv dahil | `/pos-settings/discount-types?show_archive=true` | görünüm | hayır | "Arşivi Göster" | tam görüldü (arşivde kayıt yoktu) | 02 İndirim Türleri |
| Ödeme Yöntemleri | `/pos-settings/payment-methods` | liste | evet | POS Ayarları › Ödeme Yöntemleri | tam görüldü | 02 Ödeme Yöntemleri |
| Ödeme Yöntemleri — arşiv dahil | `/pos-settings/payment-methods?show_archive=true` | görünüm | hayır | "Arşivi Göster" | tam görüldü | 02 Menü dışı sayfalar |
| Paket Servis Adresleri | `/delivery-addresses` | liste | evet | POS Ayarları › Paket Servis Adresleri | kısmen (kayıt yok; tablo görülmedi) | 02 Paket Servis Adresleri |
| Ön Tanımlı Notlar | `/pos-settings/pre-defined-notes` | liste | evet | POS Ayarları › Ön Tanımlı Notlar | tam görüldü | 02 Ön Tanımlı Notlar |
| Ön Tanımlı Notlar — arşiv dahil | `/pos-settings/pre-defined-notes?show_archive=true` | görünüm | hayır | "Arşivi Göster" | tam görüldü | 02 Menü dışı sayfalar |

### 2.4 POS Ayarları — Cihaz, yazıcı, numaratör, fiş, slider
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Tanımlı Cihazlar | `/pos-settings/devices` | liste | evet | POS Ayarları › Tanımlı Cihazlar | kısmen (kayıt yok) | 03 Tanımlı Cihazlar |
| Yazıcılar | `/pos-settings/printers` | liste | evet | POS Ayarları › Yazıcılar; Anasayfa İlk adımlar "Adisyon yazıcını bağla" | tam görüldü | 03 Yazıcılar |
| Yazıcılar — arşiv dahil | `/pos-settings/printers?show_archive=true` | görünüm | hayır | "Arşivi Göster" | tam görüldü | 03 Yazıcılar |
| Numaratör Ekranları | `/pos-settings/order-status-boards` | liste | evet | POS Ayarları › Numaratör Ekranları | kısmen (kayıt yok; KDS yazıcısı önkoşulu) | 03 Numaratör Ekranları |
| Numaratör TV ekranı (müşteriye dönük) | kayıtta yok | görünüm | hayır | her ekranın TV bağlantısı (form metninden çıkarım) | görülemedi | 03 Numaratör Ekranları |
| Fiş Şablonları | `/pos-settings/receipt-templates` | liste (üç kart sütunu) | evet | POS Ayarları › Fiş Şablonları | tam görüldü | 03 Fiş Şablonları |
| Fiş Şablonu Editörü | `/pos-settings/receipt-templates/<kimlik>` | düzenleyici | hayır | yeni şablon oluşturunca otomatik; şablon adı; ⋯ › Düzenle | kısmen (yalnız Rapor Fişi blokları) | 03 Fiş Şablonu Editörü |
| Arka Ekran Slider (başlık: Ödeme Ekranı Slider) | `/pos-settings/pay-screen-sliders` | liste | evet | POS Ayarları › Arka Ekran Slider | kısmen (kayıt yok) | 03 Arka Ekran Slider |

### 2.5 QR Menü
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Menüler (başlık: QR Menü) | `/pos-settings/qr-menu` | tanıtım/kilit | evet | QR Menü › Menüler | kilitli | 03 QR Menü |
| Geri Bildirimler | `/pos-settings/qr-menu/feedback` | tanıtım/kilit | evet | QR Menü › Geri Bildirimler | kilitli | 03 QR Menü |
| QR Ayarları | `/pos-settings/qr-menu/settings` | tanıtım/kilit | evet | QR Menü › QR Ayarları | kilitli | 03 QR Menü |
| QR Raporları | `/pos-settings/qr-menu/reports` | tanıtım/kilit | evet | QR Menü › QR Raporları | kilitli | 03 QR Menü |

⌘K aramasındaki kısa tanımlar (tek ipucu): Menüler = QR menü oluştur, düzenle, yayınla; Geri Bildirimler = anket sonuçları ve geri bildirim formları; QR Ayarları = konum, sosyal hesap ve masa QR ayarları; QR Raporları = tıklama ve saatlik raporlar. (03 Menü dışı sayfalar)

### 2.6 Entegrasyonlar
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| AI Ayarları | `/integrations/ai` | ayar | evet | Entegrasyonlar › AI Ayarları | kısmen (anahtar alanları ek paket olmadan pasif) | 06 AI Ayarları |
| WEGS Ayarları | `/integrations/wegs-settings` | ayar | evet | Entegrasyonlar › WEGS Ayarları; WEGS Gelen Faturalar "WEGS bağlantı ayarları" | tam görüldü (salt okunur; KASA/BANKA seçenekleri pasif) | 06 WEGS Ayarları |
| Fatura Satır Eşleşmeleri (başlık: Satır Eşleşmeleri) | `/integrations/invoice-line-matches` | liste | evet | Entegrasyonlar › Fatura Satır Eşleşmeleri; WEGS Ayarları "Satır eşleşmelerini yönet →" | kısmen (kayıt yok) | 06 Fatura Satır Eşleşmeleri |

### 2.7 Personel Yönetimi
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Yönetici & Personel (başlık: Personel Yönetimi) | `/shops` | liste | evet | Personel Yönetimi › Yönetici & Personel; Anasayfa "Ekibini ekle" | tam görüldü (boş hali hariç) | 04 Yönetici & Personel |
| Personel detayı › Genel Bakış | `/shops/<kimlik>` | detay | hayır | ad bağlantısı veya göz simgesi; Anasayfa "POS şifreni belirle" | tam görüldü | 04 Detay sayfası |
| Personel detayı › Hesap Ayarları | `/shops/<kimlik>/account` | detay (sekme) | hayır | detay sekmesi | tam görüldü | 04 Detay sayfası |
| Personel detayı › Kişisel Bilgiler | `/shops/<kimlik>/personal` | detay (sekme) | hayır | detay sekmesi | tam görüldü | 04 Detay sayfası |
| Personel detayı › Diğer Bilgiler | `/shops/<kimlik>/other` | detay (sekme) | hayır | detay sekmesi | tam görüldü | 04 Detay sayfası |
| Personel detayı › Shift Bilgileri | `/shops/<kimlik>/shifts` | detay (sekme, takvim) | hayır | detay sekmesi; Genel Bakış "Tümünü Gör" | tam görüldü | 04 Detay sayfası |
| Personel Rolleri | `/settings/staff-roles` | ayar (kart ızgarası) | evet | Personel Yönetimi › Personel Rolleri; Ayarlar sekme şeridi | tam görüldü | 04 Personel Rolleri |
| Mesai Yönetimi › Takvim | `/shifts` | görünüm (takvim Ay/Hafta/Gün) | evet | Personel Yönetimi › Mesai Yönetimi | tam görüldü (kayıt yok) | 04 Sekme 1 |
| Mesai Takvimi — liste görünümü | `/shifts?view=list` | görünüm | hayır | görünüm değiştirici (liste) | tam görüldü | 04 Sekme 1 |
| Mesai Yönetimi › Toplu Giriş | `/shifts/bulk` | düzenleyici (haftalık ızgara) | hayır | sekme; Takvim "Toplu Giriş" | kısmen (işlemlere basılmadı) | 04 Sekme 2 |
| Mesai Yönetimi › Çalışma Saati Raporu | `/shifts/report` | rapor | hayır | sekme | tam görüldü | 04 Sekme 3 |
| Mesai Yönetimi › Planlama Ayarları | `/shifts/settings` | ayar | hayır | sekme; İşletme Ayarları "Planlama Ayarları'nda düzenle" | tam görüldü (hiçbir şey kaydedilmedi) | 04 Sekme 4; 09 İşletme Ayarları |
| Planlama Ayarları › Haftalık şablonlar çapası | `/shifts/settings#roster-templates` | görünüm | hayır | Toplu Giriş › Şablonlar › "Şablonları yönet" | tam görüldü | 04 Sekme 2 |
| Haftalık şablon editörü | kayıtta yok | düzenleyici | hayır | şablon "Oluştur" sonrası açıldığı yazıyor | görülemedi | 04 Sekme 4 |
| Personel Takip | `/staff-trackings` | liste | evet | Personel Yönetimi › Personel Takip | kısmen (kayıt yok) | 04 Personel Takip |
| Hedefler — Aktif | `/staff/targets` | liste (kart ızgarası) | evet | Personel Yönetimi › Hedefler | kısmen (kart içeriği görülmedi) | 04 Hedefler |
| Hedefler — Süresi Doldu | `/staff/targets?bucket=deactive` | görünüm | hayır | sekme | kısmen | 04 Hedefler |
| Hedefler — Arşiv | `/staff/targets?bucket=archive` | görünüm | hayır | sekme | kısmen | 04 Hedefler |
| Personel Bildirimleri | `/staff/notifications` | liste | evet | Personel Yönetimi › Personel Bildirimleri | kısmen (liste görülmedi) | 04 Personel Bildirimleri |
| Mola Süreleri | `/staff/break-times` | liste | evet | Personel Yönetimi › Mola Süreleri | kısmen (liste görülmedi) | 04 Mola Süreleri |
| İzin Talepleri | `/staff/leave-requests` | liste | evet | Personel Yönetimi › İzin Talepleri; Anasayfa "İzin talepleri" | kısmen (liste görülmedi) | 04 İzin Talepleri |
| Personel Görevleri | `/staff/tasks` | liste | evet | Personel Yönetimi › Personel Görevleri | tam görüldü | 04 Personel Görevleri |
| Görev Raporu (tek görev) | `/staff/tasks/<kimlik>/report` | rapor | hayır | satır ⋯ › Görev Raporu; Genel Görev Raporu'nda göreve tıklama | tam görüldü | 04 Görev Raporu |
| Genel Görev Raporu | `/staff/tasks/general-reports` | rapor | hayır | "Genel Görev Raporu" düğmesi | tam görüldü | 04 Genel Görev Raporu |
| Anket Soruları (başlık: Anket Soru Bankası) | `/staff/restaurant-questionnaires` | liste | evet | Personel Yönetimi › Anket Soruları | tam görüldü | 04 Anket Soruları |
| Operasyon Anketleri | `/staff/questionnaires` | liste | evet | Personel Yönetimi › Operasyon Anketleri | tam görüldü | 04 Operasyon Anketleri |
| Anket Detayı | `/staff/questionnaires/<kimlik>` | detay | hayır | "Yeni Anket" sonrası otomatik; satır göz simgesi | kısmen (soru yanıtlama görülmedi) | 04 Anket Detayı |
| Personel Ürün Puanları | `/products/staff-points` | liste (satır içi düzenleme) | evet | Personel Yönetimi › Personel Ürün Puanları | tam görüldü (boş hali hariç) | 01 §4.1 |
| Personel Ürün Puanları — kategori süzgeci | `/products/staff-points?<kategori parametresi>` (adı kayıtta yok) | görünüm | hayır | KATEGORİ filtresi | tam görüldü | 01 §4.1 |

### 2.8 Muhasebe Kayıtları (adisyon, cari, fatura, gider)
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Adisyonlar | `/accounting/receipts` | liste | evet | Muhasebe Kayıtları › Adisyonlar | tam görüldü (tek kayıt; sayfalama görülmedi) | 05 Adisyonlar |
| Adisyonlar — açık süzgeçli | `/accounting/receipts?active=open` | görünüm | hayır | Hesaplar › "Açık Adisyonlar" | tam görüldü | 05 Menü dışı sayfalar |
| Adisyon Detayı | `/accounting/receipts/<kimlik>` | detay | hayır | Adisyonlar ve Satılan Ürünler göz simgesi; Masa geçmişi göz simgesi | kısmen (yalnız açık adisyon; ödeme satırı yok) | 05 Adisyon Detayı; 08 Masa geçmişi |
| Hesaplar | `/accounting/daily-summary` | rapor | evet | Muhasebe Kayıtları › Hesaplar | kısmen (yalnız boş hal) | 05 Hesaplar |
| Hesaplar — tarih parametreli | `/accounting/daily-summary?date_from=<değer>…` | görünüm | hayır | tarih seçimi adrese yazılır | kısmen | 05 Hesaplar |
| Satılan Ürünler | `/accounting/receipt-items` | liste | evet | Muhasebe Kayıtları › Satılan Ürünler; İndirim Raporları sebep bağlantısı | tam görüldü | 05 Satılan Ürünler; 08 İndirim Raporları |
| Ödemeler (başlık: Ödeme Hareketleri) | `/accounting/transactions` | liste | evet | Muhasebe Kayıtları › Ödemeler | kısmen (ödeme yok; sütunlar görülmedi) | 05 Ödemeler |
| Tutar Hatalı Adisyonlar | `/accounting/receipt-amount-mismatches` | liste | evet | Muhasebe Kayıtları › Tutar Hatalı Adisyonlar | kısmen (kayıt yok) | 05 Tutar Hatalı Adisyonlar |
| Ürün KDV Oranları | `/accounting/product-pos-types` | liste | evet | Muhasebe Kayıtları › Ürün KDV Oranları | tam görüldü | 05 Ürün KDV Oranları |
| Tedarikçiler | `/accounting/suppliers` | liste | evet | Muhasebe Kayıtları › Tedarikçiler | tam görüldü | 06 Tedarikçiler |
| Tedarikçiler — arşiv dahil | `/accounting/suppliers?show_archive=true` | görünüm | hayır | "Arşivi Göster" | tam görüldü | 06 Fatura detayı altı not |
| Tedarikçi detayı (cari ekstre) | `/accounting/suppliers/<kimlik>` | detay | hayır | ad bağlantısı veya göz; fatura detayında TEDARİKÇİ bağlantısı | tam görüldü | 06 Tedarikçi detayı |
| Tedarikçi KDV Raporu | `/accounting/suppliers/vat-report` | rapor | hayır | Tedarikçiler › "KDV Raporu" | kısmen (veri yok; "Tüm zamanlar" hatası) | 06 Tedarikçi KDV Raporu |
| Müşteri İşletmeler (başlık: Fatura Müşterileri) | `/accounting/invoice-customers` | liste | evet | Muhasebe Kayıtları › Müşteri İşletmeler | tam görüldü | 06 Müşteri İşletmeler |
| Müşteri İşletme detayı (cari ekstre) | `/accounting/invoice-customers/<kimlik>` | detay | hayır | göz simgesi; fatura detayında MÜŞTERİ bağlantısı | tam görüldü | 06 Müşteri İşletme detayı |
| Müşteri KDV Raporu | `/accounting/invoice-customers/vat-report` | rapor | hayır | Müşteri İşletmeler › "KDV Raporu" | kısmen (veri yok) | 06 Müşteri KDV Raporu |
| Faturalar | `/accounting/invoices` | liste | evet | Muhasebe Kayıtları › Faturalar | tam görüldü | 06 Faturalar |
| Faturalar — Onaysız sekmesi | `/accounting/invoices?approved_eq=false` | görünüm | hayır | sekme | tam görüldü | 06 Faturalar |
| Faturalar — Onaylı sekmesi | `/accounting/invoices?approved_eq=true` | görünüm | hayır | sekme | tam görüldü (boş) | 06 Faturalar |
| Faturalar — hızlı arama sonucu | `/accounting/invoices?q=<metin>` | görünüm | hayır | Hızlı Arama + "Filtrele" | tam görüldü | 06 Faturalar |
| Fatura detayı | `/accounting/invoices/<kimlik>` | detay | hayır | Faturalar/Satış/Alış listelerinde göz; cari hareketlerde göz | kısmen (yalnız taslak; onaylı görünüm yok) | 06 Fatura detayı |
| Etiketler | `/accounting/tags` | liste | evet | Muhasebe Kayıtları › Etiketler | tam görüldü | 06 Etiketler |
| Satış Faturaları | `/accounting/income-invoices` | liste | evet | Muhasebe Kayıtları › Gelirler › Satış Faturaları | tam görüldü | 06 Satış Faturaları |
| Yeni Satış Faturası | `/accounting/income-invoices/new` | tam sayfa form | hayır | "+ Satış Faturası Ekle" | tam görüldü (dosya ve AI okuma hariç) | 06 Yeni Satış Faturası |
| Alış Faturaları | `/accounting/expense-invoices` | liste | evet | Muhasebe Kayıtları › Giderler › Alış Faturaları | tam görüldü | 06 Alış Faturaları |
| Yeni Alış Faturası | `/accounting/expense-invoices/new` | tam sayfa form | hayır | "+ Alış Faturası Ekle" | tam görüldü (boş gönderim denenmedi) | 06 Yeni Alış Faturası |
| WEGS Gelen Faturalar | `/accounting/wegs-incoming-invoices` | liste | evet | Muhasebe Kayıtları › Giderler › WEGS Gelen Faturalar | kısmen (yapılandırma hatası; tablo görülmedi) | 06 WEGS Gelen Faturalar |
| Sabit Maliyetler (başlık: Sabit Giderler) | `/accounting/fixed-costs` | liste | evet | Giderler › Sabit Maliyetler | tam görüldü | 05 Sabit Maliyetler |
| Sabit Gider Detayı | `/accounting/fixed-costs/<kimlik>` | detay | hayır | satır göz simgesi | tam görüldü | 05 Sabit Maliyetler |
| Personel Ödemeleri | `/accounting/shop-accountings` | liste | evet | Giderler › Personel Ödemeleri | kısmen (kayıt yok; sütunlar görülmedi) | 05 Personel Ödemeleri |
| Personel Ödemeleri — filtreli görünüm | aynı yol, filtre sorgu parametreleri (adları kayıtta yok) | görünüm | hayır | filtreler adrese yansır | tam görüldü | 05 Personel Ödemeleri |
| Fatura Kalemleri | `/accounting/invoice-items` | rapor (kalem listesi) | evet | Giderler › Fatura Kalemleri | kısmen (yalnız onaylı faturalar; boş) | 06 Fatura Kalemleri |
| Birim Maliyetler (başlık: Ürün Maliyetleri) | `/accounting/product-costs` | liste | evet | Giderler › Birim Maliyetler | tam görüldü | 05 Birim Maliyetler |
| Ürün Maliyet Detayı | `/accounting/product-costs/<kimlik>` | detay | hayır | Birim Maliyetler göz/ürün adı; menü ürün detayı "Maliyet →" | tam görüldü ("Yeniden Hesapla" basılmadı) | 05 Birim Maliyetler; 01 §1.4 |
| Kasa Kapanışları | `/accounting/register-closings` | liste | evet | Giderler › Kasa Kapanışları | kısmen (kayıt yok) | 05 Kasa Kapanışları |
| Kasa kapanışı detayı ve onay akışı | kayıtta yok | detay | hayır | kayıtta yok | görülemedi | 05 Kasa Kapanışları |
| Diğer Ödemeler | `/accounting/other-payments` | rapor | evet | Giderler › Diğer Ödemeler | kısmen (veri yok) | 05 Diğer Ödemeler |
| Adisyon Raporları | `/accounting/reports` | rapor | evet | Giderler › Adisyon Raporları | kısmen (veri yok) | 05 Adisyon Raporları |

### 2.9 Stok
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Depolar | `/warehouses` | liste | evet | Stok › Depolar | tam görüldü (Arşivle onayı hariç) | 07 Depolar |
| Depo Transferleri | `/warehouse-transactions` | liste | evet | Stok › Depo Transferleri | tam görüldü (Faturalandır, Sil hariç) | 07 Depo Transferleri |
| Yeni Depo Transferi | `/warehouse-transactions/new` | düzenleyici (katalog + sepet) | hayır | "Yeni Transfer" | tam görüldü | 07 Depo Transferleri |
| Depo Transferini Düzenle | `/warehouse-transactions/<kimlik>/edit` | düzenleyici | hayır | satır ⋯ › Düzenle | tam görüldü (kaydedilmedi) | 07 Depo Transferleri |
| Stok Birimleri | `/stock/stock-units` | liste | evet | Stok › Stok Birimleri | tam görüldü | 07 Stok Birimleri |
| Stoklu Ürün Kategorileri | `/stock/stock-item-categories` | liste (sürükle-sırala) | evet | Stok › Stoklu Ürün Kategorileri | tam görüldü | 07 Stoklu Ürün Kategorileri |
| Stoklu Ürünler | `/stock/stock-items` | liste (kategori akordeonu) | evet | Stok › Stoklu Ürünler; Anasayfa kısayolu | tam görüldü (Dışa/İçe Aktar sonucu hariç) | 07 Stoklu Ürünler |
| Stoklu Ürünler — açık grup | `/stock/stock-items?<açık grup parametresi>` (adı kayıtta yok) | görünüm | hayır | Stoklu Ürün Kategorileri'nde kategori adı | tam görüldü | 07 Stoklu Ürün Kategorileri |
| Stoklu ürün detayı | `/stock/stock-items/<kimlik>` | detay | hayır | ad bağlantısı veya göz; Stok Durumu'nda ürün bağlantısı | kısmen (reçete/üretim bölümü kilitli) | 07 Stoklu ürün detay sayfası |
| Stok Hareketleri (Hareket Akışı) | `/stock/stock-items/<kimlik>/stock-movements` | rapor | hayır | detayda "Stok Hareketleri" | kısmen (hareket yok) | 07 Stok Hareketleri |
| Tüm Hareketler (hareket defteri) | `/stock/stock-items/<kimlik>/ledger` | rapor | hayır | Stok Hareketleri › "Tüm Hareketler" sekmesi | kısmen (boş) | 07 Tüm Hareketler |
| Stok Tüketimi (ürün bazlı) | `/stock/stock-items/<kimlik>/stock-usages` | rapor | hayır | detayda "Stok Tüketimi" | kısmen (boş) | 07 Stok Tüketimi (ürün bazlı) |
| Stok Girişi | `/stock/stock-inputs` | liste | evet | Stok › Stok Girişi | tam görüldü | 07 Stok Girişi |
| Stok girişi detayı | `/stock/stock-inputs/<kimlik>` | detay | hayır | ürün adı bağlantısı | tam görüldü (Sil onayı hariç) | 07 Stok Girişi |
| Stok Kartları (sayım) | `/stock/stock-cards` | liste (güne göre gruplu) | evet | Stok › Stok Kartları | tam görüldü | 07 Stok Kartları |
| Sayım kartı detayı | `/stock/stock-cards/<kimlik>` | detay | hayır | göz simgesi | kısmen (miktar girişi açılmadı) | 07 Stok Kartları |
| Sayım kartı — tüm depolar | `/stock/stock-cards/<kimlik>?multi=<değer>` | görünüm | hayır | "Tüm depolar" anahtarı | tam görüldü | 07 Stok Kartları |
| Hızlı Sayım | `/stock/stock-cards/<kimlik>/fast-control` | düzenleyici (barkod) | hayır | satır/detay ⋯ › Hızlı Sayım | kısmen (barkod girilmedi) | 07 Stok Kartları |
| Kontrol Et | `/stock/stock-cards/check/<YYYY-AA-GG>` | rapor | hayır | gün grubu veya detayda "Kontrol Et" | kısmen (Stokları Eşitle, İndir basılmadı) | 07 Stok Kartları |
| Stok Durumu | `/stock/stock-statuses` | rapor (satır içi düzenleme) | evet | Stok › Stok Durumu | tam görüldü (Stokları Sıfırla hariç) | 07 Stok Durumu |
| Stok Durumu — depo seçili | `/stock/stock-statuses?warehouse_id=<kimlik>` | görünüm | hayır | Depo filtresi | tam görüldü | 07 Stok Durumu |
| Stok Durumu — düzenleme modu | `/stock/stock-statuses?warehouse_id=<kimlik>&edit_mode=true` | görünüm (satır içi düzenleme) | hayır | "Düzenleme Modu" anahtarı + onay | tam görüldü (kaydedilmedi) | 07 Stok Durumu |
| Atık Ürünler | `/stock/wasted-products` | liste | evet | Stok › Atık Ürünler; Anasayfa kısayolu | tam görüldü | 07 Atık Ürünler |
| Toplu Atık Ekle | `/stock/wasted-products/bulk` | düzenleyici (katalog + sepet) | hayır | "Toplu Ekle" | tam görüldü | 07 Atık Ürünler |

### 2.10 Kardo Loyalty ve Kardo AI
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Kardo Asistan | `/kardo-ai/asistan` | tanıtım/kilit (tanıtım + kullanım bilgisi) | evet | Kardo AI › Kardo Asistan | tam görüldü (dolu sohbet hariç) | 09 §2 Kardo Asistan |
| Yapay Zekâ Bağlantısı | `/kardo-ai/mcp` | tanıtım/kilit | evet | Kardo AI › Yapay Zekâ Bağlantısı | kilitli (Kardo API paketi gerekiyor) | 09 §2 Yapay Zekâ Bağlantısı |

(Kardo Loyalty `/loyalty/promo` 2.1'de sayıldı.)

### 2.11 Raporlar
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Satış Adetleri | `/reports/sell-counts` | rapor | evet | Raporlar › Satış; Anasayfa kısayolu; Kategorilere Göre Satış kategori bağlantısı | tam görüldü (Paket sekmesi tablosu hariç) | 08 Satış Adetleri |
| Satış Adetleri — Paket Satışları sekmesi | `/reports/sell-counts?<aktif sekme>=delivery` (parametre adı kayıtta yok) | görünüm | hayır | sekme | kısmen (veri yok) | 08 Satış Adetleri |
| Satış Adetleri — kategori kırılımı | `/reports/sell-counts?group_by=category` | görünüm | hayır | Kırılım = Kategori | tam görüldü | 08 Satış Adetleri |
| Günlük Satışlar | `/reports/daily-sell-counts` | rapor | evet | Raporlar › Satış | tam görüldü | 08 Günlük Satışlar |
| Saatlik Satış Sayıları / Ciro | `/reports/sell-count-by-hour` | rapor (grafik + tablo) | evet | Raporlar › Satış; Anasayfa kısayolu | tam görüldü | 08 Saatlik |
| Saatlik — çizgi grafik | `/reports/sell-count-by-hour?chart_type=line` | görünüm | hayır | Çizgi Grafik düğmesi | tam görüldü | 08 Saatlik |
| Satış Grafikleri | `/reports/sell-count-graphics` | rapor (grafik) | evet | Raporlar › Satış | tam görüldü | 08 Satış Grafikleri |
| Satış Grafikleri — kırılım | `/reports/sell-count-graphics?dimension=<değer>` | görünüm | hayır | Kırılım açılır listesi | tam görüldü | 08 Satış Grafikleri |
| Kategorilere Göre Satış (Aralık) | `/reports/sell-counts-by-category` | rapor | evet | Raporlar › Satış | tam görüldü | 08 Kategorilere Göre Satış |
| Kategorilere Göre Satış — Karşılaştır | `/reports/sell-counts-by-category?mode=compare` | görünüm | hayır | sekme | tam görüldü | 08 Kategorilere Göre Satış |
| Kategorilere Göre Satış — Günler | `/reports/sell-counts-by-category?mode=days` | görünüm | hayır | sekme | tam görüldü | 08 Kategorilere Göre Satış |
| Kuver Raporları | `/reports/couvert-summary` | rapor | evet | Raporlar › Satış | tam görüldü | 08 Kuver Raporları |
| Kanal Raporu | `/reports/channel-breakdown` | rapor | evet | Raporlar › Satış; Anasayfa kısayolu | kısmen (veri yok) | 08 Kanal Raporu |
| Masa Raporları | `/reports/table-summary` | rapor | evet | Raporlar › Satış | tam görüldü | 08 Masa Raporları |
| Masa Raporları — Masa / Take Away sekmesi | `/reports/table-summary?tab=<değer>` | görünüm | hayır | sekme | tam görüldü | 08 Masa Raporları |
| Masa geçmişi | `/reports/table-summary/<kimlik>` | detay (rapor) | hayır | Masa Raporları satırında göz simgesi | tam görüldü | 08 Masa geçmişi |
| Seçim Grubu Satış Raporları | `/reports/product-variant-item-sales` | rapor | evet | Raporlar › Ürün | kısmen (veri yok) | 08 Seçim Grubu |
| Ürün Opsiyonu Raporları | `/reports/product-item-sales` | rapor | evet | Raporlar › Ürün | kısmen (veri yok) | 08 Ürün Opsiyonu |
| Menü Bileşeni Satış Raporları | `/reports/bundle-item-sales` | rapor | evet | Raporlar › Ürün | kısmen (veri yok) | 08 Menü Bileşeni |
| Opsiyon Raporları | `/reports/product-variant-sales` | rapor | evet | Raporlar › Ürün | kısmen (veri yok) | 08 Opsiyon Raporları |
| Silinen Ürün Raporları | `/reports/removed-products` | rapor | evet | Raporlar › Ürün | kısmen (veri yok) | 08 Silinen Ürün |
| Fiyat Değişiklikleri Raporu | `/reports/price-changes` | rapor | evet | Raporlar › Ürün | kısmen (veri yok) | 08 Fiyat Değişiklikleri |
| Personel Ürün Satış Sayıları | `/reports/staff-product-sales` | rapor | evet | Raporlar › Ürün | tam görüldü | 08 Personel Ürün |
| Personel Ürün Satış — ürün seçili | `/reports/staff-product-sales?<ürün kimlikleri>` | görünüm | hayır | Ürünler çoklu seçimi | tam görüldü | 08 Personel Ürün |
| Personel Kategori Satış Sayıları | `/reports/staff-category-sales` | rapor | evet | Raporlar › Ürün | tam görüldü | 08 Personel Kategori |
| Gelir & Gider Grafiği | `/reports/income-chart` | rapor (grafik) | evet | Raporlar › Finans | kısmen (veri yok) | 08 Gelir & Gider |
| Gelir & Gider — grafik türü | `/reports/income-chart?period=<değer>` | görünüm | hayır | Grafik Türü açılır listesi | tam görüldü | 08 Gelir & Gider |
| Ödeme Tipi Grafiği | `/reports/payment-type-chart` | rapor (grafik) | evet | Raporlar › Finans; Anasayfa kısayolu | kısmen (veri yok) | 08 Ödeme Tipi |
| Ödeme Yöntemi Karşılaştırma | `/reports/payment-method-comparison` | rapor | evet | Raporlar › Finans | kısmen (veri yok) | 08 Ödeme Yöntemi |
| Kasa Kapanış Giderleri | `/reports/register-expense-summary` | rapor | evet | Raporlar › Finans | kısmen (veri yok) | 08 Kasa Kapanış Giderleri |
| İndirim Raporları | `/reports/discount-summary` | rapor | evet | Raporlar › Finans | tam görüldü (alt liste boş döndü) | 08 İndirim Raporları |
| İkram ve Personel | `/reports/complimentary-items` | rapor | evet | Raporlar › Finans; Anasayfa kısayolu | kısmen (veri yok) | 08 İkram ve Personel |
| İkram ve Personel — Personel sekmesi | `/reports/complimentary-items?kind=staff` | görünüm | hayır | sekme | kısmen (veri yok) | 08 İkram ve Personel |
| Personel Satış Raporu | `/reports/staff-sales-summary` | rapor | evet | Raporlar › Personel | tam görüldü | 08 Personel Satış |
| Puan ile Satışlar | `/reports/point-sales` | rapor | evet | Raporlar › Personel | kısmen (veri yok) | 08 Puan ile Satışlar |
| Stok Tüketimi | `/reports/stock-usages` | rapor | evet | Raporlar › Stok | kısmen (veri yok) | 07 Stok Tüketimi (rapor) |
| Stok Tüketim Raporu | `/reports/stock-consumptions` | rapor | evet | Raporlar › Stok; Stok Tüketimi "Stok Tüketimleri" düğmesi | kısmen (veri yok) | 07 Stok Tüketim Raporu |
| Stok Tüketim Raporu — tarih ön ayarı | `/reports/stock-consumptions?date_gteq=<değer>` | görünüm | hayır | tarih seçimi | tam görüldü | 07 Stok Tüketim Raporu |

### 2.12 Ayarlar
| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| İşletme Bilgileri | `/settings/restaurant-info` | ayar | hayır | Ayarlar (yönlendirme hedefi); sekme; Abonelik "Ayarlara Git" | tam görüldü (değiştirilmedi) | 09 İşletme Bilgileri |
| İşletme Ayarları | `/settings/restaurant-settings` | ayar | hayır | Ayarlar sekmesi | tam görüldü (değiştirilmedi) | 09 İşletme Ayarları |
| POS Onayları | `/settings/pos-approvals` | ayar | hayır | Ayarlar sekmesi | tam görüldü (Kaydet basılmadı) | 09 POS Onayları |
| Abonelik | `/settings/subscription` | ayar | hayır | Ayarlar sekmesi | tam görüldü | 09 Abonelik |
| Ek Paketler (sekme adı: Ek Abonelikler) | `/settings/subscription/addons` | liste (katalog) | hayır | Ayarlar sekmesi; Abonelik "Kredi satın al", "Kendi anahtarımı kullan"; AI - MCP "API paketini ekle" | tam görüldü (satın alma hariç) | 09 Ek Abonelikler |
| Ek Paketler — kategori süzgeci | `/settings/subscription/addons?category=<değer>` | görünüm | hayır | kategori çipi | tam görüldü | 09 Ek Abonelikler |
| Paketlerim | `/settings/subscription/addons/mine` | liste | hayır | "Paketlerim (n)" alt sekmesi | tam görüldü | 09 Ek Abonelikler |
| Kayıtlı Kartlar | `/settings/subscription/saved-cards` | liste | hayır | Ayarlar sekmesi | kısmen (boş; Kart Ekle basılmadı) | 09 Kayıtlı Kartlar |
| AI Kredisi › Bakiye | `/settings/subscription/ai-credits` | ayar | hayır | Ayarlar sekmesi | tam görüldü | 09 AI Kredisi |
| AI Kredisi › Kullanım geçmişi | `/settings/subscription/ai-credits/usage` | liste | hayır | alt sekme; "Kredi hareketleri ›" | tam görüldü | 09 AI Kredisi |
| AI - MCP | `/settings/ai-mcp` | ayar | hayır | Ayarlar sekmesi | kısmen (bağlı asistan yok) | 09 AI - MCP |
| API Erişimi › API anahtarları | `/settings/api` | ayar | hayır | Ayarlar sekmesi | kısmen (Anahtar Oluştur basılmadı) | 09 API Erişimi |
| API › Kullanım | `/settings/api/usage` | rapor | hayır | alt sekme | kısmen (boş) | 09 API Erişimi |
| API › Yazma kayıtları | `/settings/api/writes` | liste | hayır | alt sekme | kısmen (boş) | 09 API Erişimi |
| API › Yenilikler | `/settings/api/changelog` | liste | hayır | alt sekme | tam görüldü | 09 API Erişimi |

---

## 3. Pencere envanteri

Tür kısaltması: Ç = sağdan açılan çekmece, M = ortada modal/onay penceresi, A = açılır menü / açılır kutu, S = satır içi düzenleyici, P = yan panel. "görülemedi" = düğme var, pencere açılmadı.

### 3.1 Çerçeve ve üst düzey
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Kardo Asistan yan paneli | P | üst bar "Kardo Asistan"; Kardo Asistan sayfasındaki "aç" düğmeleri | panelden soru sorma, belge ekleme, sesle yazma | 09 §2 |
| Asistan model seçimi | A | yan panel model düğmesi | yanıt modelini seçme | 09 §2 |
| Asistan "daha fazla soru" önerileri | A | yan panel öneri bağlantısı | hazır soru listesi | 09 §2 |
| Asistan Geçmiş | A | yan panel Geçmiş düğmesi | konuşma arama, Okunmamış süzgeci, sıralama (boş görüldü) | 09 §2 |
| Asistan belge ekleme / mikrofon | A | yan panel ataç ve mikrofon simgeleri | dosya ekleme, sesle giriş (denenmedi) | 09 §2 |
| Komut paleti (arama) | M | üst bar arama kutusu, ⌘K | 112 sayfaya atlama | 09 Arama kutusu |
| Bildirimler | Ç | üst bar zil | panel bildirimleri, koşullu e-posta doğrulama kartı (boş görüldü) | 09 §5 |
| Dil menüsü | A | üst bar dil düğmesi | arayüz dili (7 dil) | 09 §5 |
| Yardım penceresi (Kardo Asistan yardımı) | A | üst bar Yardım (kulaklık) | bu sayfanın rehberi, tüm rehberler, Paneli tanı, İlk adımlar, destek talebi oluştur, WhatsApp, destek taleplerim | 09 §5 |
| Şube seçici | A | sol üst restoran adı | şube değiştirme | 09 §5 |
| Profil menüsü | A | sol alt kullanıcı kartı | Hesap, Eski panele dön, tema, Çıkış Yap | 09 §5 |
| Rehber kutusu ve tur balonları | A | sayfalardaki "Rehber · n dk" düğmesi | Başlat/Atla, adım adım tanıtım | 07 Stok Birimleri; 09 Rehberler |
| Ortak tarih aralığı seçici | A | rapor ve liste tarih alanları | hazır aralık + iki aylık takvim, Temizle/Uygula | 07 Tüm Hareketler; 08 ortak |
| Kardo Loyalty'ye Abone Ol | M | Loyalty "Hemen Başla" / "Abone Ol" | abonelik başlatma — görülemedi | 09 §1 |
| Yeni Destek Talebi | Ç | Kardo Destek "Yeni Destek Talebi" | destek talebi açma | 09 Kardo Destek |
| Yeni Müşteri (Cari Hesap) | Ç | Cari Hesap / Müşteriler "Yeni Müşteri" | POS (cari) müşterisi tanımlama | 06 Cari Hesap |
| POS onay talebi işlemleri | kayıtta yok | — | talep onay/ret penceresi görülmedi | 03 POS Onay Talepleri |

### 3.2 POS Ayarları › Menü
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| İşlemler menüsü (7 öğe) | A | Menü Kategorileri "İşlemler" | toplu fiyat, Excel fiyat, barkod etiketi, tekrarlanan barkod, rapor grupları vb. sayfalara geçiş | 01 §1.1 |
| Yeni Kategori / Kategoriyi Düzenle | Ç | "Kategori Ekle", satır ⋯ › Düzenle, "Yeni Alt Kategori", POS görünümü "+ Yeni Kategori" | kategori tanımı (üst kategori dahil) | 01 §1.1 |
| Kategori/ürün ⋯ menüsü | A | satır ⋯ | Düzenle, Kopyala (onaysız), Arşivle | 01 §1.1–1.3 |
| Arşivle onayı | M | ⋯ › Arşivle | arşive alma onayı (geri getirilebilir) | 01 §1.1; 06 Tedarikçiler |
| Kategoriyi Taşı | M | POS görünümü ana kategori ⋯ › Taşı… | kategoriyi başka hedefe taşıma | 01 POS görünümü |
| Kategori KDV oranını güncelle | M | POS görünümü kategori işlemi | kategorideki tüm ürünlerin KDV oranını değiştirme | 01 POS görünümü |
| Yeni Ürün / Ürünü Düzenle | Ç | kategori detayı ürün ekle, ürün ⋯ › Düzenle | ürün temel alanları, Menü Ürünü anahtarı | 01 §1.2 |
| Opsiyon Ekle (ürüne özel opsiyon) | Ç | ürün detayı Opsiyonlar kartı | ürüne opsiyon bağlama/tanımlama | 01 Opsiyon Ekle |
| Ham Madde Ekle / Ham Maddeyi Düzenle | Ç | ürün detayı Reçete kartı | reçete satırı (stok kalemi, miktar, birim) | 01 Ham Madde Ekle |
| Ham madde sil onayı | M | reçete satırı sil | reçete satırını kaldırma | 01 §1.4 |
| Ek Barkod Ekle | Ç | ürün detayı Barkodlar kartı | ek barkod tanımı | 01 Ek Barkod Ekle |
| Satır içi fiyat / KDV düzenleyici | S | Toplu fiyat sayfası, POS görünümü hücreleri | fiyat ve KDV oranını yerinde değiştirme | 01 §1.5, POS görünümü |
| Bağlı (opsiyon) anahtarı | S | ürün detayı opsiyon satırı | ürün–opsiyon bağlantısını aç/kapa | 01 §1.4 |
| Yeni Rapor Grubu | Ç | Rapor Grupları "Ekle" | rapor grubu (ad, rapor türü) | 01 Rapor Grupları |
| Yeni Ürün Opsiyonu / Ürün Opsiyonunu Düzenle | Ç (geniş) | Ürün Opsiyonları "Ekle", ⋯ › Düzenle | seçim grubu ve öğeleri | 01 §2.2 |
| Malzeme ekle / Malzemeyi düzenle | Ç | ürün opsiyonu detayında öğe satırı | öğe başına stok düşümü | 01 §2.3 |
| Yeni Menü Slotu / Menü Slotunu Düzenle | Ç (geniş) | Menü Slotları "Slot Ekle", ürün detayı "Yeni Slot", slot "Bileşenleri yönet" | slot ve bileşenleri | 01 §3.2 |
| Menü slotu ekle (aramalı) | A | menü ürünü detayı Menü Slotları kartı | mevcut slotu ürüne bağlama | 01 §3.1 |
| Alternatif grup | A | menü ürünü detayı Menü Slotları kartı | slotları alternatif grupta toplama | 01 §3.1 |
| Kategoriye Toplu Uygula | M | Personel Ürün Puanları | kategorideki tüm ürünlere puan ayarı | 01 §4.1 |
| Satır içi puan düzenleyici | S | Personel Ürün Puanları hücreleri | ürün başına puan alanları | 01 §4.1 |

### 3.3 POS Ayarları › Salon, kampanya, indirim, ödeme
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Yeni Bölüm / Bölümü Düzenle | Ç | Bölümler "Ekle", ⋯ › Düzenle | oturma alanı adı | 02 Bölümler |
| Grid boyutu | M | Masa yerleşimi | satır × sütun ızgara seçimi | 02 Masalar |
| Yeni Masa / Masayı Düzenle | Ç | Masalar "Ekle" | masa adı | 02 Masalar |
| Toplu masa oluştur | M | Masalar | bir bölümde çok masa açma | 02 Masalar |
| Masa yerleşimi (kroki) penceresi | M | kroki tasarımcısında masa | genişlik, yükseklik, sandalye | 02 Kroki |
| Aksesuarı düzenle | M | kroki tasarımcısında aksesuar | boyut ve görünüm | 02 Kroki |
| Yeni Masa Renk Zamanlayıcısı | Ç | Masa Renkleri "Ekle" | süreye göre masa rengi | 02 Masa Renkleri |
| Yeni Kampanya / Kampanyayı Düzenle | Ç | Kampanyalar "Ekle", ⋯ › Düzenle | kampanya tanımı | 02 Kampanyalar |
| Kampanyayı sil | M | ⋯ › Sil | kalıcı silme onayı | 02 Kampanyalar |
| Yeni Kampanya Koşulu / Kampanya Koşulunu Düzenle | Ç | kampanya detayı | adım adım koşul kurma | 02 Kampanya koşulu |
| Yeni Happy Hour / düzenle | Ç | Happy Hour "Ekle" | gün-saat aralığına indirim | 02 Happy Hour |
| Happy hour sil | M | ⋯ › Sil | silme onayı | 02 Happy Hour |
| Yeni Süreli İndirim / düzenle | Ç | Süreli İndirimler "Ekle" | tarih aralıklı indirim | 02 Süreli İndirimler |
| İndirimi sil | M | ⋯ › Sil | silme onayı | 02 Süreli İndirimler |
| Yeni İndirim Türü | Ç | İndirim Türleri "Ekle" | tanımlı indirim | 02 İndirim Türleri |
| Yeni Ödeme Yöntemi | Ç | Ödeme Yöntemleri "Ekle" | ödeme yöntemi ve davranışı | 02 Ödeme Yöntemleri |
| Yeni Paket Servis Müşterisi | Ç | Paket Servis Müşterileri "Ekle" | müşteri ve adres | 02 Paket Servis Müşterileri |
| Yeni Ön Tanımlı Not | Ç | Notlar "Ekle" | hazır not metni | 02 Notlar |

### 3.4 POS Ayarları › Cihaz, yazıcı, fiş; Entegrasyonlar
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Yeni Tanımlı Cihaz | Ç | Tanımlı Cihazlar "Ekle" | cihaz tanımı | 03 Tanımlı Cihazlar |
| Yeni Yazıcı | Ç | Yazıcılar "Ekle" | yazıcı ve yönlendirme | 03 Yazıcılar |
| Yeni Numaratör Ekranı | Ç | Numaratör Ekranları "Ekle" | TV numaratör ekranı (KDS doğrulama kutusu dahil) | 03 Numaratör Ekranları |
| Yeni Şablon — <Tür> | M | Fiş Şablonları "Yeni Şablon" | şablon adı ile şablon açma | 03 Fiş Şablonları |
| Şablon ⋯ menüsü | A | şablon kartı ⋯ | düzenle/kopyala/sil türü işlemler (sil onayı görülemedi) | 03 Fiş Şablonları |
| Yeni Slider | Ç | Arka Ekran Slider "Ekle" | ödeme ekranı görseli | 03 Slider |
| Modelleri hakkında bilgi | A | AI Ayarları | ölçülmüş model tablosu | 06 AI Ayarları |
| Model sırasını yönet | M | AI Ayarları (pasif) | görev başına model sırası — görülemedi | 06 AI Ayarları |
| Eşleştirme Ekle | Ç | Fatura Satır Eşleşmeleri "Eşleştirme Ekle" | fatura satırı ↔ stok kartı eşleşmesi | 06 Fatura Satır Eşleşmeleri |
| Eklentiyi seç (Kendi AI anahtarı) | M | AI Ayarları | ek paket seçimi — görülemedi | 09 Görülemeyenler |

### 3.5 Personel
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Personel Ekle / düzenle | Ç | Yönetici & Personel "Personel Ekle" | personel hesabı ve rol | 04 Yönetici & Personel |
| Hesap Ayarları / Kişisel / Diğer Bilgiler düzenleme | Ç | detay sekmelerindeki düzenle düğmesi | sekme alanlarını düzenleme | 04 Detay sayfası |
| Yeni Mesai Ekle | Ç | Takvim, Shift Bilgileri "Yeni Mesai" | tek mesai | 04 Sekme 1 |
| Rol Ekle / rol düzenle | Ç | Personel Rolleri "Rol Ekle", kart | menü ve POS yetkileri | 04 Personel Rolleri |
| Personel Rolünü Sil | M | rol kartı sil | geri alınamaz silme onayı | 04 Personel Rolleri |
| Şablonlar menüsü | A | Toplu Giriş "Şablonlar" | haftayı şablon kaydet, analiz et, şablon uygula, şablonları yönet | 04 Sekme 2 |
| Yeni hızlı vardiya | Ç | Toplu Giriş "Hızlı vardiya", Planlama Ayarları | hazır saat aralığı | 04 Sekme 2, 4 |
| İstasyon ekle | Ç | Planlama Ayarları İstasyonlar | vardiya yeri | 04 Sekme 4 |
| Yeni kadro kuralı | Ç | Planlama Ayarları "Kural ekle" | gün/saat başı kişi sayısı | 04 Sekme 4 |
| Şablon ekle menüsü (boş şablon / geçmişten / haftayı kopyala) | A | Planlama Ayarları "Şablon ekle" oku | haftalık şablon oluşturma yolları | 04 Sekme 4 |
| Kayıt Ekle (PDKS) | Ç | Personel Takip | elle giriş-çıkış kaydı | 04 Personel Takip |
| Yeni Hedef | Ç | Hedefler "Hedef Ekle" | personel/ekip hedefi ve prim adımları | 04 Hedefler |
| Yeni Personel Bildirimi | Ç | Personel Bildirimleri "Bildirim Ekle" | personel uygulamasına bildirim | 04 Personel Bildirimleri |
| Yeni Mola Süre Aralığı | Ç | Mola Süreleri | mola aralığı | 04 Mola Süreleri |
| İzin Talebi Ekle | Ç | İzin Talepleri | izin kaydı | 04 İzin Talepleri |
| Yeni Görev / Görevi Düzenle | Ç | Personel Görevleri "Görev Ekle" | görev tanımı ve atama | 04 Personel Görevleri |
| Yeni Acil Görev | Ç | Personel Görevleri | ön ayarlı acil ekip görevi | 04 Personel Görevleri |
| Görev ⋯ menüsü / Görevi Kaldır | A + M | görev satırı ⋯ | Görev Raporu, Düzenle, kaldırma | 04 Personel Görevleri |
| Yeni Soru | Ç | Anket Soruları | soru metni ve ağırlık | 04 Anket Soruları |
| Soruyu Kaldır | M | soru satırı | kaldırma onayı | 04 Anket Soruları |

### 3.6 Muhasebe Kayıtları
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Ödeme Ekle | Ç | Adisyon Detayı "+ Ödeme Ekle" | adisyona elle ödeme | 05 Adisyon Detayı |
| Kalem kaldır / geri al | S | Adisyon Detayı kalem satırı | kalemi çıkarma ve geri alma | 05 Adisyon Detayı |
| Filtreler paneli | A | liste ve raporlarda "Filtreler" | ek süzgeçler | 05; 08 ortak |
| Yeni Ürün KDV Oranı / Ürün KDV Oranını Düzenle | Ç | Ürün KDV Oranları | KDV grubu | 05 Ürün KDV Oranları |
| KDV oranı sil onayı | M | ⋯ › Sil | silme | 05 Ürün KDV Oranları |
| Yeni Sabit Gider / Sabit Gider Düzenle | Ç | Sabit Maliyetler | düzenli gider | 05 Sabit Maliyetler |
| Sabit gider sil onayı | M | ⋯ › Sil | silme | 05 Sabit Maliyetler |
| Yeni Borç / Yeni Ödeme | Ç | Personel Ödemeleri | personele borç/ödeme kaydı | 05 Personel Ödemeleri |
| Yeni Kasa Kapanışı | Ç | Kasa Kapanışları | kapanış ve giderleri | 05 Kasa Kapanışları |
| Yeniden Hesapla | M | Ürün Maliyet Detayı | maliyeti yeniden hesaplama (basılmadı) | 05 Birim Maliyetler |
| Yeni Tedarikçi / düzenle | Ç | Tedarikçiler | tedarikçi kartı | 06 Tedarikçiler |
| Cari Hareketler ⋯ (tedarikçi) | A | tedarikçi detayı | Yeni Gider Faturası, Yeni Ödeme, Yeni İrsaliye, Excele Aktar | 06 Tedarikçi detayı |
| Cari Hareketler ⋯ (müşteri) | A | müşteri işletme detayı | Yeni Gelir Faturası, Yeni Tahsilat, Yeni İrsaliye, Excele Aktar | 06 Müşteri İşletme detayı |
| Yeni Fatura / Fatura Düzenle (ortak) | Ç | cari ⋯ menüleri, Faturalar "+ Fatura Ekle", fatura detayı Düzenle | fatura, ödeme, tahsilat, irsaliye | 06 Fatura formu |
| Fatura ⋯ menüsü | A | fatura satırı/detayı | Düzenle, Onayla, Fatura PDF, İrsaliye PDF, Sil | 06 Faturalar |
| Faturayı Sil | M | ⋯ › Sil | silme onayı | 06 Fatura detayı |
| Onayla | M | ⋯ › Onayla | fatura onayı — görülemedi | 06 Görülemeyenler |
| Yeni Fatura Müşterisi | Ç | Müşteri İşletmeler | müşteri işletme kartı | 06 Müşteri İşletmeler |
| Satış Faturasını Düzenle / Alış Faturasını Düzenle | Ç | Satış/Alış Faturaları satırı | tam sayfa formun alanları | 06 Satış/Alış Faturaları |
| Alan ekle menüsü | A | Yeni Satış/Alış Faturası | isteğe bağlı alanları açma | 06 Yeni Satış Faturası |
| AI ile Kalemleri Oku | M | Yeni Satış/Alış Faturası | yüklenen belgeden kalem okuma (denenmedi) | 06 Yeni Satış Faturası |
| Yeni Etiket | Ç | Etiketler | etiket adı ve rengi | 06 Etiketler |
| WEGS Filtreler | A | WEGS Gelen Faturalar | gelen e-belge süzgeci | 06 WEGS Gelen Faturalar |

### 3.7 Stok
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Yeni Depo / Depoyu Düzenle | Ç | Depolar "Depo Ekle" | depo ve satış deposu anahtarı | 07 Depolar |
| Yeni Stok Birimi / Stok Birimini Düzenle | Ç | Stok Birimleri | birim ve dönüşüm oranı | 07 Stok Birimleri |
| Yeni Stok Ürün Kategorisi | Ç | Stoklu Ürün Kategorileri | kategori adı | 07 Stoklu Ürün Kategorileri |
| Yeni Stok Ürünü / Stok Ürününü Düzenle | Ç | Stoklu Ürünler "Stok Ürünü Ekle" | stok kartı | 07 Stoklu Ürünler |
| Ürünlere Opsiyon Olarak Ekle | Ç | stoklu ürün ⋯ | stoklu ürünü menü ürünlerine opsiyon yapma | 07 Stoklu Ürünler |
| Stok Kartlarını İçe Aktar | M | "İçe Aktar" | Excel yükleme (yüklenmedi) | 07 Stoklu Ürünler |
| Yeni Maliyet Kaydı | M | stoklu ürün detayı "Maliyet Ekle" | maliyet geçmişine kayıt | 07 Stoklu ürün detay sayfası |
| Yeni Stok Girişi | Ç | Stok Girişi Ekle | depoya giriş | 07 Stok Girişi |
| Sepet satırı düzenleyici | S | Yeni Depo Transferi / Toplu Atık sepet kalemi | birim, miktar, birim fiyat, indirim | 07 Depo Transferleri |
| Düzenleme Modunu Aç | M | Stok Durumu "Düzenleme Modu" | elle düzeltme uyarısı | 07 Stok Durumu |
| Miktar satır içi düzenleyici | S | Stok Durumu düzenleme modunda kalem | miktar düzeltme | 07 Stok Durumu |
| Yeni Atık Kaydı / Atık Kaydını Düzenle | Ç | Atık Ürünler "Atık Ekle" | atık kaydı | 07 Atık Ürünler |
| Kaydedilmemiş değişiklikler var | M | Toplu Atık Ekle'de sepet doluyken çıkış | Kaydetmeden çık / İptal | 07 Atık Ürünler |
| Stokları Sıfırla, Stokları Eşitle, Sil/Arşivle onayları | M | ilgili düğmeler | görülemedi | 07 Görülemeyenler |

### 3.8 Raporlar
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Tarih seçici (A–G setleri, tek gün, çoklu gün) | A | her rapor | aralık seçimi ve sınırı | 08 Tarih seçici setleri |
| Tarih ekle takvimi | A | Kategorilere Göre Satış › Günler | en fazla 10 gün ekleme | 08 Kategorilere Göre Satış |
| Filtreler paneli | A | Satış Adetleri vb. "Filtreler" | kategori, ödeme, personel süzgeçleri | 08 Satış Adetleri |
| Kategori ağaç seçimi | A | rapor filtreleri | kategori/alt kategori seçme | 08 Satış Adetleri |
| Ürün / seçim grubu çoklu seçim | A | Personel Ürün, seçim grubu raporları | sunucudan aramalı seçim | 08 Personel Ürün |
| Ödeme yöntemi / entegrasyon çoklu seçim | A | finans raporları | süzgeç | 08 Ödeme Yöntemi |

### 3.9 Ayarlar
| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Etkin Diller çoklu seçim | A | İşletme Ayarları › Tercihler | dil listesi | 09 İşletme Ayarları |
| İzin Verilen İndirim Oranları | S | İşletme Ayarları › Ödeme | oran ekleme etiketleri | 09 İşletme Ayarları |
| Onaycı seçimi | A | POS Onayları | onaycı personel çoklu seçimi | 09 POS Onayları |
| Kart Ekle | M | Kayıtlı Kartlar | görülemedi | 09 Kayıtlı Kartlar |
| Anahtar Oluştur | M | API Erişimi | görülemedi | 09 API Erişimi |
| Satın Al / Ücretsiz Başla | M | Ek Paketler kartları | görülemedi | 09 Ek Abonelikler |
| Gelişmiş: API anahtarıyla bağlan | A (katlanır) | AI - MCP | bağlayıcı yapılandırma talimatları | 09 AI - MCP |
| Rehberler (2) | A | AI - MCP, API Erişimi | iki bağlantı rehberi | 09 AI - MCP |

---

## 4. Kayıt türleri (varlıklar)

Sütunlar: oluşturma yeri (sayfa › pencere) | ana alanlar (yalnız adlar) | listelendiği yer | detay sayfası | arşiv/silme | başvurduğu kayıtlar. "kayıtta yok" = dosyalarda bilgi yok.

### 4.1 Menü (POS Ayarları)
| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| Menü kategorisi | Menü Kategorileri › Yeni Kategori; POS görünümü "+ Yeni Kategori" | Kategori adı (çok dilli), Yazıcılar, Üst Kategori, Kategori Tipi, Etiket Yazdır, Rapor Grubu, POS Ekranında Göster, Kategori Fotoğrafı | Menü Kategorileri ağacı, POS görünümü sekmeleri | var (`/products/categories/<kimlik>`) | Arşivle (onaylı); Kopyala; en fazla 2 seviye | yazıcı, rapor grubu, üst kategori | 01 §1.1 |
| Ürün | kategori detayı › Yeni Ürün | Ürün Adı (çok dilli), Yazıcılar, Fiyat, Paket Servis Fiyatı, Ürün Tipi, KDV Grubu, Kategori, Etiket Yazdır, Menü Ürünü, Stoka Ekle, Dinamik Fiyatlandırma, Ürün Görseli | kategori detayı, POS görünümü, toplu fiyat, Personel Ürün Puanları, raporlar | var | Arşivle (onaylı); Kopyala (onaysız) | kategori, KDV grubu, yazıcı | 01 §1.2–1.3 |
| Ürüne özel opsiyon | ürün detayı › Opsiyon Ekle | Malzeme (opsiyon adı), Ek fiyat, Varsayılan, Stoklu Ürün, Stok Miktarı, Birim | ürün detayı Opsiyonlar kartı | yok | silme onayı (çöp simgesi) | ürün, stoklu ürün, stok birimi | 01 Opsiyon Ekle |
| Reçete satırı (ham madde) | ürün detayı › Ham Madde Ekle | Stok Kalemi, Miktar, Birim | ürün detayı Reçete kartı; stoklu ürün detayı "Kullanılan Ürünler" | yok | kalıcı silme (onaylı) | ürün, stoklu ürün, stok birimi | 01 Ham Madde Ekle; 07 detay |
| Ek barkod | ürün detayı › Ek Barkod Ekle | Yeni barkod (iç barkod üretici) | ürün detayı; Tekrarlanan Barkodlar | yok | kayıtta yok | ürün | 01 Ek Barkod Ekle |
| Ürün fiyat geçmişi | fiyat değişikliğiyle kendiliğinden (çıkarım) | kayıtta yok | Fiyat Değişiklikleri Raporu | yok | — | ürün | 08 Fiyat Değişiklikleri |
| Rapor grubu | Rapor Grupları › Yeni Rapor Grubu | Ad, Rapor Türü | Rapor Grupları | kayıtta yok | kayıtta yok | kategori (Rapor Grubu alanı) | 01 Rapor Grupları |
| Ürün opsiyonu (seçim grubu) | Ürün Opsiyonları › Yeni Ürün Opsiyonu | ad, seçim kuralı (tek/çoklu), öğeler | Ürün Opsiyonları | var | Arşivle | ürün (bağlantı), opsiyon öğesi | 01 §2 |
| Opsiyon öğesi | ürün opsiyonu çekmecesi | öğe adı, ek fiyat (çıkarım) | ürün opsiyonu detayı | yok | kayıtta yok | ürün opsiyonu | 01 §2.2 |
| Öğe malzemesi | ürün opsiyonu detayı › Malzeme ekle | stoklu ürün, miktar, birim | ürün opsiyonu detayı; stoklu ürün detayı "Ürün Opsiyonları" | yok | kayıtta yok | opsiyon öğesi, stoklu ürün | 01 §2.3; 07 detay |
| Ürün–opsiyon bağlantısı | ürün detayı (Bağlı anahtarı) | bağlı/değil | ürün detayı | yok | anahtarla kaldırma | ürün, ürün opsiyonu | 01 §1.4 |
| Menü slotu | Menü Slotları › Yeni Menü Slotu | ad, bileşenler | Menü Slotları; menü ürünü detayı | var | Arşivle; Kopyala | bileşen ürünler | 01 §3 |
| Slot bileşeni | menü slotu çekmecesi "Bileşenleri yönet" | ürün | slot detayı Bileşenler kartı | yok | kayıtta yok | ürün | 01 §3.3 |
| Ürün–slot bağlantısı ve alternatif grup | menü ürünü detayı › Menü slotu ekle / Alternatif grup | slot, grup | menü ürünü detayı Menü Slotları kartı | yok | kayıtta yok | menü ürünü, menü slotu | 01 §3.1 |
| Personel ürün puanı | Personel Ürün Puanları (satır içi, Kategoriye Toplu Uygula) | Kaç Puan İle Ücretsiz Alınır, personel alabilir ve benzeri puan alanları | Personel Ürün Puanları; Puan ile Satışlar raporu | yok | — | ürün, kategori | 01 §4.1; 08 Puan ile Satışlar |

### 4.2 Salon, kampanya, indirim, ödeme
| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| Bölüm (oturma alanı) | Bölümler › Yeni Bölüm | Oturma Alanı Adı | Bölümler | var (masalar) | kayıtta yok | — | 02 Bölümler |
| Masa | bölüm › Yeni Masa / Toplu masa oluştur | Masa Adı | bölüm detayı; Masa Raporları | Masa geçmişi (rapor) | kayıtta yok | bölüm | 02 Masalar; 08 Masa geçmişi |
| Kroki yerleşimi ve aksesuar | kroki tasarımcısı | ızgara boyutu, masa genişlik/yükseklik/sandalye, aksesuar boyutu | kroki tasarımcısı | — | kayıtta yok | bölüm, masa | 02 Kroki |
| Masa renk zamanlayıcısı | Masa Renkleri › Yeni Masa Renk Zamanlayıcısı | Renk, Süre (dakika) | Masa Renkleri | yok | kayıtta yok | — | 02 Masa Renkleri |
| Kampanya | Kampanyalar › Yeni Kampanya | Kampanya Başlığı, Açıklaması, Başlangıç/Bitiş Tarihi, Günlük Saat Aralığı | Kampanyalar | var | kalıcı Sil (onaylı); liste "Arşivi Göster" de taşıyor | — | 02 Kampanyalar |
| Kampanya koşulu | kampanya detayı › Yeni Kampanya Koşulu | başlık, İndirim Türü, tutar/yüzde, Birincil Ürün (miktar, ürün/kategori), İkincil Ürün | kampanya detayı | yok | kayıtta yok | ürün, kategori | 02 Kampanya koşulu |
| Happy hour | Happy Hour › Yeni Happy Hour | Başlık, Başlama/Bitiş Tarihi, İndirim Türü, yüzde/tutar, Ürün veya Kategori, Haftalık Program | Happy Hour | kayıtta yok | Sil (onaylı) | ürün, kategori | 02 Happy Hour |
| Süreli indirim | Süreli İndirimler › Yeni Süreli İndirim | Başlık, Başlama/Bitiş (tarih+saat), İndirim Türü, değer, Ürün veya Kategori | Süreli İndirimler | kayıtta yok | Sil (onaylı) | ürün, kategori | 02 Süreli İndirimler |
| İndirim türü | İndirim Türleri › Yeni İndirim Türü | Adı, İndirim Türü (Yüzde/Birim), Miktar | İndirim Türleri; İndirim Raporları | yok | kayıtta yok | — | 02 İndirim Türleri |
| Ödeme yöntemi | Ödeme Yöntemleri › Yeni Ödeme Yöntemi | Ödeme Yöntemi, Pos Ödeme Tipi, Pos Çıktısı, para çekmecesi, Para Üstü Hesaplayıcı, Entegrasyon olmadan kapatılabilsin | Ödeme Yöntemleri; Ödeme Ekle; finans raporları | yok | Arşivle (sistem yöntemleri hariç, çıkarım) | — | 02 Ödeme Yöntemleri |
| Paket servis müşterisi (+ adresleri) | Paket Servis Müşterileri › Yeni Paket Servis Müşterisi | Ad Soyad, Telefon, Adresler (Adres Adı, İletişim Numarası, Adres, Adres Açıklaması) | Paket Servis Müşterileri | kayıtta yok | kayıtta yok | — | 02 Paket Servis Müşterileri |
| Ön tanımlı not | Notlar › Yeni Ön Tanımlı Not | Not Metni | Notlar | yok | Arşivle (görülemedi) | — | 02 Notlar |

### 4.3 Cihaz, yazıcı, fiş, onay
| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| Tanımlı cihaz | Tanımlı Cihazlar › Yeni Tanımlı Cihaz | Aktivasyon Kodu, Cihaz Adı | Tanımlı Cihazlar; POS Onayları bildirim cihazları | kayıtta yok | kayıtta yok | — | 03 Tanımlı Cihazlar |
| Yazıcı / mutfak ekranı | Yazıcılar › Yeni Yazıcı | Yazıcı Adı, Tür, Yazıcı Tipi, Bağlantı Türü, Bağlantı Noktası, Satır Genişliği | Yazıcılar; kategori/ürün Yazıcılar alanı | yok | Arşivle (görülemedi) | — | 03 Yazıcılar |
| Numaratör ekranı | Numaratör Ekranları › Yeni Numaratör Ekranı | Ad, Tema, hazır numara süresi, ses, Aktif | Numaratör Ekranları | kayıtta yok | Sil (görülemedi) | yazıcı (Mutfak Ekranı) | 03 Numaratör Ekranları |
| Fiş şablonu | Fiş Şablonları › Yeni Şablon | Şablon Adı + şablon düzeni | Fiş Şablonları | düzenleyici | ⋯ menüsü (sil görülemedi); Varsayılana Dön | işletme logosu | 03 Fiş Şablonları |
| Slider görseli | Arka Ekran Slider › Yeni Slider | Görsel / Video, Gösterim Süresi | Arka Ekran Slider | yok | kayıtta yok | — | 03 Slider |
| POS onay talebi | POS'ta onaya düşen işlemden (panelden oluşturulmaz) | işlem, tutar, personel (ayrıntı kayıtta yok) | POS Onay Talepleri; Anasayfa | kayıtta yok | — | POS onay kuralı, personel | 03 POS Onay Talepleri; 09 POS Onayları |
| POS onay kuralı ve onaycılar | POS Onayları sayfası | 7 işlem anahtarı + eşik tutarları, Onaycılar, SMS süresi, Bildirimler, KardoPos cihazları | POS Onayları | — | — | personel, tanımlı cihaz | 09 POS Onayları |

### 4.4 Personel
| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| Personel | Yönetici & Personel › Personel Ekle | Personel Adı, Soyadı, E-Posta, Pozisyon, Personel Rolü, İşe Başlama Tarihi, Toplam Mola Süresi, Günlük Ücretsiz İçecek, Satış Ekranı PIN Kodu, Mesai Aktif, Çalışma şekli | Yönetici & Personel; tüm personel seçicileri | var (5 sekme) | kayıtta yok | personel rolü | 04 Yönetici & Personel |
| Personel kişisel/diğer bilgileri | personel detayı sekmeleri | Kişisel Bilgiler, Adres Bilgileri, Banka Bilgileri vb. | personel detayı | — | — | personel | 04 Detay sayfası |
| Personel rolü | Personel Rolleri › Rol Ekle | Rol Adı + 106 yetki anahtarı | Personel Rolleri | çekmece | Personel Rolünü Sil (geri alınamaz) | — | 04 Personel Rolleri |
| Mesai (vardiya) | Takvim / Shift Bilgileri › Yeni Mesai Ekle; Toplu Giriş | Personel, Tarih, saatler | Takvim, liste görünümü, Shift Bilgileri, Çalışma Saati Raporu | yok | kayıtta yok | personel, hızlı vardiya, istasyon | 04 Sekme 1–3 |
| İstasyon | Planlama Ayarları › İstasyon ekle | ad | Planlama Ayarları | yok | Arşiv (Arşivi Göster) | — | 04 Sekme 4 |
| Hızlı vardiya | Planlama Ayarları / Toplu Giriş › Yeni hızlı vardiya | Ad, saat aralığı | Planlama Ayarları; Toplu Giriş şeridi | yok | Arşiv | — | 04 Sekme 2, 4 |
| Kadro kuralı | Planlama Ayarları › Yeni kadro kuralı | gün, saat aralığı, kişi sayısı | Planlama Ayarları | yok | Arşiv | istasyon (çıkarım) | 04 Sekme 4 |
| Haftalık şablon | Planlama Ayarları › Şablon ekle; Toplu Giriş › Şablonlar | kayıtta yok | Planlama Ayarları | editör görülemedi | Arşiv | personel, hızlı vardiya | 04 Sekme 4 |
| Vardiya kuralları | Planlama Ayarları | haftalık/günlük en fazla saat, dinlenme, üst üste gün; Uyar/Engelle | Planlama Ayarları; İşletme Ayarları özet kartı | — | — | — | 04 Sekme 4; 09 İşletme Ayarları |
| PDKS kaydı (giriş-çıkış) | Personel Takip › Kayıt Ekle; Mesai / Mola QR | Personel, Tarih ve Saat | Personel Takip | yok | kayıtta yok | personel | 04 Personel Takip |
| Hedef (+ prim adımları) | Hedefler › Yeni Hedef | Hedef Türü, Tarih aralığı, Ürünler/Kategoriler/Ödeme Yöntemleri/Abonelik Paketleri, Personeller | Hedefler (Aktif / Süresi Doldu / Arşiv) | yok | Arşiv sekmesi | ürün, kategori, ödeme yöntemi, personel | 04 Hedefler |
| Personel bildirimi | Personel Bildirimleri › Yeni Personel Bildirimi | Bildirim Türü, Personeller, başlık/metin | Personel Bildirimleri | yok | kayıtta yok | personel | 04 Personel Bildirimleri |
| Mola süre aralığı | Mola Süreleri › Yeni Mola Süre Aralığı | Vardiya Süresi alt/üst sınır, mola süresi | Mola Süreleri | yok | kayıtta yok | — | 04 Mola Süreleri |
| İzin | İzin Talepleri › İzin Talebi Ekle; personel uygulaması | Personel, İzin türü, İzin zamanı, açıklama | İzin Talepleri; Anasayfa | yok | kayıtta yok | personel | 04 İzin Talepleri |
| Görev | Personel Görevleri › Yeni Görev / Yeni Acil Görev | Başlık, Açıklama, Görev Türü, Hedef, Saat/Tarih/plan, Personel/Roller, Yanıt/Fotoğraf zorunlu, Acil görev | Personel Görevleri; görev raporları | Görev Raporu | Görevi Kaldır | personel, rol | 04 Personel Görevleri |
| Anket sorusu | Anket Soruları › Yeni Soru | Soru Metni, Ağırlık | Anket Soru Bankası | yok | Soruyu Kaldır | — | 04 Anket Soruları |
| Operasyon anketi oturumu | Operasyon Anketleri › Yeni Anket | tarih, yanıtlar, puan | Operasyon Anketleri | var | kayıtta yok | anket sorusu | 04 Operasyon Anketleri |

### 4.5 Muhasebe, cari, fatura
| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| Adisyon | POS satış ekranı (panelde oluşturulmaz) | masa, personel, kalemler, ödemeler, durum (açık/kapalı) | Adisyonlar, Hesaplar, Tutar Hatalı Adisyonlar, Masa geçmişi | var | kayıtta yok | masa, personel, POS müşterisi | 05 Adisyonlar |
| Adisyon kalemi | POS; Adisyon Detayı'nda kaldır/geri al | ürün, miktar, fiyat, indirim | Satılan Ürünler; Adisyon Detayı; satış raporları | adisyon üzerinden | kaldır/geri al | adisyon, ürün | 05 Satılan Ürünler |
| Ödeme | POS; Adisyon Detayı › Ödeme Ekle | Ödeme Yöntemi, Tutar, Not | Ödemeler (Ödeme Hareketleri); Adisyon Detayı | yok | kayıtta yok | adisyon, ödeme yöntemi | 05 Ödemeler |
| Ürün KDV oranı (KDV grubu) | Ürün KDV Oranları › Yeni Ürün KDV Oranı | Ad, Vergi Oranı, Pos Sırası | Ürün KDV Oranları; ürün KDV Grubu alanı | yok | Sil (onaylı) | — | 05 Ürün KDV Oranları |
| Tedarikçi | Tedarikçiler › Yeni Tedarikçi | Ad, İletişim Kişisi, Telefon, Faks, E-posta, Adres, Şehir, Vergi Dairesi, Vergi No, Etiketler | Tedarikçiler; tedarikçi seçicileri | var (cari ekstre) | yalnız Arşivle (onaylı) | — | 06 Tedarikçiler |
| Müşteri işletme (fatura müşterisi) | Müşteri İşletmeler › Yeni Fatura Müşterisi | tedarikçiyle aynı alanlar | Müşteri İşletmeler | var (cari ekstre) | Arşivle | — | 06 Müşteri İşletmeler |
| POS (cari hesap) müşterisi | Cari Hesap / Müşteriler › Yeni Müşteri | Ad, Soyad, Telefon, Negatif Bakiyeye İzin Ver | Cari Hesap / Müşteriler | görülemedi | kayıtta yok | — | 06 Cari Hesap |
| Fatura (gelir, gider, ödeme, tahsilat, irsaliye) | Yeni Fatura çekmecesi; Yeni Satış/Alış Faturası tam sayfa | Karşı Taraf, Fatura Türü, Ödeme Yöntemi, tedarikçi/alıcı, Fatura No, Tarih, Ödeme Tarihi, Açıklama, ÖTV, İskonto, KDV Tutarı, Genel Toplam, Fatura Eki, Kalemler | Faturalar, Satış/Alış Faturaları, cari hareketler | var | Faturayı Sil (onaylı); Arşivi Göster | tedarikçi, müşteri işletme, şube, etiket, stoklu ürün | 06 Fatura formu |
| Fatura kalemi | fatura formu "+ Stoklu Ürün Ekle" | Stok Kartı, Miktar, Birim, Birim Fiyat, KDV % | fatura detayı; Fatura Kalemleri (yalnız onaylı) | fatura üzerinden | formdan kaldırma | fatura, stoklu ürün, stok birimi | 06 Fatura formu, Fatura Kalemleri |
| Etiket | Etiketler › Yeni Etiket | Etiket Adı, Yön, Renk | Etiketler; fatura formları | yok | kayıtta yok | — | 06 Etiketler |
| Sabit gider | Sabit Maliyetler › Yeni Sabit Gider | Tedarikçi, Açıklama, Periyot, Fiyatlandırma, Tutar, Ayın Günleri / Yıllık Plan, Sözleşme | Sabit Maliyetler | var | Sil (onaylı) | tedarikçi | 05 Sabit Maliyetler |
| Personel ödemesi / borcu | Personel Ödemeleri › Yeni Borç / Yeni Ödeme | Personel, Kayıt Tipi, Kategori, Tutar, Tarih, Ödeme Tipi, Açıklama | Personel Ödemeleri | yok | kayıtta yok | personel | 05 Personel Ödemeleri |
| Ürün maliyet geçmişi (brüt kâr) | kendiliğinden; "Yeniden Hesapla" | Ürün Tipi, Satış Fiyatı, Maliyet, Min, Max, Brüt Kâr | Birim Maliyetler | var | — | ürün, reçete, opsiyon | 05 Birim Maliyetler; 01 §1.4 |
| Kasa kapanışı (+ giderleri) | Kasa Kapanışları › Yeni Kasa Kapanışı | Tarih, Kasa Para Sayımı, Nakit, Mobil Uygulama, Kredi Kartı, Giderler | Kasa Kapanışları; Kasa Kapanış Giderleri raporu | görülemedi | kayıtta yok | — | 05 Kasa Kapanışları; 08 Kasa Kapanış Giderleri |
| WEGS gelen fatura | WEGS entegrasyonundan (yapılandırma eksik) | kayıtta yok | WEGS Gelen Faturalar | görülemedi | — | tedarikçi (çıkarım) | 06 WEGS Gelen Faturalar |
| Fatura satır eşleşmesi | Fatura Satır Eşleşmeleri › Eşleştirme Ekle | Fatura satırı, Tedarikçi VKN, Barkod, Stok kodu, Stok kartı, Birim, Çarpan | Fatura Satır Eşleşmeleri | yok | kayıtta yok | stoklu ürün, stok birimi | 06 Fatura Satır Eşleşmeleri |

### 4.6 Stok
| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| Depo | Depolar › Yeni Depo | Ad, Satış Deposu | Depolar; depo seçicileri | yok | Arşivle | — | 07 Depolar |
| Depo transferi | Yeni Depo Transferi sayfası | Kaynak Depo, Hedef Depo, Tarih, Saat, Faturalı, Açıklama, Sepet kalemleri | Depo Transferleri | yok (düzenle sayfası) | Sil (görülemedi) | depo, stoklu ürün | 07 Depo Transferleri |
| Stok birimi | Stok Birimleri › Yeni Stok Birimi | Ad, Kısaltma, Oran, Birim (bağlı birim) | Stok Birimleri; tüm birim seçicileri | yok | Arşivle (yerleşik 10 birim yalnız Düzenle); Varsayılan Yap | bağlı birim | 07 Stok Birimleri |
| Stoklu ürün kategorisi | Stoklu Ürün Kategorileri › Yeni Stok Ürün Kategorisi | Kategori Adı | Stoklu Ürün Kategorileri | yok | Arşivle | — | 07 Stoklu Ürün Kategorileri |
| Stoklu ürün | Stoklu Ürünler › Yeni Stok Ürünü; İçe Aktar | Ad, Kategori, Birim, Ürün Tipi, Reçete (kilitli), Kritik/Maksimum Stok Seviyesi, Stok Kodu, Barkod, Birim Fiyat / Maliyet, Katalog Fiyatı, İndirim Oranı | Stoklu Ürünler; Stok Durumu; tüm stok kalemi seçicileri | var | Arşivle | stoklu ürün kategorisi, stok birimi | 07 Stoklu Ürünler |
| Stok maliyet kaydı | stoklu ürün detayı › Yeni Maliyet Kaydı; fatura/transfer | Birim, Maliyet | stoklu ürün detayı Maliyet Geçmişi | yok | çöp simgesi (görülemedi) | stoklu ürün, fatura/transfer | 07 Stoklu ürün detay sayfası |
| Stok hareketi (22 tür) | stok girişi, transfer, atık, satış, sayım eşitleme vb. sonucunda kendiliğinden | tür, depo, miktar, bakiye | Stok Hareketleri, Tüm Hareketler, Stok Tüketim Raporu | yok | — (yaklaşık 6 ay saklanır) | stoklu ürün, depo | 07 Tüm Hareketler |
| Stok girişi | Stok Girişi › Yeni Stok Girişi | Ürün, Miktar, Birim, Depo, Tedarikçi, Marka, Fatura No | Stok Girişi | var | yalnız Sil (düzenleme yok) | stoklu ürün, depo, tedarikçi | 07 Stok Girişi |
| Sayım kartı | Stok Kartları › Yeni Sayım (tüm depolar için, onaysız) | tarih, depo, satır sayımları, eşitleme durumu | Stok Kartları | var | Arşivle | depo, stoklu ürün | 07 Stok Kartları |
| Atık kaydı | Atık Ürünler › Atık Ekle; Toplu Atık Ekle | Ürün, Birim, Miktar, Açıklama, Not (depo alanı yok) | Atık Ürünler | yok | Arşivle | stoklu ürün | 07 Atık Ürünler |

### 4.7 Entegrasyon, AI, abonelik, çerçeve
| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| AI ayarı (kendi anahtar, model sırası) | AI Ayarları (ek paket gerekli) | sağlayıcı anahtarları, görev başına model sırası | AI Ayarları | — | — | ek paket | 06 AI Ayarları |
| WEGS ayarı ve ödeme eşlemesi | WEGS Ayarları | API anahtarı ve eşleme alanları | WEGS Ayarları | — | — | ödeme yöntemi (çıkarım) | 06 WEGS Ayarları |
| Asistan konuşması | Kardo Asistan yan paneli | sorular, yanıtlar, okunmuş durumu | Asistan Geçmiş | yok | kayıtta yok | personel, AI kredisi | 09 §2 |
| AI kredi hareketi | asistan kullanımı, fatura okuma, satın alma, aylık yenileme | Tarih, Hareket, Kullanan, Kredi, Kalan, Ayrıntı | AI Kredisi › Kullanım geçmişi | yok | — | personel | 09 AI Kredisi |
| API anahtarı | API Erişimi › Anahtar Oluştur (görülemedi) | kayıtta yok | API anahtarları | yok | iptal; "İptal edilenleri arşivle" | API kontörü | 09 API Erişimi |
| API istek kaydı / yazma kaydı | API/MCP çağrılarından | Zaman, Araç, Kayıt, Bağlantı, Onaylayan, Hedef | API › Kullanım, Yazma kayıtları; AI - MCP son yazmalar | yok | — | API anahtarı, bağlı asistan | 09 API Erişimi, AI - MCP |
| Bağlı asistan (MCP bağlantısı) | ChatGPT/Claude tarafından bağlanınca | kayıtta yok | AI - MCP "Bağlı asistanlar" | yok | bağlantı kesme; "Kesilenleri arşivle" | API paketi | 09 AI - MCP |
| Ek paket aboneliği | Ek Paketler › Satın Al / Ücretsiz Başla | Paket, Başlangıç, Bitiş, Yenileme, Durum | Paketlerim | yok | Yenileme anahtarı | — | 09 Ek Abonelikler |
| Kayıtlı kart | Kayıtlı Kartlar › Kart Ekle (görülemedi) | kayıtta yok | Kayıtlı Kartlar | yok | kayıtta yok | — | 09 Kayıtlı Kartlar |
| Abonelik faturası / ödemesi | Kardo tarafından | Tarih, Yöntem, Sipariş No, Tutar, Durum | Abonelik | yok | — | işletme vergi bilgileri | 09 Abonelik |
| Destek talebi | Kardo Destek › Yeni Destek Talebi; Yardım penceresi | konu, açıklama (ayrıntı kayıtta yok) | Kardo Destek | görülemedi | kayıtta yok | — | 09 Kardo Destek |
| Yenilik | Kardo tarafından | başlık, tarih, içerik | Yenilikler | var (`/yenilikler/<slug>`) | — | — | 09 Yenilikler |
| Rehber ilerlemesi | rehber turlarından | ilerleme, "bitirilmemiş" işareti | Rehberler; Yardım › İlk adımlar | yok | — | kullanıcı | 09 Rehberler |
| Panel bildirimi | sistem | kayıtta yok | Bildirimler çekmecesi | yok | — | — | 09 §5 |
| Şube | kayıtta yok (ekleme görülmedi) | şube adı | şube seçici; Ciro | Şube günlük raporu | — | — | 09 Ciro, §5 |
| İşletme bilgileri ve ayarları | İşletme Bilgileri / İşletme Ayarları (otomatik kayıt varsayımı) | logo, İşletme Adı, çalışma saatleri, adres, fatura ve vergi bilgileri, Admin Erişimi; POS/yazdırma/ödeme/not/servis ücreti/dil ayarları | Ayarlar | — | — | — | 09 İşletme Bilgileri, İşletme Ayarları |
| Kullanıcı hesabı | kayıtta yok | Profil Resmi, Telefon, Ad, Soyad ve kişisel alanlar; E-posta, Şifre | Hesap | — | — | — | 09 §5 |
| Kardo Loyalty programı | modül açılınca (görülemedi) | Damga / Para Puan / Yüzdelik İndirim türleri (sorulacak listesinde) | görülemedi | görülemedi | — | ek paket | 09 §1, Sorulacak |

---

## 5. İlişki haritası

| kaynak kayıt / işlem | etkilediği kayıt veya ekran | nasıl | dayanak |
|---|---|---|---|
| Yazıcı | kategori ve ürün formlarındaki "Yazıcılar" listesi | seçenek kaynağı; ürün/kategori siparişleri bu yazıcıya yönlenir | ajan kaydında gözlendi (01 §1.1, §1.2) |
| Yazıcı (Tür: Mutfak Ekranı) | Numaratör ekranı, KDS | mutfak ekranı türü KDS'yi besler | ajan kaydında gözlendi (03 Numaratör Ekranları) |
| Rapor grubu | kategori formu "Rapor Grubu" | seçenek kaynağı | ajan kaydında gözlendi (01 §1.1) |
| Ürün KDV oranı | ürün formu "KDV Grubu"; Kategori KDV oranını güncelle | seçenek kaynağı | ajan kaydında gözlendi (01 §1.2; 05 Ürün KDV Oranları) |
| Menü kategorisi | ürünler, POS görünümü sekmeleri, satış raporları (kategori kırılımı), happy hour / süreli indirim / kampanya koşulu kapsamı, hedef (Kategori Satışı), Personel Ürün Puanları süzgeci | ürünün üst kaydı ve seçim listesi | ajan kaydında gözlendi (01; 02; 04 Hedefler; 08) |
| Ürün | adisyon kalemi, satış raporları, fiyat değişikliği raporu, kampanya/indirim kapsamı, hedef (Ürün Satışı), Personel Ürün Puanları | satılan ve indirim uygulanan birim | ajan kaydında gözlendi (05; 08; 02; 04) |
| Ürün fiyatı değişikliği | Fiyat Değişiklikleri Raporu | değişiklik kaydı düşer | çıkarım (08 Fiyat Değişiklikleri amaç metni) |
| Reçete satırı (ham madde) | ürün maliyet bandı; Ürün Maliyet Detayı; stoklu ürün detayı "Kullanılan Ürünler"; satışta stok düşümü | maliyet ve tüketim hesabı | ajan kaydında gözlendi (01 Ham Madde Ekle; 07 detay); stok düşümü çıkarım |
| Ürün opsiyonu öğe malzemesi | stoklu ürün detayı "Ürün Opsiyonları"; opsiyon seçilince stok düşümü | tüketim tanımı | ajan kaydında gözlendi (01 §2.3; 07 detay) |
| Stoklu ürün › Ürünlere Opsiyon Olarak Ekle | seçilen menü ürünlerinin opsiyonları | stoklu ürünü toplu opsiyon yapar | ajan kaydında gözlendi (07 Stoklu Ürünler) |
| Menü Ürünü anahtarı | ürün detayına Menü Slotları kartı; kategori listesinde "Menü" rozeti | ürün türünü set menüye çevirir | ajan kaydında gözlendi (01 §1.5) |
| Menü slotu | Menü Bileşeni Satış Raporları | bileşen satışları | çıkarım (08 Menü Bileşeni) |
| Ürün opsiyonu | Seçim Grubu / Ürün Opsiyonu / Opsiyon raporları | opsiyon satışları | çıkarım (08) |
| Personel ürün puanı | Puan ile Satışlar raporu; POS'ta puanla ücretsiz ürün | puan kullanımı | çıkarım (01 §4.1; 08 Puan ile Satışlar) |
| İşletme Ayarları "Satışta Stok Düşüşü Aktif" | satışta stok hareketleri | düşümü açar/kapatır | çıkarım (09 İşletme Ayarları) |
| Depo "Satış Deposu" | POS satışlarının stok düşümü; Stok Hareketleri depo listesi varsayılanı | satış bu depodan düşer | ajan kaydında gözlendi (07 Depolar, Stok Hareketleri) |
| Stok girişi | Stok Durumu (depo miktarı); hareket defteri ("Stok Girişi" türü) | miktarı artırır | ajan kaydında gözlendi (07 Stok Girişi, Stok Durumu) |
| Depo transferi | iki deponun Stok Durumu; hareket defteri | kaynakta azaltır, hedefte artırır | ajan kaydında gözlendi (07 Stok Durumu) |
| Transfer "Faturalı" / "Faturalandır" | irsaliye ve fatura | belge üretir | ajan kaydında gözlendi (07 Depo Transferleri yardım metni); sonucu görülemedi |
| Atık kaydı | Stok Durumu (satış/ana depodan düşüş, eksi stok); Atık Ürünler maliyeti | miktarı azaltır | ajan kaydında gözlendi (07 Sorulacak 2) |
| Sayım kartı › Stokları Eşitle | Stok Durumu | sistem stoğunu sayıma eşitler | ajan kaydında gözlendi (07 Stok Kartları açıklama); denenmedi |
| Stok Durumu düzenleme modu | depo miktarı | elle düzeltme | ajan kaydında gözlendi (07 Stok Durumu); hareket türü kayıtta yok |
| Stok maliyet kaydı | stoklu ürün listesi Maliyet / Maliyet Değişimi; Stok Durumu birim maliyet; reçete maliyeti | son maliyet olarak kullanılır | ajan kaydında gözlendi (07 Stoklu Ürünler, detay) |
| Alış faturası kalemi | stoklu ürün maliyet geçmişi ("Fatura / Transfer" sütunu) | maliyet kaynağı | ajan kaydında gözlendi (07 Stoklu Ürünler İlişkiler) |
| Fatura satır eşleşmesi | AI ile okunan fatura satırları → stok kartı | satır metnini stok kartına bağlar | ajan kaydında gözlendi (06 Fatura Satır Eşleşmeleri) |
| Stok birimi | stoklu ürün, reçete satırı, opsiyon malzemesi, fatura kalemi, stok girişi, atık birim listeleri | seçenek kaynağı | ajan kaydında gözlendi (07 Stok Birimleri; 01; 06) |
| Stoklu ürün kategorisi | Stoklu Ürünler akordeonu; Stok Durumu ve Kontrol Et kategori grupları | gruplama | ajan kaydında gözlendi (07) |
| Tedarikçi | fatura formu, sabit gider, stok girişi süzgeci ve formu | seçenek kaynağı | ajan kaydında gözlendi (05 Sabit Maliyetler; 06; 07 Stok Girişi) |
| Fatura (taslak alış) | tedarikçi cari hareketleri | listede görünür; bakiyeye yansımadığı gözlendi | ajan kaydında gözlendi (06 Tedarikçi detayı) |
| Fatura (satış) | müşteri işletme cari hareketleri ve bakiyesi | bakiyeye yansır | ajan kaydında gözlendi (06 Müşteri İşletme detayı) |
| Fatura onayı | Fatura Kalemleri, KDV raporları | yalnız onaylı faturalar listelenir | ajan kaydında gözlendi (06 Fatura Kalemleri); KDV raporu kısmı çıkarım |
| Etiket (Yön) | fatura formlarında etiket seçimi | yöne göre süzülür | ajan kaydında gözlendi (06 Etiketler) |
| Ödeme yöntemi | Ödeme Ekle, POS ödeme, hedef (Ödeme Yöntemi), finans raporları | seçenek kaynağı | ajan kaydında gözlendi (05 Adisyon Detayı; 04 Hedefler; 08) |
| İndirim türü | POS indirimi; İndirim Raporları | tanımlı indirimler | ajan kaydında gözlendi (02 İndirim Türleri; 08 İndirim Raporları) |
| İşletme Ayarları "Sadece Tanımlı İndirimler" / "İzin Verilen İndirim Oranları" | POS indirim uygulaması | sınırlar | çıkarım (09 İşletme Ayarları) |
| Kampanya, happy hour, süreli indirim | POS'ta otomatik indirim; POS Onayları'nda onay dışı | indirim uygulanır, onay istemez | ajan kaydında gözlendi (02 Kampanya koşulu ipucu; 09 POS Onayları) |
| POS onay kuralı | POS Onay Talepleri; onaycılara Kardo Boss bildirimi / SMS | eşik üstü işlem talebe düşer | ajan kaydında gözlendi (09 POS Onayları) |
| Tanımlı cihaz | POS Onayları bildirim cihazları | seçim listesi | ajan kaydında gözlendi (09 POS Onayları) |
| Adisyon | Hesaplar, Satılan Ürünler, Ödemeler, satış raporları, Masa geçmişi, Anasayfa | rapor kaynağı | ajan kaydında gözlendi (05; 08 Satış Adetleri veri kaynağı) |
| Adisyon (açık) | İndirim Raporları | açık adisyondaki indirim sayılıyor | ajan kaydında gözlendi (08 İndirim Raporları) |
| Kasa kapanışı gideri | Kasa Kapanış Giderleri raporu | gider kalemleri | çıkarım (08 Kasa Kapanış Giderleri) |
| Personel rolü | personel formu "Personel Rolü"; görev "Rol Tabanlı" hedefi | seçenek kaynağı, yetkiler | ajan kaydında gözlendi (04 Personel Rolleri, Görevler) |
| Personel | mesai, PDKS, hedef, bildirim, izin, görev, personel ödemesi, onaycı, personel raporları, AI kredi hareketi "Kullanan" | seçim listesi | ajan kaydında gözlendi (04; 05; 09) |
| Personel "Mesai Aktif" | mesai formu personel listesi | yalnız açık olanlar | çıkarım (04 Sekme 1 "varsayımı") |
| Personel "Toplam Mola Süresi" | Mola Süreleri kuralları | boşsa kural uygulanır | ajan kaydında gözlendi (04 Personel Ekle yardım metni) |
| Onaylı izin | Mesai planlayıcısı | plana girer | çıkarım (04 İzin Talepleri) |
| Hızlı vardiya, istasyon, kadro kuralı, haftalık şablon | Toplu Giriş ve "Plan öner" | planlayıcı girdisi | ajan kaydında gözlendi (04 Sekme 4 açıklamaları) |
| Vardiya kuralları | Takvim kayıtları (Uyar / Engelle); İşletme Ayarları özet kartı | kontrol ve görüntüleme | ajan kaydında gözlendi (04 Sekme 4; 09 İşletme Ayarları) |
| Görev | Görev Raporu, Genel Görev Raporu | tamamlanma istatistiği | ajan kaydında gözlendi (04 Görev Raporu) |
| Anket sorusu | Operasyon anketi oturumu | soru bankası | ajan kaydında gözlendi (04 Operasyon Anketleri) |
| İşletme Bilgileri çalışma saatleri | raporların iş günü başlangıcı | gün dönümü | ajan kaydında gözlendi (09 İşletme Bilgileri İlişkiler; 08 Saatlik) |
| İşletme Bilgileri logo | fiş şablonları | logo kaynağı | ajan kaydında gözlendi (09 İşletme Bilgileri İlişkiler) |
| İşletme vergi bilgileri | abonelik faturası ödemesi | eksikse ödeme/dönem değişikliği engellenir | ajan kaydında gözlendi (09 Abonelik) |
| Ek paket (QR Menü, Loyalty, API, Kendi AI Anahtarı) | QR Menü sayfaları, Kardo Loyalty, Yapay Zekâ Bağlantısı / AI - MCP, AI Ayarları | kilit açar | ajan kaydında gözlendi (03 QR Menü; 09; 06 AI Ayarları) |
| AI kredisi | Kardo Asistan, fatura okuma | kullanım kredisi düşer | ajan kaydında gözlendi (09 AI Kredisi Özellik süzgeci) |
| API anahtarı / bağlı asistan | API istek ve yazma kayıtları | her çağrı kaydedilir | ajan kaydında gözlendi (09 AI - MCP, API Erişimi) |
| WEGS ayarı | WEGS Gelen Faturalar | yapılandırma yoksa hata | ajan kaydında gözlendi (06 WEGS Gelen Faturalar) |

### Sayfalar arası geçişler
| nereden | nereye | tetikleyici | kaynak |
|---|---|---|---|
| Anasayfa | Kanal Raporu, Saatlik, Satış Adetleri, Ödeme Tipi, Stoklu Ürünler, Atık Ürünler, İkram ve Personel, İzin Talepleri, Menü Kategorileri, Bölümler, Yazıcılar, Yönetici & Personel | kısayollar | 09 Menü dışı sayfalar |
| Anasayfa | Kampanya sayfası | kampanya bandı | 09 Anasayfa |
| Anasayfa "POS'a git" / sol menü "Satış Ekranına Git" | eski uygulama işletme girişi | düğme | 03; 09 |
| Ciro | Şube günlük raporu | şube adı | 09 Ciro |
| Profil menüsü | Hesap | "Hesap" | 09 §5 |
| Ayarlar | İşletme Bilgileri | yönlendirme | 09 §3 |
| İşletme Ayarları | Planlama Ayarları | "Planlama Ayarları'nda düzenle" | 09 İşletme Ayarları |
| Abonelik | Ek Paketler; AI Kredisi kullanım geçmişi; İşletme Bilgileri | "Kredi satın al", "Kendi anahtarımı kullan"; "Kredi hareketleri ›"; "Ayarlara Git" | 09 Abonelik |
| AI - MCP | Ek Paketler | "API paketini ekle" | 09 AI - MCP |
| Menü kategorisi listesi | kategori detayı | kategori adı | 01 §1.2 |
| Kategori detayı | ürün detayı | ürün adı / göz | 01 §1.2 |
| Ürün detayı | Ürün Maliyet Detayı | "Maliyet →" | 01 §1.4 |
| Ürün Opsiyonları / Menü Slotları listeleri | detay sayfaları | satır | 01 §2, §3 |
| Bölümler | bölüm detayı (masalar), kroki tasarımcısı | satır, düğme | 02 |
| Kampanyalar | kampanya detayı | satır | 02 |
| Yönetici & Personel | personel detayı | ad / göz | 04 |
| Personel detayı Genel Bakış | Shift Bilgileri | "Tümünü Gör" | 04 |
| Mesai Takvimi | Toplu Giriş | "Toplu Giriş" | 04 |
| Toplu Giriş | Planlama Ayarları haftalık şablonlar | Şablonlar › "Şablonları yönet" | 04 |
| Personel Görevleri | Görev Raporu, Genel Görev Raporu | satır ⋯, düğme | 04 |
| Genel Görev Raporu | Görev Raporu | görev adı | 04 |
| Operasyon Anketleri | Anket Detayı | "Yeni Anket", göz | 04 |
| Hesaplar | Adisyonlar (açık süzgeçli) | "Açık Adisyonlar" | 05 |
| Adisyonlar, Satılan Ürünler | Adisyon Detayı | göz | 05 |
| Birim Maliyetler | Ürün Maliyet Detayı | göz / ürün adı | 05 |
| Sabit Maliyetler | Sabit Gider Detayı | göz | 05 |
| Tedarikçiler, Müşteri İşletmeler | cari detay; KDV Raporu | ad/göz; "KDV Raporu" | 06 |
| Faturalar, Satış/Alış Faturaları, cari hareketler | Fatura detayı | göz | 06 |
| Fatura detayı | tedarikçi / müşteri işletme detayı | TEDARİKÇİ / MÜŞTERİ bağlantısı | 06 |
| Satış/Alış Faturaları | Yeni Satış/Alış Faturası | "+ … Faturası Ekle" | 06 |
| Stoklu Ürün Kategorileri | Stoklu Ürünler (grup açık) | kategori adı | 07 |
| Stoklu Ürünler, Stok Durumu | stoklu ürün detayı | ad / göz | 07 |
| Stoklu ürün detayı | Stok Hareketleri, Stok Tüketimi | düğmeler | 07 |
| Stok Kartları | kart detayı, Hızlı Sayım, Kontrol Et | göz, ⋯, düğme | 07 |
| Depo Transferleri | Yeni / Düzenle transfer | düğme, ⋯ | 07 |
| Atık Ürünler | Toplu Atık Ekle | "Toplu Ekle" | 07 |
| Stok Tüketimi raporu | Stok Tüketim Raporu | "Stok Tüketimleri" | 07 |
| Kategorilere Göre Satış | Satış Adetleri (süzgeçli) | kategori bağlantısı | 08 |
| Masa Raporları | Masa geçmişi | göz | 08 |
| Masa geçmişi | Adisyon Detayı | fiş göz simgesi | 08 |
| İndirim Raporları | Satılan Ürünler (süzgeçli) | sebep bağlantısı | 08 |
| Yenilikler | yenilik detayı | kart | 09 Yenilikler |
| Eski panel üst çubuk "Hemen Dene" ↔ profil menüsü "Eski panele dön" | yeni panel ↔ eski panel | düğme | 1.1 |

---

## 6. Ortak desenler

| desen | nasıl görünüyor | nerelerde | kaynak |
|---|---|---|---|
| Liste sayfası iskeleti | başlık + parantezde kayıt sayısı, kısa açıklama satırı, sağ üstte birincil (mor) "… Ekle" düğmesi, "Rehber · n dk", tablo, satır sonunda göz simgesi ve ⋯ menüsü | neredeyse tüm liste sayfaları | 01; 04; 05; 07 |
| Ekle/düzenle = sağ çekmece | başlık "Yeni <kayıt>" / "<kayıt>'ı Düzenle"; altta İptal + Oluştur (düzenlemede Kaydet); sağ üstte X; kayıt sonrası çekmece kapanır, liste yenilenir, sayaç artar, detaya geçilmez | tüm basit kayıtlar | 01 §1.1; 02; 03; 05; 07 |
| Tam sayfa düzenleyici | katalog paneli (arama, kategori akordeonu, −/+ sayaç) + sağda form ve "Sepet (n)" + satır içi kalem düzenleme | Yeni/Düzenle Depo Transferi, Toplu Atık Ekle, Yeni Satış/Alış Faturası | 07; 06 |
| Doğrulama | alan altında kırmızı "<Alan> zorunludur"; bazı formlarda sağ üstte "Lütfen işaretli alanları kontrol edin." | tüm formlar | 02 Ödeme Yöntemleri; 03 Numaratör; 06 Etiketler |
| Bildirim (toast) | sağ üstte yeşil "<kayıt> oluşturuldu / güncellendi" | tüm kayıtlar | 01; 07 |
| Arşiv modeli | "Arşivi Göster" anahtarı → adrese `show_archive=true`; satır ⋯ › Arşivle → onay penceresi "Arşivle" (geri getirilebilir metni) | menü, salon, ödeme, not, yazıcı, tedarikçi, stok sayfaları | 01 §1.1; 06 Tedarikçiler; 07 |
| Kalıcı silme istisnaları | ayrı onaylı "Sil": kampanya, happy hour, süreli indirim, KDV oranı, sabit gider, fatura, rol, reçete satırı; stok girişi yalnız silinir | ilgili modüller | 02; 04; 05; 06; 07 |
| Kopyala | ⋯ › Kopyala onay sormadan anında kopya üretir | kategori, ürün, menü slotu | 01 §1.1–1.3; 01 §3 |
| Detay sayfası | geri oku, kırıntı yolunda kayıt adı, sağ üstte ⋯ (Düzenle / Kopyala / Arşivle), kartlı düzen | ürün, opsiyon, slot, cari, fatura, stoklu ürün, sayım kartı | 01; 06; 07 |
| Filtre durumu adreste | sekme, gruplama, kırılım, tarih ön ayarı sorgu parametresine yazılır; görünüm paylaşılabilir | raporlar, Stok Durumu, faturalar, ek paketler | 08 ortak yapı; 07; 06; 09 |
| Ortak tarih aralığı seçici | solda hazır aralıklar, sağda iki aylık takvim, Temizle / Uygula; rapor başına üst sınır (7 / 90 / 92 / 365 / 731 gün) | raporlar, hareket defteri, atık, transfer | 07 Tüm Hareketler; 08 tarih setleri |
| İş günü | günler işletme açılış saatinde başlar (saatlik eksen 05:00'ten); gece "Bugün" önceki takvim gününü gösterebilir | raporlar, Stok Tüketim Raporu, Hesaplar | 08 Saatlik; 07 Stok Tüketim Raporu |
| Satır içi düzenleme | hücrede kalem simgesi → sayı alanı + ✓ / ✕ veya doğrudan kaydedilen hücre | toplu fiyat, POS görünümü, Personel Ürün Puanları, Stok Durumu düzenleme modu, sepet satırları | 01; 07 |
| Kategori akordeonu | kategori başlığında sayı / toplam rozeti, Tümünü aç / kapat | Stoklu Ürünler, Stok Durumu, sayım kartı, Kontrol Et | 07 |
| Rehber turları | "Rehber · n dk" kutusu: Başlat / Atla, "bitirilmemiş rehber var" işareti; Rehberler sayfası ve Yardım penceresi aynı turları listeler | çoğu sayfa | 07; 09 Rehberler |
| Otomatik kayıt (varsayım) | Kaydet düğmesi yok; anahtarlar anında kayıt modeli | İşletme Bilgileri, İşletme Ayarları, Hesap › Profil | 09 §3 |
| Dışa aktarma | "Dışa Aktar", "Excel'e Aktar", "XLSX İndir", "İndir (.xlsx)" adlarıyla; hiçbiri denenmedi | listeler ve raporlar | 06; 07; 08 |
| Çok dilli ad | ad alanında dil düğmesi (7 dil) | kategori, ürün | 01 §1.1–1.2 |
| Kilitli özellik | menü girişi kalır, sayfa tanıtım/teklif gösterir ya da alan kilit simgesiyle pasif ("paketinize dahil değil") | QR Menü, Loyalty, Yapay Zekâ Bağlantısı, Reçete, AI Ayarları | 03; 07; 09; 06 |
| Boş durum | simge + "Henüz … yok" + birincil ekle düğmesi; boşken arama kutusu gizlenebilir | tüm listeler | 07 Stoklu Ürünler |
| Kırıntı yolu | "Gösterge Paneli › grup › sayfa › kayıt"; bazı sayfalarda menü grubundan farklı grup adı | tüm sayfalar | 09 §5; 1.1 |

---

## 7. Abonelik ve kilitler

| kilit / koşul | etkilediği yer | ne görünüyor | açan şey | kaynak |
|---|---|---|---|---|
| QR Menü modülü | QR Menü'nün 4 sayfası | tanıtım/kilit görünümü | QR Menü ek paketi (katalogda "QR Menü") | 03 QR Menü; 09 Ek Abonelikler |
| Kardo Loyalty | `/loyalty/promo` | tanıtım; "Hemen Başla" / "Abone Ol" | ek paket "Kardo Loyalty" (etiket "Kardo Sadakat"), kampanyalı "Ücretsiz Başla" | 09 §1, Ek Abonelikler |
| Yapay Zekâ Bağlantısı (MCP) | `/kardo-ai/mcp`; AI - MCP uyarı kartı | tanıtım; "API paketi yok" uyarısı | Kardo API paketi; Signature paketinde dahil | 09 §2, AI - MCP, Kampanya |
| API kontörü | API Erişimi | özet kartta durum (ör. Bloklu) | API/MCP kredi paketi | 09 API Erişimi |
| Kendi AI anahtarı | AI Ayarları alanları ve "Model sırasını yönet" pasif | pasif alanlar | "Kendi AI Anahtarı" ek paketi ("Eklentiyi seç") | 06 AI Ayarları; 09 Ek Abonelikler |
| AI kredisi | Kardo Asistan, fatura okuma | kalan kredi; aylık ücretsiz kota + ek kredi | aylık kota, AI Kredisi paketleri | 09 Abonelik, AI Kredisi |
| Reçete (yarı mamül / bitmiş ürün) | stoklu ürün formu "Reçete"; detayda üretim bölümü yok | kilit simgesi, "Bu özellik paketinize dahil değil" | daha üst paket (hangisi kayıtta yok) | 07 Stoklu Ürünler |
| Faturadan taslak (asistan) | Kardo Asistan | koşul metni | Pro paket ve muhasebe yetkisi | 09 §2 Kardo Asistan |
| Hedef türü "Abonelik" | Yeni Hedef | "yakında" | — | 04 Hedefler |
| Abonelik ödemesi | Abonelik › Abonelik Faturaları | eksik vergi bilgisi uyarısı | İşletme Bilgileri'nde Vergi Dairesi, Vergi Numarası, Adres | 09 Abonelik |
| WEGS | WEGS Gelen Faturalar | "WEGS yapılandırması eksik" hatası | WEGS Ayarları'nda API anahtarı (abonelik değil, yapılandırma) | 06 WEGS |
| Entegrasyon ek paketleri | yazar kasa / POS cihazı, paket servis platformları, e-Adisyon, muhasebe | katalog kartları | Ek Paketler: Tümü 29 — AI ve API 6, Yazar kasa ve POS 9, Paket servis 5, e-Adisyon ve muhasebe 6, QR Menü 2, Sadakat 1 | 09 Ek Abonelikler |
| Paket düzeyleri | Kampanya sayfası | Pro (mevcut) ve Signature (Pro + Kardo AI) karşılaştırması | yıllık/aylık geçiş teklifi | 09 Kampanya |

---

## 8. Eski panel ↔ yeni panel eşlemesi

Eski yollar ../00-dizin.md'den. "çıkarım" = dosyalarda açıkça eşlenmemiş, ad ve amaç benzerliğinden.

### 8.1 Eski yol → yeni yol
| eski sayfa (eski yol) | yeni sayfa (yeni yol) | not |
|---|---|---|
| Anasayfa / Pano (`/isletme`) | Anasayfa (`/`) | 00 |
| Durum Akışı (`/pano/durum-akisi`), Günlük Görevler (`/pano/gunluk-gorevler`) | kayıtta yok | — |
| Bildirimler (`/general_notifications`) | üst bar Bildirimler çekmecesi | çıkarım |
| Ciro (`/subeler`) | Ciro (`/franchises/revenue-report`) | 00 |
| Mesai / Mola QR (`/mesai-qr`) | `/shift-qr` | 00 |
| Abonelik (`/kardo-faturalari`) | `/settings/subscription` (menü dışı) | 09 Menü dışı sayfalar |
| Personel İndirimleri (`/personel-indirimleri`) | `/staff-discounts` | 00 |
| Kardo Destek (`/destek`) | `/support/tickets` | 00 |
| Satış Ekranına Git (`/pos_credentials`) | "Satış Ekranına Git" → eski uygulama `/isletme/giris` | 03 |
| Profil düzenle (`/personeller/<kimlik>/duzenle`) | Hesap (`/account`) | çıkarım |
| Menü Yönetimi (`/kategoriler`) | `/products/categories` | 00 |
| Kampanyalar, Happy Hour, Süreli İndirimler | `/campaigns/pos-campaigns`, `/discounts/happy-hours`, `/discounts/timed-discounts` | 00 |
| QR Menü (`/qr/menu`) + 4 alt sayfa | QR Menü 4 sayfası (`/pos-settings/qr-menu/...`) | çıkarım (00 bunları "yeni" sayıyor) |
| Bölümler / Masalar (`/oturma-alanlari`) | `/venue/sections` | 00 |
| Paket Servis Adresleri (`/paket-servis-adresleri`) | `/delivery-addresses` | 00 |
| Müşteriler (`/musteriler`) | Cari Hesap / Müşteriler (`/customers`) | 06 Cari Hesap |
| Opsiyonel Ürünler (`/opsiyonel-urunler`) | ürün detayındaki Opsiyonlar kartı (ürüne özel opsiyon) | çıkarım |
| Zorunlu Seçim Grupları (`/urun-opsiyonlari`) | Ürün Opsiyonları (`/products/product-variants`) | 01 §2 ("seçim grubu / varyant") |
| Menü Slotları (`/menu-slotlari`) | `/products/bundle-slots` | 00 |
| Ödeme Yöntemleri, Tanımlı Cihazlar, Yazıcılar, Arka Ekran Slider, Masa Renkleri, İndirim Türleri, Ön Tanımlı Notlar | `/pos-settings/...` karşılıkları | 00 |
| Terminaller (`/terminaller`) | kayıtta yok (yalnız rol yetki listesinde ad geçiyor) | 04 Personel Rolleri |
| POS Onayları (`/pos-onay-talepleri`) | POS Onay Talepleri (`/pos-action-requests`) | 09 POS Onayları |
| POS Onay Ayarları | POS Onayları (`/settings/pos-approvals`, menü dışı) | 09 POS Onayları |
| Ayarlar (`/ayarlar`) | İşletme Ayarları (`/settings/restaurant-settings`) ve İşletme Bilgileri | çıkarım |
| Yönetici & Personel (`/personeller`) | `/shops` | 00 |
| Hedefler, Personel Bildirimleri, Mola Süreleri | `/staff/targets`, `/staff/notifications`, `/staff/break-times` | 00 |
| Mesai Yönetimi (`/mesai-yonetimi`) | `/shifts` | 00 |
| Personel Takip (`/personel-saat`) | `/staff-trackings` | 00 |
| Personel Rolleri (`/personel-rolleri`) | `/settings/staff-roles` | 00 |
| Personel Ürün Puanları (`/personel-urun-puanlari`) | `/products/staff-points` | 00 |
| Görevler (`/gorevler`) | Personel Görevleri (`/staff/tasks`) | 00 |
| Operasyon Denetim Soruları (`/operasyon-anket-sorulari`) | Anket Soruları (`/staff/restaurant-questionnaires`) | 00 |
| Operasyon Denetim Anketi (`/operasyon-anketi`) | Operasyon Anketleri (`/staff/questionnaires`) | 00 |
| Hesaplar (`/hesaplar`) | `/accounting/daily-summary` | 00 |
| Adisyon Listesi (`/adisyonlar`) | Adisyonlar (`/accounting/receipts`) | 00 |
| Satılan Ürünler, Ödemeler, Tutar Hatalı Adisyonlar | `/accounting/receipt-items`, `/accounting/transactions`, `/accounting/receipt-amount-mismatches` | 00 |
| Ürün KDV Oranları (`/urun-pos-tipleri`) | `/accounting/product-pos-types` | 00 |
| Tedarikçiler, Müşteri İşletmeler | `/accounting/suppliers`, `/accounting/invoice-customers` | 00 |
| Tedarikçi KDV Raporları, Müşteri KDV Raporları | `/accounting/suppliers/vat-report`, `/accounting/invoice-customers/vat-report` (menü dışı) | 06 |
| Faturalar (`/muhasebe-islemleri`) | `/accounting/invoices` | 00 |
| Fatura Kalemleri (`/muhasebe-urunleri`) | `/accounting/invoice-items` | 00 |
| Birim Maliyetler (`/urun-maliyetleri`) | `/accounting/product-costs` | 00 |
| Kasa Kapanışları, Sabit Maliyetler, Personel Ödemeleri, Diğer Ödemeler | `/accounting/register-closings`, `/accounting/fixed-costs`, `/accounting/shop-accountings`, `/accounting/other-payments` | 00 |
| Stok modülünün 9 sayfası | `/warehouses`, `/warehouse-transactions`, `/stock/...` | 00 |
| Günlük Satışlar, Satış Sayıları, Saatlik, Satış Grafikleri, Kategorilere Göre Satış Sayıları, Kuver, Masa Raporları | `/reports/daily-sell-counts`, `/reports/sell-counts` (adı Satış Adetleri), `sell-count-by-hour`, `sell-count-graphics`, `sell-counts-by-category`, `couvert-summary`, `table-summary` | 00 |
| Opsiyonel Ürün Raporları | Ürün Opsiyonu Raporları (`/reports/product-item-sales`) | çıkarım |
| Zorunlu Seçim Grubu Raporları | Seçim Grubu Satış (`/reports/product-variant-item-sales`) veya Opsiyon Raporları (`/reports/product-variant-sales`) | çıkarım (hangisi olduğu belirsiz) |
| Silinen Ürün, Fiyat Değişiklikleri, Personel Kategori / Ürün Satış Sayıları | `/reports/removed-products`, `price-changes`, `staff-category-sales`, `staff-product-sales` | 00 |
| Ürün Rapor Grupları (`/urun-rapor-gruplari`) | `/products/report-groups` (Menü Yönetimi › İşlemler) | 01 |
| Stok Tüketimi (`/stok-kullanimi`) | `/reports/stock-usages` | 00 |
| Gelir Grafiği, Gider Grafiği | Gelir & Gider Grafiği (`/reports/income-chart`) | çıkarım (iki eski sayfa tek sayfada) |
| Ödeme Tipi Grafiği, Kasa Kapanış Giderleri, İndirim Raporları | `/reports/payment-type-chart`, `register-expense-summary`, `discount-summary` | 00 |
| Personel Alımı Raporu (`/raporlar/personel-alim-raporlari`) | kayıtta yok; İkram ve Personel › Personel sekmesi olabilir | çıkarım |

### 8.2 Eski menüde olup yeni menüden çıkanlar (yeni panelde menü dışı yaşayanlar)
- Abonelik → Ayarlar sekmesi `/settings/subscription`.
- POS Onay Ayarları → Ayarlar sekmesi `/settings/pos-approvals`.
- Ayarlar (60 anahtar) → İşletme Ayarları sekmesi (sol menüde yalnız "Ayarlar").
- Tedarikçi / Müşteri KDV Raporları → cari listelerinde "KDV Raporu" düğmesi.
- Ürün Rapor Grupları → Menü Yönetimi › İşlemler.
- Opsiyonel Ürünler → ürün detayı kartı (çıkarım).
- Terminaller, Personel Alımı Raporu, Durum Akışı, Günlük Görevler → yeni panelde yeri kayıtta yok.

### 8.3 Yalnız yeni panelde olanlar
- Üst düzey: Kampanya (yıl sonu teklifi), Kardo Loyalty tanıtımı, Rehberler, Yenilikler, Hesap › Güvenlik, Şube günlük raporu.
- Kardo AI: Kardo Asistan (ve her sayfadaki yan panel), Yapay Zekâ Bağlantısı.
- Entegrasyonlar: AI Ayarları, WEGS Ayarları, Fatura Satır Eşleşmeleri.
- POS Ayarları: Numaratör Ekranları, Fiş Şablonları (ayrı sayfa + editör), POS görünümü, Toplu Fiyat / Excel fiyat, Barkod Etiketleri, Tekrarlanan Barkodlar, kroki tasarımcısı.
- Personel: İzin Talepleri, Toplu Giriş, Çalışma Saati Raporu, Planlama Ayarları (istasyon, hızlı vardiya, kadro, haftalık şablon, vardiya kuralları), Genel Görev Raporu.
- Muhasebe: Etiketler, Satış Faturaları, Alış Faturaları (tam sayfa formlar), WEGS Gelen Faturalar, Adisyon Raporları.
- Stok: stoklu ürün hareket akışı / hareket defteri / ürün bazlı tüketim, Hızlı Sayım, Kontrol Et, Toplu Atık Ekle.
- Raporlar: Kanal Raporu, Seçim Grubu Satış, Menü Bileşeni Satış, Opsiyon Raporları (eşleşmesi belirsiz), Ödeme Yöntemi Karşılaştırma, İkram ve Personel, Personel Satış Raporu, Puan ile Satışlar, Stok Tüketim Raporu.
- Ayarlar: Ek Paketler / Paketlerim, Kayıtlı Kartlar, AI Kredisi, AI - MCP, API Erişimi (4 sekme).

---

## 9. Sayılar (bu dosyanın kendi tablolarından sayıldı)

| ölçü | sayı | nasıl sayıldı |
|---|---|---|
| Menüdeki sayfalar | 106 | bölüm 2'de "menüde mi = evet" satırları (Satış Ekranına Git düğmesi ve Ayarlar yönlendirmesi dahil); menü haritasındaki 106 girişle aynı |
| Menü dışı sayfa / yol / görünüm (toplam) | 110 | bölüm 2'de "hayır" satırları |
| — bunların ayrı yolu olan menü dışı sayfaları | 64 | detay, alt sekme, yeni/düzenle sayfası, Ayarlar sekmeleri vb. |
| — sorgu parametresi, çapa ya da aynı yolun görünümü | 41 | `?…`, `#…`, "aynı yol" satırları |
| — yolu kayıtta olmayan sayfalar | 5 | POS müşterisi detayı, destek talebi detayı, Numaratör TV ekranı, haftalık şablon editörü, kasa kapanışı detayı |
| Bölüm 2'de durum "kilitli" | 6 | QR Menü 4 sayfa, Kardo Loyalty, Yapay Zekâ Bağlantısı (stoklu ürün detayı "kısmen" sayıldı) |
| Bölüm 2'de durum "görülemedi" ile başlayan | 7 | Şube günlük raporu, POS müşterisi detayı, destek talebi detayı, Satış Ekranına Git hedefi (satış ekranı), Numaratör TV ekranı, haftalık şablon editörü, kasa kapanışı detayı |
| Pencereler (çekmece, modal, açılır, satır içi, yan panel) | 135 | bölüm 3 tablolarındaki satırlar (görülemeyen pencereler dahil) |
| Kayıt türleri | 95 | bölüm 4 tablolarındaki satırlar |
| Arama paleti sayfaları (karşılaştırma için) | 112 | 09 dosyasının sayımı, bu dosyada yeniden sayılmadı |

---

## 10. Görülemeyenler özeti

| modül | görülemeyenler (tek satır) | kaynak |
|---|---|---|
| Çerçeve / üst düzey | Satış ekranının kendisi; Loyalty abonelik penceresi ve kurulum ekranları; dolu bildirim, destek talebi listesi ve detayı; Şube günlük raporu içeriği; rehber turlarının çoğu; çok şubeli görünüm; Eski panele dön davranışı | 09 Görülemeyenler; 03 |
| POS-Menü | İşlemler menüsündeki toplu işlemlerin Uygula sonrası, Excel fiyat yükleme, görsel yüklemeleri, bazı onay pencerelerinin sonrası | 01 Görülemeyenler |
| POS-Salon / kampanya / indirim | masa renk zamanlayıcısı kaydı ve onayı, bazı sil/arşivle onay metinleri, arşivden geri alma akışı, kampanyanın POS'taki etkisi | 02 Görülemeyenler |
| POS-Cihaz / QR | dolu cihaz listesi ve satır işlemleri, numaratör TV ekranı, slider kaydı, şablon silme onayı, QR Menü'nün kilitli 4 sayfası, POS onay talebi ayrıntısı | 03 Görülemeyenler |
| Personel | haftalık şablon editörü, Toplu Giriş işlemleri ("Plan öner" dahil), dolu PDKS/bildirim/mola/izin listeleri, hedef kartı içeriği, anket yanıtlama akışı | 04 Görülemeyenler |
| Muhasebe kayıtları | kapalı adisyon detayı ve ödeme satırları, Adisyonu Kapat onayı, dolu Hesaplar/Ödemeler/Kasa Kapanışları, kasa kapanışı detayı ve onayı, Yeniden Hesapla sonucu | 05 Görülemeyenler |
| Cari / fatura / entegrasyon | onaylı fatura görünümü ve Onayla penceresi, PDF çıktıları, AI ile kalem okuma, WEGS gelen fatura tablosu, Model sırasını yönet, POS müşterisi detayı, KDV raporlarının dolu hali | 06 Görülemeyenler |
| Stok | tüm dışa/içe aktarmalar, Sil/Arşivle onayları, Stokları Sıfırla ve Stokları Eşitle, Faturalandır/Faturalı sonucu, reçete (kilit), sayım miktarı girişi, iki stok raporunun dolu tablosu | 07 Görülemeyenler |
| Raporlar | veri olmadığı için 13 raporun dolu tablo/grafiği ve Paket Satışları tablosu, Excel ve grafik indirme çıktıları, rapor rehberleri, takvimden özel aralık + Uygula akışı | 08 Görülemeyenler |
| Kardo AI | dolu asistan sohbeti ve geçmişi, Yapay Zekâ Bağlantısı kurulum ekranı (paket kilidi) | 09 Görülemeyenler |
| Ayarlar | Eklentiyi seç, Anahtar Oluştur, Kart Ekle, ek paket satın alma akışları, Kampanya sayfası düğmelerinin sonrası, otomatik kaydın doğrulanması | 09 Görülemeyenler, Sorulacak |


## 11. Ek — ikinci dalga bulguları (10 ve 11 numaralı dosyalardan, şema yazıldıktan sonra eklendi)

Bu bölüm, şemanın ilk on bölümü yazılırken henüz bitmemiş iki ek turun sonuçlarını şemaya bağlar. Ayrıntı için 10-ek-numarator-fis-sablonlari.md ve 11-iliskiler-dogrulama.md dosyalarına bakın.

### 11.1 Sayfa ağacına eklenenler

| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Adisyon Fişi düzenleyicisi | /pos-settings/receipt-templates/<kimlik> | düzenleyici | hayır | Fiş Şablonları › + Yeni Şablon (ad girilince) ya da şablon adına tıklama | tam görüldü (11 blok) | 10, bölüm 3a |
| Mutfak Fişi düzenleyicisi | /pos-settings/receipt-templates/<kimlik> | düzenleyici | hayır | aynı | tam görüldü (5 blok) | 10, bölüm 3b |
| Günlük Şube Raporu | /franchises/daily-report | rapor | hayır | Ciro tablosunda şube adı bağlantısı | kilitli (yalnızca merkez ofis hesabı oluşturabiliyor; boş durum) | 10, bölüm 4 |
| Numaratör TV ekranı | eski uygulama alan adında, sipariş durumu yolu + gizli anahtar | görünüm (panel dışı) | hayır | Numaratör satırı ⋯ › Bağlantıyı yeni sekmede aç; düzenleme çekmecesindeki "Ekran bağlantısı" | görülemedi (deneme kaydı pasif; pasifken düz "Not found") | 10, bölüm 2 |
| Hızlı Sayım | /stock/stock-cards/<kimlik>/fast-control | tam sayfa form | hayır | Sayım kartı › Hızlı Sayım | tam görüldü | 11, bölüm D |
| Sayım kontrolü | /stock/stock-cards/check/<tarih> | görünüm | hayır | Sayım kartı › Kontrol Et | tam görüldü (Eşitle ve Onayla basılmadı) | 11, bölüm D |

### 11.2 Pencere envanterine eklenenler

| sayfa | pencere | tetikleyici | ne işe yarar |
|---|---|---|---|
| Yazıcılar | Yazıcı Ekle çekmecesinin "Mutfak Ekranı" hâli | Tür alanında Mutfak Ekranı seçilince | yalnız Ad ve Tür kalır; bağlantı, kâğıt, karakter alanları gizlenir |
| Yazıcılar | Mutfak Ekranı satırı ⋯ menüsü | satır sonu ⋯ | yalnız Düzenle ve Arşivle; "Varsayılan Yap" yok |
| Numaratör Ekranları | Numaratör ekle / düzenle çekmecesi | + ekle; ⋯ › Düzenle | ad, tema, hazır süresi, ses, Aktif; düzenlemede ek olarak kopyalama düğmeli "Ekran bağlantısı" kutusu; karekod yok; hangi mutfak ekranını izleyeceği seçilmiyor |
| Numaratör Ekranları | satır ⋯ menüsü | satır sonu ⋯ | Bağlantıyı kopyala, Bağlantıyı yeni sekmede aç, Düzenle, Bağlantıyı yenile, Sil |
| Fiş Şablonları | şablon ⋯ menüsü | kart üstü ⋯ | Düzenle, Kopyala, Sil (türün tek şablonunda Sil pasif) |
| Rapor sayfaları | Tarih aralığı seçici | tarih alanı | 9 hazır aralık, yan yana iki ay, ay ve yıl listeleri, en çok 92 gün notu, "N gün" özeti; saat alanı yok; her tık adresi ve veriyi hemen günceller, "Uygula" yalnız kapatır |
| Rehberi olan sayfalar | Etkileşimli tur | "Rehber · N dk" düğmesi | giriş kartı (Başlat / Atla), her adımda sayfa karartılır ve bir öğe vurgulanır, başlık + tek cümle + "n / N" + İleri/Bitir + kapat; Geri yok; bitince düğme "Tamamlandı" simgesine küçülür |

### 11.3 Kayıt türlerine eklenenler ve netleşenler

- Mutfak Ekranı (KDS) yazıcısı: Yazıcı kaydının bir türü; yalnız adı var. Numaratör kaydı açabilmek için en az bir tane gerekir.
- Numaratör ekranı: ad, tema, hazır süresi, ses, Aktif, gizli anahtarlı ekran bağlantısı (yenilenebilir), son bağlantı zamanı. Pasifken kaydedilebilir.
- Fiş şablonu: tür başına ayrı blok kümesi (Adisyon 11, Mutfak 5, Rapor 5 blok). Yeni şablon ad girilince hemen oluşur; türün tek şablonuysa kendiliğinden "Aktif" olur ve silinemez. Etkin şablonu seçtiren bir denetim görülmedi.
- Stok hareketi türleri (defterde): Stok Girişi, Depo Transferi (iki bacak), Fire, Elle Düzeltme; listede ayrıca "Fatura" ve "Fatura Onayı Kaldırıldı" türleri var (kendileri görülmedi).

### 11.4 İlişki haritasında doğrulananlar ve düzeltilenler

Bölüm 5'te "çıkarım" diye işaretli satırlardan aşağıdakiler deneme kayıtlarıyla sınandı (11 numaralı dosyanın özet tablosu esas alınır):

| ilişki | sonuç |
|---|---|
| Stok girişi → kalem defteri, hareket akışı, depo bakiyesi | doğrulandı; defter satırı girişe bağlantı verir |
| Depo transferi → iki deponun bakiyesi | doğrulandı; defterde iki bacak |
| Atık → defter, bakiye, atık listesi, anasayfadaki stok kartı | doğrulandı; ancak kalemin "Hareket Akışı" sekmesinde görünmüyor |
| Stok Durumu düzenleme modu → defter | doğrulandı; yeni toplam girilir, fark kadar "Elle Düzeltme" hareketi oluşur, neden sorulmaz, maliyet satırı eklenmez |
| Sayım (Hızlı Sayım) → stok | sayım yalnız fark gösterir; "Stokları Eşitle" ya da satır "Onayla" basılmadan stok değişmez |
| Taslak alış faturası → stok ve maliyet | YOK: taslak fatura stok girişi, defter hareketi ya da maliyet kaydı oluşturmaz, Fatura Kalemleri'nde de görünmez (orada yalnız onaylılar var); etki onayla başlıyor olmalı (çıkarım) |
| Taslak fatura → cari | tutarsız: satış taslağı müşteri bakiyesine girer; alış taslağı tedarikçide yalnız "Toplam Borç"a girer, bakiyeye girmez |
| Reçete + opsiyon → ürün maliyeti | doğrulandı: maliyet = ana reçete + zorunlu opsiyon öğeleri; isteğe bağlı ekler dışarıda |
| Stoklu ürün → kullanan ürünler | doğrulandı: kalem detayında "Kullanılan Ürünler" ve "Ürün Opsiyonları" kartları |
| Toplu fiyat değişikliği → fiyat geçmişi | doğrulandı |
| Yazıcı, KDV, kategori ağacı, birim → ürün formları | doğrulandı (açılır listelerde) |
| Rapor grubu → raporlar | tüketen rapor bulunamadı; yalnız kategori formunda alan olarak var |
| Depo → Stok Durumu, Stok Girişi, Stok Tüketim Raporu süzgeci, sayım | doğrulandı |
| Sabit maliyet → tedarikçi sayfası, fatura | görünmüyor: tedarikçi detayında yok; henüz fatura ya da ödeme üretmemiş |
| Etiket → fatura | fatura kalemi düzeyinde seçilir ve Fatura Kalemleri süzgecinde var; sabit maliyet formunda ve fatura listesi süzgecinde yok |
| Rol → personel, takip, görev | doğrulandı (Personel Ekle rol listesi, Personel Takip süzgeci, görev ataması) |
| Personel ürün puanı → Personel İndirimleri | puan bakiyesi yetmeyen ürün listelenmiyor |
| Masa → Masa Raporları | yalnız adisyonu olan masalar listeleniyor |
| İndirim türü, kampanya → başka ekranlar | satış olmadan hiçbir yerde görünmüyor |

### 11.5 Sayılara etkisi

Bölüm 9'daki sayfa sayıları büyük ölçüde aynı kalır: bu ekteki sayfaların çoğu bölüm 2'de zaten satırı olan sayfaların ayrıntılanmış hâlidir; yeni olan tek yol panel dışındaki Numaratör TV ekranıdır (menü dışı satır 111 olur). Pencere envanterine 7 satır eklenir (135'ten 142'ye).

## 12. Kardo Loyalty (13 Aralık, abonelik sonrası)

Kaynak: 12-loyalty.md (birleşik; parçaları 12-loyalty-a.md ve 12-loyalty-b.md). Loyalty ek paketi deneme aboneliği alındıktan sonra gezildi. Program kurulum sihirbazının 1. adımında; tüm listeler boş; hiçbir şey kaydedilmedi.

Eski durum şuydu, şimdi şu: bölüm 1.3, 2.1, 3.1, 4.7, 7, 9 ve 10'da Loyalty "tek giriş / `/loyalty/promo` tanıtımı / kilitli / modül açılınca (görülemedi)" diye geçiyor. O satırlar abonelik öncesini anlatır ve değiştirilmedi. Şimdi sol menüdeki "Kardo Loyalty" hediye kutusu simgeli açılır grup (8 alt giriş); `/loyalty/promo` menüde yok (doğrudan gidilmedi); Ek Paketler'de kart "✓ Aboneliğiniz aktif / Zaten Abonesiniz", Paketlerim'de "Deneme" rozetli, yenilemesi kapalı, "Aktif" satır.

### 12.1 Sayfa ağacı

| sayfa adı | yol kalıbı | tür | menüde mi | nasıl ulaşılır | durum | kaynak |
|---|---|---|---|---|---|---|
| Genel Bakış | `/loyalty/dashboard` | rapor (pano) | evet | Kardo Loyalty › Genel Bakış | kısmen (kurulum bitmediği için yalnız boş durum + "Kurulumu Tamamla") | 12 §1 |
| Kurulum (sihirbaz, 4 adım) | `/loyalty/setup` | düzenleyici (sihirbaz) | evet | Kardo Loyalty › Kurulum; Genel Bakış "Kurulumu Tamamla" | kısmen (yalnız 1. adım; 2–4 kilitli; İleri basılmadı) | 12 §2 |
| Program Kurgusu | `/loyalty/program` | ayar (2 sekme: Kazanım Ürünleri, Ödül Ürünleri) | evet | Kardo Loyalty › Program Kurgusu | kısmen (listeler boş; yalnız Damga kurgusu) | 12 §3 |
| Ödeme yöntemleri (loyalty geçerliliği) | `/loyalty/payment-methods` | ayar | hayır | Program Kurgusu alt "Ödeme yöntemleri" kartı (palette yok, kırıntı yolu eksik) | tam görüldü (kaydedilmedi) | 12 §3a |
| Cüzdan Kartı Ayarları | `/loyalty/settings` | ayar (form + canlı önizleme + işletme QR) | evet | Kardo Loyalty › Cüzdan Ayarları | tam görüldü (kaydedilmedi; önizleme bölgelerine tıklanmadı) | 12 §4 |
| Loyalty Ürünleri | `/loyalty/products` | rapor (salt okunur) | evet | Kardo Loyalty › Loyalty Ürünleri | kısmen (liste boş) | 12 §5 |
| Loyalty Ürünleri — kategori süzgeci | `/loyalty/products?product_category_id=<kimlik>` | görünüm | hayır | Kategori açılır listesi | tam görüldü | 12 §5 |
| Loyalty Adisyonları | `/loyalty/receipts` | liste (salt okunur) | evet | Kardo Loyalty › Loyalty Adisyonları | kısmen (liste boş) | 12 §6 |
| Hareketler | `/loyalty/transactions` | liste (defter, salt okunur) | evet | Kardo Loyalty › Hareketler | kısmen (liste boş) | 12 §7 |
| Hareketler — süzgeçli | `/loyalty/transactions?date_from=&date_to=&transaction_type=&status=` | görünüm | hayır | tarih, Tür, Durum süzgeçleri | tam görüldü | 12 §7 |
| Müşteriler (Loyalty kartları) | `/loyalty/cards` | liste (salt okunur; Excel'e aktar) | evet | Kardo Loyalty › Müşteriler | kısmen (liste boş) | 12 §8 |
| Müşteriler — sıralı/süzgeçli | `/loyalty/cards?sort=&date_from=&date_to=&user=&email_verified=&email_marketing_consent=` | görünüm | hayır | sütun başlığı, arama + Filtrele, süzgeçler | tam görüldü | 12 §8 |
| Ek Paketler — Sadakat (abonelik sonrası hâli) | `/settings/subscription/addons?category=loyalty` | görünüm (bölüm 2.12'deki satırın yeni hâli) | hayır | Ek Abonelikler › "Sadakat" çipi | tam görüldü | 12 Abonelik görünümü |
| Paketlerim — Loyalty satırı | `/settings/subscription/addons/mine` | liste (bölüm 2.12'deki sayfaya yeni satır) | hayır | "Paketlerim (2)" alt sekmesi | tam görüldü | 12 Abonelik görünümü |

### 12.2 Pencereler

| pencere | tür | tetikleyici | amaç | kaynak |
|---|---|---|---|---|
| Kurulum "Nasıl Kullanılır" turu (8 adım) | P | Kurulum "Nasıl Kullanılır" | sihirbazı ve üç kurguyu adım adım anlatır; son adım İleri'nin kaydettiğini ve kurgu değişiminin bakiyeleri sıfırladığını söyler | 12 Pencereler 1 |
| Kurulum "Rehber · 2 dk" giriş kartı | A | "Rehber · 2 dk" | Başlat / Atla (başlatılmadı) | 12 Pencereler 2 |
| Kurulum önizleme bilgi ipuçları (×3) | A | önizleme yüzeylerindeki (?) | Web, Apple, Samsung kartlarının ne olduğu | 12 Pencereler 3 |
| Program Kurgusu ürün/kategori seçici | A | seçici kutusu | aramalı liste: Kategoriler (ağaç) + Ürünler | 12 Pencereler 4 |
| Sadakat kurgusunu değiştir | M | Program Kurgusu "Kurgu Değiştir" | 3 radyo kart, İptal / Kurguyu Değiştir (tehlike; bakiyeleri sıfırlar) | 12 Pencereler 5 |
| Arama paleti — Kardo Loyalty grubu | A | ⌘K | 8 Loyalty sayfası açıklamalı | 12 Pencereler 6 |
| Loyalty tarih aralığı seçici | A | 4 rapor/liste sayfasındaki tarih alanı | 10 ön ayar (Tüm zamanlar dahil), "En fazla 90 gün" | 12 Pencereler 7 |
| Tarih seçici "Özel" takvimi | A | ön ayar "Özel" | iki aylık takvim, Temizle / Uygula | 12 Pencereler 8 |
| Loyalty Ürünleri kategori listesi | A | Kategori süzgeci | aramalı iki düzeyli kategori seçimi | 12 Pencereler 9 |
| Hareketler Tür listesi | A | Tür süzgeci | Kazanım / Harcama / İade | 12 Pencereler 10 |
| Hareketler Durum listesi | A | Durum süzgeci | Onaylandı / Beklemede / Reddedildi | 12 Pencereler 11 |
| Müşteriler E-posta doğrulaması listesi | A | süzgeç | tümü / doğrulanmış / doğrulanmamış | 12 Pencereler 12 |
| Müşteriler Kampanya izni listesi | A | süzgeç | tümü / izin yok / verdi / geri çekti | 12 Pencereler 13 |

Görülemeyen pencereler (tabloya alınmadı): Kurulumu Sıfırla onayı (varsa), Rehber turu, satır İşlemler menüleri, Excel'e aktar, cüzdan önizlemesindeki "Düzenlemek için tıklayın" bölgeleri.

### 12.3 Kayıt türleri

| kayıt türü | oluşturma yeri | ana alanlar | listelendiği yer | detay | arşiv / silme | başvurduğu kayıtlar | kaynak |
|---|---|---|---|---|---|---|---|
| Sadakat programı (işletme başına 1) | Kurulum sihirbazı; Program Kurgusu › Kurgu Değiştir | kurgu (damga / para puan / yüzdelik indirim), kurulum adımı ve tamamlandı bayrağı, damga eşiği (en çok 16), para puan yüzdesi ve alt tutar, indirim yüzdesi, alt tutar, tavan, sıklık | Program Kurgusu; Genel Bakış | — | Kurulumu Sıfırla (görülemedi) | — | 12 Kayıt türleri 1 |
| Kazanım ürünü kuralı | Program Kurgusu › Kazanım Ürünleri; Kurulum 2. adım | hedef türü (kategori / ürün), hedef | Program Kurgusu sekmesi | — | görülemedi | menü kategorisi, ürün | 12 Kayıt türleri 2 |
| Ödül ürünü kuralı | Program Kurgusu › Ödül Ürünleri; Kurulum 3. adım | hedef türü (kategori / ürün), hedef | Program Kurgusu sekmesi | — | görülemedi | menü kategorisi, ürün | 12 Kayıt türleri 3 |
| Ödeme yöntemi loyalty geçerliliği | `/loyalty/payment-methods` | yöntem, loyalty geçerli (varsayılan açık) | aynı sayfa | — | — | ödeme yöntemi | 12 Kayıt türleri 4 |
| Cüzdan kartı ayarı (işletme başına 1) | Cüzdan Ayarları; Kurulum 4. adım (çıkarım) | marka adı, kart sembolojisi, tema, damga ikonu, Apple/Samsung logosu, Samsung arka plan görseli, konum, e-posta doğrulaması zorunlu | Cüzdan Ayarları | — | — | işletme bilgileri | 12 Kayıt türleri 5 |
| İşletme kayıt QR'ı | sistem (Cüzdan Ayarları'nda gösterilir) | katılım bağlantısı | Cüzdan Ayarları | — | — | işletme | 12 Kayıt türleri 6 |
| Loyalty kartı / müşterisi | müşteri kendisi (işletme QR'ı, web kartı); panelde ekleme yok | ad, telefon, kart kodu, e-posta, doğrulandı mı, kampanya izni (3 durum), kazanılan puan, işlem sayısı, durum, kayıt tarihi | Müşteriler (`/loyalty/cards`) | görülemedi | görülemedi | program | 12 Kayıt türleri 7 |
| Loyalty hareketi | POS adisyonundan (çıkarım); panelde ekleme yok | tarih, müşteri, tür (earn/spend/refund), durum (confirmed/pending/declined), tutar | Hareketler; web kartı işlem geçmişi | görülemedi | — | loyalty kartı, adisyon (çıkarım) | 12 Kayıt türleri 8 |

Ayrı kayıt olmayan görünümler: Loyalty adisyonu (POS adisyonunun loyalty görünümü) ve Loyalty ürün özeti (adisyon satırlarından toplama). Ek paket aboneliği kaydı bölüm 4.7'de zaten var; Loyalty satırı alanları: paket, deneme bayrağı, başlangıç, bitiş, otomatik yenileme, durum.

### 12.4 İlişkiler

| kaynak kayıt / işlem | etkilediği kayıt veya ekran | nasıl | dayanak |
|---|---|---|---|
| Menü kategorisi, ürün | Program Kurgusu kazanım/ödül seçicisi; Loyalty Ürünleri kategori süzgeci | seçenek kaynağı (deneme kayıtları dahil canlı) | ajan kaydında gözlendi (12 §3, §5) |
| Ödeme yöntemi (POS Ayarları) | `/loyalty/payment-methods`; satış ekranında ödeme | liste kaynağı; geçersiz yöntem loyalty'li adisyonu ödeyemez ve tersi | gözlendi (liste); kural ekran metninden |
| Sadakat programı kurgusu | Loyalty Adisyonları "Mod" sütunu; müşteri bakiyeleri | kurgu değişimi tüm bakiyeleri sıfırlar | ekran metni (tur, pencere) |
| Damga eşiği | Cüzdan ve Kurulum önizlemelerindeki kutu sayısı | canlı | gözlendi |
| Kurulum tamamlandı bayrağı | Genel Bakış | boş durum / dolu pano | gözlendi (boş durum) |
| Cüzdan kartı ayarı | Apple/Samsung/web kartları | görünüm ve kod tipi; damga/puan değişince kart güncellenir | ekran metni |
| İşletme kayıt QR'ı | Loyalty kartı | müşteri okutarak kaydolur | ekran metni |
| POS adisyonu (müşteri kartı bağlanınca) | Loyalty Adisyonları; Loyalty Ürünleri (satır kırılımı); Hareketler | listeye düşer; indirim satırlara dağıtılır; kazanım/harcama/iade hareketi | çıkarım (listeler boş) |
| Loyalty hareketleri | Müşteriler (Puan, İşlem sayısı); Genel Bakış son hareketler | toplam ve sayım | çıkarım |
| İşletme bilgileri | Cüzdan kartı marka adı | boşsa işletme adı | ekran metni |
| Ek paket "Kardo Loyalty" | Kardo Loyalty menü grubu | abonelikle 1 tanıtım girişinden 8 sayfalık gruba | gözlendi (öncesi/sonrası) |
| Cari Hesap / Müşteriler | Loyalty kartı | bağ görülmedi; ayrı kayıt türü gibi | gözlendi (bağ yok) |

### 12.5 Sayılara etkisi

Bölüm 9 ve 11.5'teki toplamlar yeniden hesaplanmadı. Bu bölüm şunları ekler:
- Menü sayfası: +8 Loyalty sayfası; abonelik öncesi menüde sayılan `/loyalty/promo` tanıtım girişi menüden çıktı → net +7 (106 menü girişi sayımı abonelik öncesine aittir).
- Menü dışı yol / görünüm: +4 yeni satır (`/loyalty/payment-methods` ayrı yollu sayfa + 3 sorgu parametreli görünüm). Ek Paketler kategori süzgeci ve Paketlerim zaten bölüm 2.12'de sayılı; yalnız içerikleri değişti.
- Pencere: +13 (önizleme ipuçları tek satır sayıldı; ayrı sayılırsa +15).
- Kayıt türü: +8 satır; bölüm 4.7'deki tek "Kardo Loyalty programı — görülemedi" satırının ayrıntılanmış hâlidir (o satır sayıdan düşülürse net +7).
- Kilitli sayfa: bölüm 9'daki 6 kilitli satırdan biri (Kardo Loyalty) artık kilitli değil (abonelik sürdükçe).

## 13. QR Menü (13 Aralık, yalnız okuma; abonelik alınmadı)

Eski durum aynı: panelde dört QR menü sayfası (Menüler, Geri Bildirimler, QR Ayarları, QR Raporları) kilitli, kilit ekranı yalnız abonelik sayfasına yönlendiriyor. Yeni olan: paket kartı bilgisi ve Kardo'nun açık tanıtım sayfalarından çıkarılan 24 satırlık özellik tablosu, misafir akışı ve ilişkiler 13-qr-menu.md dosyasında. Aşağıdaki satırlar o dosyanın 6. bölümünden alındı; panelde görülmeyenler çıkarımdır.

| Sayfa | Yol | Tür | Durum | Kaynak |
|---|---|---|---|---|
| Menüler (QR Menü) | /pos-settings/qr-menu | tanıtım/kilit | kilitli (2026-12-13 yeniden doğrulandı) | 03; 13 |
| Geri Bildirimler | /pos-settings/qr-menu/feedback | tanıtım/kilit | kilitli | 03; 13 |
| QR Ayarları | /pos-settings/qr-menu/settings | tanıtım/kilit | kilitli | 03; 13 |
| QR Raporları | /pos-settings/qr-menu/reports | tanıtım/kilit | kilitli | 03; 13 |
| Ek Paketler › QR Menü kategorisi | /settings/subscription/addons?category=qr_menu | katalog filtresi | görüldü (2 kart) | 13 |

Pencereler: kilit kutusu (tek düğme "Abonelikleri Aç"). Başka pencere görülmedi.

Beklenen kayıt türleri (açık kaynaktan çıkarım, panelde görülmedi):
1. QR menü (ad, yayın durumu, tema, logo, kapak, dil(ler), ürün sırası, gizli ürünler, senkronizasyon).
2. Masa QR kodu (masa ↔ kod; işletme geneli kod).
3. QR ayarları (sipariş aç/kapa, garson çağırma aç/kapa, çağrı cihazları, konum koruması + yarıçap/servis adresi, mutfak saatleri, sosyal bağlantılar, Wi-Fi, Google işletme bilgisi).
4. Geri bildirim formu (soru, tip: yıldız/emoji/evet-hayır/metin, etkin) ve yanıtları.
5. QR siparişi / garson çağrısı (masa, zaman, durum) → adisyon satırı.
6. QR raporu (tıklama sayıları, saatlik dağılım).

---
