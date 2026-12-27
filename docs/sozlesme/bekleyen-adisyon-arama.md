# Bekleyen adisyonlarda arama ve sıralama: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Eski istek aynı yanıtı alır.

- `GET /pos/tickets?view=OPEN` (ya da `RECENT`) şu alanları da kabul eder:
  - `q`: adisyon numarası (`12` ya da `#12`), masa, müşteri, garson, açan kişi ya da adisyon notu. Türkçe harf ve büyük-küçük fark etmez, en çok 60 karakter. Birden çok kelime ayrı ayrı aranır: her kelime bu alanlardan birinde geçmelidir (`köşe 249`).
  - `sort`: `NEWEST` (varsayılan), `OLDEST`, `TOTAL_DESC`, `TOTAL_ASC`.
  - `skip`: baştan atlanacak kayıt sayısı.
- Yanıt yine adisyon dizisidir. Bekleyenlerde en çok 100, son satışlarda en çok 30 kayıt gelir. Dizi doluysa sonraki sayfa `skip` ile istenir; araya yeni adisyon girebileceği için ekran kayıtları kimliğiyle birleştirir.
- Dünden kalanları ayrı göstermek için `OLDEST` ve satırdaki `openedAt` yeter.
- `GET /pos/tickets/count` aynı `view` ve `q` ile bütün listenin sayısını verir: `{ "count": 123 }`. Kişinin göremediği adisyonlar sayılmaz, `skip` ve `sort` etkisizdir.
- Kesintide arama cihazdaki liste üzerinde yapılır.
