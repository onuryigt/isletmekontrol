DURUM: tamam

# 10 — Ek inceleme: KDS yazıcı, Numaratör, Adisyon/Mutfak şablonları, Ciro günlük rapor, tarih seçici, Rehber (ajan pos-ek)

Bu dosya 03-pos-cihaz-qr-satis-ekrani.md'deki kayıtları tamamlar; orada yazılanlar tekrarlanmaz.

## 1. Yazıcılar — Mutfak Ekranı (KDS) kaydı — /pos-settings/printers
- Menü yolu: POS Ayarları › Yazıcılar › "Yazıcı Ekle".
- Amaç: KDS (mutfak ekranı) cihazını bir "yazıcı" kaydı olarak tanımlamak; numaratör ekranları için önkoşul.
- Form farkı (sağ çekmece "Yeni Yazıcı"):
  - Normal yazıcıda alanlar: Yazıcı Adı, Tür, Yazıcı Tipi, Bağlantı Türü, Bağlantı Noktası (+ yardım satırı), Satır Genişliği.
  - Tür açılır listesi iki seçenek sunar: Yazıcı (iç değeri "printer", varsayılan, seçiliyken onay işaretli) | Mutfak Ekranı (iç değeri "screen").
  - "Mutfak Ekranı" seçilince Yazıcı Tipi, Bağlantı Türü, Bağlantı Noktası (ve yardım metni) ve Satır Genişliği anında kaybolur. Form yalnızca iki alan kalır: Yazıcı Adı (zorunlu) | Tür. KDS'e özgü yeni bir alan (IP, cihaz eşleme, ekran sayısı, istasyon vb.) ÇIKMIYOR, yardım metni de yok.
  - Düğmeler değişmez: İptal, Oluştur.
- Kaydet sonrası: çekmece kapanır, sağ üstte yeşil "Yazıcı oluşturuldu", başlık sayısı artar, satır listenin sonuna eklenir.
- Listede görünüm: Ad = kayıt adı (rozet yok) | Tür = "Mutfak Ekranı" rozeti (termal yazıcılarınkiyle aynı gri hap biçimi) | Bağlantı = yalnızca uzun tire "—" (tür/adres satırı yok) | ⋯.
- Satır işlemleri (⋯) KDS satırında: Düzenle | Arşivle (kırmızı). "Varsayılan Yap" seçeneği KDS satırında hiç çıkmıyor (yani varsayılan yazıcı yalnızca gerçek yazıcılardan seçilebiliyor).
- Düzenle çekmecesi: başlık "Yazıcıyı Düzenle"; alanlar yine yalnızca Yazıcı Adı + Tür (Tür düzenlemede de değiştirilebilir bir açılır liste — tür sonradan Yazıcı'ya çevrilebilir görünüyor; denenmedi); düğmeler İptal, Kaydet. İptal ile kapatıldı.
- Not: sayfanın erişilebilirlik ağacında her satırın gizli ikinci bir kopyası var (dar ekranda kart/liste görünümüne geçen duyarlı tasarım olduğu anlaşılıyor).
- "Rehber · 1 dk" düğmesi bu sayfada YOK (üst çubukta yalnızca Kardo Asistan, Ara ⌘K, Yardım, Dil, Bildirimler; sayfada Arşivi Göster + Yazıcı Ekle). Üst çubuktaki "Yardım" simgesine tıklamak sayfada görünür bir şey açmadı.
- İlişkiler: Numaratör Ekranları'nın önkoşulu (aşağıda). Ürün/kategori yönlendirmesinde yazıcı olarak seçilebilmesi beklenir (görülmedi, menü ajanının kapsamı).
- Görülemeyen / sorulacak: KDS ekranının kendisi (cihaz tarafı, POS/tablet uygulaması) panelde yok; KDS kaydının hangi cihazda nasıl açıldığı panelden anlaşılmıyor.

## 2. Numaratör Ekranları — dolu liste, düzenleme, TV bağlantısı — /pos-settings/order-status-boards
- Menü yolu: POS Ayarları › Numaratör Ekranları.
- Önkoşul doğrulandı: Tür = Mutfak Ekranı olan bir yazıcı kaydı açıldıktan sonra "en az bir KDS yazıcısı" hatası çıkmadan kayıt oluştu.
- Ekle formu: 03 dosyasındaki ile aynı (Ad, Tema [Mavi/Turuncu varsayılan, Sıcak, Koyu — her kart iki renk şeritli küçük önizleme], Hazır numaranın ekranda kalma süresi (dk) 10, Sipariş hazır olunca ses çal [açık], Aktif [açık]). Formda hangi KDS'e / hangi yazıcıya bağlanacağını seçen bir alan YOK; ekran, işletmedeki KDS akışını genel olarak izliyor gibi.
- "Aktif" KAPALI iken kaydetmeye izin veriyor (deneme kaydı pasif oluşturuldu).
- Kaydet sonrası: çekmece kapanır, sağ üstte yeşil "Numaratör ekranı oluşturuldu", başlık "(1)" olur, boş durum yerini tabloya bırakır. Sarı "Hızlı satış siparişleri ekrana düşmeyecek" uyarısı tablonun üstünde kalmaya devam eder.
- Dolu görünüm: KART DEĞİL, TABLO. Sütunlar:
  - Ad (sıralanabilir)
  - Tema (sıralanabilir) — iki renk noktalı küçük önizleme + tema adı, hap biçiminde rozet
  - Aktif (sıralanabilir) — satır içi aç/kapa anahtarı (doğrudan listeden aktif/pasif yapılabiliyor gibi; denenmedi)
  - Hazır kalma süresi — "N dk"
  - Son bağlantı — TV'nin ekranı en son ne zaman açtığı; hiç açılmamışsa gri "Henüz bağlanmadı"
  - İşlemler (⋯)
- Sürükle-sırala tutamağı, filtre, arama, sayfalama, toplu işlem, dışa aktarma: yok.
- Satır işlemleri (⋯ menüsü), sırayla:
  1. Bağlantıyı kopyala (panoya kopyalar; tıklanmadı)
  2. Bağlantıyı yeni sekmede aç (gerçek bir bağlantı; ekran sayfasını yeni sekmede açar)
  3. Düzenle
  4. Bağlantıyı yenile (gizli anahtarı yeniler, eski TV bağlantısı geçersiz olur — tıklanmadı)
  5. ayraç + Sil (kırmızı; tıklanmadı)
- Düzenle çekmecesi (başlık "Numaratör Ekranını Düzenle", TV simgeli):
  - En üstte yeni alan: Ekran bağlantısı | salt okunur metin kutusu (eş aralıklı yazı, tam adres) + sağında kopyala simgesi düğmesi | yardım: adresin TV tarayıcısında açılacağı, içinde gizli anahtar bulunduğu, yalnızca ekranı kuracak kişiyle paylaşılması gerektiği.
  - Sonra Ekle formundaki alanların hepsi aynı sırayla: Ad, Tema, süre, ses anahtarı, Aktif anahtarı.
  - Düğmeler: İptal, Kaydet. (İptal ile kapatıldı.)
- TV bağlantısının sunuluşu: QR kod YOK. Üç yol: ⋯ › Bağlantıyı kopyala, ⋯ › Bağlantıyı yeni sekmede aç, Düzenle çekmecesindeki adres kutusu + kopyala düğmesi. Adres biçimi: eski uygulama alan adı (kardoapp) altında "siparis-durumu" yolu + rastgele gizli anahtar (adresin kendisi bilerek yazılmadı).
- Ekran sayfasının kendisi (menü dışı, Kardo alan adı): kayıt PASİF olduğu için sayfa yalnızca koyu arka planda sol üstte düz "Not found" yazısı gösterdi (başlık, sütun, marka yok). Yani pasif ekranın bağlantısı tasarımsız bir 404 metni döndürüyor. Aktif ekranın yerleşimi (Sırada / Hazırlanıyor / Hazır sütunları, başlık, boş durum) görülemedi — görmek için deneme kaydını Aktif yapmak gerekir → Sorulacak.
- İlişkiler: Yazıcılar (Mutfak Ekranı türü önkoşul), KDS durumları, restoran ayarı "Hızlı Satışta Ürün Yazdır", kiosk ve paket servis siparişleri.
- Not: "Bağlantıyı yeni sekmede aç" ilk denemede menü tam açılmadan tıklandı; tarayıcıda gruba ait olmayan bir sekme açılıp açılmadığı görülemedi (açıldıysa pasif kayıt yüzünden "Not found" gösterir). Sonra adres kendi sekmemde açıldı.

## 3. Fiş Şablonları — Adisyon ve Mutfak fişi editörleri — /pos-settings/receipt-templates
- Menü yolu: POS Ayarları › Fiş Şablonları › kartın "+ Yeni Şablon" düğmesi.
- "Yeni Şablon — <Tür>" penceresi: tek alan Şablon Adı (yer tutucu her türde aynı: standart adisyon örneği — Mutfak türünde de "Adisyon" örneği gösteriyor, küçük metin hatası). Ad boşken "Oluştur" pasif. Enter ile de gönderiliyor.
- Kaydet sonrası: "Şablon oluşturuldu" bildirimi, doğrudan editöre geçiş (menü dışı /pos-settings/receipt-templates/<şablon-id>).
- Listede durum rozeti: üç kartta da her şablon "Aktif" rozetiyle görünüyor (her tür kendi tek şablonu olduğu için otomatik aktif). Başka bir rozet (Pasif / Varsayılan) görülmedi.
- ⋯ menüsü (Adisyon ve Rapor şablonlarında aynı): Düzenle | Kopyala | Sil. "Sil" PASİF (soluk, tıklanamaz) — türün tek/aktif şablonu silinemiyor. Kopyala denenmedi (aynı türde ikinci şablon açardı).
- Aktif şablon seçimi: listede, ⋯ menüsünde ve editörde "Aktif yap / Varsayılan yap" gibi bir düğme YOK; rozet yalnızca gösterge (tıklanabilir değil). Aynı türde birden fazla şablon olduğunda hangisinin aktif olacağının nasıl seçildiği görülemedi (ikinci şablon açmak yasaktı) → Sorulacak.
- Ayrılırken: değişiklikler kaydedilmeden kenar çubuğundaki "Fiş Şablonları" bağlantısıyla çıkıldığında "kaydedilmemiş değişiklikler" uyarısı/penceresi ÇIKMADI; sayfa sessizce terk edildi ve değişiklikler atıldı (şablon yeniden açıldığında blok anahtarları fabrika durumundaydı — otomatik kayıt yok). Not: uyarısız terk, kullanıcı için veri kaybı riski; bizim üründe uyarı olmalı.
- Editör üst bölümü 03 dosyasındakiyle aynı (iz, başlık, tür alt başlığı, "Aktif" rozeti, Şablon Adı, kayıt durumu göstergesi, Varsayılana Dön, Kaydet). Bu oturumda Kaydet'e ve Varsayılana Dön'e basılmadı.
- Ortak seçenek tipleri (tüm bloklarda aynı):
  - Hizalama | açılır liste | Sol / Orta / Sağ
  - Kalın | anahtar
  - Ters Renkli Başlık | anahtar | önizlemede tablo başlık satırını siyah zemin beyaz yazıya çevirir (denendi)
  - Yazı Tipi | açılır liste | Roboto / Roboto Mono / Open Sans / Merriweather | varsayılan Roboto (her blokta)
  - Yazı Boyutu | sayı kutusu (yukarı/aşağı okları) | aralık 12–60
  - Altına Ayraç | anahtar | bloğun altına kesik çizgi
  - Alt Boşluk | açılır liste | Yok / Az / Orta / Çok | varsayılan Yok (her blokta)
  - Blok başlığında: sürükle tutamağı ("Drag to reorder" — İngilizce kalmış erişilebilirlik etiketi), başlık + açılır ok, sağda "Bölümü aç/kapa" anahtarı; kapalı blok başlığı üstü çizili.

### 3a. Adisyon Fişi editörü — blok sırası ve fabrika ayarları (11 blok)
1. Adisyon No Bandı — KAPALI. Hizalama Sol | Kalın açık | Yazı Tipi Roboto | Yazı Boyutu 44 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme (açılınca): fişin en üstünde büyük, kalın "#" + adisyon numarası satırı.
2. Logo — AÇIK. Hizalama Orta | Altına Ayraç kapalı | Alt Boşluk Yok. (Görsel yükleme alanı yok; logo başka yerden — işletme/restoran ayarlarından — geliyor olmalı.) Önizlemede: üstte ortalı kalın işletme adı (logo görseli tanımlı olmadığından ad yazısı görünüyor olabilir; kesin değil).
3. Başlık Alanları — AÇIK. "Alanlar" alt kutusunda altı ayrı anahtar, hepsi açık: Masa, Tarih, Adisyon, Personel, Müşteri, WiFi Zil. Sonra Kalın kapalı | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok (bu blokta Hizalama yok). Önizleme: "Masa:, Saat:, Tarih:, Adisyon:, Personel:, Müşteri:, WiFi Zil:" etiketli satırlar (Tarih anahtarı hem saat hem tarih satırını kapsıyor gibi), altında kesik çizgi.
4. Ürün Tablosu — AÇIK. Birim Fiyatı Göster açık | Seçenekleri Göster açık | Notları Göster açık | Ters Renkli Başlık kapalı | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: sütunlar Ürün | Birim Fiyat | Toplam; satırda adet + ürün adı; indirimli üründe eski toplam üstü çizili altta; altında girintili seçenek satırları ("1X …") ve ürün notu ("Not: …").
5. Toplamlar — AÇIK. Kalın açık | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: büyük harfli kalın satırlar GENEL TOPLAM, ADİSYON İNDİRİMİ, ÖDENEN TUTAR, KALAN TUTAR (sağda tutar).
6. Ödemeler — AÇIK. Hizalama Sol | Ters Renkli Başlık kapalı | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: "ÖDEMELER" başlığı + ödeme türü / tutar satırları (ör. nakit, kredi kartı).
7. KDV Tablosu — KAPALI. Ters Renkli Başlık kapalı | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme (açılınca): kesik çizgiden sonra tablo KDV% | KDV | Hariç | Dahil, oran başına bir satır.
8. Not — AÇIK. Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: adisyon genel notu ("Not: …").
9. QR Kod — KAPALI. QR Bağlantısı | metin | boş, yer tutucu yok | QR Üstü Metin | metin | boş | Altına Ayraç kapalı | Alt Boşluk Yok (bu blokta yazı tipi/boyut yok). Önizleme: bağlantı boşken açık olsa da hiçbir şey basılmıyor; bağlantı yazılınca ortada QR kod görseli ve üstünde "QR Üstü Metin" ortalı metin çıkıyor (denendi, kaydedilmedi).
10. Alt Metinler — KAPALI. Satırlar | çok satırlı metin | yer tutucu: her satıra bir öğe | Hizalama Orta | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: QR'ın altında ortalı serbest satırlar (boşken görünmez).
11. İşletme Bilgileri — KAPALI. Adres | metin | Telefon | metin | Vergi No | metin | Ek Satırlar | çok satırlı (her satıra bir öğe) | Hizalama Orta | Kalın kapalı | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Alanlar boş gelir (işletme kaydından otomatik doldurulmuyor). Önizleme: fişin en sonunda ortalı adres / telefon / vergi no / ek satırlar (boş alanlar basılmıyor).
- Önizleme örnek verisi: uydurma masa, saat, tarih, adisyon no, personel, müşteri, WiFi şifresi, üç ürün (biri seçenekli ve indirimli, biri notlu), adisyon indirimi, iki ödeme türü, iki KDV oranı, adisyon notu.

### 3b. Mutfak Fişi editörü — blok sırası ve fabrika ayarları (5 blok)
1. Adisyon No Bandı — KAPALI. Hizalama Sol | Kalın açık | Yazı Tipi Roboto | Yazı Boyutu 44 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: en üstte büyük "#" + adisyon no.
2. Başlık Alanları — AÇIK. Alanlar: Masa, Tarih, Adisyon, Personel, Müşteri, WiFi Zil (hepsi açık) | Hizalama Sol (adisyondan farklı olarak burada hizalama VAR) | Kalın kapalı | Yazı Tipi Roboto | Yazı Boyutu 34 (adisyonda 26) | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: aynı etiketli satırlar, daha büyük puntoyla.
3. Ürünler — AÇIK. Seçenekleri Göster açık | Notları Göster açık | Ürün Ayracı açık (mutfağa özgü: her ürünün arasına kesik çizgi) | Ters Renkli Başlık kapalı | Yazı Tipi Roboto | Yazı Boyutu 34 | Altına Ayraç kapalı | Alt Boşluk Yok. Birim fiyat seçeneği YOK. Önizleme: başlık satırı "AD | ÜRÜNLER" (adet ve ürün adı, fiyat yok), ürün adları kalın; altında girintili seçenekler ve ürün notu; Ürün Ayracı kapatılınca ürünler arası çizgiler kalkıyor, Ters Renkli Başlık açılınca başlık satırı siyah zemin oluyor (denendi, kaydedilmedi).
4. Not — AÇIK. Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok. Önizleme: adisyon notu.
5. Alt Metinler — KAPALI. Satırlar (çok satırlı, her satıra bir öğe) | Hizalama Orta | Yazı Tipi Roboto | Yazı Boyutu 26 | Altına Ayraç kapalı | Alt Boşluk Yok.
- Mutfak fişinde Logo, Ürün Tablosu (fiyatlı), Toplamlar, Ödemeler, KDV Tablosu, QR Kod, İşletme Bilgileri blokları YOK. Mutfak önizlemesinde işletme adı da yok.
- Yazıcı/istasyon seçimi (bu şablon hangi mutfak yazıcısına) editörde yok; şablon yalnızca türe bağlı.

## 4. Günlük Şube Raporu (Günlük Ciro) — /franchises/daily-report (menü dışı)
- Ulaşım: Ciro (/franchises/revenue-report, başlık "Şube Gelir Raporu") tablosunda şube adı bir bağlantı; üzerine gelince erişilebilir adı "Bu şube için günlük raporu hazırla". Tıklanınca aynı sekmede açılır.
- Adres parametreleri: seçili şube kimlik listesi (restaurant_ids, JSON dizi), date_from, date_to — Ciro sayfasındaki tarih aralığı aynen taşınıyor (ör. ayın 1'i → dün).
- İz: Gösterge Paneli › "Günlük Ciro". Sayfa başlığı: "Günlük Şube Raporu".
- İçerik: bu hesapta yalnızca ortalı bina simgeli bir kutu ve "bu raporun yalnızca merkez ofis tarafından oluşturulabileceği" iletisi. Filtre, tarih ön ayarı, kart, tablo, sütun, detaya inme, dışa aktarma YOK (hiçbiri görünmüyor).
- Yorum: rapor çok şubeli (franchise / merkez ofis) hesaplar için; tek işletme hesabında kilitli boş durum gösteriyor. Ciro sayfasındaki şube bağlantısı tek işletmede de görünüyor ama hedefi kullanılamıyor (tutarsızlık).
- Görülemeyen: raporun gerçek içeriği (merkez ofis hesabı gerekli) → Sorulacak.

## 5. Tarih aralığı seçici (özel aralık) — örnek sayfa /reports/sell-counts
- Tetikleyici: filtre satırında takvim simgeli "gg Aaa yyyy → gg Aaa yyyy" hap düğmesi + sağında ✕ (temizle). Sayfa başlığının altında ayrıca "Aralık: gg/aa/yyyy - gg/aa/yyyy" metni var.
- Açılır kutu (düğmenin altında, iki bölmeli):
  - En üstte ince şerit: "En fazla 92 gün" (azami aralık uyarısı).
  - Sol sütun — hazır seçenekler (sırayla): Bugün | Dün | Son 7 gün | Son 30 gün | Son 2 ay | Son 3 ay | Bu ay | Geçen ay | Özel. "Özel"e tıklamak görünür bir şey değiştirmedi (yalnızca takvimle seçim moduna işaret ediyor; seçili vurgu görülmedi).
  - Sağ üstte özet satırı: "gg Aaa → gg Aaa · N gün" (seçim değiştikçe anlık güncellenir).
  - İki ay yan yana: her birinin üstünde ay açılır listesi + yıl açılır listesi; en solda ‹ ve en sağda › ok düğmeleri (iki ayı birlikte kaydırır). Haftalar Pazartesi başlıyor (Pt Sa Ça Pe Cu Ct Pz). Önceki/sonraki aya taşan günler soluk.
  - Bugün: dolgu olmayan ama arka planı hafif vurgulu kutu. Gelecek günler PASİF DEĞİL (bugünden sonraki bir gün bitiş olarak seçilebildi).
  - Aralık vurgusu: başlangıç ve bitiş günleri dolu mor yuvarlatılmış kare; aradaki günler hafif koyu şerit (hafta satırı boyunca kesintisiz bant). Fareyle gezinirken üzerine gelinen gün çerçeveli görünüyor (önizleme bandı yok).
  - Saat alanı YOK (yalnızca gün seçimi).
  - Alt şerit: "Temizle" (sol) | mor "Uygula" (sağ).
- Seçim davranışı (adım adım gözlem):
  1. Mevcut aralık (ör. ayın 1'i → dün) açıkken, başlangıçtan SONRAKİ bir güne tıklanınca yeni seçim başlamıyor; yalnızca BİTİŞ o gün oluyor (başlangıç korunuyor).
  2. Başlangıçtan ÖNCEKİ bir güne tıklanınca o gün yeni BAŞLANGIÇ oluyor (bitiş korunuyor), sonraki tıklama yeni BİTİŞ oluyor.
  3. Her tıklamada adres çubuğu (date_from / date_to, yyyy-aa-gg) ve sayfa verisi ANINDA güncelleniyor; "Uygula"ya basmadan rapor yenileniyor. "Uygula" yalnızca kutuyu kapatıyor gibi.
  4. Önceki aya gidildiğinde iki bölme kayıyor (sol: önceki ay, sağ: mevcut ay); seçim aylar arası yapılabiliyor.
- Uygula sonrası: düğme metni "gg Aaa yyyy → gg Aaa yyyy", başlık altındaki "Aralık:" metni gg/aa/yyyy biçiminde güncelleniyor; aralık adreste date_from ve date_to parametreleriyle tutuluyor (sayfa paylaşılabilir/yenilenebilir).
- ✕ (temizle): parametreler adresten kalkıyor, düğme "Tarih seçin" yer tutucusuna dönüyor; rapor varsayılan aralıkla (son 30 gün, düne kadar) yeniden yükleniyor. İlk açılıştaki varsayılan ise "bu ay başı → dün" idi (iki varsayılan tutarsız).
- 92 günden uzun aralık denenmedi (uyarı davranışı görülmedi).

## 6. "Rehber · N dk" düğmesi ve etkileşimli tur — örnek: Personel İndirimleri (/staff-discounts, "Personel puanlarını kullan", 4 adım)
- Yazıcılar'da düğme yoktu; turu yalnızca vurgulayan, hiçbir şey oluşturmayan bir sayfada (Personel İndirimleri, salt okuma) çalıştırdım.
- Düğme (başlık yanında): oynat simgesi + "Rehber · 1 dk"; sağ üst köşesinde küçük mor nokta = "Bitirilmemiş rehber var". Üzerine gelince ipucu: "Nasıl yapılır: <rehber adı> · ~N dk".
- Tıklayınca önce küçük bir tanıtım kutusu (popover) açılır: rehber adı (kalın) | bir-iki cümlelik açıklama | "~N dk" | mor "Başlat" düğmesi + metin düğmesi "Atla". (Atla → rehberler listesinde "Atlandı" durumu, 09 dosyasına bakınız.)
- Başlat sonrası tur:
  - Sayfanın geri kalanı karartılıyor, hedef öğe (ör. bir özet kartı) açık renkte "spot" çerçeveyle öne çıkıyor; tur sırasında başlıktaki Rehber düğmesi gizleniyor.
  - Hedefin yanında/altında küçük kutu: başlık (hedef öğenin adı) | sağ üstte ✕ ("Turu kapat") | tek cümlelik açıklama | sol altta ilerleme "n / N" | sağ altta mor "İleri" (son adımda "Bitir").
  - "Geri" düğmesi YOK; adım atlama/nokta göstergesi yok; klavye kısayolu görülmedi.
  - Adımlar arasında 1–2 sn geçiş var; bir adımda karartma/spot olmadan yalnızca kutu göründü (boş durum alanını işaret eden adım).
  - Bu rehberin 4 adımı: (1) Kalan puan kartı — kullanılabilir puan bakiyesi; (2) Günlük puan kartı — günlük hak ve her sabah tamamlanma kuralı; (3) Boş durum alanı — neden ürün görünmediğinin açıklaması (veri yokken boş duruma uyarlanmış metin: tur içeriği sayfanın durumuna göre değişiyor); (4) "Hepsi bu" — ürünün ödeme ekranında personel puanı seçilerek alınacağı bilgisi, düğme "Bitir".
  - Hiçbir adım bir şey oluşturmayı/değiştirmeyi istemedi.
- Bitirince: düğme etiketsiz küçük bir oynat simgesine dönüşüyor, mor nokta kalkıyor; üzerine gelince ipucunda rehber adı + "✓ Tamamlandı". Yani tamamlanma kullanıcı/hesap bazında hatırlanıyor (Rehberler sayfasında da "Tekrar" olarak görünmesi beklenir). Simgeye tıklanırsa tur tekrar başlatılabilir (denenmedi).

## 7. Menü dışı sayfalar (bu oturumda ulaşılan)
- /pos-settings/receipt-templates/<şablon-id> — Adisyon ve Mutfak fişi editörleri (yeni şablon oluşturunca ya da listede ada tıklayınca).
- /franchises/daily-report?restaurant_ids=[…]&date_from=…&date_to=… — "Günlük Şube Raporu" (Ciro tablosundaki şube adı bağlantısı); tek işletme hesabında "yalnızca merkez ofis" kilidi.
- Numaratör TV ekranı — eski uygulama alan adında (kardoapp) "siparis-durumu/<gizli anahtar>" sayfası (⋯ › "Bağlantıyı yeni sekmede aç" ya da düzenle çekmecesindeki adres). Pasif kayıtta düz "Not found" metni.

## Menü dışı sayfalar
- /pos-settings/receipt-templates/<şablon-id> (Adisyon / Mutfak editörü) — "+ Yeni Şablon" sonrası otomatik, ya da şablon adına tıklayarak.
- /franchises/daily-report — Ciro › şube adı bağlantısı.
- kardoapp alan adı › siparis-durumu/<anahtar> — Numaratör ekranı TV sayfası.

## Görülemeyenler
- Numaratör TV ekranının aktif hâldeki yerleşimi (Sırada / Hazırlanıyor / Hazır sütunları, başlık, tema renkleri, boş durum, ses): deneme kaydı talimat gereği PASİF açıldı; pasif bağlantı yalnızca "Not found" veriyor.
- Numaratör: "Bağlantıyı kopyala" sonucu (pano bildirimi), "Bağlantıyı yenile" onayı/sonucu, "Sil" onayı, satır içi Aktif anahtarının davranışı — hiçbiri tıklanmadı.
- Fiş şablonları: aynı türde ikinci şablon olduğunda aktif seçimi (ikinci şablon açılmadı), "Kopyala" sonucu, "Varsayılana Dön" onayı; Sil pasif olduğu için onay penceresi de görülemedi; Kaydet sonrası gerçek baskı.
- Logo bloğunun gerçek logo görseli (yükleme alanı şablonda yok; nereden geldiği görülmedi).
- Günlük Şube Raporu içeriği (merkez ofis/franchise hesabı gerekiyor).
- Tarih seçicide 92 günü aşan seçim davranışı.
- Yazıcılar sayfasında Rehber düğmesi yok; tur başka sayfada incelendi.

## Sorulacak
1. "DENEME - SİL Adisyon Şablon" ve "DENEME - SİL Mutfak Şablon" türlerinin TEK şablonu olarak oluştu ve otomatik "Aktif" rozeti aldı; listede Sil pasif. POS'ta adisyon ve mutfak fişleri artık bu fabrika şablonlarıyla basılıyor olabilir (önceden şablon yoktu). Onur bunları kontrol etsin; silme/pasifleştirme için ne yapılacağı (silme yetkimiz yok; aktif tek şablon silinemiyor gibi).
2. "DENEME - SİL KDS" (Mutfak Ekranı türü yazıcı) açıldı; ürün/kategori yönlendirmesinde ya da KDS akışında görünür olabilir. Arşivlensin mi? (Arşivle'ye basmadık.)
3. Numaratör TV ekranının yerleşimini görmek için "DENEME - SİL Numaratör" kaydı geçici olarak Aktif yapılsın mı? (Ekran bağlantısı gizli anahtar içeriyor; açılırsa bağlantıyı bilen herkes görebilir.)
4. Aynı fiş türünde birden fazla şablon olduğunda aktif şablonun nasıl seçildiğini görmek için ikinci bir deneme şablonu (Kopyala ile) açılsın mı?
5. Günlük Şube Raporu için merkez ofis/franchise yetkili bir hesapla bakılabilir mi?
6. Panelde "Satış Adetleri" raporunda satış verisi göründü (hesap "kapanmış satış yok" diye tanımlanmıştı) — bilgi amaçlı; tutar yazılmadı.

DURUM-NOTU: Bu dosyanın ilk satırı tamamlandığında "DURUM: tamam" yapıldı.
