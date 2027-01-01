# Tamamlanacak giriş çıkış kayıtları

`GET /attendance/gaps?from=&to=&branchId=&membershipId=` (süzgeçler `GET /attendance` ile aynı). `ATTENDANCE_MANAGE` ister; yalnız yönetebildiği şubeler döner, hesap sahibi olmayan kendi kaydını görmez. Yalnız okur, göç yok. Adres yoksa sunucu eskidir: ekran bölümü hiç çizmez.

| `kind` | Ne zaman |
|---|---|
| `NO_CLOCK_OUT` | Çıkış unutulmuş: kayıt 14 saati geçmiş ya da sistem kapatmış. `recordId` dolu |
| `NO_RECORD` | Vardiya biteli (ya da kasadaki son işlemden beri) en az 90 dakika olmuş, giriş çıkış yok **ve** kişi o saatlerde aynı şubenin kasasında en az iki işlem yapmış. `recordId` boş |

Çıkışı yazılmamış bir giriş vardiyanın içinde ya da bitişinden sonraki 4 saatteyse vardiya ayrıca `NO_RECORD` olarak çıkmaz. Ayrılmış ya da o şubede artık çalışmayan kişinin kayıtsız vardiyası da çıkmaz: kayıt eklenemez. Günde birden çok vardiyada kasa işlemleri, aradaki boşluğun ortasından bölünür.

Kasada işlemi olmayan kayıtsız vardiya burada çıkmaz: kişi gerçekten gelmemiş olabilir, "Gelmedi" listesindedir. Kişinin kendisi düzeltme istemişse satır çıkmaz; karar talepte verilir.

| Dayanak | Anlamı |
|---|---|
| `shift` | Kaydın vardiyası |
| `till` | Kişinin aynı şubenin kasasındaki ilk ve son işlemi, sayısı. Çevrimdışı işlemde yapıldığı an. Kişinin sonraki girişinden sonrası sayılmaz |
| `usualOut` | Vardiya yoksa: girişe, son 60 günde en az beş kaydın ortanca süresi eklenir |

`suggest`: vardiya bitişi (yoksa `usualOut`), kasadaki son işlem daha geçse o; yalnız kasa varsa son işlem. Kayıtsız vardiyada vardiyanın saatleri, kasada daha erken ya da geç işlem varsa ona kadar uzar. Öneri şimdiyi, kişinin sonraki girişini ve 16 saati aşmaz; aşarsa `null`.

`suggest.sure`: vardiya ya da alışkanlık var ve kasadaki işlemler ondan en çok 90 dakika uzakta. `false` ise ekran tek dokunuş sunmaz, saati yöneticiye sordurur.

Yalnız alışkanlığa dayanan öneri şu durumlarda her zaman `sure: false` olur, çünkü okutma çıkış olabilir: kişinin son 12 saatte başka girişi varsa ya da önceki çıkışı 8 saatten yakınsa, herhangi bir şubedeki vardiyası yeni bittiyse (4 saat), okuttuğu saat alıştığı giriş saatlerinden biri değilse (kapanmış kayıtların en az beşte biri, iki saat içinde).
Bilinen sınır: vardiya planlamayan işletmede sabah ve akşam dönüşümlü çalışan, sabah girişini unutup akşam giriş saatine yakın çıkarken okutursa öneri "sağlam" kalır; eldeki veri gerçek akşam girişiyle aynıdır.

`swapped: true`: kişi girişi unutmuş, çıkarken okutmuş. Giriş vardiyanın sonuna denk gelir (bitişe 90 dakikadan az ya da sonrası), aynı vardiyada girişten **önce** en az iki kasa işlemi, sonrasında hiç işlem yoktur. `suggest` iki saati birden verir: vardiya başlangıcı (kasada daha erken işlem varsa o) ve okutulan saat.

Vardiya planlanmamışsa ya da vardiyanın bir kısmı başka kayıtla kapanmışsa (moladan dönüşü okutmayan) başlangıç kasadaki ilk işlemdir ve `swapped` satırı her zaman `sure: false` olur.

Önceki kaydın çıkışından bu girişe kadar **herhangi bir şubenin** kasasında işlem varsa ya da giriş vardiyanın sonundaysa ve `swapped` değilse öneri her zaman `sure: false` olur. Çıkış okuttuktan sonraki ilk 15 dakikadaki işlemler eski çalışmaya sayılır. Önceki çıkış bir gece öncesiyse yalnız aradaki boşluğun ikinci yarısına bakılır.

Kaydın saatine uyan vardiya başka şubenin olabilir; `shift` onu gösterir.

## Yazma

- `NO_CLOCK_OUT`: `PATCH /attendance/:id` `{ clockOutAt, reason, onlyIfMissing: true }`. Çıkış bu arada yazıldıysa `409 ATTENDANCE_COMPLETED`, bir şey değişmez. Aynı anda gelen iki istekten biri yazılır.
- `swapped`: aynı istek, `clockInAt` ile birlikte.
- `NO_RECORD`: `POST /attendance`. Bu arada kayıt açıldıysa çakışma denetimi `409` döner.

Dayanak `reason` olarak düzeltme geçmişine yazılır. Toplu tamamlamada istekler eskiden yeniye, sırayla gider; birinin hatası ötekileri durdurmaz.

Bir kişinin kayıtları sırayla yazılır: aynı kayıt iki kez aynı anda gönderilirse ikincisi `409` alır.
