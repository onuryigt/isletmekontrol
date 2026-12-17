# 01 · Ürün, deneyim ve saha araştırması direktörlüğü

**Görev** — Bir işletme sahibinin kendi menüsüyle ilk deneme satışını yardım almadan tamamlamasını, ekibinin yoğun serviste siparişi doğru hazırlayıp tek kez tahsil etmesini sağlamak. Direktör, kullanıcı sorununu ve başarı ölçüsünü tanımlar. Ürün ekibi bu ölçüleri sahada doğrular. Kasa güvenliği, müşteri verisi ve mevcut satış düzeni her deneyin sınırıdır.

Bu belge bir çalışma önerisidir. Rol isimleri görev dağılımını tarif eder. Personel ataması, kurulmuş araştırma programı, sözleşme veya yayın kararı anlamına gelmez.

## Bugün elimizdeki kanıt

| Alan | Depoda doğrulanabilen davranış | Açık soru ve gerekli kanıt |
|---|---|---|
| Kendi kendine kurulum | `apps/web/src/pages/panel/pos/PosSetupCenter.tsx` adımları şubeye bağlar. `apps/api/src/pos/onboarding/readiness.controller.ts` yapılandırmayı değerlendirir. | İlk kez kullanan işletmeci yardım almadan örnek satışa ulaşabiliyor mu? Ekran kaydı izni olan bir deneme ve görev süresi gerekir. |
| GoPOS geçişi | `LegacyCustomers.tsx` alan eşleme ve 500 satırlık bölüm onayı sunar. `apps/api/src/pos/delivery/legacy.ts` mevcut ad ve adreslerle çakışmayı inceler. | Şubenin gerçek dışa aktarımı hangi alanları içeriyor? İzinli, kişisel bilgileri örnek değerlerle değiştirilmiş bir dosya ve kayıt sayılarının karşılaştırması gerekir. Tüm geçmişin taşınabildiği henüz gösterilmedi. |
| Tahsilat | `apps/web/src/pages/pos/payment/CashRecovery.test.tsx` kaybolan yanıtta aynı anahtarın ve görülen bakiyenin korunduğunu, kuyruk hatasında ikinci girişimin durduğunu sınar. | Banka cihazı, yazıcı ve kasa birlikte çalışırken gerçek kesinti davranışı cihaz sağlayıcısıyla doğrulanmalı. |
| Destek ve görünürlük | `apps/web/src/pages/platform/AccountPosHealth.tsx` kayıt zamanını, hata sayılarını ve elle bildirilen saha sonuçlarını gösterir. | Son temas zamanı mevcut bağlantıyı doğrulamaz. Destek personelinin ekrandan doğru tanıyı ne sürede bulduğu ölçülmeli. |
| Modül ve entegrasyon | `apps/web/src/pages/panel/market/MarketPage.tsx` kurulum kayıtlarını şubeye göre gösterir. `FranchisePage.tsx` karar önizlemesi sunar. | Sağlayıcı erişimi, sipariş teslimi ve tahsilat için ayrı uçtan uca kanıt gerekir. Bir talep onayı otomatik satın alma hakkı vermez. |

Kullanıcı geri bildirimi tasarımın ilk sürümünün anlaşılmadığını, ürün seçiminde zorunlu not penceresinin zaman kaybettirdiğini ve tablette çift klavyenin sorun yarattığını gösteriyor. Bunlar tek kullanıcıdan gelen güçlü işaretlerdir. Diğer işletmelerde sıklığını henüz bilmiyoruz. Simpra için kararlılık, Kardo için yenilik, Mahalle POS için sadelik ve GoPOS için entegrasyon genişliği araştırma başlıklarıdır. Rakip ürünlerin performans sıralaması ölçülmedi.

## Ekip ve karar hakları

| Sorumlu | Sürekli teslimi | Karar alanı |
|---|---|---|
| Ürün direktörü | Üç aylık hedefler, kanıta dayalı iş sırası, durdurulan fikirlerin gerekçesi | Deneme bütçesi içinde öncelik ve ekip dağılımı. Güvenlik şüphesinde pilotu durdurur. |
| Kasa ve servis ürün yöneticisi | Garson, mutfak, kurye ve tahsilat görevlerinin baştan sona senaryoları | Hangi sorunun tek akışta çözüleceği ve kabul ölçütü |
| Kurulum ve geçiş ürün yöneticisi | İlk kullanım, modül seçimi, alan eşleme ve geçiş kontrol listesi | Sihirbazdaki sıra, geri dönüş adımları, örnek veri kapsamı |
| Deneyim tasarımcısı | Dokunmatik kasa, küçük ekran ve klavye için çalışan prototip | Bileşenler, bilgi sırası, Türkçe işlem metinleri ve erişilebilirlik |
| Saha araştırmacısı | İzinli gözlem planı, görev kayıtları, karşıt örnekler | Katılımcı seçimi, soru biçimi, anonimleştirme ve görüşmeyi durdurma |
| Ürün analisti | Ölçüm sözlüğü, deney sonuçları, şube ve cihaz kırılımları | Veri kalitesini yetersiz bulursa başarı iddiasını geri çevirir |
| Pazar ve ortaklık sorumlusu | Kaynak tarihli rakip karşılaştırması, geçiş maliyeti, entegrasyon talep listesi | Yeni segment veya sağlayıcı için araştırma önerir. Ticari taahhüt vermez. |

Ürün direktörü örnek veriyle deney başlatabilir, sonuçsuz deneyi kapatabilir ve riskli sürümü durdurabilir. İzin genişletme ve müşteri verisi kullanımı için güvenlik ve veri sorumlularının, fiyat ve mali işlem için finansın, gerçek cihaz bağlantısı için mühendislik ve bağımsız kalitenin kabulü gerekir. Yayın yetkilisi ve işletme sahibi kendi kapsamlarında canlı geçişe ayrıca karar verir. Kritik itiraz açıkken takvim gerekçesiyle yayın yapılmaz. İtiraz sahibi, yeniden açma şartı ve sonraki değerlendirme tarihi karar kaydında bulunur.

## Talep beklemeden ürün keşfi

Her hafta araştırmacı ile bir ürün yöneticisi beş kaynağı tarar. Erişim yoksa varsayımı kaydeder, sahte gözlem üretmez.

1. **İşin yapıldığı yer.** Öğle yoğunluğu ve kapanışta izinli iş akışı gözlemi yapın. Özellikle siparişin başka kişiye geçtiği anda duraksama, kâğıda yazma ve tekrar sorma davranışını sayın.
2. **Destek kayıtları.** Yetkili, anonimleştirilmiş sorun sınıflarını şube ve vardiya sayısına bölün. Aynı olayın üç destek kanalında geçmesini tek vaka sayın.
3. **Ürün kullanımı.** Veri toplama onaylandıysa tamamlanamayan adımları, geri dönüşleri ve uzun beklemeleri inceleyin. Müşteri adı, telefon, adres, not metni, ödeme bilgisi ve ekran görüntüsü analitik olaylarına girmez.
4. **Pazar.** Kamuya açık sürüm notlarını, izinli demoları, kurulum belgelerini ve fiyat koşullarını tarih ve kaynakla kaydedin. Şube hesabında kayıt açmayın. Karşılaştırmada aynı örnek sipariş, bağlantı koşulu ve cihaz sınıfını kullanın.
5. **Başarısız geçişler.** İzin veren işletmecilere son bıraktıkları adımı ve eski kasaya dönüş nedenini sorun. Ürünü satın almayanları örnekleme dahil edin. Sık kullanılan hizmeti kaldırmanın maliyetini de ölçün.

Her bulgu için araştırmacı bir sayfalık kayıt açar. Kayıtta rol, görev, bağlam, gözlenen davranış, tekrar sayısı ve payda, karşı örnek, olası zarar, en küçük sınama, sorumlu ve karar günü bulunur. Haftalık toplantıda bir yeni fikir ve bir mevcut özelliği sadeleştirme deneyi seçilir. Aynı anda en fazla iki saha deneyi yürütmek önerilir. Kritik ödeme ve veri sorunları bu sınırdan bağımsız olarak hemen ele alınır.

### Öncelik ve karar akışı

Önce veri kaybı, çift tahsilat, yetki ihlali ve mutfağa kayıp sipariş risklerini ayırın. Bunlar normal fikir kuyruğuna girmez. Diğer konularda haftalık etkilenen görev sayısını işlem başına kayıp saniyeyle çarpın. Önerinin kaç mühendislik günü ve kaç saat işletme eğitimi gerektirdiğini yanında gösterin. Tek şube gözlemini bütün pazara çarpmayın. Yaygınlık belirsizse önce gözlem yapın.

1. **Sorunu doğrulayın.** Son yaşanan olayı kendi kelimeleriyle anlattırın. Mevcut kestirme yolu ve çözümsüz kalırsa etkisini yazın.
2. **İki tasarım deneyin.** Mevcut akışı başlangıç ölçümü olarak saklayın. Basit metin veya yerleşim değişikliğini yeni modülle aynı ölçülerde kıyaslayın.
3. **Kabul örneğini yazın.** Beklenen ekran, sunucu sonucu, hata halinde gerçek veri durumu ve güvenli geri dönüş tanımlanır. Her senaryoda yetkisiz rol ve eski önizleme de denenir.
4. **Prova yapın.** Sentetik veri, tek şube ve geri alınabilir ayar kullanın. Açık adisyonu, bekleyen ödemeyi ve yazıcı kuyruğunu koruyarak önceki sürüme dönmeyi sınayın.
5. **Karar verin.** Direktör sürdürme, düzeltme, genişletme önerisi veya kapatma kararını gerekçesiyle kaydeder. Sonuç olumsuzsa da ölçüm ve sınırlar saklanır. Bir sonraki toplantıda karar sahibi, açık işler ve son tarih kontrol edilir.

## Karaali için ilk araştırma planı

İlk turda işletmeci, deneyimli ve yeni garson, mutfak sorumlusu, paket hazırlayan çalışan ve kurye rollerine ulaşmayı hedefleyin. Aynı kişinin birden çok rol üstlendiği durumları işaretleyin. Küçük örneklemin sonucu tek şubeye aittir. İkinci turda başka bir işletme tipinde tekrarlayın.

- **Kurulum.** İşletmeci deneme şubesini seçsin, örnek ürünleri yüklesin, iki adresli müşteri dosyasındaki tutarsızlığı düzeltsin. Yardım talep ettiği noktayı ve geri dönüşünü gözleyin.
- **Garson.** İki masaya benzer sipariş verin. Garson bir kaleme not eklesin, başka masaya geçsin ve ilk masaya dönsün. Hatalı masaya ürün ekleme ile istemsiz klavye açılışını sayın.
- **Mutfak ve kurye.** Bir siparişte pide ve soğuk içecek kullanın. Bir ürün geciksin. Hazırlama ve teslim aşamalarında paket ve ödeme türü nasıl doğrulanıyor, ölçün.
- **Tahsilat ve destek.** Örnek ödeme yanıtını kaybettirin. Başka kasadan bakiye değişikliğini simüle edin. Destek ve kasiyerin aynı işlemi tekrar başlatmadan doğru kaydı bulmasını izleyin.

Yönlendirmesiz ilk turdan sonra katılımcıya “Son işlem sizce şu an nerede?” ve “Neye bakarak karar verdiniz?” sorularını sorun. Katılımcıya açıklama yapıldıysa görev yardımlı kabul edilir. Gerçek müşterileri, canlı GoPOS kayıtlarını ve gerçek kartları deney dışında tutun. Ayrıntılı fikirler [saha önerilerinde](../urun-saha.md) bulunur.

## Tasarım ve pazar yaklaşımı

Dokunmatik kasada en sık görevler tek elle erişilebilir olmalı. Ürüne dokunma sepete ekler, satıra dokunma not veya seçenekleri açar. Dahili klavye açıkken toplam ve kaydet düğmesi görünür kalmalı. Metinle desteklenen durumlar, görünür odak, yeterli kontrast ve en az 44 × 44 CSS piksel dokunma hedefi önerilir. Neon mint ana eylemde kullanılabilir. Kritik işlem, çevrimdışı kayıt ve kesinleşmiş ödeme yalnız renkle ayrılmaz. Uzun ürün adları ve Türkçe karakterlerle küçük ekran testi yapılır.

İlk hedef kitle, masa ve paket siparişini aynı kasada yürüten küçük ve orta ölçekli restoranlardır. İlk değer önerisini eski kasadan güvenli geçiş ve kısa eğitim süresi üzerinden sınayın. İkinci hedef birden çok şubeli işletmelerdir. Yöneticiye ortak ayar, şubeye istisna ve merkeze görünürlük sunmanın değerini ölçün. Hedefler pazar büyüklüğü iddiası içermez.

| Segment | Satın alma öncesi gösterim | Kararı değiştirecek kanıt |
|---|---|---|
| Tek şube | Menüden ilk örnek fişe kadar işletmeci yönetsin | Kurulum süresi ve ilk hafta destek yükü |
| Paket ağırlıklı | İzinli deneme siparişinin kabul, iptal, hazırlık ve kurye adımları | Platform bazında doğrulanmış teslim ve hata telafisi |
| Çok şubeli | Merkez kuralı, iki farklı şube istisnası ve yetkisiz talep | Yanlış şube değişikliği olmaması ve yönetici işlem süresi |

Fiyat araştırmasında aynı sepet için şube, terminal, kurulum, harici sağlayıcı ve desteğin toplam maliyetini karşılaştırın. Modül bedeli, sağlayıcı komisyonu ve vergi ayrı gösterilmeli. Desteklenmeyen entegrasyonları teklif kapsamına almayın. İşletme sahibi menüyü ve fiyatı doğrulamadan dışarıya yayın yapılmaz.

## Ölçüm sözlüğü ve önerilen eşikler

Aşağıdaki eşikler başlangıç hipotezidir. Gerçekleşen sonuç olarak kullanılamaz. İlk ölçümden sonra değişiklik gerekçesi kayda alınır. Her rapora dönem, görev sayısı, tekil şube ve çalışan sayısı, sürüm, cihaz türü ve bağlantı koşulu eklenir.

| Gösterge | Hesaplama | İlk hedef ve sıklık |
|---|---|---|
| Yardımsız ilk prova | İlk oturumda örnek satış ve ödeme kontrolünü tek başına tamamlayan yeni işletmeler / provaya başlayan işletmeler | İlk 10 denemede en az 8, haftalık |
| İlk fişe süre | Test şubesi seçimi ile doğrulanan ilk örnek fiş arası medyan dakika. Bırakanlar ayrıca sayılır. | Medyan 20 dakikanın altında, haftalık |
| Sipariş hatası | Yanlış ürün, adet, masa veya eksik not bulunan görev / tamamlanan görev | Başlangıca göre %25 azalma, her saha turu |
| Paket hızı | Ürün seçimi başlangıcından doğru paket onayına kadar medyan ve 90. yüzdelik süre | Medyanda %15 iyileşme, hata oranı artmamalı |
| Aktarım bütünlüğü | Kaynak satırları ile işlenen, atlanan ve incelemede kalan satırların karşılaştırması. Müşteri ve adres sayısı ayrıca denetlenir. | Açıklanamayan satır farkı ve izinsiz güncelleme sıfır, her aktarım |
| Tahsilat bütünlüğü | Benzersiz işlem başına yinelenen tahsilat, kayıp ödeme ve açıklanamayan gün sonu farkı | Her biri sıfır, her prova |
| Destek tanısı | Doğru şube ve ilk güvenli adımı bulmaya kadar medyan süre | 2 dakika altında, aylık |
| Sürdürülebilir kullanım | Dördüncü haftada hedef görevleri tamamlayan pilot şubeler / dört haftayı dolduran pilot şubeler | İlk dönem baz değeri çıkarılır, aylık |

Tekrarlı görevlerde aynı kişinin hızlanmasını tasarım etkisinden ayırmak için görev sırasını değiştirin. Az sayıdaki gözlemlerde ham adetleri ve aralığı yazın. Hızdaki iyileşme, daha fazla hata veya yanlış tahsilat pahasına kabul edilmez.

## İlk 30, 60 ve 90 gün

**İlk 30 gün.** Direktör görev sahiplerini belirler. Araştırmacı izinli saha örneklemini, analist başlangıç ölçümünü, tasarımcı telefon, tablet ve kasada kritik adımları çıkarır. Geçiş yöneticisi örnek dosyada müşteri, adres ve satış eşlemesini belgeler. Çıkış şartı, ilk prova için yazılı senaryolar, sorumlu kişiler ve geri dönüş adımlarının bulunmasıdır.

**31–60. günler.** En sık iki kesintiyi örnek ortamda sınayın. Bir deney servis hızına, diğeri veri veya ödeme güvenliğine odaklansın. Yeni çalışanla yönlendirmesiz ikinci tur yapın. Ortaklık sorumlusu gereken her platform için erişim, test hesabı, iptal ve mutabakat durumunu kanıtla işaretlesin. Başarısız adım varsa genişleme bekler.

**61–90. günler.** İzinli ikinci işletmede aynı senaryoları tekrarlayın. Direktör hedeflerle sonuçları, maliyeti, vazgeçilen fikirleri ve açık riskleri tek karar dosyasında toplar. Finans, mühendislik, kalite, destek ve işletme sahibinin kendi kabulü olmadan canlıya geçiş yapılmaz. Sonraki çeyrek için her hedefin sahibi, kanıt kaynağı, kontrol günü ve durdurma koşulu belirlenir.
