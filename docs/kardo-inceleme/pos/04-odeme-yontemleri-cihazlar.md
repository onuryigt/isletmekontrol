# 04 · Ödeme yöntemleri, ÖKC / POS cihazları, tanımlı cihazlar

Kaynak: `/pos-settings/payment-methods` (+ "Ödeme Yöntemi Ekle" diyaloğu), `/pos-settings/pos-devices` (+ diyalog), `/pos-settings/devices` (+ diyalog), `/pos-settings/tsm-configs`, işletme ayarları "Ödeme" bölümü. Diyaloglar açılıp kaydetmeden kapatıldı. Yalnız Chrome ile incelendi.

## Ödeme yöntemleri
- Varsayılan liste: Nakit, Kredi Kartı, Ödenmez (sistem), Loyalty Ödeme (sadakat). Sürükle-bırak sıralanıyor ve arşivlenebiliyor.
- Yeni yöntem alanları:
  - ad
  - **POS ödeme tipi**: seçim yok / Nakit / Kredi Kartı / Mobil / **Multinet** / **Sodexo**. Yemek kartları "POS cihazına kurulu uygulama gerektirir" notuyla geliyor.
  - "Seçim yok" ise ödeme POS cihazına gönderilmiyor.
  - POS çıktısı alınsın mı
  - ödemeden sonra **para çekmecesini aç**
  - **para üstü hesaplayıcı** göster
  - **entegrasyon olmadan kapatılabilsin**: terminal erişilemezse POS yine de bu yöntemle kapatabilir. Çevrimdışı ve arıza kaçış yolu bu.

## İşletme ayarları "Ödeme" bölümü
İzin verilen indirim oranları, sadece tanımlı indirimler, **"POS ekranı ödeme doğrulamasını kapat"**, **cari hesap aktif**, ortalamadan cariyi hariç tut, ortalamadan ikramı hariç tut, **POS entegrasyon tipi: Entegrasyon yok / Ingenico / Hugin**.

## POS cihazları (ödeme terminali / ÖKC)
Alanlar: cihaz adı, **marka** (Ingenico, Pavo, inPos, Beko, Hugin, PayGo, Beko Cloud, Pay.nl), **model** (IDE280, IWE280, MOVE 5000F, PAX A910SF), seri numarası, bağlantı türü (Ethernet/Network ya da USB), IP adresi, port, **sicil numarası**, **yönetici PIN**.

Bu, APK raporundaki "ÖKC SDK'sı yok" bulgusunu tamamlıyor: ÖKC entegrasyonu APK'da değil. **Web POS ile ağ üzerinden (IP/port) ya da üreticinin bulutu (Beko Cloud) üzerinden** yapılıyor. Pay.nl ise Hollanda/AB pazarı için (Kardo Europe B.V.).

## TSM ayarları
`/pos-settings/tsm-configs` sayfasını bu hesabın yetkisi açmıyor. TSM, ÖKC'lerin Türkiye'deki terminal servis/yönetim merkezi yapılandırması (çıkarım).

## Tanımlı cihazlar (tablet, kiosk, terminal eşleme)
Alanlar: **aktivasyon kodu** ve cihaz adı. Kod cihaz ekranında gösteriliyor, panele yazılınca eşleme tamamlanıyor ve cihaz otomatik bağlanıyor. Cihaz başına kimlik ve bildirim hedefi buradan geliyor; onay bildirimi "KardoPos cihazlarına" gidiyor (bkz. 07).

## Zayıf yanlar
- Ödeme tipi kümesi kapalı; yeni yemek kartı (Ticket, Setcard, Metropol) eklemek Kardo'ya bağlı.
- Parçalı ödeme, hesap bölme ve bahşiş POS ekranında; panelde ayarı görünmüyor (bkz. 09).

## Biz nasıl daha iyi yaparız
- Ödeme yöntemini sağlayıcı ve yöntem olarak iki katmana ayırmak; yeni yemek kartını yapılandırmayla eklemek.
- Terminal sağlık göstergesi (son görülme, son işlem) ve "entegrasyonsuz kapatma" kullanımını raporlayıp uyarmak (suistimal riski).
- Bahşiş: ödeme yöntemine ve personele dağıtım kuralı; kartla bahşişin kasaya etkisi.
