# Kardo canlı envanter — 5. Raporlar (21 menü sayfası, 5 alt grup)

Okuma: 13 Aralık 2026, Onur'un Chrome'u, kardopos.com/isletme. Yalnızca yapı. İkinci tur (ayrıntı) işlendi.
Yollar /isletme altındadır.

## Ortak kalıp (bütün rapor sayfaları)
- Üstte katlanabilir "Filtreler" kartı ("Filtreleri Göster" düğmesi açar/kapatır); filtreler adres çubuğuna yazılan sorgu olarak uygulanır (sayfa yeniden yüklenir, bağlantı paylaşılabilir).
- Tarih filtresi tek kutuda aralık seçici (takvim açılır; hazır aralık kısayolları: bkz. en alttaki "Görsel notlar").
- "Filtrele" uygular; birçok sayfada "Filtreyi Temizle" varsayılana döner.
- Dışa aktarma yalnızca Excel (xlsx); iki istisna: Hesaplar'da ayrıca PDF, Stok Tüketimi'nde ürün seçmeli Excel.
- Sütun başlığına tıklayarak sıralama yok (Stok Kartları dışında); sıralama için sayfaya özel düğme (Satış Sayıları'nda "Artan Sıralama").
- Sayfalama görülmedi (kayıt az); listeler tek sayfa geliyor.

## 5.1 Satış Raporları

### Günlük Satışlar — /raporlar/gunluk-satislar
- Filtreler: Tarih aralığı · Tarihler (tek tek gün seçimi, çoklu) · Minimum Sayı (bu adedin altındaki ürünleri gizle)
- Gövde: gün başına sütun, ürün başına satır olan adet tablosu (veri yokken boş başlık)
- Dışa aktarma: "Excele Aktar (Gün Bazlı)" her gün ayrı sayfa · "Excele Aktar (Tek Sayfa)" hepsi tek sayfada
- Geçiş: yok

### Satış Sayıları — /raporlar/sell_counts
- Üst özet kartları (5): Toplam Ürün Tutarı · KDV Hariç Toplam Ürün Tutarı · Toplam KDV Tutarı · Toplam Atık Maliyeti · Toplam İkram Maliyeti
- Sekmeler: Pos Satış Adetleri | Paket Satış Adetleri (paket servis kanalı ayrı tablo)
- Filtreler: Personel (seçim) · Personel Alımları Dahil / Hariç · Kategori (çoklu) · Ürün (metin; menü içindeki alt ürün adlarında da arar) · Tarih Aralığı · Minimum Satış Sayısı · Cihaz (Tüm Cihazlar / tek cihaz)
- Tablo: Ürün | Adet | Menü içinde | Menü ek ücreti | Toplam adet | KDV Oranı | Fiyat | KDV Hariç Fiyat | KDV Tutarı | İkram Adedi | Atık Adedi
  - "Menü içinde": ürünün set menünün parçası olarak satılan adedi; "Menü ek ücreti": menüde seçilince alınan fark
- Düğmeler: Excele Aktar (geçerli filtreyle) · Arşivi Göster (arşivlenmiş ürünleri de listeler) · Artan Sıralama (varsayılan çok satandan aza; tersine çevirir)
- Satır tıklama: ürün adı → Satış Grafikleri (o ürün ve aynı tarih aralığı seçili gelir)

### Saatlik Satış Sayıları / Ciro — /raporlar/sell_count_by_hour
- Filtreler: Tarih Aralığı · Tarihler (tek tek gün)
- Gövde: saat dilimlerine göre grafik (tek grafik alanı); tablo yok, dışa aktarma yok

### Satış Grafikleri — /raporlar/sell_count_graphics
- Filtreler: Kategori (çoklu) · Ürün (çoklu) · Tarih Aralığı · Dönem (Günlük / Aylık)
- Gövde: seçilen ürün/kategorilerin zaman içindeki satış grafiği; tablo ve dışa aktarma yok
- Giriş noktası: Satış Sayıları'nda ürün adına tıklamak

### Kategorilere Göre Satış Sayıları — /raporlar/kategori-satis
- Filtreler: Tarih Aralığı · İkinci Tarih Aralığı (karşılaştırma) · Tarihler (tek tek gün)
- Tablo: Kategori | birinci aralık sütunu (| ikinci aralık sütunu); sütun başlığı seçilen aralığın kendisi
- Düğmeler: Filtreyi Temizle · Arşivlenmişleri Göster
- Satır tıklama: kategori adı → Satış Sayıları (o kategori + aynı tarih aralığı filtreli)

### Kuver Raporları — /raporlar/kuver-raporlari
- Filtreler: Tarih Aralığı · Dönem (Günlük / Haftalık / Aylık / Yıllık)
- Gövde: müşteri (kuver) sayısı grafiği; tablo ve dışa aktarma yok
- Kaynak: adisyondaki "Müşteri Sayısı" alanı

### Masa Raporları — /raporlar/masa-raporlari
- Filtreler: Masa Adı (metin) · Tarih Aralığı
- Gövde: her bölüm için ayrı başlık + tablo: Masa Adı | Son Sipariş Tarihi | Bugün | Toplam | İşlemler
- Satır işlemi: göz simgesi / "Detay" → Masa Geçmişi
- Alt sayfa Masa Geçmişi (/raporlar/<masa>/masa-gecmisleri): filtre Gün Seçin (tek gün); tablo başlığı "Bölüm - Masa" | Kapanış Saati | Kapanış Tutarı | Kasayı Kapayan | göz simgesi → o adisyonun detayı (Muhasebe › Hesap Detay)

## 5.2 Ürün Raporları

### Opsiyonel Ürün Raporları — /rapor/opsiyonel-urun-raporu
- Filtreler: Kategori (opsiyonel ürün kategorisi; Tüm Kategoriler) · Ürün (metin) · Tarih Aralığı; Filtreyi Temizle
- Tablo: Kategori | Malzeme | Satış Adedi | Satış Tutarı | İşlemler

### Zorunlu Seçim Grubu Raporları — /rapor/opsiyonel-urun-gruplari-raporu
- Filtre: Ara (metin)
- Tablo: Gösterim Adı | Ürün Sayısı | İşlemler (gruba girince seçeneklerin satış dağılımı; kayıt olmadığı için görülmedi)

### Silinen Ürün Raporları — /rapor/silinen-urunler-raporu
- Filtre: Tarih aralığı
- Tablo: Personel | aralıktaki her gün için bir sütun | Toplam (kim hangi gün kaç kalem sildi); dışa aktarma yok

### Fiyat Değişiklikleri Raporu — /rapor/fiyat-degisiklikleri-raporu
- Filtreler: Personel (Tüm Personel / tek kişi) · Tarih Aralığı; Filtreyi Temizle
- Tablo: Tarih | Masa / Adisyon No | Ürün | Adet | Eski Birim Fiyat | Yeni Birim Fiyat | Fark | Personel | Sebep; alt satırda "Toplam Fark"
- Kaynak: POS'ta adisyon kaleminin fiyatını elle değiştirme işlemi (sebep girilir)

### Personel Kategori Satış Sayıları — /raporlar/personel-kategori-satis-sayilari
- Filtreler: Kategori (çoklu) · Tarih Aralığı; Filtreyi Temizle
- Tablo: Personel | Toplam Satış; yanında grafik türü seçicisi olan grafik alanı

### Personel Ürün Satış Sayıları — /raporlar/personel-urun-satis-sayilari
- Filtreler: Ürün (çoklu) · Tarih Aralığı; Filtreyi Temizle
- Tablo: Personel | Seçili Ürün Satış Adedi | Toplam Satış; grafik alanı (tür seçicili)

### Ürün Rapor Grupları — /urun-rapor-gruplari
- Tablo: Grup Adı | İşlemler. Düğmeler: Yeni Ürün Rapor Grubu · Arşiv
- Form "Ürün Rapor Grubu Ekle": * Grup Adı (metin) · Grup Tipi (seçim: Ürün Satış Adedi / Opsiyon Satış Adedi / Ürün ve Opsiyon Satış Adedi) · Muhasebe Grup Kodu (metin); düğmeler İptal, Ürün Rapor Grubu Ekle
- Kullanım: ürünleri muhasebe/rapor amaçlı kümelere bağlamak (ürün formundaki "rapor grubu" seçimi)

## 5.3 Stok Raporları

### Stok Tüketimi — /stok-kullanimi
- Üst özet: Toplam Tüketim Maliyeti
- Filtreler: Ürün (metin) · Tarih aralığı; Filtreyi Temizle
- Düğmeler: Stok Tüketim Raporu (ayrı sayfa) · Excel'e Aktar (ürün seçim sayfasını açar)
- Alt sayfa "Excel'e Aktar — Stoklu Ürün Seçimi" (/stok-kullanimi/disa-aktar-sec): Tarih · arama (ürün adı / barkod) · kategori seçimi · işaret kutulu ürün tablosu Ürün | Kategori | Birim; kural: en az 1, en fazla 15 ürün seçilir; "Excel'i İndir"

### Stok Tüketim Raporu — /stok-tuketim-raporu (yeni tasarım sayfa)
- Alt başlık: stoğun nereye gittiğini hareket türüne göre giriş, çıkış ve maliyetle gösterir
- Filtreler: Başlangıç (tarih) · Bitiş (tarih) · Depo (Tüm depolar / tek depo); Filtrele
- Dışa aktarma: Excel
- Not: rapor, Kardo'nun "stok defteri"ni yayına aldığı günden sonraki hareketleri kapsar; hareket yoksa boş durum mesajı

## 5.4 Finans Raporları

### Gelir Grafiği — /raporlar/ciro-grafikleri
- Üst özet: Gelirler Toplamı
- Filtreler: Grafik Türü (Günlük / Haftalık / Aylık / Yıllık) · Tarih aralığı · Günler (tek tek gün)
- Düğme: Geri → Hesaplar. Pano'daki günlük/haftalık/aylık ciro kutuları buraya iner.

### Ödeme Tipi Grafiği — /raporlar/gelir-detay-grafikleri
- Filtreler: Grafik Türü (Günlük / Haftalık / Aylık / Yıllık) · Tarih aralığı · Ödeme Yöntemi (çoklu: tanımlı yöntemler) · Kaynak / Paket Servis Firması (çoklu)
- Gövde: ödeme yöntemine göre kırılımlı grafik

### Gider Grafiği — /raporlar/gider-grafikleri
- Filtreler: Grafik Türü (Günlük / Haftalık / Aylık / Yıllık) · Tarih aralığı · Günler
- Gövde: gider toplamı grafiği (kaynak: faturalar, sabit maliyetler, personel ödemeleri, kasa kapanış giderleri)

### Kasa Kapanış Giderleri — /rapor/gider-raporlari
- Filtre: Tarih Aralığı; Filtreyi Temizle
- Tablo: Gider | Tutar (başlıkta dönem toplamı) | Tarih
- Dışa aktarma: Excele Aktar

### İndirim Raporları — /rapor/indirim-raporlari
- Filtre: Tarih Aralığı; Filtreyi Temizle
- Tablo: İndirim Türü | İndirim Tutarı | İndirim Yapılan Ürün Sayısı | Oran
- Satır tıklama: indirim türü → Muhasebe › Satılan Ürünler (o indirim sebebi, tarih aralığı, silinmemiş ve atık olmayan kalemler filtreli)

## 5.5 Çalışan Raporları

### Personel Alımı Raporu — /raporlar/personel-alim-raporlari
- Başlık "Hesap Hareketleri"; filtre Tarih Aralığı
- Tablo: Ürün | Adet / Miktar | Tutar (personelin puanla ya da personel indirimiyle aldıkları)

## /raporlar — "Rapor Listesi"
- Menüde yok; boş bir kart (rapor girişleri listelenmiyor).

## Raporların beslendiği kaynaklar (özet)
- Adisyon kalemleri → Günlük Satışlar, Satış Sayıları, Saatlik, Grafikler, Kategori, Personel satış raporları, Opsiyon raporları
- Adisyon başlığı → Kuver (müşteri sayısı), Masa Raporları / Masa Geçmişi
- Kalem silme, fiyat değiştirme, indirim işlemleri → Silinen Ürün, Fiyat Değişiklikleri, İndirim raporları
- Ödemeler → Gelir ve Ödeme Tipi grafikleri; giderler → Gider Grafiği, Kasa Kapanış Giderleri
- Reçete + stok hareketi → Stok Tüketimi, Stok Tüketim Raporu
- Personel puan hesabı → Personel Alımı Raporu
