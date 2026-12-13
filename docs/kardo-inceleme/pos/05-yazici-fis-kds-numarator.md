# 05 · Yazıcılar, fiş şablonları, KDS, numaratör, arka ekran

Kaynak: `/pos-settings/printers` (+ "Yazıcı Ekle" diyaloğu), `/pos-settings/receipt-templates`, `/pos-settings/order-status-boards`, `/pos-settings/pay-screen-sliders`, işletme ayarları "Yazdırma" bölümü. Yalnız Chrome ile incelendi.

## Yazıcılar
- Liste sütunları: ad, tür, bağlantı. "Varsayılan" etiketi ve sürükle-bırak sıralama var.
- Yeni yazıcı alanları:
  - **tür**: Yazıcı ya da **Mutfak Ekranı (KDS)**. KDS bir "yazıcı" gibi tanımlanıyor ve ürünler ona yönlendiriliyor.
  - yazıcı tipi: termal fiş, **etiket**, nokta vuruşlu
  - bağlantı: Ethernet (IP ve port) ya da USB (yazıcı adı)
  - satır genişliği: 48 ya da 42 karakter
- Ürün başına yazıcı seçimi ürün formunda yapılıyor (bkz. 01). İstasyon yönlendirmesi ürün ile yazıcı arasındaki çoka-çok ilişkiyle sağlanıyor.

## Fiş şablonları
Üç tip var: **adisyon fişi**, **mutfak fişi**, **rapor fişi**. Her tipte birden çok şablon ve "Aktif" durumu var; rotası `/:id/designer`, yani görsel bir şablon tasarımcısı.

## Yazdırma ayarları (14)
- Sipariş girilince yazdır
- Fişte logo
- Masa değişikliğinde yazdır; masa birleşmede yazdır; iptal/iade yazdır
- Masalı satışta kapanışta yazdır; hızlı satışta kuver kapanışında yazdır
- **Paket servis çıktısı onaylanınca gelsin**
- Mutfak fişinde küçük yazı
- Menü ürünlerini tek satırda birleştir
- Hesap yazdırılınca masa rengi değişsin
- Fiş numarası; personel adı
- Adisyon yazdırırken notları göster
- Ayrıca genel ayarlarda **"Hızlı satışta ürün yazdır"** var. Kapalıyken hızlı satış KDS'e gitmiyor ve numaratör bu siparişleri gösteremiyor; panel bunu numaratör sayfasında uyarı olarak söylüyor.

## KDS ve marş
- Genel ayarlarda **"Mutfak yönlendirme (KDS)"** var: menü bileşenleri kendi mutfak ve KDS'ine ayrı kart olarak gidiyor.
- **"Marş (kurs) sistemi"**: kalemler marşlara ayrılıyor ve mutfağa marş marş gönderiliyor. Güncel POS sürümü gerekiyor.

## Numaratör ekranları
Paket servis ve kiosk siparişlerini TV'de **Sırada / Hazırlanıyor / Hazır** olarak gösteriyor. Alanlar: ad, tema (renk çifti), aktif, **hazır kalma süresi** (ör. 10 dk), son bağlantı (cihaz canlılığı).

## Arka ekran (müşteri ekranı) slider
Ödeme ekranında, yani müşteriye dönük ikinci ekranda, görsel slayt gösteriliyor. Ayrıca "Arka ekranda adisyon göster" ayarıyla müşteri sepeti canlı görüyor.

## Zayıf yanlar
- KDS'in yazıcı türü olarak modellenmesi pratik ama KDS'e özgü ayarlar (renk eşikleri, bump, geri alma, istasyon birleştirme) panelde görünmüyor.
- Yazdırma davranışları tek tek anahtarlarla yönetiliyor (14 anahtar); senaryo bazlı bir düzen yok.

## Biz nasıl daha iyi yaparız
- Yazdırma ve yönlendirme kurallarını tek tabloda göstermek: olay (sipariş, iptal, taşıma, kapanış) × hedef (yazıcı, KDS) × kanal.
- KDS'i birinci sınıf yapmak: istasyon, hazırlık süresi hedefi, gecikme renkleri, toplu hazırla, "hepsi hazır olunca servis" (expo) ekranı.
- Yazıcı sağlık izleme (çevrimdışı, kâğıt bitti) ve yazdırma kuyruğuna yeniden deneme; yazıcı düşerse yedeğe aktarma.
