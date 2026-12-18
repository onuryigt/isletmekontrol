# Satış öncesi kabul

Örnek verili denemeyi gerçek tahsilattan ayırın. Test şubesinde müşteri verisi, gerçek kart, canlı mağaza anahtarı veya asıl kasa bağlantısı kullanmayın. Bir şubenin sonuçları diğer şubeler adına onay sayılmaz.

## Kasa provası

1. **Hazırlık.** /panel/satis-ekrani/kurulum sayfasından işletmeyi ve şubeyi seçin. Deneme cihazını /panel/satis-ekrani/terminaller üzerinden eşleyin. Farklı şubeyi seçerek hatalı kasanın açılmadığını, doğru şubeye dönünce beklenen kasa adını ve PIN ekranını doğrulayın.
2. **Tartı.** Deneme ürününde 1 kg tanımlayın. İki ayrı 500 gramlık satır ekleyin. Bir gram daha eklenememeli. Zayi olmadan bir satırı iptal edin. Tekrar 500 gram satılabilmeli. Eski sürümde yukarı yuvarlama ile düşülen miktarlar değişmedi. Geçişte sayaçları sayımla karşılaştırın.
3. **Adisyon.** 300 TL'yi üçe bölün. Bir payı nakit kapatın. Kalan 200 TL'yi ikiye bölüp iki ayrı nakit işlemle tamamlayın. İkinci provada cihazdan onay gerektiren kart yöntemini bağlantısız deneyin. Başarılı görünmemeli. Haricî POS kaydında ancak bağımsız ödeme kanıtı varsa onay verilir. İptal düğmesi adisyonu değiştirmemeli.
4. **Kesinti.** Deneme cihazında bağlantıyı kesip nakit kaydı oluşturun. Uygulamayı tekrar açın, ağı geri getirin. Tek işlem ve tek fiş doğrulayın. Sonucu belirsiz kart işlemini tekrar çekmeyin. Orijinal işlem kaydıyla karşılaştırın.
5. **Mutfak ve baskı.** Deneme kasasında yerel ajan 1.0.2 kullanılmalı. Geçiş öncesi kasa-ajani.json ve kasa-ajani-veri klasörünü yedekleyin, eski ajanı durdurun. Fiş şablonundaki logo bloğu ve logo ayarını kontrol edin. Bir ürün notu, düzeltme ve iptal gönderin. Kâğıt kesintisinden sonra her istasyonda doğru siparişin bir kez çıktığını fiziksel olarak doğrulayın.
6. **Telefon.** Örnek çevrim içi ödemeli siparişi tekrar oluşturun. Yeni sipariş önceki ödemeyi taşımamalı. Tutar değiştiğinde eski ödeme onayı geçersiz olmalı. Teslim saatini boş bırakabilmelisiniz. Yanıt gelmezse aynı formda tekrar deneyin. Sayfayı yenilediyseniz yeni sipariş açmadan önce panoyu kontrol edin. Yeniden açılan form yeni işlem sayılır.
7. **Gün sonu.** Satış, indirim, vergi, ödeme yöntemleri, iptal ve iadeleri bağımsız kayıtla kuruşuna karşılaştırın. Bekleyen işlemler uzlaştırılmadan eski kasayı kapatmayın. Geri dönüşü ayrı test hesabında prova edin.

## Sonuçların kaydı

Şube ekibi kurulum sayfasındaki saha testlerine sonuçları girer. Kullanılan cihazı kapsam dışı işaretlemeyin. Firma ekibi /yonetim/hesaplar altında ilgili müşteri için Kasa raporunu getir düğmesini kullanır. İlk sonucu beklenen zorunlu kontroller, tekrar istenen testler ve başarısız olanlar ayrı listelenir. Donanımın yapılandırılması fiziksel çıktıyı kanıtlamaz.

## Gerçek satış kararı

- **Şube.** Gerçek ÖKC ve kart terminali entegrasyonu için üretici protokolü, yetkili test cihazı ve test erişimi gerekir. Mevcut entegre sürücüler kapalı veya simülasyondur. Haricî kart onayı yalnızca personelin kaydıdır.
- **Sipariş kanalları.** Kullanılacak her yemek platformu için ayrı resmî test ve şube eşleştirmesi gerekir. Yerel sipariş provası tek başına yeterli olmaz. Dış kurye ve mali kapanışta canlı sürücü doğrulanmadan sipariş almayın.
- **Abonelik.** /yonetim/market içinde satış öncesi kontrolleri inceleyin. Satıcı bilgileri ve yasal metinler yetkili incelemeden geçmeli. Ödeme sağlayıcısında ilk ödeme, yenileme, iptal ve iade mutabakatını test edin. Otomatik resmî fatura sağlayıcısı henüz yok. Manuel süreç ayrıca doğrulanmalı.
- **İletişim ve destek.** /yonetim/iletisim içinde yetkili test hesabıyla SMS ve e-posta teslimatını doğrulayın. Destek kodunu kendi deneme müşterinizle deneyin. Erişim iptalinden sonra müşteri paneli kapanmalı.

Karar sahibi, tarih, sürüm, şube, kapsamdaki donanım ve sağlayıcıları kabul tutanağında kaydedin. Şifre, kart, müşteri verisi veya cihaz anahtarı eklemeyin.
