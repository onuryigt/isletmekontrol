DURUM: tamam

# 12 — Kardo Loyalty (abonelik sonrası) — Ajan A

Okuma: 13 Aralık 2026 (TR). Yalnızca yapı; gerçek veri yok.

## 0. Sol menü — Kardo Loyalty grubu (abonelik sonrası)
- Abonelikten önce tek bağlantıydı (/loyalty/promo). Şimdi açılır grup (simge: hediye kutusu), 8 alt bağlantı:
  Genel Bakış (/loyalty/dashboard) | Kurulum (/loyalty/setup) | Program Kurgusu (/loyalty/program) | Cüzdan Ayarları (/loyalty/settings) | Loyalty Ürünleri (/loyalty/products) | Loyalty Adisyonları (/loyalty/receipts) | Hareketler (/loyalty/transactions) | Müşteriler (/loyalty/cards).
- Bu dosyada ilk dördü; son dördü Ajan B'nin.
- Not: "Müşteriler" yolu /loyalty/cards — modelde müşteri = sadakat kartı (kart kaydı müşteriyi temsil ediyor).

### Genel Bakış — /loyalty/dashboard
- Menü yolu: Kardo Loyalty › Genel Bakış. Breadcrumb: Gösterge Paneli › Kardo Loyalty › Genel Bakış.
- Amaç: Program özeti ve son hareketler (alt başlık "Program özeti ve son hareketler").
- Durum: KURULUM TAMAMLANMADIĞI için yalnız boş durum görünüyor.
- Üst düğmeler / işlemler: yok (başlık "Kardo Loyalty").
- Filtreler / sekmeler / tablo / sayfalama / dışa aktarma: görünmüyor (kurulum bitmeden gizli).
- Boş durum: hediye kutusu simgesi + "programı kullanmaya başlamak için kurulumu tamamlayın" + birincil düğme-bağlantı "Kurulumu Tamamla" (→ /loyalty/setup; yalnız gezinti, kayıt yapmaz).
- Kurulum sonrası gelecek gösterge kartları, grafik ve "son hareketler" listesi görülemedi.
- İlişkiler: kurulum durumu (setup tamamlandı mı bayrağı) bu sayfanın içeriğini açıp kapatıyor → kayıtlı bir "program kuruldu/yayında" durumu olmalı. Son hareketler /loyalty/transactions'tan beslenecek (ad alt başlıktan).
- Menü dışı alt sayfalar: yok.
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: dolu gösterge paneli (KPI'lar, grafik, son hareketler) — kurulum tamamlanmadan görülemez.

### Sadakat Programı Kurulumu (sihirbaz) — /loyalty/setup
- Menü yolu: Kardo Loyalty › Kurulum (Genel Bakış'taki "Kurulumu Tamamla" da buraya gelir). Breadcrumb: Gösterge Paneli › Kardo Loyalty › Kurulum. Sorgu parametresi görülmedi (adım adresle tutulmuyor; adım sayfa içi durum).
- Amaç: Sadakat kurgusunu (mod), kazandıran ürünleri, ödül ürünlerini ve kart görünümünü 4 adımda kurmak.
- Şu anki durum: 1. adımda; 2–4. adımlar kilitli (soluk, "not-allowed" imleci). Damga kartı seçili, Damga eşiği 8 görünüyor (bunun kayıtlı değer mi varsayılan mı olduğu ayırt edilemedi; Genel Bakış kurulumun bitmediğini söylüyor).
- Üst düğmeler / işlemler:
  - "Rehber · 2 dk" (köşesinde "bitirilmemiş rehber var" noktası) → küçük açılır kart: başlık "Sadakat programını kur", açıklama (kart, puan ve ödül ayarlarını sayfa üzerinde tek tek görme, ~2 dk), düğmeler "Başlat" | "Atla". İKİSİNE DE BASILMADI (Escape ile kapatıldı).
  - "Kurulumu Sıfırla" (sağ üst, simgeli) — BASILMADI. Tüm kurulumu başa alan yıkıcı işlem olduğu anlaşılıyor (onay penceresi olup olmadığı bilinmiyor).
  - "Nasıl Kullanılır" (soru işareti simgeli) → 8 adımlı sayfa içi tur (bkz. Pencereler).
- Adım şeridi (rozet listesi): 1. Mod Seçimi | 2. Puan Kazandıracak Ürünler | 3. Ödül Ürünleri | 4. Kart Görünümü. Tur metnine göre tamamlanan adımlara tıklayarak geri dönülebiliyor; ilerideki adımlar yalnız "İleri" ile açılıyor.
- Alt çubuk: "Geri" (1. adımda pasif) | "İleri" (birincil). İLERİ'YE BASILMADI: turun son adımı açıkça "İleri'ye basınca seçim kaydedilir" diyor.
- 1. adım — Mod Seçimi:
  - Açıklama: kurgu seçilir; seçilen kurgunun ayarları kartların altında açılır; değişiklik yandaki önizlemede izlenir.
  - Mod seçici: radyo grubu (3 büyük kart, tek seçim):
    - Damga — alt başlık "10 alımda 1 ücretsiz"; seçili ürünlerden her alışta 1 damga; sayı dolunca ürün ücretsiz.
    - Para Puan — "Harcamanın bir kısmı geri döner"; ödemenin belirlenen yüzdesi puan olarak birikir, sonra para gibi harcanır. (Tura göre ürün seçimi GEREKMEZ, tüm hesap üzerinden işler.)
    - Yüzdelik İndirim — "Günlük, haftalık, aylık ya da sınırsız kullanılan anlık indirim"; birikim yok, kart okutulunca oran kadar indirim; sıklık günlük/haftalık/aylık ise her dönemde 1 hak, yeni dönemde yenilenir; sınırsızda her adisyonda.
  - Seçilen moda bağlı ayar bloğu (yalnız Damga görüldü; diğerleri seçim yapılmadan görülemez):
    - "Damga Ayarları": Damga eşiği | sayı kutusu (metin, sayısal) + "Damga eşiğini azalt" (−) / "Damga eşiğini artır" (+) düğmeleri | görünen değer 8 | zorunlu işareti yok | min/max görülemedi. Tur notu: bu alanın kendi Kaydet düğmesi yok (adımla birlikte İleri'de kaydedilir).
    - "ÖRNEK" kutusu (canlı hesap): "<eşik> alımda 1 ücretsiz ürün" + "Müşteri <eşik> alım tamamladığında <eşik+1>. ürünü ücretsiz alır" — kural: N damga → N+1. ürün bedava.
  - Promosyon sayfasından beklenen diğer mod ayarları (bu ekranda görülmedi): Para Puan → kazanım yüzdesi + minimum tutar; Yüzdelik İndirim → minimum tutar, indirim yüzdesi, üst sınır, kullanım sıklığı (günlük/haftalık/aylık/sınırsız).
- Sağ sütun "Önizleme" (salt görüntü, canlı; mod ve görünüm değiştikçe değişir) — 3 yüzey, her birinde bilgi (?) ipucu:
  - Web Sitesi — ipucu: müşteri QR ile katılınca telefon tarayıcısında görür, cüzdana eklemek zorunda değil; kurgu değiştikçe üst özet kartı değişir. Telefon çerçevesi: Kardo logosu + menü simgesi | "Örnek Müşteri" + "Wallet'a Ekle" düğmesi | işletme adı çipi | "Toplam Damga" sayaç (x / eşik) + damga simgeleri ızgarası (eşik kadar kutu) | "Kasiyere gösterin" + barkod + kısa kart kodu | "İşlem Geçmişi (n)" + "Tümünü gör" + satırlar (ok simgesi, tür adı, işletme • tarih saat, +/− miktar). Satır türleri: Damga Kazanıldı (+), Damga Kullanıldı (−).
  - Apple Wallet — ipucu: iPhone'a özel; "Wallet'a Ekle" ile kaydedilir, kasada barkod okutulur, damga/puan değişince kart anlık güncellenir. Kart: logo | işletme adı | damga ızgarası (eşik kadar; 2 satır) | ÜYE (müşteri adı) | ÖDÜL (x/eşik) | barkod + kod.
  - Samsung Wallet — ipucu: Samsung'a özel; eklenir, okutulur, anlık güncellenir; Samsung düzeninde görsel tüm kartı kaplar. Kart: logo | işletme adı | damga ızgarası | müşteri adı | barkod + kod.
- Ekle/Düzenle formu: yalnız yukarıdaki mod + mod ayarları (1. adım). 2–4. adımların alanları görülemedi (kilitli). Tur metninden: 2. adım kazandıran ürünler, 3. adım ödül ürünleri, 4. adım kart rengi, logo ve banner.
- Pencereler: "Nasıl Kullanılır" turu (8 adım, her adımda Geri | İleri | "Turu kapat" X; son adımda "Bitir"):
  1/8 Kurulum adımları — hangi adımda olunduğu; tamamlanan adımlara tıklayıp dönme.
  2/8 Sadakat kurgunuzu seçin — seçeneklerin tek tek tanıtılacağı.
  3/8 Damga — klasik "10 kahveye 1 bedava"; belirlenen ürünler alındıkça damga; eşiğe ulaşınca ödül hak edilir.
  4/8 Para Puan — harcamanın yüzdesi para puan; ürün seçimi gerekmez, tüm hesap üzerinden.
  5/8 Yüzdelik İndirim — ödeme öncesi kart okutulur, indirim hemen; birikim/bekleme yok; seçilen sıklıkta (gün/hafta/ay bir kez) hak, yeni dönemde yenilenir; sınırsızda her alışveriş.
  6/8 Damga eşiği — ödül için kaç damga ("10 alana 1 bedava" için 10); alanın kendi Kaydet düğmesi yok.
  7/8 Kartın önizlemesi — solda tarayıcı web kartı, sağda Apple ve Samsung cüzdan kartları; renk/logo/banner son adımda (Kart Görünümü).
  8/8 Seçiminizi kaydedin — İleri'ye basınca kurgu kaydedilir ve sonraki adımlar kurguya göre şekillenir. DİKKAT: sonradan FARKLI kurguya geçmek tüm müşterilerin birikmiş puan ve bakiyesini sıfırlar.
  Tur "Turu kapat" (X) ile kapatıldı; "Bitir"e basılmadı.
- Kaydet sonrası davranış: görülemedi (İleri basılmadı). Beklenen: 4. adım sonrası kurulum tamamlanır, Genel Bakış dolar.
- İlişkiler: Menü ürünleri/kategorileri (2–3. adım), cüzdan kartı görünümü (/loyalty/settings ile ortak alanlar olabilir), POS kasası (kart okutma), müşteri kartları (/loyalty/cards — kurgu değişince bakiyeler sıfırlanır).
- Menü dışı alt sayfalar: yok (adım adres değiştirmiyor).
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: 2., 3., 4. adım formları; Para Puan ve Yüzdelik İndirim ayar blokları (mod kartına tıklamak seçimi değiştirir); Kurulumu Sıfırla onay penceresi; "Rehber › Başlat" etkileşimli rehberi.

### Program Kurgusu — /loyalty/program
- Menü yolu: Kardo Loyalty › Program Kurgusu. Breadcrumb: Gösterge Paneli › Kardo Loyalty › Program Kurgusu.
- Amaç: Aktif (kayıtlı) sadakat kurgusunun ayarları — kurulumdan sonra kalıcı düzenleme ekranı. Alt başlık "Aktif sadakat kurgusunun ayarları".
- Durum gözlemi: Kurulum tamamlanmamış görünse de bu sayfa Damga kurgusunu "aktif" kabul ediyor (Kurgu Değiştir penceresinde Damga seçili). Yani mod kaydı var; kurulum "tamamlandı" bayrağı ayrı tutuluyor.
- Üst düğmeler / işlemler:
  - "Kurgu Değiştir" (değiştir simgeli, sağ üst) → "Sadakat kurgusunu değiştir" penceresi (bkz. Pencereler). Açıldı, İptal ile kapatıldı.
- Sekmeler (role=tab, adres değişmiyor): "Kazanım Ürünleri" (varsayılan) | "Ödül Ürünleri". Sekme adları Damga kurgusuna özgü; diğer kurgularda farklı olması beklenir (Para Puan'da ürün seçimi yok).
- Ortak satır (her iki sekmede): ürün/kategori seçici + "Tüm ürünleri ekle" düğmesi.
  - Seçici: açılır kutu (combobox, açılınca arama kutulu açılır pencere). Yer tutucu "Eklemek için ürün veya kategori ara". Liste iki grup başlıklı: "Kategoriler" (klasör simgesi, ağaç yapısında girintili: ana kategori ve alt kategoriler; her satırın sağında "Kategori" etiketi) ve "Ürünler" (kutu simgesi, düz ürün adı). Kaynak: menü kategorileri ve menü ürünleri (POS Menü). Bir satıra tıklamak doğrudan ekliyor olabilir — SEÇİLMEDİ, Escape ile kapatıldı.
  - "Tüm ürünleri ekle" — tüm menü ürünlerini listeye ekleyen toplu işlem. BASILMADI.
- Kazanım Ürünleri sekmesi: seçici + boş durum "Henüz yapılandırılmış ürün yok." (Bu listedeki ürünlerin her satışı 1 damga kazandırır.) Dolu satır yapısı (satır işlemleri, kaldır düğmesi, damga adedi alanı olup olmadığı) görülemedi.
- Ödül Ürünleri sekmesi: seçici + "Tüm ürünleri ekle" + "Damga eşiği" kartı:
  - Damga eşiği | sayı kutusu | görünen 8 | yardım: ödül için gereken damga sayısı; EN FAZLA 16 damga | kartın kendi düğmesi "Eşiği kaydet" (BASILMADI).
  - Boş durum "Henüz yapılandırılmış ürün yok." (Ödül olarak verilebilecek ürünler.)
- Alt kart-bağlantı "Ödeme yöntemleri" (kart simgesi + açıklama: yemek kartı gibi loyalty ile birlikte kullanılamayacak yöntemleri kapatma + sağ ok) → /loyalty/payment-methods (menü dışı, aşağıda).
- Filtreler / tablo sütunları / sayfalama / dışa aktarma: görülmedi (liste boş).
- Pencereler:
  - "Sadakat kurgusunu değiştir": açıklama (hangi kurguyla çalışılacağı; DEĞİŞİKLİK MÜŞTERİ PUANLARINI SIFIRLAR). 3 seçenekli radyo kartları (Damga | Para Puan | Yüzdelik İndirim, kurulumdaki metinlerin aynısı; şu an Damga seçili). Düğmeler: "İptal" | "Kurguyu Değiştir" (kırmızı/tehlike rengi; mevcut kurgu seçiliyken pasif) | X (Close). İptal ile kapatıldı; hiçbir seçenek değiştirilmedi.
  - Ürün/kategori seçici açılır penceresi (yukarıda).
- Kaydet sonrası davranış: görülemedi.
- İlişkiler: POS Menü (kategori ağacı + ürünler; deneme kayıtları da listede çıkıyor → seçici tüm menü kayıtlarını canlı okuyor), POS ödeme yöntemleri (/loyalty/payment-methods), müşteri kartları (kurgu değişince bakiyeler sıfırlanır). "Loyalty Ürünleri" sayfası (/loyalty/products, Ajan B) büyük olasılıkla bu listelerin ürün bazlı görünümü.
- Menü dışı alt sayfalar: /loyalty/payment-methods (alt karttan).
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: dolu ürün listesi satır yapısı; seçiciden kategori eklenince alt ürünlerin nasıl gösterildiği; Para Puan / Yüzdelik İndirim kurgularında bu sayfanın alanları (yüzde, min. tutar, tavan, sıklık); Kurguyu Değiştir sonrası akış (sihirbaza mı döner).

#### Ödeme yöntemleri (loyalty geçerliliği) — /loyalty/payment-methods (menü dışı)
- Ulaşım: Program Kurgusu › alt "Ödeme yöntemleri" kartı. Breadcrumb yalnız "Gösterge Paneli" (bu sayfada eksik). Sağ üstte geri bağlantısı "← Program Kurgusu".
- Amaç: Loyalty kullanılan adisyonlarda hangi ödeme yöntemlerinin geçerli olduğunu belirlemek.
- Bilgi şeridi (kural): loyalty geçerli OLMAYAN bir yöntemle, loyalty kullanılan adisyonda ödeme alınamaz; o yöntemle ödeme alınmış adisyona da loyalty uygulanamaz (iki yönlü dışlama).
- Liste: her satır = bir POS ödeme yöntemi adı + sağda "Loyalty geçerli" etiketi + anahtar (switch). Bu hesapta 3 satır: Nakit | Kredi Kartı | Ödenmez. Hepsi açık (varsayılan: tüm yöntemler geçerli). DOKUNULMADI.
- Alt düğmeler: "İptal" | "Kaydet" (değişiklik yokken pasif görünüyor). BASILMADI. (Toplu kaydetme modeli: anahtarlar anında kaydetmiyor, Kaydet ile.)
- İlişkiler: POS Ayarları › ödeme yöntemleri listesi (kaynak), POS satış ekranı (ödeme alırken kontrol), Loyalty Adisyonları.

### Cüzdan Kartı Ayarları — /loyalty/settings
- Menü yolu: Kardo Loyalty › Cüzdan Ayarları. Breadcrumb: Gösterge Paneli › Kardo Loyalty › Cüzdan Ayarları. Sayfa başlığı "Cüzdan Kartı Ayarları", alt başlık: Apple ve Samsung Cüzdan'da sadakat kartının görünümü.
- Amaç: Dijital sadakat kartının marka/görünüm/kod tipi/konum ayarları ve işletmenin kayıt QR kodu.
- Düzen: solda tek form kartı ("Cüzdan Kartı Ayarları"), sağda yapışkan canlı önizlemeler (Apple Cüzdan Önizlemesi, Samsung Cüzdan Önizlemesi), altta tam genişlik "İşletme QR Kodu" kartı.
- Form alanları (alan | tür | zorunlu | seçenekler | varsayılan/şu an | yardım | doğrulama):
  1. Marka Adı | metin | hayır | — | boş (yer tutucu = işletme adı) | cüzdan kartında görünür; boşsa işletme adı kullanılır | görülemedi.
  2. Kart Sembolojisi | radyo grubu, 2 büyük kart (her birinde örnek kod görseli) | evet (biri hep seçili) | "Barkod (Code 128)" — klasik çizgili barkod, lazer/CCD el terminali için, bu okuyucular QR okuyamaz | "QR Kod" — 2D kamera/imager okuyucu ya da telefon kamerası için, ekrandan daha kolay okunur | şu an Barkod (Code 128). Yardım: kasadaki okuyucunun desteklediğini seçin.
  3. Tema | renk örneği düğmeleri (tek seçim, seçilide ✓) | — | 7 tema: Kahve | Latte | Espresso | Nane | Gece Yarısı | Viva Magenta | Cloud Dancer | şu an Latte.
  4. Damga ikonu | simge düğmeleri (tek seçim) | — | 6 ikon: Kahve | Pizza | Lahmacun | Şarap | Restoran | Kapaklı Bardak | şu an Kapaklı Bardak. (Damga kurgusunda damga kutucuklarında kullanılan simge; önizlemedeki ızgara bununla çiziliyor.)
  5. Apple Cüzdan Logosu | görsel yükleme ("Görsel Seç"; dosya türleri JPEG/PNG/WebP) | hayır | — | varsayılan Kardo logosu önizlemesi (dama desenli şeffaf zemin) | kartın sol üstündeki geniş logo; önerilen 480×150 px (16:5), PNG/JPG.
  6. Samsung Cüzdan Logosu | görsel yükleme ("Görsel Seç"; JPEG/PNG/WebP) | hayır | — | varsayılan Kardo logosu | önerilen 456×60 px (38:5), PNG/JPG.
  7. İşletme Konumu | metin (enlem, boylam tek alanda, virgülle) | hayır ("zorunlu değil") | — | bu hesapta dolu (değer yazılmadı) | müşteri yaklaşınca kart kilit ekranında öne çıkar; Apple'da ayrıca "kart burada geçerli" bildirimi; Samsung'da kart detayında konum görünür. Alt not: Google Haritalar'da sağ tıkla koordinat kopyalama + dış bağlantı "Google Haritalar'ı aç" (AÇILMADI).
  8. E-posta doğrulaması zorunlu | anahtar (switch) | — | şu an KAPALI | açıkken e-postası doğrulanmamış müşteriler kartını kullanamaz; doğrulayınca engel kalkar; doğrulama sırasında müşteriye isteğe bağlı kampanya e-postası izni sorulur. DOKUNULMADI.
- Form düğmesi: tek "Kaydet" (form gönderme; tüm alanlar birlikte kaydedilir) — BASILMADI. Hiçbir alan değiştirilmedi.
- Önizlemeler (canlı, form değiştikçe güncellenir):
  - Apple Cüzdan Önizlemesi: logo | marka adı (sağ üst) | damga ızgarası (eşik kadar kutu, seçili ikonla; dolu/boş) | ÜYE: müşteri adı | ÖDÜL: x/eşik | kod (seçili sembolojiye göre barkod/QR) + kısa kart kodu.
  - Samsung Cüzdan Önizlemesi: logo | marka adı | damga ızgarası | müşteri adı | beyaz alt bant içinde kod + kart kodu. Önizleme alanlarının bazı bölgeleri "Düzenlemek için tıklayın" düğmesi (5 adet: Apple logo/marka bölgesi, Samsung logo bölgesi, damga alanı, Samsung arka plan görseli bölgesi, kod bölgesi) — tıklanınca ilgili form alanına götürdüğü düşünülüyor; dosya seçici açabileceği için TIKLANMADI. Erişilebilirlik adlarında "Yüklenen arka plan görseli önizlemesi" geçiyor → Samsung kartı için bir arka plan (banner) görseli alanı modelde var ama formda ayrı alan olarak görülmedi (bkz. Sorulacak).
- "İşletme QR Kodu" kartı: açıklama (müşteriler bu kodu okutarak programa kaydolur; masa veya kasa üstüne basılabilir) | büyük QR görseli (içeriği kaydedilmedi) | "QR Kodu İndir" (indirme — BASILMADI).
- Tablo / filtre / sayfalama: yok.
- Pencereler: yok (görülen).
- Kaydet sonrası davranış: görülemedi.
- İlişkiler: Kurulum 4. adım "Kart Görünümü" ile aynı alanları paylaştığı düşünülüyor (renk, logo, banner); Program Kurgusu damga eşiği önizlemedeki kutu sayısını belirliyor (8); İşletme Bilgileri (işletme adı = marka adı varsayılanı; logo); Müşteriler (/loyalty/cards: kaydolma QR ile; e-posta doğrulama durumu ve kampanya e-postası izni müşteri kaydında alan olmalı); POS kasası (kod okutma tipi).
- Menü dışı alt sayfalar: yok.
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: Samsung arka plan görseli alanı (formda yok, önizlemede var); doğrulama kuralları (koordinat biçimi, logo boyutu sınırı); Kaydet sonrası Apple/Samsung kartlarının mevcut müşterilerde anlık güncellenip güncellenmediği.
- Gizli bilgi: sayfada anahtar/şifre görülmedi. İşletme QR kodu ve konum koordinatı işletmeye özgü veridir; dosyaya alınmadı.

### Ayarlar › Ek Abonelikler — Loyalty'nin abonelik sonrası görünümü (salt okuma)
- Satın alınabilir paketler (/settings/subscription/addons, kategori çipi seçilince ?category=<kategori> — Sadakat için değer "loyalty"): "Sadakat (1)" çipinde tek kart "Kardo Loyalty" (sağ üst etiket "Kardo Sadakat"; aylık Euro ücret + KDV dahil tutar). Abonelik öncesindeki "belirli tarihe kadar ücretsiz" kampanya notu ve "Ücretsiz Başla" düğmesi KALKTI; yerine yeşil durum şeridi "✓ Aboneliğiniz aktif" + pasif düğme "Zaten Abonesiniz". Yönet / iptal / plan değiştir düğmesi YOK.
- Paketlerim (/settings/subscription/addons/mine; sekme sayacı 1'den 2'ye çıktı): tablo satırı "Kardo Loyalty" + "Deneme" rozeti (hediye simgeli) | Başlangıç: bugün | Bitiş: yaklaşık 3 hafta sonrası (Ocak başı) | Yenileme anahtarı: KAPALI (DOKUNULMADI) | Durum rozeti: "Aktif". Satır işlemi / yönet düğmesi yok; satır tıklanabilir görünmüyor.
- Abonelik (/settings/subscription) sayfasında Loyalty'ye dair hiçbir ifade yok (yalnız ana paket ve AI kredisi).
- Sonuç: Loyalty bir "ek paket" (addon) kaydı olarak tutuluyor; alanları: paket adı, tür etiketi, dönem/fiyat, deneme bayrağı, başlangıç, bitiş, otomatik yenileme, durum. Deneme bitince yenileme kapalı olduğu için modülün kapanacağı anlaşılıyor (doğrulanmadı).

### Arama paleti (⌘K) — "loyalty" / "sadakat"
- Palet bulanık (fuzzy) arıyor; iki sorguda da alakasız çok sayıda sayfa listeleniyor ("loyalty": 35 satır, "sadakat": 48 satır). İlgili grup her ikisinde "Kardo Loyalty" başlığı altında 8 sayfa (açıklamalarıyla):
  - Genel Bakış — Loyalty program özeti, KPI'lar ve son hareketler
  - Kurulum — Mod, barkod formatı ve cüzdan kartı kurulum sihirbazı
  - Program Kurgusu — Aktif sadakat kurgusunun ayarları
  - Cüzdan Ayarları — Apple/Samsung Cüzdan kartı teması, marka adı ve görselleri
  - Loyalty Ürünleri — Ürün bazında loyalty indirim toplamları
  - Loyalty Adisyonları — Loyalty aktivitesi olan adisyonlar ve detayları
  - Hareketler — Loyalty puan kazanım ve harcama hareketleri
  - Müşteriler — Loyalty müşteri kartları, bakiye ve durum yönetimi
- Paletta OLMAYAN loyalty sayfaları: /loyalty/payment-methods (menü dışı) ve eski /loyalty/promo tanıtım sayfası.
- "sadakat" sorgusunda sıralama farklı (Program Kurgusu ilk sırada, çünkü açıklamasında "sadakat" geçiyor).
- Ek ipucu: Genel Bakış açıklaması "KPI'lar" diyor → kurulum bitince KPI kartları beklenir; Kurulum açıklaması "barkod formatı" diyor → sihirbazın bir adımında (büyük olasılıkla 4. Kart Görünümü) Kart Sembolojisi seçimi de var.

## Kayıt türleri ve alanları (arayüzden çıkarılan model)
1. Sadakat Programı (işletme başına 1): mod/kurgu (damga | para_puan | yuzdelik_indirim — tek seçim); kurulum tamamlandı bayrağı + bulunulan adım (1–4); mod ayarları:
   - Damga: damga_esigi (tamsayı, en fazla 16; şu an 8 görünüyor).
   - Para Puan (promosyon + tur metninden): kazanım_yuzdesi, minimum_tutar.
   - Yüzdelik İndirim (promosyon + tur metninden): indirim_yuzdesi, minimum_tutar, ust_sinir (tavan), kullanim_sikligi (gunluk | haftalik | aylik | sinirsiz).
2. Kazanım Ürünü kaydı (Damga): hedef türü (kategori | ürün) + hedef kimliği. Kategori seçilebilmesi alt ürünleri kapsayan kural olduğunu düşündürüyor.
3. Ödül Ürünü kaydı (Damga): hedef türü (kategori | ürün) + hedef kimliği.
4. Ödeme yöntemi geçerliliği: ödeme_yöntemi_kimliği + loyalty_gecerli (bool, varsayılan açık).
5. Cüzdan Kartı Ayarları (işletme başına 1): marka_adi (boşsa işletme adı), kart_sembolojisi (code128 | qr), tema (7 hazır tema adı), damga_ikonu (6 ikon adı), apple_logo (görsel), samsung_logo (görsel), samsung arka plan görseli (önizlemede iz var), isletme_konumu (enlem,boylam; isteğe bağlı), eposta_dogrulama_zorunlu (bool, varsayılan kapalı).
6. İşletme kayıt QR'ı: işletmeye özgü katılım bağlantısını kodlayan QR (indirilebilir).
7. Sadakat kartı / müşteri (/loyalty/cards; Ajan B kapsamı): müşteri adı, kısa kart kodu (5 karakter örnekte), bakiye/damga sayısı, ödül ilerlemesi (x/eşik), e-posta doğrulandı mı, kampanya e-postası izni, durum; cüzdan eklenmiş mi (Apple/Samsung/web).
8. Hareket (/loyalty/transactions; Ajan B): tür (kazanım | kullanım/harcama | iade — B'nin sekmesindeki adres parametresinden görülen tür değerleri earn/spend/refund), durum (pending/confirmed/declined), miktar (+/−), tarih-saat, işletme, adisyon bağı.
9. Ek paket aboneliği (Ayarlar): paket, deneme bayrağı, başlangıç, bitiş, otomatik yenileme, durum.

## İş kuralları
- Kurgular birbirini dışlar: işletmede aynı anda tek kurgu aktif.
- KURGU DEĞİŞİKLİĞİ TÜM MÜŞTERİLERİN BİRİKMİŞ PUAN/DAMGA/BAKİYESİNİ SIFIRLAR (sihirbaz turu ve Kurgu Değiştir penceresi ikisi de uyarıyor). Değiştir düğmesi tehlike renginde; mevcut kurgu seçiliyken pasif.
- Damga: her kazanım ürünü satışı 1 damga; eşik N dolunca N+1. ürün (ödül ürünlerinden) ücretsiz; eşik en fazla 16. Örnek metin: "N alımda 1 ücretsiz".
- Para Puan: harcamanın yüzdesi bakiyeye; ürün seçimi gerekmez (tüm hesap); sonraki alışverişte para gibi harcanır.
- Yüzdelik İndirim: birikim yok; kart okutulunca oran kadar indirim; sıklık günlük/haftalık/aylık → dönem başına 1 hak, yeni dönemde yenilenir; sınırsız → her adisyonda.
- Ödeme yöntemi kuralı (iki yönlü): loyalty geçerli olmayan yöntemle loyalty kullanılan adisyon ödenemez; o yöntemle ödenmiş adisyona loyalty uygulanamaz. Varsayılan: tüm yöntemler geçerli.
- E-posta doğrulama zorunluysa doğrulanmamış müşteri kartını kullanamaz; doğrulanınca engel kendiliğinden kalkar; doğrulama sırasında isteğe bağlı kampanya e-postası izni sorulur.
- Kart sembolojisi kasadaki okuyucuya göre: lazer/CCD → Code 128 (QR okuyamaz); 2D/kamera → QR.
- Konum isteğe bağlı; Apple'da yakınlık bildirimi, Samsung'da kart detayında konum.
- Kayıt: müşteri işletme QR'ını okutarak katılır; web kartı cüzdana eklemeden kullanılabilir; Apple/Samsung kartları damga/puan değiştikçe anlık güncellenir.
- Kurulum adımları sırayla açılır (ileri adımlar kilitli), tamamlanan adımlara geri dönülebilir; her adım İleri ile kaydedilir (alanların kendi Kaydet'i yok). Program Kurgusu'nda ise eşiğin kendi "Eşiği kaydet" düğmesi var; Cüzdan Ayarları ve Ödeme yöntemleri tek form "Kaydet" ile.
- Genel Bakış, kurulum tamamlanmadan boş durum gösterir.
- Abonelik: Loyalty ek paket; deneme süresi, otomatik yenileme kapalı.

## İlişkiler
- POS Menü (kategori ağacı + ürünler, deneme kayıtları dahil canlı) → Kazanım/Ödül Ürünleri seçicisi.
- POS ödeme yöntemleri → /loyalty/payment-methods geçerlilik listesi.
- POS satış ekranı/kasa → kart okutma (barkod/QR), damga/puan kazanımı, indirim/ödül uygulama, ödeme yöntemi kontrolü.
- İşletme Bilgileri → marka adı varsayılanı (işletme adı).
- Cüzdan Ayarları ↔ Kurulum 4. adım (Kart Görünümü) aynı alanlar; Program Kurgusu eşiği → önizleme kutu sayısı.
- Müşteriler (/loyalty/cards) ← işletme QR'ı ile kayıt; Hareketler, Loyalty Adisyonları, Loyalty Ürünleri ← POS satışları (Ajan B).
- Ayarlar › Ek Abonelikler → modülün açık/kapalı olması (abonelik öncesi /loyalty/promo, sonrası 8 sayfalık grup).

## Menü dışı yollar ve görünümler
1. /loyalty/payment-methods — Ödeme yöntemleri (Program Kurgusu alt kartından). Paletta yok; breadcrumb eksik.
2. /settings/subscription/addons?category=loyalty — Sadakat kategorisi süzülmüş paket listesi (parametre adı: category).
3. /settings/subscription/addons/mine — Paketlerim (Loyalty satırı).
(Not: /loyalty/promo artık menüde değil; doğrudan gidilmedi, adres tahmini yapılmadı.)

## Pencereler listesi
1. Kurulum › "Nasıl Kullanılır" sayfa içi turu (8 adım; Geri/İleri/Turu kapat/Bitir).
2. Kurulum › "Rehber · 2 dk" açılır kartı (Başlat | Atla) — içeriği yalnız başlık; başlatılmadı.
3. Kurulum › önizleme bilgi ipuçları ×3 (Web Sitesi, Apple Wallet, Samsung Wallet).
4. Program Kurgusu › ürün/kategori seçici açılır penceresi (arama + Kategoriler/Ürünler grupları).
5. Program Kurgusu › "Sadakat kurgusunu değiştir" penceresi (3 radyo kart, İptal, Kurguyu Değiştir, X).
6. Arama paleti (⌘K) — Kardo Loyalty grubu (8 sayfa).

## Görülemeyenler
- Kurulum 2., 3., 4. adım formları (kilitli; yalnız İleri ile açılıyor ve İleri kaydediyor).
- Para Puan ve Yüzdelik İndirim ayar alanları (mod seçimi değiştirilmeden görünmüyor).
- "Kurulumu Sıfırla" onayı; "Rehber › Başlat" etkileşimli rehberi.
- Dolu Genel Bakış (KPI, grafik, son hareketler) — kurulum tamamlanmadan boş.
- Kazanım/Ödül listelerinin dolu satır yapısı (satır işlemleri, kaldırma).
- Cüzdan önizlemesindeki "Düzenlemek için tıklayın" bölgelerinin davranışı (dosya seçici açabilir diye tıklanmadı); Samsung arka plan görseli alanı.
- Tüm Kaydet sonrası davranışlar ve doğrulama hataları.

## Sorulacaklar
1. Kurulumu bitirmek için sihirbazda "İleri"ye basılsın mı? (İleri, 1. adımda Damga kurgusunu kaydediyor; mevcut müşteri olmadığı için sıfırlama etkisi yok gibi ama program yayına girer gibi davranabilir.) Basılırsa 2–4. adımlar kayda geçirilebilir.
2. Para Puan / Yüzdelik İndirim alanlarını görmek için kurulum ekranında mod kartlarına tıklamaya izin var mı? (Seçim yalnız İleri ile kaydediliyor gibi görünüyor ama doğrulanmadı.)
3. Program Kurgusu'nda deneme amaçlı "DENEME - SİL Ürün" kazanım/ödül ürünü olarak eklenip satır yapısı görülsün mü?
4. Loyalty denemesi Ocak başında bitiyor ve otomatik yenileme kapalı — bilinçli mi?
5. Samsung kartı için arka plan görseli nerede ayarlanıyor (Kurulum 4. adımda mı)?
