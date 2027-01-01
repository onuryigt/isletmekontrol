# Sıradaki marş bekliyor

`GET /pos/floor` her açık adisyonda `courseDueAt` verir: sıradaki marşın gönderilmesi gereken an, yoksa `null`. Göç yoktur. Alan yoksa sunucu eskidir, uyarı çıkmaz.

- Süre, gönderilen marşların son kalemi servis edilince (servis işaretlenmediyse hazır olunca) başlar. Bir kalem bile mutfaktaysa başlamaz. Marşsız ve iptal edilen kalem beklenmez.
- Mutfak ekranında hazır işaretlenmeyen kalemin ne zaman bittiği bilinmez; mutfak ekranı kullanmayan şubede uyarı çıkmaz.
- Beklenen ara şubenin son 30 gününden çıkar: önceki marş bitince sonrakinin gönderilmesine kadar geçen süre; on geçişten dokuzu bu sürede olmuştur, 10 ile 45 dakika arasındadır. 20 geçişten az kayıtta 20 dakikadır. Altı saat saklanır.
- Atlanan marş beklemez; bir sonraki marşla gider.
- Başkasının kapalı adisyonunda `null` döner.

Salonda vakti geçen masa öteki uyarılar gibi işaretlenir ve "Uyarılı" süzgecinde görünür. Marş kendiliğinden gönderilmez.
