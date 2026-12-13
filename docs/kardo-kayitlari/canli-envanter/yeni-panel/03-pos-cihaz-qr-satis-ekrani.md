DURUM: tamam

# 03 — POS Cihaz / Yazıcı / Fiş / QR Menü / Onay Talepleri / Satış Ekranı (yeni panel)
Ajan: pos-cihaz-qr. Gezinti tarihi: 2026-12-13.

### Tanımlı Cihazlar — /pos-settings/devices
- Menü yolu: POS Ayarları › Tanımlı Cihazlar (kenar çubuğu). Üstte iz: Gösterge Paneli › POS Ayarları › Tanımlı Cihazlar.
- Amaç: Restorana eşlenmiş tablet, kiosk ve diğer terminal donanımlarını listelemek ve yeni cihaz eşlemek.
- Başlık: "Tanımlı Cihazlar (N)" — parantezde kayıt sayısı; altında tek satır açıklama.
- Üst düğmeler / işlemler: "Tanımlı Cihaz Ekle" (sağ üst, mor birincil düğme, + simgeli).
- Filtreler: yok. Arama: sayfa içi arama yok (yalnızca üst çubuktaki genel ⌘K "Navigasyon araması").
- Sekmeler: yok.
- Tablo: bu hesapta kayıt 0, liste/kart görünümü görülemedi (sütunlar ve satır işlemleri görülemedi).
- Toplu işlem / dışa aktarma / sayfalama: görünmüyor.
- Boş durum: tablet simgesi ve "Tanımlı cihaz yok" yazısı içeren çerçeveli alan; boş durumda ayrıca düğme yok (üstteki ekle düğmesi kullanılır).
- Ekle formu (sağdan açılan çekmece, başlık "Yeni Tanımlı Cihaz", tablet simgeli, sağ üstte X kapatma):
  - Aktivasyon Kodu | metin | zorunlu görünüyor (form kodla eşleme yapıyor) | yer tutucu: cihaz ekranında görünen 6 haneli kodun girilmesi | yardım metni: kod cihaz ekranında gösterilir, eşleme bitince cihaz kendiliğinden bağlanır.
  - Cihaz Adı | metin | zorunluluk görülemedi | yer tutucu örneği "Mutfak Tableti" gibi bir cihaz adı.
  - Alt düğmeler: "İptal" (gri), "Oluştur" (mor).
  - Akış: cihaz (POS uygulaması/kiosk) ekranında bir aktivasyon kodu üretir, panelde bu kod girilerek cihaz restorana bağlanır. Cihaz tipi seçimi formda yok; tip muhtemelen cihazın kendisinden gelir.
- Doğrulama iletisi: boş form gönderimi denenmedi (otomatik güvenlik denetimi engelledi; cihaz/lisans tarafı olduğu için ayrıca kaydedilmedi).
- Kaydet sonrası davranış: görülemedi (gerçek cihaz kodu gerekiyor).
- İlişkiler: POS uygulaması / kiosk / numaratör cihazlarının eşlenmesi; yazıcılar ve numaratör ekranları bu cihazlarla ilişkili olabilir.
- Eski panele göre fark: eski panelde cihaz listesi ayrı; burada kod ile eşleme modeli (bilinmiyor, doğrulanmadı).
- Görülemeyen / sorulacak: dolu liste görünümü, satır işlemleri (düzenle/sil/eşlemeyi kaldır), detay; boş form doğrulama iletisi.

### Yazıcılar — /pos-settings/printers
- Menü yolu: POS Ayarları › Yazıcılar.
- Amaç: POS yazıcılarını (ve mutfak ekranlarını) ve bağlantı ayarlarını yönetmek.
- Başlık: "Yazıcılar (N)" + kısa açıklama.
- Üst düğmeler: "Arşivi Göster" anahtarı (açılınca adrese show_archive=true eklenir; arşivlenmiş yazıcılar da listelenir — bu hesapta arşivli kayıt yok, liste değişmedi), "Yazıcı Ekle" (birincil).
- Filtreler / arama: yok (yalnız arşiv anahtarı).
- Tablo sütunları: (sürükle tutamağı) | Ad (+ varsayılan yazıcıda turuncu yıldızlı "Varsayılan" rozeti) | Tür (yazıcı tipi rozet olarak, ör. Termal Fiş Yazıcısı; başlık tıklanabilir/sıralanabilir) | Bağlantı (üstte bağlantı türü: Ethernet/USB, altta eş aralıklı yazıyla adres ya da USB yazıcı adı; başlık sıralanabilir) | İşlemler (⋯).
- Sıralama: her satırın solundaki "Sürükleyerek sırala" tutamağıyla elle sıralama (klavye ile de: boşluk tuşu ile tut, oklar ile taşı).
- Satır işlemleri (⋯ menüsü): Düzenle | Varsayılan Yap (yalnızca varsayılan olmayan satırda) | Arşivle (kırmızı). Satıra tıklayınca ayrı detay sayfası açılmıyor.
- Toplu işlem, dışa aktarma, sayfalama: yok.
- Boş durum: görülmedi (en az bir kayıt vardı).
- Ekle formu (sağdan çekmece "Yeni Yazıcı"; düzenlemede başlık "Yazıcıyı Düzenle", düğme "Kaydet"):
  - Yazıcı Adı | metin | zorunlu ("Ad zorunludur") | yer tutucu: örnek mutfak yazıcısı adı.
  - Tür | açılır liste | seçenekler: Yazıcı, Mutfak Ekranı | varsayılan: Yazıcı. "Mutfak Ekranı" seçilince formdaki diğer tüm alanlar gizlenir, yalnızca Ad + Tür kalır (KDS/mutfak ekranı kaydı).
  - Yazıcı Tipi | açılır liste | seçenekler: Termal Fiş Yazıcısı, Etiket Yazıcı, Nokta Vuruşlu Yazıcı | varsayılan Termal Fiş Yazıcısı.
  - Bağlantı Türü | açılır liste | seçenekler: Ethernet, USB | varsayılan Ethernet. (Değişince alanlar değişmiyor; tek bağlantı alanı kalıyor.)
  - Bağlantı Noktası | metin | zorunluluk belirtilmemiş (boş gönderimde hata vermedi, yalnızca ad hatası çıktı) | yer tutucu: IP:PORT örneği | yardım: Ethernet ise IP ve port, USB ise yazıcının adı girilir.
  - Satır Genişliği | açılır liste | seçenekler: 48 karakter, 42 karakter | varsayılan 48.
  - Düğmeler: İptal, Oluştur.
- Doğrulama: boş gönderimde Yazıcı Adı altında "Ad zorunludur".
- Kaydet sonrası: çekmece kapanır, sağ üstte yeşil "Yazıcı oluşturuldu" bildirimi, yeni satır listenin sonuna eklenir, başlıktaki sayı artar.
- İlişkiler: Fiş şablonları ve ürün/kategori yazıcı yönlendirmesi (menü yönetimi tarafı) bu yazıcıları kullanır; POS uygulaması baskıyı bu tanımla yapar. "Varsayılan" yazıcı adisyon/fiş için öntanımlı.
- Görülemeyen / sorulacak: "Arşivle" onay penceresi açılmadı (tıklamanın onaysız arşivleme ihtimaline karşı denenmedi); arşivden geri alma işlemi.

### Numaratör Ekranları — /pos-settings/order-status-boards
- Menü yolu: POS Ayarları › Numaratör Ekranları.
- Amaç: Paket servis ve kiosk siparişlerinin numaralarını müşterilere TV'de "Sırada / Hazırlanıyor / Hazır" sütunlarında göstermek.
- Başlık: "Numaratör Ekranları (N)" + açıklama.
- Üst düğme: "Numaratör Ekranı Ekle" (birincil).
- Uyarı kutusu (sarı, koşullu): "Hızlı satış siparişleri ekrana düşmeyecek" — restoran ayarlarındaki "Hızlı Satışta Ürün Yazdır" ayarı kapalıysa hızlı satış siparişlerinin KDS'e gitmediğini, numaratörün de bunları gösteremeyeceğini, kiosk siparişlerinin etkilenmediğini anlatır; altında "Restoran ayarlarına git" bağlantısı (/settings/restaurant-settings).
- Filtre / arama / sekme / dışa aktarma / sayfalama: yok.
- Liste: kayıt 0 olduğu için dolu görünüm (kart ya da tablo, satır işlemleri, TV bağlantısı/kopyalama) görülemedi.
- Boş durum: TV simgesi; numaratörün ne yaptığını, numaraların KDS durumuna göre kendiliğinden ilerlediğini ve her TV için ayrı ekran eklenebileceğini anlatan paragraf; ortada ikinci bir "Numaratör Ekranı Ekle" düğmesi.
- Ekle formu (sağ çekmece "Yeni Numaratör Ekranı", TV simgeli):
  - Ad | metin | zorunlu ("Ad zorunludur") | yer tutucu: örnek kasa TV adı.
  - Tema | görsel önizlemeli radyo kartları | seçenekler: Mavi / Turuncu (varsayılan), Sıcak, Koyu.
  - Hazır numaranın ekranda kalma süresi (dk) | sayı | varsayılan 10 | yardım: hazır numara bu süre dolunca kalkar, aralık 1–120 dk.
  - Sipariş hazır olunca ses çal | anahtar | varsayılan açık | yardım: tarayıcı sesi ancak bir etkileşimden sonra çalar, TV'de sayfa açıldıktan sonra ekrana bir kez dokunulmalı.
  - Aktif | anahtar | varsayılan açık | yardım: pasif ekranın bağlantısı çalışmaz.
  - Düğmeler: İptal, Oluştur.
- Doğrulama: boş gönderimde Ad altında "Ad zorunludur" ve sağ üstte kırmızı bildirim "Lütfen işaretli alanları kontrol edin.". Ad doldurulunca sunucu tarafı doğrulama: formun üstünde kırmızı kutu — numaratör ekranı için en az bir "ekran tipli (KDS)" yazıcı tanımlı olmalı; kutuda "Yazıcılara git" bağlantısı (Yazıcılar sayfasına). Yani önkoşul: Yazıcılar sayfasında Tür = "Mutfak Ekranı" olan bir kayıt.
- Kaydet sonrası: görülemedi (KDS kaydı yok, deneme kaydı oluşturulamadı).
- İlişkiler: Yazıcılar (Mutfak Ekranı/KDS türü), KDS ekranı (sipariş durumu), restoran ayarları (Hızlı Satışta Ürün Yazdır), kiosk ve paket servis siparişleri. Her ekranın TV'de açılacak bir bağlantısı olduğu anlaşılıyor (form metninden).
- Görülemeyen / sorulacak: dolu liste, TV bağlantısı/QR, düzenle/sil işlemleri, ekranın kendisi. Görmek için bir "DENEME - SİL" Mutfak Ekranı (KDS) yazıcısı açmak gerekiyor; canlı KDS yönlendirmesini etkileyebileceği için açılmadı → Sorulacak.

### Fiş Şablonları — /pos-settings/receipt-templates
- Menü yolu: POS Ayarları › Fiş Şablonları.
- Amaç: Adisyon, mutfak ve rapor fişlerinin baskı şablonlarını yönetmek.
- Yerleşim: tablo yok; yan yana üç kart (fiş türü başına bir sütun): "Adisyon Fişi", "Mutfak Fişi", "Rapor Fişi". Her kartın başlığında "+ Yeni Şablon" düğmesi.
- Boş durum (kart başına): "Bu türde henüz şablon yok".
- Kart içindeki şablon satırı: şablon adı (bağlantı, editöre gider) + altında oluşturma tarih-saati + sağda durum rozeti ("Aktif") + "İşlemler" (⋯) menüsü.
- Satır işlemleri (⋯): Düzenle | Kopyala | Sil. (Sil onay penceresi açılmadı — onaysız silme riski nedeniyle denenmedi.)
- Filtre / arama / sayfalama / dışa aktarma: yok.
- "Yeni Şablon" penceresi (ortada küçük modal, başlık "Yeni Şablon — <Tür>"): tek alan Şablon Adı | metin | zorunlu (ad boşken "Oluştur" düğmesi pasif) | yer tutucu: örnek standart adisyon adı. Düğmeler: İptal, Oluştur. Tür, tıklanan kartın türünden gelir.
- Kaydet sonrası: "Şablon oluşturuldu" bildirimi ve doğrudan editör sayfasına geçiş (menü dışı alt sayfa, aşağıda). Yeni şablon "Aktif" rozetiyle oluşuyor (türün tek şablonuysa otomatik aktif olduğu anlaşılıyor; aktiflik değiştirme düğmesi listede ya da editörde görülmedi).

#### Fiş Şablonu Editörü — /pos-settings/receipt-templates/<şablon-id> (menü dışı)
- Ulaşım: yeni şablon oluşturunca otomatik açılır; listede şablon adına ya da ⋯ › Düzenle'ye tıklanarak.
- Üst bölüm: iz (… › Fiş Şablonları › <şablon adı>), başlık = şablon adı, altında fiş türü (ör. "Rapor Fişi"), sağ üstte "Aktif" rozeti.
- Şablon Adı | metin | düzenlenebilir.
- Kaydetme durumu göstergesi: "Tüm değişiklikler kaydedildi" (onay işareti) ↔ "Kaydedilmemiş değişiklikler" (turuncu nokta). "Varsayılana Dön" düğmesi (şablonu fabrika ayarlarına döndürür; denenmedi). "Kaydet" (değişiklik yokken pasif). Kaydedince "Şablon kaydedildi" bildirimi; sayfada kalınır.
- Sol: blok listesi — her blok sürükle tutamaklı (sıra değiştirilebilir), başlık + açılır ok (genişlet/daralt) + sağda aç/kapa anahtarı (blok fişe basılsın/basılmasın; kapalı blok başlığı üstü çizili görünür).
- Sağ: "Önizleme" — beyaz termal fiş görünümünde örnek (uydurma) verilerle anlık önizleme; ayar değiştikçe güncellenir.
- Rapor Fişi türündeki bloklar ve varsayılan durumları:
  1. Başlık (açık) — Hizalama (Sol / Orta / Sağ; varsayılan Orta), Kalın (anahtar, açık), Ters Renkli Başlık (anahtar, kapalı), Yazı Tipi (Roboto / Roboto Mono / Open Sans / Merriweather; varsayılan Roboto), Yazı Boyutu (sayı, 12–60, varsayılan 22), Altına Ayraç (anahtar, kapalı), Alt Boşluk (Yok / Az / Orta / Çok; varsayılan Yok). Önizlemede: işletme adı, "Satış Raporu", rapor başlangıç/bitiş tarih-saati, personel.
  2. Kategoriler (açık) — Ters Renkli Başlık, Yazı Tipi, Yazı Boyutu, Altına Ayraç, Alt Boşluk. Önizlemede "Kategorilere göre ürünler" tablosu: % | Adet | Ürün (kategori) | Tutar.
  3. Ödeme Türleri (açık) — Ters Renkli Başlık, Yazı Tipi, Yazı Boyutu, Altına Ayraç, Alt Boşluk. Önizlemede "Ödeme tipleri" tablosu: % | Adet | Ödeme Türü | Tutar + Toplam satırı.
  4. Özet (açık) — Kalın, Ters Renkli Başlık, Yazı Tipi, Yazı Boyutu, Altına Ayraç, Alt Boşluk. Önizlemede "Tutarlar": açık masa tutarı, toplam ürün adedi, toplam ürün ağırlığı (KG), toplam ürün tutarı, ikram, iptal-iade adedi/tutarı, ödenmez adedi/tutarı, ödeme adedi/tutarı; altta rapor çıktı tarihi.
  5. Alt Metinler (varsayılan kapalı) — Satırlar (çok satırlı metin; yer tutucu: her satıra bir öğe), Hizalama, Yazı Tipi, Yazı Boyutu, Altına Ayraç, Alt Boşluk. Önizlemede fişin en altında ortalı serbest metin.
- Adisyon Fişi ve Mutfak Fişi editörlerinin blokları görülemedi (canlı baskıyı etkilememek için bu türlerde deneme şablonu açılmadı).
- İlişkiler: POS uygulamasının adisyon/mutfak/rapor (gün sonu/Z) baskıları; Yazıcılar sayfası (yazıcı formunda şablon seçimi yok, bağlantı tür üzerinden).
- Görülemeyen / sorulacak: Adisyon ve Mutfak fişi blokları; "Kopyala" ve "Sil" sonuçları; "Varsayılana Dön" onayı; aynı türde birden fazla şablon olduğunda aktif şablonun nasıl seçildiği.

### Arka Ekran Slider (Ödeme Ekranı Slider) — /pos-settings/pay-screen-sliders
- Menü yolu: POS Ayarları › Arka Ekran Slider. Sayfa başlığı farklı: "Ödeme Ekranı Slider (N)" (menü adı ile başlık uyuşmuyor).
- Amaç: POS'un müşteri tarafı (arka/ödeme) ekranında dönen görsel ve videoları yönetmek.
- Üst düğmeler: "Arşivi Göster" anahtarı, "Slider Ekle" (birincil).
- Filtre / arama / sayfalama / dışa aktarma: yok.
- Liste: kayıt 0; dolu görünüm (kart ya da tablo, sıralama, satır işlemleri) görülemedi.
- Boş durum: resim simgesi, "Henüz slider eklenmemiş" ve ortada "+ Slider Ekle" düğmesi.
- Ekle formu (sağ çekmece "Yeni Slider", resim simgeli):
  - Görsel / Video | dosya (image/* veya video/*) | zorunlu ("Dosya zorunludur") | açıklama: görsel en fazla 2 MB, video en fazla 25 MB | gri önizleme alanı + "Görsel Seç" düğmesi.
  - Gösterim Süresi (sn) | sayı | varsayılan 5 | yer tutucu "Örn. 5" | yardım: slide'ın ekranda kaç saniye kalacağı.
  - Düğmeler: İptal, Oluştur.
- Doğrulama: dosya seçilmeden gönderilince görsel alanı altında "Dosya zorunludur".
- Kaydet sonrası: görülemedi (dosya yükleme yasak).
- İlişkiler: POS uygulamasının ikinci (müşteri) ekranı / ödeme ekranı.
- Görülemeyen / sorulacak: dolu liste, sıralama, düzenle/arşivle, video oynatma davranışı — test için görsel yüklemek gerekiyor (yasak) → Sorulacak.

## QR Menü grubu (4 sayfa) — abonelik kilidi
Kenar çubuğunda "QR Menü" açılır grubu: Menüler, Geri Bildirimler, QR Ayarları, QR Raporları. Dört sayfanın dördü de bu hesapta kilitli: QR Menü paketi aboneliği yok. İçerikleri (liste, form, ayar alanları, rapor grafikleri) görülemedi.

Ortak kilit ekranı (dört sayfada aynı):
- Üstte sayfa başlığı (QR Menü / Geri Bildirimler / QR Ayarları / QR Raporları).
- Ortada çerçeveli kutu: başlık "QR Menü aboneliği gerekli", kilit simgesi, sayfanın QR Menü paketine dahil olduğunu ve aboneliğin Abonelikler sayfasından başlatılabileceğini söyleyen tek cümle, "Abonelikleri Aç" düğmesi (abonelik sayfasına götüren bağlantı; tıklanmadı — abonelik/satın alma alanı).
- Not: Bu sayfalarda iz (breadcrumb) "Gösterge Paneli › POS Ayarları › <sayfa>" gösteriyor; yani QR Menü, adres ve iz bakımından POS Ayarları'nın altında sayılıyor, menüde ise ayrı grup.

### Menüler — /pos-settings/qr-menu
- Menü yolu: QR Menü › Menüler. Sayfa başlığı "QR Menü". Kilitli; içerik görülemedi.
### Geri Bildirimler — /pos-settings/qr-menu/feedback
- Menü yolu: QR Menü › Geri Bildirimler. Kilitli; içerik görülemedi.
### QR Ayarları — /pos-settings/qr-menu/settings
- Menü yolu: QR Menü › QR Ayarları. Kilitli; içerik görülemedi.
### QR Raporları — /pos-settings/qr-menu/reports
- Menü yolu: QR Menü › QR Raporları. Kilitli; içerik görülemedi.
- Görülemeyen / sorulacak (dördü için): sayfa içerikleri ancak QR Menü aboneliği (ya da deneme) açılınca görülebilir; abonelik başlatmak yasak → Sorulacak. "DENEME - SİL QR Menü" kaydı bu nedenle açılamadı.

### POS Onay Talepleri — /pos-action-requests
- Menü yolu: kenar çubuğunda üst düzey "POS Onay Talepleri" (kalkan-onay simgeli). İz: Gösterge Paneli › POS Onay Talepleri.
- Amaç: POS'ta yönetici onayına düşen işlemlerin geçmişi; bekleyen talepleri onaylama/reddetme.
- Başlık: "Onay Talepleri (N)" + açıklama satırı.
- Üst düğmeler: yok (ekleme yok; talepler POS'tan gelir).
- Filtreler (soldan sağa):
  - Durum | tek seçimli açılır liste | Tümü, Bekliyor, Onaylandı, Reddedildi, Geri çekildi, İptal edildi, Uygulandı, Uygulanamadı | varsayılan boş (= tümü).
  - İşlem | tek seçimli açılır liste | Tümü, Kalem iptali, Adisyon iptali, İkram, Fiyat düşürme, Ödeme silme, Zayi, İndirim.
  - Talep eden | aranabilir açılır liste ("Personel ara" kutusu + personel adları) | personel listesi işletme personelinden gelir.
  - Tarih aralığı düğmesi | hazır aralıklar: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Bu ay, Geçen ay, Tüm zamanlar (varsayılan), Özel. "Özel" seçilince yan yana iki aylık takvim (ay ve yıl açılır seçicili, ileri/geri okları), altta "Temizle" ve "Uygula".
- Tablo sütunları: Tarih (sıralanabilir) | Talep eden | İşlem | Masa | Ürünler / Ödeme | Tutar | Açıklama | Durum | Karar veren | Kanal | İşlemler. (Başlık iki satıra kırılıyor; "Kanal" ve "İşlemler" alt satırda.)
- Yüklenirken: 5 satırlık iskelet (gri çubuklar) görünür.
- Boş durum: kalkan-onay simgesi ve "Henüz onay talebi yok."
- Satır işlemleri: kayıt 0 olduğu için görülemedi (açıklamaya göre bekleyen talepte Onayla / Reddet bulunmalı). Gerçek talepleri onaylamak/reddetmek yasak.
- Toplu işlem, dışa aktarma, sayfalama: görünmedi (boş liste).
- İlişkiler: kuralları Ayarlar › POS Onayları sayfası belirler (aşağıda); talepler POS uygulamasından (kanal) gelir; onaycılara KardoBoss/KardoPos bildirimi ve SMS bağlantısı gider.

### POS Onayları (onay ayarları) — /settings/pos-approvals (menü dışı; Ayarlar sekmesi)
- Ulaşım: üst çubuktaki ⌘K "Navigasyon araması"nda "POS Onayları — POS işlemleri için onay kuralları ve onaycılar" sonucu. Sayfa, Ayarlar sayfasının sekmelerinden biri: İşletme Bilgileri | İşletme Ayarları | POS Onayları | Personel Rolleri | Abonelik | Ek Abonelikler | Kayıtlı Kartlar | AI Kredisi | AI - MCP | API. (Onay Talepleri sayfasında bu ayarlara doğrudan bağlantı yok.) Ayarlar ajanının kapsamıyla çakışabilir.
- Amaç: hangi POS işlemlerinin yönetici onayı isteyeceği, eşik tutarları ve onaycılar.
- Bölüm 1 "Onay isteyen işlemler": açıklama — açık işlemlerde tutar eşiğe eşit/üstündeyse işlem onaycı onaylayana kadar uygulanmaz; onaycı personelin kendisi için onay istenmez. Yedi satır, her biri anahtar + ad + açıklama:
  - Kalem iptali (gönderilmiş kalemlerin bir kısmının silinmesi; adisyon iptali kapalıysa tüm adisyon silme de buraya girer)
  - Adisyon iptali (silme sonunda iptal edilebilir kalem kalmıyorsa; taslak kalemler onaya düşmez)
  - İkram (tutar satır toplamı)
  - Fiyat düşürme (yalnız düşüş eşiğe tabi)
  - Ödeme silme (başarılı ödemenin silinmesi)
  - Zayi (tutar satır toplamı)
  - İndirim (personel kalem/adisyon indirimi, tanımlı tipler dahil; happy hour, süreli indirim, kampanya, sadakat indirimleri onay istemez)
  - Anahtar açılınca satırın sağında "Eşik tutarı (TRY)" sayı alanı çıkar (varsayılan 0.00; yardım: 0 girilirse her işlem onay ister).
  - Varsayılan: hepsi kapalı.
- Bölüm 2 "Onaycılar ve bildirim":
  - Onaycılar | çoklu seçimli aranabilir açılır liste | yer tutucu "Onaycı personel seçin" | yardım: işletmenin ve genel merkezin aktif personeli onaycı olabilir; onaycılara KardoBoss bildirimi gider.
  - SMS gönderme süresi (dakika) | sayı | varsayılan 5 | yardım: bu sürede karar verilmezse onaycılara SMS bağlantısı gider (1–120 dk).
- Bölüm 3 "Bildirimler": onaycı başına push alacak uygulamaların seçimi (onaycı seçilmeden "Önce onaycı seçin."; Kardo Boss yalnız yetkili personele). Alt başlık "Bildirim gidecek KardoPos cihazları": bildirimin kişiye değil cihaza gittiği açıklaması; bu hesapta "Bildirim alabilen KardoPos cihazı yok." (Tanımlı Cihazlar ile ilişkili).
- Alt sağda "Kaydet" (değişiklik yokken pasif). Kaydedilmedi; bir anahtar yalnızca görünüm için açılıp geri kapatıldı.
- Görülemeyen / sorulacak: onaycı seçilince çıkan bildirim uygulaması seçenekleri; kaydetme sonrası.

### Satış Ekranına Git (kenar çubuğu alt düğmesi)
- Konum: kenar çubuğunun en altında, kullanıcı kartının ve e-posta doğrulama uyarısının üstünde, bağlantı değil düğme ("Satış Ekranına Git").
- Davranış: tıklanınca yeni sekme açılmadı; aynı sekme başka bir alan adındaki eski Kardo web uygulamasının işletme giriş sayfasına yönlendi (kardoapp alan adı, /isletme/giris). Yeni paneldeki oturum o alan adına taşınmıyor.
- Görülen giriş sayfası (yapı): solda logo ve TR | EN dil seçici; "Hoşgeldin…" başlığı ve hesap bilgilerini girme yönergesi; turuncu uyarı kutusu: devam etmek için giriş ya da kayıt gerekli; E-posta adresi alanı; Şifre alanı; "Şifremi unuttum?" bağlantısı; "Beni Hatırla" onay kutusu (varsayılan işaretli); Cloudflare bot denetimi kutusu (kendiliğinden "Başarılı" görünüyordu); "Giriş" düğmesi; altta hesap yoksa "Hemen Oluştur" bağlantısı. Sağ yarıda tam boy fotoğraf.
- Kural gereği hiçbir şey yazılmadı ve basılmadı; burada durduldu. Satış (POS) ekranının yerleşimi, alanları, düğmeleri ve pencereleri görülemedi.
- Görülemeyen / sorulacak: Satış ekranı ancak eski uygulamada ayrıca giriş yapılınca açılıyor → Sorulacak.

## Menü dışı sayfalar
- /pos-settings/receipt-templates/<şablon-id> — Fiş şablonu editörü (yeni şablon oluşturunca ya da listede şablon adına / ⋯ › Düzenle'ye tıklayınca).
- /settings/pos-approvals — Ayarlar › "POS Onayları" sekmesi (⌘K aramasında "POS Onayları"; Onay Talepleri'nin kurallarını belirler).
- /settings/restaurant-settings — Numaratör Ekranları uyarı kutusundaki "Restoran ayarlarına git" bağlantısı (açılmadı; ayarlar ajanının kapsamı).
- Abonelik sayfası — QR Menü kilit ekranındaki "Abonelikleri Aç" (tıklanmadı).
- /pos-settings/printers?show_archive=true — Yazıcılar "Arşivi Göster" görünümü.
- Eski uygulama giriş sayfası (kardoapp alan adı, /isletme/giris) — "Satış Ekranına Git" düğmesinin hedefi.
- ⌘K arama sonuçlarından QR sayfalarının kısa tanımları (içerik kilitli olduğu için tek ipucu): Menüler = "QR menü oluştur, düzenle ve yayınla"; Geri Bildirimler = "QR menü anket sonuçları ve geri bildirim formları"; QR Ayarları = "QR menü konum, sosyal hesap ve masa QR ayarları"; QR Raporları = "QR menü tıklama ve saatlik raporları". Arka Ekran Slider = "Arka ekran görselleri".

## Görülemeyenler
- Tanımlı Cihazlar: dolu liste, satır işlemleri, eşleme sonrası; boş form doğrulaması (otomatik güvenlik denetimi gönderimi engelledi).
- Yazıcılar: "Arşivle" onay penceresi / davranışı (onaysız arşivleme riski).
- Numaratör Ekranları: dolu liste, TV bağlantısı, düzenle/sil — önkoşul KDS (Mutfak Ekranı) yazıcısı yok.
- Fiş Şablonları: Adisyon Fişi ve Mutfak Fişi editör blokları; Kopyala/Sil/Varsayılana Dön sonuçları.
- Arka Ekran Slider: dolu liste (görsel yükleme yasak).
- QR Menü (4 sayfa): tüm içerik — QR Menü aboneliği yok.
- POS Onay Talepleri: satır işlemleri (kayıt yok).
- Satış ekranı: eski uygulamada ayrı giriş istiyor.

## Sorulacak
1. Numaratör ekranını görmek için "DENEME - SİL KDS" adlı bir Mutfak Ekranı (Tür = Mutfak Ekranı) yazıcı kaydı açılsın mı? Canlı KDS yönlendirmesini etkileyebilir diye açılmadı.
2. Adisyon ve Mutfak fişi editörlerini görmek için bu türlerde deneme şablonu açılsın mı? Tek şablon otomatik "Aktif" olduğu için canlı baskıyı değiştirebilir; bu yüzden yalnızca Rapor Fişi türünde deneme açıldı.
3. Açılan "DENEME - SİL Şablon" (Rapor Fişi) "Aktif" rozetiyle oluştu; gün sonu/rapor fişi baskısı artık bu şablonu kullanıyor olabilir. Onur kontrol edip silsin/pasifleştirsin mi? (Silme yetkimiz yok.)
4. Tanımlı cihaz eklemek gerçek cihaz aktivasyon kodu istiyor (lisans kullanabilir) — eklenmedi.
5. Arka Ekran Slider için görsel yükleme gerekiyor — yapılmadı.
6. QR Menü dört sayfası abonelik kilidi altında — abonelik/deneme açılacak mı?
7. Satış (POS) ekranı eski uygulamada e-posta + şifre ile giriş istiyor — Onur giriş yapıp ayrı bir gezinti istesin mi?
8. Yazıcılar/Şablonlar "Arşivle"/"Sil" onay pencerelerinin metni görülmedi.
