# Kardo canlı envanter — 3. Muhasebe Kayıtları (17 menü sayfası + alt sayfalar ve pencereler)

Okuma: 13 Aralık 2026, Onur'un Chrome'u, kardopos.com/isletme. Yalnızca yapı; firma adı, tutar, kişi yok.
Gösterim: `*` zorunlu alan, (pencere) = modal, (sayfa) = ayrı adres. Yollar /isletme altındadır.

## 3.1 Hesaplar — /hesaplar (gün gün ciro defteri)
- Filtre: Tarih aralığı. Dışa aktarım: Excel, PDF
- Tablo: Gün | Toplam | KDV | KDV Hariç | Silinen Ürün Tutarı | Atık Ürün Tutarı
- Satır → gün detayı (/hesaplar/<gün>); bağlantı: Gelir Grafiği

## 3.2 Adisyon Listesi — /adisyonlar
- Filtre: Tarih
- Tablo: Adisyon Numarası | Masa | Müşteri Sayısı | Oluşturulma Saati | Kapatılma Saati | Toplam Tutar | İndirim Tutarı | Ödenen Tutar | Detay
- Detay → /adisyonlar/<id>

## 3.3 Satılan Ürünler — /satilan-urunler (kalem bazında satış dökümü)
- Filtre: Ürün Adı · Ürün Durumu (Tümü, Masaya Eklenmedi, Onaylandı) · İkram · Silindi · İndirim Yapıldı · Atık (kutular) · Tarih başlangıç / bitiş
- Tablo: Ürün | Masa | Tarih | Adet/Miktar | Adisyon Toplamı | İndirim Tutarı | Tutar | Durum | İptal/İkram/Atık Notu | İndirim Sebebi | Personel | Detay
- Detay → kalem ayrıntısı (içinde kaydı değiştiren bir bağlantı var; dokunulmadı)

## 3.4 Ödemeler — /odemeler
- Filtre: Tarih · Ödeme Yöntemi · Kaynak (POS Cihazı, TSM, Kullanıcı) · Ödeme Durumu (Bekliyor, Onaylandı, Başarısız) · Silindi · Banka. Excel
- Tablo: Tarih | Ödeme Yöntemi | Personel | Tutar | Kaynak | Uniq ID | Batch No | Stan | BKM ID | Banka | Yetki Kodu
- Not: son altı sütun banka POS cihazı (ÖKC) işlem künyesi; entegre POS'tan otomatik gelir.

## 3.5 Tutar Hatalı Adisyonlar — /tutar-hatali-adisyonlar
- Filtre: Tür (Tüm Türler, Fazla Ödenmiş, Eksik Ödenmiş, İnceleme Bekleyen, Uzlaştırılmış) · Kapanış Tarihi
- Mantık: adisyon toplamı ile alınan ödeme uyuşmayan kayıtların mutabakat kuyruğu.

## 3.6 Ürün KDV Oranları — /urun-pos-tipleri
- Tablo: Ad | Pos Sırası | Vergi Oranı | İşlemler. Yeni / Düzenle (pencere), Sil
- İlişki: Ürün formundaki KDV seçimi; yazarkasa departman sırası.

## 3.7 Tedarikçiler — /tedarikciler
- Filtre: Arama. Tablo: Firma Adı | Telefon | Yetkili Ad Soyad | Güncel Borç | İşlemler
- Düğmeler: Yeni Tedarikçi, Excel, Arşiv

## 3.8 Tedarikçi KDV Raporu — /tedarikci-kdv-raporu
- Filtre: Arama, Tarih. Tablo: Firma Adı | Toplam Fatura Tutarı | Toplam KDV Tutarı

## 3.9 Müşteri İşletmeler — /musteri-isletmeler (kurumsal alıcılar)
- Tablo: Müşteri Adı | Telefon | Yetkili | Güncel Durum | İşlemler. Düğmeler: Yeni, Excel

## 3.10 Müşteri KDV Raporu — /musteri-kdv-raporu
- Tedarikçi KDV Raporu ile aynı kalıp (firma | toplam fatura | toplam KDV)

## 3.11 Faturalar — /muhasebe-islemleri
- Filtre: Arama · Fatura tipi (Gelir Faturası, Gider Faturası, Ödeme, İrsaliye, Tahsilat) · Tarih
- Tablo: Tarih | Fatura No | Tutar | Açıklama | İşlemler
- Düğmeler: Yeni Fatura · Onaylanmamış Faturalar (/muhasebe-islemleri/onay-bekleyen) · Dışa Aktar

## 3.12 Fatura Kalemleri — /fatura-kalemleri
- Tablo: Fatura Tarihi | Fatura No | Fatura Türü | Tedarikçi | Ürün | Miktar | Birim | KDV | Birim Fiyat | KDV Hariç | KDV Tutarı | KDV Dahil; filtreli

## 3.13 Birim Maliyetler — /urun-maliyetleri
- Tablo: Ürün | Satış Fiyatı | Maliyet | Opsiyon Gruplarına Göre Maliyet Aralığı | Brüt Kar | Kâr Marjı | Maliyet Üzerine Kâr
- Düğmeler: Maliyetleri Tekrar Hesapla (işlem; basılmadı) · Dışarı Aktar · Silinmiş Ürünleri Göster
- Satır → ürün maliyet detayı (/urun-maliyetleri/<id>). İlişki: reçete + son alış fiyatı (Stok Girişi / Fatura Kalemleri).

## 3.14 Kasa Kapanışları — /kasa-kapanisi
- Tablo: Tarih | Nakit Tutar | Kredi Kartı Tutar | Giderler | Toplam Tutar | Kardo Tutarı | Onaylandı | Oluşturan | İşlemler
- Düğme: Yeni Kasa Kapanışı. Mantık: sayılan kasa ile sistemin hesapladığı tutarın karşılaştırması, onay durumu.

## 3.15 Sabit Maliyetler — /sabit-maliyet
- Tablo: Tedarikçi Adı | Açıklama | Ödeme Tutarı | Ödeme Düzenliliği | Ödeme Düzeni | Gider Belgesi | İşlemler
- Düğme: Yeni Sabit Maliyet (form içinde "tedarikçi ekle" hızlı penceresi)

## 3.16 Personel Ödemeleri — /maas-bilgileri
- Filtre: İşlem türü (Maaş, Prim, Bireysel Emeklilik, Fazla Mesai, Avans, Diğer + çevirisi eksik bir tür) · Ödeme şekli (Nakit, Havale/EFT) · Kayıt tipi (Borç, Ödeme) · Personel
- Tablo: Personel Adı | Hareket Tipi | Tutar | İşlem Türü | Ödeme Şekli | Oluşturulma Tarihi | Belge | İşlemler
- Düğmeler: Yeni Ödeme · Yeni Alacak (aynı form, kayıt tipi farklı)

## 3.17 Diğer Ödemeler — /diger-odemeler
- Filtre: Arama · Tip (Ödeme, Tahsilat) · Tarih
- Tablo: Tarih | Tedarikçi | Açıklama | Ödeme Yöntemi | Tutar | Onay

---

# Ayrıntılar: formlar, alt sayfalar, pencereler

## 3.1–3.3 ayrıntı — Adisyon / hesap detayları
### Sayfa: Açık Adisyonlar — /hesaplar/<gün>?açık
- Filtre: Bölüm · Masa (bölüm - masa listesi) · Açılış Tarihi Aralığı
- Tablo: Adisyon Numarası | Masa | Müşteri Sayısı | Oluşturulma Saati | Kapatılma Saati | Toplam Tutar | İndirim Tutarı | Ödenen Tutar | göz / Detay
### Sayfa: Hesap Detay (adisyon) — /adisyonlar/<id> ve /hesaplar/<id>/show_details
- Başlık: "Hesap Detay - Adisyon: no"
- Tablo 1, kalemler: Ad | Durum | Tutar | Tarih | Saat | Ekleyen Personel | Silen Personel | Cihaz | (kalemi silindi işaretleme simgesi; dokunulmadı)
- Tablo 2, ödemeler: Ödeme Türü | Tutar | Tarih | Saat | Ekleyen Personel | Cihaz | POS Cihazı | Onay Kaynağı
- Düğmeler: Ödeme Ekle (pencere: Tutar; panelden sonradan ödeme işleme) · Adisyon'u Kapat (açık adisyonda) · Ayrı Ayrı Göster (aynı ürünleri gruplamadan listele)
- İlişki: yetki "Ödemeleri Düzenleyebilir"; Tutar Hatalı Adisyonlar buradan düzeltilir.

## 3.6 ayrıntı — Ürün KDV grubu penceresi
- Ad · Pos Sırası (tam sayı; yazarkasa departman no) · Vergi Oranı (tam sayı %)

## 3.7 / 3.9 ayrıntı — Tedarikçi Ekle, Müşteri İşletme Ekle (aynı kalıp)
- * Firma / Müşteri Adı · E-posta · Adres · Şehir (il listesi) · Etiket (yalnız tedarikçide; serbest etiketler) · Yetkili Ad Soyad · Telefon · Faks · Vergi No · Vergi Dairesi
- Aynı tedarikçi formu Sabit Maliyet ekranından hızlı pencere olarak da açılır.

## 3.11 ayrıntı — Fatura Ekle (/muhasebe-islemleri/yeni)
- Fatura Türü: Gelir Faturası / Gider Faturası / Ödeme / İrsaliye / Tahsilat
- Alıcı Tipi: Müşteri / Şube (şubeler arası fatura) → Müşteri İşletme ya da Tedarikçi seçimi (türe göre biri görünür)
- * Fatura No · Tarih · Açıklama · Ödeme Tarihi (vade) · Dosya (fatura görseli)
- Toplamlar: ÖTV Tutarı · Toplam İskonto · KDV Tutarı · * Vergiler Dahil Toplam Tutar · Kargo Ücreti
- Kalem satırları kayıt sonrası/ürün seçimiyle eklenir (Fatura Kalemleri listesindeki sütunlar: ürün, miktar, birim, KDV, birim fiyat)
- Onay akışı: yeni fatura "Onaylanmamış Faturalar" listesine düşer (Tarih | Fatura No | Tutar | Açıklama | işlemler); yetkiler "Fatura Onaylayabilir", "Fatura Onayı Kaldırabilir".
- İlişki: gider faturası kalemleri stok girişi ve birim maliyeti besler; tedarikçi "Güncel Borç" bakiyesi faturalar ve ödemelerden hesaplanır.

## 3.13 ayrıntı — Ürün maliyet detayı (/urun-maliyetleri/<id>)
- Bölümler: Ana Reçete (Ürün | Miktar | Birim | Maliyet) · Ek Seçenekler (Malzeme | Stok Miktarı | Ek fiyat | Varsayılan | Maliyet) · Zorunlu Seçim Grupları (Opsiyon Grubu | Opsiyon | Hammadde | Miktar | Fiyat) · Brüt Kar Grafiği
- Düğme: Maliyetleri Tekrar Hesapla (basılmadı)

## 3.14 ayrıntı — Kasa Kapanışı Ekle
- Para sayım tablosu: Açılış Tutarı + 12 banknot/madeni para değeri (0,05 – 200 TL), her biri için adet ve tutar
- Tarih · Nakit Tutar · Kredi Kartı Tutar
- Giderler alt tablosu: "Gider Ekle" ile satır (Tutar, Açıklama)
- Kayıt sonrası listede sistemin hesapladığı tutarla (Kardo Tutarı) yan yana gösterilir; onay/silme/düzenleme ayrı yetkiler.

## 3.15 ayrıntı — Sabit Maliyet Ekle
- Tedarikçi (seçim + hızlı "Tedarikçi Ekle" penceresi) · Açıklama
- Ödeme Düzenliliği: Değişken / Sabit · Ödeme Tutarı
- Ödeme Düzeni: Belirtilmemiş / Günlük / Aylık (Fatura Günü: ayın günleri çoklu) / Yıllık (12 ay satırı: ay kutusu + gün)
- Gider Belgesi (dosya)

## 3.16 ayrıntı — Personel Ödemesi / Borç Ekle
- Ödeme: * Personel · * Tutar · Açıklama · * Ödeme Tipi (Maaş, Prim, Bireysel Emeklilik, Fazla Mesai, Avans, Taksi, Diğer) · Ödeme Şekli (Nakit, Havale/EFT) · Banka (13 banka listesi) · Tarih · Belge (dosya)
- Borç (alacak): * Personel · * Tutar · Açıklama · * Borç Tipi (aynı liste) · Tarih
- Mantık: borç kaydı personele tahakkuk (hak ediş), ödeme kaydı kapatma; personel detayındaki "Personel Ödemeleri" sekmesi aynı veriyi gösterir.

## 3.17 not
- Diğer Ödemeler'de panelden "yeni" sayfası yok (kayıtlar fatura türü Ödeme/Tahsilat ve kasa kapanışından gelir).

# Görülemeyenler (bu modül)
- Tedarikçi / müşteri işletme cari detay sayfası, fatura detayı ve kalem ekleme adımı, fatura onay penceresi, kasa kapanışı detayı: hesapta kayıt yok, kayıt oluşturulmadı.

---

# İkinci tur: sayfa sayfa tam ayrıntı

## Hesaplar — /hesaplar
- Filtre: tarih aralığı; Filtreyi Temizle; "Açık Adisyonlar" düğmesi
- Tablo: Gün | Toplam | KDV | KDV Hariç | Silinen Ürün Tutarı | Atık Ürün Tutarı; altta Toplam satırı
- Dışa aktarma: Excel'e aktar · Pdf'e aktar (ikisi de geçerli tarih filtresiyle)
- Satır tıklama: gün → o günün adisyonları
- Açık Adisyonlar sayfası: filtreler Bölüm (seçim) · Masa (seçim) · Açılış Tarihi Aralığı; başlıkta açık toplam tutar; tablo Adisyon Numarası | Masa | Müşteri Sayısı | Oluşturulma Saati | Kapatılma Saati | Toplam Tutar | İndirim Tutarı | Ödenen Tutar | İşlemler (göz simgesi / Detay)

## Adisyon Listesi — /adisyonlar
- Başlık "Adisyon Geçmişi" + kayıt sayısı; filtre: adisyon açılma tarihi aralığı
- Tablo: Adisyon Numarası | Masa | Müşteri Sayısı | Oluşturulma Saati | Kapatılma Saati | Toplam Tutar | İndirim Tutarı | Ödenen Tutar | İşlemler (göz simgesi / "..." › Detay)

## Satılan Ürünler — /satilan-urunler
- Başlıkta kayıt sayısı; filtreler: Ürün Adı (metin) · Sipariş durumu (Tümü / Masaya Eklenmedi / Onaylandı) · İkram (Evet / Hayır) · Silindi (Evet / Hayır) · İndirim Yapıldı (Evet / Hayır) · Atık (Evet / Hayır) · Başlangıç Tarihi · Bitiş Tarihi; büyüteç uygular, çarpı temizler
- Tablo: Ürün | Masa | Tarih | Adet / Miktar | Adisyon Toplamı | İndirim Tutarı | Tutar | Durum | İptal / İkram / Atık Notu | İndirim Sebebi | Personel | İşlemler (Detay → adisyon detayı)

## Ödemeler — /odemeler
- Filtreler: Başlangıç Tarihi · Bitiş Tarihi · Ödeme Yöntemi (tanımlı yöntemler) · Onay kaynağı (POS Cihazı / TSM / Kullanıcı) · Ödeme Durumu (Bekliyor / Onaylandı / Başarısız) · Silindi (Evet / Hayır) · Banka (Tüm Bankalar); Filtreyi Temizle
- Tablo: Tarih | Ödeme Yöntemi | Personel | Tutar | Kaynak | Uniq ID | Batch No | Stan | BKM ID | Banka | Yetki Kodu (kartlı ödeme cihazından dönen banka alanları)
- Dışa aktarma: Excel'e Aktar

## Tutar Hatalı Adisyonlar — /tutar-hatali-adisyonlar
- Filtreler: Tür (Tüm Türler / Fazla Ödenmiş / Eksik Ödenmiş / İnceleme Bekleyen / Uzlaştırılmış) · Kapanış Tarihi aralığı
- Açıklama: adisyon toplamı (onaylı kalemler eksi indirim artı servis) ile başarılı ödemelerin toplamı tutmayan adisyonlar listelenir; yoksa boş durum mesajı

## Ürün KDV Oranları — /urun-pos-tipleri
- Tablo: Ad | Pos Sırası | Vergi Oranı | İşlemler (kalem: düzenle penceresi, çöp: sil). Düğme: Yeni Pos Ürünleri (pencere)

## Tedarikçiler — /tedarikciler
- Filtre: Hızlı Arama (firma ya da yetkili adı). Tablo: Firma Adı | Telefon Numarası | Yetkili Ad Soyad | Güncel Borç | İşlemler
- Düğmeler: Yeni Tedarikçi · Excele aktar · Arşiv
- Form: * Firma Adı · E Mail · Adres (uzun metin) · Şehir (81 il seçimi) · Etiket (etiket kutusu) · Yetkili Ad Soyad · Telefon Numarası · Faks Numarası · Vergi No · Vergi Dairesi
- Tedarikçi KDV Raporu (/tedarikciler/suppliers_vat_report): filtre Hızlı Arama · Tarih Aralığı; tablo Firma Adı | Toplam Fatura Tutarı | Toplam KDV Tutarı

## Müşteri İşletmeler — /musteri-isletmeler
- Tablo: Müşteri Adı | Telefon Numarası | Yetkili Ad Soyad | Güncel Durum | İşlemler. Düğmeler: Yeni Müşteri İşletme · Excele aktar
- Form: tedarikçi formuyla aynı alanlar (Etiket yok): * Müşteri Adı · E Mail · Adres · Şehir · Yetkili Ad Soyad · Telefon · Faks · Vergi No · Vergi Dairesi
- Müşteri KDV Raporu: tedarikçi KDV raporuyla aynı kalıp

## Faturalar — /muhasebe-islemleri
- Filtreler: Hızlı Arama (fatura no ya da kalemdeki ürün adı) · Fatura Tipi (Tümü / Gelir Faturası / Gider Faturası / Ödeme / İrsaliye / Tahsilat) · Tarih aralığı; Filtreyi Temizle
- Tablo: Tarih | Fatura No | Tutar | Açıklama | İşlemler
- Düğmeler: Yeni Fatura · Onaylanmamış Faturalar (aynı tabloyla ayrı liste) · Dışa Aktar (Excel)
- Form "Fatura Ekle" (dosya yüklemeli): Fatura Türü (Gelir Faturası / Gider Faturası / Ödeme / İrsaliye / Tahsilat) · * Kayıt Türü (fatura türüne göre dolan liste) · Alıcı Tipi (Müşteri / Şube) · Müşteri İşletme (seçim) · Tedarikçi (seçim) · * Fatura No · Tarih · Açıklama · Ödeme Tarihi (vade) · Dosya (belge görseli) · ÖTV Tutarı · Toplam İskonto · KDV Tutarı · * Vergiler Dahil Toplam Tutar · Kargo Ücreti

## Fatura Kalemleri — /muhasebe-urunleri
- Başlıkta kayıt sayısı; filtreler: Hızlı Arama (fatura no / ürün adı) · Fatura Tipi (Tümü / Gelir / Gider / İrsaliye) · Tarih aralığı; Filtreyi Temizle
- Tablo: Fatura Tarihi | Fatura No | Fatura Türü | Tedarikçi | Ürün | Miktar | Birim | KDV | Birim Fiyat | KDV Hariç | KDV Tutarı | KDV Dahil

## Birim Maliyetler — /urun-maliyetleri
- Filtre: Hızlı Arama (ürün adı)
- Tablo: Ürün | Satış Fiyatı | Maliyet | Opsiyon Gruplarına Göre Maliyet Aralığı | Brüt Kar | Kâr Marjı | Maliyet Üzerine Kâr; ürün adı → ürün maliyet detayı
- Düğmeler: Maliyetleri Tekrar Hesapla (işlem; basılmadı) · Dışarı Aktar (Excel) · Silinmiş Ürünleri Göster

## Kasa Kapanışları — /kasa-kapanisi
- Tablo: Tarih | Nakit Tutar | Kredi Kartı Tutar | Giderler | Toplam Tutar | Kardo Tutarı | Onaylandı | Oluşturan | İşlemler. Düğme: Yeni Kasa Kapanışı
- Form: para sayım tablosu (Tutar | Adet | Toplam): "kasa açılış" satırı + 11 kupür/madeni para satırı (5 kuruştan 200 liraya), adet girilince satır toplamı kendiliğinden hesaplanır; Tarih · Nakit Tutar (sayımdan gelir, elle değişmez) · Kredi Kartı Tutar; "Giderler" tablosu (Gider Ekle ile satır: Tutar | Açıklama, satır sil)
- "Kardo Tutarı" sütunu: sistemin o gün hesapladığı ciro; sayılan tutarla yan yana karşılaştırma ve "Onaylandı" durumu

## Sabit Maliyetler — /sabit-maliyet
- Tablo: Tedarikçi Adı | Açıklama | Ödeme Tutarı | Ödeme Düzenliliği | Ödeme Düzeni | Gider Belgesi | İşlemler. Düğme: Yeni Sabit Maliyet
- Form (dosya yüklemeli): Tedarikçi (seçim + "Tedarikçi Ekle" hızlı penceresi) · Açıklama · Ödeme Düzenliliği (Değişken / Sabit) · Ödeme Tutarı · Ödeme Düzeni (Belirtilmemiş / Günlük / Aylık / Yıllık) · Aylık seçilince Fatura Günü (ayın 1–31 günlerinden çoklu) · Yıllık seçilince 12 ay için ayrı kutu + gün alanı · Gider Belgesi (dosya)

## Personel Ödemeleri — /maas-bilgileri
- Filtreler: İşlem türü (çoklu: Maaş / Prim / Bireysel Emeklilik / Fazla Mesai / Avans / Taksi / Diğer) · Ödeme şekli (çoklu: Nakit / Havale-EFT) · Kayıt tipi (çoklu: Borç / Ödeme) · Personel (çoklu)
- Tablo: Personel Adı | Hareket Tipi | Tutar | İşlem Türü | Ödeme Şekli | Oluşturulma Tarihi | Belge | İşlemler
- Düğmeler: Yeni Ödeme · Yeni Alacak
- Form "Personel Ödemesi Ekle": * Personel · * Tutar · Açıklama · * Ödeme Tipi (Maaş / Prim / Bireysel Emeklilik / Fazla Mesai / Avans / Taksi / Diğer) · Ödeme Şekli (Nakit / Havale-EFT) · Banka (14 hazır banka + Belirtilmemiş) · Tarih · Belge (dosya)
- Form "Borç Ekle" (Yeni Alacak): * Personel · * Tutar · Açıklama · * Borç Tipi (aynı 7 tür) · Tarih
- Not: tür listesinde bir çeviri eksiği var ("Taxi" ham anahtar olarak görünüyor) — Kardo'da küçük bir cila hatası

## Diğer Ödemeler — /finansal-raporlar/diger-odemeler
- Filtreler: Hızlı Arama · Tür (Ödeme / Tahsilat) · Tarih aralığı; Filtreyi Temizle
- Tablo: Tarih | Tedarikçi | Açıklama | Ödeme Yöntemi | Tutar | Onay | İşlemler
- Kayıtlar Faturalar ekranında türü "Ödeme" ya da "Tahsilat" seçilerek girilir (ayrı ekleme formu yok)
