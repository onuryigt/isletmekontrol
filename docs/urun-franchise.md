# Franchise ve zincir işletmeler için ürün kararları

**30 şubelik bir abonelikte seçilen her modül 30 birim üzerinden ücretlendirilir.** Merkez bir özelliği yalnız iki şubede denemek isteyebilir. Yazılım erişimini sınırlayan bu tercih, sözleşmedeki ücretli şube sayısını değiştirmez. Yönetim ekranında “30 şube için satın alındı · 2 şubede açık · 1 şubede doğrulandı” gibi üç ayrı sayı gösterelim.

Bu belge ürün önerilerini, mevcut kodun sağladığı işlevleri ve pilotta sınanması gereken davranışları ayırır. Örnek tutarlar, şirketler ve kabul eşikleri temsilidir.

## Resmi belgelerden doğrulanabilen uygulamalar

| Ürün | Belgelenen kural | Bizim için karar |
|---|---|---|
| Oracle Simphony 19.8 · [Merkez](https://docs.oracle.com/en/industries/food-beverage/simphony/19.8/simcg/c_enterprise.htm), [işletme noktası](https://docs.oracle.com/en/industries/food-beverage/simphony/19.8/simcg/c_properties.htm), [satış birimi](https://docs.oracle.com/en/industries/food-beverage/simphony/19.8/simcg/c_revenue_centers.htm) | Ayar türüne göre merkez, tesis ve gelir merkezi seviyeleri var. Bir tesis restoran ve bar gibi birden fazla gelir merkezi içerebilir. | Bir şubenin salon, paket ve kafe satışlarını ayrı raporlamak için yeni bir ücretli şube yaratmayalım. Rapor birimi ile abonelik birimini ayrı gösterelim. |
| Oracle Simphony · [Bölgeler](https://docs.oracle.com/en/industries/food-beverage/simphony/19.8/simcg/c_zones.htm), [üst ayarları devralma ve istisnalar](https://docs.oracle.com/en/industries/food-beverage/simphony/19.8/simcg/c_enterprise_inheritance_overrides.htm) | Benzer noktalar bölge veya fiyat kademesiyle gruplanabiliyor. Üst düzeyde tanımlanan kayıt alt düzeyde farklılaştırılabiliyor. | Fiyatın hangi kuraldan geldiğini gösterelim. Birden fazla bölge kuralı çakışırsa yayımdan önce çözüm isteyelim. |
| Toast · [Çoklu restoran yönetimi](https://doc.toasttab.com/doc/platformguide/sharingMenusAndOtherInformationAmongRestaurants.html), [sahip](https://doc.toasttab.com/doc/platformguide/ownersAndPermissions.html), [hedef](https://doc.toasttab.com/doc/platformguide/targets.html) | Yapılandırma sürümünün sahibi düzenleme yetkisini, hedefi kapsamına girecek restoranları belirliyor. Sahip bir grup veya tek restoran olabiliyor. | “Kim değiştirebilir?” ve “Nerede uygulanır?” sorularını her yayında ayrı yanıtlayalım. Merkez menüsünü kullanan bir şube başka bir şubenin fiyatını değiştirememeli. |
| Toast · [Ayar istisnaları](https://doc.toasttab.com/doc/platformguide/platformOverrides.html), [çoklu yayın](https://doc.toasttab.com/doc/platformguide/publishingChangesForMultipleLocations.html) | Belirli bir alanın yerel değeri korunabiliyor. Tek restoranın hızlı yayını diğerlerini kapsamıyor. Bu yayın akışında geri dönüş için eski değeri yeniden yayımlamak gerekiyor. | Etkilenen şubeleri önce listeleyelim. Değişen alanları ve önceki değerleri kaydedelim. Düzeltmeyi ayrı bir yayın olarak izleyelim. |
| Shopify · [Organizasyon izinleri](https://help.shopify.com/en/manual/your-account/users/roles/permissions/organization-permissions) | Özel organizasyon rolleri Shopify Plus veya Partner kuruluşlarında sunuluyor. Toplu analiz yetkisi ile tek mağazanın ayrıntılı rapor yetkisi ayrı. Mağaza yönetim izni tek başına uygulama ücretini onaylamıyor. | Bölge direktörüne satış toplamı göstermek, müşteri kayıtlarına erişim veya modül satın alma hakkı vermemeli. |

Bu karşılaştırmada yalnız halka açık üretici belgeleri okundu. Özel hesaplar, rakiplerin iç işleyişi ve ticari sözleşmeleri incelenmedi. 30 birim kuralı İşletmeKontrol'ün fiyat modelidir.

## Sözleşme ve veri sınırı

**Tek hesap altında zincir.** Bugünkü modelde hesap → işletme → şube ilişkisi var. Abonelik hakkı ve hesapta açma tercihi [modül tanımlarında](../apps/api/src/modules/modules.ts), şube kısıtları [şube politikasında](../apps/api/src/modules/branch-policy.ts) yer alır. Şube, hesabın satın almadığı bir modülü açamaz. Operatörün işleme özgü izni ayrıca aranmalı.

**Ayrı hesaplı franchise işletmeleri.** Aynı tabelayı kullanmak, başka hesaptaki müşteriye veya kasaya erişim sağlamaz. Önerilen ilk adım sözleşmeyle belirlenmiş, geri alınabilir ve süreli bir rapor iznidir. Merkez yalnız izin verilen tarih, şube ve ölçüler için toplam alır. Müşteri adı, telefon, ödeme ayrıntısı ve personel özlük bilgisi kapsam dışında kalır. Hesaplar arası yönetim yetkisi ayrıca tasarlanıp sınanana kadar bu görünüm açık sayılmamalı.

### 30 şubede ücret örneği

[Hesaplama](../apps/api/src/billing/pricing.ts) temel paketi kendi fiyat kademelerinden, her seçili modülü ise aylık birim fiyatı ile abonelik şube sayısının çarpımından oluşturur. Aşağıdaki örnek yalnız aylık ek modülleri gösterir. Temel paket ve KDV ayrıca hesaplanır.

| Seçilen modül | Örnek birim fiyat | Açık şube | Faturalanan birim | Aylık net |
|---|---:|---:|---:|---:|
| Satış ve kasa | 100 TL | 30 | 30 | 3.000 TL |
| Kasa bağlantı merkezi | 200 TL | 2 | 30 | 6.000 TL |
| Veri API'si | 50 TL | 1 | 30 | 1.500 TL |
| **Toplam** | | | **90 modül birimi** | **10.500 TL** |

Örnekte Kasa bağlantı merkezi için tek şubeye tanımlanan %25 [ilk ödeme kuponu](../apps/api/src/billing/coupons.ts) 200 TL üzerinden 50 TL indirim sağlar. İlk ay modül ara toplamı 10.450 TL olur. Sonraki ay aynı fiyat ve şube sayısında 10.500 TL olur. Kupon erişim kapsamını daraltmaz. Yıllık teklifte indirim matrahı sunucunun ücretli dönem aylarıyla hesaplanır.

**Gelecekte seçili şubeye lisanslama** ancak ayrı bir sözleşme türüyle önerilir. Sözleşmede şube kimlikleri, asgari alım, yeni açılan şube, devir, kapanış ve dönem farkı kuralları belirlenmeli. Satın alma, yenileme, iade ve yetki kontrolleri aynı kapsamı okuyana kadar standart planda şube seçerek fiyat düşürme sunulmamalı.

## Karar ve yetki matrisi

Aşağıdaki tablo önerilen iş dağılımıdır. Mevcut rollerin kendiliğinden bu yetkilere sahip olduğu varsayılmaz.

| İşlem | Merkez ve hesap sahibi | Bölge sorumlusu | Şube yöneticisi | Kontrol |
|---|---|---|---|---|
| Modül satın alma | Hesap sahibi fiyatı ve dönemi onaylar | İhtiyacı bildirir | Talep eder | Fiyat değiştiyse yeni toplam onaylanır. |
| Şubede özelliği kapatma | Yetkili yönetici etkiyi önizler | Açık işleri izler | İş gününü ve paketleri uzlaştırır | Bağımlı modülün kapanması ve açık kasa engeli görünür. |
| Ürün ve fiyat | Ürün kimliğini ve varsayılanı yönetir | Bölge önerisi ve bitiş tarihi girer | Yerel gerekçeyi ve stok durumunu bildirir | Güncel sürüm ve etkilenen şubeler tekrar doğrulanır. |
| Stok | Depo sevkiyatını onaylar | Gecikme ve eksiği takip eder | Talep açar, fiili teslimi sayar | Talep, çıkış ve teslim aynı belge zincirinde izlenir. |
| Denetim | Soru sürümünü ve kritik eşikleri belirler | Bağımsız inceleyip kapatır | Kanıt sunar ve düzeltir | Kritik bulgunun sahibi kendi düzeltmesini tek başına onaylamaz. |
| Rapor | Sözleşme kapsamındaki toplamı görür | Bağlı şubeleri karşılaştırır | Yetkili olduğu şubenin ayrıntısını görür | Dosya çıktısında da aynı veri sınırı uygulanır. |

## Dört öneri ve ölçülebilir pilot

### 1. Merkez fiyatı ile şube istisnasını uzlaştırma

[Şube fiyatı](../apps/api/src/pos/catalog.service.ts) ve [ileri tarihli fiyat](../apps/api/src/pos/price-schedule.ts) mevcut. Şubenin kendi fiyatı varsa hesaplama onu kullanıyor. Planlı değişiklik zamanı geldiğinde ilgili okuma akışında uygulanıyor. Tüm fiziksel cihazların o saniyede güncellendiği sonucu çıkarılamaz.

Örnek karar: Merkez pidenin fiyatını pazartesi 180 TL'den 195 TL'ye çıkarıyor. Üç şubede 190 TL yerel fiyat var. Önizleme 27 değişiklik ve üç istisna göstermeli. Şube, inceleme sürerken 190 TL'yi 192 TL yaparsa eski önizleme uygulanmamalı. Şube ekranında güncel fiyatın kaynağı, istisnanın süresi ve sürenin sonunda geçecek fiyat görünmeli.

**Pilot ölçümü.** Otuz örnek şubede yürürlük öncesi ve sonrası fiyatları alın. Üç yerel istisna korunsun, 27 değişiklik birer kez yazılsın. Bağlantısı kesik terminal geri gelene kadar “Doğrulanmadı” kalsın. Eski önizlemeyle başarılı yazma sayısı sıfır olmalı.

### 2. Şubeden merkeze ikmal talebi ve eksik teslim

[Depo transferi](../apps/api/src/stock/stock-transfers.service.ts) çıkışı gönderimde, girişi teslimde işler. [Satıştan stok düşümü](../apps/api/src/stock/stock-sales.service.ts) aynı fiş için gereken farkı hesaplar. Bunlara açık talep ve eksik teslim takibi ekleyelim.

Şube 10 koli ister. Merkez 6 koli çıkarır. Şube 5 koli teslim aldığında 4 koli gönderilmeyi bekler, 1 koli araştırılır. Talep anında stok oynamaz. Eksik koli için kabul, iade veya kayıp kararı gerekçeli verilir. Aynı teslim belgesi ikinci kez okutulduğunda yeni giriş oluşmamalı.

**Pilot ölçümü.** On tekrarlı teslim denemesinde fazladan stok girişi sıfır. Kaynak çıkışı 6, hedef girişi 5 ve araştırılan fark 1 koli olmalı. Haftalık raporda eksik teslim miktarını gönderilen miktara bölün. Sevkiyatı olmayan şubeyi sıfır hata ile sıralamayın.

### 3. Saha denetiminde düzeltme ve bağımsız kapanış

[Denetim kuralları](../apps/api/src/inspections/inspection.ts) kritik soru, uygunsuzlukta fotoğraf ve not denetimi içeriyor. [Kasa açılış kontrolleri](../apps/api/src/pos/onboarding/field-report.ts) ise fiyat, cihaz, ödeme ve kurtarma gibi farklı bir hazırlık sürecini izliyor. İki sonucun kaynağını ayrı tutalım.

Bir şube 100 üzerinden 96 alsa bile kritik bir soru başarısızsa bölge sorumlusu durumu görmeli. Şube yöneticisi sorumluyu ve hedef tarihi belirler. Denetçi, düzeltme kanıtını ayrı inceleyip yeniden kontrol sonucu girer. Fotoğrafta müşteri, kimlik ve kart bilgisi bulunmamalı.

**Pilot ölçümü.** İki bölgede beşer uygunsuzluk oluşturun. On bulgunun tamamında sahip ve hedef tarih bulunsun. Kanıtsız kritik kapanış ve tek kişinin hem düzeltip hem onayladığı kayıt sayısı sıfır olsun. İlk tespitten doğrulanmış kapanışa kadar geçen süre ile açık bulguların yaşını ayrı raporlayın.

### 4. Kalite düşüşünü erken fark etme

[Denetim raporları](../apps/api/src/inspections/inspection-reports.service.ts) şube, dönem, puan ve kritik uygunsuzlukları izlemeye temel sağlar. Öneri, aynı ürünle ilgili tekrar eden kalite şikâyetini denetim ve iade nedenleriyle birlikte değerlendirmektir.

Örnek karar: Son yedi günde 500 tamamlanmış pide siparişinde 8 eksik ürün bildirimi varsa oran bin siparişte 16'dır. Önceki eşdeğer dönemde 500 siparişte 3 bildirim varsa oran binde 6'dır. Sorumlu paketleme kontrolünü ve değişen reçeteyi inceler. Bir şikâyet için hem destek talebi hem iade varsa sipariş ve neden üzerinden bir kez sayılır. Küçük örneklemde otomatik yaptırım uygulanmaz.

**Pilot ölçümü.** En az 200 tamamlanmış sipariş, en az beş doğrulanmış olay ve önceki dönemin iki katını aşan oran birlikte gerçekleşirse inceleme önerin. İlk dört hafta her uyarının doğru, yanlış veya belirsiz sonucunu kaydedin. Veri eksik şubeyi puanlamayın. İkinci dönemde aynı kusurun tekrar oranını ve kapanış süresini izleyin.

## Pilot sırası ve durdurma koşulları

Önce iki örnek hesap ve 30 şubeyle yetki, fiyat ve fatura hesaplarını sınayın. Ardından seçilen iki şubede bir yoğun vardiya ve kapanış provası yapın. [Toplu şube işleminde](../apps/api/src/modules/branch-batches.ts) 25 şube sınırı geçerliyse 30 şubeyi 25 ve 5 olarak iki ayrı önizlemeyle işleyin. Arada değişen kayıtları tekrar okuyun. Bu iki grubun tek işlemde birlikte geri alınabileceğini varsaymayın.

İzinsiz hesap erişimi, yanlış ücret, çift stok düşümü veya kayıp ödeme görülürse genişletmeyi durdurup [kriz rehberini](kriz-ve-destek.md) uygulayın. İkinci grubun işlemi başarısız olursa ilk grubun fiili sonucunu koruyun ve kalan şubeleri açıkça listeleyin. Geçiş kararı için kaç şubenin denendiğini, kaçının doğrulandığını ve bekleyenlerin nedenini raporlayın.
