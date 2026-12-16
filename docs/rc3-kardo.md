# RC3 — Kardo iş akışı karşılaştırması

Kaynaklar: `docs/kardo-inceleme/pos/02-masa-bolum.md`, `10-satis-ekrani-pin-kabugu.md`, `docs/pos-kardo-cizelge.md`, `kp0.jpg`–`kp19.jpg` ve mevcut POS kodu. Görsellerde kp5 mobil masa takibi; kp12/kp19 masaüstünde bölüm, masa ve hızlı satış; diğerleri giriş, ürün, sepet ve ödeme akışlarını gösterir. Canlı sistem kullanılmadı. Kardo PIN sonrası işlevlerin bir kısmı yayınlanan paket metinlerinden çıkarılmıştır; davranışları canlı doğrulanmış sayılmaz.

| Alan | Kardo'da görülen / belgelenen | Projede mevcut durum |
| --- | --- | --- |
| Sipariş | Ürün, opsiyon, sepet, ödeme; paket durumları ve adisyon geçmişi | Ürün/opsiyon/sepet, mutfak ve paket panosu, ödeme ve geçmiş ekranları mevcut. Görseller iş akışının tüm kenar durumlarını kanıtlamıyor. |
| Masa | Bölümler, kartta tutar ve son sipariş, taşıma, birleştirme, kalem taşıma, kilit/devralma | Plan/liste, kart özeti, filtreler, taşıma/birleştirme ve kilit akışları mevcut. |
| Personel | Personele atama, personel kilidi; PIN/QR girişi ve mesailer kabukta görülmüş | PIN, tek adisyonda garson ataması, personel yetkileri, mesai başlatma mevcut. QR ile personel girişi bu incelemede doğrulanmadı. |
| Devir ve vardiya | Kasa devri ve mesai ekranları kaynak notlarında yer alıyor; toplu adisyon devri doğrulanmadı | Kasa vardiya devri ayrı; RC3 açık adisyonların personel bazında toplu devrini ekler. Bu iki işlem birbirinden bağımsızdır. |

Toplu devir yalnız atama yetkisine sahip ve çevrimiçi terminalde sunulur. Kullanıcı kaynak ve hedef personeli seçer; görünen açık adisyonlar tek tek sürüm denetimli komutla aktarılır. Sunucu her adisyonda yetkiyi, şube personelini, kilidi, ödeme/iade durumunu ve sürümü denetler. Kilit alınmaz veya serbest bırakılmaz; böylece devir taslak sipariş gönderme ya da boş adisyon kapatma yan etkisi oluşturmaz. Sonuç ekranı başarılı sayısını ve her başarısız adisyonu gösterir; işlem atomik değildir. Bir ağ hatasında sunucu sonucu belirsiz olabilir; yeniden denemeden önce masa planı yenilenmelidir.

Sınırlamalar: Liste, o anda terminalin bildiği açık adisyonların anlık görüntüsüdür; işlem sürerken açılan yeni adisyonlar kapsanmaz. Başarısız adisyonlar otomatik yeniden denenmez. Çevrimdışı devir yapılmaz. Toplu devir, kilit, ödeme ve yetki kontrolleri PostgreSQL testinde doğrulandı. Gerçek cihaz ve Kardo canlı karşılaştırması yapılmadı.
