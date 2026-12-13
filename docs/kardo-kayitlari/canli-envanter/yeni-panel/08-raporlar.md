DURUM: tamam

# 08 — Raporlar (yeni panel)

## Tüm raporlarda ortak yapı

- Yerleşim: sol menüde "Raporlar" grubu, altında açılır alt başlıklar (Satış Raporları, Ürün Raporları, Finans Raporları, Çalışan Raporları, Stok). Üstte kırıntı yolu "Gösterge Paneli > Raporlar > <rapor adı>", sağ üstte genel arama (⌘K "Navigasyon araması"), destek, dil (TR), bildirim simgeleri.
- Sayfa başlığı altında "Aralık: GG/AA/YYYY - GG/AA/YYYY" satırı seçili tarih aralığını yazar.
- Sağ üstte çoğu raporda "Excel'e Aktar" düğmesi (indirme simgeli). Biçim: Excel. Tıklanmadı.
- Filtre çubuğu (rapora göre değişen parçalar): metin arama kutusu ("Ürün adı ara" vb.), tarih aralığı düğmesi ("01 Ara 2026 → 12 Ara 2026" biçimi, yanında × ile temizleme), gruplama/platform açılır listesi, "Filtreler" düğmesi (açılır panel).
- Etkin filtreler çubuğun altında çip olarak görünür (ör. "Kırılım: Kategori ×"), sağda "Tümünü temizle" bağlantısı.
- Filtre durumu adres satırına sorgu parametresi olarak yazılır (gruplama, aktif sekme gibi) → paylaşılabilir/yenilenebilir görünüm.
- Tarih aralığı seçici (açılır pencere):
  - Üstte not: en fazla 92 gün seçilebilir.
  - Sol sütun hazır aralıklar: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Bu ay, Geçen ay, Özel.
  - Sağda seçili aralığın özeti (başlangıç → bitiş · gün sayısı) ve yan yana iki aylık takvim; her ayda ay ve yıl açılır listeleri, önceki/sonraki ok düğmeleri; haftanın ilk günü Pazartesi.
  - Alt düğmeler: "Temizle", "Uygula".
  - Varsayılan aralık: içinde bulunulan ayın 1'i → dün/bugün (gözlenen: ay başı → son gün).
- Özet kartları: rapor üstünde 2-4 KPI kutusu (büyük harf başlık + değer).
- Tablolar: koyu tema, başlık satırı büyük harf; başlığa tıklamak sıralama yapmıyor (gözlenen raporlarda sıralama "Filtreler" içindeki anahtarla).
- Boş durum: ortada çubuk grafik simgesi + "Bu aralıkta satış yok" benzeri tek satır; düğme önerilmiyor.
- Veri kaynağı: POS adisyonları/satışları (kapanmış adisyonlar), paket (online platform) siparişleri.

### Satış Adetleri — /reports/sell-counts
- Menü yolu: Raporlar › Satış Raporları › Satış Adetleri
- Amaç: seçilen aralıkta ürün (ya da kategori) bazında satılan adet ve tutarları listelemek.
- Üst düğmeler / işlemler: "Excel'e Aktar".
- Sekmeler: "POS Satışları" (varsayılan) | "Paket Satışları" (adres parametresi: aktif sekme = delivery).
- POS Satışları sekmesi filtreleri:
  - Ürün adı ara | metin | — | boş
  - Tarih aralığı | aralık seçici | ortak hazır aralıklar | bu ay
  - Kırılım | açılır liste | Ürün, Kategori | Ürün (Kategori seçilince "Kırılım: Kategori" çipi çıkar, adres parametresi group_by=category)
  - "Filtreler" paneli: Personel (aranabilir açılır liste, varsayılan "Tüm Personeller"); Cihaz (aranabilir açılır liste, varsayılan "Tüm Cihazlar"; hesapta cihaz yoksa "Sonuç bulunamadı."); Min. Adet (sayı kutusu, "bu adedin altındakileri gizle"); anahtarlar: "Çalışan satışlarını hariç tut", "Paket satışlarını dahil et", "Silinmiş ürünleri göster", "Artan Sıralama ↓" (hepsi varsayılan kapalı).
- Özet kartları (POS): Toplam Tutar, KDV Hariç Toplam, Atık Toplam, İkram Toplam.
- Tablo (POS): Ürün (ya da Kategori), Adet, Menü İçinde, Menü Ek Ücreti (bilgi simgeli), Toplam Adet, KDV %, Tutar, KDV Hariç Tutar, İkram Adedi, Atık Adedi. Kategori kırılımında KDV % "—" gösterir. Başlıklar tıklanınca sıralanmıyor; satıra tıklamak bir şey açmıyor. Sayfalama görülmedi.
- Paket Satışları sekmesi: filtreler Ürün adı ara, tarih aralığı, Platform açılır listesi (Tümü, Getir, Yemeksepeti, Yemeksepeti v2, Trendyol, Migros, Fuudy, Mobil Uygulama, POS). "Filtreler" düğmesi bu sekmede yok. Özet kartları: Toplam Tutar, Toplam Adet. Boş durum: "Bu aralıkta satış yok".
- Veri kaynağı: POS adisyon kalemleri; paket sekmesi entegrasyon (online platform) siparişleri.
- İlişkiler: ürün/kategori tanımları (POS Menü), personel, cihazlar.
- Görülemeyen: Paket sekmesinde dolu tablo sütunları (veri yok).

### Günlük Satışlar — /reports/daily-sell-counts
- Menü yolu: Raporlar › Satış Raporları › Günlük Satışlar
- Amaç: ürün başına gün gün satış adedi/tutarı matrisi.
- Üst düğmeler: "Excel'e Aktar (Gün Bazlı)" ve "Excel'e Aktar (Tek Sayfa)" — iki ayrı Excel biçimi (gün başına sayfa / tek sayfa). Tıklanmadı.
- Filtreler:
  - Tarih Aralığı | etiketli aralık seçici, × ile temizlenir | hazır aralıklar yalnızca: Bugün, Dün, Son 7 gün, Özel; üst not "en fazla 7 gün" | varsayılan tek gün (son iş günü). Seçim adrese göreli ifade olarak yazılıyor (ör. "bugün-6").
  - Min. Adet | sayı kutusu ("Minimum miktar") | boş.
- Arama kutusu, Filtreler paneli, sekme yok.
- Özet kartı yok.
- Tablo (pivot): ilk sütun Ürün; ardından aralıktaki satış olan her gün için bir sütun (başlık "GG Ay Gün-kısaltması", ör. "12 Ara Cmt"); son sütun Toplam. Hücrede iki satır: "N Adet" ve altında tutar. Satış olmayan günler sütun olarak çıkmıyor (gözlem: 7 günlük aralıkta yalnız satışlı gün göründü). Sıralama/drill-down yok.
- Boş durum: veri olmayan aralıkta ortak boş durum (görülmedi ama aynı bileşen beklenir).
- Veri kaynağı: POS adisyon kalemleri.

### Saatlik Satış Sayıları / Ciro — /reports/sell-count-by-hour
- Menü yolu: Raporlar › Satış Raporları › Saatlik Satış Sayıları / Ciro
- Amaç: günün saatlerine göre satış adedi ve ciro dağılımı (seçili aralık için günlük ortalama ve toplam).
- Üst düğmeler: sayfa başında "Excel'e Aktar" yok; grafik kartının sağ üstünde indirme simgesi (grafik/veri indirme, biçimi belirtilmemiş; tıklanmadı).
- Filtreler: Tarih Aralığı (etiketli seçici, ×). Bu raporda hazır aralıklar daha geniş: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Bu ay, Geçen ay, Son 2 Yıl, Özel; üst not "en fazla 730 gün". Varsayılan: son 7 gün.
- Özet kartları: Toplam Adet, Toplam Ciro, Yoğun Saat (saat · adet biçiminde).
- Grafik kartı "Saatlik Dağılım (Günlük Ortalama)": görünüm düğmeleri Çubuk Grafik / Çizgi Grafik (adres parametresi chart_type=line). X ekseni: saat dilimleri 05:00'ten başlayıp ertesi gün 04:00'e kadar (iş günü mantığı). Sol Y ekseni "Satış Adetleri", sağ Y ekseni "Satış Tutarları" (₺). Seriler: "Adet (Ort.)" (çubuk/çizgi, mor) ve "Ciro (Ort.)" (kesikli çizgi, sarı). Lejant altta.
- Tablo "Saat Kırılımı": Saat, Adet (Ort.), Ciro (Ort.), Adet, Ciro, Pay (yüzde). 24 satır (05:00 → 04:00). Sıralama/drill-down yok.
- Karşılaştırma seçeneği yok.
- Veri kaynağı: POS satışları (saat damgası). Gün başlangıcı 05:00 kabul ediliyor gibi.

### Satış Grafikleri — /reports/sell-count-graphics
- Menü yolu: Raporlar › Satış Raporları › Satış Grafikleri
- Amaç: seçilen kategori ya da ürünlerin satış adedini zaman dilimine göre grafikte karşılaştırmak.
- Üst düğmeler: sayfa başında yok; grafik kartının sağ üstünde Çubuk/Çizgi görünüm düğmeleri ve indirme simgesi (biçim belirtilmemiş, tıklanmadı).
- Filtreler:
  - Tarih Aralığı | aralık seçici | Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Son 1 yıl, Bu ay, Geçen ay, Son 2 Yıl, Özel; not "en fazla 731 gün" | varsayılan son 7-8 gün (bugün hariç). Hazır seçim adrese göreli ifade olarak yazılıyor (ay başı/ay sonu gibi).
  - Kırılım | açılır liste | Ürün, Kategori | Kategori (adres parametresi dimension)
  - Gruplama | açılır liste | Saatlik, Günlük, Haftalık, Aylık | Günlük
  - Kategoriler (Kırılım=Kategori iken) | ağaç yapılı çoklu seçim (ana kategori + alt kategoriler, onay kutulu), arama kutusu, alt bağlantılar "Tümünü seç", "Temizle", "Tamam"; seçilenler çip, fazlası "+N daha" | varsayılan ilk ana kategori ve bir alt kategorisi seçili.
  - "Kategorileri ürünlere genişlet" | anahtar | kapalı (seçili kategorilerin ürünlerini ayrı seri olarak gösterir).
  - Ürünler (Kırılım=Ürün iken) | aranabilir çoklu seçim, "Seçiniz…" | boş (seçilmeden grafik boş).
- Özet kartları: yok; grafiğin altında her seri için renkli nokta + ad + toplam adet kutucukları (lejant-kart).
- Grafik "Satış Grafikleri": X ekseni seçilen gruplamaya göre zaman dilimi (gün/saat/hafta/ay), Y ekseni satış adedi; her kategori/ürün ayrı renkte seri; çubuk (yan yana gruplu) ya da çizgi.
- Tablo: yok.
- Boş durum: "Bu aralıkta veri yok".
- Veri kaynağı: POS satış kalemleri; kategori ağacı POS Menü kategorilerinden.

### Kategorilere Göre Satış — /reports/sell-counts-by-category
- Menü yolu: Raporlar › Satış Raporları › Kategorilere Göre Satış
- Amaç: kategori bazında satış adedi ve ciro; tek aralık, iki aralık karşılaştırma ya da seçilmiş günler görünümü.
- Üst düğmeler: yok (Excel düğmesi bu raporda görülmedi).
- Sekmeler (mod, adres parametresi mode): "Aralık" (varsayılan), "Karşılaştır" (compare), "Günler" (days).
- Ortak filtre: "Arşivli kategorileri göster" anahtarı (sağda, varsayılan kapalı).
- Aralık modu:
  - Tarih Aralığı (etiketli seçici, ×), varsayılan son 7 gün.
  - Özet kartları: Kategori (sayı), Toplam (Adet · Ciro), Kategori Ortalaması (adet ve ciro).
  - Tablo "Kategori Kırılımı": Kategori (bağlantı), Toplam (Adet · Ciro) — hücrede adet üstte ciro altta, Pay (%).
  - Satır tıklama: kategori adı bağlantısı → Satış Adetleri raporuna gider; aynı tarih aralığı, Kırılım=Kategori ve "Kategori: 1" çipiyle o kategoriye süzülmüş olarak.
- Karşılaştır modu:
  - "Aralık A" ve "Aralık B (karşılaştırma)" iki ayrı aralık seçici. B varsayılanı A'dan hemen önceki eşit uzunlukta dönem. Başlık altı "A ↔ B" aralıklarını yazar.
  - Özet kartları: Kategori, A: Toplam (Adet · Ciro), B: Toplam (Adet · Ciro), Δ (Adet · Ciro) (yukarı/aşağı ok, yeşil/kırmızı; B sıfırsa "∞").
  - Tablo: Kategori, A (Adet · Ciro), B (Adet · Ciro), Δ Adet, Δ Ciro.
- Günler modu:
  - Alt başlık: kategori bazında satış adetleri ve ciro açıklaması.
  - "Seçili Günler": "Tarih ekle" düğmesi tek aylık takvim açar (ay okları, altta "Bugün" ve "Temizle"; gelecek günler pasif). Seçilen her gün çip olarak eklenir (× ile çıkarılır), "Tümünü Temizle" bağlantısı; sağda sayaç "En fazla 10 gün (n/10)". Ardışık olmayan günler seçilebilir.
  - Boş durum: "Henüz tarih seçilmedi".
  - Özet kartları: Kategori, Gün, Toplam (Adet · Ciro).
  - Tablo (pivot): Kategori, her seçili gün için bir sütun, Toplam (Adet · Ciro); en altta "Toplam (Adet · Ciro)" satırı. Satışsız hücre "—".
- Veri kaynağı: POS satış kalemleri, kategori ağacı.

### Kuver Raporları — /reports/couvert-summary
- Menü yolu: Raporlar › Satış Raporları › Kuver Raporları
- Amaç: kuver (kişi sayısı) ve kişi başına ürün/fiyat ortalamalarını döneme göre göstermek.
- Üst düğmeler: yok; grafik kartında Çubuk/Çizgi düğmeleri ve indirme simgesi (tıklanmadı).
- Filtreler:
  - Tarih Aralığı | aralık seçici | 731 günlük geniş hazır liste (Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Son 1 yıl, Bu ay, Geçen ay, Son 2 Yıl, Özel) | son 8 gün
  - Periyot | açılır liste | Günlük, Haftalık, Aylık, Yıllık | Günlük
- Grafik "Kuver Dağılımı": X ekseni periyot dilimi (gün/hafta/ay/yıl); sol Y ekseni adet, sağ Y ekseni ₺. Seriler: Kuver (mor çubuk), Ürün (yeşil çubuk, satılan ürün adedi), Kuver Ortalaması (turuncu nokta/çizgi, kuver başına ürün), Fiyat Ortalaması (sarı nokta/çizgi, kuver başına tutar, sağ eksen).
- Grafik altı özet kartları (lejant-kart): Kuver, Ürün, Kuver Ortalaması, Fiyat Ortalaması.
- Tablo: yok. Drill-down yok.
- Boş durum: ortak "veri yok" bileşeni (beklenen).
- Veri kaynağı: POS adisyonlarındaki kişi (kuver) sayısı ve kalemleri.

### Kanal Raporu — /reports/channel-breakdown
- Menü yolu: Raporlar › Satış Raporları › Kanal Raporu
- Amaç: satışları kanallara (salon/paket/online platform vb.) göre kırmak (adından çıkarım; içerik veri olmadığı için görülemedi).
- Üst düğmeler: görülmedi.
- Filtreler: Tarih aralığı (etiketli seçici, ×); hazır aralıklar: Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 6 ay, Özel; not "en fazla 366 gün". Varsayılan son 7 gün. Başlık altında "Dönem: …" (diğerlerinde "Aralık:").
- Boş durum: çubuk grafik simgesi + "Bu aralıkta satış yok." Son 6 ayda bile boş kaldı; oysa aynı dönemde POS satışı var → rapor kapanmış adisyonları değil başka bir kaynağı (muhtemelen online/paket siparişleri ya da kanalı tanımlı satışları) okuyor olabilir.
- Görülemeyen: özet kartları, grafik ve tablo yapısı (veri yok).

### Masa Raporları — /reports/table-summary
- Menü yolu: Raporlar › Satış Raporları › Masa Raporları
- Amaç: masa (ve take away) bazında fiş sayısı, ürün adedi ve ciro; bölüme (salon bölümü) göre gruplu.
- Üst düğmeler: yok (Excel görülmedi).
- Filtreler:
  - Tarih Aralığı | aralık seçici | Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 2 Yıl, Özel; not "en fazla 730 gün" | son 4 gün (gözlenen)
  - Masa Adı | metin ("Masa adına göre filtrele") | boş
- Sekmeler (adres parametresi tab): "Masa (n)" ve "Take Away (n)" — parantezde kayıt sayısı.
- Özet kartları: Masa, Fiş, Ürün, Ciro.
- Tablo üstü bağlantılar: "Tümünü aç", "Tümünü kapat" (bölüm gruplarını açar/kapatır).
- Tablo: gruplu; grup başlığı satırı = bölüm adı (büyük harf) + (masa sayısı) + bölüm cirosu, açılıp kapanabilir. Sütunlar: Masa (sıralanabilir ↕), Son Sipariş (sıralanabilir, tarih-saat), Fiş, Ürün, Bugün (sıralanabilir, bugünkü ciro), Ciro (sıralanabilir), İşlemler (göz simgesi).
- Satır işlemi: göz simgesi → menü dışı masa geçmişi sayfası (aşağıda).
- Take Away boş durum: "Bu aralıkta masa satışı yok".
- Veri kaynağı: POS adisyonları + salon bölümleri/masalar (venue/sections).

#### (Menü dışı) Masa geçmişi — /reports/table-summary/<masa-kimliği>
- Ulaşım: Masa Raporları satırındaki göz simgesi.
- Kırıntı: Raporlar > Masa Raporları > <masa adı>. Başlık "<bölüm - masa> — Geçmiş".
- Filtre: Tarih Aralığı (varsayılan son ~30 gün).
- Özet kartları: Bugün, Toplam.
- Tablo "Fişler" (alt yazı: kaç kayıttan kaçının gösterildiği): Tarih (gün adıyla, yanında durum rozeti ör. "Açık"), Kapanış Saati, Ürün, Tutar, göz simgesi.
- Göz simgesi → Muhasebe Kayıtları › Adisyonlar detay sayfası (/accounting/receipts/<kimlik>), yani adisyon modülüne geçiş. O sayfada "Ödeme Ekle" ve "Adisyonu Kapat" düğmeleri var (dokunulmadı; muhasebe ajanının kapsamı).
- Not: masa raporu açık (kapanmamış) adisyonu da sayıyor; açık adisyon tutarı rapordaki ciroyla birebir aynı değil (indirim sonrası/öncesi farkı olabilir).

### Seçim Grubu Satış Raporları — /reports/product-variant-item-sales
- Menü yolu: Raporlar › Ürün Raporları › Seçim Grubu Satış Raporları
- Amaç: ürünlerdeki seçim gruplarından (ör. boy, sos seçimi) hangi seçeneğin kaç kez satıldığını göstermek.
- Üst düğmeler: görülmedi (veri yokken Excel düğmesi yok).
- Sekmeler: Tümü (varsayılan), Opsiyonel, Zorunlu — seçim grubunun zorunlu/isteğe bağlı türüne göre süzer.
- Filtreler:
  - Tarih Aralığı | aralık seçici | Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 2 Yıl, Özel; not "en fazla 730 gün" | bu ay
  - Seçim Grubu | aranabilir çoklu seçim ("Seçenekleri ara…", "Tümünü Seç" onay kutusu, "Kapat" düğmesi) | "Tüm Seçim Grupları" (hesapta tanımlı grup yok, liste boş)
  - Ad | metin ("Ürün adına göre filtrele")
  - Arşivi Göster | anahtar (sağda) | kapalı
- Boş durum: "Bu aralıkta satış yok".
- Görülemeyen: özet kartları ve tablo sütunları (veri yok; hesapta seçim grubu tanımlı değil).
- Veri kaynağı: POS satış kalemlerine bağlı seçim grubu seçimleri; tanımlar POS Menü › seçim grupları.

### Ürün Opsiyonu Raporları — /reports/product-item-sales
- Menü yolu: Raporlar › Ürün Raporları › Ürün Opsiyonu Raporları
- Amaç: ürünlere eklenen opsiyon öğelerinin (ekstra malzeme vb.) satış adet/tutarları.
- Üst düğmeler: görülmedi.
- Filtreler: Tarih Aralığı (Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 2 Yıl, Özel; en fazla 730 gün; varsayılan bu ay) | Ad (metin, "Opsiyon adına göre filtrele").
- Sekme yok, Arşivi Göster yok.
- Boş durum: "Bu aralıkta satış yok". Görülemeyen: tablo sütunları ve özet kartları (veri yok).
- Veri kaynağı: satış kalemlerine bağlı opsiyon öğeleri (POS Menü › opsiyonlar).

### Menü Bileşeni Satış Raporları — /reports/bundle-item-sales
- Menü yolu: Raporlar › Ürün Raporları › Menü Bileşeni Satış Raporları
- Amaç: menü (paket/bundle) ürünlerinin içindeki bileşenlerin kaç kez satıldığı.
- Üst düğmeler: görülmedi.
- Filtreler: Tarih Aralığı (aynı 730 günlük set, varsayılan bu ay) | Ad (metin, "Ürün adına göre filtrele") | Arşivi Göster (anahtar, kapalı).
- Boş durum: "Bu aralıkta satış yok". Görülemeyen: tablo yapısı (hesapta menü ürünü satışı yok).
- Veri kaynağı: menü (bundle) ürünlerinin satış kalemleri.

### Opsiyon Raporları — /reports/product-variant-sales
- Menü yolu: Raporlar › Ürün Raporları › Opsiyon Raporları
- Amaç: alt başlığa göre "opsiyonların ürün ve öğe sayıları" — her opsiyon grubunun kaç üründe kullanıldığı ve kaç öğesi olduğu (satış değil, tanım envanteri). Tarih filtresi yok.
- Sekmeler: Tümü, Zorunlu, Opsiyonel.
- Filtreler: arama kutusu ("Opsiyon adına göre filtrele"), Arşivi Göster anahtarı.
- Boş durum: "Kayıt bulunamadı" (hesapta opsiyon grubu yok).
- Görülemeyen: tablo sütunları, satır tıklama hedefi.
- Veri kaynağı: POS Menü opsiyon/seçim grubu tanımları.

### Silinen Ürün Raporları — /reports/removed-products
- Menü yolu: Raporlar › Ürün Raporları › Silinen Ürün Raporları
- Amaç: adisyonlardan silinen (kaldırılan/iptal edilen) ürün kalemlerini listelemek.
- Üst düğmeler: görülmedi.
- Filtreler: yalnızca Tarih Aralığı; hazır aralıklar Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Özel; not "en fazla 90 gün". Varsayılan son 8 gün.
- Boş durum: "Bu aralıkta silinen ürün yok" (son 3 ayda da boş).
- Görülemeyen: tablo sütunları (beklenen: ürün, adet, silen personel, neden, zaman — doğrulanamadı).
- Veri kaynağı: adisyon kalemi silme/kaldırma kayıtları (adisyon detayında kalemlerin 14 gün içinde kaldırılıp geri alınabildiği notu var).

### Fiyat Değişiklikleri Raporu — /reports/price-changes
- Menü yolu: Raporlar › Ürün Raporları › Fiyat Değişiklikleri Raporu
- Amaç: seçilen aralıkta ürün fiyatlarında yapılan değişiklikleri listelemek.
- Üst düğmeler: başlık yanında "Rehber · 1 dk" rozeti (etkileşimli kullanım rehberi "Fiyat değişikliklerini incele"; açılmadı).
- Filtreler: Tarih Aralığı; hazır aralıklar Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 6 ay, Özel; not "en fazla 365 gün". Varsayılan bu ay.
- Boş durum: "Bu aralıkta fiyat değişikliği yok" (bu ay ve bugün boş).
- Gözlem: "Bugün" hazır seçimi gece yarısından sonra hâlâ bir önceki takvim gününü veriyor → iş günü kesim saati (gözlenen 05:00) tüm raporlarda geçerli.
- Görülemeyen: tablo sütunları (beklenen: ürün, eski fiyat, yeni fiyat, değiştiren, tarih — doğrulanamadı).
- Veri kaynağı: ürün fiyat geçmişi (POS Menü ürün düzenlemeleri).

### Personel Ürün Satış Sayıları — /reports/staff-product-sales
- Menü yolu: Raporlar › Ürün Raporları › Personel Ürün Satış Sayıları
- Amaç: hangi personelin seçilen ürünlerden kaçar adet sattığını gösteren personel × ürün matrisi.
- Üst düğmeler: görülmedi.
- Filtreler:
  - Tarih Aralığı | aralık seçici | Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 2 Yıl, Özel; en fazla 730 gün | bu ay
  - Ürünler | aranabilir çoklu seçim ("Seçiniz…", yazdıkça sunucudan yükler, onay kutulu satırlar) | boş. Seçimler adrese ürün kimlikleri olarak yazılır.
- Tablo: ilk sütun Personel; her seçili ürün için bir sütun (hücrede adet ve parantez içinde personelin toplam satışı içindeki yüzdesi); son sütun Toplam Satış (personelin aralıktaki toplam satış adedi). Ürün seçilmezken yalnız Personel ve Toplam Satış görünür. Sıralama/drill-down görülmedi.
- Veri kaynağı: POS satış kalemlerinin "personel" alanı.

### Personel Kategori Satış Sayıları — /reports/staff-category-sales
- Menü yolu: Raporlar › Ürün Raporları › Personel Kategori Satış Sayıları
- Amaç: personel × kategori satış adedi matrisi.
- Üst düğmeler: görülmedi.
- Filtreler:
  - Tarih Aralığı | aralık seçici (730 günlük set, Satış Grafikleri'ndekinden kısa liste: Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 2 Yıl, Özel) | bu ay
  - Kategoriler | ağaç yapılı çoklu seçim (ana/alt kategori, arama, "Tümünü seç", "Temizle", "Tamam"; seçimler çip + "+N daha") | boş
  - "Menü (bundle) satışlarını dahil et" | anahtar | kapalı
- Tablo: Personel; seçili her kategori (ana ve alt kategoriler ayrı ayrı) için bir sütun — hücrede adet ve parantez içinde yüzde; "Seçili Toplam" (seçili kategorilerdeki toplam ve yüzdesi); "Toplam Satış". Kategori seçilmezken yalnız Personel ve Toplam Satış.
- Veri kaynağı: POS satış kalemleri (personel alanı) + kategori ağacı.

### Gelir & Gider Grafiği — /reports/income-chart
- Menü yolu: Raporlar › Finans Raporları › Gelir & Gider Grafiği
- Amaç: dönem bazında gelir ve gider karşılaştırma grafiği.
- Filtreler:
  - Tarih Aralığı | aralık seçici | Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 6 ay, Son 1 yıl, Son 2 Yıl, Özel; en fazla 731 gün | son 15 gün. Hazır seçimde düğme metni hazır adını gösterir (ör. "Son 2 Yıl").
  - Grafik Türü | açılır liste | Günlük, Haftalık, Aylık, Yıllık | Günlük (adres parametresi period). Uzun aralık seçilince otomatik Aylık'a geçti.
- Boş durum: "Bu aralıkta veri yok" (son 2 yılda da boş; hesapta ödemesi alınmış satış ve gider kaydı yok).
- Görülemeyen: grafik serileri, eksenler, özet kartları, tablo (veri yok). Beklenen seriler gelir/gider; doğrulanamadı.
- Veri kaynağı: tahsilatlar (ödemeler) ve gider kayıtları (Muhasebe Kayıtları) olmalı; açık adisyonlar sayılmıyor.

### Ödeme Tipi Grafiği — /reports/payment-type-chart
- Menü yolu: Raporlar › Finans Raporları › Ödeme Tipi Grafiği
- Amaç: tahsilatların ödeme yöntemine göre zaman içindeki dağılımı.
- Üst düğmeler: "Excele Aktar" (Excel; tıklanmadı) — veri yokken de görünür.
- Filtreler:
  - Tarih Aralığı | aralık seçici | geniş set (Gelir & Gider ile aynı) | son 15 gün
  - Grafik Türü | açılır liste | Günlük, Haftalık, Aylık, Yıllık | Günlük
  - Ödeme Yöntemleri | aranabilir çoklu seçim ("Tümünü Seç" + hesaptaki ödeme yöntemleri, gözlenen: Nakit, Kredi Kartı; altta "Kapat") | "Tüm ödeme yöntemleri"
  - Entegrasyonlar | aranabilir çoklu seçim ("Tümünü Seç", hesapta entegrasyon yok; "Kapat") | "Tüm entegrasyonlar"
- Boş durum: "Bu aralıkta veri yok".
- Görülemeyen: grafik türü/serileri, özet kartları (veri yok; hesapta ödeme alınmış satış yok).
- Veri kaynağı: adisyon ödemeleri (Muhasebe › Ödemeler) ve online platform tahsilatları; ödeme yöntemleri POS Ayarları'ndan.

### Ödeme Yöntemi Karşılaştırma — /reports/payment-method-comparison
- Menü yolu: Raporlar › Finans Raporları › Ödeme Yöntemi Karşılaştırma
- Amaç: alt başlığa göre seçilen bir gün ile bugünün cirosunu ödeme yöntemi ve paket servis platformu bazında karşılaştırmak.
- Üst düğmeler: "Excele Aktar" (Excel; tıklanmadı).
- Filtreler:
  - Seçilen gün | tek gün seçici (tek aylık takvim, ay okları, altta "Bugün" ve "Temizle"; gelecek günler pasif; × ile temizlenir) | bir hafta önceki aynı gün (gözlenen).
  - Karşılaştırılan gün | tek gün seçici (aynı bileşen) | "Bugün".
  - Aynı saate kadar | anahtar | açık. Açıkken altında "Saat aralığı: 05:00 – <şimdiki saat>" yazar (her iki gün de iş günü başından şu anki saate kadar karşılaştırılır); kapalıyken "Tam iş günü".
- Boş durum: "Seçilen iki günde ciro kaydı yok".
- Görülemeyen: tablo/kart yapısı (beklenen: ödeme yöntemi ve platform satırları, iki gün sütunu, fark; doğrulanamadı).
- Veri kaynağı: ödemeler (yöntem) + online platform siparişleri; iş günü başlangıcı 05:00.

### Kasa Kapanış Giderleri — /reports/register-expense-summary
- Menü yolu: Raporlar › Finans Raporları › Kasa Kapanış Giderleri
- Amaç: kasa kapanışlarında (gün sonu) girilen giderlerin özeti.
- Üst düğmeler: "Excele Aktar" (Excel; tıklanmadı).
- Filtreler: Tarih Aralığı; Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 6 ay, Özel; en fazla 365 gün; varsayılan bu ay.
- Boş durum: "Bu aralıkta gider kaydı yok".
- Görülemeyen: tablo/özet yapısı (veri yok; beklenen: gider kalemi/kategori, tutar, kasa kapanışı, personel — doğrulanamadı).
- Veri kaynağı: POS kasa kapanış (gün sonu) kayıtlarındaki gider satırları.

### İndirim Raporları — /reports/discount-summary
- Menü yolu: Raporlar › Finans Raporları › İndirim Raporları
- Amaç: seçili aralıkta uygulanan indirimlerin indirim sebebine göre dağılımı (yüklenirken alt başlık bunu açıklıyor).
- Üst düğmeler: görülmedi (Excel yok).
- Filtreler: Tarih Aralığı; Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 6 ay, Özel; en fazla 365 gün; varsayılan bu ay.
- Yükleme durumu: iskelet (gri kutu) kartlar ve satırlar.
- Özet kartları: Toplam İndirim, Sebep Sayısı, Uygulama Sayısı.
- Tablo "Sebebe Göre Dağılım" (alt yazı: sebepler toplam tutara göre sıralanır): İndirim Sebebi (bağlantı), İndirim Tutarı, Uygulama, Oran (%); en altta "Toplam" satırı. Sebep tanımsızsa "Manuel İndirim" olarak gruplanır.
- Satır tıklama: sebep bağlantısı → Muhasebe Kayıtları › Satılan Ürünler (/accounting/receipt-items) sayfasına, aynı tarih aralığı ve şu filtre çipleriyle gider: Ürün Durumu: Onaylandı, Silindi: Hayır, Atık: Hayır, İndirim Yapıldı: Evet, İndirim sebebi: <sebep>.
- Gözlem: adisyon düzeyinde (açık adisyona) uygulanan indirim raporda görünüyor ama drill-down'daki kalem listesinde "eşleşen kalem bulunamadı" çıkıyor (kalem düzeyi/onaylı kalem süzgeci yüzünden tutarsızlık).
- Veri kaynağı: adisyon ve kalem indirimleri; indirim sebepleri tanımı (İndirimler modülü).

### İkram ve Personel (İkram ve Personel Tüketimi) — /reports/complimentary-items
- Menü yolu: Raporlar › Finans Raporları › İkram ve Personel (sayfa başlığı "İkram ve Personel Tüketimi").
- Amaç: ücretsiz verilen ürünleri (müşteriye ikram) ve personel tüketimini ayrı sekmelerde listelemek.
- Sekmeler: "İkram" (varsayılan) ve "Personel" (adres parametresi kind=staff).
- Filtreler (her iki sekmede): Tarih Aralığı; Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 6 ay, Özel; en fazla 365 gün; varsayılan bu ay.
- Boş durum (iki sekmede de): "Bu aralıkta ücretsiz verilen ürün yok".
- Görülemeyen: tablo/özet yapısı (veri yok).
- Veri kaynağı: ikram olarak işaretlenen satış kalemleri ve personel satışları (Satış Adetleri'ndeki "İkram Adedi" ve "Çalışan satışlarını hariç tut" ile aynı işaretler).

### Personel Satış Raporu — /reports/staff-sales-summary
- Menü yolu: Raporlar › Çalışan Raporları › Personel Satış Raporu
- Amaç: personel başına adisyon, satış adedi, ciro, ortalama adisyon, ikram ve zayi özeti.
- Üst düğmeler: başlık yanında "Rehber · 1 dk" (kullanım rehberi "Çalışan raporlarını oku"; açılmadı). Excel görülmedi.
- Başlık altı: "<başlangıç> - <bitiş> aralığı" biçiminde.
- Filtreler: Tarih aralığı; hazır aralıklar Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Özel; varsayılan son 31 gün (bir ay önceki aynı gün → dün).
- Özet kartları: Toplam Ciro, Adisyon, Personel.
- Tablo "Personeller": Personel, Adisyon, Satış adedi, Ciro, Ortalama adisyon, İkram, Zayi; en altta "Toplam" satırı. Sütun başlıkları tıklanınca sıralanıyor (ok simgesi çıkıyor). Satıra tıklamak bir şey açmıyor.
- Veri kaynağı: POS adisyonları (açan/satan personel), ikram ve zayi (atık) işaretli kalemler.

### Puan ile Satışlar — /reports/point-sales
- Menü yolu: Raporlar › Çalışan Raporları › Puan ile Satışlar
- Amaç: sadakat puanı ile alınan (puanla ödenen) ürünleri listelemek.
- Üst düğmeler: "Rehber · 1 dk" (açılmadı). Excel görülmedi.
- Başlık altı: "<başlangıç> - <bitiş> aralığı".
- Filtreler: Tarih aralığı; hazır aralıklar Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Özel; varsayılan bu ay (ayın 1'i → ay sonu, gelecek günler dahil).
- Boş durum: "Bu aralıkta puanla alınan ürün yok."
- Görülemeyen: tablo yapısı (veri yok).
- Veri kaynağı: Kardo Loyalty puan harcamaları ile ödenen satış kalemleri.

## Tarih seçici hazır aralık setleri (özet)
- Set A (en fazla 92 gün): Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Bu ay, Geçen ay, Özel — Satış Adetleri.
- Set B (en fazla 7 gün): Bugün, Dün, Son 7 gün, Özel — Günlük Satışlar.
- Set C (730/731 gün, geniş): Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, (Son 1 yıl), Bu ay, Geçen ay, Son 2 Yıl, Özel — Saatlik, Satış Grafikleri, Kuver.
- Set D (730/731 gün, kısa liste): Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, (Son 6 ay, Son 1 yıl), Son 2 Yıl, Özel — Masa, Seçim Grubu, Ürün Opsiyonu, Menü Bileşeni, Personel Ürün/Kategori, Gelir & Gider, Ödeme Tipi.
- Set E (365/366 gün): Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Son 6 ay, Özel — Kanal, Fiyat Değişiklikleri, Kasa Kapanış Giderleri, İndirim, İkram ve Personel.
- Set F (90 gün): Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Özel — Silinen Ürün.
- Set G (sınır notu görülmedi): Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Son 3 ay, Özel — Personel Satış, Puan ile Satışlar.
- Tek gün seçici: Ödeme Yöntemi Karşılaştırma; çoklu gün (en fazla 10) seçici: Kategorilere Göre Satış › Günler.

## Menü dışı sayfalar
- /reports/table-summary/<masa-kimliği> — Masa geçmişi (Masa Raporları satırındaki göz simgesinden). Ayrıntısı yukarıda.
- Rapordan başka modüllere geçişler (bu modülün sayfası değil, hedefler başka ajanların kapsamında):
  - Kategorilere Göre Satış › kategori bağlantısı → /reports/sell-counts (filtreli).
  - Masa geçmişi › fiş göz simgesi → /accounting/receipts/<kimlik> (Adisyon detayı).
  - İndirim Raporları › sebep bağlantısı → /accounting/receipt-items (Satılan Ürünler, filtreli).

## Görülemeyenler
- Veri olmadığı için tablo/grafik yapısı görülemeyen raporlar: Kanal Raporu, Seçim Grubu Satış, Ürün Opsiyonu, Menü Bileşeni Satış, Opsiyon Raporları, Silinen Ürün, Fiyat Değişiklikleri, Gelir & Gider Grafiği, Ödeme Tipi Grafiği, Ödeme Yöntemi Karşılaştırma, Kasa Kapanış Giderleri, İkram ve Personel (iki sekme), Puan ile Satışlar, Satış Adetleri › Paket Satışları tablosu.
- Excel dışa aktarma dosyalarının içeriği (kural gereği tıklanmadı). Grafik kartlarındaki indirme simgesinin biçimi (PNG/CSV?) belirsiz.
- "Rehber · 1 dk" etkileşimli rehberlerin içeriği (açılmadı; onboarding).
- Takvimdeki gün tıklama ile özel aralık seçip "Uygula" akışı ayrıca denenmedi (hazır aralıklar denendi).

## Sorulacak
- Veri dolu görünüm için test verisi: ödeme alınmış ve kapanmış bir adisyon, kasa kapanışında gider, ikram/personel kalemi, silinen kalem, fiyat değişikliği, puanla satış, paket platform siparişi gerekli; bunlar gerçek satış/ödeme/iptal sayıldığı için açılmadı. Onur test satışı yapılmasına izin verir mi?
- Kanal Raporu son 6 ayda bile boş; aynı dönemde POS satışı var. Kanal raporunun hangi kaynağı okuduğu (yalnız kapanmış adisyon mu, yalnız online kanal mı) doğrulanmalı.
- İndirim Raporu açık adisyondaki indirimi sayıyor ama drill-down kalem listesi boş dönüyor — ürün ekibi için kasıtlı mı, hata mı?
- Grafik indirme simgesinin çıktısı (görsel mi veri mi) — tıklanmadan belirlenemedi.

