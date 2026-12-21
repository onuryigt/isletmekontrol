# Kardo rapor ve gösterge paneli incelemesi

İnceleme: 2026-12-21, yalnız bakma. Hiçbir kayıt/silme/anahtar/dışa aktarma düğmesine basılmadı, dosya indirilmedi. Aşağıda yalnız yapı ve davranış var; ad, tutar, telefon yok. REA ortak haritası bu turda kullanılmadı.

## Ortak desenler (tüm rapor sayfalarında)

- **Menü yapısı:** Sol menüde "Raporlar" grubu, içinde dört açılır alt grup: Satış (8), Ürün (8), Finans (6), Çalışan (4) raporları. Ayrıca kök menüde ayrı "Ciro" bağlantısı (`/franchises/revenue-report`). `/reports` kökü 404 veriyor (rapor ana sayfası/katalog yok).
- **Başlık bloğu:** sayfa adı + "Rehber · N dk" düğmesi (adım adım tur; tıklanınca konu başlığı, kısa açıklama, "Başlat" / "Atla"; bitmemiş rehberde nokta rozeti) + altında seçili aralığın düz metni ("Aralık: gg/aa/yyyy - gg/aa/yyyy"). Bazı sayfalarda kısa açıklama satırı ("…ödeme yöntemi ve paket servis kaynağı kırılımı" gibi).
- **Tarih aralığı seçici (ortak bileşen):** solda kısayollar — Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Bu ay, Geçen ay, Özel; sağda yan yana iki aylık takvim (ay/yıl açılır seçicili), üstte "seçilen aralık · N gün" özeti, "En fazla 92 gün" sınırı, Temizle / Uygula. Alan içinde × ile sıfırlama.
- **Varsayılan aralıklar sayfaya göre değişiyor:** ayın başından bugüne, son 7 gün, son 8 gün, son 15 gün, son 30 gün, bu ayın tamamı (ileri tarih dahil).
- **URL durumu:** sekmeler, süzgeçler, açık bölümler URL parametresine yazılıyor (`?active_tab=delivery`, `?mode=days`, `?group_by=category&category_ids=…`, `?open=…`, anasayfada `?period=custom&from=&to=`). Paylaşılabilir/yenilemeye dayanıklı.
- **Özet kart şeridi:** tablonun üstünde 2–4 KPI kartı (büyük sayı + küçük büyük harfli etiket).
- **Grafik kartı başlığı:** sağ üstte "Çubuk Grafik / Çizgi Grafik" geçiş düğmeleri + indirme simgesi (grafik görseli indirme olduğu düşünülüyor; basılmadı).
- **Grafik altı lejant kartları:** her seri için renkli nokta + ad + toplam.
- **Boş durum:** grafik simgesi + tek cümle, bağlama özel ("Bu aralıkta satış yok", "Bu aralıkta fiyat değişikliği yok", "Bu aralıkta puanla alınan ürün yok.", "Henüz tarih seçilmedi", "Bu aralıkta delivery siparişi yok."). Yönlendirme düğmesi yok.
- **Yükleniyor:** iskelet (skeleton) kartlar ve iskelet tablo satırları; spinner değil.
- **Arşiv anahtarı:** opsiyon/menü bileşeni/seçim grubu ve kategori raporlarında "Arşivi Göster / Arşivli kategorileri göster" anahtarı (arşivlenmiş ögeleri rapora katar).
- **Ayrıntıya gitme:** satır sonunda göz simgesi ("Detayları göster") ya da mor bağlantı metni; çoğu, süzgeci önceden doldurulmuş başka rapora/sayfaya götürüyor.
- **Dışa aktarma:** "Excel'e Aktar / Excele Aktar" düğmesi (bazı sayfalarda iki ayrı: "Gün Bazlı" ve "Tek Sayfa"). Arka planda XLSX üretilip **Rapor Dosyaları** (`/reports/files`) sayfasında listeleniyor. PDF/CSV/yazdır görülmedi.
- **Genel:** üst çubukta ⌘K gezinme araması, dil seçici (TR), sağda Kardo Asistan (yapay zekâ) paneli — rapor sorularını doğal dilde sorma önerileri ("Bu ay en çok satan ürünler hangileri?" vb.).

---

## Satış Raporları

### Satış Adetleri — `/reports/sell-counts`
- **Sekmeler:** POS Satışları / Paket Satışları (`?active_tab=delivery`).
- **Süzgeçler:** ürün adı arama; tarih aralığı (ortak seçici); gruplama açılır listesi Ürün / Kategori; "Filtreler" açılır paneli: Personel (çoklu), Cihaz (çoklu), Kategoriler (çoklu), Min. Adet (sayı), anahtarlar: Çalışan satışlarını hariç tut, Paket satışlarını dahil et, Silinmiş ürünleri göster, Artan sıralama. Paket sekmesinde ek "Platform" süzgeci.
- **Etkin süzgeç çipleri:** "Kırılım: Kategori ×", "Kategori: 1 ×" + sağda "Tümünü temizle".
- **KPI kartları:** Toplam Tutar, KDV Hariç Toplam, Atık Toplam, İkram Toplam (paket sekmesinde Toplam Tutar, Toplam Adet).
- **Tablo sütunları:** Ürün, Adet, Menü İçinde (menü/bundle içinde satılan), Menü Ek Ücreti (bilgi simgeli), Toplam Adet, KDV %, Tutar, KDV Hariç Tutar, İkram Adedi, Atık Adedi. Varsayılan sıralama adet azalan.
- **Dışa aktarma:** Excel'e Aktar.
- **Boş durum:** "Bu aralıkta satış yok".
- Rehber: "Satış adetlerini incele" (~2 dk).

### Günlük Satışlar — `/reports/daily-sell-counts`
- **Süzgeçler:** Tarih Aralığı; Min. Adet.
- **Tablo:** satırlar ürün, sütunlar her gün (gün adıyla, ör. "20 Ara Paz") + Toplam; hücrede iki satır: "N Adet" ve altında tutar. Ürün × gün matrisi.
- **Dışa aktarma:** iki düğme — "Excel'e Aktar (Gün Bazlı)" ve "Excel'e Aktar (Tek Sayfa)".

### Saatlik Satış Sayıları / Ciro — `/reports/sell-count-by-hour`
- **Süzgeç:** Tarih Aralığı (varsayılan son 7 gün).
- **KPI:** Toplam Adet, Toplam Ciro, **Yoğun Saat** (saat · adet).
- **Grafik:** "Saatlik Dağılım (Günlük Ortalama)" — çift eksenli birleşik grafik: çubuk = adet (ort.), noktalı çizgi = ciro (ort.); sol eksen adet, sağ eksen tutar. Saat ekseni işletme gününe göre 05:00'te başlayıp ertesi 04:00'te bitiyor (gece yarısını bölmüyor). Çubuk/Çizgi geçişi + indirme simgesi.
- **Tablo "Saat Kırılımı":** Saat, Adet (Ort.), Ciro (Ort.), Adet, Ciro, Pay (%). 24 satır, boş saatler de gösteriliyor.

### Satış Grafikleri — `/reports/sell-count-graphics`
- **Süzgeçler:** Tarih Aralığı; Kırılım (Kategori / ürün vb.); Gruplama (Günlük / haftalık / aylık); Kategoriler çoklu seçim (çip olarak); anahtar "Kategorileri ürünlere genişlet" (kategori serilerini ürün serilerine açar). Seçimler URL'de (`category_ids`).
- **Grafik:** zaman serisi, seri başına renk, Çubuk/Çizgi geçişi, indirme simgesi; altında seri lejant kartları (ad + toplam).

### Kategorilere Göre Satış — `/reports/sell-counts-by-category`
- **Üç mod (sekme):** Aralık / **Karşılaştır** / **Günler** (`?mode=…`).
- **Aralık:** Tarih Aralığı; "Arşivli kategorileri göster" anahtarı; KPI: Kategori sayısı, Toplam (adet · ciro), Kategori ortalaması. Tablo "Kategori Kırılımı": Kategori (bağlantı), Toplam (adet · ciro, iki satır), Pay %.
- **Karşılaştır:** Aralık A ve Aralık B (karşılaştırma) iki ayrı tarih seçici; başlık altında "A aralığı ↔ B aralığı"; KPI: Kategori, A Toplam, B Toplam, Δ Toplam (adet ve ciro için yeşil/kırmızı ok + yüzde). Tablo: Kategori, A (adet·ciro), B (adet·ciro), Δ Adet %, Δ Ciro % — artış yeşil ↑, azalış kırmızı ↓, yalnız bir dönemde olan kategoriler "—" ve −%100.
- **Günler:** "Seçili Günler" — birbirine bitişik olmayan en fazla 10 gün tek tek eklenip karşılaştırılıyor ("En fazla 10 gün (0/10)"); boş durum "Henüz tarih seçilmedi".
- **Satır tıklama:** kategori adı → Satış Adetleri sayfasına `group_by=category` + kategori süzgeciyle, çiplerle birlikte götürüyor.

### Kuver Raporları — `/reports/couvert-summary`
- **Süzgeçler:** Tarih Aralığı; Periyot (Günlük …).
- **Grafik "Kuver Dağılımı":** birleşik grafik — çubuk: Kuver ve Ürün; çizgi (sağ eksen): Kuver Ortalaması ve Fiyat Ortalaması; Çubuk/Çizgi geçişi, indirme.
- **Lejant/KPI kartları:** Kuver, Ürün, Kuver Ortalaması (ürün/kuver), Fiyat Ortalaması (kişi başı).

### Kanal Raporu — `/reports/channel-breakdown`
- **Süzgeç:** Tarih aralığı. Başlıkta "Dönem: …".
- **Kanallar kartı:** Kanal (renkli nokta), Sipariş, Pay (sipariş sayısına göre — açıklama satırı var), Ciro + Toplam satırı. Kanallar: Masalı Satış, Self Servis, Paket Sipariş.
- **Delivery platformları kartı:** "Pazaryeri ₺ · Komisyonsuz ₺" ayrımı + platform listesi; boşsa "Bu aralıkta delivery siparişi yok."
- **Grafik "Günlük kanal cirosu":** yığılmış çubuk (kanal renkleri), indirme simgesi.

### Masa Raporları — `/reports/table-summary`
- **Süzgeçler:** Tarih Aralığı; Masa Adı arama. Sekmeler: Masa (N) / Take Away (N).
- **KPI:** Masa, Fiş, Ürün, Ciro.
- **Tablo:** bölümlere (salon) göre gruplu, katlanabilir başlık satırı (bölüm adı, masa sayısı, bölüm cirosu); "Tümünü aç / Tümünü kapat"; açık bölümler URL'de (`?open=`). Sütunlar: Masa, Son Sipariş (tarih saat), Fiş, Ürün, **Bugün** (bugünkü ciro), Ciro, İşlemler (göz). Sıralanabilir başlıklar (düğme).
- **Satır ayrıntısı:** `/reports/table-summary/<masa>` — "<Masa> — Geçmiş": kendi tarih aralığı, KPI Bugün / Toplam, "Fişler" tablosu (Tarih, Kapanış Saati, Ürün, Tutar, göz), açık fiş "Açık" rozetiyle vurgulu, "N kayıttan 1–N arası gösteriliyor" sayfalama bilgisi.

## Ürün Raporları

### Seçim Grubu Satış Raporları — `/reports/product-variant-item-sales`
- **Sekmeler:** Tümü / Opsiyonel / Zorunlu.
- **Süzgeçler:** Tarih Aralığı; Seçim Grubu (açılır, "Tüm Seçim Grupları"); Ad (ürün adına göre); Arşivi Göster anahtarı.
- **KPI:** Ürün, Satış Adedi, Satış Tutarı.
- **Tablo "Ürün Satışları":** Opsiyon (grup sorusu), Ad (seçenek), Satış Adedi, Satış Tutarı, göz (ayrıntı).

### Ürün Opsiyonu Raporları — `/reports/product-item-sales`
- **Süzgeçler:** Tarih Aralığı; Ad (opsiyon adı). Boş durum: "Bu aralıkta satış yok".

### Menü Bileşeni Satış Raporları — `/reports/bundle-item-sales`
- **Süzgeçler:** Tarih Aralığı; Ad; Arşivi Göster.
- **KPI:** Bileşen, Satış Adedi, Satış Tutarı.
- **Tablo "Menü Slotu Satışları":** Menü Slotu, Bileşen, Satış Adedi, Satış Tutarı, göz.

### Opsiyon Raporları — `/reports/product-variant-sales`
- Açıklama: opsiyonların ürün ve öğe sayıları (yapı raporu, tarihsiz).
- **Sekmeler:** Tümü / Zorunlu / Opsiyonel. Opsiyon adı arama; Arşivi Göster.
- **KPI:** Opsiyon, Ürün, Opsiyon Öğesi sayıları.
- **Tablo:** Opsiyon, Ürün Sayısı, Opsiyon Öğesi, göz.

### Silinen Ürün Raporları — `/reports/removed-products`
- **Süzgeç:** Tarih Aralığı.
- **KPI:** Genel Toplam, Personel (sayı), Gün (sayı).
- **"Personel × Gün Matrisi":** satır personel, sütun her gün + Toplam; alt Toplam satırı. Açıklama: tutara tıklayınca ilgili gün/personel için silinen fiş satırlarına gidilir (hücre düzeyinde ayrıntıya inme).

### Fiyat Değişiklikleri Raporu — `/reports/price-changes`
- **Süzgeç:** Tarih Aralığı. Boş durum: "Bu aralıkta fiyat değişikliği yok". (Doluyken sütunlar görülemedi.) Bu sayfada rehber süresi yazmıyor, yalnız oynat simgesi.

### Personel Ürün Satış Sayıları — `/reports/staff-product-sales`
- **Süzgeçler:** Tarih Aralığı; Ürünler (çoklu seçim).
- **Tablo:** Personel, Toplam Satış (personeli olmayan satışlar "—" satırında).

### Personel Kategori Satış Sayıları — `/reports/staff-category-sales`
- **Süzgeçler:** Tarih Aralığı; Kategoriler (çoklu); anahtar "Menü (bundle) satışlarını dahil et".
- **Tablo:** Personel, Toplam Satış.

## Finans Raporları

### Gelir & Gider Grafiği — `/reports/income-chart`
- **Süzgeçler:** Tarih Aralığı; Grafik Türü (Günlük / Haftalık / Aylık / Yıllık).
- **KPI:** Gelirler Toplamı (yeşil), Giderler Toplamı.
- **Grafik "Gelir Dağılımı":** gelir kaynağına göre yığılmış çubuk; Çubuk/Çizgi geçişi, indirme. Lejant: POS Tahsilatları, Cari Tahsilat, Paket Abonelik.

### Ödeme Tipi Grafiği — `/reports/payment-type-chart`
- Açıklama: seçili aralıkta ödeme yöntemi ve paket servis kaynağı kırılımı.
- **Süzgeçler:** Tarih Aralığı; Grafik Türü (Günlük/Haftalık/Aylık/Yıllık); Ödeme Yöntemleri (çoklu, klavyeyle gezilebilir); Entegrasyonlar (çoklu).
- **KPI:** Toplam Tutar, KDV Tutarı.
- **Grafik "Ödeme Tipi Dağılımı":** ödeme yöntemine göre yığılmış çubuk; lejant kartları yöntem başına toplam.
- **Dışa aktarma:** Excele Aktar. Yükleniyor: iskelet.

### Ödeme Yöntemi Karşılaştırma — `/reports/payment-method-comparison`
- Açıklama: seçilen gün ile bugünün cirosu, ödeme yöntemi ve paket servis platformu bazında.
- **Süzgeçler:** Seçilen gün; Karşılaştırılan gün (varsayılan "Bugün"); **"Aynı saate kadar" anahtarı** (bugünün şu anki saatine kadar adil kıyas; "Saat aralığı: 05:00 – şimdiki saat" bilgisi).
- **KPI:** Seçilen Gün Cirosu, Bugünkü Ciro, Değişim (Artış/Azalış etiketi + yüzde).
- **Tablo:** Ödeme yöntemi, Seçilen gün, Bugün, Fark (₺), Değişim % (Artış/Azalış rozetli) + Toplam.
- **Dışa aktarma:** Excele Aktar.

### Kasa Kapanış Giderleri — `/reports/register-expense-summary`
- **Süzgeç:** Tarih Aralığı.
- **KPI:** Toplam Gider, Açıklama Sayısı, Kayıt Sayısı.
- **Tablo "Açıklamaya Göre Dağılım"** (toplam tutara göre sıralı): Açıklama, Kayıt, Tutar + Toplam.
- **Dışa aktarma:** Excele Aktar.

### İndirim Raporları — `/reports/discount-summary`
- **Süzgeç:** Tarih Aralığı.
- **KPI:** Toplam İndirim, Sebep Sayısı, Uygulama Sayısı.
- **Tablo "Sebebe Göre Dağılım"** (tutara göre sıralı): İndirim Sebebi (bağlantı → ayrıntı), İndirim Tutarı, Uygulama, Oran % + Toplam. Manuel indirim ayrı satır.

### İkram ve Personel Tüketimi — `/reports/complimentary-items`
- **Sekmeler:** İkram / Personel.
- **Süzgeç:** Tarih Aralığı.
- **KPI:** Satış Değeri, Maliyet (bilinmiyorsa "Bilinmiyor"), Kalem.
- **Maliyet kapsama satırı:** "N/M kalemin maliyeti biliniyor" + açıklama: satış değeri = satılsaydı getireceği; maliyet reçeteden, reçetesizlerde bilinmez, tahmini maliyet bugünkü reçeteye göre.
- **Tablo "Ürüne Göre":** Ürün, Adet, Satış Değeri, Maliyet + Toplam.

## Çalışan Raporları

### Personel Satış Raporu — `/reports/staff-sales-summary`
- **Süzgeç:** Tarih aralığı (varsayılan son 30 gün). Rehber "Tamamlandı" durumu gösteriyor.
- **KPI:** Toplam Ciro, Adisyon, Personel.
- **Tablo "Personeller":** Personel, Adisyon, Satış adedi, Ciro, **Ortalama adisyon**, İkram, Zayi + Toplam.

### Puan ile Satışlar — `/reports/point-sales`
- **Süzgeç:** Tarih aralığı (varsayılan bu ayın tamamı). Boş durum: "Bu aralıkta puanla alınan ürün yok."

### Stok Tüketimi (`/reports/stock-usages`) ve Stok Tüketim Raporu (`/reports/stock-consumptions`)
- Menüde "Çalışan Raporları" altında duruyor; stok ekibinin alanı, incelenmedi.

## Menü dışı: Rapor Dosyaları — `/reports/files`
- Başlık sayıyla ("Rapor Dosyaları (N)"), açıklama: arka planda oluşturulan XLSX raporları, hazır olunca indir.
- Süzgeç: Rapor Türü (Tümü …). Tablo: Oluşturma (tarih-saat), Tür (Fiş Kalem Sayımı, Fiş Raporu, Ödeme Hareketleri …), Tarih Aralığı, Boyut, İşlemler (İndir — basılmadı).

## Anasayfa gösterge paneli — `/`
- Doğrudan `/` derin bağlantısı satış ekranına yönlendirebildiği için menüden "Anasayfa" ile açıldı; açıldı.
- **Başlık:** işletme adı + "Canlı · saat" yeşil rozet (canlı veri), rehber oynat düğmesi, "Genel bakış".
- **Dönem kısayolları (segment):** Bugün, Dün, Son 7 gün, Son 30 gün, Bu ay, Geçen ay, Diğer (Diğer seçilince altta tarih aralığı alanı açılıyor; URL `?period=custom&from=&to=`).
- **Kampanya/teklif bandı:** geri sayımlı ("N gün kaldı") ticari teklif kartı + düğme.
- **KPI kartları (4, simgeli):** Ciro · tüm kanallar; Adisyon sayısı; Adisyon ortalaması; Açık masa (yanında "açık tutar" rozeti ve yeşil canlı nokta). Önceki döneme göre karşılaştırma **görülmedi**.
- **Kanal dağılımı kartı:** iki renkli yatay oran çubuğu + kanal listesi (sipariş sayısı, pay %, tutar), "Raporu gör →" (Kanal Raporu'na).
- **Saatlik satış kartı:** 00–22 saat çubuk grafiği, "En yoğun saat hh–hh · tutar" özeti, toplam; "Raporu gör →".
- **En çok satan ürünler kartı:** ilk 5 ürün (adet + tutar), "Raporu gör →".
- **Ödeme dağılımı kartı:** oran çubuğu + yöntem listesi (% + tutar), "Raporu gör →".
- **Stok nabzı kartı:** "Ürünler nereye gitti: satış, fire, ikram, personel — ve azalan stok". Satırlar: Satış (kalem sayısı, tutar), Fire, İkram, Personel (her biri kısa açıklamalı; tutar satış fiyatıyla; maliyet bilinmiyorsa "Maliyet bilinmiyor (reçete yok)"), Toplam ürün maliyeti (yalnız maliyeti bilinenler). Açıklama notu; "Son 30 günde fire: tutar · kalem" bağlantısı; kritik seviye tanımlı değilse uyarı + "Kritik seviye tanımla →" yönlendirmesi; "Stoğu gör →".
- **Günlük Yapılacaklar:** görev listesi (N görevden M tamamlandı), gün seçici (Bugün…), "Görevler →".
- **Günlük Mesailer:** "Yeşil zamanında, turuncu geç/erken" renk açıklaması, gün seçici, "Vardiyalar →"; boşsa "Bu gün için onaylı vardiya yok".
- **İzinler:** bu haftanın onaylı izinleri ve bekleyen talepler, "İzin talepleri →".
- **Alt durum satırı:** "Şu an dikkat gerektiren bir şey yok" (uyarı özeti).
- Yükleniyor: iskelet KPI kartları; dönem değişince kartlar iskelete dönüp yenileniyor.

## Ciro — `/franchises/revenue-report` ("Şube Gelir Raporu")
- **Süzgeç:** Tarih Aralığı; yanında "Güncel · tarih saat" yeşil tazelik rozeti.
- **Tablo:** Şube (bağlantı), Net Gelir, Servis, İptal (kırmızı), Zayi (kırmızı), İkram (kırmızı), Kredi Kartı, Nakit + Toplam satırı. Çok şubeli zincir kıyası için.
- **Dışa aktarma:** Excele Aktar (birincil renkli düğme).
- Rehber: "Şubelerin cirosunu karşılaştır".

## Açılamayan / incelenmeyen sayfalar
- `/reports` kökü: 404 (böyle bir sayfa yok; tasarım gereği).
- `/reports/stock-usages`, `/reports/stock-consumptions`: stok ekibine ait, kapsam dışı.
- Fiyat Değişiklikleri, Ürün Opsiyonu, Puan ile Satışlar, Paket Satışları: veri olmadığı için yalnız boş durum görüldü, dolu tablo sütunları görülemedi.
- Mobil düzen: tarayıcı penceresi diğer ekiplerle paylaşıldığı için yeniden boyutlandırılmadı; mobil ipucu yalnız menünün daraltılabilir olması (Toggle Sidebar) ile sınırlı gözlendi.
- Dışa aktarma düğmeleri ve grafik indirme simgeleri kurallar gereği basılmadı; format seçenekleri yalnız düğme metinlerinden (Excel/XLSX) çıkarıldı.

---

## Öne çıkan özellikler

1. Dört alt gruba ayrılmış 26 raporluk menü (Satış/Ürün/Finans/Çalışan) + ayrı "Ciro" kısayolu.
2. Ortak tarih seçici: 9 kısayol (Bugün…Son 3 ay, Bu ay, Geçen ay, Özel), çift ay takvimi, "N gün" özeti, 92 gün sınırı, Temizle/Uygula.
3. Tüm süzgeç/sekme/açık-bölüm durumunun URL'de tutulması (paylaşılabilir bağlantı, geri tuşu çalışır).
4. Her raporda sayfaya özel adım adım "Rehber · N dk" turu ve tamamlanma durumu.
5. Kategori raporunda üç mod: Aralık, **iki aralık karşılaştırma (Δ adet/ciro %, yeşil/kırmızı oklar)**, **bitişik olmayan 10 güne kadar gün seçip karşılaştırma**.
6. Ödeme yöntemi karşılaştırmada **"Aynı saate kadar"** adil kıyas anahtarı (bugünü geçmiş günün aynı saatine kadar kıyaslar).
7. Saatlik rapor: işletme gününe göre 05:00→04:00 ekseni, günlük ortalama, çift eksenli çubuk+çizgi grafik, "Yoğun saat" KPI'ı, pay % sütunu.
8. Grafiklerde Çubuk/Çizgi geçişi ve grafik indirme simgesi; altında seri başına lejant-toplam kartları.
9. Satış Adetleri'nde zengin süzgeç paneli (personel, cihaz, kategori, min. adet, çalışan satışlarını hariç tut, silinmişleri göster, sıralama yönü) + etkin süzgeç çipleri ve "Tümünü temizle".
10. Satış Adetleri'nde KDV hariç tutar, menü içi adet, menü ek ücreti, ikram ve atık adedi sütunları; Ürün/Kategori gruplama.
11. Raporlar arası ayrıntıya inme: kategori → süzgeçli satış adetleri; silinen ürün matris hücresi → ilgili fiş satırları; indirim sebebi → ayrıntı; masa → fiş geçmişi.
12. Silinen ürünlerde **Personel × Gün matrisi** (suistimal tespiti için hızlı görünüm).
13. Masa raporu: salon bölümlerine göre katlanabilir gruplar, "Bugün" sütunu, masa başına fiş geçmişi sayfası, açık fiş rozeti.
14. Kanal raporu: kanal payı + delivery platformları için pazaryeri/komisyonsuz ayrımı + günlük yığılmış kanal cirosu.
15. Kuver raporu: kuver, ürün, kuver başı ürün ve kişi başı fiyat ortalamasıyla birleşik grafik.
16. İkram/personel tüketiminde satış değeri ile reçete maliyetinin ayrı gösterilmesi ve "N/M kalemin maliyeti biliniyor" kapsama göstergesi.
17. Gelir & Gider ve Ödeme Tipi grafiklerinde Günlük/Haftalık/Aylık/Yıllık gruplama; ödeme yöntemi ve entegrasyon çoklu süzgeçleri; KDV tutarı KPI'ı.
18. Personel satış raporunda ortalama adisyon, ikram ve zayi sütunları; personel × ürün/kategori satış sayıları (bundle dahil et anahtarıyla).
19. Opsiyon/seçim grubu/menü bileşeni satış raporları (Zorunlu/Opsiyonel sekmeleri, arşivi göster).
20. Fiyat değişiklikleri ve kasa kapanış giderleri (açıklamaya göre) raporları.
21. Günlük satışlarda ürün × gün matrisi ve iki farklı Excel çıktısı (gün bazlı sayfalar / tek sayfa).
22. Arka planda XLSX üretimi + "Rapor Dosyaları" listesi (tür süzgeci, boyut, aralık, indir).
23. Çok şubeli "Şube Gelir Raporu": net gelir, servis, iptal, zayi, ikram, kart/nakit kırılımı + "Güncel · saat" tazelik rozeti.
24. Anasayfa: canlı rozet, dönem segmenti, 4 KPI (açık masa + açık tutar dahil), her kartta "Raporu gör →", **Stok nabzı** (satış/fire/ikram/personel + maliyet + kritik seviye uyarısı), günlük görevler, mesailer (zamanında/geç renk), izinler ve "dikkat gerektiren bir şey yok" özeti.
25. İskelet (skeleton) yükleniyor durumları ve bağlama özel tek cümlelik boş durum metinleri; yanında yapay zekâ asistanından rapor soruları.

Not: Anasayfa KPI'larında önceki döneme göre yüzde değişim **yok**; karşılaştırma yalnız kategori ve ödeme yöntemi raporlarında var — bizim için açık bir üstünlük fırsatı.
