# 03 · Platform Direktörlüğü

## Görev ve başarı tanımı

Platform Direktörü, bir işletmenin ilk kasasını açarken verdiği kararların ikinci şubede de doğru uygulanmasından sorumludur. Bir işletme aynı ürünle tek kasadan yüzlerce terminale geçebilmelidir. Hesap sahibi kimin hangi şubede ne yapabileceğini anlayabilmeli, çalışan görevine ait ekranı bulabilmeli, destek görevlisi gizli bilgilere erişmeden sorunun yerini belirleyebilmelidir.

Bu belge bir organizasyon ve ürün geliştirme önerisidir. Aşağıdaki ekipler sorumluluk alanlarını tarif eder. Küçük kadroda aynı kişi birkaç alanı üstlenebilir. Üretim değişikliğini hazırlayan kişi, yüksek riskli değişikliğin tek onaylayıcısı olmamalıdır. Mevcut uygulamaya ilişkin kanıtlarla önerilen geliştirmeler ayrı bölümlerde yer alır. Ölçüm eşikleri ilk 90 gün için öneridir.

**İlk somut teslim** Karaali’de izole test hesabıyla bir şube, bir Windows kasası, bir yönetici telefonu ve komşu bir kontrol şubesi kullanılarak gerçekleştirilecek açılış provasıdır. Başarı için doğru kişiye doğru ekran açılmalı, yetki iptali cihazda görünmeli ve testin ardından eski çalışma düzenine veri kaybetmeden dönülebilmelidir.

## Karar düzeni

| Konu | Son kararı veren | Gerekli görüş ve sınır |
| --- | --- | --- |
| Ortak veri ve istemci sözleşmesi | Platform Direktörü | İlgili ekip liderleri eski sürümle uyumluluk kanıtı sunar. Satış kurallarını POS ürün ekibi belirler. |
| Cihazın bir sürümü çalıştırabilecek durumda olması | Cihaz ve Mobil Lideri | Saha sorumlusu fiziksel cihaz sonucunu kaydeder. Uygulama mağazası yayını ayrıca onaylanır. |
| Kimlik, rol ve şube denetimi | Kimlik ve Erişim Lideri | Güvenlik ekibi ihlal riski varsa geçişi durdurabilir. İşletme içindeki rolü müşteri yetkilisi verir. |
| Dış API kapsamı ve sürümü | API Lideri | Veri sahibi alanları, güvenlik ekibi erişim sınırını, entegrasyon ekibi sağlayıcı eşlemesini doğrular. |
| Veri değişikliği ve geri dönüş yöntemi | Veri Platformu Lideri | Kayıp riski bulunan işlem ayrı onay ve geri yükleme kanıtı gerektirir. |
| Bir sürümün sonraki gruba açılması | Sürüm ve Dağıtım Lideri | Kapsamı onaylı pilotla sınırlıdır. Açık olayda [olay komutanı](08-guvenilirlik.md) geçişi durdurabilir. |

Platform ekibi teknik olarak mümkün olan işlemi tanımlar. Fiyatı, sözleşmeyi ve ödeme sorumlusunu ticari ekip ile finans belirler. Bir şubede modülün kapatılması abonelik kapsamını daraltmaz. Destek talebi, bir kurulum kaydı veya franchise önizlemesi kendi başına yetki vermez.

## Alt ekiplerin çalışma sözleşmeleri

### 1. Mimari ve ortak servisler

**Kapsam ve çıktı.** Hesap, işletme, şube, üyelik, terminal ve işlem kimliklerinin tüm servislerde aynı anlama gelmesini sağlar. Her ortak sözleşme için bir sayfalık karar kaydı, veri akışı, sürüm uyumluluk tablosu, hata davranışı ve sorumlu ekip yayımlar. Girdi, ürün ekibinin kullanıcı akışı ve erişim gereksinimidir. Çıktıyı mobil, web ve API ekipleri birlikte kabul eder.

**Karar ve sınır.** Yeni bir alanın mevcut sürüme eklenip eklenemeyeceğine karar verir. Zorunlu bir alanın anlamı değişiyorsa yeni sürüm ve geçiş dönemi ister. Yetki bilgisinin kaynağı sunucudur. İstemcinin sakladığı eski bir yanıt ödeme veya yönetim işlemini açamaz. Kampanya, servis bedeli ve ödeme muhasebesi ilgili ürün ekiplerinde kalır.

**Ürün önerisi.** Panelde “Bu özellik neden kapalı?” görünümü oluşturun. Hesap paketi, hesap anahtarı, şube tercihi, rol ve cihaz sürümünü sırayla değerlendirin. Garsona yalnızca başvuracağı kişiyi, yetkili yöneticiye düzeltilebilecek nedeni gösterin. Örneğin şube POS’u kapalıysa personele PIN sıfırlatma önermeyin.

**Kabul örneği.** Kontrol şubesindeki POS açık kalırken pilot şubede satış modülünü kapatın. Bağımlı modüller, erişim yanıtı ve terminal davranışı aynı sonucu vermelidir. Eski istemci bilinmeyen zorunlu sözleşmeyle karşılaşınca satış başlatmamalıdır.

### 2. Cihaz ve mobil deneyim

**Kapsam ve çıktı.** Windows uygulaması, dokunmatik PC, tablet, telefon, yerel kasa ajanı ve Android arayan kimliği için desteklenen işletim sistemi, çevre birimi ve uygulama sürümlerini listeler. Her kombinasyon için ilk eşleme, yeniden başlatma, ekran klavyesi, çevrimdışı davranış, oturum kapatma ve cihaz devri kanıtı üretir.

**Karar ve sınır.** Bir cihazın hangi işlevle pilotta kullanılabileceğini belirler. Kasa içi klavye seçildiyse sistem klavyesiyle çakışmayı fiziksel cihazda sınar. Yönetici özetini görebilen kullanıcıya kendiliğinden tahsilat izni vermez. ÖKC ve banka uygunluğu ödeme ekibinin ve yetkili sağlayıcının sorumluluğundadır.

**Ürün önerisi.** “Cihazı değiştir” akışında eski terminalin son bağlantısını, bekleyen kayıtlarını ve açık ödemelerini gösterin. Çözülmemiş kayıt varsa eski profilin silinmesini engelleyin. Eşleme iptalinden sonra yeni cihaz tek kullanımlık kodla kurulsun. Yeni cihazın ilk ekranında işletme ile şube birlikte görünsün.

**Kabul örneği.** Yönetici telefonda bir şubenin cirosunu açar, uygulamayı arka plana alır. Yetki kaldırıldıktan sonra geri döndüğünde eski ciro bir an dahi görünmemelidir. Aynı Windows hesabındaki ikinci test sunucusu da önceki terminal eşleşmesini devralmamalıdır.

### 3. Kimlik ve erişim

**Kapsam ve çıktı.** İnsan oturumlarını, terminal eşlemesini, cihaz kimliğini, destek erişimini ve servis anahtarlarını ayrı yaşam döngüleriyle yönetir. Her izin için veren kişi, geçerli hesap ve şube, süre, iptal yolu ve denetim kaydını belirten bir yetki matrisi tutar.

**Karar ve sınır.** Hesap, rol, üyelik ve şube denetimlerinin hangi sırayla uygulanacağını belirler. Yetkinin hesaplar arasında taşınmasına izin vermez. Merkez adına ödeme veya franchise işlemi için istemciden gelen “onaylandı” değerine güvenmez. İşletme yöneticisinin açık onayı olmadan destek adına kalıcı rol oluşturmaz.

**Ürün önerisi.** Rol düzenlenirken önce ve sonra karşılaştırması sunun. “Bu değişiklik iki şubede ödeme almayı açacak” gibi bir sonuç gösterin. Yönetici değişikliği kaydetmeden önce bir örnek personel seçip hangi ekranları göreceğini inceleyebilsin. Önizleme gerçek personel oturumu üretmesin.

**Kabul örneği.** Bir şube müdürünün yalnızca kendi şubesini, merkez yöneticisinin ise yetkili olduğu işletmeleri görmesini doğrulayın. Aynı kişi iki hesapta üye olsa bile hesap değişiminden sonra önceki hesabın raporu veya müşteri listesi görünmemelidir.

### 4. API ve geliştirici deneyimi

**Kapsam ve çıktı.** Sürümlü erişim yolları, şube kapsamlı anahtarlar, hata kodları, kota davranışı, örnek istekler ve sürümden kaldırma takviminden sorumludur. Her yeni uç için başarılı örnek, yetkisiz örnek, süresi dolan anahtar örneği ve kişisel veri içermeyen test verisi hazırlar.

**Karar ve sınır.** Dışarı açılacak en dar veri kümesini ve uyumluluk süresini belirler. Bir iş ortağının kendi sistemindeki doğrulama ve sözleşme koşullarını entegrasyon ekibi yürütür. Bir anahtar oluşturulması dış sağlayıcının bağlandığı anlamına gelmez. Bir işletmenin anahtarı diğer işletmenin örnek istemcisinde kullanılamaz.

**Ürün önerisi.** Panelde “Bağlantıyı sına” işlemi seçili şubede yalnızca izin verilen okuma uçlarını denesin. Kullanıcıya kapsam, son başarılı istek, hata sınıfı ve önerilen sonraki adım gösterilsin. Gizli anahtar ikinci kez gösterilmesin. Kullanım raporuna ham istek gövdesi yazılmasın.

**Kabul örneği.** Merkez yalnız A şubesinin kataloğunu okumaya yetkili anahtar üretir. A kataloğu alınır. B şubesi reddedilir. Anahtar iptal edildikten sonra A isteği de reddedilir. Sonradan açılan C şubesi otomatik olarak kapsama girmemelidir.

### 5. Veri platformu ve geçişler

**Kapsam ve çıktı.** Hesap ayrımı, şema değişiklikleri, veri bütünlüğü, aktarım sözleşmeleri, saklama ve silme süreçleri bu ekibin alanıdır. [Veri ve Yapay Zekâ ekibi](07-veri.md) alanların iş anlamını ve kalite kurallarını belirler. Platform bunları veritabanında uygular. Her değişiklik için beklenen satır sayısı, örnek sorgu maliyeti, eski uygulama sürümüyle uyum ve geri dönüş yöntemini kaydeder.

**Karar ve sınır.** Önce yeni alan ekleme, sonra kayıtları tamamlama ve en son eski alanı kaldırma sırasını yönetir. Hesaba ait yeni tabloda satır düzeyi güvenlik ve kısıtlı uygulama rolü test edilmeden dağıtımı durdurur. Gün sonu tutarındaki uyuşmazlığı tek taraflı veri güncellemesiyle kapatamaz. Finans ve mağaza sorumlusuna mutabakat için iletir.

**Ürün önerisi.** Eski POS aktarımında aynı dosya ikinci kez geldiğinde eklenecek, güncellenecek, atlanacak ve inceleme gerektiren kayıtları ayrı gösterin. Kaynak fiş kimliği, kaynak şube ve iş günüyle iz sürün. Kimliği belirsiz iki müşteriyi yalnızca isim benzerliğiyle birleştirmeyin.

**Kabul örneği.** Kapanmış bir iş gününü deneme hesabına iki kez alın. İkinci yükleme yeni satış üretmemeli. Satış, iade, fiş sayısı ve net tutar kaynakla uyuşmalı. Başka hesaptan aynı kaynak numarasıyla yapılan yükleme bağımsız kalmalıdır.

### 6. Sürüm, dağıtım ve geliştirici altyapısı

**Kapsam ve çıktı.** Tekrarlanabilir derleme, bağımlılık sürümleri, imzalama, kurulum dosyaları, test ortamları ve yayın geçmişinden sorumludur. Her sürüm için kaynak sürüm kimliği, dosya özeti, desteklenen istemciler, veritabanı geçişi, kontrol sonuçları ve geri dönüş komutu içeren teslim kaydı oluşturur.

**Karar ve sınır.** Hangi adayın onaylı pilot grubuna gideceğini ve ne zaman durdurulacağını belirler. Açık ödeme, bekleyen eşitleme veya tamamlanmamış yazdırma işi varken zorunlu yeniden yükleme yapmaz. Üretim izni ayrı tutulur. Test paketi ile bağlı şube uygulaması farklı dosya adları ve görünür ortam bilgisi taşır.

**Ürün önerisi.** Merkez panelde “Şu anda neden güncellenemiyor?” listesi sunun. Ödeme bekleyen, ağ bağlantısı kopmuş ve eski sürüme dönmüş terminalleri ayırın. Her terminal için son sağlıklı sürüm ve bir sonraki güvenli işlem gösterilsin. Başarısız güncelleme aynı sürümde kendiliğinden tekrar başlamasın.

**Kabul örneği.** Test kasasında yeni sürümü ödeme sırasında duyurun. Ödeme doğrulanana kadar ekran değişmemeli. Bilerek bozulmuş test paketini reddedin. Son çalışan uygulama açılmalı ve işlem kuyruğu korunmalıdır.

## Uçtan uca çalışma örneği · Karaali’nin ikinci şubesi

| Sıra | Sorumlu ve teslim | Sonraki adıma geçiş kanıtı |
| --- | --- | --- |
| 1 | Saha sorumlusu test işletmesini, şubeleri ve personel rollerini tanımlar. | İki ayrı şube kimliği, test cihazı listesi ve geri dönüş sorumlusu kaydedilir. |
| 2 | Mimari ekibi şube kararını ve bağımlı modülleri doğrular. Kimlik ekibi garson ve yöneticiyle sınar. | İzinli ve reddedilen erişimler beklenen sonuçları verir. |
| 3 | Veri ekibi örnek menüyü ve kapanmış test gününü iki kez aktarır. | Mükerrer kayıt yoktur. Fiş ve tutar farkı sıfırdır. |
| 4 | Cihaz ekibi kasayı eşler. API ekibi tek şubeyle sınırlı okuma anahtarını dener. | Yanlış şube reddedilir. Eşleşme yeniden açılışta korunur. |
| 5 | POS ürün ekibi notlu sipariş, mutfak, deneme ödemesi ve iadeyi yürütür. | Tek tahsilat kaydı, doğru mutfak çıktısı ve kuruşuna eşleşen net toplam vardır. |
| 6 | Dağıtım ekibi pilot cihazı günceller ve önceki sürüme döner. | Kontrol şubesi değişmez. Bekleyen kayıt kaybolmaz. |
| 7 | Pilot sorumlusu kanıtları toplayıp eksik denemeleri açık bırakır. | Her başarısız adımın sahibi ve tekrar tarihi bellidir. Otomatik canlıya geçiş yoktur. |

## Krizde komuta devri

Bir terminal ikinci kez ödeme almaya çalışırsa, şubeler arası veri görünürse veya güncelleme tekrar tekrar açılırsa ilk gören kişi dağıtımı durdurur ve güvenilirlik nöbetçisini çağırır. Bu kişi müdahale kaydına olayın ilk saatini, etkilenen sürümü, şube sayısını, ilk koruyucu işlemi ve belirsiz ödemeleri ekler. Kişisel veri ve anahtar paylaşılmaz.

**Devir tamamlanana kadar** Platform Direktörü teknik koordinasyonu yürütür. [P0 olayında](../kriz-ve-destek.md) firma sahibi komutayı devralır. Güvenilirlik Direktörü teknik müdahaleyi yönetir. Olay komutanı kayıtta devri kabul ettiğinde tek karar merkezi olur. Platform liderleri paralel olarak tanı koyabilir, ancak ayrı ayrı sürüm dağıtamaz. Yetki ihlalinde güvenlik lideri erişimi sınırlar. Parasal belirsizlikte finans sorumlusu mutabakatı onaylar. Olay komutanı bir pilot terminal ve bir kontrol şubesinde sonuçları doğruladıktan sonra yaygınlaştırma kararını yeniden Sürüm Liderine bırakır.

## Ölçümler ve ilk 90 gün

Aşağıdaki oranlarda pay ve payda aynı döneme ve aynı istemci ailesine aittir. Payda sıfırsa “ölçülmedi” yazılır. Ekip lideri haftalık raporda örnek sayısını ve başarısız örneklerden birinin çözümünü gösterir.

| Sahip | Ölçüm formülü | Önerilen eşik ve aşılırsa yapılacak iş |
| --- | --- | --- |
| Mimari | Desteklenen sürümlerde geçen sözleşme senaryosu / çalıştırılan senaryo × 100 | Kritik akışlarda %100. Eksik sürüm testi dağıtımı bekletir. |
| Cihaz | İlk denemede doğru şubeyle eşlenen cihaz / başlatılan kurulum × 100 | En az %98. Yanlış şube tek olayda bile pilotu durdurur. |
| Kimlik | Yetkisiz olup başarılı dönen istek / denenen yetkisiz istek × 100 | %0. Bir ihlal güvenlik olayına dönüşür. |
| API | Geçerli isteklerde sunucu hatası veya zaman aşımı / geçerli istek × 100 | Yedi günde en fazla %0,1. İstemci ve sürüm bazında ayırın. |
| Veri | Aktarım sonrası net tutar − kaynak net tutarı, şube ve iş günü bazında | Her satırda sıfır kuruş. Şubelerin ters farkları toplanarak kapatılamaz. |
| Dağıtım | İlk açılış denetimini geçen cihaz / yeni sürümü gerçekten başlatan cihaz × 100 | En az %99. Pilotun ilk cihazı başarısızsa sonraki grubu açmayın. |

| Ekip | İlk 30 gün | 60. güne kadar | 90. güne kadar |
| --- | --- | --- | --- |
| Mimari | Kritik beş akışın bağımlılıklarını çıkarır. | İki istemci sürümüyle sözleşme testlerini bağlar. | Uyuşmayan sürümden güvenli dönüşü prova eder. |
| Cihaz | Karaali cihaz listesini model ve sürümle kaydeder. | Fiziksel klavye, dokunmatik ekran ve yazıcı kesintilerini sınar. | Eski terminali iptal edip yeni cihazla vardiyayı başlatır. |
| Kimlik | Garson, kasiyer, kurye, yönetici ve destek kapsamlarını eşler. | Yetki kaldırma ve hesap değiştirme testlerini otomatikleştirir. | Ayrılmış personel ve süresi geçmiş destek erişimlerini denetler. |
| API | Açık uçları, izinleri ve sorumluları listeler. | Şube bazlı örnek istemciyi ve hata rehberini teslim eder. | Anahtar değişimini hizmet kesmeden prova eder. |
| Veri | Kaynak alanları, zorunlu kimlikleri ve saklama sürelerini kaydeder. | İkinci yükleme ve hesap ayrımı testlerini tamamlar. | Bir günlük aktarımı kaynakla mutabık hale getirip yeniden üretir. |
| Dağıtım | Aday paketleri ve geri dönüş bağımlılıklarını listeler. | Tek kasada bekletme ve geri dönüşü gösterir. | Sonuç uygunsa onaylı ikinci gruba açılışı prova eder. |

## Mevcut kanıt ve kalan doğrulama

| Repodaki kanıt | Gösterdiği kapsam | Açık kalan doğrulama |
| --- | --- | --- |
| [Şube politikası](../../apps/api/src/modules/branch-policy.ts) ve [yetki testi](../../apps/api/test/branch-policy.e2e-spec.ts) | Modül bağımlılığı, şube kapsamı ve sürüm bilgisi | Farklı istemci sürümlerinin birlikte çalışması |
| [Windows bağlı kasa](../../apps/windows-branch/README.md) ve [mobil kapsam](../../apps/mobile/BRANCH-RUNTIME.md) | Eşleme yöntemi, şube doğrulaması ve mobil özet | Mağazadaki gerçek Windows, Android ve iOS cihazları |
| [API anahtarları](../pos-read-api.md) ve [erişim testi](../../apps/api/test/open-api.e2e-spec.ts) | Şube ve okuma kapsamı örnekleri | Müşterinin gerçek yazılımıyla test ortamında anahtar değişimi |
| [Hesap filtreleri](../../apps/api/src/db/tenant-filter.ts) ve [RLS testi](../../apps/api/test/rls-coverage.e2e-spec.ts) | Veri modelinde hesap ayrımını denetleyen kontroller | Gerçek kaynağın izinli örneğiyle aktarım doğrulaması |
| [Yayın iş akışı](../../.github/workflows/deploy.yml) ve [sürüm testi](../../apps/api/test/pos-rollout.e2e-spec.ts) | Yayın tetikleyicileri ve POS dağıtım kontrolleri | Hedef sunucuda onaylı geri dönüş ve fiziksel kasa provası |

Bir dosyanın repoda bulunması o özelliğin mağazada çalıştığını göstermez. Her pilot kaydına sınanan sürüm, ortam, test sonucu, tarih ve doğrulayan kişi eklenmelidir.
