# RC6 • Dokunmatik kullanım ve doğrulama

## Giriş davranışı

Not ve açıklama alanlarında klavye düğmesi her zaman kullanılabilir. Dokunmatik masaüstü tarayıcısında alan dokunma veya kalemle seçilirse, 600 milisaniye sonra odak, fiziksel giriş, ekran yüksekliği ve varsa tarayıcının bildirdiği klavye yüksekliği kontrol edilir. Dokunma iptal edilirse, ekran klavyesi için alan daralırsa veya yazmaya başlanırsa ikinci klavye açılmaz. Fare, barkod ya da programla otomatik odaklanma varsayılan durumda tetikleyici değildir.

Android, iPhone, iPad ve ChromeOS için ilk tercih cihazın klavyesidir. Tarayıcılar yüzen klavyeyi her zaman bildirmez. Bu cihazlarda uygulama klavyesi yalnızca klavye simgesiyle çağrılır. Cihaz ayarlarında uygulama klavyesi etkin bir masaüstü terminalinde, fareyle tıklama da klavyeyi açar. Yalnızca sistem klavyesini gizleme tercihi açıksa simgeyle açılır.

Türkçe Q, rakam, simge ve imleç tuşları vardır. Adisyon gibi çok satırlı alanlarda satır sonu eklenir. Tamam taslağı alana aktarır. Vazgeç veya Esc taslağı iptal eder. Sipariş, iade, ödeme veya mutfağa gönderme işlemleri ayrıca onaylanır.

## Tekrarlanabilir kontroller

- Web birim testleri için NoteKeyboard, editNote, TicketNoteD1c, PosD1a, PosTicketOps, Delivery, Guest, phase54, KdsPage ve pos6 dosyaları.
- Playwright kurulu geliştirme ortamında yerel deneme kasası açıkken `POS_DEMO=local node scripts/pos-keyboard-acceptance.cjs` ile dokunmatik masaüstü ve Android tarayıcı benzetimleri. Gerekirse CHROMIUM_PATH kullanılır.
- Geçici PostgreSQL kümesinde eşzamanlı adisyon kilidi ve ödeme, çevrimdışı tekrar, mutfak, yazıcı kuyruğu, köprü, masa ve teslimat testleri.
- Fiziksel Windows dokunmatik kasa, Android tablet, iPad ve telefon için son kontrol gereklidir. Yüzen klavye, otomatik düzeltme, harici klavye, yön değişimi ve gerçek cihazın sanal klavye davranışını ayrıca deneyin.
- Bu testler gerçek banka, mali cihaz, yazıcı veya teslimat sağlayıcısının onayını kapsamaz. Çok terminalli işlev testleri, yoğun saat kapasite ölçümü değildir.

Uygulama ve Caller ID planı [RC5 yol haritasında](pos-rc5-plan.md) yer alıyor.
