# Karaali Pidecisi · Satışa geçiş takibi

**Karar — Gerçek satışa geçilmedi.** Şubenin satışları GoPOS'ta kalıyor. Bu belge test dalındaki son incelemeyi gösterir. Panelden alınmış bir Karaali saha raporu yok. Saha sonuçlarına otomasyon puanı eklenmedi.

| Aşama | Kanıt | Durum |
|---|---|---|
| Kod ve otomasyon | [f73f2c2 değişiklikleri](https://github.com/onuryigt/isletmekontrol/commit/f73f2c2) | Logo ve müşteri ekranı dahil 144 arayüz ve 23 PostgreSQL testi geçti |
| Deneme paketi | Yerel örnek işletme, Windows ve Mac arşivlerinden çıkarılan ortak uygulama | f73f2c2 sürümünde Linux üzerinde açılış, kasa, firma paneli ve yeniden başlatma geçti. Fiziksel cihazlar açık. |
| Karaali donanımı, mağaza ve personel | [Paneldeki 17 saha maddesi](apps/api/src/pos/onboarding/field-report.ts) | Bu çalışmada şubeden kanıt alınan madde sayısı 0. Hangi isteğe bağlı maddelerin kullanılacağı henüz kesinleşmedi |
| Gerçek satış | Kapsamdaki saha kontrolleri, karşılaştırılmış gün sonu ve geri dönüş provası | Onay yok |

## Müşteri ekranı ve işletme logosu

- [Kullanım ve kurulum](docs/pos-6.md#işletme-logosu-ve-müşteri-ekranı-tasarımı) · [Tasarım ve logo değişiklikleri](https://github.com/onuryigt/isletmekontrol/commit/701339e)
- Chromium üzerinde örnek verilerle 390 × 844, 768 × 1024 ve 1366 × 768 boyutları denendi. Kare logo ve işletme adının üst üste geldiği hata düzeltildi. WebM video sessiz oynadı. 30 satırlık ödeme ekranında toplam ve kalan tutar görünür kaldı.
- 144 farklı arayüz testi ve 23 PostgreSQL testi geçti. Son kontrol turunda bunların 69 arayüz ve 23 veritabanı testi tekrarlandı. Fiziksel Windows ve Mac açılışı, ikinci monitör, gerçek video dosyaları ve yazıcılar saha testini bekliyor.
- Hostinger test sitesinde sağlık kontrolü başarılı. Yönetim oturumu açılmadı, bu sürüm sunucuya yüklenmedi. Yayın öncesi yedek, veritabanı güncellemesi ve eş zamanlı API, panel ve terminal güncellemesi gerekiyor.

## Baskı hatalarının yönetimi

[275055c sürümünde](https://github.com/onuryigt/isletmekontrol/commit/275055c) baskı, mutfak ve çevrimdışı işlemler için 369 otomatik test geçti.

Aynı baskı işinin aynı sürümüne eşzamanlı müdahale edildiğinde yalnızca ilk işlem kabul ediliyor. Yeniden deneme, başka yazıcıya yönlendirme ve iptal için çakışma kontrolleri geçti. Çevrimdışı işlemlerde kısmi hata artık tam başarı gibi gösterilmiyor. Ayrı oluşturulan fiş kopyaları bu korumanın dışında.

**Kurulumda API, panel ve terminalleri birlikte güncelleyin.** Eski istemcilerin iş sürümü içermeyen müdahaleleri reddedilir. Windows, Mac ve fiziksel yazıcı testleri bekliyor.

## Beklemede · Yemek entegrasyonları

Dört kanal için üç destek talebiyle bireysel geliştiricilerin test erişimi hakkında bilgi istendi. Resmî ortaklık başvurusu yapılmadı. Sağlayıcı yanıtları ve test hesapları bekleniyor.

**GoPOS veri aktarımı beklemede.** Şu anki hedef her kullanılan yemek kanalında önce yerel prova, ardından sağlayıcının resmî test ortamı, en son şubede kontrollü doğrulama. Bu aşama açıkken veri aktarımına geçilmeyecek. Resmî hesap erişimi olmadan ileri adımlar tamamlandı sayılmaz.

| Kanal | Yerel örnek | Resmî ortam | Karaali saha | Açık iş |
|---|---|---|---|---|
| Trendyol Yemek | 12/12 geçti | Bekliyor | Bekliyor | Öncelikli. Ayrı test hesabı, çıkış IP yetkisi ve sipariş entegrasyonu |
| GetirYemek | 12/12 geçti | Bekliyor | Bekliyor | Trendyol Go test mağazası ve Getir kanal eşlemesi |
| Yemeksepeti | 8/8 geçti | Bekliyor | Bekliyor | Türkiye restoran erişimi ve POS kabul/ret yetkisi |
| Migros Yemek | 8/8 geçti | Bekliyor | Bekliyor | Temsilciden test restoranı ve onay koşulları |

### Resmî test erişimi · cf1fa84

- [Sağlayıcının erişim belgesi](https://developers.tgoapps.com/docs/canli-test-ortam-bilgileri/index.html) ağ çıkış IP yetkilendirmesini ve ayrı test hesabını gerektiriyor. Statik IP yetkilendirmesi yapılamadığı belirtiliyor. [Başvuru taslağını](docs/tgo-test.md#satıcı-destek-bildirimi-taslağı) güncelledik. Bildirim gönderilmedi.
- Test API’si 503 döndürürse panel ağ çıkış IP izninin doğrulanmasını öneriyor. Bu düzeltme için 124 API ve 52 panel testi geçti. Gerçek sağlayıcı çağrısı yapılmadı.
- Test alan adının ana sayfası HTTP 200 döndürdü. Sunucudaki sürüm ve ağ çıkış adresi doğrulanamadı. Hostinger yönetim oturumu açık değil. Test dalından dağıtım yapılmadı. GoPOS aktarımı bekliyor.

### Yetkili test sunucusunda sipariş numarasıyla sorgu · dc1ed5f

[İşletme adımları ve resmî belgeler](docs/tgo-test.md) · [Liste denetimleri](apps/api/src/pos/delivery/tgo-window.spec.ts) · [Panel denemeleri](apps/web/src/pages/panel/pos/TgoStage.test.tsx)

- **Trendyol ve Getir** · Test siparişi oluşturulunca dönen sipariş numarasıyla sorgu seçeneği eklendi. Tek test mağazasında son 15 dakikada güncellenen en fazla 50 kayıt incelenir. Tam liste alınamazsa paket kimliği kullanılmalıdır. Aynı numara iki kez bulunursa veya mağaza uyuşmazsa özet gösterilmez.
- **Ekip ve kanıt** · card_lab sayfa ve şube doğrulamasını, service_lab formu ve arama yönteminin değişmesini sınadı. Örnek sağlayıcı yanıtıyla iki arama aynı özeti verdi. Onay durumu değişmedi. Seçili 417 API birim, 87 PostgreSQL ve 314 web testi geçti. Toplam 818.
- **Sınır** · Değişiklik test dalında. Sunucuya dağıtılmadı. Yerel masaüstü paketleri 611a834 sürümünde kaldı. Bu paketlerde sağlayıcı sorgusu kapalıdır. Test hesabı, mağaza ve IP yetkisiyle gerçek yanıtın doğrulanması bekliyor. GoPOS aktarımı başlatılmadı.

### Yerel paketlerde yanlış onayı önleme · 611a834

[Şube testi](apps/api/test/pos-channel-lab.e2e-spec.ts) · [Firma destek ekranı testi](apps/api/test/platform-pos-health.e2e-spec.ts) · [Panelde deneme](docs/yemek-deneme.md)

- **Bulgu ve düzeltme** · Yerel kontrolleri geçen kullanıcı örnek pakette resmî başarı kaydı açabiliyordu. Dört kanalda hem arayüz hem sunucu bu işlemi engelliyor. Sorun bildirme açık kalıyor.
- **İşletme ve firma paneli** · Önceki başarı kayıtları yerel modda beklemede görünür. Bu görüntüleme işlemi asıl kaydı silmez. Açık sorunlar görünür kalır. Saha onayı için de aynı kontrol uygulanır.
- **Ekip ve test** · service_lab yerel moda geçiş sırasında açık kalan onay penceresini kapattı. split_lab her iki yerel ayarı dört kanalda sınadı. Seçili 365 API birim, 87 PostgreSQL ve 310 web testi geçti. Toplam 762. Linux üzerinde paketlerin ortak uygulamasında 40 yerel kontrol tamamlandı. Fiziksel Windows ve Mac denemeleri bekliyor.
- **Açık işler** · Ayrı test sunucusundaki başarı bildirimi operatör beyanıdır. Sağlayıcı onayını otomatik doğrulamaz. [Test mağazası talebi](docs/tgo-test.md#satıcı-destek-bildirimi-taslağı) gönderilmedi. Resmî ortam ve saha aşamaları açık. GoPOS veri aktarımı beklemede.

### Trendyol ve Getir test mağazası erişim kontrolü · d64efe6

[Panel açıklamaları ve satıcı başvuru taslağı](docs/tgo-test.md) · [Şube ve işletme ayrımı testi](apps/api/test/pos-channel-lab.e2e-spec.ts)

- **Panel** · Kurulum ve test → Paket ve kurye → Entegrasyon test merkezi. Yerel paket, kapalı okuma, geçersiz ayar, şubeye bağlanmamış mağaza, çakışan kayıt ve hazır yapılandırma ayrı gösteriliyor. Yapılandırma tek başına erişimi kanıtlamıyor.
- **Ekip çalışması** · card_lab yetki, bulunamayan paket, sorgu sınırı, hizmet kesintisi ve veri uyuşmazlığı hatalarını ayırdı. service_lab panelde güvenli açıklamaları ve sonraki adımları ekledi. Başka işletmenin mağaza bilgileri ve sağlayıcının ham yanıtı ekrana taşınmadı.
- **Yerel doğrulama** · Bu turda 365 API birim, 85 PostgreSQL ve 306 web testi geçti. Toplam 756 testin kapsamına test merkezi ekranları da dahil. Örnek paketlerde iki TGO kanalında yerel kullanım uyarısı göründü ve dış sorgu düğmesi gösterilmedi.
- **Sıradaki işlem** · Test satıcısı, test mağazası, sunucu çıkış IP yetkisi ve yetkili test paket kimliği gerekli. Bu çalışma ortamında TGO test bağlantısı tanımlı değil. Başvuru taslağı gönderilmedi. Hiçbir resmî test veya Karaali saha onayı verilmedi. GoPOS veri aktarımı beklemede.

### Tek siparişte kısmi iade karşılaştırması · 95117db

[Panelde deneme adımları](docs/yemek-deneme.md#iade-kontrolü) · [Bağlantı sözleşmesi](apps/api/src/pos/delivery/BRIDGE.md#tek-sipariş-için-iade-dökümü) · [Veritabanı testleri](apps/api/test/pos-marketplace-refunds.e2e-spec.ts)

- **Bağlantı ekibi** · card_lab test köprüsünden tam iade listesi okuma desteği ekledi. Aynı referans iki kez gelirse, kayıt sayısı tutmazsa veya mağaza farklıysa sonuç gösterilmiyor.
- **Panel ekibi** · service_lab başarılı, bekleyen ve başarısız tutarları ayırdı. Yeni sorgu öncesi ve sipariş değiştiğinde eski sonuç siliniyor. İade farkı yalnız başarılı tutarla kasa kaydı arasındaki farktır. Ekran yalnız etkin test köprüsünde görünür. Yerel paketlerde dış bağlantı kapalıdır.
- **Veritabanı ekibi** · split_lab 100 TL siparişte 30 TL başarılı ve 70 TL bekleyen iadeyi sınadı. Başarısız deneme toplama eklenmedi. Bir kuruş aşımda karşılaştırma durdu. İkinci okumada satış, ödeme, adisyon ve iade tabloları değişmedi. Yetkisiz işletme, yanlış mağaza ve bulunamayan siparişte köprüye istek çıkmadı.
- **Test kapsamı** · 343 API birim, 85 PostgreSQL ve 263 web testi geçti. Bu turda toplam 691 test var. Paketlerden çıkarılan ortak uygulamada örnek iade yanıtı Chromium ile 390, 1024 ve 1366 pikselde denendi. Fiziksel Mac ve Windows denemesi bekliyor.
- **Açık işler** · Bu ekran iade başlatmaz. Gerçek sağlayıcıdan iade dökümü, banka hareketi, mali belge ve şube kasası birlikte doğrulanmadı. Sıradaki iş Trendyol Go test mağazasında yetkili sipariş okuma ve kanal doğrulaması. [Test erişimi için gerekenler](docs/tgo-test.md). GoPOS aktarımı beklemede.

### Komisyon, hakediş ve iade kontrolü · 1852018

[Adım adım yerel prova](docs/yemek-deneme.md#hakediş-kontrolü) · [Mali kayıt denetimi](apps/api/test/pos-marketplace-settlement.e2e-spec.ts) · [Kuruş hesabı](apps/api/src/pos/delivery/settlement.spec.ts)

- **İşletme paneli** · Paket ve QR → Sipariş karşılaştırma → Hakediş kontrolü. card_lab altı sütunlu listeyi doğruladı. service_lab tutar farklarını, kısmi iadeleri ve negatif hakedişleri ayrı işaretledi. Yalnız platformun tahsil ettiği çevrim içi siparişler için tek mağazadan, sipariş başına birikimli bir satır gerekir.
- **Mali kontrol** · split_lab 100 TL tutarlı siparişlerde önce %5, sonra %7,5 komisyonla eski siparişin oranını koruduğunu doğruladı. Brüt, iade, komisyon ve net farkları ayrı gösterildi. Aynı karşılaştırma tekrarlandığında adisyon, satış, ödeme ve iade kayıtları değişmedi. Paket fişleri için normal masa iadesi kısıtı korundu.
- **Rapor düzeltmesi** · checkout_lab kanal payını seçilen dönem toplamına bağladı. Tarih değişirken önceki sonuç gizleniyor ve yeni rapor gelene kadar indirme kapanıyor. Kanal performansında iade öncesi brüt ciro ve tahmini tutarlar açıkça belirtiliyor.
- **Kanıt** · 307 API birim, 81 PostgreSQL ve 236 web testi geçti. Bu turun toplamı 624. Chromium üzerinde 390, 1024 ve 1366 pikselde yerel paket hakediş ekranı açıldı. Kısmi iade ve bildirilen net tutardaki fark doğrulandı.
- **Açık** · Bu deneme kendi örnek raporumuzu kullanıyor. Platform kesintilerinin doğruluğu, gerçek hakediş belgesi, bankaya yatış ve kısmi iadenin platform, mali cihaz ve kasa kayıtlarıyla tamamlanması henüz doğrulanmadı. Karşılaştırma iade başlatmaz. GoPOS veri aktarımı beklemede.

### Tarihe göre iki yönlü sipariş karşılaştırması · 2fe943b

[Uygulama adımları](docs/yemek-deneme.md#günlük-sipariş-geçmişi) · [Köprü sözleşmesi](apps/api/src/pos/delivery/BRIDGE.md#şube-günü-için-geçmiş-sorgusu) · [Veritabanı senaryoları](apps/api/test/pos-marketplace-history.e2e-spec.ts)

- **Geçmiş sorgusu** · card_lab test köprüsünde sayfa ve sürüm doğrulamasını ekledi. En çok beş sayfa, toplam 500 platform siparişi. Son sayfa eksikse, sürüm değişirse veya numara tekrarlanırsa rapor yayımlanmaz. Köprünün hiç bildirmediği ve kasaya ulaşmamış bir siparişi bu yöntem bulamaz.
- **Panel** · service_lab yöneticinin seçtiği tek şube günü için sonuçları ve yalnız kasada görünen sipariş numaralarını ayırdı. Bunlar platformda başka gün oluşturulmuş olabilir. Günlük rapor yalnız destekleyen test bağlantısıyla çalışır. Yerel paketlerde CSV ile karşılaştırma korunuyor.
- **Kontroller** · split_lab iki sayfalık örnek geçmiş, gece yarısı sınırları, iki işletme arasında ayrım ve başarısız sorguda kayıtların değişmediğini sınadı. Şube saat dilimi, 23 ve 25 saatlik günler, sorgu sırasında bağlantı değişimi ve 500 üstü yerel fark da kontrol edildi.
- **Kanıt** · Bu tur 289 API birim, 76 PostgreSQL ve 197 web testi geçti. Toplam 562. Platform yanıtları sentetiktir. Günlük rapor ekranı Chromium üzerinde 390, 1024 ve 1366 pikselde örnek yanıtla açıldı. Eksik yanıtta eski sonuç kaldırıldı. Gerçek sağlayıcıya bağlanılmadı.
- **Açık** · Kanalların resmî test hesaplarıyla uçtan uca sınama, kısmi iptal, komisyon, hakediş ve iade kontrolleri bekliyor. Karaali saha kurulumu ve GoPOS veri aktarımı beklemede.

### Sipariş karşılaştırma · 7654eda

[Örnek liste ve prova](docs/yemek-deneme.md#sipariş-listesini-kasayla-karşılaştırma) · [Yetki ve değişmezlik testleri](apps/api/test/pos-marketplace-reconcile.e2e-spec.ts) · [Bildirimler](apps/api/test/pos-events-bridge.e2e-spec.ts)

- **Yönetim** · Şube yöneticisi Paket ve QR içindeki Sipariş karşılaştırma sekmesinde yemek kanalı ve mağazayı kontrol eder. card_lab üç sütunlu liste kontrolünü, service_lab sonuç ekranını ve inceleme filtresini geliştirdi. Başka kanal veya şubeye geçildiğinde önceki sonuç gösterilmez.
- **Kapsam** · Yalnız gönderilen 1–500 numara incelenir. Eksik sipariş, bir kuruş fark, içerik çakışması, bekleyen kayıt, farklı iptal durumları ve ödeme incelemesi ayrılır. Birden fazla sorun aynı satırda gösterilir. Adisyon açılmadan önce kaydedilmiş iptal ayrıca sayılır.
- **Denetim** · split_lab karşılaştırmadan önce ve sonra adisyon, sipariş, iptal, sunucu kaydı ve ödemeleri kıyasladı. Kayıtlar değişmedi. Farklı hesaplarda aynı numarayla kaydedilen siparişler karışmadı. Platforma istek gönderilmedi. Mali fiş doğrulaması olmayan örnek köprü teslimatı engelledi.
- **Süreklilik** · Toplu siparişlerde görülen eşzamanlı PostgreSQL sorgusu uyarısı giderildi. İki API süreci arasında 30 bildirim sırasıyla, her biri tek kez iletildi. Bağlantı kesilmesi ve yeniden bağlanma testi geçti.
- **Kanıt** · 220 API birim testi, 83 farklı PostgreSQL ve 177 web testi geçti. Toplam 480. Son bildirim düzeltmesinden sonra ilgili 15 veritabanı testi çalıştırıldı. Aynı dört karşılaştırma testi ikinci kez sayılmadı. Paket provasında tek eşleşme ve tek eksik kayıtla 390, 1024 ve 1366 pikselde yatay taşma kontrol edildi.
- **Açık** · Ekran platformun kendi raporunu otomatik indirmiyor. Listede bulunmayan kasa kayıtlarını saptamak için eksiksiz mağaza tarihçesi ve ortak zaman aralığı gerekiyor. Kesinti sonrası gerçek mağaza geçmişi, hakediş ve iade doğrulaması açık. Veri aktarımı beklemede.

### Kasa kapalıyken sunucu takibi · 7b59c2b

[Kurulum ve sınırlar](apps/api/src/pos/delivery/BRIDGE.md) · [Yedi sunucu senaryosu](apps/api/test/pos-marketplace-server.e2e-spec.ts) · [Panel testleri](apps/web/src/pages/pos/delivery/ServerWatch.test.tsx)

- **Panel ve izinler** · card_lab kanal iznini, service_lab açık ve çelişen kayıtların yönetim ekranını ekledi. Yönetici her kanalda ayrı açıyor. Kanal yeniden açıldığında takip kendiliğinden başlamıyor. Bekleyenler ve çakışmalar toplam olarak, ilk 10 kayıt numara ve zamanla gösteriliyor. Güncel sonuç için paneli yenileyin.
- **Sunucu ve kasa** · Sunucu işlemleri süreli kilitle ayrıldı. checkout_lab tutar ve içerik kontrolünü, iptal temizliğini ve kasaya aktarımı ekledi. Sunucu personel oturumu olmadan yalnız özet ve iptal topluyor. Adisyon, kasa aynı siparişi yeniden okuduğunda açılıyor. Otomatik kabul yetkisi kasada kalıyor.
- **Test** · split_lab ve proje yönetimi tekrarlı okumayı, siparişten önce ve sonra iptali, içerik değişimini, iki eşzamanlı işçiyi, çalışırken takip izninin kaldırılmasını, bağlantı kesintisini ve hesap ayrımını sınadı. 213 API birim, 68 farklı PostgreSQL ve 101 web testi geçti. Toplam 382. Bu turda yemek ve mutfak kapsamına odaklanıldı. Önceki turun rakamına eklenmedi.
- **Sınır** · PostgreSQL gerçek, platform yanıtları örnekti. Sürekli çalışan test API sunucusu ve köprü gereklidir. Yerel masaüstü denemeleri bu sunucunun yerini tutmaz. Platformdan hiç gelmeyen kayıtlar bu yolla tespit edilemez. Sağlayıcıdan geçmiş sorgusu ve kesinti sonrası tam mutabakat, resmî deneme mağazası ve şubede cihaz denemesi bekliyor.
- **Sıradaki kontrol** · Yetkili test mağazası erişimi beklenirken, örnek platform sipariş listesiyle kasada eksik, çelişen ve iptali atlanmış kayıtları karşılaştırma. Canlı sistem ve GoPOS veri aktarımı beklemede.

### Satış sırasında yemek siparişi takibi · 2ff9d16

[Terminal ayarı ve sınırlar](apps/api/src/pos/delivery/BRIDGE.md) · [İki kasa testi](apps/api/test/pos-marketplace-watch.e2e-spec.ts) · [Ekran testi](apps/web/src/pages/pos/delivery/MarketplaceWatch.test.tsx)

- **Panel** · card_lab izlemeyi yalnız seçilen satış terminalinde açılabilir hale getirdi. Başlangıçta kapalı. Ayarı işletmeye veya tüm profile yaymak engellendi. Test köprüsünde kanalın otomatik kabul ayarı geçerli.
- **Kasa** · checkout_lab ve service_lab açık kanalları, bekleyen siparişleri ve iptal sayılarını satış ekranına bağladı. Bildirimde müşteri bilgisi ve işlem düğmesi yok. Kasa uygulaması görünür ve personel oturumu açık olmalı.
- **Süreklilik** · split_lab iki terminalde üç eşzamanlı izleme isteğinin örnek köprüde tek okumaya indiğini, kesintiden sonra diğer kasanın hemen deneyebildiğini ve iptalden sonra beklemeden sorgu yapılabildiğini doğruladı. Paket ekranının doğrudan sorgusu ayrı çalışır.
- **Kanıt** · 201 API birim testi, 79 farklı PostgreSQL testi ve 154 web testi geçti. Toplam 434. Üç tekrar sayılmadı. Ürün seçenekleri testinde iki React act uyarısı görüldü. API ve web derlemesi ile tip kontrolleri geçti.
- **Paket provası** · Linux Chromium üzerinde 390, 1024 ve 1366 piksel genişlikte örnek bildirimle kasa alanı ekrana sığdı. Nakit, karma ödeme, iade ve gün sonunda fark sıfır. Dört kanaldan yerel sipariş alındı. Masaüstü paketleri gerçek platform bağlantısı kurmaz. Bildirim tarayıcı testinde örnek yanıtla gösterildi.
- **Sonraki kontrol** · Tüm kasalar kapalıyken sipariş alımı, kesintiden sonraki eksik sipariş ve iptallerin platform kayıtlarıyla karşılaştırılması. Resmî mağaza, gerçek cihaz ve şube onayı bekliyor. Veri aktarımı beklemede.

### Platform iptali ve kesintiden dönüş · a996586

[İptal akışı](apps/api/src/pos/delivery/BRIDGE.md) · [Veritabanı senaryoları](apps/api/test/pos-marketplace-cancel.e2e-spec.ts) · [Kod](https://github.com/onuryigt/isletmekontrol/commit/a996586)

- **Köprü ve kasa** · checkout_lab iptal bildirimi doğrulamasını, service_lab kasa uyarılarını ve bağlantı geri geldiğinde yenilemeyi ekledi. Siparişten önce alınan iptal daha sonra gelen siparişin hazırlanmasını önlüyor. Açık iptaller için paket panosunda ayrı filtre var.
- **Mutfak** · card_lab iptalli kartı hazırlama toplamından çıkardı. Sunucu tekli ve toplu güncellemeyi engelliyor. Zamanlı siparişin mutfağa iletilmesi durduruluyor.
- **Kalite** · split_lab iki kasadan eşzamanlı işlem, ağ kesintisi, iptal sonrası teslim engeli, mağaza ayrımı ve gerekçeli yerel kapatma akışlarını sınadı. Yoldaki paketi yetkili yönetici teslim edilemedi olarak kapatabiliyor. Kiosk açılırken dil ayarı eksikse oluşan hata da düzeltildi.
- **Kapsam** · 172 birim, 57 PostgreSQL ve 81 web testi geçti. Aynı testin tekrarı sayılmadı. Otomasyon, örnek köprü ve izole veritabanı kullanıyor. Yerel Mac ve Windows paketleri gerçek platformlara bağlanmıyor.
- **Açık** · İptal bildirimi için sağlayıcının kendi bağlantısının köprüye doğrulanmış tam iptal iletmesi gerekiyor. Gerçek cihaz ve resmî ortam testi, kısmi iptal, ödeme iadesi, kesinti sonrası sağlayıcı mutabakatı ve paket ekranı kapalıyken sipariş takibi bekliyor. Satışa geçiş onayı yok.

### Test mağazası · 2354d3c

[Trendyol Go ve GetirYemek test adımları](docs/tgo-test.md) · [Kod](https://github.com/onuryigt/isletmekontrol/commit/2354d3c)

Şube yöneticisi için test paketini okuma, satıcı ve mağaza eşleşmesi, Galaxy ile TrendyolGo ayrımı ve sipariş özetini gösterme eklendi. Yerel paketlerde dış istek kapalı. Sağlayıcı erişimi doğrulanmadı. Onay ve iptal gibi durum değişiklikleri şu an yalnızca yerel istek taslağı olarak sınandı. Gerçek satış, mutfak veya ödeme kaydı açılmadı.

- checkout_lab paket ve tutarı, service_lab kabul, teslim ve iptali, split_lab örnek sipariş gövdesini, card_lab şube ekranını sınadı.
- 142 API birim testi, 40 PostgreSQL testi ve 66 panel testi geçti. Önceki sürümle ortak testler tekrar sayılmadı. Dış istek sınamalarında sahte yanıt kullanıldı.
- Sıradaki doğrulama yetkili test sunucusundan iki kanalı ayrı ayrı okumak. Resmî test mağazası ve çıkış IP yetkisi bekleniyor. Sipariş yazma, sağlayıcıdan iptal alma, çevrim dışı kurtarma ve mutabakat sınamaları açık.

### Önceki sürüm · 712d058

[Kurulum ve test adımları](docs/yemek-deneme.md) · [Kaynak kodu](https://github.com/onuryigt/isletmekontrol/commit/712d058)

- **Sipariş akışı** · checkout_lab yerel senaryoları kurdu. Her kanal aynı uygulama kurallarını örnek veriyle çalıştırır. 32 kontrol dört farklı sağlayıcıyla iletişim kurulduğu anlamına gelmez.
- **Şube paneli** · service_lab üç aşamayı ayrı gösteren ekranı hazırladı. Resmî sonuç elle bildirilir. Şube ayarları değişince önceki onay geçersiz olur.
- **Firma desteği** · card_lab yetkili hesapta kanal ve şube özetlerini, başarısız deneme filtresini ekledi.
- **Kalite ve sürüm** · split_lab hesap izolasyonu, eşzamanlı kayıt ve onay sırasını sınadı. Proje genelinde bu değişikliğe yönelik 92 API birim testi, 39 PostgreSQL testi ve 50 panel testi geçti. İki uygulamanın tip denetimleri geçti.

## Yemek platformları · 244ff4a

[Deneme adımları ve resmî kaynaklar](docs/yemek-deneme.md) · [Kod ve testler](https://github.com/onuryigt/isletmekontrol/commit/244ff4a)

- **checkout_lab** Yemeksepeti mağaza ve restoran test süreçlerini ayırdı. Türkiye restoran erişimi için teyit gerekiyor.
- **service_lab** GetirYemek yönlendirmesini ve Trendyol Go Yemek test hesabı sürecini doğruladı. Migros Yemek için açık test belgesi doğrulanamadı.
- **split_lab** yerel sağlayıcıyla mutfak kaydının eksik kaldığını buldu ve düzeltti. Kabulde tek kayıt, iptalde aynı kaydın kapanması ve zamanlı gönderim sınandı.
- **Sürüm kontrolü** Zamanlayıcıya ödeme ve iade yetkisi verilmeden derleme tamamlandı. Paket servis ve örnek mali cihaz için 34/34 PostgreSQL testi geçti. Bu sayı önceki çalıştırmaları içermez. [Kasa ekranı testi](scripts/pos-acceptance.cjs) dört yerel kanalda birer örnek sipariş aldı.

Hiçbir sağlayıcıya sipariş gönderilmedi. Resmî test hesabı, platformdan gelen bildirim ve sahadaki cihaz testleri bekliyor. GoPOS aktif kalacak.

## Önceki birim teslimleri · 902c828

Bu turda dört görevli yapay zekâ alt ajanı çalıştı. Görevlerini bitirdiler. Aşağıdaki sorumluluklar proje içindeki görev dağılımını gösterir. Şube veya sağlayıcı adına onay verilmedi.

| Sorumlu | Bulgu ve değişiklik | Doğrulama |
|---|---|---|
| Kasa ajanı · card_lab | Baskı onayı kaybolduğunda kayıtların silinmesini önledi. Bozuk kayıt veya disk hatasında baskı duruyor. | [47 kasa ajanı testi](apps/kasa-ajani/test), [kurtarma adımları](apps/kasa-ajani/README.md) |
| Çevrimdışı kasa · service_lab | İki sekmenin birbirinin bekleyen fişlerini silmesini ve geç hata yanıtının basılmış fişi yeniden açmasını önledi. | [11 yazıcı kuyruğu testi](apps/web/src/pages/pos/offline/printQueue.test.ts) dahil 92 çevrimdışı test |
| Operasyon paneli · checkout_design | Teslim belirsizken yeniden baskı ve aktarma kapalı. Mutfak kontrolü ve çift dokunma koruması eklendi. | [9 panel testi](apps/web/src/pages/panel/pos/printers/PosPrintQueuePage.test.tsx) |
| Mutfak · split_lab | İptali geri alınan ürün iki istasyonda iptal edilmiş kalıyordu. Ürün önceki hazırlık durumuna dönüyor. Kategori yönlendirmesi düzeltildi. | 31 birim ve 31 PostgreSQL testi, [tekrar senaryoları](apps/api/test/pos-kitchen-replay.e2e-spec.ts) |
| Proje yönetimi · sunucu ve paket | Aynı cihazın çakışan bağlantıları, cihaz değişimi, başka kasadan yanlış baskı onayı ve eski ekranla yeniden deneme sınandı. | 28 sunucu testi, [köprü](apps/api/test/pos-bridge.e2e-spec.ts) ve [kuyruk](apps/api/test/pos-print-queue.e2e-spec.ts) |

Test sayıları farklı kapsamları gösterir. Toplamları ürünün hazır olma yüzdesi olarak kullanılmaz. Önceki sürümlerdeki ödeme, not, bahşiş ve masa taşıma bulguları [ödeme takibinde](docs/odeme-kullanilabilirlik.md).

## Gerçek satıştan önce kapanacak işler

| Sıra ve sahip | Açık iş | Kapanması için gereken kanıt |
|---|---|---|
| 1 · Müşteri operasyonları ve şube | GoPOS'taki aktif kanal, şube ve cihaz listesi doğrulanmadı. | Yetkili salt okunur envanter. Mağaza eşlemeleri, banka, ÖKC, yazıcı bağlantıları, kurye ve Caller ID kapsamı kaydedilmiş olmalı. |
| 2 · Aktarım | Gerçek GoPOS satırları ve iş günü sınırı doğrulanmadı. | Yetkili, izole ortamda anonim kapanmış günle fiş, iptal, iade, KDV, indirim, ödeme yöntemi ve net satış karşılaştırması. Sayı ve tutar farkları sıfır. Müşteri ve adresleri ikinci kez yükleyince mükerrer kayıt yok. Ardından tarih aralığının tamamı karşılaştırılmalı. |
| 3 · Entegrasyon | Dört yemek platformu için ortak köprü var. Platform adaptörleri ve yetkili uçtan uca testler açık. | Kullanılan her kanalda sipariş, kabul, iptal, durum, tekrar ve bağlantı kesintisi senaryoları. Satış ekranında takip yerel provadan geçti. Kasalar kapalıyken sunucu takibi örnek köprüde doğrulandı. Günlük karşılaştırma ortak test köprüsünde geçti. Gerçek sağlayıcı geçmişiyle karşılaştırma açık. GoPOS ile paralel otomatik kabul açılmamalı. |
| 4 · Cihaz ve mutfak | Windows paketi imzasız yerel deneme. Fiziksel çıktı ve telefon denenmedi. | Doğrulanmış dağıtım paketi, dokunmatik PC'de yeniden açılış, örnek arama, notlu sipariş, iptal ve geri alma. Kağıt bitmesi, ağ kesintisi ve güç kaybında el ile sayılan doğru çıktı ve doğru istasyon. |
| 5 · Ödeme ve mali cihaz | Banka ve ÖKC denemeleri gerçek cihazda yapılmadı. | Yetkili test cihazında nakit, kart, parçalı ödeme, ret, gecikmeli yanıt, iptal ve iade. Banka kaydı, mali fiş, kasa ve Z raporu arasında fark sıfır. |
| 6 · Altyapı ve destek | Üretim kurulumu, imzalı tam güncelleme, veri kurtarma ve vardiya desteği sahada doğrulanmadı. | HTTPS ve yetkiler, yedeği ayrı ortama geri yükleme, kayıt sayısı karşılaştırması, sürüm geri alma ve müşteri izniyle açılıp kapatılan destek oturumu. Birincil ve yedek destek sorumlusu ile acil iletişim yolu belirlenmiş olmalı. |
| 7 · Kalite ve şube sorumlusu | Personel provası ve son karar bekliyor. | Garson ve kasiyer yardım almadan örnek vardiyayı bitirir. İki kasa, ürün notu, masa taşıma, bölme, iade ve gün sonu denenir. Kapsamdaki maddeler panelde kayıtlı, açıklanamayan fark yok ve GoPOS'a geri dönüş denenmiş olmalı. |

**Önemli sınırlar.** Geçmiş satışların alınması stok, reçete, hiç satılmamış ürün, sadakat bakiyesi, açık hesap ve personel geçmişinin otomatik taşındığı anlamına gelmez. Her biri için aktarım veya açılış bakiyesi kararı gerekir. Yerel demoya gerçek müşteri bilgisi, banka bilgisi veya API anahtarı girilmez.

**Durdurma kuralı.** Sonucu belirsiz ödeme tekrar alınmaz. Teslimi belirsiz fiş tekrar basılmadan önce mutfak ve cihaz kayıtları kontrol edilir. Kayıp sipariş, yetki ihlali, mükerrer tahsilat veya tutar farkı varsa geçiş durur. Bekleyen kayıtlar korunur ve uzlaştırılır. Şube sorumlusu onaylamadan kanal yönlendirmesi değiştirilmez.

## Takip yöntemi

Her teslimde bu dosyada sınanan sürüm, kanıt, açık iş ve sonraki karar güncellenir. Şubede **Kurulum ve test → Şube saha testleri → Bekleyenler ve sorunlar** görünümünden sonuç kaydedilir. **Saha raporunu indir** ile şube kanıtı alınır. Teknik destek yetkili firma hesabından bu sonuçları karşılaştırır. Panelde “kullanılmıyor” seçimi yalnız gerçekten kapsam dışı bırakılmış işlevler içindir.

[Geçiş kılavuzu](docs/pos-karaali-pilot.md) · [Yemek platformları](apps/api/src/pos/delivery/BRIDGE.md) · [Destek yetkileri](docs/firma-destek-pilotu.md) · [Sunucu ve yedek](docs/canliya-cikis.md)

## Paket kontrol kaydı · 902c828

[Arşiv kontrolü](scripts/verify-local-packages.py) iki paketin ortak dosyalarını karşılaştırdı. [Kasa provasında](scripts/pos-acceptance.cjs) çevrimdışı iki ürün eşitlendi. 275 TL nakit satış, 70 TL karma ödeme ve 35 TL iade sonucu net 310 TL, fark 0 TL. [Firma provasında](scripts/pos-field-acceptance.cjs) iki adımlı giriş, örnek asistan kredisi, şube kaydı, kasa ajanı indirme, Market duraklatma ve yeniden açma, franchise ekranları ve şube sonucu görünümü geçti. Bu kontroller yerel PostgreSQL ve Chromium ile çalıştı. Windows ve macOS başlatıcıları kendi işletim sistemlerinde çalıştırılmadı.

Önceki 345e50e yerel deneme paketinde bu turdaki yazıcı ve mutfak düzeltmeleri yok. Yeni arşivler ayrı, boş bir klasörde denenmeli.
