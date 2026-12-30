# Uzun sohbeti parça parça açma

`GET /ai/conversations/:id?last=40` konuşmanın yalnız son iletilerini verir (1-2000). `last` verilmezse eskisi gibi hepsi gelir.

- Pencere her zaman bir soruyla başlar. Sorusu dışarıda kalan yanıt gönderilmez, bu yüzden istenenden az ileti gelebilir.
- `last` verildiğinde yanıtta `older` vardır: `{ count, inputTokens, outputTokens }`. Pencerenin dışında kalan iletilerin sayısı ve harcadığı birimdir. `count: 0` hepsi geldi demektir.
- Ekran "Eski mesajları göster" düğmesiyle `last` değerini 40 artırıp yeniden ister; okunan yer korunur.
- Eski sunucu `last` alanını yok sayar ve bütün iletileri gönderir, `older` gelmez, düğme çıkmaz.
- Eski ekran `last` göndermez, bütün iletileri alır.
