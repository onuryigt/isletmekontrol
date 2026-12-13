DURUM: tamam

# POS Satış Ayarları — yeni panel envanteri (ajan: pos-satis-ayarlari)

Okuma tarihi: 13 Aralık 2026. Tüm metin kendi cümlelerimle; gerçek veri yazılmadı.

### Bölümler / Masalar — /venue/sections
- Menü yolu: POS Ayarları › Bölümler / Masalar. Breadcrumb: Gösterge Paneli › POS Ayarları › Bölümler / Masalar.
- Amaç: Oturma alanlarını (bölüm) ve bunların içindeki masaları tanımlamak, bölüm başına ızgara (grid) tabanlı kroki çizmek.
- Üst düğmeler / işlemler: başlıkta kayıt sayısı parantez içinde ("Bölümler / Masalar (n)"); "Rehber · 3 dk" düğmesi (adım adım rehber, konusu "Masa düzeni", ~3 dk; üstünde bitirilmemiş rehber noktası) — açılmadı; "Arşivi Göster" anahtarı; mor "Bölüm Ekle" düğmesi. Alt başlık: oturma alanlarını ve masalarını yönetme açıklaması.
- Filtreler: yalnızca "Arşivi Göster" anahtarı (kapalı varsayılan; açılınca adres çubuğuna show_archive=true ekleniyor; arşivli bölüm yoksa liste değişmiyor). Arama kutusu yok.
- Sekmeler / görünüm seçenekleri: yok.
- Tablo: sütunlar — (sürükleme tutamağı) | Oturma Alanı Adı (sıralama okuyla sıralanabilir) | Satır x Sütun Sayısı (ör. "5 × 10") | İşlemler. Satırlar sürükle-bırakla elle sıralanabiliyor ("Sürükleyerek sırala" tutamağı; klavye ile boşluk tuşuyla da taşınabilir). Satır işlemleri: göz simgesi "Detayları göster" (bölüm detay sayfası), ızgara simgesi "Tasarımı düzenle" (kroki tasarımcısı), "…" menüsü: Düzenle, Arşivle (kırmızı). Bölüm adı da bağlantı, detay sayfasını açar. Yeni bölüm listenin en üstüne ekleniyor.
- Toplu işlemler / dışa aktarma / sayfalama: yok (tek tablo, sayfalama görünmedi).
- Boş durum: görülmedi (hesapta bölüm var).
- Ekle formu (sağdan açılan çekmece "Yeni Bölüm"): Oturma Alanı Adı | metin | zorunlu | yer tutucu "Oturma alanı adı" | boş gönderimde "Oturma Alanı Adı zorunludur". Düğmeler: İptal, Oluştur (+ sağ üstte kapatma ×). Izgara boyutu formda sorulmuyor; yeni bölüm varsayılan 5 × 10 ile oluşuyor.
- Düzenle formu (çekmece "Bölümü Düzenle"): yalnız Oturma Alanı Adı; düğmeler İptal, Kaydet.
- Arşivle: "…" menüsünde ve detay sayfası başlık menüsünde var; deneme kaydında da basılmadı (onay penceresi olup olmadığı görülmedi).
- Kaydet sonrası davranış: sağ üstte yeşil bildirim "Bölüm oluşturuldu"; çekmece kapanır, liste yenilenir, sayaç artar.

#### Bölüm detay sayfası — /venue/sections/{id}
- Ulaşım: bölüm adına tıklama veya göz simgesi. Breadcrumb'a bölüm adı eklenir; solda geri oku; başlığın yanında "Rehber · 3 dk" (konu: bölümün yerleşimini çiz); sağ üstte "…" menüsü: Düzenle, Arşivle. Alt başlık: bölüme ait masaları yönetme.
- "Yerleşim" kartı: "Tasarımı düzenle" düğmesi (tasarımcıya gider); "Grid boyutu" satırı (ör. 5 × 10) ve "Düzenle" düğmesi; "POS'ta tasarım modu" anahtarı (açıklama: POS ekranında düz masa listesi yerine tasarım ızgarasını gösterir; varsayılan kapalı; deneme bölümünde de değiştirilmedi).
- "Grid boyutunu düzenle" penceresi: "Satır × Sütun" açılır listesi, seçenekler 5 × 8, 5 × 10 (varsayılan), 8 × 10, 10 × 10, 8 × 13, 13 × 21; düğmeler İptal, Kaydet, ×.
- "Masalar (n)" kartı: "Rehber · 3 dk" (masa düzeni), "Arşivi Göster" anahtarı, "Toplu Ekle", "Masa Ekle".
  - Boş durum: sandalye simgesi, "Henüz masa yok" ve ortada "Masa Ekle" düğmesi.
  - Tablo: (sürükleme tutamağı) | Masa Adı | Durum (rozet; yeni masa "Boş") | İşlemler ("…": Düzenle, Arşivle). Satırlar sürüklenerek sıralanır.
  - "Yeni Masa" çekmecesi: Masa Adı | metin | zorunlu | yer tutucu "Masa adı" | boş gönderimde "Masa Adı zorunludur". Düğmeler İptal, Oluştur. Başarıda "Masa oluşturuldu" bildirimi.
  - "Masayı Düzenle" çekmecesi: yalnız Masa Adı; İptal, Kaydet.
  - "Toplu masa oluştur" penceresi: açıklama — bir bölümde birden çok masayı tek seferde oluşturur, masalar otomatik adlandırılır; alan "Masa Adedi" (sayı, varsayılan 5); İptal, Oluştur. (Otomatik adlar DENEME ile başlamayacağı için gönderilmedi.)
  - Masa özelliklerinde kapasite/sandalye, QR, garson, minimum tutar gibi alanlar YOK; sandalye sayısı ve şekil yalnızca tasarımcıda masa yerleşimi olarak tutuluyor. Masa başına QR bu sayfada görünmedi (QR Menü modülünde olabilir).

#### Kroki tasarımcısı — /venue/sections/{id}/designer
- Ulaşım: listede ızgara simgesi veya detayda "Tasarımı düzenle". Breadcrumb sonu "Tasarım görünümü"; başlık altında "Tasarım görünümü · 5 × 10"; geri oku ("Bölüme dön").
- Üst sağ: "POS'ta tasarım modu" anahtarı, "Ayarlar" (aynı "Grid boyutunu düzenle" penceresi), "Tasarımı kaydet" (değişiklik yokken pasif; kaydedince "Tasarım kaydedildi" bildirimi).
- "Aksesuarlar" paneli: 10 simge — Şemsiye, Kasa, Kapı (açık), Havuz, Yangın söndürücü, Kapı (kapalı), Palet, Bölücü (yatay), Bölücü (dikey), Tuvalet. Simgeye tıklayınca "Yerleştirmek için bir hücreye tıklayın: <ad>" ipucu ve "Yerleştirmeyi iptal et" bağlantısı çıkar; sonra ızgarada hücreye tıklanarak yerleştirilir.
- "Masalar (n)" paneli: yerleşmemiş masalar çip olarak listelenir; ipucu: masayı sürükleyip hücreye bırakın. Hepsi yerleşince "Yerleştirilmemiş masa yok…" iletisi ve "Masa Ekle", "Toplu Ekle" düğmeleri.
- Izgara: satır × sütun hücreler (her hücre erişilebilir adla "Hücre, sütun X, satır Y"). Yerleşmiş öğe seçilince üstünde kalem (düzenle) ve çöp kutusu (ızgaradan kaldır) simgeleri, sağ altta boyut tutamağı çıkar. Masa kutusunda ad ve sandalye sayısı görünür.
- "Masa yerleşimini düzenle" penceresi: Genişlik (hücre) sayı, varsayılan 1 | Yükseklik (hücre) sayı, 1 | Sandalye sayı, varsayılan 4 | Görünüm radyo: Dikdörtgen (varsayılan) / Daire | Masa açılır listesi (bu hücreye hangi masa bağlı) | İptal, Güncelle, ×.
- "Aksesuarı düzenle" penceresi: aksesuar adı (salt okunur), Genişlik (hücre), Yükseklik (hücre), Görünüm Dikdörtgen/Daire; İptal, Güncelle.
- Deneme bölümünde masa 1. hücreye, bir şemsiye ızgaraya yerleştirildi ve kaydedildi.
- İlişkiler / geçişler: masalar POS satış ekranında bölüm sekmeleri altında kullanılır; "Masa Raporları" (/reports/table-summary) ve "Masa Renkleri" ile ilişkili. Bölüm ve masa ekranlarında POS cihazı/yazıcı ataması görünmedi.
- Menü dışı alt sayfalar: /venue/sections/{id} (detay), /venue/sections/{id}/designer (tasarımcı).
- Görülemeyen / sorulacak: Arşivle onay metni (tıklanmadı); "Rehber" turlarının içeriği (açılmadı); toplu masa adlandırma kalıbı (gönderilmedi).

### Masa Renkleri — /pos-settings/table-color-timers
- Menü yolu: POS Ayarları › Masa Renkleri. Sayfa başlığı "Masa Renk Zamanlayıcıları (n)".
- Amaç: Masa açıldıktan belirli dakika sonra POS'ta masanın hangi renge döneceğini tanımlamak (bekleme süresine göre renk uyarısı).
- Üst düğmeler / işlemler: mor "Zamanlayıcı Ekle".
- Filtreler / sekmeler / arama / dışa aktarma / sayfalama: yok.
- Boş durum: palet simgesi, "Henüz masa renk zamanlayıcısı eklenmemiş" iletisi ve "Zamanlayıcı Ekle" düğmesi (hesapta kayıt yok).
- Tablo: hesapta kayıt olmadığı için liste/sütunlar görülemedi.
- Ekle formu (çekmece "Yeni Masa Renk Zamanlayıcısı"):
  - Renk | renk seçici kutu + hex metin alanı | zorunlu görünüyor | varsayılan yeşil bir ton | yardım: hex biçiminde (#RRGGBB) renk kodu girin.
  - Süre (dakika) | sayı | zorunlu görünüyor | yer tutucu "Örn. 15", varsayılan 0 | yardım: masa açıldıktan kaç dakika sonra bu renge bürüneceği.
  - Ad alanı YOK. Düğmeler: İptal, Oluştur, ×.
- Deneme kaydı AÇILMADI: formda ad alanı olmadığı için "DENEME - SİL" adlı kayıt oluşturulamıyor, ve kayıt tüm masaları POS'ta etkileyen genel bir ayar. Boş form doğrulaması da bu yüzden denenmedi (varsayılan 0 ile kayıt oluşabilirdi).
- Kaydet sonrası / satır işlemleri / düzenleme penceresi: görülemedi.
- İlişkiler: POS masa ekranındaki masa renkleri; Bölümler / Masalar.
- Görülemeyen / sorulacak: liste görünümü, satır işlemleri, düzenle/sil pencereleri (kayıt yok, ad alanı olmadığından deneme açılamadı).

### Kampanyalar — /campaigns/pos-campaigns
- Menü yolu: POS Ayarları › Kampanyalar. Başlık "Kampanyalar (n)", alt başlık: promosyon kampanyalarını ve koşullarını yönetme.
- Amaç: Belirli tarih/saat aralığında geçerli, "X ürün alana Y ürün indirimli" tarzı koşullu POS promosyonları tanımlamak. (Üst menüdeki "Kampanya" = abonelik teklifi; bu sayfayla ilgisi yok.)
- Üst düğmeler / işlemler: "Arşivi Göster" anahtarı, mor "Kampanya Ekle".
- Filtreler: yalnız "Arşivi Göster". Arama, sekme, dışa aktarma, sayfalama yok.
- Boş durum: megafon simgesi, "Henüz kampanya yok", ortada "Kampanya Ekle".
- Tablo: Kampanya Başlığı (sıralanabilir) | Kampanya Açıklaması (boşsa "—") | Tarih Aralığı (sıralanabilir; "gg Aaa yyyy ss:dd → gg Aaa yyyy ss:dd") | Günlük Saatler (sıralanabilir; saat yoksa "Tüm gün") | İşlemler: göz simgesi (detay) ve "…" menüsü: Düzenle, Sil (kırmızı).
  - Not: deneme kaydında listede başlangıç saati 00:30, detay sayfasında 00:00 göründü (saat dilimi/yuvarlama tutarsızlığı olabilir).
- Sil onay penceresi: başlık "Kampanyayı sil", metin: "<ad>" silinsin mi?; düğmeler İptal, Sil (kırmızı). (İptal edildi.) Bu sayfada arşiv değil kalıcı silme var, buna rağmen "Arşivi Göster" anahtarı da duruyor.
- Ekle formu (çekmece "Yeni Kampanya"):
  - Kampanya Başlığı | metin | zorunlu | yer tutucu "Kampanya adı" | boşsa "Kampanya Başlığı zorunludur".
  - Kampanya Açıklaması | çok satırlı metin | isteğe bağlı.
  - Başlangıç Tarihi | tarih+saat seçici | isteğe bağlı (boş gönderimde hata çıkmadı) | yer tutucu "Tarih ve saat seçin".
  - Bitiş Tarihi | tarih+saat seçici | isteğe bağlı.
  - Tarih seçici: ay başlığı ve ileri/geri okları, Pt–Pz haftalık takvim, saat:dakika kutuları, "Şimdi", "Bugün", "Temizle" düğmeleri; seçili değerin yanında × ile temizleme. Bitiş takviminde başlangıçtan önceki günler pasif.
  - Günlük Saat Aralığı | iki saat kutusu (başlangıç – bitiş, "--:--") | isteğe bağlı | yardım: ikisi boşsa tüm gün geçerli; başlangıç bitişten büyükse aralık gece yarısını aşar (ör. 22:00–02:00); saatler restoranın yerel saati.
  - Aktif/pasif anahtarı, şube, kanal (masa/paket), müşteri grubu, kullanım limiti gibi alanlar YOK.
  - Düğmeler: İptal, Oluştur. Başarıda "Kampanya oluşturuldu" bildirimi, liste yenilenir (detaya gitmez).
- Düzenle formu (çekmece "Kampanyayı Düzenle"): Ekle ile aynı alanlar; İptal, Kaydet.

#### Kampanya detay sayfası — /campaigns/pos-campaigns/{id}
- Breadcrumb: … › Kampanyalar › <kampanya adı>; geri oku; sağ üstte "…" menüsü: Düzenle, Sil.
- "Tarih Aralığı" kartı: başlangıç → bitiş.
- "Kampanya Koşulları (n)" kartı: mor "Koşul Ekle"; boşken "Henüz koşul eklenmemiş". Her koşul satırında: başlık, özet ("<miktar> <Ürün/Kategori> → <miktar> <Ürün/Kategori>"), indirim rozeti (tutar ise "-<değer>", yüzde ise yüzde gösterimi beklenir), "…" menüsü: Düzenle, Sil.
- Kural kurucu (çekmece "Yeni Kampanya Koşulu" / "Kampanya Koşulunu Düzenle"), adım adım:
  1. Kampanya Başlığı (koşulun adı) | metin | zorunlu | boşsa "Kampanya Başlığı zorunludur".
  2. "İpucu" kutusu: örnekle anlatım — birincil üründe miktar ve ürün/kategori, ikincil üründe miktar ve ürün/kategori seçilip indirim türü ve değeri girilir; koşullar sağlanınca indirim POS'ta otomatik uygulanır.
  3. İndirim Türü | radyo: Tutar (varsayılan) / Yüzde.
  4. İndirim Tutarı (Yüzde seçilince yüzde değeri) | sayı | zorunlu, 0 kabul edilmiyor | hata: "İndirim tutarı veya indirim yüzdesinden birini girin." | varsayılan 0.
  5. "Birincil Ürün" grubu (tetikleyen alım): Miktar | sayı | varsayılan 1; Ürün Türü | radyo Ürün / Kategori (varsayılan Kategori); türe göre "Kategoriler" (çoklu seçim, "Kategori seç", hata "En az bir kategori seçin.") veya "Ürünler" (çoklu seçim, arama kutulu, onay kutulu liste, seçilenler çip olarak, "Ürün seç").
  6. "İkincil Ürün" grubu (indirimin uygulanacağı ürün): aynı alanlar (Miktar, Ürün Türü, Kategoriler/Ürünler) ve aynı doğrulamalar.
  7. İptal / Oluştur (düzenlemede Kaydet). Başarıda "Koşul oluşturuldu" bildirimi, çekmece kapanır, koşul listeye eklenir.
- Yani tek "kampanya türü" var: birincil ürün/kategori alımına bağlı ikincil ürün/kategori indirimi (Tutar veya Yüzde). Kampanya başına birden çok koşul eklenebilir. Ayrı tür seçimi (sepet toplamı, X al Y öde, hediye ürün vb.) yok.
- İlişkiler: ürün ve kategori listeleri Menü Yönetimi'nden gelir; POS'ta otomatik indirim olarak uygulanır; raporlarda "İndirim Raporları" ile ilişkili olabilir (doğrulanmadı).
- Menü dışı alt sayfa: /campaigns/pos-campaigns/{id}.
- Görülemeyen / sorulacak: aktif/pasif yapma yolu yok — deneme kampanyası geçmişte kalan bir saat aralığıyla (bugün 00:00–01:00) etkisiz bırakıldı.

### Happy Hour — /discounts/happy-hours
- Menü yolu: POS Ayarları › Happy Hour. Başlık "Happy Hour (n)", alt başlık: haftalık programlı yüzde/tutar indirimleri.
- Amaç: Belirli tarih aralığında, haftanın seçili günlerinde belirli saatlerde seçili ürün/kategorilere otomatik yüzde veya tutar indirimi.
- Üst düğmeler: mor "Happy Hour Ekle". Arşiv anahtarı, filtre, arama, sekme, dışa aktarma, sayfalama yok.
- Boş durum: saat simgesi, "Henüz happy hour yok", ortada "Happy Hour Ekle".
- Tablo: Başlık (sıralanabilir) | Tarih Aralığı (sıralanabilir; "gg Aaa yyyy → gg Aaa yyyy") | İndirim (rozet, yüzdede "%n") | Günler (seçili günlerin kısaltma rozetleri, ör. "Sal") | İşlemler "…": Düzenle, Sil (kırmızı). Satır tıklanınca detay sayfası açılmıyor.
- Sil onay penceresi: başlık "Happy hour sil", metin: "<ad>" silinsin mi?; İptal, Sil (iptal edildi).
- Ekle formu (çekmece "Yeni Happy Hour"; düzenlemede "Happy Hour Düzenle", düğme Kaydet):
  - Başlık | metin | zorunlu | yer tutucu "Happy hour adı" | "Başlık zorunludur".
  - Başlama Tarihi | tarih seçici (yalnız gün, saat yok; "Bugün", "Temizle") | zorunlu | "Başlama Tarihi zorunludur".
  - Bitiş Tarihi | tarih seçici | zorunlu | "Bitiş Tarihi zorunludur"; başlangıçla aynı gün kabul edilmiyor: "Bitiş, başlangıçtan önce olamaz" (aynı gün için de bu ileti çıkıyor).
  - İndirim Türü | açılır liste: Yüzde İndirimi (varsayılan) / Tutar İndirimi.
  - İndirim Yüzdesi (Tutar seçilince tutar alanı) | sayı | varsayılan 0.
  - Ürün veya Kategori | açılır liste: Ürün / Kategori (varsayılan Kategori).
  - Kategoriler veya Ürünler | arama kutulu çoklu seçim (onay kutulu liste, seçilenler çip).
  - Haftalık Program | 7 satır (Pazar, Pazartesi, Salı, Çarşamba, Perşembe, Cuma, Cumartesi); her satırda onay kutusu + başlangıç saati (varsayılan 09:00) + bitiş saati (varsayılan 17:00).
  - Aktif/pasif anahtarı YOK.
  - Düğmeler: İptal, Oluştur. Başarıda "Happy hour oluşturuldu" bildirimi, liste yenilenir.
- İlişkiler: ürün/kategori Menü Yönetimi'nden; POS'ta otomatik indirim; "İndirim Raporları" ile ilişkili olabilir.
- Görülemeyen / sorulacak: aktif/pasif yapma yolu yok; deneme kaydı tarih aralığında bulunmayan bir güne (Salı) bağlanarak etkisiz bırakıldı.

### Süreli İndirimler — /discounts/timed-discounts
- Menü yolu: POS Ayarları › Süreli İndirimler. Başlık "Süreli İndirimler (n)", alt başlık: tarih aralığına göre otomatik uygulanan indirimler.
- Amaç: Başlangıç ve bitiş tarih+saati arasında seçili ürün/kategorilere otomatik yüzde veya tutar indirimi (haftalık program yok; Happy Hour'dan farkı bu).
- Üst düğmeler: mor "İndirim Ekle". Arşiv anahtarı, filtre, arama, sekme, dışa aktarma, sayfalama yok.
- Boş durum: yüzde simgesi, "Henüz süreli indirim yok", ortada "İndirim Ekle".
- Tablo: Başlık (sıralanabilir) | Dönem (sıralanabilir; "gg Aaa yyyy ss:dd → gg Aaa yyyy ss:dd") | İndirim (rozet "%n" ya da tutar) | Ürün veya Kategori (rozet "Ürün"/"Kategori") | İşlemler "…": Düzenle, Sil. Detay sayfası yok.
- Sil onay penceresi: başlık "İndirimi sil", metin: "<ad>" silinsin mi?; İptal, Sil (iptal edildi).
- Ekle formu (çekmece "Yeni Süreli İndirim"; düzenlemede aynı alanlar + Kaydet):
  - Başlık | metin | zorunlu | yer tutucu "İndirim adı" | "Başlık zorunludur".
  - Başlama Tarihi | tarih+saat seçici (saat:dakika, Şimdi/Bugün/Temizle) | zorunlu | "Başlama Tarihi zorunludur".
  - Bitiş Tarihi | tarih+saat seçici | zorunlu | "Bitiş Tarihi zorunludur"; takvimde başlangıçtan önceki günler pasif.
  - İndirim Türü | açılır liste: Yüzde İndirimi (varsayılan) / Tutar İndirimi.
  - İndirim Yüzdesi / Tutarı | sayı | varsayılan 0.
  - Ürün veya Kategori | açılır liste Ürün / Kategori (varsayılan Kategori).
  - Kategoriler / Ürünler | arama kutulu çoklu seçim.
  - Aktif/pasif anahtarı YOK. İptal, Oluştur. Başarıda "İndirim oluşturuldu" bildirimi.
- İlişkiler: Menü Yönetimi (ürün/kategori), POS otomatik indirim.
- Görülemeyen / sorulacak: pasif yapma yolu yok; deneme kaydı geçmişte kalan bir pencereyle (bugün 00:00–01:00) etkisiz bırakıldı.


---

### İndirim Türleri — /pos-settings/discount-types

- **Menü yolu:** POS Ayarları > İndirim Türleri (/pos-settings/discount-types)
- **Amaç:** POS'ta adisyona uygulanabilecek hazır indirim türlerini (ör. yaşlı/öğrenci indirimi) tanımlamak.
- **Üst düğmeler:** "Arşivi Göster" anahtarı (açılınca adrese show_archive=true eklenir, arşivlenmiş kayıtlar listeye katılır), "+ İndirim Türü Ekle".
- **Başlık:** "İndirim Türleri (N)" — kayıt sayısı başlıkta; alt başlık POS için indirim türlerini yönetme açıklaması.
- **Filtreler / arama:** Yok (yalnız arşiv anahtarı).
- **Tablo sütunları:** Adı (sıralanabilir), Türü (rozet: Yüzde / Birim; sıralanabilir), Miktar (yüzde ise "%" ekiyle; sıralanabilir), İşlemler ("…" menüsü).
- **Satır işlemleri:** Düzenle, Arşivle. (Arşivle tıklanmadı; onay penceresi metni görülmedi.)
- **Toplu işlem / dışa aktarma / sayfalama:** Görülmedi.
- **Boş durum:** Yüzde simgesi, "Henüz indirim türü eklenmemiş" metni ve "+ İndirim Türü Ekle" düğmesi.
- **Ekle formu (sağdan açılan çekmece "Yeni İndirim Türü"):**
  - Adı — metin, zorunlu, örnek yer tutucu (yaşlı indirimi). Boş gönderimde "Ad zorunludur".
  - İndirim Türü — açılır liste: Yüzde (varsayılan), Birim.
  - Miktar — sayı (adımlayıcılı), yer tutucu örnek sayı.
  - Aktif/pasif anahtarı yok. Düğmeler: İptal, Oluştur.
- **Düzenle formu:** "İndirim Türünü Düzenle" başlıklı aynı çekmece; alanlar aynı; düğmeler İptal, Kaydet.
- **Kaydet sonrası:** Sağ üstte "İndirim türü oluşturuldu" bildirimi; çekmece kapanır, satır listeye eklenir.
- **Detay sayfası:** Yok.
- **İlişkiler:** POS satış ekranında adisyona indirim uygularken seçilen tür olduğu varsayılıyor (POS tarafı görülmedi).
- **Menü dışı alt sayfa:** Yok.
- **Test kaydı:** "DENEME - SİL İndirim Türü" (Yüzde, 1).
- **Görülemeyen / sorulacak:** Arşivle onay metni; arşivden geri alma işlemi (arşivde kayıt olmadığı için görülemedi); Birim türünde para birimi gösterimi.

---

### Ödeme Yöntemleri — /pos-settings/payment-methods

- **Menü yolu:** POS Ayarları > Ödeme Yöntemleri (/pos-settings/payment-methods)
- **Amaç:** POS satış ekranında ödeme alırken seçilebilecek ödeme yöntemlerini ve her birinin POS cihazı / yazdırma / para çekmecesi davranışını tanımlamak.
- **Üst düğmeler:** "Arşivi Göster" anahtarı, "+ Ödeme Yöntemi Ekle".
- **Başlık:** "Ödeme Yöntemleri (N)", alt başlık POS'ta kullanılan ödeme yöntemlerini yönetme açıklaması.
- **Filtreler / arama:** Yok.
- **Tablo sütunları:** Sürükleme tutamacı (satır sırası sürükle-bırak ile değiştirilebiliyor gibi; denenmedi), Ad (sıralanabilir), Ödeme Türü (POS ödeme tipi; seçilmemişse "—"), İşlemler ("…").
- **Varsayılan kayıtlar (yapı):** Nakit, Kredi Kartı ve "Sistem" rozetli bir "Ödenmez" yöntemi. Sistem yönteminin adı değiştirilemez (düzenleme çekmecesinde "Bu sistem ödeme yöntemidir. Adı değiştirilemez." açıklaması, ad alanı kilitli).
- **Satır işlemleri:** Düzenle, Arşivle (sistem satırında da aynı iki seçenek görünüyor).
- **Toplu işlem / dışa aktarma / sayfalama:** Görülmedi.
- **Ekle formu (çekmece "Yeni Ödeme Yöntemi"):**
  - Ödeme Yöntemi — metin, zorunlu (örnek yer tutucu "Nakit"); boş gönderimde alanda "Ad zorunludur" ve sağ üstte "Lütfen işaretli alanları kontrol edin." bildirimi.
  - Pos Ödeme Tipi — açılır liste: Seçim yok (varsayılan), Nakit, Kredi Kartı, Mobil, Multinet, Sodexo. Multinet ve Sodexo seçeneklerinin altında "POS cihazına kurulu uygulama gerektirir" notu. Alanın altında seçime göre değişen açıklama ("Seçim yok" iken: bu yöntemle alınan ödeme POS cihazına gönderilmez).
  - Pos Çıktısı Alınacak Mı? — anahtar (varsayılan kapalı).
  - Ödemeden sonra para çekmecesini aç — anahtar (varsayılan kapalı).
  - Para Üstü Hesaplayıcı Göster — anahtar (varsayılan kapalı).
  - Entegrasyon olmadan kapatılabilsin — anahtar (varsayılan açık), açıklama: kart terminali gibi entegrasyona ulaşılamasa bile POS bu yöntemle ödemeyi tamamlayabilir.
  - Aktif/pasif anahtarı yok. Düğmeler: İptal, Oluştur.
- **Düzenle formu:** "Ödeme Yöntemini Düzenle" başlıklı aynı çekmece; düğmeler İptal, Kaydet. (Yalnız açılıp bakıldı, İptal ile kapatıldı; gerçek kayıt değiştirilmedi.)
- **Detay sayfası:** Yok.
- **İlişkiler:** POS satış ekranındaki ödeme alma adımı; POS cihazı / ödeme terminali entegrasyonları; yemek kartı (Multinet, Sodexo) uygulamaları; ciro/ödeme raporları.
- **Menü dışı alt sayfa:** Yok.
- **Test kaydı:** Oluşturulmadı. Aktif/pasif anahtarı olmadığından yeni yöntem doğrudan canlı POS ödeme ekranında görünecek ve personel yanlışlıkla seçebilecekti (Sorulacak listesine eklendi).
- **Görülemeyen / sorulacak:** Arşivle onay metni; sürükle-bırak sıralamanın POS'taki sıraya etkisi; Pos Ödeme Tipi seçilince açıklama metninin nasıl değiştiği (doğrulama sonrası yerleşim kaydığı için okunamadı).

---

### Paket Servis Adresleri — /delivery-addresses

- **Menü yolu:** POS Ayarları > Paket Servis Adresleri (/delivery-addresses)
- **Amaç:** Paket servis müşterilerini ve her müşterinin bir veya birden çok teslimat adresini tutmak (POS'ta paket sipariş açarken müşteri/adres seçimi için).
- **Üst düğmeler:** "XLSX İndir" (dışa aktarma, tıklanmadı), "Yeni Müşteri".
- **Başlık:** "Paket Servis Adresleri (N)", alt başlık "paket servis müşteri adresleri".
- **Arşiv anahtarı:** Yok (diğer POS ayar sayfalarından farklı).
- **Filtreler / arama / tablo sütunları:** Kayıt olmadığı için tablo görülemedi.
- **Boş durum:** Konum simgesi, "Henüz teslimat adresi yok" metni ve "Yeni Müşteri" düğmesi.
- **Ekle formu (çekmece "Yeni Paket Servis Müşterisi"):**
  - Ad Soyad — metin, zorunlu ("Ad soyad zorunludur").
  - Telefon — telefon, zorunlu ("Telefon zorunludur"), yer tutucu 05XX XXX XX XX biçiminde.
  - Adresler bölümü — "+ Adres Ekle" düğmesi; her adres numaralı bir kart ("Adres 1", "Adres 2"…), birden fazla adres olduğunda her kartın sağ üstünde çöp kutusu (adres kartını kaldırma) simgesi çıkıyor. Kart alanları:
    - Adres Adı — metin (örnek: Ev, İş).
    - İletişim Numarası — metin, adrese özel numara (isteğe bağlı görünüyor).
    - Adres — metin, zorunlu ("Adres zorunludur"), açık adres.
    - Adres Açıklaması — metin (kat, daire, yol tarifi).
  - Hata durumunda sağ üstte ilk hatanın bildirimi. Düğmeler: İptal, Oluştur.
- **Düzenle formu / satır işlemleri / detay:** Kayıt oluşturulamadığı için görülemedi.
- **İlişkiler:** POS'ta paket servis siparişi; teslimat / kurye akışı; muhtemelen müşteri (CRM) kayıtları.
- **Menü dışı alt sayfa:** Görülmedi.
- **Test kaydı:** Oluşturulmadı — Telefon alanı zorunlu ve gerçek görünümlü telefon girmek yasak (Sorulacak).
- **Görülemeyen / sorulacak:** Liste tablosu sütunları, arama/filtre, satır işlemleri, düzenleme ekranı, XLSX içeriği.

---

### Ön Tanımlı Notlar — /pos-settings/pre-defined-notes
- **Menü yolu:** POS Ayarları > Ön Tanımlı Notlar.
- **Amaç:** POS'ta siparişe/ürüne tek dokunuşla eklenebilecek hazır not metinleri tanımlamak.
- **Üst düğmeler:** "Arşivi Göster" anahtarı, "+ Not Ekle".
- **Başlık:** "Ön Tanımlı Notlar (N)", alt başlık POS'ta hızlı ekleme için notları yönetme açıklaması.
- **Filtreler / arama / dışa aktarma / sayfalama:** Yok.
- **Tablo sütunları:** Not (sıralanabilir), İşlemler ("…").
- **Satır işlemleri:** Düzenle, Arşivle (Arşivle tıklanmadı).
- **Boş durum:** Belge simgesi, "Henüz ön tanımlı not eklenmemiş" metni, "+ Not Ekle" düğmesi.
- **Ekle formu (çekmece "Yeni Ön Tanımlı Not"):** Not Metni — çok satırlı metin, zorunlu ("Not metni zorunludur"), yer tutucu "Notu girin". Başka alan yok (ürün/kategori bağlama, aktif/pasif yok). Düğmeler: İptal, Oluştur.
- **Düzenle formu:** "Ön Tanımlı Notu Düzenle", aynı tek alan; İptal, Kaydet.
- **Kaydet sonrası:** "Not oluşturuldu" bildirimi, satır listeye eklenir.
- **Detay sayfası / menü dışı alt sayfa:** Yok.
- **İlişkiler:** POS satış ekranında ürün/sipariş notu ekleme; mutfak/bar fişleri.
- **Test kaydı:** "DENEME - SİL Not".
- **Görülemeyen / sorulacak:** Arşivle onay metni; notların ürün veya kategoriye göre sınırlanıp sınırlanamadığı (formda böyle bir alan yok).

---

## Menü dışı sayfalar
- /venue/sections/{id} — bölüm detay sayfası (Bölümler / Masalar listesinde bölüm adına tıklayınca).
- /venue/sections/{id}/designer — kroki / yerleşim tasarımcısı (bölüm detayından).
- /campaigns/pos-campaigns/{id} — kampanya detay sayfası (koşul kuralı oluşturucusu burada).
- Sorgu parametresi biçiminde: İndirim Türleri / Ödeme Yöntemleri / Ön Tanımlı Notlar sayfalarında "Arşivi Göster" açılınca adrese show_archive=true ekleniyor (ayrı sayfa değil).

## Görülemeyenler
- Hiçbir sayfada Arşivle onay penceresinin metni (arşivleme yasak olduğu için tıklanmadı) ve arşivden geri alma akışı.
- Masa Renkleri: liste, satır işlemleri, düzenleme ekranı (ad alanı olmadığı için deneme kaydı açılmadı).
- Paket Servis Adresleri: liste sütunları, arama, satır işlemleri, düzenleme ekranı (telefon zorunlu, kayıt açılmadı); XLSX dosyasının içeriği (indirilmedi).
- Ödeme Yöntemleri: deneme kaydı olmadığı için kayıtlı yeni yöntemin listede/düzenlemede görünüşü; satır sürükle-bırak sıralaması denenmedi.
- Bölümler / Masalar: "Toplu masa oluştur" gönderilmedi (otomatik adlar DENEME ile başlamazdı); "Rehber" turları açılmadı.
- POS satış ekranı tarafı (bu ayarların POS'ta nasıl göründüğü) kapsam dışı, görülmedi.

## Sorulacak
1. Masa Renkleri formunda ad alanı yok ve ayar tüm masaları etkiliyor — bir deneme zamanlayıcısı (ör. 999 dk, gri renk) açmama izin var mı?
2. Paket Servis Adresleri'nde Telefon zorunlu — liste ve düzenleme ekranını görmek için hangi sahte numara kullanılabilir (ör. 0000 000 00 00 kabul edilir mi)?
3. Ödeme Yöntemleri'nde aktif/pasif anahtarı yok; deneme yöntemi açılırsa canlı POS ödeme ekranında hemen görünür. Yine de "DENEME - SİL Ödeme" açılsın mı?
4. Kampanya, Happy Hour, Süreli İndirim ve İndirim Türü kayıtlarında da aktif/pasif anahtarı yok; denemeler etkisiz tarih/gün/ürün ile bırakıldı. "DENEME - SİL İndirim Türü" (%1) ise POS'ta seçilebilir durumda — arşivlenmesini (siz) ister misiniz?
5. Kampanya listesinde başlangıç saati detaydakinden farklı görünüyor (liste 00:30, detay 00:00) — saat dilimi hatası mı, bilinçli mi?
6. Arşivle onay metinlerinin kaydı için bir deneme kaydının arşivlenmesine izin var mı?
