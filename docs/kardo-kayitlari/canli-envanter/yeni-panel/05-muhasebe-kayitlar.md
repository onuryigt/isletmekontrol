DURUM: tamam

# 05 — Muhasebe Kayıtları (adisyon, hesap, gider kayıtları) — yeni panel envanteri

Ajan: muhasebe-kayitlar. Okuma: 13 Aralık 2026 (TR). Yalnızca yapı; gerçek veri yazılmadı.

## Ortak öğeler (tüm muhasebe sayfalarında)
- Üst çubuk: kenar çubuğu aç/kapa, kırıntı yolu (Gösterge Paneli › Muhasebe Kayıtları › Sayfa), "Kardo Asistan" düğmesi, "Ara…" (⌘K, sayfalar arası gezinme araması), Yardım, Dil (TR), Bildirimler.
- Sayfa başlığının yanında çoğu sayfada mor "Rehber · N dk" düğmesi (adım adım nasıl yapılır turu; "Bitirilmemiş rehber var" rozeti). Turlara girilmedi.
- Tarih Aralığı seçicisi (ortak bileşen): hazır seçenekler Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel. "Özel" seçilince iki aylık takvim açılır (ay ve yıl açılır listeleri, ileri/geri okları, üstte "başlangıç → bitiş · N gün" özeti), altta "Temizle" ve "Uygula". Seçili aralık alanın içinde "×" ile temizlenir.

### Adisyonlar — /accounting/receipts
- Menü yolu: Muhasebe Kayıtları › Adisyonlar
- Amaç: Açık ve kapalı adisyonları, kalemlerini ve ödemelerini görüntülemek.
- Üst düğmeler / işlemler: başlıkta kayıt sayısı "Adisyonlar (N)"; "Rehber · 2 dk" (Adisyonları incele turu). Yeni adisyon açma düğmesi yok (adisyon POS'tan gelir).
- Filtreler:
  - Tarih Aralığı | tarih aralığı seçici (ortak) | hazır seçenekler + Özel | varsayılan "Tüm zamanlar"
  - Durum | açılır liste | Tüm Adisyonlar, Açık, Kapalı | varsayılan "Tüm Adisyonlar"
- Sekmeler: yok.
- Tablo sütunları: Adisyon Numarası (sıralanabilir, "#N" biçimi), Masa ("Bölüm - Masa" biçimi), Müşteri Sayısı, Oluşturulma Saati (sıralanabilir, "gg Ay ss:dd"), Kapatılma Saati (sıralanabilir; açıksa "—"), Toplam Tutar, İndirim Tutarı, Ödenen Tutar, İşlemler.
- Satır işlemleri: göz simgesi → adisyon detay sayfası (/accounting/receipts/<kimlik>).
- Toplu işlem, dışa aktarma, arama kutusu: yok. Sayfalama: 1 kayıtla görünmedi (çok kayıtta görülemedi).
- Boş durum: görülemedi (1 kayıt var).
- Ekle/Düzenle formu: yok.
- Not: Görev tanımında "kapalı" denen tek adisyon panelde **Açık** durumda (kapatılma saati boş, kalan tutar var).

### Adisyon Detayı — /accounting/receipts/<kimlik> (menü dışı)
- Nasıl ulaşıldı: Adisyonlar listesinde satırdaki göz simgesi.
- Başlık alanı: geri oku, "#N" adisyon numarası, "Rehber · 2 dk" düğmesi, altında "Bölüm - Masa · tarih saat".
- Sağ üst işlemler:
  - "+ Ödeme Ekle" → sağdan açılan çekmece (aşağıda).
  - "Adisyonu Kapat" (mor). Kalan tutar varken pasif; üzerine gelince ipucu: adisyonda kalan tutar olduğu, kapatmadan önce ödeme eklenmesi gerektiği. Basılmadı.
- Özet kartı: rozetler — durum (Açık/Kapalı), sipariş tipi (ör. Salon), "Açan: <personel>"; dört gösterge: TOPLAM, ÖDENEN, KALAN, İNDİRİM.
- "Kalemler" bölümü: açıklama "Adisyondaki ürün satırları"; uyarı: kalemler oluşturulduktan en geç 14 gün sonrasına kadar kaldırılıp geri alınabilir. Tablo sütunları: Ürün, Adet, Birim Fiyat, Tutar, Personel, işlem simgesi. Satır işlemi: "Kalemi kaldır" (kutu simgesi); kaldırılmış kalem soluk/üstü silik gösterilir ve işlemi "Kalemi geri al" olur. Basılmadı.
- "Ödemeler" bölümü: açıklama "Adisyona bağlı ödeme hareketleri"; boş durum "Bu adisyonda ödeme yok." (Ödeme varsa satır sütunları görülemedi.)
- Pencere — "Ödeme Ekle" çekmecesi (açıldı, İptal ile kapatıldı, kaydedilmedi): alt başlık "Bu adisyona manuel bir ödeme kaydı ekleyin."
  - Ödeme Yöntemi | açılır liste | zorunlu (görünüşe göre) | işletmenin ödeme tipleri: Nakit, Kredi Kartı, Ödenmez | yer tutucu "Yöntem seçin"
  - Tutar | sayı | zorunlu | varsayılan kalan tutar dolu | altında "Kalan tutar: ₺…" bilgisi
  - Not | metin | isteğe bağlı | yer tutucu "Opsiyonel açıklama"
  - Düğmeler: İptal, "Ödemeyi Ekle" (gönder), sağ üstte kapat (×).
- İlişkiler: veri POS satış ekranından gelir; ödemeler "Ödemeler" sayfasını, kalemler "Satılan Ürünler"i besler; masa bilgisi Bölümler/Masalar'dan.
- Görülemeyen: kapalı adisyonun detayı, ödeme satırlarının sütunları, iptal/iade gösterimi, Adisyonu Kapat onay penceresi (kural gereği basılmadı).

### Hesaplar — /accounting/daily-summary
- Menü yolu: Muhasebe Kayıtları › Hesaplar
- Amaç: Seçilen tarih aralığı için günlük hesap özetini (gün sonu dökümü) göstermek; rehber adı "Günlük hesapları oku".
- Üst düğmeler / işlemler: "Rehber · 1 dk"; başlık altında "Aralık: gg/aa/yyyy - gg/aa/yyyy" bilgisi; sağ üstte "Açık Adisyonlar" (bağlantı → Adisyonlar sayfası, durum filtresi "Açık" hazır seçili olarak), "Excel'e Aktar", "PDF'e Aktar" (dışa aktarma biçimleri: Excel, PDF — tıklanmadı).
- Filtreler: Tarih Aralığı | tarih aralığı seçici | bu sayfada kısaltılmış hazır liste: Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Özel; listenin üstünde "En fazla 92 gün" sınırı yazıyor | varsayılan: dünle biten son 7 gün (bugün dahil değil). Seçim adres çubuğuna yansır (date_from=today gibi). "Bugün" seçilince iş günü tarihi gösterildi (gece yarısından sonra hâlâ önceki gün: gün dönümü saati gece yarısından sonra).
- Sekmeler: yok.
- İçerik: veri olduğunda özet kartları/tablolar gelir; bu hesapta hiç kapalı adisyon olmadığı için yalnızca boş durum görüldü.
- Boş durum: grafik simgesi ve "Bu tarih aralığında veri yok".
- Ekle/Düzenle formu, satır işlemi, sayfalama: yok.
- İlişkiler: kapalı adisyonlar ve ödemelerden beslenir (açık adisyon sayılmıyor gibi görünüyor); Açık Adisyonlar bağlantısıyla Adisyonlar'a geçiş.
- Görülemeyen: veri dolu görünüm (kart başlıkları, ödeme tipi kırılımı, gün satırları vb.) — kapalı adisyon yok.

### Satılan Ürünler — /accounting/receipt-items
- Menü yolu: Muhasebe Kayıtları › Satılan Ürünler
- Amaç: Adisyonlardaki tüm ürün kalemlerini satır satır listelemek.
- Üst düğmeler: başlıkta kayıt sayısı "Satılan Ürünler (N)", "Rehber · 1 dk" (Satılan ürünleri incele), sağ üstte "Excel'e Aktar" (biçim: Excel; tıklanmadı).
- Filtreler (tek satır):
  - Arama | metin | yer tutucu "Ürün adı..."
  - Tarih aralığı | tarih seçici (ortak) | varsayılan son 7 gün + bugün (ör. 8 günlük aralık) | "×" ile temizlenir
  - Ürün Durumu | açılır liste | Tümü, Masaya Eklenmedi, Onaylandı | varsayılan Tümü
  - "Filtreler" düğmesi → açılır panel:
    - İkram | açılır | Tümü, Evet, Hayır | Tümü
    - Silindi | açılır | Tümü / Evet / Hayır (aynı yapı) | Tümü
    - Atık | açılır | Tümü / Evet / Hayır | Tümü
    - İndirim Yapıldı | açılır | Tümü / Evet / Hayır | Tümü
    - Personel | personel seçici | yer tutucu "Personel seçin..."
    - Silen Personel | personel seçici | yer tutucu "Personel seçin..."
- Tablo sütunları: Ürün (sıralanabilir), Masa, Tarih (sıralanabilir), Adet, Toplam, İndirim, Tutar, Durum (renkli rozet, ör. "Mutfağa Gönderilmeden Silindi"; boşsa "—"), Not, İndirim Sebebi (ör. "Adisyon: Manuel İndirim" — indirimin adisyon düzeyinde mi kalem düzeyinde mi olduğu ve türü), Personel, İşlemler.
- Satır işlemi: göz simgesi → ilgili kalemin bağlı olduğu Adisyon Detayı sayfası.
- Silinmiş kalemler listede kalır, durum rozetiyle işaretlenir.
- Toplu işlem: yok. Sayfalama: 4 kayıtta görünmedi.
- Boş durum: görülemedi.
- İlişkiler: kalemler POS adisyonlarından gelir; Adisyon Detayı'na geçiş; Personel filtreleri Personel Yönetimi'nden beslenir.

### Ödemeler (Ödeme Hareketleri) — /accounting/transactions
- Menü yolu: Muhasebe Kayıtları › Ödemeler (sayfa başlığı "Ödeme Hareketleri (N)")
- Amaç: Tüm adisyonlardaki ödeme satırlarını tek listede göstermek.
- Üst düğmeler: "Rehber · 1 dk"; sağ üstte "XLSX İndir" (biçim: XLSX; tıklanmadı).
- Filtreler:
  - Tarih aralığı | tarih seçici (ortak) | varsayılan "Bu ay" (ayın 1'i → bugünkü iş günü) | "×" ile temizlenir
  - Ödeme Yöntemi | açılır liste | Tüm Yöntemler + işletmenin ödeme tipleri (Nakit, Kredi Kartı, Ödenmez) | Tüm Yöntemler
  - "Filtreler" paneli:
    - Banka | açılır | yalnızca "Tüm Bankalar" (tanımlı banka/POS yokken liste boş) | Tüm Bankalar
    - Kaynak | açılır | Tüm Kaynaklar, POS Cihazı, QR Ödeme, TSM, Kullanıcı | Tüm Kaynaklar
    - Ödeme Durumu | açılır | Tüm Durumlar, Başarılı, Bekliyor, Başarısız | Tüm Durumlar
    - Silinmiş | açılır | Hepsi, Hayır, Evet | Hepsi
- Tablo: bu hesapta hiç ödeme olmadığından sütunlar görülemedi.
- Boş durum: büyüteç simgesi + "Seçilen tarih aralığı ve filtrelerle eşleşen ödeme yok."
- Ekle formu: yok (ödeme yalnızca POS'tan veya Adisyon Detayı'ndaki "Ödeme Ekle" çekmecesinden girilir).
- İlişkiler: Adisyon Detayı'ndaki Ödemeler bölümüyle aynı veri; ödeme tipleri POS ödeme tipi ayarlarından, bankalar banka/ÖKC (TSM) tanımlarından gelir.
- Görülemeyen: tablo sütunları, satır işlemleri, sayfalama.

### Tutar Hatalı Adisyonlar — /accounting/receipt-amount-mismatches
- Menü yolu: Muhasebe Kayıtları › Tutar Hatalı Adisyonlar
- Amaç: Adisyon toplamı (onaylı kalemler − indirim + servis) ile başarılı ödemeler toplamı arasında 0,20 ₺'den fazla fark olan adisyonları bulmak ve düzeltmek/uzlaştırmak. Açıklama metni açık adisyonların eksik ödenmiş sayılmadığını belirtir.
- Üst düğmeler: "Rehber · 1 dk" (Tutarı hatalı adisyonları düzelt); dışa aktarma yok.
- Filtreler:
  - Tür | açılır | Tüm Türler, İnceleme Bekleyen, Fazla Ödenmiş, Eksik Ödenmiş, Uzlaştırılmış | yer tutucu "Tür" (Tüm Türler)
  - Tarih aralığı | tarih seçici (ortak) | varsayılan bu ay (1'i → bugün) | "×" ile temizlenir
- Tablo: kayıt olmadığından sütunlar/satır işlemleri (ör. uzlaştır/incele) görülemedi. Tür seçeneklerinden satırların "uzlaştırma" durumu taşıdığı anlaşılıyor.
- Boş durum: ünlem simgesi + "Seçilen aralıkta tutarı hatalı adisyon yok."
- Ekle formu: yok.
- İlişkiler: Adisyonlar + Ödemeler verisinden hesaplanır; satırlar muhtemelen Adisyon Detayı'na gider (görülemedi).
- Not: Bu sayfaya ilk girişte "Kardo Asistan" yan paneli açık geldi (paylaşılan arayüz durumu); hiçbir şey yazılmadan × ile kapatıldı.

### Ürün KDV Oranları — /accounting/product-pos-types
- Menü yolu: Muhasebe Kayıtları › Ürün KDV Oranları
- Amaç: POS entegrasyonlarında (yazar kasa/ÖKC) kullanılan ürün KDV gruplarını tanımlamak.
- Üst düğmeler: başlıkta sayı "Ürün KDV Oranları (N)", "Rehber · 1 dk" (Ürün KDV oranlarını tanımla), sağ üstte mor "+ Ürün KDV Oranı Ekle".
- Filtre, arama, sekme, dışa aktarma, sayfalama: yok.
- Tablo sütunları: Ad (sıralanabilir), Vergi Oranı (sıralanabilir, "%N" biçimi; boşsa "—"), Pos Sırası (sıralanabilir; boşsa "—"), İşlemler ("⋯" menüsü).
- Hazır gelen kayıtlar: %10, %20, %1, %0 KDV grupları (POS sırası 1–4).
- Satır işlemleri ("⋯"): Düzenle (kalem simgesi), Sil (kırmızı, çöp kutusu simgesi).
- Ekle formu — sağdan açılan çekmece "Yeni Ürün KDV Oranı" (simge: %):
  - Ad | metin | zorunlu | — | boş | doğrulama: boş gönderilince "Ad zorunludur"
  - Vergi Oranı | sayı | isteğe bağlı (boş kaydedilebildi) | — | boş | en az 0 (negatif girilince tarayıcı uyarısı "Değer 0 veya daha büyük olmalıdır")
  - Pos Sırası | sayı | isteğe bağlı (boş kaydedilebildi) | — | boş | ÖKC'deki departman/sıra numarası
  - Düğmeler: İptal, Kaydet, sağ üst × kapat.
- Düzenle formu: aynı çekmece, başlık "Ürün KDV Oranını Düzenle", alanlar dolu gelir.
- Sil onayı: küçük pencere "Ürün KDV Oranını Sil" — bu oranı silmek istediğinize emin misiniz sorusu; düğmeler İptal ve kırmızı "Sil". (İptal edildi.)
- Kaydet sonrası: çekmece kapanır, sağ üstte yeşil bildirim ("Ürün KDV oranı oluşturuldu" / "... güncellendi"), kayıt listenin sonuna eklenir, başlıktaki sayı artar.
- İlişkiler: ürün kartlarında (Menü Yönetimi) seçilen KDV grubu buradan gelir; POS/ÖKC entegrasyonuna giden satışlarda vergi sınıfı olarak kullanılır.

### Adisyon Raporları — /accounting/reports
- Menü yolu: Muhasebe Kayıtları › Giderler › Adisyon Raporları (menü haritasında Giderler altında)
- Amaç: Günlük ciro özeti ve XLSX dışa aktarma araçları.
- Üst düğmeler: "Rehber · 2 dk" (Adisyon raporlarını al).
- Filtre kartı: Tarih Aralığı | tarih seçici | kısa liste: Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Özel; "En fazla 92 gün" sınırı | varsayılan Bugün (iş günü) | "×" ile temizlenir.
- "Günlük Özet" kartı: açıklama "Seçilen aralıktaki onaylanmış işlemler"; sağında iki dışa aktarma düğmesi: "Günlük Rapor (XLSX)" ve "Kalem Listesi (XLSX)" (tıklanmadı).
- Boş durum: "Bu aralıkta işlem yok."
- Tablo/özet içeriği: veri olmadığı için görülemedi.
- Form, satır işlemi, sayfalama: yok.
- İlişkiler: onaylanmış (kapanmış) adisyon işlemlerinden beslenir; Hesaplar sayfasının dışa aktarma odaklı karşılığı.

### Sabit Maliyetler (Sabit Giderler) — /accounting/fixed-costs
- Menü yolu: Muhasebe Kayıtları › Giderler › Sabit Maliyetler (sayfa başlığı "Sabit Giderler (N)")
- Amaç: Tedarikçiye bağlı tekrarlayan giderleri (kira, elektrik, su, internet…) tanımlamak; rehber adı "Sabit giderleri otomatik faturaya çevir" — tanımlanan günlerde sistem tedarikçi adına otomatik alış faturası açıyor.
- Üst düğmeler: "Rehber · 2 dk", sağ üstte mor "+ Sabit Gider Ekle".
- Filtre, arama, sekme, dışa aktarma: yok. Sayfalama: 1 kayıtta görünmedi.
- Boş durum: döngü simgesi, "Henüz sabit gider yok" ve ortada "+ Sabit Gider Ekle" düğmesi.
- Tablo sütunları: Tedarikçi (mor bağlantı), Açıklama, Periyot (rozet: Günlük/Aylık/Yıllık), Tutar (sıralanabilir; değişken fiyatlıda "Değişken" yazar), İşlemler (göz simgesi + "⋯").
- Satır işlemleri: göz → detay sayfası; "⋯" → Düzenle, Sil (kırmızı).
- Ekle formu — sağ çekmece "Yeni Sabit Gider" (döngü simgesi):
  - Tedarikçi | aranabilir açılır liste ("Ara" kutulu, Tedarikçiler listesinden) | zorunlu ("Tedarikçi zorunludur") | yer tutucu "Tedarikçi seçin"
  - Açıklama | çok satırlı metin | isteğe bağlı | yer tutucu örnekleri kira/elektrik/su/internet
  - Periyot | açılır | Günlük, Aylık, Yıllık | varsayılan Aylık
  - Fiyatlandırma | açılır | Sabit, Değişken | varsayılan Sabit
  - Tutar | sayı | Fiyatlandırma "Sabit" iken görünür ve zorunlu ("Tutar zorunludur"); "Değişken" seçilince gizlenir | yer tutucu "örn. 5000"
  - Ayın Günleri | 1–31 arası çoklu seçilebilir gün düğmeleri | yalnız Periyot "Aylık" iken görünür; en az bir gün zorunlu ("Aylık periyot için en az bir gün gerekir")
  - Yıllık Plan | metin | yalnız Periyot "Yıllık" iken görünür; yer tutucu her girişin ay/gün biçiminde yazılacağını söylüyor
  - (Periyot "Günlük" iken gün/plan alanı yok.)
  - Sözleşme | dosya yükleme düğmesi | isteğe bağlı | JPG/PNG/GIF/PDF, en fazla 10MB (yüklenmedi)
  - Düğmeler: İptal, Kaydet, × kapat.
- Düzenle formu: aynı çekmece, başlık "Sabit Gider Düzenle", alanlar ve seçili günler dolu.
- Sil onayı: "Sabit Gideri Sil" — bu sabit gideri silmek istediğinize emin misiniz; İptal / kırmızı Sil. (İptal edildi.)
- Kaydet sonrası: çekmece kapanır, yeşil bildirim "Sabit gider oluşturuldu", satır listede belirir, sayı artar.
- Detay sayfası — /accounting/fixed-costs/<kimlik> (menü dışı; göz simgesiyle): başlık tedarikçi adı, altında açıklama; sağ üst "⋯" (Düzenle, Sil). Bilgi kartı: TEDARİKÇİ, TUTAR (değişkende "Değişken" + faturanın tutarsız açılacağı ve tutarın sonra girileceği notu), PERİYOT (ör. "Aylık" + "Her ayın N. günleri"), FİYATLANDIRMA. Ayrı kartlar: "Açıklama", "Sözleşme" (boşsa "Sözleşme yüklenmemiş"). Oluşturulmuş faturaların listesi detayda görünmedi.
- İlişkiler: Tedarikçiler modülünden beslenir; Alış Faturaları/Faturalar'ı otomatik besler (periyot gününde fatura oluşur).

### Personel Ödemeleri — /accounting/shop-accountings
- Menü yolu: Muhasebe Kayıtları › Giderler › Personel Ödemeleri
- Amaç: Personele ait maaş, prim, avans, borç ve diğer finansal kayıtları (tahakkuk = borç, ödeme) tutmak; rehber "Personel borç ve ödemelerini takip et".
- Üst düğmeler: "Rehber · 2 dk"; sağ üstte "+ Borç Ekle" (gri) ve mor "+ Ödeme Ekle". Boş durumda ortada "+ Kayıt Ekle".
- Filtreler:
  - Tarih | tarih seçici (ortak) | varsayılan "Tüm zamanlar"
  - Personel | çoklu seçim (aranabilir) | personel listesi | boş
  - İşlem Türü | çoklu seçim (arama, "Tümünü Seç", altta "Kapat") | Belirtilmedi, Maaş, Prim, BES, Mesai, Avans, Taksi, Diğer | boş
  - "Filtreler" paneli: Hareket Tipi (çoklu: Borç, Ödeme), Ödeme Şekli (çoklu: Nakit, Havale). Aktif filtre sayısı düğmede "Filtreler (N)" olarak görünür; seçili filtreler altta çip olarak listelenir (× ile kaldırılır) ve sağda "Tümünü temizle" bağlantısı çıkar. Filtreler adres çubuğuna yansır.
- Özet kartları (filtre uygulanınca liste üstünde görünür): TOPLAM BORÇ, TOPLAM ÖDEME, KALAN.
- Tablo: kayıt olmadığından sütunlar görülemedi.
- Boş durum: cüzdan simgesi + "Henüz personel kayıt yok" + "Kayıt Ekle"; filtreli boş durumda "Filtrelere uyan kayıt yok".
- Ekle formu — sağ çekmece; başlık Kayıt Tipi'ne göre "Yeni Borç" ya da "Yeni Ödeme":
  - Personel | açılır liste | zorunlu (görünüşe göre) | işletmenin personeli | yer tutucu "Personel seçin"
  - Kayıt Tipi | açılır | Borç, Ödeme | "Borç Ekle"den açılınca Borç
  - Kategori | açılır | Maaş, Prim, BES, Mesai, Avans, Taksi, Diğer | varsayılan Maaş
  - Tutar | sayı | zorunlu (görünüşe göre) | varsayılan 0
  - Tarih | tarih seçici düğmesi | — | boş
  - Ödeme Tipi | açılır | Nakit, Havale | varsayılan Nakit | yalnız Kayıt Tipi "Ödeme" iken
  - Açıklama | çok satırlı metin | isteğe bağlı
  - Belge / Bordro | dosya yükleme | isteğe bağlı | JPG/PNG/GIF/PDF | yalnız "Ödeme" iken
  - Düğmeler: İptal, Kaydet, × kapat.
- Kural gereği kaydedilmedi ve boş gönderim de denenmedi (gizli alan varsayılan olarak gerçek personeli seçili tutuyor; yanlışlıkla kayıt oluşma riski). Doğrulama iletileri görülemedi.
- İlişkiler: Personel Yönetimi'ndeki personel kartlarından beslenir; gider raporlarını ve personel cari bakiyesini besler.

### Birim Maliyetler (Ürün Maliyetleri) — /accounting/product-costs
- Menü yolu: Muhasebe Kayıtları › Giderler › Birim Maliyetler (sayfa başlığı "Ürün Maliyetleri (N)")
- Amaç: Menü ürünlerinin reçeteye göre güncel maliyeti, kârı ve maliyet geçmişi.
- Üst düğmeler: "Rehber · 2 dk" (Ürün maliyetini ve kârını izle); sağda "Arşivi Göster" anahtarı (arşivlenmiş ürünleri listeye katar), "XLSX İndir" (biçim XLSX; tıklanmadı), mor "Tümünü Hesapla" (tüm maliyetleri yeniden hesaplar — kural gereği BASILMADI).
- Arama: "Ürün adına göre ara..." metin kutusu. Başka filtre yok.
- Tablo sütunları (hepsi sıralanabilir): Ürün (mor bağlantı), Satış Fiyatı ("₺ / birim" biçimi), Maliyet, Opsiyon Gruplarına Göre Maliyet Aralığı (min–max), Brüt Kâr, Kâr Marjı (%), Maliyet Üzerine Kâr (%), İşlemler (göz + "⋯").
- Satır işlemleri: göz → ürün maliyet detayı; "⋯" → yalnızca "Yeniden Hesapla" (BASILMADI). Ürün adı bağlantısı da detaya gider. Reçetesiz/maliyetsiz üründe marjlar "—".
- Boş durum: görülemedi.
- Detay sayfası — /accounting/product-costs/<ürün kimliği> (menü dışı): başlık ürün adı, "Rehber", sağ üstte "Yeniden Hesapla" (basılmadı). Özet kartı: ÜRÜN TİPİ (ör. Adet), SATIŞ FİYATI, MALİYET, MİN, MAX, BRÜT KÂR. "Ana Reçete" tablosu: Hammadde (stok kalemine bağlantı), Miktar, Birim, Maliyet. "Ek Seçenekler" tablosu: Hammadde, Miktar, Fiyat, Varsayılan (Evet/Hayır), Maliyet. "Ürün Opsiyonları" kartı (boşsa "Opsiyon tanımlı değil"). "Brüt Kar Grafiği" (kayıt sayısı, "Min/Max Gizle" anahtarı, zaman ekseninde çizgi grafik) ve altında geçmiş tablosu: Zaman, Brüt Kâr, Maliyet.
- Ekle/Düzenle formu: yok (veri Menü Yönetimi ürün reçetesinden ve stok maliyetlerinden gelir).
- İlişkiler: Menü Yönetimi (ürün, reçete, opsiyon), Stok (hammadde birim maliyeti, alış faturaları); hammadde bağlantısı stok kalemi sayfasına gider.

### Kasa Kapanışları — /accounting/register-closings
- Menü yolu: Muhasebe Kayıtları › Giderler › Kasa Kapanışları
- Amaç: Günlük kasa mutabakatı (gün sonu kupür sayımı, ödeme tipi toplamları, kasadan yapılan giderler); rehber "Kasa kapanışını denetle ve onayla" — kapanışların denetlenip onaylandığı bir akış var.
- Üst düğmeler: "Rehber · 2 dk", sağ üstte mor "+ Yeni Kapanış".
- Filtre, arama, dışa aktarma: görünmedi (kayıt yok).
- Boş durum: hesap makinesi simgesi + "Henüz kasa kapanışı yok" (boş durumda ayrıca ekle düğmesi yok).
- Tablo, satır işlemleri, onay düğmesi, detay sayfası: kayıt olmadığından görülemedi.
- Ekle formu — sağ çekmece "Yeni Kasa Kapanışı" (açıldı, İptal ile kapatıldı, KAYDEDİLMEDİ):
  - Tarih | tarih seçici | — | varsayılan bugünkü iş günü | "×" ile temizlenir
  - "Kasa Para Sayımı" tablosu (sütunlar Kupür, Adet, Tutar): satırlar Açılış Tutarı, ₺0,05, ₺0,10, ₺0,25, ₺0,50, ₺1, ₺5, ₺10, ₺20, ₺50, ₺100, ₺200; her satırda adet girişi, tutar sütunu otomatik hesaplanır; en altta "Toplam".
  - Nakit | sayı
  - Mobil Uygulama | sayı | yardım: yalnızca Kardo ile işletmeye özel mobil uygulama kullanan işletmeler için
  - Kredi Kartı | sayı
  - "Giderler" bölümü: "+ Gider Ekle" ile satır eklenir; her satırda Açıklama (metin), Tutar (sayı) ve kırmızı çöp kutusu (satırı kaldır); boşken "Gider yok".
  - Düğmeler: İptal, Kaydet, × kapat.
- Doğrulama iletileri: kaydetmeye basılmadığı için görülemedi.
- İlişkiler: POS'taki gün sonu/kasa kapanışıyla eşleşir; Hesaplar ve gider raporlarını besler; ödeme tipleri (Nakit, Kredi Kartı, Mobil Uygulama) POS ayarlarından.

### Diğer Ödemeler — /accounting/other-payments
- Menü yolu: Muhasebe Kayıtları › Giderler › Diğer Ödemeler
- Amaç: Adisyon dışı ödeme ve tahsilatların (fatura/cari kaynaklı) toplamlarını ödeme şekline göre özetlemek; rehber "Diğer ödemeleri topla".
- Üst düğmeler: yalnızca "Rehber · 1 dk"; başlık altında "Aralık: gg/aa/yyyy - gg/aa/yyyy". **Ekle düğmesi ve formu bu sayfada yok** (kayıtlar başka modüllerden — fatura ödemesi/tahsilatı, cari hareket — geliyor gibi görünüyor). Dışa aktarma yok.
- Filtreler:
  - Tarih Aralığı | tarih seçici (ortak, tam liste + Özel) | varsayılan "Bu ay" (ayın 1'i → bugünün takvim günü) | "×" ile temizlenir
  - Fatura Tipi | açılır | Tümü, Ödeme, Tahsilat | Tümü
  - Ara | metin | yer tutucu "Fatura no veya stok kalemi"
- Özet kartları: GENEL TOPLAM; altında ödeme şekline göre NAKİT, KREDİ KARTI, HAVALE.
- Tablo / liste: veri olmadığından satır yapısı görülemedi; ayrı bir boş durum iletisi yok (yalnızca 0 tutarlı kartlar).
- İlişkiler: Faturalar / Alış-Satış Faturaları ödeme kayıtları ve Cari Hesap hareketlerinden beslendiği düşünülüyor (doğrulanamadı).

## Menü dışı sayfalar
- Adisyon Detayı — /accounting/receipts/<kimlik> (Adisyonlar ve Satılan Ürünler'deki göz simgesinden).
- Sabit Gider Detayı — /accounting/fixed-costs/<kimlik> (Sabit Maliyetler satırındaki göz simgesinden).
- Ürün Maliyet Detayı — /accounting/product-costs/<ürün kimliği> (Birim Maliyetler'de göz simgesi veya ürün adı bağlantısı).
- Adisyonlar, açık filtreli — /accounting/receipts?active=open (Hesaplar sayfasındaki "Açık Adisyonlar" bağlantısı).

## Görülemeyenler
- Hesaplar, Adisyon Raporları, Ödemeler, Tutar Hatalı Adisyonlar, Diğer Ödemeler: veri dolu görünüm (tablo sütunları, satır işlemleri, sayfalama) — hesapta kapalı adisyon ve ödeme hiç yok.
- Kapalı adisyonun detayı, adisyon detayında ödeme satırları, iptal/iade gösterimi; "Adisyonu Kapat" onay penceresi (kural gereği basılmadı).
- Kasa Kapanışları: liste, detay ve onay akışı (kayıt yok; deneme kaydı açmak kural dışı).
- Personel Ödemeleri: liste sütunları ve form doğrulama iletileri (kayıt açılmadı, boş gönderim denenmedi).
- Birim Maliyetler: "Arşivi Göster" açıkken liste (anahtar değiştirilmedi), boş durum.
- Tüm sayfalarda "Rehber" turlarının içeriği (açılmadı).
- Dışa aktarma dosyalarının içeriği (indirme yasak).

## Sorulacak
1. Sabit gider deneme kaydı ("DENEME - SİL Sabit Maliyet", tedarikçi "DENEME - SİL Tedarikçi", Aylık, her ayın 1'i, Değişken fiyat) sistem tarafından her ayın 1'inde otomatik olarak **tutarsız bir alış faturası açacak** (detay sayfası bunu söylüyor). 1 Ocak'tan önce silinmesi/arşivlenmesi gerekiyor mu? (Ajan silme yapmadı.)
2. "DENEME - SİL KDV" grubu Ürün KDV Oranları listesinde duruyor (%0, POS sırası boş); POS/ÖKC entegrasyonuna gidebilecek bir tanım, silinsin mi?
3. Kasa Kapanışı, Personel Ödemesi/Borç (gerçek personel adına), Adisyona manuel ödeme: formlar okundu, kaydedilmedi. Liste/detay/onay ekranlarını görmek için gerçek finansal kayıt gerekir — açılsın mı?
4. Görevde "kapalı" denen tek adisyon panelde **Açık** görünüyor (ödeme yok, kalan tutar var). Bilinçli mi?
5. "Tümünü Hesapla" / "Yeniden Hesapla" (Birim Maliyetler) düğmelerinin etkisi denenmedi; görmek istenirse onay gerekir.
