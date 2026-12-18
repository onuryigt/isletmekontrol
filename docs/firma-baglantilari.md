# Firma yöneticisi için test rehberi

İki adımlı doğrulamayla firma yönetimine girin. Testte yalnız bu amaçla ayrılmış hesap, test alıcısı ve örnek içerik kullanın. Sağlayıcı hesabınız test işlemlerinden ücret alabilir.

## Market ve fiyatlar

1. /yonetim/market sayfasında bir ürünün **Ürün dosyaları** düğmesine basın. Dosyalar sunucunun veritabanında her ürün için ayrı, sürümlü bir çalışma alanında saklanır. Uygulama kaynak kodu ve sunucu anahtarları bu alana yüklenmez.
2. product.json içindeki açıklamayı değiştirin. Kimlik, sürüm ve modül bağımlılıkları sunucu kataloğuyla karşılaştırılır. Metin notu için .md veya .txt ekleyin.
3. Bir franchise senaryosu için otuz-sube.test.json ekleyin. İçerik olarak aşağıdaki örneği kullanın.

```json
{"branches":30,"period":"MONTHLY"}
```

4. Gerekçeyle kaydedip testi çalıştırın. Terminaldeki satırlarda ürün, tarife, hesaplanan tutar, uyarılar ve hata kodlarını inceleyin. Fiyat değişikliğini yakalamak için beklediğiniz toplamı kuruş cinsinden expectedTotalKurus alanına yazıp tekrar deneyin. YEARLY yıllık hesaplar.
5. Dosya, tarife veya uygulama sürümü değişince eski test onaya yetmez. Önceki sürümü geri yüklemek yeni taslak açar. Onay merkezi kaydı sabitler. Şube yazılımı dağıtımı, haricî bağlantı ve gerçek tahsilat ayrı işlemlerdir. Terminal yalnız izinli kontrollerin çıktılarını gösterir.

### Tek şubede açıklama denemesi

1. Son taslağı test edin ve onaylayın. **Şube dağıtımı** içinde bir deneme hesabını seçin. Dağıtım yalnızca product.json içindeki description metnini değiştirir. Notlar, test dosyaları ve gerekçeler müşteriye gönderilmez.
2. Şubeyi seçin. Önizlemeyi okuyup **Onaylı metni uygula** ile gerekçenizi kaydedin. Deneme müşterisinin Market ekranında ilgili şubeyi seçip sürümü doğrulayın. İkinci şubede katalog açıklaması korunmalı.
3. Geri alma provası için yeni bir açıklamayı kaydedin, test edin ve onaylayın. Aynı şubeye uyguladıktan sonra **Önceki metne dön** ile önceki şube sürümünü veya **Katalog metnine dön** ile standart açıklamayı geri getirin. **Dağıtım geçmişi** ilgili ürünün bu hesaptaki son 50 değişikliğini gösterir.
4. Tarife veya uygulama sürümü değişince onaylı metni yeni bir şubeye uygulamadan önce testi tekrarlayın. Dağıtım lisans satın almaz, entegrasyon açmaz, fiyatı değiştirmez ve cihazlara yazılım kurmaz.

## İletişim

- /yonetim/iletisim bölümünde etkin panel ayarlarını değişim öncesi **Bağlantı profilleri** ile adlandırıp saklayın. Kanal başına 20 şifreli profil ve tek etkin bağlantı bulunur. Kopyayı silmek sağlayıcıdaki erişim anahtarını iptal etmez.
- SMTP için sunucunun tam alan adı, 465 ile TLS veya 587 ve 2525 ile STARTTLS, kullanıcı, parola, gönderen ve isteğe bağlı yanıt adresi gerekir. Bildirim tercihini kontrol edin.
- SMS için HTTPS 443 üzerinde JSON POST kabul eden sağlayıcı gerekir. Alıcı, mesaj, başlık alanlarını ve telefon biçimini eşleyin. Basic, Bearer veya X-API-Key seçin. Sağlayıcının yanıtında doğrulanacak üst düzey alan ve değer birebir eşleşmelidir. XML, özel imza veya iç içe nesne bekleyen sistemler ayrıca bağdaştırıcı gerektirir.
- Şifreleri işlem gerekçesine veya bağlantı adresine yazmayın. Deneme gönderimi gerçek ileti gönderebilir. Taslakta yalnız yetkili alıcıyı kullanın. Başarılı API yanıtı teslimat kanıtı değildir. Alıcıdan doğruladıktan sonra etkinleştirin. Belirsiz yanıtta tekrar göndermeden önce sağlayıcının kayıtlarına bakın.

## Kurulum asistanı

/yonetim/yapay-zeka bölümünde sağlayıcı anahtarını, modeli, desteklediği görevi ve krediyi ayrı ayrı belirleyin. Kurulum rehberi ve menü okuma OpenAI, Claude ve Gemini destekler. Fotoğraftan menü okumak için görsel girdiyi destekleyen model gerekir. Ürün görseli düzenleme GPT Image 1.5 ile sınırlıdır.

Model erişimi testi sağlayıcının model bilgisini sorgular ve dönen kimliği kontrol eder. Son kontroller altında ayarın sürümüne bakın. AUTH anahtar veya yetki, NOT_FOUND model kimliği, RATE_LIMIT kota, INVALID_RESPONSE yanıt içeriği, NETWORK bağlantı sorunu anlamına gelir. Model takma adı sağlayıcı tarafından farklı bir kimliğe çevriliyorsa tam kimlikle tekrar kontrol edin. Örnek bir menüyle aktarım onayını, çıkan fiyatları, içeriği ve kredi hareketini ayrıca denetleyin. Şube kurulum asistanı ayarları personel belgelerini ve genel rapor asistanını otomatik olarak dış sağlayıcıya açmaz.
