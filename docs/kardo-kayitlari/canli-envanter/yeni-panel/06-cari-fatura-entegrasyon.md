DURUM: tamam

# 06 — Cari, Fatura ve Entegrasyon (yeni panel)

Ajan: cari-fatura-entegrasyon. Başlangıç: 13 Aralık 2026.

## Ortak öğeler (bu modüldeki tüm sayfalarda)
- Üst çubuk: kenar çubuğu aç/kapa, kırıntı yolu (Gösterge Paneli > Muhasebe Kayıtları > Sayfa > Kayıt), Kardo Asistan düğmesi, "Ara…" (Ctrl/⌘K navigasyon araması), Yardım, Dil (TR), Bildirimler.
- Başlık yanında "Rehber · 2 dk" düğmesi: açılır kutuda rehber adı + kısa açıklama + "Başlat" / "Atla". Henüz bitmemişse noktayla işaretli ("Bitirilmemiş rehber var"). Rehberler tıklanmadı (Başlat), yalnızca metni okundu.
- Bildirimler sağ üstte açılır toast: başarılıda yeşil ("… oluşturuldu"), hatada kırmızı ("Stok kartı seçin" gibi).
- Satır işlemleri: göz (Göster, detay sayfasına bağlantı) + üç nokta menüsü (Düzenle / Arşivle). Arşivle onay penceresi: başlık "Arşivle", metin "“<ad>” öğesini arşivlemek istediğinize emin misiniz? İstediğiniz zaman arşivden geri getirebilirsiniz.", düğmeler İptal / Arşivle (kırmızı).

### Tedarikçiler — /accounting/suppliers
- Menü yolu: Muhasebe Kayıtları › Tedarikçiler
- Amaç: Faturalar ve sabit giderlerle ilişkilendirilen tedarikçi (satıcı cari) listesi; alt başlık metni bunu söylüyor.
- Başlık: "Tedarikçiler (N)" — sayı kayıt adedi. Rehber: "Nasıl yapılır: Tedarikçileri ve carilerini yönet · ~2 dk".
- Üst düğmeler / işlemler: "Arşivi Göster" (anahtar/switch; açıkken arşivlenmiş tedarikçileri listeler), "KDV Raporu" (bağlantı → /accounting/suppliers/vat-report, menü dışı sayfa), "Tümünü Dışa Aktar" (dosya indirir; tıklanmadı), "+ Tedarikçi Ekle" (mor, birincil).
- Filtreler: sayfa üstünde ayrı filtre / arama kutusu yok (yalnızca Arşivi Göster anahtarı).
- Tablo sütunları: Ad (mor bağlantı, detaya gider) | Telefon | Şehir | Vergi No | Güncel Borç (₺, 2 ondalık) | İşlemler (göz + üç nokta). Boş hücreler "—".
- Satır işlemleri: göz = detay sayfası; üç nokta = Düzenle (aynı çekmece, başlığı düzenleme modunda) / Arşivle (onay penceresi yukarıda). Silme yok, yalnızca arşivleme.
- Sayfalama: 1 kayıtla görünmedi.
- Boş durum: ortada bina simgesi, "Henüz tedarikçi yok", altında "+ Tedarikçi Ekle" düğmesi.
- Ekle formu (sağdan açılan çekmece, başlık "Yeni Tedarikçi", sağ üstte X):
  - Ad | metin | ZORUNLU (boş gönderince alan altında "Ad zorunludur")
  - İletişim Kişisi | metin | isteğe bağlı
  - Telefon | metin | isteğe bağlı
  - Faks | metin | isteğe bağlı
  - E-posta | e-posta türü | isteğe bağlı
  - Adres | metin | isteğe bağlı
  - Şehir | serbest metin (liste değil) | isteğe bağlı
  - Vergi Dairesi | metin | isteğe bağlı
  - Vergi No | metin | isteğe bağlı
  - Etiketler | metin, yer tutucu "Virgül ile ayrılmış etiketler" | isteğe bağlı
  - Alt düğmeler: İptal / Kaydet
- Kaydet sonrası: çekmece kapanır, toast "Tedarikçi oluşturuldu", listede yeni satır, başlıktaki sayı artar, Güncel Borç ₺0,00.
- İlişkiler: Faturalar (alış/gider, ödeme, irsaliye), sabit giderler; KDV Raporu.

#### Tedarikçi detayı (cari ekstre) — /accounting/suppliers/<id> (menü dışı; listedeki ad ya da göz ile)
- Başlık: geri oku + tedarikçi adı + Rehber; sağ üstte üç nokta (Düzenle / Arşivle).
- Özet kartları (4): CARİ BAKİYE ("Bakiye: ₺…") | TOPLAM BORÇ | TOPLAM ALACAK | TOPLAM ÖDEME.
  - Gözlem: taslak alış faturası kaydedildikten sonra Toplam Borç arttı ama Cari Bakiye 0 kaldı (bakiye büyük olasılıkla yalnızca onaylı hareketleri sayıyor — doğrulanmadı).
- "Cari Hareketler" kartı, alt metni "Tedarikçiye ait fatura, ödeme ve irsaliye geçmişi"; sağda üç nokta menüsü: "+ Yeni Gider Faturası", "+ Yeni Ödeme", "+ Yeni İrsaliye", "Excele Aktar" (indirme; tıklanmadı).
- Hareket tablosu sütunları: TARİH | FATURA NO | YÖNTEM (ör. Alış Faturası) | BORÇ | ALACAK | ÖDEME | KÜMÜLATİF (yürüyen bakiye) | ONAY (rozet; taslakta "—") | işlemler: göz (fatura detayına bağlantı /accounting/invoices/<id>) + kalem (düzenle çekmecesi).
- Boş durum: "Bu tedarikçi için kayıt bulunmuyor".
- "Yeni Ödeme" ve "Yeni İrsaliye" ve "Yeni Gider Faturası" aynı "Yeni Fatura" çekmecesini açar; yalnızca Fatura Türü ve Ödeme Yöntemi önceden seçili gelir (Ödeme→Nakit, Gider→Alış/Gider + Alış Faturası) ve tedarikçi önceden seçilidir. Ödeme formu okunup İptal edildi (kayıt açılmadı).

### Fatura formu (ortak çekmece: "Yeni Fatura" / "Fatura Düzenle")
Açıldığı yerler: tedarikçi detayı menüsü, müşteri işletme detayı, Faturalar sayfaları (aşağıda), fatura detayı › Düzenle.
- Karşı Taraf | iki seçenekli düğme grubu | SATICI / ALICI. SATICI seçiliyken tedarikçi alanları, ALICI seçiliyken alıcı (müşteri) alanları görünür; ALICI'ya geçince Fatura Türü kendiliğinden "Satış / Gelir" olur.
- Fatura Türü | açılır liste | Satış / Gelir, Alış / Gider, Ödeme, İrsaliye, Tahsilat.
- Ödeme Yöntemi | açılır liste; seçenekler Fatura Türü'ne göre değişir:
  - Ödeme / Tahsilat → Nakit, Kredi Kartı, Havale, Transfer, Kasa Faturası
  - Alış / Gider → Alış Faturası, İptal Faturası Tersi
  - Satış / Gelir → Satış Faturası, İptal Faturası
- (SATICI) Tedarikçi Tipi | açılır liste | Tedarikçi, Şube (şubeler arası alış). Tedarikçi | aranabilir seçim kutusu.
- (ALICI) Alıcı Tipi | açılır liste, yer tutucu "Alıcı tipini seçin" | Müşteri İşletme, Şube. Müşteri | aranabilir seçim, yer tutucu "Müşteri seçin".
- Fatura No | metin.
- Tarih | tarih seçici, varsayılan bugün, X ile temizlenebilir.
- Ödeme Tarihi | tarih seçici, boş (vade).
- Açıklama | metin.
- ÖTV | İskonto | KDV Tutarı | Genel Toplam | sayı, varsayılan 0. Alt not: "Toplamlar kalemlerden hesaplanır ve kayıtta yeniden hesaplanır." Kalem girildikçe Genel Toplam kendiliğinden güncellendi.
- Fatura Eki | dosya seç düğmesi | JPG / PNG / GIF / PDF, en fazla 10 MB (yükleme yapılmadı).
- Kalemler (yalnız Alış/Gider ve Satış/Gelir türünde görünür; Ödemede yok) | "+ Stoklu Ürün Ekle" düğmesi; boşken "Henüz kalem yok". Her kalem satırı:
  - Stok Kartı | aranabilir seçim (stoklu ürünler listesi) — seçilince Birim stok kartının biriminden kendiliğinden dolar
  - Miktar | sayı
  - Birim | açılır liste: Miligram, Gram, Kilogram, Mililitre, Santilitre, Litre, Milimetre, Adet, Deste, Düzine
  - Birim Fiyat | sayı
  - KDV % | açılır liste: %1, %10, %20, %0
  - satır sağında "+" (satır çoğalt/alt satır ekle — denenmedi) ve çöp kutusu (satırı formdan kaldır)
- Doğrulama: kalem satırı boşken Kaydet → kırmızı toast "Stok kartı seçin". Fatura No zorunluluğu ayrıca denenmedi (doldurulmuştu).
- Taslak/Onay: formda taslak/onay seçeneği yok; kaydedilen fatura "Taslak" durumunda oluşur. Onay ayrı işlem (fatura detayında "Onayla").
- Alt düğmeler: İptal / Kaydet. Kaydet sonrası: toast "Fatura oluşturuldu", çekmece kapanır, açıldığı sayfadaki liste yenilenir.

### Fatura detayı — /accounting/invoices/<id> (menü dışı; cari hareketlerdeki göz ile)
- Kırıntı: Muhasebe Kayıtları > Faturalar > <Fatura No>. Rehber: "Faturaları yönet" (alış, satış, ödeme, tahsilat ve irsaliye kayıtlarını bulma, taslakları onaylama, kalem inceleme).
- Başlık: Fatura No + altında tarih; sağda durum rozeti ("Taslak") ve üç nokta menüsü: Düzenle (çekmece "Fatura Düzenle"), Onayla (tıklanmadı), Fatura PDF (indirme/görüntü; tıklanmadı), İrsaliye PDF (tıklanmadı), Sil (kırmızı).
- Sil onay penceresi: başlık "Faturayı Sil", metin "Bu faturayı silmek istediğinize emin misiniz?", İptal / Sil. (Açılıp İptal edildi.)
- Özet kartı alanları: FATURA TÜRÜ | ÖDEME YÖNTEMİ | TEDARİKÇİ (bağlantı, tedarikçi detayına) | GENEL TOPLAM | KDV TUTARI | ÖTV | İSKONTO | ÖDEME TARİHİ.
- "Kalemler" tablosu: STOK KARTI | MİKTAR | BİRİM | ETİKETLER | BİRİM FİYAT | KDV % | İSKONTO TUTARI | SATIR TUTARI.
- Not: kalem satırında "Etiketler" sütunu var → kalemlere etiket bağlanabiliyor (Etiketler sayfası / Fatura Kalemleri ile ilişkili); formda kalem etiketi alanı görülmedi.

- Arşivi Göster açılınca adrese show_archive=true eklenir; liste arşivlenmişleri de içerir (aktif kayıt yine görünür).

#### Tedarikçi KDV Raporu — /accounting/suppliers/vat-report (menü dışı; Tedarikçiler › "KDV Raporu")
- Kırıntı Tedarikçiler'de kalır. Başlık "KDV Raporu", alt metin: seçili tarih aralığındaki tedarikçi KDV toplamları.
- Üst düğme: "Excele Aktar" (indirme; tıklanmadı; veri yokken soluk/pasif görünüyor).
- Filtre: Tarih Aralığı | tarih aralığı seçici | varsayılan bir önceki ayların başından dünü kapsayan aralık (açılışta 01 Eyl → 12 Ara görüldü, yani yaklaşık son 3 ay başı → dün) | X ile temizlenir.
- Tarih aralığı seçici (modüldeki diğer tarih filtreleriyle aynı bileşen): sol tarafta hazır aralıklar: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel. Sağda iki aylık takvim (ay ve yıl açılır listeleri, yıl 2021–2027, ileri/geri okları), üstte "<başlangıç> → <bitiş> · N gün" özeti, altta "Temizle" ve "Uygula".
- Boş durum: kutu simgesi + "Bu aralıkta KDV içeren tedarikçi yok". Tablo sütunları veri olmadığından görülemedi.
- HATA: "Tüm zamanlar" seçilince "Doğrulama hatası: Geçersiz tarih aralığı" iletisi ve "Tekrar dene" düğmesi çıkıyor (ürün hatası).
- Eski panele göre: eski menüdeki "Tedarikçi KDV Raporu" buraya taşınmış.

### Müşteri İşletmeler (Fatura Müşterileri) — /accounting/invoice-customers
- Menü yolu: Muhasebe Kayıtları › Müşteri İşletmeler (menüde bu adla; sayfa başlığı "Fatura Müşterileri (N)").
- Amaç: Satış faturalarında kullanılan kurumsal alıcılar (alt metin: faturalarda kullanılan satış müşterileri).
- Rehber: "Nasıl yapılır: Müşteri işletmeleri yönet · ~2 dk".
- Üst düğmeler: "Arşivi Göster" anahtarı, "KDV Raporu" (bağlantı → /accounting/invoice-customers/vat-report), "Tümünü Dışa Aktar" (tıklanmadı), "+ Müşteri Ekle".
- Filtre/arama: yok (yalnızca arşiv anahtarı).
- Tablo sütunları: Ad (sıralanabilir — başlıkta sıralama oku var) | Telefon | Şehir | Vergi No | İşlemler (göz + üç nokta). Tedarikçilerden farkı: "Güncel Borç" sütunu yok.
- Yükleniyor durumu: 5 satırlık iskelet (gri çubuklar).
- Satır işlemleri: göz (detay) | üç nokta: Düzenle / Arşivle.
- Boş durum: kişiler simgesi, "Henüz fatura müşterisi yok", "+ Müşteri Ekle".
- Ekle formu (çekmece "Yeni Fatura Müşterisi"): Ad (zorunlu, "Ad zorunludur") | İletişim Kişisi | Telefon | Faks | E-posta (e-posta türü) | Adres | Şehir (serbest metin) | Vergi Dairesi | Vergi No — hepsi metin, Ad dışında isteğe bağlı. Tedarikçi formundan farkı: Etiketler alanı yok. İptal / Kaydet.
- Kaydet sonrası: toast "Müşteri oluşturuldu", çekmece kapanır, listeye eklenir.

#### Müşteri İşletme detayı — /accounting/invoice-customers/<id> (menü dışı)
- Başlık: geri oku + ad + Rehber; sağ üstte üç nokta (Düzenle / Arşivle).
- Özet kartları (3): CARİ BAKİYE (pozitif bakiye kırmızı "Borç: ₺…" olarak yazılıyor) | TOPLAM SATIŞ | TOPLAM TAHSİLAT.
  - Gözlem: taslak satış faturası kaydedilince Cari Bakiye hemen "Borç" gösterdi; tedarikçide taslak alış faturası bakiyeye yansımamıştı (tutarsızlık; sorulacak).
- "Cari Hareketler" kartı (alt metin: müşteriye ait fatura, tahsilat ve irsaliye geçmişi), üç nokta menüsü: "+ Yeni Gelir Faturası", "+ Yeni Tahsilat", "+ Yeni İrsaliye", "Excele Aktar" (tıklanmadı).
- Hareket tablosu: TARİH | FATURA NO | YÖNTEM | ALACAK | ÖDEME | KÜMÜLATİF (satış eksi olarak birikir) | ONAY | işlem: yalnızca kalem (düzenle) — kalemsiz satış faturasında göz (detay) simgesi görünmedi; tedarikçi tarafında kalemli faturada göz vardı.
- Boş durum: "Bu müşteri için kayıt bulunmuyor".
- "Yeni Gelir Faturası" → ortak fatura çekmecesi, ALICI seçili, Fatura Türü Satış / Gelir, Ödeme Yöntemi Satış Faturası, Alıcı Tipi Müşteri İşletme, Müşteri önceden seçili.
- Doğrulama: Fatura No boşken Kaydet → kırmızı toast "Doğrulama hatası: Fatura No doldurulmalı". Kalemsiz satış faturası (yalnız Genel Toplam girilerek) kaydedilebiliyor.
- Yeni Tahsilat: Fatura Türü Tahsilat ile aynı çekmece (kayıt açılmadı).

#### Müşteri KDV Raporu — /accounting/invoice-customers/vat-report (menü dışı)
- Tedarikçi KDV Raporu ile aynı yapı: başlık "KDV Raporu", alt metin müşteri KDV toplamları, "Excele Aktar", Tarih Aralığı seçici (aynı hazır aralıklar, varsayılan aynı), boş durum "Bu aralıkta KDV içeren müşteri yok". Sütunlar veri olmadığından görülemedi.
- Eski panele göre: eski "Müşteri KDV Raporu" buraya taşınmış.

### Faturalar — /accounting/invoices
- Menü yolu: Muhasebe Kayıtları › Faturalar
- Amaç: tüm fatura türlerinin (tedarikçi/müşteri faturaları, irsaliye ve iade; ödeme/tahsilat dahil) tek liste.
- Başlık "Faturalar (N)"; Rehber "Faturaları yönet".
- Üst düğmeler: "Arşivi Göster" anahtarı, "XLSX İndir" (biçim XLSX; tıklanmadı), "+ Fatura Ekle" (ortak fatura çekmecesi; varsayılan SATICI + Alış / Gider + Alış Faturası + Tedarikçi Tipi Tedarikçi, Tedarikçi boş "Tedarikçi seçin").
- Sekmeler: Tümü | Onaysız (adres approved_eq=false) | Onaylı (approved_eq=true).
- Filtreler:
  - Hızlı Arama | metin, yer tutucu "Fatura no veya açıklama..." | içine yazınca sağda temizle (X) ve satırın sonunda "Filtrele" düğmesi beliriyor; arama ancak Filtrele'ye basınca uygulanıyor (adres q=…).
  - Fatura Türü | açılır liste | Tüm Fatura Tipleri, Satış / Gelir, Alış / Gider, Ödeme, İrsaliye, Tahsilat | varsayılan Tüm Fatura Tipleri.
  - Tarih Aralığı | ortak tarih aralığı seçici (hazır aralıklar Bugün … Tüm zamanlar, Özel) | varsayılan "Tüm zamanlar".
- Tablo sütunları: Tarih (sıralanabilir) | Fatura No | Tür (rozet: Alış / Gider, Satış / Gelir …) | Cari (tedarikçi ya da müşteri adı) | Ödeme Yöntemi | Tutar (sıralanabilir) | Durum (rozet: Taslak; onaylıda farklı rozet beklenir — görülemedi) | İşlemler: göz "Detayları göster" (→ /accounting/invoices/<id>) + üç nokta.
- Satır üç nokta menüsü: Düzenle | Onayla | Fatura PDF | İrsaliye PDF | Sil. (Onayla, PDF'ler ve Sil kullanılmadı; Sil onay metni fatura detayıyla aynı.)
- Boş durum (filtre sonucu): büyüteç simgesi + "Filtreye uyan fatura yok".
- Sayfalama: 2 kayıtla görünmedi.
- Fatura detayı yukarıda anlatıldı. Kalemsiz satış faturasında "Kalemler" kartı hiç görünmüyor; tarafa göre üçüncü kart başlığı "TEDARİKÇİ" ya da "MÜŞTERİ" (bağlantı, cari detayına). Satış faturasının menüsü de aynı: Düzenle / Onayla / Fatura PDF / İrsaliye PDF / Sil — e-Fatura/GİB gönderimi seçeneği menüde görülmedi.
- Not: Faturalar listesinde eklediğimiz iki deneme faturası dışında kayıt yoktu (işletmede fatura kaydı kullanılmıyor görünüyor).

### Satış Faturaları — /accounting/income-invoices
- Menü yolu: Muhasebe Kayıtları › Gelirler › Satış Faturaları
- Amaç: müşteri işletmelere ve şubelere kesilen satış (gelir) faturalarının ayrı listesi. Rehber: "Nasıl yapılır: Satış faturası kes · ~2 dk".
- Üst düğmeler: "Arşivi Göster" anahtarı, "+ Satış Faturası Ekle" (bağlantı → /accounting/income-invoices/new, tam sayfa form). Bu sayfada dışa aktarma düğmesi yok.
- Sekmeler: Tümü | Onaysız | Onaylı.
- Filtreler: Hızlı Arama (metin "Fatura no veya açıklama..." + yanında büyüteç düğmesi ile uygulanır) | Tarih Aralığı (ortak seçici, varsayılan Tüm zamanlar). Fatura Türü filtresi yok (sabit Satış/Gelir).
- Tablo sütunları: Tarih (sıralanabilir) | Fatura No | Açıklama | Tutar (sıralanabilir) | Durum (Taslak rozeti) | İşlemler: göz (→ /accounting/invoices/<id> ortak fatura detayı) + üç nokta: Düzenle | Onayla | Sil (PDF seçenekleri bu listede yok).
- Düzenle: sağdan çekmece "Satış Faturasını Düzenle" — yeni sayfadaki form alanlarının aynısı (Fatura Eki, Cari, Fatura No, Fatura Tarihi, Ödeme Tarihi, Açıklama Ekle, Kalemler, İskonto Ekle, Ara Toplam/KDV/Genel Toplam), İptal / Kaydet. Dikkat: ortak çekmeceyle kalemsiz kaydedilen faturayı bu formda açınca Genel Toplam ₺0,00 görünüyor (toplam kalemlerden hesaplanıyor; kaydedilirse tutar sıfırlanabilir — kaydedilmedi).

#### Yeni Satış Faturası — /accounting/income-invoices/new (menü dışı; "Satış Faturası Ekle")
- Kırıntı: Muhasebe Kayıtları > Satış Faturaları > Yeni Satış Faturası; geri oku; Rehber.
- Fatura Eki | dosya seçici | kabul: PDF / görsel / XML (UBL-TR) / CSV / JSON / HTML, en fazla 10 MB (yükleme yapılmadı).
- "AI ile Kalemleri Oku" düğmesi (dosya seçilmeden pasif) + yanında "Sağlayıcı / model seç" ok düğmesi (dosya yokken menü açılmadı). Yüklenen faturayı yapay zekâyla okuyup kalemleri doldurma özelliği; AI Ayarları sayfasıyla ilişkili. Çalıştırılmadı.
- Cari | aranabilir seçim, yer tutucu "Müşteri veya şube seçin"; açılır listede iki grup: "Müşteriler" (Müşteri İşletmeler kayıtları) ve "Şubeler" (işletmenin kendi şube(ler)i); üstte "Müşteri veya şube ara..." arama kutusu. ZORUNLU ("Cari seçilmeli").
- Fatura No | metin | ZORUNLU ("Fatura no doldurulmalı").
- Fatura Tarihi | tarih, varsayılan bugün, X ile temizlenir.
- Ödeme Tarihi | tarih, boş.
- "+ Açıklama Ekle" → Açıklama metin alanı açılır (sağında X ile kaldırılır).
- Kalemler | "+ Stoklu Ürün Ekle"; sayfa açılışta bir boş kalem satırıyla gelir. Kalem satırı: Stok Kartı (aranabilir) | Miktar | Birim (Miligram, Gram, Kilogram, Mililitre, Santilitre, Litre, Milimetre, Adet, işletmenin özel stok birimleri, Deste, Düzine) | Birim Fiyat | KDV (%1, %10, %20, %0) | Etiketler ("Etiket seçin" çoklu seçim — etiket tanımı olmadığından liste açılmadı) | "Fiyata KDV dahil" onay kutusu | sağda "+" ("Alan ekle": açılan menüde "İskonto" → satır iskontosu alanı) ve çöp kutusu (satırı sil).
- Alt toplam kutusu: "+ İskonto Ekle" (fatura geneli iskonto tutarı alanı açar, X ile kaldırılır), Ara Toplam, KDV, Genel Toplam (otomatik).
- Alt düğmeler: İptal (listeye döner) / Kaydet.
- Boş gönderim: kırmızı toast "Lütfen işaretli alanları kontrol edin." + alan altı iletileri "Cari seçilmeli", "Fatura no doldurulmalı" (alanlar kırmızı çerçeve).
- Not: bu tam sayfa form ortak "Yeni Fatura" çekmecesinden daha zengin (satır etiketi, KDV dahil, satır iskontosu, AI okuma, XML/UBL-TR eki). İki ayrı form yolu var.

### Alış Faturaları — /accounting/expense-invoices
- Menü yolu: Muhasebe Kayıtları › Giderler › Alış Faturaları
- Amaç: tedarikçilerden gelen alış faturaları. Rehber: "Nasıl yapılır: Alış faturası gir · ~2 dk".
- Yapı Satış Faturaları ile birebir aynı: "Arşivi Göster", "+ Alış Faturası Ekle" (→ /accounting/expense-invoices/new), sekmeler Tümü / Onaysız / Onaylı, Hızlı Arama (büyüteçle uygula) + Tarih Aralığı (varsayılan Tüm zamanlar), sütunlar Tarih ↕ | Fatura No | Açıklama | Tutar ↕ | Durum | İşlemler (göz → ortak fatura detayı; üç nokta: Düzenle / Onayla / Sil). Dışa aktarma düğmesi yok.
- Düzenle: çekmece "Alış Faturasını Düzenle" (tam sayfa formun alanları). Kayıtlı kalem doğru yükleniyor (stok kartı, miktar, birim, fiyat, KDV); Birim listesi stok kartının birim ailesine göre daraltılıyor (kilogramlı kalemde yalnız Miligram / Gram / Kilogram).

#### Yeni Alış Faturası — /accounting/expense-invoices/new (menü dışı)
- Yeni Satış Faturası sayfasının aynısı; farklar: başlık "Yeni Alış Faturası", Cari yer tutucusu "Tedarikçi seçin" ve açılır listede gruplar "Tedarikçiler" + "Şubeler". Alanlar: Fatura Eki (PDF/görsel/XML UBL-TR/CSV/JSON/HTML ≤10 MB), AI ile Kalemleri Oku + Sağlayıcı/model seç, Cari, Fatura No, Fatura Tarihi, Ödeme Tarihi, + Açıklama Ekle, Kalemler (Stok Kartı, Miktar, Birim, Birim Fiyat, KDV, Etiketler, Fiyata KDV dahil, + Alan ekle → İskonto, çöp), + İskonto Ekle, Ara Toplam / KDV / Genel Toplam, İptal / Kaydet. Doğrulama iletileri satış formuyla aynı olmalı (boş gönderim burada ayrıca denenmedi).
- Birim listesinde işletmenin özel stok birimleri de çıkıyor (stok ajanının deneme birimi görüldü).
- İlişki: alış faturası kalemi stok kartına bağlı → stok girişi / maliyet. Deneme faturası "Taslak"ken stok tarafına etkisi bu ajan tarafından ölçülmedi (Stok Girişi / Stok Kartları stok ajanında).

### WEGS Gelen Faturalar — /accounting/wegs-incoming-invoices
- Menü yolu: Muhasebe Kayıtları › Giderler › WEGS Gelen Faturalar
- Amaç: WEGS e-fatura entegratörüne gelen alış e-faturalarını listeleyip incelemek ve Kardo'ya (alış faturası olarak) aktarmak. Alt metin: içeri almadan önce inceleyin. Rehber: "Nasıl yapılır: WEGS'e gelen faturaları aktar · ~2 dk".
- Üst düğmeler: "WEGS bağlantı ayarları" (dişli simgesi; bağlantı → /integrations/wegs-settings) | "Yenile" (WEGS'ten listeyi yeniden çeker; tıklanmadı).
- Filtre satırı:
  - Aktarım durumu | açılır liste | Aktarılmamışlar, Aktarılmışlar, Tümü | varsayılan Aktarılmamışlar.
  - Satıcı adı arama | metin, yer tutucu örnek bir satıcı adı ("örn. …").
  - Kardo Tedarikçisi | aranabilir seçim (gelen faturayı eşlenmiş Kardo tedarikçisine göre süzme) — açınca "Eşleşen tedarikçi yok" yazdı (Vergi No'su olmayan deneme tedarikçisi listelenmedi; muhtemelen VKN eşleşmesi olan tedarikçiler listeleniyor).
  - "Filtreler" düğmesi → açılır panel: VKN/TCKN arama kutusu + Tarih Aralığı (ortak seçici, varsayılan Tüm zamanlar).
- Mevcut durum (hata durumu): gelen kutusu simgesi, "Hata: WEGS yapılandırması eksik. Lütfen WEGS API anahtarınızı tanımlayın." + "WEGS bağlantı ayarları" (birincil) ve "Tekrar dene" düğmeleri. WEGS bağlı olmadığından tablo sütunları, satır işlemleri (aktar / incele / eşleştir) ve fatura önizleme penceresi GÖRÜLEMEDİ.
- İlişkiler: WEGS Ayarları (API anahtarı), Fatura Satır Eşleşmeleri (gelen satırları stok kartına eşleme), Alış Faturaları (aktarılan faturalar), Tedarikçiler (VKN eşleşmesi).

### Fatura Kalemleri — /accounting/invoice-items
- Menü yolu: Muhasebe Kayıtları › Giderler › Fatura Kalemleri
- Amaç: ONAYLI faturalardaki tüm ürün kalemlerini satır satır listeleyen rapor (alt metin bunu söylüyor). Rehber: "Nasıl yapılır: Fatura kalemlerini incele · ~1 dk".
- Başlık "Fatura Kalemleri (N)". Üst düğme: "Excel'e Aktar" (tıklanmadı).
- Filtreler (tek satır):
  - Arama | metin, yer tutucu "Fatura no veya ürün adı..."
  - Tarih aralığı | ortak seçici | varsayılan bu ayın başı → bugün | X ile temizlenir
  - Fatura Türü | açılır liste | Tümü, Satış / Gelir, Alış / Gider, İrsaliye
  - "Filtreler" düğmesi → panel: Etiketler | çoklu seçim ("Seçenekleri seçin"; etiket tanımı olmadığından seçenek yok)
- Boş durum: belge simgesi + "Seçilen filtrelerle eşleşen kalem bulunamadı." Deneme faturaları taslak olduğu için burada listelenmedi → tablo sütunları görülemedi (onay gerektirir).
- İlişkiler: fatura kalemleri (stok kartı, etiket) → stok maliyeti / Birim Maliyetler; Etiketler sayfasıyla gider sınıflandırma.

### Etiketler — /accounting/tags
- Menü yolu: Muhasebe Kayıtları › Etiketler
- Amaç: fatura satırlarına takılan maliyet/gelir etiketleri; harcama ve geliri tedarikçi ve belge türünden bağımsız bir eksende gruplamak için. Rehber: "Nasıl yapılır: Fatura etiketlerini düzenle · ~1 dk".
- Başlık "Etiketler (N)". Üst: "Arşivi Göster" anahtarı + "+ Yeni Etiket".
- Filtreler: "Etiket adı" arama kutusu | Yön açılır listesi: Tümü, Gelir ve Gider, Gelir, Gider.
- Tablo sütunları: Etiket (sıralanabilir; ad, seçilen renkte rozet olarak) | Yön (sıralanabilir) | İşlemler (üç nokta: Düzenle / Arşivle). Satıra tıklamak bir şey açmıyor (detay sayfası yok).
- Boş durum: etiket simgesi + "Henüz etiket yok…" (ilk etiketin fatura satırlarında ve AI okumasında hemen kullanılabileceğini söylüyor) + "+ Yeni Etiket".
- Ekle formu (çekmece "Yeni Etiket"):
  - Etiket Adı | metin | ZORUNLU ("Etiket adı zorunludur." + toast "Lütfen işaretli alanları kontrol edin.")
  - Yön | açılır liste | Gelir ve Gider (varsayılan), Gelir, Gider | yardım: etiketin hangi fatura türünde seçilebileceğini belirler; "Gelir ve Gider" her faturada listelenir.
  - Renk | 8 renk yuvarlağı (yeşil varsayılan, mavi, mor, pembe, kırmızı, hardal, camgöbeği, gri) | tek seçim
  - Önizleme: girilen adla renkli rozet canlı gösterilir.
  - Düğmeler: İptal / Oluştur.
- Kaydet sonrası: toast "Etiket oluşturuldu.", çekmece kapanır, listede rozet olarak görünür.
- İlişkiler: Satış/Alış faturası tam sayfa formundaki kalem "Etiketler" alanı, fatura detayındaki "Etiketler" sütunu, Fatura Kalemleri sayfasındaki Etiketler filtresi, AI ile fatura okuma; tedarikçi formundaki "Etiketler" alanı ise virgüllü serbest metin (bu tabloyla bağlı olup olmadığı belirsiz).

### Cari Hesap / Müşteriler — /customers
- Menü yolu: üst düzey "Cari Hesap / Müşteriler" (eski paneldeki POS "Müşteriler" sayfasının karşılığı).
- Amaç: POS'ta veresiye/cari hesap tutulan bireysel müşteriler (alt metin: ad, telefon ve bakiye yönetimi).
- Başlık "Cari Hesap / Müşteriler (N)". Bu sayfada Rehber düğmesi yok.
- Üst düğme: "+ Müşteri Ekle".
- Filtreler: arama kutusu "İsim veya telefona göre ara" | "Arşivi Göster" anahtarı.
- Boş durum: kişi simgesi + "Henüz müşteri eklenmemiş" + "+ Müşteri Ekle". İşletmede kayıtlı müşteri yok → tablo sütunları, satır işlemleri ve müşteri detayı (bakiye/veresiye hareketleri, tahsilat) GÖRÜLEMEDİ.
- Ekle formu (çekmece "Yeni Müşteri"):
  - Ad | metin, yer tutucu örnek bir ad | ZORUNLU ("Ad zorunludur")
  - Soyad | metin, yer tutucu "Opsiyonel" | isteğe bağlı
  - Telefon | metin, yer tutucu örnek 11 haneli cep numarası | ZORUNLU ("Telefon zorunludur")
  - Negatif Bakiyeye İzin Ver | anahtar | varsayılan kapalı | yardım: kapalıyken müşterinin bakiyesi sıfırın altına inemez (veresiye limiti mantığı)
  - Düğmeler: İptal / Oluştur
- Deneme müşterisi telefon zorunlu olduğu için açılmadı (kurala uygun). Detay sayfası bu yüzden incelenemedi.

### AI Ayarları — /integrations/ai (SALT OKUNUR incelendi; hiçbir şey kaydedilmedi/bağlanmadı)
- Menü yolu: Entegrasyonlar › AI Ayarları
- Amaç: yapay zekânın hangi anahtarla çalıştığını göstermek ve işletmenin kendi sağlayıcı API anahtarlarını tanımlamak. Rehber: "Nasıl yapılır: AI ayarlarını yap · ~2 dk".
- Bölüm 1 — "Yapay zekâ hangi anahtarla çalışıyor": durum metni (şu an Kardo'nun anahtarıyla çalıştığı, her kullanımın AI kredisinden düştüğü), "Kalan kredi: <sayı>" ve "Kredi hareketleri ›" bağlantısı (→ /settings/subscription/ai-credits/usage, ayarlar ajanının alanı).
- Bölüm 2 — "Kendi anahtarım" (ayrı rehber: "Nasıl yapılır: Claude API anahtarı al · ~4 dk"):
  - Açıklama: "Kendi AI Anahtarı" ek paketi etkinken fatura okuma, rapor analizi ve Kardo Asistan bu anahtarlarla çalışır; model ücretini sağlayıcı yansıtır, AI kredisinden yalnızca küçük platform ücreti düşer.
  - Uyarı kutusu "Anahtarlar için Kendi AI Anahtarı ek paketi gerekli" + "Ek paketi al" düğmesi (→ /settings/subscription/addons; tıklanmadı — satın alma).
  - "API anahtarları": 4 sağlayıcı kartı (açılır/kapanır akordeon), her birinde ad, durum rozeti ("Yapılandırılmadı"), "modelleri hakkında bilgi" düğmesi ve "ayarlarını aç/kapat" oku:
    - Claude (Anthropic) | OpenAI | xAI (Grok) | Gemini (Google)
    - Açık kartta: "API Anahtarı" parola türü alan + göster/gizle (göz) simgesi + "Anahtar al ↗" dış bağlantısı (sağlayıcının kendi anahtar sayfasına). Ek paket olmadığı için alanlar PASİF; hepsi boş.
  - "Modelleri hakkında bilgi" açılır penceresi: varsayılan model adı + "Ölçülmüş modeller" tablosu: Model | Fatura okuma (ortalama süre) | Kardo Asistan (tur başı süre) | Maliyet (Ucuz/Orta/Pahalı + kredi katsayısı) | İşlem (kopyala vb. simgeler); bazı modellerin altında Kardo'nun yaptığı ölçüm notu (ör. referans faturayı kaç denemede doğru okuduğu). Altta "Sağlayıcının model listesi" bağlantısı.
  - "Görev başına model sırası": API anahtarı girilince önerilen model sırasının otomatik tanımlandığını söyler; "Model sırasını yönet" düğmesi (anahtar olmadığından pasif; penceresi görülemedi).
- Gizli bilgi: bu sayfada kayıtlı anahtar YOK (tüm alanlar boş ve pasif).

### WEGS Ayarları — /integrations/wegs-settings (SALT OKUNUR; kaydedilmedi)
- Menü yolu: Entegrasyonlar › WEGS Ayarları. Ayrıca WEGS Gelen Faturalar sayfasındaki "WEGS bağlantı ayarları" düğmeleri buraya gelir. Rehber düğmesi yok.
- Amaç: WEGS e-belge entegratörü bağlantısı, ödeme yöntemi eşlemesi ve kapalı adisyonların WEGS'e aktarımı.
- Tek kart "WEGS Entegrasyonu" + durum rozeti ("Yapılandırılmadı").
  - "Satır eşleşmelerini yönet →" bağlantısı (→ /integrations/invoice-line-matches).
  - API Anahtarı (X-API-Key) | parola türü metin + göster/gizle simgesi | boş | yardım: kaydedildiğinde bağlantı bir ping çağrısıyla doğrulanır.
  - "Kapalı adisyonları WEGS'e aktar (saatte bir, son 48 saat)" | anahtar | varsayılan kapalı | yardım: açıkken kapanan adisyonlar saatte bir toplu olarak WEGS'e satış belgesi olarak gönderilir (kapanış anında değil, e-belge kesilmez); kapalıyken hiçbir adisyon gönderilmez.
  - "Ödeme Eşlemesi" | yardım: boş bırakılan yöntemler varsayılan eşlemeyle gider (nakit→cash, kredi/mobil→card, yemek kartları→meal_card, açık hesap→open_account, diğer→transfer).
    - Tablo: YÖNTEM (işletmenin POS ödeme yöntemleri; satır başına yöntem adı ve altında kod "(—)") | WEGS TİPİ (açılır liste: (varsayılan), Nakit, Kart, Yemek Kartı, Havale, Açık Hesap) | KASA/BANKA (açılır liste, varsayılan "(WEGS varsayılanı)"; WEGS bağlı olmadığından pasif — seçenekleri WEGS'ten geliyor olmalı).
    - Satırlar işletmenin ödeme yöntemlerinden geliyor (POS Ayarları › Ödeme Yöntemleri ile ilişkili).
  - Alt sağda "Kaydet" düğmesi (tıklanmadı).
- Gizli bilgi: API anahtarı alanı boş; kayıtlı anahtar yok.
- İlişkiler: WEGS Gelen Faturalar (alış e-faturaları), Fatura Satır Eşleşmeleri, Adisyonlar (satış belgesi aktarımı), Ödeme Yöntemleri.


## Fatura Satır Eşleşmeleri
- **Menü yolu:** Entegrasyonlar > Fatura Satır Eşleşmeleri (/integrations/invoice-line-matches). Breadcrumb: Gösterge Paneli > Muhasebe Kayıtları > Satır Eşleşmeleri.
- **Amaç:** Gelen fatura satırlarının hangi stok kartına bağlandığını (öğrenilmiş eşleşmeler) görmek, düzeltmek veya unutmak.
- **Başlık:** "Satır Eşleşmeleri (N)" sayaçlı.
- **Üst düğmeler:** Eşleştirme Ekle (mor, sağ üst).
- **Filtreler/arama:** "Satır adında ara" metin kutusu, "VKN ile ara" metin kutusu.
- **Tablo:** Kayıt yok; sütunlar görülemedi. Açıklamaya göre satır işlemleri düzelt / unut olmalı (görülemedi).
- **Boş durum:** bağlantı (link) simgesi + "Henüz öğrenilmiş bir eşleşme yok" + Eşleştirme Ekle düğmesi.
- **Eşleştirme Ekle çekmecesi (sağdan):** başlık "Eşleştirme Ekle", kapatma X.
  - Fatura satırı (metin; yardım: tedarikçinin faturaya bastığı metinle birebir aynı olmalı)
  - Tedarikçi VKN (metin; yardım: boş bırakılırsa eşleşme tüm tedarikçiler için geçerli)
  - Barkod | Stok kodu (yan yana metin; yardım: barkod ve stok kodu satır adından önce eşleşir)
  - Stok kartı (aranabilir seçim, "Stok kartı seçin")
  - Birim (seçim: Miligram, Gram, Kilogram, Mililitre, Santilitre, Litre, Milimetre, Adet, Deste, Düzine + işletmenin kendi birimleri)
  - Çarpan (sayı; yardım: faturadaki 1 birim kaç stok birimine denk geliyor)
  - Alt: İptal / Oluştur. (Açıldı, İptal ile kapatıldı; kayıt oluşturulmadı — görev salt okuma.)
- **İlişkiler:** WEGS gelen faturaları ve AI ile kalem okuma bu eşleşmeleri kullanarak satırları stok kartına bağlar; Stok kartları ve birimler (stok modülü).
- **Eski panele göre fark:** Eski panelde karşılığı 00-menu-haritasi.md'de ayrı bir sayfa olarak geçmiyor (karşılaştırma ekibine bırakıldı).

## Menü dışı sayfalar
- /accounting/suppliers/<id> — Tedarikçi detayı / cari ekstre (satır göz simgesi).
- /accounting/suppliers/vat-report — Tedarikçi KDV Raporu (Tedarikçiler üst düğmesinden).
- /accounting/invoice-customers/<id> — Müşteri İşletme detayı.
- /accounting/invoice-customers/vat-report — Müşteri KDV Raporu.
- /accounting/invoices/<id> — Fatura detayı.
- /accounting/income-invoices/new — Yeni Satış Faturası (tam sayfa form).
- /accounting/expense-invoices/new — Yeni Alış Faturası (tam sayfa form).
- Bağlantı olarak görülen, ziyaret edilmeyen (ayarlar ajanının alanı): /settings/subscription/ai-credits/usage, /settings/subscription/addons (AI Ayarları'ndan).
- Not: eski paneldeki "Tedarikçi ve Müşteri KDV Raporları" yeni menüde yok ama yukarıdaki iki vat-report sayfası olarak var.

## Görülemeyenler
- WEGS Gelen Faturalar tablosu, satır işlemleri ve önizleme: WEGS yapılandırılmamış (sayfa "WEGS yapılandırması eksik" hatası veriyor).
- Fatura Kalemleri tablo sütunları: yalnız onaylı faturaları listeliyor; onaylama yasak olduğu için boş kaldı.
- POS Müşteri (Cari Hesap) detayı ve veresiye/bakiye hareketleri: liste boş, telefon zorunlu olduğu için test müşterisi oluşturulamadı.
- KDV Raporu sütunları: "Tüm zamanlar" aralığında doğrulama hatası; dar aralıkta veri yoktu.
- AI Ayarları "Model sırasını yönet" penceresi: düğme pasif (eklenti gerekli).
- Onaylı fatura rozeti/görünümü, Onayla onay penceresi, Fatura PDF / İrsaliye PDF çıktısı: onaylama ve indirme yasak.
- Sayfalama: hiçbir listede tek sayfayı aşan kayıt yoktu.
- Fatura Satır Eşleşmeleri tablo sütunları ve satır işlemleri (düzelt/unut): kayıt yok.

## Sorulacak
1. Taslak alış faturası (DENEME-SIL-001) sonrası tedarikçi "Cari Bakiye" 0 kalırken "Toplam Borç" 1 gösterdi; taslak satış faturası ise müşteri işletme bakiyesine hemen "Borç" olarak yansıdı. Taslak faturalar cari bakiyeye girmeli mi? İki taraf neden farklı?
2. Taslak alış faturası stok miktarını (DENEME - SİL Hammadde) etkiliyor mu, yoksa yalnız onayda mı? (Stok ajanıyla birlikte doğrulanmadı.)
3. POS Müşteri (/customers) telefon olmadan kaydedilemiyor; telefon zorunluluğu kasıtlı mı? Test için hangi değer kullanılabilir?
4. Fatura Kalemleri yalnız onaylı faturaları gösteriyor; sütunları görmek için bir test faturasını onaylamaya izin var mı (entegratöre/GİB'e gitmeden)?
5. WEGS sayfalarını görmek için test yapılandırması var mı?
6. Hata: KDV Raporlarında "Tüm zamanlar" seçilince "Doğrulama hatası: Geçersiz tarih aralığı" çıkıyor — ürün hatası olarak kaydedilsin mi?
7. Satış faturası satır eklemeden kaydedilebiliyor (Genel Toplam elle 1); düzenleme çekmecesinde Genel Toplam 0 görünüyor — burada kaydetmek toplamı sıfırlar mı? (Kaydedilmedi.)
8. Formlarda "taslak" seçeneği yok; tüm faturalar Taslak doğuyor, Onayla ayrı işlem. Yeni panelde bu akış hedef mi?
9. Fatura ⋯ menüsünde e-Fatura/GİB gönder seçeneği görülmedi; e-fatura gönderimi yeni panelde nereden yapılıyor?
