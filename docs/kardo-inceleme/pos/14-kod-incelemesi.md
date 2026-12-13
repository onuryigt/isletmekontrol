# 14 · Kaynak kodu incelemesi (satış ekranı)

Tarih: 2026-12-14, 00:00–00:30.

İzin:
- İşletme sahibi bu oturumda doğrudan yazdı: "yapabilirsin" (kodun okunması ve gerektiğinde alıntılanması).
- Kardo tarafının onayı işletme sahibinin beyanı; doğrulanmadı.
- Kardo'da kayıt yazma, giriş ve PIN sınırları değişmedi.

Kaynak:
- `kardoapp.com/pos_react` v1.94.0 ana paketinin herkese açık kaynak haritası indirildi: 1273 kaynak, 293'ü uygulama dosyası, yaklaşık 2,3 MB.
- Dosyalar yalnız Mac'te, yerel çalışma klasöründe duruyor; depoya konmadı.
- Okuma dört konuya bölündü. Ayrıntılı raporlar:
  - `kod/A-adisyon.md`: adisyon, kalem işlemleri, marş, kilit
  - `kod/B-odeme.md`: ödeme, bölme, kasa, ÖKC/TSM, sadakat
  - `kod/C-altyapi.md`: anlık bağlantı, yazdırma, cihaz köprüsü, onay, yetki, oturum, çevrimdışı, mutfak ekranı
  - `kod/D-paket-rapor.md`: paket siparişler, raporlar, tükenenler, vardiya, görevler, dil dosyaları
- Raporlara alınan her sabit ve ifade `kaynak-kaydi.md` dosyasında kaydedili. Kod bloğu alıntısı yok.
- Gizli değerler bilerek alınmadı: koda gömülü bağlantı anahtarı ve yorum satırlarındaki hata izleme anahtarları.

REA:
- `analyze_javascript_application` çıkarılan kaynak ağacında çekirdek 7 dosyayı çözümledi (soket, onay, adisyon dilimi, yönlendirici; 4 839 AST düğümü). Evidence: ev_9030a7b2…
- Davranış okuması ajanlarla dosya dosya yapıldı.

## Öncekinden farklı ne öğrenildi

### Yeni
1. **Para hesabı sunucuda:** toplam, ödenen, kalan, indirim ve servis ücreti sunucudan geliyor. İstemci satır fiyatını ondalıklı sayı olarak gönderiyor; hızlı eklemede varsayılan opsiyon fiyatı eklenmiyor. (A)
2. **Durum makinesi:**
   - Kalem önce `draft`, onayla `approved` oluyor.
   - Ödemeye geçmek için taslak kalmamalı ve bekleyen marş çözülmeli.
   - Kapatma düğmesi yalnız kalan tam sıfırken çıkıyor. (A)
3. **Onay kapısı tek modelle çalışıyor:**
   - Kararı sunucu veriyor. Personelin yetkisine göre düğme doğrudan çalışıyor, "onay iste"ye dönüyor ya da gizleniyor.
   - Sunucu 202 ve `pending_approval` dönerse işlem uygulanmıyor. `reason_required` gelirse sebep sorulup istek bir kez yeniden gönderiliyor.
   - Yönetici yerinde PIN ile karar verebiliyor.
   - 7 işlem türü onaya bağlanabiliyor. Ödeme silme ve iade de bu kapıdan geçiyor.
   - İkram geri alma, indirim kaldırma ve servis ücreti kaldırma kapının dışında.
   - Onaylar süre aşımına uğramıyor. (A, B, C)
4. **Masa kilidi:**
   - 4 sn'de bir kalp atışı ve 500 ms bırakma gecikmesiyle tutuluyor; devralma seçeneği var.
   - Çakışmada sunucu 423 dönüyor ve sebebini belirtiyor: personel kilidi, TSM kilidi ya da kapanmış adisyon.
   - Açık adisyona başka cihazdan kalem itilmiyor; tek yazarı kilit sağlıyor. (A, C)
5. **Marş kuralları:**
   - Marş numarası her zaman açıkça gönderiliyor; boş kalırsa çift dokunuşta bir sonraki marş da ateşleniyor.
   - "Atla" geri alınamıyor ve kalemin fiyatı adisyonda kalıyor.
   - Ödemeden ve kapatmadan önce bekleyen marş için soru çıkıyor. (A)
6. **Ödeme isteği üç biçimde gidiyor:** tam, kalem bazlı ve serbest tutar.
   - Tam ödemede kalem kimliği bilerek gönderilmiyor; gönderilince sunucu indirimli adisyonu kısmi ödenmiş sayıyor.
   - 1/n bölme 2–999 kişi arası. Kalan tutar kalan kişiye yeniden bölünüyor, kuruş farkı son kişide kalıyor. (B)
7. **Para üstü ve bahşiş:**
   - Para üstü yalnız ekranda hesaplanıyor; alınan nakit kaydedilmiyor.
   - İstemcide fazla ödeme denetimi yok.
   - Bahşiş yok (pos/10'daki "bahşiş" tespiti düzeltilmeli). (B)
8. **Kart cihazı ve QR ödemesi:**
   - Kart cihazı ödemesinde 10. sn'de "Kontrol Et", 90. sn'de "Kapat" düğmesi çıkıyor; "Kapat" işlemi iptal etmiyor.
   - Halkbank QR ödemesinin durumu 500 ms'de bir sorgulanıyor. (B)
9. **Mali belge:**
   - Fatura müşteri bilgisi yalnız Pavo cihazı varken soruluyor. VKN/TCKN sağlama denetimi yok.
   - ÖKC fişinde KDV seçenekleri %1, %10 ve %20.
   - Beko TSM'de gönderme ve masa kilidi var. TSM'den geri çekme ve fiş kontrolü uçları tanımlı ama arayüzde kullanılmıyor. (B)
10. **İki çalışma kipi:**
    - Adres localhost ya da IP ise ve port 5000 veya üstüyse yerel sunucu (SignalR) kullanılıyor; değilse bulut (ActionCable).
    - İki yoldan gelen olaylar aynı işleyiciye düşüyor; yaklaşık 20 olay var.
    - Yani Kardo'nun yerel ağda çalışan bir sunucu kipi var. (C)
11. **Cihaz köprüsü:**
    - Üç kabuk destekleniyor: WebView2, CefSharp ve React Native.
    - Giden mesajlar: zil, ekranı en üstte tutma, barkod tarama ve yazdırma.
    - Tartı ve kamera barkodu geri geliyor.
    - `pos_device_command` içeriği tarayıcıda çözülmüyor, doğrudan ana uygulamaya aktarılıyor. (C)
12. **Yetki ve oturum:**
    - Yetki 15'ten fazla rol bayrağına dayanıyor ve varsayılanlar tutarsız (anahtar yoksa bir yerde izin var, başka yerde yok).
    - Bir rota (cari hesaplar) korumasız.
    - Çıkış ve otomatik kilit sunucuya gitmiyor; personel oturumu tarayıcı deposunda kalıyor. (C)
13. **Mutfak ekranı:** sinyal 8 sn'den eskiyse bağlantıyı kopuk sayıyor, kopukken 6 sn'de bir sorguluyor ve geri gelince siparişleri silmeden birleştiriyor. Aciliyet eşikleri 5 ve 10 dk. (C)
14. **Paket siparişler:**
    - Durum makinesi sunucuda. İstemci yalnız sonraki fiili gönderiyor: onayla, hazır, teslim et, teslim edildi, iptal, reddet.
    - Durumlar 5 gruba normalize ediliyor; adım sayısı platforma ve kurye türüne göre değişiyor.
    - Hazırlama süresi yalnız dış kurye entegrasyonunda soruluyor.
    - Ödeme türü normalize edilmiyor.
    - Gelen çağrı (caller ID) müşteri aramasını dolduruyor. (D)
15. **Raporlar ve diller:**
    - 05:00 gün sınırı istemcide değil, sunucuda.
    - Hollanda'daki restoranlar 4 kartlık sade rapor görüyor.
    - 8 dil var (tr varsayılan); yeni anahtarlar yalnız tr ve en'de. (D)

### Doğrulananlar
- Masa kilidi ve devralma (pos/11–12), taşıma ve birleştirme davranışı. Kodda taşıma yalnız boş masaya, birleştirme yalnız dolu masaya yapılıyor.
- Kesirli ve kalem bazlı bölme, kalan sıfırlanınca otomatik kapanma (pos/12).
- Küpürler 1–200 TL, kuruş yok; beklenen–sayılan farkı yok; açık masa kapanışı engellemiyor (pos/12).
- Yazdırma kuyruğu, `JoinDevice` ve 3 sn yeniden deneme (pos/13).
- Çevrimdışı satış kuyruğu yok (pos/10–11). Kodda bunun bilinçli bir kararla bırakıldığına dair 2026-11 tarihli not var.

### Düzeltilenler
- **"Kalem işlemleri sebep ya da yetki sormuyor" (pos/12):** yalnız onay kapısı kapalıyken ve personel yetkiliyken doğru. Kapı açıkken her seferinde sebep soruluyor.
- **"25 kalem sınırı" (pos/10):** kod 2500'ü denetliyor, mesaj 25 diyor; hızlı eklemede denetim hiç yok.
- **"Bahşiş var" (pos/10):** kodda bahşiş akışı yok.
- **"Yazdırma onayı güvenilir" izlenimi (pos/13):** iş ana uygulamaya verilir verilmez onaylanıyor. Fiziksel yazdırma başarısız olursa iş kayboluyor.
- **"Ödenmemiş faturalar" ekranı:** restoranın müşteri alacağı değil, Kardo'nun kendi abonelik faturaları.

## Bizim için öneri (öncelikli)
1. **Para:** kuruş tam sayısıyla, yalnız sunucuda tek yuvarlama kuralıyla hesaplansın. İstemciden fiyat alınmasın. İndirim doğrulaması hem istemcide hem sunucuda olsun.
2. **Onay kapısı:** Kardo'nun modelini (sunucu kararı, 202, sebep, yerinde PIN) alalım. Kardo'da olmayan üç şeyi ekleyelim:
   - geri alma işlemleri de kapıdan ve denetim izinden geçsin
   - onay talebinin süresi dolsun
   - yöneticinin telefonuna bildirim gitsin
3. **Yazdırma:** onay ana uygulamadan gelsin (basıldı / hata ve hata kodu). Sunucu yeniden denesin; ekranda iş durumu ve yazıcı hatası görünsün.
4. **Yetki:** izin anahtarları kümesi kullanılsın, varsayılan "izin yok" olsun. Tek bir `can()` yardımcısı rota ve düğmede aynı denetimi yapsın.
5. **Oturum:** sunucuda iptal edilebilir kısa ömürlü personel oturumu olsun. 401 gelince kilit ekranına dönülsün; PIN deneme sınırı olsun.
6. **Ödeme:** üç ödeme biçimi net ayrılsın. Alınan nakit ve para üstü kaydedilsin. Bahşiş alanı olsun. Kasa kapanışında beklenen–sayılan farkı gösterilsin (gerekirse kör sayım); 500 TL küpürü ve bozuk para eklensin.
7. **Mali belge:** VKN/TCKN için sağlama denetimi yapılsın. KDV oranı ürün kartından gelsin.
8. **Çevrimdışı:** yerel ağ sunucusu ve sınırlı, aynı isteğin iki kez işlenmesini engelleyen bir yazma kuyruğu kurulsun. Kuyruğa yalnız sipariş ve mutfak fişi girsin; ödeme ve iade girmesin. Her mutasyon tekrar koruma anahtarı taşısın.
9. **Paket:** durum makinesi sunucuda kalsın ve istemciye `next_actions[]` dönsün. Ödeme kanalı normalize edilsin. Onayda hazırlama süresi seçilsin. Red ve iptal ayrı fiiller olsun.
10. **Satır modeli:** gösterilen toplam satırların gerçek toplamından gelsin. Kardo'nun "ilk satır fiyatı × adet" hatası tekrarlanmasın.

## Yapılmayanlar
> Güncelleme: madde 1 (salt okunur ekranlar), 4 ve 6 (Android) [pos/15](15-canli-ve-mobil.md) ile kapandı.

1. **Oturumlu panel sayfalarının ve PIN sonrası POS ekranlarının REA ile canlı yakalanması:** yapılmadı. Giriş ve PIN gerekiyor; ajan girmiyor. Ayrı Chrome penceresi (yerel kapı 9334) hazır; işletme sahibi giriş yapıp PIN girerse yakalanır. Kod incelemesi bu boşluğun davranış kısmını büyük ölçüde kapattı.
2. **Yeni panelin (venue.kardopos.com) kaynak kodu:** okunamadı. Panel kaynak haritası yayınlamıyor (`.map` isteği HTML sayfasına düşüyor). Panel yalnız küçültülmüş paket olarak okunabilir; bu tur 484 API yolu ile sınırlı kaldı (pos/13).
3. **Paneldeki büyük parçanın REA anlamsal analizi:** yapılmadı. Takma ad durum sınırı en çoğa (8,39 M), bellek en çoğa (16 GB) çıkarıldı; parça yine sınırı aşıyor, bir başka parçada bellek tükendi. REA ayarlarıyla daha fazlası yapılamıyor. Gereken: parçayı elle bölmek ya da yalnız yapısal analiz.
4. **Telefon uygulamalarının (POS, Boss, HR) JS paketleri:** REA ile açılamadı. Hermes bayt kodu (`c61f bc03` imzası); REA "unsupported binary format" diyor. Gereken: bir Hermes çözücüsü kurmak (hermes-dec veya hbctool). Yeni yazılım kurulmadı; kurulum işletme sahibinin onayına bağlı. Java tarafındaki jadx çıktısında Kardo'ya ait yalnız 4 kabuk dosyası var, iş mantığı Hermes paketinde.
5. **Ghidra ile yerel kütüphane analizi:** yapılmadı. Ghidra 12.1.4, REA'nın istediği 12.2'nin altında; yükseltme yeni yazılım kurulumu sayılır. Hopper hazır ama hedef yerel kütüphanelerin büyük kısmı üçüncü taraf (React Native, ML Kit).
6. **pos_device_command türlerinin listesi:** çıkarılamadı. Tarayıcı komutu çözmüyor, liste ana uygulamada (Windows/Android kabuğu) duruyor; bu kabukların analizi bu turun kapsamı dışında.
