# 11 · Satış ekranı iç ekranları (PIN sonrası, salt okunur)

Tarih: 2026-12-13. Personel PIN'i işletme sahibi tarafından girildi; inceleme yeni sekmede yapıldı. Hiçbir masa, ürün, adisyon ya da kaydet/onayla düğmesine dokunulmadı. Her ekran açılırken ağ trafiği izlendi: Kardo API'sine giden istekler yalnız **GET** idi (tek POST, Google Analytics sayfa görüntüleme sayacı). Ekran içi metinler kendi sözlerimizle özetlendi; kod, kişi adı, tutar yazılmadı.

## Kabuk
- Üst çubuk: logo, sayfa adı (ekmek kırıntısı), sağda oturum açan personelin adı ve **kilit** simgesi (PIN ekranına dönüş). Alt çubuk: işletme adı + cihaz adı (sol), sekmeler **Masalar · Görevler · QR Mesailer · Paket Servis · ⋮**, sağda bağlantı göstergesi (Wi-Fi simgesi).
- Mutfak ekranında alt sekmeler gizleniyor (tam ekran kullanım).
- Doğrudan URL ile açılan bazı yollar sunucuda 404 veriyor (ör. tükenen ürünler); uygulama içi gezinmeyle açılıyor. Tarayıcıda yenileme dayanıksız.

## Masalar (`/sections/:id`)
- Üstte bölüm sekmeleri (yatay, eşit genişlik), sağda **masa ara** ve **Self Servis**.
- Masa kartı: ad rozeti, **Toplam tutar** ve **Son sipariş** (geçen süre). Açık masada kartın altına **açılış süresi** ekleniyor. Boş masada "–".
- Sıralama düğmesi iki durum arasında dönüyor: **Varsayılan Sıralama ↔ Son Sipariş Saati**. Başka sıralama yok.
- Masa arama: tam ekran arama kutusu, "tüm bölümlerde masa adı" arar (bölümler arası).
- Görülen veri durumu: bir bölümde 19 saattir açık, **negatif toplamlı** bir adisyon duruyor. Kardo bunu masada ayrıca uyarmıyor (yalnız kasa kapanışında "açık masa" uyarısı var).
- **Self Servis** düğmesi işletmenin tanımlı "self servis masasını" açıyor (paket/self servis kipinde ana sayfa da bu masa olabiliyor). Masa açmak sayıldığı için açılmadı.

## Görevler (`/todos`)
- Başlık ve boş liste; görev yokken boş durum mesajı da yok (yalnız beyaz alan).

## QR Mesailer (`/shifts`)
- Tablo: Personel · Mesai · Giriş · Çıkış · Mola Süresi. Personel QR ile giriş/çıkış yapıyor, POS bunu listeliyor. Boş durum mesajı yok.

## Paket Servis (`/orders`)
- İki panelli düzen: solda durum filtreleri **Tümü · Bekleyen · Hazırlanıyor · Yolda · Tamamlanan** (her birinde sayaç), altında sipariş listesi; sağda "detay için soldan sipariş seçin" boş durumu. Sağ üstte **yenile** düğmesi (canlı güncelleme yanında elle yenileme).
- Bu hesapta sipariş yok; sipariş kartı ve detay paneli görülemedi.

## ⋮ menü (PIN sonrası)
Önceki Adisyonlar · Kasa Kapanışı · Giderler · Mutfak Ekranı · Ürün Satış Durumu · Raporlar · Panele Geri Dön · Terminal Ayarları. (PIN öncesi menüde yalnız cihaz düzeyindeki öğeler vardı; bkz. 10.)

### Önceki Adisyonlar (`/receipt_history`)
- Tablo: Adisyon No · Masa · Ürünler · Ürün Toplamı · Tutar · Ödeme Toplamı · Kapanma Zamanı · İşlemler. **Yenile** düğmesi, sayfalı. Liste boştu. "Ürün toplamı ↔ tutar ↔ ödeme toplamı" ayrı sütunlar: tutar hatalı adisyonları (bkz. 08) gözle yakalamaya yarıyor.

### Kasa Kapanışı (`/register_closings`)
- Sol: gider listesi (Açıklama · Tutar · Oluşturan · Zaman · İşlem) ve **Gider Ekle**.
- Sağ: **Açılış tutarı, Nakit, Kredi kartı, Mobil ödeme** alanları + ekranda sayı tuş takımı + **Kasa Kapanışı** düğmesi; üstte **Yazdır**.
- Altta kırmızı **Açık Masa Uyarısı**: açık masalar raporu etkileyebilir, masa adları listeleniyor. Kapanışı engellemiyor, yalnız uyarıyor.
- Kupür sayımı bu ekranda yok (panel ayarında vardı, 08); POS'ta yalnız yöntem toplamları giriliyor. Beklenen tutar gösterilmiyor → kör sayım gibi davranıyor ama fark ekranı da görülemedi (kapanış basılmadı).

### Giderler (`/expenses`)
- Aynı gider tablosu. **Gider Ekle** penceresi: Açıklama (zorunlu, "önce açıklama girin"), Tutar (TRY), ekran tuş takımı, **Geri / Ekle**. Kategori, ödeme yöntemi, fiş fotoğrafı yok. Pencere boş bırakılıp × ile kapatıldı.

### Ürün Satış Durumu (`/sold-out-products`)
- Sekmeler **Ürünler / Opsiyonlar**, arama, **Tükenenler (sayaç)** filtresi, kategori sekmeleri. Her ürün kartında "Satışta" anahtarı: tek dokunuşla tükendi işaretleme. Opsiyon düzeyinde de tükendi var (bu hesapta opsiyon yok). Anahtarlara dokunulmadı.
- Stok sayısı ya da "X adet kaldı" yok; yalnız ikili durum.

### Raporlar (`/reports`)
- Tarih-saat aralığı (varsayılan gün sınırı **05:00 → ertesi 05:00**), **Filtrele**, **Yazdır**.
- Kartlar: Toplam Ciro · Açık Masa Tutarı · Toplam Ürün Adedi · Toplam Ürün Tutarı · İkram Tutarı · İptal-İade Adedi · İptal-İade Tutarı · İndirim Tutarı · Ödeme Adedi · Ödeme Tutarı.
- İki tablo: kategori kırılımı (Oran · Kategori · Adet · Fiyat) ve ödeme tipi kırılımı (Oran · Ödeme Tipi · Adet · Fiyat).
- **X/Z ayrımı bu ekranda yok**; Z (gün sonu) ÖKC tarafında ya da ayrı akışta olmalı. Personel, saat, masa kırılımı yok.

### Mutfak Ekranı (`/kitchen-display`)
- Açılışta yalnız GET (tanımlı KDS listesi, seçili KDS, etkinlik akışı). Yeni cihaz kaydı oluşmadı.
- Üstte KDS seçici (işletmedeki KDS tanımları), **bildirim zili**, **gece kipi** düğmesi. Sekmeler **Aktif (sayaç) / Tamamlananlar**. Sağda **Bildirimler** paneli (kapatılabilir).
- Sipariş yoktu: "bekleyen sipariş yok" boş durumu. Sipariş kartı, süre renkleri, "hazır" etkileşimi görülemedi.

### Müşteri Ekranı (`/customer-display`)
- Uygulama içi gezinmeyle açıldı; yalnız GET (tanımlı müşteri ekranları). Tanım olmadığı için boş açık mavi ekran: "ekran tanımlı değil" mesajı bile yok.

### Cari (`/running_accounts`)
- Menüde yok; ödeme akışından açılıyor olmalı. Tablo: Ad Soyad · Telefon · Cari; **Geri** düğmesi; arama sorgusu destekli. Liste boştu.

## Görülemedi (kayıt oluşturmadan açılamıyor)
- Adisyon ekranı (`/pos/:masa/:adisyon`): ürün ızgarası, kalem satırları, not/opsiyon seçimi, indirim/ikram/iptal pencereleri, taşıma/birleştirme. Masaya dokunmak masayı kilitleyebilir ya da adisyon açabilir.
- Ödeme ekranı (`/payment/...`): bölme, bahşiş, cariye yazma, ÖKC'ye gönderme.
- Self Servis masası, sipariş kartı ve detay paneli (sipariş yok), KDS sipariş kartı (sipariş yok), kasa kapanışı sonrası fark/özet, Yazdır çıktıları.

## Zayıflıklar → bizim yapacağımız
1. **Boş durumlar sessiz** (Görevler, Mesailer, Müşteri Ekranı bembeyaz). → Her boş durumda ne olduğunu ve ilk adımı söyleyen mesaj.
2. **Uzun süre açık / negatif tutarlı adisyon masada işaretlenmiyor.** → Masa kartında anomali rozeti (ör. 12 saatten uzun açık, negatif ya da sıfır toplam).
3. **Kasa kapanışı uyarısı engellemiyor**; beklenen/sayılan fark görünmüyor. → Açık masa varken kapanışı onaya bağla; kapanışta yöntem başına beklenen-sayılan farkı göster (kör sayım sonrası).
4. **Gider kaydı çok yalın** (kategori, ödeme kaynağı, belge yok). → Kategori + kasadan mı/dışarıdan mı + fiş fotoğrafı.
5. **Raporlarda personel/saat/masa kırılımı ve X/Z yok.** → Vardiya raporu (X) ve gün sonu (Z) POS'ta, personel ve saat dilimi kırılımı.
6. **Tükendi yalnız ikili.** → Kalan adet sayacı, sıfıra inince otomatik tükendi, geri sayım bildirimi.
7. **Doğrudan URL ve yenileme bazı sayfalarda 404.** → Tüm istemci yolları sunucuda tek giriş noktasına düşsün.
8. **Sıralama iki seçenekle sınırlı.** → Duruma göre (dolu önce), tutara göre, süreye göre sıralama; filtre (yalnız açık masalar).
