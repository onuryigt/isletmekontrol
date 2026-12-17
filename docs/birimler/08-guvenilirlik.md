# 08 · Güvenilirlik ve Güvenlik Direktörlüğü

## Görev ve müdahale yetkisi

Direktör, kasanın işlem kaybetmeden çalışmasından, bir hesabın verisinin diğer hesaba açılmamasından ve kesinti sonrası doğrulanmış işe dönüşten sorumludur. Teknik ekip sorunu giderirken şubeye ne yapacağını söyleyen tek bir destek sorumlusu olmalıdır.

İlk pilotta yalnızca önceden belirlenen test vardiyaları için birincil teknik sorumlu ve yedeği atanır. Vardiya başlamadan iki kişinin çağrı yolunu deneyin. İkisine de ulaşılamıyorsa riskli denemeyi erteleyin. Buradaki hizmet hedefleri öneridir. Kadro, izleme ve tatbikat kanıtı oluşmadan müşteriye kesintisiz nöbet veya belirli bir geri dönüş süresi taahhüt edilmez.

**Pilot sınırı.** Karaali’nin gerçek siparişleri, müşterileri ve ödemeleri mevcut GoPOS düzeninde kalır. Deneme kasası ayrı ağ adresi, ayrı hesap, kurgusal müşteriler ve test ödeme sağlayıcısı kullanır. Kurtarma provası mevcut işletme veritabanına yazmaz. Testte kullanılan kesinti yöntemleri sadece ayrılmış cihazlara uygulanır.

## Hangi durumda kim karar verir?

| Durum | İlk güvenli işlem | Karar sahibi ve yeniden açma koşulu |
| --- | --- | --- |
| Tekrarlı tahsilat veya kayıp ödeme şüphesi | Aynı işlem için tekrar tahsilat ve otomatik iade durur. | Firma sahibi P0 komutasını alır. Finans, kasa ve sağlayıcı kayıtlarını işlem bazında eşleştirir. |
| Başka hesaba ait kayıt görünmesi | Etkilenen ekran kapatılır, erişim sınırlandırılır. Başka kayıt açılmaz. | Güvenlik Lideri izolasyonu yönetir. Firma sahibi, güvenlik ve veri sahiplerinin doğrulamasıyla yeniden açmayı kararlaştırır. |
| Bir şubede satış durması | Son başarılı işlem, açık adisyon ve çözümsüz ödeme sayısı belirlenir. | Teknik destek ve şube sorumlusu P1 yürütür. Para veya veri kaybı şüphesinde P0’a geçilir. |
| Yeni sürümle tekrar açılma döngüsü | Yaygınlaştırma askıya alınır, eski çalışan cihazlar korunur. | Teknik sorumlu ile Platform Sürüm Lideri güvenli dönüşü doğrular. Tam kesintide komuta firma sahibine geçer. |
| Yedek geri yüklenemiyor | Son sağlam kopya korunur, başarısız kopyanın üzerine yazılmaz. | Kurtarma Lideri yeniden üretilebilir sağlam kopyayı gösterene kadar riskli veri değişikliği bekler. |

## Alt ekiplerin sorumlulukları

### 1. Hizmet güvenilirliği ve izleme

**Girdi ve teslim.** Şube çalışma saatleri, terminal eşleme zamanı, sürüm, sunucu yanıtları, son başarılı eşitleme ve açık iş sayısını alır. Vardiya başında çalışan cihazlar, bekleyen işlemler ve izleme kapsamı belirsiz cihazları ayrı gösteren bir görünüm hazırlar. Her uyarı bir sorumluya, bir eyleme ve bir susturma koşuluna bağlıdır.

**Karar ve sınır.** Hizmet güvenilirliği mühendisi (SRE) uyarı seviyesini ve teknik müdahale yolunu seçer. Süreç ayakta olsa bile ödeme sonucu doğrulanamıyorsa işlemi başarılı saymaz. Son temas zamanını bağlantı garantisi olarak kullanmaz. Eksik veriye sıfır satış yazmaz. Müşteri iletişimini desteğe bırakır.

**Ürün önerisi.** Şube ekranında “Son veri 4 dakika önce”, “3 işlem eşitleme bekliyor” ve “1 ödeme sonucu belirsiz” bilgilerini ayrı gösterin. Bir şubede aynı ağ kesintisinden doğan uyarıları tek olayda birleştirin. Yeniden eşlenen cihazın eski bağlantı saatini devralmadığını kontrol edin.

**Kabul provası.** İki deneme kasasından yalnız birinin bağlantısını kesin. Açık şubede üç dakika haber alınamazsa dördüncü dakika dolmadan tek uyarı oluşmalı. Ağ geri geldiğinde bekleyen iş varsa uyarı kapanmamalı. Kapalı şubede planlı cihaz kapanışı aynı uyarıyı üretmemeli.

### 2. Kapasite ve performans

**Girdi ve teslim.** Yoğun saat sipariş sıklığını, açık adisyonları, terminal sayısını, menü büyüklüğünü ve eşitleme kuyruğunu ayrı ölçer. İstek türü başına gecikme dağılımı, hata oranı, işlemci, bellek, bağlantı havuzu ve bekleme sürelerini birlikte raporlar. Sonuçlara veri hacmi, sürüm ve test ortamı eklenir.

**Karar ve sınır.** Kapasite Lideri bir sonraki pilot grubunun büyüklüğünü önerir. Kasa işlemlerini korumak için toplu rapor, fotoğraf üretimi ve geçmiş aktarımını yavaşlatmayı önerebilir. Ödeme doğrulamasını, hesap ayrımını veya denetim kaydını hız kazanmak için atlayamaz. Salt okunur bir çağrının hızından satış kapasitesi çıkaramaz.

**Ürün önerisi.** Panel, büyük içe aktarmalarda yoğun saatleri işaretlesin. Şube sorumlusu başlangıç zamanını seçsin. Kasa gecikmesi eşiği aşılırsa aktarım son doğrulanmış satırdan durabilsin. Devam ettiğinde aynı kaynak fişi ikinci kez yazılmasın.

**Kabul provası.** Ayrılmış ortamda önce tek kasayı, sonra dört ve sekiz eşzamanlı istemciyi ölçün. Her aşamada aynı menü ve şube politikaları kullanılsın. Bir sonraki aşamada bağlantısı geri gelen kasanın kuyruğunu ekleyin. Her koşuda satış, iptal, iade ve gün sonu sonuçlarını beklenen tekil işlem listesiyle karşılaştırın. Kayıp veya mükerrer kayıtta yükü artırmayı bırakın.

### 3. Olay yönetimi ve saha koordinasyonu

**Girdi ve teslim.** Destek talepleri, otomatik uyarılar ve saha gözlemlerini tek olay numarasına bağlar. İlk etki, fark edilme, ilk müdahale, güvenli geçiş ve doğrulanmış düzelme saatlerini ayrı tutar. Her açık kararın sahibini ve bir sonraki haber saatini kaydeder.

**Karar ve sınır.** Nöbetçi etkiye göre ilk sınıflandırmayı yapar. Kritik şüpheyi kesin kanıt beklemeden yükseltir. Teknik ekip iletişimde daha önce doğrulanmamış bir nedeni açıklamaz. Olay koordinatörü kendi başına ödeme iadesi yapamaz veya müşteri adına veri açamaz.

**Ürün önerisi.** Destek talebinde “Kesintiyi bildir” seçeneği sürümü, terminalin takma adını, son başarılı işlem saatini ve bekleyen iş türlerini kullanıcıya önizletsin. Müşteri hangi tanı bilgilerinin gönderileceğini görsün. Panel erişilemezse telefonla açılan kayıt aynı numarayla sisteme aktarılabilsin.

**Kabul provası.** Panel erişimini test cihazında devre dışı bırakın. Vardiya sorumlusu önceden doğrulanan kanaldan destek kaydı açabilmeli. İkinci işletmenin talebi aynı teknik olaya bağlandığında her müşteri yalnız kendi yazışmasını görmelidir. Vardiya değişiminde devralan kişi bekleyen ödemeyi ve bir sonraki karar saatini söyleyebilmelidir.

### 4. Ürün güvenliği ve mahremiyet

**Girdi ve teslim.** Platformun erişim matrisi, dış anahtar kapsamları, destek izinleri ve kişisel veri alanlarını inceler. Yetki reddi senaryolarını, anahtar iptal testini, günlük maskeleme denetimini ve olay kanıtlarının kimlerce görülebileceğini tanımlar. Müşteri verisine dokunmadan sentetik örneklerle çalışır.

**Karar ve sınır.** Güvenlik Lideri hesaplar arası erişim şüphesinde en dar etkilenen yolu geçici olarak kapatma yetkisine sahiptir. Geniş müdahaleyi olay komutanıyla koordine eder. Platform ekibi kalıcı düzeltmeyi hazırlar. Kişisel veri ihlaline ilişkin yasal değerlendirme ve bildirim kararı yetkili hukuk ve veri sorumlularına gider.

**Ürün önerisi.** Destek erişimleri için süre, amaç, izinli şube ve işlemi başlatan kişi tek ekranda görülsün. Yetki sona erdiğinde açık sekmelerdeki izin de yeniden doğrulansın. Destek talebinde müşteri kimliği, telefon, ham arama kaydı, erişim anahtarı ve kart bilgisi yerine anonim olay ve istek numaraları kullanılsın.

**Kabul provası.** Test hesabında yalnız bir şube için süreli okuma izni verin. İkinci şube ve ikinci hesap reddedilmeli. İzin iptal edildiğinde sonraki okuma da reddedilmeli. Denetim kaydında işlemi yapan kişi, kapsam ve neden bulunmalı. Uygulama, ters vekil ve hata bildirim kayıtlarını örnek gizli değerlerin sızması açısından ayrı kontrol edin.

### 5. İş sürekliliği ve kurtarma

**Girdi ve teslim.** Veritabanı, yüklenen dosyalar, şifreleme anahtarları, müşteri ayarları, cihaz profilleri ve dış sağlayıcı hareketleri için ayrı kurtarma envanteri tutar. Her öğenin nereden, kimin yetkisiyle ve hangi sırayla geri döneceğini kaydeder. Yedek alınan saat ile gerçekten geri getirilebilen son işlemin saatini ayrı gösterir.

**Karar ve sınır.** Kurtarma Lideri en son doğrulanmış kopyayı ve dönüş sırasını önerir. Olay komutanı onaylamadan eski kopya çalışan sisteme yazılmaz. Kurtarma sırasında dış bildirimler, tahsilat ve kurye çağrıları kapalı tutulur. Şube cihazındaki bekleyen işlerle sağlayıcı sonuçları eşleşmeden otomatik yeniden gönderim yapılmaz.

**Ürün önerisi.** “Son kurtarma provası” görünümü veritabanı, dosyalar ve şifreli örnek kayıt için ayrı sonuç göstersin. Veritabanı açılırken menü fotoğrafı okunamıyorsa sonuç kısmi olmalı. Kurulum anahtarları gösterilmemeli. Müşteri yöneticisine yalnız kendi hesabının hizmet sonucu yansıtılmalı.

**Kabul provası.** İzole ortamda test veritabanını ve dosya kopyasını geri yükleyin. Örnek şifreli alanı çözün. İki hesap arasında erişim denetimini tekrarlayın. Kesintiden hemen önce ve hemen sonra işlenmiş fişleri, iadeleri ve bekleyen kuyrukları karşılaştırın. Kaynağı bilinmeyen fark varsa kullanıma dönüşü onaylamayın.

## Örnek olay · Ağ kesintisinde onaylanan ödeme

Örnek senaryoda banka benzetimi bir test tahsilatını kabul ediyor. Kasa yanıtı almadan bağlantı kesiliyor. Aynı anda ikinci test terminalinde yeni sürüm uyarısı görünüyor. Şube sorumlusu müşteriden yeniden ödeme alınmasını önlemek istiyor.

| Zaman | Yapılacak iş | Komuta, kanıt ve çıkış koşulu |
| --- | --- | --- |
| İlk 2 dakika | Kasiyer aynı ödeme için ikinci işlem başlatmaz. Şube sorumlusu sürüm geçişini bekletir. | Adisyon ve ödeme denemesi numarasıyla tek olay açılır. Kasa kapatılmaz, profil silinmez. |
| İlk 5 dakika | Destek çözümsüz ödemenin tek kasayla sınırlı olup olmadığını kontrol eder. Çift çekim şüphesinde doğrudan P0 açar. | Firma sahibi komutayı aldığını kaydeder. Teknik müdahale Güvenilirlik Direktörüne, şube iletişimi desteğe geçer. |
| İlk 15 dakika | SRE son başarılı isteği ve eşitleme kuyruğunu bulur. Ödeme ekibi aynı işlem kimliğiyle sağlayıcı sonucunu sorgular. | Finans test sağlayıcısında tek tahsilatı görür. Sonuç belirsizse yeniden çekim veya otomatik iade yapılmaz. |
| Bağlantı dönüşü | Platform ve POS ekipleri mevcut işlemin durumunu doğrular. Kontrol şubesinde değişiklik olmadığını sınar. | Tek kabul, tek kasa kaydı, açıklanamayan fark sıfır kuruş. Kuyruktaki her işin sonucu bilinir. |
| Kontrollü açılış | Önce tek test kasasında deneme siparişi ve kapanış yapılır. Sürüm geçişi ayrı kararla açılır. | Finans ve saha sorumlusu sonuçları imzalar. Olay komutanı geçici önlemin kaldırılmasına karar verir. |
| Ertesi iş günü | Olay koordinatörü zaman çizelgesini ve kaçan kontrolleri inceler. | Her düzeltmenin sahibi, tarihi ve hatayı yeniden üreten kabul testi vardır. |

**Örnek müşteri güncellemesi**

> Deneme kasasındaki son ödemenin sonucunu kontrol ediyoruz. Aynı adisyon için tekrar ödeme almayın ve kasayı açık bırakın. Diğer terminaldeki güncellemeyi bekletin. En geç 15 dakika içinde tekrar bilgi vereceğiz.

## Komuta devri ve kapatma

[Pilot kriz rehberindeki](../kriz-ve-destek.md) sınıflandırma ortak referanstır. P0 için ilk yanıt hedefi beş dakika, güncelleme aralığı 15 dakikadır. P1 için ilk yanıt 15 dakika, güncelleme aralığı 30 dakikadır. P2 ve P3 destek ekibinin normal sırasına girer. Etki büyüdüğünde süre dolmasını beklemeden öncelik değişir.

- **İlk sorumlu** olay numarası, kapsam, kaç terminalin etkilendiği, belirsiz işlemler, son güvenli sürüm ve devredeki geçici önlemi yazar. Komutayı alan kişi adıyla ve saatiyle kabul edene kadar ilk sorumlu koordinasyonu sürdürür.
- **P0 komutanı** firma sahibidir. Ulaşılamıyorsa vardiya öncesi yazılı olarak belirlenmiş vekil çağrılır. Güvenilirlik Direktörü teknik ekipleri yönetir. Destek, her işletmeyle kendi kanalı üzerinden iletişim kurar.
- **Vardiya devrinde** yeni sorumlu açık kararları, yasaklanan işlemleri ve bir sonraki bilgilendirme saatini geri okur. İkinci bir paralel komuta kurulmaz.
- **Kapatma için** teknik kontrollerin yanında işlemin iş sonucu doğrulanmalıdır. Para olayında finansın, veri olayında güvenlik ve veri sahibinin, saha kesintisinde şube sorumlusunun onayı kaydedilir. Bir uyarının susması tek başına kapanış gerekçesi olamaz.

## Ölçüm kuralları

Dönem, şube, istemci sürümü ve örnek adedi her raporda yazılır. Sıfır payda “ölçülmedi” olarak kaydedilir. Bir şubedeki veri veya para kaybı diğer şubelerin yüksek başarı oranıyla gizlenmez.

| Ekip | Formül | İlk hedef ve karar |
| --- | --- | --- |
| SRE | Kullanılabilirlik = doğru yanıt alınan geçerli deneme sayısı / toplam geçerli deneme sayısı × 100 | Açık vardiyada haftalık %99,9 önerilir. Beklenen retler ve izlenmeyen süre ayrıca raporlanır. |
| Kapasite | p95 = küçükten büyüğe sıralanan n yanıtın yukarı yuvarlanan 0,95 × n sırasındaki süre | Aynı yerel testte sekiz eşzamanlı başarılı yetki okuması için 150 ms önerilir. Aşılırsa grup büyütülmez. |
| Olay yönetimi | İlk yanıt süresi = ilk insan yanıtı − ilk ihbar. Hizmete dönüş süresi = doğrulanmış düzelme − ilk etki. | P0 ilk yanıtı en fazla beş dakika. Her P0 tek başına incelenir. |
| Güvenlik | Yetkisiz başarı sayısı = kapsam dışı olduğu halde veri veya işlem sonucu veren istek adedi | Sıfır. Bir olayda erişim yolu sınırlandırılır ve P0 açılır. |
| Kurtarma | Veri kaybı süresi = kesinti anı − geri getirilen son doğrulanmış kayıt anı. Kurtarma süresi = doğrulanmış açılış − kesinti anı. | Pilot için önerilen veri kaybı üst sınırı 15 dakika, kurtarma süresi 60 dakikadır. Tahsilatlarda açıklanamayan fark her koşulda sıfır olmalıdır. |

Günlük veritabanı kopyası tek başına 15 dakikalık veri kaybı hedefini karşılayamaz. Bu hedef için sunucu dışı sürekli günlük arşivleme, belirli bir ana dönüş, anahtar erişimi ve gerçekçi veri hacmiyle tatbikat gerekir. Bu yetenekler doğrulanana kadar müşteriye yalnız ölçülmüş kurtarma sonucu bildirilir.

## 30, 60 ve 90 günlük teslimler

| Ekip | İlk 30 gün | 60. güne kadar | 90. güne kadar |
| --- | --- | --- | --- |
| SRE | Açık şubeleri ve veri kaynaklarını sayar. Her uyarıya sorumlu atar. | Kesinti, eski veri ve belirsiz ödemeyi ayrı izler. | Üç vardiyadaki gereksiz uyarıları ve kaçan olayları karşılaştırır. |
| Kapasite | Şube yetki ölçümünü tekrarlayıp ortamı kaydeder. | Satış, iade, mutfak ve eşitleme içeren karma test yapar. | İki kat yoğunluk provasından sonra desteklenebilir terminal sayısını kanıtıyla önerir. |
| Olay yönetimi | Birincil ve yedek sorumluyu, çağrı zincirini ve bildirim örneklerini oluşturur. | Panel kapalıyken devir ve iletişim provası yapar. | Önceki tatbikattaki açıkları yeniden sınar. |
| Güvenlik | Rol, şube, destek erişimi ve servis anahtarı envanterini çıkarır. | İptal, hesap değiştirme ve kayıt maskeleme testlerini sürüm kontrolüne ekler. | İkinci bir ekiple izole hesap ayrımı provası yapar ve kalan riski imzaya sunar. |
| Kurtarma | Veritabanı, dosyalar, anahtarlar ve cihaz kuyrukları için sahip atar. | İzole sunucuda geri yükleme ve mutabakat sürelerini ölçer. | Kaynak sunucunun kullanılamadığı bir tatbikat yapar. Ölçülen kayıpla önerilen hedef arasındaki farkı kapatır veya açıkça bildirir. |

## Kanıt envanteri ve açık işler

| Mevcut kanıt | Karar için anlamı | Sonraki zorunlu doğrulama |
| --- | --- | --- |
| [Sağlık denetimleri](../../apps/api/src/health/health.controller.ts) ve [şube sağlık görünümü](../../apps/api/src/platform/pos-health.controller.ts) | Süreç, veritabanı erişimi, yapılandırma ve son temas bilgileri ayrı izlenebilir. | Aracı servis yapılandırması canlı sağlayıcıya erişimi kanıtlamaz. Test sağlayıcısında uçtan uca sipariş gerekir. |
| [Yerel ölçüm](../../apps/api/test/branch-runtime-scale.md) | Sekiz eşzamanlı okumada 210 başarılı isteğin p95 değeri 95,20 ms oldu. 30 beklenen erişim reddi doğrulandı. | İnternet, donanım ve yazma yükü için ayrı ölçüm gerekir. |
| [Ödeme yarışı](../../apps/api/test/pos-payment-concurrency.e2e-spec.ts) ve [çevrimdışı tekrar](../../apps/api/test/pos-offline-replay.e2e-spec.ts) | Tekil işlem ve eşitleme denetimlerinin otomasyon dayanağıdır. | Banka ve ÖKC test ortamında belirsiz sonuç provası gerekir. |
| [İstek kaydı](../../apps/api/src/observability/request-log.ts) ve [hesap ayrımı](../../apps/api/test/rls-coverage.e2e-spec.ts) | İstek kimliğiyle iz sürme ve veri tabanı ayrımı için denetimler vardır. | Ters vekil, destek kanalı ve hata raporları ayrıca incelenmelidir. |
| [Yedekleme rehberi](../yedekleme.md) ve [yerel kurtarma betiği](../../scripts/rehearse-backup.mjs) | İzole geri yükleme provası yapılabilir. | Mağaza büyüklüğünde şifreli dosya, anahtar ve sunucu dışı kopya birlikte sınanmalıdır. |

[Platform ekibi](03-platform.md) kalıcı teknik düzeltmeyi, [operasyon](02-operasyon.md) güvenli saha akışını, [finans](06-finans.md) mutabakatı teslim eder. Güvenilirlik Direktörü bu üç kanıtı olay kaydında buluşturur ve tekrar testinin sonucunu takip eder.
