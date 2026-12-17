# 11 · Birimler arası uygulama ve itiraz

Her satırda bir kişi sonucun hesabını verir. Birden çok kişinin teknik çalışması, karar sahibini belirsiz bırakmaz. Kararı inceleyen, aşağıdaki durdurma gerekçesi oluştuğunda işi askıya alabilir. Aynı gün program yöneticisine bulguyu ve güvenli alternatifi sunar. İşletme izni gerektiren konular içeride alınan kararla aşılamaz.

## Karar matrisi

| Durum | Karar sahibi | Uygulayan | Bağımsız kontrol ve durdurma nedeni |
|---|---|---|---|
| Ürüne yeni alan ekleme | Ürün direktörü | Tasarım ve ilgili uzman ekip | Kalite, garsonun işlemi tamamlayamaması |
| Zorunlu merkez menüsü | Müşterinin yetkili merkez yöneticisi | Franchise ve katalog | Şube operasyonu, yerel fiyat veya vergi kaybı |
| Başka işletmeye veri açma | Veri sorumlusu olan işletmenin yetkilisi | Kimlik ve veri | Hukuk ve güvenlik, dayanak veya iptal yolu yok |
| Modülün bedelini değiştirme | Şirket sahibi | Gelir operasyonları | Finans, mevcut sözleşme ve bildirim çatışması |
| Bayiye indirim | Yetki sınırı içinde ticari yönetici | Abonelik ekibi | Finans, ikinci onay veya bütçe eksik |
| Yeni dış uygulama | Ekosistem direktörü | Partner ekibi | Güvenlik, aşırı kapsam veya eksik iptal |
| Eski POS geçmişini içeri alma | Müşterinin yetkili veri sahibi | Geçiş ekibi | Finans, fiş adedi veya net tutar farkı |
| Şube cihazına destek | Şube yetkilisi | Teknik destek | Güvenlik, yetki süresi veya kaydı eksik |
| Ülke veya şehir açılışı | Program yöneticisi | Bölge ve kurulum | Mali müşavir, yerel kayıt ve belge doğrulanmadı |
| Model değişimi | Veri direktörü | Model ekibi | Finans ve güvenlik, yeni maliyet veya veri işleme riski |
| Ödeme belirsizliği | Finans direktörü | Mutabakat ekibi | Bağımsız mali kontrol, referans veya kesin sonuç eksik |
| Kesinti sırasında kapsamı daraltma | Olay komutanı | Nöbetçi teknik lider | Operasyon, açık siparişlerin kaybolması riski |
| Veritabanı dönüşü | Olay komutanı | Veri tabanı uzmanı | İkinci uzman ve finans, yedek bütünlüğü veya son hareket farkı |
| Yeni istemci sürümü | Sürüm yöneticisi | Platform ekibi | Kalite, geri dönüş provası başarısız |
| Kontrollü saha başlangıcı | İşletmenin pilot sorumlusu | Kurulum müdürü | Program yöneticisi, zorunlu kabul kanıtı eksik |
| İkinci şubeye yayılım | Program yöneticisi | Franchise ve saha | Kalite ve finans, ilk şubenin vardiya kapanışı açık |
| Özelliği sonlandırma | Ürün direktörü | Platform ve destek | Müşteri başarısı, kalan bağımlılık veya dışa aktarım yolu eksik |

## Örnek olay · Cumartesi akşamı saat 19.10

Kasa yanıt alamıyor. Aynı anda mutfak yazıcısı bir siparişi iki kez çıkarmış. Şube yöneticisi yeni sürümün kaldırılmasını istiyor. Bu iki belirti tek neden varmış gibi ele alınmaz.

| Geçen süre | Olay akışı | Teslim |
|---|---|---|
| 0–5 dakika | Destek şube, terminal, sürüm ve son başarılı işlemi alır. Kasiyere ikinci çekim yapmamasını söyler. Mutfak fiş kimliğinden ikinci üretimi durdurur. | Tek ana vaka, ödeme ve baskı için iki ayrı inceleme |
| 5–15 dakika | Güvenilirlik ekibi yayını duraklatır. Finans sağlayıcı durumunu, cihaz sorumlusu yazdırma kuyruğunu inceler. | Etkilenen şubeler, doğrulanmış ve belirsiz işlemler |
| 15–30 dakika | Sürüm şüphesi doğrulanırsa bekleyen işlemler korunarak uyumlu dönüş seçeneği değerlendirilir. Destek, müşteriye kesinleşenleri iletir. | Uygulanmış geçici çözüm veya açıkça kaydedilmiş bekleme nedeni |
| Vardiya kapanışı | Finans kasa, banka ve iade toplamlarını karşılaştırır. Mutfak gerçek üretim sayısını teyit eder. | İki ayrı kapanış kanıtı veya açık kalan işlemler için devir |
| Sonraki iş günü | Kalite kusuru yeniden üretir. Ürün ve platform düzeltme ile erken uyarı eşiğini önerir. | Sorumlu, tarih, tekrar testi ve müşteriye sonuç bildirimi |

Süreler tatbikat hedefidir. Bu olay yaşanmış bir Karaali vakası değildir.

## Yeni ürün fırsatları için ilk deneyler

| Öneri ve sahibi | İlk deney | Devam kararı |
|---|---|---|
| Şube açılış provası · Müşteri başarısı | Açılıştan önce yazıcı, internet, menü fiyatı ve yedek ödeme yolunu işletme birlikte kontrol eder. | İlk servis saatindeki kritik çağrılar azalıyor ve personel testi atlamıyorsa genişlet. |
| Merkez yayını etki önizlemesi · Franchise | On şubelik örnekte fiyatı değişen ürünleri, elde kalan stokları ve yerel istisnaları yayın öncesi göster. | Yerel fiyatların istemsiz değişmesi sıfır olmalı. |
| İki kasa arasında ödeme görünürlüğü · Operasyon | Ağ kesilince aynı adisyonun diğer kasada belirsiz işlem uyarısını ve sorumlu kişiyi göster. | Çift çekim olasılığı varsa yayını durdur. |
| Partner kabul karnesi · Ekosistem | Örnek siparişin müşteri iptali, tekrar bildirimi ve iade durumlarını her kanal için ayrı değerlendir. | İptal mutfağa ve tutara yansımadan bağlantıya hazır etiketi verme. |
| Menü değişiklik özeti · Veri | İkinci fotoğrafta yalnız değişen fiyat, porsiyon ve yeni ürünleri öne çıkar. | Taslak süresi azalırken yanlış fiyat artarsa deneyi durdur. |
| Tekrar eden arıza avı · Destek | Aynı yazıcı modeli ve sürümünde yinelenen sorunları müşteri adı olmadan grupla. | Yanlış alarm maliyetini önlenen destek süresiyle karşılaştır. |

## Pilot sonunda yönetime sunulacak karar

Örnek form, her sürüm için yeniden doldurulur. Boş alan kabul anlamına gelmez.

- Kapsam, kaynak revizyonu, cihaz ve şube takma adı.
- İlk ölçüm, hedef ve vardiya sonucu. Test verisi ile gerçek işlem ayrı satırlarda.
- Açık mali fark, yetki ihlali, cihaz sorunu veya kullanıcıyı engelleyen adım.
- İlgili direktörün tavsiyesi, karşı görüş ve seçilen yolun maliyeti.
- İzin veren işletme yetkilisi, bağımsız testçi, geri alma sahibi ve yedek kişi.
- Karar seçenekleri durdurma, yalnız denemede tutma, tek şubede kontrollü pilot veya onaylı gruba genişletme.
- Sonraki inceleme tarihi ve o tarihe kadar üretilecek kanıt.
