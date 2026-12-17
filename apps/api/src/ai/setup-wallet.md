# Kurulum asistanı kredileri

Kurulum işlemleri ve diğer yapay zekâ özellikleri aynı hesaptaki aylık kredi, ek kredi ve kişi başı sınırı paylaşır. Kullanılabilir bakiye bekleyen işlemlere ayrılan tutarı içermez. Kişi limiti tanımlanmadığında `memberRemaining` boş döner.

1. Sunucu şubeyi, erişimi, modeli, fiyatı ve kullanıcının kabul ettiği tutarı doğrular. `reserveSetup` hesap kilidi altında tutarı ayırır. İstek kimliği kullanıldığı anda o hesaba kaydedilir.
2. Veritabanı işlemi tamamlandıktan sonra sağlayıcıya gidilir. Ağ isteği boyunca veritabanı kilidi tutulmaz.
3. Sağlayıcı hatasında `finishSetup(..., false)` tutarı serbest bırakır. Başarı durumunda `finishSetup(..., true)` tek bir kullanım hareketi yazar. Aynı sonuçla tekrar kapatmak bakiyeyi değiştirmez. Çelişkili sonuç ve yeniden rezervasyon 409 döndürür.
4. On dakika içinde kapanmamış işlemlerin tutarı yeniden kullanılabilir. Bu süreden sonra başarı yanıtı gelse de ücret kesilmez. Eski istek kimliği kapalı kalır.

Ay geçişi İstanbul saatine göredir. İşlem ilk ayrıldığı döneme aittir. Geçmiş ayda bekleyen işlem varsa kalan ücretsiz kredi o ayın son işlemi kapanana veya süresi dolana kadar yeni ayda kullanılamaz. Kullanılmayan ücretsiz miktar deftere bir kez düşülür. Ek krediler devreder.

`ai_setup_holds` model, özellik, hesap, şube ve üyelik kimlikleriyle işlem zamanı ve tutarını saklar. İstem metni, görüntü, anahtar ve sağlayıcı yanıtı kaydedilmez. Raporlar yalnızca `state='charged'` satırlarını kullanım olarak sayar. Süresi geçmiş rezervasyonları belirlemek için `state='reserved'` ve `expires_at <= now()` birlikte kontrol edilir. Kalıcı tekrar koruması için eski istek satırlarını silmeyin.
