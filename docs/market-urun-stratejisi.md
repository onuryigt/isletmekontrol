# Market · Modül ve entegrasyon mağazası

**Ürün kararı.** İlk sürümde işletme sahibine tek bir mağazadan ihtiyacını seçme, maliyeti görme ve yalnız istediği şubede sonucu doğrulama olanağı verelim. Başarıyı kurulum sayısıyla sınırlamayalım. Örneğin GoPOS satış geçmişinde ilk değer, kapanmış bir iş gününün doğru şubeye bir kez aktarılması ve toplamın tutmasıdır.

İlk katalog ekip tarafından incelenen bağlantılardan oluşmalı. Açık geliştirici başvuruları ve üçüncü tarafların kendi uygulamalarını yayımlaması, inceleme ve yetki iptali süreci denendikten sonra gelmeli.

## Rakiplerden ne öğrendik?

| Kaynak | Belgelenen davranış | Market için önerimiz |
|---|---|---|
| [Simpra restoran adisyonu, sık sorulan sorular](https://simprasuite.com.tr/restoran-otomasyonu/pos-sistemi/restoran-adisyon-programi/) | Entegrasyonlara Backoffice içindeki Pazaryeri sekmesinden ulaşılabildiği açıklanıyor. | Mağazayı işletme paneline koyun. Şube ayarındaki bağlantı kartı da aynı ayrıntı ekranını açsın. Kasiyerin satış ekranına mağaza adımı eklemeyin. |
| GoPOS [özellikleri](https://www.gopos.com.tr/ozellikler/), [Veri API](https://developers.gopos.com.tr/) ve [Kurye API](https://developers.gopos.com.tr/courier.html) | Sipariş, telefon ve ödeme bağlantıları tanıtılıyor. Şube verisini okuma ve kurye işleme ayrı sözleşmelerle anlatılıyor. | Aynı sağlayıcının satış okumasını, müşteri aktarımını ve sipariş yazmasını ayrı yetkiler ve kurulumlar olarak sunun. |
| Shopify [uygulama incelemesi](https://shopify.dev/docs/apps/launch/app-store-review/review-process) ve [kurulum](https://help.shopify.com/en/manual/apps/install-setup-apps) | Uygulama ve mağaza metni inceleniyor. Düzeltme ve yeniden gönderim mümkün. Kullanıcı kurulumda veri erişimini ve gizlilik koşullarını inceliyor. | Her sürümde hangi işletme verisinin hangi amaçla gideceğini yazın. Yeni izin varsa işletmenin tekrar onayını alın. |
| Shopify [sürüm yönetimi](https://shopify.dev/docs/apps/launch/deployment/app-versions) ve [kaldırma](https://help.shopify.com/en/manual/apps/uninstalling-apps) | Yapılandırma ile uzantılar birlikte sürümleniyor. Önceki sürüme dönülebiliyor. Mağaza dışı ücretler kaldırma sonrasında sürebiliyor. | Güncelleme öncesinde izin, fiyat ve uyumluluk farkını gösterin. Duraklatma, erişim iptali ve abonelik sonunu ayrı işlemler yapın. |
| Square [OAuth](https://developer.squareup.com/docs/oauth-api/overview), [ödeme tekrarları](https://developer.squareup.com/docs/build-basics/common-api-patterns/idempotency) ve [API yaşam döngüsü](https://developer.squareup.com/docs/build-basics/api-lifecycle) | Satıcı adına sınırlı erişim, ödeme tekrarında aynı işlem kimliği, beta, genel kullanım, kullanımdan kaldırma ve hizmet sonu belgeleniyor. | Erişim yetkisini sınırlandırın. Aynı işlemi yeniden denerken yeni sipariş üretmeyin. Sağlayıcı eski sürümü kapatmadan önce etkilenen şubeleri çıkarın. |

**Kanıt sınırı.** Simpra ve GoPOS için önceki incelemede kaydedilmiş herkese açık resmi içerikler kullanıldı. [REA özeti](rea-modul-kararlari.md) yerel işlem ve eşitleme izleri içeriyor. Bu izlerden mağaza onay süreci, kesintisiz çalışma oranı veya rakibin sürüm dağıtımı çıkarılamaz. Shopify ve Square'in herkese açık belgeleri ürün tasarımına örnektir. Türkiye'de bu sağlayıcılarla anlaşma veya hazır entegrasyon olduğu sonucu çıkarılmamalı. Canlı rakip hesabında kurulum yapılmadı.

## İşletme sahibinin karar ekranı

Önerilen üç görünüm **Keşfet**, **Şubemde** ve **İşlem bekleyenler**. Seçilen işletme ve şube her görünümde sabit kalır. Aramada marka adının yanında “eski kasamı aktar”, “arayanı tanı” ve “muhasebeye satış ver” gibi görevler de sonuç verir. İşlevin kapalı olması öneri nedenini görünür kılar. Ödeme gerektiren bir işlem açık onay bekler.

Örnek kart metni, tamamı temsili veridir.

> **GoPOS satış geçmişi · Pilot**
> Örnek Merkez şubesi · Satış ve kasa bağlantı merkezi gerekli
> Kapanmış bir iş gününün satış, ödeme, vergi ve iade bilgilerini okur. GoPOS’a sipariş yazmaz.
> Müşteri ve adres aktarımı ayrı yapılır. Sağlayıcının erişim koşullarını kontrol edin.
> **Sıradaki adım** · Bir günü önizle

Dört durum ayrı gösterilmeli. Örneğin hesap modülü açık, şube kurulumu kayıtlı, yetki süresi dolmuş ve son veri iki gün önce gelmiş olabilir. Bu dükkânda en yararlı eylem “Yetkiyi yenile” olur.

| Karar | Depodaki dayanak | Açık kalan kontrol |
|---|---|---|
| Hesap bu özelliği kullanabilir mi? | [Modüller](../apps/api/src/modules/modules.ts) ve [ücretlendirme](ucretli-moduller.md) kullanım hakkı ile açma tercihini ayırır. | Güncel teklifte dönem farkını, vergiyi, yeni şube etkisini ve sağlayıcı ücretini ayrı gösterin. Bilinmeyen fiyatı ücretsiz göstermeyin. |
| Hangi şubeler etkilenir? | [Şube politikası](../apps/api/src/modules/branch-policy.ts) ve [toplu önizleme](../apps/api/src/modules/branch-batches.ts) bağımlılıkları, sürüm çakışmasını ve POS kapanırken açık işleri denetler. | Hesapta modül açmanın varsayılan olarak diğer şubeleri de etkileyebileceğini belirtin. Yalnız seçili şubelerde kurulum isteniyorsa diğer şubeleri ayrıca doğrulayın. |
| Hangi sürüm kurulu? | [Katalog](../apps/api/src/modules/market.ts) ve [kurulum kaydı](../apps/api/src/modules/market-install.controller.ts) şube bazında kurma, duraklatma, sürdürme, yükseltme ve önceki kayıtlı sürüme dönüşü tanımlar. | Kayıt değişikliğiyle sağlayıcıdaki akışın gerçekten değiştiğini ayrı doğrulayın. Kurulum kaydı dış uygulama dosyası indirmez. |
| Sağlayıcı çalışıyor mu? | [Kasa sağlığı](../apps/api/src/platform/pos-health.controller.ts) bağlantı biçimi ve son olay zamanını sunar. [Paket köprüsü](../apps/api/src/pos/delivery/BRIDGE.md) test mağazası ve ürün eşlemeleri ister. | “Bağlı” etiketi için yakın tarihli doğrulama, doğru mağaza ve beklenen yetki gerekir. Son olay saatini gösterin. Sipariş gelmemesi tek başına arızayı kanıtlamaz. |

## Sürümün başvurudan kaldırmaya yolculuğu

Aşağıdaki süreç öneridir. Mevcut katalogdaki kullanılabilir, pilot ve doğrulanmamış etiketlerinin ötesinde inceleme, partner yayını ve otomatik takip iş akışları gerektirir.

| Aşama | Yetkili ve koşul | Çıkış kararı |
|---|---|---|
| Taslak | Ürün sorumlusu yayıncıyı, destek adresini, veri akışını, fiyatı, önkoşulları ve uyumlu API sürümünü kaydeder. | Bilgisi eksik kayıt iç taslakta kalır. |
| İnceleme | Teknik ekip bağımsız örnek hesaplarla yanlış şube, yetki kaybı, tekrarlı olay, kesinti, geri dönüş ve kaldırma senaryolarını yürütür. | İnceleyen kişi sonuçları ve düzeltme nedenini kaydeder. Doğrulanmamış bağlantıda kurulum açılmaz. |
| Pilot | İşletme seçili şubeyi ve erişimi onaylar. Destek sorumlusu ilk başarılı işlemi kontrol eder. | En az bir yoğun vardiya ve kapanış hatasız geçer. Para, stok veya veri farkında kapsam genişlemez. |
| Genel kullanım | Ürün sorumlusu önce uygun ve onaylı şubelerin küçük grubuna, ardından diğerlerine açar. | Yeni izin veya ücret artışı varsa tekrar onay alınır. Geri bildirim vermeyen terminal başarı sayılmaz. |
| Güncelleme | Önceki sürüm, izin farkı, uyumlu sağlayıcı sürümü, etkilenen şubeler ve geri dönüş yolu kaydedilir. | Kayıt değişmişse eski önizleme reddedilir. Duraklatılmış kurulum güncelleme yüzünden açılmaz. |
| Geri çekme | Çift tahsilat, yanlış hesap erişimi veya veri kaybı şüphesinde yeni kurulum ve riskli yazma durdurulur. | [Kriz rehberi](kriz-ve-destek.md) uygulanır. Önceki sürüme dönüşten sonra bekleyen olaylar uzlaştırılır. Harici tahsilat sürüm değişikliğiyle geri alınamaz. |
| Destek sonu | Yeni kurulum kapanır. Etkilenen şubelere son tarih, yerine geçen sürüm ve aktarım yolu gösterilir. | Bekleyen işlemler sonuçlandırılır. Uzak abonelik, webhook ve erişim anahtarları ayrı kontrol edilir. Saklama ve silme sonucu ile son fatura tarihi işletmeye verilir. |

Katalog sürümü, şubenin kurulum kaydı, sağlayıcının API sürümü ve terminal yazılımı ayrı izlenir. [Kasa görünüm seçeneklerinin kademeli yayını](../apps/api/src/platform/pos-rollout.md) mağaza bağlantılarının sürümünü değiştirmez.

## Karaali için ilk sıra

1. **Geçmişi prova edin.** GoPOS satışlarını önce anonim kapanmış bir günle karşılaştırın. Fiş adedi, net satış, vergi, ödeme türleri, iptal ve iadeyi uzlaştırın. Aynı günü tekrar yükleyince fark sıfır olmalı. Müşteri ve adres dosyası ayrı önizleme ve onay gerektirir.
2. **Arayanı tanıma işlevini ölçün.** Eşli Android cihazda örnek arama kartı bir kez açmalı. Gizli numara yanlış müşteriyi seçmemeli. Sipariş operatör onayıyla başlar.
3. **Her kanalı bağımsız doğrulayın.** Yemeksepeti, Getir Yemek, Migros Yemek ve Trendyol Yemek için ayrı test mağazası, ürün eşlemesi ve durum teyidi gerekir. Aynı dış sipariş iki kez geldiğinde tek adisyon oluşmalı. Bekleyen sipariş tekrar geldi diye kabul edilmemeli. Canlı kanalı iki kasaya birden yönlendirmeyin.
4. **Şube erişimini kontrol edin.** Yetkisiz şubenin verisine erişilememeli. İptal edilen anahtar çalışmamalı. Bir bağlantıyı kapatmak geçmiş satışları silmemeli. Açık işleri olan şubede kapanma etkisi önceden görünmeli.

## Mağazayı daha yararlı kılacak üç öneri

- **Kurulum provası.** Üç örnek siparişle normal akış, aynı olayın tekrarı ve iptal denenir. Sonuç ekranında beklenen ve oluşan adisyon sayıları yan yana gösterilir. Gerçek kasaya, cihaza veya mutfağa emir gönderilmez.
- **Şubeler arasındaki farklar.** Sağlıklı çalışan şube referans seçilir. Diğer şubede eksik izin, cihaz, ürün eşlemesi ve sürüm farkları listelenir. Anahtar ve müşteri verisi kopyalanmaz.
- **Kapatmadan önce.** Açık siparişler, duracak işler, korunacak geçmiş, iptal edilecek erişimler ve ayrı faturalandırılan hizmetler tek özet halinde gösterilir. İşletme kapanış kanıtını daha sonra tekrar görebilir.

## Başarı ölçütleri

Bunlar önerilen pilot eşikleridir. Henüz ölçülmüş sonuçlar veya hizmet taahhütleri değildir.

| Gösterge | Hesaplama | İlk karar |
|---|---|---|
| İlk değere ulaşma | Kurulumdan sonraki 24 saatte türüne özgü ilk doğrulamayı geçen şube ve bağlantı çiftleri / 24 saati dolmuş yeni kurulumlar | En az %90. Bekleyen dış onaylar ayrıca raporlanır. |
| Kurulum süresi | Önkoşullar tamamlandıktan ilk doğrulamaya kadar geçen sürenin ortancası ve 90. yüzdeliği | Ortanca 10 dakikanın altında. Tamamlanmayanları ayrıca sayın. |
| Tekrarlı işlem etkisi | Tek bir dış işlem kimliği için ikinci kez oluşan adisyon, tahsilat veya stok hareketi sayısı | Sıfır. Bir olayda yayını durdurun. |
| Yetki yalıtımı | Yanlış hesap veya şubede başarıyla okunan veya değiştirilen kayıt sayısı | Sıfır. İlk bulguda P0. |
| Sağlıklı güncelleme | 24 saat içinde doğrulamayı geçen ve geri dönüş gerektirmeyen kurulumlar / güncellenen kurulumlar | En az %99. Küçük pilotta her başarısızlığı tek tek inceleyin. |
| Güvenli ayrılma | Erişim iptali doğrulanan, açık işi uzlaştırılan ve ücret durumu açıklanan ayrılmalar / tamamlandı işaretlenen ayrılmalar | %100. Eksik teyitte “Bekliyor” gösterin. |

Her oranı pay ve paydayla gösterin. Sıfır gözlemde “Ölçüm yok” yazın. Test mağazalarını canlı veriden ayırın. Ölçüm için bağlantı türü, sürüm, anonimleştirilmiş şube kodu, olay türü, sonuç ve zaman yeterlidir. Ham sipariş, telefon, adres, parola ve sağlayıcı anahtarı analitik kaydına girmemeli.
