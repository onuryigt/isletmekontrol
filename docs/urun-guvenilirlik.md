# Çok şubeli kasalarda kesintiye hazırlık

Karaali pilotunda önce tek test kasasını ve ikinci bir kontrol şubesini kullanın. Aşağıdaki sayılar önerilen kabul eşikleridir. Mağazadaki gerçek ölçümleri saha raporuna ayrıca yazın. Her deneyde uygulama sürümünü, şube ve terminalin takma adını, iş gününü, kesinti zamanını ve işlemin sonucunu kaydedin. Müşteri telefonu, kart verisi, PIN ve erişim anahtarını kanıtlardan çıkarın.

## 1. Ödeme sonucu belirsizken ikinci tahsilatı önleyin

Banka işlemi onayladıktan hemen sonra bağlantı kesilirse kasiyer aynı tutarı tekrar alabilir. Ödeme isteğini tek bir işlem kimliğiyle saklayın. Sonuç gelmezse kasiyere **Ödeme sonucu kontrol ediliyor** durumunu gösterin. Yeni tahsilatı kilitleyin. Önce aynı kimlikle sağlayıcı sonucunu sorgulayın. Kesin sonuç alınamıyorsa vardiya sorumlusuna banka ve ÖKC çıktısını karşılaştırma görevi verin.

**Kabul ölçütü** — 100 deneme tahsilatında çift çekim ve kayıp kayıt sayısı sıfır olmalı. Cihaz, ödeme sağlayıcısı ve kasa arasındaki net fark sıfır kuruş olmalı. Bağlantı geri geldikten 60 saniye sonra hâlâ belirsiz olan her işlem sorumluya görünmeli.

**İstenecek kanıt** — İki kasadan aynı adisyonu ödeme, onaydan önce ve sonra ağı kesme ve cihazı yeniden başlatma deneylerinin kayıtları. Sağlayıcının test dökümünü işlem kimliğiyle eşleştirin. Otomatik kontroller için `apps/api/test/pos-payment-concurrency.e2e-spec.ts` ve `pos-offline-payment.e2e-spec.ts` dosyalarını kullanın.

## 2. Kesintiden sonra mutfağı ve kasayı aynı siparişte buluşturun

Şube ağı kapandığında kasada bekleyen sipariş, ödeme ve yazdırma işlerini ayrı sayın. Kuyruktaki en eski işin yaşını gösterin. Yeniden bağlanınca her işi ilk kimliği ve sırasıyla gönderin. Yazıcı çıktıyı üretmiş ancak onay göndermemişse görevi kontrol bekliyor olarak işaretleyin. Operatörün istediği ikinci çıktıyı belirgin biçimde **Kopya** olarak basın.

**Kabul ölçütü** — 10 dakikalık kesintide iki terminalden oluşturulan 50 deneme siparişinin tamamı geri gelmeli. Kaybolan sipariş, mükerrer mutfak üretimi ve yanlış şubeye giden fiş sayısı sıfır olmalı. Bağlantı geri geldikten sonra işlerin en az %95’i 90 saniye içinde sonuçlanmalı. Beş dakikayı geçen her işi tek tek inceleyin.

**İstenecek kanıt** — Sipariş kimlikleri, kesinti öncesi ve sonrası kuyruk sayıları, mutfaktaki numaralı fişler ve iptal kayıtları. `apps/api/test/pos-offline-replay.e2e-spec.ts` ve `pos-print-queue.e2e-spec.ts` kontrollerini fiziksel yazıcı kapatma ve kâğıt bitirme deneyleriyle tamamlayın.

## 3. Güncellemeyi tek kasada sınayın ve geri dönüşü prova edin

Güncellemeyi önce işlem beklemeyen bir terminale sunun. Açık ödeme, eşitlenmeyen satış veya baskı varsa kurulumu erteleyin. İlk açılıştan sonra sunucunun döndürdüğü hesap, şube ve yetkileri yeniden doğrulayın. Sağlık denetimi başarısızsa dağıtımı durdurun ve önceki çalışan sürümü açın. Yerel kuyruğu silmeyin. Operatöre hangi sürüme dönüldüğünü gösterin.

**Kabul ölçütü** — Bir sürüm için operatör müdahalesi olmadan en fazla bir yeniden başlatma yapılmalı. Testin hiçbir adımında ödeme sırasında yeniden yükleme görülmemeli. Hatalı sürümden iki dakika içinde çalışan ekrana dönülmeli. Kontrol şubesindeki sürüm, yetki ve bekleyen işlem sayısı değişmemeli.

**İstenecek kanıt** — Sağlıklı sürüm, bozuk paket, çevrimdışı açılış ve eski sürüme dönüş için ekran kaydı ile sürüm günlüğü. `apps/api/test/pos-rollout.e2e-spec.ts` ve `apps/web/src/pages/pos/TerminalRollout.test.tsx` sonuçlarına gerçek hedef cihazın yeniden başlatma kaydını ekleyin. Statik Windows denemesindeki güncelleyici, bağlı şube uygulaması için kanıt sayılmaz.

## 4. Şube sorununu merkezden erken görün ve kapanışta mutabakat yapın

Açık şubelerde son başarılı bağlantı, bekleyen işlem sayısı, en eski işlem yaşı ve belirsiz ödeme sayısını izleyin. Rapor alınamıyorsa **Veri alınamadı** gösterin. Aynı şubeden tekrarlanan uyarıları tek olayda toplayın. Kapanışta fiş, iade ve net satışı şubenin yerel iş günü sınırlarıyla karşılaştırın. Fark varsa şube sorumlusuna ayrıntılı inceleme açın.

**Kabul ölçütü** — Bir kasa üç dakika boyunca haber vermezse merkez en geç dördüncü dakikada uyarı almalı. Bildirimi alan kişi beş dakika içinde olayı üstlenmeli. İş günü sonunda açıklanamayan fiş farkı ve tutar farkı sıfır olmalı. Başka hesaba veya yetkisiz şubeye ait tutar hiçbir ekranda görünmemeli.

**İstenecek kanıt** — Gece yarısını geçen bir iş gününde iki şube ile bağlantı kesme, erişimi iptal etme ve yanlış şube seçme deneyi. Uyarı, üstlenme ve çözüm zamanlarını karşılaştırın. Mobil özeti kasanın aynı dönem dökümüyle doğrulayın. [1.000 şubelik ölçüm](../apps/api/test/branch-runtime-scale.md) tek tek yapılan yetki sorgularını kapsar. Yoğun saat kapasitesi için eşzamanlı terminal testi ayrıca gerekir.

## Yaygınlaştırma kararı

Çift tahsilat, kayıp sipariş, yetkisiz veri gösterimi veya açıklanamayan kasa farkı görülürse yeni şubeye geçişi durdurun. Bekleyen işlemleri tek tek doğrulayın. Düzeltmeden sonra aynı senaryoyu hem pilot hem kontrol şubesinde tekrarlayın. Sonuçları [Karaali pilot planına](pos-karaali-pilot.md) ve paneldeki saha kontrolüne işleyin. Fiziksel cihaz ya da sağlayıcı gerektiren bir kontrol denenmediyse beklemede bırakın.
