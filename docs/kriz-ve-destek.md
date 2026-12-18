# Kasa kesintisi ve müşteri desteği

Bu rehber pilot vardiyasında teknik destek, müşteri operasyonları ve firma sahibinin kullanımı içindir. Süreler önerilen ekip hedefleridir. Mesai dışı nöbet, 7/24 hizmet veya sözleşmeli çözüm süresi taahhüdü yoktur.

## İlk beş dakika

1. **Zararı durdurun.** Sonucu bilinmeyen ödemeyi, iadeyi, kurye çağrısını veya yazdırmayı tekrarlamayın. Başka hesaba ait veri görünürse ekranı kapatın, paylaşımı bitirin ve doğrudan P0 açın. Kanıt toplamak için başka müşterinin kaydına girmeyin.
2. **Kapsamı belirleyin.** İşletme, şube, terminal etiketi, sürüm, yerel saat ve saat dilimi, son başarılı işlem, etkilenen işlem türü ve açık iş sayısını alın. Tek kasa mı, tüm şube mi, birbirinden bağımsız işletmeler mi etkileniyor? Tek müşterinin ekran görüntüsünden genel kesinti sonucu çıkarmayın.
3. **Sorumluyu belirleyin.** Müşteri `/panel/destek` üzerinden aynı talebe ek bilgi verir. Teknik destek `/yonetim/destek` altında talebi izler. Panel de açılamıyorsa önceden doğrulanmış işletme yetkilisini kayıtlı numaradan arayın. Geçici olay numarası verin, erişim dönünce zaman çizelgesini talebe aktarın.
4. **Bir sonraki haber saatini bildirin.** İlk yanıtın amacı tekrarlı işlemi önlemek ve müşteriye uygulanabilir bir geçici yol vermektir. Kök neden doğrulanana kadar tahminde bulunmayın.

### Öncelik ve sorumluluk

| Düzey | Örnek etki | İlk yanıt hedefi | Güncelleme | Sorumlu |
|---|---|---|---|---|
| P0 · Kritik | Hesaplar arası veri, kayıp veya çift tahsilat şüphesi, bütün kasalarda satışın durması | 5 dakika | 15 dakikada bir | Firma sahibi müdahaleyi yönetir. Teknik sorumlu etkiyi sınırlar. Destek iletişimi yürütür. |
| P1 · Yüksek | Bir şube satış yapamıyor, sonuçsuz kart işlemi var, kabul edilmiş siparişler mutfağa ulaşmıyor | 15 dakika | 30 dakikada bir | Teknik destek ve şube sorumlusu. Veri veya para kaybı şüphesinde P0. |
| P2 · Sınırlı | Tek yazıcı arızalı ve doğrulanmış yedek yol var, arayan kimliği gelmiyor, asistan kullanılamıyor | 4 çalışma saati | Her iş günü | Teknik destek veya ayar gerekiyorsa müşteri operasyonları |
| P3 · Bilgi | Eğitim, kullanım sorusu, iyileştirme talebi | 1 iş günü | Mutabık kalınan tarihte | Müşteri operasyonları, teknik talep yanıtı gerekiyorsa destek üzerinden |

Birden çok müşteri etkilenirse her biriyle kendi talebinden görüşün. Ekip içi olay numarasını ortak tutun. Başka işletmenin adını, tutarını ve kayıtlarını paylaşmayın. P0–P3 ve zaman çizelgesi ekipçe takip edilir. [Destek servisi](../apps/api/src/support/platform-support.service.ts) acil kategorisini, açık, yanıtlanan ve kapalı durumlarını yönetir. Yanıt gönderildiğinde talep yanıtlanmış görünür. Vardiya devrinde yalnız yanıt bekleyenleri filtrelemek süren arızaları gizleyebilir.

## Destek erişimini dar tutun

| Gereksinim | Kim, nereden | Sınır ve sonlandırma |
|---|---|---|
| Durumu görme | Teknik destek veya firma sahibi, Hesaplar → ilgili hesap → [kasa sağlığı](../apps/api/src/platform/pos-health.controller.ts) | Şube ve ölçüm saatini kontrol edin. Terminal, yazıcı, bekleyen ödeme, iptal ve iade sayaçları ile son bağlantılar okunur. Bu ekran sağlayıcıya istek göndermez. |
| Müşterinin gördüğü ekran | Teknik destek veya firma sahibi, [gerekçeli görünüm](../apps/api/src/platform/view.service.ts) | Hesap sahibi /panel/destek sayfasında 15, 30 veya 60 dakika seçip bir kod üretir. Kod 10 dakika içinde bir kez kullanılabilir. /yonetim/destek sayfasında Destek koduyla bağlan düğmesine basın. Kodu yalnız ilgili alana girin, gerekçeye talep numarası ve inceleme nedenini yazın. Görünüm izin veren hesap sahibinin kapsamındadır ve birden çok şubeyi içerebilir. Müşteri erişimi aynı sayfadan anında durdurabilir. Yalnız ilgili şubeyi inceleyin. Yazma ve dışa aktarma kapalıdır. İş bitince sonlandırın. |
| Paket tercihlerini değiştirme | Şubede `POS_MANAGE` yetkili üye izin verir. Müşteri operasyonları veya firma sahibi [süreli ayar ekranını](../apps/api/src/platform/delivery-settings.controller.ts) kullanır. | İzin 15, 30 veya 60 dakika. Önceki değeri kaydedin. Gerekçeyle yalnız kararlaştırılan tercihi değiştirin. Sonucu şubeyle görün, izni kapattırın. İzni kaldırmak önceki ayarı geri getirmez. |
| Windows ekranını görme | [Açık destek talebinden Hızlı Yardım rehberi](firma-destek-pilotu.md) | Yetkili kişiyi kayıtlı numaradan teyit edin. Hassas ekranlar kapalı olmalı. Ekran paylaşımı ve denetim için ayrı onay alın. Kodu yalnız doğrulanmış görüşmede iletin. Bitirirken Microsoft oturumunu ayrıca kapatın. |

Her görevli [kendi firma hesabı ve doğrulayıcısıyla](../apps/api/src/platform/staff.md) çalışır. Destek talebine parola, PIN, doğrulama kodu, sağlayıcı anahtarı, kart numarası, müşteri telefonu, ham veritabanı veya tam günlük eklemeyin. Dahili inceleme notlarını müşteri yanıt kutusuna yazmayın.

## Belirtiye göre müdahale

### Yanlış şube veya yetkisiz erişim · P0

- Etkilenen hesabın kimliğini, beklenen şubeyi, ekran adını ve saati kaydedin. Veri içeren ekranı çoğaltmayın. Açık görüntüleme ve Hızlı Yardım oturumlarını sonlandırın.
- Firma sahibi ilgili ekip erişimini gerektiğinde kapatır. Yetkili teknik sorumlu riskli işlevi sınırlar, işlem kayıtlarını korur. Kişisel veri riski varsa kurumun veri koruma sorumlusuna derhal iletin. Bildirim yükümlülüğünü o ekip değerlendirir.
- İki sentetik hesapla liste, tek kayıt, dışa aktarma ve yazma sınırlarını yeniden sınayın. Önceki erişim sonlanmadan ve kapsam incelemesi tamamlanmadan tekrar açmayın.

### Kart sonucu belirsiz veya kasa toplamı farklı · P1, çift çekim şüphesinde P0

- Kasa sağlığında ödeme bekleyen, cihaz iptali bekleyen ve iade bekleyen sayılarını ayrı okuyun. Şube görevlisi terminal işlem referansını cihaz ve sağlayıcı kaydıyla karşılaştırsın. Destek kutusuna yalnız maskeli referans girin.
- Sonuç kesinleşmeden yeniden ödeme, nakde çevirme, yeniden iade veya zorla gün kapama yapmayın. Diğer kasada yalnız bağımsız yeni işlemleri sürdürün.
- Şube sorumlusu satış, iptal, iade ve tahsilatları aynı iş günü üzerinden karşılaştırsın. Açık fark kalırsa mali sorumluya devredin. Tek doğru ödeme ve doğru kalan tutar görünmeden talebi kapatmayın.

### Paket servisi, mutfak veya yazıcı durmuş · P1

1. Kanalın durumunu ve son sipariş zamanını kontrol edin. “Köprü seçili” son bağlantının başarılı olduğunu kanıtlamaz. [Pazaryeri köprüsü](../apps/api/src/pos/delivery/BRIDGE.md) için test ve canlı mağaza ayrımını doğrulayın.
2. Tek örnek siparişi kanal referansı, adisyon, mutfağa gönderim ve yazıcı sırasıyla izleyin. İleri tarihli siparişin hazırlama saatini kontrol edin. Bekleyen siparişi tekrar geldi diye kabul etmeyin. Kurye isteği yanıtsızsa ilk isteğin durumunu araştırın.
3. Gönderilmiş görünüp çıktısı belirsiz işte mutfağa sorun. Bir sorumlu eksikliği teyit ederse yalnız eksik işi işaretli kopyayla tamamlayın. Toplu tekrar baskı veya kuyruğu temizleme yapmayın.
4. Kanalda ve kasada tek sipariş, mutfakta tek hazırlık ve doğru ödeme durumu arayın. Geçici manuel kayıt tutulduysa bağlantı dönünce otomatik kaydıyla eşleştirin.

### Kasa açılmıyor veya sürekli yenileniyor · P1

Şube bağlantısını ve ikinci cihazı karşılaştırın. Son eşitleme zamanını, çevrimdışı işlem sayısını, sürümü ve son sürüm bildirimini kaydedin. Veri beklerken tarayıcı depolamasını silmeyin, eşlemeyi kaldırmayın ve uygulamayı tekrar kurmayın. Yalnız onaylı şube kesinti yöntemini kullanın. Sunucu sorumlusu kurulu ortamda `/api/health/ready` ve servis durumunu kontrol eder. Hazır yanıtı kart, yazıcı veya kanalın çalıştığını göstermez.

### Android arama veya yapay zekâ çalışmıyor · P2

- **Arama.** Telefon siparişi ayarını, eşli cihazı, son görülme zamanını ve Android izinlerini doğrulayın. [Örnek çağrıyla](pos-karaali-android.md) müşteri aramasının bir kez açıldığını kontrol edin. Bu sırada manuel aramayı kullanın.
- **Asistan.** Şube izni, kullanıcı yetkisi ve kullanılabilir krediye bakın. [Kredi hesabında](../apps/api/src/ai/ai-ledger.ts) geçerli rezervasyonlar kullanılabilir bakiyeyi azaltır. Yanıt gecikirse isteği peş peşe göndermeyin. Sağlayıcı sonucu, rezervasyon ve kesinleşen tüketim açıklığa kavuşana kadar manuel menü girişini kullanın.

## Yayını sınırlandırma ve geri dönüş

**Kasa görünüm seçenekleri.** Teknik destek ve firma sahibi `/yonetim/guncellemeler` üzerinden sürüm, son 15 dakikada bildirim yapan ve hata bildiren terminalleri izler. Yalnız firma sahibi değiştirir. [Kademeli yayın](../apps/api/src/platform/pos-rollout.md) kurulum ipuçlarını, kuyruk durumunu ve sürüm duyurusunu yönetir.

1. Yeni hedefi pilot hesapla deneyin. Bir hesabın tüm şubeleri aynı kapsama girebilir. Pilot dışı bir hesabı kontrol grubu olarak izleyin.
2. Önerilen geçiş ölçütü bir yoğun vardiya boyunca yeni P0 veya P1 olmaması, kasa mutabakatı ve kapanışın geçmesi, hedef cihazlardan güncel rapor gelmesidir. Ardından yaklaşık %10 ve tüm hesaplar aşamalarında aynı ölçümü tekrarlayın.
3. Yeni kritik hata, tekrar yenileme veya ödeme kesintisinde genişletmeyi durdurun. İlgili görünüm ayarlarını duraklatın. Çevrimiçi terminalin sonraki raporunda durumu tekrar okuyun. Sessiz cihazı başarılı saymayın. Eşzamanlı düzenleme hatasında güncel ayarı tekrar okuyun.
4. **Uygulama sürümü ayrı yönetilir.** Duraklatma kurulu dosyaları değiştirmez. Bağımsız yerel paketler bu denetimin dışındadır. [Sunucu dağıtım betiği](../deploy/deploy.sh) kullanılan kurulumlarda yetkili kişi önceki imajın ve şema uyumunun durumunu değerlendirir. İmaj değişikliği veritabanı geçişlerini geri almaz. Veri kaybı olmayan arayüz sorununda veritabanını eski yedeğe döndürmeyin.

## Veri kaybı veya geri yükleme · P0

1. Yetkili altyapı sorumlusu etkilenen yazmaları, zamanlayıcıları ve dış gönderimleri sınırlar. Mevcut durumu ve kayıtları ayrı korur. Paylaşılan veritabanında tek işletmenin sorunu için bütün hesapların verisini geriye taşımayın.
2. Son doğrulanmış yedeğin zamanı ile son başarılı işlem arasındaki olası kaybı işletme bazında çıkarın. [Yedek servisindeki](../deploy/backup/yedek.sh) sağlık eşiği 26 saattir. Başarı işareti fotoğraf arşivinden önce yazılır. Dosya deposu, şifre çözme anahtarları ve uzak kopyayı ayrı doğrulayın.
3. [Geri yükleme kılavuzuyla](yedekleme.md) boş ve izole bir hedefte arşiv özetini, açılabilirliği, geçişleri, rol izinlerini, RLS kurallarını ve hesap sınırlarını doğrulayın. Özet yoksa doğrulanmış saymayın. Tek işletme için gereken kayıtları yetkili veri sorumlusu ayrı uzlaştırır. Üretime dönüş kararını firma sahibi ve teknik sorumlu kaydeder.
4. Kart, nakit, kanal siparişi, yazıcı, kurye ve yapay zekâ tüketimini yedekten sonraki dış kayıtlarla eşleştirin. Silinmesi gereken kişisel verilerin geri gelmediğini doğrulayın. Önce kontrollü bir şubede doğrulayın, ardından sırayla diğer akışları açın. Geçen süreyi ve doğrulanamayan zaman aralığını raporlayın.

**Prova sınırı.** Yerel PostgreSQL 16.16 denemesinde kapalı küme kopyası üzerinde 105 geçiş, 291 tablo ve 283 RLS etkin tablo eşleşti. İki örnek hesap ayrıldı, tek kuruşluk değişiklik yakalandı. Bu ortamda `pg_dump` ve `pg_restore` yoktu. Gerçek arşiv, uzak kopya, şifre çözme, kesintide veri kaybı ve geri dönüş süresi ayrıca ölçülmelidir.

## Devir, müşteri yanıtı ve kapanış

**Örnek ilk yanıt**

> Saat 14.10 itibarıyla bir kasadaki kart işleminin sonucunu araştırıyoruz. Lütfen aynı adisyon için ikinci kez ödeme almayın. Şube sorumlusuyla cihaz kaydını karşılaştırıyoruz. Sonuç henüz gelmese de saat 14.25'te yeniden bilgi vereceğiz.

**Vardiya devri** için olay numarası, öncelik, etkilenen kapsam, ilk ve son gözlem zamanı, sorumlu kişi, geçici çözüm, yapılmaması gereken işlem, bekleyen mutabakat ve sonraki haber saatini aktarın. Yeni görevli sorumluluğu devraldığını teyit etsin.

**Kapanış** için müşteriyle normal akışı doğrulayın. Bekleyen farkları kapatın veya ayrı, sorumlusu belirlenmiş bir kayda bağlayın. Açılan geçici izin ve oturumları kapatın. Müşteriye etkiyi, yapılan işlemi ve tekrarında izleyeceği yolu kendi talebinden bildirin. P0 ve P1 sonrasında ekip, ilk iş gününde zaman çizelgesini, doğrulanmış nedeni, tekrarı önleyecek testi, sorumluyu ve hedef tarihi kaydetsin.

**Pilot öncesi açık işler.** Yedek iletişim numarası ve nöbet çizelgesi, otomatik öncelik süreleri ve çağrı zinciri, gerçek sağlayıcı denemeleri, saha cihazları, şifreli uzak yedekten geri dönüş süresi ve kabul edilebilir veri kaybı sınırı işletmeyle birlikte doğrulanmalı. Uygulamadaki talep kutusu ve cihaz raporları bu hazırlıkların tamamlandığını göstermez.
