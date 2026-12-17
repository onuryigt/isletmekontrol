# 10 · Bağımsız kalite ve sürüm kabul direktörlüğü

**Karar yetkisi** genel müdüre doğrudan raporlar. Kendi geliştirdiği değişikliği kabul eden kişi, aynı değişikliğin bağımsız denetçisi olamaz. Ürün birimi teslim tarihini değiştirebilir. Doğrulanmamış bir kontrolü geçti sayamaz. Kritik veri veya para kaybı riskini müşteri onayı da ortadan kaldırmaz.

## Laboratuvarlar ve sorumlu oldukları hatalar

| Ekip | Sınır ve test tekniği | İstenen kanıt |
|---|---|---|
| İş kuralı ve mali doğruluk | Ürün adedi, yarım porsiyon, indirim, vergi, iptal, iade ve bölünmüş ödeme için bağımsız beklenen sonuç hesabı | Kaynak fiş, kuruş bazında hesap ve rapor karşılaştırması |
| Yetki ve veri ayrımı | Başka şube, başka işletme, farklı rol, geri alınmış davet, süresi dolmuş destek erişimi ve iptal edilmiş anahtar | Olumsuz istekte hiçbir yabancı alan dönmemesi, yazılan satır sayısı sıfır |
| Eşzamanlılık ve kesinti | İki terminal, ağ kaybı, geç yanıt, kuyruk geri yükleme, kapanışta açık işlem | Aynı işlem kimliğiyle en çok bir sonuç, eksik işlemlerin görünür listesi |
| Donanım ve işletim sistemi | Windows dokunmatik, Mac, Android, iPad, USB ve ağ yazıcısı, kasa çekmecesi, izinli ÖKC | Cihaz modeli, işletim sistemi, sürücü ve sürüm, kesinti ve geri dönüş sonucu |
| Aktarım ve iş ortakları | İzinli dışa aktarım, örnek mağaza, şema sürümü, bildirim tekrarları, zaman dilimi ve ürün eşlemesi | Kaynak ve hedef sayım cetveli, reddedilen satır nedenleri, ikinci yüklemenin farkı |
| Kullanılabilirlik ve erişilebilirlik | Yeni garson, yoğun kasiyer, işletme sahibi, renk algısı, büyük yazı, klavye ve ekran okuyucu | Yardımsız görev bitirme, yanlış dokunma sayısı, engelleyici ekran kaydı |
| Performans ve dayanıklılık | Veri hacmi ile eşzamanlılığı ayrı değiştirir. Uzun vardiya, bellek artışı, bağlantı havuzu ve kuyruk yaşını izler. | Ortam, veri seti, ısınma, örnek sayısı, p50/p95/p99, hata ve kuyruk boşalma süresi |
| Sürüm ve saha kabul | Temiz kurulum, önceki sürümden yükseltme, yarıda kalan indirme, geri alma ve önceki veriyle açılış | Paket özeti, kaynak revizyonu, kurulum çıktısı, şube sorumlusunun kabul kararı |

## Kanıt düzeyleri

**K0** yalnız tasarım veya kod incelemesi. **K1** otomatik birim ve sözleşme testi. **K2** geçici veri tabanı, gerçek HTTP uygulaması veya tarayıcıyla yerel senaryo. **K3** yetkili cihaz ve sağlayıcı deneme ortamı. **K4** işletme sorumlusuyla gözlenen kontrollü saha kabulü. Bir düzeyde alınan sonuç diğerinin yerine geçmez. Dış hizmetle ilgili bir K2 testi yerel benzetim kullanıyorsa raporda açıkça yazılır.

## Kritik kabul matrisi

| Kimlik | Senaryo ve beklenen davranış | En az kanıt ve sahibi |
|---|---|---|
| KA01 | Aynı şubede iki terminal açık. İlk cihaz ödeme sırasında kopuyor. İkinci cihazdan tahsilat giriliyor. Bakiye değişmişse ilk cihaz sessizce tekrar çekmemeli. | K3 · Ödeme ve kasa |
| KA02 | Sipariş mutfağa ulaştıktan sonra ağ kesiliyor. Uygulama açılışında hazırlanan yemek tekrar üretilmemeli. Belirsiz çıkışta görevli teyidi istenmeli. | K3 · Mutfak |
| KA03 | Aynı gün GoPOS verisi iki kez yükleniyor. İade, indirim ve saat sınırı korunuyor. Hedefteki ikinci yüklemenin farkı sıfır. | K3 · Ekosistem |
| KA04 | Şube görevlisi kendi talebini onaylıyor. Sonra başka şubeye geçmeyi deniyor. Her iki girişimde de yetkisiz karar ve tahsilat sayısı sıfır. | K2 · Franchise |
| KA05 | 30 lisanslı hesapta tek şube kuponu. İlk faturada bir birim üzerinden indirim, yenilemede sözleşme bedeli. Geç gelen banka yanıtı ikinci çekim üretmemeli. | K3 · Finans |
| KA06 | Yapay zekâ maliyet teklifi değişti. Eski onayla ücret kesilemez. Çıktı menüye onaysız yazılamaz. | K3 · Veri |
| KA07 | Fiş sürerken güncelleme geldi. Ekran aniden yenilenmemeli. Dönüşte açık oturum ve kuyruk korunmalı. | K3 · Platform |
| KA08 | Şube desteği bitince eski destek ekranından yazma denemesi. Yetki anında kapanır, müşteri bilgisi sonraki oturuma geçmez. | K2 · Güvenlik |
| KA09 | Akşam sayımında kasa, tahsilat, iade, Z ve sağlayıcı ekstresi eşleşir. Açıklanamayan tek kuruş fark açık bulgudur. | K4 · Finans ve saha |
| KA10 | Geri dönüş provasında eski sisteme yalnız mutabık kalan işlemler devredilir. Kayıt tekrarını engelleyen kimlik ve zaman aralığı korunur. | K4 · İşletme sorumlusu |

Uygulanmayan işlev ancak kapsam sahibi ve kalite gerekçeyi kaydederse pilot dışına çıkar. Örneğin çağrı telefonu bulunmuyorsa özellik kapalı kalır. Ödeme kontrolünü bu yolla atlamak mümkün değildir.

## Hata incelemesi ve kriz

1. Testçi revizyon, tarih, rol, şube takma adı, önkoşullar, en kısa tekrar adımları, beklenen ve görülen sonucu yazar. Gerçek müşteri kaydı, kart veya oturum anahtarı rapora eklenmez.
2. Kalite müdürü etkiyi sınıflandırır. Başka hesaba veri veya mükerrer tahsilat şüphesi P0. Tek kasada sonuçsuz kart P1. Yaygınlaştırma durur. Olay komutası güvenilirlik birimine geçer.
3. Geliştirici mümkünse hatayı eski sürümde gösteren testi önce yazar. Ayrı bir inceleyen düzeltmenin komşu akışlarını kontrol eder. Aynı anda iptal ve iade, tek cihazdaki iade testinin kapsamına kendiliğinden girmez.
4. Kapanış için önceki hatanın yeniden üretilemediği, yeni olumsuz testin çalıştığı, verinin uzlaştırıldığı ve saha belirtisinin ortadan kalktığı ayrı belgelenir. Yalnız kod değişikliğiyle saha vakası kapanmaz.

## Haftalık kalite raporu

- **Sahaya kaçan hata payı** kabul sonrası ilk 14 günde bulunan sürüme bağlı hatalar / aynı sürümde kabul öncesi ve sonrası doğrulanmış tüm hatalar. Önem derecelerini ayır.
- **Kararsız test oranı** aynı kaynak ve veriyle tekrarda sonucu değişen testler / tekrarlanan testler. Son geçti diye önceki başarısızlığı silme.
- **Kanıt kapsamı** gerekli düzeye ulaşan senaryolar / kapsam içindeki zorunlu senaryolar. Ölçülmeyen konuyu bilinmiyor olarak tut. Yayın için kritiklerde hedef yüzde 100 ve açık P0/P1 sıfır.
- **Yayından dönüş süresi** durdurma kararından son işlemin yeniden uzlaştırılmasına kadar geçen süre. Sunucunun ilk sağlıklı yanıtında kronometre durmaz.

## Uygulama planı ve mevcut izler

İlk 30 günde temel senaryoları sürüm bazında sakla. 60 güne kadar eski ve yeni terminalin aynı şubede çalıştığı cihaz laboratuvarı kur. 90 güne kadar iki farklı işletmede sürüm geri alma ve bağımsız geri yükleme provası yap. Bunlar önerilen aşamalardır.

Depoda `scripts/verify-local-packages.py`, `scripts/pos-field-acceptance.cjs`, `scripts/pos-acceptance.cjs` ve `scripts/rehearse-backup.mjs` bulunur. Veritabanı örnekleri `apps/api/test/pos-payment-concurrency.e2e-spec.ts`, `pos-offline-payment.e2e-spec.ts`, `franchise-requests.e2e-spec.ts` ve `branch-runtime-scale.e2e-spec.ts`. Gerçek cihaz ve sağlayıcı sonucu için ayrı kanıt gerekir.
