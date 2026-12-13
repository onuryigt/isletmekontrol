DURUM: tamam

# 09 — Üst düzey, Kardo Loyalty, Kardo AI, Ayarlar (ajan: ust-duzey-loyalty)

Okuma: 13 Aralık 2026 (TR). Yalnızca yapı; gerçek veri yok.

## 1. Kardo Loyalty

### Kardo Loyalty (tanıtım / satış sayfası) — /loyalty/promo
- Menü yolu: Sol menü üst düzey "Kardo Loyalty" (yanında "YENİ" rozeti). Alt menüsü yok, açılır grup değil. Breadcrumb: Gösterge Paneli › Kardo Loyalty.
- Durum: Modül bu hesapta AÇIK DEĞİL. Sayfa yalnızca tanıtım (promo) sayfası; gerçek program ayarı, müşteri listesi, kart, kampanya, rapor ekranı yok. Tüm "başla/abone ol" düğmeleri aynı pencereyi (abonelik/başvuru penceresi) açıyor; o pencere açılmadı (bkz. Sorulacak).
- Amaç: Damga / para puan / yüzdelik indirim tabanlı dijital sadakat kartı modülünü tanıtmak ve aboneliğe yönlendirmek.
- Üst düğmeler / işlemler:
  - "Hemen Başla" (düğme) — abonelik/başvuru penceresini açan durum değişkenini tetikliyor (aşağıdaki "Abone Ol" ile aynı işlev). BASILMADI.
  - "Nasıl çalışır?" (sayfa içi çapa bağlantısı, "nasıl çalışır" bölümüne kaydırır).
  - Sayfa sonunda "Kardo Loyalty'ye Abone Ol" (düğme, aynı pencere). BASILMADI.
- Bölümler (yukarıdan aşağı):
  1. Kahraman (hero) alanı: "KARDO LOYALTY" etiketi, başlık (müşteriyi sadık müşteriye dönüştürme), açıklama (damga, para puan, yüzdelik indirim; müşterinin telefonundaki dijital kart). Sağda örnek sadakat kartı görseli: işletme adı yeri, "SADAKAT KARTI" etiketi, 10 damga kutucuğu (7 dolu), "ÜYE" (örnek müşteri adı), "ÖDÜL 7/10", barkod + kart kodu. Altında iki önizleme düğmesi: "Apple Wallet" / "Samsung Wallet" (kartın hangi cüzdanda görüneceğini değiştiren önizleme anahtarı, sayfa göstergesi noktaları).
  2. Üç istatistik kartı (pazarlama iddiası; değerler animasyonla değişiyor): "Tekrar ziyaret" (yüzde artış), "Ortalama sepet" (yüzde artış), "Kurulum" (dakika; kurulum sihirbazı ile dakikalar içinde yayın).
  3. "Sadakat kurgusunu keşfedin": 3 sekmeli kurgu seçici (role=tab):
     - Damga — "Topla, doldur, ödülü kap."
     - Para Puan — "Harca, para puan biriktir."
     - Yüzdelik İndirim — "Okut, indirimi hemen al."
     Her sekmede: "Nasıl kullanılır?" 3 adım + telefon önizlemesi ("Sadakat Kartım" ekranı: Wallet'a Ekle düğmesi, toplam damga/bakiye/indirim, "Kasiyere gösterin" + kod, "İşlem Geçmişi" listesi) + "Panelde kurulum (özet)" adımları:
     - Damga: adımlar — her alışverişte karta 1 damga; kart dolar (ör. 7/10); damga tamamlanınca ödül otomatik kazanılır. Geçmiş satır tipleri: "Damga Kazanıldı (+1)", "Ödül Kullanıldı (−eşik)". Panel kurulumu 4 adım: (1) Mod Seçimi (damga), (2) Damga Kazandıran Ürünler — ürün/kategori ekleme, her satış 1 damga, (3) Ödül & Eşik — ödül ürünleri ve kaç damgada ödül, (4) Kart Görünümü — renk, logo, marka adı.
     - Para Puan: adımlar — harcamanın belirlenen yüzdesi bakiyeye eklenir; bakiye kartta görünür; sonraki alışverişte nakit gibi kullanılır. Geçmiş satır tipleri: "Para Puan Kazanıldı", "Para Puan Kullanıldı" (TL). Panel kurulumu 3 adım: (1) Mod Seçimi, (2) Ayarlar — kazandırma yüzdesi + minimum tutar, (3) Kart Görünümü.
     - Yüzdelik İndirim: adımlar — müşteri ödeme öncesi kartı kasiyere okutur; indirim kasada otomatik uygulanır (örn. %10); kullanım sıklığı seçilebilir (günde / haftada / ayda bir kez — dönem başında hak yenilenir — veya sınırsız, her alışverişte). Geçmiş satır tipleri: "İndirim Kazanıldı", "İndirim Kullanıldı". Panel kurulumu 3 adım: (1) Mod Seçimi, (2) Ayarlar — minimum tutar, indirim yüzdesi, üst sınır (tavan), (3) Kart Görünümü.
  4. "Kart cepte, marka önde": 3 yüzey düğmesi (tıklanınca sağdaki telefon önizlemesi değişir): Apple Wallet (iPhone, tek dokunuşla ekleme), Samsung Wallet (Android), Web Kartı (uygulamasız, tarayıcıdan). Telefon önizlemesi "Cüzdan" ekranında kart.
  5. "Kart kodu: ister barkod, ister QR": kasada müşteriyi tanıyan kod biçimi işletmece seçilir — Barkod (Code 128; lazer/CCD el okuyucu için) veya QR Kod (2D/kamera okuyucu, ekrandan kolay okuma). (Tanıtımda bilgi kartı; seçim alanı ayar ekranında olacağı anlaşılıyor.)
  6. "Müşteri kademe sistemi": harcamaya göre kademe atlama; örnek kademeler Başlangıç / Gümüş / Altın; her kademeye daha avantajlı oran. Not: kademe sistemi varsayılan KAPALI; kapalıyken rozet görünmez; açılınca kademeler ve oranları işletme tanımlar.
  7. "Nasıl çalışır?" (çapa hedefi) — 3 adım: (1) Müşteri kaydolur — kasada QR kod ya da telefon numarasıyla kart oluşturulur; (2) Alışverişte kazanır — kurguya göre puan/damga/bakiye; (3) Ödülünü kullanır — sonraki ziyarette.
  8. "Neden Kardo Loyalty?" maddeleri: POS ile tam entegre (ayrı cihaz yok); kurulum sihirbazı; Apple & Samsung Wallet + web kart; müşteri, işlem ve kazanç raporları tek panelde; şube/franchise için paylaşımlı sadakat programı; tamamen dijital (fiziksel kart yok).
  9. Kapanış çağrısı: "Sadakat programınızı bugün başlatın" + "Kardo Loyalty'ye Abone Ol".
- Filtreler / tablo / toplu işlem / dışa aktarma: yok (tanıtım sayfası).
- Pencereler: (a) "Hemen Başla"/"Abone Ol" penceresi — açılmadı, içeriği bilinmiyor. (b) Sayfada kendiliğinden açılan "Kardo Asistan" yardım açılır penceresi (sağ altta, maskot görselli; başlık "<asistan adı> · Kardo Asistan", "Size nasıl yardımcı olabilirim?"): Tüm rehberler | Paneli tanı (1 dk) | İlk adımlar (n/5 tamamlandı, ilerleme çubuğu) | Destek talebi oluştur (vurgulu) | WhatsApp'tan yazın | Destek taleplerim | Şimdi değil | kapat (X). Kapat ile kapatıldı. (Ayrıntı Anasayfa bölümünde.)
- Promosyondan çıkarılan (modül açılınca beklenen) ayar yapısı — ürün ekibi için:
  - Mod: Damga | Para Puan | Yüzdelik İndirim (tek seçim).
  - Damga: damga kazandıran ürünler/kategoriler listesi; ödül ürünleri; eşik (kaç damga).
  - Para Puan: kazanım yüzdesi; minimum harcama tutarı.
  - Yüzdelik İndirim: minimum tutar; indirim yüzdesi; üst sınır; kullanım sıklığı (günlük/haftalık/aylık/sınırsız).
  - Kart görünümü: renk, logo, marka adı; kod biçimi (Code128 barkod / QR).
  - Kademe sistemi: aç/kapa; kademe adları ve oranları.
  - Kanallar: Apple Wallet, Samsung Wallet, web kart; kayıt kasada QR veya telefon numarasıyla.
  - Raporlar: müşteri, işlem, kazanç. Şube/franchise paylaşımlı program.
- İlişkiler / geçişler: POS kasası (kart okutma, otomatik indirim/damga), menü ürün/kategorileri (damga kazandıran ürünler), Cari Hesap / Müşteriler (müşteri kaydı — doğrulanamadı), franchise/şube yapısı.
- Panelde başka sadakat izi: sol menüde başka Loyalty girişi yok; arama kutusu sonuçları aşağıda "Arama kutusu" bölümünde.
- Menü dışı alt sayfalar: görülmedi (modül kapalı).
- Eski panele göre fark: eski panelde yok (menü haritasına göre yeni).
- Görülemeyen / sorulacak: "Hemen Başla" / "Kardo Loyalty'ye Abone Ol" penceresi — tıklama otomatik güvenlik denetimince engellendi; içerik (fiyat, plan, başvuru formu mu doğrudan satın alma mı) görülemedi. Gerçek kurulum sihirbazı ve program ayar ekranları modül açılmadan görülemez.

## 2. Kardo AI

### Kardo Asistan (tanıtım + kullanım bilgisi sayfası) — /kardo-ai/asistan
- Menü yolu: Sol menü › Kardo AI (YENİ rozetli açılır grup) › Kardo Asistan. Breadcrumb: Gösterge Paneli › Kardo AI › Kardo Asistan.
- Amaç: Panel içi yapay zekâ asistanını tanıtmak, kredi kullanımını anlatmak ve asistanı açtırmak. Asistanın kendisi ayrı bir sayfa değil; üst çubuktaki "Kardo Asistan" düğmesiyle her sayfada sağdan açılan yan panel (çekmece).
- Durum: Asistan bu hesapta etkin (aboneliğe dahil; kredi bakiyesi gösteriliyor).
- Sayfa bölümleri:
  1. Hero: "KARDO ASİSTAN" etiketi, başlık (panelden çıkmadan verilere sorma), açıklama (tahmin değil gerçek veriden cevap). Düğmeler: "Kardo Asistan'ı aç" (yan paneli açar), "Nasıl başlarım?" (sayfa içi çapa). Sağda örnek sohbet görseli (soru balonu + grafikli cevap, "Örnek" etiketi).
  2. Ürün kartı "Kardo Asistan" — alt başlık "Panelde · Aboneliğinize dahil"; açıklama (üst çubuktan her sayfada açılır; rapor sorma, grafikle cevap, faturadan taslak; her soru AI kredisi harcar). Rozet: "AI kredisi: <bakiye> · yaklaşık <n> soru". Düğmeler: "Asistanı aç" (yan panel), "AI kredileri" (bağlantı → /settings/subscription/ai-credits).
     - Alt satır "Kendi AI anahtarınız": "Kendi AI Anahtarım" eklentisi ile OpenAI / Anthropic / Google / xAI anahtarıyla çalışma; model ücreti sağlayıcıdan, platform ücreti krediden. Düğme "Eklentiyi seç" (pencere açan durum tetikleyici; eklenti satın alma/seçim penceresi olduğu düşünülerek AÇILMADI → Sorulacak).
  3. "Neler sorabilirsiniz?" — not: cevaplar paket, rol ve izinlere göre. 8 sekmeli kategori seçici (role=tab); her sekmede kısa kapsam cümlesi + örnek soru/cevap + sahte panel önizlemesi (örnek işletme, menü, "Genel bakış" Bugün/Dün/Son 7 gün, Ciro / Adisyon sayısı / Adisyon ortalaması, Saatlik satış) + örnek sohbet kutusu ("Günaydın", soru alanı, "Model" seçici):
     - Satış ve ciro — günlük/haftalık/aylık ciro, saatlik satış, önceki dönem karşılaştırması.
     - Ürün ve stok — en çok/az satanlar, kategori payları, personel bazlı satış, stok durumu, zayi.
     - Ödemeler ve indirimler — ödeme yöntemi dağılımı, indirim, ikram, zayi tutarları.
     - Vardiya ve çalışma saatleri — planlanan/gerçekleşen saat, fazla mesai, geç kalma, devamsızlık, izin.
     - Şubeler — merkez hesabıyla şube sorgulama ve karşılaştırma.
     - Gelir ve gider — gelir-gider özeti, kasa giderleri, diğer ödemeler.
     - Masa ve kuver — masa özetleri ve geçmişi, kuver gelirleri.
     - Mobil uygulama — uygulama kullanıcıları, paket abonelikleri, mobil ödemeler, ürün raporları.
  4. Özellik kutuları: "Panelde Kardo Asistan" (aboneliğe dahil; erişimi olan herkes abonelik kredisiyle kullanır) | "Faturadan taslak" (fatura belgesi eklenir; tedarikçi, satırlar, tutarlar okunur; taslak kartı → "Faturayı oluştur" formu doldurur, kullanıcı kontrol edip kaydeder; Pro paket + muhasebe yetkisi gerekir; örnek taslak kartı: tedarikçi, satır sayısı, kalemler × miktar, toplam, "Faturayı oluştur" düğmesi) | "Cevaplar grafikle" (çubuk/çizgi grafik) | "Sesle sorun" (Chrome ve Edge) | "Rolüne göre cevap" (personel yalnızca rolünün izin verdiği raporları görür; asistan kayıt oluşturmaz) | "Model seçimi" (sohbet başına model + düşünme derinliği) | "Sohbet geçmişi" (dönme, arama, yeniden adlandırma; işletme sahibi tüm sohbetleri görür).
  5. "AI kredisi" bilgi bloğu: Bakiye (AI kredisi) | Ne harcar? (her soru ve her fatura okuma; tutar soru uzunluğu ve modele göre) | Nereden gelir? (abonelikle her ay sabit kredi kotası; ek kredi süresiz) | Ek kredi paketleri (3 tek seferlik paket, Euro fiyatlı) + "Ek kredi al" bağlantısı → /settings/subscription/addons | Bitince (yeni soru/fatura okuma yok, eski sohbetler açık) | Nerede görülür? (asistan panelinin üstünde; ayrıntı Abonelik › AI kredileri, işletme sahibi) | Kendi AI anahtarınız (platform ücreti krediden düşer; kredi bitince kendi anahtarla da durur).
  6. "Sık sorulan sorular" (akordeon, 7 soru): ChatGPT/Claude bağlantısı ile farkı (o bağlantı Kardo API paketi ister, API kontörü harcar, izinle kayıt hazırlayabilir); ayrı paket gerekir mi; personel kullanabilir mi; kredi biterse; kendi anahtar bağlanınca kredi gerekir mi; veriler YZ sağlayıcısına gider mi (sohbet modelinin sağlayıcısına — Anthropic, OpenAI, xAI veya Google; bağlantıda OpenAI/Anthropic); asistan veri değiştirebilir mi (Asistan kayıt oluşturmaz; ChatGPT/Claude bağlantısında yazma izinleri başta kapalı, açılırsa sohbette onay ister; fatura taslakları ve vardiyalar panelde ayrıca onay bekler).
  7. Kapanış: "Verilerinizle konuşmaya başlayın" + "Kardo Asistan'ı aç".
- Bağlantılar: /settings/subscription/ai-credits (AI kredileri), /settings/subscription/addons (Ek kredi al) — ikisi de menüde yok (bkz. Menü dışı sayfalar, Ayarlar bölümü).

#### Pencere: Kardo Asistan yan paneli (üst çubuk "Kardo Asistan" düğmesi veya sayfadaki "aç" düğmeleri)
- Başlık satırı: "Kardo Asistan" + kredi bakiyesi rozeti (ipucu "AI kredisi bakiyesi") + "Yeni konuşma" + "Geçmiş" + "Kardo Asistan'ı kapat" simgeleri.
- Boş sohbet görünümü: logo, kullanıcı adına göre selamlama (günün saatine göre), açıklama (soru sorun ya da fatura yükleyip taslak oluşturun).
- Giriş kutusu (çok satırlı metin; yer tutucu: satışlar, giderler veya bir fatura hakkında sorun). Alt satır: "+" = "Belge ekle ve daha fazlası" (tıklanınca menü görünmedi; doğrudan gizli dosya seçicisini tetikliyor gibi — dosya seçilmedi, Escape ile kapatıldı) | "Model ve düşünme derinliği" açılır kutusu | "Sesle yaz" (mikrofon) | "Mikrofonlar" (mikrofon seçimi açılır oku). (YAZI YAZILMADI, GÖNDERİLMEDİ.)
- Model açılır kutusu: "Model ara..." arama alanı; "Otomatik" (seçili; o an hangi modelin kullanıldığını gösterir); sağlayıcı başlıklarıyla gruplu liste — Claude (Anthropic): 5 model; OpenAI: 3 model; her satırda isteğe bağlı "Önerilen" etiketi ve kredi çarpanı (×0,05 … ×5). Görünen listede yalnız Anthropic ve OpenAI grupları vardı. Altta "Düşünme derinliği" kaydırıcısı (Daha hızlı ↔ Daha derin; varsayılan "Orta").
- Önerilen soru düğmeleri (4 adet; tıklanınca soru GÖNDERİLİR — basılmadı) + "Daha fazla soru (n)" → arama kutulu soru listesi penceresi ("Soru ara — ciro, şube, personel, stok..."; seçilen soru doğrudan gönderilir). Kategoriler: Satış ve ürünler (5) | Gelir ve gider (5) | Personel (3) | Operasyon (4: sapma uyarısı, kritik stok, zayi, adisyondan iptal edilen ürünler).
- Alt not: fatura belgesi ekleyerek taslak oluşturma.
- "Geçmiş" görünümü: başlık "Geçmiş"; bilgi notu (işletme sahibi tüm personelin konuşmalarını görür; kredi takibi için); "Konuşma ara..." arama; filtre/sıralama açılır menüsü — Filtre: Tümü | Okunmamış; Sırala: Okunmamışlar önce | En yeni | En eski. Boş durum: "Henüz konuşma yok."
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: "Eklentiyi seç" penceresi (Kendi AI Anahtarım eklentisi) açılmadı; dolu sohbet görünümü, sohbet yeniden adlandırma, fatura taslak kartının gerçek akışı yazı gönderilmeden görülemez.

### Yapay Zekâ Bağlantısı (ChatGPT / Claude MCP bağlantısı tanıtımı) — /kardo-ai/mcp
- Menü yolu: Kardo AI › Yapay Zekâ Bağlantısı. Breadcrumb: Gösterge Paneli › Kardo AI › Yapay Zekâ Bağlantısı.
- Durum: Bu hesapta AÇIK DEĞİL — "Kardo API paketi gerekir (Signature paketinde dahildir)" notu ve "Paketi seç" düğmesi görünüyor; kurulum ekranı, anahtar/adres, bağlantı listesi görünmüyor (paket aktif olunca kurulum ekranı açıldığı yazıyor). Sayfada hiçbir anahtar/token görülmedi.
- Amaç: Kardo verisini kullanıcının kendi ChatGPT veya Claude hesabına (MCP bağlantısı) bağlamayı tanıtmak ve API paketine yönlendirmek.
- Üst düğmeler: "Kardo API paketini seç" (hero ve sayfa sonu; BASILMADI), "Nasıl başlarım?" (çapa), ürün kartında "Paketi seç" (BASILMADI). "Uyumlu asistanlar" rozetleri: ChatGPT, Claude.
- Bölümler:
  1. Hero ("CHATGPT VE CLAUDE" etiketi) + örnek sohbet görseli ("Kardo bağlı" rozeti, cevap altında kaynak satırı: Kardo · ilgili modül).
  2. Ürün kartı "ChatGPT ve Claude" — "Kardo API paketiyle"; izinle fatura taslağı, cari kart, tahsilat ve vardiya kaydı hazırlatma; paket gereksinimi notu; "Paketi seç".
  3. "Neler sorabilirsiniz?" — 6 sekme: Satış ve ciro | Ürün ve stok | Ödemeler ve indirimler | Vardiya ve çalışma saatleri | Şubeler | Faturalar ve cari hesaplar (Asistan sayfasındakinden farklı olarak Gelir-gider, Masa-kuver, Mobil uygulama yok; Faturalar ve cari hesaplar var). Her sekmede örnek soru/cevap + sahte panel önizlemesi.
  4. "ChatGPT ve Claude kayıt da hazırlar" (yazma izinleri başta kapalı; kaydetmeden önce önizleme + onay): 4 yetenek kutusu — Fatura taslağı oluşturur (sohbete eklenen görsel/yazıdan; panelde onaylanır) | Cari kart açar ve günceller (tedarikçi/müşteri, vergi bilgileriyle) | Tahsilat kaydeder (veresiye hesabı olan müşteri; nakit, kart, EFT, diğer) | Vardiya planlar (onaysız vardiya ekler; planlama kurallarına göre uyarı/engel; onaylanınca raporlara girer).
  5. "Kayıtlar nasıl işlenir?" — 3 aşama: Önizleme (Kardo asistana önizleme sunar) → Sohbet onayı → Panel onayı (fatura taslağı ve vardiya panelde ayrıca onay bekler; tahsilat, cari kart ve stok eşleştirmeleri ek panel onayı olmadan işlenir).
  6. "ChatGPT veya Claude'u 3 adımda bağlayın": (1) Paketinizi kontrol edin (API paketi veya Signature ana paket; paket aktifse kurulum ekranı açılır) (2) Asistanınıza Kardo'yu ekleyin (kurulum ekranındaki bağlantı adresini ChatGPT/Claude'a ekleme) (3) İzinleri onaylayın ve sorun (Kardo hesabıyla giriş, işletme seçimi, izinleri tek tek işaretleme — OAuth benzeri akış).
  7. "Bağlantıda kontrol her zaman sizde": erişimi veri bazında seçme | yazma izni varsayılan kapalı | personel, rolünde "Kardo AI" yetkisi açılınca kendi hesabıyla bağlanır; rol izni azalınca erişim kısılır/iptal | "Bağlantılar ve son kayıtlar": Ayarlar › AI - MCP ekranında asistanın son kayıt işlemleri ve bağlantı kaldırma.
  8. "API kontörü" bilgi bloğu (AI kredisinden ayrı bakiye): Bakiye | Ne harcar? (her veri isteği 1 kontör; hesap durumu isteği ücretsiz) | Nereden gelir? (API paketiyle aylık kontör; ek kontör paketi) | Bitince (veri alınamaz, bağlantı kalır) | Nerede görülür? (Ayarlar › AI - MCP ve Ayarlar › API › Kullanım; işletme sahibi) | Pakette ayrıca: Kardo API (kendi yazılımını API anahtarıyla bağlama).
  9. SSS (7 soru, akordeon): Asistan ile farkı | veriler YZ şirketine gider mi | asistan veri değiştirebilir mi | ChatGPT/Claude hesabı gerekir mi | personel bağlanabilir mi | tüm veriler her pakette açık mı | bağlantı nasıl kaldırılır.
  10. Kapanış çağrısı + "Kardo API paketini seç".
- Tablo/filtre/form: yok.
- İlişkiler: Ayarlar › AI - MCP ve Ayarlar › API › Kullanım ekranları (aşağıda Ayarlar bölümünde aranacak), Personel Rolleri (Kardo AI yetkisi), Faturalar, Cari, Vardiya modülleri.
- Görülemeyen / sorulacak: kurulum ekranı (bağlantı adresi, izin listesi, bağlı uygulamalar) — paket aktif değil; "Paketi seç" penceresi açılmadı (satın alma).

## 3. Ayarlar

### Ayarlar çerçevesi — /settings
- Menü yolu: Sol menü en altta "Ayarlar". /settings doğrudan /settings/restaurant-info'ya yönlenir.
- Breadcrumb: Gösterge Paneli › Ayarlar › <alt sayfa> (alt sayfa adı breadcrumb'da bazen farklı: İşletme Bilgileri sayfası "Restoran Bilgileri", İşletme Ayarları "Restoran Ayarları" olarak görünür).
- Üstte yatay sekme şeridi (bağlantılar, her biri ayrı yol):
  İşletme Bilgileri (/settings/restaurant-info) | İşletme Ayarları (/settings/restaurant-settings) | POS Onayları (/settings/pos-approvals) | Personel Rolleri (/settings/staff-roles — menüde Personel Yönetimi altında da var, Personel ajanının kapsamı) | Abonelik (/settings/subscription) | Ek Abonelikler (/settings/subscription/addons) | Kayıtlı Kartlar (/settings/subscription/saved-cards) | AI Kredisi (/settings/subscription/ai-credits) | AI - MCP (/settings/ai-mcp) | API (/settings/api).
- Bu şeritteki POS Onayları, Abonelik, Ek Abonelikler, Kayıtlı Kartlar, AI Kredisi, AI - MCP, API sol menüde YOK (menü dışı; yalnız Ayarlar sekmeleriyle ulaşılıyor).
- Kaydetme davranışı (genel): İşletme Bilgileri ve İşletme Ayarları sayfalarında görünür bir "Kaydet" düğmesi yok; alanlar büyük olasılıkla değişiklikte/odak kaybında otomatik kaydediliyor (doğrulanmadı — hiçbir alan değiştirilmedi). Ürün ekibi için not: anahtarlar anında kayıt modeli.

### İşletme Bilgileri — /settings/restaurant-info
- Amaç: Lokasyon, fatura, vergi ve destek ekibinin (admin) erişim onayı.
- Bölümler ve alanlar:
  - Logo kartı: açıklama (uygulama ve panellerde görünen logo, en çok 2 MB) | önizleme kutusu (logo yoksa baş harf) | "Görsel Seç" (dosya yükleme; basılmadı).
  - Genel & Konum: İşletme Adı (metin) | Çalışma Saatleri: Mesai Başlangıç Saati (saat seçici) – Mesai Bitiş Saati (saat seçici) (gün dönümü/mesai aralığı; gece yarısını aşabilir) | Adres (metin) | Ülke (açılır, aramalı) | Şehir (açılır, ülkeye bağlı) | İlçe (açılır, şehre bağlı).
  - Fatura Bilgileri (katlanabilir): Fatura Tipi (açılır: Kurumsal | Bireysel) | Şirket Tipi (açılır: Seçilmedi | Şahıs Şirketi | Limited Şirketi | Anonim Şirket | Adi Ortaklık | Kooperatif) | Şirket Ünvanı (metin).
  - Vergi Bilgileri (katlanabilir): Vergi Dairesi (metin) | Vergi Numarası (metin) | Vergi Levhası (dosya; "Dosya Seç").
  - Admin Erişimi (katlanabilir): bilgi kutusu (müşteri temsilcileri yalnız destek için girer; ciro/rapor ekranlarına her erişim güvenlik kaydına yazılır) | "Admin erişimine onay ver" anahtarı (switch). DOKUNULMADI.
- Zorunlu alan işareti görünmüyor. Doğrulama kuralları görülemedi (kayıt yapılmadı).
- İlişkiler: fatura/e-fatura modülleri (şirket ve vergi bilgileri), fiş şablonları (logo), raporlar (gün dönümü saati).

### İşletme Ayarları (Restoran Ayarları) — /settings/restaurant-settings
- Amaç: POS davranışı, yazdırma, ödeme, not zorunlulukları, servis ücreti ve dil tercihleri.
- Yapı: Katlanabilir kartlar; başlıkta ayar sayısı rozeti. Varsayılan olarak yalnız "Tercihler" açık.
- Tercihler (2): Varsayılan Dil (tek seçim, aramalı) | Etkin Diller (çoklu seçim, etiketli, "+n" taşma, Temizle/Kapat). Dil seçenekleri: Türkçe, English, Русский, Oʻzbekcha, Polski, Română, Serbian, العربية, Nederlands (9).
- Genel (30) — hepsi anahtar (switch) değilse belirtilmiştir:
  Masalı Satışı Aç | Ödeme Tamamlanınca Masayı Kapat | Açık Masaları Göster | Benim Masalarım sekmesini göster (yardım: POS'a giren personelin açtığı/sahibi olduğu masaları ayrı sekmede listeler) | Masa kartında personel adını göster | Sipariş Sonrası Yönlendirme (3'lü segment düğme: Şifre Ekranı | Masa Ekranı | Adisyon İçerisinde Kal) | Paroladan sonra yönlenecek sayfa (2'li segment: Masalar | Hızlı Satış) | Otomatik Şifre Ekranına Dönme Süresi (sn) (açılır: Otomatik Kapatma, 10…180 sn, 10'ar artış) | Hızlı Satışı Aç | Hızlı Satışta Ürün Yazdır | Mola Kullanımı Aktif mi? | Onaylanmamış vardiyalar için de hatırlat (yardım: kapalıyken yalnız onaylı vardiyalara hatırlatma) | Çoklu Adisyona İzin Ver | Ödeme Tamamlanınca Adisyonu Kapat | Sipariş Zil Numarası Tanımla | Kardo Servisi Gerekli | Personel Ücretsiz Ekstra Ürün Alamaz | Satışta Stok Düşüşü Aktif | Telefondan sipariş alma aktif | Siparişe Kurye Atama Aktif | Masa Açılışında Müşteri Adı ve Sayısı Sor | "open customer count modal on init" (çevrilmemiş İngilizce etiket) | Arka Ekranda Adisyon Göster | Ürün Eklendikten Sonra Ürün Detayında Kalma Opsiyonu Göster | "distribute options across quantity" (çevrilmemiş) | POS cihazı kontrol et | Tartı Entegrasyonu Aktif | Mutfak Yönlendirme (KDS) (yardım: menü ürünü bileşenleri kendi mutfak/KDS ekranlarına ayrı gider) | Marş (Kurs) Sistemi (yardım: adisyon kalemleri marşlara ayrılır, mutfağa marş marş gider; güncel POS sürümü gerekir).
- Yazdırma (14, hepsi anahtar): Sipariş girilince yazdır | Fişte Logo Yazdır | Masa Değişikliğinde Yazdır | Masa Birleşmede Yazdır | İptal / İade Yazdır | Masalı Satışta Masa Kapanışında Yazdır | Hızlı Satışta Kuver Kapanışında Yazdır | Paket servis çıktısı onaylanınca gelsin | Mutfak Fişlerinde Küçük Yazı | Menü ürünlerini yazdırmada tek satırda birleştir | Hesap Yazdırılınca Renk Değiştir | Fişte Fiş Numarası Yaz | Fişte Personel Adı Yaz | Adisyon yazdırırken notları göster.
- Ödeme (7): İzin Verilen İndirim Oranları (sayı girişi "1–100" + "Ekle" düğmesi → etiket listesi; doğrulama: değer 1 ile 100 arasında) | Sadece Tanımlı İndirimler Uygulanabilir | Pos Ekranı Ödeme Doğrulamasını Kapat | Cari Hesap Aktif | "exclude running account from average" (çevrilmemiş) | "exclude treats from average" (çevrilmemiş) | Pos Entegrasyon Tipi (açılır: Entegrasyon Yok | Ingenico | Hugin).
- Notlar (5, anahtar): İkramda Not Zorunlu | Atıkta Not Zorunlu | İptalde Not Zorunlu | İndirim yaparken Not Zorunlu | Fiyat değiştirmede sebep zorunlu (yardım: adisyonda fiyat değişiminde sebep zorunlu).
- Servis Ücreti (3): Servis Ücreti Tipi (açılır: Sabit Tutar | Yüzde | Müşteri Başı Ücret; boş varsayılan) | Tutar (sayı) | Otomatik Uygula (anahtar).
- Vardiya kuralları (salt okunur özet kartı): açıklama (kurallar Mesai Yönetimi › Planlama Ayarları'nda düzenlenir) + "Planlama Ayarları'nda düzenle" bağlantısı (→ /shifts/settings) + durum rozeti ("Henüz kaydedilmedi") + 4 kural (değer + "Uyar" eylemi): Haftalık en fazla (saat) | Günlük en fazla (saat) | İki vardiya arası en az dinlenme (saat) | Üst üste en fazla çalışma günü (gün).
- Kaydet: görünür düğme yok (otomatik kayıt varsayımı). Hiçbir değer değiştirilmedi; açılır listeler Escape ile seçimsiz kapatıldı.
- İlişkiler: POS satış ekranı davranışı, yazıcılar/fiş, KDS, indirim türleri, cari hesap, mesai planlama (/shifts/settings), stok düşümü.

### POS Onayları — /settings/pos-approvals (menü dışı; Ayarlar sekmesi)
- Amaç: Hangi POS işlemlerinin yönetici onayı isteyeceği, eşik tutarları, onaycılar ve bildirim kanalları. (Eski panelde "POS Onay Ayarları" olarak geçen sayfanın yeni yeri; menüdeki "POS Onay Talepleri" (/pos-action-requests) bu ayarların ürettiği talep listesidir.)
- Bölüm "Onay isteyen işlemler" — açıklama: açık işlemlerde tutar eşiğe eşit/üstündeyse işlem onaycı onaylayana kadar uygulanmaz; onaycı personel için onay istenmez. Her satırda: anahtar (switch) + başlık + açıklama + eşik tutarı girişi (sayı; anahtar açıkken etkin):
  - Kalem iptali (gönderilmiş kalemlerin bir kısmının silinmesi; adisyon iptali kapalıysa tam silme de buna girer)
  - Adisyon iptali (silme sonunda iptal edilebilir kalem kalmaz; taslak kalemler onaya düşmez)
  - İkram (tutar = satır toplamı)
  - Fiyat düşürme (yalnız düşüş eşiğe tabi)
  - Ödeme silme (başarılı ödemenin silinmesi)
  - Zayi (tutar = satır toplamı)
  - İndirim (kalem/adisyon indirimi, tanımlı tipler dahil; tutar = indirimin TL karşılığı; happy hour, süreli indirim, kampanya ve sadakat indirimleri onay istemez)
- Bölüm "Onaycılar ve bildirim":
  - Onaycılar (çoklu seçim, "Onaycı personel seçin"; işletme ve genel merkezin aktif personeli; onaycılara KardoBoss bildirimi gider).
  - SMS gönderme süresi (dakika) (sayı, 1–120; süre içinde karar verilmezse onaycılara SMS bağlantısı gider).
  - Bildirimler (her onaycı için push alınacak uygulamaları seçme; yalnız oturum açmış ve izin vermiş telefonlar; Kardo Boss yalnız Kardo Boss yetkili personele). Onaycı seçilmeden boş durum: "Önce onaycı seçin."
  - Bildirim gidecek KardoPos cihazları (cihaz bazlı seçim; boş durum: bildirim alabilen KardoPos cihazı yok).
- Düğme: "Kaydet" (sayfa sonunda; BASILMADI).
- İlişkiler: POS Onay Talepleri (/pos-action-requests), Tanımlı Cihazlar, Personel (onaycı), Kardo Boss mobil uygulaması, SMS.

### Personel Rolleri — /settings/staff-roles
- Ayarlar sekme şeridinde de var; menüde Personel Yönetimi altında. Personel ajanının kapsamı; burada ayrıca kaydedilmedi.

### Abonelik — /settings/subscription (menü dışı)
- Amaç: Mevcut paket, AI kredisi özeti, abonelik faturaları ve ödeme geçmişi.
- Kartlar:
  1. Mevcut Paket: paket adı (Kardo plan adı, örn. Pro) | "Sonraki ödeme: <tarih>" | durum rozeti (Aktif). Bu hesapta plan değiştir/iptal düğmesi görünmüyor.
  2. AI Kredisi: açıklama | Kalan kredi (sayı + yaklaşık soru sayısı) | Aylık ücretsiz kredi (kullanılan/kota; her ay yenilenir, devretmez) | Ek kredi (satın alınan/Kardo'nun eklediği; aylık kota bitince kullanılır, süresiz) | düğmeler: "Kredi satın al" (→ /settings/subscription/addons), "Kendi anahtarımı kullan" (→ /settings/subscription/addons), "Kredi hareketleri ›" (→ /settings/subscription/ai-credits/usage).
  3. Abonelik Faturaları (n): uyarı şeridi — ödeme yapabilmek/dönem değiştirebilmek için eksik bilgilerin (Vergi Dairesi, Vergi Numarası, Adres) tamamlanması gerekir + "Ayarlara Git" (→ /settings/restaurant-info). Boş durum: son 6 ayda fatura yok.
  4. Ödeme Geçmişi (son 6 ay) (n): tablo sütunları Tarih (sıralanabilir) | Yöntem | Sipariş No | Tutar | Durum | İşlemler. Boş durum: son 6 ayda ödeme yok.

### Ek Abonelikler (Ek Paketler) — /settings/subscription/addons (menü dışı)
- Başlık "Ek Paketler" + "Rehber · 2 dk" düğmesi (etkileşimli rehber: "Nasıl yapılır: Ek paket al", "bitirilmemiş rehber var" işareti). Açıklama: bu restoran için ek paketlere göz atma ve satın alma.
- Alt sekmeler (bağlantı): "Satın alınabilir paketler" (/settings/subscription/addons) | "Paketlerim (n)" (/settings/subscription/addons/mine).
- Arama: "Paket adı ara" (metin). Kategori çipleri (sayaçlı; seçim adres çubuğunda category parametresine yazılır): Tümü (29) | AI ve API (6) | Yazar kasa ve POS (9) | Paket servis (5) | e-Adisyon ve muhasebe (6) | QR Menü (2) | Sadakat (1).
- Paket kartı yapısı: ad | sağ üstte tür etiketi | fiyat (Euro) + dönem ("/ Aylık", "/ Yıllık" veya "tek seferlik") + KDV dahil tutar | isteğe bağlı açıklama | isteğe bağlı kapsam satırı ("1 entegrasyona kadar", "500 AI kredisi" vb.) | isteğe bağlı kampanya notu | eylem düğmesi ("Satın Al" ya da kampanyalıda "Ücretsiz Başla"). HİÇBİRİNE BASILMADI.
- Katalog (Kardo'nun genel ürün adları, kategoriye göre):
  - AI ve API: AI Kredisi 500 / 2.000 / 10.000 (tek seferlik) | Kardo AI Anahtar Entegrasyon Bedeli ("Kendi AI Anahtarı", aylık) | Kardo Api / AI (aylık) | 50.000 Kardo Api / MCP Kredisi (aylık).
  - Yazar kasa ve POS: Qapera Entegrasyonu | Ingenico GMP3 | PayGo GMP3 | Ingenico TSM | Beko Kablosuz (yıllık) | Beko GMP3 (yıllık) | Pavo | InPOS TSM | InPOS GMP3 (etiketler: POS Cihazı / TSM / Qapera).
  - Paket servis: MaxiJett (Kurye) | Getir | Yemeksepeti | Trendyol | Migros Yemek (entegrasyon başına ücret).
  - e-Adisyon ve muhasebe: Paraşüt | E-Adisyon kontör paketleri (2.500 / 5.000 / 10.000 / 25.000 / 50.000).
  - QR Menü: QR Menü (masadan sipariş, garson çağırma, konum bazlı sipariş, memnuniyet anketi) | Mobil Uygulama Görsel Paketi.
  - Sadakat: **Kardo Loyalty** (etiket "Kardo Sadakat", aylık ücretli; kartta belirli bir tarihe kadar ücretsiz kampanya notu; düğme "Ücretsiz Başla").
- Sayfalama: sayfa başına kayıt seçici (varsayılan 12) + ilk/önceki/sonraki/son sayfa düğmeleri.
- Paketlerim tablosu: Paket (ad + "Deneme" gibi durum etiketi) | Başlangıç (sıralanabilir) | Bitiş (sıralanabilir) | Yenileme (anahtar — otomatik yenileme; DOKUNULMADI) | Durum (rozet).

### Kayıtlı Kartlar — /settings/subscription/saved-cards (menü dışı)
- Açıklama: tek tıkla ödeme için kayıtlı kredi kartları. Üstte "Kart Ekle" düğmesi; boş durum kartı (kart simgesi, "Henüz kayıtlı kart yok.", "Kart Ekle"). Kart Ekle BASILMADI (ödeme yöntemi).

### AI Kredisi — /settings/subscription/ai-credits (menü dışı)
- Alt sekmeler: Bakiye (/settings/subscription/ai-credits) | Kullanım geçmişi (/settings/subscription/ai-credits/usage).
- Bakiye: Abonelik sayfasındaki AI Kredisi kartının aynısı (kalan, aylık kota, ek kredi, Kredi satın al, Kendi anahtarımı kullan, Kredi hareketleri).
- Kullanım geçmişi: başlık "Kredi hareketleri (n)". Filtreler: Tarih aralığı (Bugün | Dün | Son 7 gün | Son 30 gün | Son 2 ay | Son 3 ay | Son 6 ay | Bu ay | Geçen ay | Tüm zamanlar (varsayılan) | Özel) | Hareket türü (Tümü | Aylık ücretsiz kredi | Kredi satın alımı | Kullanım | Düzeltme | Süresi dolan kredi) | Personel (personel listesi) | Özellik (Tümü | Fatura okuma | Kardo Asistan). Tablo: Tarih (sıralanabilir) | Hareket (renkli rozet) | Kullanan | Kredi (+/−) | Kalan | Ayrıntı.

### AI - MCP — /settings/ai-mcp (menü dışı)
- Başlık + "Rehberler (2)" açılır düğmesi (iki etkileşimli rehber: ChatGPT'yi bağla, Claude'u bağla — ikisi de "önce API paketini etkinleştir" ön koşullu). Açıklama: ChatGPT/Claude'u açık standart MCP ile bağlama.
- Uyarı kartları (koşullu): "API paketi yok" (asistan onay ekranında yalnız API paketli işletmeleri seçebilir) + "API paketini ekle" (→ /settings/subscription/addons) | "Kontör yok" (bağlantı kurulur ama sorular yanıtsız kalır) + "Destekle iletişime geç" (BASILMADI).
- "Bağlı asistanlar" kartı: açıklama (bağlantı kesilince erişim hemen biter) | "Arşivlenenleri göster" anahtarı | "Kesilenleri arşivle" düğmesi (BASILMADI) | liste (boş durum: henüz bağlı asistan yok).
- "Son yazma işlemleri" kartı: asistanların yazma izniyle yaptığı son işlemler (boş durum).
- "Gelişmiş: API anahtarıyla bağlan (Claude Code, Claude Desktop yapılandırması)" katlanır bölüm: açıklama (anahtarla seçilen kapsamda sorgu; her çağrı istek kaydında) + 3 alt blok: (a) Claude Desktop / claude.ai bağlayıcısı — 4 adımlı talimat, "MCP server URL" alanı + Kopyala, "authorization" başlık alanı (Bearer + yer tutucu) + Kopyala, not (başlık bölümü betada; anahtar iptal olursa bağlayıcı yeniden eklenmeli); (b) Claude Code — tek satır komut + Kopyala; (c) Claude Desktop (yapılandırma JSON'u) — kod bloğu + Kopyala. Alt not: yalnız statik anahtarlar doğrudan bağlanır; bağlantı ücretsiz; istek limitleri anahtar başına. Gösterilen değerlerde gerçek anahtar YOK, yalnız yer tutucu vardı; uç nokta adresi dosyaya yazılmadı. Kopyala düğmelerine basılmadı.

### API Erişimi — /settings/api (menü dışı)
- Başlık "API Erişimi" + "Rehberler (2)" (bitirilmemiş rehber işareti). Alt sekmeler (bağlantı): API anahtarları (/settings/api) | Kullanım (/settings/api/usage) | Yazma kayıtları (/settings/api/writes) | Yenilikler (/settings/api/changelog; "Yeni" noktası).
- API anahtarları: "API kontörü" özet kartı — Kalan kontör | Aylık kalan | Ek kontör | Durum (ör. Bloklu). "API Anahtarları" kartı — açıklama (kendi yazılım/entegratör anahtarları; asistan bağlantıları AI - MCP sekmesinde) | "Arşivlenenleri göster" anahtarı | "İptal edilenleri arşivle" | "+ Anahtar Oluştur" (üstte ve boş durumda; BASILMADI — anahtar üretme yasak) | boş durum metni. Anahtar oluşturma penceresi görülmedi.
- Kullanım: aralık düğmeleri Son 7 gün | Son 30 gün; "Günlük Kullanım (kontör)" grafiği (boş durum); "İstek Kaydı" tablosu (MCP çağrıları "MCP" etiketiyle; "Sonuç" filtresi/sütunu; boş durum).
- Yazma kayıtları: "Yazma kayıtları (n)" — açıklama (API/MCP ile yapılan her yazma: ne, hangi bağlantı, kim onayladı). Filtreler: Tarih (Tüm zamanlar) | Onaylayan | Araç. Tablo: Zaman (sıralanabilir) | Araç | Kayıt | Bağlantı | Onaylayan | Hedef. Boş durum.
- Yenilikler (API changelog): tarih sıralı sürüm girdileri (sürüm = tarih biçimli kod + okunur tarih), rozetler ("Yeniden bağlanma gerekir", "OpenAPI"), değişiklik açıklaması (araç/uç nokta adları). Görülen girdiler: 6 (Ekim–Kasım 2026).

## Kampanya (yıl sonu abonelik teklifi) — /settings/subscription/year-end-campaign
- Menü yolu: Sol menü üst düzey "Kampanya". Breadcrumb: Gösterge Paneli › Kampanya.
- Amaç: Yıl sonuna kadar yıllık ödemeye geçişte ücretsiz ay teklifi (üst paket Signature'a geçiş veya mevcut Pro'da yıllığa geçiş).
- Bölümler:
  1. Başlık (işletme adı + kampanya bitişine kalan gün) ve son tarih şeridi.
  2. İki sütunlu karşılaştırma: "Tarihe kadar yıllık öderseniz" (Signature yıllıkta 3 ay, Pro yıllıkta 1 ay ücretsiz; kur sabitleme 12 ay; kredi kartına taksit, vade farkı yansır) | "Tarihi kaçırırsanız" (teklifler biter; her ay fatura günü kuruyla ödeme).
  3. "Teklif seçenekleri" — radyo kartları: (a) "Önerimiz" rozetli Signature (Pro + Kardo AI), yıllık: ücretsiz ay rozeti, indirimli/üstü çizili fiyat, aylık karşılığı, Pro yıllığa göre fark notu, ek gereksinim (kendi ChatGPT/Claude üyeliği), Pro'ya ek özellik listesi (Kardo AI dahil, her sabah önceki gün özeti e-postası, açık adisyon/giriş/vade uyarıları, faturaları işleme-stok girme-reçete düzenleme onayla kaydetme, vardiya planını yazarak hazırlatma), "Signature bugün başlar"; (b) "Pro paketinizde kalın, yıllık ödeyin" (1 ay ücretsiz). Altında Signature'a aylık geçiş seçeneği bağlantı-düğmesi ("ücretsiz ay yok").
  4. Kurulum notu (destek ekibi uzaktan ücretsiz kurar; ChatGPT/Claude üyeliği dahil değil).
  5. "Signature ile gününüzde ne değişir?" bölümü.
  6. Sağ yapışkan "Teklifiniz" özeti: Paket (mevcut → hedef) | Ödeme (yıllık, tek seferde) | Kardo AI (dahil) | Ücretsiz ayların değeri | Bugün ödenecek | aylık karşılığı + vergi notu | kur sabitleme ve ücretsiz ay bilgi kutuları | birincil düğme "Signature'a geç · <tutar>" | not (TL karşılığı onaydan önce gösterilir) | "Ya da Pro paketinizde kalıp yıllık ödeyin" | "Beni arayın" (aynı iş günü geri arama).
  7. "Ödemeden önce bilin": ödeme yolu (kart/havale, 9 taksite kadar), iade yok (yıllık), başlangıç günü, 12 ay sonrası liste fiyatı ve kur; her şube ayrı abonelik.
- HİÇBİR DÜĞMEYE BASILMADI ("Signature'a geç", "Pro'da kalıp yıllık öde", "Beni arayın", aylık geçiş). Tutarlar dosyaya yazılmadı.
- İlişkiler: Abonelik, Ek Paketler, Kardo AI (Signature = Pro + Kardo AI/MCP).

## 4. Anasayfa ve üst düzey sayfalar

### Anasayfa (Gösterge Paneli) — /
- Menü yolu: Sol menü "Anasayfa" (logo da buraya gider). Breadcrumb: Gösterge Paneli.
- Amaç: İşletmenin seçili döneme ait özet görünümü, kurulum ilerlemesi ve uyarılar.
- Başlık satırı: işletme adı | canlılık rozeti ("Canlı · <son okuma saati>"; tıklanınca veriyi yeniler — rehber adım 3'e göre) | "Rehber · 1 dk" düğmesi (sayfa rehberi; bitirilmemiş rehber noktası) | alt başlık "Genel bakış".
- Dönem seçici (radio düğme grubu, adres çubuğunda period parametresi): Bugün (varsayılan) | Dün | Son 7 gün | Son 30 gün | Bu ay | Geçen ay | Diğer. "Diğer" seçilince altta tarih aralığı alanı (başlangıç → bitiş, takvim simgesi, temizle X) açılır ve varsayılan olarak son 7 günlük aralık gelir.
- Kampanya bandı (koşullu): "Yılbaşı teklifiniz hazır" + açıklama + kalan gün sayacı kutusu + "Teklifimi gör" (→ /settings/subscription/year-end-campaign).
- "İlk adımlar" kontrol listesi kartı: alt başlık (işletmeyi satışa hazırlayan adımlar) | "Gizle" düğmesi | ilerleme çubuğu ("n/5 tamamlandı") | 5 adım (her biri ilgili sayfaya bağlantı; tamamlananlar onay işaretli + "Tamamlandı"):
  1. Örnek menüyü kendi ürünlerinle değiştir → /products/categories
  2. <n> masan hazır → /venue/sections
  3. Adisyon yazıcını bağla → /pos-settings/printers
  4. Ekibini ekle → /shops ("Sıradaki" rozeti, açıklama: herkes POS'a kendi şifresiyle girsin; "Bu adımı geç" düğmesi — BASILMADI)
  5. POS şifreni belirle → kullanıcının personel detay sayfası (/shops/<id>)
  Alt bant: "POS'u aç ve ilk satışını yap" + "POS'a git" düğmesi (satış ekranına gider; BASILMADI).
- KPI kartları (4): Ciro · tüm kanallar | Adisyon sayısı | Adisyon ortalaması | Açık masa (yeşil nokta; sağ üstte "açık tutar" rozeti).
- Grafik/tablo kartları (her birinde "Raporu gör" bağlantısı; boş durum "Bu dönemde ... yok"):
  - Kanal dağılımı (satışın hangi kanaldan geldiği) → /reports/channel-breakdown
  - Saatlik satış → /reports/sell-count-by-hour
  - En çok satan ürünler → /reports/sell-counts
  - Ödeme dağılımı → /reports/payment-type-chart
- "Stok nabzı" kartı (ürünler nereye gitti: satış, fire, ikram, personel ve azalan stok) + "Stoğu gör" (→ /stock/stock-items). 4 alt kutu (her biri bağlantı, kalem sayısı + tutar + açıklama): Satış (→ /reports/sell-counts; maliyet bilinmiyorsa "reçete yok" notu) | Fire (→ /stock/wasted-products; satış fiyatıyla) | İkram (→ /reports/complimentary-items) | Personel (→ /reports/complimentary-items, personel türü). Ayrıca "Toplam ürün maliyeti" (yalnız maliyeti bilinen kalemler) ve açıklama notu (satışta tutar ciro; diğerlerinde satış fiyatı; maliyet reçeteden). Alt satır: "Son 30 günde fire: <tutar> · <n> kalem" (→ /stock/wasted-products) ve kritik seviye uyarısı + "Kritik seviye tanımla" (→ /stock/stock-items).
- "İzinler" kartı (bu haftanın onaylı izinleri ve bekleyen talepler) + "İzin talepleri" (→ /staff/leave-requests); boş durum.
- "Şu an dikkat gerektiren ..." uyarı kartı (boş durum: dikkat gerektiren bir şey yok).
- Sayfa rehberi ("Anasayfayı tanı", ~1 dk): düğmeye basınca açılır kutu (başlık, açıklama, süre, "Başlat" | "Atla"). Başlat → 4 adımlı vurgulama turu; her adımda başlık, açıklama, "n / 4", "İleri" (son adımda "Bitir"), kapat X. Adımlar: (1) Özet rakamlar — KPI kartları (merkez restoranda "Şubeler" görünümü ve şube karşılaştırması anıldı) (2) Dönemi seç — dönem seçici (3) Veri zamanı — canlılık rozeti; tıklayınca yenileme (4) Devam etmek için — diğer sayfalarda da "Rehber" düğmesi ve Rehberler sayfası. Tur yalnız vurguladı; son adımda X ile kapatıldı.
- İlişkiler: Raporlar, Stok, Personel izinleri, Kampanya, POS satış ekranı, kurulum sayfaları.

### Ciro (Şube Gelir Raporu) — /franchises/revenue-report
- Menü yolu: Sol menü "Ciro". Breadcrumb: Gösterge Paneli › Ciro.
- Amaç: Şube bazında gelir özeti (merkez/franchise yapısı için; tek şubede tek satır).
- Başlık: "Şube Gelir Raporu" + seçili aralık metni. Üst düğme: "Excele Aktar" (dosya indirme — BASILMADI).
- Filtre: Tarih Aralığı (başlangıç → bitiş, temizle X; varsayılan ay başı → dün) + "Güncel · <saat>" veri tazelik rozeti.
- Tablo sütunları: Şube | Net Gelir | Servis | İptal | Zayi | İkram; altta "Toplam" satırı. İptal/Zayi/İkram tutarları kırmızı tonda.
- Şube adı bağlantı → /franchises/daily-report (menü dışı; şubenin günlük raporu — açılmadı, kapsam dışı/raporlar ajanına bırakıldı).
- Toplu işlem / ekleme formu yok.

### Rehberler — /guides
- Menü yolu: Sol menü "Rehberler"; ayrıca her sayfanın başlığındaki "▶ Rehber · n dk" düğmesi ve Kardo Asistan yardım penceresindeki "Tüm rehberler".
- Amaç: Panelde adım adım etkileşimli turlar (vurgulama + açılır kutu; "n / N", İleri/Bitir, X).
- Yapı: Bölüm başlıkları altında rehber kartları. Her kart: simge | başlık | tek satır açıklama | tahmini süre (~n dk) | durum etiketi (Atlandı / tamamlandı) | düğme ("Başlat"; yapılmış/atlanmışsa "Tekrar"; İlk adımlar için "Aç").
- Bölümler ve rehberler (süre dk):
  - Başlangıç: Paneli tanı (1) | İlk adımlar (ilerleme "5 adımdan n tanesi tamam", "Aç")
  - Anasayfa: Anasayfayı tanı (1) | Yenilikleri keşfet (1)
  - Menü: Ürün ekle (2) | Ürün reçetesi (2) | Ürün opsiyonu oluştur (3) | Menü slotu kur (3) | Excel ile fiyat güncelle (2) | Toplu fiyat düzenle (1) | Barkod etiketi yazdır (2) | Tekrarlanan barkodlar (1) | Rapor grubu oluştur (2)
  - Stok: Stok altyapısını kur (2) | Stoklu ürün ekle (2) | Stoklu ürün sayfası (2) | Stok girişi yap (2) | Stok sayımı yap (3) | Stok durumunu takip et (2) | Atık kaydet (2)
  - Salon: Masa düzeni (3) | Bölümün yerleşimini çiz (3)
  - Abonelik ve paketler: Ek paket al (2)
  - Personel: Çalışan raporlarını oku (1) | İzin talebini yanıtla (2) | Personel ürün puanları (1) | Personel görevi oluştur (3) | Personel hedefi koy (3) | Operasyon anketi yap (3) | Personele bildirim gönder (2) | Mola sürelerini ayarla (2) | Personel puanlarını kullan (1) | Personel giriş-çıkışlarını izle (2) | Fiyat değişikliklerini incele (1)
  - Muhasebe: Adisyonları incele (2) | Günlük hesapları oku (1) | Satılan ürünleri incele (1) | Ödemeleri incele (1) | Tutarı hatalı adisyonları düzelt (1) | Diğer ödemeleri topla (1) | Adisyon raporlarını al (2) | Kasa kapanışını denetle ve onayla (2) | Kapanış bankalarını tanımla (1) | Faturaları yönet (2) | Fatura kalemlerini incele (1) | Satış faturası kes (2) | Alış faturası gir (2) | Tedarikçileri ve carilerini yönet (2) | Müşteri işletmeleri yönet (2) | Fatura etiketlerini düzenle (1) | WEGS'e gelen faturaları aktar (2) | Sabit giderleri otomatik faturaya çevir (2) | Personel borç ve ödemelerini takip et (2) | Ürün maliyetini ve kârını izle (2) | Ürün KDV oranlarını tanımla (1)
  - AI: AI ayarlarını yap (2) | Claude API anahtarı al (4)
  - API ve AI: API sayfasını tanı (2) | API anahtarı oluştur (3)
  - Destek: Destek talebi formunu tanı (2)
  Toplam ~68 rehber, 12 bölüm.
- Tur yapısı (Anasayfa örneğinden): başlangıç kutusu (Başlat/Atla) → hedef öğe vurgulanır, açılır kutuda başlık + açıklama + "n / N" + İleri (son adımda Bitir) + X. Atla ⇒ rehber "Atlandı" olur; sayfa başlığındaki Rehber düğmesinde "bitirilmemiş rehber" noktası.
- Yalnız "Anasayfayı tanı" turu çalıştırıldı; diğerleri başlatılmadı (bazıları kayıt oluşturma adımlarına götürebilir).

### Kardo Destek — /support/tickets
- Menü yolu: Sol menü "Kardo Destek"; ayrıca Asistan yardım penceresinde "Destek talebi oluştur" ve "Destek taleplerim".
- Başlık: "Destek Talepleri (n)" + "Rehber · 2 dk" + alt başlık (restorandaki tüm talepler). Üst düğme: "+ Yeni Talep".
- Liste: boş durumda kulaklık simgesi + "Henüz talep yok" + "Yeni Talep". (Dolu liste sütunları görülemedi.)
- Yeni Talep: sağdan açılan çekmece "Yeni Destek Talebi":
  - Destek Türü (6 kart, tek seçim; varsayılan Teknik Destek): Acil | Teknik Destek | Kurulum | Eğitim | Yeni Özellik Talebi | Muhasebe/Ödeme
  - Telefon Numarası (ülke kodu seçici + numara; hesaptaki numara ile dolu gelir)
  - Açıklama / Talebiniz (çok satırlı metin)
  - Dosya Ekle: "Dosya seç" — JPG/PNG/GIF/PDF, en fazla 10MB
  - Alt: İptal | Kaydet. KAYDET BASILMADI; İptal ile kapatıldı.
- Destek talep detay sayfası görülemedi (talep yok).

### Yenilikler — /yenilikler
- Menü yolu: Sol menü "Yenilikler" (YENİ rozeti).
- Başlık + "Rehber · 1 dk" + açıklama.
- Filtreler: arama kutusu (Yeniliklerde ara) | Tür: Tüm türler, Yeni, İyileştirme, Düzeltme | Modül: Tüm modüller, POS, Masalar, Menü, Stok, Raporlar, Personel, Entegrasyonlar, QR Menü, Sadakat, Muhasebe, Panel.
- Tablo: Yenilik (başlık + özet) | Tür (renkli rozet) | Modüller (etiketler) | Tarih | İşlemler (göz simgesi). Şu an 1 kayıt.
- Detay sayfası: /yenilikler/<slug> (menü dışı): geri oku, başlık, Rehber düğmesi, tarih, sağda tür rozeti, özet, modül etiketi, zengin metin gövde (paragraf + madde listesi).

## 5. Çerçeve (üst bar, sol alt, menü dışı öğeler)
- Üst bar (soldan sağa): kenar çubuğu aç/kapa | breadcrumb | Kardo Asistan simgesi (yan panel sohbet çekmecesi, bkz. Bölüm 2) | Ara… (⌘K) | Yardım (kulaklık) | Dil (bayrak + kod) | Bildirimler (zil; yeşil nokta).
- Ara (⌘K): ortada açılan komut paleti; "Sayfa ara…" kutusu, X. Grup başlıklı liste; her satırda simge + sayfa adı + sağda kısa açıklama. Toplam 112 sayfa + 12 grup başlığı. Satış Ekranına Git listede yok.
- Bildirimler: sağdan açılan çekmece "Bildirimler" + X. En üstte koşullu e-posta doğrulama uyarı kartı ("Şimdi doğrula" — BASILMADI). Boş durum "Bildirim yok". (Dolu bildirim satırı görülemedi.)
- Dil menüsü (yalnız açıldı): Türkçe (✓) | English | Русский | Oʻzbekcha | Polski | Română | Srpski (7 dil). Not: İşletme Ayarları › Tercihler'deki dil seçicide 9 seçenek var — iki liste farklı.
- Yardım (kulaklık): Kardo Asistan yardım penceresi (karakter adıyla "<ad> · Kardo Asistan", "Size nasıl yardımcı olabilirim?"): "Bu sayfada: <sayfa rehberi>" (bağlama duyarlı) | Tüm rehberler | Paneli tanı (1 dk) | İlk adımlar (n/5 ilerleme çubuğu) | Destek talebi oluştur ("Önerilen" rozeti) | WhatsApp'tan yazın | Destek taleplerim | kapat X. Sağ altta maskot görseli.
- Restoran (şube) seçici, sol üst: açılır menü başlığı "Şubeler", her satırda baş harf avatarı + şube adı, seçili olanda ✓. Bu hesapta 1 şube; "şube ekle" seçeneği görülmedi. Seçim yapılmadı.
- E-posta doğrulama bandı (sol alt, menünün altında): başlık + e-posta + "Şimdi doğrula" bağlantısı — BASILMADI.
- Profil menüsü (sol alt kullanıcı kartı): ad + e-posta başlığı | Hesap (→ /account) | Eski panele dön (BASILMADI) | tema seçimi (3 simge: açık / sistem / koyu — değiştirilmedi) | Çıkış Yap (BASILMADI).
- Hesap — /account (menü dışı), 2 sekme:
  - Profil (/account): Profil Resmi (avatar + "Görsel Seç") | İletişim: Telefon (ülke kodu + numara, doğrulanmış işareti) | Genel: Ad, Soyad, Doğum Tarihi (tarih seçici), Uyruk, Kimlik Numarası, Engel Durumu (Belirtilmemiş/Yok/Birinci/İkinci/Üçüncü Derece), Medeni Durum (Belirtilmemiş/Evli/Bekar/Boşanmış), Çocuk Sayısı (Seçiniz…, 0–10). Görünür Kaydet düğmesi yok (otomatik kayıt olabilir) — hiçbir alan değiştirilmedi.
  - E-posta & Şifre (/account/security; breadcrumb "Güvenlik"): E-posta Adresi (doğrulanmamış uyarı simgesi) + "E-postayı Doğrula" (BASILMADI) | Şifre: Yeni Şifre, Yeni Şifreyi Onayla (göster/gizle göz simgeleri). Hiçbir şey yazılmadı.
- "Satış Ekranına Git" düğmesi (sol menü, menü haritasına göre): POS satış ekranına geçiş — BASILMADI. Anasayfa'daki "POS'a git" de aynı hedefe gider.

## Arama kutusunun sunduğu tüm sayfalar ve menüyle farkı
- Arama paleti 112 sayfa sunar; gruplar: (grupsuz üst düzey) Anasayfa, Kampanya, Ciro, POS Onay Talepleri | POS Ayarları (16) | QR Menü (4) | Entegrasyonlar (3) | Personel Yönetimi (13) | Mesai / Mola QR, Cari Hesap / Müşteriler | Muhasebe Kayıtları (20) | Stok (9) | Kardo Loyalty | Kardo AI (2) | Raporlar (26) | Personel İndirimleri, Rehberler, Kardo Destek, Yenilikler, Ayarlar | Ayarlar grubu (10).
- Menü haritasındaki (00-menu-haritasi.md) tüm sol menü sayfaları aramada da var; adlar birebir aynı (Muhasebe'de "Gelirler ›/Giderler ›" alt başlıkları aramada düz liste).
- Aramada olup sol menüde OLMAYANLAR (yalnız "Ayarlar" grubu): İşletme Bilgileri, İşletme Ayarları, POS Onayları, Personel Rolleri (menüde Personel Yönetimi altında da var), Abonelik, Ek Abonelikler, Kayıtlı Kartlar, AI Kredisi, AI - MCP, API.
- Menüde olup aramada OLMAYAN: "Satış Ekranına Git" (düğme).

## Menü dışı sayfalar
- /settings/restaurant-info, /settings/restaurant-settings (Ayarlar sekmeleri; /settings → restaurant-info'ya yönlenir)
- /settings/pos-approvals (eski "POS Onay Ayarları")
- /settings/subscription (eski "Abonelik"), /settings/subscription/addons, /settings/subscription/addons/mine, /settings/subscription/saved-cards
- /settings/subscription/ai-credits, /settings/subscription/ai-credits/usage
- /settings/ai-mcp
- /settings/api, /settings/api/usage, /settings/api/writes, /settings/api/changelog
- /shifts/settings (Vardiya kuralları; İşletme Ayarları'ndan bağlantı — personel kapsamı)
- /franchises/daily-report (Ciro tablosundaki şube adından)
- /yenilikler/<slug> (yenilik detay)
- /account, /account/security (profil menüsü › Hesap)
- /?period=…&from=…&to=… (Anasayfa dönem parametreleri)
- Anasayfa kısayolları hedefleri (menüde de var): /reports/channel-breakdown, /reports/sell-count-by-hour, /reports/sell-counts, /reports/payment-type-chart, /stock/stock-items, /stock/wasted-products, /reports/complimentary-items, /staff/leave-requests, /products/categories, /venue/sections, /pos-settings/printers, /shops.

## Görülemeyenler
- Kardo Loyalty kurulum ekranları: modül etkin değil; yalnız tanıtım sayfası var. "Hemen Başla" / "Kardo Loyalty'ye Abone Ol" modalı açılamadı (tıklama otomatik güvenlik denetimince engellendi).
- Yapay Zekâ Bağlantısı (MCP) kurulum ekranı: Kardo API paketi gerektiriyor.
- Kardo Asistan dolu sohbet görünümü ve dolu geçmiş (asistana yazmak yasak).
- "Eklentiyi seç" (Kendi AI anahtarı) modalı, "Anahtar Oluştur" (API) modalı, "Kart Ekle" formu, ek paket satın alma akışları, kampanya düğmelerinin sonrası.
- Dolu bildirim satırı, dolu destek talebi listesi ve talep detayı (kayıt yok).
- /franchises/daily-report içeriği (açılmadı).
- "Paneli tanı" ve diğer rehber turlarının adımları (yalnız Anasayfa turu çalıştırıldı).
- Çok şubeli (merkez) görünüm: Anasayfa'da "Şubeler" görünümü ve şube seçicide birden çok şube (hesapta tek şube var).

## Sorulacak
1. Kardo Loyalty: "Hemen Başla"/"Abone Ol" ve Ek Paketler'deki "Ücretsiz Başla" ile modül açılınca gelen gerçek kurulum ekranları (Damga / Para Puan / Yüzdelik İndirim) incelenebilir mi? Ücretsiz deneme açılsın mı?
2. Kendi AI anahtarı "Eklentiyi seç", "Kardo API paketini seç"/"Paketi seç", API "Anahtar Oluştur" modallarının yapısı — bir test hesabında açılabilir mi?
3. Ayarlar (İşletme Bilgileri, İşletme Ayarları) ve Hesap › Profil sayfalarında Kaydet yok: otomatik kayıt mı? Ürün ekibi aynı davranışı mı istiyor?
4. Dil listesi farkı: üst bardaki dil menüsü 7 dil, İşletme Ayarları › Tercihler 9 seçenek — kasıtlı mı?
5. Çok şubeli/merkez hesap görünümü (Anasayfa "Şubeler", Ciro çok satır, şube seçicide ekleme) için örnek hesap var mı?
6. "Eski panele dön" ve "Satış Ekranına Git" davranışı belgelenecek mi (basılmadı)?
7. Kampanya sayfası düğmeleri ("Signature'a geç", "Pro'da kalıp yıllık öde", "Beni arayın") ve Kart Ekle akışı — kapsam dışı mı?
