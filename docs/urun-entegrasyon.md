# Karaali pilotu için beş entegrasyon fırsatı

İlk hedef, Karaali Pidecisi’nin kapanmış bir iş gününü yeni sistemde aynı tutarlarla görebilmesi. Ardından servis yoğunluğunda yanlış müşteri, mükerrer paket ve ikinci kurye risklerini ayrı ayrı sınayabiliriz. Aşağıdaki ölçüler önerilen kabul eşikleridir. Sahadan alınmış sonuçlar veya tamamlanmış ürün özellikleri olarak okunmamalı.

Pilot boyunca şube GoPOS kullanır. [Pilot kılavuzundaki](pos-karaali-pilot.md) izole ortamda sentetik kayıtlarla başlanır. Hiçbir deneme canlı sipariş kabul etmez, kurye çağırmaz veya mali belge üretmez. İzinli sağlayıcı test ortamı yoksa ilgili bağlantı doğrulanmamış kalır.

## 1. Eski kasadan geçişte iki tarafın imzalayabileceği gün sonu raporu

**Kullanıcı kararı.** İşletme sahibi ve muhasebeci hangi günün eksiksiz taşındığını birlikte görebilsin. [GoPOS Veri API](https://developers.gopos.com.tr/) ilk kaynak için bir başlangıç sunuyor. Karaali’nin lisansı ve dönen alanların anlamı henüz doğrulanmadı.

**İlk teslim.** Geçişi yapan bayi, kaynak raporu ve içe aktarma önizlemesini aynı iş günü için yan yana görür. Fiş adedi, iptal, iade, indirim, vergi ve ödeme türü bazında farkı indirir. Rapor, ürün reçetesi veya sadakat bakiyesi gibi kapsam dışı kalemleri de listeler. Sonraki POS markası aynı rapora kendi alan eşlemesini sağlar.

**Saha ölçümü.** Gece yarısını aşan vardiya, iade ve bölünmüş ödeme içeren üç örnek gün kullanılır. Her gün tutar farkı 0 kuruş ve adet farkı 0 olmalı. İkinci yüklemede yeni kayıt sayısı 0 olmalı. Açıklanamayan farkta bir sonraki güne geçilmez. Müşteri eşlemesi ayrıca incelenir, ortak telefon numarası iki kişiyi tek başına birleştiremez.

## 2. Pazaryeri iş ortakları için sürüm bazında uygunluk testi

**Kullanıcı kararı.** İşletmenin kurulum ekranında hangi kanalın hangi iş ortağıyla sınandığı görülür. Yemeksepeti, Getir Yemek, Migros Yemek ve Trendyol Yemek için mevcut [ortak köprü](../apps/api/src/pos/delivery/BRIDGE.md) platformların kendi yetkilendirme ve sipariş sözleşmelerini tamamlamıyor.

**İlk teslim.** Her iş ortağına aynı örnek mağaza ve 12 sipariş senaryosu verilir. Eksik ürün kodu, farklı fiyat, yanlış mağaza, tekrarlanan sipariş, sonradan iptal ve yanıt kaybı örnekleri bulunur. Market kartında kanal, iş ortağı, bağlayıcı sürümü, son test tarihi ve geçen senaryolar görünür. Yeni sürüm eski sınama sonucunu devralmaz.

**Saha ölçümü.** Her kanal için 12 senaryonun tümü kendi beklenen sonucunu vermeli. Yanlış şubeye düşen sipariş ve ikinci mutfak çıktısı sayısı 0 olmalı. Örnek sürücüyle geçen testler canlı kullanıma uygunluk sağlamaz. Otomatik kabul, iş ortağının gerçek test mağazasında doğrulama tamamlanana kadar kapalı tutulur.

## 3. Android ve santral çağrılarını aynı müşteri seçimine bağlama

**Kullanıcı kararı.** Personel, gelen çağrıda eşleşen müşteriyi görür ve sipariş açmayı kendisi seçer. [GoPOS özellikleri](https://www.gopos.com.tr/ozellikler/) Android ve santral seçeneklerini tanıtıyor. [Mahalle POS görsel incelemesi](rc3-mahalle.md) küçük ekranda ana işlem ve toplamın görünürlüğü için referans sağlıyor.

**İlk teslim.** Android uygulamasıyla başlayan ortak çağrı kaydı yalnızca şubeyi, hat kimliğini, çağrı kimliğini ve gereken numarayı alır. Santral firmaları aynı sözleşmeye bağlanabilir. Açık sepetin üstüne tam ekran pencere gelmez. Birden çok eşleşmede adres otomatik seçilmez. Gizli aramada elle arama seçeneği korunur.

**Saha ölçümü.** [Ayrı test telefonunda](pos-karaali-android.md) kayıtlı, bilinmeyen, gizli ve tekrar eden çağrıların her birinden 10 deneme yapılır. Tanınan aramaların en az 9’unda kart 3 saniye içinde görünmeli. Yanlış müşterinin adresinin gösterilmesi veya otomatik sipariş oluşması testi durdurur. Zaman ölçümünde numara tutulmaz. Mevcut GoPOS telefonunun rolü değiştirilmez.

## 4. Kurye firmaları arasında güvenli devir

**Kullanıcı kararı.** Bir taşıyıcı zamanında yanıt vermediğinde kasiyer siparişin kimde olduğunu görebilsin. [GoPOS Kurye API](https://developers.gopos.com.tr/courier.html) kabul, ret ve iptal adımları için referans veriyor. [Simpra incelemesinde](rc3-simpra.md) kesinti sonrası kesin davranış doğrulanamadı. Yanıt kaybını ayrıca sınamak bu nedenle önemli.

**İlk teslim.** Her taşıyıcı çağrısına takip kimliği verilir. Yanıt kaybolursa aynı kimlikle durum sorgulanır. Kesin ret veya iptal onayından sonra işletmenin kendi kuryesine ya da başka bir firmaya devir açılır. Durum sorgusunu desteklemeyen taşıyıcı için yetkili kişiye doğrulama görevi düşer.

**Saha ölçümü.** İki taşıyıcı simülatöründe 20 çağrının 5’inde kabul yanıtı kesilir. Aynı siparişte iki aktif kurye ve mükerrer tahsilat sayısı 0 olmalı. Sonucu bilinmeyen tüm çağrılar vardiya tesliminde görünmeli. Operatörün karar süresi kaydedilir, müşteri adresi yalnız atanmış taşıyıcıya iletilir.

## 5. Bayi ve muhasebe yazılımı için sınırlı süreli veri erişimi

**Kullanıcı kararı.** Sahip, muhasebeciye yalnız uzlaşma için gereken veriyi açar. [Kardo karşılaştırması](rc3-kardo.md) satış ve ödeme akışlarını gösteriyor. [Kardo bağlayıcısında](../apps/api/src/pos-hub/adapters/kardo.ts) sorgu maliyeti de dikkate alınıyor. Gereksiz tekrarlar hem maliyet hem veri paylaşımı riskini artırır.

**İlk teslim.** Veri API’sinde örnek bir muhasebe profili sunulur. Şube, son geçerlilik tarihi, iş günü, fiş toplamları ve ödeme kırılımı görünür. Telefon ve adres dışarıda kalır. Muhasebe firması yalnız son eşitlemeden sonra değişen kayıtları alır. Sahip, bağlantının son erişimini ve reddedilen çağrıları tek ekrandan izler.

**Saha ölçümü.** İki örnek şubeden yalnız birine izin verilir. 100 fişlik ilk eşitlemeden sonra bir iade eklenir. İkinci eşitlemede yalnız ilgili değişiklik aktarılmalı. Diğer şubeden, süresi dolan anahtarla veya iptal sonrasında dönen fiş sayısı 0 olmalı. Günlük sağlayıcı çağrı sayısı ve harcanan kredi raporlanır. Erişim kapsamı fiyatı değiştirmez. Satın alınan her modül abonelikteki tüm şubeler üzerinden ücretlendirilir.
