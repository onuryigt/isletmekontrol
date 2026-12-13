DURUM: tamam

# 01 — POS Ayarları: Menü Yönetimi, Ürün Opsiyonları, Menü Slotları, Personel Ürün Puanları (yeni panel)
Ajan: pos-menu. Okuma tarihi: 13 Aralık 2026 (TR).

## 1. Menü Yönetimi — /products/categories

### 1.1 Menü Yönetimi (kategori ağacı) — /products/categories
- Menü yolu: POS Ayarları › Menü Yönetimi. Kırıntı: Gösterge Paneli › POS Ayarları › Menü Yönetimi.
- Amaç: Menü kategorilerini iki seviyeli bir ağaç (ana kategori › alt kategori) olarak yönetmek; ürünlere kategori üzerinden girilir.
- Başlık: "Menü Yönetimi (N)" — N toplam kategori sayısı (ana + alt). Alt yazı: ürün kategorileri ve menü ağacının yönetildiği belirtiliyor.
- Başlık yanında "Rehber · 2 dk" düğmesi (adım adım rehber; açılır not: "Nasıl yapılır: Ürün ekle · ~2 dk", "Bitirilmemiş rehber var" rozeti). Rehber başlatılmadı.
- Üst düğmeler / işlemler:
  - Görünüm sekmeleri: "Liste" (varsayılan; ağaç liste) | "POS" (POS ekranındaki gibi ızgara önizleme; aşağıda 1.1.b).
  - "İşlemler" açılır menüsü (7 öğe):
    1. Değişiklikleri POS'a Aktar — menü değişikliklerini POS cihazlarına gönderir (senkron tetikler; tıklanmadı).
    2. Excele Aktar — Excel (.xlsx) indirme (tıklanmadı).
    3. Toplu Fiyat Düzenle — toplu fiyat ekranı (bkz. 1.6).
    4. Excel ile Toplu Fiyat Güncelleme — Excel yükleyerek fiyat güncelleme (bkz. 1.7).
    5. Barkod Etiketleri — barkod etiketi basma ekranı (bkz. 1.8).
    6. Tekrarlanan Barkodlar — çift barkod tespiti (bkz. 1.9).
    7. Ürün Rapor Grupları — rapor grubu tanımları (bkz. 1.10; eski paneldeki "Ürün Rapor Grupları" buraya taşınmış).
  - "Kategori Ekle" (birincil, mor) — sağdan açılan çekmece "Yeni Kategori".
- Filtreler / arama: "Kategori veya ürün ara..." metin kutusu (kategori ve ürün adında arar); "Arşivi Göster" anahtarı (kapalı varsayılan; açılınca arşivlenmiş kategoriler de listelenir).
- Tablo (ağaç liste): sütun başlığı yok. Her satır: sürükle-bırak tutamağı ("Drag to reorder" — sıralama sürükleyerek; klavyeyle boşluk tuşu desteği var), kategori adı (bağlantı → kategori detayı), göz simgesi ("Ürünleri görüntüle"), "⋯" (İşlemler). Alt kategoriler girintili olarak ana kategorinin altında, kendi sürükle tutamağıyla.
  - Satır "⋯" menüsü: Düzenle (aynı çekmece, "Kategoriyi Düzenle"), Kopyala, Arşivle (kırmızı).
  - Arşivle onay penceresi: başlık "Arşivle"; metin: "<ad>" öğesini arşivlemek istediğinizden emin misiniz, istediğiniz zaman arşivden geri getirebilirsiniz; düğmeler "İptal" | "Arşivle" (kırmızı). (Görüldü, iptal edildi.)
  - Satıra (ada) tıklayınca: kategori detay sayfası /products/categories/<id> (1.2).
- Toplu işlem: yok (satır seçimi yok). Sayfalama: yok (tüm ağaç tek sayfada). Dışa aktarma: İşlemler › Excele Aktar (Excel).
- Kaydet sonrası: çekmece kapanır, sağ üstte yeşil bildirim "Kategori oluşturuldu", başlıktaki sayı artar, yeni kategori ağacın sonuna eklenir.

#### Kategori Ekle / Düzenle çekmecesi ("Yeni Kategori" / "Kategoriyi Düzenle")
| alan | tür | zorunlu | seçenekler / varsayılan | not |
|---|---|---|---|---|
| Kategori adı | metin + dil seçici | evet | dil düğmesi "TR" açılır listesi: Türkçe, İngilizce, Rusça, Özbekçe, Lehçe, Romence, Sırpça (her dil için ayrı ad girilir) | boş gönderimde "Kategori adı zorunludur" |
| Yazıcılar | çoklu seçim (aramalı) | hayır | "Seçenekleri ara…", "Tümünü Seç", tanımlı yazıcılar listesi, "Kapat" | Yazıcılar sayfasındaki (/pos-settings/printers) kayıtlardan gelir; kategori ürünlerinin hangi yazıcıya düşeceği |
| Üst Kategori | aramalı tek seçim | hayır | varsayılan "Üst Seviye (Kök)"; liste yalnız ana (kök) kategorileri gösterir → ağaç en fazla 2 seviye | |
| Kategori Tipi | açılır | hayır (varsayılan dolu) | Ana Ürünler (varsayılan), Ekstralar, Dahil Edilmeyecekler | raporlarda/ciroda sınıflama |
| Etiket Yazdır | açılır | hayır | "-" (tanımsız, varsayılan), Hayır, Evet | etiket yazıcısına etiket basılıp basılmayacağı |
| Rapor Grubu | açılır | hayır | "Rapor Grubu Yok" (varsayılan) + Ürün Rapor Grupları sayfasındaki gruplar | |
| POS Ekranında Göster | anahtar | — | varsayılan açık | kapalıyken de kategori panelde görünür |
| Kategori Fotoğrafı | görsel yükleme | hayır | "Görsel Seç" düğmesi, baş harfli yer tutucu kutu | yükleme yapılmadı |
- Düğmeler: "İptal", "Oluştur" (düzenlemede "Kaydet"), sağ üstte kapatma (X).
- Doğrulama: yalnız kategori adı zorunlu.

### 1.2 Kategori detayı (kategori içindeki ürün listesi) — /products/categories/<kategoriId>
- Ulaşım: Menü Yönetimi ağacında kategori adına tıklayınca. Kırıntı: … › Menü Yönetimi › <kategori adı>. Sol üstte geri oku ("Geri").
- Başlık: "<Kategori adı> - Ürünler (N)"; alt yazı "Bu kategorideki ürünleri yönetin."; "Rehber · 2 dk" (Ürün ekle rehberi).
- Üst düğmeler: "Değişiklikleri POS'a Aktar" (yenile simgeli; tıklanmadı), "Yeni Ürün" (birincil).
- "Alt Kategoriler (N)" kutusu: alt yazı "Bu kategorinin alt kategorileri"; sağda "Yeni Alt Kategori" (Kategori çekmecesini Üst Kategori bu kategori dolu olarak açar); boşken "Bu kategoride henüz alt kategori yok". Alt kategori varsa satırlar burada listelenir.
- Arama: "Ürün adı ara..." ; "Arşivi Göster" anahtarı (arşivlenmiş ürünleri de gösterir).
- Ürün listesi (sütun başlıksız satırlar): sürükle tutamağı (sıralama), ürün adı (bağlantı → ürün detay sayfası), sağda fiyat (ondalıklı, ör. "1.00"), göz simgesi "Detayları göster" (ürün detay sayfasını açar), "⋯" İşlemler menüsü: Düzenle (ürün çekmecesi "Ürünü Düzenle"), Kopyala (onay sormadan anında kopya üretir; bildirim "Ürün kopyalandı"), Arşivle (kırmızı; onay penceresi kategoridekiyle aynı kalıpta).
- Boş durum: liste simgesi + "Bu kategoride henüz ürün yok" + "Yeni Ürün" düğmesi.
- Sayfalama / toplu işlem / dışa aktarma: yok.
- Kaydet sonrası (Yeni Ürün): çekmece kapanır, "Ürün oluşturuldu" bildirimi, başlıktaki sayı artar, ürün listenin sonuna eklenir; ürün detayına otomatik geçilmez.

#### Yeni Ürün / Ürünü Düzenle çekmecesi
| alan | tür | zorunlu | seçenekler / varsayılan | not |
|---|---|---|---|---|
| Ürün Adı | metin + dil seçici (TR, İngilizce, Rusça, Özbekçe, Lehçe, Romence, Sırpça) | evet | — | boşta "Ürün adı zorunludur" |
| Yazıcılar | çoklu seçim (aramalı, Tümünü Seç, Kapat) | hayır | Yazıcılar sayfasındaki yazıcılar | ürün bazında yazıcı yönlendirmesi |
| Fiyat | sayı (metin kutusu) | evet | — | boşta "Fiyat zorunludur" |
| Paket Servis Fiyatı | sayı | hayır | boş | paket/teslimat kanalı için ayrı fiyat |
| Ürün Tipi | açılır | hayır (dolu) | Adet (varsayılan), Kilogram (KG), Konaklama | KG = tartılı satış |
| KDV Grubu | açılır | hayır | "—" (varsayılan, yok), %10 KDV, %20 KDV, %1 KDV, %0 KDV | liste Ürün KDV Oranları (/accounting/product-pos-types) kayıtlarından; Menü Ürünü açıkken alan gizlenir |
| Kategori | aramalı seçim | evet (dolu gelir) | bulunulan kategori ön seçili | ürün başka kategoriye taşınabilir |
| Etiket Yazdır | açılır | hayır | "—" (tanımsız), Hayır, Evet | |
| Menü Ürünü | anahtar | — | kapalı | açılınca bilgi kutusu: menü ürünlerinin kendi KDV grubu ve reçetesi olmaz; KDV bileşenlerden hesaplanır, stok satışta bileşen reçetelerinden düşer. Açılınca KDV Grubu ve Stoka Ekle gizlenir. |
| Stoka Ekle | anahtar | — | kapalı | ek alan açmıyor (ürünü stok takibine almak için) |
| Dinamik Fiyatlandırma | anahtar | — | kapalı | ek alan açmıyor |
| Ürün Görseli | görsel yükleme | hayır | "Görsel Seç"; yardım: POS ve menü listelerinde kullanılır | |
- Düğmeler: "İptal", "Oluştur" (düzenlemede "Kaydet"), X.
- Düzenle çekmecesi yeni ürün çekmecesiyle birebir aynı alanları gösterir (sekme yok); reçete, opsiyon, barkod gibi bölümler yalnız ürün detay sayfasındadır.

### 1.3 Ürün detay sayfası — /products/categories/<kategoriId>/products/<ürünId>
- Ulaşım: kategori detayındaki ürün adına ya da göz ("Detayları göster") simgesine tıklayınca. Kırıntı: … › Menü Yönetimi › <kategori> › <ürün>. Geri oku.
- Başlık: ürün adı, altında kategori adı. Sağ üstte "⋯" menüsü: Düzenle (ürün çekmecesi), Kopyala (anında kopya), Arşivle (onaylı).
- Sekme yok; tek sayfada kartlar (sol sütun / sağ sütun):
  1. Üst bant: ürün tipi rozeti (ör. "Adet") ve satış fiyatı (salt okunur).
  2. Maliyet bandı: "Maliyet →" bağlantısı + maliyet tutarı; sağda "Brüt Kâr: <tutar>". Bağlantı Muhasebe › Birim Maliyetler ürün detayına götürür (1.4).
  3. Fiyat Geçmişi: alt yazı "Ürünün satış fiyatındaki değişiklikler."; her satır: fiyat, ilk kayıtta "İlk fiyat" rozeti, sağda tarih-saat. Salt okunur.
  4. Opsiyonlar (ürüne özel ek seçenekler: ekstra, sos vb.): "Opsiyon Ekle" düğmesi; boşken "Henüz opsiyon eklenmemiş."; satırda ad, altında bağlı stok kalemi ve miktar-birim, sağda ek fiyat, kalem (düzenle) ve çöp (sil) simgeleri.
  5. Ham Maddeler (reçete): alt yazı "Satışta stoktan düşecek ürünler."; kendi "Rehber · 2 dk" düğmesi (Ürün reçetesi rehberi, ipucu "Önce bir ham madde kartı aç"); "Ham Madde Ekle"; boşken "Henüz ham madde eklenmemiş."; satırda kutu simgesi, stok kalemi adı, altında miktar + birim, kalem ve çöp simgeleri.
  6. Ek Barkodlar: alt yazı "Bu ürün için tanınacak ek barkodları yönetin."; "Ek Barkod Ekle"; boşken "Henüz ek barkod eklenmemiş.".
  7. (sağ) Görseller: alt yazı POS, kiosk ve müşteriye dönük menülerde gösterilen görseller; "Ürün Görseli" kutusu + "Görsel Seç".
  8. (sağ) Zorunlu Opsiyonlar: bu ürüne bağlı zorunlu opsiyon gruplarını yönetme; restoranda tanım yoksa "Restoranda tanımlı zorunlu opsiyon yok." + "Opsiyonları yönet →" bağlantısı (Ürün Opsiyonları sayfasına).
  9. (sağ) İsteğe Bağlı Opsiyonlar: müşterinin atlayabileceği opsiyon grupları; aynı boş durum ve "Opsiyonları yönet →" bağlantısı.
- Not: Ürün düzeyinde porsiyon, satış kanalı, görünürlük, sarf malzemesi ya da set menü bileşeni bölümü bu (Menü Ürünü kapalı) üründe görünmüyor.

#### Opsiyon Ekle çekmecesi (ürüne özel opsiyon)
| alan | tür | zorunlu | not |
|---|---|---|---|
| Malzeme (yer tutucu "Opsiyon adı") | metin | evet | boşta "Opsiyon adı zorunludur" |
| Ek fiyat | sayı | hayır | |
| Varsayılan | anahtar | — | kapalı; opsiyonun ön seçili gelmesi |
| Stoklu Ürün | aramalı seçim, "Stok kalemi seç (opsiyonel)" | hayır | Stoklu Ürünler listesinden; seçilince yanında X (temizle) ve iki alan daha açılır |
| Stok Miktarı | sayı | (stoklu ürün seçilince) | |
| Birim | aramalı seçim | (stoklu ürün seçilince) | stoklu ürünün birim ailesine göre (ağırlık için Miligram, Gram, Kilogram); varsayılan stoklu ürünün birimi |
- Düğmeler: İptal, Oluştur. Kaydet sonrası "Opsiyon eklendi", satır Opsiyonlar kartına eklenir.
- Düzenleme: satırdaki kalem simgesi aynı formu açar; çöp simgesi silme onayı.

#### Ham Madde Ekle çekmecesi (reçete satırı)
| alan | tür | zorunlu | not |
|---|---|---|---|
| Stok Kalemi | aramalı seçim "Stok kalemi seç" | evet | Stoklu Ürünler kayıtları; boşta "Stok kalemi zorunludur" |
| Miktar | sayı (yer tutucu örnek 0,25; artır/azalt okları) | evet | "Miktar zorunludur" |
| Birim | aramalı seçim "Birim seç" | evet | Stok Birimleri sayfasındaki tüm birimler (Miligram, Gram, Kilogram, Mililitre, Santilitre, Litre, Milimetre, Adet + kullanıcı tanımlı birimler); "Birim zorunludur" |
- Kaydet sonrası "Ham madde eklendi"; satır listeye eklenir; maliyet bandı stok kaleminin maliyetine göre güncellenir.
- "Ham Maddeyi Düzenle" çekmecesi: Stok Kalemi kilitli (değiştirilemez), Miktar ve Birim düzenlenebilir; İptal / Kaydet.
- Silme onayı: başlık "Ham maddeyi silmek istiyor musunuz?"; metin: <stok kalemi> ham maddesi bu üründen kalıcı olarak kaldırılacak; İptal | Sil (kırmızı). (Görüldü, iptal edildi.)

#### Ek Barkod Ekle çekmecesi
- Alan: "Yeni barkod" (metin, yer tutucu "Yeni barkod gir...", zorunlu; boşta "Barkod zorunludur").
- Yanında üretici düğmesi: ipucu "Boş bir iç barkod üretir (Ctrl+B)" — "S" harfiyle başlayan 10 haneli iç barkod yazar.
- Düğmeler: İptal, "Ek Barkod Ekle". (Barkod kaydedilmedi.)

### 1.4 Ürün maliyet detayı (menü dışı geçiş) — /accounting/product-costs/<ürünId>
- Ulaşım: Ürün detayındaki "Maliyet →" bağlantısı. Kırıntı Muhasebe Kayıtları › Birim Maliyetler › <ürün> (Muhasebe ajanının modülü; burada yalnız geçiş olarak).
- İçerik: "Rehber · 2 dk" (Ürün maliyetini ve kârını izle); "Yeniden Hesapla" düğmesi (tıklanmadı — yeniden hesaplama yasak).
- Özet kartları: Ürün Tipi, Satış Fiyatı, Maliyet, Min, Max, Brüt Kâr.
- Kartlar: Ana Reçete (boşta "Reçete tanımlı değil"), Ek Seçenekler ("Ek seçenek tanımlı değil"), Ürün Opsiyonları ("Opsiyon tanımlı değil").
- "Brüt Kar Grafiği" (kayıt sayısı, "Min/Max Gizle" düğmesi) çizgi grafik; altında tablo: Zaman | Brüt Kâr | Maliyet.

### 1.5 Menü Ürünü (set menü) olarak işaretlenmiş ürünün detay sayfası — aynı yol
- Ürün çekmecesinde "Menü Ürünü" açılıp kaydedilince kategori listesinde ürün satırında "Menü" rozeti çıkar.
- Detay sayfasında değişenler:
  - "Opsiyonlar", "Zorunlu Opsiyonlar", "İsteğe Bağlı Opsiyonlar" kartları kaybolur.
  - "Ham Maddeler" kartı düğmesiz bilgi metnine dönüşür: menü ürünlerinin kendi ham maddesi yoktur; maliyet satışta seçilen slot bileşenlerinden hesaplanır.
  - Sağ sütuna "Menü Slotları" kartı eklenir: alt yazı ürüne bağlı menü slotlarını ve alternatif gruplarını yönetme; "Yeni Slot" düğmesi (Yeni Menü Slotu çekmecesi, bkz. 3.2); "Menü slotu ekle..." aramalı açılır listesi (tanımlı slotlardan seçip ürüne bağlar; seçince "Menü slotu eklendi"); boşken "Henüz menü slotu eklenmemiş.".
  - Bağlı slot satırı: slot adı (tıklanınca slot detay sayfası /products/bundle-slots/<id>), "Alternatif grup" metin kutusu (aynı grup adını alan slotlar birbirinin alternatifi olur), çöp simgesi (bağlantıyı kaldırma).
  - "Yeni Slot" ile oluşturulan slot ürüne otomatik bağlanmıyor; listeden ayrıca seçilmesi gerekiyor.
- Başlık yanında bu üründe "Rehber · 2 dk" (Ürün reçetesi) düğmesi de görünüyor.

## 3. Menü Slotları — /products/bundle-slots

### 3.1 Menü Slotları listesi — /products/bundle-slots
- Menü yolu: POS Ayarları › Menü Slotları.
- Amaç: Menü (bundle) ürünlerde kullanılan seçim yuvalarının (ör. "Ana yemek", "İçecek") tanımları.
- Başlık "Menü Slotları (N)"; "Rehber · 3 dk" (Nasıl yapılır: Menü slotu kur); alt yazı: menü (bundle) ürünlerde kullanılan slot tanımlarını yönetin.
- Üst: "Arşivi Göster" anahtarı (açılınca adres çubuğuna arşiv parametresi eklenir, arşivlenmiş slotlar da listelenir); "Slot Ekle" (birincil) → Yeni Menü Slotu çekmecesi.
- Arama kutusu ve filtre yok.
- Tablo sütunları: (sürükle tutamağı — sıralama) | Ad (sıralanabilir, ok simgesi) | Bileşenler ("N ürün") | Min / Maks ("1 / 1") | Tekrar Seçim (Evet/Hayır rozeti) | Durum (Aktif/Pasif rozeti) | İşlemler (göz = detay, "⋯" = Düzenle, Kopyala, Arşivle).
- Satır adına/göze tıklama → slot detay sayfası.
- Sayfalama, toplu işlem, dışa aktarma: yok.
- Boş durum: hesapta başka slot olmadığından deneme kaydından önceki boş hal kaydedilmedi (görülemeyen).

### 3.2 Yeni Menü Slotu / Menü Slotunu Düzenle çekmecesi (geniş çekmece)
| alan | tür | zorunlu | seçenekler / varsayılan | not |
|---|---|---|---|---|
| Ad | metin + dil seçici (TR …) | evet | yer tutucu örnek "Ana Yemek" | boşta "Ad zorunludur" |
| Açıklama | metin + dil seçici | hayır | "İsteğe bağlı açıklama" | |
| Kaynak Kategori | aramalı seçim | hayır | "Manuel bileşenler" (varsayılan) + tüm menü kategorileri (ağaç, alt kategoriler girintili) | yardım: seçilirse slot bileşenleri manuel liste yerine o kategorideki ürünlerden otomatik oluşur |
| Minimum Seçim Sayısı | sayı | evet (dolu) | 1 | |
| Maksimum Seçim Sayısı | sayı | evet (dolu) | 1 | |
| Aynı bileşen birden fazla kez seçilebilsin | anahtar | — | kapalı | yardım: açıkken müşteri aynı bileşeni birden fazla seçebilir |
| Bileşenler | tekrarlı satır grubu, "Bileşen Ekle" düğmesi; boşken "Henüz bileşen eklenmemiş" | — | — | her satır: sıra no (#1), sürükle tutamağı, çöp (satırı sil), Bileşen Ürünü (aramalı seçim "Ürün seçin"; yalnız menü ürünü olmayan ürünler listelenir; seçince X ile temizlenebilir), Ek Fiyat (sayı, varsayılan 0), Aktif (anahtar, varsayılan açık) |
- Düğmeler: İptal, Oluştur (düzenlemede Kaydet), X.
- Kaydet sonrası: "Menü slotu oluşturuldu" bildirimi; ürün detayından açıldıysa aynı sayfada kalır.

### 3.3 Menü slotu detay sayfası — /products/bundle-slots/<slotId>
- Ulaşım: Menü Slotları listesinde satır/göz, ya da menü ürünü detayında bağlı slot adına tıklama. Kırıntı: POS Ayarları › Menü Slotları › <slot adı>. Geri oku.
- Başlık: simge + slot adı, alt yazı "Bu slotun bileşenlerini yönetin"; "Rehber · 3 dk"; "⋯" menüsü: Düzenle, Kopyala, Arşivle.
- Rozet satırı: "N ürün", "Min / Maks: x / y", "Tekrar Seçim: Evet/Hayır", durum ("Aktif").
- "Bileşenler" kartı: sağda "Bileşenleri yönet" (kalem simgeli; aynı düzenleme çekmecesini açar); altında bileşen ürün adları listesi.
- Sekme yok; bu slotun hangi menü ürünlerinde kullanıldığı gösterilmiyor.

## 2. Ürün Opsiyonları — /products/product-variants

### 2.1 Ürün Opsiyonları listesi — /products/product-variants
- Menü yolu: POS Ayarları › Ürün Opsiyonları.
- Amaç: Restoran genelinde tanımlı, birden çok ürüne bağlanabilen seçim gruplarını (ör. Boyut, Pişirme derecesi) ve öğelerini yönetmek (eski paneldeki "seçim grubu / varyant").
- Başlık "Ürün Opsiyonları (N)"; "Rehber · 3 dk" (Nasıl yapılır: Ürün opsiyonu oluştur); alt yazı: ürün opsiyon gruplarını ve seçilebilir öğelerini yönetin.
- Üst sağ: durum filtresi iki düğme — "Aktif" (varsayılan seçili) | "Arşivlenenler dahil"; "Opsiyon Ekle" (birincil).
- Sekmeler: Tümü (varsayılan) | Zorunlu | Opsiyonel (grup türüne göre süzer).
- Tablo sütunları: Ad | Seçim (Tekli Seçim / Çoklu Seçim rozeti) | Tür (Zorunlu / Opsiyonel rozeti) | Min / Maks | İşlemler (detay simgesi + "⋯": Düzenle, Kopyala, Arşivle).
- Satıra/simgeye tıklama → opsiyon detay sayfası.
- Arama, sayfalama, toplu işlem, dışa aktarma: yok.
- Boş durum: liste simgesi, "Henüz ürün opsiyonu eklenmemiş" + "Opsiyon Ekle" düğmesi.
- Kaydet sonrası: "Ürün opsiyonu oluşturuldu", çekmece kapanır, satır listede görünür (detaya geçmez).

### 2.2 Yeni Ürün Opsiyonu / Ürün Opsiyonunu Düzenle çekmecesi (geniş)
| alan | tür | zorunlu | seçenekler / varsayılan | not |
|---|---|---|---|---|
| Grup Türü | iki kartlı radyo | evet | Zorunlu (varsayılan; açıklama: müşteri sipariş verirken bu gruptan en az bir seçim yapmak zorunda) / Opsiyonel (müşteri grubu atlayabilir) | |
| Gösterim Adı | metin + dil seçici | evet | yer tutucu örnek "Boyut" | boşta "Ad zorunludur" |
| Opsiyon Adı | metin + dil seçici | hayır | yer tutucu örnek "Boyutunuzu seçin" (müşteriye gösterilen soru metni) | |
| Seçim Durumu | açılır | — | Tekli Seçim (varsayılan), Çoklu Seçim | Çoklu seçilince "Minimum Seçim Sayısı" ve "Maksimum Seçim Sayısı" (sayı, varsayılan 1/1) alanları açılır |
| Öğeler | tekrarlı kart, "Öğe Ekle" | — | — | her öğe kartı: sıra (#1), sürükle tutamağı ("Drag to reorder"), "Sil" (çöp), Öğe Adı (metin + dil seçici), Ek Fiyat (sayı, varsayılan 0.00), "Varsayılan Seçim" anahtarı (kapalı), "Aktif" anahtarı (açık) |
- Düğmeler: İptal, Oluştur / Kaydet, X.
- Gözlem: Çoklu Seçim ile kaydedilmiş grubu "Düzenle" ile açınca Seçim Durumu alanı boş geliyor, min/maks alanları görünmüyor (yeni panelde olası hata; kaydetmeden kapatıldı).

### 2.3 Ürün opsiyonu detay sayfası — /products/product-variants/<id>
- Ulaşım: listede satır simgesi/satır. Kırıntı: POS Ayarları › Ürün Opsiyonları › <ad>. Geri oku; "Rehber · 3 dk"; "⋯": Düzenle, Kopyala, Arşivle.
- Başlık: grup adı, altında opsiyon (soru) adı.
- "Bu seçim grubunu kullanan ürünler" kartı: bağlı ürünlerin listesi; boşken "Bu seçim grubu henüz hiçbir üründe kullanılmıyor".
- Her öğe için ayrı kart: öğe adı, altında "REÇETE · N" sayacı, sağda "+" (Malzeme ekle). Boşken kutu simgesi, "Henüz malzeme yok", "İlk malzemeyi eklemek için tıklayın". Malzeme satırı: kutu simgesi, stok ürünü adı, miktar + birim, kalem (Malzemeyi düzenle) ve çöp simgeleri.
- "Malzeme ekle" / "Malzemeyi düzenle" çekmecesi:
  | alan | tür | zorunlu | not |
  |---|---|---|---|
  | Stok ürünü | aramalı seçim "Stok ürünü seçin" | evet ("Stok ürünü zorunludur") | Stoklu Ürünler; düzenlemede kilitli |
  | Miktar | sayı (0.00, okları var) | evet ("Miktar zorunludur") | |
  | Birim | aramalı seçim | evet ("Birim zorunludur") | stok ürünü seçilince onun birimi otomatik gelir |
  | Aynı opsiyonun tüm öğelerine uygula | anahtar | — | kapalı; malzemeyi grubun diğer öğelerine de kopyalar |
  - Düğmeler İptal / Oluştur (Kaydet). Kaydet sonrası "Malzeme eklendi".
- Not: öğe başına reçete (stok düşümü) yalnız bu detay sayfasında; liste ve çekmecede yok.

### Ek (1.3'e): Zorunlu / İsteğe Bağlı Opsiyonlar kartları, restoranda grup tanımlıyken
- Kart bir tabloya döner: sütunlar "OPSİYON" | "BAĞLI". Her restoran opsiyon grubu (ilgili türde) bir satır; "Bağlı" anahtarı açılınca grup ürüne anında bağlanır (bildirim "Opsiyon bağlandı"), kaydet düğmesi yok. Zorunlu türdeki gruplar Zorunlu kartında, Opsiyonel türdekiler İsteğe Bağlı kartında listelenir.
- Ürün Opsiyonları listesinde: sekme seçilince başlıktaki sayı o sekmenin sayısını gösterir; Zorunlu/Opsiyonel sekmelerinde satırlarda sürükle tutamağı (sıralama) ve "Grup veya seçenek adı" arama kutusu çıkar; Ad sütunu sıralanabilir. Sekme ve arşiv seçimi adres çubuğuna yansır (tür ve arşiv parametresi).
- Ürün maliyeti reçete eklenince, stok kaleminin maliyetine göre güncellenir (Maliyet bandı ve Brüt Kâr değişir).


## 4. Personel Ürün Puanları — /products/staff-points

### 4.1 Personel Ürün Puanları listesi — /products/staff-points
- **Menü yolu:** Personel Yönetimi › Personel Ürün Puanları (sayfa adresi /products altında olsa da menüde Personel Yönetimi grubunda; breadcrumb: Gösterge Paneli › Personel Yönetimi › Personel Ürün Puanları).
- **Amaç:** Personelin kendi biriktirdiği puanla hangi ürünü ücretsiz alabileceğini ve bunun kaç puan gerektirdiğini ürün bazında belirlemek.
- **Başlık:** "Personel Ürün Puanları (N)" + "Rehber · 1 dk" düğmesi; altında kısa açıklama satırı.
- **Üst düğmeler:** Yok (ekleme formu yok; bütün ürünler otomatik listelenir).
- **Filtreler:** ÜRÜN ADI (metin kutusu) · KATEGORİ (aranabilir seçim; "Tüm kategoriler" + tüm menü kategorileri; seçilince adres çubuğuna kategori parametresi eklenir, yanında X ile temizlenir).
- **Tablo:** Kategoriye göre gruplanmış; her grubun başlık satırında kategori adı. Bir kategori seçiliyken grup başlığının sağında "Kategoriye Uygula" düğmesi görünür.
  - Sütunlar: ÜRÜN | KAÇ PUAN İLE ÜCRETSİZ ALINIR (sayı kutusu, satır içinde düzenlenir) | PERSONEL ALABİLİR Mİ? (anahtar).
  - Satır içi kayıt: Puan kutusundan çıkınca (Tab/odak kaybı) ve anahtara basınca onay sorulmadan anında kaydedilir, sağ üstte "Güncellendi" bildirimi çıkar. Kaydet düğmesi yok.
  - Puan girildiğinde anahtar kendiliğinden açılmıyor; ikisi ayrı alanlar.
- **Sayfalama:** "N öğeden N tanesi listelendi" · "Sayfa başına satır" seçimi (varsayılan 1000) · "Sayfa x / y" ile ilk/önceki/sonraki/son düğmeleri.
- **Toplu işlem / dışa aktarma:** Satır seçimi ve dışa aktarma yok; toplu işlem yalnızca "Kategoriye Uygula".
- **Pencere — "Kategoriye Toplu Uygula":** Açıklama: seçili kategorideki tüm ürünlere aşağıdaki değerler uygulanır. Alanlar: "Kaç Puan İle Ücretsiz Alınır" (sayı, boş bırakılabilir) · "Personel alabilir mi?" (Değiştirme / Açık / Kapalı; varsayılan Değiştirme). Düğmeler: İptal · Uygula. (Açılıp İptal edildi, uygulanmadı.)
- **İlişkiler:** Ürünler ve kategoriler Menü Yönetimi'nden gelir; puanın personele nasıl kazandırıldığı bu sayfada görünmüyor (Personel Yönetimi tarafı başka ajanın kapsamında).
- **Boş durum:** Görülmedi (filtre her zaman en az DENEME ürünlerini getirdi).
- **Eski panele göre fark:** Eski panelde karşılığı bu turda karşılaştırılmadı.

## 1 (devam). Menü Yönetimi — kalan görünümler ve İşlemler sayfaları

Doğrulama notu (1.1'e): Kategori satırı "⋯" › Düzenle çekmecesinin başlığı gerçekten "Kategoriyi Düzenle", alt düğmeleri "İptal" | "Kaydet" (kontrol edildi, İptal ile kapatıldı). Liste görünümündeki satır menüsü yalnızca Düzenle / Kopyala / Arşivle; "Yeni Alt Kategori" bu menüde yok, POS görünümünde var (aşağıda).

### 1.1.b POS görünümü — /products/categories/pos?parent=<kategoriId>[&cat=<altKategoriId>]
- **Geçiş:** Menü Yönetimi başlığındaki "POS" sekmesi. Breadcrumb: … › Menü Yönetimi › POS Görünümü. Sayfa son seçilen görünümü hatırlıyor (menüden tekrar girince doğrudan POS görünümü açıldı).
- **Amaç:** Menüyü kasadaki POS ekranına benzer kutucuk düzeninde görüp oradan düzenlemek.
- **Üst kısım:** Liste | POS sekmeleri, "Arşivi Göster" anahtarı (adrese show_archive=true ekler), "İşlemler" menüsü (liste görünümüyle aynı 7 öğe). "Kategori Ekle" düğmesi bu görünümde yok; yerine sekme satırında "+ Yeni Kategori".
- **Kategori sekmeleri:** Üst satırda ana kategoriler (renkli kısaltma rozetiyle) + "+ Yeni Kategori"; seçili ana kategorinin yanında "⋯" menüsü: Düzenle · Kopyala · **Taşı…** · Arşivle. İkinci satırda o kategorinin alt kategorileri + "+ Yeni Alt Kategori" (alt kategori yoksa "Bu kategorinin alt kategorisi yok" yazısı).
- **İçerik alanı:** "Bu kategoride ara..." arama kutusu. Ana kategori alt kategori içeriyorsa "ALT KATEGORİLER" başlığı altında alt kategori kartları (ok ile girilir). Ürün içeren kategoride ürün kutucukları: renkli kare içinde ad kısaltması (görsel yoksa), altında ürün adı, "Menü" rozeti (menü ürünlerinde) ve fiyat; sonda kesik çizgili "+ Yeni Ürün" kutucuğu.
- **Boş durum:** Ürünsüz kategoride büyüteç simgesi, "Bu kategoride ürün yok" ve "+ Yeni Ürün" düğmesi.
- **Pencere — "Kategoriyi Taşı":** Açıklama: kategorinin nereye taşınacağını seçin. Alan: "Hedef" (seçim, "Hedef seçin"). Düğmeler: İptal · Taşı (hedef seçilmeden pasif). Açılıp İptal edildi.
- **"+ Yeni Alt Kategori":** 1.1'deki "Yeni Kategori" çekmecesinin aynısı; "Üst Kategori" alanı seçili ana kategoriyle önceden dolu. Kaydedince "Kategori oluşturuldu", yeni alt kategori sekmesi açılır ve adres &cat=<id> alır. (DENEME - SİL Alt Kategori bu yolla oluşturuldu.)

### 1.6 Toplu Fiyat Düzenle — /products/categories/all-products
- **Geçiş:** İşlemler › Toplu Fiyat Düzenle. Breadcrumb: … › Menü Yönetimi › Tüm Ürünler. Başlığın solunda geri oku.
- **Amaç:** Tüm ürünlerin fiyatını ve KDV oranını tek ekranda düzenlemek.
- **Başlık:** "Toplu Fiyat Düzenle" + "Rehber · 1 dk"; açıklama: tüm ürün fiyatları ve KDV oranları tek ekranda.
- **Filtreler:** "Ürün adı veya barkod ara..." · "Arşivi Göster" anahtarı.
- **Tablo:** Kategori başına bir kart (başlık: kategori adı + ürün sayısı; sağda "KDV Oranını Güncelle"). Sütunlar: ÜRÜN (menü ürünlerinde "Menü" rozeti) | BARKOD (yoksa "—") | FİYAT (sayı kutusu) | KDV ORANI (seçim).
  - KDV seçenekleri: "—" (boş), %10 KDV, %20 KDV, %1 KDV, %0 KDV ve restoranda tanımlı diğer vergi oranları (listede başka bir ajanın DENEME vergi kaydı da görünüyor).
  - Kayıt: Satır içi, alandan çıkınca onaysız kaydedilir; kutunun yanında yeşil tik belirir (bildirim çıkmadı). Ayrı Kaydet düğmesi yok.
- **Pencere — "Kategori KDV oranını güncelle":** Açıklama: kategorideki tüm ürünlerin KDV oranı seçilen değere ayarlanır. Alan: "KDV Oranı" (seçim). Düğmeler: İptal · Uygula. Açılıp İptal edildi.
- **Sayfalama / dışa aktarma:** Yok; bütün kategoriler tek sayfada alt alta.

### 1.7 Excel ile Toplu Fiyat Güncelleme — /products/categories/bulk-update-prices
- **Geçiş:** İşlemler › Excel ile Toplu Fiyat Güncelleme. Breadcrumb: … › Menü Yönetimi › Toplu Fiyat Güncelle. Geri oku var.
- **Amaç:** Bir kategori seçip Excel dosyası yükleyerek o kategorideki ürün fiyatlarını toplu güncellemek.
- **Alanlar:** "Kategori" (aranabilir seçim; ana ve alt kategoriler girintili) · "Excel Dosyası" (sürükle-bırak alanı + "Dosya Seç"; .xlsx, en fazla 25 MB). Düğme: "Devam Et" (dosya seçilmeden pasif).
- **Gözlem:** Kategori seçildikten sonra da şablon indirme bağlantısı görünmedi; dosyanın beklenen sütunları ekranda yazmıyor.
- Dosya yüklenmedi; sonraki adım (eşleştirme/önizleme) görülmedi.

### 1.8 Barkod Etiketleri — /products/barcode-labels
- **Geçiş:** İşlemler › Barkod Etiketleri. Breadcrumb yalnızca "Gösterge Paneli". Geri oku var.
- **Amaç:** Seçilen ürünlerin barkod etiketlerini PDF olarak üretmek.
- **Sekmeler:** "Ara ve Seç" (ürün adıyla arama kutusu + "Ara" düğmesi, sonuç listesi; boşken "Ürün bulunamadı") | "Barkod Listesi Yapıştır" (çok satırlı kutu; her satıra bir barkod, boşluk/virgül/noktalı virgülle de ayrılabilir; altında "N barkod algılandı" sayacı ve "Eşleştir" düğmesi).
- **Sağ panel:** "Seçilen Ürünler (N)" (boşken "Henüz ürün seçilmedi"), "Etiket Boyutu" seçimi: A4 (sayfa başına çoklu) · Etiket (60×40 mm termal yazıcı); "PDF İndir" (seçim yokken pasif; indirme yapılmadı).
- **Gözlem:** "DENEME" aramasında sonuç çıkmadı; barkodu olmayan ürünler bu ekranda listelenmiyor gibi.

### 1.9 Tekrarlanan Barkodlar — /products/recurring-barcodes
- **Geçiş:** İşlemler › Tekrarlanan Barkodlar. Geri oku var.
- **Amaç:** Aynı barkodu kullanan ürünleri listelemek; çakışmayı gidermek için ürün düzenleme sayfasına yönlendirir.
- **Boş durum:** Liste simgesi + "Tekrarlanan barkod bulunmadı." (dolu hâl görülmedi).

### 1.10 Ürün Rapor Grupları — /products/report-groups
- **Geçiş:** İşlemler › Ürün Rapor Grupları (menüde ayrı öğe değil). Breadcrumb yalnızca "Gösterge Paneli".
- **Amaç:** Ürün ve kategori raporlarında kullanılacak gruplama etiketlerini tanımlamak (kategori formundaki "Rapor Grubu" alanını besler).
- **Başlık:** "Ürün Rapor Grupları (N)" + "Rehber · 2 dk". Üstte "Arşivi Göster" anahtarı ve "+ Rapor Grubu Ekle".
- **Boş durum:** Grafik simgesi, "Henüz rapor grubu eklenmemiş" ve "+ Rapor Grubu Ekle".
- **Tablo:** Ad (sıralanabilir) | Rapor Türü (rozet) | Grup Kodu (yoksa "—") | İşlemler ("⋯": Düzenle · Arşivle).
- **Çekmece — "Yeni Rapor Grubu":** Ad (örnek ipucu bir kategori adı) · Rapor Türü (Ürün Sayısı / Opsiyon Sayısı / Her İkisi; varsayılan Ürün Sayısı) · Grup Kodu (opsiyonel). Düğmeler: İptal · Oluştur. Kayıt sonrası "Rapor grubu oluşturuldu" ve satır listede görünür.

## Menü dışı sayfalar
- /products/categories/<kategoriId> — kategori detayı (ürün listesi) (1.2)
- /products/categories/<kategoriId>/products/<ürünId> — ürün detayı (1.3, 1.5)
- /products/categories/pos?parent=…&cat=… — POS görünümü (1.1.b)
- /products/categories/all-products — Toplu Fiyat Düzenle (1.6)
- /products/categories/bulk-update-prices — Excel ile Toplu Fiyat Güncelleme (1.7)
- /products/barcode-labels — Barkod Etiketleri (1.8)
- /products/recurring-barcodes — Tekrarlanan Barkodlar (1.9)
- /products/report-groups — Ürün Rapor Grupları (1.10; eski paneldeki menü öğesinin karşılığı)
- /accounting/product-costs/<ürünId> — ürün maliyet detayı, ürün detayındaki "Maliyet →" bağlantısından (1.4)
- /products/bundle-slots/<slotId> — menü slotu detayı (3.3)
- /products/product-variants/<id> — ürün opsiyonu detayı (2.3)

## Görülemeyenler
- Görsel yükleme (kategori/ürün "Görsel Seç", ürün Görseller kartı): dosya yükleme yasak olduğu için açılmadı.
- Excel ile Toplu Fiyat Güncelleme'nin dosya sonrası adımları ve beklenen dosya biçimi: yükleme yapılmadı.
- Excele Aktar, Barkod Etiketleri "PDF İndir": indirme yasak, tıklanmadı.
- Değişiklikleri POS'a Aktar: gerçek POS cihazlarına senkron tetikleyeceği için tıklanmadı; çıkan onay/sonuç görülmedi.
- Menü Slotları boş durumu (liste hep dolu kaldı); Tekrarlanan Barkodlar dolu hâli; Personel Ürün Puanları boş durumu.
- Kategori "Kopyala" ve Rapor Grubu "Düzenle" sonrası davranış ayrıca denenmedi (ürün Kopyala'nın onaysız kopya ürettiği görüldü, 1.2).
- Arama kutularının sunucu mu yoksa ekran içi mi aradığı ayrıntılı test edilmedi.
- İsteğe Bağlı Opsiyonlar kartının Opsiyonel grupla dolu hâli (yalnızca Zorunlu grup oluşturuldu).
- Kategoriye Toplu Uygula / KDV Oranını Güncelle / Kategoriyi Taşı pencerelerinin Uygula sonrası davranışı (hepsi İptal edildi).

## Sorulacak
- Test kayıtlarının silinmesi: hiçbir şey silinmedi/arşivlenmedi. Temizlik kim tarafından ve nasıl yapılacak? (Liste: 99-deneme-pos-menu.md.)
- Ürün Opsiyonu düzenleme hatası: Çoklu Seçim grubunu düzenlerken Seçim Durumu boş geliyor ve min/max alanları gizleniyor (2.2). Kardo'ya bildirilmeli mi?
- Menü slotu oluşturulunca ürüne otomatik bağlanmıyor, ayrıca "Menü slotu ekle" gerekiyor (1.5/3.x). Bu beklenen akış mı?
- Ürün Rapor Grupları ve Toplu Fiyat / Barkod ekranları menüde ayrı öğe olarak değil yalnızca İşlemler altında. Yeni panel dokümantasyonunda nerede anlatılsın?
- Barkod Etiketleri aramasının barkodsuz ürünleri göstermemesi: beklenen davranış mı?
- Excel ile Toplu Fiyat Güncelleme için şablon nereden alınıyor (Excele Aktar çıktısı mı)?
- Personel Ürün Puanları menüde Personel Yönetimi altında ama adresi /products altında; puanın personele nasıl kazandırıldığı hangi sayfada yönetiliyor?
