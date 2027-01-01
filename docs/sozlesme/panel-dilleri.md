# Panelin dilleri

Panelde on iki dil seçilebilir.

| Küme | Diller | Durum |
| --- | --- | --- |
| Eksiksiz (`COMPLETE_LANGUAGES`) | Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, Rusça, Arapça | Bütün metinler çevrili; yeni hesapta açık gelir. |
| Çevirisi süren | Felemenkçe, Özbekçe, Lehçe, Romence, Sırpça | Menü, giriş ekranları ve personelin kendi ekranları ve sık geçen metinler (toplam 3.115) çevrili. Çevrilmeyen metin **İngilizce** görünür, Türkçe kalmaz. |

- Çevirisi süren dil hesapta kapalı gelir. Hesap sahibi "Dil ayarları"ndan açar; orada yanında yıldız ve açıklaması durur.
- Sunucunun hata ve bildirim metinleri de aynı kuralla çalışır (`apps/api/src/i18n/locales/<dil>/sik.ts`).
- Yeni çeviri `apps/web/src/i18n/locales/<dil>/` altına eklenir; anahtar İngilizce sözlükte yoksa test kırılır. Dil tamamlanınca iki taraftaki `COMPLETE_LANGUAGES` listesine taşınır.
- Müşteri uygulaması yalnız eksiksiz dilleri sunar.
- Chrome Özbekçe ay adlarını bilmediği için o tarayıcıda tarih ve sayı İngilizce biçimle yazılır.
- Çeviriler ana dili olan birine okutulmadı.
