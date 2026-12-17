# 05 · Ekosistem ve Entegrasyonlar Direktörlüğü

Direktör, işletmenin dışarıdan aldığı siparişin doğru şubeye bir kez ulaşmasından, başka bir kasadan taşınan günün kapanışa uymasından ve işletmenin bir iş ortağını güvenle devreden çıkarabilmesinden sorumludur. Genel müdüre aylık olarak doğrulanmış bağlantıları, başarısız işlemlerin ticari etkisini ve bekleyen ortak kararlarını sunar. Bir entegrasyonun mağazada görünmesi ile sahada güvenle kullanılabilmesi ayrı izlenir.

İlk pilot Karaali Pidecisi. Mevcut GoPOS kasası satış almaya devam eder. Prova ayrı test hesabı, ayrı cihaz ve örnek kayıtlarla yapılır. Bu metindeki ekip dağılımı, süreler ve eşikler öneridir. Ücretli sağlayıcı erişimi, iş ortaklığı, mağaza onayı veya canlı şube testi tamamlanmış sayılmaz.

## Mevcut ürün ile hedef arasındaki fark

| Alan | Depoda doğrulanabilen durum | Tamamlanması gereken iş |
|---|---|---|
| Market | [Katalog](../../apps/api/src/modules/market.ts) fiyat, ön koşul, kullanım hakkı ve ürün durumunu ayırır. [Kurulum denetleyicisi](../../apps/api/src/modules/market-install.controller.ts) şube bazında sürüm ve değişiklik sırası tutar. Doğrulanmamış entegrasyonun kurulumunu engeller. | Her ürün için uyumluluk matrisi, destek sorumlusu, izin listesi, son başarılı test tarihi ve çalışan sürüm kanıtı gösterilmeli. |
| Çalışan bağlantılar | [Duraklatma kontrolü](../../apps/api/src/modules/market-runtime.ts) çağıran kod yollarını sınırlar. Android arayan kimliği, QR menü ve geçmiş satış çekme adımlarında kullanılır. Önceden kurulan bağlantılar kendi ayarlarını korur. | Her bağlayıcıda gelen ve giden işlemler, kuyruk ve açık işler için ayrı durdurma testleri gerekiyor. Kurulum kaydı tek başına bir dış servisi açmaz. |
| Yemek platformları | [Köprü sözleşmesi](../../apps/api/src/pos/delivery/BRIDGE.md) dört platform için ortak istek ve yanıt biçimini tanımlar. | Yemeksepeti, Getir Yemek, Migros Yemek ve Trendyol Yemek için sağlayıcıya özel çevirici, yetkili test mağazası ve ayrı kabul kanıtı gerekiyor. |
| Geliştirici erişimi | [POS okuma API’si](../pos-read-api.md) ve [şube anahtarları](../../apps/api/src/api-access/branch-keys.controller.ts) farklı kapsamlar sunar. | Tek bir başvuru ekranında amaç, erişilecek alanlar, veri saklama süresi, iptal ve sürüm geçiş takvimi gösterilmeli. |
| Eski kasadan geçiş | [GoPOS satış adaptörü](../../apps/api/src/pos-hub/adapters/gopos.ts) ve [müşteri dosyası aktarımı](../../apps/web/src/pages/panel/pos/LegacyCustomers.tsx) ayrı çalışır. | Gerçek alan anlamları yetkili anonim örnekle doğrulanmalı. Stok, reçete, sadakat bakiyesi, personel ve muhasebe geçmişi bağımsız aktarım planları ister. |
| Uygulama dağıtımı | [Kasa görünüm seçenekleri](../../apps/api/src/platform/pos-rollout.md) kademeli değişebilir. [Android çağrı pilotu](../pos-karaali-android.md) bağımsız cihaz ister. | İmzalı üretim paketi, mağaza incelemesi, yükseltme testi ve eski istemciyle uyum ayrı ayrı kanıtlanmalı. Görünüm seçeneğini kapatmak kurulu paketi değiştirmez. |

## Ekipler ve karar yetkileri

| Ekip | Kendi verebildiği karar | İkinci onay gereken karar |
|---|---|---|
| Market ve iş ortakları | Eksik başvuruyu iade eder, destek kapsamını ve yayımlanacak açıklamayı hazırlar. | Ticari koşulları finans, veri işleme hükümlerini hukuk, yayına uygunluğu teknik kabul sorumlusu inceler. |
| Platform ve kurye entegrasyonları | Ürün eşlemesini, durum geçişlerini ve test senaryolarını belirler. Çift işlem şüphesinde ilgili kanalı durdurur. | Otomatik kabul veya canlı yönlendirme için sağlayıcı, şube sorumlusu ve teknik kabul sahibi kayıtlı onay verir. |
| Geliştirici API’si | Geriye uyumlu alan ekler, test verisi ve örnek istemci yayımlar. | Yeni yazma yetkisi, kapsam genişlemesi ve eski sürümün kapatılması güvenlik ve ürün onayı ister. |
| Geçiş ve mutabakat | Kaynak eşlemesi hazırlar. Açıklanamayan farkta sonraki günü durdurur. | İşletmenin finans sorumlusu günlük raporu, yetkili işletme temsilcisi geçiş zamanını onaylar. Aktarımı yapan kişi kendi kontrolünü imzalamaz. |
| Sürüm ve cihaz doğrulama | Paket üretir, eski sürümden yükseltme ve kesintili bağlantı testlerini yürütür. | İmza ve dağıtım farklı kişilerce yapılır. Mağaza hesabı sorumlusu ve teknik lider aynı paket özetini doğrular. |

Direktör, yeni kurulumları geçici olarak durdurabilir. Sağlayıcı onayı, işletmenin veri izni veya finansın ödeme doğrulaması yerine imza atamaz. Destek yalnız verilen süre ve kapsamda çalışır. Şube yetkilendirmesi ile faturalama ayrıdır. Satın alınan modül abonelikteki tüm şubeler üzerinden ücretlenir. Bağımsız tüzel kişilerin yetkileri [franchise kararlarına](../urun-franchise.md) göre ayrı değerlendirilir.

## Market ve iş ortağı kabulü

1. **Başvuru.** Ortağın tüzel adı, teknik ve ticari irtibatı, destek saatleri, işlediği veri alanları, ücretleri ve erişim iptal yöntemi kaydedilir. API anahtarı başvuru dosyasına konmaz.
2. **Sözleşme ve deneme.** Tek bir ürün, sağlayıcı, sürüm ve test mağazası belirlenir. Kurulumdan önce izinler, ön koşullar ve işletmenin ödeyeceği dış hizmet bedeli görünür. Değişken maliyetlerde örnek işlem hacmi ve birim ücret birlikte gösterilir.
3. **Teknik kabul.** İş ortağı aşağıdaki sınamaları yürütür. Bağımsız doğrulayıcı kendi test hesabında kritik örnekleri yineler. Raporda sürüm, ortam, zaman, beklenen ve gözlenen sonuç ile maskeli işlem kimliği bulunur. Kimlik bilgileri, adres ve telefon kayda alınmaz.
4. **Sınırlı pilot.** Ekip önce bir test şubesinde, ardından ayrıca onaylanan işletmede tek kanalla ilerler. Çalışan kasa ve yeni sistem aynı gerçek siparişi birlikte kabul etmez. İlk doğru işlem ve gün sonu doğrulanana kadar kapsam büyütülmez.
5. **Yayın ve bakım.** Ürün kartında desteklenen sürüm, kapsam, son sınama tarihi ve bilinen kısıtlar gösterilir. Yetki, ödeme veya sipariş sözleşmesi değiştiğinde etkilenen sürüm yeniden sınanır. Yeni ürün, aynı firmanın önceki onayını devralmaz.
6. **Durdurma ve çıkış.** Yeni iş alımı durur. Açık paketler sağlayıcıyla tek tek karşılaştırılır. Anahtarlar iptal edilir, tekrar gönderim kapanır, işletmeye aktarım özeti verilir. Saklama yükümlülüğü olan kayıtlar korunur. İş ortağı, artık tutmaması gereken verileri sildiğini belgeler.

| Kabul sınaması | Geçiş ölçütü |
|---|---|
| Yanlış hesap veya mağaza kodu, iptal edilmiş anahtar | Veri görünmez ve işlem oluşmaz. Ret nedeni hassas bilgi içermez. |
| Tekrar gönderim, aynı numarayla farklı sepet, yanıtın kaybolması | Bir ticari işlem en fazla bir kez sonuçlanır. Çelişki incelemeye ayrılır. Sonuç sorgulanmadan yeniden tahsilat veya kurye çağrısı yapılmaz. |
| Eksik ürün, farklı fiyat, hazırlık süresi, kurye değişimi ve iptal | Eşleşmeyen sipariş otomatik kabul edilmez. Sağlayıcı onaylamadan iptal tamamlandı görünmez. |
| Kesinti, sürüm yükseltme ve geri dönüş | Kuyruktaki işlem kimlikleri korunur. Eski ve yeni istemci aynı iş gününde mutabık kalır. |
| Desteğin sonlandırılması | Yeni çağrı durur. Kapsam dışı şubelerin çalışması ve eski kayıtların okunabilirliği kontrol edilir. |

**İstisna örneği.** Bir kurye firması çağrı kabul edebiliyor fakat zaman aşımından sonra durum sorgusu sunamıyor. Otomatik yeniden çağrı kapalı kalır. Direktör, teknik lider ve işletme yetkilisi yalnız test mağazasında yedi günlük elle doğrulama denemesi açabilir. Kayıtta sorumlu, son tarih, izinli sürüm ve durdurma ölçütü bulunur. Tek mükerrer çağrıda deneme kesilir. Süre bitince istisna kapanır. Yanlış şube erişimi veya belirsiz tahsilatta bu yöntem uygulanamaz.

## Geliştirici API’si ve eski kasadan geçiş

Geliştiriciye ilk olarak örnek veri ve salt okuma verilir. İşletme, hangi şubenin hangi verisini ne kadar süreyle paylaşacağını seçer. Satış ve ödeme satırları ayrı kimlik taşır. Bir fişin üç ödeme satırını üç satış sayan örnek istemci kabul edilmez. İstek sınırı, hata kodu, zaman dilimi, para birimi ve tekrar davranışı sürümlü belgede açıklanır. Kırıcı değişiklikte iki sürümle aynı örnekler çalıştırılır. Geçiş yapmayan ortaklar ve son kullanım tarihleri görülmeden eski uç kapatılmaz.

[Karaali geçiş provasında](../pos-karaali-pilot.md) ilk kontrol bir kapanmış gündür. Ardından gece yarısını geçen bir vardiya, bölünmüş ödeme, indirim, iptal ve iade içeren örnekler gelir. Önce şube ve iş günü doğrulanır. Fiş sayısı, tahsilat türleri, indirim, vergi ve net tutar kaynak raporla karşılaştırılır. Açıklanmamış tek kuruş veya tek fiş farkında gün onaylanmaz. Ertesi güne bırakılan sınır fişleri yeniden görülmeli. İkinci aktarım yeni satış üretmemeli. Hatalı gün durduğunda tamamlanan günler korunur.

Müşteri aktarımında aynı telefonda farklı kişi ve aynı kişide farklı adres senaryoları ayrıca kontrol edilir. İçe aktarım geçmiş satışı tekrar tahsil etmez, mali belge kesmez ve mutfağa fiş göndermez. Canlı geçişten önce kaynak sistemin son kabul ettiği sipariş, saat ve açık işler kaydedilir. Geri dönüşte bu kesimden sonra alınan yeni işlemler ayrı uzlaştırılır. Yeni satışların üstüne eski yedek yüklenmez.

## Uygulama mağazası ve sürüm geri dönüşü

- **Hazırlık.** Her paket için kaynak sürümü, paket kimliği, imza sahibi, dosya özeti, sunucu uyumluluğu ve geri dönüş sorumlusu kaydedilir. Google Play ve App Store başvuruları, kurum içi Android yüklemeleri ve Windows dağıtımları ayrı izlenir. Android arayan kimliği için istenen rol ve izinlerin gerekçesi belgelenir. Mevcut işletme telefonunun rolü değiştirilmez.
- **Doğrulama.** Temiz kurulum ve önceki sürümden yükseltme ayrı denenir. Açık adisyon, bekleyen ödeme, çevrimdışı kuyruk, yazıcı ve yeniden eşleme sınanır. Mağaza incelemesine örnek hesap verilir. Canlı erişim anahtarı paket içine konmaz.
- **Yaygınlaştırma.** Önce dahili cihazlar, ardından onaylı pilot ve ölçülebilir küçük bir grup. Sonraki gruba geçiş için en az bir kapanış, sıfır kritik hata ve eski sürümle uyum kanıtı önerilir. Mağazanın onayı, dağıtım oranı ve cihazın bildirdiği sürüm ayrı raporlanır.
- **Geri dönüş.** Market kurulum kaydını geri almak bağlayıcı kodunu, mobil paketi veya veri tabanını geri yüklemez. Önce yayılım durur. Uyumlu son sunucu sürümü veya ilgili bağlantının duraklatılması değerlendirilir. Mağaza daha düşük sürüme dönüşe izin vermiyorsa önceki güvenilir davranış daha yüksek yapı numarasıyla yeniden imzalanır. Kuyruktan bir işlem ve kapanış doğrulanmadan dağıtım yeniden açılmaz.

## Ölçüm ve kriz sorumluluğu

Aşağıdaki hedefler ilk 90 gün için öneridir. Pilot ve canlı ölçümler ayrı tutulur. Payda sıfırsa sonuç “veri yok” olarak gösterilir. Pilot işlemlerinde kullanıcı verisi yerine maskeli işlem kimliği tutulur.

| Gösterge | Hesaplama | İlk hedef ve sorumlu |
|---|---|---|
| İlk doğru işlem | 24 saat içinde ilk doğrulanmış işlemi yapan kurulum / en az 24 saat önce başlatılmış uygun kurulum × 100 | Haftalık en az %90, Market |
| Uçtan uca sipariş doğruluğu | Doğru şubede bir kez işlenen benzersiz sipariş / sağlayıcı kapanışındaki beklenen benzersiz sipariş × 100 | Her kapanışta %100, platform ekibi |
| Açıklanamayan parasal fark | Şube, gün ve ödeme türü bazında kaynak ile hedef farklarının mutlak değerleri toplamı | 0 kuruş, geçiş ekibi ve finans |
| Yeniden işlem riski | Birden fazla tahsilata veya aktif kuryeye yol açan benzersiz sipariş / izlenen benzersiz sipariş × 10.000 | 0 olay, entegrasyon ekibi |
| Sürüm kabul kapsamı | Güncel kabul belgesi bulunan canlı ortak ve sürüm çifti / tüm canlı ortak ve sürüm çiftleri × 100 | Aylık %100, ortak kabul ekibi |
| Kullanıma dönüş süresi | İlk doğrulanmış başarılı işlem zamanı eksi durdurma zamanı | Her olayda raporlanır. İlk 30 günlük ölçümden sonra hedef belirlenir. |

[Kriz planında](../kriz-ve-destek.md) hesaplar arası veri veya mükerrer tahsilat şüphesi P0’dır. Firma sahibi olayı yönetir. Ekosistem direktörü etkilenen sürüm, mağaza ve işlem aralığını belirler. İlk beş dakikada ilgili dış akışı durdurur, sağlayıcıya olay numarasıyla başvurur ve tekrar kuyruğunu korur. Destek 15 dakikada bir bilgi verir. Finans ödeme sonucunu, teknik ekip sipariş ve kurye durumunu, güvenlik ekibi erişim sınırını doğrular. Düzeltilen bağlayıcı önce örnek işlemle, sonra kontrollü tek şubeyle açılır. Sonuç raporuna tekrarını önleyen yeni test eklenir.

## İlk 30, 60 ve 90 gün

| Dönem | Somut teslim | Devam kararı |
|---|---|---|
| 1–30 gün | Market envanteri, her bağlayıcı için sahip ve sürüm, Karaali örnek gün raporu, dört platform için yetkili test erişimi durum tablosu | Satış veya şube eşlemesi açıklanamıyorsa geçiş ertelenir. Erişim bekleyen kanal doğrulanmamış kalır. |
| 31–60 gün | İlk uygun sağlayıcıyla kabul sınamaları, geliştirici örnek istemcisi, Android ayrı cihaz provası, sürüm geri dönüş tatbikatı | Teknik doğrulayıcı ve işletme sorumlusu aynı raporu kabul ederse sınırlı pilot önerilir. |
| 61–90 gün | İzinli pilotta kapanış karşılaştırması, ortak performans raporu, eski POS için ikinci marka eşleme taslağı, mağaza inceleme dosyası | Kritik bulgu, geçersiz sertifika veya eksik mutabakat varsa kapsam büyütülmez. İş ortağı bazında devam, düzeltme veya çıkış kararı kaydedilir. |
