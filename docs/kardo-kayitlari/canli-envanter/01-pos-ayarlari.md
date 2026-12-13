# Kardo canlı envanter — 1. POS Ayarları (21 menü sayfası + alt sayfalar ve pencereler)

Okuma: 13 Aralık 2026, Onur'un Chrome'u, kardopos.com/isletme. Yalnızca yapı. Gösterim: `*` zorunlu alan,
(pencere) = sayfa değişmeden açılan modal, (sayfa) = ayrı adres. Yollar /isletme altındadır.

Genel desenler (bütün modülde tekrar eder):
- Liste sayfası = başlık + sağ üstte "Yeni …" ve "Arşiv" düğmeleri + tablo + her satırda Düzenle / Pasifleştir (sil yerine arşive alma).
- Çoğu listede ilk sütun sürükle-bırak sıralama tutamağı ve/veya çoklu seçim kutusu.
- Ad alanları çok dillidir: TR, EN, RU, UZ, PL, RO, SR sekmeleri (ürün, kategori, opsiyon, ödeme yöntemi adlarında).
- "Arşiv" silinenleri gösterir; geri alınabilir yapı.
- Menüyle ilgili her değişiklikten sonra "Değişiklikleri POS'a Aktar" düğmesi var (kasaların önbelleğini yeniler).

---

## 1.1 Menü Yönetimi — /kategoriler
- Üst düğmeler: Yeni Ürün Kategorisi (pencere), Toplu Fiyat Düzenle (sayfa), Değişiklikleri POS'a Aktar, Excele Aktar, Barkod Yazdır (sayfa), Arşiv. Arama kutusu.
- Kategori kartları: her kategoride Kopyala, Düzenle (pencere), Sil; kategoriye tıklayınca ürün listesi (/kategoriler/<id>/urunler).
- Kategoriler iki seviyeli (üst kategori → alt kategori).

### Pencere: Ürün Kategorisi Ekle / Güncelle
- Kategori adı (7 dil sekmesi)
- Yazıcılar (çoklu seçim; bu kategorinin fişi hangi yazıcılara gider)
- Üst Kategori (seçim)
- Kategori Tipi: Ana Ürünler / Ekstralar / Dahil Edilmeyecekler
- Etiket Yazdır: boş / Hayır / Evet
- Düğmeler: İptal, Ekle/Güncelle

### Sayfa: Kategori ürünleri — /kategoriler/<id>/urunler
- Düğmeler: Değişiklikleri POS'a Aktar, Yeni Ürün (pencere), Arşiv. Ürünler kart/satır olarak listelenir.

### Pencere: Ürün Ekle
- Ürün adı (7 dil)
- Ürün Tipi: Adetli Satış / Ağırlıkla Satış / Konaklama
- * Satış Fiyatı (ondalıklı)
- Paket Servis Fiyatı (ayrı fiyat)
- Yazıcılar (çoklu)
- Ürün KDV Oranı (Ürün KDV grubu seçimi: %0, %1, %10, %20 — bkz. Muhasebe › Ürün KDV Oranları)
- Etiket Yazdır: boş / Hayır / Evet
- * Kategori (ağaç yapılı seçim)
- Ürün Fotoğrafı (dosya)
- Onay kutuları: Menü ürünü (paket/set menü) · Tekil Stok takibi aktif · Dinamik Fiyatlama Aktif · Favori Ürün
- Stok Kodu
- İlişki: "Menü ürünü" işaretlenince Menü Slotları; ürün üzerinden Opsiyonel Ürünler ve Zorunlu Seçim Grupları bağlanır; stok takibi Stok modülüne (reçete) bağlanır.

### Ürün listesi satır işlemleri
- Ürün adına tıkla → ürün detay sayfası · Kopyala (anında çoğaltır) · Düzenle (pencere, "Ürün Güncelle": Ürün Ekle ile aynı alanlar) · Sil (arşive)

### Sayfa: Ürün detay — /kategoriler/<id>/urunler/<id> (reçete ve opsiyon bağlama)
- Üst kart: ürün adı, "Ürün Düzenle" (pencere), "Maliyet" → Muhasebe › Birim Maliyetler ürün detayı
- Kart "Ham Maddeler (satışta stoktan düşecek ürünler)" = reçete: tablo Ürün | Miktar | sil; (+) penceresi "Stok Ürünü Ekle": * Stoklu Ürün · * Miktar · * Birim
- Kart "Ürün Opsiyonları" (ürüne özel ekstra): tablo Malzeme | Stok Miktarı | Ek fiyat | işlemler; (+) penceresi "Ürün İçeriği Ekle": Malzeme adı · Ek fiyat · Varsayılan (kutu) · Stoklu Ürün · Stok Miktarı · Birim
- Kart "Zorunlu Seçim Grupları": tanımlı gruplardan bu ürüne bağlananlar (seçim kutulu liste)
- Kart "Genel Opsiyonlar": Opsiyonel Ürün kategorilerinden bu ürüne bağlananlar (seçim kutulu liste)
- Kart "Fiyat Geçmişi": tablo Fiyat | Tarih (her fiyat değişimi kayda geçer; Barkod Etiketleri'ndeki "son fiyat değişimi" buradan)
- İlişki özeti: Ürün → Reçete (Stoklu Ürünler) → satışta stok düşer → Birim Maliyet / Stok Tüketimi raporları

### Sayfa: Toplu Fiyat Düzenleme — /kategoriler/toplu-fiyat-duzenle
- Tablo: Kategori | Ürün | Fiyat | KDV Oranı | Satış Fiyatı (satır içi düzenleme, tüm ürünler tek ekranda)

### Sayfa: Barkod Etiketleri — /barkod-etiketleri
- Bölüm "Toplu Barkod Arama": çok satırlı kutuya her satıra bir barkod → Barkodları Ara
- Bölüm "Ürün Ara": ürün adı, fiyat değişim tarihi Başlangıç–Bitiş → Filtrele
- Tablo: seçim kutusu | Ürün Adı | Barkod | Fiyat | Son Fiyat Değişimi; Tümünü Seç
- Çıktı düğmeleri: A4 Yazdır, Etiket Yazıcısı

## 1.2 Kampanyalar — /kampanyalar
- Tablo: Kampanya Başlığı | Kampanya Açıklaması | Başlangıç Tarihi | Bitiş Tarihi | Şube | İşlemler
- Düğmeler: Arşivi Göster, Yeni Kampanya
### Sayfa: Kampanya Ekle — /kampanyalar/yeni
- * Kampanya Başlığı · Kampanya Açıklaması · * Başlangıç Tarihi · * Bitiş Tarihi · Günlük Başlangıç Saati (SS:DD) · Günlük Bitiş Saati
- (Kaydedildikten sonra kampanya kuralları/ürünleri ayrı adımda tanımlanıyor olabilir; hesapta kayıt olmadığı için görülemedi.)

## 1.3 Happy Hour — /happy-hour
- Tablo: Başlık | Başlama Tarihi | Bitiş Tarihi | Şube | İşlemler. Düğme: Yeni Happy Hour
### Sayfa: Happy Hour Ekle
- Başlık · Başlama Tarihi · Bitiş Tarihi
- İndirim Türü: Yüzde İndirimi / Tutar İndirimi · İndirim Miktarı
- Ürün veya Kategori: Ürün Kategorisi / Ürün → seçime göre Ürünler (çoklu) ya da Kategoriler (çoklu) açılır
- Gün tablosu: Pazartesi–Pazar için Aktif kutusu + Başlangıç Saati + Bitiş Saati (gün gün farklı saat)

## 1.4 Süreli İndirimler — /sureli-indirimler
- Tablo: Başlık | Başlama Tarihi | Bitiş Tarihi | Şube | İşlemler. Düğme: Yeni Süreli İndirim
### Sayfa: Süreli İndirim Ekle
- Başlık · Başlama Tarihi · Bitiş Tarihi · İndirim Türü (Yüzde / Tutar) · İndirim Miktarı · Ürün veya Kategori → Ürünler / Kategoriler (çoklu)
- Happy Hour'dan farkı: gün-saat tablosu yok, tarih aralığı boyunca geçerli.

## 1.5 QR Menü — /qr/menu (ayrı tasarımlı alt panel)
- Kendi sol menüsü var: Qr Menü Yönetimi, Geri Bildirimler (/qr/menu-geri-bildirim), Ayarlar (/qr/ayarlar/yeni), Raporlar › Tıklama Raporları (/qr/menu-raporlari/tiklama-raporlari), Ana Panele Dön.
- Ayrıntı: bkz. dosyanın sonundaki "QR Menü alt paneli" bölümü (canlı gezinti notu).

## 1.6 Bölümler / Masalar — /oturma-alanlari
- Tablo: sıra tutamağı | Sıra | Oturma Alanı Adı | İşlemler: Masalar (göz), Tasarım Görünümü (ekran simgesi), Düzenle, Pasifleştir
- Düğmeler: Yeni Bölüm, Arşiv
### Sayfa: Bölüm Ekle / Güncelle — * Oturma Alanı Adı
### Sayfa: Masalar — /oturma-alanlari/<id>/masalar
- Tablo: sıra | Masa Adı | Düzenle, Pasifleştir. Düğmeler: Yeni Masa, Toplu Yeni Masa, Arşiv
- Masa Ekle / Güncelle: * Masa Adı
- Toplu Yeni Masa: Masa Adedi (tek alan; adet kadar masa üretir)
### Sayfa: Tasarım Görünümü (kroki) — /oturma-alanlari/<id>/tasarim-gorunumu/yeni
- Izgara üzerinde masaları yerleştirme tuvali; düğmeler: Ayarlar (pencere), Tasarımı Kaydet
- Pencere "Kroki Ayarları": Satır x Sütun Sayısı (5x8, 5x10, 8x10, 10x10, 8x13, 13x21) · Tasarım modu göster (kutu)
- Pencere "Masa Oluştur": Genişlik · Yükseklik · Sandalye (sayı) · Görünüm (dikdörtgen / daire) · hangi masa (seçim: Bölüm - Masa adı)

## 1.7 Paket Servis Adresleri — /paket-servis-adresleri
- Tablo: Müşteri | Telefon | Adres | Açıklama | İletişim No | İşlemler. Düğme: Excele Aktar (kayıtlar POS'tan paket siparişle oluşur; panelde "yeni" yok)

## 1.8 Müşteriler — /musteriler (cari/veresiye müşteri)
- Tablo: Ad Soyad | Telefon | Eksiye Düşebilir Mi? | Bakiye | İşlemler. Düğmeler: Yeni Müşteri (pencere), Arşiv
- Pencere "Müşteri Ekle": * Ad · Soyad · * Telefon · Eksiye Düşebilir Mi? (kutu)
- İlişki: Ayarlar › "Cari Hesap Aktif"; bakiye POS'ta cari ödeme ile değişir.

## 1.9 Opsiyonel Ürünler — /opsiyonel-urunler (ekstra malzeme)
- Düğmeler: Yeni Opsiyonel Ürün Kategorisi, Yeni Opsiyonel Ürün, Arşiv
### Sayfa: Opsiyonel Ürün Kategorisi Ekle
- Gösterim Adı (7 dil) · Sıra · "Aynı seçenek birden fazla seçilebilsin" (kutu)
### Sayfa: Opsiyonel Ürün Ekle
- Opsiyon Adı (7 dil) · Kategori · * Ek fiyat · Stoklu Ürün (stok bağlantısı) · Stok Miktarı · Birim (Miligram, Gram, Kilogram, Mililitre, Santilitre, Litre, Milimetre, Adet, Deste, Düzine) · Gösterim Sırası

## 1.10 Zorunlu Seçim Grupları — /urun-opsiyonlari
- Tablo: sıra | Gösterim Adı | Opsiyon Adı | Seçim Durumu | İşlemler. Düğmeler: Yeni Zorunlu Seçim Grubu, Arşiv
### Sayfa: Zorunlu Seçim Grubu Ekle
- Gösterim Adı (7 dil) · Opsiyon Adı (7 dil) · * Seçim Durumu: Tekli Seçim / Çoklu Seçim · Minimum Seçim Sayısı · Maksimum Seçim Sayısı · "Aynı seçenek birden fazla seçilebilsin"
- Altında "Zorunlu Seçim Grupları" bölümü (grubun seçenek satırları burada eklenir)

## 1.11 Menü Slotları — /menu-slotlari (set menü bileşen yuvaları)
- Tablo: Gösterim Adı | Kaynak kategori | Bileşenler | İşlemler. Düğmeler: Değişiklikleri POS'a Aktar, Yeni Menü Slotu, Arşiv
### Sayfa: Menü Slotu Ekle
- Gösterim Adı (7 dil) · Opsiyon Adı (7 dil) · Kaynak kategori (seçim: "Elle ürün listesi" ya da bir kategori) · Minimum / Maksimum Seçim Sayısı · "Aynı seçenek birden fazla seçilebilsin"
- "Bileşenler" bölümü (elle ürün listesi seçilince ürünler tek tek eklenir)

## 1.12 Ödeme Yöntemleri — /odeme-yontemleri
- Tablo: sıra | Ödeme Yöntemi | Düzenle, Pasifleştir. Düğme: Yeni Ödeme Yöntemi
### Sayfa: Ödeme Yöntemi Ekle / Güncelle
- Ad (7 dil)
- Kutular: Para Üstü Hesaplayıcı Göster · Ödemeden sonra para çekmecesini aç · Pos Çıktısı Alınacak Mı? · Entegrasyon Olmadan Kapatmaya İzin Ver
- Pos Ödeme Tipi: Nakit / Kredi Kartı / Mobil Ödeme / Multinet / Sodexo

## 1.13 Tanımlı Cihazlar — /cihazlar
- Tablo: Cihaz Adı | Platform | Terminal Türü | Cihaz ID'si | İşlemler. Düğme: Yeni Tanımlı Cihaz
### Sayfa: Tanımlı Cihaz Ekle
- Aktivasyon Kodu (cihazda görünen kodla eşleme) · Cihaz Adı
- Terminal Türü: Pos (sadece sipariş alır) / Servis (sipariş alır, yazıcı ve POS servisi) / Müşteri Ekranı / Mutfak Ekranı / Kiosk
- Yazıcı Servisi · POS Servisi · Bağlı Bulunduğu Terminal (seçimler)
- Görünüm: Varsayılan / Bilgisayar / Tablet / Telefon
- Etiket Yazıcı · Mutfak Ekranı · Pos Cihazı · Pos Cihazları (çoklu) · Varsayılan Yazıcı
- Kutular: Pos Ekranında Fotoğraf Göster · Siparişlerde bu terminalde zil çal · Yazılımsal Klavyeyi Gizle · Garson Çağırma Bildirimi Alabilir · Garson çağırmada zil çal

## 1.14 Terminaller — /terminaller
- Tablo: Terminal Adı | E-Posta | İşlemler. Düğmeler: Yeni Terminal, Arşiv
### Sayfa: Terminal Ekle
- * Terminal Adı · * E-Posta · Parola · Terminal Türü (yukarıdaki 5 tür) · Yazıcı Servisi · POS Servisi · Bağlı Bulunduğu Terminal
- Not: terminal = kasaya giriş yapan ayrı bir hesap (e-posta + parola).

## 1.15 Yazıcılar — /yazicilar
- Tablo: sıra | Yazıcı Adı | Yazıcı Tipi | Bağlantı Türü | Hesap Yazıcısı Mı? | Düzenle, Pasifleştir. Düğmeler: Yeni Yazıcı, Arşiv
### Sayfa: Yazıcı Ekle / Güncelle
- * Yazıcı Adı · Tür: Yazıcı / Mutfak Ekranı · Yazıcı Tipi: Termal Fiş / Etiket / Nokta Vuruşlu · Satır Genişliği: 48 / 42 · Bağlantı Türü: Ethernet / USB · Bağlantı Noktası
- Etiket yazıcı için: Etiket Genişliği · Etiket Yüksekliği · Baskı Yönü (Soldan Sağa / Aşağıdan Yukarı) · Müşteri Adı / Ürün / Zaman / İçerik Yazı Boyutu

## 1.16 Arka Ekran Slider — /ekran-slider (müşteri ekranı görselleri)
- Tablo: sıra | Fotoğraf | İşlemler. Düğmeler: Yeni, Arşiv
- Ekle: Fotoğraf (dosya) · Ekranda Kalma Süresi (sn)

## 1.17 Masa Renkleri — /masa-renkleri
- Tablo: Renk | Başlangıç Dakikası | İşlemler. Düğme: Yeni Masa Rengi (pencere)
- Pencere: 22 hazır renkten seçim · Başlangıç Dakikası (masa şu dakikadan sonra bu renge döner; bekleme süresi uyarısı)

## 1.18 İndirim Türleri — /indirim-turleri
- Filtre: Hızlı Arama. Tablo: İndirim Adı | İndirim Türü | İndirim Miktarı | İşlemler. Düğme: Yeni İndirim Türü
- Ekle: * İndirim Adı · İndirim Türü: Yüzdelik / Tutar · * İndirim Miktarı
- İlişki: Ayarlar › "Sadece Tanımlı İndirimler Uygulanabilir", Raporlar › İndirim Raporları.

## 1.19 Ön Tanımlı Notlar — /on-tanimli-notlar
- Tablo: Not | İşlemler. Düğmeler: Yeni Ön Tanımlı Not (pencere), Arşiv. Pencere: * Not

## 1.20 POS Onayları — /pos-onay-talepleri
- Filtre: Durum (Tümü, Bekliyor, Onaylandı, Reddedildi, Geri çekildi, İptal edildi, Uygulandı, Uygulanamadı) · İşlem türü (Tümü, Kalem iptali, Adisyon iptali, İkram, Fiyat değişikliği, Ödeme silme, Zayi, İndirim) · Tarih aralığı
- Liste: talepler (hesapta kayıt yok; sütunlar görülemedi)
### Sayfa: POS Onay Ayarları — /pos-onay-ayarlari/duzenle (Ayarlar'dan açılır)
- Tablo: İşlem türü | Onay iste (kutu) | Eşik tutarı — 7 satır: Kalem iptali, Adisyon iptali, İkram, Fiyat değişikliği, Ödeme silme, Zayi, İndirim (eşik: bu tutarın üstü onaya düşer)
- SMS gecikmesi (dakika, 1–120): onay bekleyen talep bu süre yanıtsız kalırsa SMS
- Onaycılar: kişi listesi (kutu) × hangi uygulamadan onaylayabilir: Kardo / Kardo Boss / Kardo Manager
- Bildirim gidecek KardoPos cihazları (çoklu)

## 1.21 Ayarlar — /ayarlar
Kartlar:
1. Ayar tablosu (Ayar | Durum) — 60 anahtar, hepsi anında kaydolan aç/kapa ya da seçim:
   - Genel: Varsayılan Dil (9 dil) · Logo yükle
   - Masa/satış akışı: Masalı Satışı Aç · Hızlı Satışı Aç · Çoklu Adisyona İzin Ver · Açık Masaları Göster · Benim Masalarım sekmesini göster · Masa kartında personel adını göster · Masa Açılışında Müşteri Adı Sor · Masa Açılışında Müşteri Sayısı Sor · Ödeme Tamamlanınca Masayı Kapat · Ödeme Tamamlanınca Adisyonu Kapat · Sipariş Sonrası Yönlendirme (Şifre Ekranı / Masa Ekranı / Adisyon İçerisinde Kal) · Paroladan sonra yönlenecek sayfa (Masalar / Hızlı Satış) · Otomatik Şifre Ekranına Dönme Süresi (10–180 sn) · Ürün Eklendikten Sonra Ürün Detayında Kalma Opsiyonu Göster · Adetli Seçimde Opsiyon Adedini Ürünlere Dağıt
   - Yazdırma: Sipariş girilince yazdır · Masa Değişikliğinde Yazdır · Masa Birleşmede Yazdır · İptal / İade Yazdır · Fişte Logo Yazdır · Fişte Fiş Numarası Yaz · Fişte Personel Adı Yaz · Mutfak Fişlerinde Küçük Yazı · Menü ürünlerini yazdırmada tek satırda birleştir · Hesap Yazdırılınca Renk Değiştir · Hızlı Satışta Ürün Yazdır · Masalı Satışta Masa Kapanışında Yazdır · Hızlı Satışta Kuver Kapanışında Yazdır · Adisyon yazdırırken notları göster · Paket servis çıktısı onaylanınca gelsin · POS'tan yazıcıya mesaj gönderme aktif
   - Ödeme/cihaz: POS cihazı kontrol et · Pos Entegrasyon Tipi (Entegrasyon Yok / Ingenico / Hugin) · Pos Ekranı Ödeme Doğrulamasını Kapat · Kardo Servisi Gerekli · Tartı Entegrasyonu Aktif · Arka Ekranda Adisyon Göster · Sipariş Zil Numarası Tanımla
   - Denetim/zorunluluklar: İkramda Not Zorunlu · Atıkta Not Zorunlu · İptalde Not Zorunlu · İndirim yaparken Not Zorunlu · Fiyat değiştirmede sebep zorunlu · İzin Verilen İndirim Oranları (metin) · Sadece Tanımlı İndirimler Uygulanabilir · Personel Ücretsiz Ekstra Ürün Alamaz
   - Cari/paket: Cari Hesap Aktif · Telefondan sipariş alma aktif · Siparişe Kurye Atama Aktif
   - Stok/mutfak: Satışta Stok Düşüşü Aktif · Stok Olmadan İmalata İzin Ver · Mutfak Ekranında Ürünler Ayrı Gözüksün · Menü Bileşenlerini İstasyonlara Yönlendir · Marşlar (Servis Sırası) + Marş İsimleri (en fazla 6 ad)
   - Personel: Mola Kullanımı Aktif mi? · Onaylanmamış vardiyalar için de hatırlat
   - Rapor: Cari ödemeler ortalama hesap tutarına katılmasın · İkramlar ortalama hesap tutarına katılmasın
2. Fatura / şirket bilgileri formu: Fatura Tipi (Kurumsal / Bireysel) · Şirket Tipi (Şahıs, Limited, Anonim, Adi Ortaklık, Kooperatif) · Şirket Ünvanı · Vergi Numarası · Vergi Dairesi · Adres · Ülke · Şehir · İlçe · Vergi Levhası (dosya) · Açılış saati · Kapanış saati → Kaydet
3. Servis Ücreti: * Servis Ücreti Tipi (Sabit Tutar / Yüzde / Müşteri Başı Ücret) · * Tutar · otomatik uygula (kutu) → Kaydet
4. Bağlantılar: Fiş Şablonları · POS Onay Ayarları · POS Onay Talepleri · Kardo destek ekibine yönetici erişimi aç/kapa düğmesi
### Sayfa: Fiş Şablonları — /fis-sablonlari
- Üç bölüm: Adisyon Fişi · Mutfak Fişi · Rapor Fişi; her birinde "Şablon Adı" + Yeni Şablon (şablon düzenleyici kayıt oluşunca açılır; görülemedi)

---

## QR Menü alt paneli (canlı gezinti notu)
- /qr/menu ayrı bir çerçevede açılıyor: sol menü Qr Menü Yönetimi · Geri Bildirimler · Ayarlar · Raporlar › Tıklama Raporları · Ana Panele Dön; sağ üstte tema (açık/koyu) düğmesi.
- Bu hesapta QR Menü etkin değil: yönetim sayfası boş geliyor, Geri Bildirimler / Ayarlar / Tıklama Raporları adresleri yönetim sayfasına geri dönüyor. Alt sayfaların içeriği GEZİLEMEDİ (modül kapalı / paket dışı).
- Adlardan anlaşılan kapsam: menünün QR ile yayını, müşteri geri bildirimi toplama, QR menü görünüm ayarları, ürün tıklama istatistiği. Personel İndirimleri sayfası da QR Menü'ye bağlı (bkz. 06-ust-duzey.md).

## Canlı ekran notları
- Menü Yönetimi: üstte arama kutusu; altında iki seviyeli kategori ağacı (sürükle-bırak tutamaklı); her satırın sağında Kopyala, Düzenle, Sil simgeleri; sağ üstte Yeni Ürün Kategorisi, "İşlemler" açılır menüsü (Toplu Fiyat Düzenle, POS'a Aktar, Excele Aktar, Barkod Yazdır) ve Arşiv.

## Görülemeyenler / açık kalanlar (bu modül)
- QR Menü alt sayfaları (4 sayfa): modül bu hesapta kapalı.
- Kampanya kural adımı, fiş şablonu düzenleyicisi, POS onay talebi satır ayrıntısı, menü ürünü (set menü) bileşen ekranı, dinamik fiyat ayrıntısı, müşteri cari hareketleri: kayıt oluşturmak gerektirir, oluşturulmadı.
