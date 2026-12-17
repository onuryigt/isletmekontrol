# Karaali Pidecisi · Pilot 1

Bu sürüm izole kurulum ve veri aktarımı denemesi içindir. Şubenin satışları GoPOS üzerinden devam eder. Gerçek müşteri bilgisini, sağlayıcı anahtarını veya canlı mağaza kodunu deneme paketine girmeyin.

## İlk kurulum

Mac paketini yeni bir klasöre açın. Önceki denemeyi kapatın. Kasa.command dosyasını çalıştırın. İlk açılışta internet gerekir. Terminal penceresinde yalnız yerel deneme için üretilen panel kullanıcısı ve parolası görünür. http://127.0.0.1:34190/giris üzerinden giriş yapın. Otomatik açılan kasa ekranında yalnız PIN kullanılır.

1. Satış kataloğunda **Kurulum asistanı** düğmesine basın. Doğrudan yol http://127.0.0.1:34190/panel/satis-ekrani/katalog?kurulum=1
2. **Örnek pide menüsüyle dene** seçeneğinden başlayın. Ayran fiyatı boş gelmeli. Tüm fiyatları ve vergi oranlarını kontrol edin. Onaydan sonra tutar değiştirirseniz yeniden onay istenir.
3. Ürünleri kaydedin. Aynı ürünü tekrar aktarmayı deneyin. Çakışan ürün varsa tüm liste durmalı. Paylaşılan katalog tüm işletmeyi, QR açıklaması seçilen şubeyi etkiler.
4. Bir ürün seçin, kendi fotoğrafınızı ekleyin ve kontrol edip kaydedin. Görsel ürün kartına bağlıdır. Satış kataloğundan POS yenilemesi yapın. QR ve mobil menü ayarlarından ilgili şubedeki görünürlüğü kontrol edin.
5. Salon, ödeme yöntemleri ve terminal ayarlarını gözden geçirin. Deneme sonunda Terminal'de Control + C ile kapatın.

Örnek taslak elle hazırlanmıştır. Mac paketinde ücretli yapay zekâ ve dış sipariş köprüsü kapalıdır. Yetkili test sunucusunda açıkça izin verilen şubeler fotoğraf, yazı, QR görseli veya halka açık HTTPS menü adresinden taslak alabilir. AI isteği en fazla dört görsel ve 200 ürün kabul eder. JavaScript, oturum, PDF veya yönlendirme gerektiren sayfalarda ekran görüntüsü veya menü metni kullanın. Ürün içeriğini, porsiyonu, fiyatı ve alerjen bilgisini işletme doğrulamalıdır. Fotoğraf düzenleme kullanıcı onayı ile başlar, ayrıca onaylanmadan ürün kartına yazılmaz. Üç stil stüdyo, gün ışığı ve koyu fondur. Sağlayıcı yapılandırması ve işlem sınırları için [AI ayarlarına](../apps/api/src/pos/onboarding/ai.md) bakın.

## Eski kasadan aktarım

- **Müşteri ve adresler.** Panelde Satış ekranı → Ayarlar ve profiller → GoPOS müşteri aktarımı. İlk CSV veya XLSX sayfasındaki sütunları eşleyin. Örneği iki kez yükleyin. İkinci yükleme yeni müşteri açmamalı. Önizleme 15 dakika geçerlidir. Her 500 satırlık bölüm ayrı onaylanır. Başarılı bölümler daha sonraki bir bölüm hata verirse korunur. Türkiye cep numarası olmayanlar veya aynı numarada farklı adlar elle incelenir. Saklama sürelerini ve veri işleme yetkisini önce belirleyin.
- **Satış geçmişi.** Yönetici panelinde Kasa bağlantı merkezi → Kasa bağla → GoPOS. [Veri API](https://developers.gopos.com.tr/) lisansı, şube anahtarı ve storeGoId gerekir. Yalnız yetkili test sunucusunda ve önce anonim örnekle çalışın. İlk ve son gün dahildir. Önce kapanmış tek bir gün seçin, ilk gün önizlemesini alın. Belgedeki sorgu biçimi açık olsa da satış satırlarının gerçek alan adları, parasal birimi, saat sınırları, iade ve iptal gösterimi doğrulanmalıdır. Uyuşmazlıkta durun. İşletmenin gün sonu gece yarısından farklı ise iş günü dağılımını ayrıca inceleyin.
- **Kontrol.** Adisyon adedi, iptaller, iadeler, indirim, net tutar, vergi ve ödeme türlerini kaynak raporla karşılaştırın. Önce izole test hesabında çalışın. Geçmiş satışlar raporlara girer. Yeni kasa işlemi, mutfak çıktısı ve mali belge oluşturulmaz. Aynı kaynak şubesi ve çakışan tarihler engellenir. Dosya ile daha önce alınmış başka kaynakları ayrıca kontrol edin. İlerleyen günlerden biri durursa önceki günler korunur. Son güne ulaşıldığında çekme duraklar.
- **Ürünler.** Satış kataloğundaki Kasadan gelen ürünleri içe al akışını geçmişte satılmış ürünler için kullanın. Hiç satılmamış ürünler, tarifler, stoklar, masa düzeni, hareketli hesaplar, sadakat bakiyeleri, muhasebe belgeleri ve personel geçmişi için ayrı dışa aktarma ve eşleme gerekir. Bunlar otomatik taşınmaz. Şifre, kart verisi veya API anahtarı taşımayın.

GoPOS satışlarının kimliği marka, kaynak şube ve adisyon üzerinden kurulur. Ayrı müşteri dışa aktarımı bütün satışların doğru kişiye eşlendiğini garanti etmez. Numara doğrulanmadan kişi birleştirmeyin. Yeni markalar için satış adaptörü pos-hub/adapters dizinine, müşteri sütun eşlemeleri ortak aktarım ekranına eklenir.

## Sipariş ve telefon bağlantıları

[Yemek platformu bağlantı sözleşmesi](../apps/api/src/pos/delivery/BRIDGE.md) dört kanal için ortaktır. İş ortağı veya doğrudan platforma özel çevirici ve test yetkisi gerekir. Siparişler sadece paket ekranı görünürken kontrol edilir. Kendi kuryesine teslim edilecek siparişlerde şubeye ait müşteri ve adres kimliği gerekir. Dış iptal, mali fiş ve gerçek tahsilat doğrulanmadan şubeyi taşımayın. GoPOS ile paralel otomatik kabul açmayın.

[Android test telefonu](pos-karaali-android.md) ayrı bir cihazda ve ayrı HTTPS test sunucusunda eşlenir. Şubenin mevcut Caller ID rolünü değiştirmeyin.
