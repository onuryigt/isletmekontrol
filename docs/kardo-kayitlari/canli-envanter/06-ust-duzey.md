# Kardo canlı envanter — 6. Üst düzey sayfalar (Pano, Ciro, Mesai/Mola QR, Abonelik, Personel İndirimleri, Destek, Satış Ekranı)

Okuma: 13 Aralık 2026, Onur'un Chrome'u, kardopos.com/isletme. Yalnızca yapı.

## 6.1 Çerçeve (her sayfada)
- Sol menü: Anasayfa · Ciro · POS Ayarları (21) · Personel Yönetimi (11) · Muhasebe Kayıtları (17) · Stok (9) · Raporlar (21, 5 alt grup) · Mesai / Mola QR · Abonelik · Personel İndirimleri · Kardo Destek · Satış Ekranına Git
- Üst çubuk: kampanya/duyuru şeridi · bildirim zili (son bildirimler + "Tümünü gör" → /general_notifications) · kullanıcı menüsü (Profil Düzenle → kendi personel kartı, Çıkış)

## 6.2 Pano — /isletme
- Ciro İstatistikleri kartı: Günlük / Haftalık / Aylık geçişi; her biri Ciro Grafikleri raporuna bağlanır
- Durum Akışı kartı: son olaylar; "Tümünü Gör" → /pano/durum-akisi
- Günün Yapılacakları kartı: tarih seçici; "Detay" → /pano/gunluk-gorevler
- Günlük Mesailer kartı: bugünün vardiyaları
- Fatura kartı: sekmeler Tüm Faturalar · Ödemeler · Alış Faturaları · Satış Faturaları

### /pano/durum-akisi — Tüm Aktiviteler
- Filtre: Aktivite türü (çoklu), Tarih Aralığı. Zaman akışı listesi.

### /pano/gunluk-gorevler — Günlük Görevler
- Filtre: Görev Günü · Görev Tipi (Ekip Görevi, Bireysel, Rol tabanlı) · Roller (9 rol); önceki/sonraki gün okları

### /general_notifications — Bildirimler
- Bildirim listesi (hesapta boş)

## 6.3 Ciro — /subeler (Şube Ciroları)
- Filtre: Tarih Aralığı; Excele aktar
- Tablo: Şube Adı | Ciro | Servis Ücreti | İkram | İptal | Atık
- Çok şubeli hesapta şubeler yan yana karşılaştırılır.

## 6.4 Abonelik — /kardo-faturalari
- Ayarlar sayfasının yalnızca şirket/fatura bilgileri formunu gösteren görünümüne yönlenir (bkz. 01-pos-ayarlari.md › 1.21 kart 2). Kardo'nun kestiği faturalar listesi bu hesapta görünmedi.

## 6.5 Diğerleri
- Mesai / Mola QR (/mesai-qr), Personel İndirimleri (/personel-indirimleri), Kardo Destek (/destek), Satış Ekranına Git (/pos_credentials): ayrıntıları aşağıda 6.6–6.9 başlıklarında.

## 6.6 Mesai / Mola QR — /mesai-qr (tam ekran kiosk sayfası)
- Panel çerçevesi yok; tablet/ekrana asılmak için tasarlanmış koyu tam ekran.
- Sol: işletme adı, "Şu an gösterilen kod" başlığı, mod adı, açıklama, iki mod düğmesi: "Mesai Giriş / Çıkış" ve "Mola Başlat / Bitir"; altta büyük saat ve tarih.
- Sağ: büyük QR kod; altında geri sayım ("n saniye sonra kod yenilenir") ve "Yenile" düğmesi. Kod birkaç saniyede bir değişir (ekran görüntüsüyle giriş yapılamasın diye).
- Akış: personel kendi mobil uygulamasıyla bu kodu okutur → giriş/çıkış ya da mola kaydı → Personel Takip tablosuna düşer.

## 6.7 Personel İndirimleri — /personel-indirimleri
- Giriş yapan kişinin kendi puan cüzdanı: "Günlük Puan" ve "Kalan Puan".
- QR Menü kapalıyken kırmızı uyarı şeridi çıkıyor (QR Menü aktif değil) → personel ücretsiz/indirimli ürününü QR menü üzerinden puanla alıyor.
- İlişki: Personel kartı › Günlük Ücretsiz İçecek Puanı; Personel Ürün Puanları; Raporlar › Personel Alımı Raporu.

## 6.8 Kardo Destek — /destek
- Liste (talepler) + "Yeni Destek"
- Yeni Destek formu: tür (tek seçim): Acil · Teknik Destek · Kurulum · Eğitim · Yeni Özellik Talebi · Muhasebe/Ödeme; * Telefon Numarası; * Açıklama / Talep; Dosya Ekle; düğmeler İptal, Gönder (gönderilmedi)

## 6.9 Satış Ekranına Git
- Menü bağlantısı bir "gönder" işlemi: POS için oturum bilgisi üretip satış ekranına geçiriyor. Kayıt/oturum oluşturduğu için BASILMADI. Satış ekranı (masalar, adisyon, ödeme) bu envanterin dışında kaldı.

## 6.10 Üst çubuktaki diğer öğeler
- "Yeni panelimizi denemek ister misiniz? — Hemen Dene": Kardo yeni bir panel arayüzü sunuyor; düğme hesabı yeni panele geçiren bir işlem olduğu için BASILMADI. Bu envanter mevcut (eski) panelin kaydıdır.
- Pano üstünde dönemsel teklif şeridi (kalan gün sayacı + "Teklifimi gör").
- Alt bilgi: sürüm numarası (0.1507.0).

## 6.11 Pano canlı görünüm
- İki sütunlu kart düzeni: (1) Ciro İstatistikleri: Günlük / Haftalık / Aylık (Ara) Ciro değerleri + altında çizgi grafik alanı, sağ üstte dönem seçici; (2) Durum Akışı: saat + olay metni + ilgili kayda bağlantı; (3) Günlük Yapılacaklar: gün seçici, "Detay"; (4) Günlük Mesailer: gün seçici; (5) Son Faturalar: tür seçici (Tüm Faturalar, Ödemeler, Alış, Satış).
