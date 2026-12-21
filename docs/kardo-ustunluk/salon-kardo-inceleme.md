# Salon alanı: Kardo panel incelemesi (yalnız bakış)

Tarih: 2026-12-21. Yöntem: kendi sekmede gezinti, ekleme/düzenleme pencerelerini açıp İptal/Esc ile kapatma. Hiçbir kayıt, silme, anahtar çevirme, sürükleme, indirme yapılmadı. Kişisel/ticari veri ve Kardo metinleri aktarılmadı; aşağıdakiler yapı ve davranış özetidir. REA ortak haritası kullanılmadı (alan doğrulamaları ekrandan okundu).

## Ortak desenler (tüm sayfalarda)

- Sayfa başlığında kayıt sayısı parantez içinde (ör. "Bölümler (4)").
- Her sayfada başlık yanında süreli **etkileşimli rehber** düğmesi ("~1–3 dk", yarım kalan rehber için nokta işareti).
- Çoğu listede **"Arşivi göster" anahtarı**: silme yerine arşivleme, arşivlenenler ayrıca listelenebiliyor (yumuşak silme).
- Ekleme/düzenleme sağdan açılan **yan çekmece** (sheet); altta İptal + Oluştur. Küçük işler (toplu ekleme, ızgara boyutu) ortada küçük pencere.
- Satır işlemleri "⋯" menüsünde: genelde **Düzenle + Arşivle**; bazı sayfalarda (Happy Hour, kampanya koşulu, kampanya başlığı) **Düzenle + Sil**.
- Sütun başlıklarında sıralama okları (ad, tarih). Satır başında **sürükle-bırak sıralama tutamacı** (bölümler, masalar, ödeme yöntemleri).
- Boş durum: simge + kısa açıklama + ortada "Ekle" düğmesi.
- Breadcrumb (Gösterge Paneli > POS Ayarları > Sayfa), ⌘K gezinti araması.
- Liste sayfalarında metin araması/süzgeç yok (bu alandaki sayfaların hiçbirinde görülmedi).

## 1. Bölümler / Masalar (`/venue/sections`)

- Liste sütunları: oturma alanı adı (sıralanabilir), ızgara boyutu (satır × sütun), işlemler.
- Satır işlemleri: göz simgesi (detay), ızgara simgesi (**tasarım/yerleşim düzenleyici**), ⋯ menü (Düzenle, Arşivle). Sürükle-bırak bölüm sıralaması.
- Bölüm ekleme: yalnız bölüm adı (zorunlu).
- **Bölüm detay sayfası** (`/venue/sections/:id`):
  - "Yerleşim" kartı: ızgara boyutu + Düzenle; "Tasarımı düzenle" bağlantısı.
  - **"POS'ta tasarım modu" anahtarı**: POS'ta düz masa listesi yerine çizilmiş yerleşim ızgarasını göster.
  - Masa listesi: masa adı, **canlı durum rozeti (Boş / Dolu)**, ⋯ (Düzenle, Arşivle), sürükle-bırak sıralama, arşivi göster.
  - **Toplu masa ekleme**: tek alan "masa adedi" (varsayılan 5); masalar otomatik "Bölüm adı - Masa N" biçiminde adlandırılıyor.
  - Tek masa ekleme: yalnız masa adı. **Kapasite, şekil, QR, kişi sayısı alanı yok.**
  - Izgara boyutu penceresi: hazır seçenekler 5×8, 5×10, 8×10, 10×10, 8×13, 13×21 (serbest giriş yok).
- **Yerleşim düzenleyici** (`/designer`):
  - Üstte bölümün masaları çipler halinde; masayı sürükleyip ızgara hücresine bırakma.
  - **Aksesuar paleti**: şemsiye, kasa, kapı (açık/kapalı), havuz, yangın söndürücü, palet (bitki/saksı), yatay/dikey bölücü, tuvalet — ızgaraya yerleştirilebilir dekor öğeleri.
  - Üstte POS tasarım modu anahtarı, "Ayarlar" (ızgara boyutu), "Tasarımı kaydet" (değişiklik yokken pasif).
- Not: bölüm masası oluşturma ayrı, yerleşim ayrı; masa özelliği olarak yalnız ad tutuluyor.

## 2. Masa Renkleri (`/pos-settings/table-color-timers`)

- Amaç: masa açıldıktan belirli süre sonra POS'ta masanın rengini değiştirmek (bekleme/uzun oturma uyarısı).
- Liste boştu (boş durum: palet simgesi + "Renk ekle").
- Ekleme çekmecesi: **renk** (renk seçici kutusu + hex metin alanı, `#RRGGBB` biçim ipucu, varsayılan yeşil bir ton), **süre (dakika)** (sayı, varsayılan 0, "masa açıldıktan kaç dakika sonra" açıklaması).
- Mantık: birden çok eşik tanımlanır; en büyük aşılan eşiğin rengi uygulanır (çok kademeli: ör. 30 dk sarı, 60 dk kırmızı). Bölüm/masa bazlı ayrım, "son sipariş üzerinden süre" gibi ikinci ölçüt yok.

## 3. Kampanyalar (`/campaigns/pos-campaigns`)

- Liste sütunları: başlık, açıklama, tarih aralığı, günlük saatler, işlemler (detay gözü, ⋯). Arşivi göster.
- **Kardo zayıflığı**: günlük saat sütunu ham ISO zaman damgası gösteriyor (biçimlenmemiş); "Tüm gün" boşken doğru gösteriliyor.
- Kampanya ekleme (başlık düzeyi): başlık (zorunlu), açıklama (isteğe bağlı), başlangıç tarih+saat, bitiş tarih+saat, **günlük saat aralığı** (başlangıç–bitiş). Yardım: ikisi boşsa tüm gün; başlangıç bitişten büyükse **gece yarısını aşan pencere** (ör. 22:00–02:00); saatler işletme yerel saati.
- Kampanya detay sayfası: tarih kartı + **"Kampanya koşulları" listesi** (bir kampanyada birden çok koşul). Başlık ⋯: Düzenle, Sil. Koşul ⋯: Düzenle, Sil.
- **Koşul formu** (asıl kural motoru — "X alana Y'de indirim"):
  - Koşul başlığı.
  - Örnekli ipucu kutusu (X adet A alana B kategorisinden 1 adette %50 gibi).
  - İndirim türü: **Tutar / Yüzde** (radyo), indirim tutarı/yüzdesi.
  - **Birincil ürün** (tetikleyici): miktar (varsayılan 1), tür **Ürün / Kategori** (radyo), ürün(ler) ya da kategori(ler) çoklu seçimi.
  - **İkincil ürün** (indirimin uygulandığı): miktar, Ürün/Kategori, çoklu seçim.
  - Koşul sağlanınca indirim POS'ta otomatik uygulanır.
- Desteklenmeyen/görülmeyen: minimum sepet tutarı, öncelik, birleşebilirlik (stacking), şube, satış kanalı (masa/paket/QR), müşteri grubu, kullanım limiti, haftanın günü (kampanyada gün seçimi yok; yalnız tarih + günlük saat).

## 4. Happy Hour (`/discounts/happy-hours`)

- Liste sütunları: başlık, tarih aralığı (sıralanabilir), indirim (rozet: % ya da tutar), **günler** (gün kısaltma rozetleri), işlemler (⋯: Düzenle, Sil). Arşiv anahtarı yok.
- Ekleme çekmecesi:
  - Başlık, başlangıç tarihi, bitiş tarihi (yalnız tarih).
  - İndirim türü: **Yüzde indirimi / Tutar indirimi**; değer alanı (etiket türe göre değişiyor).
  - Kapsam: **Ürün / Kategori** seçimi, ardından çoklu ürün ya da kategori seçimi.
  - **Haftalık program**: 7 günün her biri için onay kutusu + **güne özel başlangıç–bitiş saati** (varsayılan 09:00–17:00). Yani her gün farklı saat penceresi olabilir.
- Görülmeyen: kanal, şube, min. tutar, öncelik, birleşme kuralı, gece yarısı aşan pencere açıklaması.

## 5. Süreli İndirimler (`/discounts/timed-discounts`)

- Liste sütunları: başlık, dönem (tarih+saat aralığı), indirim rozeti, kapsam rozeti (Ürün/Kategori), işlemler (⋯).
- Ekleme çekmecesi: başlık, başlangıç **tarih+saat**, bitiş tarih+saat, indirim türü (yüzde/tutar) + değer, Ürün/Kategori + çoklu seçim.
- Happy Hour'dan farkı: haftalık tekrar yok; tek seferlik tarih-saat penceresinde otomatik uygulanır.

## 6. İndirim Türleri (`/pos-settings/discount-types`)

- POS'ta kasiyerin elle seçtiği hazır indirimler.
- Liste sütunları: ad, tür rozeti (Yüzde / Birim), miktar (% ya da ₺), işlemler (⋯). Arşivi göster.
- Ekleme: ad (örnek yer tutucu: yaşlı indirimi gibi), tür **Yüzde / Birim (sabit tutar)**, miktar (varsayılan 0).
- Görülmeyen: yetki/onay gereksinimi, azami tutar, gerekçe zorunluluğu.

## 7. Ödeme Yöntemleri (`/pos-settings/payment-methods`)

- Liste sütunları: ad (yanında **"Sistem" / "Sadakat" rozetleri** — sistem yöntemleri: cari hesap, ödenmez/ikram; sadakat ödemesi), ödeme türü, rapor türü, işlemler. Sürükle-bırak sıralama, arşivi göster.
- Satır ⋯: Düzenle, Arşivle (sistem satırında menü açılmadı/kısıtlı görünüyor).
- Ekleme çekmecesi alanları:
  - Ad (zorunlu).
  - **POS ödeme tipi** (cihaza gönderilen tip): Seçim yok, Nakit, Kredi kartı, Mobil, Multinet, Sodexo (son ikisi "POS cihazında ilgili uygulama gerekir" notlu). Açıklama: bu yöntemle alınan ödeme POS/ÖKC cihazına bu tiple gönderilir → **yazar kasa (ÖKC) eşlemesi**.
  - **Rapor türü** (genel merkez raporlarında hangi grupta sayılacağı): Seçilmedi (Diğer sayılır), Nakit, Kart, Yemek kartı, Online ödeme, Diğer.
  - Anahtar: **POS çıktısı alınsın mı** (fiş yazdırma).
  - Anahtar: **ödemeden sonra para çekmecesini aç**.
  - Anahtar: **para üstü hesaplayıcı göster**.
  - Anahtar (varsayılan açık): **entegrasyon olmadan kapatılabilsin** — kart terminali gibi entegrasyona erişilemese de POS bu yöntemle ödemeyi tamamlayabilsin.
- Görülmeyen: komisyon oranı, kasaya dahil/hariç, cari bağlama, ön ödeme, döviz.

## 8. Paket Servis Adresleri (`/delivery-addresses`)

- Liste sütunları: müşteri (ad + telefon alt satır), adres adı, adres, adrese özel iletişim numarası, işlemler (⋯).
- Başlıkta **XLSX indir** (dışa aktarma; basılmadı) ve "Yeni müşteri".
- Ekleme çekmecesi: ad soyad, telefon (05XX biçim ipucu); **birden çok adres** ("Adres ekle" ile tekrar eden blok): adres adı (ev/iş), adrese özel iletişim numarası, açık adres, adres açıklaması (kat/daire/tarif).
- Görülmeyen: harita/konum, semt/bölge, teslimat ücreti bölgesi, arama, içe aktarma.

## 9. Ön Tanımlı Notlar (`/pos-settings/pre-defined-notes`)

- Liste: tek sütun not metni (sıralanabilir) + ⋯. Arşivi göster.
- Ekleme: tek çok satırlı "not metni" alanı.
- Görülmeyen: nota göre ürün/kategori kapsamı, fiyat farkı, mutfak yazıcısı eşlemesi.

## 10. Personel İndirimleri (`/staff-discounts`)

- Bu sayfa yönetim değil **personelin kendi görünümü**: "kalan puan" ve "günlük puan" kartları + puanla alınabilecek ürünler listesi (boştu: "şu anda alabileceğiniz ürün yok").
- Menüde ayrı üst seviye öğe; başlıkta rehber oynat düğmesi.
- Yönetim tarafı başka sayfada: **Personel Ürün Puanları** (`/products/staff-points`, Personel Yönetimi altında): ürün adı, kategori (süzgeç: tüm kategoriler), "ürün kaç puanla ücretsiz alınır", "personel alabilir mi" sütunları; sayfalama (sayfa başına satır seçimi). Yani personele günlük puan verilir, puanla ürün ücretsiz alınır (personel yemek hakkı modeli).

## Açılamayan sayfalar

- Yok. Bölüm detay sayfası bir kez "oturum geri yükleniyor" ekranında bekledi, birkaç saniye sonra açıldı; giriş/PIN ekranına düşülmedi.

## Bizim için öne çıkan farklar (öneri listesi)

1. Masa yerleşim düzenleyici + aksesuar paleti + "POS'ta yerleşim modu" anahtarı.
2. Toplu masa ekleme (adet + otomatik ad).
3. Masa renk eşikleri (çok kademeli süreye göre renk).
4. Kampanya koşul motoru: birincil/ikincil ürün-kategori + miktar + yüzde/tutar; gece yarısını aşan günlük pencere.
5. Happy Hour'da güne özel saat aralığı.
6. Ödeme yöntemi bayrakları: ÖKC tip eşlemesi, rapor grubu, fiş yazdır, çekmece aç, para üstü hesaplayıcı, entegrasyonsuz kapatma; sistem/sadakat rozetleri.
7. Paket müşterisinde çoklu adres + adrese özel telefon + XLSX dışa aktarma.
8. Personel puanla ürün alma (günlük puan) modeli.
9. Arşivle/arşivi göster deseni ve sürükle-bırak sıralama her listede.
- Kardo'nun eksikleri (bizim için fırsat): masa kapasitesi/şekli/QR yok; liste araması/süzgeci yok; kampanyada min. tutar, öncelik, birleşebilirlik, kanal, şube, kullanım limiti yok; kampanya listesinde saatler ham biçimde görünüyor.
