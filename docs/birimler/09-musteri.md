# 09 · Müşteri Başarısı ve Saha Hizmetleri Direktörlüğü

**Görev** — İşletme sahibinin hesabını kendi panelinden kurabildiğini, yeni bir çalışanın bağımsız sipariş alabildiğini ve vardiya sorumlusunun hata olduğunda işlemi tekrarlamadan güvenle durdurabildiğini göstermek. Satış sonrası sorumluluk ilk eğitimde bitmez. Müşterinin bir sonraki vardiyada ve yenileme döneminde ihtiyacı olan işlerin takibini de kapsar.

**Hesap veren** — Müşteri Başarısı Direktörü. Her şubede adı belli bir kurulum sorumlusu, işletme tarafında bir kabul yetkilisi ve yedekleri olmalı. Teknik olay sırasında müşteri iletişimi tek elde kalır. Satış, teknik destek veya saha servisi arasında dolaşan talebin müşteriye dönme sorumluluğunu ilk atanan müşteri yöneticisi taşır.

Bu tüzük önerilen işleyiştir. Son bölümde kaynak kodda görülebilen araçlar ve elle izlenecek işler ayrılmıştır. Süreler pilot iç hedefidir. Kesintisiz nöbet veya sözleşmeli çözüm süresi vaat edilmez.

## 1. Alt birimler ve karar yetkisi

| Alt birim | Karar verebildiği alan | Teslimi ve yetki sınırı |
| --- | --- | --- |
| Satış devri ve müşteri planı | Eksik keşif kaydını satışa geri gönderir, öncelikli kullanım senaryolarını müşteriyle belirler | Onaylı kapsam ve açık bağımlılık listesi. Sağlayıcı adına lisans veya tarih sözü veremez |
| Kurulum ve veri geçişi | Anonim örnekle prova sırasını belirler, uyumsuz aktarımları durdurur | Kaynak ile hedefin mutabakat çizelgesi. Müşteri verisine kendiliğinden erişim veya canlıya yazma hakkı yoktur |
| Eğitim ve benimseme | Rol bazında uygulama sınavı yapar, ek eğitim önerir | Görev sonuçları ve anlaşılmayan adımlar. Katılımı başarı kabul etmez |
| Donanım ve saha servisi | Cihaz envanteri, uygun yedek yol ve servis randevusu | Bağlantı şeması, cihaz etiketi ve test çıktısı. Mühürlü cihaz, banka ve mali cihaz işlemleri yetkili servise gider |
| Destek masası | Talebi sınıflandırır, ilk güvenli adımı iletir, uzman ekibe devreder | Olay zaman çizelgesi ve teyitli sonuç. Kimlik veya ödeme bilgisi istemez |
| Müşteri sürekliliği | Kullanım kaybını araştırır, iyileştirme planı ve yenileme görüşmesi yürütür | İşletmeyle kabul edilmiş bir hedef ve takip tarihi. İndirim, borç silme veya sözleşme feshi kararı vermez |

### Kim son sözü söyler?

| Karar | Hazırlayan | Onaylayan veya son karar | Uygulama ve kontrol |
| --- | --- | --- | --- |
| Satış kapsamının devri | Satış sorumlusu | Müşteri yöneticisi ve yetkili müşteri | Eksik kalemler sahibine ve tarihe bağlanmadan kesin geçiş tarihi verilmez |
| Hesap, fatura ve şube sınırı | Kurulum ve [franchise ekibi](04-franchise.md) | Yetkili müşteri, finans ve gerektiğinde hukuk | Hesap ve şube eşlemesi okunarak doğrulanır |
| Menü, içerik, alerjen ve fiyat | Kurulum uzmanı taslak oluşturur | Ürün içeriğinde işletme ve mutfak sorumlusu, vergi ve mali tutarda müşteri finansı | Yetkili müşteri panelden kaydeder. Farklı porsiyon ve ekstralar örneklenir |
| Eski verinin aktarımı | Veri geçiş uzmanı | Veriyi kullanmaya yetkili müşteri ve veri sorumlusu | Kaynak raporun sahibi ile hedefi kontrol eden kişi ayrılır. Uyuşmazlıkta aktarım durur |
| Donanım kabulü | Saha teknisyeni | Şube sorumlusu, mali cihazlarda ayrıca yetkili servis | Fiziksel sonuç ve işlem kaydı karşılaştırılır |
| Uzaktan yardım | Talebi alan destekçi | Doğrulanmış müşteri yetkilisi, her müdahale için ayrı kapsam | Teknik görüntüleme, ayar izni ve cihaz denetimi ayrı ayrı açılır ve kapatılır |
| Üretime geçiş | Kurulum sorumlusu ve bağımsız kalite ekibi | İşletme yetkilisi ve sağlayıcının sürüm sorumlusu birlikte | Kalite engeli, belirsiz ödeme veya veri ihlali şüphesi varsa hiçbiri geçişi tek başına açamaz |
| Olay kapanışı | Teknik çözüm sahibi | Etkilenen işlemi doğrulayan şube yetkilisi, kritik olayda olay yöneticisi | Deneme sonucu, kalan iş sayısı ve sonraki kontrol kaydedilir |
| Yenileme veya ayrılma | Müşteri yöneticisi | Sözleşme tarafı ve mali konularda finans | Yetkili hesap sahibi abonelik adımını tamamlar. Ayrılma talebi memnuniyet görüşmesine bağlanmaz |

Bu roller personel planıdır. Üründe sağlayıcı tarafında `SUPPORT`, `OPERATIONS` ve `ADMIN` bulunur. Eğitimci veya satış temsilcisine sırf görevi nedeniyle teknik yönetim oturumu verilmez. Her çalışan kendi kimliğiyle çalışır. Görevlendirme bitiminde açık oturumlar ve bağımsız müşteri üyelikleri ayrı incelenir.

## 2. Satıştan bağımsız kuruluma

**Karaali denemesinin sınırı.** Şubenin gerçek siparişleri ve tahsilatları GoPOS’ta kalır. Deneme farklı cihaz ve yalıtılmış hesapta, örnek menü, kurgusal müşteri ve izinli test işlemleriyle yürütülür. Şubenin mevcut mağaza bağlantıları, otomatik sipariş kabulü, yazıcısı veya Caller ID rolü değiştirilmez. Deneme sitesine gerçek veri, banka bilgisi, API anahtarı veya mağaza parolası girilmez.

### A. İlk görüşme ve devir

Satış sorumlusu ve kurulum sorumlusu işletmeciyle tek görüşme yapar. İşletmeciye yoğun saatte bir siparişin gelişinden kapanışına kadar nasıl ilerlediğini anlattırırlar. Paket, salon, gel-al, telefon, kurye ve geri ödeme yolları ayrı ele alınır. Mevcut uygulamanın hangi adımda kullanıldığı, bir hata olduğunda kimin karar verdiği ve önceki sisteme dönüş yolu kaydedilir.

| Devir kaydı | Asgari içerik | Eksikse yapılacak iş |
| --- | --- | --- |
| Ticari kapsam | Hesap, şube, seçilen özellikler, ücretli sınır, deneme bitişi ve muhatap | Satıştan yazılı kapsam istenir. Denemede açık özellik sözleşmeye eklenmiş sayılmaz |
| Başarı tanımı | İşletmenin kendi sözcükleriyle en önemli üç görev ve ölçülebilir bitiş koşulu | Kurulum sorumlusu örnek görev gösterir, müşteri seçer |
| Dış bağımlılıklar | Eski POS, dışa aktarım biçimi, her yemek platformu, banka, ÖKC, yetkili servis ve test erişimi durumu | Her bağlantıya sorumlu ve izlenecek tarih atanır. Sağlayıcı onayı bekleyen kalem ayrı görünür |
| Saha ve vardiya | Cihaz, sürüm, yazıcı yolu, ağ, vardiya başlangıcı, yoğun saat ve bakım aralığı | Fiziksel keşif veya müşteri eşliğinde görüntülü kontrol planlanır |
| Yetki ve güvenlik | Doğrulanmış temsilci, destek için kayıtlı kanal, izinli veri sınıfları ve saklama kararı | Yetki netleşene kadar yalnız anonim örnek kullanılır |

Kayıtta her vaat “depoda mevcut”, “test ortamında doğrulandı”, “müşteri cihazında doğrulandı” veya “dış onay bekliyor” olarak işaretlenir. Her işaretin yanında tarih, sürüm ve kanıt bulunur. Bu sınıflama önerilen devir formudur.

### B. Müşterinin panelden kurulum provası

1. İşletmeci kendi hesabıyla giriş yapar. Şube kapsamı ve gerekli `POS_MANAGE` izni doğrulanır. `/panel/satis-ekrani/kurulum` adresinde doğru şubeyi seçer. Eğitimci işlemi devralmadan izler.
2. İşletmeci salon, paket veya her ikisini seçtiği çalışma planına göre düzenler. Kendi kuryesi yoksa kurye atama adımını, süre istemiyorsa hazırlık süresi sorusunu kapatmayı dener. Yetkisiz çalışanın yönetim ayarını göremediği kontrol edilir.
3. Örnek menüyü elle veya kurulum asistanının izin verilen yöntemleriyle taslak haline getirir. Ürün, fiyat, KDV, porsiyon, ekstra ve içerik kontrolü yapılır. Sıfır fiyat, eksik fiyat ve açık fiyat ayrı değerlendirilir. Bir ürünün görseli değiştirildikten sonra POS ve QR menü görünürlüğü ayrı doğrulanır. Yapay zekâ erişimi yoksa manuel kurulumun devam edebildiği sınanır.
4. Eski sistem verileri için müşteri ve adres dosyası, geçmiş satış ve ürün aktarımı ayrı yürütülür. Önce tek kapanmış gün ve küçük anonim örnek kullanılır. Kaynak iş günü sınırı, para birimi, fiş adedi, net satış, vergi, iptal, indirim, iade ve ödeme türleri karşılaştırılır. Aynı örneğin ikinci uygulanışı yeni kayıt üretmemeli. Uyumsuz satırların sayısı ve nedeni kayda geçer.
5. Görevli terminali doğru şubeye eşler. Kişisel PIN ile yeniden giriş, fiyat, ürün notu, masa veya paket, mutfak, ödeme ve kesinti provasını yürütür. Şube seçimi yanlışsa çalışmayı durdurur. Yeniden eşleme öncesi bekleyen işlemleri ve cihazın bağlı olduğu şubeyi doğrular.
6. Saha sonuçları şube bazında işaretlenir. Eğitimci müdahale ettiyse adım “yardımlı” sayılır ve farklı bir örnekle tekrarlanır. Son gözlemde işletmeci kurulum rehberini kullanabilir. Destekçi fareyi veya klavyeyi kullanamaz.

**Kaynak mutabakatı örneği.** Kaynakta 124 fiş ve 42.150,00 TL net satış, hedefte 124 fiş ve 42.149,99 TL varsa bir kuruş açıklanamayan fark bulunur. Test başarısızdır. Önce yuvarlama, indirim dağılımı, iptal işareti ve iş günü sınırı incelenir. Hedefe elle düzeltme satırı girerek eşitlik sağlanmaz. Fiş toplamları eşleşse bile müşterinin adresi veya kimliği otomatik eşleşmiş kabul edilmez.

### C. Kabul koşulları

Kodda zorunlu saha kontrolleri giriş, fiyat, ödeme ve iade, kesintiden dönüş, gün sonu ve eski sisteme dönüş adımlarıdır. Müşterinin kullanacağı mutfak, yazıcı, ÖKC, geçmiş veri, müşteri aktarımı, arayan kimliği, kurye ve dört sipariş kanalı ayrıca kapsam listesine alınır. Kodun isteğe bağlı bıraktığı bir kontrol, müşteri o işlevi kullanacaksa saha kabulünde zorunlu tutulur.

Her kapsam içi kalem için sürüm, cihaz etiketi, zaman, beklenen sonuç, gözlenen sonuç, kanıt ve kontrol eden kişi kaydedilir. “Kullanılmıyor” yalnız gerçekten kapsam dışı bir özellik için seçilir. Sağlayıcı yanıtı beklenen kanal “bekliyor” kalır. Test ortamında işaretlenen başarı gerçek mağazada mali cihaz veya sağlayıcı sertifikası yerine geçmez. Kasa sürümü, cihaz, fiyatlandırma veya eşleme değiştiğinde etkilenen kontroller yeniden yapılır.

## 3. Eğitim ve donanım kabulü

| Rol | Uygulama görevi | Başarı ve hata halinde tekrar |
| --- | --- | --- |
| Garson | Aynı üründen iki adet alır, birini soğansız yapar, notu değiştirir ve doğru masaya gönderir | İki ayrı hazırlama talimatı doğru istasyona birer kez ulaşır. Ürün seçimi ve not düzenleme karışıyorsa gözlem ürün ekibine gider |
| Kasiyer | Deneme satışını böler, bir ödemeyi iade eder, sonucu belirsiz işlemde durur | Net tutarı kuruşuna açıklar ve belirsiz işlemde tekrar tahsilat başlatmaz |
| Mutfak ve paket | Notlu siparişi hazırlar, iptali görür, sıcak ve soğuk parçaları tek teslimde sayar | Fiziksel üretim bir kez yapılır. Yazıcı kesilince aynı işin başka istasyonda basılıp basılmadığı kontrol edilir |
| Kurye sorumlusu | Deneme atamasını geri alır, yeniden atar ve teslim tutarını doğrular | Boşa çıkan ve teslim alan kurye birbirine karışmaz. Ödenmiş sipariş ikinci kez tahsil edilmez |
| Şube yöneticisi | Terminali yeniden açar, personel kapsamını kontrol eder, gün sonunu kapatır ve örnek destek talebi oluşturur | Yanlış şubeyi fark eder, açık işleri açıklar ve kimlik bilgisi paylaşmadan arızayı tarif eder |
| Hesap sahibi | Kurulumdan kalan işi bulur, yetki verir ve geri alır, destek erişimini bitirir | İşlemden sonra erişim ve fiili ayar değerini ayrı doğrular |

İlk eğitimden sonraki vardiyada farklı ürünlerle ikinci deneme yapılır. Görev süresi, yanlış dokunuş ve yardım sayısı kaydedilir. Altı kişinin aynı adımda takılması halinde altı ayrı eğitim sorunu açmak yerine ortak ekran sorunu ürün ekibine iletilir. Her kritik görevde sıfır güvenlik hatası gerekir.

**Cihaz kartı** işletim sistemi ve sürümü, uygulama sürümü, donanım modeli, bağlantı türü, şube etiketi, son test zamanı, servis muhatabı ve yedek yolu içerir. Parola veya eşleme kodu saklanmaz.

| Donanım | Yerinde prova | Sorunda devralan |
| --- | --- | --- |
| Dokunmatik Windows, Mac, tablet | Not alanı, tek klavye, ekran dönüşü, yeniden açılış, bekleyen sipariş ve bağlantı kesintisi | Kullanım sorunu eğitimciye, yinelenen kayıt veya ekran kilitlenmesi ürün ve teknik ekibe |
| Mutfak ve kasa yazıcısı | Örnek çıktı, doğru istasyon, Türkçe karakterler, bağlantı kesilmesi ve geri dönüşte fiziksel tek baskı | Saha teknisyeni yazıcı kuyruğunu ve kâğıdı kontrol eder. Sonuç bilinmiyorsa körlemesine yeniden basmaz |
| ÖKC ve kart terminali | İzinli cihazda ödeme, iptal, iade ve geciken yanıt. Banka sonucu, mali belge ve kasa kaydı karşılaştırılır | Yetkili servis ve finans. Belirsiz işlem ayrılır, yeniden çekim yapılmaz |
| Android arayan kimliği | Ayrı test telefonu, izinli numara, tek çağrı, bağlantı kaybı ve eşlemeyi kaldırma | Teknik destek. Canlı varsayılan telefon uygulaması ve şube telefonu değiştirilmez |
| Dış sipariş ve kurye | Her sağlayıcı için ayrı test siparişi, durum dönüşü, iptal, yinelenen bildirim ve kesinti | [Ekosistem ekibi](05-ekosistem.md). Sağlayıcı test yetkisi yoksa gerçek mağazada deneme yapılmaz |

Cihaz değişiminde eski cihazın bekleyen işleri sayılır, eşlemeleri ve erişimi iptal edilir, teslim zinciri imzalanır. Yeni cihazda doğru şube ve ilk işlem tekrar doğrulanır. Eski cihazın son başarılı bağlantısı yeni fiziksel cihazın çalıştığını kanıtlamaz.

## 4. Destek seviyeleri, olay yönetimi ve uzaktan erişim

**L1 destek masası** ihtiyacı sınıflandırır, kayıtlı kişiyi doğrular, açıklama ve ilk güvenli adımı sağlar. **L2 uygulama ve saha uzmanları** sürüm, eşleme, kuyruk, cihaz ve entegrasyonu inceler. **L3 mühendislik ve ilgili dış sağlayıcı** yinelenen hata, veri bozulması, bağlantı protokolü veya mali cihaz sorununu çözer. Bu seviyeler uzmanlık alanıdır. Olay önceliği ayrıca belirlenir. Kritik durumda L1’in tüm kontrolleri bitirmesi beklenmez.

| Öncelik ve örnek | Önerilen ilk insan yanıtı | Sonraki bilgi | Sorumlu |
| --- | --- | --- | --- |
| P0 · Başka hesap verisi, kayıp veya çift çekim şüphesi, bütün kasalarda satış durmuş | 5 dakika | 15 dakikada bir | Firma sahibi yönetir. Teknik sorumlu sınırlar, destek müşteriyi bilgilendirir |
| P1 · Tek şube satış yapamıyor, kart sonucu belirsiz, mutfağa sipariş düşmüyor | 15 dakika | 30 dakikada bir | Teknik destek ve şube sorumlusu. Kayıp şüphesi doğarsa P0 |
| P2 · Yedeği doğrulanmış tek yazıcı arızası, Caller ID veya asistan sorunu | 4 çalışma saati | Her iş günü | Teknik destek, gerektiğinde operasyon veya saha servisi |
| P3 · Eğitim, kullanım sorusu ve öneri | 1 iş günü | Kararlaştırılan tarihte | Müşteri başarısı, talep kutusundaki yanıt için teknik destek |

Bu süreler [ortak kriz planındaki](../kriz-ve-destek.md) pilot hedefleridir. Planlı pilot vardiyasının başında ve sonunda nöbetçi isimleri ve erişilebilir saatler doğrulanır. Mesai dışında gelen bildirimler rapordan çıkarılmaz. Alınma zamanı ve çalışma takvimine göre geçen süre ayrı yazılır.

### Destek kaydının yaşamı

1. `SUPPORT_CREATE` yetkili müşteri `/panel/destek` üzerinden kayıt açar. Panel erişilemiyorsa önceden doğrulanan kanal kullanılır. Sonradan aynı olay numarasıyla kayıt tamamlanır. Sağlayıcı tarafında yetkili teknik ekip `/yonetim/destek` üzerinden yanıtlar.
2. Hesap, şube, cihaz etiketi, yerel saat, sürüm, olay türü, son başarılı adım, açık işlem adedi ve güvenli yedek yol kaydedilir. Ekran görüntülerinde isimler, numaralar, adresler, kart bilgisi ve oturum verileri maskelenir.
3. Destek görevlisi etkilenen işlemi durdurur, müşteriye bir sonraki haber zamanını verir ve uzmanı atar. Devir, yeni sorumlunun teslimi teyit ettiği anda tamamlanır. Yanıtlanmış fakat çözülmemiş talepler vardiya listesinde kalır.
4. Teknik ekip mümkünse aynı sürüm ve örnek veride hatayı yeniden üretir. Sağlık ekranındaki son temas, çıktı ve bekleyen ödeme sayaçları zamanlarıyla okunur. Sağlayıcı ayarı bulunması canlı bağlantı kanıtı sayılmaz. Son çağrının eski olması telefonun çevrimdışı olduğunu tek başına göstermez.
5. Düzeltmeden sonra aynı işlem ve bir komşu senaryo denenir. Şube fiziksel sonucu teyit eder. Açık iş sayısı, mali fark ve yinelenen kayıtlar kontrol edilir. Sorun yeniden yazıldığında aynı kaydın geçmişi korunur.

**Örnek ilk yanıt**

> Kart işleminin sonucu henüz kesinleşmedi. Aynı tutarı tekrar çekmeyin. Şube sorumlunuzla banka sonucunu ve kasa kaydını karşılaştırıyoruz. Sonuç değişmese de saat 14.30’da bilgi vereceğiz.

### Müdahale sınırları

- Önce şube sağlık bilgisi okunur. Daha geniş inceleme gerekiyorsa `SUPPORT` veya sağlayıcı `ADMIN` gerekçe ve süreyle salt okunur görünüm açabilir. Üst sınır 60 dakikadır. Görünüm birden fazla şubeyi içerebileceğinden yalnız talebin kapsadığı bölüm açılır. İş bitince süre sonu beklenmez.
- Paket ayarı değişecekse müşterinin o şubedeki kasa yöneticisi 15, 30 veya 60 dakikalık izin verir. `OPERATIONS` veya `ADMIN` yalnız kararlaştırılmış seçenekleri gerekçeyle günceller. Müşteri eski ve yeni değeri karşılaştırır, izni kaldırır. İzni kaldırmak ayarı geri almaz. Düzeltme gerekiyorsa güncel sürüm ve geçerli izin yeniden kontrol edilir.
- Windows Hızlı Yardım ayrı bir bağlantıdır. Doğrulanmış görüşmede müşteri ekran paylaşımını ve gerekiyorsa denetimi ayrı kabul eder. Müşteri cihazın başında kalır. Yardım oturumu ve panel oturumu ayrı kapatılır. Kalıcı veya gözetimsiz erişim kurulmaz.

## 5. Kullanımın sürmesi ve müşteri kaybının önlenmesi

İlk görüşmede mağazanın değer verdiği bir sonuç seçilir. Örneğin “ikinci vardiyada kasiyer yardım almadan gün sonunu kapatıyor”. Mesaj göndermek veya eğitimi izlemek bu sonucun yerine geçmez.

| Zaman veya sinyal | Müşteri yöneticisinin işi | Başarı kanıtı |
| --- | --- | --- |
| İlk vardiya ve ertesi gün | Açık iş sayısı, mali fark ve yardım gereken görevleri kontrol eder | Doğrulanmış kapanış ve sonraki vardiyanın sorumlusu |
| 7. gün | İşletmeciye en sık takıldığı ekranı yeniden kullandırır, eksik eğitimi uygular | Aynı görevde yardım sayısının azalması ve tekrar testi |
| 30. gün | İlk başarı hedefini, kullanılmayan modülleri ve açık sağlayıcı bağımlılıklarını işletmeciyle değerlendirir | İşletmecinin onayladığı sonuç ve bir sonraki hedef |
| İki planlı vardiyada kullanım yok veya aynı sorun yedi günde iki kez açıldı | Önce kapalı gün, mevsimsellik, eksik telemetri ve cihaz değişimini doğrular. Ardından kayıtlı yetkiliyle görüşür | Neden, çözüm sahibi ve kontrol tarihi. Otomatik satış mesajı gönderilmez |
| Yenilemeden 30 ve 7 gün önce | Yetkili muhataba güncel kapsam, gelecek dönem değişiklikleri ve açık itirazları sunar | Teklifin ulaştığı ve anlaşmazlığın kime devredildiği doğrulanır |
| Müşteri ayrılmak istiyor | Fesih yolunu açıklar. Yetkili dışa aktarımı, cihaz iadesini, erişim kapamayı ve yasal saklama kararını ilgili birimlerle planlar | Teslim kaydı, kapanan erişimler, kalan mali yükümlülük ve başvuru kanalı |

Yenilememe nedenleri ürün uyumu, güvenilirlik, dış sağlayıcı, eğitim, maliyet ve işletme kapanışı olarak ayrı incelenir. Aynı belirtiler için tek bir puanla müşteri kaybı kararı verilmez. Yeni satışlar mevcut müşteri kaybını gizlemek için elde tutma hesabına eklenmez.

## 6. Ölçüm sözlüğü

Aşağıdaki değerler pilot hipotezleridir. Haftalık rapor örnek büyüklüğünü, tarih aralığını, çalışma takvimini ve eksik ölçüm sayısını gösterir. Payda sıfırsa sonuç “ölçülemedi” olur. Örnek hesaplar ücretli müşteri raporundan ayrılır.

| Ölçü | Formül ve kaynak | Hedef ve sorumlu |
| --- | --- | --- |
| Bağımsız kurulum | Canlı yardım almadan kapsam içi tüm adımları tamamlayan ilk denemeler / başlatılan ilk denemeler. Gözlem formu, yarım kalanlar dahil | En az 10 işletmecide ≥ %80. Kurulum |
| İlk değere ulaşma | İlk doğrulanmış kapanış zamanı eksi satış devrinin kabul zamanı. Ortanca ve 90. yüzdelik, henüz kapanış yapmayanlar ayrıca | İlk 10 tamamlanmış kurulumda ortanca ≤ 7 takvim günü. Dış bekleme ayrıca raporlanır |
| Bağımsız görev başarısı | İkinci vardiyada yardımsız ve hatasız tamamlanan görev / denenen görev. Rol bazlı gözlem | En az 20 görevde ≥ %90, kritik ödeme ve veri hatası 0. Eğitim |
| Zamanında ilk yanıt | Kendi öncelik süresinde ilk insan yanıtı alan olay / süresi dolmuş veya yanıtlanmış tüm olaylar. Otomatik mesaj hariç | P0 ve P1 için %100, diğerleri ≥ %90. Destek masası |
| Tekrar açılma | Yedi gün içinde aynı nedenle tekrar açılan tekil kayıt / yedi günlük izlem süresini tamamlayan kapanmış kayıtlar | İlk 30 kayıtta ≤ %10. L2 destek |
| Cihaz tekrar arızası | Onarım sonrası 14 günde aynı hatayı veren cihaz / 14 gün izlenen onarılmış cihaz | Her tekrarda neden incelemesi. Saha servisi |
| 90 günlük ücretli müşteri devamlılığı | Başlangıçta ücretli olup 90. günde de ücretli kalan aynı hesaplar / başlangıçtaki ücretli hesaplar | İlk olgun grup başlangıç değeridir. Kapanış nedenleri ayrı gösterilir. Müşteri sürekliliği |

## 7. Direktörlüğün ilk 90 günü

**İlk 30 gün.** Satış devir formu, cihaz envanteri, eğitim örnekleri ve vardiya teslim formu hazırlanır. Karaali örneğinde işletmeciyle ilk yardımsız kurulum gözlenir. Başarısız adım gizlenmeden ürün sorumlusuna iletilir. Gerçek mağaza erişimi gerektiren bağımlılıklar açık kalır.

**31–60. günler.** İki vardiya ve farklı cihazlarda kesinti, yazıcı, belirsiz ödeme ve müşteri devri çalışılır. Aynı örnek geçmiş veri ikinci kez yüklenir. P0 tatbikatında görevliler birbirinden bağımsız olarak durdurma ve yeniden başlama gerekçesini açıklamalıdır. Teknik hata çözüldükten sonra müşterinin haberdar edilip edilmediği ayrıca denetlenir.

**61–90. günler.** Bağımsız kalite ekibi saha kayıtlarından örnek seçer. Müşteri yöneticisi elde tutma görüşmelerini ve ayrılma provasını tamamlar. Yönetim yalnız kanıtı olan özellikleri genişletir. 90 günlük ücretli grup henüz oluşmadıysa hedefi tutmuş gibi raporlamaz. Destek kapasitesi, fiili talep adedi ve olay başına aktif çalışma süresiyle yeniden planlanır.

## 8. Depo kanıtı ve henüz doğrulanması gerekenler

| İncelenen kaynak | Bugün kodda veya test tanımında görülen | Saha kanıtı veya süreç ihtiyacı |
| --- | --- | --- |
| [Kurulum rotası](../../apps/web/src/pages/pos/routes.tsx), [hazırlık kontrolleri](../../apps/api/src/pos/onboarding/readiness.controller.ts), [saha görevleri](../../apps/api/src/pos/onboarding/field-report.ts), [şube testleri](../../apps/api/test/pos-readiness.e2e-spec.ts) | Şube kapsamı, kurulum bilgileri, sürümlü saha sonuçları ve zorunlu kontroller | Müşterinin yardımsız tamamlaması, eğitim puanı ve fiziksel kabul |
| [Karaali örnek akışı](../pos-karaali-pilot.md), [GoPOS bağdaştırıcısı](../../apps/api/src/pos-hub/adapters/gopos.ts), [sipariş köprüsü](../../apps/api/src/pos/delivery/BRIDGE.md) | Aktarım ve sipariş bağlantıları için teknik yollar, deneme sınırları | Gerçek sağlayıcı izni, örnek veri eşlemesi, mali ve sipariş doğrulaması |
| [Yazıcı testleri](../../apps/api/test/pos-print-queue.e2e-spec.ts), [kart sürücüleri](../../apps/api/src/pos/card-terminal-drivers.ts) | Kuyruk, hata ve tekrar senaryoları ile kart sürücüsü sınırı | Marka, model ve sürüm bazında gerçek cihaz testi |
| [Destek uçları](../../apps/api/src/support/support.controller.ts), [destek testleri](../../apps/api/test/support.e2e-spec.ts) | Yetki, talep, yanıt, ek ve yeniden açılma davranışları | L1–L3 ataması, P0–P3 saatleri ve vardiya devri ekipçe izlenir |
| [Personel görevleri](../../apps/api/src/platform/staff.md), [görünüm](../../apps/api/src/platform/view.service.ts), [süre sınırı](../../apps/api/src/platform/platform-tokens.ts), [paket izni testi](../../apps/api/test/platform-delivery-settings.e2e-spec.ts) | Firma rollerinin ayrımı, süreli görüntüleme ve dar kapsamlı ayar izni | Müşteri kimlik teyidi, ayrı cihaz bağlantısının bitirilmesi ve müşteri teyidi |
| [Kasa sağlığı](../../apps/api/src/platform/pos-health.controller.ts), [erişim testi](../../apps/api/test/platform-pos-health.e2e-spec.ts), [yardım pilotu](../firma-destek-pilotu.md) | Cihaz zamanları ve bekleyen işler. Sağlayıcıya canlı doğrulama çağrısı yapılmaz | Bağlantı ve fiziksel teslim testi, gerçek vardiya gözlemi |

Kaynak kodun bulunması test sitesinde doğru sürümün çalıştığını göstermez. Her pilot tesliminde sürüm, ortam, tarih, kontrolü yapan görevli ve geçilmeyen maddeler aynı kabul kaydında yer almalıdır.
