# Kardo canlı envanter — 4. Stok (9 menü sayfası + alt sayfalar ve pencereler)

Okuma: 13 Aralık 2026, Onur'un Chrome'u, kardopos.com/isletme. Yalnızca yapı.
Gösterim: `*` zorunlu alan, (pencere) = modal, (sayfa) = ayrı adres. Yollar /isletme altındadır.

## 4.1 Depolar — /depolar
- Tablo: Depo Adı | Satış Deposu | İşlemler. Yeni Depo, Düzenle
- "Satış Deposu" işareti: satışta stok bu depodan düşer.

## 4.2 Depo Transfer — /depo-transfer
- Filtre: Ürün, Tarih. Tablo: Kaynak Depo | Hedef Depo | Tarih | Ürünler | İşlemler
- Düğmeler: Yeni Depo Transferi · Transferleri Grupla

## 4.3 Stok Birimleri — /stok-birimleri
- Tablo: Ad | Kısaltma | Oran | Birim Tipi | İşlemler (hazır 10 birim: mg, g, kg, ml, cl, l, mm, adet, deste, düzine). Yeni, Düzenle, Arşiv
- "Oran": temel birime çevrim katsayısı; "Birim Tipi": ağırlık / hacim / uzunluk / adet ailesi.

## 4.4 Stoklu Ürün Kategorileri — /stoklu-urun-kategorileri
- Tablo: Kategori Adı | İşlemler. Yeni, Arşiv

## 4.5 Stoklu Ürünler — /stoklu-urunler (hammadde kartları)
- Filtre: Arama (ad / barkod). Düğmeler: Yeni Stoklu Ürün · İndir · Arşiv

## 4.6 Stok Girişi — /stok-girisi
- Tablo: Ürün | Marka | Miktar | Miktar (Varsayılan Birim) | Depo | Tedarikçi | Fatura No | Eklenme Tarihi | Ekleyen
- Düğme: Yeni Stok Girişi. İlişki: Tedarikçiler, Faturalar (fatura no ile bağ), Depolar.

## 4.7 Stok Durumu — /stok-durumu
- Filtre: Arama. Düğmeler: Kritik Seviyenin Altındakiler · Düzenleme Modu (sayım düzeltme) · Excel · Stokları Sıfırla (tehlikeli işlem; basılmadı)

## 4.8 Stok Kartları — /stok-kartlari (sayım kartı)
- Tablo: Tarih | Depo | İşlemler. Düğmeler: Yeni Stok Kartı (tek tıkla kayıt açar; basılmadı) · Arşivi Göster

## 4.9 Atık Ürünler — /atik-urunler
- Filtre: Tarih, Arama. Düğmeler: Yeni Atık Ürün · Ürünleri Grupla · Arşiv
- İlişki: Raporlar › Satış Sayıları (atık maliyeti), Hesaplar (atık ürün tutarı), POS'taki "atık/zayi" işlemi.

---

# Ayrıntılar: formlar

- Depo Ekle / Güncelle: * Depo Adı · Satış Deposu (kutu)
- Depo Transferi Ekle: * Kaynak Depo · * Hedef Depo · Transfer Tarihi · "İrsaliye ve satış faturası otomatik kesilsin" (kutu) · Açıklama · ürün satırları (Ürün Ekle / Sil): * Ürün · * Miktar · * Birim · Birim Fiyat · İndirim Oranı
  - İlişki: şubeler arası transferde otomatik irsaliye + fatura (Muhasebe › Faturalar, Alıcı Tipi "Şube")
- Stok Birimi Ekle: * Ad · * Kısaltma · * Oran · Birim (hangi temel birime göre; 10 birimden seçim)
- Stok Kategorisi Ekle: * Kategori Adı
- Stoklu Ürün Ekle: * Kategori · * Ürün adı · Ürün Tipi (Hammadde / Yarı Mamül / Mamül) · Kritik Stok Seviyesi · Ürün Liste Fiyatı · * Varsayılan Gösterim Birimi · Reçete (yarı mamül için reçete seçimi)
- Stok Girişi Ekle: * Ürün · Marka · Depo · Tedarikçi · Fatura No · * Miktar · * Birim
- Atık Ürün Ekle: * Ürün · * Miktar · * Birim · Depo · Açıklama
- Stok Durumu düğmeleri: Kritik Seviyenin Altındakiler (filtre) · Düzenleme Modu (onay sorar; satır içi sayım düzeltme) · Excel'e Aktar · Stokları Sıfırla (onay sorar; basılmadı); depo seçimi adres parametresiyle
- Stok Kartları: tablo Tarih | Depo | İşlemler; "Yeni Stok Kartı" anında sayım kartı açar (basılmadı)
- Stok Tüketim Raporu (/stok-tuketim-raporu): filtre başlangıç tarihi · bitiş tarihi · depo (tümü / tek); hareket türüne göre giriş, çıkış ve maliyet; Excel

# Görülemeyenler (bu modül)
- Stoklu ürün detayı, stok kartı (sayım) doldurma ekranı, stok durumu düzenleme modu, reçete tanımı: hesapta stoklu ürün yok; kayıt oluşturulmadı, "Yeni Stok Kartı" ve "Stokları Sıfırla" basılmadı.

---

# İkinci tur: sayfa sayfa tam ayrıntı

## Depolar
- Liste: Depo Adı | Satış Deposu | İşlemler. Satır işlemleri: kalem simgesi Düzenle, çöp simgesi Sil (onaylı), ayrıca "..." menüsünde Düzenle / Sil. Üst düğme: Yeni Depo
- Form (Ekle ve Güncelle aynı): * Depo Adı (metin) · Satış Deposu (kutu). Düğmeler: İptal (listeye döner), Depo Ekle / Depo Güncelle

## Depo Transfer
- Filtreler: Ürün (metin) · Tarih aralığı
- Liste: Kaynak Depo | Hedef Depo | Tarih | Ürünler | İşlemler
- Düğmeler: Yeni Depo Transferi · Transferleri Grupla (görünüm değişir: Stoklu Ürün | Toplam Transfer Miktarı; "Grup Kaldır" ile geri)
- Form: * Kaynak Depo (seçim) · * Hedef Depo (seçim) · Transfer Tarihi (tarih) · "İrsaliye ve satış faturası otomatik kesilsin mi?" (kutu) · Açıklama (uzun metin) · ürün satırları (çoğaltılabilir): * Ürün (stoklu ürün seçimi) · * Miktar (ondalıklı sayı) · * Birim (10 stok birimi) · Birim Fiyat · İndirim Oranı; satır düğmeleri Sil, Ürün Ekle; form düğmeleri İptal, Depo Transferi Ekle

## Stok Birimleri
- Liste: Ad | Kısaltma | Oran | Birim Tipi | İşlemler. Hazır gelen 10 birim: Miligram, Gram, Kilogram, Mililitre, Santilitre, Litre, Milimetre, Adet, Deste, Düzine (hazır birimlerin işlem menüsü boş; düzenlenemez)
- Düğmeler: Yeni Stok Birimi · Arşiv
- Form: * Ad · * Kısaltma · * Oran (çevrim katsayısı) · Birim (hangi hazır birime göre; 10 birimden seçim)

## Stoklu Ürün Kategorileri
- Liste: Kategori Adı | İşlemler; satırlar sürüklenerek sıralanabilir. Düğmeler: Yeni Stok Kategorisi · Arşiv
- Form: * Kategori Adı

## Stoklu Ürünler
- Filtre: Hızlı Arama (ad veya barkod). Düğmeler: Yeni Stoklu Ürün · İndir (Excel) · Arşiv
- Form: * Kategori (seçim) · * Ürün (ad) · Ürün Tipi (Hammadde / Yarı Mamül / Mamül) · Kritik Stok Seviyesi (sayı) · Ürün Liste Fiyatı · * Varsayılan Gösterim Birimi (birim seçici pencere) · Reçete (seçim; yarı mamül için)

## Stok Girişi
- Filtre: Hızlı Arama (ürün adı)
- Liste: Ürün | Marka | Miktar | Miktar (Varsayılan Birim) | Depo | Tedarikçi | Fatura No | Eklenme Tarihi | Ekleyen | İşlemler
- Form: * Ürün (seçim) · Marka (metin) · Depo (seçim; varsayılan ana depo) · Tedarikçi (seçim) · Fatura No (metin) · * Miktar (ondalıklı) · * Birim (10 birim)

## Stok Durumu
- Filtre: Hızlı Arama (ad / barkod); Arşiv
- Düğmeler: Kritik Seviyenin Altındakiler (filtreli görünüm) · Stokları Sıfırla (seçili deponun tüm stoklarını sıfırlar; onay sorar; BASILMADI) · Düzenleme Modu (onay sorar; satır içi sayım düzeltme) · Excel'e Aktar
- Depo seçimi sayfa üstündeki depo menüsünden; seçim bütün düğmelere taşınır

## Stok Kartları
- Liste: Tarih (sıralanabilir) | Depo (sıralanabilir) | İşlemler. Düğmeler: Yeni Stok Kartı (tek tıkla o günün sayım kartını açar) · Arşivi Göster

## Atık Ürünler
- Filtreler: Tarih Aralığı · Hızlı Arama (açıklama, stoklu ürün adı ya da satış kalemi adı)
- Düğmeler: Yeni Atık Ürün · Arşiv · Ürünleri Grupla (ürün bazında toplam görünümü) · Filtreyi Temizle
- Form: * Ürün (seçim) · * Miktar · * Birim · Depo · Açıklama
- Not: atık kaydı iki kaynaktan gelir: elle girilen stoklu ürün atığı ve POS'ta "atık" işaretlenen satış kalemi
