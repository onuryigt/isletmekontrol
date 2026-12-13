# Kardo canlı envanter — 2. Personel Yönetimi (11 menü sayfası + alt sayfalar ve pencereler)

Okuma: 13 Aralık 2026, Onur'un Chrome'u, kardopos.com/isletme. Yalnızca yapı; kişi adı, telefon, tutar yok.
Gösterim: `*` zorunlu alan, (pencere) = modal, (sayfa) = ayrı adres. Yollar /isletme altındadır.

Sabit rol listesi (hesapta tanımlı 9 rol, filtrelerde tekrar eder): Yönetici, Barista, Şef, Garson, Müdür, Muhasebe Denetçisi, Stok Denetçisi, Kasiyer, Mesai.

## 2.1 Personeller — /personeller
- Filtre: Hızlı Arama + Rol (çoklu seçim)
- Tablo: Personel Adı | Email | Telefon | Rol | İşlemler
- Düğmeler: Personel Ekle (sayfa /personeller/yeni), Arşiv
- Satıra tıklayınca personel detay sayfası (/personeller/<id>), oradan hareket detayı (/personeller/<id>/hareket-detayi)
- Form ve detay sekmeleri: aşağıda "2.1 ayrıntı" bölümü

## 2.2 Hedefler — /hedefler
- Sekmeler: Aktif Hedefler · Geçmiş Hedefler · Silinmiş Hedefler
- Düğme: Yeni Hedef (/hedefler/yeni)

## 2.3 Mobil Bildirimler — /personel-bildirimleri
- Tablo: Bildirim Başlığı | Bildirim İçeriği | Hedef Kitlesi | Bildirim Görseli | İşlemler
- Düğme: Yeni Mobil Bildirim

## 2.4 Mesai Yönetimi — /mesai-yonetimi
- Haftalık çizelge görünümü; önceki / sonraki hafta okları
- Düğmeler: Yeni Mesai (/mesai-saatler/yeni), Haftalık Mesai (toplu giriş, /mesai-saatler/toplu-giris)
- İndir menüsü: Haftalık Liste · Aylık Liste · Rapor İndir (ay + yıl seçimi) · Çalışma Saati Rapor İndir (/mesai-saatler/mesai-saati-raporu)

## 2.5 Mola Süreleri — /mola-sureleri
- Tablo: Çalışma Saat Aralığı | Mola Süresi | İşlemler. Düğme: Mola Süresi Ekle
- Mantık: vardiya uzunluğu aralığına göre hak edilen mola süresi kuralı. İlişki: Ayarlar › "Mola Kullanımı Aktif mi?", Mesai / Mola QR.

## 2.6 Personel Takip — /personel-saat
- Aylık giriş-çıkış kayıt tablosu: Tarih | Ad | Giriş | Çıkış
- Filtre: Rol; "Önceki Ay" gezinme; Düğme: Kayıt Ekle (/personel-saat/yeni — elle giriş/çıkış kaydı)

## 2.7 Personel Rolleri — /personel-rolleri
- Tablo: Görevi | İşlemler (Düzenle, Sil). Düğme: Yeni Rol

## 2.8 Personel Ürün Puanları — /personel-urun-puanlari
- Ürün başına personele puan (prim puanı) tanımı; başlıksız tablolar hâlinde, kategori kategori (canlı görünüm notu aşağıda)

## 2.9 Görevler — /gorevler
- Filtre: Görev Adı · Hedef tipi (Ekip Görevi, Bireysel, Rol tabanlı) · Görev tipi (Tek Seferlik, Her Gün, Haftanın Belirli Günleri, Ayın Belirli Günleri, Günlük Çoklu Görevler)
- Tablo: Başlık | Planlama | İşlemler
- Düğmeler: Yeni Acil Görev · Genel Görev Raporu (/gorevler/general_task_reports) · Yeni Görev · Arşiv
- İlişki: Pano › Günün Yapılacakları, /pano/gunluk-gorevler; personel mobil uygulaması görevi tamamlar.

## 2.10 Operasyon Anket Soruları — /operasyon-anket-sorulari
- Tablo: Soru | Ağırlık | İşlemler. Düğmeler: Yeni Soru, Arşiv

## 2.11 Operasyon Anketi — /operasyon-anketi
- Tablo: Tarih | İşlemler. Düğmeler: Yeni Operasyon Denetim Anketi (tek tıkla kayıt açar; basılmadı), Arşiv
- Mantık: sorular (ağırlıklı) havuzundan tarihli bir denetim formu üretir, puanlanır.

---

# Ayrıntılar: formlar, alt sayfalar, pencereler

## 2.1 ayrıntı — Personel

### Sayfa: Personel Ekle — /personeller/yeni (başlık "Hesap Ayarları")
- * Personel Adı · Personel Soyadı · * E-Posta
- * Restoran Rolü: Personel / Kurye (düzenlemede ayrıca Ana Hesap)
- Personel Rolü (tanımlı rollerden seçim → yetki seti)
- İşe Giriş Tarihi
- Toplam Mola Süresi (dk)
- Satış Ekranı PIN Kodu (POS'a giriş için sayısal kod)
- Günlük Ücretsiz İçecek Puanı (personelin kendi alımı için günlük hak; bkz. Personel İndirimleri, Personel Ürün Puanları)
- Mesai Aktif (kutu; açıklama: personele mesai tanımlanabilmesi için açık olmalı)
- Düğmeler: İptal, Personel Ekle
- Düzenlemede ek alan: Parola (panel/uygulama girişi)

### Sayfa: Personel detay — /personeller/<id> (9 sekmeli profil)
Üstte profil başlığı; işlem: "İşletme Sahibi Olarak Ata" (onay sorar; basılmadı).
1. Genel Görünüm: bu haftanın shift özeti tablosu (Gün | Mesai Saati | Mesai Süresi | Mola), Hedefler kutusu, "Yeni Mesai" kısayolu
2. Hesap Ayarları: yukarıdaki ekleme formunun aynısı + Parola
3. Kişisel Bilgiler: profil fotoğrafı · Ad · Soyad · Telefon · Doğum Tarihi · Uyruk (ülke listesi) · Kimlik Numarası · Engel Durumu (Belirtilmemiş, Yok, 1./2./3. derece) · Medeni Durum (Belirtilmemiş, Evli, Bekar, Boşanmış) · Çocuk Sayısı (0–10) · Cinsiyet · Kan Grubu · Eğitim Durumu (Belirtilmemiş, Mezun, Öğrenci) · Tamamlanan En Yüksek Eğitim Seviyesi (İlkokul … Doktora) · Son Tamamlanan Eğitim Kurumu
4. Diğer Bilgiler, üç bölüm:
   - Adres Bilgileri: Adres · Ülke · Şehir (81 il) · İlçe (ile bağlı) · Posta Kodu · Ev Telefonu
   - Banka Bilgileri: Maaş · Maaş Ödeme Günü (ayın günü) · Banka Adı · Hesap Türü (Belirtilmemiş, Vadeli, Vadesiz, Çek, Diğer) · Hesap Numarası · IBAN
   - Acil Durum Bilgileri: Aranacak Kişi · Numarası · Yakınlık Derecesi
5. Shift Bilgileri: kişinin shift tablosu (takvim/liste görünümü geçişi) · Yeni Mesai · İndir menüsü (Haftalık Liste, Aylık Liste, Rapor İndir, Çalışma Saati Raporu)
6. Hedefler: kişiye atanmış satış hedefleri
7. Personel Ödemeleri: tablo Hareket Tipi | Tutar | İşlem Türü | Ödeme Şekli | Oluşturulma Tarihi | Belge | İşlemler; düğmeler Yeni Ödeme · Yeni Alacak (Muhasebe › Personel Ödemeleri formuna kişi seçili gider) · Bu Ayı Göster
8. Hesap Hareketleri (personel alımları/puan hesabı): tablo Kullanıcı | Hareket Tipi | Tutar | Güncel Bakiye | İşlem Zamanı | Alınan Ürün | Hareket Kaynağı | göz (hareket detayı penceresi); "Toplam Sayıları Gör" geçişi
9. Kişisel Raporlar · 10. Uyarı - İkaz - Teşekkür: sekme var, içerik kayıt olmadığı için boş (canlı ekran notu aşağıda)

## 2.2 ayrıntı — Hedef Ekle (/hedefler/yeni)
- Üstte üç tür düğmesi: Ürün Satış Hedefi · Kategori Satış Hedefi · Ödeme Tipi Satış Hedefi
- Türe göre ilk alan: Ürünler (çoklu) / Kategoriler (çoklu) / (ödeme tipinde seçim yok ya da ödeme yöntemi)
- Tarih Aralığı · Personeller (çoklu)
- Prim basamakları (satır ekle/sil): Başlangıç · Bitiş · Ödül — kademeli prim: satış adedi/tutarı şu aralıktaysa şu ödül
- Düğmeler: İptal, Kaydet

## 2.3 ayrıntı — Mobil Bildirim Ekle (/personel-bildirimleri/yeni)
- Üstte hedef kitle seçimi (3 tür): Genel Personel Bildirimi · Kişisel Personel Bildirimi · Shifti Olan Personel Bildirimi
- * Başlık · * İçerik · Görsel (dosya); "Kişisel" türünde ek alan: Bildirimin Gönderileceği Personel (çoklu)
- Düğmeler: İptal · Mobil Bildirim Ekle (şablon olarak kaydet) · Kaydet & Gönder

## 2.4 ayrıntı — Mesai
- Mesai Ekle (/mesai-saatler/yeni): Personel · Gün · * Başlangıç · * Bitiş
- Haftalık toplu giriş (/mesai-saatler/toplu-giris): personel × hafta günleri ızgarası (canlı ekran notu aşağıda)
- Çalışma Saati Raporu (/mesai-saatler/mesai-saati-raporu): filtre Tarih Aralığı; "Çalışılan Saat Karşılaştırması" tablosu: Personel | Tanımlı Mesai Süresi | Mesaide Geçirilen Süre | Mola Süresi | Aktif Çalışma Süresi | Mesai İle Limitli Süre

## 2.5 ayrıntı — Mola Süresi Ekle
- Tek satırlık tablo formu: Çalışma Saati (Alt Sınır, saat) · Çalışma Saati (Üst Sınır, saat) · Mola Süresi (dakika) · Çıkabileceği Mola Sayısı

## 2.6 ayrıntı — Personel Takip › Kayıt Ekle
- * Personel · * Tarih / Saat (elle giriş-çıkış damgası)

## 2.7 ayrıntı — Personel Rolü Ekle / Düzenle (yetki matrisi, 107 satır)
- * Rol adı
- Bölüm A, menü erişimi (her menü sayfası için bir kutu, modül başlığı tümünü seçer): Anasayfa · Ciro · POS Ayarları altındaki 21 sayfa · Personel Yönetimi altındaki 11 sayfa + Mesai / Mola QR · Muhasebe Kayıtları altındaki 17 sayfa · Stok altındaki 9 sayfa · Raporlar (Satış, Ürün, Stok, Finans, Çalışan olarak 5 grup) · Abonelik · Personel İndirimleri · Satış Ekranına Git
- Bölüm B, işlem yetkileri (33 kutu):
  - Panel: Ödemeleri Düzenleyebilir · Fatura Onaylayabilir · Fatura Onayı Kaldırabilir · Stok Sayım Kontrolü Yapabilir · Pano'yu Görebilir · Kritik Stok Bildirimi · Personel Bilgilerini Düzenleyebilir · Anasayfada Mesaileri Görebilir · Stok Düzenleyebilir · Kasa Kapanışı silebilir / düzenleyebilir / onaylayabilir · Ürün Teslim / Gönderim Formu Oluşturabilir
  - POS: Ödeme Alabilir · İkram Yapabilir · İndirim Yapabilir · Adisyonda fiyat değiştirebilir · Ürün İptali Yapabilir · Ödeme İptal Yapabilir · Ödenmez Ödeme Yapabilir · Para Çekmecesini Açabilir · Atık Yapabilir · Pos Ekranında Ödeme Düzenleyebilir · POS Ekranında Raporları Görebilir · POS Ekranında Cari Hesapları Yönetebilir · Tükendi yönetimi · Masa Taşıma · Masa Birleştirme · Ürün Taşıma · Masa atayabilir
  - Uygulama/bildirim: Kardo Boss'a Erişebilir · Yeni siparişlerde bildirim gönderilsin · Kardo Ödeme Bildirimlerini Alabilir

## 2.8 ayrıntı — Personel Ürün Puanları
- Her ürün kategorisi ayrı tablo; satırlar ürünler, her ürün için puan değeri (personelin ücretsiz alım puanından kaç puan düşer). Satır içi düzenleme (canlı ekran notu aşağıda).

## 2.9 ayrıntı — Görev Ekle (/gorevler/yeni)
- * Başlık · Açıklama
- Kutular: Açıklama eklenmesi zorunlu · Resim eklenmesi zorunlu · Acil bildirim
- * Görev Tipi: Tek Seferlik (Tarih / Saat) · Her Gün (Saat) · Haftanın Belirli Günleri (7 gün satırı: aktif kutusu + saat) · Ayın Belirli Günleri (1–31 çoklu + saat) · Günlük Çoklu Görevler (Günlük Görev Adedi 1–24, her biri için gün kutuları + saat)
- * Atama Tipi: Ekip Görevi · Bireysel (kişi listesi: seç + "Bildirim atılacak mı?") · Rol tabanlı (rol listesi: seç + bildirim kutusu)
- "Yeni Acil Görev" aynı formu acil + tek seferlik ön seçimiyle açar
- Genel Görev Raporu (/gorevler/general_task_reports): filtre Tarih Aralığı; "Görev Başarı Oranı" tablosu Personel | Tamamladığı Görev Sayısı | Oran

## 2.10 ayrıntı — Operasyon Denetim Sorusu Ekle
- * Soru (metin) · * Ağırlık (tam sayı)

---

# Canlı ekran notları (görsel doğrulama)
- Mesai Yönetimi: üstte hafta aralığı başlığı + önceki/sonraki hafta okları; sağ üstte Yeni Mesai, Haftalık Mesai, İndir menüsü. Vardiya yokken gövde boş.
- Haftalık toplu giriş: tablo; satırlar personel, sütunlar haftanın 7 günü (tarih + gün adı iki başlık satırı) ve "Toplam Saat"; hücreye tıklayıp saat aralığı girilir; hafta okları.
- Personel Ürün Puanları: her kategori bir blok; kategori satırında ve her ürün satırında iki alan: "Kaç Puan ile Ücretsiz Alınır" (sayı) ve "Personel alabilir mi?" (kutu). Kategori satırı alt ürünlere toplu değer verir.
- Personel detay üst sekme çubuğu: kişi adı (Genel Görünüm) · Shift Bilgileri · Personel Ödemeleri · Hesap Hareketleri · sağda "Ayarlar" açılır menüsü (Hesap Ayarları, Kişisel Bilgiler, Diğer Bilgiler, Hedefler, Kişisel Raporlar, Uyarı - İkaz - Teşekkür). Sol kartta fotoğraf, ad, e-posta, telefon, kan grubu. Genel Görünüm'de "Hedef Ekle" kutusu.
- Kişisel Raporlar ve Uyarı - İkaz - Teşekkür sekmeleri bu sürümde yalnızca başlık gösteriyor (içerik yok; yapım aşamasında ya da kayıtla doluyor).

# Görülemeyenler (bu modül)
- Hedef, görev, anket, bildirim kayıtlarının detay/sonuç ekranları: hesapta kayıt yok, kayıt oluşturulmadı.
- Operasyon Denetim Anketi doldurma ekranı: "Yeni" düğmesi doğrudan kayıt açtığı için basılmadı.
- Personel hareket detayı penceresi: içerik kayıtla doluyor.
