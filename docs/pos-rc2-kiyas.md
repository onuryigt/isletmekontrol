# İşletmeKontrol • POS karşılaştırması

Karşılaştırma üç ayrı soruya odaklanıyor. Kesinti olduğunda satış korunuyor mu? Kasiyer sıradaki işlemi kolayca bulabiliyor mu? Yönetici hata ve istisnaları izleyebiliyor mu?

**Kanıt sınırı** — Simpra ve Mahalle POS için resmi ekran görüntüleri, ürün sayfaları ve Windows paketlerindeki seçili modüller incelendi. Kardo için Android görselleri ve daha önce kaydedilmiş panel incelemesi kullanıldı. Canlı rakip hesaplarına girilmedi. Çizgi (—) bu kaynaklarda yeterli kanıt bulunmadığını gösterir. Rakiplerin kesinti süresi veya gerçek işlem hızı ölçülmedi.

| Modül | Simpra | Mahalle POS | Kardo | İşletmeKontrol RC2 | Kalan kontrol |
|---|---|---|---|---|---|
| 01 Terminal | Windows Electron | Windows Electron | PIN ve altı terminal türü | Web kasası ve yerel ajan | Gerçek cihazda açılış |
| 02 Arayüz | Vue izleri | React, Radix, Inter | React | React ve TypeScript | Marka ve erişilebilirlik turu |
| 03 Masa | Renkli masa planı | Masalı veya self servis | Bölüm, taşıma, birleştirme | Bölüm doluluğu, toplam, boş/dolu filtresi ve arama | İki cihaz aynı masada |
| 04 Hızlı satış | — | Masasız kasa | Hızlı satış seçeneği | F4 ve doğrudan hızlı satış | Yoğun saatte işlem süresi |
| 05 Katalog | Menü ve arama | Fotoğraflı kartlar | Ürün ve seçenekler | 44 piksel dokunma alanı, kategori rengi ve seçili adet | Gerçek menü fotoğrafları |
| 06 Sepet | Ödemede görünür adisyon | Sabit sepet ve tutar | Sepet ayrıntısı | Masaüstünde ayrı kaydırılan ödeme bölümü | Farklı kasalarda dokunma testi |
| 07 Hesap bölme | Kısmi ve çoklu | — | Kaleme veya kişiye göre | Kalem, tutar, eşit pay | Farklı müşteri grupları |
| 08 Ödeme ve iade | Ödeme seçenekleri | PAX bileşeni | Nakit, kart, QR, cari | Belirsiz cevapta ikinci işlem engellenir | Banka mutabakatı ve gerçek ÖKC |
| 09 İnternetsiz satış | Çevrimdışı izinleri | Sipariş ve otomatik eşitleme | Bağlantı göstergesi | Çevrimdışı sipariş ve nakit | Kesinti sırasında cihaz yeniden başlatma |
| 10 Eşitleme | Toplu yazma izleri | Bekleyen işlem kayıtları | — | Çakışmalı adisyon diğerlerini bekletmez | Aynı anda iki kasa |
| 11 Mutfak | Anlık sipariş iletimi | Bar ve mutfak ayrımı | İstasyon ve servis sırası | Ürün ve kategori yönlendirme | Gerçek mutfak ekranı |
| 12 Fişler | Yazdırma kuyruğu | Yazdırma görevleri | USB ve ağ yazıcısı | Yalnız hatalı fişler tekrar denenir | Kağıt bitti, bağlantı koptu |
| 13 Sipariş takibi | Paket servis | Numara ve mutfak bildirimi | Hazırlık numaratörü | Sipariş ve istasyon durumu | Müşteri ekranı karşılaştırması |
| 14 Vardiya | Toplu adisyon devri | — | Kasa açılış ve kapanışı | Personel ve kasa oturumu | Simpra’daki toplu devirle eşdeğerlik açık |
| 15 Gün sonu | Satış dışı kasa hareketi | Rapor ekranı | X ve Z, kupür | İade gününün eşlenmesi, X ve simüle Z kontrolü | Geç gelen gerçek cihaz sonucu |
| 16 Şubeler | Merkezi yönetim | Çok şubeli paket | Panelden menü yayını | Şube yetkisi ve menü yayını | Eşzamanlı çok şubeli yayın |
| 17 Personel | Cihaz ve çalışan yetkisi | — | PIN, QR, uzaktan onay | Rol sınırları ve uzaktan onay | İşletmenin gerçek rol listesi |
| 18 Teslimat | Çevrimiçi sipariş | — | Kurye ve ileri tarih | Paket servis ve kurye ekranları | Platform bağlantıları |
| 19 Yerel kayıt | IndexedDB ve Dexie | SQLite | — | IndexedDB ve ajan kuyruğu | Depolama kapalıyken dayanıklılık |
| 20 Mobil | Android POS | Android POS | Android POS | Web el terminali ve ayrı personel uygulaması | Yerel uygulama ile görev bazında kıyas |

## Teknik incelemeden çıkan kararlar

REA 7.1.0 ile iki Windows paketinin seçili bölümlerinin dosya envanteri karşılaştırıldı. Otomatik JavaScript analizi bu ortamda tamamlanamadı. REA ile gelen Babel ayrıştırıcısıyla dokuz JavaScript dosyasında sözdizimi ağaçları tarandı. Bunlar üçüncü taraf kütüphaneleri de kapsar. Çağrı sayıları aynı işlemin kaç defa yapıldığını veya performansı göstermez. Rakip uygulamaların kodu ve görselleri dağıtıma alınmadı. [İnceleme kaydı](pos-rc2-rea.json) dosya özetlerini, seçili çağrı sayılarını ve iki paketin RC2 ile ayrı envanter kıyaslarını içerir. Ortak dosya sayısı özellik benzerliğini göstermez.

| İncelenen bölüm | Gözlem | Bizdeki uygulama ve doğrulama |
|---|---|---|
| Simpra, iki ana paket | Her birinde üç bulkPut ve bir bulkAdd çağrı noktası var. Toplu kayıt, tek başına kesintisiz çalışma kanıtı değildir. | offline/sync.ts çakışmada diğer adisyonların işlenmesine izin veriyor. Chromium denemesinde iki ürün kesintide girildi, çevrimiçi kuyruk boşaldı ve 275 TL tek satış oldu. |
| Simpra, çoklu tahsilat ve adisyon kapama | İki ayrı dosyada çoklu ödeme durumu ile kısmi ödemeden kalan tutar izleri görüldü. | İkiye bölme, kalan pay, kart ve nakdin ayrı izlenmesi, bir kalemin iadesi, X ve Z toplamları tek turda denendi. |
| Mahalle, ana süreç ve yerel veri | Yerel kayıt ve yazdırma kuyruğu için 32 transaction ve 7 enqueue çağrı noktası, bekleyen yazdırma işlerini kurtarma işaretleri var. | Kasa ajanı eski yanıtın yeni denemeyi silmesini engelliyor. Tarayıcı yalnız hatalı yazıcıyı yeniden deniyor. Fiziksel bağlantı kesme testi açık. |
| Mahalle, katalog ve sepet | Fotoğraflı ürün kartları, sabit sepet ve tutar alanı resmî görsellerde izlenebiliyor. | Kendi tasarım sistemimizde kategori tonları, adet ve fiyat hiyerarşisi, masaüstünde ayrı kaydırılan ödeme bölümü. 390, 1024 ve 1366 piksel genişliğinde kayıt alındı. |
| Kardo, Android galerisi ve kayıtlı panel notları | Bölüm, durum, tutar, son sipariş zamanı ve hızlı satış görünür. Kardo için çalıştırılabilir paket analizi yapılmadı. | Bölüm bazında açık hesap toplamı, doluluk ve tek dokunuşla filtreleme eklendi. Arama sonucunda Enter yalnızca görünür tek masayı açıyor. |

İncelenen Windows dosyaları Mahalle için ana süreç, preload ve arayüz paketi, Simpra için ana süreç, preload, iki ana paket, çoklu ödeme ve adisyon kapama paketleridir. Karşılaştırma yöntemi yerel ve statiktir. Deneme sonuçları yalnızca İşletmeKontrol'e aittir.

## Pilot öncesi öncelikler

1. Terminal onayından hemen sonra sunucu durursa cihaz sonucunu güvenilir biçimde geri alıp muhasebe kaydına bağlamak gerekir. Kısmi cihaz onayını elle takip etmek canlı satış için yeterli değildir. Bekleyen iadeler bu sırada gün sonunu durdurabilir.
2. Gerçek ÖKC, e-belge ve kart sağlayıcısıyla eşleşme, iptal ve tekrar deneme ayrı kabul ister. Deneme ortamında banka ve mali belge işlemleri simülasyondur.
3. Bar ve mutfak yazıcılarını fiziksel kesinti altında denemek gerekir. İş listesi ile çıkan fiş sayısı bire bir karşılaştırılmalı.
4. Vardiya devrinde devredilen ve bekleyen hesapların toplamı korunmalı. Ölçüm için on açık adisyon ve bir bekleyen ödeme kullanılabilir.

## İzlenebilir kaynaklar

- [Simpra POS](https://simprasuite.com.tr/restoran-otomasyonu/pos-sistemi/) ve [Android](https://play.google.com/store/apps/details?id=com.protein.rms.pos). Windows WebPOS 5.4.65.
- [Mahalle POS](https://mahalle.app/self-servis-pos), [Android](https://play.google.com/store/apps/details?id=app.mahalle.pos) ve [Windows 1.8.41](https://github.com/mahallePOS/windows-releases/releases/tag/v1.8.41).
- [Kardo Android](https://play.google.com/store/apps/details?id=com.kardoapp.KardoPOS), [panel notları](kardo-inceleme/ozet-pos-asamalari.md), [özellik çizelgesi](pos-kardo-cizelge.md).
- Kendi kodumuzda apps/web/src/pages/pos, apps/api/src/pos, apps/kasa-ajani ve [deneme planı](pos-rc2.md).
