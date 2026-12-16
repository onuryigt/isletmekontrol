# İşletmeKontrol • POS karşılaştırması

Karşılaştırma üç ayrı soruya odaklanıyor. Kesinti olduğunda satış korunuyor mu? Kasiyer sıradaki işlemi kolayca bulabiliyor mu? Yönetici hata ve istisnaları izleyebiliyor mu?

**Kanıt sınırı** — Simpra ve Mahalle POS için resmi ekran görüntüleri, ürün sayfaları ve Windows paketlerindeki seçili modüller incelendi. Kardo için Android görselleri ve daha önce kaydedilmiş panel incelemesi kullanıldı. Canlı rakip hesaplarına girilmedi. Çizgi (—) bu kaynaklarda yeterli kanıt bulunmadığını gösterir. Rakiplerin kesinti süresi veya gerçek işlem hızı ölçülmedi.

| Modül | Simpra | Mahalle POS | Kardo | İşletmeKontrol RC3 | Kalan kontrol |
|---|---|---|---|---|---|
| 01 Terminal | Windows Electron | Windows Electron | PIN ve altı terminal türü | Web kasası ve yerel ajan | Gerçek cihazda açılış |
| 02 Arayüz | Vue izleri | React, Radix, Inter | React | React ve TypeScript | Marka ve erişilebilirlik turu |
| 03 Masa | Renkli masa planı | Masalı veya self servis | Bölüm, taşıma, birleştirme | Bölüm doluluğu, toplam, boş/dolu filtresi ve arama | İki cihaz aynı masada |
| 04 Hızlı satış | — | Masasız kasa | Hızlı satış seçeneği | F4 ve doğrudan hızlı satış | Yoğun saatte işlem süresi |
| 05 Katalog | Menü ve arama | Fotoğraflı kartlar | Ürün ve seçenekler | 44 piksel dokunma alanı, kategori rengi ve seçili adet | Gerçek menü fotoğrafları |
| 06 Sepet | Ödemede görünür adisyon | Sabit sepet ve tutar | Sepet ayrıntısı | Masaüstünde ayrı kaydırılan ödeme bölümü | Farklı kasalarda dokunma testi |
| 07 Hesap bölme | Kısmi ve çoklu | — | Kaleme veya kişiye göre | Kalem, tutar, eşit pay | Farklı müşteri grupları |
| 08 Ödeme ve iade | Ödeme seçenekleri | PAX bileşeni | Nakit, kart, QR, cari | Belirsiz iptalde koruma, iade parçası takibi | Banka mutabakatı ve gerçek ÖKC |
| 09 İnternetsiz satış | Çevrimdışı izinleri | Sipariş ve otomatik eşitleme | Bağlantı göstergesi | Çevrimdışı sipariş ve nakit | Kesinti sırasında cihaz yeniden başlatma |
| 10 Eşitleme | Toplu yazma izleri | Bekleyen işlem kayıtları | — | Kayıp cevapta işlem kimliği kontrolü | Aynı anda iki kasa |
| 11 Mutfak | Anlık sipariş iletimi | Bar ve mutfak ayrımı | İstasyon ve servis sırası | Yönlendirme, kesinti sonrası tam yenileme | Gerçek mutfak ekranı |
| 12 Fişler | Yazdırma kuyruğu | Yazdırma görevleri | USB ve ağ yazıcısı | Fiziksel yazıcı sırası, belirsiz teslim filtresi | Kağıt bitti, bağlantı koptu |
| 13 Sipariş takibi | Paket servis | Numara ve mutfak bildirimi | Hazırlık numaratörü | Sipariş ve istasyon durumu | Müşteri ekranı karşılaştırması |
| 14 Vardiya | Toplu adisyon devri | — | Kasa açılış ve kapanışı | Yetkili toplu devir, adisyon bazında hata listesi | Eşzamanlı iki kasada devir |
| 15 Gün sonu | Satış dışı kasa hareketi | Rapor ekranı | X ve Z, kupür | İade gününün eşlenmesi, X ve simüle Z kontrolü | Geç gelen gerçek cihaz sonucu |
| 16 Şubeler | Merkezi yönetim | Çok şubeli paket | Panelden menü yayını | Şube yetkisi ve menü yayını | Eşzamanlı çok şubeli yayın |
| 17 Personel | Cihaz ve çalışan yetkisi | — | PIN, QR, uzaktan onay | Rol sınırları ve uzaktan onay | İşletmenin gerçek rol listesi |
| 18 Teslimat | Çevrimiçi sipariş | — | Kurye ve ileri tarih | Kurye geçmişi, tarih aralığı ve CSV raporu | Gerçek platform bağlantıları |
| 19 Yerel kayıt | IndexedDB ve Dexie | SQLite | — | IndexedDB ve ajan kuyruğu | Depolama kapalıyken dayanıklılık |
| 20 Mobil | Android POS | Android POS | Android POS | Web el terminali ve ayrı personel uygulaması | Yerel uygulama ile görev bazında kıyas |


## RC3 doğrulama kaydı

Mac için [başlangıç kılavuzu](pos-rc3-mac.txt) iki personelle yerel denemeyi anlatır. Kurulum, çalıştırma, kapatma ve tekrar açma Linux üzerinde PostgreSQL 16 ile denendi. Gerçek macOS doğrulaması bekleniyor.

- [Simpra ve çevrimdışı satış](rc3-simpra.md) • [Kardo ve adisyon devri](rc3-kardo.md) • [Mahalle ve arayüz](rc3-mahalle.md)
- [Ödeme ve iade](rc3-payment.md) • [Mutfak ve yazıcı](rc3-printing.md) • [Teslimat ve raporlar](rc3-matrix.md)

REA 7.1.0 otomatik JavaScript incelemesi Windows paketlerinde sonuç üretmeden sonlandı. REA'nın ayrıştırıcısıyla seçilen dokuz Windows JavaScript dosyası ve Kardo'nun halka açık iki sayfasındaki altı betik doğrudan tarandı. [Dosya özetleri ve 16 konu için terim sayıları](rc3-rea.json) yalnızca statik gözlemdir. Kardo'nun herkese açık tanıtım ve giriş sayfaları kasa uygulamasının iç kodunu göstermez. Ekran bulguları ve kaynak bağlantıları [önceki incelemede](pos-rc2-kiyas.md) yer alır.

API birim testleri 1.300/1.300, kasa ajanı 43/43, seçilen 20 web dosyasında 246/246 geçti. İlk PostgreSQL turunda gönderilmiş kalemi silmeye çalışan yeni devir testinin temizlik adımı başarısız oldu ve sonraki testi de etkiledi. Test devredilen hesabı ödeme yoluyla kapatacak şekilde düzeltildi. Son PostgreSQL turunda 9 pakette 79/79 geçti. Tüm projenin tüm testleri baştan çalıştırılmadı.

Chromium üzerinde iki adisyon devredildi. Ayrı kasada kesinti sırasında sipariş girildi, bağlantı gelince kuyruk boşaldı. 275 TL nakit satış ile 70 TL karma satıştan sonra 35 TL kart iadesi yapıldı. X ve sanal Z raporlarında 310 TL, kasa ve cihaz farkında sıfır görüldü.

## Canlı satıştan önce

Gerçek banka ve ÖKC mutabakatı, belirsiz cihaz sonucunun sağlayıcıdan kesinleştirilmesi, e-belge, fiziksel yazdırma ve elektrik kesintisi, iki kasada eşzamanlı vardiya devri ve gerçek kurye bağlantıları ayrıca doğrulanmalıdır. Adisyon devri kayıt başına sonuç verir. Başarısız kayıtları listeyi yenilemeden tekrar göndermeyin.
