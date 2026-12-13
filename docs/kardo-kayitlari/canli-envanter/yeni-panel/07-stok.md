DURUM: tamam

# Yeni panel — Stok modülü (ajan: stok)

Okuma: 13 Aralık 2026 (TR). Kayıtlar yalnızca yapıdır.

## Ortak gözlemler (tüm stok sayfaları)
- Sayfa düzeni: sol menü (Stok grubu açılır-kapanır, 9 giriş), üstte kırıntı yolu "Gösterge Paneli › Stok › <sayfa>", sağ üstte Kardo Asistan, gezinme araması (Ara… / ⌘K), Yardım, Dil, Bildirimler.
- Başlıkta kayıt sayısı parantez içinde gösterilir: "Depolar (2)" gibi.
- Formlar sağdan açılan çekmece (drawer/dialog) şeklindedir; Esc ile kapanır; altta İptal + Oluştur/Kaydet.
- Kaydetme sonrası sağ üstte yeşil kısa bildirim (toast) çıkar, çekmece kapanır, liste anında yenilenir.
- Silme yerine "Arşivle" mantığı vardır; listelerde "Arşivi Göster" anahtarı arşivlenenleri gösterir.

### Depolar — /warehouses
- Menü yolu: Stok › Depolar
- Amaç: İşletmenin stok depolarını tanımlamak; POS satışlarının stok düşeceği "satış deposu"nu belirlemek.
- Açıklama satırı: depoların restoranın stok depoları olduğunu ve POS satışlarının satış deposundan düştüğünü söyler.
- Üst düğmeler / işlemler: "Arşivi Göster" anahtarı (switch), "Depo Ekle" (birincil, mor).
- Filtreler: yok (yalnızca Arşivi Göster anahtarı). Arama kutusu yok.
- Sekmeler: yok.
- Tablo: sütunlar Ad (sıralanabilir; başlıkta sıralama düğmesi, varsayılan sıra → Ad'a göre), İşlemler. Satış deposu olan satırın adının yanında "Satış Deposu" rozeti görünür. Satır işlemleri (⋯ menüsü): Düzenle, Arşivle. Satıra tıklamak hiçbir şey açmaz (detay sayfası yok).
- Toplu işlem / dışa aktarma / sayfalama: yok.
- Boş durum: görülmedi (hazır "Ana Depo" her zaman var).
- Ekle formu (çekmece "Yeni Depo"):
  - Ad | metin | zorunlu | — | boş | doğrulama: "Ad zorunlu"
  - Satış Deposu | anahtar (switch) | hayır | açık/kapalı | kapalı | yardım: POS satışları bu depodan düşer, yalnızca bir depo satış deposu olabilir.
  - Düğmeler: İptal, Kaydet.
- Düzenle formu: aynı alanlar, başlık "Depoyu Düzenle".
- Kaydet sonrası: toast "Depo oluşturuldu", liste anında yenilenir, sayaç artar.
- Arşivle: menüde var; onay penceresi olup olmadığı denenmedi (onay yoksa doğrudan arşivleyeceği için tıklanmadı).
- İlişkiler: depolar Depo Transferleri, Stok Girişi, Stok Kartları (sayım), Stok Durumu ve Atık Ürünler'de depo seçimi olarak kullanılır; satış deposu POS satışlarının reçete/stok düşümünün yapıldığı yerdir.
- Görülemeyen / sorulacak: Arşivle onay metni; "satış deposu" başka depoya aktarılırsa eski deponun anahtarının otomatik kapanıp kapanmadığı (gerçek depoda denenemez).

### Stok Birimleri — /stock/stock-units
- Menü yolu: Stok › Stok Birimleri
- Amaç: Stoklu ürünlerde kullanılan ölçü birimlerini ve birbirine dönüşüm oranlarını yönetmek.
- Üst alan: başlık + sayaç, "Rehber · 2 dk" düğmesi (açılır kutu: "Stok altyapısını kur" — hangi birimlerle sayılacağını ve stoklu ürünlerin kategorilere toplanmasını anlatan kısa tur; düğmeler Başlat / Atla; "Bitirilmemiş rehber var" işareti), açıklama satırı, "Arşivi Göster" anahtarı, "Birim Ekle" (birincil).
- Filtre / arama / sekme: yok.
- Tablo sütunları: Ad (sıralanabilir), Kısaltma, Tür (rozet: Ağırlık, Hacim, Uzunluk, Parça), Oran (temel birim cinsinden; ör. "10 adet", "1.000 mg"; temel birimlerde "1"), İşlemler (⋯).
- Hazır (yerleşik) birimler, 10 adet: Miligram (mg), Gram (g), Kilogram (kg) [Ağırlık; temel mg]; Mililitre (ml), Santilitre (cl), Litre (lt) [Hacim; temel ml]; Milimetre (mm) [Uzunluk]; Adet, Deste (ds = 10 adet), Düzine (dz = 12 adet) [Parça; temel adet].
- Satır işlemleri: yerleşik birimlerde yalnızca "Düzenle"; kullanıcı birimlerinde "Varsayılan Yap", "Düzenle", "Arşivle". Satır tıklaması bir şey açmaz.
- Toplu işlem / dışa aktarma / sayfalama: yok (tek sayfa).
- Ekle formu (çekmece "Yeni Stok Birimi"):
  - Ad | metin | zorunlu | yer tutucu kilogram örneği | doğrulama "Ad zorunludur"
  - Kısaltma | metin | zorunlu | yer tutucu kg örneği | doğrulama "Kısaltma zorunludur"
  - Oran | sayı | (varsayılan 1, boş bırakılınca hata çıkmadı) | yer tutucu 1000 örneği
  - Birim (temel/bağlı birim) | açılır liste, türe göre gruplanmış (Yok; Ağırlık: mg/g/kg; Hacim: ml/cl/lt; Uzunluk: mm; Parça: adet/ds/dz) | varsayılan "Yok"
  - Tür alanı formda yok; tür, seçilen bağlı birimden türetiliyor (Adet seçilince "Parça" oldu).
  - Düğmeler: İptal, Oluştur.
- Düzenle formu: başlık "Stok Birimini Düzenle", aynı alanlar, düğme "Kaydet"; toast "Birim güncellendi".
- Kaydet sonrası: çekmece kapanır, liste ada göre sıralı yenilenir, sayaç artar.
- İlişkiler: birimler Stoklu Ürün formundaki "Birim" listesine düşer; stok girişi/sayım/atık miktarları bu birimle girilir.
- Görülemeyen / sorulacak: "Varsayılan Yap"ın etkisi (yeni ürün formunda ön seçim mi, hesap geneli mi) — tıklanmadı, çünkü hesap genelinde varsayılanı değiştirebilir. Yeni eklenen birimin ürün formundaki "Birim" listesine düşüp düşmediği aşağıda (Stoklu Ürünler) kontrol edildi. Arşivle onay metni denenmedi.

### Stoklu Ürün Kategorileri — /stock/stock-item-categories
- Menü yolu: Stok › Stoklu Ürün Kategorileri
- Amaç: Stoklu ürünleri (hammadde vb.) gruplamak için kategori tanımlamak.
- Üst alan: başlık + sayaç, "Rehber · 2 dk" ("Stok altyapısını kur" turu, Birimler sayfasıyla aynı), açıklama satırı, "Arşivi Göster" anahtarı, "Kategori Ekle" (birincil).
- Filtre / arama / sekme: yok.
- Tablo: her satırın başında sürükle-bırak tutamağı ("Sürükleyerek sırala" — kategori sırası elle değiştirilebilir); sütunlar Ad (sıralanabilir; ad bir bağlantıdır), İşlemler (⋯: Düzenle, Arşivle).
- Kategori adına tıklama: Stoklu Ürünler sayfasını açar, o kategori grubu açık gelir (adres çubuğunda açık grup kimliğini taşıyan bir parametre ile). Menü dışı ayrı bir kategori detay sayfası yok.
- Toplu işlem / dışa aktarma / sayfalama: yok.
- Boş durum: görülmedi (bir test kategorisi vardı).
- Ekle formu (çekmece "Yeni Stok Ürün Kategorisi"): Kategori Adı | metin | zorunlu | doğrulama "Ad zorunludur". Düğmeler İptal, Oluştur. Üst kategori, renk, görsel gibi başka alan yok.
- Düzenle: satır menüsünde (aynı tek alanlı form olduğu varsayılır; gerçek veri olmadığı için yalnızca test kaydında açılabilir — bkz. not).
- İlişkiler: Stoklu Ürün formundaki "Kategori" alanının seçenek kaynağı; Stoklu Ürünler listesi bu kategorilere göre açılır-kapanır gruplar halinde gösterilir.
- Not: "DENEME - SİL Kategori" kaydı başka ajan tarafından hazırlanmıştı; bu ajan yeni kategori açmadı.

### Stoklu Ürünler — /stock/stock-items
- Menü yolu: Stok › Stoklu Ürünler
- Amaç: Hammadde, yarı mamül ve bitmiş ürün stok kartlarını yönetmek; maliyet ve katalog fiyatını tutmak.
- Üst alan: başlık + sayaç, "Rehber · 2 dk" ("Stoklu ürün ekle" turu), açıklama satırı, "Arşivi Göster" anahtarı, "Dışa Aktar", "İçe Aktar", "Stok Ürünü Ekle" (birincil).
- Arama: "Ürün adı veya stok kodu ara" metin kutusu (yalnızca en az bir ürün varken görünür; sonuçla davranışı ayrıca denenemedi).
- Filtre / sekme: yok. Liste, stoklu ürün kategorilerine göre açılır-kapanır gruplar (akordeon) halindedir; grup başlığında kategori adı ve ürün sayısı rozeti. Açık grupların kimliği adres çubuğunda bir parametreyle tutulur (sayfa yenilense de açık kalır).
- Tablo sütunları (grup içinde): Ad (sıralanabilir; altında otomatik stok kodu, ör. ST + 7 hane), Birim (kısaltma), Birim Tipi (Ağırlık/Hacim/Uzunluk/Adet), Tür (rozet: Hammadde / Yarı Mamül / Bitmiş Ürün), Maliyet (son maliyet kaydı; yoksa "—"), Maliyet Değişimi (son iki maliyet arası fark; yoksa "—"), Katalog Fiyatı (satır içi düzenlenebilir: tıklanınca sayı kutusu + onay ✓ ve vazgeç ✕ düğmeleri), İşlemler.
- Satır işlemleri: göz simgesi "Detayları göster" (detay sayfasına gider), ⋯ menüsü: Düzenle, Ürünlere Opsiyon Olarak Ekle, Arşivle. Ürün adı da detay sayfasına bağlantıdır.
- Toplu işlem: yok. Sayfalama görülmedi (2 kayıt).
- Dışa Aktar: düğme var; tıklanmadı (dosya indirme kuralı; ayrıca otomatik izin denetimi tıklamayı engelledi) — biçim seçenekleri görülemedi. İçe Aktar penceresinden anlaşıldığına göre Excel biçimindedir.
- İçe Aktar penceresi ("Stok Kartlarını İçe Aktar"): açıklama — önce listeyi dışa aktar, Excel'i düzenle, buraya yükle; dosya arka planda işlenir, liste birkaç dakikada güncellenir. Sürükle-bırak alanı ("Excel dosyasını buraya sürükleyin") + "Dosya Seç"; düğmeler İptal, Yükle (dosya seçilmeden pasif). Dosya yüklenmedi.
- Boş durum: kutu simgesi + "Henüz stok ürünü eklenmemiş" + "Stok Ürünü Ekle" düğmesi; boşken arama kutusu gizli.
- Ekle formu (sağ çekmece "Yeni Stok Ürünü"):
  - Ad | metin | zorunlu | yer tutucu kıyma örneği | "Ad zorunludur"
  - Kategori | açılır liste (stoklu ürün kategorileri) | zorunlu | "Kategori seçin" | "Kategori zorunludur"
  - Birim | açılır liste (yerleşik 10 birim + kullanıcı birimleri, ör. "DENEME - SİL Birim (dsb)") | zorunlu | "Birim seçin" | "Birim zorunludur"
  - Ürün Tipi | açılır liste: Hammadde, Yarı Mamül, Bitmiş Ürün | varsayılan Hammadde
  - Reçete | açılır liste, varsayılan "Yok" | bu hesapta KİLİTLİ: yanında kilit düğmesi, ipucu "Bu özellik paketinize dahil değil" (yarı mamül/bitmiş ürün reçetesi paket yükseltmesi ister)
  - Kritik Stok Seviyesi | sayı | yer tutucu 0.00
  - Maksimum Stok Seviyesi | sayı | yer tutucu 0.00
  - Stok Kodu | metin | "Boş bırakılırsa otomatik oluşturulur"
  - Barkod | metin | "Opsiyonel barkod"
  - Birim Fiyat / Maliyet (seçilen birim parantez içinde, ör. "(kg)") | sayı | opsiyonel | yardım: birim alış maliyeti, sonradan Maliyet Geçmişi'nden de eklenebilir (yalnızca ekleme formunda var)
  - Katalog Fiyatı | sayı | 0 | yardım: Genel Merkez'in şubelere gönderim fiyatı, maliyet değildir
  - İndirim Oranı (%) | sayı | opsiyonel | yardım: Genel Merkez'in şubeye gönderirken katalog fiyatına uyguladığı indirim
  - Düğmeler: İptal, Oluştur. Toast: "Stok ürünü oluşturuldu".
- Düzenle formu ("Stok Ürününü Düzenle"): aynı alanlar, ancak "Birim Fiyat / Maliyet" alanı YOK (maliyet yalnızca Maliyet Geçmişi'nden); Stok Kodu yardımı "Boş bırakılırsa yeniden oluşturulur"; düğme Kaydet.
- "Ürünlere Opsiyon Olarak Ekle" (sağ çekmece): stoklu ürünü seçilen menü ürünlerine tek seferde opsiyon (malzeme) olarak ekler; ürün satılınca belirtilen miktar stoktan düşer. Alanlar: Opsiyon Adı (metin, stoklu ürün adıyla dolu gelir; "Ürün detayında ve POS'ta görünen ad"), Satış Başına Stoktan Düşülecek Miktar (sayı, yer tutucu 0.05 örneği), Birim (açılır liste, stoklu ürünün birimiyle dolu), Ek Fiyat (sayı, "Boş bırakılırsa 0"; opsiyon seçilince ürün fiyatına eklenir), "POS'ta seçili gelsin (varsayılan opsiyon)" onay kutusu (varsayılan işaretli), Ürünler (çoklu seçim, "Ürün ara"). Uyarı: listede olmayan ürünlerdeki bu stoklu ürün opsiyonu kaldırılır, seçili ürünlerde yeniden oluşturulur; geçmiş satışlar etkilenmez. Düğmeler İptal, Ekle. KAYDEDİLMEDİ (gerçek menü ürünlerini değiştirir).
- Kaydet sonrası: çekmece kapanır, toast, ürün kendi kategori grubunda görünür, sayaç artar.
- İlişkiler: Menü ürünlerinin reçete/opsiyon tüketimi (POS Ayarları › Menü Yönetimi), Stok Girişi, Depo Transferleri, Sayım, Atık ve Stok Durumu bu kartları kullanır; maliyet Birim Maliyetler / fatura kalemlerinden de beslenebilir ("Fatura / Transfer" sütunu).

#### Stoklu ürün detay sayfası — /stock/stock-items/<kimlik> (menü dışı)
- Ulaşım: satırdaki göz simgesi veya ürün adı. Kırıntı: Gösterge Paneli › Stok › Stoklu Ürünler › <ürün adı>. Sol üstte geri oku.
- Üst sağ: "Stok Hareketleri" ve "Stok Tüketimi" bağlantı düğmeleri, ⋯ menüsü (Düzenle, Ürünlere Opsiyon Olarak Ekle, Arşivle). Rehber: "Stoklu ürün sayfası" turu.
- Bilgi kartı: Tür, Kategori, Birim, Ürün Kodu, Barkod, Reçete, Katalog Fiyatı, İndirim Oranı (+ açıklama).
- "Maliyet Geçmişi" bölümü: en yeni üstte maliyet kayıtları; "Maliyet Ekle" düğmesi. Tablo sütunları: Tarih, Maliyet, Birim, Fatura / Transfer (kaynak belge), Değişim, Fark (onay kutusu: iki satır seçilince fark hesaplanır; üçüncü seçim en eskisini bırakır), satırda çöp kutusu (silme; tıklanmadı). Boş durum "Henüz maliyet kaydı yok".
  - "Yeni Maliyet Kaydı" penceresi: Birim (aynı birim türündeki birimler, ör. kg ürününde mg/g/kg; varsayılan ürün birimi), Maliyet (sayı, yer tutucu 25.50 örneği; altında "Mevcut maliyet: …"; doğrulama "Maliyet 0'dan büyük olmalı"). Düğmeler İptal, Oluştur. Toast "Maliyet kaydı eklendi"; listedeki Maliyet sütunu güncellenir.
- "Kullanılan Ürünler": bu stoklu ürünün reçete olarak kullanıldığı menü ürünleri (son 3 ay satış payıyla). Boş: "hiçbir üründe reçete olarak kullanılmıyor".
- "Ürün Opsiyonları": müşteri opsiyon seçince tüketilen öğeler. Boş: "hiçbir opsiyonda kullanılmıyor".
- "Ürün Bilgileri": Kritik Stok Seviyesi, Maksimum Stok Seviyesi, Oluşturulma, Güncellenme.
- Yarı Mamül türündeki ürünün detay sayfası hammaddeyle aynı yapıdadır (metinler "hammadde" demeye devam eder); üretim/reçete bölümü görünmedi (paket kilidi).

#### Stok Hareketleri — /stock/stock-items/<kimlik>/stock-movements (menü dışı)
- Başlık "<ürün> — Stok Hareketleri", alt yazı seçili deponun hareket geçmişi. İki sekme: "Hareket Akışı" ve "Tüm Hareketler".
- Hareket Akışı: Depo açılır listesi (Satış Deposu (varsayılan), Ana Depo, diğer depolar); özet kartlar "Toplam Hareket", "Tüketen Ürün Sayısı"; "Hareket Akışı" listesi (tarihe göre azalan). Boş: "Bu depoda hareket kaydı yok".

#### Tüm Hareketler (hareket defteri) — /stock/stock-items/<kimlik>/ledger (menü dışı)
- Alt yazı: stoğu değiştiren her hareket ve hareketten hemen sonraki bakiye. Not: yalnızca hareket defteri devreye alındıktan sonraki hareketler listelenir; kayıtlar yaklaşık 6 ay saklanır.
- Filtreler: Tarih aralığı (varsayılan son 31 gün; temizleme ✕), Depo (çoklu seçim: Tümü + depolar), Hareket türü (çoklu seçim, aranabilir, "Tümünü Seç" + 22 tür): Satış, Satış İadesi, Üretimde Kullanıldı, Üretimden Giriş, Üretim Geri Alma (Malzeme İadesi), Üretim Geri Alma (Ürün Çıkışı), Fatura, İrsaliye, Fatura Onayı Kaldırıldı, Stok Girişi, Stok Girişi Geri Alındı, Fire, Fire Geri Alındı, Depo Transferi, Depo Transferi Geri Alındı, Mal Kabul, Mal Kabul Geri Alındı, Ürün Talebi, Ürün Talebi Geri Alındı, Sayım Düzeltmesi, Stok Kartı Eşitleme, Elle Düzeltme, Stok Sıfırlama.
- Tarih seçici (tüm panelde ortak bileşen): sol hazır aralıklar Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel; sağda iki aylık takvim (ay ve yıl açılır listeleri 2021–2027), üstte seçili aralık ve gün sayısı; düğmeler Temizle, Uygula.
- Boş: "Seçilen aralıkta hareket yok".

#### Stok Tüketimi (ürün bazlı) — /stock/stock-items/<kimlik>/stock-usages (menü dışı)
- Alt yazı: bu ürünün seçili tarih aralığındaki tüketim raporu. Filtreler: Tarih Aralığı (varsayılan son 30 gün, dün bitişli), Periyot (Günlük, Haftalık, Aylık, Yıllık). Özet: Toplam Tüketim (birimle), Toplam Maliyet. Boş: "Seçili aralıkta tüketim kaydı yok".

- Görülemeyen / sorulacak (Stoklu Ürünler): Dışa Aktar biçimleri; reçete alanı (paket kilidi — hangi paket açıyor); arama sonucu davranışı; Arşivle onay metni; "Ürünlere Opsiyon Olarak Ekle" kaydı sonrası menü ürününde nasıl göründüğü (POS-Menü ajanının "DENEME - SİL Ürün"ü ile denenebilir, ama başka ajanın kaydını değiştireceği için yapılmadı).

### Stok Girişi — /stock/stock-inputs
- Menü yolu: Stok › Stok Girişi
- Amaç: Faturasız/manuel stok girişlerini (mal kabul satırlarını) kaydetmek ve listelemek.
- Üst alan: başlık + sayaç, "Rehber · 2 dk" ("Stok girişi yap" turu), açıklama satırı, "Stok Girişi Ekle" (birincil). Arşiv anahtarı yok.
- Filtreler: "Ürün adıyla ara…" metin kutusu; Depo (açılır liste: tüm depolar); Tedarikçi (açılır liste: Muhasebe › Tedarikçiler kayıtları). Tarih filtresi yok.
- Tablo sütunları: Ürün (ad + stok kodu; ad bağlantı), Marka, Miktar (sıralanabilir; girilen birimle), Miktar (Varsayılan Birim) (sıralanabilir; ürünün ana birimine çevrilmiş), Depo ("<işletme> - <depo>" biçiminde), Tedarikçi, Fatura No, Eklenme Tarihi (sıralanabilir; gün adı + saniyeli saat), Ekleyen (kullanıcı adı), İşlemler (göz "Detayları göster" + ⋯ menüsü: yalnızca "Sil").
- Toplu işlem / dışa aktarma: yok. Sayfalama görülmedi (1 kayıt).
- Boş durum: "Henüz stok girişi eklenmemiş" + "Stok Girişi Ekle".
- Ekle formu (sağ çekmece "Yeni Stok Girişi"):
  - Ürün | aranabilir açılır liste (stoklu ürünler) | zorunlu | "Ürün seçin" | "Ürün zorunludur"
  - Miktar | metin/sayı | zorunlu | yer tutucu 12.5 örneği | "Miktar zorunludur"
  - Birim | aranabilir açılır liste; ürün seçilince ürünün birimiyle ön dolar ve yalnızca aynı türdeki birimleri listeler (kg ürün için g, kg, mg) | zorunlu | "Birim zorunludur" (gözlem: ön dolu birim bazen geçerli sayılmadı; listeden yeniden seçmek gerekti)
  - Depo | aranabilir açılır liste | zorunlu | "Depo seçin" | "Depo zorunludur"
  - Tedarikçi | aranabilir açılır liste | opsiyonel
  - Marka | metin | opsiyonel
  - Fatura No | metin | opsiyonel ("Fatura numarası (opsiyonel)")
  - Düğmeler: İptal, Oluştur. Birim fiyat / tutar alanı YOK (giriş maliyet taşımıyor).
- Kaydet sonrası: toast "Stok girişi oluşturuldu", çekmece kapanır, satır listenin başına eklenir.
- Detay sayfası (menü dışı) — /stock/stock-inputs/<kimlik>: geri oku, başlık ürün adı, Rehber, ⋯ menüsü (yalnızca "Sil"). Üst kart: Miktar, Depo, Tedarikçi, Marka. "Giriş Bilgileri" listesi: Ürün, Birim, Fatura No, Eklenme Tarihi, Ekleyen, Güncellenme. Düzenleme yok (giriş değiştirilemez, yalnızca silinebilir).
- Etkisi: giriş, ürünün hareket defterine "Stok Girişi" türüyle yazılır ve depo stoğunu artırır (Stok Durumu bölümünde doğrulandı — aşağıya bakın). Silinirse "Stok Girişi Geri Alındı" hareketi beklenir (hareket türleri listesinden; denenmedi).
- İlişkiler: Stoklu Ürünler, Depolar, Tedarikçiler (Muhasebe), Stok Durumu, ürün hareket defteri.
- Görülemeyen / sorulacak: Sil onay penceresi (onaysız silme riskine karşı tıklanmadı); eski paneldeki "mal kabul" ile ilişki.


---

## Depo Transferleri

- **Menü yolu:** Stok › Depo Transferleri — `/warehouse-transactions`
- **Amaç:** İki depo arasında stok taşıma; istenirse irsaliye/fatura üretilerek.
- **Üst düğmeler:** Yeni Transfer (tam sayfa açar), Rehber.
- **Filtreler:** Ürün Ara (metin; transfer içindeki ürün adına göre), Yön (Tümü / Yalnız Gelen / Yalnız Giden), Tarih Aralığı (varsayılan ay başı → bugün, temizlenebilir; ortak tarih seçici). "Ürünlere Göre Grupla" aç/kapa düğmesi (açıkken adı "Grup Kaldır" olur, liste ürün bazında gruplanır; grupluyken boş durum "Seçili aralıkta ürün bazında transfer bulunamadı").
- **Tablo sütunları:** Tarih (sıralanabilir; tarih + saat), Kaynak Depo → Hedef Depo, Belgeler ("Faturalandır" düğmesi — basılmadı), Ürünler (ad + miktar + birim), Açıklama, İşlemler (⋯: Düzenle, Sil). Satıra tıklamak bir şey açmıyor; ayrı detay sayfası yok.
- **Boş durum:** "Henüz transfer yok" + Yeni Transfer düğmesi.
- **Dışa aktarma / toplu işlem / sayfalama:** görülmedi.
- **Yeni transfer sayfası (menü dışı):** `/warehouse-transactions/new`, başlık "Yeni Depo Transferi", geri oku.
  - Sol "Katalog" paneli: arama ("ad veya barkod"), kategori akordeonları, her stoklu üründe −/miktar/+ sayacı.
  - Sağ panel: Kaynak Depo, Hedef Depo (aranabilir liste, "<işletme> - <depo>" biçiminde), Tarih (varsayılan bugün, temizlenebilir), Saat (varsayılan şimdi), "Faturalı" anahtarı (yardım metni: stok kayıt anında taşınır, bu seçenek yalnızca irsaliye ve faturayı üretir; varsayılan kapalı), Açıklama (çok satırlı).
  - "Sepet (n)": satır başına ad, miktar+birim, maliyetten gelen birim fiyat, kalem simgesi (satır içi Birim / Miktar / Birim Fiyat / İndirim Oranı + "Tamam"), çöp kutusu.
  - Alt: İptal / Kaydet.
  - Doğrulama: "Kaynak depo zorunlu", "Hedef depo zorunlu", "En az bir ürün ekleyin".
- **Kaydet sonrası:** listeye döner, bildirim "Transfer oluşturuldu".
- **Düzenle sayfası (menü dışı):** `/warehouse-transactions/<kimlik>/edit`, başlık "Depo Transferini Düzenle"; yeni transfer sayfasıyla aynı düzen, alanlar dolu gelir (katalog yalnızca ilgili kategoriyi gösterdi). İptal ile çıkıldı, kaydedilmedi.
- **Sil:** onay metni okunmadı (tıklanmadı).
- **İlişkiler:** Depolar, Stoklu Ürünler (katalog), Stok Durumu (depo bazında miktar), ürün hareket defteri; Faturalı/Faturalandır ile irsaliye-fatura modülü.
- **Görülemeyen / sorulacak:** "Faturalandır" ve "Faturalı" açıkken hangi belge(ler)in nereye oluştuğu (denenmedi, kural gereği); Sil onayı.

---

## Stok Kartları (sayım)

- **Menü yolu:** Stok › Stok Kartları — `/stock/stock-cards`
- **Amaç:** Fiziksel sayım kartları. Her gün her depo için bir kart açılır; personel sayımı girer, yetkili kontrol edip sistem stoğunu eşitler.
- **Üst düğmeler:** Rehber ("Stok sayımı yap", ~3 dk), Arşivi Göster anahtarı, **Yeni Sayım**.
- **DİKKAT — Yeni Sayım davranışı:** Form/onay açmadan, tek tıkla **tüm depolar için** o günün kartlarını oluşturur (bildirim "Bugünün stok kartları oluşturuldu"). Depo seçerek sınırlama yok. (Bu inceleme sırasında Ana Depo kartı da istemeden oluştu; doldurulmadı/eşitlenmedi — 99-deneme-stok.md'ye yazıldı.)
- **Filtre:** Depo (tek seçim; depo listesi).
- **Liste:** Güne göre gruplanmış kartlar; grup başlığı tarih + "n depo" etiketi + o güne ait "Kontrol Et" düğmesi. Sütunlar: Depo, Doldurulan / Toplam, Eşitleme (durum, ör. "Bekliyor"), göz simgesi (karta git), ⋯ (Hızlı Sayım, Arşivle). Altta sayfalama: "x öğeden y tanesi", Sayfa başına satır (varsayılan 30), sayfa gezinme düğmeleri.
- **Boş durum:** "Henüz stok kartı yok" + Yeni Sayım.
- **Kart detayı (menü dışı):** `/stock/stock-cards/<kimlik>` — başlık tarih + depo adı; Rehber, Kontrol Et, ⋯ (Hızlı Sayım, Arşivle).
  - Özet kutuları: Toplam Satır, Doldurulan, Eksik, Eşitleme Tarihi.
  - Arama (ürün adı, barkod veya stok kodu), "Tüm depolar" anahtarı (açınca adres `?multi=…` olur; üstte "Depo Özetleri" tablosu: Depo, Toplam Satır, Doldurulan, Eksik, Eşitleme Tarihi; satırlarda her depo için ayrı sayım hücresi).
  - Ürün listesi kategori akordeonlarında (Tümünü aç / Tümünü kapat), satırda ürün adı + stok kodu (otomatik "ST000000n" biçimi), "x / y depo sayıldı" rozeti, Güncel Sayım ("Girilmedi"), "Miktar Düzenle" (kalem) ve "Stokta Yok" (kutu simgesi) düğmeleri.
  - Not: "Miktar Düzenle" bu oturumda tıklanınca görünür bir alan/pencere açmadı (yalnızca ipucu çıktı).
- **Hızlı Sayım (menü dışı):** `/stock/stock-cards/<kimlik>/fast-control` — başlık "Hızlı Sayım • <tarih>", sağ üstte "Sayım Kartı" (karta dönüş); büyük "Barkod" alanı ("Barkodu okutun veya yazıp Enter'a basın"), altında aynı ürün listesi ve sayım hücreleri. Barkod girilmedi.
- **Kontrol Et (menü dışı):** `/stock/stock-cards/check/<YYYY-AA-GG>` — başlık "Kontrol Et • <tarih> (toplam fark tutarı)"; açıklama: o günün sayımı ile sistem stoğu arasındaki farkı gösterir.
  - Üst düğmeler: Rehber, **İndir (.xlsx)** (tıklanmadı), **Stokları Eşitle** (tıklanmadı — tüm depoları etkileyebilir).
  - Özet: Önceki Sayım ("Önceki sayım yok"), Toplam Fark Maliyeti, Toplam Satır.
  - Filtreler: Ürün adı araması, Depolar (çoklu seçim).
  - "Depo Özetleri": Depo, Toplam Satır, Doldurulan, Eksik, Onaylı, göz simgesi.
  - Ürün tablosu (kategori akordeonlu, kategori başlığında fark tutarı): Önceki Sayım, Güncel Sayım, Stokta Görünen, Aradaki Tüketim, Sayım Farkı, Fark Maliyeti, Hata Oranı, İşlem; satır başında açılır ok.
  - Gözlem: DENEME - SİL Hammadde "Stokta Görünen 1 kg" (giriş 1 kg Ana Depo'ya, sonra 1 kg DENEME depoya transfer → toplam 1 kg).
- **İlişkiler:** Depolar (kart depo başına), Stoklu Ürünler (satırlar), Stok Durumu (eşitleme stoğu değiştirir), maliyet (fark maliyeti).
- **Görülemeyen / sorulacak:** sayım miktarı girme penceresi (açılmadı); "Stokta Yok" etkisi; Stokları Eşitle sonucu ve onay metni; Arşivle onayı; kartların her gün otomatik mi açıldığı yoksa yalnızca Yeni Sayım ile mi; Yeni Sayım'ın depo seçimi sunmaması bilinçli mi; .xlsx içeriği.

---

## Stok Durumu

- **Menü yolu:** Stok › Stok Durumu — `/stock/stock-statuses` (seçili depo adrese `?warehouse_id=<kimlik>` olarak eklenir; düzenleme modunda `&edit_mode=true`)
- **Amaç:** Depo bazında anlık stok miktarı ve stok maliyeti; elle düzeltme; kritik seviye takibi.
- **Üst düğmeler:** Rehber ("Stok durumunu takip et", ~2 dk), **Düzenleme Modu** anahtarı, **Excel'e Aktar** (tıklanmadı; biçim adı Excel), **Stokları Sıfırla** (kırmızı; tıklanmadı).
- **Filtreler:** Depo (tek seçim; varsayılan ana depo), Hızlı Arama ("Ürün adı veya barkod"), Kategori (Tümü + stoklu ürün kategorileri), "Sadece Kritik Seviye" anahtarı, "Arşivlenenleri göster" anahtarı.
- **Özet kutuları:** Toplam Stok Maliyeti, Satır Sayısı.
- **Tablo:** Kategori akordeonları (başlıkta ürün sayısı + "Toplam Stok Maliyeti"); sütunlar Ürün (stoklu ürün detayına bağlantı), Birim Maliyet, Miktar (birimle), Stok Maliyeti. Bir depoda hiç hareketi olmayan ürün o depoda listelenmiyor gibi (DENEME depoda yalnızca transfer edilen ürün görüldü).
- **Düzenleme Modu:** Açarken onay penceresi "Düzenleme Modunu Aç" — uyarı: bu modda yapılan düzeltmelerde fatura/maliyet girilmediği için hesaplarda fark çıkabilir; Vazgeç / Aç. Açıkken üstte aynı uyarı sarı bantta kalır; Miktar hücresinde kalem simgesi → satır içi sayı alanı + ✓ (kaydet) / ✕ (vazgeç). Yalnızca DENEME depoda DENEME ürün için açıldı, ✕ ile vazgeçildi; hiçbir değer kaydedilmedi. Mod kapatılınca onay istemedi.
- **Doğrulama (test akışı):** Stok girişi 1 kg (Ana Depo) + transfer 1 kg (Ana Depo → DENEME - SİL Depo) sonrası: Ana Depo'da DENEME - SİL Hammadde 0 kg, DENEME - SİL Depo'da 1 kg; birim maliyet 1, stok maliyeti 1. Yani stok girişi ve transfer Stok Durumu'na anında yansıyor.
- **Boş durum / sayfalama / toplu işlem:** görülmedi (Stokları Sıfırla hariç).
- **İlişkiler:** Depolar, Stoklu Ürünler (bağlantı), Stok Girişi / Transfer / Atık / Sayım eşitleme (miktarı değiştirir), maliyet geçmişi (birim maliyet).
- **Görülemeyen / sorulacak:** Stokları Sıfırla onay metni ve kapsamı (seçili depo mu, tüm depolar mı); kritik seviyenin nerede tanımlandığı; elle düzeltmenin hareket defterinde hangi türle göründüğü; Excel içeriği.

---

## Atık Ürünler

- **Menü yolu:** Stok › Atık Ürünler — `/stock/wasted-products`
- **Amaç:** Fire, son kullanma, kırılma gibi kayıpları kaydetmek; her kayıt miktarı stoktan düşer.
- **Üst düğmeler:** Rehber ("Atık kaydet", ~2 dk), Toplu Ekle (tam sayfa), Atık Ekle (sağ çekmece).
- **Filtreler:** Ara ("Ürün adı veya açıklama"), Tarih Aralığı (varsayılan "Tüm zamanlar"; ortak tarih seçici), "Arşivlenmiş kayıtları göster" anahtarı, "Ürünleri Grupla" düğmesi (açıkken "Gruplamayı Kaldır"; tablo Ürün + Toplam Miktar olur).
- **Tablo:** Tarih (sıralanabilir; tarih + saat), Ürün, Miktar (birimle), Maliyet, Açıklama, İşlemler (⋯: Düzenle, Arşivle). Not alanı listede açıklamanın altında gösterilecek şekilde tanımlı.
- **Boş durum:** "Henüz atık kaydı yok" + Atık Ekle.
- **Atık Ekle çekmecesi ("Yeni Atık Kaydı"):** Ürün (aranabilir stoklu ürün listesi), Birim (ürün seçilince ürünün birimiyle dolar), Miktar, Açıklama ("Neden atık olarak işaretlendi?"), Not ("İsteğe bağlı dahili not", listede açıklamanın altında gösterilir); İptal / Kaydet. **Depo alanı yok.**
- **Kaydet sonrası:** çekmece kapanır, bildirim "Atık kaydı oluşturuldu", başlıktaki sayı artar.
- **Düzenle:** aynı çekmece, başlık "Atık Kaydını Düzenle" (açıldı, İptal ile kapatıldı).
- **Toplu Atık Ekle (menü dışı):** `/stock/wasted-products/bulk` — solda Katalog (arama "ad veya barkod", kategori akordeonları, ürün başına stok kodu + birim, −/miktar/+), sağda "Sepet (n)": "Barkod Okut" alanı, satırlarda ad + miktar + kalem (satır içi Miktar, Birim, gerekçe "Neden atık olarak işaretlendi?", "Tamam") + çöp kutusu; İptal / Kaydet. Depo alanı burada da yok. Sepet doluyken çıkışta "Kaydedilmemiş değişiklikler var" onayı (metin "fatura bilgileri" diyor — ortak bileşenden kalma), İptal / Kaydetmeden çık. Kaydedilmedi.
- **Gözlem (test akışı):** Atık, depo seçilmeden **Ana Depo**'dan düştü: DENEME - SİL Hammadde Ana Depo'da 0 → **-1 kg** (eksi stoğa izin veriliyor; Toplam Stok Maliyeti eksi gösteriliyor). DENEME - SİL Depo'da 1 kg kaldı.
- **İlişkiler:** Stoklu Ürünler, Stok Durumu, ürün hareket defteri, maliyet; Stok Tüketim raporları (muhtemelen).
- **Görülemeyen / sorulacak:** Atığın hangi depodan düşeceği nasıl seçilir (varsayılan/satış deposu mu?); Arşivle onayı ve arşivlenen atığın stoğu geri ekleyip eklemediği; eksi stoğa izin bilinçli mi.

---

## Stok Tüketimi (rapor)

- **Menü yolu:** Raporlar › Stok › Stok Tüketimi — `/reports/stock-usages`
- **Amaç:** Seçili tarih aralığında stoklu ürünlerin tüketim miktarı ve maliyeti; kategoriye göre gruplanır.
- **Üst düğmeler:** "Stok Tüketimleri" (Stok Tüketim Raporu sayfasına gider: `/reports/stock-consumptions`), "Excel'e Aktar" (tıklanmadı).
- **Filtreler:** Tarih Aralığı (varsayılan son 30 gün, dün bitişli; temizlenebilir; ortak tarih seçici), Ürün ("Stok ürün adına göre filtrele").
- **Boş durum:** "Bu aralıkta tüketim kaydı yok" (grafik simgeli).
- **Tablo:** veri olmadığı için görülmedi (kategori grupları + miktar/maliyet bekleniyor).
- **İlişkiler:** Stoklu ürün detayındaki "Stok Tüketimi" alt sekmesi (Periyot Günlük/Haftalık/Aylık/Yıllık) aynı verinin ürün bazlı görünümü gibi; tüketim satışlardaki reçetelerden gelir (reçete paket dışı).
- **Görülemeyen / sorulacak:** dolu tablo sütunları (test hesabında satış/reçete tüketimi yok); atık/transfer kayıtlarının bu rapora girip girmediği.

---

## Stok Tüketim Raporu

- **Menü yolu:** Raporlar › Stok › Stok Tüketim Raporu — `/reports/stock-consumptions` (tarih ön ayarı adreste `date_gteq=...` olarak tutulur)
- **Amaç:** "Stok nereye gitti": hangi hareketle ne girdi, ne çıktı. Bilgi notu: yalnızca hareket defteri devreye alındıktan sonraki hareketleri kapsar (eski tarihler için Stok Tüketimi raporu); günler iş günüdür (işletme açılış saatinde başlar); rapor saatte bir yenilenir, son bir saatin hareketleri görünmeyebilir.
- **Üst düğmeler:** Excel (tıklanmadı).
- **Filtreler:** Tarih aralığı (ön ayarlar: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel; varsayılan son 30 gün), Depo (Tümü + depolar), Stok kategorisi, "Stok ürünü ara".
- **Boş durum:** "Seçilen aralıkta stok hareketi yok".
- **Gözlem:** Gece 03:40 civarında "Bugün" ön ayarı önceki takvim gününü gösterdi (iş günü mantığı). Bu oturumdaki giriş/transfer/atık hareketleri saatlik yenileme nedeniyle henüz görünmedi.
- **Görülemeyen / sorulacak:** dolu tablo yapısı (sütunlar, hareket türü kırılımı); Excel içeriği; hareket defterinin ne zaman "devreye alındığı".

---

## Menü dışı sayfalar

- `/stock/stock-items/<kimlik>` — stoklu ürün detayı; alt sekmeler `…/stock-movements` (Stok Hareketleri), `…/ledger` (Tüm Hareketler), `…/stock-usages` (Stok Tüketimi)
- `/stock/stock-inputs/<kimlik>` — stok girişi detayı
- `/warehouse-transactions/new` — Yeni Depo Transferi
- `/warehouse-transactions/<kimlik>/edit` — Depo Transferini Düzenle
- `/stock/stock-cards/<kimlik>` — sayım kartı detayı (`?multi=…` ile tüm depolar görünümü)
- `/stock/stock-cards/<kimlik>/fast-control` — Hızlı Sayım (barkodla)
- `/stock/stock-cards/check/<YYYY-AA-GG>` — Kontrol Et (sayım farkı, Stokları Eşitle)
- `/stock/wasted-products/bulk` — Toplu Atık Ekle
- Stok Durumu düzenleme modu: aynı sayfa, `edit_mode=true`

## Görülemeyenler

- Tüm "Dışa Aktar / Excel'e Aktar / Excel / İndir (.xlsx)" çıktıları — indirme yasak; ayrıca bir Dışa Aktar tıklaması otomatik güvenlik kontrolünce engellendi.
- İçe Aktar (stoklu ürünler, Excel yükleme) — yükleme yasak.
- Sil / Arşivle onay pencereleri (stok girişi, transfer, depo, birim, sayım kartı, atık) — tıklanmadı.
- "Stokları Sıfırla" (Stok Durumu) ve "Stokları Eşitle" (Kontrol Et) — kural gereği tıklanmadı.
- "Faturalandır" (transfer listesi) ve "Faturalı" transfer — fatura/irsaliye üretmemek için denenmedi.
- Reçete düzenleme — "paketinize dahil değil" kilidi.
- Sayım kartında miktar girme — "Miktar Düzenle" tıklanınca görünür alan açılmadı.
- İki stok raporunun dolu tablo yapısı — hesapta tüketim yok; Stok Tüketim Raporu saatte bir yenileniyor, bu oturumun hareketleri henüz yansımadı.
- Arama kutularının davranışı ayrıntılı test edilmedi.

## Sorulacak

1. **İstenmeden oluşan kayıt:** Stok Kartları'nda "Yeni Sayım" tek tıkla (form/onay yok) **Ana Depo dahil tüm depolar** için 13 Ara 2026 sayım kartı açtı. Ana Depo kartı boş, eşitlenmedi. Kalsın mı, arşivlensin mi (Onur karar versin; ajan silmedi/arşivlemedi).
2. **Eksi stok yan etkisi:** Atık formunda depo seçimi yok; 1 kg atık Ana Depo'dan düştü ve DENEME - SİL Hammadde Ana Depo'da **-1 kg** oldu (DENEME - SİL Depo'da +1 kg). Yalnızca test ürünü etkilendi; temizlik Onur'da.
3. Atık ve toplu atık hangi depodan düşer (varsayılan/satış deposu mu), yeni panelde depo seçilebilir mi?
4. Yeni Sayım'ın depo seçmeden tüm depolara kart açması bilinçli mi; kartlar her gün otomatik de açılıyor mu?
5. Sayım kartında miktar girişi nereden yapılıyor (panel mi, personel/POS uygulaması mı)?
6. Stokları Sıfırla ve Stokları Eşitle kapsamı (seçili depo / tüm depolar) ve onay metinleri.
7. Stok Durumu düzenleme modundaki elle düzeltme hareket defterine hangi türle yazılıyor?
8. Reçete hangi pakette açılıyor?
9. "Varsayılan Yap" (stok birimi) ve "Satış Deposu" (depo) seçeneklerinin tam etkisi.
10. "Ürünlere Opsiyon Olarak Ekle" (stoklu ürünler) menü ürünlerinde ne değiştiriyor?
11. "Faturalı" transfer / "Faturalandır" hangi belgeleri nerede üretiyor (irsaliye, fatura, e-belge gönderimi var mı)?
12. Arşivlenen atık/stok girişi stoğu geri alıyor mu; eksi stoğa izin bilinçli mi?
13. Dışa aktarma biçimleri ve içerikleri.
