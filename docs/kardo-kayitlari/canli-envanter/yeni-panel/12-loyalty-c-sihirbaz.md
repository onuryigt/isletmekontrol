DURUM: tamam

# 12c — Kardo Loyalty › Kurulum sihirbazı: diğer iki kurgu ve 2–4. adımlar

Tarih: 13 Aralık 2026 (TR). Kaynak: kendi sekmemde `/loyalty/setup`, sol menü › Kardo Loyalty › Kurulum. Yalnız yapı; gerçek veri yok.

## Yapılan kalıcı değişiklik
- 13 Aralık 2026, ~18:27 TR: Kurulum 1. adımda, Damga seçiliyken (eşik 8, değiştirilmedi) "İleri"ye basıldı → Damga kurgusu mevcut değerleriyle kaydedildi (sayfa 2. adıma geçti; ekranda ayrı bir "kaydedildi" iletisi görünmedi).
- ~18:28–18:29 TR: 2. adımda (Kazanım Ürünleri boş) ve 3. adımda (Ödül Ürünleri boş) hiçbir şey eklenmeden/seçilmeden "İleri"ye basıldı (2→3, Geri ile 3→2, yeniden 2→3, 3→4). Bu basışlar boş listeleri "kaydetmiş" olabilir; ekranda ileti yok, listeler boş kaldı.
- Ayrıca yalnız gezinme: Para Puan ve Yüzdelik İndirim kartlarına tıklama (İleri'den önce, sonra Damga yeniden seçildi), yardım (?) ipuçları, Kullanım sıklığı listesini açıp Escape, ürün/kategori seçicisini açıp Escape, "Geri" (4→3) ve adım şeridinde "1. Mod Seçimi"ye tıklama.
- BASILMAYANLAR: "Tamamla" (4. adım), "Kurulumu Sıfırla", "Tüm ürünleri ekle", seçicide herhangi bir satır, "Görsel Seç", Google Haritalar bağlantısı, tema/ikon/sembololoji seçimleri, Rehber. Hiçbir alana yazılmadı.
- Sihirbaz bırakıldığı yer: 1. adım (`?step=1`), Damga seçili, eşik 8.

## 1. adım öncesi durum (doğrulandı, ~18:25 TR)
- Sihirbaz 1. adımda; 2–4. adım şeritleri soluk/kilitli; "Geri" pasif, "İleri" etkin.
- Damga seçili, "Damga eşiği" 8, ÖRNEK kutusu "8 alımda 1 ücretsiz ürün / 9. ürün ücretsiz".

## Para Puan kurgusu — ayar alanları (karta tıklanarak görüldü; alanlara yazılmadı)
- Karta tıklayınca: kart vurgulanıyor, radyo dolu; altta "Para Puan Ayarları" bloğu açılıyor; önizleme anında değişiyor. "Kaydedildi" iletisi YOK (bildirim bölgesi boş kaldı), adres değişmiyor, adım şeridi değişmiyor → seçim yalnız ekranda; kalıcılık İleri'ye bağlı.
- Alanlar (alan | tür | zorunlu | seçenekler | varsayılan | yardım özeti | sınırlar):
  1. Oran (%) | sayı kutusu (tam genişlik) | zorunlu işareti yok | — | 10 | adisyon tutarının yüzde kaçının puan olarak geri verildiği (örnek: %10 → 100 hesapta 10 puan) | min/max ekranda yazmıyor, denenmedi.
  2. Minimum adisyon tutarı | sayı kutusu (TL) | işaret yok | — | 0 | puan kazanmak için adisyonun ulaşması gereken en düşük tutar; altındaki adisyonlar puan biriktirmez; alt sınır istemiyorsanız 0 | sınır görülmedi.
- ÖRNEK kutusu (canlı hesap): "<tutar> alışveriş yapan müşterinin kartına <oran kadar> para puan tanımlanır; bir sonraki alışverişte kullanır" + alt not "Alt limit yok: her adisyon puan kazandırır" (minimum 0 iken).
- Ürün seçimi alanı yok (tanıtımla uyumlu). Puanın son kullanma süresi, puan/TL çevrim oranı, harcama üst sınırı gibi alanlar YOK.
- Önizleme değişimi: web kartında "Toplam Bakiye ₺x"; Apple/Samsung kartında büyük "₺x / Bakiye"; damga ızgarası kalkıyor; işlem geçmişi satır türleri "Para Puan Kazanıldı (+₺)" ve "Para Puan Kullanıldı (−₺)" → Para Puan'da birim TL.

## Yüzdelik İndirim kurgusu — ayar alanları (karta tıklanarak görüldü; alanlara yazılmadı)
- Karta tıklayınca aynı davranış: "Yüzdelik İndirim Ayarları" bloğu açılıyor, kaydetme iletisi yok.
- Alanlar:
  1. Oran (%) | sayı kutusu | işaret yok | — | 10 | kazanılan indirimin yüzdesi (örnek: %10 → 100 hesapta 10 indirim) | sınır görülmedi.
  2. Minimum adisyon tutarı | sayı kutusu (TL; ok tuşlu sayı girişi) | işaret yok | — | 0 | indirimin devreye girmesi için adisyonun ulaşması gereken en düşük tutar; altı indirim hakkı kazandırmaz; istemiyorsanız 0.
  3. Maksimum indirim tutarı | sayı kutusu (TL) | işaret yok | — | 0 | tek kullanımda uygulanabilecek en yüksek indirim (tavan); oran daha yükseğini üretse bile aşılmaz; minimum ile aynı eksende değil, minimumdan küçük olabilir (yardımda üç sayılı örnek var). 0'ın "tavan yok" anlamına geldiği çıkarım (yazmıyor).
  4. Kullanım sıklığı | açılır liste (tek seçim) | — | Günlük, Haftalık, Aylık, Sınırsız | Günlük | alt yardım: müşteri indirimi seçilen dönemde bir kez kullanır; dönemler işletmenin gün başlangıç saatine göre; hafta Pazartesi, ay ayın 1'inde başlar. (Liste açıldı, seçim yapılmadan Escape ile kapatıldı; Günlük kaldı.)
- ÖRNEK kutusu: "<tutar> alışveriş yapan müşteri %<oran> indirim kazanır" + "Alt limit yok: her alışveriş indirim kazandırır".
- Önizleme: "Toplam İndirim %x" (web), "%x / İndirim" (Apple/Samsung); geçmiş satırları "İndirim Kazanıldı" / "İndirim Kullanıldı" (miktar yüzde olarak).
- Görülmedi: ürün/kategori kısıtı, gün/saat kısıtı, müşteri başına toplam kullanım sınırı.

## Damga'nın yeniden seçilmesi
- Yüzdelik İndirim'den sonra Damga kartına tıklandı: Damga radyosu dolu, "Damga Ayarları" geri geldi, eşik 8, ÖRNEK "8 alımda 1 ücretsiz"; önizlemede damga ızgarası (x/8) geri döndü. Ekran görüntüsüyle doğrulandı. Diğer iki kurgunun alanlarındaki değerler hiç değiştirilmedi.

## "İleri"nin davranışı
- 1. adımda İleri: sayfa hemen 2. adıma geçiyor; adres `/loyalty/setup?step=2` oluyor (önceki ziyarette adım adrese yazılmıyordu; şimdi `?step=N` sorgu parametresi görünüyor). Ekranda bildirim/ileti yok (bildirim bölgesi gizli kaldı). Onay penceresi yok. "1. Mod Seçimi" şeridi tamamlanmış görünüme (tıklanabilir) geçiyor.
- İleri her adımda etkin; 2. ve 3. adımda liste boşken de basılabiliyor, doğrulama iletisi çıkmıyor → ürün eklemek sihirbazı geçmek için ŞART DEĞİL.
- 4. adımda İleri'nin yerini birincil "Tamamla" düğmesi alıyor.
- Geri: her adımda (2–4) etkin; bir önceki adıma döndürüyor. Geri ile dönülünce ileri adım şeritleri yeniden kilitleniyor (soluk, tıklanamıyor) — ileri yalnız İleri ile gidiliyor. Adım şeridinde tamamlanmış (geride kalan) adımlara tıklanabiliyor (4. adımdan "1. Mod Seçimi"ye tıklayınca doğrudan 1. adım açıldı; bu sırada 2–4 kilitli göründü).

## 2. adım — Puan Kazandıracak Ürünler (`?step=2`)
- Açıklama: puan/damga kazandıracak ürün veya kategorilerin aratılıp eklendiği ve (ürün puanı kurgusunda) kazandırılacak puanın belirlendiği adım. ("ürün puanı kurgusu" adı 1. adımdaki üç karttan hiçbiriyle birebir eşleşmiyor — sorulacak.)
- Bölüm başlığı: "Kazanım Ürünleri".
- Satır: ürün/kategori seçici (aramalı açılır kutu, yer tutucu "Eklemek için ürün veya kategori ara", sağda yukarı/aşağı ok) + "Tüm ürünleri ekle" düğmesi (basılmadı).
- Seçici pencere (açıldı, seçim yapılmadan Escape ile kapatıldı): üstte arama kutusu (aynı yer tutucu); "Kategoriler" grup başlığı; satırlar klasör simgeli, ana kategoriler ve girintili alt kategoriler (iki düzey), her satırın sağında "Kategori" etiketi; liste kaydırılınca "Ürünler" grubu beklenir (Program Kurgusu'ndaki seçiciyle aynı bileşen; POS Menü'den canlı, deneme kategorisi de listede). Gerçek adlar yazılmadı.
- Boş durum: "Henüz yapılandırılmış ürün yok." (düğme yok).
- Damga kurgusunda ürün başına puan alanı görünmüyor (liste boş olduğu için dolu satır görülemedi).
- Alt çubuk: "Geri" | "İleri" (ikisi de etkin).

## 3. adım — Ödül Ürünleri (`?step=3`)
- Açıklama: ödül olarak verilecek ürün/kategorilerin seçildiği adım; ürün puanı kurgusunda ödül puanının, damgada damga eşiğinin belirlendiği söyleniyor.
- Ancak ekranda damga eşiği alanı YOK (eşik 1. adımda ve Program Kurgusu › Ödül Ürünleri sekmesinde). Açıklama ile ekran uyuşmuyor.
- Bölüm başlığı: "Ödül Ürünleri"; aynı seçici + "Tüm ürünleri ekle" (basılmadı); boş durum "Henüz yapılandırılmış ürün yok."
- Alt çubuk: "Geri" | "İleri" (etkin; boş liste ile geçildi).

## 4. adım — Kart Görünümü (`?step=4`)
- Açıklama: cüzdan kartının görünümünün (renk, logo, marka adı) düzenlendiği adım.
- Düzen: solda "Cüzdan Kartı Ayarları" form kartı; sağda "Apple Cüzdan Önizlemesi" ve "Samsung Cüzdan Önizlemesi" kartları (canlı). Cüzdan Ayarları sayfasının (`/loyalty/settings`) formunun büyük bölümüyle aynı.
- Alanlar (alan | tür | zorunlu | seçenekler | şu an | yardım):
  1. Marka Adı | metin | hayır | — | kutuda işletme adı görünüyor (yer tutucu mu değer mi ayırt edilemedi) | kartta gösterilir; boşsa işletme adı.
  2. Kart Sembolojisi | radyo, 2 kart (örnek kod görselli) | biri seçili | "Barkod (Code 128)" / "QR Kod" | Barkod | okuyucu türüne göre seçim (lazer/CCD → barkod; 2D/kamera → QR). → Kurulumda da sembolojisi seçiliyor (dizin/12-loyalty soru 6 cevabı).
  3. Tema | renk örneği düğmeleri, tek seçim | — | 7 renk (Cüzdan Ayarları'ndaki temalar; burada adları görünmüyor) | ikinci (açık kahve) seçili.
  4. Damga ikonu | simge düğmeleri, tek seçim | — | 6 ikon | sonuncusu (kapaklı bardak) seçili. (Damga kurgusuna özgü olduğu çıkarım.)
  5. Apple Cüzdan Logosu | görsel yükleme, "Görsel Seç" (gizli dosya girişi) + küçük önizleme | hayır | — | varsayılan Kardo logosu | sol üst geniş logo; önerilen 480×150 px (16:5), PNG/JPG (Cüzdan Ayarları'nda WebP de yazıyordu).
  6. Samsung Cüzdan Logosu | görsel yükleme, "Görsel Seç" | hayır | — | varsayılan Kardo logosu | önerilen 456×60 px (38:5), PNG/JPG.
  7. İşletme Konumu | metin (enlem, boylam) | hayır (yardımda "zorunlu değil") | — | dolu (değer yazılmadı) | yaklaşınca kilit ekranında öne çıkma; Apple'da "kart burada geçerli" bildirimi; Samsung'da kart detayında konum; altında koordinat kopyalama tarifi + "Google Haritalar'ı aç" dış bağlantısı (açılmadı).
- Bu adımda OLMAYAN: "E-posta doğrulaması zorunlu" anahtarı ve "İşletme QR Kodu" kartı (yalnız Cüzdan Ayarları sayfasında).
- Önizlemede "Düzenlemek için tıklayın" bölgesi ve "Yüklenen arka plan görseli önizlemesi" erişilebilirlik adı yine var (Samsung arka plan/banner görseli; formda ayrı alanı yok) — tıklanmadı.
- Alt çubuk: "Geri" (etkin) | "Tamamla" (birincil, etkin; yanında açıklama metni yok). BASILMADI. Beklenen: kurulum "tamamlandı" bayrağını koyup Genel Bakış'ı açması ve 4. adım alanlarını (Cüzdan Ayarları ile ortak kayıt) kaydetmesi — doğrulanmadı.

## Pencereler (bu oturumda yeni görülenler)
1. Para Puan › "Oran (%)" yardım ipucu (tıklayınca açılan balon).
2. Para Puan › "Minimum adisyon tutarı" yardım ipucu.
3. Yüzdelik İndirim › "Oran (%)" yardım ipucu.
4. Yüzdelik İndirim › "Minimum adisyon tutarı" yardım ipucu.
5. Yüzdelik İndirim › "Maksimum indirim tutarı" yardım ipucu (örnekli, uzun).
6. Yüzdelik İndirim › "Kullanım sıklığı" açılır listesi (4 seçenek).
7. Sihirbaz 2. adım ürün/kategori seçici penceresi (3. adımda aynı bileşen; Program Kurgusu'ndakiyle aynı).
Not: İlk ipucu tıklamasında ekranın sağında "Kardo Asistan" yardım balonu kendiliğinden açıldı (öneri satırları, destek talebi, WhatsApp, "Şimdi değil"); hiçbir şeye yazılmadan X ile kapatıldı. Toplam yeni pencere: 7 (asistan balonu sayılmadı).

## İş kuralları (yeni)
- Sihirbazdan geçmek için kazanım/ödül ürünü eklemek gerekmiyor; boş listeyle 4. adıma gidilebiliyor.
- Mod kartına tıklamak kaydetmiyor; yalnız İleri kaydediyor (1. adım).
- Adım konumu adreste `?step=1..4` ile tutuluyor; ileri adımlar yalnız İleri ile açılıyor.
- Para Puan: oran (%) + minimum adisyon tutarı; minimum 0 = alt limit yok. Birim TL (önizleme).
- Yüzdelik İndirim: oran (%) + minimum adisyon tutarı + maksimum indirim tutarı (tavan; minimumla bağımsız) + kullanım sıklığı (Günlük varsayılan / Haftalık / Aylık / Sınırsız); dönemler işletmenin gün başlangıç saatine göre; hafta Pazartesi, ay ayın 1'i.
- Kart görünümü sihirbazın son adımı; sembolojisi, tema, ikon, logolar, konum buradan da ayarlanıyor (Cüzdan Ayarları ile aynı alanlar).

## Son kontrol (salt okuma, ~18:31 TR)
- Program Kurgusu: "Kurgu Değiştir" penceresi açılıp İptal ile kapatıldı — Damga seçili, "Kurguyu Değiştir" pasif. Ödül Ürünleri sekmesinde "Damga eşiği" 8 (yardım: en fazla 16; "Eşiği kaydet" basılmadı). Kazanım ve Ödül listeleri boş ("Henüz yapılandırılmış ürün yok.").
- Genel Bakış: DEĞİŞMEDİ — hâlâ boş durum + "Kurulumu Tamamla". Yani İleri ile 4. adıma ulaşmak kurulumu tamamlamıyor; "tamamlandı" bayrağı yalnız "Tamamla" ile konuyor (çıkarım).
- Sol menü: Kardo Loyalty grubunda aynı 8 bağlantı; yeni öğe yok.
- Kurulum sayfası `?step=1`'de bırakıldı (Damga, 8). Sekme kapatıldı.

## Hâlâ görülemeyenler
- "Tamamla" sonrası davranış (ileti, yönlendirme, Genel Bakış'ın dolu hâli, kurulum bayrağı) — basılmadı.
- Seçicinin "Ürünler" grubu (yalnız ilk görünen kısım okundu) ve dolu Kazanım/Ödül satırı (adet/puan alanı var mı) — ürün eklenmedi.
- Para Puan / Yüzdelik İndirim alanlarının sınırları ve doğrulama hataları (alanlara yazılmadı); bu kurgularda 2–3. adımın nasıl göründüğü (Para Puan'da adım atlanıyor mu).
- 4. adım alanlarının Cüzdan Ayarları ile aynı kayıt olup olmadığı (biri değiştirilip ötekinde bakılmadı).
- Kurulumu Sıfırla onayı; Rehber › Başlat.
- İleri'nin 2. ve 3. adımda sunucuya bir şey yazıp yazmadığı (ekranda iz yok).

## Sorulacaklar
1. "Tamamla"ya basılsın mı? (Kazanım/ödül ürünü olmadan program yayına girer; kasada damga kazandıracak ürün olmaz. Genel Bakış ancak bundan sonra dolacak gibi.)
2. 2–3. adım açıklamalarında geçen "ürün puanı kurgusu" hangi kurgu? 1. adımda bu adda kart yok (Damga / Para Puan / Yüzdelik İndirim). Eski bir dördüncü kurgu mu, yoksa Para Puan mı?
3. 3. adım açıklaması "damgada damga eşiğini belirlediğiniz" diyor ama ekranda eşik alanı yok — eşik yalnız 1. adımda ve Program Kurgusu'nda mı?
4. Yüzdelik İndirim'de "Maksimum indirim tutarı" 0 iken tavan yok mu demek?
5. Para Puan ve Yüzdelik İndirim seçilince sihirbazda 2–3. adım (ürün seçimi) atlanıyor mu, gizleniyor mu?

DURUM: tamam
