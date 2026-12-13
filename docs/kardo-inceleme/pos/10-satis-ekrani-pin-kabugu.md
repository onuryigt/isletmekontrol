# 10 · Satış ekranı (POS): PIN kabuğu, terminal türleri ve paketten çıkan akışlar

Tarih: 2026-12-13. Yöntem: yeni sekmede `kardoapp.com/pos_app` açıldı ve `kardoapp.com/pos_react` adresine (Kardo Pos v1.94.0, React) yönlendi. Cihaz düzeyinde oturum açıktı ama **personel PIN ekranında durdu**. PIN denenmedi. PIN'siz görülebilen kabuk okundu; geri kalan bilgi POS'un yayınlanan JS paketindeki ekran ve rota adları, Türkçe mesajlar ve olay adlarından kendi sözlerimizle çıkarıldı. Kod kopyalanmadı. REA kurulu değil; yalnız Chrome araçları kullanıldı. İşletme sahibinin kendi sekmesine dokunulmadı.

## Görülen: PIN ekranı ve kabuk
- **Üst çubuk:** logo ve dil seçici (bayraklı, 7 dil).
- **Orta kart (sol):** "Pin kodunuzu giriniz" alanı, 0–9 sayısal tuş takımı, "Sil" ve "Oturum Aç". **Sağ:** dönen bir **QR kod** ve altında ilerleme çubuğu (QR süreli yenileniyor) ile destek telefonu. QR, PIN yerine mobil uygulamayla (Kardo HR/Boss) giriş ya da mesai için kullanılıyor gibi görünüyor (çıkarım; API tarafında `qr_codes` çağrısı var).
- **Alt çubuk (her zaman görünür):** sol altta işletme adı ve terminal adı. Ortada **Masalar · Görevler · QR Mesailer · Paket Servis · ⋮**. Sağda sürüm ve **bağlantı (Wi-Fi) göstergesi**; çevrimiçi/çevrimdışı durumu dinleniyor.
- **⋮ menüsü:** Kasa Kapanışı, Giderler, Mutfak Ekranı, Panele Geri Dön, Terminal Ayarları.
- PIN'siz her POS rotası (`/orders`, `/register_closings` vb.) PIN ekranına geri dönüyor. Kabuk görünüyor ama içerik kilitli.

## Görülen: "Terminal Ayarları" (eski panelde cihaz düzenleme formu)
Menüden açılınca eski panelde (`kardoapp.com/isletme/cihazlar/:id/duzenle`) bu terminalin formuna gidiyor. Okundu; kaydedilmedi.
- **Terminal türü:**
  - **Pos** (yalnız sipariş alır; yazıcı ve ÖKC bağlantısı yok; el terminali/garson tableti modeli)
  - **Servis** (sipariş alır, yazıcıya ve ÖKC'ye çıktı gönderebilir; ana kasa)
  - **Müşteri Ekranı**
  - **Mutfak Ekranı (KDS)**
  - **Kiosk**
  - **Yazıcı Servisi** (yazdırma köprüsü)
- **Yazıcı servisi** ve **POS servisi** seçimi: başka bir terminal bu terminalin yazdırma ve ÖKC işini üstleniyor (köprü/proxy modeli).
- Görünüm: varsayılan / bilgisayar / tablet / telefon.
- Bağlı POS cihazları (ÖKC) ve varsayılan yazıcı (boşsa işletme varsayılanı).
- Anahtarlar: POS ekranında ürün fotoğrafı göster; siparişlerde bu terminalde **zil çal**; **yazılımsal klavyeyi gizle**; **garson çağırma bildirimi** alabilir; garson çağırmada zil çal.
- Eski panelin üstünde "Yeni panelimizi denemek ister misiniz?" bandı var; iki panel paralel yaşıyor.

## Paketten çıkan POS ekranları (rota adları)
Masalar (ana ekran, `table_screen`), görevler, mesailer, **tükenen ürünler** (kategori sekmeleri, arama, ürün ve opsiyon düzeyinde tükendi anahtarı), paket siparişler, giderler, kasa kapanışları, **adisyon geçmişi**, raporlar, **cari hesaplar** (müşteri başına detay), müşteri ekranı, mutfak ekranı.

## Paketten çıkan akışlar ve mesajlar (kendi sözlerimizle)
- **Masa taşıma, birleştirme, kalem taşıma, personele atama:** "bu masaya taşı / birleştir" onay adımı; başarılı ve başarısız bildirimleri; **masa devralındı** bildirimi; masa kilidi, kilidi zorla alma (override) ve **personel kilidi**.
- **Masa açılışı:** müşteri sayısı ata, müşteri bilgilerini gir; ad ya da sayı zorunluysa doğrulama.
- **Ödeme:**
  - kısmi ödeme
  - "ödeme alındı ve masa kapatıldı" / "ödeme alındı ama masa kapatılamadı"
  - ödemeler işlendi
  - ödenmiş kalem, ödeme silinmeden adisyondan kaldırılamaz
  - yöntemler: kredi kartı, ödenmez, mobil ödeme, online ödendi, kapıda ödeme
  - sadakat ödemesine izin verilmeyen durum
  - **bahşiş alındı**
  - Halkbank QR ödeme durumu
  - checkout ve checkout durumu çağrıları
- **ÖKC kilidi:**
  - "Masa POS cihazına gönderildi, iptal edip düzenlemek istiyor musunuz?"
  - "POS cihazı işlem yapıyor, tamamlanmadan değiştirilemez"
  - ÖKC'ye iptal isteği iletme
  - **TSM'ye gönder / TSM'den kaldır**; `tsm_lock`
  - ÖKC fişi yazdır; Beko fiş kontrolü; fiş iptali (void)
- **İade:** başarılı ve başarısız mesajları.
- **İndirim ve kampanya:** adisyon indirimi, "kampanya seçiniz", servis ücreti, fiyat değişikliği.
- **İkram, zayi, iptal:** ayrı uçlar var; iptal ve red sebebi seçimi (POS iptal sebepleri ayrı listede).
- **Marş (kurs):** kalemi marşa atama, marşı ateşleme, marşı atlama.
- **Uzaktan onay:**
  - onay bekliyor (zamanlanmış onay bekliyor dahil)
  - onay talebi güncellendi olayı
  - **PIN kararı** (yerinde yönetici PIN'i ile onay)
- **Notlar:** ön tanımlı not ekleme.
- **Toplu giriş sınırı:** "Tek seferde en fazla 25 ürün girilebilir".
- **Paket ve platform:**
  - telefon siparişi
  - müşteri arama (telefon, ad, müşteri tipi)
  - teslimat adresleri
  - **Getir, Delivery Hero (Yemeksepeti), Migros** iptal sebepleri
  - "siparişi Getir'e teslim ettim"
  - kurye durumları: çağrıldı, yolda, müşteriye ulaştı
  - teslim edildi / teslim başarısız
  - ileri tarihli sipariş ve teslim saati
  - teslimat notları: kapı no, kapıyı çalma, plastik çatal-kaşık istemiyor, siparişi kapıya asın
  - ayrı bir kurye hizmeti entegrasyonu izi var
- **Kasa:**
  - kasa başlatma (açılış tutarı)
  - kasa kapanışı: nakit, kart ve mobil tutar, gider bölümü
  - giderler
  - X ve Z raporu (fiş metinleri pakette var)
- **Canlı olaylar:**
  - WebSocket (`/cable`) ve bir SignalR bağlantısı; SignalR büyük olasılıkla ÖKC ya da yazıcı köprüsü (çıkarım)
  - olaylar: sipariş bildirimi, sipariş güncellemesi, yazdırma işleri, **POS cihazına komut**, müşteri ekranı güncellemesi, onay güncellemesi
- **Diğer:** **Wi-Fi zilleri** (masadan garson çağırma), işletme aktivite durumu, "Sistemde güncelleme mevcut, yenilemek için tıklayınız" (sürüm kontrolü), açık tema.
- **Çevrimdışı:** paket tarayıcının çevrimiçi/çevrimdışı olayını dinliyor ve bağlantı göstergesi var. Yerel veritabanı (IndexedDB) ya da service worker izi yok. Çevrimdışı satış desteği görünmüyor; yalnız bağlantı durumu gösteriliyor.

## Görülemedi (PIN gerektiği ya da kayıt oluşturacağı için)
Masa planının çizilmiş hâli, adisyon paneli düzeni, ürün/kategori ızgarası ve arama, klavye kısayolları, ödeme ekranı ve hesap bölme arayüzü, bahşiş girişi, indirim/ikram/iptal/zayi pencereleri, masa taşıma/birleştirme etkileşimi, paket sipariş listesi, kasa açma/kapama ve X/Z ekranları, raporlar, cari hesap ekranı, tükenen ürünler ekranı, mutfak ve müşteri ekranları (bunlar açılırsa cihaz bağlantısı kaydı oluşturabilir, açılmadı). Bu ekranların boş, yükleniyor ve hata durumları da görülemedi; görülen tek hata metni "masa bilgileri alınamadı, tekrar deneyiniz".

## Zayıf yanlar (görülenler ve paketten)
- Satış ekranı ile eski ve yeni panel üç ayrı yüzde, iki alan adında; "Terminal Ayarları" eski panele atıyor.
- Çevrimdışı satış yok. ÖKC ve yazıcı işleri ağ veya köprü terminaline bağımlı.
- ÖKC kilidi kullanıcıya pencereyle anlatılıyor ("iptal edip düzenlemek ister misiniz?"). Kilit durumu masada sürekli görünmüyor (çıkarım).
- Toplu girişte 25 kalem sınırı.

## Biz nasıl daha iyi yaparız
- **Tek uygulama, tek alan adı:** satış ekranı, terminal ayarı ve panel aynı kimlikte. Terminal ayarı POS içinde, yetkiyle.
- **Çevrimdışı öncelikli:** yerel kuyruk; kesintide sipariş, mutfak fişi ve nakit satış devam eder; bağlantı gelince eşitlenir. Kart ve ÖKC kuyruğa alınır ya da açıkça engellenir.
- **Terminal rolleri:** Kardo'nun 6 türlü modelini (sipariş alan, kasa, müşteri ekranı, KDS, kiosk, yazıcı köprüsü) koruyup köprü atamasını otomatik keşifle yapmak.
- **Kilit ve onay durumlarını kalıcı rozet yapmak:** masa kartında ÖKC'de, onay bekliyor, X tarafından kilitli; pencereyle değil.
- **PIN ekranında hızlı geçiş:** son kullanıcılar, kart/QR ile giriş, vardiya başlatmayla birleşik.
