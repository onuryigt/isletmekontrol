# Misafirin gördüğü dil (QR menü, kiosk, müşteri uygulaması)

- **Açılış dili.** QR menü ve özel menü adresi telefonun dilinde açılır: `tr, en, de, fr, es, ru, ar` ya da ürün adlarının çevrildiği başka bir dil. Tanınmayan dilde İngilizce açılır. Müşteri uygulaması da telefonun dilinde açılır; üye dil seçtiyse (`uye-dil`) o kalır. Kiosk Türkçe başlar, misafir ilk ekranda seçer.
- **Seçici.** Türkçe, ürün adlarının çevrildiği diller ve menünün açıldığı dil listelenir. Seçim yalnız açık menüyü etkiler.
- **Ürün metni.** Seçilen dilde ad, açıklama, seçenek ya da kategori yazılmamışsa Türkçesi görünür. Uygulamanın kendi cümleleri hiçbir zaman Türkçeye dönmez.
- **Sunucu iletileri.** İstekler misafirin o anda seçtiği dille gider (`Accept-Language`), hata iletileri o dilde döner.
- **Kod.** Kısa düğme adları `guestWords.ts`, cümleler `guestSay.ts` (`say(lang, 'Türkçe cümle')`; sözlükte olmayan cümle derlenmez), geri bildirim formu `GuestFeedbackForm.tsx`. `GuestForeign.test.tsx` misafir ekranlarında çevirisiz Türkçe metin kalmasını engeller.
- Gün ve saat metni ("Pzt, Sal · 09:00–12:00") sunucudan Türkçe gelir, ekran gün adlarını misafirin diline çevirir.
