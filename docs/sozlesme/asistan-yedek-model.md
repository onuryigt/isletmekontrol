# İlk model hata verince sıradaki dener: ekran sözleşmesi

Sunucu hazır; ekranda yalnız ayar metni değişir.

- `PUT /ai/settings` içindeki `modelOrder` ve `taskModelOrder` artık yalnız ilk seçimi değil **deneme sırasını** belirler: serbest soru, fatura okuma ve vardiya açıklamasında ilk model hata verirse sıradaki dener (en çok üç model).
- Sırada tek model varsa başka modele geçilmez. Sıra hiç kurulmadıysa sunucu yalnız ilk modelle aynı ya da daha ucuz modellere geçer.
- Kişi soruda modeli kendisi seçtiyse (`model`, `auto` dışında) geçiş yapılmaz.
- Kendi anahtarında: göreve ayrı model seçilmişse ve hata verirse anahtarın ana modeli dener.
- Geçiş olan hatalar: model bulunamadı, yoğunluk, sağlayıcı hatası, ulaşılamadı, boş yanıt, içerik bu modele uzun; faturada ayrıca "okunamadı" (bir kez). Anahtarın reddi, modelin isteği reddetmesi ve desteklenmeyen belge türü hemen kişiye söylenir.
- Kredi yalnız yanıt veren modelden bir kez düşer. Yanıtın `model` alanı gerçekten yanıt veren modeldir; ekranda onu gösterin. Hepsi hata verirse kredi düşmez.
- Fotoğraf/PDF ile soruda (`/ai/runs/file`) geçiş yoktur: kişi belirli bir modelin tutarını onaylamıştır.
