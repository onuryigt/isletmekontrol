# Karaali için beş saha deneyi

**İlk öneri, servis öncesi cihaz kontrolü.** Bir yazıcı arızasını yoğun saatten önce yakalamak, diğer dört denemeyi de daha güvenilir kılar. Ardından aynı masada garson ve mutfak akışını birlikte gözlemleyelim. Kurye denemesini yalnızca işletmenin kendi kuryesiyle yaptığı teslimatlarda açalım.

Aşağıdakiler ürün önerileridir. Koddaki mevcut davranışları her başlıkta ayrıca belirttik. Ölçüler ve hedefler pilot için önerilmiştir. Karaali’de henüz ölçüm yapılmadı.

## 1. Garson · Masayı yeniden açınca son değişikliği göster

**Sahne.** Bir garson masaya iki ayran ekledi. Başka bir garson aynı isteği duyup adisyonu açtı. Ürün listesinin üzerinde “Son ziyaretten beri 2 ayran eklendi” satırı ve mutfağa gönderim durumu görünsün. Satıra dokununca ilgili kalemler vurgulansın. İkinci siparişi engellemeyelim. Aynı ürün gerçekten tekrar istenmiş olabilir.

**Dayanak.** [Masa bağlamı](../apps/web/src/pages/pos/TableContext.tsx) adisyon kilidini ve devralma durumunu gösteriyor. [Komut kuyruğu](../apps/web/src/pages/pos/commandQueue.ts) adisyon işlemlerini yönetiyor. Yeni özellik için terminalin en son gördüğü adisyon sürümünü, sunucunun doğruladığı sürümle karşılaştırmak gerekir.

**Ölçüm.** Deneme masalarında iki garsonla 20 devir senaryosu çalıştırın. İstenmeden iki kez gönderilen kalem sayısını ve masayı açmadan yeni siparişe kadar geçen süreyi kaydedin. Hedef, hatalı tekrarları yarıya indirirken ortanca süreyi bir saniyeden fazla artırmamak.

**Risk.** Bağlantı kesildiğinde eski veriyi yeni gibi göstermek. Sürümler doğrulanamıyorsa değişiklik özeti yerine “Eşitleme bekleniyor” yazın. Kilidi kendiliğinden devralmayın.

## 2. Kurye · Çıkışta poşet ve ödeme kontrolü

**Sahne.** Paketleme çalışanı bir siparişin iki poşet olduğunu işaretlesin. Kurye yola çıkmadan önce ekranda “2 poşet · kapıda kart” görsün. Poşetlerin üzerindeki kısa sipariş kodu ile kendi ekranındaki kodu karşılaştırsın. Önceden ödenmiş siparişte tahsilat uyarısı çıkmasın. Kurye ataması kapalı işletmeler aynı akışı görmesin.

**Dayanak.** [Paket ekranı](../apps/web/src/pages/pos/delivery/DeliveryScreen.tsx) vardiya, atama ve yola çıkarma işlemlerini içeriyor. [Sipariş kuralları](../apps/api/src/pos/delivery/workflow.ts) kurye türüne göre geçişleri ayırıyor. Poşet sayısı ve kontrol olayı yeni veri alanları olacak.

**Ölçüm.** 30 örnek teslimata önceden belirlenen beş eksik poşet veya yanlış tahsilat senaryosu karıştırın. Hedef beş hatayı da çıkıştan önce yakalamak. Kontrolün eklediği süreyi ayrıca ölçün.

**Risk.** İşletme içi kontrolün yanlışlıkla taşıyıcıya yeni çağrı veya ödeme göndermesi. Kontrol yalnızca şube içi olay kaydetsin. Telefon, adres ve müşteri adı poşet kodunda bulunmasın.

## 3. Mutfak · Aynı masanın tabaklarını birlikte çıkar

**Sahne.** Aynı masanın pidesi fırında, salatası soğuk istasyonda. Son benzer siparişlerden fırın için kalan süreyi tahmin edin. Soğuk istasyona “Salataya 2 dakika sonra başla” önerisi gösterin. İşletme hazırlama süresi girmek zorunda kalmasın. Aşçı istediği anda başlatabilsin.

**Dayanak.** [Mutfak ekranı](../apps/web/src/pages/pos/kds/KdsPage.tsx) kart süresi ile istasyon hedefini gösteriyor. [İstasyon yönlendirmesi](../apps/api/src/pos/kitchen/kitchen-routing.ts) ve [servis sırası](../apps/api/src/pos/kitchen/courses.ts) hangi kalemlerin birlikte izlenebileceğini belirlemeye yardımcı oluyor. Tahmin ve istasyonlar arası öneri ayrıca geliştirilecek.

**Ölçüm.** Aynı servis sırasındaki ilk ve son hazır kalem arasındaki saniye farkını ölçün. Benzer yoğunlukta en az 30 masa için ortanca farkı %20 azaltmayı hedefleyin. Son kalemin hazırlık süresinin 90. yüzdeliği uzarsa öneriyi durdurun.

**Risk.** Meze veya tatlı gibi farklı servis sıralarını birbirine bağlamak. Yalnızca aynı servis sırasını değerlendirin. Karşılaştırılabilir örnek azsa ya da mutfak ekranı bağlantısı kesikse süre önermeyin.

## 4. İşletme sahibi · Telefonda vardiya değişiminde üç soru

**Sahne.** Yönetici mobil ekranı açınca üç soruyla karşılaşsın. “Hangi şubede bekleyen tahsilat var?”, “Hangi siparişler gecikiyor?” ve “Hangi kasanın raporu eskidi?” Her satır son veri zamanını ve yetkili kişinin açabileceği ilgili ekranı göstersin. İki şube seçildiğinde aynı saate kadar olan kayıtlar karşılaştırılsın.

**Dayanak.** [Günlük genel bakış](../apps/web/src/pages/panel/DailyOverview.tsx) aynı saate kadar kıyaslama ve yetkiye göre veri gösterimi yapıyor. [Kasa tanılama](../apps/web/src/pages/platform/AccountPosHealth.tsx) teknik ekipteki bekleyen işlem ve rapor yaşı örneğini gösteriyor. İşletme sahibi için yalnızca kendi hesabına ve yetkili şubelerine ait özet sağlayan ayrı bir uç gerekir. Platform yönetici oturumu kullanılmamalı.

**Ölçüm.** Üç örnek şubeye birer sorun yerleştirin. Beş katılımcıdan sorunu, şubeyi ve ilk kontrol adımını bulmasını isteyin. Hedef 15 görevden en az 13’ünün 30 saniye içinde doğru yanıtlanması.

**Risk.** Eksik veriyi sıfır göstermek veya yetkisiz personele finans verisi açmak. Eksik kayıtta “Veri alınamadı” gösterin ve yetkiyi sunucuda uygulayın. Bildirimde tutar ve kişisel bilgi kullanmayın.

## 5. Cihaz bakımı · İlk siparişten önce prova fişi

**Sahne.** Vardiya başında kasa, son eşitleme zamanını ve bekleyen baskıları göstersin. Personel yazıcıyı seçip tek bir mali olmayan prova çıktısı istesin. Çıktıdaki rastgele iki simgeyi ekranda işaretlediğinde doğru yazıcının fiziksel olarak doğrulandığı kaydedilsin. Uyuşmazlıkta önce cihaz eşlemesi ve kâğıt kontrol edilsin.

**Dayanak.** [Bağlantı paneli](../apps/web/src/pages/pos/ConnectionPanel.tsx) bekleyen işlemleri ve çevrimdışı sınırları gösteriyor. [Baskı kuyruğu](../apps/api/src/pos/printing/print-queue.service.ts) ve [kurulum merkezi](../apps/web/src/pages/panel/pos/PosSetupCenter.tsx) kuyruk ile fiziksel çıktı kontrolünün ayrı ele alınmasına imkân veriyor. Simge doğrulaması yeni bir saha adımı olacak.

**Ölçüm.** Yalıtılmış test ortamında kâğıt bitmesi, yanlış yazıcı eşlemesi ve köprü kesintisini ayrı ayrı deneyin. Hedef üç sorunun da ilk satıştan önce bulunması ve normal provanın 60 saniyeden kısa sürmesi.

**Risk.** Tekrar yazdırma sırasında çift çıktı veya satış kaydı oluşturmak. Prova işini ayrı kimlikle, açıkça “TEST” işaretli ve yalnızca desteklenen mali olmayan yazıcılarda çalıştırın. Bekleyen satışları silmeyin. Belirsiz yanıtta otomatik yeniden gönderim yapmayın.

## Pilot kararı

Her denemeyi örnek verilerle, tek şubede ve ayrı bir özellik anahtarıyla başlatın. Başlangıç ölçümünde öneri kapalı, ikinci turda açık olsun. Aynı senaryoların sırasını değiştirin. Sonuçlara örnek sayısını, cihaz türünü ve bağlantı koşullarını ekleyin. Hatalı tahsilat, veri kaybı veya başka şubeye ait veri görünmesi halinde denemeyi durdurun. Canlı satış ve mevcut GoPOS kayıtları bu provaların dışında kalır.
