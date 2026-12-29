# Destek görüntülemesini tek işletmeyle sınırlama

Hesap sahibi destek kodu verirken izni tek işletmeyle sınırlayabilir. Seçmezse bugünkü gibi hesabın tamamı açılır.

## Uçlar

- `GET /support/access`: birden çok açık işletme varsa `businesses: [{ id, name }]` gelir. Alanın varlığı, sunucunun sınırlamayı desteklediğini de söyler; yoksa `businessId` gönderilmez. Sınırlı `pending` ve `sessions[]` satırlarında `businessId` ve `businessName` bulunur.
- `POST /support/access` `{ minutes, businessId? }`: işletme bu hesapta ve açık olmalıdır, değilse 404.
- `POST /platform/support/access`: sınırlı kodda yanıta `businessName` eklenir.
- `GET /me` `platformView.businessId`: görüntüleme sınırlıysa.

## Sınırlı oturumda ne açılır

- Yalnız işletme ya da şube düzeyinde verilebilen izinler, o işletmeyle sınırlı olarak kalır. Hesap düzeyi izinler (roller, abonelik, işlem kaydı, yeni işletme) ve asistan düşer.
- Sahiplik taşınmaz; sahibin bildirimleri, mesajları ve destek yazışmaları açılmaz. İzin bildirmeyen uçlarda personelin gözünden görmenin listesi geçerlidir.
- Ayarlar sayfasındaki hesap geneli sayılar (kaç işletme, kaç şube) görünür, adları görünmez.

## Güvenli taraf

- Sınır oturum satırındadır ve imzalı jetondakiyle aynı olmalıdır; uyuşmazsa oturum kapanır.
- İşletme arşivlenir ya da silinirse kod hiç açılmaz, hesabın tamamına genişlemez.
- Sınırı bilmeyen eski sunucu sürümü sınırlı kodu tüketemez, sınırlı oturumu açamaz.

Göç: `20270301283400_destek_isletme_siniri` (iki boş sütun).
