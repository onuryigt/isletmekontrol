# Karaali Pidecisi · Android arayan kimliği pilotu

İşletmeye ayrılmış bir Android 10+ telefon ve ayrı bir HTTPS test sunucusu gerekir. Bu sürüm bir aramayı paket kasasında bildirebilir. Siparişi kasiyer açar. Herkese açık örnek kasa bu telefonla eşleşmez.

## Mevcut iş akışını koruma

Android, arayan kimliği rolünü aynı anda yalnızca bir uygulamaya verir. GoPOS'un kullanıldığı cep telefonundaki rolü değiştirirseniz mevcut çağrı aktarımı durabilir. Deneme boyunca ayrı bir telefon ve test hattı kullanın. Kişisel hat takılı çift SIM cihaz kullanmayın. Uygulama hat seçimi yapmaz.

## İlk bağlantı

1. Panelin test şubesinde telefon siparişini açın. Eşleme bölümünde sekiz rakamlı bir kod oluşturun. Kod beş dakika geçerlidir. Kodu kimseyle paylaşmayın.
2. Test imzalı `Kasa-Telefonu-Pilot.apk` dosyasını test telefonuna yükleyin. Güvenilir test sunucusunun HTTPS adresini girin. Adrese `/api` eklemeyin. Cihaza bir isim verip kodu girin.
3. **Şubeyle eşle** ardından **Bağlantıyı kontrol et** düğmesini kullanın. Bu aşamada Android rolünü devralmanız gerekmez. Sunucu cihaz erişimini, telefon siparişi ayarını ve şubenin hizmete açık olduğunu doğrular. Şube adı ile sunucu adresini karşılaştırın. Yanlışsa eşlemeyi kaldırın.
4. Doğru test şubesinde Android arayan kimliği rolünü Kasa Telefonu'na verin ve aktarım onayıyla **Aktarımı başlat** düğmesine basın. Onay verilmeden çağrı aktarılmaz.

## Şubede kontrol listesi

- Bağlantı kontrolü uygulamada doğru şubeyi gösterir. Kasada yeni kayıt oluşmaz. Bu adım Android'in çağrıyı ilettiğini veya kasanın bildirimi aldığını kanıtlamaz.
- Rehberde olmayan bir Türkiye cep numarasından test hattını arayın. Telefon normal çalar, paket ekranında tek bildirim görünür. Sipariş kendiliğinden açılmaz.
- Birinci çağrıyı yanıtlayın. Aynı hattan tekrar arayın. Yeni arama görünür. Eski arama yeniden açılmaz.
- İnternet kesilince arayın, ardından kısa sürede bağlantıyı geri getirin. Zamanında iletilen arama bir kez görünmelidir. Android'in arka plan kısıtları nedeniyle iletim gecikebilir. Uygulama 270 saniyeden eski aramaları göndermez.
- Telefon siparişi kapalıysa bağlantı kontrolü uyarı verir. Cihazın panelden erişimi kaldırıldıysa yeniden eşleme ister.
- Bitirirken **Aktarımı durdur**, sonra **Eşlemeyi kaldır** adımlarını izleyin. İnternet yoksa cihaz kaydını panelden de kaldırın. Android ayarlarından önceki arayan kimliği uygulamasını yeniden seçin.

## Kapsam

Telefon, rehberi veya geçmiş aramaları toplamaz. Yalnızca görünür Türkiye cep numarası, zaman ve olay kimliği aktarılır. Android rehberdeki kişileri uygulamaya hiç iletmeyebilir. Gizli, sabit ve yabancı numaraların siparişini elle alın. Çağrı başlangıç zamanı Android tarafından sağlandığında, aynı numara, aynı başlangıç zamanı ve aynı etkinleştirme için tekrar bildirimleri aynı olay kimliğini kullanır. Zaman sağlanmazsa her bildirim ayrı kimlik alır. Ağ tekrarları her iki durumda aynı olay kimliğini korur.

Test uygulaması üretim dağıtımı için imzalanmamıştır. Gerçek müşteri verileri kullanılmadan önce kişisel veri değerlendirmesi, erişim sınırları ve saklama politikası işletme tarafından doğrulanmalıdır.
