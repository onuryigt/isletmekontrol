DURUM: tamam

# 12 — Kardo Loyalty (abonelik sonrası) — birleşik kayıt

Kaynak: 12-loyalty-a.md (Genel Bakış, Kurulum, Program Kurgusu, Cüzdan Ayarları, ödeme yöntemleri alt sayfası, abonelik görünümü, arama paleti) ve 12-loyalty-b.md (Loyalty Ürünleri, Loyalty Adisyonları, Hareketler, Müşteriler). İki parça olduğu gibi duruyor; bu dosya onların tekilleştirilmiş birleşimidir.

## Giriş

- Kapsam: yeni paneldeki "Kardo Loyalty" grubunun 8 menü sayfası, menü dışı tek alt sayfası (ödeme yöntemleri), Ayarlar › Ek Abonelikler'deki Loyalty görünümü ve arama paletindeki Loyalty grubu. Yalnız yapı; gerçek veri yok.
- Tarih: 13 Aralık 2026 (TR), Loyalty ek paketi deneme aboneliği alındıktan sonra.
- Programın o anki durumu: kurulum sihirbazı 1. adımda (Mod Seçimi; Damga seçili, eşik 8 görünüyor; 2–4. adımlar kilitli). Genel Bakış kurulumun tamamlanmadığını söylüyor. Ürünler, Adisyonlar, Hareketler, Müşteriler listelerinin hepsi boş ("Tüm zamanlar" ile de). Hiçbir düğmeye kayıt amaçlı basılmadı, hiçbir alan değiştirilmedi, hiçbir şey kaydedilmedi.
- Menü değişimi: abonelikten önce sol menüde tek bağlantıydı (`/loyalty/promo`, tanıtım). Şimdi hediye kutusu simgeli açılır grup, 8 alt bağlantı. `/loyalty/promo` artık menüde değil (doğrudan gidilmedi).
- Breadcrumb biçimi: Gösterge Paneli › Kardo Loyalty › <sayfa> (ödeme yöntemleri sayfası hariç; orada eksik).
- Model notu: "Müşteriler" sayfasının yolu `/loyalty/cards` — kayıt birimi "müşteri" değil "sadakat kartı"; her satır bir müşterinin kartı.

## Sayfalar (menü sırasıyla)

### 1. Genel Bakış — `/loyalty/dashboard`
- Menü yolu: Kardo Loyalty › Genel Bakış. Başlık "Kardo Loyalty", alt başlık "Program özeti ve son hareketler". Palet açıklaması: program özeti, KPI'lar ve son hareketler.
- Durum: kurulum tamamlanmadığı için yalnız boş durum.
- Üst düğmeler: yok. Filtre, sekme, tablo, sayfalama, dışa aktarma: görünmüyor (kurulum bitmeden gizli).
- Boş durum: hediye kutusu simgesi + "programı kullanmaya başlamak için kurulumu tamamlayın" + birincil düğme-bağlantı "Kurulumu Tamamla" (→ `/loyalty/setup`; yalnız gezinti).
- İlişkiler: kurulum "tamamlandı" bayrağı sayfanın içeriğini açıp kapatıyor; son hareketler Hareketler defterinden beslenecek (çıkarım).
- Menü dışı alt sayfa: yok. Eski panelde yok.
- Görülemeyen: dolu pano (KPI kartları, grafik, son hareketler listesi).

### 2. Kurulum (Sadakat Programı Kurulumu sihirbazı) — `/loyalty/setup`
- Menü yolu: Kardo Loyalty › Kurulum; ayrıca Genel Bakış "Kurulumu Tamamla". Adım adrese yazılmıyor (sayfa içi durum). Palet açıklaması: mod, barkod formatı ve cüzdan kartı kurulum sihirbazı.
- Amaç: kurgu (mod), kazandıran ürünler, ödül ürünleri ve kart görünümünü 4 adımda kurmak.
- Üst düğmeler:
  - "Rehber · 2 dk" (bitirilmemiş rehber noktası) → açılır kart "Sadakat programını kur" (kart, puan, ödül ayarlarını sayfa üzerinde tek tek görme, ~2 dk) + "Başlat" | "Atla". İkisine de basılmadı (Escape).
  - "Kurulumu Sıfırla" (sağ üst) — basılmadı; tüm kurulumu başa alan yıkıcı işlem; onay penceresi olup olmadığı bilinmiyor.
  - "Nasıl Kullanılır" (soru işareti) → 8 adımlı sayfa içi tur (Pencereler 1).
- Adım şeridi: 1. Mod Seçimi | 2. Puan Kazandıracak Ürünler | 3. Ödül Ürünleri | 4. Kart Görünümü. İleri adımlar soluk ve kilitli; tamamlanan adımlara tıklayıp dönülebiliyor (tur metni).
- Alt çubuk: "Geri" (1. adımda pasif) | "İleri" (birincil). İleri'ye basılmadı: tur, İleri'nin seçimi kaydettiğini açıkça söylüyor.
- 1. adım — Mod Seçimi:
  - Açıklama: kurgu seçilir; ayarları kartların altında açılır; değişiklik yandaki önizlemede izlenir.
  - Mod seçici: radyo grubu, 3 büyük kart, tek seçim:
    - Damga — "10 alımda 1 ücretsiz"; seçili ürünlerden her alışta 1 damga; sayı dolunca ürün ücretsiz.
    - Para Puan — "Harcamanın bir kısmı geri döner"; ödemenin belirlenen yüzdesi puan olarak birikir, sonra para gibi harcanır; ürün seçimi gerekmez.
    - Yüzdelik İndirim — "Günlük, haftalık, aylık ya da sınırsız kullanılan anlık indirim"; birikim yok; kart okutulunca oran kadar indirim; dönemlikte dönem başına 1 hak, sınırsızda her adisyonda.
  - Moda bağlı ayar bloğu (yalnız Damga görüldü): "Damga Ayarları" › Damga eşiği | sayı kutusu + "azalt" (−) / "artır" (+) düğmeleri | görünen değer 8 (kayıtlı mı varsayılan mı ayırt edilemedi) | zorunlu işareti yok | min/max görülemedi (Program Kurgusu'nda üst sınır 16) | kendi Kaydet'i yok, İleri ile kaydedilir.
  - "ÖRNEK" kutusu (canlı hesap): "<eşik> alımda 1 ücretsiz ürün" + "Müşteri <eşik> alım tamamladığında <eşik+1>. ürünü ücretsiz alır".
  - Diğer modların beklenen alanları (tanıtım ve tur metninden; bu ekranda görülmedi): Para Puan → kazanım yüzdesi, minimum tutar; Yüzdelik İndirim → minimum tutar, indirim yüzdesi, üst sınır, kullanım sıklığı (günlük / haftalık / aylık / sınırsız).
- Sağ sütun "Önizleme" (salt görüntü, canlı; her yüzeyde bilgi (?) ipucu):
  - Web Sitesi — ipucu: müşteri QR ile katılınca telefon tarayıcısında görür; cüzdana eklemek zorunlu değil; kurgu değişince üst özet kartı değişir. Telefon çerçevesi: logo + menü simgesi | örnek müşteri adı + "Wallet'a Ekle" | işletme adı çipi | "Toplam Damga" sayaç (x / eşik) + eşik kadar damga kutusu | "Kasiyere gösterin" + barkod + kısa kart kodu | "İşlem Geçmişi (n)" + "Tümünü gör" + satırlar (ok simgesi, tür adı, işletme • tarih saat, +/− miktar). Görülen satır türleri: Damga Kazanıldı (+), Damga Kullanıldı (−).
  - Apple Wallet — ipucu: iPhone'a özel; "Wallet'a Ekle" ile eklenir, kasada barkod okutulur, damga/puan değişince anlık güncellenir. Kart: logo | işletme adı | damga ızgarası (2 satır) | ÜYE | ÖDÜL (x/eşik) | barkod + kod.
  - Samsung Wallet — ipucu: Samsung'a özel; eklenir, okutulur, anlık güncellenir; görsel tüm kartı kaplar. Kart: logo | işletme adı | damga ızgarası | müşteri adı | barkod + kod.
- 2–4. adım formları: görülemedi (kilitli). Tur metninden: 2 kazandıran ürünler, 3 ödül ürünleri, 4 kart rengi, logo ve banner.
- Kaydet sonrası: görülemedi. Beklenen: 4. adımdan sonra kurulum tamamlanır, Genel Bakış dolar.
- İlişkiler: menü ürün/kategorileri (2–3. adım), cüzdan kartı görünümü (Cüzdan Ayarları ile ortak alanlar, çıkarım), POS kasası (kart okutma), müşteri kartları (kurgu değişince bakiyeler sıfırlanır).
- Menü dışı alt sayfa: yok. Eski panelde yok.
- Görülemeyen: 2–4. adım formları; Para Puan ve Yüzdelik İndirim ayar blokları; Kurulumu Sıfırla onayı; "Rehber › Başlat" etkileşimli rehberi.
- 13 Aralık ek: 2-4. adımlar ve diğer iki kurgu 12-loyalty-c-sihirbaz.md'de

### 3. Program Kurgusu — `/loyalty/program`
- Menü yolu: Kardo Loyalty › Program Kurgusu. Alt başlık "Aktif sadakat kurgusunun ayarları". Kurulumdan sonraki kalıcı düzenleme ekranı.
- Durum gözlemi: kurulum bitmemiş görünse de bu sayfa Damga'yı aktif kabul ediyor (Kurgu Değiştir penceresinde Damga seçili) → mod kaydı var, "kurulum tamamlandı" bayrağı ayrı tutuluyor (çıkarım).
- Üst düğme: "Kurgu Değiştir" (sağ üst) → "Sadakat kurgusunu değiştir" penceresi (Pencereler 5). Açıldı, İptal ile kapatıldı.
- Sekmeler (adres değişmiyor): "Kazanım Ürünleri" (varsayılan) | "Ödül Ürünleri". Adlar Damga kurgusuna özgü; Para Puan'da ürün seçimi yok.
- Ortak satır (iki sekmede): ürün/kategori seçici + "Tüm ürünleri ekle".
  - Seçici: açılır kutu, açılınca aramalı açılır pencere; yer tutucu "Eklemek için ürün veya kategori ara"; iki grup: "Kategoriler" (klasör simgesi, girintili ana/alt kategori ağacı, satır sonunda "Kategori" etiketi) ve "Ürünler" (kutu simgesi, düz ürün adı). Kaynak POS Menü; deneme kayıtları da listede → canlı okuma. Satıra tıklamak doğrudan ekliyor olabilir — seçilmedi (Escape).
  - "Tüm ürünleri ekle": tüm menü ürünlerini listeye ekleyen toplu işlem — basılmadı.
- Kazanım Ürünleri sekmesi: seçici + boş durum "Henüz yapılandırılmış ürün yok." (listedeki ürünlerin her satışı 1 damga). Dolu satır yapısı görülemedi.
- Ödül Ürünleri sekmesi: seçici + "Tüm ürünleri ekle" + "Damga eşiği" kartı (sayı kutusu, görünen 8, yardım: ödül için gereken damga sayısı, en fazla 16; kartın kendi düğmesi "Eşiği kaydet" — basılmadı) + boş durum "Henüz yapılandırılmış ürün yok." (ödül olarak verilebilecek ürünler).
- Alt kart-bağlantı "Ödeme yöntemleri" (kart simgesi + açıklama: yemek kartı gibi loyalty ile birlikte kullanılamayacak yöntemleri kapatma + sağ ok) → `/loyalty/payment-methods`.
- Filtre, tablo sütunu, sayfalama, dışa aktarma: görülmedi (liste boş).
- İlişkiler: POS Menü (kategori ağacı + ürünler), POS ödeme yöntemleri, müşteri kartları (kurgu değişince sıfırlama).
- Menü dışı alt sayfa: `/loyalty/payment-methods`. Eski panelde yok.
- Görülemeyen: dolu ürün listesi satırı; kategori eklenince alt ürünlerin gösterimi; Para Puan / Yüzdelik İndirim'de bu sayfanın alanları; Kurguyu Değiştir sonrası akış (sihirbaza mı döner).

#### 3a. Ödeme yöntemleri (loyalty geçerliliği) — `/loyalty/payment-methods` (menü dışı)
- Ulaşım: Program Kurgusu › alt "Ödeme yöntemleri" kartı. Breadcrumb yalnız "Gösterge Paneli" (eksik). Sağ üstte geri bağlantısı "← Program Kurgusu". Arama paletinde yok.
- Amaç: loyalty kullanılan adisyonlarda hangi ödeme yöntemlerinin geçerli olduğunu belirlemek.
- Bilgi şeridi (kural): loyalty geçerli olmayan yöntemle, loyalty kullanılan adisyon ödenemez; o yöntemle ödenmiş adisyona loyalty uygulanamaz.
- Liste: satır = POS ödeme yöntemi adı + "Loyalty geçerli" etiketi + anahtar. Bu hesapta 3 satır (POS'ta tanımlı üç yöntem), hepsi açık (varsayılan: tümü geçerli). Dokunulmadı.
- Alt düğmeler: "İptal" | "Kaydet" (değişiklik yokken pasif). Anahtarlar anında kaydetmiyor; toplu Kaydet modeli. Basılmadı.
- İlişkiler: POS Ayarları › ödeme yöntemleri (kaynak), POS satış ekranı (ödeme alırken kontrol), Loyalty Adisyonları.

### 4. Cüzdan Ayarları (Cüzdan Kartı Ayarları) — `/loyalty/settings`
- Menü yolu: Kardo Loyalty › Cüzdan Ayarları. Sayfa başlığı "Cüzdan Kartı Ayarları"; alt başlık: Apple ve Samsung Cüzdan'da sadakat kartının görünümü.
- Amaç: dijital kartın marka, görünüm, kod tipi, konum ayarları ve işletmenin kayıt QR kodu.
- Düzen: solda tek form kartı; sağda yapışkan canlı önizlemeler (Apple, Samsung); altta tam genişlik "İşletme QR Kodu" kartı.
- Form alanları (alan | tür | zorunlu | seçenekler | varsayılan/şu an | yardım):
  1. Marka Adı | metin | hayır | — | boş (yer tutucu = işletme adı) | kartta görünür; boşsa işletme adı.
  2. Kart Sembolojisi | radyo, 2 büyük kart (örnek kod görselli) | biri hep seçili | "Barkod (Code 128)" (lazer/CCD el terminali; bunlar QR okuyamaz) / "QR Kod" (2D kamera/imager ya da telefon kamerası; ekrandan kolay okunur) | şu an Barkod | kasadaki okuyucunun desteklediğini seçin.
  3. Tema | renk örneği düğmeleri, tek seçim (✓) | — | 7 tema: Kahve, Latte, Espresso, Nane, Gece Yarısı, Viva Magenta, Cloud Dancer | şu an Latte.
  4. Damga ikonu | simge düğmeleri, tek seçim | — | 6 ikon: Kahve, Pizza, Lahmacun, Şarap, Restoran, Kapaklı Bardak | şu an Kapaklı Bardak | damga kutucuklarında kullanılan simge.
  5. Apple Cüzdan Logosu | görsel yükleme "Görsel Seç" (JPEG/PNG/WebP) | hayır | varsayılan Kardo logosu | kartın sol üst geniş logosu; önerilen 480×150 px (16:5).
  6. Samsung Cüzdan Logosu | görsel yükleme (JPEG/PNG/WebP) | hayır | varsayılan Kardo logosu | önerilen 456×60 px (38:5).
  7. İşletme Konumu | metin (enlem, boylam tek alanda, virgülle) | hayır | bu hesapta dolu (değer yazılmadı) | müşteri yaklaşınca kart kilit ekranında öne çıkar; Apple'da "kart burada geçerli" bildirimi; Samsung'da kart detayında konum. Alt not: haritada koordinat kopyalama tarifi + dış "harita aç" bağlantısı (açılmadı).
  8. E-posta doğrulaması zorunlu | anahtar | — | şu an kapalı | açıkken doğrulanmamış müşteri kartı kullanamaz; doğrulayınca engel kalkar; doğrulama sırasında isteğe bağlı kampanya e-postası izni sorulur.
- Form düğmesi: tek "Kaydet" (tüm alanlar birlikte). Basılmadı; hiçbir alan değiştirilmedi.
- Önizlemeler (canlı): Apple — logo | marka adı | damga ızgarası (eşik kadar, seçili ikonla) | ÜYE | ÖDÜL x/eşik | sembolojiye göre barkod/QR + kısa kart kodu. Samsung — logo | marka adı | damga ızgarası | müşteri adı | beyaz alt bantta kod + kart kodu. Önizlemede 5 "Düzenlemek için tıklayın" bölgesi (Apple logo/marka, Samsung logo, damga alanı, Samsung arka plan görseli, kod) — dosya seçici açabileceği için tıklanmadı. Erişilebilirlik adlarında "yüklenen arka plan görseli önizlemesi" geçiyor → Samsung arka plan (banner) görseli modelde var, formda ayrı alan görülmedi.
- "İşletme QR Kodu" kartı: müşteriler bu kodu okutarak programa kaydolur; masa ya da kasa üstüne basılabilir | büyük QR görseli (içeriği kaydedilmedi) | "QR Kodu İndir" (basılmadı).
- Tablo, filtre, sayfalama, pencere: yok.
- İlişkiler: Kurulum 4. adım (renk, logo, banner — ortak alan olduğu çıkarım); Program Kurgusu eşiği → önizleme kutu sayısı; İşletme Bilgileri (marka adı varsayılanı); Müşteriler (QR ile kayıt; e-posta doğrulama ve kampanya izni müşteri kaydında alan); POS kasası (kod okutma tipi).
- Menü dışı alt sayfa: yok. Eski panelde yok.
- Görülemeyen: Samsung arka plan görseli alanı; doğrulama kuralları (koordinat biçimi, logo boyut sınırı); Kaydet sonrası mevcut kartların anlık güncellenmesi.
- Gizli bilgi: anahtar/şifre görülmedi; işletme QR'ı ve konum koordinatı işletmeye özgü veri — kaydedilmedi.

### 5. Loyalty Ürünleri — `/loyalty/products`
- Menü yolu: Kardo Loyalty › Loyalty Ürünleri. Alt başlık: ürün bazında loyalty indirim toplamları.
- Amaç: loyalty indiriminin ürün bazında kaç adet ve toplam ne kadar uygulandığını gösteren SALT OKUNUR rapor. Adı yanıltıcı: ürün tanımlama ekranı değil; kazanım/ödül ürünleri Program Kurgusu'nda tanımlanıyor.
- Üst düğmeler: yok (Ekle, dışa aktarma, yazdırma yok).
- Filtreler:
  - Tarih aralığı | tarih aralığı seçici (tam genişlik çubuk, takvim simgesi, sağda temizle X) | ön ayarlar: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel | varsayılan son 7 gün | URL'ye yazılmıyor. Ortak seçici ayrıntısı Pencereler 7–8'de.
  - Kategori | tek seçimli, aramalı açılır liste | POS Menü kategori ağacı, iki düzey (ana ve alt seçilebilir) | varsayılan boş (tümü) | URL: `?product_category_id=<kategori kimliği>`.
- Sekme yok. Tablo: Ürün | Kategori | Adet | Toplam İndirim (sağa hizalı, para). Sıralama yok. Satır işlemi / tıklama davranışı görülemedi.
- Toplu işlem, dışa aktarma, arama yok; sayfalama görünmedi (liste boş).
- Boş durum: tablo içinde tek satır, aralıkta loyalty indirimi uygulanmış ürün olmadığını söylüyor; düğme yok.
- Ekle/Düzenle formu ve detay sayfası: yok.
- İlişkiler: veri POS adisyon satırlarından (loyalty indirimi satır/ürün düzeyinde dağıtılıp saklanıyor); kategori filtresi POS Menü'den; Loyalty Adisyonları'nın ürün kırılımı gibi.
- Menü dışı alt sayfa: yok (yalnız kategori süzgeçli görünüm). Eski panelde yok.
- Görülemeyen: dolu tablo (satır tıklama hedefi, sayfalama, toplam satırı).

### 6. Loyalty Adisyonları — `/loyalty/receipts`
- Menü yolu: Kardo Loyalty › Loyalty Adisyonları. Alt başlık: loyalty aktivitesi olan adisyonlar. Palet açıklaması "… ve detayları".
- Amaç: loyalty aktivitesi (kazanım ya da kullanım/indirim) olan POS adisyonlarının salt okunur listesi.
- Üst düğmeler: yok.
- Filtreler: Tarih aralığı (aynı seçici; varsayılan son 7 gün; URL'ye yazılmıyor) | Arama (metin, yer tutucu "Müşteri adı veya telefon"; yazdıkça çalışıyor gibi; URL'ye yazılmıyor).
- Sekme yok. Tablo: Adisyon No | Tarih | Müşteri | Mod | Loyalty İndirimi | İşlemler. Sıralama yok. "Mod" adisyondaki kurguyu gösteriyor (beklenen Damga / Para Puan / Yüzdelik İndirim — doğrulanamadı). "İşlemler" satır işlemi (büyük olasılıkla adisyon detayı) — görülemedi.
- Toplu işlem, dışa aktarma, sayfalama: görünmedi.
- Boş durum: tablo içinde tek satır; düğme yok.
- Ekle/Düzenle formu: yok (adisyon POS'ta oluşur). Detay sayfası görülemedi (beklenen: normal adisyon detayı ya da loyalty özetli görünüm).
- İlişkiler: POS adisyonu müşteri kartına bağlanıp kazanım/kullanım olunca listeye düşer; adisyon no → POS adisyonu, müşteri → Müşteriler, mod → Program Kurgusu, indirim → Loyalty Ürünleri'nde ürün kırılımı; Hareketler bu adisyonlardan doğar.
- Menü dışı alt sayfa: görülemedi. Eski panelde yok.
- Görülemeyen: dolu satır, İşlemler öğeleri, satır tıklama hedefi, Mod değerleri, sayfalama.

### 7. Hareketler — `/loyalty/transactions`
- Menü yolu: Kardo Loyalty › Hareketler. Alt başlık: puan kazanım ve harcama hareketleri.
- Amaç: loyalty bakiyesine etki eden tüm hareketlerin salt okunur defteri.
- Üst düğmeler: yok. Elle hareket ekleme / puan düzeltme düğmesi yok.
- Filtreler:
  - Tarih aralığı | aynı seçici | varsayılan Tüm zamanlar | URL: `date_from`, `date_to` göreli belirteçlerle (son 7 gün = today-6 … today); Tüm zamanlar'da parametre yok.
  - Tür | tek seçimli | Tüm Türler (varsayılan) / Kazanım / Harcama / İade | URL `transaction_type` = earn | spend | refund.
  - Durum | tek seçimli | Tüm Durumlar (varsayılan) / Onaylandı / Beklemede / Reddedildi | URL `status` = confirmed | pending | declined.
  - Arama | metin, "Müşteri adı veya telefon" | URL'ye yazılmıyor.
- Sekme yok. Tablo: Tarih | Müşteri | Tür | Durum | Tutar (sağa hizalı). Sıralama yok. İşlemler sütunu yok.
- Toplu işlem, dışa aktarma, sayfalama: görünmedi.
- Boş durum: "Kayıt bulunamadı." (genel ileti, düğme yok).
- Ekle/Düzenle formu: yok. Detay sayfası: görülemedi.
- İlişkiler: Kazanım POS adisyonlarından; Harcama = ödül/indirim/bakiye kullanımı; İade = iade/iptal edilen adisyonun loyalty etkisini geri alan ters kayıt (çıkarım). Durum alanı onay akışı gösteriyor (Beklemede → Onaylandı | Reddedildi; adisyon kapanışı ya da POS Onay Talepleri ile bağı doğrulanamadı). Müşteri bakiyeleri bu defterin toplamı (çıkarım).
- Menü dışı alt sayfa: yok (yalnız parametreli görünümler). Eski panelde yok.
- Görülemeyen: Tutar birimi (damga / puan / TL, kurguya göre olabilir); "Beklemede"nin neyi beklediği; dolu satır ve detay.

### 8. Müşteriler (Loyalty kartları) — `/loyalty/cards`
- Menü yolu: Kardo Loyalty › Müşteriler. Alt başlık: loyalty kartları ve bakiyeleri. Palet açıklaması: müşteri kartları, bakiye ve durum yönetimi.
- Amaç: programa kayıtlı müşteri kartlarını, bakiyelerini, kampanya izinlerini ve durumlarını listelemek.
- Üst düğmeler:
  - "Excel'e aktar" (indirme simgeli; tek biçim) — tıklanmadı. Altında not: e-posta adresleri yalnız kampanya izni veren müşteriler için dosyaya eklenir.
  - "Müşteri Ekle" yok — panelden elle kart açılmıyor.
- Filtreler (tek satır):
  - Arama | metin, "Ad, telefon, kart kodu veya izinli e-posta" | yazınca "Filtrele" düğmesi beliriyor (düğme/Enter ile uygulanır) | URL `user=<metin>` | e-posta ile arama yalnız izinli e-postada.
  - Tarih aralığı | aynı seçici | varsayılan Tüm zamanlar | URL `date_from`, `date_to` (göreli) | büyük olasılıkla kart oluşturma tarihine göre.
  - E-posta doğrulaması | tek seçimli | "E-posta: tümü" / doğrulanmış / doğrulanmamış | URL `email_verified=<değer>` (değer görülemedi; büyük olasılıkla true/false).
  - Kampanya izni | tek seçimli | "İzin: tümü" / İzin yok / İzin verdi / İzni geri çekti | URL `email_marketing_consent=<değer>` ("İzin verdi" = granted; diğerleri görülmedi).
  - "Filtreleri temizle" (X) — süzgeçleri sıfırlar, sıralamayı korur.
- Sekme yok. Tablo: Müşteri | Telefon | Kart Kodu | E-posta | Kampanya izni | Puan (sıralanır) | İşlem (sıralanır) | Durum (sıralanır) | Kayıt (sıralanır) | İşlemler.
  - Sıralama URL `sort=<alan>`, azalan için başta "-": Puan → earned_point, İşlem → transactions_count, Durum → status, Kayıt → created_at. Varsayılan `-created_at`. Başlık düğmesinin erişilebilirlik etiketi yönü söylüyor.
  - "Puan" alanı earned_point: güncel bakiye mi toplam kazanım mı belirsiz.
  - "Durum" kart durumu (değerler görülemedi); "İşlemler" satır menüsü (görülemedi).
- Sayfalama / toplu işlem: görünmedi (seçim kutusu yok).
- Boş durum: "Kayıt bulunamadı." — düğme yok.
- Ekle/Düzenle formu: yok. Detay sayfası: görülemedi (beklenen: müşteri detayı, hareket geçmişi, puan düzeltme, kartı engelleme).
- İlişkiler: Hareketler ve Loyalty Adisyonları'ndaki müşteri bu kart kaydına bağlı; İşlem = hareket sayısı; Kart Kodu cüzdan kartındaki barkod/QR kodu; e-posta doğrulama + kampanya izni ayrı alanlar; kayıt işletme QR'ı ile (Cüzdan Ayarları). Cari Hesap / Müşteriler (`/customers`) ile bağ görülmedi — ayrı kayıt türü gibi.
- Menü dışı alt sayfa: görülemedi. Eski panelde yok.
- Görülemeyen: satır menüsü, müşteri detayı, durum değerleri, Excel dosyasının sütunları, kademe (tier) bilgisi (sütun yok).

### Abonelik görünümü — Ayarlar › Ek Abonelikler (salt okuma)
- `/settings/subscription/addons?category=loyalty`: "Sadakat (1)" çipinde tek kart "Kardo Loyalty" (sağ üst etiket "Kardo Sadakat"; aylık ücret + KDV dahil tutar). Abonelik öncesindeki ücretsiz kampanya notu ve "Ücretsiz Başla" kalktı; yerine yeşil şerit "✓ Aboneliğiniz aktif" + pasif "Zaten Abonesiniz". Yönet / iptal / plan değiştir yok.
- `/settings/subscription/addons/mine` (Paketlerim; sekme sayacı 1'den 2'ye çıktı): satır "Kardo Loyalty" + "Deneme" rozeti | Başlangıç: bugün | Bitiş: yaklaşık 3 hafta sonra (Ocak başı) | Yenileme anahtarı kapalı (dokunulmadı) | Durum "Aktif". Satır işlemi yok.
- `/settings/subscription` (Abonelik) sayfasında Loyalty geçmiyor (yalnız ana paket ve AI kredisi).
- Sonuç: Loyalty bir ek paket kaydı; deneme bitince yenileme kapalı olduğundan modülün kapanacağı anlaşılıyor (doğrulanmadı).

### Arama paleti (⌘K, üst çubuk "Ara…")
- Bulanık arama; "loyalty" 35, "sadakat" 48 satır döndürüyor (çoğu alakasız). İki sorguda da "Kardo Loyalty" grubu altında 8 sayfa ve açıklamaları (yukarıda her sayfada verildi). "sadakat" sorgusunda Program Kurgusu ilk sırada.
- Palette olmayanlar: `/loyalty/payment-methods` ve eski `/loyalty/promo`.

## Menü dışı yollar ve görünümler

| # | yol | ad / ne | tür | nereden ulaşılır |
|---|---|---|---|---|
| 1 | `/loyalty/payment-methods` | Ödeme yöntemleri (loyalty geçerliliği) | ayar sayfası (ayrı yol) | Program Kurgusu › alt "Ödeme yöntemleri" kartı; palette yok, breadcrumb eksik |
| 2 | `/loyalty/products?product_category_id=<kimlik>` | Loyalty Ürünleri — kategori süzgeçli | görünüm (sorgu parametresi) | Kategori açılır listesi |
| 3 | `/loyalty/transactions?date_from=&date_to=&transaction_type=&status=` | Hareketler — süzgeçli | görünüm (sorgu parametresi) | Tarih, Tür, Durum süzgeçleri |
| 4 | `/loyalty/cards?sort=&date_from=&date_to=&user=&email_verified=&email_marketing_consent=` | Müşteriler — sıralı/süzgeçli | görünüm (sorgu parametresi) | sütun başlığı, arama + Filtrele, süzgeçler |
| 5 | `/settings/subscription/addons?category=loyalty` | Ek Abonelikler — Sadakat kategorisi | görünüm (sorgu parametresi) | Ayarlar › Ek Abonelikler › "Sadakat" çipi |
| 6 | `/settings/subscription/addons/mine` | Paketlerim — Loyalty satırı | liste (mevcut sayfa, yeni satır) | Ayarlar › Ek Abonelikler › Paketlerim sekmesi |

Notlar: Loyalty Ürünleri ve Loyalty Adisyonları'nda tarih ve arama URL'ye yazılmıyor. Kurulum adımları adres değiştirmiyor. Program Kurgusu sekmeleri adres değiştirmiyor. `/loyalty/promo` artık menüde değil; doğrudan gidilmedi.

## Pencereler

1. Kurulum › "Nasıl Kullanılır" sayfa içi turu (8 adım; her adımda Geri | İleri | "Turu kapat" X; son adımda "Bitir"): 1 kurulum adımları (tamamlanana dönme) — 2 kurgu seçimi — 3 Damga ("10 kahveye 1 bedava") — 4 Para Puan (ürün seçimi gerekmez) — 5 Yüzdelik İndirim (anında indirim, dönemlik hak) — 6 Damga eşiği (kendi Kaydet'i yok) — 7 kart önizlemesi (web + Apple + Samsung; renk/logo/banner son adımda) — 8 seçimi kaydet (İleri kaydeder; sonradan farklı kurguya geçmek tüm müşteri puan/bakiyesini sıfırlar). "Turu kapat" ile kapatıldı.
2. Kurulum › "Rehber · 2 dk" açılır kartı (Başlat | Atla) — başlatılmadı.
3. Kurulum › önizleme bilgi ipuçları (3 adet: Web Sitesi, Apple Wallet, Samsung Wallet).
4. Program Kurgusu › ürün/kategori seçici açılır penceresi (arama + Kategoriler/Ürünler grupları).
5. Program Kurgusu › "Sadakat kurgusunu değiştir" penceresi: açıklama (değişiklik müşteri puanlarını sıfırlar), 3 radyo kart (Damga | Para Puan | Yüzdelik İndirim; şu an Damga), "İptal" | "Kurguyu Değiştir" (tehlike rengi; mevcut kurgu seçiliyken pasif) | X. İptal ile kapatıldı.
6. Arama paleti (⌘K) — Kardo Loyalty grubu (8 sayfa, açıklamalı).
7. Tarih aralığı seçici (ön ayar listesi; "En fazla 90 gün" notu; 4 rapor/liste sayfasında ortak: Loyalty Ürünleri, Loyalty Adisyonları, Hareketler, Müşteriler).
8. Tarih seçici "Özel" — iki aylık yan yana takvim (ay/yıl açılır kutuları, önceki/sonraki okları, hafta Pazartesi başlar), "Temizle" | "Uygula".
9. Loyalty Ürünleri › Kategori aramalı açılır listesi.
10. Hareketler › Tür açılır listesi.
11. Hareketler › Durum açılır listesi.
12. Müşteriler › E-posta doğrulaması açılır listesi.
13. Müşteriler › Kampanya izni açılır listesi.

Açılmadan kalanlar (görülemedi; sayıya katılmadı): Kurulumu Sıfırla onayı (varsa), Rehber › Başlat turu, satır İşlemler menüleri, Excel'e aktar, Cüzdan önizlemesindeki "Düzenlemek için tıklayın" bölgeleri.

## Kayıt türleri ve alanları (arayüzden çıkarılan model)

1. Sadakat Programı (işletme başına 1): kurgu (damga | para_puan | yuzdelik_indirim; tek seçim); kurulum tamamlandı bayrağı + bulunulan adım (1–4); mod ayarları — Damga: damga_esigi (tamsayı, en fazla 16; şu an 8 görünüyor); Para Puan: kazanım yüzdesi, minimum tutar; Yüzdelik İndirim: indirim yüzdesi, minimum tutar, üst sınır, kullanım sıklığı (günlük | haftalık | aylık | sınırsız). (Para Puan ve Yüzdelik alanları tanıtım ve tur metninden; görülmedi.)
2. Kazanım ürünü kuralı (Damga): hedef türü (kategori | ürün) + hedef kaydı. Kategori seçilebilmesi alt ürünleri kapsayan kural olduğunu düşündürüyor.
3. Ödül ürünü kuralı (Damga): hedef türü (kategori | ürün) + hedef kaydı.
4. Ödeme yöntemi loyalty geçerliliği: ödeme yöntemi + loyalty_gecerli (bool, varsayılan açık).
5. Cüzdan Kartı Ayarları (işletme başına 1): marka adı (boşsa işletme adı), kart sembolojisi (code128 | qr), tema (7 hazır tema), damga ikonu (6 ikon), Apple logosu, Samsung logosu, Samsung arka plan görseli (önizlemede iz var), işletme konumu (enlem,boylam; isteğe bağlı), e-posta doğrulaması zorunlu (bool, varsayılan kapalı).
6. İşletme kayıt QR'ı: işletmeye özgü katılım bağlantısını kodlayan QR (indirilebilir).
7. Loyalty kartı / müşterisi (`cards`): müşteri adı, telefon, kart kodu (barkod/QR; kısa kod), e-posta, e-posta doğrulandı mı, e-posta pazarlama izni (yok | verdi | geri çekti), kazanılan puan (earned_point), ödül ilerlemesi (x/eşik; kartta görülüyor), işlem sayısı (transactions_count), durum (status), kayıt tarihi (created_at), cüzdana eklenme (web / Apple / Samsung; çıkarım). Görünürde kademe alanı yok.
8. Loyalty hareketi (`transactions`): tarih-saat, müşteri (kart), tür (earn | spend | refund), durum (confirmed | pending | declined), tutar (+/−; birim kurguya göre olabilir), işletme ve adisyon bağı (web kartı geçmiş satırından ve ilişkiden çıkarım; tabloda adisyon sütunu yok).
9. Loyalty adisyonu (`receipts`): ayrı kayıt değil, POS adisyonunun loyalty görünümü — adisyon no, tarih, müşteri, mod, loyalty indirimi.
10. Loyalty ürün özeti (`products`): kayıt değil, toplama raporu — ürün, kategori, adet, toplam indirim; indirimin adisyon satırlarına dağıtıldığını gösterir.
11. Ek paket aboneliği (Ayarlar): paket adı, tür etiketi, dönem/fiyat, deneme bayrağı, başlangıç, bitiş, otomatik yenileme, durum.

## İş kuralları

- Kurgular birbirini dışlar: işletmede aynı anda tek kurgu aktif.
- Kurgu değişikliği tüm müşterilerin birikmiş puan/damga/bakiyesini sıfırlar (tur ve Kurgu Değiştir penceresi ikisi de uyarıyor); Değiştir düğmesi tehlike renginde, mevcut kurgu seçiliyken pasif.
- Damga: her kazanım ürünü satışı 1 damga; eşik N dolunca N+1. ürün (ödül ürünlerinden) ücretsiz; eşik en fazla 16; örnek metin "N alımda 1 ücretsiz".
- Para Puan: harcamanın yüzdesi bakiyeye; ürün seçimi gerekmez; sonra para gibi harcanır.
- Yüzdelik İndirim: birikim yok; kart okutulunca oran kadar indirim; günlük/haftalık/aylık → dönem başına 1 hak, yeni dönemde yenilenir; sınırsız → her adisyonda.
- Ödeme yöntemi kuralı (iki yönlü): loyalty geçerli olmayan yöntemle loyalty kullanılan adisyon ödenemez; o yöntemle ödenmiş adisyona loyalty uygulanamaz. Varsayılan: tüm yöntemler geçerli.
- E-posta doğrulaması zorunluysa doğrulanmamış müşteri kartını kullanamaz; doğrulanınca engel kalkar; doğrulamada isteğe bağlı kampanya izni sorulur.
- Kampanya izni dışa aktarıma ve aramaya uygulanır: Excel'de e-posta yalnız izinli müşteriler için; e-posta ile arama yalnız izinli e-postada.
- Kart sembolojisi okuyucuya göre: lazer/CCD → Code 128 (QR okuyamaz); 2D/kamera → QR.
- Konum isteğe bağlı; Apple'da yakınlık bildirimi, Samsung'da kart detayında konum.
- Kayıt: müşteri işletme QR'ını okutarak katılır; web kartı cüzdana eklemeden kullanılabilir; Apple/Samsung kartları damga/puan değişince anlık güncellenir.
- Panelden elle müşteri kartı açılmıyor, elle hareket girilmiyor: dört rapor/liste sayfası salt okunur; tek eylem Excel'e aktar.
- Hareket türleri yalnız üç: Kazanım, Harcama, İade (süre dolumu, elle düzeltme, hediye türü yok). Hareketin onay durumu var: Beklemede → Onaylandı | Reddedildi.
- Kurulum adımları sırayla açılır (ileri adımlar kilitli), tamamlanana geri dönülebilir; her adım İleri ile kaydedilir (alanların kendi Kaydet'i yok). Program Kurgusu'nda eşiğin kendi "Eşiği kaydet" düğmesi var; Cüzdan Ayarları ve Ödeme yöntemleri tek form "Kaydet".
- Genel Bakış kurulum tamamlanmadan boş durum gösterir.
- Tarih seçici: özel aralık "En fazla 90 gün" (Raporlar modülündeki seçicide not "en çok 92 gün" idi; şema 11.2); "Tüm zamanlar" ön ayarı ayrıca var. Varsayılan: Loyalty Ürünleri ve Loyalty Adisyonları son 7 gün; Hareketler ve Müşteriler Tüm zamanlar.
- Abonelik: Loyalty ek paket; deneme süresi; otomatik yenileme kapalı.

## İlişkiler

Loyalty içi:
- Kurulum (mod + eşik) ↔ Program Kurgusu (aynı kurgu kaydı; Program Kurgusu kalıcı düzenleme ekranı).
- Kurulum 4. adım ↔ Cüzdan Ayarları (renk, logo, banner, büyük olasılıkla sembolojisi; çıkarım).
- Program Kurgusu eşiği → Cüzdan ve Kurulum önizlemelerindeki damga kutusu sayısı.
- Kurulum tamamlandı bayrağı → Genel Bakış içeriği.
- Hareketler → Genel Bakış "son hareketler" (çıkarım); Hareketler toplamı → Müşteriler (Puan, İşlem sayısı).
- Loyalty Adisyonları → Hareketler (kazanım/harcama/iade bu adisyonlardan doğar); Loyalty Adisyonları indirimi → Loyalty Ürünleri (ürün kırılımı).
- Program Kurgusu modu → Loyalty Adisyonları "Mod" sütunu.
- Cüzdan Ayarları İşletme QR'ı → Müşteriler (kayıt); e-posta doğrulama ayarı → müşteri kartı kullanabilirliği.
- Program Kurgusu › Ödeme yöntemleri → loyalty uygulanabilir adisyonlar.

Dışarıyla:
- POS/adisyon: kart okutma (barkod/QR), damga/puan kazanımı, indirim/ödül uygulama, ödeme yöntemi kontrolü; adisyon satırlarına dağıtılmış loyalty indirimi; iade/iptal → İade hareketi (çıkarım).
- Ürün (POS Menü): kategori ağacı + ürünler → Kazanım/Ödül seçicisi (deneme kayıtları dahil canlı) ve Loyalty Ürünleri kategori süzgeci.
- Ödeme yöntemi (POS Ayarları): liste kaynağı → `/loyalty/payment-methods`.
- Müşteri: loyalty kartı ayrı kayıt türü; Cari Hesap / Müşteriler (`/customers`) ile bağ görülmedi.
- Rapor: Loyalty'nin kendi raporları (Ürünler, Adisyonlar, Hareketler) modül içinde; Raporlar modülündeki indirim raporlarıyla bağ görülmedi (sorulacak değil, doğrulanamadı).
- Abonelik: Ayarlar › Ek Abonelikler "Kardo Loyalty" ek paketi modülü açıyor (öncesi `/loyalty/promo` tanıtımı, sonrası 8 sayfalık grup); Abonelik sayfasında Loyalty geçmiyor.
- İşletme Bilgileri: işletme adı → marka adı varsayılanı.

## Sayılar (parçalardan sayıldı)

| ölçü | sayı | nasıl |
|---|---|---|
| Menü sayfası | 8 | sol menüdeki Kardo Loyalty alt bağlantıları (abonelik öncesi 1 tanıtım bağlantısıydı) |
| Menü dışı yol / görünüm | 6 | yukarıdaki tablo: 1 ayrı yollu sayfa (`/loyalty/payment-methods`), 4 sorgu parametreli görünüm, 1 mevcut sayfada yeni satır (Paketlerim) |
| Pencere | 13 kalem | yukarıdaki liste; önizleme ipuçları ayrı sayılırsa 15; tarih seçicisi sayfa başına sayılırsa yaklaşık 19 |
| Kayıt türü | 11 madde | 8'i gerçek kayıt (program, kazanım kuralı, ödül kuralı, ödeme geçerliliği, cüzdan ayarı, kart/müşteri, hareket, ek paket aboneliği), 1 QR, 2 görünüm (adisyon görünümü, ürün özeti) |
| Arama paleti Loyalty sayfası | 8 | ⌘K "Kardo Loyalty" grubu |

## Görülemeyenler

| ne | neden |
|---|---|
| (GÖRÜLDÜ, bkz. 12-loyalty-c-sihirbaz.md) Kurulum 2., 3., 4. adım formları | kilitli; yalnız "İleri" ile açılıyor ve İleri kaydediyor — basılmadı |
| (GÖRÜLDÜ, bkz. 12-loyalty-c-sihirbaz.md) Para Puan ve Yüzdelik İndirim ayar alanları (Kurulum ve Program Kurgusu) | mod kartına tıklamak seçimi değiştiriyor — tıklanmadı |
| Kurulumu Sıfırla onayı; Rehber › Başlat turu | yıkıcı işlem / başlatılmadı |
| Dolu Genel Bakış (KPI, grafik, son hareketler) | kurulum tamamlanmadı |
| Kazanım/Ödül listelerinin dolu satırı; kategori eklenince alt ürün gösterimi | ürün eklenmedi |
| Kurguyu Değiştir sonrası akış | düğmeye basılmadı (mevcut kurgu seçiliyken pasif) |
| Cüzdan önizlemesindeki "Düzenlemek için tıklayın" bölgeleri; Samsung arka plan görseli alanı | dosya seçici açabileceği için tıklanmadı; formda alan yok |
| Tüm Kaydet sonrası davranışlar, doğrulama hataları | hiçbir Kaydet'e basılmadı |
| Dört rapor/liste sayfasının dolu hâli: satır İşlemler menüleri, adisyon/hareket/müşteri detayı, Mod ve Durum değerleri, sayfalama | hesapta loyalty müşterisi ve loyalty'li adisyon yok |
| Excel'e aktar dosyasının sütunları | tıklanmadı (indirme yapılmadı) |
| Müşteri Ekle formu, puan ekle/çıkar pencereleri | bu sayfalarda düğme yok (detayda olabilir) |
| Deneme kaydı | açılmadı: Loyalty Ürünleri'nde ekleme formu yok; Program Kurgusu'na ürün eklemek kayıt sayılacağı için yapılmadı |
| Loyalty'nin POS satış ekranındaki görünümü | satış ekranı ayrı giriş istiyor (dizin Görülemeyenler 1) |

## Sorulacaklar

1. (GÖRÜLDÜ, bkz. 12-loyalty-c-sihirbaz.md) Kurulumu bitirmek için sihirbazda "İleri"ye basılsın mı? (1. adımda Damga kurgusu kaydedilir; müşteri olmadığı için sıfırlama etkisi yok gibi, ama program yayına girmiş gibi davranabilir. Basılırsa 2–4. adımlar kayda geçirilebilir.)
2. (GÖRÜLDÜ, bkz. 12-loyalty-c-sihirbaz.md) Para Puan / Yüzdelik İndirim alanlarını görmek için mod kartlarına tıklansın mı? (Seçimin yalnız İleri ile kaydedildiği doğrulanmadı.)
3. Program Kurgusu'nda deneme ürünü ("DENEME - SİL" önekli) kazanım ve ödül ürünü olarak eklenip satır yapısı görülsün mü?
4. Loyalty denemesi Ocak başında bitiyor ve otomatik yenileme kapalı — bilinçli mi?
5. Samsung kartı için arka plan görseli nerede ayarlanıyor (Kurulum 4. adımda mı)?
6. (GÖRÜLDÜ, bkz. 12-loyalty-c-sihirbaz.md) Kart sembolojisi (barkod/QR) sihirbazda da seçiliyor mu? Palet Kurulum'u "barkod formatı" ile tanımlıyor; görülen tek yer Cüzdan Ayarları. (Aşağıdaki çelişki 2 ile ilgili.)
7. Müşteri kartı yalnız işletme QR'ı / web kartı ile mi açılıyor, kasada (POS) da açılabiliyor mu? Panelden elle puan düzeltme var mı (müşteri detayında olabilir)?
8. Hareket durumu "Beklemede" neyi bekliyor; "Reddedildi" ne zaman oluyor?
9. Müşteriler "Puan" (earned_point) güncel bakiye mi toplam kazanım mı; Damga ve Para Puan modunda ne gösteriyor? Hareketler "Tutar" birimi ne?
10. Kademe (tier) bilgisi nerede? Tanıtım sayfası kademelerden söz ediyordu (dizin Görülemeyenler 2); açık modülde hiçbir yerde görülmedi.
11. Listelerin dolu hâli için deneme loyalty müşterisi (işletme QR'ı ile) + deneme satış yapılsın mı? (Dizin Sorulacaklar 9 ile birlikte düşünülmeli.)

Cevaplanıp listeden düşenler (B'nin sorusu, A'nın sayfasında cevap):
- "Loyalty ürünü (ödül ürünü, puan fiyatı) nerede tanımlanıyor?" → Program Kurgusu › Kazanım Ürünleri / Ödül Ürünleri sekmeleri (ve Kurulum 2–3. adım). "Puan fiyatı" diye bir alan görülmedi; Para Puan ürün seçmiyor.
- "Müşteri kartı nasıl oluşturuluyor?" → kısmen: müşteri işletme QR'ını okutarak kendisi kaydolur (Cüzdan Ayarları › İşletme QR Kodu). Kalan kısmı 7. soruda.

Çelişkiler:
1. Çelişki — Loyalty Ürünleri'nin niteliği: A (çıkarım) "Program Kurgusu listelerinin ürün bazlı görünümü büyük olasılıkla" diyor; B (sayfayı gözledi) salt okunur indirim raporu, ürün tanımlama yok diyor. B'nin gözlemi esas alındı.
2. Çelişki (küçük) — kod biçiminin yeri: B, Müşteriler "Kart Kodu"nu "Kurulum'daki kod biçimi"ne bağlıyor; A'nın gördüğü Kurulum 1. adımında kod biçimi yok, seçim Cüzdan Ayarları › Kart Sembolojisi'nde. Palet açıklaması Kurulum'da da olabileceğini düşündürüyor (soru 6).
